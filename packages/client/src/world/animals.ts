// Island animals renderer. Draws the deterministic animals from shared fauna.ts (chickens, pigs, dogs, goats, boars, monkeys,
// parrots, crabs, tortoises, seagulls, iguanas, flamingos, hermit crabs, pelicans, fruit bats) as sculpted, jointed models.
// POSITIONS ARE NEVER SIMULATED HERE: the shared animalAt() is the single source of truth (the server counts spotted animals from
// the very same function); this file only samples it ~8 times a second, interpolates between samples, and animates the body from
// the animal's state (idle/walk/fly). Legs are driven by DISTANCE TRAVELLED (a stance foot stays planted: no sliding), bodies tilt
// to the ground normal, and near animals react to the player (look up, freeze, ears forward, claws up).
// Models are lofted shapes (world/animal-models.ts, animal-species.ts) in body-local space (+Z forward, +X right, +Y up, feet on
// y = 0), one geometry per part shared per species and level of detail; every model owns just its skin materials (so each animal
// has its own tint). Meshes are pooled per species; the number drawn is capped per quality.
import * as THREE from 'three';
import { publishSolid, removeSolid, sidestep } from './animal-solids';
import { ANIMALS, animalsNear, groundY, type Animal, type AnimalId, type AtmosphereState } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { Mesher, hashStr } from './mesher';
import { loadAnimalModels } from './env-models';
import { createFolk, type FolkFigure } from './folk';
import { canLoadWorldModels, loadWorldModels, type WorldModelId } from './model-library';

/** Animals are drawn within this distance (m) of the camera focus. */
export const ANIMAL_RADIUS = 120;
/** Most animals drawn at once. */
export const ANIMAL_CAP: Record<Quality, number> = { low: 60, medium: 60, high: 60 }; // Same on every quality level: graphics quality only changes how things are drawn, never what is in the world (fairness).
/** Seconds between samples of the shared position function; the display interpolates between them. */
export const SAMPLE_DT = 0.12;
/** Animals this close (m) to the local player react: crabs scuttle, chickens flutter, heads turn. */
export const SHY_RANGE = 6;
/** Animals nearer than this (m) to the camera focus are animated every frame at full detail. */
export const ANIMATE_RANGE = 70;
/** Real sun shadows are cast only by animals this close (m), and only on high quality. */
export const SHADOW_RANGE = 28;

const TAU = Math.PI * 2;

// ───────── Selection (pure) ─────────

/** Which of `animals` to draw: within range, nearest first, capped. */
export function selectVisible(animals: readonly Animal[], fx: number, fz: number, quality: Quality, radius = ANIMAL_RADIUS): Animal[] {
  const r2 = radius * radius;
  const list: { a: Animal; d2: number }[] = [];
  for (const a of animals) {
    const d2 = (a.x - fx) ** 2 + (a.z - fz) ** 2;
    if (d2 <= r2) list.push({ a, d2 });
  }
  list.sort((p, q) => p.d2 - q.d2 || (p.a.id < q.a.id ? -1 : 1));
  return list.slice(0, ANIMAL_CAP[quality]).map(p => p.a);
}

// ───────── Models ─────────

type Anim = 'none' | 'leg' | 'head' | 'tail' | 'wing' | 'claw' | 'body';
interface PartSpec {
  anim: Anim;
  /** Mesh position (the joint) in body space. */
  pos: [number, number, number];
  build: (m: Mesher) => void;
  /** Gait phase offset (legs) / flap phase. */
  phase?: number;
  /** -1 left, +1 right (wings, claws). */
  side?: number;
}
interface Spec {
  parts: PartSpec[];
  /** Body scale (1 = the sizes below, in metres). */
  scale: number;
  /** Extra yaw so the model travels the way the heading says (crabs go sideways). */
  yawOffset: number;
  /** Walk swing amplitude (rad). */
  amp: number;
}

function shade(hex: string, f: number): string { const c = new THREE.Color(hex); c.multiplyScalar(f); return `#${c.getHexString()}`; }
const lighten = (hex: string, t: number): string => `#${new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), t).getHexString()}`;

/** A leg hanging from the hip: top at the joint (y 0), foot at y = -len. */
const leg = (x: number, y: number, z: number, len: number, w: number, color: string, phase: number, foot = '#2a2420'): PartSpec => ({
  anim: 'leg', pos: [x, y, z], phase, build: m => { m.box(0, -len * 0.82, 0, w, len * 0.82, w, color); m.box(0, -len, 0.01, w * 1.15, len * 0.18, w * 1.3, foot); },
});
const SK = (id: AnimalId) => ANIMALS[id].color;

/**
 * A plain four-legged stand-in (body, head, tail, four legs) for the big game. These species are drawn from their
 * sculpted models (WORLD_ANIMALS below) in the browser; this is what tests, the server-side tools and a failed download see.
 */
function quad(id: AnimalId, o: { h: number; len: number; wid: number; neck: number; head: number; horn?: string; trunk?: boolean }): Spec {
  const c = SK(id), belly = o.h * 0.55, bh = o.h - belly, lw = o.wid * 0.24;
  const parts: PartSpec[] = [
    { anim: 'body', pos: [0, belly + bh / 2, 0], build: m => { m.box(0, -bh / 2, 0, o.wid, bh, o.len, c, lighten(c, 0.1)); } },
    { anim: 'head', pos: [0, o.h + o.neck, o.len / 2], build: m => {
      m.box(0, -o.neck - bh * 0.3, -o.head * 0.3, o.wid * 0.5, o.neck + bh * 0.4, o.head * 0.6, c);
      m.box(0, -o.head * 0.3, o.head * 0.35, o.wid * 0.55, o.head * 0.6, o.head, shade(c, 0.92));
      m.pyramid(-o.wid * 0.3, o.head * 0.3, 0, o.head * 0.25, o.head * 0.35, o.head * 0.2, shade(c, 0.8));
      m.pyramid(o.wid * 0.3, o.head * 0.3, 0, o.head * 0.25, o.head * 0.35, o.head * 0.2, shade(c, 0.8));
      if (o.horn) { m.cone(-o.wid * 0.22, o.head * 0.3, 0.02, o.head * 0.07, o.head * 1.1, 5, o.horn); m.cone(o.wid * 0.22, o.head * 0.3, 0.02, o.head * 0.07, o.head * 1.1, 5, o.horn); }
      if (o.trunk) m.box(0, -o.head * 1.5, o.head * 0.8, o.head * 0.28, o.head * 1.3, o.head * 0.28, shade(c, 0.85));
    } },
    { anim: 'tail', pos: [0, o.h - bh * 0.15, -o.len / 2], build: m => { m.box(0, -bh * 0.5, -lw * 0.4, lw * 0.5, bh * 0.6, lw * 0.5, shade(c, 0.8)); } },
    leg(-o.wid * 0.32, belly, o.len * 0.36, belly, lw, shade(c, 0.9), 0), leg(o.wid * 0.32, belly, o.len * 0.36, belly, lw, shade(c, 0.9), Math.PI),
    leg(-o.wid * 0.32, belly, -o.len * 0.36, belly, lw, shade(c, 0.9), Math.PI), leg(o.wid * 0.32, belly, -o.len * 0.36, belly, lw, shade(c, 0.9), 0),
  ];
  return { scale: 1, yawOffset: 0, amp: 0.55, parts };
}

/** Species drawn from a world model (world/model-library.ts) once it has loaded. */
export const WORLD_ANIMALS: Partial<Record<AnimalId, WorldModelId>> = {
  deer: 'deer', chital: 'chital', wolf: 'wolf', donkey: 'donkey', highland_cattle: 'highland_cattle', elephant: 'elephant',
  goblin: 'goblin_scavenger', orc_brute: 'orc_brute', orc_warchief: 'orc_warchief', minotaur: 'minotaur', houndfolk: 'dog_warrior',
  huntress: 'female_spirit', oathbreaker: 'varkhen', guardian: 'guardian_angel',
};
/** Creatures that square up to you when you walk in close (the others just watch). */
const HOSTILE: ReadonlySet<AnimalId> = new Set(['orc_brute', 'orc_warchief', 'minotaur', 'oathbreaker']);

