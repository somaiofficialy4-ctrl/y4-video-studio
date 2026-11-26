import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { animationsById, effectsById, fontById, fonts, textAnimations, textDesigns, textEffects } from '../src/typography/catalog.ts';
import { reserveTitle, suggestTypography, textMotion, titleLayout } from '../src/typography/layout.ts';
import { validateTypography } from '../src/typography/settings.ts';
import { walkthroughHtml } from '../src/design/hyperframes.ts';
import { defaultDesign } from '../src/design/contracts.ts';

test('bundled typography catalogs have exact counts, distinct recipes, and licensed local assets', () => {
  const { fonts: receipts } = JSON.parse(readFileSync('TYPOGRAPHY_VERIFICATION.json', 'utf8'));
  assert.equal(fonts.length, 200);
  assert.equal(new Set(fonts.map(({ name }) => name.toLowerCase())).size, 200);
  for (const [catalog, expected] of [[textDesigns, 300], [textAnimations, 100], [textEffects, 50]] as const) {
    assert.equal(catalog.length, expected);
    assert.equal(new Set(catalog.map(({ id }) => id)).size, expected);
    assert.equal(new Set(catalog.map(({ id, name, category, ...recipe }) => JSON.stringify([id.length > 0 && name.length > 0 && category.length > 0, recipe]))).size, expected);
  }
  assert.equal(receipts.length, 200);
  for (const { id, fontHash, licenseHash } of receipts) {
    assert.ok(fontById.has(id));
    assert.equal(createHash('sha256').update(readFileSync(`assets/typography-fonts/${id}.ttf`)).digest('hex'), fontHash);
    assert.equal(createHash('sha256').update(readFileSync(`assets/typography-fonts/${id}.OFL.txt`)).digest('hex'), licenseHash);
  }
  for (const design of textDesigns) {
    assert.ok(fontById.has(design.font), design.font);
    assert.ok(fontById.has(design.pairing), design.pairing);
  }
});

test('shared typography keeps long Somali words and apostrophes inside the reserved title area', () => {
  const title = 'Tiknoolajiyadda cusub waxay fududaynaysaa go’aamada ganacsiga iyo ilaalinta ammaanka xogta';
  for (const [width, height] of [[1920, 1080], [1080, 1920]]) {
    for (const box of [{ x: 6, y: 12, w: 88, h: 20 }, { x: 6, y: 31, w: 24, h: 42 }]) {
      const plan = titleLayout({ settings: { design: 'dispatch-two-line-deck', effect: 'glass-underline' }, title,
        label: 'Wararka', category: 'Technology News', box, width, height, scale: 1, motion: 100 });
      assert.equal(plan.lines.map(({ line }) => line).join(' '), title);
      assert.ok(plan.textSize >= 38);
      assert.ok(plan.lines.length * plan.textSize * Number(plan.typography.lineHeight) < height * box.h / 100);
    }
  }
  assert.equal(reserveTitle({ x: 5, y: 10, w: 40, h: 20 }, { x: 40, y: 15, w: 50, h: 30 }).w, 35);
  assert.match(suggestTypography('Wararka AI', 'AI News', true), /^dispatch/);
  assert.match(suggestTypography('Xogta cusub', '', true, 'Amniga internetka'), /^advisory/);
});

test('font, animation, and effect overrides are allowlisted and motion resolves deterministically', () => {
  assert.throws(() => validateTypography({ design: 'automatic', font: '../../private' }));
  assert.throws(() => validateTypography({ design: 'automatic', color: 'url(invalid)' }));
  assert.throws(() => validateTypography({ design: 'automatic', speed: Infinity }));
  const animation = animationsById.get('rise-cascade')!;
  const settings = validateTypography({ design: 'signal-lead', animation: animation.id, effect: 'outline-bracket', font: 'inter' });
  assert.equal(settings.effect, effectsById.get('outline-bracket')?.id);
  assert.notDeepEqual(textMotion(animation, 0, .8, .4), textMotion(animation, 8, .8, .4));
  assert.deepEqual(textMotion(animation, 900, .8, .4), textMotion(animation, animation.frames, .8, .4));
});

test('HyperFrames stages just the selected faces and serializes escaped frame-driven scene typography', () => {
  const title = 'Go’aanka & teknoolajiyadda';
  const text = walkthroughHtml({ settings: { ...defaultDesign, typography: { design: 'signal-lead' } },
    manifest: { title, narrationFrames: 1700, scenes: [
      { index: 0, from: 0, frames: 90, clips: [], typography: { design: 'dispatch-lead', font: 'orbitron', animation: 'shutter-cascade' } },
    ] }, format: 'portrait', from: 0, frames: 90, outroFrom: 1740, scale: .4,
    asset: () => undefined, fontAsset: (id) => id + '.ttf' });
  assert.match(text, /data-typography-title/);
  assert.match(text, /url\("orbitron\.ttf"\)/);
  assert.doesNotMatch(text, /url\("spacegrotesk\.ttf"\)/);
  assert.match(text, /Go’aanka &amp; teknoolajiyadda/);
  assert.match(text, /@keyframes title-shutter-cascade/);
});

test('independent outline, shadow, highlight, and panel controls share one render plan', () => {
  const settings = validateTypography({ design: 'signal-lead', outline: true, shadow: true, highlight: true, panel: true });
  const plan = titleLayout({ settings, title: "Da'da internetka", label: 'Y4', category: 'Technology News',
    box: { x: 8, y: 11, w: 80, h: 20 }, width: 1920, height: 1080, scale: .4, motion: 0 });
  assert.ok(plan.typography.WebkitTextStroke);
  assert.ok(plan.typography.textShadow);
  assert.ok(plan.surface.background);
  assert.ok(plan.lines[0].style.backgroundColor);
  assert.equal(plan.animation, undefined);
  assert.throws(() => validateTypography({ design: 'signal-lead', outline: 3 }));
});
