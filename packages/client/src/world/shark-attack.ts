// Spec §1 (fight mechanics): the shark hunting a swimmer who stayed overboard too long.
// Server-driven: each SwimmerPublic may carry `shark` (stage, seconds into it, seed). rules/shark.ts sharkPose turns that
// into a pose relative to the swimmer — a continuous path whose heading is its direction of travel — so every client
// draws the same shark. Between snapshots the stage clock runs locally.
//
// The body is drawn through the marine renderer's instanced swim shader (world/fish.ts), so it gets the same
// side-to-side tail beat, turn bend and countershaded skin as the ambient sharks, with the beat rate following its
// speed. On top of the shared path, purely visual touches: banking into turns, wake ripples while the fin cuts the
// surface, a breach splash at every bite, and hulls are respected — a shark that would pass through a ship is pushed
// out round it. When the shark state disappears (eaten, back aboard, or climbing out) it dives away and fades.
import { SHARK, sharkPose, type SwimmerPublic } from '@ahoy/shared';
import { SHARK_FIN_TIP } from './marine-sim';

/** Unit-model length of fishGeometry('shark') (world/fish.ts: tail tip z ≈ -2.07 … snout z ≈ 1.45). */
const MODEL_LENGTH = 3.52;
const LEAVE_SEC = 1.8;

/** One hunting shark for the marine renderer (Fish.setHunters): world position, attitude and swim-shader inputs. */
export interface HunterShark {
  x: number; z: number;
  /** Height relative to the local water surface (m, negative = below). */
  y: number;
  heading: number; pitch: number; roll: number;
  scale: number; phase: number; amp: number; bend: number;
  /** 0..1 spawn / dive-away blend. */
  fade: number;
}

/** The marine renderer, as far as hunting sharks are concerned. */
export interface MarineHunters {
  setHunters(list: readonly HunterShark[]): void;
  splashAt(x: number, z: number, size: number, crown: number): void;
}

/** A hull to keep the shark out of (ship-local ellipse). */
export interface HullObstacle { x: number; z: number; heading: number; length: number; beam: number }

interface Entry {
  stage: 'circling' | 'attack';
  /** Local stage clock (s), re-synced to the server value whenever it changes. */
  sec: number;
  serverSec: number;
  seed: number;
  /** >0 while leaving: seconds of the dive-away animation remaining. */
  leaving: number;
  /** Last drawn state. */
  x: number; z: number; y: number; heading: number;
  phase: number; amp: number; bend: number; roll: number; yawRate: number;
  rippleAt: number;
  lastBite: number;
  fade: number;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Push a point out of every hull it is inside (ellipse grown by `pad`). Returns the corrected point. */
export function avoidHulls(x: number, z: number, hulls: readonly HullObstacle[], pad = 1.2): { x: number; z: number; pushed: boolean } {
  let pushed = false;
  for (const h of hulls) {
    const sin = Math.sin(h.heading), cos = Math.cos(h.heading);
    const dx = x - h.x, dz = z - h.z;
    const f = dx * sin + dz * cos, r = dx * cos - dz * sin; // ship-local forward / right
    const a = h.length / 2 + pad, b = h.beam / 2 + pad;
    const k = (f / a) ** 2 + (r / b) ** 2;
    if (k >= 1) continue;
    // Scale out along the same ellipse ray to its rim (a lone point at the centre goes out to the side).
    const s = k > 1e-6 ? 1 / Math.sqrt(k) : 0;
    const nf = s ? f * s : 0, nr = s ? r * s : b;
    x = h.x + nf * sin + nr * cos;
    z = h.z + nf * cos - nr * sin;
    pushed = true;
  }
  return { x, z, pushed };
}

export class SharkAttackLayer {
  private entries = new Map<string, Entry>();
  private time = 0;
  private hunters: HunterShark[] = [];
  private marine: MarineHunters | null = null;

  /** Hook up the marine renderer that draws the bodies (world/index.ts). Without it nothing is drawn. */
  setMarine(m: MarineHunters): void { this.marine = m; }

