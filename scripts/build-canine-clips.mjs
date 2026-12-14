#!/usr/bin/env node
// Gives the German Shepherd (dog.glb) the Siberian tiger's motion: the tiger's five clips (idle, walk, trot, gallop, roar) are retargeted
// onto the shepherd's skeleton (scripts/lib/retarget.mjs) and stored in dog.glb, so the dog is played like the tiger: a clip chosen by
// ground speed, timed so the paws do not slide. Also prints the measured natural speed of every clip (m/s) for canine-data.ts.
// The tiger never sits, so the dog's SIT and SCRATCH clips are authored (scripts/lib/dog-sit.mjs) and baked into the same file.
// Usage: node scripts/build-canine-clips.mjs [--check-tiger]
import path from 'node:path';
import * as THREE from 'three';
import { BinBuilder, compact, readGlb, writeGlb } from './lib/glb-tools.mjs';
import { attachClips, naturalSpeed, retarget } from './lib/retarget.mjs';
import { bakePose, makeSolver } from './lib/pose-bake.mjs';
import { SCRATCH_HEAD, SIT, ease, headExtra, legName, mix, mixArr, scratchAngles, sitPose } from './lib/dog-sit.mjs';

const root = new URL('..', import.meta.url).pathname, M = path.join(root, 'packages/client/public/models/animals');
const tiger = readGlb(path.join(M, 'siberian_tiger.glb'));
const dog = readGlb(path.join(M, 'dog.glb'));
const name = (j, n) => j.nodes.findIndex(x => x.name === n);

// the tiger's frame (+Z forward, +X left) -> the shepherd's (+X forward, -Z left): a quarter turn about Y
const F = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0)));

const MAP = {
  'spine.004_45': 'DEF-pelvis',
  'spine.003_5': 'DEF-tail.02', 'spine.002_4': 'DEF-tail.04', 'spine.001_3': 'DEF-tail.06', 'spine_2': 'DEF-tail.08',
  'spine.005_34': 'DEF-spine.02', 'spine.006_33': 'DEF-spine.03', 'spine.007_32': 'DEF-spine.04', 'spine.008_31': 'DEF-spine.05',
  'spine.009_18': 'DEF-neck.01', 'spine.010_17': 'DEF-neck.02', 'Head_16': 'DEF-head', 'Jaw_11': 'DEF-jaw',
  'Ear_L_9': 'DEF-ear.01.L', 'Ear_R_7': 'DEF-ear.01.R', 'EarTip_L.001_8': 'DEF-ear.02.L', 'EarTip_R.001_6': 'DEF-ear.02.R',
  'shoulder.L_23': 'DEF-scapula.L', 'front_thigh.L_22': 'DEF-upper_arm.L', 'front_shin.L_21': 'DEF-forearm.L', 'front_foot.L_20': 'DEF-hand.L', 'front_toe.L_19': 'DEF-digit_3.01.L',
  'shoulder.R_28': 'DEF-scapula.R', 'front_thigh.R_27': 'DEF-upper_arm.R', 'front_shin.R_26': 'DEF-forearm.R', 'front_foot.R_25': 'DEF-hand.R', 'front_toe.R_24': 'DEF-digit_3.01.R',
  'thigh.L_40': 'DEF-thigh.L', 'shin.L_39': 'DEF-shin.L', 'foot.L_38': 'DEF-foot.L', 'toe.L_37': 'DEF-toe_3.01.L',
  'thigh.R_44': 'DEF-thigh.R', 'shin.R_43': 'DEF-shin.R', 'foot.R_42': 'DEF-foot.R', 'toe.R_41': 'DEF-toe_3.01.R',
};
// body heights: tiger pelvis 0.83 m, shepherd hips 3.177 mesh units
const hips = { target: 'spine.004_45', tiger: 'DEF-pelvis', scale: 3.177 / 0.83 };

