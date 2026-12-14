import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ISLANDS, composeAtmosphere, islandLayout, villageOf, villagerRoutine, type AtmosphereState } from '@ahoy/shared';
import { VILLAGER_CAP, VILLAGER_WALK, VillagerCrowd, activityPose, stepToward, buildSettlementView } from './settlements';

const day = composeAtmosphere(0.5, 0, 0), night = composeAtmosphere(0, 0, 0), storm = composeAtmosphere(0.5, 3, 0), dusk = composeAtmosphere(0.81, 0, 0);
const def = ISLANDS[0];
const focus = () => { const v = villageOf(def.id)!; return new THREE.Vector3(v.x, 0, v.z); };
const makeCrowd = (q: 'medium' | 'high' = 'high') => new VillagerCrowd(new THREE.Group(), def, islandLayout(def).settlements, q);
const run = (c: VillagerCrowd, sky: AtmosphereState, secs: number, t0 = 0) => { for (let i = 0; i < secs * 10; i++) c.update(0.1, t0 + i * 0.1, focus(), sky); };

describe('stepToward', () => {
  it('walks at the given speed, stops on arrival and snaps across big jumps', () => {
    expect(stepToward(0, 0, 10, 0, 1.4, 1)).toEqual({ x: 1.4, z: 0, moved: true });
    expect(stepToward(0, 0, 1, 0, 5, 1)).toEqual({ x: 1, z: 0, moved: true });
    expect(stepToward(1, 1, 1.02, 1, 5, 1)).toEqual({ x: 1.02, z: 1, moved: false });
    expect(stepToward(0, 0, 100, 0, 1.4, 0.1)).toEqual({ x: 100, z: 0, moved: false });
    expect(VILLAGER_WALK).toBeGreaterThan(1);
  });
});

describe('activity poses', () => {
  it('maps the shared routine activities to poses', () => {
    expect(activityPose('x', 'merchant', 'trade')).toBe('trade');
    expect(activityPose('x', 'villager', 'work')).toBe('work');
    expect(activityPose('x', 'child', 'work')).toBe('cheer');
    expect(activityPose('x', 'fisher', 'work')).toBe('haul');
    expect(activityPose('x', 'guard', 'guard')).toBe('idle');
    expect(activityPose('x', 'villager', 'drink')).toBe('idle');
    expect(['wave', 'idle']).toContain(activityPose('x', 'villager', 'chat'));
    expect(activityPose('x', 'elder', 'idle')).toBe('wave');
  });
});

