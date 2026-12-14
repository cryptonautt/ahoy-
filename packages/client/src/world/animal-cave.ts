// Cave creatures built from the same sculpted models as the island animals: a fruit bat with membrane wings on finger bones, and
// a sand crab with a carapace, eye stalks, jointed claws and eight jointed legs. world/caves.ts places them and calls `pose()`
// each frame; this file only dresses a group and animates its limbs (animals.ts animateModel), so the cave code stays small.
import * as THREE from 'three';
import { animateModel, buildAnimalModel, setModelLod, tintModel, type AnimalModel } from './animals';

export interface CaveRig {
  /** Add this to the creature's root group. */
  readonly node: THREE.Group;
  /** Pose for time `t` (s). `moving`: walking / flying; `scared`: wings beat faster, claws go up. `phase`: per-creature 0..1. */
  pose(t: number, moving: boolean, scared: boolean, phase: number): void;
  dispose(): void;
}

function rig(species: 'fruit_bat' | 'crab', seed: number, scale: number): CaveRig {
  const model: AnimalModel = buildAnimalModel(species);
  tintModel(model, seed);
  setModelLod(model, 0);
  const node = new THREE.Group();
  node.add(model.root);
  model.root.scale.setScalar(scale * model.spec.scale);
  model.root.rotation.y = model.spec.yawOffset;
  for (const p of model.parts) { p.mesh.castShadow = false; p.mesh.receiveShadow = false; }
  let stride = seed * 7;
  let last = 0;
  return {
    node,
    pose(t, moving, scared, phase) {
      const dt = last ? Math.min(0.1, Math.max(0, t - last)) : 0; last = t;
      if (species === 'crab' && moving) stride += dt * (scared ? 5.5 : 2.4);
      animateModel(model, species === 'fruit_bat'
        ? { t, state: 'fly', seed: phase, near: scared ? 1 : 0, look: 0 }
        : { t, state: moving ? 'walk' : 'idle', seed: phase, near: scared ? 1 : 0, look: 0, stride, move: moving ? 1 : 0 });
    },
    dispose() { for (const m of model.mats.values()) m.dispose(); model.mats.clear(); node.removeFromParent(); },
  };
}

/** A fruit bat for a cave (a little smaller than the island's, flapping hard). */
export function createCaveBat(seed: number): CaveRig { return rig('fruit_bat', seed, 0.9); }
/** A scuttling cave crab. */
export function createCaveCrab(seed: number): CaveRig { return rig('crab', seed, 1.25); }
