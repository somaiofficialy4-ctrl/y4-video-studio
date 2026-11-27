import { promptForKey } from '../credentials.ts';
import { ownerPlatform, type OwnerSocial } from './social.ts';
import { BrowserWindow, dialog, shell } from 'electron';
import { readFile, stat, writeFile } from 'node:fs/promises';
import type { YouTubeAnalytics } from './youtube.ts';
import type { GrowthService } from './service.ts';
import { record } from '../validation.ts';

export function registerGrowth(service: GrowthService, youtube: YouTubeAnalytics, owners: OwnerSocial, live: boolean, handle: (channel: string, action: (input: unknown) => unknown) => void,
  exportFixture?: (format: 'csv' | 'pdf') => string) {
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
      return token ? await owners.connect(platform, token) : owners.state(platform);
    } finally { choosingToken = false; }
  });
  handle('growth:ownerDisconnect', (raw) => {
    const input = record(raw);
    if (!live || input.confirmed !== true) throw new Error('Confirm removal of this local grant.');
    return owners.disconnect(ownerPlatform(input.platform), input.id);
  });
  handle('growth:ownerSync', (raw) => {
    const input = record(raw);
    if (!live || input.confirmed !== true) throw new Error('Explicitly authorize the provider read.');
    return owners.sync(ownerPlatform(input.platform), input.id);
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
    return youtube.connect(config, (url) => shell.openExternal(url));
  });
  handle('growth:youtubeSync', (raw) => {
    const input = record(raw);
    if (!live || input.confirmed !== true) throw new Error('Explicitly authorize fetching YouTube analytics.');
    return youtube.sync(input.id, input.from, input.to);
  });
  handle('growth:youtubeDisconnect', (raw) => {
    const input = record(raw);
    if (!live || input.confirmed !== true) throw new Error('Confirm removal of the local YouTube grant.');
    return youtube.disconnect(input.id);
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
    if (format === 'pdf' && view.facts.length > 2000) throw new Error('Choose a shorter period for PDF export.');
    const result = exportFixture ? { canceled: false, filePath: exportFixture(format) } : await dialog.showSaveDialog({ defaultPath: 'Y4-performance.' + format, filters: [{ name: format.toUpperCase(), extensions: [format] }] });
    if (result.canceled || !result.filePath) return false;
    if (format === 'csv') await writeFile(result.filePath, service.csv(input, view));
    else {
      const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      const rows = view.facts.map(({ day, post, metric, value, unit, basis, source, status }) =>
        '<tr>' + [day, post || 'Account', metric, value ?? status, unit, basis, source].map((cell) => '<td>' + escape(String(cell)) + '</td>').join('') + '</tr>').join('');
      const report = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      try {
        const html = '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
          '<style>body{font:12px sans-serif;color:#10283a}h1{color:#036b92}td,th{padding:6px;border-bottom:1px solid #ddd;text-align:left}thead{display:table-header-group}tr{break-inside:avoid}</style>' +
          '<h1>Y4 performance report</h1><p>' + escape(String(record(input).from)) + ' through ' + escape(String(record(input).to)) + ' UTC</p><table><thead><tr><th>Date</th><th>Post</th><th>Metric</th><th>Value</th><th>Unit</th><th>Basis</th><th>Source</th></tr></thead><tbody>' + rows + '</tbody></table>';
        await report.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
        await writeFile(result.filePath, await report.webContents.printToPDF({ pageSize: 'A4', landscape: true }));
      } finally { report.destroy(); }
    }
    return true;
  });
}
