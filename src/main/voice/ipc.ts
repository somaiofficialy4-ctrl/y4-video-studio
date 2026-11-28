import { dialog } from 'electron';
import { writeFile } from 'node:fs/promises';
import { geminiVoices, voiceChannels, type GeminiVoice, type VoiceProvider } from '../../voice-contracts.ts';
import { projectId, record } from '../validation.ts';
import { bounded, revision } from '../research/actions.ts';
import { pronunciationEntry } from './pronunciation.ts';
import type { VoiceService } from './service.ts';

function provider(value: unknown): VoiceProvider {
  if (value === 'edge' || value === 'gemini') return value;
  throw new Error('Choose a supported narration provider.');
}

function geminiSettings(value: unknown) {
  const settings = record(value);
  if (typeof settings.voice !== 'string' || !Object.hasOwn(geminiVoices, settings.voice)) {
    throw new Error('Choose an available Gemini voice.');
  }
  return {
    voice: settings.voice as GeminiVoice, style: bounded(settings.style, 500, 'style', true).trim(),
    pronunciation: bounded(settings.pronunciation, 500, 'pronunciation', true).trim(),
  };
}

export function registerVoice(service: VoiceService, handle: (channel: string, action: (input: unknown) => unknown) => void): void {
  handle(voiceChannels.state, (id) => service.state(projectId(id)));
  handle(voiceChannels.check, () => service.check());
  handle(voiceChannels.dictionary, () => service.dictionary());
  handle(voiceChannels.savePronunciation, (value) => {
    const input = record(value);
    return service.savePronunciation(pronunciationEntry(input.term, input.spoken));
  });
  handle(voiceChannels.removePronunciation, (term) => service.removePronunciation(pronunciationEntry(term, 'valid').term));
  handle(voiceChannels.preferences, (value) => {
    const input = record(value);
    return service.setPreferences(projectId(input.project), provider(input.provider), geminiSettings(input.settings));
  });
  handle(voiceChannels.rate, (value) => {
    const input = record(value);
    if (typeof input.rate !== 'number') throw new Error('Choose a numeric speaking rate.');
    return service.setRate(projectId(input.project), input.rate);
  });
  handle(voiceChannels.adjust, (value) => {
    const input = record(value);
    if ((input.mode !== 'target' && input.mode !== 'speed') || typeof input.value !== 'number') {
      throw new Error('Enter a target duration or speed multiplier.');
    }
    return service.adjust({ project: projectId(input.project), id: projectId(input.id), mode: input.mode, value: input.value });
  });
  handle(voiceChannels.generate, (value) => {
    const input = record(value);
    if (typeof input.forceReview !== 'boolean') throw new Error('Choose whether to start a new voiceover review.');
    const selected = input.provider === undefined ? 'edge' : provider(input.provider);
    return service.generateSelected({ project: projectId(input.project), scriptRevision: revision(input.scriptRevision),
      forceReview: input.forceReview, provider: selected, confirmed: input.confirmed === true, fresh: input.fresh === true });
  });
  handle(voiceChannels.sample, (value) => {
    const input = record(value);
    const selected = provider(input.provider);
    const project = projectId(input.project);
    if (selected === 'edge') return service.sample(project, selected);
    return service.sample(project, selected, geminiSettings(input.settings), input.fresh === true, input.confirmed === true);
  });
  handle(voiceChannels.sampleAudio, (value) => {
    const input = record(value);
    return service.sampleBytes(projectId(input.project), projectId(input.id));
  });
  handle(voiceChannels.reviewSample, (value) => {
    const input = record(value);
    if (typeof input.approve !== 'boolean') throw new Error('Choose a test review decision.');
    return service.reviewSample(projectId(input.project), projectId(input.id), input.approve);
  });
  handle(voiceChannels.cancel, (project) => service.cancel(projectId(project)));
  handle(voiceChannels.review, (value) => {
    const input = record(value);
    if (input.decision !== 'approved' && input.decision !== 'rejected') throw new Error('Choose a voiceover review decision.');
    return service.review(projectId(input.project), projectId(input.id), input.decision, input.listened === true);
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
    service.assertExportable(project, id);
    const file = await dialog.showSaveDialog({ title: 'Export narration', defaultPath: `Y4-voice-${id.slice(0, 8)}.${format}`,
      filters: [{ name: format.toUpperCase() + ' audio', extensions: [format] }] });
    if (file.canceled || !file.filePath) return false;
    service.assertExportable(project, id);
    const bytes = service.bytes(project, id, format);
    const path = file.filePath.toLowerCase().endsWith('.' + format) ? file.filePath : file.filePath + '.' + format;
    try { await writeFile(path, bytes, { mode: 0o600, flag: 'wx' }); }
    catch { throw new Error('Could not export audio. Choose a new filename in a writable folder.'); }
    return true;
  });
}
