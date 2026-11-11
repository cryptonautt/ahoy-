import { describe, expect, it } from 'vitest';
import {
  clampToSafe, editorBarSpot, hudBoxToPos, hudLayoutKey, isDefaultHud, keyboardZones, overlapArea, placeHudBox, placeHudItems, posToBox,
  sanitizeHudLayout, touchZones,
} from './hud-layout';
import { computeBoxes, hudZone, type Box, type TouchViewport } from './touch-layout';

const none = { t: 0, r: 0, b: 0, l: 0 };
const phoneL: TouchViewport = { w: 844, h: 390, safe: none };
const phoneP: TouchViewport = { w: 390, h: 844, safe: none };
const desk: TouchViewport = { w: 1366, h: 768, safe: none };
const notch: TouchViewport = { w: 844, h: 390, safe: { t: 0, r: 47, b: 21, l: 47 } };
const inside = (vp: TouchViewport, b: Box) =>
  b.left >= vp.safe.l - 0.01 && b.top >= vp.safe.t - 0.01 && b.left + b.w <= vp.w - vp.safe.r + 0.01 && b.top + b.h <= vp.h - vp.safe.b + 0.01;
const clear = (b: Box, obs: Box[], gap = 4) => obs.every((o) => overlapArea(b, { left: o.left - gap + 0.02, top: o.top - gap + 0.02, w: o.w + 2 * gap - 0.04, h: o.h + 2 * gap - 0.04 }) === 0);

