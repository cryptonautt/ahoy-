import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ECHO_HOLLOW_ID, ENEMIES, KILLER_CROC_ID, allCaves, type EnemyView } from '@ahoy/shared';
import { EnemyViews } from './enemies-view';
import { CrocFigure } from './croc-figure';
import { KillerCrocFigure, type KillerKit, type KillerRigLike } from './killer-croc-figure';
import { GorgathView, GORGATH_SCALE } from './gorgath-view';
import { DustFx } from './hushwater-fx';
import { buildPoolMist, mistDensity } from './hushwater-mist';
import { islandById, HUSHWATER_ID } from '@ahoy/shared';

const view = (id: string, o: Partial<EnemyView> = {}): EnemyView => ({ id, archetype: 'croc', x: 3, z: 4, heading: 0, hp: 40, maxHp: 40, state: 'idle', ...o });
const run = (v: { update(dt: number, t: number): void }, sec: number, t0 = 0): number => { let t = t0; for (let i = 0; i < Math.round(sec / 0.016); i++) { t += 0.016; v.update(0.016, t); } return t; };

/** A synthetic croc model: the bone names and clips of crocodile.glb, no mesh. */
const fakeCrocAsset = () => {
  const root = new THREE.Group(), bone = (n: string, p: THREE.Object3D) => { const b = new THREE.Bone(); b.name = n; p.add(b); return b; };
  const neck = bone('neck', root), head = bone('head', neck); bone('jaw', head);
  root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 3), new THREE.MeshStandardMaterial()));
  const clip = (n: string, d: number) => new THREE.AnimationClip(n, d, [new THREE.VectorKeyframeTrack('neck.position', [0, d], [0, 0, 0, 0, 0.01, 0])]);
  return { scene: root, clips: [clip('idle', 5), clip('walk', 1.5), clip('run', 0.5), clip('gape', 3)] };
};
class FakeRig implements KillerRigLike {
  root = new THREE.Group(); calls: { speed: number; action: string; actionT: number }[] = [];
  constructor(_a: never, public scale: number, _q: string) { scale *= 2.4; this.root.add(new THREE.Mesh(new THREE.BoxGeometry(1, scale, 1), new THREE.MeshStandardMaterial())); const h = new THREE.Object3D(); h.name = 'head'; h.position.y = scale; this.root.add(h); }
  update(_dt: number, o: { speed: number; action: string; actionT: number }): void { this.calls.push(o); }
  dispose(): void { this.root.removeFromParent(); }
}
const fakeKit = (): KillerKit => ({ rig: FakeRig as unknown as KillerKit['rig'], asset: {}, clips: { swing_overhead: { duration: 1.5, impact: 1.08 }, swing_sweep: { duration: 1.4, impact: 0.9 }, swing_backhand: { duration: 1, impact: 0.55 }, roar: { duration: 2.4, impact: 0.9 }, hurt: { duration: 0.8, impact: 0.2 }, dead: { duration: 2.6, impact: 1 } }, heightM: 2.4 });

