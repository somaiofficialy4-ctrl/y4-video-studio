import { open } from 'node:fs/promises';
import { dialog, shell } from 'electron';
import { queueChannels, visibilities } from '../../publishing-queue.ts';
import { projectId, record } from '../validation.ts';
import type { PublishingQueue } from './queue.ts';
import type { YouTubeUpload } from './youtube-upload.ts';

export function registerPublishingQueue(queue: PublishingQueue, youtube: YouTubeUpload, enabled: boolean,
  handle: (channel: string, action: (input: unknown) => unknown) => void) {
  let authenticating = false;
  handle(queueChannels.state, (source) => queue.state(source === undefined ? undefined : projectId(source)));
  handle(queueChannels.connect, async (confirmed) => {
    if (!enabled || confirmed !== true || authenticating || queue.hasActive()) throw new Error('Confirm YouTube authorization after other uploads or sign-in finish.');
    authenticating = true;
    queue.hold(true);
    try {
      const result = await dialog.showOpenDialog({ title: 'Select Google Desktop OAuth client JSON for YouTube uploads',
        properties: ['openFile'], filters: [{ name: 'Google Desktop OAuth configuration', extensions: ['json'] }] });
      if (result.canceled || !result.filePaths[0]) return;
      const file = await open(result.filePaths[0], 'r');
      let config: unknown;
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > 32_768) throw new Error('Choose a Google Desktop OAuth client configuration under 32 KB.');
        const buffer = Buffer.alloc(32_769);
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
        if (bytesRead >= buffer.length) throw new Error('The OAuth configuration is too large.');
        try { config = JSON.parse(buffer.subarray(0, bytesRead).toString('utf8')); }
        catch { throw new Error('The Google client configuration is not valid JSON.'); }
      } finally { await file.close(); }
      if (queue.hasActive()) throw new Error('Wait for the current upload to finish.');
      await youtube.connect(config, (url) => shell.openExternal(url).catch(() => { throw new Error('Could not open the system browser.'); }));
    } finally { authenticating = false; queue.hold(false); }
  });
  handle(queueChannels.disconnect, (confirmed) => {
    if (!enabled || confirmed !== true || authenticating || queue.hasActive()) throw new Error('Confirm removing the publishing grant after any active upload finishes.');
    youtube.forget();
  });
  handle(queueChannels.enqueue, (raw) => {
    if (authenticating) throw new Error('Wait for Google authorization to finish.');
    const { project, version, channel, scheduledAt, visibility, madeForKids, synthetic, confirmed } = record(raw);
    const selectedVisibility = visibilities.find((item) => item === visibility);
    if (!selectedVisibility || typeof version !== 'number' || !Number.isSafeInteger(version) || version <= 0 ||
        typeof channel !== 'string' || !/^UC[A-Za-z0-9_-]{22}$/.test(channel) ||
        (scheduledAt !== null && (typeof scheduledAt !== 'number' || !Number.isSafeInteger(scheduledAt))) ||
        typeof madeForKids !== 'boolean' || typeof synthetic !== 'boolean') throw new Error('Review the publishing options.');
    return queue.enqueue({ project: projectId(project), version, channel, scheduledAt, visibility: selectedVisibility, madeForKids, synthetic, confirmed: confirmed === true });
  });
  handle(queueChannels.change, (raw) => {
    const { id, action, confirmed } = record(raw);
    if ((action !== 'retry' && action !== 'cancel') || (authenticating && action === 'retry')) throw new Error('Choose an available upload action.');
    queue.change(projectId(id), action, confirmed === true);
  });
}
