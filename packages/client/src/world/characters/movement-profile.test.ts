import { describe, expect, it } from 'vitest';
import {
  HEAD_TRACK, MOVE_LIMITS, MOVE_STYLES, blinkAmount, breathing, clampProfile, headTrack, idleOverlay, makeOverlay, seedUnit, talkOverlay, walkOverlay,
  type IdleKind, type MovementProfile,
} from './movement-profile';

const keys = Object.keys(MOVE_LIMITS) as (keyof typeof MOVE_LIMITS)[];

describe('movement profiles', () => {
  it('every style sits inside the hard limits', () => {
    for (const [name, p] of Object.entries(MOVE_STYLES)) for (const k of keys) {
      const [a, b] = MOVE_LIMITS[k];
      expect(p[k], `${name}.${k}`).toBeGreaterThanOrEqual(a);
      expect(p[k], `${name}.${k}`).toBeLessThanOrEqual(b);
    }
  });

  it('clampProfile pins wild and non-finite values', () => {
    const p = clampProfile({ ...MOVE_STYLES.default, stride: 9, lean: 5, limp: -3, armSwing: NaN, cadence: 0 });
    for (const k of keys) { const [a, b] = MOVE_LIMITS[k]; expect(p[k]).toBeGreaterThanOrEqual(a); expect(p[k]).toBeLessThanOrEqual(b); }
  });

  it('types differ the way they should', () => {
    const S = MOVE_STYLES;
    expect(S.elder.lean).toBeGreaterThan(S.soldier.lean);
    expect(S.soldier.lean).toBeLessThan(0);
    expect(S.elder.stride).toBeLessThan(S.captain.stride);
    expect(S.sailor.roll).toBeGreaterThan(S.merchant.roll);
    expect(S.merchant.cadence).toBeGreaterThan(S.laborer.cadence);
    expect(S.child.headBob).toBeGreaterThan(S.default.headBob);
    expect(S.castaway.drag).toBeGreaterThan(S.default.drag);
    expect(S.elder.limp).toBeGreaterThan(0);
    expect(S.tipsy.tipsy).toBeGreaterThan(0.5);
    expect(S.soldier.idle).toBe('scan');
  });

  it('walk and idle overlays stay bounded over time for every style and idle kind', () => {
    const o = makeOverlay();
    const kinds: IdleKind[] = ['none', 'scan', 'gesture', 'wipe', 'hammer', 'hoe', 'lean', 'fidget', 'sway', 'mend', 'count'];
    const check = (o: ReturnType<typeof makeOverlay>, label: string) => {
      for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) {
        expect(Number.isFinite(x as number), `${label} ${k}`).toBe(true);
        expect(Math.abs(x as number), `${label} ${k}`).toBeLessThan(k.startsWith('arm') && !k.startsWith('armScale') ? (k.startsWith('armD') ? 0.4 : 1.4) : k === 'armScale' ? 1.4 : k.startsWith('drag') ? 1.01 : k === 'hipsX' || k === 'hipsY' ? 0.05 : 0.8);
      }
    };
    for (const [name, p0] of Object.entries(MOVE_STYLES)) for (let i = 0; i < 80; i++) {
      const t = i * 0.37;
      check(walkOverlay(p0, (i * 0.0713) % 1, 1, i % 2, i, t, o), `walk ${name}`);
      for (const kind of kinds) { const p: MovementProfile = { ...p0, idle: kind }; check(idleOverlay(p, t, i, o), `idle ${name}/${kind}`); }
      check(talkOverlay(t, i, o), 'talk');
    }
  }, 60000);    // ~15 styles x 80 samples x 11 idle kinds of expect() calls: close to vitest's 5 s default on a busy machine

  it('walk sway is periodic in the gait phase and idle gestures are deterministic', () => {
    const a = walkOverlay(MOVE_STYLES.sailor, 0.2, 1, 0, 3, 0, makeOverlay()), b = walkOverlay(MOVE_STYLES.sailor, 2.2, 1, 0, 3, 0, makeOverlay());
    expect(b.hipsRz).toBeCloseTo(a.hipsRz, 6);
    expect(Math.abs(a.hipsRz)).toBeGreaterThan(0);
    expect(idleOverlay(MOVE_STYLES.soldier, 2, 5, makeOverlay())).toEqual(idleOverlay(MOVE_STYLES.soldier, 2, 5, makeOverlay()));
    let peak = 0; for (let i = 0; i < 100; i++) peak = Math.max(peak, Math.abs(idleOverlay(MOVE_STYLES.soldier, i * 0.2, 5, makeOverlay()).headRy));
    expect(peak).toBeGreaterThan(0.3);
  });

  it('head tracking clamps and releases', () => {
    const out = { yaw: 0, pitch: 0 };
    headTrack(3, 0, 2, out); expect(out).toEqual({ yaw: 0, pitch: 0 });         // behind the shoulder
    headTrack(0.5, 0, 20, out); expect(out.yaw).toBe(0);                          // out of range
    headTrack(1.8, 0.9, 1, out);
    expect(Math.abs(out.yaw)).toBeLessThanOrEqual(HEAD_TRACK.yaw + 1e-9);
    expect(out.pitch).toBeGreaterThanOrEqual(-HEAD_TRACK.up - 1e-9);
    expect(out.pitch).toBeLessThanOrEqual(HEAD_TRACK.down + 1e-9);
    headTrack(0.4, 0, 2, out); expect(out.yaw).toBeCloseTo(0.4, 6);
  });

  it('blinks briefly and rarely, breathes, and seeds spread', () => {
    let closed = 0; const N = 6000;
    for (let i = 0; i < N; i++) { const b = blinkAmount(i * 0.01, 7); expect(b).toBeGreaterThanOrEqual(0); expect(b).toBeLessThanOrEqual(1); if (b > 0.5) closed++; }
    expect(closed / N).toBeLessThan(0.08);
    expect(closed).toBeGreaterThan(0);
    expect(Math.abs(breathing(1, 2, 1))).toBeLessThan(0.03);
    expect(new Set(Array.from({ length: 20 }, (_, i) => seedUnit(i).toFixed(4))).size).toBe(20);
  });
});
