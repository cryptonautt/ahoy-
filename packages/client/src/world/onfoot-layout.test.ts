// Geometry guard: the on-foot UI (RUN context slot, interact prompt pill) must not overlap the stick, the fire cluster,
// VIEW / AUTO buttons at the phone viewports we support. Mirrors touch-layout.ts defaults (bottom-left / bottom-right px).
import { describe, expect, it } from 'vitest';
import { TOUCH_LAYOUTS } from './touch-layout';

interface R { l: number; r: number; b: number; t: number } // px from left; px from bottom
const rect = (l: number, b: number, w: number, h: number): R => ({ l, r: l + w, b, t: b + h });
const hit = (a: R, b: R) => a.l < b.r && b.l < a.r && a.b < b.t && b.b < a.t;

const VIEWPORTS = [{ w: 390, h: 844 }, { w: 360, h: 640 }, { w: 844, h: 390 }, { w: 667, h: 375 }];
const PILL = { w: 200, h: 44, bottom: 150 }; // ui/interact-prompt.ts: bottom:150px, centred, widest label ~200 px

describe('on-foot UI vs touch controls', () => {
  for (const vp of VIEWPORTS) {
    const orient = vp.w > vp.h ? 'landscape' : 'portrait';
    const entry = [...TOUCH_LAYOUTS].reverse().find(e => e.name === orient)!;
    const L = entry.layout;
    const controls: Record<string, R> = {
      stick: rect(L.stick.left, L.stick.bottom, L.stick.size, L.stick.size),
      cluster: rect(vp.w - L.cluster.right - L.cluster.width, L.cluster.bottom, L.cluster.width, L.cluster.height),
      view: rect(L.view.left, L.view.bottom, L.view.w, L.view.h),
      autoFire: rect(L.autoFire.left, L.autoFire.bottom, L.autoFire.w, L.autoFire.h),
    };
    it(`RUN slot clears every control at ${vp.w}x${vp.h}`, () => {
      const slot = rect(vp.w - L.ctxActions.right - L.ctxActions.w, L.ctxActions.bottom, L.ctxActions.w, L.ctxActions.h);
      for (const [name, c] of Object.entries(controls)) expect(hit(slot, c), `slot vs ${name}`).toBe(false);
      expect(slot.l).toBeGreaterThanOrEqual(0);
      expect(slot.t).toBeLessThanOrEqual(vp.h);
    });
    it(`interact pill clears every control at ${vp.w}x${vp.h}`, () => {
      const pill = rect((vp.w - PILL.w) / 2, PILL.bottom, PILL.w, PILL.h);
      for (const [name, c] of Object.entries(controls)) expect(hit(pill, c), `pill vs ${name}`).toBe(false);
    });
  }

});

describe('on-foot combat buttons (up to 4 + RUN in the context stack)', () => {
  const BTN_GAP = 8;
  const STACK = 5; // attack, guard, reload, swap + RUN
  for (const vp of VIEWPORTS) {
    const orient = vp.w > vp.h ? 'landscape' : 'portrait';
    const L = [...TOUCH_LAYOUTS].reverse().find(e => e.name === orient)!.layout;
    it(`stack stays on screen (wrapping into columns) at ${vp.w}x${vp.h}`, () => {
      const room = vp.h - (L.ctxActions.bottom + L.ctxActions.h) + L.ctxActions.h; // vertical room from the slot's bottom edge
      const perColumn = Math.max(1, Math.floor((room - 8 + BTN_GAP) / (L.ctxActions.h + BTN_GAP)));
      const columns = Math.ceil(STACK / perColumn);
      const left = vp.w - L.ctxActions.right - columns * L.ctxActions.w - (columns - 1) * BTN_GAP;
      expect(left, 'columns fit horizontally').toBeGreaterThanOrEqual(0);
      const high = Math.min(STACK, perColumn);
      const stack = rect(left, L.ctxActions.bottom, columns * L.ctxActions.w + (columns - 1) * BTN_GAP, high * L.ctxActions.h + (high - 1) * BTN_GAP);
      expect(stack.t, 'stack fits vertically').toBeLessThanOrEqual(vp.h);
      const others: Record<string, R> = {
        stick: rect(L.stick.left, L.stick.bottom, L.stick.size, L.stick.size),
        cluster: rect(vp.w - L.cluster.right - L.cluster.width, L.cluster.bottom, L.cluster.width, L.cluster.height),
        view: rect(L.view.left, L.view.bottom, L.view.w, L.view.h),
        autoFire: rect(L.autoFire.left, L.autoFire.bottom, L.autoFire.w, L.autoFire.h),
      };
      for (const [name, c] of Object.entries(others)) expect(hit(stack, c), `stack vs ${name}`).toBe(false);
    });
  }
});
