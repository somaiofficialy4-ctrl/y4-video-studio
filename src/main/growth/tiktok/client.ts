import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, request } from 'node:http';
import { lstat } from 'node:fs/promises';
import { tiktokRedirectPath, tiktokScopes, type TikTokEnvironment } from '../../../tiktok-contracts.ts';
import { diagnosticText } from './diagnostics.ts';
import { clientKeyShape, environmentShape, readMessage, socketLocation, tokenShape } from './wire.ts';

export type BrokerConfiguration = { key: string; environment: TikTokEnvironment };
export type TikTokAuthorization = { code: string; verifier: string; redirect: string };

const brokerMessages: Record<string, string> = {
  environment: 'Start the broker for this TikTok app and environment.',
  expired: 'The TikTok authorization expired or was revoked. Connect again.',
  client: 'TikTok rejected the broker credentials. Check the credentials for this environment.',
  rejected: 'TikTok rejected the request. Check app configuration, permissions and Sandbox target users.',
  throttled: 'TikTok or the broker limited requests. Wait before trying again.',
  offline: 'The broker could not complete the request with TikTok. Try again when online.',
};

export class TikTokBrokerClient {
  constructor(private readonly locate: () => Promise<string> = socketLocation) {}
  async send(path: '/configuration' | '/exchange' | '/refresh' | '/revoke', input?: object) {
    const socketPath = await this.locate();
    const socket = await lstat(socketPath).catch(() => null);
    if (!socket?.isSocket() || socket.uid !== process.getuid?.()) throw new Error('Start the local TikTok token broker first.');
    const result = await new Promise<{ status?: number; data: Record<string, unknown> }>((resolve, reject) => {
      const payload = input ? JSON.stringify(input) : undefined;
      const req = request({ socketPath, path, method: input ? 'POST' : 'GET', agent: false,
        signal: AbortSignal.timeout(30_000), headers: { Host: 'y4-tiktok-local',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}) } }, (res) => {
        void readMessage(res).then((data) => resolve({ status: res.statusCode, data }), reject);
      });
      req.once('error', reject);
      req.end(payload);
    }).catch(() => { throw new Error('The local TikTok broker is unavailable. Check that it is running.'); });
    if (result.status !== 200) {
      const message = typeof result.data.error === 'string' && Object.hasOwn(brokerMessages, result.data.error) ? brokerMessages[result.data.error] : undefined;
      throw new Error((message ?? 'The broker rejected the TikTok request.') + diagnosticText(path.slice(1), result.data.diagnostic));
    }
    return result.data;
  }

  async configuration(): Promise<BrokerConfiguration> {
    const { key, environment } = await this.send('/configuration');
    if (!clientKeyShape(key) || !environmentShape(environment)) throw new Error('Invalid TikTok broker configuration.');
    return { key, environment };
  }
}

export async function authorizeTikTok(key: string, openBrowser: (url: string) => Promise<void>,
  signal = AbortSignal.timeout(180_000)): Promise<TikTokAuthorization> {
  signal.throwIfAborted();
  if (!clientKeyShape(key)) throw new Error('Invalid TikTok client key.');
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(32).toString('hex');
  let origin = '';
  let completed = false;
  let resolveCode!: (code: string) => void;
  let rejectCode!: (error: Error) => void;
  const pending = new Promise<string>((resolve, reject) => { resolveCode = resolve; rejectCode = reject; });
  void pending.catch(() => {});
  const abort = () => rejectCode(new Error('TikTok sign-in timed out. Open a new authorization request.'));
  signal.addEventListener('abort', abort, { once: true });
  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 10_000 }, (req, res) => {
    const answer = (status: number, message: string) => res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'" }).end(message);
    const url = URL.parse(req.url ?? '', origin);
    const returned = url?.searchParams.get('state');
    if (!url || !origin || completed || signal.aborted || req.method !== 'GET' || req.headers.host !== new URL(origin).host ||
      url.origin !== origin || url.pathname !== tiktokRedirectPath || url.searchParams.getAll('state').length !== 1 ||
      !returned || !/^[a-f0-9]{64}$/.test(returned) || !timingSafeEqual(Buffer.from(state), Buffer.from(returned))) {
      answer(400, 'Invalid TikTok authorization callback.'); return;
    }
    completed = true;
    const code = url.searchParams.get('code');
    if (url.searchParams.has('error') || url.searchParams.getAll('code').length !== 1 || !tokenShape(code)) {
      answer(400, 'TikTok access was declined or unavailable. Return to Y4 Video Studio.');
      rejectCode(new Error('TikTok authorization was declined or unavailable. Check the Sandbox target user and granted access.' +
        diagnosticText('browser callback', { status: 400, code: url.searchParams.get('error') })));
      return;
    }
    answer(200, 'TikTok authorization received. Return to Y4 Video Studio.');
    resolveCode(code);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    }).catch(() => { throw new Error('Could not start the TikTok loopback callback.'); });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Could not start the TikTok loopback callback.');
    origin = 'http://127.0.0.1:' + address.port;
    const redirect = origin + tiktokRedirectPath;
    const url = new URL('https://www.tiktok.com/v2/auth/authorize/');
    url.search = new URLSearchParams({ client_key: key, response_type: 'code', scope: tiktokScopes.join(','),
      redirect_uri: redirect, state, code_challenge: createHash('sha256').update(verifier).digest('hex'), code_challenge_method: 'S256' }).toString();
    if (signal.aborted) abort();
    else await openBrowser(url.href);
    return { code: await pending, redirect, verifier };
  } finally {
    signal.removeEventListener('abort', abort);
    server.close();
    server.closeAllConnections();
  }
}
