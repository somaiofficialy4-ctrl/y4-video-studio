import { dialog } from 'electron';
import { writeFile } from 'node:fs/promises';
import { voiceChannels } from '../../voice-contracts.ts';
import { projectId, record } from '../validation.ts';
import { revision } from '../research/actions.ts';
import { pronunciationEntry } from './pronunciation.ts';
import type { VoiceService } from './service.ts';

export function registerVoice(service: VoiceService, handle: (channel: string, action: (input: unknown) => unknown) => void): void {
  handle(voiceChannels.state, (id) => service.state(projectId(id)));
  handle(voiceChannels.check, () => service.check());
  handle(voiceChannels.dictionary, () => service.dictionary());
  handle(voiceChannels.savePronunciation, (value) => {
    const input = record(value);
    return service.savePronunciation(pronunciationEntry(input.term, input.spoken));
  });
  handle(voiceChannels.removePronunciation, (term) => service.removePronunciation(pronunciationEntry(term, 'valid').term));
  handle(voiceChannels.rate, (value) => {
    const input = record(value);
    if (typeof input.rate !== 'number') throw new Error('Choose a numeric speaking rate.');
    return service.setRate(projectId(input.project), input.rate);
  });
  handle(voiceChannels.generate, (value) => {
    const input = record(value);
    if (typeof input.forceReview !== 'boolean') throw new Error('Choose whether to start a new voiceover review.');
    return service.generate(projectId(input.project), revision(input.scriptRevision), input.forceReview);
  });
  handle(voiceChannels.cancel, (project) => service.cancel(projectId(project)));
  handle(voiceChannels.review, (value) => {
    const input = record(value);
    if (input.decision !== 'approved' && input.decision !== 'rejected') throw new Error('Choose a voiceover review decision.');
    return service.review(projectId(input.project), projectId(input.id), input.decision);
  });
  handle(voiceChannels.audio, (value) => {
    const input = record(value);
    return service.bytes(projectId(input.project), projectId(input.id), 'mp3');
  });
  handle(voiceChannels.saveAudio, async (value) => {
    const input = record(value);
    const project = projectId(input.project);
    const id = projectId(input.id);
    const format = input.format;
    if (format !== 'wav' && format !== 'mp3') throw new Error('Choose WAV or MP3.');
    const file = await dialog.showSaveDialog({ title: 'Export narration', defaultPath: `Y4-voice-${id.slice(0, 8)}.${format}`,
      filters: [{ name: format.toUpperCase() + ' audio', extensions: [format] }] });
    if (file.canceled || !file.filePath) return false;
    const bytes = service.bytes(project, id, format);
    const path = file.filePath.toLowerCase().endsWith('.' + format) ? file.filePath : file.filePath + '.' + format;
    try { await writeFile(path, bytes, { mode: 0o600, flag: 'wx' }); }
    catch { throw new Error('Could not export audio. Choose a new filename in a writable folder.'); }
    return true;
  });
}
