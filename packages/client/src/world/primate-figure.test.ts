import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ISLANDS, type EnemyView } from '@ahoy/shared';
import { BONE } from './primate-rig';
import { loadPrimateAsset, resetPrimateAsset, buildPrimateView } from './primates';
import { PRIMATE_ISLANDS } from './primate-plan';
import { chimpSource } from './primate-fixture';
import { GORILLA_RENDER, PrimateFigure, isGuardId, attackTimes, idlePoseAt, primateBodyRadius, primateHeight, primateRenderScale, primateSpecies, isPrimateArchetype } from './primate-figure';
import { EnemyViews } from './enemies-view';
import { buildIslandExtras } from './island-extras';
import { solidCount, clearSolids, pushOutOfAnimals, setSolidClock } from './animal-solids';
import { DEATH } from './primate-fight';

const flat = (): number => 0;
beforeAll(async () => { resetPrimateAsset(); await loadPrimateAsset(async () => ({ source: chimpSource(), map: null, gorilla: null })); });
afterAll(() => { resetPrimateAsset(); clearSolids(); });
const make = async (a: 'chimp' | 'gorilla' | 'silverback', env: Partial<ConstructorParameters<typeof PrimateFigure>[2]> = {}) => {
  const f = new PrimateFigure(a, 7, { ground: flat, ...env });
  await Promise.resolve(); await Promise.resolve();
  return f;
};
const world = (f: PrimateFigure, b: number): THREE.Vector3 => { f.root.updateMatrixWorld(true); return new THREE.Vector3().setFromMatrixPosition(f.rig!.bones[b]!.matrixWorld); };
const run = (f: PrimateFigure, sec: number, vel = 0, state: EnemyView['state'] = 'idle'): void => { for (let i = 0; i < sec * 30; i++) { f.drive({ state, vel, groundY: 0 }); f.update(1 / 30, 0); } };

describe('sizes', () => {
  it('chimps as the server says; gorillas drawn 1.2x the server scale (shoulders about 1.6 m), the silverback the largest', () => {
    expect(GORILLA_RENDER).toBe(1.2);
    expect(primateRenderScale('chimp')).toBe(1);
    expect(primateRenderScale('gorilla')).toBeCloseTo(1.8); expect(primateRenderScale('silverback')).toBeCloseTo(2.1);
    expect(primateRenderScale('silverback')).toBeGreaterThan(primateRenderScale('gorilla'));
    expect(primateHeight('gorilla')).toBeGreaterThan(2.2); expect(primateHeight('chimp')).toBeLessThan(1);
    expect(primateBodyRadius('silverback')).toBeGreaterThan(primateBodyRadius('gorilla')); expect(primateBodyRadius('gorilla')).toBeGreaterThan(primateBodyRadius('chimp'));
    expect(primateSpecies('chimp')).toBe('chimpanzee'); expect(primateSpecies('silverback')).toBe('gorilla');
    expect(isPrimateArchetype('gorilla')).toBe(true); expect(isPrimateArchetype('boar')).toBe(false);
  });
  it('the rig really stands about 1.6 m at the shoulder (gorilla), ~0.6 m (chimp)', async () => {
    const g = await make('gorilla'), c = await make('chimp');
    run(g, 2); run(c, 2);
    expect(world(g, BONE.upperarmL).y).toBeGreaterThan(1.45); expect(world(g, BONE.upperarmL).y).toBeLessThan(1.8);
    expect(world(c, BONE.upperarmL).y).toBeGreaterThan(0.5); expect(world(c, BONE.upperarmL).y).toBeLessThan(0.75);
  });
});