/** A plain upright stand-in (legs, body, arms, head) for the folk that are not human, as tall as `h`. See quad(). */
function biped(id: AnimalId, h: number, wide = 0.26): Spec {
  const c = SK(id), w = h * wide, legH = h * 0.45, bodyH = h * 0.36, head = h * 0.19;
  const parts: PartSpec[] = [
    { anim: 'body', pos: [0, legH + bodyH / 2, 0], build: m => { m.box(0, -bodyH / 2, 0, w, bodyH, w * 0.55, c, lighten(c, 0.1)); m.box(-w * 0.62, -bodyH * 0.45, 0, w * 0.2, bodyH * 0.9, w * 0.22, shade(c, 0.85)); m.box(w * 0.62, -bodyH * 0.45, 0, w * 0.2, bodyH * 0.9, w * 0.22, shade(c, 0.85)); } },
    { anim: 'head', pos: [0, legH + bodyH, 0], build: m => { m.box(0, 0, 0, head * 0.85, head, head * 0.85, shade(c, 1.1)); } },
    leg(-w * 0.25, legH, 0, legH, w * 0.3, shade(c, 0.75), 0), leg(w * 0.25, legH, 0, legH, w * 0.3, shade(c, 0.75), Math.PI),
  ];
  return { scale: 1, yawOffset: 0, amp: 0.5, parts };
}