describe('croc enemies in EnemyViews', () => {
  it('server crocs and guards are built from their archetypes without a loaded model', () => {
    expect(ENEMIES.croc.kit.animal).toBe('croc'); expect(ENEMIES.croc_brute.kit.animal).toBe('killer_croc');
    const v = new EnemyViews('low', () => 0);
    v.sync([view('c1'), view('g1', { archetype: 'croc_brute', x: 9 })]);
    expect(v.count()).toBe(2); run(v, 0.5);
    expect(v.position('g1')!.y).toBeGreaterThan(1); v.dispose(); expect(v.count()).toBe(0);
  });
  it('the guards are not scaled twice (the rig takes the 2.4 itself); the crocodile has scale 1', () => {
    const v = new EnemyViews('low', () => 0); v.sync([view('g1', { archetype: 'croc_brute' }), view('c1')]);
    const g = v.group.children.find(c => c.name === 'killer-croc')!, c = v.group.children.find(x => x.name === 'marsh-croc')!;
    expect(g.scale.x).toBe(1); expect(c.scale.x).toBe(1); v.dispose();
  });
  it('a telegraph reaches the figure; a kill plays the death and the body stays', () => {
    const v = new EnemyViews('low', () => 0); v.sync([view('c1', { state: 'attack', attackId: 'bite', windup: 0.45 })]); run(v, 0.1);
    v.onEvent({ t: 'combat_telegraph', enemyId: 'c1', attackId: 'bite', kind: 'melee', windupSec: 0.45, reach: 1.6, halfArc: 0.7 });
    expect(v.playingOf('c1')).toBe('slash');
    v.onEvent({ t: 'combat_enemy_died', enemyId: 'c1', archetype: 'croc', lootTable: 'x', x: 3, z: 4, killerId: 'p' });
    expect(v.playingOf('c1')).toBe('fall'); run(v, 2); expect(v.has('c1')).toBe(true); v.dispose();
  });
  it('slams ask for a camera shake with the position', () => {
    const v = new EnemyViews('low', () => 0), shakes: number[][] = []; v.onShake = (a, x, z) => shakes.push([a, x, z]);
    v.sync([view('g1', { archetype: 'croc_brute', state: 'attack' })]);
    const e = (v as unknown as { entries: Map<string, { ch: KillerCrocFigure }> }).entries.get('g1')!; e.ch.build(fakeKit());
    v.onEvent({ t: 'combat_telegraph', enemyId: 'g1', attackId: 'overhead_slam', kind: 'melee', windupSec: 1.1, reach: 2.8, halfArc: 0.7 });
    run(v, 0.9); expect(shakes).toHaveLength(0);          // still winding up
    run(v, 0.4); expect(shakes.length).toBeGreaterThan(0); expect(shakes[0][0]).toBeGreaterThan(0.3); expect(shakes[0][1]).toBeCloseTo(3, 0);
    v.dispose();
  });
});

describe('CrocFigure', () => {
  it('lies low and still at rest, with a jaw that stays shut', () => {
    const f = new CrocFigure(3, 'low'); f.build(fakeCrocAsset());
    f.drive({ state: 'idle', vel: 0, groundY: -0.3 }); for (let i = 0; i < 60; i++) f.update(0.016, i * 0.016);
    expect(f.look.clip).toBe('idle'); expect(f.look.jaw).toBe(0); expect(f.look.lift).toBeGreaterThan(0);   // the body floats up to the surface from a deep bed
    f.dispose();
  });
  it('waking opens the jaw (hiss); the chase runs the clips by speed; the bite opens through the wind-up and snaps shut', () => {
    const f = new CrocFigure(3, 'low'); f.build(fakeCrocAsset());
    f.drive({ state: 'alert', vel: 0, groundY: 0.3 }); for (let i = 0; i < 40; i++) f.update(0.016, i * 0.016);
    expect(f.look.jaw).toBeGreaterThan(0.3);
    f.drive({ state: 'approach', vel: 1, groundY: 0.3 }); f.update(0.016, 1); expect(f.look.clip).toBe('walk');
    f.drive({ state: 'approach', vel: 5, groundY: 0.3 }); f.update(0.016, 1.1); expect(f.look.clip).toBe('run');
    f.drive({ state: 'attack', vel: 0, groundY: 0.3 }); f.telegraph('bite', 0.45);
    let t = 2, peak = 0; for (let i = 0; i < 28; i++) { t += 0.016; f.update(0.016, t); peak = Math.max(peak, f.look.jaw); }
    expect(peak).toBeGreaterThan(0.9);
    for (let i = 0; i < 30; i++) { t += 0.016; f.update(0.016, t); } expect(f.look.jaw).toBe(0);
    f.dispose();
  });
  it('the death roll spins about its axis during the lunge; death rolls it onto its back and then fades', () => {
    const f = new CrocFigure(3, 'low'); f.build(fakeCrocAsset());
    f.drive({ state: 'attack', vel: 0, groundY: 0.3 }); f.telegraph('death_roll', 0.8);
    let t = 0, maxRoll = 0; for (let i = 0; i < 90; i++) { t += 0.016; f.update(0.016, t); maxRoll = Math.max(maxRoll, Math.abs(f.look.roll)); }
    expect(maxRoll).toBeGreaterThan(Math.PI * 2);
    f.play('fall', 1, true); expect(f.playing()).toBe('fall');
    for (let i = 0; i < 80; i++) { t += 0.016; f.update(0.016, t); } expect(f.look.roll).toBeCloseTo(Math.PI, 1);
    for (let i = 0; i < 700; i++) { t += 0.016; f.update(0.016, t); } expect(f.look.fade).toBeLessThan(0.05);
    f.dispose();
  });
  it('a stagger flinches without breaking the idle', () => {
    const f = new CrocFigure(1, 'low'); f.play('stagger', 0.6); expect(f.playing()).toBe('stagger'); for (let i = 0; i < 50; i++) f.update(0.016, i * 0.016); expect(f.playing()).toBeNull(); f.dispose();
  });
});

