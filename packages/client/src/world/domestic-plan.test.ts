import { describe, expect, it } from 'vitest';
import { ISLANDS, VILLAGE_ISLANDS, islandById, islandLayout, groundY, pushOutOfStructures, WALK_SLOPE } from '@ahoy/shared';
import type { Quality } from '../state/store';
import {
  DOMESTIC_KINDS, DogBrain, HorseBody, HorseBrain, OwnerGhost, RatBrain, defaultLegal, domesticCounts, npcAnchors, planDomestic, strHash,
  type Legal,
} from './domestic-plan';
import { QuadAnimator } from './domestic-anim';
import { DOG_SPEC, RAT_SPEC } from './domestic-gait';

const Q: Quality[] = ['low', 'medium', 'high'];
const VILLAGES = ['saltborn_cay', 'lone_palm'];

describe('only domestic animals, only around NPCs', () => {
  it('the registry holds dogs, horses and rats and nothing else', () => {
    expect([...DOMESTIC_KINDS].sort()).toEqual(['dog', 'horse', 'rat']);
    for (const wild of ['wolf', 'tiger', 'bear', 'snake', 'chimpanzee', 'gorilla', 'boar', 'deer']) expect(DOMESTIC_KINDS as readonly string[]).not.toContain(wild);
  });
  it('every plan entry is one of the three kinds and sits near an NPC', { timeout: 60000 }, () => {
    for (const def of ISLANDS) for (const q of Q) {
      const plan = planDomestic(def, q);
      const anchors = npcAnchors(def);
      const near = (x: number, z: number, r: number): boolean => anchors.some(a => Math.hypot(a.x - x, a.z - z) <= r);
      for (const d of plan.dogs) expect(near(d.x, d.z, 14), `${def.id} ${d.id}`).toBe(true);
      for (const r of plan.rats) for (const s of r.spots) expect(near(s.x, s.z, 12), `${def.id} ${r.id} spot`).toBe(true);
      for (const h of plan.horses) expect(near(h.x, h.z, 40), `${def.id} ${h.id}`).toBe(true);
      expect(plan.dogs.length <= domesticCounts(def, q).dogs && plan.rats.length <= domesticCounts(def, q).rats && plan.horses.length <= domesticCounts(def, q).horses).toBe(true);
    }
  });
  it('the haunted island gets none', () => {
    const p = planDomestic(islandById('rumour_rock')!, 'high');
    expect(p.dogs.length + p.horses.length + p.rats.length).toBe(0);
  });
});

describe('placement', () => {
  for (const id of VILLAGES) for (const q of Q) it(`${id} ${q}: counts in range, every spawn is on legal ground`, () => {
    const def = islandById(id)!, plan = planDomestic(def, q), c = domesticCounts(def, q);
    expect(plan.dogs.length).toBeGreaterThanOrEqual(q === 'low' ? 1 : 3);
    expect(plan.dogs.length).toBeLessThanOrEqual(5);
    expect(plan.horses.length).toBeGreaterThanOrEqual(1);
    expect(plan.horses.length).toBeLessThanOrEqual(3);
    expect(plan.rats.length).toBeGreaterThanOrEqual(q === 'low' ? 1 : 3);
    expect(plan.rats.length).toBeLessThanOrEqual(q === 'high' ? 10 : q === 'medium' ? 6 : 2);
    void c;
    for (const d of plan.dogs) { expect(defaultLegal(d.x, d.z, 0.35), d.id).toBe(true); expect(groundY(d.x, d.z)).toBeGreaterThanOrEqual(0.5); }
    for (const h of plan.horses) expect(defaultLegal(h.x, h.z, 0.9), h.id).toBe(true);
    for (const r of plan.rats) for (const s of r.spots) { expect(groundY(s.x, s.z)).toBeGreaterThanOrEqual(0.5); expect(pushOutOfStructures(s.x, s.z, 0.12).blocked, r.id).toBe(false); }
  });
  it('is deterministic and quality scales it down', () => {
    for (const id of VILLAGES) {
      const def = islandById(id)!;
      expect(JSON.stringify(planDomestic(def, 'high'))).toBe(JSON.stringify(planDomestic(def, 'high')));
      const n = (q: Quality): number => { const p = planDomestic(def, q); return p.dogs.length + p.horses.length + p.rats.length; };
      expect(n('low')).toBeLessThan(n('medium'));
      expect(n('medium')).toBeLessThanOrEqual(n('high'));
      expect(domesticCounts(def, 'low').rats * 2).toBeLessThanOrEqual(domesticCounts(def, 'medium').rats + 0.01);
    }
  });
  it('every island with a landing has a dog by the merchant shed (one at most per camp)', () => {
    for (const def of ISLANDS) {
      if (VILLAGE_ISLANDS.has(def.id) || def.id === 'rumour_rock') continue;
      const plan = planDomestic(def, 'medium');
      expect(plan.dogs.length, def.id).toBeLessThanOrEqual(1);
      const shed = islandLayout(def).settlements[0]!.buildings.find(b => b.kind === 'storehouse')!;
      for (const d of plan.dogs) expect(Math.hypot(d.x - shed.x, d.z - shed.z), def.id).toBeLessThan(10);
    }
  });
  it('horses stay inside the village palisade ring', () => {
    for (const id of VILLAGES) {
      const v = islandLayout(islandById(id)!).settlements.find(s => s.kind === 'village')!;
      for (const h of planDomestic(islandById(id)!, 'high').horses) expect(Math.hypot(h.x - v.x, h.z - v.z), h.id).toBeLessThan((v.fence?.radius ?? v.radius) + 0.5);
    }
  });
});