const SPECS: Record<AnimalId, Spec> = {
  goblin: biped('goblin', 1.4, 0.4), orc_brute: biped('orc_brute', 2.7, 0.36), orc_warchief: biped('orc_warchief', 2.8, 0.36), minotaur: biped('minotaur', 2.9, 0.4),
  houndfolk: biped('houndfolk', 2.2), huntress: biped('huntress', 2.4), oathbreaker: biped('oathbreaker', 3.0, 0.32), guardian: biped('guardian', 3.6, 0.3),
  deer: quad('deer', { h: 1.15, len: 1.3, wid: 0.36, neck: 0.4, head: 0.3, horn: '#d8c9a8' }),
  chital: quad('chital', { h: 0.85, len: 1.05, wid: 0.3, neck: 0.3, head: 0.24 }),
  wolf: quad('wolf', { h: 0.75, len: 1.15, wid: 0.32, neck: 0.1, head: 0.3 }),
  donkey: quad('donkey', { h: 1.0, len: 1.2, wid: 0.36, neck: 0.25, head: 0.34 }),
  highland_cattle: quad('highland_cattle', { h: 1.15, len: 1.7, wid: 0.62, neck: 0.05, head: 0.42, horn: '#e6dcc4' }),
  elephant: quad('elephant', { h: 2.5, len: 3.2, wid: 1.4, neck: 0.1, head: 0.95, horn: '#efe6d2', trunk: true }),
  chicken: { scale: 1, yawOffset: 0, amp: 0.8, parts: [
    { anim: 'body', pos: [0, 0.24, 0], build: m => { m.box(0, -0.1, 0, 0.2, 0.2, 0.32, SK('chicken'), lighten(SK('chicken'), 0.15)); m.box(0, -0.02, -0.19, 0.08, 0.14, 0.1, shade(SK('chicken'), 0.55)); m.box(0, -0.04, -0.23, 0.04, 0.18, 0.06, '#2f6aa8'); } },
    { anim: 'head', pos: [0, 0.34, 0.14], build: m => { m.box(0, 0, 0.02, 0.1, 0.13, 0.1, lighten(SK('chicken'), 0.2)); m.box(0, 0.04, 0.09, 0.03, 0.03, 0.06, '#e8b12e'); m.box(0, 0.12, 0.01, 0.025, 0.05, 0.07, '#d32f2f'); m.box(0, -0.02, 0.07, 0.02, 0.04, 0.02, '#d32f2f'); } },
    { anim: 'wing', pos: [-0.11, 0.26, 0], side: -1, build: m => m.box(-0.015, -0.1, 0, 0.03, 0.16, 0.22, shade(SK('chicken'), 0.8)) },
    { anim: 'wing', pos: [0.11, 0.26, 0], side: 1, build: m => m.box(0.015, -0.1, 0, 0.03, 0.16, 0.22, shade(SK('chicken'), 0.8)) },
    leg(-0.045, 0.16, 0, 0.16, 0.03, '#d9a233', 0), leg(0.045, 0.16, 0, 0.16, 0.03, '#d9a233', Math.PI),
  ] },
  pig: { scale: 1, yawOffset: 0, amp: 0.6, parts: [
    { anim: 'body', pos: [0, 0.34, 0], build: m => { m.box(0, -0.2, 0, 0.5, 0.42, 0.86, SK('pig'), lighten(SK('pig'), 0.1)); m.box(0, 0.05, -0.1, 0.4, 0.06, 0.4, shade(SK('pig'), 0.9)); } },
    { anim: 'head', pos: [0, 0.4, 0.46], build: m => { m.box(0, -0.1, 0.1, 0.32, 0.32, 0.3, lighten(SK('pig'), 0.05)); m.box(0, -0.12, 0.28, 0.17, 0.14, 0.08, shade(SK('pig'), 0.78)); m.pyramid(-0.12, 0.06, 0.04, 0.09, 0.07, 0.1, shade(SK('pig'), 0.85)); m.pyramid(0.12, 0.06, 0.04, 0.09, 0.07, 0.1, shade(SK('pig'), 0.85)); } },
    { anim: 'tail', pos: [0, 0.4, -0.44], build: m => { m.box(0, -0.02, -0.03, 0.03, 0.06, 0.06, shade(SK('pig'), 0.8)); } },
    leg(-0.17, 0.2, 0.3, 0.2, 0.1, shade(SK('pig'), 0.9), 0, '#6b5648'), leg(0.17, 0.2, 0.3, 0.2, 0.1, shade(SK('pig'), 0.9), Math.PI, '#6b5648'),
    leg(-0.17, 0.2, -0.3, 0.2, 0.1, shade(SK('pig'), 0.9), Math.PI, '#6b5648'), leg(0.17, 0.2, -0.3, 0.2, 0.1, shade(SK('pig'), 0.9), 0, '#6b5648'),
  ] },
  dog: { scale: 1, yawOffset: 0, amp: 0.9, parts: [
    { anim: 'body', pos: [0, 0.42, 0], build: m => { m.box(0, -0.14, 0, 0.24, 0.28, 0.66, SK('dog'), lighten(SK('dog'), 0.08)); m.box(0, -0.12, 0.2, 0.26, 0.2, 0.2, '#f1e6d4'); } },
    { anim: 'head', pos: [0, 0.6, 0.38], build: m => { m.box(0, 0, 0.04, 0.2, 0.2, 0.22, SK('dog')); m.box(0, -0.04, 0.2, 0.11, 0.1, 0.12, lighten(SK('dog'), 0.2)); m.box(0, -0.02, 0.26, 0.05, 0.04, 0.03, '#1b1512'); m.pyramid(-0.1, 0.08, 0.0, 0.07, 0.07, 0.12, shade(SK('dog'), 0.7)); m.pyramid(0.1, 0.08, 0.0, 0.07, 0.07, 0.12, shade(SK('dog'), 0.7)); } },
    { anim: 'tail', pos: [0, 0.5, -0.34], build: m => { m.box(0, 0.0, -0.1, 0.05, 0.05, 0.22, lighten(SK('dog'), 0.1)); } },
    leg(-0.09, 0.3, 0.24, 0.3, 0.07, SK('dog'), 0, '#e9dcc4'), leg(0.09, 0.3, 0.24, 0.3, 0.07, SK('dog'), Math.PI, '#e9dcc4'),
    leg(-0.09, 0.3, -0.24, 0.3, 0.07, SK('dog'), Math.PI, '#e9dcc4'), leg(0.09, 0.3, -0.24, 0.3, 0.07, SK('dog'), 0, '#e9dcc4'),
  ] },
  goat: { scale: 1, yawOffset: 0, amp: 0.7, parts: [
    { anim: 'body', pos: [0, 0.68, 0], build: m => { m.box(0, -0.2, 0, 0.34, 0.4, 0.78, SK('goat'), lighten(SK('goat'), 0.1)); } },
    { anim: 'head', pos: [0, 0.92, 0.46], build: m => { m.box(0, 0, 0.05, 0.17, 0.2, 0.26, SK('goat')); m.box(0, -0.12, 0.1, 0.04, 0.1, 0.04, '#cfc3ae'); m.cone(-0.05, 0.1, -0.01, 0.025, 0.2, 5, '#4a3f35'); m.cone(0.05, 0.1, -0.01, 0.025, 0.2, 5, '#4a3f35'); m.pyramid(-0.12, 0.05, 0.0, 0.1, 0.05, 0.05, shade(SK('goat'), 0.85)); m.pyramid(0.12, 0.05, 0.0, 0.1, 0.05, 0.05, shade(SK('goat'), 0.85)); } },
    { anim: 'tail', pos: [0, 0.74, -0.4], build: m => { m.box(0, 0.02, -0.03, 0.04, 0.1, 0.05, SK('goat')); } },
    leg(-0.12, 0.5, 0.28, 0.5, 0.06, SK('goat'), 0, '#3a322b'), leg(0.12, 0.5, 0.28, 0.5, 0.06, SK('goat'), Math.PI, '#3a322b'),
    leg(-0.12, 0.5, -0.28, 0.5, 0.06, SK('goat'), Math.PI, '#3a322b'), leg(0.12, 0.5, -0.28, 0.5, 0.06, SK('goat'), 0, '#3a322b'),
  ] },
  boar: { scale: 1, yawOffset: 0, amp: 0.7, parts: [
    { anim: 'body', pos: [0, 0.52, 0], build: m => { m.box(0, -0.26, 0, 0.5, 0.52, 0.96, SK('boar'), shade(SK('boar'), 1.2)); for (let i = 0; i < 5; i++) m.pyramid(0, 0.26, 0.34 - i * 0.18, 0.06, 0.14, 0.14, '#2a211b'); } },
    { anim: 'head', pos: [0, 0.56, 0.52], build: m => { m.box(0, -0.1, 0.12, 0.3, 0.3, 0.38, shade(SK('boar'), 1.1)); m.box(0, -0.14, 0.34, 0.14, 0.12, 0.1, '#2a211b'); m.pyramid(-0.1, -0.06, 0.34, 0.03, 0.03, 0.12, '#efe6d2'); m.pyramid(0.1, -0.06, 0.34, 0.03, 0.03, 0.12, '#efe6d2'); m.pyramid(-0.1, 0.05, 0.0, 0.08, 0.05, 0.08, '#2a211b'); m.pyramid(0.1, 0.05, 0.0, 0.08, 0.05, 0.08, '#2a211b'); } },
    leg(-0.17, 0.28, 0.3, 0.28, 0.1, shade(SK('boar'), 0.9), 0, '#1d1612'), leg(0.17, 0.28, 0.3, 0.28, 0.1, shade(SK('boar'), 0.9), Math.PI, '#1d1612'),
    leg(-0.17, 0.28, -0.3, 0.28, 0.1, shade(SK('boar'), 0.9), Math.PI, '#1d1612'), leg(0.17, 0.28, -0.3, 0.28, 0.1, shade(SK('boar'), 0.9), 0, '#1d1612'),
  ] },
  monkey: { scale: 1, yawOffset: 0, amp: 0.8, parts: [
    { anim: 'body', pos: [0, 0.34, 0], build: m => { m.box(0, -0.16, 0, 0.22, 0.34, 0.2, SK('monkey'), lighten(SK('monkey'), 0.1)); m.box(0, -0.12, 0.1, 0.16, 0.24, 0.03, '#d8b98f'); } },
    { anim: 'head', pos: [0, 0.54, 0.02], build: m => { m.box(0, 0, 0, 0.19, 0.19, 0.18, SK('monkey')); m.box(0, -0.03, 0.09, 0.12, 0.1, 0.04, '#d8b98f'); m.box(-0.11, 0, 0, 0.04, 0.07, 0.05, '#d8b98f'); m.box(0.11, 0, 0, 0.04, 0.07, 0.05, '#d8b98f'); } },
    { anim: 'tail', pos: [0, 0.22, -0.1], build: m => { m.box(0, 0, -0.12, 0.04, 0.04, 0.26, SK('monkey')); m.box(0, 0.12, -0.26, 0.04, 0.24, 0.04, SK('monkey')); } },
    { anim: 'leg', pos: [-0.13, 0.44, 0.02], phase: 0, build: m => m.box(0, -0.3, 0, 0.06, 0.3, 0.06, SK('monkey')) },
    { anim: 'leg', pos: [0.13, 0.44, 0.02], phase: Math.PI, build: m => m.box(0, -0.3, 0, 0.06, 0.3, 0.06, SK('monkey')) },
    leg(-0.06, 0.18, 0, 0.18, 0.08, shade(SK('monkey'), 0.9), Math.PI, '#4a3a27'), leg(0.06, 0.18, 0, 0.18, 0.08, shade(SK('monkey'), 0.9), 0, '#4a3a27'),
  ] },
  parrot: { scale: 1.1, yawOffset: 0, amp: 0.5, parts: [
    { anim: 'body', pos: [0, 0, 0], build: m => { m.box(0, -0.06, 0, 0.1, 0.12, 0.2, SK('parrot'), lighten(SK('parrot'), 0.1)); m.box(0, -0.05, -0.17, 0.05, 0.03, 0.18, '#2f6aa8'); m.box(0, -0.04, -0.2, 0.03, 0.02, 0.14, '#e9c53a'); } },
    { anim: 'head', pos: [0, 0.07, 0.11], build: m => { m.box(0, 0, 0.02, 0.09, 0.09, 0.09, SK('parrot')); m.box(0, -0.01, 0.08, 0.03, 0.05, 0.05, '#f2e7cc'); m.box(0, -0.04, 0.07, 0.02, 0.03, 0.03, '#2a2420'); } },
    { anim: 'wing', pos: [-0.05, 0.03, 0], side: -1, build: m => { m.box(-0.14, -0.01, 0, 0.28, 0.015, 0.14, '#2f6aa8'); m.box(-0.14, 0, 0.0, 0.16, 0.014, 0.06, '#e9c53a'); } },
    { anim: 'wing', pos: [0.05, 0.03, 0], side: 1, build: m => { m.box(0.14, -0.01, 0, 0.28, 0.015, 0.14, '#2f6aa8'); m.box(0.14, 0, 0.0, 0.16, 0.014, 0.06, '#e9c53a'); } },
  ] },
  crab: { scale: 1, yawOffset: -Math.PI / 2, amp: 0.7, parts: [
    { anim: 'body', pos: [0, 0.07, 0], build: m => { m.box(0, 0, 0, 0.3, 0.08, 0.22, SK('crab'), lighten(SK('crab'), 0.12)); m.box(-0.07, 0.08, 0.1, 0.02, 0.06, 0.02, '#1a1411'); m.box(0.07, 0.08, 0.1, 0.02, 0.06, 0.02, '#1a1411'); } },
    { anim: 'claw', pos: [-0.17, 0.08, 0.12], side: -1, build: m => { m.box(-0.03, 0, 0.06, 0.1, 0.05, 0.12, shade(SK('crab'), 1.1)); m.box(-0.07, 0, 0.14, 0.04, 0.04, 0.06, shade(SK('crab'), 0.8)); } },
    { anim: 'claw', pos: [0.17, 0.08, 0.12], side: 1, build: m => { m.box(0.03, 0, 0.06, 0.1, 0.05, 0.12, shade(SK('crab'), 1.1)); m.box(0.07, 0, 0.14, 0.04, 0.04, 0.06, shade(SK('crab'), 0.8)); } },
    ...[-1, 1].flatMap(sd => [-0.07, 0, 0.07].map((z, i): PartSpec => ({ anim: 'leg', pos: [sd * 0.15, 0.08, z], phase: i * 2.1 + (sd > 0 ? Math.PI : 0), side: sd, build: m => m.box(sd * 0.07, -0.04, 0, 0.14, 0.014, 0.015, shade(SK('crab'), 0.85)) }))),
  ] },
  tortoise: { scale: 1, yawOffset: 0, amp: 0.35, parts: [
    { anim: 'body', pos: [0, 0.16, 0], build: m => { m.cyl(0, -0.1, 0, 0.45, 0.38, 0.14, 8, shade(SK('tortoise'), 0.85)); m.cyl(0, 0.04, 0, 0.38, 0.2, 0.16, 8, SK('tortoise'), true); m.cyl(0, 0.18, 0, 0.2, 0.06, 0.04, 8, shade(SK('tortoise'), 1.25), true); for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; m.box(Math.cos(a) * 0.27, 0.12, Math.sin(a) * 0.27, 0.06, 0.03, 0.06, shade(SK('tortoise'), 0.65)); } } },
    { anim: 'head', pos: [0, 0.14, 0.4], build: m => { m.box(0, 0, 0.06, 0.1, 0.09, 0.2, '#9db06a'); m.box(0, 0.0, 0.17, 0.08, 0.08, 0.06, '#aebb7a'); m.box(0, 0.02, 0.2, 0.09, 0.02, 0.02, '#1a1411'); } },
    leg(-0.28, 0.1, 0.22, 0.1, 0.12, '#8fa35e', 0, '#6f7f48'), leg(0.28, 0.1, 0.22, 0.1, 0.12, '#8fa35e', Math.PI, '#6f7f48'),
    leg(-0.28, 0.1, -0.22, 0.1, 0.12, '#8fa35e', Math.PI, '#6f7f48'), leg(0.28, 0.1, -0.22, 0.1, 0.12, '#8fa35e', 0, '#6f7f48'),
  ] },
  seagull: { scale: 1, yawOffset: 0, amp: 0.5, parts: [
    { anim: 'body', pos: [0, 0, 0], build: m => { m.box(0, -0.06, 0, 0.14, 0.14, 0.4, '#f2f2ee', '#e3e6e8'); m.box(0, -0.04, -0.27, 0.09, 0.04, 0.16, '#f6f6f2'); } },
    { anim: 'head', pos: [0, 0.05, 0.22], build: m => { m.box(0, 0, 0.02, 0.1, 0.1, 0.12, '#f6f6f2'); m.box(0, -0.01, 0.1, 0.03, 0.03, 0.09, '#f0b323'); m.box(0, -0.05, 0.12, 0.012, 0.02, 0.012, '#d23c2d'); } },
    { anim: 'wing', pos: [-0.06, 0.02, 0.02], side: -1, build: m => { m.box(-0.28, 0, 0, 0.56, 0.02, 0.2, '#e8ebee'); m.box(-0.58, 0, -0.02, 0.1, 0.021, 0.16, '#2c3138'); } },
    { anim: 'wing', pos: [0.06, 0.02, 0.02], side: 1, build: m => { m.box(0.28, 0, 0, 0.56, 0.02, 0.2, '#e8ebee'); m.box(0.58, 0, -0.02, 0.1, 0.021, 0.16, '#2c3138'); } },
  ] },
  // The later arrivals. Their part order and joints are mirrored in tools/blender/make_animals.py (JOINTS), which supplies
  // the finer Blender shapes; the boxes below are what is drawn until that file has loaded, or if it is missing.
  iguana: { scale: 1, yawOffset: 0, amp: 0.6, parts: [
    { anim: 'body', pos: [0, 0.13, 0], build: m => { m.box(0, -0.06, 0, 0.16, 0.12, 0.5, SK('iguana'), shade(SK('iguana'), 0.8)); for (let i = 0; i < 5; i++) m.pyramid(0, 0.06, -0.18 + i * 0.09, 0.03, 0.05, 0.05, '#3f6a2a'); } },
    { anim: 'head', pos: [0, 0.15, 0.27], build: m => { m.box(0, -0.04, 0.07, 0.1, 0.09, 0.16, SK('iguana')); m.box(0, -0.09, 0.03, 0.012, 0.06, 0.06, '#c9d48a'); } },
    { anim: 'tail', pos: [0, 0.12, -0.25], build: m => { m.box(0, -0.03, -0.2, 0.07, 0.06, 0.4, SK('iguana')); m.box(0, -0.025, -0.5, 0.04, 0.035, 0.24, shade(SK('iguana'), 0.8)); } },
    leg(-0.1, 0.09, 0.15, 0.09, 0.045, shade(SK('iguana'), 0.8), 0, '#4f7a2c'), leg(0.1, 0.09, 0.15, 0.09, 0.045, shade(SK('iguana'), 0.8), Math.PI, '#4f7a2c'),
    leg(-0.1, 0.09, -0.15, 0.09, 0.045, shade(SK('iguana'), 0.8), Math.PI, '#4f7a2c'), leg(0.1, 0.09, -0.15, 0.09, 0.045, shade(SK('iguana'), 0.8), 0, '#4f7a2c'),
  ] },
  flamingo: { scale: 1, yawOffset: 0, amp: 0.45, parts: [
    { anim: 'body', pos: [0, 0.72, 0], build: m => { m.box(0, -0.11, 0, 0.2, 0.22, 0.4, SK('flamingo'), lighten(SK('flamingo'), 0.15)); m.box(0, -0.02, -0.26, 0.08, 0.04, 0.14, '#e8708a'); } },
    { anim: 'head', pos: [0, 0.8, 0.17], build: m => { m.box(0, 0, 0.03, 0.05, 0.4, 0.05, SK('flamingo')); m.box(0, 0.38, 0.07, 0.09, 0.09, 0.12, lighten(SK('flamingo'), 0.1)); m.box(0, 0.33, 0.16, 0.04, 0.07, 0.08, '#1f1a18'); } },
    { anim: 'wing', pos: [-0.11, 0.76, 0], side: -1, build: m => m.box(-0.015, -0.12, -0.02, 0.03, 0.18, 0.34, '#e8708a') },
    { anim: 'wing', pos: [0.11, 0.76, 0], side: 1, build: m => m.box(0.015, -0.12, -0.02, 0.03, 0.18, 0.34, '#e8708a') },
    leg(-0.05, 0.62, 0, 0.62, 0.025, '#e07a8c', 0, '#e8708a'), leg(0.05, 0.62, 0, 0.62, 0.025, '#e07a8c', Math.PI, '#e8708a'),
  ] },
  hermit_crab: { scale: 1, yawOffset: 0, amp: 0.6, parts: [
    { anim: 'body', pos: [0, 0.06, 0], build: m => { m.cyl(0, -0.02, -0.03, 0.09, 0.06, 0.1, 6, '#e8dcc0', true); m.cone(0, 0.08, -0.04, 0.06, 0.07, 6, '#b8703f'); m.box(0, -0.03, 0.07, 0.085, 0.045, 0.07, SK('hermit_crab')); } },
    { anim: 'claw', pos: [-0.06, 0.05, 0.1], side: -1, build: m => m.box(-0.015, -0.03, 0.04, 0.06, 0.05, 0.09, shade(SK('hermit_crab'), 1.1)) },
    { anim: 'claw', pos: [0.06, 0.05, 0.1], side: 1, build: m => m.box(0.01, -0.02, 0.035, 0.04, 0.035, 0.07, shade(SK('hermit_crab'), 1.1)) },
    ...[0.06, 0].flatMap((z, i) => [-1, 1].map((sd): PartSpec => ({ anim: 'leg', pos: [sd * 0.07, 0.05, z], phase: i * 2.1 + (sd > 0 ? Math.PI : 0), side: sd, build: m => m.box(sd * 0.04, -0.046, 0.02, 0.08, 0.014, 0.014, shade(SK('hermit_crab'), 0.8)) }))),
  ] },
  pelican: { scale: 1, yawOffset: 0, amp: 0.5, parts: [
    { anim: 'body', pos: [0, 0, 0], build: m => { m.box(0, -0.09, 0, 0.2, 0.18, 0.5, SK('pelican'), shade(SK('pelican'), 0.85)); m.box(0, -0.02, -0.32, 0.13, 0.03, 0.16, '#3d3630'); } },
    { anim: 'head', pos: [0, 0.08, 0.26], build: m => { m.box(0, -0.02, 0.05, 0.11, 0.13, 0.14, '#f3efe2'); m.box(0, 0.0, 0.27, 0.05, 0.04, 0.32, '#e0a43a'); m.box(0, -0.06, 0.24, 0.04, 0.06, 0.2, '#c9783a'); } },
    { anim: 'wing', pos: [-0.09, 0.03, 0.02], side: -1, build: m => { m.box(-0.27, 0, 0, 0.54, 0.025, 0.26, SK('pelican')); m.box(-0.59, 0, -0.02, 0.1, 0.026, 0.2, '#3d3630'); } },
    { anim: 'wing', pos: [0.09, 0.03, 0.02], side: 1, build: m => { m.box(0.27, 0, 0, 0.54, 0.025, 0.26, SK('pelican')); m.box(0.59, 0, -0.02, 0.1, 0.026, 0.2, '#3d3630'); } },
  ] },
  fruit_bat: { scale: 1, yawOffset: 0, amp: 0.5, parts: [
    { anim: 'body', pos: [0, 0, 0], build: m => { m.box(0, -0.05, 0, 0.09, 0.1, 0.18, SK('fruit_bat'), lighten(SK('fruit_bat'), 0.1)); m.box(0, -0.04, 0.06, 0.1, 0.09, 0.07, '#a8703a'); } },
    { anim: 'head', pos: [0, 0.02, 0.11], build: m => { m.box(0, -0.02, 0.03, 0.08, 0.08, 0.09, '#7a5638'); m.box(0, -0.015, 0.09, 0.03, 0.03, 0.04, SK('fruit_bat')); m.pyramid(-0.028, 0.06, 0.02, 0.03, 0.03, 0.05, '#3a2a22'); m.pyramid(0.028, 0.06, 0.02, 0.03, 0.03, 0.05, '#3a2a22'); } },
    { anim: 'wing', pos: [-0.045, 0.02, 0], side: -1, build: m => m.box(-0.2, 0, -0.01, 0.4, 0.012, 0.2, '#3a2a22') },
    { anim: 'wing', pos: [0.045, 0.02, 0], side: 1, build: m => m.box(0.2, 0, -0.01, 0.4, 0.012, 0.2, '#3a2a22') },
  ] },
};

