// Visual effects for game events (muzzle smoke, splashes, hits, sinkings, sparkles) and ambient
// emitters (wakes, sinking bubbles, cannonball trails), all on top of two pooled particle systems.
import * as THREE from 'three';
import { SHIP_CLASSES, forwardVec, portVec, starboardVec, type GameEvent, type ShipClassId } from '@ahoy/shared';
import { ParticleSystem } from './particles';

export interface ShipPose { x: number; z: number; heading: number; shipClass: ShipClassId }

/** How effects find entity positions (implemented by the entity manager). */
export interface EffectsLookup {
  shipPose(id: string): ShipPose | null;
  chestPos(id: string): { x: number; z: number } | null;
  /** Last known position of a swimmer (captured when an event about them arrives). */
  swimmerPos?(playerId: string): { x: number; z: number } | null;
  /** World-space deck height of a ship (for boarding effects). */
  deckY?(shipId: string): number | null;
}

const C = {
  smoke: new THREE.Color('#d8d2c8'),
  darkSmoke: new THREE.Color('#5a5550'),
  flash: new THREE.Color('#ffb347'),
  spray: new THREE.Color('#e8f6ff'),
  sprayBlue: new THREE.Color('#9fd4e6'),
  wood: new THREE.Color('#7a4a24'),
  woodDark: new THREE.Color('#4a2c15'),
  gold: new THREE.Color('#ffd25e'),
  goldWhite: new THREE.Color('#fff4c4'),
  foam: new THREE.Color('#f4f8f6'),
  bubble: new THREE.Color('#e6fbff'),
  blood: new THREE.Color('#ff4a3a'),
  bloodDark: new THREE.Color('#5a1e1a'),
  mint: new THREE.Color('#9dffc8'),
  steam: new THREE.Color('#f2f6f8'),
  spark: new THREE.Color('#ffd27a'),
  sparkHot: new THREE.Color('#fff2d0'),
  ember: new THREE.Color('#ff7a2a'),
  // v4 hull damage
  waterDeep: new THREE.Color('#4f93b0'),
  soot: new THREE.Color('#38332f'),
  canvas: new THREE.Color('#efe6d2'),
  canvasDark: new THREE.Color('#b9ab8c'),
};

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

interface Emitter { left: number; acc: number; rate: number; fn: () => void }
interface Queued { at: number; ev: GameEvent; chest?: { x: number; z: number } | null; swimmer?: { x: number; z: number } | null }

export class Effects {
  readonly normal: ParticleSystem;
  readonly glow: ParticleSystem;
  private emitters: Emitter[] = [];
  private queue: Queued[] = [];
  /** Quality multiplier for ambient emitter rates (wakes, trails, sabotage). */
  emitScale = 1;

  constructor(scene: THREE.Scene, private lookup: EffectsLookup) {
    this.normal = new ParticleSystem(scene, 3000, false);
    this.glow = new ParticleSystem(scene, 900, true);
  }

  setScale(s: number): void { this.normal.setScale(s); this.glow.setScale(s); }

  /** Queue an event to play after `delayMs` (keeps effects in sync with the interpolated, slightly-delayed world). */
  push(ev: GameEvent, now: number, delayMs: number): void {
    // Chests vanish on collect — capture the position now, while we still know it.
    const chest = ev.e === 'chest_collected' ? this.lookup.chestPos(ev.chestId) : undefined;
    // Swimmers vanish from the snapshot when they climb back aboard — same trick.
    const swimmer = ev.e === 'returned_aboard' ? this.lookup.swimmerPos?.(ev.playerId) ?? null : undefined;
    this.queue.push({ at: now + delayMs, ev, chest, swimmer });
  }

  clear(): void {
    this.queue.length = 0;
    this.emitters.length = 0;
    this.normal.clear();
    this.glow.clear();
  }

