import type { BrowserWindow } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function verifyWorkspaceLayout(window: BrowserWindow, directory: string) {
  mkdirSync(directory, { recursive: true });
  await window.webContents.executeJavaScript(`
    document.querySelector('#studio-nav [aria-label="My Projects"]').click();
    new Promise((resolve, reject) => {
      const deadline = Date.now() + 6000;
      const open = () => {
        const row = document.querySelector('.projects-grid li > button');
        if (row) { row.click(); resolve(); }
        else if (Date.now() > deadline) reject(new Error('Project library did not open'));
        else setTimeout(open, 40);
      };
      open();
    })
  `);
  for (const [width, height] of [[1366, 768], [1600, 900], [1920, 1080]]) {
    window.setContentSize(width, height);
    const layout = await window.webContents.executeJavaScript(`
      new Promise((resolve) => setTimeout(() => resolve({
        width: innerWidth, height: innerHeight, scroll: document.documentElement.scrollWidth,
        controls: document.querySelectorAll('#studio-nav button').length,
        steps: document.querySelectorAll('.production-steps button').length,
      }), 140))
    `);
    if (layout.width !== width || layout.height !== height || layout.scroll > width || layout.steps !== 9 || layout.controls !== 7) {
      throw new Error('Project workspace layout failed: ' + JSON.stringify(layout));
    }
    const picture = await window.webContents.capturePage();
    writeFileSync(join(directory, `workspace-${width}x${height}.png`), picture.toPNG());
    console.log(`Project workspace verified ${width} × ${height}, nine steps and seven sidebar items with no horizontal overflow.`);
  }
  window.setContentSize(1280, 840);
}