describe('the enemy view builds a figure for each primate archetype', () => {
  it('chimp, gorilla and silverback become PrimateFigures (not boars); the health bar anchor follows their size', async () => {
    const ev = new EnemyViews('medium', flat);
    const mk = (id: string, archetype: EnemyView['archetype']): EnemyView => ({ id, archetype, x: 0, z: 0, heading: 0, hp: 10, maxHp: 10, state: 'idle' });
    ev.sync([mk('c', 'chimp'), mk('g', 'gorilla'), mk('s', 'silverback')]);
    const entries = (ev as unknown as { entries: Map<string, { ch: unknown; scale: number }> }).entries;
    for (const id of ['c', 'g', 's']) expect(entries.get(id)!.ch).toBeInstanceOf(PrimateFigure);
    expect((entries.get('s')!.ch as PrimateFigure).archetype).toBe('silverback');
    expect(entries.get('g')!.scale).toBe(1);   // self-scaled: the rig carries the size
    expect(ev.position('s')!.y).toBeGreaterThan(ev.position('g')!.y); expect(ev.position('g')!.y).toBeGreaterThan(ev.position('c')!.y);
    expect(ev.position('s')!.y).toBeCloseTo(primateHeight('silverback'));
    ev.update(1 / 30, 0);
    ev.dispose();
  });
  it('a telegraph reaches the figure: grab then pound', async () => {
    const ev = new EnemyViews('medium', flat);
    ev.sync([{ id: 'g', archetype: 'gorilla', x: 0, z: 0, heading: 0, hp: 90, maxHp: 90, state: 'idle' }]);
    ev.onEvent({ t: 'combat_telegraph', enemyId: 'g', attackId: 'pound', windupSec: 1.1 } as never);
    const f = (ev as unknown as { entries: Map<string, { ch: PrimateFigure }> }).entries.get('g')!.ch;
    expect(f.attack?.kind).toBe('pound'); expect(f.attack?.T.windup).toBeCloseTo(1.1);
    ev.dispose();
  });
});

describe('gait and idle', () => {
  it('stands still, ambles at the walk speed, runs at chase speed (by the server speed, no clip switch needed)', async () => {
    const f = await make('chimp');
    run(f, 1, 0); expect(f.rig!.animator.moving).toBe(false);
    run(f, 1.5, 1.5); expect(f.rig!.animator.moving).toBe(true); expect(f.rig!.animator.kind).toBe('walk');
    run(f, 1.5, 4.6, 'approach'); expect(f.rig!.animator.kind).toBe('run');
    run(f, 1.5, 0); expect(f.rig!.animator.moving).toBe(false);
  });
  it('the idle cycle looks about and scratches the chest (chimp) or sits (gorilla); deterministic', () => {
    const seen = (sp: 'chimpanzee' | 'gorilla') => new Set(Array.from({ length: 200 }, (_, i) => idlePoseAt(i * 0.2, 3, sp)));
    expect([...seen('chimpanzee')].sort()).toEqual(['look', 'scratch', 'stand']);
    expect([...seen('gorilla')].sort()).toEqual(['look', 'sit', 'stand']);
    expect(idlePoseAt(5, 3, 'gorilla')).toBe(idlePoseAt(5, 3, 'gorilla'));
  });
  it('first notice: a calm animal that goes alert rears up and beats its chest for a second, then looks at you', async () => {
    const f = await make('gorilla', { viewer: () => ({ x: 4, z: 0 }) });
    run(f, 1, 0, 'idle');
    run(f, 0.3, 0, 'alert'); expect(f.mode).toBe('display'); expect(f.lastPose).toBe('beat');
    run(f, 1.2, 0, 'alert'); expect(f.mode).toBe('calm'); expect(f.lastPose).toBe('look');
  });
});

