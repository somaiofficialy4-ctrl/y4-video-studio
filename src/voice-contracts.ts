import { y4Editorial } from './editorial.ts';

export const muuse = 'so-SO-MuuseNeural';
export const narrationTarget = y4Editorial.narrationSeconds;
export const narrationMinimum = 57.5;
export const narrationLimit = narrationTarget;
export const geminiTtsModel = 'gemini-3.8-flash-tts';
export const geminiVoices = { Charon: 'Informative', Iapetus: 'Clear', Orus: 'Firm', Puck: 'Upbeat' } as const;
export type GeminiVoice = keyof typeof geminiVoices;
export type VoiceProvider = 'edge' | 'gemini';
export interface GeminiVoiceSettings { voice: GeminiVoice; style: string; pronunciation: string }
export const defaultGeminiVoice: GeminiVoiceSettings = { voice: y4Editorial.preferredVoice, style: '', pronunciation: '' };
export function matchingGeminiSettings(a: GeminiVoiceSettings | null | undefined, b: GeminiVoiceSettings | null | undefined): boolean {
  return !!a && !!b && a.voice === b.voice && a.style.trim() === b.style.trim() &&
    a.pronunciation.trim() === b.pronunciation.trim();
}
export interface VoiceSample {
  id: string; provider: VoiceProvider; voice: string; duration: number;
  settings: GeminiVoiceSettings | null; status: 'preview' | 'approved' | 'rejected';
}
export const voiceTestText = 'Ma ogtahay sida da’da qalabku u beddesho waxqabadkiisa? Maanta waxaan eegaynaa Google Gemini, API, iyo GitHub.';
export interface VoiceGeneration {
  project: string; scriptRevision: number; forceReview: boolean; provider?: VoiceProvider; confirmed?: boolean; fresh?: boolean;
}
export const minimumRate = -10;
export const maximumRate = 10;
export type AudioFormat = 'wav' | 'mp3';
export interface Pronunciation { term: string; spoken: string }
export const minimumTempo = 0.75;
export const maximumTempo = 1.25;
export interface VoiceAdjustment { original: string; originalDuration: number; speed: number; target: number | null }
export interface TempoRequest { project: string; id: string; mode: 'target' | 'speed'; value: number }
export interface VoiceVersion {
  adjustment?: VoiceAdjustment;
  id: string;
  scriptRevision: number;
  created: number;
  voice: string;
  provider: VoiceProvider;
  model: string | null;
  rate: number;
  duration: number;
  status: 'preview' | 'approved' | 'rejected';
  outdated: boolean;
}
export interface VoiceState {
  draftPreview?: boolean;
  approved: { revision: number; narration: string } | null;
  rate: number;
  versions: VoiceVersion[];
  provider: VoiceProvider;
  geminiSettings: GeminiVoiceSettings;
  startedAt?: number;
  preferredGemini: GeminiVoiceSettings | null;
  samples: VoiceSample[];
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
  adjust(input: TempoRequest): Promise<VoiceVersion>;
  generate(input: VoiceGeneration): Promise<VoiceVersion>;
  preferences(input: { project: string; provider: VoiceProvider; settings: GeminiVoiceSettings }): Promise<VoiceState>;
  sample(input: { project: string; provider: VoiceProvider; settings?: GeminiVoiceSettings; fresh?: boolean; confirmed?: boolean }): Promise<VoiceSample>;
  sampleAudio(input: { project: string; id: string }): Promise<Uint8Array>;
  reviewSample(input: { project: string; id: string; approve: boolean }): Promise<VoiceState>;
  cancel(project: string): Promise<void>;
  review(input: { project: string; id: string; decision: 'approved' | 'rejected'; listened?: boolean }): Promise<VoiceVersion>;
  audio(input: { project: string; id: string }): Promise<Uint8Array>;
  saveAudio(input: { project: string; id: string; format: AudioFormat }): Promise<boolean>;
}
export const voiceChannels = {
  state: 'voice:state', check: 'voice:check', dictionary: 'voice:dictionary',
  savePronunciation: 'voice:pronunciation-save', removePronunciation: 'voice:pronunciation-remove',
  preferences: 'voice:preferences', rate: 'voice:rate', adjust: 'voice:adjust', generate: 'voice:generate', sample: 'voice:sample', sampleAudio: 'voice:sample-audio', reviewSample: 'voice:sample-review', cancel: 'voice:cancel', review: 'voice:review',
  audio: 'voice:audio', saveAudio: 'voice:save-audio',
} as const satisfies Record<keyof VoiceApi, string>;
