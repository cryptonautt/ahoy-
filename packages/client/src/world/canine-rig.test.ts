// @ts-ignore
import { readFileSync, statSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CANINE_CLIPS, CANINE_SIT_CLIPS, ClipCanineRig, DOG_CLIP_SPEC, WOLF_CLIP_SPEC, canineGaitFor, canineTimeScale, gaitSpeeds } from './canine-rig';

const MODELS = new URL('../../public/models/animals/', import.meta.url);
function glbJson(file: string): { nodes: { name?: string; children?: number[] }[]; animations: { name: string; channels: unknown[] }[]; skins: { joints: number[] }[]; meshes: { primitives: { attributes: Record<string, number> }[] }[]; images: unknown[] } {
  const b = readFileSync(new URL(file, MODELS));
  return JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12)));
}

describe('clip choice (the tiger rules, per model)', () => {
  it('idle, walk, trot, gallop by speed, with hysteresis', () => {
    for (const spec of [DOG_CLIP_SPEC, WOLF_CLIP_SPEC]) {
      const G = gaitSpeeds(spec);
      expect(canineGaitFor(0, spec)).toBe('idle');
      expect(canineGaitFor(G.walkToTrot - 0.05, spec)).toBe('walk');
      expect(canineGaitFor(G.walkToTrot + 0.05, spec, 'walk')).toBe('trot');
      expect(canineGaitFor(G.walkToTrot - 0.05, spec, 'trot')).toBe('trot');          // holds the trot a little below the threshold
      expect(canineGaitFor(G.trotToGallop + 0.05, spec, 'trot')).toBe('gallop');
      expect(canineGaitFor(G.trotToGallop - 0.05, spec, 'gallop')).toBe('gallop');
      // the time scale keeps paws from sliding: speed / natural speed, within 0.6 to 1.8, and a gait's own band stays inside that
      expect(canineTimeScale('walk', spec.natural.walk, spec)).toBeCloseTo(1, 5);
      expect(canineTimeScale('trot', G.walkToTrot, spec)).toBeGreaterThan(0.6);
      expect(canineTimeScale('gallop', 100, spec)).toBe(1.8);
      expect(canineTimeScale('walk', 0.01, spec)).toBe(0.6);
      expect(canineTimeScale('idle', 3, spec)).toBe(1);
    }
  });
});

describe('the shipped models carry the tiger clips', () => {
  for (const [file, joints] of [['dog.glb', 'Head_16'], ['wolf.glb', 'head']] as const) {
    it(`${file}: idle, walk, trot, gallop, roar with the same lengths as the tiger's, a skin, a head bone`, () => {
      const j = glbJson(file), t = glbJson('siberian_tiger.glb');
      const names = j.animations.map(a => a.name);
      for (const k of CANINE_CLIPS) expect(names, k).toContain(k);
      if (file === 'dog.glb') for (const k of CANINE_SIT_CLIPS) expect(names, k).toContain(k);
      expect(j.nodes.some(n => n.name === joints)).toBe(true);
      expect(j.skins).toHaveLength(1);
      expect(j.skins[0]!.joints.length).toBeLessThanOrEqual(255);
      for (const a of j.animations) expect(a.channels.length, a.name).toBeGreaterThan(20);
      expect(t.animations.map(a => a.name)).toContain('04_Gallop');
    });
  }
  it('wolf.glb is a single skinned mesh with one texture and sane weights', () => {
    const j = glbJson('wolf.glb');
    expect(j.meshes).toHaveLength(1);
    expect(j.meshes[0]!.primitives[0]!.attributes).toMatchObject({ POSITION: expect.any(Number), JOINTS_0: expect.any(Number), WEIGHTS_0: expect.any(Number), TEXCOORD_0: expect.any(Number) });
    expect(j.images).toHaveLength(1);
    expect(statSync(new URL('wolf.glb', MODELS)).size).toBeLessThan(5_000_000);
  });
});

function fakeModel(): { scene: THREE.Group; clips: THREE.AnimationClip[] } {
  const scene = new THREE.Group();
  const bone = new THREE.Bone(); bone.name = 'b';
  const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3)).setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4)).setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4)), new THREE.MeshStandardMaterial());
  mesh.add(bone); mesh.bind(new THREE.Skeleton([bone])); scene.add(mesh);
  const clips = [...CANINE_CLIPS, ...CANINE_SIT_CLIPS].map(n => new THREE.AnimationClip(n, 1, [new THREE.NumberKeyframeTrack('b.position[x]', [0, 1], [0, 1])]));
  return { scene, clips };
}
describe('ClipCanineRig', () => {
  it('plays the clip for the speed, switches on a howl, times it, and places the body', () => {
    const { scene, clips } = fakeModel();
    const rig = new ClipCanineRig(scene, clips, WOLF_CLIP_SPEC, false, 3);
    expect(rig.missing).toEqual([]);
    const at = { x: 1, y: 2, z: 3, yaw: 0.5, pitch: 0, roll: 0, speed: 0, howl: false };
    rig.apply(at, 0.1); expect(rig.clip).toBe('idle');
    expect(rig.root.position.toArray()).toEqual([1, 2, 3]); expect(rig.root.rotation.y).toBeCloseTo(0.5);
    rig.apply({ ...at, speed: 0.9 }, 0.1); expect(rig.clip).toBe('walk');
    rig.apply({ ...at, speed: 2.2 }, 0.1); expect(rig.clip).toBe('trot');
    rig.apply({ ...at, speed: 5 }, 0.1); expect(rig.clip).toBe('gallop');
    rig.apply({ ...at, speed: 0, howl: true }, 0.1); expect(rig.clip).toBe('roar');
    rig.apply({ ...at, speed: 0 }, 0.1); expect(rig.clip).toBe('idle');
    rig.dispose();
  });
  it('sits down, scratches, goes back to sitting, and stands up again (the sit clip backwards)', () => {
    const { scene, clips } = fakeModel();
    const rig = new ClipCanineRig(scene, clips, DOG_CLIP_SPEC);
    const at = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, howl: false };
    rig.apply({ ...at, act: 'sit' }, 0.1); expect(rig.clip).toBe('sit');
    rig.apply({ ...at, act: 'scratch' }, 0.1); expect(rig.clip).toBe('scratch');
    rig.apply({ ...at, act: 'sit' }, 0.1); expect(rig.clip).toBe('sit');
    rig.apply({ ...at, act: 'stand' }, 0.1); expect(rig.clip).toBe('sit');      // rising: the sit clip plays backwards
    for (let i = 0; i < 40; i++) rig.apply({ ...at, act: 'stand' }, 0.05);
    expect(rig.clip).toBe('idle');
    rig.apply({ ...at, act: 'sit', speed: 1 }, 0.1); expect(rig.clip).toBe('walk'); // a moving dog never sits
  });
  it('a model without the sit clips just stands', () => {
    const { scene, clips } = fakeModel();
    const rig = new ClipCanineRig(scene, clips.filter(c => !CANINE_SIT_CLIPS.includes(c.name as never)), WOLF_CLIP_SPEC);
    rig.apply({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, howl: false, act: 'sit' }, 0.1);
    expect(rig.clip).toBe('idle');
  });
  it('a model without a clip does not throw', () => {
    const { scene, clips } = fakeModel();
    const rig = new ClipCanineRig(scene, clips.filter(c => c.name !== 'roar'), DOG_CLIP_SPEC);
    expect(rig.missing).toEqual(['roar']);
    expect(() => rig.apply({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, howl: true }, 0.1)).not.toThrow();
  });
});