if (process.argv.includes('--check-tiger')) {
  const feet = ['DEF-hand.L', 'DEF-hand.R', 'DEF-foot.L', 'DEF-foot.R'].map(n => name(tiger.j, n));
  for (const c of ['02_Walk', '03_Trot', '04_Gallop']) console.log('tiger', c, naturalSpeed(tiger.j, tiger.bin, c, feet, new THREE.Vector3(0, 0, 1), 1).toFixed(2), 'm/s');
}

const clips = retarget(tiger, dog, MAP, { F, hips, scaleRot: { Jaw_11: 0.75 } });

// ───────── sit and scratch (authored) ─────────
const solver = makeSolver(dog.j, 'spine.004_45');
const scale = (o, u) => ({ hip: o.hip * u, back: o.back.map(v => v * u), neck: o.neck.map(v => v * u), head: o.head * u, thigh: o.thigh * u, shin: o.shin * u, foot: o.foot * u, tail: o.tail.map(v => v * u) });
const SIT_SECONDS = 1.6, SCRATCH_SECONDS = 2.6;
/** Sit down over 0.9 s and hold, breathing. The clip is played once, held, and played backwards to stand up. */
const sitAt = (t) => {
  const u = ease(0, 0.9, t), breathe = ease(0.9, 1.1, t) * Math.sin((t - 0.9) * 5);
  return sitPose(solver, scale(SIT, u), { 'spine.009_18': { z: SIT.neck[0] * u + breathe * 1.2 }, Head_16: { z: SIT.head * u - breathe * 1.5 } });
};
const A = scratchAngles(solver);
console.log('scratch reach: leg angles', JSON.stringify({ thigh: A.th, shin: A.sh, foot: A.ft }), 'miss', A.e.toFixed(2), 'units');
/** From sitting: the head dips and turns left, the left hind paw comes up to the flank and scratches (6 strokes a second), then back to sitting. */
const scratchAt = (t) => {
  const w = ease(0, 0.4, t) * (1 - ease(2.2, 2.6, t)), osc = w * Math.sin(2 * Math.PI * 6 * (t - 0.4));
  const over = { ...SIT, neck: mixArr(SIT.neck, SCRATCH_HEAD.neck, w), head: mix(SIT.head, SCRATCH_HEAD.head, w), back: mixArr(SIT.back, SCRATCH_HEAD.back, w), thigh: mix(SIT.thigh, A.th, w) };
  const extra = { [legName.shin('L')]: { z: mix(SIT.shin, A.sh, w) + osc * 9 }, [legName.foot('L')]: { z: mix(SIT.foot, A.ft, w) + osc * 26 } };
  for (const [k, v] of Object.entries(headExtra)) extra[k] = { x: (v.x ?? 0) * w, y: (v.y ?? 0) * w };
  extra['spine.009_18'] = { ...extra['spine.009_18'], z: over.neck[0] }; extra['spine.010_17'] = { ...extra['spine.010_17'], z: over.neck[1] }; extra.Head_16 = { ...extra.Head_16, z: over.head - osc * 2 };
  return sitPose(solver, over, extra);
};
clips.push({ outName: 'sit', duration: SIT_SECONDS, tracks: bakePose(solver, sitAt, SIT_SECONDS, 30) });
clips.push({ outName: 'scratch', duration: SCRATCH_SECONDS, tracks: bakePose(solver, scratchAt, SCRATCH_SECONDS, 30) });
const b = new BinBuilder(dog.j, dog.bin);
attachClips(dog.j, b, clips);
writeGlb(path.join(M, 'dog.glb'), dog.j, compact(dog.j, b.finish()));
const again = readGlb(path.join(M, 'dog.glb'));
const feet = ['front_toe.L_19', 'front_toe.R_24', 'toe.L_37', 'toe.R_41'].map(n => name(again.j, n));
const fwd = new THREE.Vector3(1, 0, 0);
const res = {};
for (const c of ['walk', 'trot', 'gallop']) res[c] = naturalSpeed(again.j, again.bin, c, feet, fwd, 0.2);
console.log('dog natural speeds (m/s at timeScale 1):', JSON.stringify(res), 'durations', clips.map(c => c.outName + ':' + c.duration.toFixed(3)).join(' '));
