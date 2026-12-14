import { platformPresets, type Metadata, type Platform, type ThumbnailSpec } from '../../publishing-contracts.ts';
import { thumbnailById } from '../../thumbnail/catalog.ts';
import { validateTypography } from '../../typography/settings.ts';
import { projectId, record } from '../validation.ts';

export function platform(value: unknown): Platform {
  if (typeof value !== 'string' || !Object.hasOwn(platformPresets, value)) throw new Error('Choose a supported publishing platform.');
  return value as Platform;
}

export function thumbSpec(input: unknown): ThumbnailSpec {
  const value = record(input);
  const destination = platform(value.platform);
  if (value.format !== platformPresets[destination].format) throw new Error('Choose a platform matching the cover orientation.');
  if (typeof value.template !== 'string' || !thumbnailById.has(value.template)) throw new Error('Choose a registered thumbnail layout.');
  const headline = typeof value.headline === 'string' ? value.headline.trim().replace(/\s+/g, ' ') : '';
  if (headline.length < 3 || headline.length > 100 || /[<>\x00-\x1f]/.test(headline)) throw new Error('Enter a 3–100 character factual headline.');
  const background = value.background;
  if (typeof background !== 'string' || !/^#[a-f\d]{6}$/i.test(background)) throw new Error('Choose a background color.');
  const { framing, logo } = value;
  if ((framing !== 'cover' && framing !== 'contain') || (logo !== 'left' && logo !== 'right')) throw new Error('Choose valid image framing and logo placement.');
  const number = (key: string, min: number, max: number) => {
    const amount = value[key];
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < min || amount > max) throw new Error('Image positioning is out of range.');
    return amount;
  };
  return { template: value.template, format: platformPresets[destination].format, platform: destination, headline,
    typography: validateTypography(value.typography), background, image: value.image === null ? null : projectId(value.image),
    x: number('x', 0, 100), y: number('y', 0, 100), zoom: number('zoom', 100, 250), framing, logo };
}

export function metadataInput(input: unknown): Metadata {
  const value = record(input);
  const text = (item: unknown, max: number) => {
    if (typeof item !== 'string' || item.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(item)) throw new Error('Enter valid publication text.');
    return item.trim();
  };
  const list = (item: unknown) => {
    if (!Array.isArray(item) || item.length > 40) throw new Error('Use up to 40 metadata entries.');
    return [...new Set(item.map((entry) => text(entry, 100)).filter(Boolean))];
  };
  const account = value.account === undefined ? '' : text(value.account, 100);
  const plannedAt = value.plannedAt === undefined ? '' : text(value.plannedAt, 16);
  if (plannedAt) {
    const validShape = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(plannedAt);
    const date = new Date(plannedAt);
    const local = Number.isFinite(date.getTime())
      ? [
          String(date.getFullYear()).padStart(4, '0'),
          String(date.getMonth() + 1).padStart(2, '0'),
          String(date.getDate()).padStart(2, '0'),
        ].join('-') + 'T' + [
          String(date.getHours()).padStart(2, '0'),
          String(date.getMinutes()).padStart(2, '0'),
        ].join(':')
      : '';
    if (!validShape || local !== plannedAt) {
      throw new Error('Choose a valid local publication date and time.');
    }
  }
  return { ...(account ? { account } : {}), ...(plannedAt ? { plannedAt } : {}), title: text(value.title, 500), description: text(value.description, 8000), hashtags: list(value.hashtags),
    keywords: list(value.keywords), thumbnail: value.thumbnail === null ? null : projectId(value.thumbnail),
    master: value.master === null ? null : projectId(value.master), checklist: value.checklist === true };
}

export function publicationCaption(metadata: Metadata, destination: Platform) {
  return [destination === 'youtube' || destination === 'facebook' ? '' : metadata.title,
    metadata.description, metadata.hashtags.join(' ')].filter(Boolean).join('\n\n');
}

export function metadataIssues(metadata: Metadata, destination: Platform) {
  const spec = platformPresets[destination];
  const issues: string[] = [];
  if (!metadata.title || metadata.title.length > spec.title || /[<>\r\n]/.test(metadata.title)) issues.push(`Use a title of 1–${spec.title} characters without line breaks or angle brackets.`);
  const caption = publicationCaption(metadata, destination);
  if (!metadata.description || caption.length > spec.description ||
      (destination === 'youtube' && Buffer.byteLength(caption, 'utf8') > spec.description)) {
    issues.push(`Write a Somali description that fits the ${spec.description} limit including hashtags${destination === 'youtube' ? ' (UTF-8 bytes)' : ''}.`);
  }
  if (metadata.hashtags.length > spec.hashtags || metadata.hashtags.some((tag) => !/^#[\p{L}\p{N}_]+$/u.test(tag))) {
    issues.push(`Use up to ${spec.hashtags} hashtags without spaces.`);
  }
  if (metadata.keywords.join(',').length + metadata.keywords.filter((tag) => /\s/.test(tag)).length * 2 > 500 ||
      metadata.keywords.some((tag) => /[<>\r\n,]/.test(tag))) issues.push('Use tags without commas or angle brackets and stay within 500 characters.');
  if (!metadata.checklist) issues.push('Review the publishing checklist.');
  return issues;
}

const hosts: Record<Platform, string[]> = {
  youtube: ['youtube.com', 'www.youtube.com', 'youtu.be', 'm.youtube.com'],
  tiktok: ['www.tiktok.com', 'tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'],
  facebook: ['www.facebook.com', 'facebook.com', 'm.facebook.com', 'fb.watch'],
  instagram: ['www.instagram.com', 'instagram.com'],
};
export function publicationUrl(value: unknown, destination: Platform) {
  if (typeof value !== 'string' || value.length > 1000) throw new Error('Enter the HTTPS link to the published video.');
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new Error('Enter the HTTPS link to the published video.'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || !hosts[destination].includes(parsed.hostname) ||
      parsed.pathname === '/') throw new Error('Enter a video URL belonging to the selected platform.');
  const id = '[A-Za-z0-9_-]+';
  const routes = {
    youtube: parsed.hostname === 'youtu.be' ? new RegExp(`^/${id}/?$`).test(parsed.pathname)
      : (parsed.pathname === '/watch' && new RegExp(`^${id}$`).test(parsed.searchParams.get('v') ?? '')) || /^\/shorts\/[\w-]+\/?$/.test(parsed.pathname),
    tiktok: /^\/@[^/]+\/video\/\d+\/?$/.test(parsed.pathname) || (parsed.hostname.startsWith('v') && /^\/[\w-]+\/?$/.test(parsed.pathname)),
    facebook: parsed.pathname === '/watch/' ? /^\d+$/.test(parsed.searchParams.get('v') ?? '') : /\/(?:videos|reel|share)\//.test(parsed.pathname) || parsed.hostname === 'fb.watch',
    instagram: /^\/(?:p|reel|tv)\/[\w-]+\/?$/.test(parsed.pathname),
  };
  if (!routes[destination]) throw new Error('Enter the link to a specific published video.');
  parsed.hash = '';
  return parsed.toString();
}