  update(now: number, dt: number): void {
    if (this.queue.length) {
      const due = this.queue.filter((q) => q.at <= now);
      if (due.length) {
        this.queue = this.queue.filter((q) => q.at > now);
        for (const q of due) this.play(q);
      }
    }
    for (let i = this.emitters.length - 1; i >= 0; i--) {
      const e = this.emitters[i];
      e.left -= dt;
      e.acc += dt * e.rate;
      while (e.acc >= 1) { e.acc -= 1; e.fn(); }
      if (e.left <= 0) this.emitters.splice(i, 1);
    }
    this.normal.update(dt);
    this.glow.update(dt);
  }

  private play(q: Queued): void {
    const ev = q.ev;
    switch (ev.e) {
      case 'cannon_fired': this.cannonFired(ev.shipId, ev.side, ev.x, ev.z); break;
      case 'splash': this.splash(ev.x, ev.z); break;
      case 'hit': this.hit(ev.x, ev.z, ev.damage); break;
      case 'ship_sunk': this.sunk(ev.x, ev.z, ev.shipId); break;
      case 'chest_spawned': this.sparkle(ev.x, 1.5, ev.z, 18); break;
      case 'chest_collected': if (q.chest) this.sparkle(q.chest.x, 1.5, q.chest.z, 40); break;
      case 'extracted': {
        const p = this.lookup.shipPose(ev.shipId);
        if (p) this.sparkle(p.x, 4, p.z, 50);
        break;
      }
      case 'jumped': this.splash(ev.x, ev.z); this.ring(ev.x, ev.z, 10); break;
      case 'boarded': {
        const p = this.lookup.shipPose(ev.shipId);
        if (p) {
          const y = this.lookup.deckY?.(ev.shipId) ?? 3;
          this.puff(p.x, y, p.z, 10, C.smoke, 0.55);
          this.sparks(p.x, y + 0.6, p.z, 10, C.flash);
        }
        break;
      }
      case 'cargo_stolen': {
        const p = this.lookup.shipPose(ev.fromShipId);
        if (p) this.sparkle(p.x, (this.lookup.deckY?.(ev.fromShipId) ?? 3) + 1, p.z, 14 + Math.min(30, ev.amount * 6));
        break;
      }
      case 'swimmer_hit': {
        this.glow.spawn({ x: ev.x, y: 1.2, z: ev.z, life: 0.25, size: 3, sizeEnd: 4.5, color: C.blood });
        this.glow.spawn({ x: ev.x, y: 1.2, z: ev.z, life: 0.12, size: 1.6, color: C.goldWhite });
        this.miniSplash(ev.x, ev.z, 10);
        break;
      }
      case 'shark_warning': this.ring(ev.x, ev.z, 6); break;
      case 'shark_bite': {
        this.glow.spawn({ x: ev.x, y: 0.9, z: ev.z, life: 0.5, size: 3.5, sizeEnd: 7, color: C.blood });
        this.miniSplash(ev.x, ev.z, 22);
        this.puff(ev.x, 0.4, ev.z, 5, C.bloodDark, 0.6);
        break;
      }
      case 'swimmer_died': {
        if (ev.cause === 'shark') { this.splash(ev.x, ev.z); this.puff(ev.x, 0.4, ev.z, 10, C.bloodDark, 0.7); }
        this.miniSplash(ev.x, ev.z, 14);
        this.puff(ev.x, 0.6, ev.z, 6, C.bloodDark, 0.5);
        const x = ev.x, z = ev.z;
        this.emit(2.2, 14, () => this.bubbles(x, z, 1.2));
        break;
      }
      case 'returned_aboard': {
        const s = q.swimmer ?? this.lookup.shipPose(ev.shipId);
        if (s) { this.miniSplash(s.x, s.z, 12); this.sparkle(s.x, 1.5, s.z, 10, C.mint); }
        break;
      }
      case 'sabotage_planted': {
        const p = this.lookup.shipPose(ev.shipId);
        if (p) {
          const y = this.lookup.deckY?.(ev.shipId) ?? 3;
          this.glow.spawn({ x: p.x, y: y + 1, z: p.z, life: 0.3, size: 5, sizeEnd: 7, color: C.flash });
          this.sparks(p.x, y + 0.8, p.z, 26, C.flash);
          this.puff(p.x, y + 0.5, p.z, 8, C.darkSmoke, 0.65);
        }
        break;
      }
      case 'sabotage_cleared': {
        const p = this.lookup.shipPose(ev.shipId);
        if (p) {
          const y = this.lookup.deckY?.(ev.shipId) ?? 3;
          this.puff(p.x, y + 0.5, p.z, 10, C.steam, 0.6);
          this.sparkle(p.x, y + 1, p.z, 16, C.mint);
        }
        break;
      }
      default: break;
    }
  }

