import { describe, expect, it } from 'vitest';
import {
  TOUCH_CONTROL_IDS, TOUCH_LAYOUTS, boxToPos, computeBoxes, effectiveScale, hudZone, isDefaultTouch, minTop, overlapping, reserveFromBoxes,
  sanitizeNumber, sanitizeTouchLayout, touchReserve, TOUCH_SCALE, type TouchViewport,
} from './touch-layout';

const none = { t: 0, r: 0, b: 0, l: 0 };
const phoneL: TouchViewport = { w: 844, h: 390, safe: none };
const phoneP: TouchViewport = { w: 390, h: 844, safe: none };
const inside = (vp: TouchViewport) => (b: { left: number; top: number; w: number; h: number }) =>
  b.left >= vp.safe.l - 0.01 && b.top >= vp.safe.t - 0.01 && b.left + b.w <= vp.w - vp.safe.r + 0.01 && b.top + b.h <= vp.h - vp.safe.b + 0.01;

describe('touch layout', () => {
  it('default boxes reproduce the original corner layout', () => {
    const b = computeBoxes(phoneL, 1, undefined);
    expect(b.stick).toEqual({ left: 16, top: 390 - 24 - 116, w: 116, h: 116 });
    // Bow fire: cluster right 10 + 89, bottom 8 + 72.
    expect(b.bow).toEqual({ left: 844 - 99 - 58, top: 390 - 80 - 58, w: 58, h: 58 });
    expect(b.sail).toEqual({ left: 844 - 10 - 48, top: 390 - 38 - 138, w: 48, h: 138 });
  });

  it('default layout has no overlapping controls in either orientation, at any size', () => {
    for (const vp of [phoneL, phoneP, { w: 1024, h: 768, safe: none }]) {
      for (const s of [TOUCH_SCALE.min, 1, TOUCH_SCALE.max]) {
        const b = computeBoxes(vp, s, undefined);
        expect([...overlapping(b)], `${vp.w}x${vp.h} @${s}`).toEqual([]);
        expect(Object.values(b).every(inside(vp))).toBe(true);
      }
    }
  });

  it('default reserves never exceed the generated CSS (touchReserve)', () => {
    for (const vp of [phoneL, { w: 667, h: 375, safe: none }]) {
      const l = TOUCH_LAYOUTS.find((x) => x.name === (vp.w > vp.h ? 'landscape' : 'portrait'))!.layout;
      const css = touchReserve(l);
      const js = reserveFromBoxes(computeBoxes(vp, 1, undefined), vp, false);
      expect(js.lw).toBe(css.lw);
      expect(js.lh).toBe(css.lh);
      expect(js.rw).toBeLessThanOrEqual(css.rw);
      expect(js.rh).toBeLessThanOrEqual(css.rh);
    }
  });

  it('a saved spot is the item centre; it is clamped on screen and below the top dock', () => {
    const b = computeBoxes(phoneL, 1, { stick: { x: 0.5, y: 0.35 } });
    expect(b.stick.left + b.stick.w / 2).toBeCloseTo(422);
    expect(b.stick.top + b.stick.h / 2).toBeCloseTo(136.5);
    const edge = computeBoxes(phoneL, 1, { bow: { x: 1, y: 0 } });
    expect(edge.bow.left + edge.bow.w).toBeCloseTo(844);
    expect(edge.bow.top).toBe(minTop(phoneL));
  });

  it('safe-area insets keep controls clear of notches', () => {
    const vp: TouchViewport = { w: 844, h: 390, safe: { t: 0, r: 47, b: 21, l: 47 } };
    const b = computeBoxes(vp, 1.3, { port: { x: 0.99, y: 0.99 }, stick: { x: 0, y: 1 } });
    for (const id of TOUCH_CONTROL_IDS) expect(inside(vp)(b[id]), id).toBe(true);
  });

  it('boxToPos round-trips through computeBoxes', () => {
    const b = computeBoxes(phoneP, 1.1, undefined);
    const moved = { ...b.primary, left: 100, top: 400 };
    const pos = boxToPos(moved, phoneP);
    const again = computeBoxes(phoneP, 1.1, { primary: pos });
    expect(again.primary.left).toBeCloseTo(100, 0);
    expect(again.primary.top).toBeCloseTo(400, 0);
  });

  it('a control moved across the screen moves its reserve to that side; reserves are capped', () => {
    const b = computeBoxes(phoneL, 1, { port: { x: 0.27, y: 0.9 } });
    const r = reserveFromBoxes(b, phoneL, false);
    expect(r.lw).toBeGreaterThan(204);
    const high = reserveFromBoxes(computeBoxes(phoneL, 1, { sail: { x: 0.9, y: 0.25 } }), phoneL, false);
    expect(high.rh).toBeLessThanOrEqual(Math.round(390 * 0.8));
    const wide = reserveFromBoxes(computeBoxes(phoneL, 1, { stick: { x: 0.49, y: 0.8 } }), phoneL, false);
    expect(wide.lw).toBeLessThanOrEqual(Math.round(844 * 0.42));
  });

  it('the context-action slot only counts while an action shows', () => {
    const b = computeBoxes(phoneL, 1, undefined);
    expect(reserveFromBoxes(b, phoneL, true).rh).toBeGreaterThan(reserveFromBoxes(b, phoneL, false).rh);
  });

  it('the size is reduced only where the default groups would not fit side by side', () => {
    expect(effectiveScale(phoneL, 1.3)).toBe(1.3);
    expect(effectiveScale(phoneP, 1.3)).toBeLessThan(1.3);
    expect(effectiveScale(phoneP, 1)).toBe(1);
  });

  it('no control can be dropped on the station bar band', () => {
    for (const vp of [phoneL, phoneP, { w: 667, h: 375, safe: none }]) {
      const z = hudZone(vp);
      const b = computeBoxes(vp, 1, { stick: { x: 0.5, y: 0.97 }, port: { x: 0.5, y: 0.9 } });
      for (const id of ['stick', 'port'] as const) expect(b[id].top + b[id].h, `${vp.w}x${vp.h} ${id}`).toBeLessThanOrEqual(z.top + 0.01);
      // Landscape: the default groups sit beside the band, never in it.
      if (vp.w > vp.h) {
        const d = computeBoxes(vp, 1, undefined);
        for (const id of TOUCH_CONTROL_IDS) {
          const clear = d[id].left + d[id].w <= z.left || d[id].left >= z.left + z.w || d[id].top + d[id].h <= z.top;
          expect(clear, `${vp.w}x${vp.h} ${id}`).toBe(true);
        }
      }
    }
    // A stick lifted out of the band no longer squeezes the bottom HUD row.
    const r = reserveFromBoxes(computeBoxes(phoneL, 1, { stick: { x: 0.5, y: 0.97 } }), phoneL, false);
    expect(r.rw).toBe(192);
  });

  it('flags overlapping controls', () => {
    const b = computeBoxes(phoneL, 1, { bow: { x: 0.5, y: 0.5 }, port: { x: 0.5, y: 0.5 } });
    expect([...overlapping(b)].sort()).toEqual(['bow', 'port']);
  });

  it('sanitises saved settings from localStorage', () => {
    expect(sanitizeTouchLayout(null)).toEqual({});
    expect(sanitizeTouchLayout({ portrait: { stick: { x: 2, y: -1 }, nope: { x: 0.1, y: 0.1 }, bow: { x: 'a', y: 1 } } }))
      .toEqual({ portrait: { stick: { x: 1, y: 0 } } });
    expect(sanitizeNumber(undefined, TOUCH_SCALE)).toBe(1);
    expect(sanitizeNumber(9, TOUCH_SCALE)).toBe(TOUCH_SCALE.max);
    expect(isDefaultTouch({}, 1, 1)).toBe(true);
    expect(isDefaultTouch({ landscape: { stick: { x: 0.5, y: 0.5 } } }, 1, 1)).toBe(false);
  });
});
