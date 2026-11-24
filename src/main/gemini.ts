import { GoogleGenAI } from '@google/genai';
import type { Content, FunctionDeclaration } from '@google/genai';
import type { Model } from '../ai-contracts.ts';

// Standard text input/output listed as free by Google's pricing docs, reviewed 2026-11-24.
// A model is selectable only when the connected project's live catalog also lists it.
const reviewedFreeModels = new Set(['gemini-3.8-flash', 'gemini-3.5-flash-lite']);

export interface Metrics { input?: number; output?: number; providerCached?: number }
export interface Chunk { text: string; metrics?: Metrics; finish?: string; call?: { name?: string; args?: unknown }; multipleCalls?: boolean }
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
    const result = await client(key).models.generateContentStream({
      model, contents, config: {
        systemInstruction: system, abortSignal, maxOutputTokens: 2048,
        automaticContinuation: false, automaticFunctionCalling: { disable: true },
        tools: options?.functions ? [{ functionDeclarations: options.functions }] : undefined,
        responseMimeType: options?.schema ? 'application/json' : undefined,
        responseJsonSchema: options?.schema,
      },
    });
    return (async function* () {
      for await (const part of result) {
        const usage = part.usageMetadata;
        const calls = part.functionCalls;
        const candidate = part.candidates?.[0];
        yield {
          text: calls?.length ? candidate?.content?.parts?.filter((segment) => !segment.thought)
            .map((segment) => segment.text ?? '').join('') ?? '' : part.text ?? '',
          call: calls?.[0],
          multipleCalls: (calls?.length ?? 0) > 1,
          finish: candidate?.finishReason ?? part.promptFeedback?.blockReason,
          metrics: usage ? {
            input: usage.promptTokenCount, output: usage.candidatesTokenCount,
            providerCached: usage.cachedContentTokenCount,
          } : undefined,
        };
      }
    })();
  },
};

export function providerFailure(error: unknown): { message: string; cooldown?: number } {
  const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : 0;
  const detail = error instanceof Error ? error.message : '';
  if (status === 429 || /RESOURCE_EXHAUSTED/.test(detail)) {
    if (/per.?day|daily|requestsperday|quota.?limit.{0,12}0\b/i.test(detail)) {
      return { message: 'Gemini reported quota exhaustion. Check your project limits in Google AI Studio before retrying.', cooldown: 15 * 60_000 };
    }
    return { message: 'Gemini rate-limited this request or exhausted a quota. Check Google AI Studio before retrying.', cooldown: 60_000 };
  }
  if (/API_KEY_INVALID|API key not valid|API_KEY_EXPIRED/i.test(detail) || status === 401) {
    return { message: 'Gemini rejected access with this API key. Copy an active key from Google AI Studio and use Replace Key.' };
  }
  if (status === 403) {
    return { message: 'Gemini rejected access. Check the API key, Gemini API access, and project permissions.' };
  }
  if (status === 404) return { message: 'Gemini could not find the selected model. Refresh models in Settings.' };
  if (status >= 500) return { message: 'Gemini is temporarily unavailable. Retry later.' };
  if (status === 400) return { message: 'Gemini rejected the request. Check the selected model and shorten the conversation if needed.' };
  return { message: 'Could not complete the Gemini request. Check your network connection or try again later.' };
}