/** Every species has a model. */
export const MODEL_SPECIES = SPECIES_IDS;

/** How many parts each species has. */
export const PART_COUNTS: Record<string, number> = Object.fromEntries(MODEL_SPECIES.map(sp => [sp, speciesSpec(sp).parts.length]));

const geoCache = new Map<string, THREE.BufferGeometry>();
/** Optional replacement part shapes (e.g. from a Blender file), keyed `<species>:<part>`. Empty by default: the sculpted models are used. */
const modelGeo = new Map<string, THREE.BufferGeometry>();
/** Use externally made part shapes where a species has ALL of its parts in `parts`; null goes back to the sculpted shapes. */
export function setAnimalPartModels(parts: Map<string, THREE.BufferGeometry> | null): AnimalId[] {
  modelGeo.clear();
  const used: AnimalId[] = [];
  if (parts) for (const sp of MODEL_SPECIES) {
    const n = speciesSpec(sp).parts.length;
    if (!Array.from({ length: n }, (_, i) => parts.has(`${sp}:${i}`)).every(Boolean)) continue;
    for (let i = 0; i < n; i++) modelGeo.set(`${sp}:${i}`, parts.get(`${sp}:${i}`)!);
    used.push(sp);
  }
  return used;
}
function partGeometry(sp: AnimalId, i: number, lod: 0 | 1 = 0): THREE.BufferGeometry {
  const ext = modelGeo.get(`${sp}:${i}`);
  if (ext) return ext;
  const key = `${sp}:${i}:${lod}`;
  let g = geoCache.get(key);
  if (!g) { g = speciesSpec(sp).parts[i].build({ lod }); geoCache.set(key, g); }
  return g;
}

