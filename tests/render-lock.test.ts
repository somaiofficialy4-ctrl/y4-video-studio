import assert from 'node:assert/strict';
import { test } from 'node:test';
import { motionRenderBusy, reserveMotionRender } from '../src/main/design/render-lock.ts';

test('render reservations reject overlap and stale release cannot unlock another reservation', () => {
  assert.equal(motionRenderBusy(), false);
  const first = reserveMotionRender();
  try {
    assert.equal(motionRenderBusy(), true);
    assert.throws(() => reserveMotionRender(), /current local render/);
  } finally {
    first();
  }
  assert.equal(motionRenderBusy(), false);

  const second = reserveMotionRender();
  try {
    first();
    assert.equal(motionRenderBusy(), true);
    assert.throws(() => reserveMotionRender(), /current local render/);
  } finally {
    second();
  }
  assert.equal(motionRenderBusy(), false);
});