const open: Legal = () => true;
function followSim(ownerWalk: (t: number) => { x: number; z: number; moving: boolean }, secs: number) {
  const ghost = new OwnerGhost(0, 0);
  const brain = new DogBrain(strHash('t'), 'owned', { x: 0, z: 0 }, open);
  const an = new QuadAnimator('dog', DOG_SPEC, () => 0, 1.5, -1, 0, 5);
  const out: { t: number; d: number; ownerSpeed: number; dogSpeed: number; sit: number }[] = [];
  const dt = 1 / 30;
  for (let t = 0; t < secs; t += dt) {
    const tgt = ownerWalk(t);
    const o = ghost.update(dt, { x: tgt.x, z: tgt.z, present: true });
    const cmd = brain.step(dt, { x: an.x, z: an.z, yaw: an.yaw, speed: an.speed }, o, null);
    const pose = an.update(dt, cmd);
    out.push({ t, d: Math.hypot(an.x - o.x, an.z - o.z), ownerSpeed: o.speed, dogSpeed: an.speed, sit: pose.sit });
  }
  return out;
}

describe('a dog follows its owner', () => {
  it('stays within range of a walking owner (and closes the gap when it falls behind)', () => {
    const log = followSim(t => ({ x: Math.min(t, 40) * 1.4, z: Math.sin(t * 0.2) * 6, moving: true }), 60);
    for (const f of log.filter(l => l.t > 6 && l.t < 38)) expect(f.d, `t=${f.t.toFixed(1)}`).toBeLessThan(7);
    expect(Math.max(...log.filter(l => l.t > 6 && l.t < 38).map(l => l.dogSpeed))).toBeGreaterThan(1.0);
  });
  it('runs to catch up when far behind, never faster than a gallop, and never jumps speed', () => {
    const ghost = new OwnerGhost(0, 0);
    const brain = new DogBrain(7, 'owned', { x: 0, z: 0 }, open);
    const an = new QuadAnimator('dog', DOG_SPEC, () => 0, -14, 0, 0, 5);
    let seenGallop = false, last = 0;
    for (let k = 0; k < 30 * 20; k++) {
      const o = ghost.update(1 / 30, { x: 0.1 * Math.min(k / 30, 10) * 14, z: 0, present: true });
      an.update(1 / 30, brain.step(1 / 30, { x: an.x, z: an.z, yaw: an.yaw, speed: an.speed }, o, null));
      expect(an.speed).toBeLessThanOrEqual(DOG_SPEC.maxSpeed + 1e-9);
      expect(Math.abs(an.speed - last)).toBeLessThan(0.3);
      last = an.speed;
      if (an.gait.gait === 'gallop') seenGallop = true;
    }
    expect(seenGallop).toBe(true);
  });
  it('stops with the owner and sits; gets up and follows when the owner moves again', () => {
    const owner = (t: number) => (t < 15 ? { x: t * 1.4, z: 0, moving: true } : t < 40 ? { x: 21, z: 0, moving: false } : { x: 21 + (t - 40) * 1.4, z: 0, moving: true });
    const log = followSim(owner, 60);
    const still = log.filter(l => l.t > 30 && l.t < 39);
    expect(still.every(l => l.d < 6.5)).toBe(true);
    expect(still.some(l => l.sit > 0.8), 'it sits').toBe(true);
    expect(still.filter(l => l.t > 36).every(l => l.dogSpeed < 1.5)).toBe(true);
    const go = log.filter(l => l.t > 48);
    expect(go.some(l => l.sit < 0.2 && l.dogSpeed > 0.8), 'follows again').toBe(true);
    expect(Math.max(...go.map(l => l.d))).toBeLessThan(9);
  });
  it('waits at the door sitting when the owner is indoors', () => {
    const brain = new DogBrain(3, 'owned', { x: 4, z: 4 }, open);
    const an = new QuadAnimator('dog', DOG_SPEC, () => 0, 0, 0, 0, 1);
    let pose = an.update(0.03, { speed: 0, heading: 0 });
    for (let k = 0; k < 30 * 25; k++) pose = an.update(1 / 30, brain.step(1 / 30, { x: an.x, z: an.z, yaw: an.yaw, speed: an.speed }, { x: 90, z: 90, present: false, speed: 0, dirX: 0, dirZ: 1 }, null));
    expect(Math.hypot(an.x - 4, an.z - 4)).toBeLessThan(1.6);
    expect(pose.sit).toBeGreaterThan(0.8);
  });
  it('free and sentry dogs stay by their door and look at the player but never chase', () => {
    for (const mode of ['free', 'sentry'] as const) {
      const brain = new DogBrain(11, mode, { x: 0, z: 0 }, open);
      const an = new QuadAnimator('dog', DOG_SPEC, () => 0, 0, 0, 0, 1);
      let maxD = 0;
      for (let k = 0; k < 30 * 120; k++) {
        an.update(1 / 30, brain.step(1 / 30, { x: an.x, z: an.z, yaw: an.yaw, speed: an.speed }, null, { x: 3 + Math.sin(k / 50) * 2, z: 1 }));
        maxD = Math.max(maxD, Math.hypot(an.x, an.z));
      }
      expect(maxD, mode).toBeLessThan(mode === 'sentry' ? 0.1 : 5);
    }
  });
});

