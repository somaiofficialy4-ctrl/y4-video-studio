import { catalog } from '../src/design/catalog.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultDesign, type DesignState } from '../src/design/contracts.ts';
import { needsEncodedPreview, visualSegments } from '../src/design/segments.ts';
import { rankTemplates } from '../src/design/recommendations.ts';

const state: DesignState = {
  approval: 'approved', revision: 1, issues: [], settings: defaultDesign, recommendation: 'demo', reason: 'Interface footage.',
  narrationSeconds: 38.6, preview: { frames: 1195, outroFrom: 1135 },
  manifest: { title: 'Local fixture', narrationFrames: 1158, scenes: [
    { index: 0, from: 0, frames: 400, clips: [] },
    { index: 1, from: 400, frames: 735, clips: [], template: 'hf-interface-walkthrough' },
    { index: 2, from: 1135, frames: 23, clips: [], branding: true },
  ] },
};

test('Scene assignments partition exact frame ranges and continue the last design through one outro', () => {
  assert.equal(needsEncodedPreview(state), true);
  assert.deepEqual(visualSegments(state, 390, 1195, 1135), [
    { from: 390, end: 400, template: 'demo' },
    { from: 400, end: 1195, template: 'hf-interface-walkthrough' },
  ]);
  assert.deepEqual(visualSegments(state, 50, 88, 1135), [{ from: 50, end: 88, template: 'demo' }]);
  const late = structuredClone(state);
  late.manifest.scenes.push({ index: 3, from: 1745, frames: 5, clips: [], template: 'demo' });
  late.manifest.scenes.splice(2, 1);
  assert.throws(() => visualSegments(late, 0, 1800, 1740), /same template/);
});

test('Local ranked recommendations explain preferences and penalize recently used templates', () => {
  const clips = [{ width: 1080, height: 1920, provenance: 'Website recording' as const }];
  const ranked = rankTemplates({ primary: 'demo', reason: 'Step-by-step narration.', clips,
    format: 'portrait', favorites: ['hf-interface-walkthrough'], recent: ['demo'] });
  assert.equal(ranked.length, 3);
  assert.equal(ranked[0].id, 'demo');
  assert.match(ranked[0].reason, /Step-by-step.*orientation/);
  assert.equal(ranked[1].id, 'hf-interface-walkthrough');
  assert.match(ranked[1].reason, /favorites/);
});


test('Phone framing can outrank a recently used whole-video recommendation for vertical source footage', () => {
  const [{ id, reason }] = rankTemplates({ primary: 'demo', reason: 'A product demonstration.',
    topic: 'Android mobile app', format: 'portrait', recent: ['demo'], favorites: [],
    clips: [{ width: 1080, height: 1920, provenance: 'Product footage' }] });
  assert.equal(catalog.find((entry) => entry.id === id)?.category, 'Mobile App Showcase');
  assert.match(reason, /mobile app.*Tall moving footage/);
});
