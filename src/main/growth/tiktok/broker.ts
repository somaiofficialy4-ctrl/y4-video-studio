import { createServer } from 'node:http';
import type { TikTokEnvironment } from '../../../tiktok-contracts.ts';
import { diagnosticText, providerDiagnostic } from './diagnostics.ts';
import { boundedJson } from '../../operations/oauth.ts';
import { clientKeyShape, environmentShape, readMessage, redirectShape, tokenShape, verifierShape } from './wire.ts';

type Client = { key: string; secret: string; environment: TikTokEnvironment };

export function createTikTokBroker(client: Client, fetcher: typeof fetch = fetch, report?: (message: string) => void) {
  if (!clientKeyShape(client.key) || !tokenShape(client.secret) || !environmentShape(client.environment)) throw new Error('Invalid TikTok broker configuration.');
  let requests = 0;
  let windowStart = 0;
  let retryAt = 0;
  return createServer({ maxHeaderSize: 4096, requestTimeout: 15_000, headersTimeout: 10_000 }, async (request, response) => {
    const send = (status: number, data: object) => response.writeHead(status, { 'Content-Type': 'application/json',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).end(JSON.stringify(data));
    if (request.headers.host !== 'y4-tiktok-local' || request.headers.origin) {
      send(403, { error: 'denied' }); return;
    }
    if (request.method === 'GET' && request.url === '/configuration') {
      send(200, { key: client.key, environment: client.environment }); return;
    }
    if (request.method !== 'POST' || request.headers['content-type'] !== 'application/json') {
      send(405, { error: 'denied' }); return;
    }
    try {
      const input = await readMessage(request);
      let form: Record<string, string>;
      let target = 'token/';
      if (input.key !== client.key || input.environment !== client.environment) { send(409, { error: 'environment' }); return; }
      if (request.url === '/exchange' && tokenShape(input.code) && verifierShape(input.verifier) && redirectShape(input.redirect)) {
        form = { grant_type: 'authorization_code', code: input.code, code_verifier: input.verifier, redirect_uri: input.redirect };
      } else if (request.url === '/refresh' && tokenShape(input.refresh)) {
        form = { grant_type: 'refresh_token', refresh_token: input.refresh };
      } else if (request.url === '/revoke' && tokenShape(input.access)) {
        form = { token: input.access };
        target = 'revoke/';
      } else { send(400, { error: 'invalid' }); return; }

      const now = Date.now();
      if (now - windowStart >= 60_000) { windowStart = now; requests = 0; }
      if (requests >= 12 || now < retryAt) { send(429, { error: 'throttled' }); return; }
      requests++;
      const upstream = await fetcher('https://open.tiktokapis.com/v2/oauth/' + target, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25_000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_key: client.key, client_secret: client.secret, ...form }),
      });
      if (upstream.status === 429) {
        const diagnostic = providerDiagnostic(upstream.status, await boundedJson(upstream, 16 * 1024).catch(() => null));
        const header = upstream.headers.get('retry-after') ?? '';
        const wait = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
        retryAt = now + Math.min(300_000, Math.max(60_000, wait || 0));
        report?.('TikTok rejected a broker request' + diagnosticText(request.url!.slice(1), diagnostic));
        send(429, { error: 'throttled', diagnostic }); return;
      }
      const result = await boundedJson(upstream, 16 * 1024, target === 'revoke/').catch(() => null);
      const diagnostic = providerDiagnostic(upstream.status, result);
      if (!upstream.ok || !result || result.error || (result.code !== undefined && result.code !== 'ok')) {
        const reason = diagnostic.code === 'invalid_grant' ? 'expired' : diagnostic.code === 'invalid_client' ? 'client' : 'rejected';
        report?.('TikTok rejected a broker request' + diagnosticText(request.url!.slice(1), diagnostic));
        send(upstream.status >= 500 ? 502 : 400, { error: upstream.status >= 500 ? 'offline' : reason, diagnostic }); return;
      }
      if (target === 'revoke/') {
        send(200, { revoked: true }); return;
      }
      const { access_token, refresh_token, expires_in, refresh_expires_in, open_id, scope, token_type } = result;
      send(200, { access_token, refresh_token, expires_in, refresh_expires_in, open_id, scope, token_type });
    } catch {
      if (!response.headersSent && !response.destroyed) send(502, { error: 'offline' });
    }
  });
}
