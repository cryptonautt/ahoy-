// Domestic animals in the world: the island extra that puts dogs, horses and rats in and around the NPCs of an island (see
// domestic-plan.ts for who, where and why). Purely visual and client-side: nothing here touches the server, the shared fauna counts,
// quests or spotting, and the animals never block, chase or hurt anyone.
//
// Cost control: the three models load lazily, once per page, when the camera first comes within LOAD_RANGE of an island's shore;
// an animal is hidden beyond HIDE_DIST, animated only within ANIM_DIST (beyond it it holds its last pose) and its brain runs only
// when it is near. Everything it creates is disposed with the island; the loaded models are shared and stay cached.
import * as THREE from 'three';
import { publishSolid, removeSolid, separateAnimal } from './animal-solids';
import { atmosphereAt, groundY, islandLayout, villagerRoutine, type AtmosphereState, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { IslandExtra, IslandExtraCtx } from './island-extras';
import { QuadAnimator, type Pose } from './domestic-anim';
import { ClipCanineRig, DOG_CLIP_SPEC } from './canine-rig';
import { DOG_SPEC, RAT_SPEC } from './domestic-gait';
import { loadDomestic, type DomesticLoaders, type HorseAsset, type SceneAsset } from './domestic-assets';
import { DogRig, RatRig, type Rig } from './domestic-rig';
import { HorseRig } from './domestic-horse-rig';
import {
  DogBrain, HorseBody, HorseBrain, OwnerGhost, RatBrain, defaultLegal, domesticCounts, findLegal, planDomestic, strHash,
  type DomesticKind, type DomesticPlan, type Legal, type Me,
} from './domestic-plan';

export const LOAD_RANGE = 400;     // m from an island's shore: the models start loading
export const HIDE_DIST = 150;      // m: beyond it an animal is not drawn
export const ANIM_DIST = 80;       // m: beyond it an animal keeps its last pose
/** Solid footprint radius (m) of a live animal (a little wider than the legal-ground radius below). */
/** An adapter that lets the clip-driven shepherd be driven by the same `Pose` as the IK rig. */
function clipDogRig(asset: SceneAsset, shadows: boolean, seed: number): Rig {
  const rig = new ClipCanineRig(asset.scene, asset.clips!, DOG_CLIP_SPEC, shadows, seed);
  return {
    root: rig.root,
    apply(p: Pose, dt: number): void { rig.apply({ x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, roll: p.roll, speed: p.speed, howl: p.act === 'yawn' && p.speed < 0.05, act: p.act }, dt); },
    dispose(): void { rig.dispose(); },
  };
}
const SOLID: Record<DomesticKind, number> = { dog: 0.4, horse: 0.95, rat: 0.15 };
const RADIUS: Record<DomesticKind, number> = { dog: 0.35, horse: 0.9, rat: 0.12 };

export interface DomesticAnimal {
  id: string; kind: DomesticKind; mode: string;
  x: number; z: number; yaw: number;
  visible: boolean; animating: boolean;
  readonly root: THREE.Object3D;
}
export interface DomesticView extends IslandExtra {
  readonly plan: DomesticPlan;
  readonly animals: DomesticAnimal[];
  /** True once the models have been asked for. */
  readonly loading: boolean;
  /** Start loading (idempotent); resolves when the animals are built. Never rejects. */
  load(): Promise<void>;
}
export interface DomesticOptions { loaders?: DomesticLoaders; legal?: Legal; sky?: () => AtmosphereState | null; assets?: { dog?: SceneAsset | null; rat?: SceneAsset | null; horse?: HorseAsset | null } }

const woodMat = (): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color: '#6b4a2b', roughness: 0.95 });

/** A hitching post with a rail and a water trough, from boxes (the village has no such prop). Local origin at the ground. */
export function buildHitch(): THREE.Group {
  const g = new THREE.Group(), wood = woodMat(), water = new THREE.MeshStandardMaterial({ color: '#35617a', roughness: 0.2 });
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material): void => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); mesh.position.set(x, y, z); mesh.castShadow = true; g.add(mesh);
  };
  box(0.12, 1.25, 0.12, -0.9, 0.62, 0, wood); box(0.12, 1.25, 0.12, 0.9, 0.62, 0, wood);
  box(2.0, 0.09, 0.09, 0, 1.08, 0, wood);
  box(1.4, 0.3, 0.45, 0, 0.15, -0.55, wood); box(1.28, 0.05, 0.33, 0, 0.29, -0.55, water);
  return g;
}

