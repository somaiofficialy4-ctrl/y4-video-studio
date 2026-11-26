import { clipboard, dialog, shell } from 'electron';
import { phase9Channels } from '../../publishing-contracts.ts';
import { projectId, record } from '../validation.ts';
import type { ThumbnailService } from './thumbnails.ts';
import type { PublishingService } from './packages.ts';
import { metadataInput, platform, thumbSpec } from './validation.ts';

export function registerPublishing(thumb: ThumbnailService, publishing: PublishingService,
  handle: (channel: string, handler: (input: unknown) => unknown) => void,
  pickFolder = () => dialog.showOpenDialog({ title: 'Choose publishing package destination', properties: ['openDirectory', 'createDirectory'] })) {
  let picking = false;
  async function pick<T>(action: () => Promise<T>) {
    if (picking) throw new Error('Close the current file picker first.');
    picking = true;
    try { return await action(); } finally { picking = false; }
  }
  handle(phase9Channels.thumbnail, (project) => thumb.state(projectId(project)));
  handle(phase9Channels.thumbnailSave, (input) => {
    const { project, head, spec } = record(input);
    return thumb.save(projectId(project), head === null ? null : projectId(head), thumbSpec(spec));
  });
  handle(phase9Channels.thumbnailHead, (input) => {
    const { project, id, head } = record(input);
    return thumb.head(projectId(project), projectId(id), projectId(head));
  });
  handle(phase9Channels.thumbnailRender, (input) => {
    const { project, id } = record(input);
    return thumb.render(projectId(project), projectId(id));
  });
  handle(phase9Channels.thumbnailApprove, (input) => {
    const { project, id, confirmed } = record(input);
    return thumb.approve(projectId(project), projectId(id), confirmed === true);
  });
  handle(phase9Channels.thumbnailAsset, (input) => {
    const { project, kind, id, format, seconds, rights } = record(input);
    const owner = projectId(project);
    if (kind === 'file') {
      if (typeof rights !== 'string' || !rights.trim() || rights.length > 600) throw new Error('Record the source and reuse permission first.');
      return pick(async () => {
        const chosen = await dialog.showOpenDialog({ properties: ['openFile'],
          filters: [{ name: 'Thumbnail image', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] });
        return chosen.canceled || !chosen.filePaths[0] ? thumb.state(owner)
          : thumb.addAsset(owner, { kind, rights }, chosen.filePaths[0]);
      });
    }
    if (kind === 'flow') return thumb.addAsset(owner, { kind, id: projectId(id) });
    if (kind !== 'footage' && kind !== 'master') throw new Error('Choose a local capture source.');
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0 || seconds >= 3600) throw new Error('Enter a valid frame time.');
    if (kind === 'master' && format !== 'landscape' && format !== 'portrait') throw new Error('Choose a master orientation.');
    return thumb.addAsset(owner, { kind, id: kind === 'footage' || id !== undefined ? projectId(id) : undefined,
      format: format === 'landscape' || format === 'portrait' ? format : undefined, seconds });
  });
  handle(phase9Channels.thumbnailFavorite, (input) => {
    const { project, template, favorite } = record(input);
    if (typeof template !== 'string' || typeof favorite !== 'boolean') throw new Error('Choose a template preference.');
    return thumb.favorite(projectId(project), template, favorite);
  });
  handle(phase9Channels.publishing, (project) => publishing.state(projectId(project)));
  function version(value: unknown) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Reload the publication draft.');
    return value;
  }
  handle(phase9Channels.publishingSave, (input) => {
    const value = record(input);
    return publishing.save(projectId(value.project), platform(value.platform), version(value.version), metadataInput(value.metadata));
  });
  handle(phase9Channels.publishingSuggest, (input) => {
    const value = record(input);
    return publishing.suggest(projectId(value.project), platform(value.platform), value.confirmed === true);
  });
  handle(phase9Channels.publishingApprove, (input) => {
    const value = record(input);
    return publishing.approve(projectId(value.project), platform(value.platform), version(value.version), value.confirmed === true);
  });
  handle(phase9Channels.publishingRecord, (input) => {
    const value = record(input);
    return publishing.record(projectId(value.project), platform(value.platform), version(value.version), value.url, value.confirmed === true);
  });
  handle(phase9Channels.publishingExport, (input) => {
    const value = record(input);
    const project = projectId(value.project);
    if (!Array.isArray(value.platforms) || value.platforms.length < 1 || value.platforms.length > 4) throw new Error('Choose publishing packages.');
    const destinations = [...new Set(value.platforms.map(platform))];
    return pick(async () => {
      const picked = await pickFolder();
      return picked.canceled || !picked.filePaths[0] ? publishing.state(project) : publishing.prepare(project, destinations, picked.filePaths[0]);
    });
  });
  handle(phase9Channels.openPackage, async (input) => {
    const value = record(input);
    if (await shell.openPath(publishing.folder(projectId(value.project), platform(value.platform)))) throw new Error('Could not open the package folder.');
  });
  handle(phase9Channels.copyText, (value) => {
    if (typeof value !== 'string' || value.length > 12000) throw new Error('Metadata is too large to copy.');
    clipboard.writeText(value);
  });
  handle(phase9Channels.cancel, (input) => {
    const project = projectId(input);
    thumb.cancel(project);
    publishing.cancel(project);
  });
}
