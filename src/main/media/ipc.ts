import { dialog, shell } from 'electron';
import { basename } from 'node:path';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { footageProviders, mediaChannels, maxBatchReview, maxFootageGrants, maxSceneClips, orientations, stockProviders } from '../../media-contracts.ts';
import { projectId, record } from '../validation.ts';
import { bounded } from '../research/actions.ts';
import { publicUrl } from '../research/public-web.ts';
import type { MediaService } from './service.ts';
import { providerLinks } from './stock.ts';
import { promptForKey } from '../credentials.ts';
import type { MediaProviderCredentials } from './provider-credentials.ts';

function stockProvider(input: unknown) {
  const provider = stockProviders.find((name) => name === input);
  if (!provider) throw new Error('Choose a supported stock footage provider.');
  return provider;
}

function searchKeywords(value: unknown) {
  return value === undefined ? '' : bounded(value, 100, 'search keywords', true).trim();
}

function sceneIndex(scene: unknown): number | undefined {
  if (scene === undefined) return undefined;
  if (typeof scene !== 'number' || !Number.isSafeInteger(scene) || scene < 0) throw new Error('Choose a valid scene.');
  return scene;
}

export function registerMedia(media: MediaService, keys: MediaProviderCredentials, handle: (channel: string, action: (value: unknown) => unknown) => void) {
  let keyDialogOpen = false;
  const assertDialogClosed = () => {
    if (keyDialogOpen) throw new Error('Close the open media provider key dialog first.');
  };
  handle(mediaChannels.providers, () => keys.statuses());
  handle(mediaChannels.saveProviderKey, async (value) => {
    const { provider: name, replace } = record(value);
    const provider = stockProvider(name);
    if (typeof replace !== 'boolean') throw new Error('Choose save or replace.');
    assertDialogClosed();
    media.assertProviderIdle(provider);
    const status = keys.status(provider);
    if (!status.secureStorage) throw new Error('Unlock or configure a secure desktop keyring first.');
    if (Boolean(status.keySource) !== replace) throw new Error('The key configuration changed. Reopen Settings and try again.');
    keyDialogOpen = true;
    try {
      const key = await promptForKey(provider);
      media.assertProviderIdle(provider);
      return key === null ? keys.status(provider) : keys.save(provider, key);
    } finally { keyDialogOpen = false; }
  });
  handle(mediaChannels.removeProviderKey, (value) => {
    assertDialogClosed();
    const provider = stockProvider(value);
    media.assertProviderIdle(provider);
    return keys.remove(provider);
  });
  handle(mediaChannels.testProvider, (value) => {
    assertDialogClosed();
    return media.testProvider(stockProvider(value));
  });
  handle(mediaChannels.state, (id) => media.state(projectId(id)));
  handle(mediaChannels.plan, (id) => media.plan(projectId(id)));
  handle(mediaChannels.assign, (value) => {
    const { project, voice, scene, assets } = record(value);
    const index = sceneIndex(scene);
    if (index === undefined || (assets !== null && (!Array.isArray(assets) || assets.length > maxSceneClips))) {
      throw new Error('Choose a scene and a valid clip sequence.');
    }
    return media.assign({ project: projectId(project), voice: projectId(voice), scene: index,
      assets: assets === null ? null : assets.map(projectId) });
  });
  handle(mediaChannels.findAll, (value) => {
    const { project, voice, grants } = record(value);
    if (!Array.isArray(grants) || grants.length > maxFootageGrants) throw new Error('Select valid official sources.');
    return media.findAll(projectId(project), projectId(voice), grants.map((value) => {
      const { sourceId, permission, allowPromo } = record(value);
      if (typeof sourceId !== 'string' || !/^[a-f0-9]{64}$/.test(sourceId) || typeof allowPromo !== 'boolean') {
        throw new Error('Select a valid official source.');
      }
      return { sourceId, permission: bounded(permission, 800, 'reuse permission').trim(), allowPromo };
    }));
  });
  handle(mediaChannels.reviewBatch, (value) => {
    const { project, voice, ids, approve } = record(value);
    if (!Array.isArray(ids) || ids.length > maxBatchReview || typeof approve !== 'boolean') {
      throw new Error('Select valid clips and a review decision.');
    }
    return media.reviewBatch(projectId(project), projectId(voice), ids.map(projectId), approve);
  });
  handle(mediaChannels.discover, (value) => {
    const input = record(value);
    return media.discover(projectId(input.project), sceneIndex(input.scene), searchKeywords(input.keywords));
  });
  handle(mediaChannels.providerLink, (value) => {
    const provider = footageProviders.find((name) => name === value);
    if (!provider) throw new Error('Choose a supported footage provider.');
    return shell.openExternal(providerLinks[provider]);
  });
  handle(mediaChannels.progress, (id) => media.progress(projectId(id)));
  handle(mediaChannels.importVideo, async (value) => {
    const input = record(value);
    const project = projectId(input.project);
    const source = input.source ? publicUrl(bounded(input.source, 2048, 'source URL')).href : null;
    const permission = bounded(input.permission, 800, 'permission', true);
    const title = bounded(input.title, 200, 'title', true);
    const files = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Moving video', extensions: ['mp4', 'mov', 'webm', 'mkv'] }] });
    if (files.canceled || !files.filePaths[0]) return null;
    return media.importVideo(project, files.filePaths[0], title || basename(files.filePaths[0]).slice(0, 200), source, permission);
  });
  handle(mediaChannels.download, (value) => {
    const input = record(value);
    const candidate = input.candidateId ? bounded(input.candidateId, 64, 'candidate ID') : null;
    return media.download(projectId(input.project), candidate,
      candidate ? null : bounded(input.url, 2048, 'direct video URL'),
      candidate ? '' : bounded(input.title, 200, 'title'),
      candidate ? '' : bounded(input.permission, 800, 'reuse permission'), sceneIndex(input.scene), searchKeywords(input.keywords));
  });
  handle(mediaChannels.cancelRecording, (value) => media.cancelRecording(projectId(value)));
  handle(mediaChannels.record, (value) => {
    const input = record(value);
    const orientation = orientations.find((item) => item === input.orientation);
    if (!orientation || input.captureAllowed !== true) throw new Error('Confirm permission to capture and choose an orientation.');
    const zoom = input.zoom ?? 120;
    if (typeof zoom !== 'number' || !Number.isInteger(zoom) || zoom < 100 || zoom > 160) throw new Error('Choose a page scale of 100–160%.');
    const seconds = input.seconds ?? 8;
    if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < 3 || seconds > 12) throw new Error('Choose a recording duration of 3–12 seconds.');
    return media.record(projectId(input.project), publicUrl(bounded(input.url, 2048, 'public URL')).href,
      orientation, bounded(input.permission, 800, 'reuse permission', true), bounded(input.demo, 100, 'public tab label', true), seconds, zoom);
  });
  handle(mediaChannels.review, (value) => {
    const input = record(value);
    if (typeof input.approve !== 'boolean') throw new Error('Choose a review decision.');
    return media.review(projectId(input.project), projectId(input.id), input.approve, bounded(input.permission, 800, 'permission', true));
  });
}

export function previewResponse(media: MediaService, request: Request): Response {
  try {
    const url = new URL(request.url);
    if (url.hostname !== 'preview' || url.search || url.hash || request.method !== 'GET') return new Response(null, { status: 404 });
    const { path, size, contentType } = media.preview(url.pathname.slice(1));
    const range = request.headers.get('range');
    const match = range ? /^bytes=(\d+)-(\d*)$/.exec(range) : null;
    const start = match ? Number(match[1]) : 0;
    const end = match?.[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if ((range && !match) || start > end || start >= size) return new Response(null, { status: 416 });
    const headers: Record<string, string> = { 'Content-Type': contentType, 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1), 'Cache-Control': 'no-store' };
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream<Uint8Array>,
      { status: range ? 206 : 200, headers });
  } catch { return new Response(null, { status: 404 }); }
}
