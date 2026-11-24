export const muuse = 'so-SO-MuuseNeural';
export const narrationLimit = 56;
export const minimumRate = -10;
export const maximumRate = 10;
export type AudioFormat = 'wav' | 'mp3';
export interface Pronunciation { term: string; spoken: string }
export interface VoiceVersion {
  id: string;
  scriptRevision: number;
  created: number;
  voice: typeof muuse;
  rate: number;
  duration: number;
  status: 'preview' | 'approved' | 'rejected';
  outdated: boolean;
}
export interface VoiceState {
  approved: { revision: number; narration: string } | null;
  rate: number;
  versions: VoiceVersion[];
  busy: boolean;
}
export interface VoiceCheck {
  voice: typeof muuse;
  available: boolean;
  ffmpeg: boolean;
  ffprobe: boolean;
  message: string;
}
export interface VoiceApi {
  state(project: string): Promise<VoiceState>;
  check(): Promise<VoiceCheck>;
  dictionary(): Promise<Pronunciation[]>;
  savePronunciation(input: Pronunciation): Promise<Pronunciation[]>;
  removePronunciation(term: string): Promise<Pronunciation[]>;
  rate(input: { project: string; rate: number }): Promise<VoiceState>;
  generate(input: { project: string; scriptRevision: number; forceReview: boolean }): Promise<VoiceVersion>;
  cancel(project: string): Promise<void>;
  review(input: { project: string; id: string; decision: 'approved' | 'rejected' }): Promise<VoiceVersion>;
  audio(input: { project: string; id: string }): Promise<Uint8Array>;
  saveAudio(input: { project: string; id: string; format: AudioFormat }): Promise<boolean>;
}
export const voiceChannels = {
  state: 'voice:state', check: 'voice:check', dictionary: 'voice:dictionary',
  savePronunciation: 'voice:pronunciation-save', removePronunciation: 'voice:pronunciation-remove',
  rate: 'voice:rate', generate: 'voice:generate', cancel: 'voice:cancel', review: 'voice:review',
  audio: 'voice:audio', saveAudio: 'voice:save-audio',
} as const satisfies Record<keyof VoiceApi, string>;
