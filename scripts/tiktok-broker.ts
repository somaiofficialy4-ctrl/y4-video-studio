import { chmod } from 'node:fs/promises';
import { createTikTokBroker } from '../src/main/growth/tiktok/broker.ts';
import { environmentShape, socketLocation } from '../src/main/growth/tiktok/wire.ts';
import { promptForKey } from '../src/main/credentials.ts';

const [environment = 'sandbox', key] = process.argv.slice(2);
try {
  if (!environmentShape(environment) || !key) throw new Error('Usage: npm run tiktok:broker -- sandbox <client-key>');
  const path = await socketLocation(true);
  const secret = await promptForKey('TikTok client secret');
  if (!secret) throw new Error('TikTok broker setup was cancelled.');
  const broker = createTikTokBroker({ key, secret, environment }, fetch, (message) => console.error(message));
  await new Promise<void>((resolve, reject) => {
    broker.once('error', reject);
    broker.listen(path, resolve);
  }).catch(() => { throw new Error('Could not bind the private broker socket. Check whether a broker is already running.'); });
  await chmod(path, 0o600);
  console.log(`TikTok ${environment} broker ready. Keep this terminal open during authorization, refresh and remote disconnection.`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
    broker.close();
    broker.closeAllConnections();
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Could not start the TikTok broker.');
  process.exitCode = 1;
}
