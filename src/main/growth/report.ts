import { BrowserWindow, dialog } from 'electron';
import { writeFile } from 'node:fs/promises';

export type ReportFormat = 'csv' | 'pdf';
type Fixture = (format: ReportFormat) => string;
const escape = (value: unknown) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export async function saveAnalyticsReport(format: ReportFormat, title: string, detail: string, headers: string[],
  rows: unknown[][], csv: string, fixture?: Fixture) {
  if (format === 'pdf' && rows.length > 2000) throw new Error('Choose a shorter period for PDF export.');
  const selected = fixture ? { canceled: false, filePath: fixture(format) } :
    await dialog.showSaveDialog({ defaultPath: 'Y4-performance.' + format, filters: [{ name: format.toUpperCase(), extensions: [format] }] });
  if (selected.canceled || !selected.filePath) return false;
  if (format === 'csv') await writeFile(selected.filePath, csv);
  else {
    const heading = headers.map((cell) => '<th scope="col">' + escape(cell) + '</th>').join('');
    const body = rows.map((row) => '<tr>' + row.map((cell) => '<td>' + escape(cell) + '</td>').join('') + '</tr>').join('');
    const report = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    try {
      const html = '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
        '<style>body{font:12px sans-serif;color:#10283a}h1{color:#036b92}td,th{padding:6px;border-bottom:1px solid #ddd;text-align:left}thead{display:table-header-group}tr{break-inside:avoid}</style>' +
        '<h1>' + escape(title) + '</h1><p>' + escape(detail) + '</p><table><thead><tr>' + heading + '</tr></thead><tbody>' + body + '</tbody></table>';
      await report.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
      await writeFile(selected.filePath, await report.webContents.printToPDF({ pageSize: 'A4', landscape: true }));
    } finally { report.destroy(); }
  }
  return true;
}
