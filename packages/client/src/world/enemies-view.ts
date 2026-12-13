// Renders server-authoritative enemies as procedural characters and animates them from snapshots + combat events.
// One SkinnedMesh draw call per enemy (+1 for the held prop), nothing new in the graphics budget; far enemies drop to
// the existing figure LOD. The server decides everything; this only smooths positions and picks clips.
import * as THREE from 'three';
import { ENEMIES, type CombatEvent, type EnemyView, type HitEvent } from '@ahoy/shared';
import { createCharacter, type Character, type Pose } from './characters';
import { NpcLoco } from './characters/npc-loco';
import { AnimalFigure } from './animal-figure';
import { enemyAttackClip, enemyLook, kitProp, reactionClip, type Clip } from './combat-anim';
import type { Quality } from '../state/store';

/** Pose to hold per AI state (clips from events layer on top). */
export function poseForState(s: EnemyView['state'], moving: boolean, fast: boolean, ranged = false): Pose {
  switch (s) {
    case 'idle': return moving ? 'walk' : 'idle';
    case 'alert': return 'guard';
    case 'approach': case 'reposition': case 'retreat': return moving ? (fast ? 'run' : 'walk') : 'guard';
    case 'investigate': case 'return': return moving ? 'walk' : 'idle';
    case 'block': return 'guard';
    case 'attack': return ranged ? 'aim' : 'guard';
    case 'stagger': return 'stagger';
    case 'dead': return 'fall';
  }
}

interface Entry { loco?: NpcLoco; id: string; ch: Character; target: THREE.Vector3; heading: number; view: EnemyView; scale: number; flash: number; dying: boolean; vel: number; /** A clip waiting for its delay (ranged enemies fire after aiming). */ queued: { left: number; clip: Clip } | null }

export class EnemyViews {
  readonly group = new THREE.Group();
  private entries = new Map<string, Entry>();
  /** Terrain height under (x, z); islands are not flat. */
  constructor(private quality: Quality, private groundY: (x: number, z: number) => number = () => 0) { this.group.name = 'enemies'; }

  count(): number { return this.entries.size; }
  has(id: string): boolean { return this.entries.has(id); }
  /** Reconcile with the latest interest-range snapshot. */
  sync(views: readonly EnemyView[]): void {
    const seen = new Set<string>();
    for (const v of views) {
      seen.add(v.id);
      let e = this.entries.get(v.id);
      if (!e) e = this.spawn(v);
      e.view = v;
      e.target.set(v.x, this.groundY(v.x, v.z), v.z); e.heading = v.heading;
      if (v.state === 'dead' && !e.dying) { e.dying = true; e.ch.play('fall', 1.1, true); }
      else if (v.state !== 'dead' && e.dying) { e.dying = false; e.ch.stopPlay(); } // respawned under the same id
    }
    for (const [id, e] of this.entries) if (!seen.has(id)) this.remove(id, e);
  }
  private spawn(v: EnemyView): Entry {
    const def = ENEMIES[v.archetype];
    // Wildlife is drawn as the animal; everyone else as a procedural humanoid. AnimalFigure implements the slice of Character used here.
    const ch = def.kit.animal ? new AnimalFigure(def.kit.animal, v.id.length * 31 + v.id.charCodeAt(v.id.length - 1)) as unknown as Character : createCharacter({ look: enemyLook(v.id, def.kit), role: 'npc_sailor', owner: 'npc', quality: this.quality });
    ch.setWeapon(kitProp(def.kit));
    ch.root.scale.setScalar(def.kit.scale);
    ch.root.position.set(v.x, this.groundY(v.x, v.z), v.z); ch.root.rotation.y = v.heading;
    this.group.add(ch.root);
    const e: Entry = { id: v.id, ch, target: new THREE.Vector3(v.x, ch.root.position.y, v.z), heading: v.heading, view: v, scale: def.kit.scale, flash: 0, dying: false, vel: 0, queued: null };
    this.entries.set(v.id, e);
    return e;
  }
  private remove(id: string, e: Entry): void { this.group.remove(e.ch.root); e.ch.dispose(); this.entries.delete(id); }

  /** Telegraphs and reactions. `localId` is the local player's id (hits on them aren't enemy reactions). */
  onEvent(ev: CombatEvent): void {
    if (ev.t === 'combat_telegraph') {
      const e = this.entries.get(ev.enemyId); if (!e) return;
      const a = ENEMIES[e.view.archetype].attacks.find((x) => x.id === ev.attackId);
      const clip = a ? enemyAttackClip(a) : { pose: 'slash' as Pose, sec: ev.windupSec / 0.4 };
      if (clip.delay) e.queued = { left: clip.delay, clip }; else e.ch.play(...clipArgs(clip));
    } else if (ev.t === 'combat_hit') this.onHit(ev);
    else if (ev.t === 'combat_enemy_died') { const e = this.entries.get(ev.enemyId); if (e && !e.dying) { e.dying = true; e.ch.play('fall', 1.1, true); } }
  }
  private onHit(h: HitEvent): void {
    if (h.targetKind === 'enemy') {
      const e = this.entries.get(h.targetId); if (!e) return;
      if (h.damage > 0) e.flash = 0.12;
      const r = reactionClip(h); if (r && !e.dying) { e.queued = null; e.ch.play(...clipArgs(r)); }
    } else {
      // The enemy's attack was parried: it recoils.
      const e = this.entries.get(h.attackerId); if (e && h.parried) e.ch.play('stagger', 0.8);
    }
  }
  /** World position (x, z) of an enemy, for float text / health bars. */
  position(id: string): { x: number; y: number; z: number } | null {
    const e = this.entries.get(id); return e ? { x: e.ch.root.position.x, y: e.ch.root.position.y + e.ch.height * e.scale, z: e.ch.root.position.z } : null;
  }
  /** The one-shot clip currently playing on an enemy (tests / debugging). */
  playingOf(id: string): Pose | null { return this.entries.get(id)?.ch.playing() ?? null; }
  views(): EnemyView[] { return [...this.entries.values()].map((e) => e.view); }

  update(dt: number, t: number): void {
    const k = 1 - Math.exp(-12 * dt);
    for (const e of this.entries.values()) {
      const r = e.ch.root, before = r.position.clone();
      r.position.lerp(e.target, k);
      let d = e.heading - r.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); r.rotation.y += d * k;
      e.vel = dt > 0 ? before.distanceTo(r.position) / dt : 0;
      if (e.queued) { e.queued.left -= dt; if (e.queued.left <= 0) { const c = e.queued.clip; e.queued = null; if (!e.dying) e.ch.play(...clipArgs(c)); } }
      if (!e.dying && !e.ch.playing()) e.ch.setPose(poseForState(e.view.state, e.vel > 0.3, e.vel > 3.2, ENEMIES[e.view.archetype].preferredDist > 0));
      e.flash = Math.max(0, e.flash - dt);
      (e.loco ??= new NpcLoco(this.groundY)).apply(e.ch, r.position.x, r.position.z, r.position.y, r.rotation.y, e.vel, dt, e.scale);
      e.ch.update(dt, t);
    }
  }
  /** 0..1 white-flash amount for a hit enemy (the host material can use it). */
  flash(id: string): number { return this.entries.get(id)?.flash ?? 0; }
  dispose(): void { for (const [id, e] of [...this.entries]) this.remove(id, e); }
}
const clipArgs = (c: { pose: Pose; sec: number; hold?: boolean }): [Pose, number, boolean] => [c.pose, c.sec, !!c.hold];
