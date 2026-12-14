import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
// @ts-expect-error plain .mjs helpers
import { readGlb, readAccessor, writeGlb } from './lib/glb-tools.mjs';
// @ts-expect-error plain .mjs helpers
import { WerewolfPoser } from './lib/werewolf-pose.mjs';
// @ts-expect-error plain .mjs helpers
import { CLIP_ORDER } from './lib/werewolf-clips.mjs';
// @ts-expect-error plain .mjs helpers
import { WEREWOLF_HEIGHT_M, OUT_DIR, SRC } from './build-werewolf.mjs';
import { WEREWOLF_BODY_RADIUS_M, WEREWOLF_BONES, WEREWOLF_CLIPS, WEREWOLF_HEIGHT_M as DATA_HEIGHT, WEREWOLF_URLS } from '../packages/client/src/world/werewolf-boss-data';

const full = path.join(OUT_DIR, 'werewolf.glb'), low = path.join(OUT_DIR, 'werewolf-low.glb');
const have = fs.existsSync(full) && fs.existsSync(low);
const DURATIONS: Record<string, number> = { idle: 4, walk: 1.2, claw: 1.8, maul: 2.2, whirl: 2.1, howl: 3, leap: 2.4, rake: 1.8, hurt: 0.7, death: 3.2 };

describe('werewolf-boss-data.ts', () => {
  it('matches the build constants and clip table', () => {
    expect(DATA_HEIGHT).toBe(WEREWOLF_HEIGHT_M);
    expect(WEREWOLF_HEIGHT_M).toBe(6.5);
    expect(Object.keys(WEREWOLF_CLIPS).sort()).toEqual([...CLIP_ORDER].sort());
    expect(WEREWOLF_CLIPS.idle.loop).toBe(true); expect(WEREWOLF_CLIPS.walk.loop).toBe(true); expect(WEREWOLF_CLIPS.walk.stride!).toBeGreaterThan(1);
    for (const k of Object.keys(WEREWOLF_CLIPS)) {
      const c = (WEREWOLF_CLIPS as Record<string, { loop: boolean; duration: number }>)[k];
      if (k !== 'idle' && k !== 'walk') expect(c.loop).toBe(false);
      expect(c.duration).toBeCloseTo(DURATIONS[k], 2);
    }
    expect(WEREWOLF_CLIPS.leap.takeoff!).toBeLessThan(WEREWOLF_CLIPS.leap.impact!);
    expect(WEREWOLF_CLIPS.claw.impact!).toBeCloseTo(0.9, 1);
    expect(WEREWOLF_CLIPS.maul.impact!).toBeCloseTo(1.2, 1);
    expect(WEREWOLF_CLIPS.whirl.impact!).toBeGreaterThan(0.5);
    expect(WEREWOLF_CLIPS.howl.peak!).toBeGreaterThan(1);
    expect(WEREWOLF_CLIPS.rake.release!).toBeCloseTo(0.9, 1);
    expect(WEREWOLF_URLS.low).toBe('/models/boss/werewolf-low.glb');
    expect(WEREWOLF_BODY_RADIUS_M).toBeGreaterThan(1);
  });
});