  // ───────── Event effects ─────────

  cannonFired(shipId: string, side: 'port' | 'starboard' | 'bow', ex: number, ez: number): void {
    const pose = this.lookup.shipPose(shipId);
    const x = pose?.x ?? ex, z = pose?.z ?? ez;
    const h = pose?.heading ?? 0;
    const cls = SHIP_CLASSES[pose?.shipClass ?? 'light_skiff'];
    const f = forwardVec(h);
    const out = side === 'bow' ? f : side === 'port' ? portVec(h) : starboardVec(h);
    const guns = side === 'bow' ? cls.bowGuns : cls.gunsPerSide;
    const y = 1 + cls.length * 0.03;
    for (let g = 0; g < guns; g++) {
      let px: number, pz: number;
      if (side === 'bow') {
        px = x + f.x * cls.length * 0.5; pz = z + f.z * cls.length * 0.5;
      } else {
        const along = guns === 1 ? -0.05 : (g / (guns - 1) - 0.5) * cls.length * 0.5;
        px = x + out.x * cls.beam * 0.55 + f.x * along;
        pz = z + out.z * cls.beam * 0.55 + f.z * along;
      }
      this.glow.spawn({ x: px + out.x * 0.8, y, z: pz + out.z * 0.8, vx: out.x * 6, vz: out.z * 6, life: 0.16, size: 3.5, sizeEnd: 5, color: C.flash });
      for (let i = 0; i < 6; i++) {
        const sp = rnd(2, 7);
        this.normal.spawn({
          x: px + out.x * 0.6, y: y + rnd(-0.2, 0.3), z: pz + out.z * 0.6,
          vx: out.x * sp + rnd(-0.6, 0.6), vy: rnd(0.4, 1.6), vz: out.z * sp + rnd(-0.6, 0.6),
          life: rnd(1.4, 2.4), size: rnd(1.4, 2.2), sizeEnd: rnd(5, 8), color: C.smoke, alpha: 0.75, drag: 1.4,
        });
      }
    }
  }