  /**
   * `posOf` gives the drawn world position of a swimmer, or null if it is not drawn. `hulls` are the ships near the
   * camera (kept clear of the shark).
   */
  update(list: readonly SwimmerPublic[], posOf: (playerId: string) => { x: number; z: number } | null, dt: number, hulls: readonly HullObstacle[] = []): void {
    this.time += dt;
    const seen = new Set<string>();
    const scale = SHARK.length / MODEL_LENGTH;
    for (const s of list) {
      if (!s.shark) continue;
      const at = posOf(s.playerId);
      if (!at) continue;
      seen.add(s.playerId);
      let e = this.entries.get(s.playerId);
      if (!e) {
        e = {
          stage: s.shark.stage, sec: s.shark.sec, serverSec: s.shark.sec, seed: s.shark.seed, leaving: 0,
          x: at.x, z: at.z, y: -3, heading: 0, phase: 0, amp: 0.6, bend: 0, roll: 0, yawRate: 0, rippleAt: 0, lastBite: -1, fade: 0,
        };
        this.entries.set(s.playerId, e);
      }
      e.leaving = 0;
      if (e.stage !== s.shark.stage || Math.abs(e.serverSec - s.shark.sec) > 1e-6) {
        const jump = e.stage !== s.shark.stage || Math.abs(s.shark.sec - e.sec) > 0.5;
        e.stage = s.shark.stage; e.serverSec = s.shark.sec; e.seed = s.shark.seed;
        e.sec = jump ? s.shark.sec : e.sec + (s.shark.sec - e.sec) * 0.3; // ease small clock drift, no pops
      } else {
        e.sec += dt;
      }
      const pose = sharkPose({ stage: e.stage, sec: e.sec, seed: e.seed });
      const want = avoidHulls(at.x + pose.dx, at.z + pose.dz, hulls);
      const prevHeading = e.heading;
      e.x = want.x; e.z = want.z;
      e.y = pose.y - (want.pushed ? 0.4 : 0);
      e.heading = pose.heading;
      e.fade = Math.min(1, e.fade + dt / 0.8);
      // Body language from the path: faster tail beat with speed, bank and bend into turns.
      const yawRate = dt > 0 ? wrap(e.heading - prevHeading) / dt : 0;
      e.yawRate += (yawRate - e.yawRate) * Math.min(1, dt * 6);
      const attackHold = e.stage === 'attack' && e.sec > SHARK.chargeSec;
      const beat = attackHold ? 11 : 2.2 + 1.5 * pose.speed;
      e.phase = (e.phase + beat * dt) % (Math.PI * 2000);
      e.amp += ((attackHold ? 1.35 : Math.min(1.25, 0.5 + 0.12 * pose.speed)) - e.amp) * Math.min(1, dt * 3);
      e.bend += (Math.max(-0.1, Math.min(0.1, e.yawRate * 0.04)) - e.bend) * Math.min(1, dt * 4);
      e.roll += (Math.max(-0.45, Math.min(0.45, -e.yawRate * pose.speed * 0.05)) - e.roll) * Math.min(1, dt * 3);
      this.hunters.push({
        x: e.x, z: e.z, y: e.y, heading: e.heading, pitch: -pose.pitch - pose.jaw * 0.35, roll: e.roll + (attackHold ? Math.sin(this.time * 9 + e.seed * 7) * 0.35 : 0),
        scale, phase: e.phase, amp: e.amp, bend: e.bend, fade: e.fade,
      });
      // Water: a wake while the fin cuts the surface, a breach splash at every bite.
      if (this.marine) {
        const finUp = e.y + SHARK_FIN_TIP * scale > 0.05;
        if (finUp && pose.speed > 0.8 && this.time > e.rippleAt) {
          e.rippleAt = this.time + 0.28;
          this.marine.splashAt(e.x + Math.sin(e.heading) * SHARK.length * 0.2, e.z + Math.cos(e.heading) * SHARK.length * 0.2, 0.45, 0.08);
        }
        const bite = e.stage === 'attack' && e.sec >= SHARK.chargeSec ? Math.floor((e.sec - SHARK.chargeSec) / SHARK.biteEverySec) : -1;
        if (bite > e.lastBite) {
          e.lastBite = bite;
          this.marine.splashAt(at.x, at.z, 1.1, 1.6);
        }
      }
    }
    for (const [id, e] of this.entries) {
      if (seen.has(id)) continue;
      if (e.leaving <= 0) e.leaving = LEAVE_SEC;
      e.leaving -= dt;
      // Dive away along the current heading, tail beating hard, fading into the deep.
      const k = 1 - Math.max(0, e.leaving) / LEAVE_SEC;
      const sp = 5 * dt;
      e.x += Math.sin(e.heading) * sp; e.z += Math.cos(e.heading) * sp;
      e.y -= 1.6 * dt;
      e.phase += 9 * dt;
      e.fade = Math.max(0, 1 - k);
      this.hunters.push({ x: e.x, z: e.z, y: e.y, heading: e.heading, pitch: 0.35 * k, roll: 0, scale: SHARK.length / MODEL_LENGTH, phase: e.phase, amp: 1.2, bend: 0, fade: e.fade });
      if (e.leaving <= 0) this.entries.delete(id);
    }
    this.marine?.setHunters(this.hunters);
    this.hunters = [];
  }

  /** Whether a shark is currently drawn for this swimmer (tests / debugging). */
  has(playerId: string): boolean { return this.entries.has(playerId); }

  clear(): void {
    this.entries.clear();
    this.marine?.setHunters([]);
  }
}
