import { validateTypography } from '../../typography/settings.ts';
import { templateId } from '../design/gallery.ts';
import { timelineChannels, type TimelineEdit } from '../../timeline/contracts.ts';
import { totalFrames } from '../../design/contracts.ts';
import { projectId, record } from '../validation.ts';
import type { TimelineService } from './service.ts';

function integer(value: unknown, name: string, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`Enter a whole number for ${name} between ${min} and ${max}.`);
  }
  return value;
}

function operation(value: unknown, imported: (id: string) => boolean): TimelineEdit | 'import' | 'undo' | 'redo' {
  if (value === 'import' || value === 'undo' || value === 'redo') return value;
  const input = record(value);
  const kind = input.kind;
  if (kind === 'design-all') {
    const { mode, format } = input;
    if ((mode !== 'automatic' && mode !== 'reset') || (format !== 'landscape' && format !== 'portrait')) {
      throw new Error('Choose a supported timeline design action and orientation.');
    }
    return { kind, mode, format };
  }
  const scene = integer(input.scene, 'scene', 0, 99);
  if (kind === 'typography') return { kind, scene, typography: input.typography === null ? null : validateTypography(input.typography, imported) };
  if (kind === 'design') {
    const template = input.template;
    const format = input.format;
    if (format !== undefined && format !== 'portrait' && format !== 'landscape') throw new Error('Choose a video orientation.');
    return { kind, scene, template: template === null || template === 'automatic' ? template : templateId(template), format };
  }
  if (kind === 'scene' && typeof input.motion === 'boolean') {
    return { kind, scene, frames: integer(input.frames, 'scene duration', 1, totalFrames), motion: input.motion };
  }
  if (kind !== 'clip' && kind !== 'add' && kind !== 'remove') throw new Error('Choose a supported timeline action.');
  const clip = typeof input.clip === 'string' && /^\d{1,2}:\d{1,2}$/.test(input.clip) ? input.clip :
    kind === 'add' ? '' : projectId(input.clip);
  if (kind === 'remove') return { kind, scene, clip };
  const times = { from: integer(input.from, 'clip start', 0, totalFrames - 1),
    frames: integer(input.frames, 'clip duration', 1, totalFrames),
    trim: integer(input.trim, 'source in-point', 0, 3600) };
  return kind === 'add' ? { kind, scene, asset: projectId(input.asset), ...times } : { kind, scene, clip, ...times };
}

export function registerTimeline(service: TimelineService, handle: (channel: string, action: (input: unknown) => unknown) => void, imported: (id: string) => boolean = () => false) {
  handle(timelineChannels.state, (input) => service.state(projectId(input)));
  handle(timelineChannels.change, (input) => {
    const value = record(input);
    return service.change(projectId(value.project), integer(value.epoch, 'edit revision', 0, Number.MAX_SAFE_INTEGER - 1), operation(value.edit, imported));
  });
}