  splash(x: number, z: number): void {
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2, r = rnd(0.5, 2.5);
      this.normal.spawn({
        x: x + Math.cos(a) * 0.4, y: 0.3, z: z + Math.sin(a) * 0.4,
        vx: Math.cos(a) * r, vy: rnd(5, 10), vz: Math.sin(a) * r,
        life: rnd(0.8, 1.3), size: rnd(0.5, 0.9), sizeEnd: 0.3, color: i % 3 ? C.spray : C.sprayBlue, gravity: 12,
      });
    }
    for (let i = 0; i < 5; i++) {
      this.normal.spawn({ x: x + rnd(-1, 1), y: 0.5, z: z + rnd(-1, 1), vy: rnd(0.5, 1.5), life: 1.4, size: 1.5, sizeEnd: 4, color: C.foam, alpha: 0.5, drag: 1 });
    }
  }

  hit(x: number, z: number, damage: number): void {
    const y = 2;
    this.glow.spawn({ x, y, z, life: 0.22, size: 6, sizeEnd: 9, color: C.flash });
    this.glow.spawn({ x, y, z, life: 0.12, size: 3, sizeEnd: 4, color: C.goldWhite });
    const n = 10 + Math.min(14, Math.round(damage));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = rnd(4, 11);
      this.normal.spawn({
        x, y, z, vx: Math.cos(a) * s, vy: rnd(3, 9), vz: Math.sin(a) * s,
        life: rnd(0.9, 1.6), size: rnd(0.3, 0.6), color: i % 2 ? C.wood : C.woodDark, gravity: 14, drag: 0.6, floor: 0.1,
      });
    }
    for (let i = 0; i < 4; i++) {
      this.normal.spawn({ x: x + rnd(-1, 1), y, z: z + rnd(-1, 1), vy: rnd(1, 2), life: rnd(1.5, 2.2), size: 2, sizeEnd: 6, color: C.darkSmoke, alpha: 0.6, drag: 1 });
    }
  }

  sunk(x: number, z: number, shipId: string): void {
    const pose = this.lookup.shipPose(shipId);
    const len = pose ? SHIP_CLASSES[pose.shipClass].length : 12;
    const px = pose?.x ?? x, pz = pose?.z ?? z;
    this.splash(px, pz);
    // Floating debris.
    for (let i = 0; i < 14 + len; i++) {
      const a = Math.random() * Math.PI * 2, s = rnd(1, 4);
      this.normal.spawn({
        x: px + rnd(-len, len) * 0.3, y: 1.5, z: pz + rnd(-len, len) * 0.3,
        vx: Math.cos(a) * s, vy: rnd(2, 6), vz: Math.sin(a) * s,
        life: rnd(5, 8), size: rnd(0.5, 1.1), color: i % 2 ? C.wood : C.woodDark, gravity: 10, drag: 0.5, floor: 0.15,
      });
    }
    // Bubbles boiling up for a few seconds.
    this.emit(4.5, 26, () => {
      this.normal.spawn({
        x: px + rnd(-len, len) * 0.35, y: 0.1, z: pz + rnd(-len, len) * 0.35,
        vy: rnd(0.3, 1.0), life: rnd(0.8, 1.6), size: rnd(0.4, 1.1), sizeEnd: 0.2, color: C.bubble, alpha: 0.85,
      });
    });
  }

  sparkle(x: number, y: number, z: number, n: number, color: THREE.Color = C.gold): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = rnd(1, 5);
      this.glow.spawn({
        x: x + rnd(-1, 1), y: y + rnd(-0.5, 1), z: z + rnd(-1, 1),
        vx: Math.cos(a) * s, vy: rnd(2, 8), vz: Math.sin(a) * s,
        life: rnd(0.7, 1.4), size: rnd(0.5, 1.0), sizeEnd: 0.1, color: i % 3 ? color : C.goldWhite, gravity: 4, drag: 1.2,
      });
    }
  }

  /** Short-lived hot sparks flying out and falling. */
  sparks(x: number, y: number, z: number, n: number, color: THREE.Color = C.spark, spread = 4): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = rnd(1, spread);
      this.glow.spawn({
        x, y, z, vx: Math.cos(a) * s, vy: rnd(1.5, 5), vz: Math.sin(a) * s,
        life: rnd(0.3, 0.7), size: rnd(0.18, 0.4), sizeEnd: 0.05, color: i % 3 ? color : C.sparkHot, gravity: 9, drag: 0.6,
      });
    }
  }

  /** A few soft rising smoke/steam puffs. */
  puff(x: number, y: number, z: number, n: number, color: THREE.Color, alpha: number): void {
    for (let i = 0; i < n; i++) {
      this.normal.spawn({
        x: x + rnd(-1.2, 1.2), y: y + rnd(-0.2, 0.4), z: z + rnd(-1.2, 1.2),
        vx: rnd(-0.6, 0.6), vy: rnd(0.8, 2), vz: rnd(-0.6, 0.6),
        life: rnd(1.1, 1.9), size: rnd(1, 1.6), sizeEnd: rnd(3, 4.5), color, alpha, drag: 1.2,
      });
    }
  }

  /** Small splash (a person, not a cannonball). */
  miniSplash(x: number, z: number, n: number): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = rnd(0.3, 1.4);
      this.normal.spawn({
        x: x + Math.cos(a) * 0.3, y: 0.3, z: z + Math.sin(a) * 0.3,
        vx: Math.cos(a) * r, vy: rnd(2.5, 5), vz: Math.sin(a) * r,
        life: rnd(0.5, 0.9), size: rnd(0.3, 0.55), sizeEnd: 0.2, color: i % 3 ? C.spray : C.sprayBlue, gravity: 12,
      });
    }
  }

  /** Expanding foam ring on the water. */
  ring(x: number, z: number, n: number): void {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      this.normal.spawn({
        x: x + Math.cos(a) * 0.5, y: 0.25, z: z + Math.sin(a) * 0.5, vx: Math.cos(a) * 2.2, vz: Math.sin(a) * 2.2,
        life: 1.2, size: 0.8, sizeEnd: 1.8, color: C.foam, alpha: 0.6, drag: 1.4,
      });
    }
  }

  // ───────── Sabotage (continuous, per frame; positions in world space) ─────────

  /** Smoke + embers from a damaged mast. `dark` for the sabotaged-rig ("slow") look. */
  mastSmoke(x: number, y: number, z: number, dt: number, dark: boolean): void {
    this.rate(dt, 9, () => this.normal.spawn({
      x: x + rnd(-0.4, 0.4), y: y + rnd(-0.6, 0.6), z: z + rnd(-0.4, 0.4),
      vx: rnd(-0.4, 0.4), vy: rnd(1.5, 3), vz: rnd(-0.4, 0.4),
      life: rnd(1.8, 2.8), size: rnd(1, 1.5), sizeEnd: rnd(4, 6), color: dark ? C.darkSmoke : C.smoke, alpha: 0.55, drag: 0.8,
    }));
    this.rate(dt, dark ? 3 : 7, () => this.glow.spawn({
      x: x + rnd(-0.3, 0.3), y: y + rnd(-0.5, 0.5), z: z + rnd(-0.3, 0.3),
      vx: rnd(-1.5, 1.5), vy: rnd(0.5, 3), vz: rnd(-1.5, 1.5),
      life: rnd(0.4, 0.9), size: rnd(0.2, 0.4), sizeEnd: 0.05, color: Math.random() < 0.5 ? C.ember : C.spark, gravity: 3,
    }));
  }

  /** Crackling sparks at a disabled battery. */
  batterySparks(x: number, y: number, z: number, outX: number, outZ: number, dt: number): void {
    this.rate(dt, 16, () => {
      const s = rnd(1, 4);
      this.glow.spawn({
        x: x + rnd(-0.6, 0.6), y: y + rnd(-0.2, 0.3), z: z + rnd(-0.6, 0.6),
        vx: outX * s + rnd(-1.5, 1.5), vy: rnd(1, 4.5), vz: outZ * s + rnd(-1.5, 1.5),
        life: rnd(0.25, 0.6), size: rnd(0.2, 0.42), sizeEnd: 0.05, color: Math.random() < 0.35 ? C.sparkHot : C.spark, gravity: 10,
      });
    });
    this.rate(dt, 2.5, () => this.normal.spawn({
      x, y: y + 0.3, z, vx: outX * 0.6, vy: rnd(0.6, 1.4), vz: outZ * 0.6,
      life: rnd(1.2, 1.8), size: 0.8, sizeEnd: 2.6, color: C.darkSmoke, alpha: 0.45, drag: 1,
    }));
  }

  /** Soot puffs at the gun ports (cannons sabotaged → slower reload). */
  gunSoot(x: number, y: number, z: number, dt: number): void {
    this.rate(dt, 3, () => this.normal.spawn({
      x: x + rnd(-0.5, 0.5), y, z: z + rnd(-0.5, 0.5), vy: rnd(0.4, 1.1),
      life: rnd(1.2, 2), size: 0.7, sizeEnd: 2.4, color: C.darkSmoke, alpha: 0.5, drag: 1,
    }));
  }

  /** Water jetting up through the deck / out of the hull (flood sabotage). */
  floodSpray(x: number, y: number, z: number, outX: number, outZ: number, dt: number): void {
    this.rate(dt, 22, () => {
      const s = rnd(0.5, 2.2);
      this.normal.spawn({
        x: x + rnd(-0.3, 0.3), y, z: z + rnd(-0.3, 0.3),
        vx: outX * s + rnd(-0.4, 0.4), vy: rnd(3, 6), vz: outZ * s + rnd(-0.4, 0.4),
        life: rnd(0.6, 1.0), size: rnd(0.5, 0.9), sizeEnd: 0.3, color: Math.random() < 0.4 ? C.sprayBlue : C.spray, gravity: 12,
      });
    });
  }

  // ───────── v4 hull damage (continuous, per frame; positions in world space; driven by hull-damage.ts) ─────────
  // Budgets at emitScale 1 (live particles ≈ rate × life): holeLeak ≤ ~30/hole, breachGush ≈ 45, lowHullSmoke ≈ 25 per
  // point, sailTear ≤ 39 per burst. hull-damage.ts drives at most 6 holes and 3 smoke points per ship.

  /**
   * Water at a hull hole. (x, y, z) = hole center on the hull; (outX, outZ) = outward hull direction (any length).
   * `severity` 0..1 (>1 clamps; breaches also get breachGush). Above the waterline water spurts outward and falls;
   * `submerged` shows an inward-sucking foam swirl instead — pass y at the sea surface above the hole for that case.
   */
  holeLeak(x: number, y: number, z: number, outX: number, outZ: number, severity: number, submerged: boolean, dt: number): void {
    const len = Math.hypot(outX, outZ) || 1;
    const ox = outX / len, oz = outZ / len;
    const sev = Math.max(0.05, Math.min(1.2, severity));
    if (!submerged) {
      // Jet: arcs out and down (water aboard pouring back out through the hole).
      this.rate(dt, 8 + 22 * sev, () => {
        const s = rnd(1.2, 3) * (0.6 + sev);
        this.normal.spawn({
          x: x + ox * 0.1 + rnd(-0.12, 0.12), y: y + rnd(-0.1, 0.1), z: z + oz * 0.1 + rnd(-0.12, 0.12),
          vx: ox * s + rnd(-0.35, 0.35), vy: rnd(-0.6, 1.1), vz: oz * s + rnd(-0.35, 0.35),
          life: rnd(0.5, 0.85), size: rnd(0.28, 0.5) * (0.75 + sev * 0.5), sizeEnd: 0.18,
          color: Math.random() < 0.45 ? C.sprayBlue : C.spray, alpha: 0.85, gravity: 13, floor: 0.15,
        });
      });
      // Dribble running down the planking.
      this.rate(dt, 3 + 5 * sev, () => this.normal.spawn({
        x: x + ox * 0.05, y: y - 0.05, z: z + oz * 0.05, vx: ox * rnd(0.1, 0.4), vy: rnd(-1, -0.3), vz: oz * rnd(0.1, 0.4),
        life: rnd(0.5, 0.9), size: rnd(0.18, 0.3), sizeEnd: 0.12, color: C.sprayBlue, alpha: 0.7, gravity: 8, floor: 0.15,
      }));
      // Foam where the jet lands.
      this.rate(dt, 1.5 + 3 * sev, () => {
        const d = rnd(0.4, 1.4) * (0.6 + sev);
        this.normal.spawn({
          x: x + ox * d + rnd(-0.3, 0.3), y: 0.25, z: z + oz * d + rnd(-0.3, 0.3),
          vx: ox * 0.3, vy: 0.2, vz: oz * 0.3, life: rnd(0.9, 1.4), size: 0.6, sizeEnd: 1.4 + sev, color: C.foam, alpha: 0.45, drag: 1.2,
        });
      });
      return;
    }
    // Submerged: a foam ring hugging the hull, drawn inward and swirling (velocities are straight, so mix radial-in
    // with tangential for the swirl read), plus bubbles boiling at the center.
    const R = 0.45 + 0.6 * sev;
    const cx = x + ox * R * 0.8, cz = z + oz * R * 0.8;
    this.rate(dt, 10 + 22 * sev, () => {
      const a = Math.random() * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const sp = rnd(0.8, 1.5) * (0.6 + sev);
      this.normal.spawn({
        x: cx + ca * R, y: y + rnd(0, 0.06), z: cz + sa * R,
        vx: (-ca * 1.1 - sa * 1.4) * sp, vy: rnd(-0.05, 0.05), vz: (-sa * 1.1 + ca * 1.4) * sp,
        life: rnd(0.5, 0.85), size: rnd(0.35, 0.65), sizeEnd: 0.15, color: Math.random() < 0.3 ? C.sprayBlue : C.foam, alpha: 0.6, drag: 0.8,
      });
    });
    this.rate(dt, 3 + 5 * sev, () => this.normal.spawn({
      x: cx + rnd(-0.25, 0.25) * R, y, z: cz + rnd(-0.25, 0.25) * R, vy: rnd(0.1, 0.4),
      life: rnd(0.4, 0.8), size: rnd(0.25, 0.5), sizeEnd: 0.1, color: C.bubble, alpha: 0.8,
    }));
  }

  /** Heavy inrush at a catastrophic breach (severity > 1): churning foam, water rushing at the hull, thrown spray. */
  breachGush(x: number, y: number, z: number, outX: number, outZ: number, dt: number): void {
    const len = Math.hypot(outX, outZ) || 1;
    const ox = outX / len, oz = outZ / len;
    const tx = -oz, tz = ox; // along the hull
    this.rate(dt, 16, () => {
      const u = rnd(-1.6, 1.6), d = rnd(0.3, 1.6);
      this.normal.spawn({
        x: x + tx * u + ox * d, y: y + rnd(0, 0.15), z: z + tz * u + oz * d,
        vx: -ox * rnd(0.3, 1), vy: rnd(0.1, 0.5), vz: -oz * rnd(0.3, 1),
        life: rnd(1, 1.6), size: rnd(1.1, 1.8), sizeEnd: rnd(2.6, 3.6), color: C.foam, alpha: 0.5, drag: 1.1,
      });
    });
    this.rate(dt, 22, () => {
      const u = rnd(-1.2, 1.2), d = rnd(1, 2.6), s = rnd(2, 4.5);
      this.normal.spawn({
        x: x + tx * u + ox * d, y: y + rnd(0, 0.2), z: z + tz * u + oz * d,
        vx: -ox * s, vy: rnd(0.2, 0.9), vz: -oz * s,
        life: rnd(0.35, 0.6), size: rnd(0.5, 0.9), sizeEnd: 0.25, color: Math.random() < 0.5 ? C.waterDeep : C.sprayBlue, alpha: 0.8, drag: 0.4,
      });
    });
    this.rate(dt, 14, () => {
      const u = rnd(-1, 1);
      this.normal.spawn({
        x: x + tx * u + ox * 0.4, y: y + 0.1, z: z + tz * u + oz * 0.4,
        vx: ox * rnd(0.5, 2) + rnd(-0.5, 0.5), vy: rnd(3, 6.5), vz: oz * rnd(0.5, 2) + rnd(-0.5, 0.5),
        life: rnd(0.6, 1), size: rnd(0.45, 0.8), sizeEnd: 0.25, color: Math.random() < 0.4 ? C.sprayBlue : C.spray, gravity: 12, floor: 0.15,
      });
    });
  }

  /** Smoke curling up from a battered hull. `intensity` 0..1 (hull-damage.ts: 0 at 35% hull … 1 at 0%). */
  lowHullSmoke(x: number, y: number, z: number, dt: number, intensity: number): void {
    const i = Math.max(0, Math.min(1, intensity));
    if (i <= 0) return;
    this.rate(dt, 2 + 7 * i, () => this.normal.spawn({
      x: x + rnd(-0.6, 0.6), y: y + rnd(-0.2, 0.3), z: z + rnd(-0.6, 0.6),
      vx: rnd(-0.35, 0.35), vy: rnd(1, 2.2), vz: rnd(-0.35, 0.35),
      life: rnd(2, 3), size: rnd(0.9, 1.4), sizeEnd: rnd(3.5, 5.5), color: Math.random() < 0.6 ? C.soot : C.darkSmoke, alpha: 0.35 + 0.25 * i, drag: 0.7,
    }));
    if (i > 0.5) this.rate(dt, 4 * (i - 0.5), () => this.glow.spawn({
      x: x + rnd(-0.4, 0.4), y, z: z + rnd(-0.4, 0.4), vx: rnd(-0.8, 0.8), vy: rnd(0.8, 2.4), vz: rnd(-0.8, 0.8),
      life: rnd(0.4, 0.9), size: rnd(0.15, 0.3), sizeEnd: 0.05, color: Math.random() < 0.5 ? C.ember : C.spark, gravity: 2,
    }));
  }

  /** One-shot burst of torn sail-cloth scraps fluttering down. `color` = the sail's tint (default plain canvas). */
  sailTear(x: number, y: number, z: number, count: number, color?: THREE.Color): void {
    const n = Math.max(0, Math.min(36, Math.round(count)));
    const tint = color ?? C.canvas;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = rnd(1, 4.5);
      this.normal.spawn({
        x: x + rnd(-0.8, 0.8), y: y + rnd(-0.8, 0.8), z: z + rnd(-0.4, 0.4),
        vx: Math.cos(a) * s, vy: rnd(0.5, 3.5), vz: Math.sin(a) * s,
        life: rnd(1.6, 2.8), size: rnd(0.3, 0.65), sizeEnd: rnd(0.2, 0.4),
        color: i % 3 === 0 ? C.canvasDark : tint, alpha: 0.95, gravity: 2.6, drag: 1.8, floor: 0.2,
      });
    }
    for (let i = 0; i < 3; i++) {
      this.normal.spawn({ x, y, z, vx: rnd(-0.5, 0.5), vy: rnd(0.3, 0.9), vz: rnd(-0.5, 0.5), life: rnd(0.8, 1.2), size: 1, sizeEnd: 2.6, color: C.smoke, alpha: 0.4, drag: 1.2 });
    }
  }

  /** Expected-count spawner scaled by quality (fractional parts resolved randomly). */
  private rate(dt: number, perSec: number, fn: () => void): void {
    let n = perSec * dt * this.emitScale;
    while (n > 0) {
      if (n < 1 && Math.random() > n) break;
      n -= 1;
      fn();
    }
  }

  // ───────── Ambient ─────────

  /** Foam left behind a moving hull (called per ship per frame). */
  wake(x: number, z: number, heading: number, speed: number, length: number, beam: number, dt: number): void {
    if (speed < 0.6) return;
    // Expected spawns this frame (fractional part resolved randomly).
    let n = Math.min(40, speed * 3.2) * dt * this.emitScale;
    const f = forwardVec(heading), r = starboardVec(heading);
    while (n > 0) {
      if (n < 1 && Math.random() > n) break;
      n -= 1;
      const side = Math.random() < 0.5 ? -1 : 1;
      const bow = Math.random() < 0.3;
      const along = bow ? length * rnd(0.3, 0.45) : -length * 0.48;
      const across = bow ? side * beam * 0.42 : side * rnd(0, beam * 0.35);
      this.normal.spawn({
        x: x + f.x * along + r.x * across, y: 0.3, z: z + f.z * along + r.z * across,
        vx: r.x * side * rnd(0.4, 1.4), vz: r.z * side * rnd(0.4, 1.4),
        life: rnd(1.8, 3.2), size: rnd(0.7, 1.2), sizeEnd: rnd(2.2, 3.4), color: C.foam, alpha: 0.42, drag: 0.8,
      });
    }
  }

  trail(x: number, y: number, z: number): void {
    this.normal.spawn({ x, y, z, vy: 0.3, life: 0.45, size: 0.5, sizeEnd: 1.2, color: C.smoke, alpha: 0.35 });
  }

  bubbles(x: number, z: number, spread: number): void {
    this.normal.spawn({
      x: x + rnd(-spread, spread), y: 0.15, z: z + rnd(-spread, spread),
      vy: rnd(0.2, 0.8), life: rnd(0.8, 1.4), size: rnd(0.4, 0.9), sizeEnd: 0.2, color: C.bubble, alpha: 0.8,
    });
  }

  private emit(seconds: number, rate: number, fn: () => void): void {
    this.emitters.push({ left: seconds, acc: 0, rate, fn });
  }
}