export interface AnimalModel {
  species: AnimalId;
  /** Placed and rotated (heading, ground tilt) by the layer. */
  root: THREE.Group;
  /** The sculpted model standing in for the parts (WORLD_ANIMALS), once loaded. */
  fig?: FolkFigure | null;
  parts: { mesh: THREE.Mesh; spec: PartSpec; base: THREE.Euler }[];
  spec: Spec;
  /** This model's own skin materials (so each animal can have its own tint and wetness). */
  mats: Map<SkinKind, THREE.MeshStandardMaterial>;
  lod: 0 | 1;
  /** Shadow casting currently on. */
  cast: boolean;
  /** Bump detail on (off on low quality: a texture lookup less per pixel). */
  bump: boolean;
}

/** Mapped skins are multiplied by a grey detail texture (average ~0.6); this brings the colour back up. */
const GAIN = 1.5;

function modelMaterial(mats: Map<SkinKind, THREE.MeshStandardMaterial>, kind: SkinKind): THREE.MeshStandardMaterial {
  let m = mats.get(kind);
  if (!m) { m = createSkinMaterial(kind); m.userData.gain = SKIN_LOOK[kind].map && m.map ? GAIN : 1; m.color.setScalar(m.userData.gain as number); mats.set(kind, m); }
  return m;
}

/** Build one animal model (shared geometry; its own group, meshes and skin materials). */
export function buildAnimalModel(species: AnimalId): AnimalModel {
  const spec = speciesSpec(species);
  const root = new THREE.Group(), rig = new THREE.Group();
  root.rotation.order = 'YXZ';
  root.userData.skipAutoShadow = true;
  root.add(rig);
  const mats = new Map<SkinKind, THREE.MeshStandardMaterial>();
  const parts: AnimalModel['parts'] = spec.parts.map((p, i) => {
    const mesh = new THREE.Mesh(partGeometry(species, i), modelMaterial(mats, p.skin));
    mesh.position.set(...p.pos);
    mesh.rotation.order = 'YXZ';
    mesh.userData.skipAutoShadow = true;
    mesh.receiveShadow = p.skin !== 'eye';
    mesh.frustumCulled = true;
    rig.add(mesh);
    return { mesh, spec: p, base: mesh.rotation.clone() };
  });
  // Rest pose: attached parts (lower legs, hands, claws) sit at their parent's joint offset.
  for (const { mesh, spec: p } of parts) if (p.attach) { const par = parts[p.attach.to].mesh; mesh.position.set(par.position.x + p.attach.offset[0], par.position.y + p.attach.offset[1], par.position.z + p.attach.offset[2]); }
  root.scale.setScalar(spec.scale);
  const model: AnimalModel = { species, root, parts, spec };
  useWorldModel(model);
  return model;
}

/** Swap an animal's code-built parts for its world model, if it has one and it has loaded. */
function useWorldModel(model: AnimalModel): boolean {
  const id = WORLD_ANIMALS[model.species];
  if (!id || model.fig) return false;
  const fig = createFolk(id, Math.random());
  if (!fig) return false;
  for (const p of model.parts) p.mesh.visible = false;
  fig.root.traverse(o => { o.userData.skipAutoShadow = true; });
  model.root.add(fig.root);
  model.fig = fig;
  return true;
}

/** Triangle count of one model at full detail (all its parts; for budgets and tests). */
export function modelTriangles(species: AnimalId): number {
  let n = 0;
  for (let i = 0; i < speciesSpec(species).parts.length; i++) n += partGeometry(species, i).attributes.position.count / 3;
  return n;
}

export interface AnimCtx {
  /** Seconds (any monotonic clock). */
  t: number;
  state: Animal['state'];
  /** Per-animal 0..1 so animals do not move in step. */
  seed: number;
  /** 0 (far) .. 1 (right next to the local player). */
  near: number;
  /** Yaw of the player relative to the animal's heading (rad). */
  look: number;
  /** 0 awake .. 1 fast asleep (head down, curled up); 0 .. 1 how hunched it is against the weather. */
  rest?: number;
  hunch?: number;
  /** Gait phase in cycles, advanced by DISTANCE travelled (no foot sliding). Without it the cycle follows the clock. */
  stride?: number;
  /** 0 .. 1 how much of the gait is applied (eases in and out so a stop never pops). Default: 1 when walking. */
  move?: number;
  /** Ground tilt of the whole animal (rad), already capped. */
  tiltPitch?: number;
  tiltRoll?: number;
}

