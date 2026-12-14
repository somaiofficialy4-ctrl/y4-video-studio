import { motionRenderBusy } from './design/render.ts';
import { verifyWorkspaceLayout } from './workspace-smoke.ts';
import { PublishingQueue } from './publishing/queue.ts';
import { registerPublishingQueue } from './publishing/queue-ipc.ts';
import { YouTubeUpload } from './publishing/youtube-upload.ts';
import { smokeNavigation } from './smoke-navigation.ts';
import { AnalyticsThumbnails } from './growth/thumbnail-preview.ts';
import type { UnifiedView } from '../unified-analytics.ts';
import { liveAdapters, UnifiedAnalytics } from './growth/unified.ts';
import { TikTokAnalytics } from './growth/tiktok/service.ts';
import { OwnerSocial } from './growth/social.ts';
import { YouTubeAnalytics } from './growth/youtube.ts';
import { registerGrowth } from './growth/ipc.ts';
import { GrowthService } from './growth/service.ts';
import { operationChannels } from '../operations-contracts.ts';
import { CredentialStore } from './credentials.ts';
import { validRestoredName } from './operations/archive.ts';
import { authorizeDesktop, DriveAuth } from './operations/oauth.ts';
import { DriveClient } from './operations/drive.ts';
import { ProviderDashboard } from './operations/providers.ts';
import { Operations } from './operations/service.ts';
import { registerOperations } from './operations/ipc.ts';
import { ThumbnailService } from './publishing/thumbnails.ts';
import { PublishingService } from './publishing/packages.ts';
import { registerPublishing } from './publishing/ipc.ts';
import { ExportService } from './export/service.ts';
import { registerExport } from './export/ipc.ts';
import { productionContext } from './director/context.ts';
import { DirectorService } from './director/service.ts';
import { registerDirector } from './director/ipc.ts';
import { TypographyFonts } from './design/typography-fonts.ts';
import { TimelineService } from './timeline/service.ts';
import { registerTimeline } from './timeline/ipc.ts';
import { registerDesign } from './design/ipc.ts';
import { DesignService } from './design/service.ts';
import { ProofEngine } from './design/render.ts';
import { mediaResponse } from './design/files.ts';
import { flowUrl } from '../flow-contracts.ts';
import { FlowService } from './flow/service.ts';
import { registerFlow } from './flow/ipc.ts';
import { app, BrowserWindow, dialog, ipcMain, protocol, safeStorage, session } from 'electron';
import { execFileSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { smokeDesign } from './design/smoke.ts';
import { pathToFileURL } from 'node:url';
import { channels } from '../contracts.ts';
import { registerAi } from './ai-ipc.ts';
import { registerResearch } from './research/ipc.ts';
import { registerVoice } from './voice/ipc.ts';
import { VoiceService } from './voice/service.ts';
import { edgeAudio } from './voice/audio.ts';
import { MediaService } from './media/service.ts';
import { registerMedia, previewResponse } from './media/ipc.ts';
import { MediaProviderCredentials } from './media/provider-credentials.ts';
import { capturePage } from './media/record.ts';
import type { AiService } from './ai-service.ts';
import { StudioDatabase } from './database.ts';
import { inspectSystem } from './health.ts';
import * as validate from './validation.ts';

const smoke = process.argv.includes('--y4-smoke');
const operationsSmoke = smoke && process.env.Y4_VERIFY_OPERATIONS === '1' ? mkdtempSync(join(tmpdir(), 'y4-operations-smoke-')) : null;
const smokeDirectory = smoke ? mkdtempSync(join(tmpdir(), 'y4-smoke-')) : null;
const profileFlag = '--y4-restored=';
const requestedProfile = !smoke ? process.argv.find((value) => value.startsWith(profileFlag))?.slice(profileFlag.length) : undefined;
function workspace(path: string) {
  if (!isAbsolute(path) || !validRestoredName(path) || realpathSync(path) !== path ||
      !lstatSync(path).isDirectory() || !lstatSync(join(path, 'studio.sqlite')).isFile()) {
    throw new Error('The restored local workspace is unavailable.');
  }
  return path;
}
let invalidRequestedWorkspace = false;
if (smokeDirectory) app.setPath('userData', smokeDirectory);
else if (requestedProfile) {
  try { app.setPath('userData', workspace(requestedProfile)); }
  catch { invalidRequestedWorkspace = true; }
}
const secondary = !!requestedProfile && app.getPath('userData') === requestedProfile;
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'y4-media', privileges: { standard: true, secure: true, stream: true, corsEnabled: true } }]);

let productionTimer: ReturnType<typeof setInterval> | undefined;
let window: BrowserWindow | null = null;
let database: StudioDatabase | undefined;
let ai: AiService | undefined;
let voice: VoiceService | undefined;
let media: MediaService | undefined;
let design: DesignService | undefined;
let exportsService: ExportService | undefined;
let thumbnails: ThumbnailService | undefined;
let publishingQueue: PublishingQueue | undefined;
let publishing: PublishingService | undefined;
let operations: Operations | undefined;
let proofEngine: ProofEngine | undefined;
const page = join(__dirname, 'index.html');
const pageUrl = pathToFileURL(page).href;

let layoutFixture: UnifiedView | undefined;
let analyticsThumbnails: AnalyticsThumbnails | undefined;