export function buildDomesticView(def: IslandDef, quality: Quality, opts: DomesticOptions = {}): DomesticView | null {
  const legal = opts.legal ?? defaultLegal;
  if (domesticCounts(def, quality).dogs + domesticCounts(def, quality).horses + domesticCounts(def, quality).rats === 0) return null;
  // the plan costs a few hundred ms of terrain and structure queries: computed once, when the animals are first wanted
  let planMemo: DomesticPlan | null = null;
  const getPlan = (): DomesticPlan => planMemo ??= planDomestic(def, quality, legal);

  const group = new THREE.Group(); group.name = 'domestic';
  // children live in WORLD coordinates: the island group sits at the island centre, so offset back
  const frame = new THREE.Group(); frame.position.set(-def.x, 0, -def.z); group.add(frame);
  const shadows = quality === 'high';
  const layout = islandLayout(def);
  const ownGeo: THREE.BufferGeometry[] = [], ownMat: THREE.Material[] = [];
  const addHitches = (plan: DomesticPlan): void => {
    for (const h of plan.hitches) {
      const g = buildHitch(); g.position.set(h.x, groundY(h.x, h.z), h.z); g.rotation.y = h.yaw;
      g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { ownGeo.push(m.geometry); ownMat.push(m.material as THREE.Material); } });
      frame.add(g);
    }
  };

  const animals: DomesticAnimal[] = [];
  interface Live extends DomesticAnimal {
    step(dt: number, now: number, ctx: IslandExtraCtx, d: number): void;
    dispose(): void;
  }
  const lives: Live[] = [];
  let started: Promise<void> | null = null, disposed = false, lastNow = 0;
  const ground = (x: number, z: number): number => groundY(x, z);
  const sky = (): AtmosphereState | null => {
    if (opts.sky) return opts.sky();
    const live = typeof window !== 'undefined' ? (window as unknown as { __ahoyAtmo?: { state?: AtmosphereState } }).__ahoyAtmo?.state : undefined;
    return live ?? atmosphereAt(Date.now());
  };

  const addDog = (spawn: DomesticPlan['dogs'][number], asset: SceneAsset): void => {
    const seed = strHash(spawn.id);
    // The shepherd plays the tiger's clips (retargeted, see canine-rig.ts) when its file carries them; otherwise the older IK rig.
    const clipped = !!asset.clips?.some(c => c.name === 'walk');
    const rig: Rig = clipped ? clipDogRig(asset, shadows, seed) : new DogRig(asset.scene, shadows);
    const anim = new QuadAnimator('dog', DOG_SPEC, ground, spawn.x, spawn.z, spawn.yaw, seed);
    const brain = new DogBrain(seed, spawn.mode, spawn.base, legal);
    const settlement = spawn.settlement ? layout.settlements.find(s => s.id === spawn.settlement) : undefined;
    const villager = settlement && spawn.ownerIndex !== undefined ? settlement.villagers[spawn.ownerIndex] : undefined;
    const ghost = villager ? new OwnerGhost(villager.x, villager.z) : null;
    let lastGhost = -1;
    frame.add(rig.root);
    const live: Live = {
      id: spawn.id, kind: 'dog', mode: spawn.mode, x: spawn.x, z: spawn.z, yaw: spawn.yaw, visible: true, animating: false, root: rig.root,
      step(dt, now, ctx, d) {
        let owner = null;
        if (ghost && settlement && villager) {
          const a = sky();
          const r = a ? villagerRoutine(settlement, villager, spawn.ownerIndex!, a) : { x: villager.x, z: villager.z, present: true };
          const gdt = lastGhost < 0 ? 0.1 : Math.min(600, now - lastGhost); lastGhost = now;
          owner = ghost.update(Math.max(gdt, 0.001), r);
          if (d >= ANIM_DIST) { if (Math.hypot(anim.x - owner.x, anim.z - owner.z) > 25) { const p = findLegal(owner.x + 1.5, owner.z + 1.5, RADIUS.dog, spawn.id + ':tp', legal) ?? { x: owner.x, z: owner.z }; anim.teleport(p.x, p.z, anim.yaw); this.x = p.x; this.z = p.z; } return; }
        }
        const me: Me = { x: anim.x, z: anim.z, yaw: anim.yaw, speed: anim.speed };
        const cmd = brain.step(dt, me, owner, { x: ctx.focus.x, z: ctx.focus.z });
        const px = anim.x, pz = anim.z;
        const pose = anim.update(dt, cmd);
        if (!legal(anim.x, anim.z, RADIUS.dog)) { if (legal(anim.x, pz, RADIUS.dog)) anim.setPosition(anim.x, pz); else if (legal(px, anim.z, RADIUS.dog)) anim.setPosition(px, anim.z); else anim.setPosition(px, pz); }
        { const q = separateAnimal('dom:' + spawn.id, anim.x, anim.z, SOLID.dog, (x, z) => legal(x, z, RADIUS.dog)); if (q.pushed) anim.setPosition(q.x, q.z); publishSolid('dom:' + spawn.id, anim.x, anim.z, SOLID.dog); }
        this.x = anim.x; this.z = anim.z; this.yaw = anim.yaw;
        rig.apply(pose, dt);
        void now;
      },
      dispose() { rig.dispose(); },
    };
    lives.push(live); animals.push(live);
  };

  const addRat = (spawn: DomesticPlan['rats'][number], asset: SceneAsset): void => {
    const rig = new RatRig(asset.scene, shadows);
    const seed = strHash(spawn.id);
    const yaw0 = rand(seed) * Math.PI * 2;
    const anim = new QuadAnimator('rat', RAT_SPEC, ground, spawn.x, spawn.z, yaw0, seed);
    const brain = new RatBrain(seed, spawn.spots);
    frame.add(rig.root);
    const live: Live = {
      id: spawn.id, kind: 'rat', mode: 'scurry', x: spawn.x, z: spawn.z, yaw: yaw0, visible: true, animating: false, root: rig.root,
      step(dt, _now, ctx) {
        const me: Me = { x: anim.x, z: anim.z, yaw: anim.yaw, speed: anim.speed };
        const cmd = brain.step(dt, me, { x: ctx.focus.x, z: ctx.focus.z });
        const px = anim.x, pz = anim.z;
        const pose = anim.update(dt, cmd);
        if (!legal(anim.x, anim.z, RADIUS.rat)) anim.setPosition(px, pz);
        { const q = separateAnimal('dom:' + spawn.id, anim.x, anim.z, SOLID.rat, (x, z) => legal(x, z, RADIUS.rat)); if (q.pushed) anim.setPosition(q.x, q.z); publishSolid('dom:' + spawn.id, anim.x, anim.z, SOLID.rat); }
        this.x = anim.x; this.z = anim.z; this.yaw = anim.yaw;
        const sc = Math.max(0.001, brain.scale);
        rig.root.scale.setScalar(sc);
        rig.root.visible = brain.scale > 0.02;
        this.visible = rig.root.visible;
        if (rig.root.visible) rig.apply(pose, dt);
      },
      dispose() { rig.dispose(); },
    };
    lives.push(live); animals.push(live);
  };

  const addHorse = (spawn: DomesticPlan['horses'][number], asset: HorseAsset): void => {
    const rig = new HorseRig(asset.scene, asset.clip, shadows);
    const seed = strHash(spawn.id);
    const body = new HorseBody(spawn.x, spawn.z, spawn.yaw);
    const brain = new HorseBrain(seed, spawn.hitch, spawn.walks, legal);
    let t = rand(seed) * 20;
    frame.add(rig.root);
    const live: Live = {
      id: spawn.id, kind: 'horse', mode: spawn.walks ? 'hitched' : 'packhorse', x: spawn.x, z: spawn.z, yaw: spawn.yaw, visible: true, animating: false, root: rig.root,
      step(dt) {
        t += dt;
        const px = body.x, pz = body.z;
        body.update(dt, brain.step(dt, { x: body.x, z: body.z, yaw: body.yaw, speed: body.motion.speed }));
        if (!legal(body.x, body.z, RADIUS.horse)) { body.x = px; body.z = pz; }
        { const q = separateAnimal('dom:' + spawn.id, body.x, body.z, SOLID.horse, (x, z) => legal(x, z, RADIUS.horse)); if (q.pushed) { body.x = q.x; body.z = q.z; } publishSolid('dom:' + spawn.id, body.x, body.z, SOLID.horse); }
        this.x = body.x; this.z = body.z; this.yaw = body.yaw;
        // ground, and a slope tilt from the two ends and the two sides
        const f = 1.0, sn = Math.sin(body.yaw), cs = Math.cos(body.yaw);
        const gF = groundY(body.x + sn * f, body.z + cs * f), gB = groundY(body.x - sn * f, body.z - cs * f);
        const gL = groundY(body.x + cs * 0.4, body.z - sn * 0.4), gR = groundY(body.x - cs * 0.4, body.z + sn * 0.4);
        rig.apply({ x: body.x, y: (gF + gB) / 2, z: body.z, yaw: body.yaw, pitch: Math.atan2(gF - gB, 2 * f), roll: Math.atan2(gR - gL, 0.8) * 0.5, phase: body.motion.phase, breathe: Math.sin(t * 1.3) });
      },
      dispose() { rig.dispose(); },
    };
    lives.push(live); animals.push(live);
  };

  const needed = (k: 'dog' | 'rat' | 'horse'): boolean => { const plan = getPlan(); return (k === 'dog' ? plan.dogs.length : k === 'rat' ? plan.rats.length : plan.horses.length) > 0; };
  const load = (): Promise<void> => started ??= (async () => {
    try {
      const plan = getPlan();
      const [dog, rat, horse] = await Promise.all([
        needed('dog') ? (opts.assets?.dog !== undefined ? opts.assets.dog : loadDomestic('dog', opts.loaders)) : null,
        needed('rat') ? (opts.assets?.rat !== undefined ? opts.assets.rat : loadDomestic('rat', opts.loaders)) : null,
        needed('horse') ? (opts.assets?.horse !== undefined ? opts.assets.horse : loadDomestic('horse', opts.loaders)) : null,
      ]);
      if (disposed) return;
      addHitches(plan);
      const safe = (f: () => void): void => { try { f(); } catch (err) { console.warn('[domestic] could not build an animal', err); } };
      if (dog) for (const s of plan.dogs) safe(() => addDog(s, dog));
      if (rat) for (const s of plan.rats) safe(() => addRat(s, rat));
      if (horse) for (const s of plan.horses) safe(() => addHorse(s, horse));
    } catch (err) { console.warn('[domestic] load failed', err); }
  })();

  return {
    name: 'domestic', group, get plan() { return getPlan(); }, animals,
    get loading() { return started !== null; },
    load,
    update(ctx) {
      if (!started && Math.hypot(ctx.cam.x - def.x, ctx.cam.z - def.z) - def.radius < LOAD_RANGE) void load();
      if (!lives.length) return;
      group.updateWorldMatrix(true, false);
      const dt = Math.min(0.1, Math.max(0, ctx.dt)), now = ctx.t;
      const first = lastNow === 0; lastNow = now; void first;
      for (const a of lives) {
        const d = Math.hypot(ctx.cam.x - a.x, ctx.cam.z - a.z);
        if (d > HIDE_DIST) { a.root.visible = false; a.visible = false; a.animating = false; removeSolid('dom:' + a.id); continue; }
        if (a.kind === 'rat' && a.root.scale.x < 0.02) { a.visible = false; }
        else { a.root.visible = true; a.visible = true; }
        a.animating = d < ANIM_DIST;
        if (a.animating || a.mode === 'owned') a.step(dt, now, ctx, d);
      }
    },
    dispose() {
      disposed = true;
      for (const a of lives) a.dispose();
      lives.length = 0; animals.length = 0;
      for (const g of ownGeo) g.dispose();
      for (const m of ownMat) m.dispose();
      group.removeFromParent();
    },
  };
}

/** Registered in island-extras.ts: every island gets its animals except the haunted one (the plan says so). */
export const buildDomesticExtra = (def: IslandDef, quality: Quality): IslandExtra | null => buildDomesticView(def, quality);

function rand(seed: number): number { return ((seed >>> 0) % 100000) / 100000; }
