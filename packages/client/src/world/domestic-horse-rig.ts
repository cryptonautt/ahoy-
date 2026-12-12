// Domestic animals: the horse rig. 'Horse Walk' (CC-BY-ND-4.0) is used UNMODIFIED: this class clones the loaded scene (sharing its
// geometry and materials), hides the model's ground disc (it is a separate mesh: hiding is not editing), places the horse with a
// uniform scale, and plays the model's own morph-target clip: by setting the clip time every frame (domestic-horse.ts decides the
// time, from ground speed). Standing is one of the clip's own frames held still; breathing is a tiny whole-model transform.
import * as THREE from 'three';
import { HORSE, horseClipTime } from './domestic-horse';

export interface HorsePose {
  x: number; y: number; z: number; yaw: number; pitch: number; roll: number;
  /** Clip phase 0..1 of the loop (see HorseMotion.phase). */
  phase: number;
  /** -1..1 breathing and a head-down grazing blend are NOT possible without editing the clip: only breathing is applied. */
  breathe: number;
}

export class HorseRig {
  readonly root = new THREE.Group();
  private readonly model: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly action: THREE.AnimationAction;
  private readonly body = new THREE.Group();

  constructor(scene: THREE.Object3D, clip: THREE.AnimationClip, shadows = false) {
    this.model = scene.clone(true);
    this.model.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (/disc/i.test(m.name) || /disc/i.test(m.parent?.name ?? '')) m.visible = false;
      else { m.castShadow = shadows; m.frustumCulled = false; }
    });
    this.body.scale.setScalar(HORSE.SCALE);
    this.body.add(this.model);
    this.root.add(this.body);
    this.mixer = new THREE.AnimationMixer(this.model);
    this.action = this.mixer.clipAction(clip);
    this.action.play();
    this.action.paused = true;
    this.action.time = HORSE.STAND_TIME;
    this.mixer.update(0);
  }

  apply(p: HorsePose): void {
    this.root.position.set(p.x, p.y, p.z);
    this.root.rotation.set(-p.pitch, p.yaw, p.roll, 'YXZ');
    // breathing: a tiny rise and swell of the whole model (a transform, not an edit of the mesh)
    const s = HORSE.SCALE * (1 + 0.004 * p.breathe);
    this.body.scale.set(s, HORSE.SCALE * (1 + 0.007 * p.breathe), s);
    // the clip, at a time chosen by the controller; a held frame when standing
    this.action.time = Math.min(this.action.getClip().duration, horseClipTime(p.phase));
    this.mixer.update(0);
  }

  dispose(): void { this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.model); this.root.removeFromParent(); }
}
