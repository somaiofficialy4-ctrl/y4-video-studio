import type { UnifiedView } from '../../unified-analytics.ts';
import { AnalyticsReadError } from './live-error.ts';
import { metricInRange } from '../../unified-analytics.ts';
import { saveAnalyticsReport } from './report.ts';
import { livePlatforms, type UnifiedAnalytics } from './unified.ts';
import { csvCell, day } from './ingest.ts';
import type { TikTokAnalytics } from './tiktok/service.ts';
import { promptForKey } from '../credentials.ts';
import { ownerPlatform, type OwnerSocial } from './social.ts';
import { dialog, shell } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import type { YouTubeAnalytics } from './youtube.ts';
import type { GrowthService } from './service.ts';
import { record } from '../validation.ts';

export function registerGrowth(service: GrowthService, youtube: YouTubeAnalytics, owners: OwnerSocial, tiktok: TikTokAnalytics, unified: UnifiedAnalytics, live: boolean, handle: (channel: string, action: (input: unknown) => unknown) => void,
  exportFixture?: (format: 'csv' | 'pdf') => string, layoutFixture?: () => UnifiedView | undefined) {
  const unifiedView = () => layoutFixture?.() ?? unified.view();
  handle('growth:unifiedView', unifiedView);
  handle('growth:unifiedOpen', async () => {
    await unified.refresh('open');
    return unifiedView();
  });
  handle('growth:unifiedConfigure', (raw) => {
    const input = record(raw);
    if (typeof input.enabled !== 'boolean' || typeof input.automatic !== 'boolean' || typeof input.minutes !== 'number' ||
        (input.enabled && input.confirmed !== true)) throw new Error('Confirm the analytics refresh and storage settings.');
    return unified.configure({ enabled: input.enabled, automatic: input.automatic, minutes: input.minutes });
  });
  handle('growth:unifiedRefresh', async (raw) => {
    const { platform, confirmed } = record(raw);
    const selected = livePlatforms.find((value) => value === platform);
    if (!live || confirmed !== true || (platform !== undefined && !selected)) throw new Error('Confirm an authorized analytics refresh.');
    await unified.refresh('manual', selected);
    return unified.view();
  });
  handle('growth:unifiedExport', async (raw) => {
    const input = record(raw);
    const start = day(input.from);
    const end = day(input.to);
    const format = input.format;
    if (format !== 'csv' && format !== 'pdf') throw new Error('Choose CSV or PDF.');
    if (start > end) throw new Error('Choose an ordered analytics date range.');
    const account = unifiedView().accounts.find((row) => row.platform === input.platform && row.id === input.id);
    const snapshot = account?.snapshot;
    if (!account || (!snapshot && !account.audience.length)) throw new Error('Refresh this account before exporting.');
    const match = (day: string) => day.slice(0, 10) >= start && day.slice(0, 10) <= end;
    const rows = [
      ...(snapshot?.rows ?? []).filter((row) => metricInRange(row, start, end)).map((row) =>
        [account.platform, account.label, row.from ? row.from + ' to ' + row.day : row.day, row.metric, row.value, row.basis, new Date(row.observed ?? snapshot!.observed).toISOString()]),
      ...account.audience.filter((row) => match(new Date(row.observed).toISOString())).map((row) =>
        [account.platform, account.label, new Date(row.observed).toISOString().slice(0, 10),
          account.platform === 'YouTube' ? 'subscribers' : 'followers', row.value, 'snapshot', new Date(row.observed).toISOString()]),
    ];
    if (!rows.length) throw new Error('No authorized observations in the selected range.');
    const headers = ['Provider', 'Account', 'Date or period end', 'Metric', 'Value', 'Basis', 'Observed at'];
    const csv = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    return saveAnalyticsReport(format, account.platform + ' owner analytics', start + ' through ' + end,
      headers, rows.map((row) => row.map((value) => value ?? 'Unavailable')), csv, exportFixture);
  });
  handle('growth:tiktokState', () => tiktok.state(live));
  handle('growth:tiktokConnect', (raw) => {
    if (!live || record(raw).confirmed !== true) throw new Error('Explicitly authorize TikTok sign-in.');
    return tiktok.connect((url) => shell.openExternal(url).catch(() => { throw new Error('Could not open the system browser.'); }));
  });
  handle('growth:tiktokSync', (raw) => {
    const input = record(raw);
    if (!live || input.confirmed !== true) throw new Error('Explicitly authorize the TikTok account read.');
    return tiktok.sync(input.id);
  });
  handle('growth:tiktokDisconnect', (raw) => {
    const input = record(raw);
    if (!live || input.confirmed !== true || typeof input.revoke !== 'boolean') throw new Error('Confirm the TikTok disconnection option.');
    return tiktok.disconnect(input.id, input.revoke);
  });
  let choosingToken = false;
  handle('growth:ownerState', (raw) => owners.state(ownerPlatform(record(raw).platform)));
  handle('growth:ownerConnect', async (raw) => {
    const input = record(raw);
    if (!live || input.confirmed !== true) throw new Error('Explicitly authorize verifying this provider token.');
    const platform = ownerPlatform(input.platform);
    if (choosingToken) throw new Error('Close the current token prompt first.');
    choosingToken = true;
    try {
      const token = await promptForKey(platform);
      if (!token) return owners.state(platform);
      const result = await owners.connect(platform, token);
      if (platform !== 'TikTok') unified.reconnected(platform, result.verified.id, result.verified);
      return result;
    } finally { choosingToken = false; }
  });
  handle('growth:ownerDisconnect', async (raw) => {
    const input = record(raw);
    if (!live || input.confirmed !== true) throw new Error('Confirm removal of this local grant.');
    const platform = ownerPlatform(input.platform);
    const result = await owners.disconnect(platform, input.id);
    if (platform !== 'TikTok' && typeof input.id === 'string') unified.remove(platform, input.id);
    return result;
  });
  handle('growth:ownerSync', async (raw) => {
    const input = record(raw);
    if (!live || input.confirmed !== true) throw new Error('Explicitly authorize the provider read.');
    const platform = ownerPlatform(input.platform);
    try {
      const report = await owners.sync(platform, input.id);
      if (platform !== 'TikTok') unified.recordMetaReport(platform, report);
      return report;
    }
    catch (error) {
      if (platform !== 'TikTok' && typeof input.id === 'string' && error instanceof AnalyticsReadError && error.kind === 'authorization') {
        unified.authorizationLost(platform, input.id, error.message);
      }
      throw error;
    }
  });
  handle('growth:youtubeState', () => youtube.state());
  handle('growth:youtubeConnect', async (raw) => {
    if (!live || record(raw).confirmed !== true) throw new Error('Explicitly authorize a live YouTube connection.');
    const selection = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'OAuth desktop client', extensions: ['json'] }] });
    if (selection.canceled || !selection.filePaths[0]) return youtube.state();
    const path = selection.filePaths[0];
    const info = await stat(path);
    if (!info.isFile() || info.size > 64 * 1024) throw new Error('Choose a Desktop OAuth JSON file up to 64 KiB.');
    let config: unknown;
    try { config = JSON.parse(await readFile(path, 'utf8')); }
    catch { throw new Error('Could not read the Desktop OAuth JSON file.'); }
    const result = await youtube.connect(config, (url) => shell.openExternal(url));
    const added = result.channels.at(-1);
    if (added) unified.reconnected('YouTube', added.id);
    return result;
  });
  handle('growth:youtubeSync', async (raw) => {
    const input = record(raw);
    if (!live || input.confirmed !== true) throw new Error('Explicitly authorize fetching YouTube analytics.');
    try { return await youtube.sync(input.id, input.from, input.to); }
    catch (error) {
      if (typeof input.id === 'string' && error instanceof AnalyticsReadError && error.kind === 'authorization') unified.authorizationLost('YouTube', input.id);
      throw error;
    }
  });
  handle('growth:youtubeDisconnect', (raw) => {
    const input = record(raw);
    if (!live || input.confirmed !== true) throw new Error('Confirm removal of the local YouTube grant.');
    const result = youtube.disconnect(input.id);
    if (typeof input.id === 'string') unified.remove('YouTube', input.id);
    return result;
  });
  handle('growth:view', (input) => service.view(input));
  handle('growth:account', (input) => service.account(input));
  handle('growth:preview', (input) => service.preview(input));
  handle('growth:import', (input) => service.import(input));
  handle('growth:manual', (input) => service.manual(input));
  handle('growth:rollback', (input) => service.rollback(input));
  handle('growth:target', (input) => service.target(input));
  handle('growth:postingTest', (input) => service.postingTest(input));
  handle('growth:note', (input) => service.note(input));
  handle('growth:export', async (input) => {
    const format = record(input).format;
    if (format !== 'csv' && format !== 'pdf') throw new Error('Choose CSV or PDF.');
    const view = service.view(input);
    const rows = view.facts.map(({ day, post, metric, value, unit, basis, source, status }) =>
      [day, post || 'Account', metric, value ?? status, unit, basis, source]);
    const data = record(input);
    return saveAnalyticsReport(format, 'Y4 performance report', String(data.from) + ' through ' + String(data.to) + ' UTC',
      ['Date', 'Post', 'Metric', 'Value', 'Unit', 'Basis', 'Source'], rows, service.csv(input, view), exportFixture);
  });
}
