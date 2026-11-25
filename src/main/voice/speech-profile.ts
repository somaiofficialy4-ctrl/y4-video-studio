import { createHash } from 'node:crypto';
import { geminiTtsModel, type GeminiVoiceSettings } from '../../voice-contracts.ts';

export function speechStyle(settings: GeminiVoiceSettings, sample: boolean) {
  return [
    'Speak natural Somali as a professional male technology news presenter. Use clear, conversational pacing and brief natural pauses.',
    'Read the transcript verbatim. Preserve Somali glottal stops such as da’da. Pronounce English technology terms and brand names naturally in English.',
    sample ? 'Read this short audition at natural speed.' : 'Aim naturally for about 58 seconds when the text permits. Preserve every word.',
    settings.style && 'Delivery preference: ' + settings.style,
    settings.pronunciation && 'Pronunciation guidance: ' + settings.pronunciation,
    'Record only the narrator. No music, effects, added speech, or vocal tags.',
  ].filter(Boolean).join(' ');
}

export function speechHash(voice: string, text: string, style: string, sample: boolean) {
  return createHash('sha256').update(JSON.stringify(['gemini-tts-v1', geminiTtsModel, voice, text, style, sample])).digest('hex');
}