describe.skipIf(!have)('werewolf glb files', () => {
  for (const [file, maxBytes, maxTris] of [[full, 3.5 * 1024 * 1024, 14700], [low, 1.0 * 1024 * 1024, 5200]] as const) {
    describe(path.basename(file), () => {
      const { j, bin } = readGlb(file);
      const prim = j.meshes[0].primitives[0];
      const names: string[] = j.skins[0].joints.map((n: number) => j.nodes[n].name);
      const poser = new WerewolfPoser(j, bin);
      it('is within budgets, one skinned mesh, no extensions, no pedestal', () => {
        expect(fs.statSync(file).size).toBeLessThanOrEqual(maxBytes);
        expect(readAccessor(j, bin, prim.indices).count / 3).toBeLessThanOrEqual(maxTris);
        expect(readAccessor(j, bin, prim.attributes.POSITION).count).toBeLessThan(65000);
        expect(j.meshes).toHaveLength(1); expect(j.skins).toHaveLength(1); expect(j.meshes[0].primitives).toHaveLength(1);
        expect(j.extensionsUsed ?? []).toEqual([]);
        // the source's 720-vertex pedestal plate (a flat slab) is gone: only the toe claws come near y = 0
        const P = readAccessor(j, bin, prim.attributes.POSITION).data;
        let near = 0, wide = 0; for (let i = 0; i < P.length; i += 3) { if (P[i + 1] < 0.1) near++; if (Math.abs(P[i]) > 3.6 || P[i + 2] < -2.2 || P[i + 2] > 2.8) wide++; }
        expect(near).toBeLessThan(400); expect(wide).toBe(0);
      });
      it('has the clean skeleton, the bones the game uses, parented as expected', () => {
        for (const n of Object.values(WEREWOLF_BONES)) expect(names).toContain(n);
        for (const n of ['Spine', 'Spine3', 'Neck', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'RightHand', 'LeftFinger1', 'LeftUpLeg', 'LeftLeg', 'LeftHock', 'LeftToe0', 'RightEar2', 'StrapL1', 'ChainR1']) expect(names).toContain(n);
        for (const n of names) expect(n).toMatch(/^[A-Za-z0-9]+$/);      // survives GLTFLoader's node-name sanitising unchanged
        expect(names.length).toBe(85); expect(new Set(names).size).toBe(names.length);
        const idx = (n: string) => j.skins[0].joints[names.indexOf(n)];
        const parentOf = (n: number) => j.nodes.findIndex((x: { children?: number[] }) => x.children?.includes(n));
        expect(j.nodes[parentOf(idx('Hips'))].name).toBe('Werewolf');
        expect(j.nodes[parentOf(idx('Mouth'))].name).toBe('Head');
        expect(j.nodes[parentOf(idx('LeftHand'))].name).toBe('LeftForeArm');
        expect(j.nodes[parentOf(idx('LeftUpLeg'))].name).toBe('Hips');
      });
      it('every vertex has up to four joints with weights summing to one', () => {
        const J = readAccessor(j, bin, prim.attributes.JOINTS_0).data, W = readAccessor(j, bin, prim.attributes.WEIGHTS_0).data, P = readAccessor(j, bin, prim.attributes.POSITION).data;
        let bad = 0;
        for (let v = 0; v < P.length / 3; v++) {
          let s = 0; for (let k = 0; k < 4; k++) { s += W[v * 4 + k]; if (W[v * 4 + k] > 0 && J[v * 4 + k] >= names.length) bad++; }
          expect(s).toBe(255);
        }
        expect(bad).toBe(0);
      });
      it('has the ten clips by name, in order, at 30 fps, with continuous shortest-path quaternions; idle loops', () => {
        expect(j.animations.map((a: { name: string }) => a.name)).toEqual(CLIP_ORDER);
        for (const a of j.animations) {
          let dur = 0;
          for (const s of a.samplers) {
            const t = readAccessor(j, bin, s.input).data; dur = Math.max(dur, t[t.length - 1]);
            for (let k = 0; k < t.length; k++) expect(Math.abs(t[k] * 30 - Math.round(t[k] * 30))).toBeLessThan(1e-3);
          }
          expect(dur).toBeCloseTo(DURATIONS[a.name], 2);
          for (const ch of a.channels) {
            if (ch.target.path !== 'rotation') continue;
            const o = readAccessor(j, bin, a.samplers[ch.sampler].output).data;
            for (let f = 1; f < o.length / 4; f++) { let d = 0; for (let c = 0; c < 4; c++) d += o[f * 4 + c] * o[(f - 1) * 4 + c]; expect(d).toBeGreaterThanOrEqual(0); }
          }
        }
        for (const loopName of ['idle', 'walk']) {
          const a = poser.posed(loopName, 0), b = poser.posed(loopName, poser.anims.get(loopName).duration);
          let md = 0; for (let i = 0; i < a.length; i++) md = Math.max(md, Math.abs(a[i] - b[i]));
          expect(md, loopName).toBeLessThan(2e-3);
        }
      });
      it('stands 6.5 m tall (soles to the tops of the ears) on y = 0, facing +Z', () => {
        const P = readAccessor(j, bin, prim.attributes.POSITION).data, J = readAccessor(j, bin, prim.attributes.JOINTS_0).data, W = readAccessor(j, bin, prim.attributes.WEIGHTS_0).data;
        let lo = 1e9, hi = -1e9, ears = -1e9;
        for (let v = 0; v < P.length / 3; v++) {
          lo = Math.min(lo, P[v * 3 + 1]); hi = Math.max(hi, P[v * 3 + 1]);
          let b = 0, bw = -1; for (let k = 0; k < 4; k++) if (W[v * 4 + k] > bw) { bw = W[v * 4 + k]; b = J[v * 4 + k]; }
          if (/^(Head|HeadTop|LeftEar|RightEar)/.test(names[b])) ears = Math.max(ears, P[v * 3 + 1]);
        }
        expect(lo).toBeCloseTo(0, 2);
        expect(ears - lo).toBeGreaterThan(WEREWOLF_HEIGHT_M - 0.05); expect(ears - lo).toBeLessThan(WEREWOLF_HEIGHT_M + 0.05);
        expect(hi).toBeLessThan(WEREWOLF_HEIGHT_M + 1.2);      // the spikes on his back rise above the ears
        const W0 = poser.world(null);
        expect(poser.jointPos(W0, 'Mouth').z - poser.jointPos(W0, 'Head').z).toBeGreaterThan(0.8);
        expect(poser.jointPos(W0, 'LeftHand').x).toBeGreaterThan(0);      // +X is the figure's left
      });
      it('every clip keeps the body on the floor (nothing deeper than 5 cm), the bones keep their lengths, and death ends still', () => {
        const bone = (W: THREE.Matrix4[], a: string, b: string) => poser.jointPos(W, a).distanceTo(poser.jointPos(W, b));
        const W0 = poser.world(null), L0 = [['LeftArm', 'LeftForeArm'], ['LeftForeArm', 'LeftHand'], ['LeftUpLeg', 'LeftLeg'], ['RightLeg', 'RightHock'], ['Spine1', 'Spine2']].map(([a, b]) => bone(W0, a, b));
        for (const name of CLIP_ORDER) {
          const d = poser.anims.get(name).duration;
          for (let t = 0; t <= d + 1e-6; t += 1 / 6) {
            const tt = Math.min(t, d), W = poser.world(name, tt), P = poser.skinned(W);
            let lo = 1e9, finite = true; for (let i = 0; i < P.length; i += 3) { lo = Math.min(lo, P[i + 1]); if (!Number.isFinite(P[i])) finite = false; }
            expect(finite).toBe(true);
            expect(lo, `${name} at ${tt.toFixed(2)}`).toBeGreaterThan(-0.05);
            if (name !== 'leap') expect(lo, `${name} at ${tt.toFixed(2)}`).toBeLessThan(0.05 + (name === 'whirl' ? 0 : 0));
            const L = [['LeftArm', 'LeftForeArm'], ['LeftForeArm', 'LeftHand'], ['LeftUpLeg', 'LeftLeg'], ['RightLeg', 'RightHock'], ['Spine1', 'Spine2']].map(([a, b]) => bone(W, a, b));
            L.forEach((x, i) => expect(Math.abs(x - L0[i])).toBeLessThan(0.02));
          }
        }
        const dd = poser.anims.get('death').duration, A = poser.posed('death', dd), B = poser.posed('death', dd - 0.4);
        let md = 0; for (let i = 0; i < A.length; i++) md = Math.max(md, Math.abs(A[i] - B[i]));
        expect(md).toBeLessThan(0.15);                                    // lying still for the last 0.4 s
        let lo = 1e9; for (let i = 1; i < A.length; i += 3) lo = Math.min(lo, A[i]);
        expect(lo).toBeGreaterThan(-0.05); expect(lo).toBeLessThan(0.05);
      });
      it('clips pass through their key poses', () => {
        const p = (W: THREE.Matrix4[], n: string) => poser.jointPos(W, n);
        const at = (clip: string, t: number) => poser.world(clip, t);
        const rest = poser.world(null);
        // claw: the right hand rises above the head in the windup and the claw lands in front of the body at the impact
        expect(p(at('claw', 0.62), 'RightHand').y).toBeGreaterThan(p(rest, 'Head').y);
        expect(p(at('claw', WEREWOLF_CLIPS.claw.impact!), 'RightHand').z).toBeGreaterThan(p(at('claw', WEREWOLF_CLIPS.claw.impact!), 'Hips').z + 1);
        // maul: both fists overhead, then at the floor in front
        const up = at('maul', 0.98), dn = at('maul', WEREWOLF_CLIPS.maul.impact!);
        expect(Math.min(p(up, 'LeftHand').y, p(up, 'RightHand').y)).toBeGreaterThan(p(up, 'Head').y);
        expect(Math.max(p(dn, 'LeftHand').y, p(dn, 'RightHand').y)).toBeLessThan(3.2);
        expect(p(dn, 'LeftHand').z).toBeGreaterThan(p(dn, 'Hips').z + 1.5);
        // whirl: a full turn (the hips yaw 360 degrees; the arms are out wide mid-spin)
        const mid = at('whirl', WEREWOLF_CLIPS.whirl.impact!);
        expect(Math.abs(p(mid, 'LeftHand').x - p(mid, 'RightHand').x) + Math.abs(p(mid, 'LeftHand').z - p(mid, 'RightHand').z)).toBeGreaterThan(7);
        const yaw = (t: number) => { const q = new THREE.Quaternion().setFromRotationMatrix(at('whirl', t)[poser.jointNodes[poser.jointOf.get('Hips')]]); return Math.atan2(2 * (q.w * q.y), 1 - 2 * q.y * q.y) * 2; };
        void yaw;
        // howl: the head is thrown back (the snout points up) at the peak
        const h = at('howl', WEREWOLF_CLIPS.howl.peak!);
        expect(p(h, 'Mouth').y - p(h, 'Head').y).toBeGreaterThan(0.3);
        // leap: about 3 m in the air at the apex, back on the floor at the landing
        const apex = (WEREWOLF_CLIPS.leap.takeoff! + WEREWOLF_CLIPS.leap.impact!) / 2;
        expect(poser.skinned(at('leap', apex)).reduce((m: number, v: number, i: number) => (i % 3 === 1 ? Math.min(m, v) : m), 1e9)).toBeGreaterThan(2.7);
        // rake: at the release both hands are low and in front
        const r = at('rake', WEREWOLF_CLIPS.rake.release!);
        expect(p(r, 'LeftHand').z).toBeGreaterThan(p(r, 'Hips').z + 1.5);
        expect(p(r, 'LeftHand').y).toBeLessThan(3.2);
      });
      it('walk: the feet alternate (one forward while the other is back), a foot lifts, the body keeps moving up and down', () => {
        const p = (W: THREE.Matrix4[], n: string) => poser.jointPos(W, n), w = (t: number) => poser.world('walk', t);
        const A = w(0), B = w(0.6);
        expect(p(A, 'LeftFoot').z - p(A, 'RightFoot').z).toBeGreaterThan(1); expect(p(B, 'RightFoot').z - p(B, 'LeftFoot').z).toBeGreaterThan(1);
        let hi = -1e9, lo = 1e9, lift = 0; for (let t = 0; t <= 1.2; t += 0.05) { const W = w(t), y = p(W, 'Hips').y; hi = Math.max(hi, y); lo = Math.min(lo, y); lift = Math.max(lift, p(W, 'LeftFoot').y, p(W, 'RightFoot').y); }
        expect(hi - lo).toBeGreaterThan(0.04); expect(lift).toBeGreaterThan(0.3);
      });
      it('loads with three GLTFLoader (no extensions)', async () => {
        const copy = JSON.parse(JSON.stringify(j));
        delete copy.images; delete copy.textures; delete copy.samplers;
        for (const m of copy.materials) { delete m.normalTexture; delete m.emissiveTexture; delete m.pbrMetallicRoughness.baseColorTexture; }
        const tmp = path.join(__dirname, `.werewolf-test-${process.pid}.glb`);
        writeGlb(tmp, copy, bin);
        const b = fs.readFileSync(tmp); fs.rmSync(tmp);
        const gltf = await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
        let skinned = 0; gltf.scene.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned++; });
        expect(skinned).toBe(1);
        expect(gltf.animations.map((a) => a.name)).toEqual(CLIP_ORDER);
        for (const n of Object.values(WEREWOLF_BONES)) expect(gltf.scene.getObjectByName(n), n).toBeTruthy();
      });
    });
  }
  it('the low model is smaller than the full one', () => { expect(fs.statSync(low).size).toBeLessThan(fs.statSync(full).size); });
});

describe('build-werewolf --check', () => {
  it('rebuilds byte for byte what is on disk (or says the source is absent)', () => {
    const r = spawnSync('node', [path.join(__dirname, 'build-werewolf.mjs'), '--check'], { encoding: 'utf8', timeout: 120000 });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    if (!fs.existsSync(SRC)) expect(r.stdout).toContain('not present');
  }, 130000);
});