describe('KillerCrocFigure', () => {
  const make = () => {
    const fx = new DustFx(32, 4), shakes: number[] = [], f = new KillerCrocFigure(2.4, 'medium', { fx: () => fx, shake: (a) => shakes.push(a) });
    f.build(fakeKit()); return { f, fx, shakes, rig: () => (f as unknown as { rig: FakeRig }).rig };
  };
  it('the rig is built at the kit scale and the height follows it', () => { const { f } = make(); expect(f.height).toBeCloseTo(2.4, 1); f.dispose(); });
  it('swings play the matching clip with the wind-up stretched onto the impact; the blow lands at the strike', () => {
    const { f, rig, shakes, fx } = make();
    f.drive({ state: 'attack', vel: 0, groundY: 0 }); f.telegraph('sweeping_haymaker', 0.9);
    let t = 0; const at: { actionT: number; action: string }[] = [];
    for (let i = 0; i < 60; i++) { t += 0.016; f.update(0.016, t); at.push(rig().calls[rig().calls.length - 1]); }
    expect(at[0].action).toBe('swing_sweep');
    const atStrike = at[Math.round(0.9 / 0.016) - 1];       // 0.9 s into the wind-up
    expect(atStrike.actionT).toBeCloseTo(0.9, 1);            // the table's impact for the sweep
    expect(shakes.length).toBe(1); expect(fx.live()).toBeGreaterThan(0);
    f.dispose();
  });
  it('overhead slam: dust ring + chips + heavier shake; backhand is lighter', () => {
    const a = make(), b = make();
    a.f.drive({ state: 'attack', vel: 0, groundY: 0 }); a.f.telegraph('overhead_slam', 1.1); for (let i = 0; i < 80; i++) a.f.update(0.016, i * 0.016);
    b.f.drive({ state: 'attack', vel: 0, groundY: 0 }); b.f.telegraph('backhand', 0.55); for (let i = 0; i < 50; i++) b.f.update(0.016, i * 0.016);
    expect(a.shakes[0]).toBeGreaterThan(b.shakes[0]); a.f.dispose(); b.f.dispose();
  });
  it('roars the first time it notices someone, flinches on a stagger, plays the dead clip and holds it', () => {
    const { f, rig } = make();
    f.drive({ state: 'idle', vel: 0, groundY: 0 }); f.update(0.016, 0); expect(rig().calls.at(-1)!.action).toBe('none');
    f.drive({ state: 'alert', vel: 0, groundY: 0 }); f.update(0.016, 0.1); expect(rig().calls.at(-1)!.action).toBe('roar');
    for (let i = 0; i < 150; i++) f.update(0.016, i * 0.016); expect(rig().calls.at(-1)!.action).toBe('none');   // done, and never again
    f.drive({ state: 'approach', vel: 3, groundY: 0 }); f.update(0.016, 5); expect(rig().calls.at(-1)!.speed).toBeCloseTo(3, 5);
    f.play('stagger', 0.6); f.update(0.016, 6); expect(rig().calls.at(-1)!.action).toBe('hurt');
    f.play('fall', 1, true); for (let i = 0; i < 400; i++) f.update(0.016, i * 0.016);
    expect(rig().calls.at(-1)!.action).toBe('dead'); expect(rig().calls.at(-1)!.actionT).toBeCloseTo(2.6, 5); f.dispose();
  });
  it('footsteps raise dust and a tiny tremor when it walks', () => {
    const { f, shakes } = make(); f.drive({ state: 'approach', vel: 2, groundY: 0 }); for (let i = 0; i < 300; i++) f.update(0.016, i * 0.016);
    expect(shakes.length).toBeGreaterThan(1); expect(Math.max(...shakes)).toBeLessThan(0.1); f.dispose();
  });
});