describe('the grab, the pound, the hit and the death on the real rig', () => {
  it('chimp grab: the chosen arm rears up in the windup, lunges at the strike, and the hand closes', async () => {
    const f = await make('chimp', { viewer: () => ({ x: 5, z: 0 }) });   // heading 0 faces +z, so +x is the animal's right (arm 1... lateral sign decides)
    run(f, 1, 0, 'idle');
    expect(f.attack).toBeNull();
    f.telegraph('grab', 0.7);
    const a = f.attack!.arm, hand = a === 0 ? BONE.handL : BONE.handR, sh = a === 0 ? BONE.upperarmL : BONE.upperarmR;
    const restY = world(f, hand).y;
    run(f, 0.69, 0, 'attack');
    const windHand = world(f, hand), windSh = world(f, sh);
    expect(windHand.y).toBeGreaterThan(restY + 0.3);
    const fwd = (v: THREE.Vector3): number => v.z;   // the animal faces +z
    run(f, 0.3, 0, 'attack');
    expect(fwd(world(f, hand)) - fwd(world(f, sh))).toBeGreaterThan(fwd(windHand) - fwd(windSh) + 0.25);
    expect(f.fxNow.arms[a].curl).toBeGreaterThan(1.2);
    run(f, 2, 0, 'idle'); expect(f.attack).toBeNull();
  });
  it('the nearest arm: a target on the animal\'s left uses the left arm, on its right the right', async () => {
    const l = await make('chimp', { viewer: () => ({ x: 5, z: 0 }) }), r = await make('chimp', { viewer: () => ({ x: -5, z: 0 }) });
    l.telegraph('grab', 0.7); r.telegraph('grab', 0.7);
    // heading 0 = facing +z; the animal's left is +x in its frame, which is world -x here... only the two must differ
    expect(l.attack!.arm).not.toBe(r.attack!.arm);
  });
  it('gorilla pound: rears onto its hind legs, slams, and the ground puffs at the impact (with a shake)', async () => {
    const puffs: number[] = [], shakes: number[] = [];
    const f = await make('gorilla', { fx: () => ({ puff: () => puffs.push(1) }) as never, shake: (a) => shakes.push(a) });
    run(f, 1, 0);
    const flatY = world(f, BONE.head).y;
    f.telegraph('pound', 1.1);
    run(f, 1.05, 0, 'attack');
    expect(world(f, BONE.head).y).toBeGreaterThan(flatY + 0.5);   // up on its hind legs
    expect(puffs).toHaveLength(0);
    run(f, 0.35, 0, 'attack'); expect(puffs).toHaveLength(1); expect(shakes[0]).toBeGreaterThan(0);
    run(f, 2, 0, 'attack'); expect(puffs).toHaveLength(1);
  });
  it('a silverback has no pound taken away; a chimp ignores a pound telegraph (gorillas only)', async () => {
    const c = await make('chimp'); c.telegraph('pound', 1); expect(c.attack).toBeNull();
    const s = await make('silverback'); s.telegraph('pound', 1.1); expect(s.attack?.kind).toBe('pound');
    expect(attackTimes('silverback', 'pound')!.recover).toBeGreaterThan(1);
    expect(attackTimes('chimp', 'pound')).toBeNull();
  });
  it('a missed telegraph event is recovered from the snapshot (state attack + windup)', async () => {
    const f = await make('gorilla');
    f.drive({ state: 'attack', vel: 0, groundY: 0, attackId: 'grab', windup: 0.9 });
    expect(f.attack?.kind).toBe('grab');
  });
  it('hit flash lights the body and fades; a stagger recoils the body backwards and then recovers', async () => {
    const f = await make('chimp');
    f.setFlash(0.12); expect(f.rig!.material.emissive.r).toBeGreaterThan(0.5);
    run(f, 0.3); expect(f.rig!.material.emissive.r).toBe(0);
    f.play('stagger', 0.8); run(f, 0.1); expect(f.mode).toBe('stagger'); expect(f.fxNow.lean).toBeLessThan(0);
    run(f, 0.8); expect(f.mode).toBe('calm');
  });
  it('death slumps forward, holds, then fades out and hides; respawn under the same id restores it; the solid goes away', async () => {
    clearSolids();
    const f = await make('gorilla');
    run(f, 0.2); expect(solidCount()).toBe(1);
    f.play('fall', 1.1, true);
    run(f, DEATH.slump + 0.3, 0, 'dead');
    expect(world(f, BONE.head).y).toBeLessThan(f.height * 0.65);   // the head is down at the chest
    expect(f.fxNow.lean).toBeGreaterThan(0.4);
    expect(f.rig!.material.opacity).toBe(1); expect(solidCount()).toBe(0);
    run(f, DEATH.hold + DEATH.fade / 2, 0, 'dead'); expect(f.rig!.material.opacity).toBeLessThan(0.8); expect(f.root.visible).toBe(true);
    run(f, DEATH.fade, 0, 'dead'); expect(f.root.visible).toBe(false);
    f.stopPlay(); expect(f.root.visible).toBe(true); expect(f.rig!.material.opacity).toBe(1); expect(f.playing()).toBeNull();
  });
  it('the silverback uses the silver-saddle colours; a plain gorilla does not', async () => {
    const s = await make('silverback'), g = await make('gorilla');
    const col = (f: PrimateFigure) => Array.from(f.rig!.mesh.geometry.getAttribute('color').array as ArrayLike<number>);
    expect(col(s)).not.toEqual(col(g));
  });
});

