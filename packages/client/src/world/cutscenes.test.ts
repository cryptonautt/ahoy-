import { describe, expect, it } from 'vitest';
import { ALL_CUTSCENES, clearFor, introFor } from './cutscenes';
import { CutsceneDirector } from './cutscene';

describe('Act I cutscenes', () => {
  it('has an intro and a clear for stages 1–4 and none beyond', () => {
    for (let s = 1; s <= 4; s++) { expect(introFor(s)?.id).toBe(`intro-${s}`); expect(clearFor(s)?.id).toBe(`clear-${s}`); }
    expect(introFor(5)).toBeNull();
    expect(clearFor(5)).toBeNull();
  });
  it('ids are unique and shots are well formed', () => {
    expect(new Set(ALL_CUTSCENES.map(c => c.id)).size).toBe(ALL_CUTSCENES.length);
    for (const c of ALL_CUTSCENES) {
      expect(c.shots.length).toBeGreaterThan(0);
      for (const s of c.shots) {
        expect(s.durationSec).toBeGreaterThan(0);
        for (const p of [s.from, s.to]) expect(p.y).toBeGreaterThan(0); // never below the water line
      }
    }
  });
  it('every clear cutscene ends on a shard with a caption; intros stay under 30 s and clears under 20 s', () => {
    for (let s = 1; s <= 4; s++) {
      const clear = clearFor(s)!, last = clear.shots[clear.shots.length - 1];
      expect(last.shard).toBe(true);
      expect(last.caption).toBeTruthy();
      const total = (c: typeof clear) => c.shots.reduce((a, x) => a + x.durationSec, 0);
      expect(total(introFor(s)!)).toBeLessThan(30);
      expect(total(clear)).toBeLessThan(20);
    }
  });
  it('plays through the director from start to finish', () => {
    for (const c of ALL_CUTSCENES) {
      const d = new CutsceneDirector(); let ended = false;
      d.onDone(() => { ended = true; });
      d.play(c, { x: 0, z: 0, heading: 1 });
      for (let i = 0; i < 60 * 40 && d.active; i++) d.update(1 / 60);
      expect(ended).toBe(true);
    }
  });
});
