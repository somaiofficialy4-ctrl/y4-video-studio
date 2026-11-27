import { object } from './wire.ts';

const knownCodes = new Set([
  'access_denied', 'invalid_client', 'invalid_grant', 'invalid_request', 'invalid_scope', 'unauthorized_client',
  'unsupported_grant_type', 'unsupported_response_type', 'server_error', 'temporarily_unavailable',
  'access_token_invalid', 'scope_not_authorized', 'scope_permission_missed', 'rate_limit_exceeded',
  'internal_error', 'invalid_params', 'bad_request', 'user_not_found', 'video_not_found',
]);
const knownHints = new Set(['redirect_uri', 'pkce', 'client_credentials', 'scope']);
export type TikTokDiagnostic = { status: number; code?: string; hint?: string };

export function providerDiagnostic(status: number, raw: unknown): TikTokDiagnostic {
  const body = object(raw);
  const nested = object(body.error);
  const code = typeof body.error === 'string' ? body.error : nested.code ?? body.code;
  const description = typeof body.error_description === 'string' ? body.error_description : '';
  // Translate known parameter names into fixed hints. Never forward raw provider prose.
  const hint = /\b(?:code[_ -]verifier|code[_ -]challenge|pkce)\b/i.test(description) ? 'pkce' :
    /\bredirect[_ -]uri\b/i.test(description) ? 'redirect_uri' :
      /\bclient[_ -](?:secret|key)\b/i.test(description) ? 'client_credentials' :
        /\bscope\b/i.test(description) ? 'scope' : undefined;
  return { status, code: typeof code === 'string' && knownCodes.has(code) ? code : undefined, hint };
}

export function diagnosticText(stage: string, diagnostic: unknown) {
  const { status, code, hint } = object(diagnostic);
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 100 || status > 599) return '';
  const fields = [stage, `HTTP ${status}`];
  if (typeof code === 'string' && knownCodes.has(code)) fields.push(code);
  if (typeof hint === 'string' && knownHints.has(hint)) fields.push(`check ${hint}`);
  return ` (${fields.join(' · ')})`;
}