describe('villagers follow the day', () => {
  it('shows most of the village by day, only the guard and the regulars at night, and the guard alone in a storm', () => {
    const c = makeCrowd();
    run(c, day, 3);
    const byDay = c.active;
    expect(byDay).toBeGreaterThan(c.total * 0.6);
    run(c, night, 20, 3);
    const atNight = c.active;
    expect(atNight).toBeLessThan(byDay * 0.5);
    expect(atNight).toBeGreaterThanOrEqual(1); // the guard
    run(c, storm, 20, 30);
    expect(c.active).toBeLessThanOrEqual(atNight);
    expect(c.active).toBeGreaterThanOrEqual(1);
    c.dispose();
  });
  it('fades villagers in and out rather than popping them', () => {
    const c = makeCrowd();
    run(c, day, 3);
    const sizes = (): number[] => (c as unknown as { slots: { char: { root: THREE.Object3D } | null }[] }).slots.filter(s => s.char).map(s => s.char!.root.scale.x);
    const before = sizes();
    expect(Math.min(...before)).toBeGreaterThan(0.5);
    run(c, night, 0.4, 3); // the first moments of the evening exit
    const mid = sizes();
    expect(mid.some(s => s < 0.95 && s > 0.02)).toBe(true); // somebody is half way
    run(c, night, 10, 4);
    expect(c.active).toBeLessThan(before.length);
    // And back in at dawn.
    run(c, day, 0.4, 20);
    expect((c as unknown as { slots: { char: { root: THREE.Object3D } | null }[] }).slots.filter(s => s.char).some(s => s.char!.root.scale.x < 0.95)).toBe(true);
    c.dispose();
  });
  it('sends the evening drinkers to the tavern door with a mug, and hands the guard a lantern after dark', () => {
    const c = makeCrowd();
    run(c, dusk, 15);
    const slots = (c as unknown as { slots: { v: { role: string }; props: { mug: unknown; lantern: unknown } | null; char: unknown }[] }).slots;
    expect(slots.filter(s => s.char && s.props?.mug).length).toBeGreaterThan(0);
    run(c, night, 15, 15);
    const guard = slots.find(s => s.v.role === 'guard' && s.char);
    expect(guard?.props?.lantern).toBeTruthy();
    // By day nobody carries a lantern or a mug.
    run(c, day, 15, 40);
    expect(slots.filter(s => s.char && (s.props?.lantern || s.props?.mug)).length).toBe(0);
    c.dispose();
  });
  it('walks villagers to the routine\'s spot and faces them as it says', () => {
    const c = makeCrowd();
    run(c, day, 2);
    run(c, dusk, 40, 2);
    const slots = (c as unknown as { slots: { settlement: Parameters<typeof villagerRoutine>[0]; v: Parameters<typeof villagerRoutine>[1]; index: number; x: number; z: number; char: unknown }[] }).slots;
    let checked = 0;
    for (const s of slots) {
      if (!s.char) continue;
      const r = villagerRoutine(s.settlement, s.v, s.index, dusk);
      if (!r.present) continue;
      expect(Math.hypot(s.x - r.x, s.z - r.z)).toBeLessThan(0.5);
      checked++;
    }
    expect(checked).toBeGreaterThan(5);
    c.dispose();
  });
  it('shows villagers on every quality and works without a sky (everyone out, as before)', () => {
    expect(VILLAGER_CAP.low).toBe(VILLAGER_CAP.high);
    const c = makeCrowd();
    for (let i = 0; i < 30; i++) c.update(0.1, i * 0.1, focus());
    expect(c.active).toBeGreaterThan(10);
    c.dispose();
  });
  it('lets the settlement view pass the sky and the wind down to the crowd and the smoke', () => {
    const v = buildSettlementView(def, 'high');
    v.group.position.set(def.x, 0, def.z);
    const f = focus();
    for (let i = 0; i < 40; i++) v.update(i * 0.1, 0.1, f, night.daylight, { sky: night, wind: { x: 1, z: 0, strength: 0.9 } });
    expect(v.crowd.active).toBeLessThan(v.crowd.total * 0.5);
    expect(v.wetMaterials).toHaveLength(2);
    v.dispose();
  });
  it('leans chimney and campfire smoke downwind, more in a stronger wind', () => {
    const f = focus();
    const meanOffset = (wind: { x: number; z: number; strength: number }) => {
      const v = buildSettlementView(def, 'high');
      v.group.position.set(def.x, 0, def.z);
      for (let i = 0; i < 12; i++) v.update(5 + i * 0.05, 0.05, f, 1, { sky: day, wind });
      const smoke = v.group.children.filter((c): c is THREE.Sprite => c instanceof THREE.Sprite && (c.material as THREE.SpriteMaterial).opacity === 0.35 && c.visible);
      expect(smoke.length).toBeGreaterThan(3);
      const calm = buildSettlementView(def, 'high'); calm.group.position.copy(v.group.position);
      for (let i = 0; i < 12; i++) calm.update(5 + i * 0.05, 0.05, f, 1, { sky: day, wind: { x: 0, z: 0, strength: 0 } });
      const base = calm.group.children.filter((c): c is THREE.Sprite => c instanceof THREE.Sprite && (c.material as THREE.SpriteMaterial).opacity === 0.35 && c.visible);
      const out = { x: 0, z: 0 };
      smoke.forEach((s, i) => { out.x += (s.position.x - base[i].position.x) / smoke.length; out.z += (s.position.z - base[i].position.z) / smoke.length; });
      v.dispose(); calm.dispose();
      return out;
    };
    const east = meanOffset({ x: 1, z: 0, strength: 0.9 }), north = meanOffset({ x: 0, z: 1, strength: 0.9 }), gentle = meanOffset({ x: 1, z: 0, strength: 0.2 });
    expect(east.x).toBeGreaterThan(0.5);
    expect(Math.abs(east.z)).toBeLessThan(0.05);
    expect(north.z).toBeGreaterThan(0.5);
    expect(Math.abs(north.x)).toBeLessThan(0.05);
    expect(gentle.x).toBeGreaterThan(0);
    expect(gentle.x).toBeLessThan(east.x);
  });
});
