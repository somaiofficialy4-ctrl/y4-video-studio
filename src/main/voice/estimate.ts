import type { StudioDatabase } from '../database.ts';
import { defaultGeminiVoice, geminiTtsModel, type GeminiVoiceSettings } from '../../voice-contracts.ts';
import { wordCount, type NarrationEstimate, type ScriptVersion } from '../../research-contracts.ts';
import { speechHash, speechStyle } from './speech-profile.ts';
import { spokenNarration } from './pronunciation.ts';

type Recording = { project: string; asset: string; hash: string; calibrationProfile: string | null; duration: number; payload: string };

export function narrationEstimate(db: StudioDatabase, project: string): NarrationEstimate {
  const row = db.db.prepare(`SELECT v.scriptRevision AS revision,a.duration,a.voice
    FROM voice_versions v JOIN voice_assets a ON a.asset=v.asset WHERE v.project=? AND v.status='approved'
    ORDER BY v.created DESC LIMIT 1`).get(project) as NarrationEstimate['measured'] | undefined;
  const measured = row ? { ...row } : null;
  const preferred = db.db.prepare('SELECT settings FROM preferred_gemini_voice WHERE project=?').get(project);
  const settings = typeof preferred?.settings === 'string' ? JSON.parse(preferred.settings) as GeminiVoiceSettings : defaultGeminiVoice;
  const fallback = { wordsPerMinute: 126, samples: 0, basis: 'fallback' as const, measured };
  if (settings.voice !== 'Charon') return fallback;

  const rows = db.db.prepare(`SELECT v.project,a.asset,a.hash,a.calibrationProfile,a.duration,s.payload
    FROM voice_versions v JOIN voice_assets a ON v.asset=a.asset
    JOIN script_versions s ON v.project=s.project AND v.scriptRevision=s.revision
    WHERE (v.calibrationApprovedAt IS NOT NULL OR EXISTS (
      SELECT 1 FROM voice_adjustments j JOIN voice_versions tuned ON tuned.id=j.take
      WHERE j.original=v.id AND tuned.project=v.project AND tuned.scriptRevision=v.scriptRevision AND tuned.status='approved'
    )) AND v.status!='rejected' AND a.model=? AND a.voice='Charon' AND a.provider='gemini'
    ORDER BY (v.project=?) DESC,v.calibrationApprovedAt DESC,v.rowid DESC LIMIT 100`).all(geminiTtsModel, project) as unknown as Recording[];
  const style = speechStyle(settings, false);
  const profile = speechHash(settings.voice, '', style, false);
  const seen = new Set<string>();
  const rates: { local: boolean; rate: number }[] = [];
  for (const row of rows) {
    const script = JSON.parse(row.payload) as ScriptVersion;
    if (script.state !== 'approved' || seen.has(row.asset)) continue;
    const text = spokenNarration(script);
    if ((row.calibrationProfile ?? (row.hash === speechHash(settings.voice, text, style, false) ? profile : null)) !== profile) continue;
    const words = wordCount(text);
    const rate = words * 60 / row.duration;
    if (words < 35 || row.duration < 20 || row.duration > 120 || rate < 65 || rate > 230) continue;
    seen.add(row.asset);
    rates.push({ local: row.project === project, rate });
  }
  const local = rates.filter((sample) => sample.local);
  const basis = local.length >= 2 ? 'project' : 'compatible';
  const ordered = (basis === 'project' ? local : rates).slice(0, 9).map(({ rate }) => rate).sort((a, b) => a - b);
  if (ordered.length < 2) return { ...fallback, samples: ordered.length };
  const middle = Math.floor(ordered.length / 2);
  const median = ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
  return { wordsPerMinute: Math.round(median), samples: ordered.length, basis, measured };
}