function registerHandlers(db: StudioDatabase, dataPath: string): void {
  let pendingHealth: ReturnType<typeof inspectSystem> | undefined;
  function handle(channel: string, action: (input: unknown) => unknown): void {
    ipcMain.handle(channel, (event, value: unknown) => {
      const frame = event.senderFrame;
      if (event.sender !== window?.webContents || !frame || frame.parent || frame.url !== pageUrl) {
        throw new Error('Untrusted request.');
      }
      return action(value);
    });
  }
  ai = registerAi(db, dataPath, handle);
  const audio = edgeAudio(app.getAppPath());
  voice = new VoiceService(db, join(dataPath, 'voiceovers'), smoke ? {
    ...audio,
    async synthesize(_input, output) {
      const sample = process.env.Y4_VOICE_SMOKE_SAMPLE;
      if (sample) copyFileSync(sample, output);
      else execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=8', output], { timeout: 7000 });
    },
  } : audio, smokeDirectory ? {
    async synthesizeSpeech(_voice, _text, _style, sample) {
      const fixture = join(smokeDirectory, sample ? 'gemini-test.wav' : 'gemini-narration.wav');
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=sample_rate=24000:duration=${sample ? 6 : 58}`,
        '-ac', '1', '-c:a', 'pcm_s16le', fixture], { timeout: 12_000 });
      return readFileSync(fixture);
    },
    noteSpeechCache() {},
  } : ai);
  registerVoice(voice, handle);
  const providerKeys = new MediaProviderCredentials(dataPath, safeStorage, smoke ? {} : undefined);
  media = new MediaService(db, join(dataPath, 'media'),
    (url, orientation, folder, demo, navigate, progress, options) => capturePage(url, orientation, folder, demo, undefined, navigate, progress, options), undefined,
    smokeDirectory ? {
      search: async (query) => query === 'smartphone' ? [{
        id: 'smoke-smartphone', title: 'Smartphone footage fixture', page: 'https://commons.wikimedia.org/wiki/File:Smoke.webm',
        download: 'https://upload.wikimedia.org/smoke.mp4', license: 'Fixture reuse license', attribution: 'Smoke fixture',
      }] : [],
      robots: async () => {},
      response: async (url) => ({ status: 200, url, type: 'video/mp4',
        bytes: readFileSync(process.env.Y4_MEDIA_SMOKE_CLIP ?? join(smokeDirectory, 'video-fixture.mp4')) }),
    } : undefined, providerKeys);
  registerMedia(media, providerKeys, handle);
  proofEngine = new ProofEngine(join(__dirname, 'motion'));
  const timeline = new TimelineService(db, media, voice);
  const typographyFonts = new TypographyFonts(join(dataPath, 'typography-fonts'), join(__dirname, 'typography-fonts.py'));
  registerTimeline(timeline, handle, (id) => !!typographyFonts.get(id));
  design = new DesignService(db, media, voice, join(dataPath, 'brand'), proofEngine, timeline, typographyFonts);
  const director = new DirectorService(db, design, media, timeline, voice);
  registerDirector(director, handle);
  productionTimer = setInterval(() => {
    try {
      if (exportShutdown || motionRenderBusy() ||
          exportsService?.isBusy() || operations?.isBusy()) return;
      director.advanceAutomatic();
    } catch { /* A workspace can be closed or restored between ticks. */ }
  }, 3_000).unref();

  app.once('will-quit', () => {
    clearInterval(productionTimer);
    productionTimer = undefined;
  });
  exportsService = new ExportService(db, design, director, join(__dirname, 'motion'));
  registerExport(exportsService, handle, smokeDirectory ? async () => ({ canceled: false, filePaths: [smokeDirectory] }) : undefined);
  exportsService.resume();
  thumbnails = new ThumbnailService(db, design, media, exportsService, join(dataPath, 'thumbnails'), join(__dirname, 'motion'));
  publishing = new PublishingService(db, design, media, exportsService, thumbnails, smoke ? undefined : ai);
  const youtube = new YouTubeAnalytics(new CredentialStore(join(dataPath, 'youtube.credential'),
    safeStorage, 'YouTube', (value) => value));
  const owners = new OwnerSocial(new CredentialStore(join(dataPath, 'social.credential'),
    safeStorage, 'Social analytics', (value) => value));
  const tiktok = new TikTokAnalytics(new CredentialStore(join(dataPath, 'tiktok-oauth.credential'),
    safeStorage, 'TikTok OAuth', (value) => value));
  const adapters = liveAdapters(youtube, owners);
  let unified: UnifiedAnalytics;
  try { unified = new UnifiedAnalytics(join(dataPath, 'owner-analytics.sqlite'), adapters, !smoke); }
  catch {
    console.error('The local owner analytics cache could not be opened.');
    unified = new UnifiedAnalytics(':memory:', adapters, false);
  }
  if (!smoke) analyticsThumbnails = new AnalyticsThumbnails((id) => unified.hasYouTubeThumbnail(id));
  app.once('will-quit', () => unified.close());
  registerGrowth(new GrowthService(db), youtube, owners, tiktok, unified, !smoke, handle,
    smokeDirectory ? (format) => join(smokeDirectory, 'growth.' + format) : undefined,
    smoke ? () => layoutFixture : undefined);
  const uploader = new YouTubeUpload(new CredentialStore(join(dataPath, 'youtube-publishing.credential'),
    safeStorage, 'YouTube publishing', (value) => value));
  publishingQueue = new PublishingQueue(db, publishing, uploader, !smoke);
  registerPublishingQueue(publishingQueue, uploader, !smoke, handle);
  registerPublishing(thumbnails, publishing, handle, smokeDirectory ? async () => ({ canceled: false, filePaths: [smokeDirectory] }) : undefined);
  const services = { voice, media, timeline, design, director };
  ai.setProductionSnapshot((project) => productionContext(db, services, project));
  registerDesign(design, handle, smokeDirectory ? async () => ({
    canceled: false, filePaths: [join(smokeDirectory, 'design-logo.png')],
  }) : undefined, smokeDirectory ? async () => ({
    canceled: false, filePaths: [join(__dirname, 'typography-fonts', 'orbitron.ttf')],
  }) : undefined);
  const flow = new FlowService(db, media);
  const assets = { exports: exportsService, thumbnails, publishing };
  const makeOperations = (studio: StudioDatabase, root: string, restored: boolean) =>
    new Operations(studio, root, new DriveAuth(new CredentialStore(join(root, 'drive.credential'),
      safeStorage, 'Google Drive', (value) => value)), new DriveClient(),
      new ProviderDashboard(studio, ai!, flow, providerKeys), assets, restored);
  const primaryOperations = makeOperations(db, dataPath, secondary);
  operations = primaryOperations;
  let archivePicks = 0;
  let fixtureDb: StudioDatabase | undefined;
  let workspaceArgs = process.argv.slice(1);
  const fixture = operationsSmoke ? {
    folder: () => archivePicks === 2 ? undefined : operationsSmoke,
    archive: () => ++archivePicks === 1 ? undefined : primaryOperations.state().archive,
  } : undefined;
  const switchWorkspace = (path?: string) => {
    const args = workspaceArgs.filter((part) => !part.startsWith(profileFlag));
    if (path) args.push(profileFlag + workspace(path));
    if (operationsSmoke) {
      // Verify the actual selected database and both IPC transitions while keeping the isolated smoke process alive.
      workspaceArgs = args;
      fixtureDb?.close();
      fixtureDb = path ? new StudioDatabase(join(path, 'studio.sqlite')) : undefined;
      const selected = workspaceArgs.find((part) => part.startsWith(profileFlag))?.slice(profileFlag.length);
      operations = selected && fixtureDb ? makeOperations(fixtureDb, selected, true) : primaryOperations;
      for (const channel of Object.values(operationChannels)) ipcMain.removeHandler(channel);
      registerOperations(operations, handle, switchWorkspace, fixture);
      return;
    }
    if (smoke) throw new Error('Workspace relaunch is disabled in smoke tests.');
    app.relaunch({ args });
    app.quit();
  };
  registerOperations(operations, handle, switchWorkspace, fixture);
  operations.startScheduler();
  registerFlow(flow, handle, smokeDirectory ? {
    open: async (url) => { if (url !== flowUrl) throw new Error('Unexpected Flow URL.'); },
    pick: async () => ({ canceled: false, filePaths: [join(smokeDirectory, 'flow-fixture.png')] }),
  } : undefined);
  registerResearch(db, ai, handle, smoke ? { get: async (url) => ({
    url,
    type: 'application/rss+xml',
    body: '<rss><channel><item><title>AI desktop feed fixture</title><link>https://github.blog/fixture</link>' +
      '<description>Example publisher excerpt for testing local research.</description>' +
      '<pubDate>' + new Date().toUTCString() + '</pubDate></item></channel></rss>',
  }) } : undefined, voice, media);
  handle(channels.workflows, () => db.workflows());
  handle(channels.saveWorkflow, (input) => {
    const { id, state } = validate.record(input);
    return db.saveWorkflow(validate.projectId(id), validate.workflow(state));
  });
  handle(channels.list, () => db.list());
  handle(channels.open, (id) => db.open(validate.projectId(id)));
  handle(channels.create, (input) => db.create(validate.brief(input)));
  handle(channels.save, (input) => db.save(validate.projectUpdate(input)));
  handle(channels.getSettings, () => db.getSettings());
  handle(channels.saveSettings, (input) => db.saveSettings(validate.settings(input)));
  handle(channels.health, () => {
    pendingHealth ??= inspectSystem(dataPath).finally(() => { pendingHealth = undefined; });
    return pendingHealth;
  });
}

async function launch(): Promise<void> {
  if (invalidRequestedWorkspace) throw new Error('The restored workspace is unavailable. Launch normally to open the original workspace.');
  const dataPath = app.getPath('userData');
  database = new StudioDatabase(join(dataPath, 'studio.sqlite'));
  registerHandlers(database, dataPath);

  const desktopSession = session.fromPartition('y4-local');
  desktopSession.protocol.handle('y4-media', (request) => {
    try {
      const url = new URL(request.url);
      const timeFragment = /^#t=\d+(?:\.\d+)?(?:,\d+(?:\.\d+)?)?$/;
      if (design && url.hostname === 'design' && !url.search && (!url.hash || timeFragment.test(url.hash))) {
        const parts = url.pathname.slice(1).split('/');
        const response = mediaResponse(design.file(parts), request);
        if (parts[0] === 'font') response.headers.set('Access-Control-Allow-Origin', 'null');
        return response;
      }
      if (analyticsThumbnails && url.hostname === 'analytics' && !url.search && !url.hash) {
        return analyticsThumbnails.response(url.pathname.slice(1));
      }
      if (thumbnails && url.hostname === 'publication' && !url.search && !url.hash) {
        return mediaResponse(thumbnails.file(url.pathname.slice(1).split('/')), request);
      }
      if (media) return previewResponse(media, request);
    } catch { /* File is unavailable. */ }
    return new Response(null, { status: 404 });
  });
  desktopSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  desktopSession.setPermissionCheckHandler(() => false);
  desktopSession.on('will-download', (event) => event.preventDefault());
  window = new BrowserWindow({
    width: 1280, height: 840, minWidth: 580, minHeight: 520,
    show: false, autoHideMenuBar: true, backgroundColor: '#0B1120',
    webPreferences: {
      session: desktopSession, preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, spellcheck: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('will-frame-navigate', (event) => event.preventDefault());
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.once('ready-to-show', () => window?.show());
  window.on('closed', () => { window = null; });
  await window.loadFile(page);

  if (smoke) {
    const result = await window.webContents.executeJavaScript(`
      (async () => {
        if (typeof require !== 'undefined') throw new Error('Node exposed in renderer');
        async function waitFor(read, label = 'Expected interface state') {
          for (let attempt = 0; attempt < 100; attempt++) {
            const result = read();
            if (result) return result;
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          throw new Error(label + ' did not appear');
        }
        function button(label) {
          return [...document.querySelectorAll('button')].find(button => button.textContent === label || button.getAttribute('aria-label') === label);
        }
        ${smokeNavigation}
        function edit(element, value) {
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value);
          element.dispatchEvent(new Event('input', { bubbles: true }));
        }
        await waitFor(() => document.querySelector('h1')?.textContent === 'Dashboard');
        (await waitFor(() => button('Create Content'))).click();
        const title = await waitFor(() => document.querySelector('.form input'));
        edit(title, 'Desktop smoke test');
        button('Create project').click();
        await waitFor(() => button('Save project'));
        edit(await waitFor(() => document.querySelector('.form textarea')), 'Verified');
        button('Save project').click();
        await waitFor(() => [...document.querySelectorAll('[role=status]')].some(node => node.textContent === 'Project saved locally.'));
        button('Next').click();
        await waitFor(() => button('Save draft'), 'Embedded script stage');
        if (document.querySelector('h1')?.textContent !== 'Create Content') throw new Error('Script stage left the unified workspace');
        button('My Projects').click();
        (await waitFor(() => document.querySelector('.project-list button'))).click();
        await waitFor(() => document.querySelector('[aria-current="step"]')?.textContent === 'Script & Storyboard');
        button('Back').click();
        await waitFor(() => document.querySelector('textarea')?.value === 'Verified');
        const productionId = (await window.studio.list())[0].id;
        for (const stage of document.querySelectorAll('.production-steps button')) {
          stage.click();
          await waitFor(() => stage.getAttribute('aria-current') === 'step', stage.textContent);
          if (document.querySelector('.project-workflow h2')?.textContent !== 'Desktop smoke test') throw new Error('Project changed between stages');
        }
        edit(document.querySelector('.workflow-mode select'), 'Automatic');
        document.querySelector('.workflow-mode select').dispatchEvent(new Event('change', { bubbles: true }));
        (await waitFor(() => button('Start automatic production'), 'Automatic mode')).click();
        await waitFor(() => button('Stop automatic production'), 'Started automatic production');
        if (!(await window.studioDirector.state(productionId))?.steps.length) throw new Error('Automatic mode did not create a real Director plan');
        button('Pause workspace').click();
        await waitFor(() => button('Resume workspace'));
        button('My Projects').click();
        (await waitFor(() => document.querySelector('.project-list button'))).click();
        (await waitFor(() => button('Resume workspace'), 'Persisted pause')).click();
        await waitFor(() => button('Pause workspace'), 'Resumed workspace');
        (await waitFor(() => button('Stop automatic production'), 'Persisted automatic production')).click();
        await waitFor(() => button('Start automatic production'), 'Cancellation');
        document.querySelector('.production-steps button').click();
        await waitFor(() => document.querySelector('textarea')?.value === 'Verified', 'Saved brief');
        const settings = await window.studio.getSettings();
        const health = await window.studio.health();
        if ((await window.studio.list()).length !== 1 ||
            settings.mode !== 'Approval' || !health.logicalCpus) throw new Error('IPC verification failed');
        await tool('AI Assistant');
        await waitFor(() => button('New conversation'));
        button('New conversation').click();
        await waitFor(() => document.querySelector('.composer textarea'));
        if (!button('Send').disabled) throw new Error('Empty conversation send enabled');
        await tool('AI Memory');
        await waitFor(() => button('Approve'));
        button('Approve').click();
        await waitFor(() => document.querySelector('[role=status]')?.textContent === 'Approved memory saved.');
        await tool('API Usage');
        await waitFor(() => document.body.textContent.includes('No requests recorded.'));
        button('Settings').click();
        await waitFor(() => button('Test Connection'));
        const aiStatus = await window.studioAi.geminiStatus();
        if (aiStatus.keyStored || aiStatus.confirmedFree || !button('Test Connection').disabled ||
            Object.keys(window.studioAi).some(name => /readkey|getkey|exportkey/i.test(name))) {
          throw new Error('Gemini safety defaults failed');
        }
        await waitFor(() => button('Test Pixabay Connection'));
        const mediaProviders = await window.studioMedia.providers();
        if (mediaProviders.length !== 2 || mediaProviders.some(({ keySource }) => keySource !== null) ||
            !button('Test Pixabay Connection').disabled || !button('Test Pexels Connection').disabled ||
            !button('Remove Pixabay Key').disabled || !button('Remove Pexels Key').disabled ||
            !button('Save Pixabay Key') || !button('Save Pexels Key')) {
          throw new Error('Media provider settings did not show the expected defaults.');
        }
        await tool('Trending Topics');
        await waitFor(() => document.body.textContent.includes('AI desktop feed fixture'));
        button('Create project').click();
        await waitFor(() => document.body.textContent.includes('Source links and excerpts from the selected news topic'));
        await tool('AI Assistant');
        const composer = await waitFor(() => document.querySelector('.composer textarea'), 'Saved research composer');
        edit(composer, 'Show saved research AI desktop feed fixture');
        (await waitFor(() => button('Send')?.disabled === false && button('Send'), 'Enabled research send button')).click();
        await waitFor(() => document.querySelector('.assistant-action details summary')?.textContent?.includes('AI desktop feed fixture'),
          'Saved research result');
        if (!document.body.textContent.includes('1 cited source')) throw new Error('Saved research citations were not rendered');
        await tool('Script Editor');
        await waitFor(() => button('Save draft'));
        const narrative = [...document.querySelectorAll('.script-section textarea')];
        edit(narrative[0], 'Ma ogtahay waxa telefoonka ku cusub?');
        edit(narrative[1], 'Qodobkani wuxuu ka hadlayaa tijaabada muuqaalka.');
        edit(narrative[2], 'La wadaag asxaabtaada.');
        button('Save draft').click();
        await waitFor(() => document.querySelector('[role=status]')?.textContent === 'Saved version 1 · draft');
        button('Approve script').click();
        await waitFor(() => document.querySelector('[role=status]')?.textContent === 'Saved version 2 · approved');
        button('Open Voice Studio').click();
        (await waitFor(() => button('Generate Voiceover'), 'Approved voice generation control')).click();
        const player = await waitFor(() => document.querySelector('audio'), 'Voiceover player');
        player.muted = true;
        await player.play();
        await waitFor(() => player.currentTime > 0.1, 'Audio playback');
        player.pause();
        player.currentTime = 0.4;
        await waitFor(() => !player.seeking && Math.abs(player.currentTime - 0.4) < 0.05, 'Voiceover seek');
        if (!Number.isFinite(player.duration) || player.duration < 1) throw new Error('Missing audio duration');
        button('Approve Voiceover').click();
        await waitFor(() => document.body.textContent.includes('Voiceover approved.'), 'Voiceover approval');
        return 'Phases 1–3 workflows and Phase 4 voice generation, duration, playback, seek, and approval verified';
      })()
    `);
    console.log(result);
    if (process.env.Y4_ANALYTICS_PREVIEWS) await verifyWorkspaceLayout(window, process.env.Y4_ANALYTICS_PREVIEWS);
    const fixtureProject = database.list().find(({ title }) => title === 'AI desktop feed fixture');
    if (!fixtureProject || !media || !smokeDirectory) throw new Error('Media smoke project was not created.');
    const clip = process.env.Y4_MEDIA_SMOKE_CLIP ?? join(smokeDirectory, 'video-fixture.mp4');
    if (!process.env.Y4_MEDIA_SMOKE_CLIP) {
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:duration=2',
        '-c:v', 'libx264', '-threads', '1', clip], { timeout: 9000 });
    }
    const sample = await media.importVideo(fixtureProject.id, clip, 'Tijaabada muuqaalka media playback fixture', null, '');
    const playback = await window.webContents.executeJavaScript(`
      (async () => {
        async function waitFor(test, label = 'Media playback interface') {
          for (let i = 0; i < 140; i++) {
            const value = test();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 30));
          }
          throw new Error(label + ' did not become ready');
        }
        const button = (title) => [...document.querySelectorAll('button')].find(node => node.textContent === title);
        ${smokeNavigation}
        await tool('Media Library');
        (await waitFor(() => button('Plan scenes') && !button('Plan scenes').disabled && button('Plan scenes'))).click();
        await waitFor(() => document.body.textContent.includes('Missing approved moving footage'));
        const select = await waitFor(() => [...document.querySelectorAll('select')].find(node => [...node.options].some(option => option.value === '${sample.id}')));
        select.value = '${sample.id}'; select.dispatchEvent(new Event('change', { bubbles: true }));
        const video = await waitFor(() => document.querySelector('video'));
        video.muted = true;
        await video.play();
        await waitFor(() => video.currentTime > 0.15);
        video.pause();
        video.currentTime = 0.55;
        await waitFor(() => !video.seeking && Math.abs(video.currentTime - 0.55) < 0.05);
        if (!button('Approve clip').disabled || !document.body.textContent.includes('Reuse rights unverified')) throw new Error('Media rights gate was bypassed');
        const permission = [...document.querySelectorAll('label')].find(label =>
          label.textContent.includes('Verified reuse permission')).querySelector('input');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(permission, 'Owned smoke fixture');
        permission.dispatchEvent(new Event('input', { bubbles: true }));
        (await waitFor(() => !button('Approve clip').disabled && button('Approve clip'))).click();
        await waitFor(() => document.body.textContent.includes('Clip approved. Suggested for 1 scene.'), 'Approval suggestion');
        (await waitFor(() => !button('Plan scenes').disabled && button('Plan scenes'))).click();
        const row = await waitFor(() => [...document.querySelectorAll('article')].find(node =>
          node.textContent.includes('Qodobkani') && node.querySelector('.scene-clips')), 'Automatic scene assignment');
        if (!row.textContent.includes('Tijaabada muuqaalka media playback fixture')) throw new Error('Relevant coverage is missing');
        await tool('Storyboard');
        (await waitFor(() => button('Remove clip 1'), 'Manual removal')).click();
        const choose = await waitFor(() => {
          const scene = [...document.querySelectorAll('article')].find(node => node.textContent.includes('Qodobkani'));
          return scene && [...scene.querySelectorAll('select')].find(node => [...node.options].some(option => option.value === '${sample.id}'));
        }, 'Manual assignment');
        choose.value = '${sample.id}'; choose.dispatchEvent(new Event('change', { bubbles: true }));
        const framing = await waitFor(() => document.querySelector('article select option[value=portrait]')?.parentElement, 'Framing selector');
        framing.value = 'portrait'; framing.dispatchEvent(new Event('change', { bubbles: true }));
        const preview = await waitFor(() => document.querySelector('video.scene-preview.portrait'), 'Portrait preview');
        preview.closest('details').open = true;
        preview.muted = true;
        await preview.play();
        await waitFor(() => preview.currentTime > 0.15);
        preview.pause();
        (await waitFor(() => button('Find footage for all scenes') && !button('Find footage for all scenes').disabled &&
          button('Find footage for all scenes'), 'All-scenes search')).click();
        (await waitFor(() => button('Select recommended clips'), 'Batch recommendations')).click();
        (await waitFor(() => button('Approve selected and assign') && !button('Approve selected and assign').disabled &&
          button('Approve selected and assign'), 'Batch approval')).click();
        await waitFor(() => [...document.querySelectorAll('article')].some(node =>
          node.textContent.includes('telefoonka') && node.querySelector('.scene-clips')?.textContent.includes('Smartphone footage fixture')),
        'Automatically assigned batch footage');
        return 'Phase 5 verified missing footage and coverage, playback and seek, rights gating, approval suggestions, manual reassignment, portrait playback, all-scenes discovery, and batch approval and assignment';
      })()
    `);
    console.log(playback);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=white:s=320x180', '-frames:v', '1', '-threads', '1',
      '-update', '1', join(smokeDirectory, 'flow-fixture.png')], { timeout: 9000 });
    const flowSmoke = await window.webContents.executeJavaScript(`
      (async () => {
        const project = '${fixtureProject.id}';
        const api = window.studioFlow;
        const button = (label) => [...document.querySelectorAll('button')].find(node => node.textContent === label);
        async function waitFor(read) {
          for (let i = 0; i < 120; i++) {
            const value = read();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 30));
          }
          throw new Error('Flow smoke interface did not become ready.');
        }
        ${smokeNavigation}
        await tool('Google Flow Studio');
        await waitFor(() => button('Prepare prompt and estimate'));
        const state = await api.state(project);
        if (state.scenes.length !== 3 || (await api.credits()).balance !== null) throw new Error('Flow defaults failed.');
        const draft = { project, revision: state.revision, scene: null, purpose: 'thumbnail',
          model: 'banana-lite', seconds: 0, resolution: '360p', visualDirection: '' };
        const estimate = await api.prepare(draft);
        if (estimate.credits !== 0 || !estimate.prompt.includes('Ma ogtahay')) throw new Error('Flow prompt estimate failed.');
        let rejected = false;
        try { await api.approve({ ...draft, credits: 0 }); } catch { rejected = true; }
        if (!rejected) throw new Error('Flow confirmation gate failed.');
        const job = await api.approve({ ...draft, credits: 0, confirmed: true });
        const target = { project, id: job.id };
        await api.open(target);
        await api.settle({ ...target, used: true });
        if (!await api.importMedia({ ...target, authorized: true })) throw new Error('Flow fixture import failed.');
        const asset = (await window.studioMedia.state(project)).assets.find(item => item.flow?.requestId === job.id);
        if (!asset || asset.status !== 'pending') throw new Error('Flow import provenance failed.');
        button('Open Media Library').click();
        const select = await waitFor(() => [...document.querySelectorAll('select')].find(node =>
          [...node.options].some(option => option.value === asset.id)));
        select.value = asset.id;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await waitFor(() => document.querySelector('img.media-preview')?.naturalWidth === 854);
        button('Approve media').click();
        await waitFor(() => document.querySelector('[role=status]')?.textContent === 'Media approved.');
        return 'Flow Studio verified prompt pricing, explicit approval, browser handoff stub, local PNG import, preview and review without contacting Google';
      })()
    `);
    console.log(flowSmoke);

    if (process.env.Y4_VERIFY_RESEARCH === '1') {
      const researchSmoke = await window.webContents.executeJavaScript(`
        (async () => {
          ${smokeNavigation}

          const wait = async (read, label) => {
            for (let attempt = 0; attempt < 240; attempt++) {
              const result = read();
              if (result) return result;
              await new Promise(resolve => setTimeout(resolve, 30));
            }
            throw new Error(label + ' did not appear');
          };

          const check = (condition, message) => {
            if (!condition) throw new Error(message);
          };

          const button = (name, root = document) =>
            [...root.querySelectorAll('button')]
              .find(node => node.textContent.trim() === name);

          const edit = (element, value) => {
            Object.getOwnPropertyDescriptor(
              Object.getPrototypeOf(element), 'value'
            ).set.call(element, value);
            element.dispatchEvent(new Event(
              element.tagName === 'SELECT' ? 'change' : 'input',
              { bubbles: true }
            ));
          };

          const project = (await window.studio.list())
            .find(item => item.title === 'AI desktop feed fixture')?.id;

          check(project, 'Research smoke project missing');

          await tool('Research Center');

          const panel = await wait(
            () => document.querySelector(
              '[aria-label="Gemini Deep Research"]'
            ),
            'Deep Research panel'
          );

          const topic = 'Batch 04B local research fixture';
          const reportText = 'Synthetic research fixture. Independent verification required.';
          const sourceUrl = 'https://example.com/research-fixture';

          const topicInput = await wait(
            () => document.querySelector('input[placeholder="Example: AI news or a software comparison"]'),
            'Research topic'
          );

          edit(topicInput, topic);

          await wait(
            () => panel.querySelector('textarea[readonly]')?.value.includes(topic),
            'Research brief'
          );

          const report = panel.querySelector(
            'textarea[placeholder="Paste the complete Gemini Deep Research report here."]'
          );

          const links = panel.querySelector(
            'textarea[placeholder="Up to twelve public HTTPS source URLs, one per line."]'
          );

          const consent = panel.querySelector('input[type=checkbox]');
          const submit = () => button('Import Deep Research report', panel);

          check(report && links && consent && submit(),
            'Import controls missing');

          edit(report, reportText);
          edit(links, sourceUrl);

          check(submit().disabled, 'Import enabled without consent');

          consent.click();

          await wait(() => !submit().disabled, 'Authorized import');

          edit(report, reportText + ' Changed.');

          await wait(
            () => !consent.checked && submit().disabled,
            'Consent reset after report change'
          );

          edit(report, reportText);

          await new Promise(resolve => setTimeout(resolve, 100));

          check(!consent.checked && submit().disabled,
            'Previous consent was restored after reverting report');

          consent.click();

          await wait(() => !submit().disabled, 'Fresh consent');

          submit().click();

          await wait(
            () => [...document.querySelectorAll('.research-row')]
              .find(node => node.textContent.includes(topic) &&
                node.textContent.includes('Manual browser import') &&
                node.textContent.includes('Unverified')),
            'Saved unverified report'
          );

          const scopes = await Promise.all([
            window.studioResearch.reports(null),
            ...(await window.studio.list()).map(
              item => window.studioResearch.reports(item.id)
            )
          ]);

          const saved = scopes.flat().find(
            item => item.query === topic && item.deepResearch
          );

          check(saved?.deepResearch.text === reportText,
            'Original imported report was not preserved');

          check(saved.deepResearch.method === 'manual-browser-import',
            'Incorrect import provenance');

          check(saved.claims.length === 0 &&
            saved.sources.length === 1 &&
            saved.sources[0].excerpt === '' &&
            saved.sources[0].kind === 'user-link',
            'Imported research was incorrectly treated as verified evidence');

          await tool('Script Editor');

          const picker = await wait(
            () => [...document.querySelectorAll('select')]
              .find(node => [...node.options].some(
                option => option.value === project
              )),
            'Script project picker'
          );

          edit(picker, project);

          await wait(
            () => button('Fact Check') &&
              !button('Fact Check').disabled,
            'Standalone Fact Check button'
          );

          button('Fact Check').click();

          await wait(
            () => [...document.querySelectorAll('h2')]
              .some(node => node.textContent === 'Script Fact Check'),
            'Fact Check workspace'
          );

          const state = await window.studioContent.state(project);

          check(state.script?.state === 'approved' &&
            !state.script.imported,
            'Standalone approved script missing');

          const claim = state.claims[0];

          check(claim?.evidenceToken,
            'Revision-bound claim evidence token missing');

          const card = await wait(
            () => [...document.querySelectorAll('section.card')]
              .find(node => node.querySelector('.user-text')?.textContent === claim.text),
            'Claim review card'
          );

          const details = card.querySelector('details');
          details.open = true;

          const form = details.querySelector('form');
          const fields = form.querySelectorAll('input');

          edit(fields[0], sourceUrl);
          edit(fields[1], 'Synthetic local evidence fixture');
          edit(form.querySelector('textarea'),
            'Synthetic passage for local integration testing only.');

          button('Add source', form).click();

          await wait(
            () => card.textContent.includes('Source saved.'),
            'Manual claim evidence'
          );

          const supporting = await wait(
            () => card.querySelector('.source-list input[type=checkbox]'),
            'Supporting source checkbox'
          );

          supporting.click();

          edit(card.querySelector('select'), 'verified');

          await wait(
            () => !button('Save claim review', card).disabled,
            'Enabled claim review'
          );

          button('Save claim review', card).click();

          await wait(
            () => card.textContent.includes('Claim review saved.'),
            'Saved claim review'
          );

          const reviewed = (await window.studioContent.state(project))
            .claims.find(item => item.id === claim.id);

          check(reviewed?.status === 'verified' &&
            reviewed.reviewed?.reviewer === 'local-editor' &&
            reviewed.evidenceToken !== claim.evidenceToken,
            'Claim review persistence or evidence token rotation failed');

          const rejected = await window.studioContent.markClaim({
            project,
            revision: state.script.revision,
            claim: claim.id,
            status: 'verified',
            excluded: false,
            note: 'Stale token replay fixture',
            supporting: [sourceUrl],
            evidenceToken: claim.evidenceToken
          }).then(() => false, () => true);

          check(rejected, 'Stale evidence token was accepted');

          button('Return to previous workspace').click();

          await wait(() => button('Fact Check'), 'Script Editor return');

          return 'Batch 04B Electron smoke verified Deep Research consent reset, local import, unverified provenance, standalone Fact Check, saved verdict and stale evidence rejection.';
        })()
      `);
      console.log(researchSmoke);
    }

    if (!voice || !design || !proofEngine) throw new Error('Design services unavailable.');
    await smokeDesign({ window, page, directory: smokeDirectory, database, media, voice, design, proofEngine });
    if (operationsSmoke) {
      const result = await window.webContents.executeJavaScript(`
        (async () => {
          ${smokeNavigation}
          const api = window.studioOperations;
          const button = (name) => [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === name);
          const state = await api.state();
          if (state.active || state.providers.length !== 8) throw new Error('Operation defaults failed.');
          await tool('Drive & Backups');
          for (let attempts = 0; attempts < 160 && !button('Create local backup'); attempts++) await new Promise((resolve) => setTimeout(resolve, 50));
          if (!button('Create local backup')) throw new Error('Drive UI did not render.');
          await api.backup({ includeMedia: true });
          const rejected = await api.restore({ confirmed: false }).then(() => false, () => true);
          if (!rejected) throw new Error('Restore confirmation was bypassed.');
          const wait = async (read, label) => {
            for (let attempts = 0; attempts < 200; attempts++) {
              const value = read();
              if (value) return value;
              await new Promise((resolve) => setTimeout(resolve, 40));
            }
            throw new Error(label + ' did not become ready. ' + (document.querySelector('[role=alert]')?.textContent ?? ''));
          };
          const notice = (phrase) => [...document.querySelectorAll('[role=status]')].some((item) => item.textContent.includes(phrase));
          const startRestore = async () => {
            const consent = [...document.querySelectorAll('label')].find((row) => row.textContent.includes('I explicitly authorize'));
            if (!consent.querySelector('input').checked) consent.querySelector('input').click();
            (await wait(() => button('Restore local backup to new workspace')?.matches(':enabled') &&
              button('Restore local backup to new workspace'), 'Restore action')).click();
          };
          for (const picker of ['archive', 'destination']) {
            await startRestore();
            await wait(() => notice('Restore cancelled'), picker + ' cancellation');
            if (button('Open restored workspace')) throw new Error('A cancelled restore displayed a new workspace.');
          }
          await startRestore();
          const open = await wait(() => button('Open restored workspace')?.matches(':enabled') && button('Open restored workspace'), 'Open restored workspace');
          const path = (await api.state()).restored;
          if (!path || !document.querySelector('[aria-label="Restored workspace ready"] code')?.textContent.includes(path)) {
            throw new Error('The verified workspace path is missing from the restore result.');
          }
          if (await api.original({ confirmed: true }).then(() => true, () => false)) throw new Error('Return should be blocked in the original workspace.');
          open.click();
          const back = await wait(() => button('Return to original workspace')?.matches(':enabled') &&
            button('Return to original workspace'), 'Return to original workspace');
          const opened = await api.state();
          if (!opened.secondary || opened.workspace !== path || !document.querySelector('[aria-label="Active restored workspace"] code')?.textContent.includes(path)) {
            throw new Error('The selected restored workspace did not open.');
          }
          back.click();
          await wait(() => !button('Return to original workspace') && button('Open restored workspace'), 'Original workspace');
          const original = await api.state();
          if (original.secondary || original.restored !== path || !original.archive) throw new Error('The original workspace was not preserved.');
          await tool('Subscriptions & APIs');
          for (let attempts = 0; attempts < 160 && !button('Google AI Plus'); attempts++) await new Promise((resolve) => setTimeout(resolve, 50));
          if (!button('Google AI Plus')) throw new Error('Subscriptions UI did not render.');
          return path;
        })()
      `);
      const restored = new StudioDatabase(join(result, 'studio.sqlite'));
      try {
        if (restored.list().length !== database.list().length) throw new Error('Restored projects differ.');
      } finally { restored.close(); }
      const grant = await authorizeDesktop({ id: 'test.apps.googleusercontent.com', secret: 'test' }, async (url) => {
        const query = new URL(url).searchParams;
        const callback = new URL(query.get('redirect_uri')!);
        callback.search = new URLSearchParams({ code: 'local-fixture-code', state: 'a'.repeat(64) }).toString();
        if ((await fetch(callback)).status !== 400) throw new Error('OAuth callback accepted the wrong state.');
        callback.searchParams.set('state', query.get('state')!);
        if (query.get('code_challenge_method') !== 'S256' || (await fetch(callback)).status !== 200) throw new Error('Desktop OAuth callback failed.');
      }, AbortSignal.timeout(10_000));
      if (grant.code !== 'local-fixture-code') throw new Error('OAuth fixture grant failed.');
      console.log('Phase 10 Electron smoke verified both dashboards, offline backup, cancellation of both restore pickers, visible restore path, open and return controls, project recovery and the loopback OAuth state check.');
    }

    if (process.env.Y4_VERIFY_GROWTH === '1') {
      await window.webContents.executeJavaScript(`
        (async () => {
          const api = window.studioGrowth;
          const { id } = await api.run('account', { platform: 'TikTok', label: 'Offline smoke account' });
          const query = { account: id, from: '2026-11-01', to: '2026-11-30' };
          const csv = 'day,post,metric,value,unit,status,basis\\n2026-11-01,,views,7,,observed,daily';
          const csvPreview = await api.run('preview', { account: id, csv });
          if (csvPreview.count !== 1) throw new Error('Growth import preview failed.');
          await api.run('import', { account: id, csv, confirmed: true, token: csvPreview.token });
          if ((await api.run('view', query)).facts[0]?.value !== 7) throw new Error('Growth observation missing.');
          if (await api.run('youtubeSync', { confirmed: true }).then(() => true, () => false)) throw new Error('Live growth calls enabled in smoke.');
          await api.run('export', { ...query, format: 'csv' });
          await api.run('export', { ...query, format: 'pdf' });
          const nav = document.querySelector('#studio-nav button[aria-label="Growth & Analytics"]');
          if (!nav) throw new Error('Growth navigation missing.');
          nav.click();
          for (let attempt = 0; attempt < 160 && !document.body.textContent.includes('Publishing calendar'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
          if (!document.body.textContent.includes('Publishing calendar')) throw new Error('Growth page did not render.');
          const unified = await api.run('unifiedView', {});
          if (unified.enabled || unified.accounts.length) throw new Error('Unified analytics accessed a live account in smoke.');
          const unifiedReady = () => document.querySelector('[aria-label="Unified social analytics"]')?.textContent.includes('Pending Approval');
          for (let attempt = 0; attempt < 100 && !unifiedReady(); attempt++) await new Promise((resolve) => setTimeout(resolve, 40));
          if (!unifiedReady()) throw new Error('Unified analytics status did not render.');
          if (await api.run('unifiedRefresh', { confirmed: true }).then(() => true, () => false)) throw new Error('Live unified refresh enabled in smoke.');
          const current = new Date().toISOString().slice(0, 10);
          await api.run('manual', { account: id, fact: { day: current, post: '', metric: 'views', value: 4, unit: '', status: 'observed', basis: 'daily' } });
          const lookup = (label) => [...document.querySelectorAll('label')].find((item) => item.firstChild?.textContent.trim() === label)?.querySelector('select');
          const choose = (select, value) => {
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, value);
            select.dispatchEvent(new Event('change', { bubbles: true }));
          };
          document.querySelector('[data-ga-local]').open = true;
          document.querySelector('[data-ga-connections]').open = true;
          choose(lookup('Provider connection'), 'TikTok');
          choose(lookup('Platform'), 'TikTok');
          const authorization = await api.run('tiktokConnect', { confirmed: true }).then(() => true, () => false);
          if (authorization) throw new Error('Live TikTok authorization enabled in smoke.');
          const tiktok = await api.run('tiktokState', {});
          if (tiktok.broker || tiktok.channels.length) throw new Error('TikTok smoke read live credentials.');
          for (let attempt = 0; attempt < 100 && !document.body.textContent.includes('TikTok Login Kit & Display API'); attempt++) await new Promise((resolve) => setTimeout(resolve, 40));
          if (!document.body.textContent.includes('TikTok Login Kit & Display API')) throw new Error('TikTok account panel did not render.');

          for (let attempt = 0; attempt < 100 && ![...lookup('Account').options].some((option) => option.value === id); attempt++) await new Promise((resolve) => setTimeout(resolve, 40));
          choose(lookup('Account'), id);
          const advisor = () => [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === 'Review Gemini growth prompt');
          for (let attempt = 0; attempt < 100 && advisor()?.disabled; attempt++) await new Promise((resolve) => setTimeout(resolve, 40));
          if (!advisor() || advisor().disabled) throw new Error('Growth advisor did not receive owner observations.');
          advisor().click();
          for (let attempt = 0; attempt < 100 && !document.body.textContent.includes('Conversations'); attempt++) await new Promise((resolve) => setTimeout(resolve, 40));
          if (!document.body.textContent.includes('Conversations')) throw new Error('Growth advisor did not hand off to Assistant.');

        })()
      `);
      if (!readFileSync(join(smokeDirectory, 'growth.csv'), 'utf8').includes('"views","7"') ||
          !readFileSync(join(smokeDirectory, 'growth.pdf')).subarray(0, 5).equals(Buffer.from('%PDF-'))) {
        throw new Error('Growth report exports did not produce valid files.');
      }
      console.log('Phase 11 Electron smoke verified Growth navigation, offline CSV preview/import, provider isolation, the TikTok Login Kit panel, unified analytics opt-in and pending TikTok status, CSV/PDF exports and the local Growth Advisor handoff.');
    }

    const layoutDirectory = process.env.Y4_ANALYTICS_PREVIEWS;
    if (layoutDirectory) {
      const { analyticsLayoutFixture, verifyAnalyticsLayout } = await import('./growth/layout-smoke.ts');
      layoutFixture = analyticsLayoutFixture();
      await verifyAnalyticsLayout(window, layoutDirectory);
      await window.webContents.executeJavaScript(`
        (async () => {
          const date = new Date().toISOString().slice(0, 10);
          const report = { from: date, to: date, platform: 'YouTube', id: 'layout-0' };
          await window.studioGrowth.run('unifiedExport', { ...report, format: 'csv' });
          await window.studioGrowth.run('unifiedExport', { ...report, format: 'pdf' });
        })()
      `);
      if (!readFileSync(join(smokeDirectory, 'growth.csv'), 'utf8').includes('"YouTube","Layout fixture channel"') ||
          !readFileSync(join(smokeDirectory, 'growth.pdf')).subarray(0, 5).equals(Buffer.from('%PDF-'))) {
        throw new Error('Unified owner analytics report export failed.');
      }
      console.log('Unified owner analytics CSV and PDF exports verified with isolated fixtures.');
    }

    app.quit();
  }
}

app.on('window-all-closed', () => app.quit());
let exportShutdown = false;
app.on('before-quit', (event) => {
  if (!exportsService) return;
  event.preventDefault();
  if (exportShutdown) return;
  exportShutdown = true;
  clearInterval(productionTimer);
  productionTimer = undefined;
  void Promise.allSettled([exportsService.close(), thumbnails?.close(), publishing?.close(), publishingQueue?.close(), operations?.close()]).finally(() => {
    exportsService = undefined;
    app.quit();
  });
});
app.on('will-quit', () => { proofEngine?.close(); media?.close(); voice?.close(); ai?.close(); database?.close(); });
process.once('exit', () => {
  if (operationsSmoke) rmSync(operationsSmoke, { recursive: true, force: true });
  if (smokeDirectory) rmSync(smokeDirectory, { recursive: true, force: true });
});
const ownsInstance = smoke || app.requestSingleInstanceLock();
if (!ownsInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  void app.whenReady().then(launch).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown startup error';
    console.error(message);
    if (!smoke && app.isReady()) dialog.showErrorBox('Y4 Video Studio could not start', message);
    app.exit(1);
  });
}
