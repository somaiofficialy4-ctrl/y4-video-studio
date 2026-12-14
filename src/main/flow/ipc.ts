import { clipboard, dialog, shell } from 'electron';
import { flowChannels, flowModels, flowUrl, type FlowDraft, type FlowModel } from '../../flow-contracts.ts';
import { bounded } from '../research/actions.ts';
import { projectId, record } from '../validation.ts';
import type { FlowService } from './service.ts';
import { validateFlowWorkflow } from './workflow.ts';

function integer(value: unknown, max: number) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new Error('Enter a whole number within the allowed range.');
  }
  return value;
}

function draft(input: Record<string, unknown>): FlowDraft {
  const { model, purpose, resolution, scene } = input;
  if (typeof model !== 'string' || !Object.hasOwn(flowModels, model) ||
    (purpose !== 'video' && purpose !== 'image' && purpose !== 'thumbnail') ||
    (resolution !== '360p' && resolution !== '720p')) throw new Error('Choose a supported Flow configuration.');
  return {
    project: projectId(input.project), revision: integer(input.revision, Number.MAX_SAFE_INTEGER),
    workflow: validateFlowWorkflow(input.workflow),
    scene: scene === null ? null : integer(scene, 20), model: model as FlowModel, purpose, resolution,
    seconds: integer(input.seconds, 15), visualDirection: bounded(input.visualDirection, 500, 'visual direction', true).trim(),
  };
}

export function registerFlow(flow: FlowService, handle: (channel: string, action: (value: unknown) => unknown) => void,
  desktop = { open: (url: string) => shell.openExternal(url), pick: (filters: Electron.FileFilter[]) =>
    dialog.showOpenDialog({ properties: ['openFile'], filters }) }) {
  handle(flowChannels.state, (value) => flow.state(projectId(value)));
  handle(flowChannels.credits, () => flow.credits());
  handle(flowChannels.configure, (value) => {
    const { balance, daily, monthly } = record(value);
    return flow.configure({ balance: balance == null ? balance : integer(balance, 100_000),
      daily: integer(daily, 100_000), monthly: integer(monthly, 100_000) });
  });
  handle(flowChannels.prepare, (value) => flow.prepare(draft(record(value))));
  handle(flowChannels.approve, (value) => {
    const input = record(value);
    if (input.confirmed !== true) throw new Error('Confirm the estimate and authentic footage check before approving.');
    return flow.approve(draft(input), integer(input.credits, 100));
  });
  handle(flowChannels.open, async (value) => {
    const { project, id } = record(value);
    clipboard.writeText(flow.open(projectId(project), projectId(id)));
    await desktop.open(flowUrl);
  });
  handle(flowChannels.settle, (value) => {
    const { project, id, used } = record(value);
    if (typeof used !== 'boolean') throw new Error('Confirm whether you generated the output in Flow.');
    flow.settle(projectId(project), projectId(id), used);
  });
  let exporting = false;

  handle(flowChannels.exportSource, async (value) => {
    const input = record(value);

    if (input.confirmed !== true) {
      throw new Error('Confirm permission to export this source.');
    }

    if (exporting) {
      throw new Error('Close the current source export first.');
    }

    const project = projectId(input.project);
    const id = projectId(input.id);
    const assetId = projectId(input.assetId);

    exporting = true;

    try {
      const source = flow.exportableSource(project, id, assetId);
      const extension = source.extension.slice(1);

      const result = await dialog.showSaveDialog({
        title: 'Export approved Flow source',
        defaultPath: `Y4-source-${assetId.slice(0, 8)}.${extension}`,
        filters: [{
          name: 'Original source media',
          extensions: [extension],
        }],
      });

      if (result.canceled || !result.filePath) return false;

      return await flow.exportSource(
        project,
        id,
        assetId,
        result.filePath,
      );
    } finally {
      exporting = false;
    }
  });

  let importing = false;
  handle(flowChannels.importMedia, async (value) => {
    const input = record(value);
    if (input.authorized !== true) throw new Error('Confirm permission to use the downloaded Flow output.');
    const project = projectId(input.project);
    const id = projectId(input.id);
    const item = flow.get(project, id);
    if (item.status !== 'used' || importing) throw new Error('Record the generation and close any open import first.');
    importing = true;
    try {
      const files = await desktop.pick([item.purpose === 'video' ?
        { name: 'Flow video', extensions: ['mp4', 'mov', 'webm', 'mkv'] } :
        { name: 'Flow image', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]);
      if (files.canceled || !files.filePaths[0]) return false;
      await flow.import(project, id, files.filePaths[0]);
      return true;
    } finally { importing = false; }
  });
}
