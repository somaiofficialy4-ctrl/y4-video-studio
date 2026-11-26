import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { constants, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, open, rename, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import type { FontExtension, ImportedFont } from '../../typography/catalog.ts';
import type { LocalMedia } from './files.ts';

const exec = promisify(execFile);
const customId = /^custom-[a-f\d]{32}$/;
const maximum = 2 * 1024 * 1024;
const signatures = { ttf: '00010000', otf: '4f54544f', woff: '774f4646', woff2: '774f4632' } as const;
const mime = { ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' } as const;

export class TypographyFonts {
  private busy = false;
  constructor(private readonly folder: string, private readonly inspector: string) {}

  get(id: string): ImportedFont | undefined {
    if (!customId.test(id)) return;
    try {
      const dir = join(this.folder, id);
      if (!lstatSync(dir).isDirectory()) return;
      const recorded = JSON.parse(readFileSync(join(dir, 'font.json'), 'utf8')) as ImportedFont;
      if (recorded.id === id && Object.hasOwn(signatures, recorded.extension) && lstatSync(join(dir, 'font.' + recorded.extension)).isFile()) {
        return { ...recorded, url: `y4-media://design/font/${id}` };
      }
    } catch { /* A removed import cannot be selected or rendered. */ }
  }

  list() {
    try {
      return readdirSync(this.folder).filter((id) => customId.test(id)).flatMap((id) => this.get(id) ?? []);
    } catch { return []; }
  }

  file(id: string): LocalMedia {
    const font = this.get(id);
    if (!font) throw new Error('The imported font is unavailable.');
    return { path: join(this.folder, id, 'font.' + font.extension), contentType: mime[font.extension] };
  }

  async import(path: string) {
    if (this.busy) throw new Error('Wait for the current font import.');
    this.busy = true;
    let staging: string | undefined;
    try {
      const extension = extname(path).slice(1).toLowerCase() as FontExtension;
      if (!Object.hasOwn(signatures, extension)) throw new Error('Choose a TTF, OTF, WOFF or WOFF2 font.');
      const input = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      let bytes: Buffer;
      try {
        const stat = await input.stat();
        if (!stat.isFile() || stat.size < 24 || stat.size > maximum) throw new Error('Choose a font file under 2 MiB.');
        bytes = Buffer.alloc(stat.size);
        const read = await input.read(bytes);
        if (read.bytesRead !== stat.size || bytes.subarray(0, 4).toString('hex') !== signatures[extension]) {
          throw new Error('The font format does not match the file extension.');
        }
      } finally { await input.close(); }
      const id = 'custom-' + createHash('sha256').update(bytes).digest('hex').slice(0, 32);
      const previous = this.get(id);
      if (previous) return previous;
      if (this.list().length >= 24) throw new Error('The local imported font library is full.');
      await mkdir(this.folder, { recursive: true, mode: 0o700 });
      staging = await mkdtemp(join(this.folder, 'staging-'));
      const staged = join(staging, 'font.' + extension);
      await writeFile(staged, bytes, { flag: 'wx', mode: 0o600 });
      let metrics: Pick<ImportedFont, 'name' | 'widths' | 'weights'>;
      try {
        const { stdout } = await exec('python3', ['-I', this.inspector, '--inspect', staged], { timeout: 6000, maxBuffer: 12000 });
        metrics = JSON.parse(stdout);
      } catch {
        throw new Error('Font validation failed. Check the file, Somali and English glyph coverage, and local Python fontTools support.');
      }
      const name = typeof metrics.name === 'string' ? metrics.name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 100) : '';
      if (!name || metrics.widths?.length !== 101 || metrics.weights?.length !== 2 ||
        ![...metrics.widths, ...metrics.weights].every((value) => Number.isInteger(value) && value >= 0 && value <= 4000)) {
        throw new Error('The font metrics are unsupported.');
      }
      const font = { id, name, category: 'Imported', extension, widths: metrics.widths, weights: metrics.weights };
      await writeFile(join(staging, 'font.json'), JSON.stringify(font), { flag: 'wx', mode: 0o600 });
      await rename(staging, join(this.folder, id));
      staging = undefined;
      return { ...font, url: `y4-media://design/font/${id}` };
    } finally {
      this.busy = false;
      if (staging) await rm(staging, { recursive: true, force: true });
    }
  }
}
