import type { QualityFinding } from '../../design/contracts.ts';

export function inspectQualityLog(log: string, narrationSeconds: number, visualEnd = 58): QualityFinding[] {
  const findings: QualityFinding[] = [];
  const add = (check: QualityFinding['check'], from: number, to: number, detail: string) => {
    if (Number.isFinite(from) && Number.isFinite(to) && to > from && findings.length < 50) {
      findings.push({ check, from, to, detail });
    }
  };
  let frozen: number | undefined;
  let silent: number | undefined;
  for (const line of log.split('\n')) {
    const black = /black_start:([\d.]+)\s+black_end:([\d.]+)/.exec(line);
    if (black) add('black', +black[1], +black[2], 'Inspect the blank interval and replace or retrim the source clip if unintended.');
    const freezeStart = /freeze_start:\s*([\d.]+)/.exec(line);
    if (freezeStart) frozen = +freezeStart[1];
    const freezeEnd = /freeze_end:\s*([\d.]+)/.exec(line);
    if (freezeEnd && frozen !== undefined) {
      add('frozen', frozen, Math.min(+freezeEnd[1], visualEnd), 'Check for a stationary source or an intentional hold.');
      frozen = undefined;
    }
    const silenceStart = /silence_start:\s*([\d.]+)/.exec(line);
    if (silenceStart) silent = +silenceStart[1];
    const silenceEnd = /silence_end:\s*([\d.]+)/.exec(line);
    if (silenceEnd && silent !== undefined) {
      add('silent', silent, Math.min(+silenceEnd[1], narrationSeconds), 'Listen for a missing narration segment or an intentional pause.');
      silent = undefined;
    }
  }
  if (frozen !== undefined) add('frozen', frozen, visualEnd, 'Check for a stationary source or an intentional hold.');
  if (silent !== undefined) add('silent', silent, narrationSeconds, 'Listen for a missing narration segment or an intentional pause.');
  return findings.sort((a, b) => a.from - b.from);
}

export function contextualQuality(findings: QualityFinding[], sourceIntervals: QualityFinding[]) {
  return findings.map((finding) => {
    const matched = sourceIntervals.some((source) => source.check === finding.check &&
      Math.min(finding.to, source.to) - Math.max(finding.from, source.from) >= (finding.to - finding.from) * .8);
    if (!matched) return finding;
    return { ...finding, detail: finding.check === 'silent'
      ? 'A pause is also present in the approved narration. Listen to confirm its context.'
      : 'The approved footage is also nearly stationary here. Inspect the shot to confirm the rendered match.' };
  });
}