describe('hud layout', () => {
  it('picks one layout per compact orientation and one for the roomy HUD', () => {
    expect(hudLayoutKey(phoneL, false)).toBe('landscape');
    expect(hudLayoutKey(phoneP, false)).toBe('portrait');
    expect(hudLayoutKey(desk, true)).toBe('roomy');
  });

  it('keeps a free spot as it is and clamps into the safe area', () => {
    const b = { left: 300, top: 120, w: 52, h: 44 };
    expect(placeHudBox(b, phoneL, [])).toEqual(b);
    const off = placeHudBox({ left: -40, top: 380, w: 52, h: 44 }, notch, []);
    expect(off).toEqual({ left: 47, top: 390 - 21 - 44, w: 52, h: 44 });
    expect(inside(notch, off)).toBe(true);
  });

  it('pushes a button to the nearest spot clear of an obstacle', () => {
    const obs = { left: 400, top: 100, w: 100, h: 100 };
    // Mostly over the right part: goes right (nearest edge), keeping the gap.
    const b = placeHudBox({ left: 470, top: 130, w: 50, h: 40 }, phoneL, [obs]);
    expect(b).toEqual({ left: 504, top: 130, w: 50, h: 40 });
    expect(clear(b, [obs])).toBe(true);
  });

  it('never covers a touch control or the station band, on any viewport', () => {
    for (const vp of [phoneL, phoneP, notch, { w: 1024, h: 768, safe: none }, { w: 667, h: 375, safe: none }]) {
      const tc = Object.values(computeBoxes(vp, 1, undefined));
      const zones = touchZones(vp);
      const obs = [...tc, ...zones.map((z) => z.box)];
      for (let x = 0; x <= 1; x += 0.125) {
        for (let y = 0; y <= 1; y += 0.125) {
          const want = posToBox({ x, y }, 52, 44, vp);
          const b = placeHudBox(want, vp, obs);
          expect(inside(vp, b), `${vp.w}x${vp.h} ${x},${y}`).toBe(true);
          expect(clear(b, obs), `${vp.w}x${vp.h} ${x},${y} -> ${JSON.stringify(b)}`).toBe(true);
        }
      }
    }
  });

  it('places several moved buttons without overlapping each other', () => {
    const vp = phoneL;
    const same = posToBox({ x: 0.5, y: 0.3 }, 52, 44, vp);
    const out = placeHudItems(['map', 'crew', 'skills'], { map: same, crew: same, skills: same }, vp, [], touchZones(vp));
    const boxes = Object.values(out) as Box[];
    expect(boxes).toHaveLength(3);
    expect(out.map).toEqual(same); // first keeps its spot
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlapArea(boxes[i], boxes[j])).toBe(0);
  });

  it('keyboard zones keep the station bar, EXTRACT and the chat row clear (the chat button may stay home)', () => {
    const zones = keyboardZones(desk);
    const chatHome = { left: 12, top: 768 - 12 - 40, w: 40, h: 40 };
    const crew = placeHudItems(['crew'], { crew: chatHome }, desk, [], zones).crew!;
    expect(clear(crew, zones.map((z) => z.box))).toBe(true);
    const chat = placeHudItems(['chat'], { chat: chatHome }, desk, [], zones).chat!;
    expect(chat).toEqual(chatHome);
    // Station bar at the bottom centre.
    const mid = placeHudItems(['skills'], { skills: { left: 660, top: 700, w: 48, h: 40 } }, desk, [], zones).skills!;
    expect(mid.top + mid.h).toBeLessThanOrEqual(zones[0].box.top - 4 + 0.01);
  });

  it('returns the clamped box when there is no room at all', () => {
    const vp: TouchViewport = { w: 200, h: 100, safe: none };
    const b = placeHudBox({ left: 50, top: 20, w: 40, h: 40 }, vp, [{ left: 0, top: 0, w: 200, h: 100 }]);
    expect(b).toEqual({ left: 50, top: 20, w: 40, h: 40 });
  });

  it('round-trips a spot through centre fractions', () => {
    const b = { left: 200, top: 150, w: 52, h: 44 };
    const p = hudBoxToPos(b, phoneL);
    const back = posToBox(p, 52, 44, phoneL);
    expect(Math.abs(back.left - 200)).toBeLessThan(0.1);
    expect(Math.abs(back.top - 150)).toBeLessThan(0.1);
    expect(hudBoxToPos({ left: -100, top: -100, w: 52, h: 44 }, phoneL)).toEqual(hudBoxToPos(clampToSafe({ left: 0, top: 0, w: 52, h: 44 }, phoneL), phoneL));
  });

  it('moves the editor bar off the buttons', () => {
    const bar = { w: 600, h: 120 };
    expect(editorBarSpot(desk, bar, [])).toEqual({ left: 383, top: 8 });
    // A button under the centred top spot: the bar slides sideways if that clears it, else down.
    const side = editorBarSpot(desk, bar, [{ box: { left: 400, top: 0, w: 60, h: 60 }, weight: 1 }]);
    expect(side.top).toBe(8);
    expect(overlapArea({ ...side, w: 600, h: 120 }, { left: 400, top: 0, w: 60, h: 60 })).toBe(0);
    const row = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ box: { left: i * 200, top: 10, w: 44, h: 44 }, weight: 4 }));
    const down = editorBarSpot(desk, bar, row);
    expect(down.top).toBeGreaterThanOrEqual(54);
    expect(down.top).toBeLessThan(64);
    // No free spot: the lighter weight loses.
    const vp: TouchViewport = { w: 300, h: 200, safe: none };
    const s = editorBarSpot(vp, { w: 284, h: 92 }, [{ box: { left: 0, top: 0, w: 300, h: 100 }, weight: 4 }, { box: { left: 0, top: 100, w: 300, h: 100 }, weight: 1 }]);
    expect(s.top).toBe(100);
  });

  it('sanitizes saved layouts', () => {
    expect(sanitizeHudLayout(null)).toEqual({});
    expect(sanitizeHudLayout('x')).toEqual({});
    expect(sanitizeHudLayout({
      landscape: { map: { x: 0.5, y: 2 }, crew: { x: 'a', y: 0 }, bogus: { x: 0.1, y: 0.1 }, chat: { x: NaN, y: 0.2 } },
      portrait: {}, roomy: { skills: { x: -1, y: 0.25 } }, other: { map: { x: 0.1, y: 0.1 } },
    })).toEqual({ landscape: { map: { x: 0.5, y: 1 } }, roomy: { skills: { x: 0, y: 0.25 } } });
    expect(isDefaultHud({})).toBe(true);
    expect(isDefaultHud({ portrait: {} })).toBe(true);
    expect(isDefaultHud({ roomy: { chat: { x: 0.5, y: 0.5 } } })).toBe(false);
  });

  it('touch zones are the touch layout station band', () => {
    expect(touchZones(phoneP)[0].box).toEqual(hudZone(phoneP));
  });
});
