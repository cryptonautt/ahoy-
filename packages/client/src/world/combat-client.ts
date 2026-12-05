// Client-side combat glue. The integrator creates one CombatClient per session and calls:
//   onResult(r)      for each CombatResult from the server        onEvents(evs)   for each CombatEvent batch
//   onEnemies(views) for each EnemyView snapshot in interest      update(dt, t)  every frame
// and mounts `enemies.group` in the scene and `hud.el` over the canvas (if a `project` function is given).
// On-foot input reaches `controller` through handleCombatKey / handleCombatPointer (ahoy-eb's setCombatHandler).
import type { CombatEvent, CombatIntent, CombatResult, EnemyView, WeaponFamily } from '@ahoy/shared';
import type { Character } from './characters';
import type { Quality } from '../state/store';
import { addHitFeedback, newFx, propFor, reactionClip, stepFx, timeScale } from './combat-anim';
import { CombatController, installCombat } from './combat-input';
import { CombatHud, hudItems, type Project } from './combat-hud';
import { EnemyViews } from './enemies-view';

export interface CombatClientOpts {
  quality: Quality; /** The local player id (a getter, since it is unknown until the welcome message). */ localId: string | (() => string);
  send(i: CombatIntent): void;
  /** The local player's figure (null when not rendered). */
  local(): Character | null;
  /** Position and aim of the on-foot walker, 0 = +Z, + toward +X. */
  walker(): { x: number; z: number; facing: number } | null;
  /** Aim override (camera forward), if better than facing. */
  aim?(): number | null;
  active(): boolean;
  tiers(): Partial<Record<WeaponFamily, number>>;
  groundY?(x: number, z: number): number;
  project?: Project;
  onDenied?(reason: string): void;
}

export class CombatClient {
  readonly enemies: EnemyViews;
  readonly controller: CombatController;
  readonly fx = newFx();
  readonly hud: CombatHud | null;
  constructor(private o: CombatClientOpts) {
    this.enemies = new EnemyViews(o.quality, o.groundY);
    this.hud = o.project && typeof document !== 'undefined' ? new CombatHud() : null;
    this.controller = installCombat({
      send: o.send,
      aim: () => o.aim?.() ?? o.walker()?.facing ?? null,
      active: o.active, tiers: o.tiers,
      playClip: (c) => o.local()?.play(c.pose, c.sec, c.hold),
      stopClip: () => o.local()?.stopPlay(),
      setStance: (s) => { const l = o.local(); if (!l) return; if (s) l.play(s, 3600, true); else l.stopPlay(); },
      setWeaponProp: (w) => o.local()?.setWeapon(propFor(w)),
      denied: (r) => o.onDenied?.(r),
    });
    this.controller.sync();
  }
  onResult(r: CombatResult): void { this.controller.onResult(r); }
  onEnemies(views: readonly EnemyView[]): void { this.enemies.sync(views); }
  onEvents(evs: readonly CombatEvent[]): void {
    const me = typeof this.o.localId === 'function' ? this.o.localId() : this.o.localId;
    for (const ev of evs) {
      this.enemies.onEvent(ev);
      if (ev.t !== 'combat_hit') continue;
      const victimIsMe = ev.targetId === me;
      const pos = victimIsMe ? this.o.walker() : this.enemies.position(ev.targetId);
      if (pos) addHitFeedback(this.fx, ev, pos, ev.attackerId === me, victimIsMe);
      if (victimIsMe) { const r = reactionClip(ev); if (r && !r.hold) this.o.local()?.play(r.pose, r.sec); }
      else if (ev.attackerId !== me && ev.targetKind === 'enemy') { /* ally hit: enemy reaction already played */ }
    }
  }
  /** Screen shake amount 0..1 for the camera owner to apply. */
  get shake(): number { return this.fx.shake; }
  update(dt: number, t: number, project?: Project): void {
    this.controller.sync();
    const scaled = dt * timeScale(this.fx);
    this.controller.step(dt);
    this.enemies.update(scaled, t);
    stepFx(this.fx, dt);
    const p = project ?? this.o.project;
    if (this.hud && p) this.hud.render(hudItems(this.fx, this.enemies.views(), (id) => this.enemies.position(id), p));
  }
  dispose(): void { this.enemies.dispose(); this.hud?.dispose(); }
}
