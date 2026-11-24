import { GoogleGenAI } from '@google/genai';
import type { Content, FunctionDeclaration, GenerateContentResponse } from '@google/genai';
import type { Model } from '../ai-contracts.ts';

// Standard text input/output listed as free by Google's pricing docs, reviewed 2026-11-24.
// A model is selectable only when the connected project's live catalog also lists it.
const reviewedFreeModels = new Set(['gemini-3.8-flash', 'gemini-3.5-flash-lite']);

export interface Metrics { input?: number; output?: number; providerCached?: number }
export interface Chunk {
  text: string; metrics?: Metrics; finish?: string; block?: string; candidateCount?: number; thoughts?: number;
  call?: { name?: string; args?: unknown }; multipleCalls?: boolean;
}
export interface GenerationOptions { functions?: FunctionDeclaration[]; schema?: Record<string, unknown> }
export interface GeminiProvider {
  models(key: string): Promise<Model[]>;
  stream(key: string, model: string, system: string, contents: Content[], signal: AbortSignal, options?: GenerationOptions): Promise<AsyncIterable<Chunk>> | AsyncIterable<Chunk>;
}

function client(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey, vertexai: false,
    httpOptions: {
      baseUrl: 'https://generativelanguage.googleapis.com', timeout: 45_000,
      retryOptions: { attempts: 1 },
    },
  });
}

function responseChunk(part: GenerateContentResponse): Chunk {
  const usage = part.usageMetadata;
  const calls = part.functionCalls;
  const candidate = part.candidates?.[0];
  return {
    text: candidate?.content?.parts?.filter((segment) => !segment.thought)
      .map((segment) => segment.text ?? '').join('') ?? '',
    call: calls?.[0], multipleCalls: (calls?.length ?? 0) > 1,
    finish: candidate?.finishReason, block: part.promptFeedback?.blockReason,
    candidateCount: part.candidates?.length ?? 0, thoughts: usage?.thoughtsTokenCount,
    metrics: usage ? {
      input: usage.promptTokenCount, output: usage.candidatesTokenCount, providerCached: usage.cachedContentTokenCount,
    } : undefined,
  };
}

export const googleProvider: GeminiProvider = {
  async models(key) {
    const result = await client(key).models.list({ config: { pageSize: 1000, abortSignal: AbortSignal.timeout(20_000) } });
    return result.page.flatMap((model) => {
      const id = model.name?.replace(/^models\//, '');
      return id && reviewedFreeModels.has(id) && model.supportedActions?.includes('generateContent')
        ? [{ id, label: model.displayName ?? id }] : [];
    });
  },
  async stream(key, model, system, contents, abortSignal, options) {
    const models = client(key).models;
    const request = {
      model, contents, config: {
        systemInstruction: system, abortSignal, maxOutputTokens: 2048,
        automaticContinuation: false, automaticFunctionCalling: { disable: true },
        tools: options?.functions ? [{ functionDeclarations: options.functions }] : undefined,
        responseMimeType: options?.schema ? 'application/json' : undefined,
        responseJsonSchema: options?.schema,
      },
    };
    if (options?.schema) {
      const response = await models.generateContent(request);
      return (async function* () { yield responseChunk(response); })();
    }
    const result = await models.generateContentStream(request);
    return (async function* () {
      for await (const part of result) yield responseChunk(part);
    })();
  },
};

export function providerFailure(error: unknown): { message: string; code: string; httpStatus?: number; cooldown?: number } {
  const reported = error && typeof error === 'object' && 'status' in error ? Number(error.status) : 0;
  const httpStatus = Number.isInteger(reported) && reported >= 400 && reported <= 599 ? reported : undefined;
  const detail = error instanceof Error ? error.message : '';
  if (httpStatus === 429 || /RESOURCE_EXHAUSTED/.test(detail)) {
    if (/per.?day|daily|requestsperday|quota.?limit.{0,12}0\b/i.test(detail)) {
      return { message: 'Gemini reported quota exhaustion. Check your project limits in Google AI Studio before retrying.', code: 'QUOTA', httpStatus, cooldown: 15 * 60_000 };
    }
    return { message: 'Gemini rate-limited this request or exhausted a quota. Check Google AI Studio before retrying.', code: 'RATE_LIMIT', httpStatus, cooldown: 60_000 };
  }
  if (/API_KEY_INVALID|API key not valid|API_KEY_EXPIRED/i.test(detail) || httpStatus === 401) {
    return { message: 'Gemini rejected access with this API key. Copy an active key from Google AI Studio and use Replace Key.', code: 'AUTHENTICATION', httpStatus };
  }
  if (httpStatus === 403) {
    return { message: 'Gemini rejected access. Check the API key, Gemini API access, and project permissions.', code: 'PERMISSION', httpStatus };
  }
  if (httpStatus === 404) return { message: 'Gemini could not find the selected model. Refresh models in Settings.', code: 'MODEL_NOT_FOUND', httpStatus };
  if (httpStatus && httpStatus >= 500) return {
    message: `Gemini reported an upstream error (HTTP ${httpStatus}). Retry later.`, code: 'UPSTREAM_HTTP', httpStatus,
  };
  if (httpStatus === 400) return { message: 'Gemini rejected the request (HTTP 400). Check model compatibility or request settings.', code: 'BAD_REQUEST', httpStatus };
  if (httpStatus) return { message: `Gemini rejected the request (HTTP ${httpStatus}).`, code: 'HTTP_ERROR', httpStatus };
  if (error instanceof Error && /^(?:AbortError|TimeoutError)$/.test(error.name)) return { message: 'The Gemini request timed out.', code: 'TIMEOUT' };
  if (error instanceof SyntaxError) return { message: 'The Gemini SDK could not decode the provider response.', code: 'PROVIDER_RESPONSE' };
  if (error instanceof Error && /fetch failed|network|terminated|ECONN|ENOTFOUND|socket hang up/i.test(detail)) {
    return { message: 'Could not reach Gemini. Check your network connection or try again later.', code: 'NETWORK' };
  }
  return { message: 'The Gemini SDK could not complete the request.', code: 'SDK_ERROR' };
}