describe('GorgathView', () => {
  const cave = allCaves().find(c => c.id === ECHO_HOLLOW_ID)!;
  const msg = (event: unknown, o: Record<string, unknown> = {}) => ({ t: 'isl_boss', boss: KILLER_CROC_ID, event, hp: 700, maxHp: 700, phase: 1, x: cave.arena!.x, z: cave.arena!.z, ...o });
  const make = (q: 'low' | 'medium' | 'high' = 'medium') => {
    const shakes: number[] = [], g = new GorgathView(cave, q, undefined, (a) => shakes.push(a)); g.build(fakeKit());
    const rig = () => (g as unknown as { rig: FakeRig }).rig; return { g, shakes, rig };
  };
  const tick = (g: GorgathView, sec: number, own = { x: cave.arena!.x + 10, z: cave.arena!.z }) => { for (let i = 0; i < Math.round(sec / 0.016); i++) g.update(i * 0.016, 0.016, own); };
  it('the cave exists and the boss is 4.8 (twice the guard)', () => { expect(cave.arena).toBeTruthy(); expect(GORGATH_SCALE).toBe(ENEMIES.croc_brute.kit.scale * 2); });
  it('stands idle before the fight, ignores other bosses, then charges to the centre and roars on the first message', () => {
    const { g, rig } = make(); tick(g, 0.5);
    expect(g.look.action).toBe('none'); expect(g.look.speed).toBe(0);
    g.onMessage({ t: 'isl_boss', boss: 'boss_blackwing_empress', event: null, hp: 1, maxHp: 1, phase: 1, x: 0, z: 0 }); tick(g, 0.1); expect(g.look.speed).toBe(0);
    g.onMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0, cue: '' })); tick(g, 0.3);
    expect(g.look.speed).toBeGreaterThan(5);                 // charging
    tick(g, 1.5); expect(rig().calls.some(c => c.action === 'roar')).toBe(true); g.dispose();
  });
  it('each telegraph plays its swing clip stretched to the telegraph time, and the strike shakes the arena', () => {
    const { g, shakes, rig } = make(); g.onMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0, cue: '' })); tick(g, 4);
    shakes.length = 0; rig().calls.length = 0;
    g.onMessage(msg({ t: 'telegraph', attack: 'overhead_slam', seconds: 1.3, radius: 5, cue: '' })); tick(g, 1.3);
    const last = rig().calls.at(-1)!; expect(last.action).toBe('swing_overhead'); expect(last.actionT).toBeGreaterThan(1.0); expect(last.actionT).toBeLessThan(1.12);
    expect(shakes).toHaveLength(0);                          // nothing before the strike
    g.onMessage(msg({ t: 'strike', attack: 'overhead_slam', radius: 5, damage: 16 })); tick(g, 0.1);
    expect(Math.max(...shakes)).toBeGreaterThan(0.4); g.dispose();
  });
  it('a chained telegraph restarts the next clip with no pause', () => {
    const { g, rig } = make(); g.onMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0 })); tick(g, 4);
    g.onMessage(msg({ t: 'telegraph', attack: 'backhand', seconds: 0.9, radius: 4.5 })); tick(g, 0.9);
    g.onMessage(msg({ t: 'strike', attack: 'backhand', radius: 4.5, damage: 9 }));
    g.onMessage(msg({ t: 'telegraph', attack: 'overhead_slam', seconds: 1.3, radius: 5, chained: true })); tick(g, 0.016);
    expect(rig().calls.at(-1)!.action).toBe('swing_overhead'); expect(rig().calls.at(-1)!.actionT).toBeLessThan(0.1); g.dispose();
  });
  it('earthshaker: crack ribbons race toward the marks, sigils on every mark, spikes at the strike', () => {
    const { g } = make(), cx = cave.arena!.x, cz = cave.arena!.z;
    g.onMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0 })); tick(g, 4);
    const marks = [4, 8, 12, 16].map(d => ({ x: cx + d, z: cz }));
    g.onMessage(msg({ t: 'telegraph', attack: 'earthshaker', seconds: 1.2, radius: 2.2, marks, rMark: 2.2 }));
    tick(g, 0.6);
    const priv = g as unknown as { ribbons: { on: boolean; mesh: THREE.Mesh }[]; decals: { on: boolean; kind: string }[]; spikes: { on: boolean }[] };
    expect(priv.ribbons.filter(r => r.on)).toHaveLength(1); expect(priv.decals.filter(d => d.on && d.kind === 'sigil')).toHaveLength(4);
    g.onMessage(msg({ t: 'strike', attack: 'earthshaker', radius: 2.2, damage: 11, marks, rMark: 2.2 })); tick(g, 0.2);
    expect(priv.spikes.filter(s => s.on).length).toBeGreaterThanOrEqual(4); g.dispose();
  });
  it('phase 3 turns on the frenzy glow; a phase change roars with a shockwave and a long shake', () => {
    const { g, shakes, rig } = make('high'); g.onMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0 })); tick(g, 4); shakes.length = 0;
    g.onMessage(msg({ t: 'phase', phase: 2, cue: '' }, { phase: 2 })); tick(g, 1.2);
    expect(rig().calls.at(-1)!.action).toBe('roar'); expect(Math.max(...shakes)).toBeGreaterThan(0.5);
    g.onMessage(msg({ t: 'phase', phase: 3, cue: '' }, { phase: 3 })); tick(g, 4);
    expect((g as unknown as { frenzy: number }).frenzy).toBeGreaterThan(0.8); g.dispose();
  });
  it('a hit that drops his hp only flashes him white (no flinch), defeat plays the dead clip and the body stays', () => {
    const { g, rig } = make(); g.onMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0 })); tick(g, 4);
    g.onMessage(msg(null, { hp: 650 })); tick(g, 0.05);
    const mats = (g as unknown as { mats: THREE.MeshStandardMaterial[] }).mats;
    expect(rig().calls.at(-1)!.action).toBe('none'); expect((g as unknown as { hitK: number }).hitK).toBeGreaterThan(0.1);
    if (mats.length) expect(mats[0]!.emissive.r).toBeGreaterThan(0.1);
    tick(g, 0.3); expect((g as unknown as { hitK: number }).hitK).toBe(0); if (mats.length) expect(mats[0]!.emissive.r).toBeLessThan(0.05);
    g.onMessage(msg({ t: 'defeated', text: '' }, { hp: 0 })); tick(g, 6);
    expect(rig().calls.at(-1)!.action).toBe('dead'); expect(g.group.visible).toBe(true); g.dispose();
  });
  it('roams: after the charge he glides to the server position at the walk speed, then effects are drawn at him', () => {
    const { g } = make(), cx = cave.arena!.x, cz = cave.arena!.z;
    g.onMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0 })); tick(g, 4);
    const send = (dx: number, ev: unknown) => g.onMessage(msg(ev, { x: cx + dx, z: cz }));
    let maxStep = 0, last = (g as unknown as { pos: THREE.Vector3 }).pos.x, speedSeen = 0;
    for (let i = 0; i < 400; i++) {
      const t = i * 0.016;
      if (i % 12 === 0) send(3.2 * t, { t: 'pos', yaw: Math.PI / 2, speed: 3.2 });
      g.update(t, 0.016, { x: cx + 40, z: cz });
      const px = (g as unknown as { pos: THREE.Vector3 }).pos.x; maxStep = Math.max(maxStep, Math.abs(px - last)); last = px; speedSeen = Math.max(speedSeen, g.look.speed);
    }
    expect(last - cx).toBeGreaterThan(15); expect(maxStep).toBeLessThan(0.15); expect(speedSeen).toBeGreaterThan(2.5);
    // a blow far away draws its ring at HIM, not at the arena centre
    send(3.2 * 6.4, { t: 'telegraph', attack: 'overhead_slam', seconds: 1, radius: 5, cue: '' }); tick(g, 1);
    send(3.2 * 6.4, { t: 'strike', attack: 'overhead_slam', radius: 5, damage: 16 }); tick(g, 0.05);
    const d = (g as unknown as { decals: { on: boolean; kind: string; mesh: THREE.Mesh }[] }).decals.find(q => q.on && q.kind === 'scar')!;
    expect(d.mesh.position.x - cx).toBeGreaterThan(15); g.dispose();
  });
  it('first message snaps (the charge); a jump over 12 m later snaps the follower, never glides through the arena', () => {
    const { g } = make(), cx = cave.arena!.x, cz = cave.arena!.z;
    g.onMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0 })); tick(g, 4);
    g.onMessage(msg({ t: 'pos', yaw: 0, speed: 0 }, { x: cx + 30, z: cz })); tick(g, 0.016);
    expect((g as unknown as { follow: { x: number } }).follow.x).toBeCloseTo(cx + 30, 3); g.dispose();
  });
  it('acid spit: rears (roar clip) with sigils on the 3 marks, globs leave the mouth and land exactly at the strike, leaving puddles', () => {
    const { g, rig } = make(), cx = cave.arena!.x, cz = cave.arena!.z;
    g.onMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0 })); tick(g, 4);
    const marks = [{ x: cx + 8, z: cz }, { x: cx + 11, z: cz + 3 }, { x: cx + 12, z: cz - 3 }];
    g.onMessage(msg({ t: 'telegraph', attack: 'acid_spit', seconds: 1.6, radius: 3, marks, rMark: 3, cue: '' })); tick(g, 0.1);
    const priv = g as unknown as { globs: { on: boolean; mesh: THREE.Mesh }[]; decals: { on: boolean; kind: string }[]; puddles: { on: boolean }[] };
    expect(rig().calls.at(-1)!.action).toBe('roar'); expect(priv.decals.filter(d => d.on && d.kind === 'sigil')).toHaveLength(3);
    expect(priv.globs.filter(q => q.on)).toHaveLength(0);              // not yet: they leave ~0.55 s before the strike
    tick(g, 1.1); expect(priv.globs.filter(q => q.on).length).toBeGreaterThan(0);
    const high = Math.max(...priv.globs.filter(q => q.on).map(q => q.mesh.position.y)); expect(high).toBeGreaterThan(g.anchor.y + 1.5);
    expect(priv.puddles.filter(q => q.on)).toHaveLength(0);
    tick(g, 0.5); g.onMessage(msg({ t: 'strike', attack: 'acid_spit', radius: 3, damage: 8, marks, rMark: 3 })); tick(g, 0.3);
    expect(priv.globs.filter(q => q.on)).toHaveLength(0); expect(priv.puddles.filter(q => q.on).length).toBe(3); g.dispose();
  });
  it('the low tier has no dynamic lights; the others at most two', () => {
    const count = (g: GorgathView) => { let n = 0; g.group.traverse(o => { if ((o as THREE.Light).isLight) n++; }); return n; };
    const lo = make('low'), hi = make('high'); expect(count(lo.g)).toBe(0); expect(count(hi.g)).toBe(2); lo.g.dispose(); hi.g.dispose();
  });
});

describe('Hushwater pool mist', () => {
  it('only on Hushwater, sprite count by quality, density in 0..1, disposes', () => {
    expect(buildPoolMist(islandById('saltborn_cay')!, 'high')).toBeNull();
    const m = buildPoolMist(islandById(HUSHWATER_ID)!, 'medium')!; expect(m.group.children).toHaveLength(5); m.update(3, 0.5);
    for (const d of [0, 0.2, 0.5, 1]) { expect(mistDensity(d)).toBeGreaterThan(0); expect(mistDensity(d)).toBeLessThanOrEqual(1); }
    expect(buildPoolMist(islandById(HUSHWATER_ID)!, 'low')!.group.children).toHaveLength(2); m.dispose();
  });
});
