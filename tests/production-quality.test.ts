import { parseVideoAdvice, videoAnalysisBrief } from '../src/design/video-analysis.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceSignals } from '../src/director-evidence.ts';
import { titleWarnings } from '../src/main/design/text-quality.ts';
import { inspectQualityLog } from '../src/main/design/quality.ts';

test('timestamped QC finds blank, frozen and silent intervals and excludes the branded hold', () => {
  const samples = inspectQualityLog(`[blackdetect] black_start:2 black_end:2.7 black_duration:0.7
[freezedetect] freeze_start: 5.5
[freezedetect] freeze_end: 8
[silencedetect] silence_start: 14
[silencedetect] silence_end: 15.4
[freezedetect] freeze_start: 59
[silencedetect] silence_start: 59`, 59);
  assert.deepEqual(samples.map(({ check, from, to }) => [check, from, to]), [
    ['black', 2, 2.7], ['frozen', 5.5, 8], ['silent', 14, 15.4],
  ]);
});

test('QC reports interrupted observations at the end of applicable footage and narration', () => {
  const rows = inspectQualityLog('freeze_start: 56\nsilence_start: 57', 59);
  assert.deepEqual(rows.map(({ check, from, to }) => [check, from, to]), [['frozen', 56, 58], ['silent', 57, 59]]);
});

test('evidence triage flags dated sources and conflicting figures without treating them as a verdict', () => {
  const example = evidenceSignals({ id: 'fixture', query: 'test', created: 0, notes: [], sources: [
    { url: 'https://a.example', title: 'A', publisher: 'A', excerpt: '', kind: 'official', published: '2020-01-01' },
    { url: 'https://b.example', title: 'B', publisher: 'B', excerpt: '', kind: 'publication', published: '2021-01-01' },
  ], claims: [
    { text: 'Desktop market adoption increased to 10%', sourceUrl: 'https://a.example', status: 'source-reported' },
    { text: 'Desktop market adoption increased to 20%', sourceUrl: 'https://b.example', status: 'source-reported' },
  ] }, Date.UTC(2025, 0, 1));
  assert.equal(example.length, 3);
  assert.match(example.join(' '), /different years or percentages/);
});

test('headline layout advisories distinguish fitted size, overflow and footage overlap', () => {
  const box = { x: 5, y: 10, w: 50, h: 20 };
  const fitted = { safe: box, textSize: 45, fit: { width: 300, availableWidth: 500, height: 80, availableHeight: 120 } };
  assert.deepEqual(titleWarnings(fitted, { ...box, x: 55 }), []);
  assert.equal(titleWarnings({ ...fitted, textSize: 30, fit: { ...fitted.fit, width: 510 } }, { ...box, x: 50 }).length, 3);
});

test('Source footage QC supports intervals beyond the production outro', () => {
  const rows = inspectQualityLog(
    'freeze_start: 65\nfreeze_end: 72', 0, 90);
  assert.deepEqual(rows.map(({ check, from, to }) => [check, from, to]),
    [['frozen', 65, 72]]);
});

test('Source footage QC bounds unfinished intervals to the selected source range', () => {
  const rows = inspectQualityLog('freeze_start: 75', 0, 90);
  assert.deepEqual(rows.map(({ check, from, to }) => [check, from, to]),
    [['frozen', 75, 90]]);
});

test('Video analysis imports bounded timestamped advisory findings', () => {
  const rows = parseVideoAdvice(JSON.stringify([
    { from: 20, to: 22, category: 'text', detail: 'Inspect headline.' },
    { from: 2, to: 5, category: 'sync', detail: 'Check narration.' },
  ]));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].from, 2);
  assert.match(videoAnalysisBrief('portrait'), /portrait/);
  assert.deepEqual(parseVideoAdvice('[]'), []);
});

test('Video analysis rejects invalid timestamps and categories', () => {
  const valid = {
    from: 2, to: 5, category: 'sync', detail: 'Check narration.',
  };
  for (const change of [
    { from: -1 }, { to: 61 }, { to: 1 },
    { category: 'approved' }, { detail: '' },
    { from: '2' }, { detail: 'x'.repeat(1001) },
  ]) {
    assert.throws(() => parseVideoAdvice(
      JSON.stringify([{ ...valid, ...change }])));
  }
  assert.throws(() => parseVideoAdvice('invalid JSON'));
  assert.throws(() => parseVideoAdvice('{}'));
  assert.throws(() => parseVideoAdvice(
    JSON.stringify(Array(31).fill(valid))));
});

test('Video analysis accepts Gemini fenced JSON output', () => {
  const text = ['```json', '[]', '```'].join('\n');
  assert.deepEqual(parseVideoAdvice(text), []);
});
