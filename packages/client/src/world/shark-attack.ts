// Spec §1 (fight mechanics): the shark hunting a swimmer who stayed overboard too long.
// Server-driven: each SwimmerPublic may carry `shark` (stage, seconds into it, seed). rules/shark.ts sharkPose turns that
// into an offset from the swimmer, so every client draws the same shark. Between snapshots the stage clock runs
// locally. When the shark state disappears (eaten, back aboard, or climbing out), the shark dives away and fades.
import * as THREE from 'three';
import { SHARK, sharkPose, type SwimmerPublic } from '@ahoy/shared';
import { fishGeometry } from './fish';

interface Entry {
  mesh: THREE.Mesh;
  stage: 'circling' | 'attack';
  /** Local stage clock (s), re-synced to the server value whenever it changes. */
  sec: number;
  serverSec: number;
  seed: number;
  /** >0 while leaving: seconds of the dive-away animation remaining. */
  leaving: number;
  /** Last world position (for the dive-away). */
  last: THREE.Vector3;
  heading: number;
}

const LEAVE_SEC = 1.6;
let sharedGeometry: THREE.BufferGeometry | null = null;
let modelScale = 1;

function geometry(): THREE.BufferGeometry {
  if (sharedGeometry) return sharedGeometry;
  const g = fishGeometry('shark');
  g.computeBoundingBox();
  const box = g.boundingBox!;
  // The marine model faces +Z (tail toward -Z); scale it to the shark's game length.
  modelScale = SHARK.length / Math.max(0.01, box.max.z - box.min.z);
  sharedGeometry = g;
  return g;
}

export class SharkAttackLayer {
  private entries = new Map<string, Entry>();
  private material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.25 });
  private time = 0;

  constructor(private scene: THREE.Scene) {}

  /** `posOf` gives the drawn world position of a swimmer (with wave height), or null if it is not drawn. */
  update(list: readonly SwimmerPublic[], posOf: (playerId: string) => THREE.Vector3 | null, dt: number): void {
    this.time += dt;
    const seen = new Set<string>();
    for (const s of list) {
      if (!s.shark) continue;
      const at = posOf(s.playerId);
      if (!at) continue;
      seen.add(s.playerId);
      let e = this.entries.get(s.playerId);
      if (!e) {
        const mesh = new THREE.Mesh(geometry(), this.material);
        mesh.scale.setScalar(modelScale);
        mesh.castShadow = false;
        mesh.frustumCulled = false;
        this.scene.add(mesh);
        e = { mesh, stage: s.shark.stage, sec: s.shark.sec, serverSec: s.shark.sec, seed: s.shark.seed, leaving: 0, last: new THREE.Vector3(), heading: 0 };
        this.entries.set(s.playerId, e);
      }
      e.leaving = 0;
      if (e.stage !== s.shark.stage || e.serverSec !== s.shark.sec) {
        e.stage = s.shark.stage; e.serverSec = s.shark.sec; e.sec = s.shark.sec; e.seed = s.shark.seed;
      } else {
        e.sec += dt;
      }
      const pose = sharkPose({ stage: e.stage, sec: e.sec, seed: e.seed });
      const wiggle = Math.sin(this.time * (e.stage === 'attack' ? 11 : 5) + e.seed * 9) * (e.stage === 'attack' ? 0.22 : 0.12);
      e.heading = pose.heading;
      e.mesh.position.set(at.x + pose.dx, at.y + pose.y, at.z + pose.dz);
      e.mesh.rotation.set(-pose.jaw * 0.55, pose.heading + wiggle, 0, 'YXZ');
      e.last.copy(e.mesh.position);
    }
    for (const [id, e] of this.entries) {
      if (seen.has(id)) continue;
      if (e.leaving <= 0) e.leaving = LEAVE_SEC;
      e.leaving -= dt;
      // Dive away along the current heading.
      const k = 1 - Math.max(0, e.leaving) / LEAVE_SEC;
      e.mesh.position.set(e.last.x + Math.sin(e.heading) * 6 * k, e.last.y - 2.5 * k, e.last.z + Math.cos(e.heading) * 6 * k);
      e.mesh.rotation.x = 0.35 * k;
      if (e.leaving <= 0) this.remove(id);
    }
  }

  /** Whether a shark is currently drawn for this swimmer (tests / debugging). */
  has(playerId: string): boolean { return this.entries.has(playerId); }

  private remove(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    this.scene.remove(e.mesh);
    this.entries.delete(id);
  }

  clear(): void { for (const id of [...this.entries.keys()]) this.remove(id); }
}