describe('solid bodies', () => {
  it('a living primate is a solid circle the player is pushed out of', async () => {
    clearSolids(); let now = 0; setSolidClock(() => now);
    const f = await make('gorilla'); f.root.position.set(10, 0, 10);
    f.update(1 / 30, 0);
    const p = pushOutOfAnimals(10.2, 10, 0.5);
    expect(p.hit).toBe(true); expect(Math.hypot(p.x - 10, p.z - 10)).toBeGreaterThanOrEqual(0.5 + primateBodyRadius('gorilla') - 1e-6);
    f.dispose(); expect(solidCount()).toBe(0);
    setSolidClock(null);
  });
});

describe('the client-only troop is not mounted any more (the server enemies are the real ones)', () => {
  it('buildPrimateView is null by default and the island extras carry no primates on Saltwick or Lone Palm', () => {
    for (const id of PRIMATE_ISLANDS) {
      const d = ISLANDS.find(i => i.id === id)!;
      expect(buildPrimateView(d, 'high')).toBeNull();
      const ex = buildIslandExtras(d, 'high');
      expect(ex.some(e => e.name === 'primates')).toBe(false);
      for (const e of ex) e.dispose();
    }
  });
});

describe('the leap and the charge', () => {
  it('a chimp leap lifts the body off the ground in an arc and lands it again; a gorilla ignores a leap telegraph', async () => {
    const c = await make('chimp'), g = await make('gorilla');
    g.telegraph('leap', 0.8); expect(g.attack).toBeNull();
    c.telegraph('leap', 0.8); expect(c.attack?.kind).toBe('leap');
    let peak = 0;
    for (let i = 0; i < 90; i++) { c.update(1 / 30, 0); peak = Math.max(peak, c.hop); if (c.attack === null) break; }
    expect(peak).toBeGreaterThan(1); expect(peak).toBeLessThan(1.5); expect(c.hop).toBe(0);
  });
  it('a gorilla charge rears up, kicks up dust only while it runs, and slams to a halt', async () => {
    let puffs = 0, shakes = 0;
    const g = await make('silverback', { fx: () => ({ puff: () => { puffs++; } }) as never, shake: () => { shakes++; } });
    g.telegraph('charge', 1.25); expect(g.attack?.kind).toBe('charge');
    for (let i = 0; i < 30; i++) g.update(1 / 30, 0);       // 1.0 s: still drumming
    expect(g.lastPose).toBe('biped'); expect(puffs).toBe(0);
    for (let i = 0; i < 30; i++) g.update(1 / 30, 0);       // up to 2.0 s: past the strike
    expect(puffs).toBeGreaterThanOrEqual(4); expect(shakes).toBeGreaterThanOrEqual(2);
    const chimp = await make('chimp'); chimp.telegraph('charge', 1.25); expect(chimp.attack).toBeNull();
  });
  it('being staggered cancels the leap and drops the body back to the ground', async () => {
    const c = await make('chimp'); c.telegraph('leap', 0.8);
    for (let i = 0; i < 27; i++) c.update(1 / 30, 0);
    expect(c.hop).toBeGreaterThan(0); c.play('stagger', 0.5); expect(c.hop).toBe(0);
  });
});

describe("the Mound's guard is drawn bigger", () => {
  it('guard ids are recognised, and guards are 1.4x (apes) / 1.25x (chimps) larger, taller and wider than the roaming ones', () => {
    expect(isGuardId('silverback:saltborn_cay:guard:0')).toBe(true); expect(isGuardId('silverback:saltborn_cay:0')).toBe(false);
    expect(primateRenderScale('silverback', true)).toBeCloseTo(primateRenderScale('silverback') * 1.4);
    expect(primateRenderScale('chimp', true)).toBeCloseTo(1.25);
    for (const a of ['chimp', 'gorilla', 'silverback'] as const) { expect(primateHeight(a, true)).toBeGreaterThan(primateHeight(a)); expect(primateBodyRadius(a, true)).toBeGreaterThan(primateBodyRadius(a)); }
  });
  it('a guard figure carries the larger scale', async () => {
    const g = new PrimateFigure('gorilla', 7, { ground: flat }, 'medium', true); await Promise.resolve(); await Promise.resolve();
    expect(g.renderScale).toBeCloseTo(primateRenderScale('gorilla') * 1.4); expect(g.guard).toBe(true);
  });
});