/** Scale factors for an animal that is asleep (squashed down) or hunched against the weather. Pure. */
export function restScale(rest: number, hunch: number): { y: number; xz: number } {
  const r = clamp(rest, 0, 1), h = clamp(hunch, 0, 1);
  return { y: 1 - 0.42 * r - 0.12 * h, xz: 1 + 0.08 * r + 0.04 * h };
}

/** Move a 0..1 value toward a target at `rate` per second (state transitions never pop). Pure. */
export function approach(cur: number, target: number, dt: number, rate: number): number {
  return cur + (target - cur) * (1 - Math.exp(-rate * Math.max(0, dt)));
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const wingKind = (sp: AnimalId): WingKind => (sp === 'parrot' ? 'bound' : sp === 'fruit_bat' ? 'bat' : 'soar');
const KNEE: Record<string, number> = { quad: 1.05, biped: 0.9, tortoise: 0.25, lizard: 0.5, flyer: 0.9 };
const _q = new THREE.Quaternion(), _v = new THREE.Vector3();

/** Pose the model's limbs for this instant. Pure with respect to the scene: only touches this model's meshes. */
export function animateModel(model: AnimalModel, c: AnimCtx): void {
  const sp = model.species, spec = model.spec, fam = spec.family;
  const rest = c.rest ?? 0, hunch = c.hunch ?? 0;
  const walk = c.state === 'walk', fly = c.state === 'fly';
  const speed = ANIMALS[sp].speed;
  const w = 3 + speed * 5 + (c.near > 0.5 && sp === 'crab' ? 8 : 0);
  const cycles = c.stride ?? (c.t * w + c.seed * 20) / TAU;
  const move = clamp(c.move ?? (walk ? 1 : 0), 0, 1);
  const alert = alertness(c.near) * (1 - rest);
  const scared = c.near > 0.4;
  const duty = DUTY[spec.gait];
  const gait = spec.gait;
  const flies = fam === 'flyer' || fam === 'bat';
  const wing = flies && fly && rest <= 0.5 && hunch <= 0.5 ? wingPose(wingKind(sp), c.t, c.seed, scared) : null;
  const fold = wing ? wing.tuck : sp === 'chicken' && scared && rest < 0.5 ? 0.3 : 1;
  const flap = wing ? wing.flap : sp === 'chicken' && scared && rest < 0.5 ? 0.5 + Math.sin(c.t * 30) * 0.5 : 0;
  const lag = wing ? wing.lag : 0;
  const idleB = c.state === 'idle' && rest < 0.3 ? idleBehaviour(c.t, c.seed, 3) : { which: -1, u: 0 };
  const breathe = Math.sin(c.t * (sp === 'tortoise' ? 0.9 : 2.4) + c.seed * 9) * (fam === 'crab' ? 0.004 : 0.012);
  let minStance = Infinity;
  const spineY = Math.sin(cycles * TAU + 1) * (fam === 'lizard' ? 0.2 : fam === 'quad' ? 0.04 : 0.02) * move;
  for (const { mesh, spec: p, base } of model.parts) {
    mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
    mesh.rotation.copy(base);
    mesh.scale.set(1, 1, 1);
    const side = p.side ?? 1;
    switch (p.anim) {
      case 'leg': {
        if (fam === 'bat') { mesh.rotation.x = fly ? 0.9 : 0; break; }
        if (flies && fly) { mesh.rotation.x = 1.3; break; }
        if (!flies || !fly) {
          const L = p.len ?? spec.legLen;
          const arm = p.tag === 'arm';
          const ls = legCycle(cycles + (p.phase ?? 0) / TAU, spec.amp * (arm ? 0.8 : 1), L, duty);
          const th = ls.theta * move;
          if (fam === 'crab') { mesh.rotation.y = side * th * 0.8; mesh.rotation.z = side * ls.lift * 0.35 * move; if (scared) mesh.rotation.z += side * 0.15; }
          else if (fam === 'lizard') { mesh.rotation.y = side * th; mesh.rotation.z = side * ls.lift * 0.3 * move; }
          else {
            mesh.rotation.x = th;
            if (!arm && ls.stance && move > 0.05) minStance = Math.min(minStance, Math.abs(ls.theta));
          }
          if (arm && sp === 'monkey' && c.state === 'idle' && side > 0 && idleB.which === 0) mesh.rotation.x = -1.5 + Math.sin(c.t * 9) * 0.35; // scratching its head
          if (alert > 0.3 && !walk && !arm) mesh.rotation.x = 0; // freezes
        }
        break;
      }
      case 'shin': {
        if (fam === 'bat') break;
        const L = p.len ?? spec.legLen;
        if (flies && fly) { mesh.rotation.x = 1.0; break; }
        const ls = legCycle(cycles + (p.phase ?? 0) / TAU, spec.amp * (p.tag === 'arm' ? 0.8 : 1), L, duty);
        const k = KNEE[fam] ?? 0.8;
        if (fam === 'crab') mesh.rotation.z = side * ls.lift * 0.55 * move;
        else mesh.rotation.x = ls.lift * k * move + (ls.stance ? 0.06 * move : 0);
        break;
      }
      case 'head': {
        let pitch = 0;
        const idle = c.state === 'idle';
        if (sp === 'chicken') pitch = idle ? Math.max(0, Math.sin(c.t * 3 + c.seed * 9)) * 0.9 : 0;
        else if (sp === 'pig' || sp === 'boar') pitch = idle ? 0.35 + Math.sin(c.t * 2 + c.seed * 5) * 0.12 : 0.12 * Math.sin(cycles * TAU * 2) * move; // rooting / sniffing
        else if (sp === 'goat') pitch = idle ? 0.4 * Math.max(0, Math.sin(c.t * 0.6 + c.seed * 7)) : 0;                                                  // grazing
        else if (sp === 'dog') pitch = idle ? (idleB.which === 0 ? 0.5 * Math.sin(idleB.u * Math.PI) : 0) : 0.06 * Math.sin(cycles * TAU * 2) * move; // sniffs the ground
        else if (sp === 'tortoise') pitch = Math.sin(c.t * 0.5 + c.seed * 3) * 0.12;
        else if (fam === 'flyer' || fam === 'bat') pitch = Math.sin(c.t * 1.3 + c.seed * 6) * 0.1;
        else if (sp === 'flamingo') pitch = idle ? 1.15 * Math.max(0, Math.sin(c.t * 0.7 + c.seed * 9)) : 0.1 * Math.sin(cycles * TAU) * move; // head down, sieving the shallows
        else if (sp === 'iguana') pitch = idle && Math.sin(c.t * 0.9 + c.seed * 11) > 0.2 ? -0.3 * Math.abs(Math.sin(c.t * 7)) : 0;             // head bobs
        else if (sp === 'monkey') pitch = idle ? Math.sin(c.t * 1.4 + c.seed * 5) * 0.12 : 0;
        // Alert: looks up and stands still. Asleep: head down on the chest; hunched: tucked in against the rain.
        mesh.rotation.x = (pitch - alert * 0.32) * (1 - rest) + rest * 1.0 + hunch * 0.45;
        mesh.rotation.y = clamp(c.look, -0.9, 0.9) * c.near * (1 - rest) - spineY * 0.5;
        if (fam === 'biped' && (sp === 'chicken' || sp === 'flamingo')) mesh.position.z += headBob(cycles) * (sp === 'chicken' ? 0.03 : 0.04) * move; // head bob
        if (sp === 'tortoise') mesh.position.z -= alert * 0.07;
        break;
      }
      case 'ear': {
        const flick = idleBehaviour(c.t * 1.7, c.seed + side * 0.31, 1, 3.3);
        const f = flick.which === 0 ? Math.sin(flick.u * Math.PI) : 0;
        mesh.rotation.z = side * (0.25 * f + (sp === 'dog' || sp === 'pig' || sp === 'goat' ? 0 : 0)) - side * rest * 0.2;
        mesh.rotation.x = -alert * 0.4 + 0.15 * (sp === 'dog' && walk ? Math.sin(cycles * TAU * 2) : 0);
        break;
      }
      case 'tail': {
        const idle = c.state === 'idle';
        if (sp === 'iguana') mesh.rotation.y = Math.sin(cycles * TAU + 0.5) * 0.3 * move + Math.sin(c.t * 0.7 + c.seed * 3) * 0.04;
        else {
          const rate = sp === 'dog' && idle ? 11 : 5;
          mesh.rotation.y = Math.sin(c.t * rate + c.seed * 4) * (sp === 'monkey' ? 0.25 : sp === 'dog' ? 0.5 : sp === 'pig' ? 0.2 : 0.35);
          if (sp === 'dog') mesh.rotation.x = -0.35 + alert * 0.4;
          if (fam === 'flyer' && fly) mesh.rotation.x = Math.sin(c.t * 2 + c.seed) * 0.08 + 0.05;
          if (sp === 'chicken') mesh.rotation.x = -0.1 + (walk ? Math.sin(cycles * TAU * 2) * 0.05 : 0) + (idleB.which === 1 ? Math.sin(idleB.u * 18) * 0.12 : 0);
        }
        break;
      }
      case 'wing': {
        mesh.rotation.set(-fold * 0.95, side * (fold * 1.36 + (sp === 'seagull' || sp === 'pelican' ? 0.05 : 0)), side * flap * (1 - fold * 0.85));
        if (rest > 0.5 || hunch > 0.5) mesh.rotation.z = 0;
        break;
      }
      case 'tip': {
        if (p.tag === 'wing') mesh.rotation.set(0, 0, side * lag * (1 - fold) + side * fold * Math.PI * 0.97);
        else if (p.tag === 'claw') {
          const snap = Math.max(0, Math.sin(c.t * 9 + side * 2)) * 0.25 * c.near;
          mesh.rotation.y = -side * snap;
        } else if (p.tag === 'tail1') mesh.rotation.y = Math.sin(cycles * TAU - 0.9) * 0.35 * move + Math.sin(c.t * 0.7 + c.seed * 3 - 0.8) * 0.05;
        else if (p.tag === 'tail2') mesh.rotation.y = Math.sin(cycles * TAU - 1.8) * 0.45 * move + Math.sin(c.t * 0.7 + c.seed * 3 - 1.6) * 0.06;
        break;
      }
      case 'claw': {
        mesh.rotation.x = -c.near * 0.9 + Math.sin(c.t * 7 + side) * 0.12 * c.near + Math.sin(c.t * 1.3 + c.seed * 5 + side) * 0.12 * (1 - c.near);
        mesh.rotation.z = -side * c.near * 0.25;
        if (rest > 0.5) mesh.rotation.x = 0.3;
        break;
      }
      case 'body': {
        mesh.scale.set(1 + breathe * 0.5, 1 + breathe, 1);
        mesh.rotation.y = spineY;
        mesh.rotation.z = Math.sin(cycles * TAU) * 0.02 * move + (fam === 'lizard' ? Math.sin(cycles * TAU) * 0.04 * move : 0);
        if (sp === 'chicken' && scared) mesh.position.y += Math.abs(Math.sin(c.t * 14)) * 0.08;
        break;
      }
      default: break;
    }
  }
  // Forward kinematics: lower legs, hands, claws, ears, eyes and tail segments follow their parents.
  for (const { mesh, spec: p } of model.parts) {
    if (!p.attach) continue;
    const parent = model.parts[p.attach.to].mesh;
    _q.setFromEuler(mesh.rotation);
    _v.set(p.attach.offset[0], p.attach.offset[1], p.attach.offset[2]).applyQuaternion(parent.quaternion);
    mesh.position.copy(parent.position).add(_v);
    mesh.quaternion.copy(parent.quaternion).multiply(_q);
  }
  // Whole-body motion: the hip drops as a stance leg swings away from the vertical; a roosting bat hangs upside down.
  const rig = model.rig;
  let dy = 0, hang = 0;
  if (Number.isFinite(minStance) && fam !== 'crab' && fam !== 'lizard') dy = -spec.legLen * (1 - Math.cos(minStance)) * move;
  if (fam === 'crab') dy = -0.045 * rest;
  if (sp === 'fruit_bat' && rest > 0) { hang = rest; dy = -0.07 * rest; }
  rig.position.set(0, dy, 0);
  rig.rotation.set(Math.PI * hang, 0, 0);
  if (fam === 'quad' && move > 0.1) rig.rotation.z = Math.sin(cycles * TAU) * 0.012 * move;
  // Gulls bank into their wide circle; parrots dip a little as they flit; walkers lie on the slope.
  const root = model.root;
  if (flies && fly) {
    root.rotation.z = sp === 'seagull' ? -0.3 : sp === 'pelican' ? -0.22 : sp === 'fruit_bat' ? -0.1 : 0;
    root.rotation.x = sp === 'parrot' ? Math.sin(c.t * 5 + c.seed * 7) * 0.12 : sp === 'fruit_bat' ? Math.sin(c.t * 9.5 + c.seed * 9) * 0.06 : 0;
  } else {
    root.rotation.z = sp === 'seagull' ? -0.3 : sp === 'pelican' ? -0.22 : (c.tiltRoll ?? 0);
    root.rotation.x = sp === 'parrot' ? Math.sin(c.t * 5 + c.seed * 7) * 0.12 : (c.tiltPitch ?? 0);
    if (flies) { root.rotation.z = 0; root.rotation.x = 0; }
  }
}

// ───────── The layer ─────────

interface Entry {
  id: string;
  model: AnimalModel;
  seed: number;
  from: { x: number; y: number; z: number; h: number };
  to: { x: number; y: number; z: number; h: number };
  state: Animal['state'];
  asleep: boolean; sheltering: boolean;
  /** Smoothed 0..1: how asleep / hunched it looks now, and how visible it is (fades in on arrival, out on leaving). */
  rest: number; hunch: number; fade: number; leaving: boolean;
  /** Gait phase in cycles, advanced by the distance walked; how much gait is applied (eased); the last display position and ground tilt. */
  stride: number; move: number; px: number; pz: number; havePos: boolean; pitch: number; roll: number;
}

const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Species that leave dust, prints and splashes when their feet land. */
const LEAVES_PRINTS = new Set<AnimalId>(['dog', 'pig', 'goat', 'boar', 'tortoise', 'monkey', 'iguana', 'flamingo']);

export interface AnimalUpdate {
  /** Frame clock (seconds) for animation. */
  t: number;
  /** World clock (seconds) from the server snapshots, for the shared positions. */
  worldT: number;
  focus: { x: number; z: number };
  /** The local player's body on foot or in the water, if any (animals react to it). */
  self: { x: number; z: number } | null;
  quality: Quality;
  /** The shared sky: animals sleep, shelter and leave with it (animalAt's atmosphere argument). */
  atmo?: AtmosphereState | null;
}

export class AnimalLayer {
  private readonly group = new THREE.Group();
  private active = new Map<string, Entry>();
  private pool = new Map<AnimalId, AnimalModel[]>();
  private nextSample = -Infinity;
  private sampleAt = 0;
  private lastQuality: Quality = 'medium';
  private lastT = 0;
  private fx: GroundFx | null = null;
  private fxQuality: Quality | null = null;
  private wet = 0;
  private disposed = false;

  constructor(private scene: THREE.Scene) {
    this.group.name = 'island-animals';
    scene.add(this.group);
    // The Blender shapes arrive a moment later (or never): swap them into the models already made.
    void loadAnimalModels().then(parts => { if (parts && !this.disposed) this.useModels(parts); });
    // The big game's sculpted models: animals already out (as code-built stand-ins) change over when the files arrive.
    if (canLoadWorldModels()) void loadWorldModels(Object.values(WORLD_ANIMALS)).then(() => {
      if (this.disposed) return;
      for (const m of [...this.active.values()].map(e => e.model).concat(...this.pool.values())) useWorldModel(m);
    });
  }

  /** Switch to externally made part shapes (null = back to the sculpted ones), also on models already drawn or pooled. */
  useModels(parts: Map<string, THREE.BufferGeometry> | null): AnimalId[] {
    const used = setAnimalPartModels(parts);
    const all = [...this.active.values()].map(e => e.model).concat(...this.pool.values());
    for (const m of all) m.parts.forEach((p, i) => { p.mesh.geometry = partGeometry(m.species, i, m.lod); });
    return used;
  }

  /** How many animals are currently drawn (tests and budgets). */
  get count(): number { return this.active.size; }
  get visibleIds(): string[] { return [...this.active.keys()].sort(); }

  private ensureFx(q: Quality): GroundFx {
    if (!this.fx || this.fxQuality !== q) { this.fx?.dispose(); this.fx = new GroundFx(this.scene, q); this.fxQuality = q; }
    return this.fx;
  }

  update(u: AnimalUpdate): void {
    if (u.quality !== this.lastQuality) {
      this.lastQuality = u.quality; this.nextSample = -Infinity;
      for (const m of [...this.active.values()].map(e => e.model).concat(...this.pool.values())) setModelBump(m, u.quality !== 'low');
    }
    if (u.t >= this.nextSample) {
      this.nextSample = u.t + SAMPLE_DT;
      this.sampleAt = u.t;
      this.sample(u);
    }
    const alpha = clamp((u.t - this.sampleAt) / SAMPLE_DT, 0, 1);
    const dt = this.lastT ? Math.min(0.2, Math.max(0, u.t - this.lastT)) : 0;
    this.lastT = u.t;
    this.wet = approach(this.wet, clamp(((u.atmo?.rain ?? 0) - 0.1) * 1.6, 0, 1), dt, 0.3);
    for (const [id, e] of this.active) {
      e.rest = approach(e.rest, e.asleep ? 1 : 0, dt, 2.2);
      e.hunch = approach(e.hunch, e.sheltering ? 1 : 0, dt, 2.2);
      e.fade = clamp(e.fade + (e.leaving ? -dt / 0.7 : dt / 0.9), 0, 1);
      if (e.leaving && e.fade <= 0) { this.release(e); this.active.delete(id); removeSolid(id); }
    }
    const fx = this.active.size ? this.ensureFx(u.quality) : this.fx;
    for (const [id, e] of this.active) {
      const f = e.from, to = e.to;
      const m = e.model, root = m.root, spec = m.spec;
      let x = f.x + (to.x - f.x) * alpha, y = f.y + (to.y - f.y) * alpha, z = f.z + (to.z - f.z) * alpha;
      // Solid: a walking animal steps out of the player's way and the others', and blocks the player (animal-solids.ts).
      if (spec.family !== 'flyer' && spec.family !== 'bat' && e.state !== 'fly' && e.fade > 0.5) {
        const rad = clamp(Math.max(spec.halfLen, spec.halfWid) * spec.scale * 0.8, 0.15, 1.2);
        const q = sidestep(id, x, z, rad); x = q.x; z = q.z;
        publishSolid(id, x, z, rad);
      } else removeSolid(id);
      const h = f.h + wrapPi(to.h - f.h) * alpha;
      // Gait phase follows the DISTANCE actually covered on screen, so a planted foot never slides.
      const moved = e.havePos ? Math.hypot(x - e.px, z - e.pz) : 0;
      const prevStride = e.stride;
      if (spec.gait !== 'none' && e.state === 'walk') e.stride = advanceStride(e.stride, moved, strideLength(spec.legLen, spec.amp, DUTY[spec.gait]));
      e.px = x; e.pz = z; e.havePos = true;
      e.move = approach(e.move, e.state === 'walk' && !e.asleep && !e.sheltering ? 1 : 0, dt, 7);
      root.position.set(x, y, z);
      const yaw = h + spec.yawOffset;
      root.rotation.y = yaw;
      const rs = restScale(e.rest, e.hunch), fe = e.fade * e.fade * (3 - 2 * e.fade), sc = spec.scale;
      root.scale.set(sc * rs.xz * Math.max(0.001, fe), sc * rs.y * Math.max(0.001, fe), sc * rs.xz * Math.max(0.001, fe));
      const dFocus2 = (x - u.focus.x) ** 2 + (z - u.focus.z) ** 2;
      let near = 0, look = 0;
      if (u.self) {
        const dx = u.self.x - x, dz = u.self.z - z, d = Math.hypot(dx, dz);
        if (d < SHY_RANGE) { near = 1 - d / SHY_RANGE; look = wrapPi(Math.atan2(dx, dz) - h); }
      }
      // Far animals keep their pose (cheap): only those within ~70 m animate their limbs.
      if (e.model.fig) {
        // A sculpted model: its own clips (or a sway for the ones without a skeleton). Curious when you come close.
        const still = e.asleep || e.sheltering || e.state === 'idle';
        e.model.fig.setAct(near > 0.3 && !e.asleep && HOSTILE.has(e.model.species) ? 'attack' : still ? (near > 0.25 && !e.asleep ? 'look' : 'idle') : 'walk');
        if ((x - u.focus.x) ** 2 + (z - u.focus.z) ** 2 < 90 * 90) e.model.fig.update(e.asleep ? dt * 0.3 : dt, u.t);
      } else if ((x - u.focus.x) ** 2 + (z - u.focus.z) ** 2 < 70 * 70) animateModel(e.model, { t: u.t, state: e.asleep || e.sheltering ? 'idle' : e.state, seed: e.seed, near: e.asleep ? 0 : near, look, rest: e.rest, hunch: e.hunch });
    }
  }

  private sample(u: AnimalUpdate): void {
    const near = animalsNear(u.focus.x, u.focus.z, u.worldT, ANIMAL_RADIUS, u.atmo ?? undefined);
    const show = selectVisible(near, u.focus.x, u.focus.z, u.quality);
    const keep = new Set<string>();
    let created = 0;
    for (const a of show) {
      keep.add(a.id);
      let e = this.active.get(a.id);
      if (!e) {
        if (created >= 8) continue; // spread model creation over a few frames
        const model = this.take(a.species);
        created++;
        const seed = hashStr(a.id);
        tintModel(model, seed);
        setModelBump(model, u.quality !== 'low');
        for (const mat of model.mats.values()) { mat.userData.wet = this.wet; applyWetness(mat, this.wet); }
        e = { id: a.id, model, seed, from: { x: a.x, y: a.y, z: a.z, h: a.heading }, to: { x: a.x, y: a.y, z: a.z, h: a.heading }, state: a.state, asleep: !!a.asleep, sheltering: !!a.sheltering, rest: a.asleep ? 1 : 0, hunch: a.sheltering ? 1 : 0, fade: 0, leaving: false, stride: seed, move: 0, px: a.x, pz: a.z, havePos: false, pitch: 0, roll: 0 };
        model.root.visible = true;
        this.group.add(model.root);
        this.active.set(a.id, e);
      } else {
        e.from = { ...e.to };
        e.to = { x: a.x, y: a.y, z: a.z, h: a.heading };
        // A jump bigger than a stride means a new sample region (teleport / wrap): do not slide across the island.
        if (Math.hypot(e.to.x - e.from.x, e.to.z - e.from.z) > 6) { e.from = { ...e.to }; e.havePos = false; }
        e.state = a.state;
        e.asleep = !!a.asleep; e.sheltering = !!a.sheltering; e.leaving = false;
      }
    }
    // Animals that vanish (a gull leaving at dusk, anything out of range) fade out instead of popping.
    for (const e of this.active.values()) if (!keep.has(e.id)) e.leaving = true;
  }

  private take(sp: AnimalId): AnimalModel {
    const list = this.pool.get(sp);
    return list?.pop() ?? buildAnimalModel(sp);
  }

  private release(e: Entry): void {
    e.model.root.visible = false;
    setCast(e.model, false);
    this.group.remove(e.model.root);
    const list = this.pool.get(e.model.species) ?? [];
    list.push(e.model);
    this.pool.set(e.model.species, list);
  }

  dispose(): void {
    this.disposed = true;
    this.scene.remove(this.group);
    for (const [id, e] of this.active) { disposeAnimalModel(e.model); removeSolid(id); }
    for (const list of this.pool.values()) for (const m of list) disposeAnimalModel(m);
    this.active.clear();
    this.pool.clear();
    this.fx?.dispose(); this.fx = null;
    for (const g of geoCache.values()) g.dispose();
    geoCache.clear();
    disposeSkinTextures();
  }
}