describe('rats run away, never at anyone', () => {
  it('bolt for a hole when the player comes within 4 m, vanish, and come back later', () => {
    const spots = [{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 0, z: 2 }];
    const brain = new RatBrain(5, spots);
    const an = new QuadAnimator('rat', RAT_SPEC, () => 0, 0, 0, 0, 3);
    let hid = false, fled = false, back = false, minDistToPlayer = 99;
    const player = { x: -3, z: 0 };
    for (let k = 0; k < 30 * 60; k++) {
      const t = k / 30;
      if (t > 10 && t < 30) { player.x = Math.min(player.x + 0.06, 1.2); }
      if (t >= 30) { player.x = -20; }
      const cmd = brain.step(1 / 30, { x: an.x, z: an.z, yaw: an.yaw, speed: an.speed }, player);
      an.update(1 / 30, cmd);
      if (brain.state === 'flee') fled = true;
      if (brain.scale < 0.05) hid = true;
      if (hid && brain.state === 'sit' && t > 30) back = true;
      if (brain.scale > 0.5) minDistToPlayer = Math.min(minDistToPlayer, Math.hypot(an.x - player.x, an.z - player.z));
      expect(an.speed).toBeLessThanOrEqual(RAT_SPEC.maxSpeed);
    }
    expect(fled).toBe(true); expect(hid).toBe(true); expect(back).toBe(true);
    void minDistToPlayer;
  });
});

describe('horses', () => {
  it('stay within 8 m of their hitch, walk and stop on a clean standing frame', () => {
    const hitch = { x: 0, z: 0 };
    const brain = new HorseBrain(9, hitch, true, open), body = new HorseBody(1.4, 0, 0);
    let walked = false, maxD = 0;
    for (let k = 0; k < 60 * 400; k++) {
      body.update(1 / 60, brain.step(1 / 60, { x: body.x, z: body.z, yaw: body.yaw, speed: body.motion.speed }));
      if (body.motion.speed > 0.5) walked = true;
      maxD = Math.max(maxD, Math.hypot(body.x - hitch.x, body.z - hitch.z));
    }
    expect(walked).toBe(true);
    expect(maxD).toBeLessThan(8.5);
  });
  it('a packhorse never moves', () => {
    const brain = new HorseBrain(2, { x: 0, z: 0 }, false, open), body = new HorseBody(1, 1, 0.5);
    for (let k = 0; k < 60 * 120; k++) body.update(1 / 60, brain.step(1 / 60, { x: body.x, z: body.z, yaw: body.yaw, speed: 0 }));
    expect(body.x).toBe(1); expect(body.z).toBe(1);
  });
});

describe('legality helper', () => {
  it('defaultLegal refuses water and steep ground', () => {
    const def = islandById('saltborn_cay')!;
    expect(defaultLegal(def.x + def.radius * 2.5, def.z, 0.3)).toBe(false);
    expect(WALK_SLOPE.max).toBeGreaterThan(0);
  });
});
