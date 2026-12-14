// Client combat controller: turns on-foot key/pointer/touch input into server intents, plays predicted animation and
// reconciles with the server's results. Pure of DOM/THREE: the on-foot owner (onfoot.ts) forwards input here only while
// the player is on foot with no modal open, via handleCombatKey / handleCombatPointer. The server stays authoritative:
// the local cooldown/combo mirror only decides *when to animate*, never whether a hit lands.
import { WEAPONS, WEAPON_FAMILIES, FISTS, FISTS_ID, weaponDef, weaponId, type CombatIntent, type CombatResult, type WeaponDef, type WeaponId, type WeaponFamily } from '@ahoy/shared';
import { attackClip, reloadClip, stancePose, type Clip } from './combat-anim';
import { ACTIONS, controls } from '../state/controls';

export interface CombatPorts {
  send(intent: CombatIntent): void;
  /** Facing/aim in the 0 = +Z, + toward +X convention, or null when not available. */
  aim(): number | null;
  /** True only while the weapons are usable: on land or walking the deck, never at the helm or in the water, no modal open. */
  active(): boolean;
  /** Where the fighter is: 'deck' limits keys to the few that do not clash with ship controls. Absent = 'island'. */
  mode?(): 'island' | 'deck';
  /** Found (single-tier) weapons the player holds, e.g. the Old Rusty Sword. */
  found?(): WeaponId[];
  /** Highest unlocked tier per family (LandProgress.weaponTiers). */
  tiers(): Partial<Record<WeaponFamily, number>>;
  /** The persisted equipped weapon (LandProgress.equipped), used to restore the loadout after a reconnect. */
  equipped?(): WeaponId | undefined;
  /** Animation sinks for the local figure. */
  playClip(clip: Clip): void;
  stopClip(): void;
  setStance(pose: 'guard' | null): void;
  setWeaponProp(w: WeaponDef): void;
  /** Weapon in hand (true) or back in its sheath/holster (false). Optional: headless ports ignore it. */
  setDrawn?(drawn: boolean): void;
  /** Nothing equipped (no owned weapon): clear the carried weapon. */
  clearWeaponProp?(): void;
  /** Open / close the equipment panel (I key). */
  toggleEquipment?(): void;
  /** Called when the server refuses something, so the UI can show why. */
  denied?(reason: string, intent: CombatIntent): void;
}

/** Seconds the weapon stays drawn after the last combat action before it is sheathed again. */
export const SHEATHE_AFTER_SEC = 4;
/** On-foot combat actions (state/controls.ts holds the keys, rebindable in Settings and read at event time). */
export const SLOT_ACTIONS = ['onfoot.slot1', 'onfoot.slot2', 'onfoot.slot3', 'onfoot.slot4', 'onfoot.slot5'] as const;
/** Pointer buttons: 0 = left (attack), 2 = right (guard). */
export const BUTTONS = { attack: 0, guard: 2 } as const;

/** Number-key order: the forgeable families, then the Old Rusty Sword and the Old Rifle. */
const SLOT_FAMILIES = [...WEAPON_FAMILIES, 'sword', 'rifle'] as const;
/** Seconds between two mouse-wheel weapon swaps (a wheel notch fires several events). */
export const WHEEL_SWAP_SEC = 0.18;
/** Ship actions that are dead while walking the deck off a post (world/onboard.ts blocksFire), so a combat action may share their key. */
const DECK_DEAD = new Set(['ship.port', 'ship.starboard', 'ship.bow']);
/** On the ship's deck the ship owns its other keys (the use key F, view, stations 1-5, extract...): a combat action fights
 *  there only when its key is none of them. With the default keys that leaves Guard (Q), Gear (I) and Reload (R). */
export function deckKeyFree(code: string): boolean {
  if (/^(Digit|Numpad)[1-5]$/.test(code)) return false;
  return !ACTIONS.some((a) => !a.id.startsWith('onfoot.') && !DECK_DEAD.has(a.id) && (a.contexts.includes('ship') || a.contexts.includes('ui')) && controls.matches(a.id, code));
}

export class CombatController {
  weapon: WeaponId | null = null;
  private seq = 0;
  private attackHeld = false;
  private guardHeld = false;
  private cooldown = 0;
  private reloadLeft = 0;
  private combo = 0;
  private comboLeft = 0;
  /** Drawn-weapon timer: >0 = in hand. Refreshed by every combat action, sheathes when it runs out. */
  private drawLeft = 0;
  private pending = new Map<number, CombatIntent>();
  constructor(private ports: CombatPorts) {}
  /** Late-bound equipment panel toggle (the panel needs the controller, so it is mounted after it). */
  setToggleEquipment(fn: () => void): void { this.ports.toggleEquipment = fn; }

  /** Best weapon per family the player owns, in dagger / cutlass / deagle slot order. */
  owned(): WeaponId[] {
    const t = this.ports.tiers(); const out: WeaponId[] = [];
    for (const f of WEAPON_FAMILIES) { const tier = t[f] ?? 0; if (tier >= 1) out.push(weaponId(f, Math.min(4, tier) as 1 | 2 | 3 | 4)); }
    for (const id of this.ports.found?.() ?? []) if (WEAPONS[id]) out.push(id);
    return out;
  }
  /** Bare-handed mode: only entered by the FIGHT button while nothing is owned (fists are never in the owned list). */
  private fists = false;
  private def(): WeaponDef | null { return this.weapon ? weaponDef(this.weapon) ?? null : this.fists ? FISTS : null; }
  /** Weapon id in use for display: an owned weapon, FISTS_ID when bare-handed, or null. */
  get activeWeapon(): WeaponId | null { return this.weapon ?? (this.fists ? FISTS_ID : null); }
  private nextSeq(): number { this.seq = (this.seq + 1) % 2 ** 30; return this.seq; }
  private submit(i: CombatIntent): void { this.pending.set(i.seq, i); if (this.pending.size > 32) this.pending.delete(this.pending.keys().next().value as number); this.ports.send(i); }

  /** Ensure a valid current weapon (e.g. after unlocks change). */
  sync(): void {
    const own = this.owned();
    if (own.length === 0) { if (this.weapon) this.ports.clearWeaponProp?.(); this.weapon = null; this.drawLeft = 0; this.ports.setDrawn?.(false); return; }
    this.fists = false;
    if (!this.weapon || !own.includes(this.weapon)) {
      const bare = !this.weapon || this.weapon === FISTS_ID;
      const fam = bare ? undefined : (WEAPONS[this.weapon!]?.family);
      // First choice: the loadout the server saved (survives reconnect / restart), then the same family, then the first owned.
      const saved = bare ? this.ports.equipped?.() : undefined;
      this.weapon = own.find((w) => w === saved) ?? own.find((w) => WEAPONS[w].family === fam) ?? own[0];
      this.ports.setWeaponProp(WEAPONS[this.weapon]);
      this.submit({ t: 'combat_switch', seq: this.nextSeq(), weapon: this.weapon });
    }
  }

  /** Draw (or keep drawn) the weapon; it is sheathed SHEATHE_AFTER_SEC after the last action. */
  private ready(): void {
    const was = this.drawLeft > 0; this.drawLeft = SHEATHE_AFTER_SEC;
    if (!was) this.ports.setDrawn?.(true);
  }
  /** Manual draw / sheathe (draw key, touch button). Needs a weapon; refused mid-attack. */
  toggleDraw(): void {
    if (!this.def()) return;
    if (this.drawLeft > 0) { if (this.attackHeld || this.guardHeld || this.reloadLeft > 0 || this.cooldown > 0) return; this.sheathe(); }
    else this.ready();
  }
  get drawn(): boolean { return this.drawLeft > 0; }
  /** FIGHT button: with fists it punches; with a sheathed weapon it only DRAWS it; with the weapon out it attacks / fires. */
  fightDown(): void {
    if (!this.weapon && this.owned().length === 0 && !this.fists) {
      // First press with empty hands: switch to the built-in fists (the server must know before it accepts a punch).
      this.fists = true; this.combo = 0; this.comboLeft = 0; this.ports.clearWeaponProp?.();
      this.submit({ t: 'combat_switch', seq: this.nextSeq(), weapon: FISTS_ID });
    }
    const w = this.def(); if (!w) return;
    if (w.id !== FISTS_ID && this.drawLeft <= 0) { this.ready(); return; }
    this.attackDown();
  }
  fightUp(): void { this.attackUp(); }
  /** Sheathe now (menus, leaving land, weapon swap). */
  sheathe(): void { if (this.drawLeft > 0) { this.drawLeft = 0; this.ports.setDrawn?.(false); } }

  attackDown(): void { this.attackHeld = true; this.tryAttack(); }
  attackUp(): void { this.attackHeld = false; }
  guardDown(): void {
    const w = this.def(); if (!w || w.blockStaminaCost <= 0 || this.drawLeft <= 0) return;   // a sheathed weapon cannot guard
    this.ready(); this.guardHeld = true; this.ports.setStance(stancePose(w, true));
    this.submit({ t: 'combat_guard', seq: this.nextSeq(), on: true, aim: this.ports.aim() ?? 0 });
  }
  guardUp(): void {
    if (!this.guardHeld) return;
    this.guardHeld = false; this.ports.setStance(null);
    this.submit({ t: 'combat_guard', seq: this.nextSeq(), on: false, aim: this.ports.aim() ?? 0 });
  }
  reload(): void {
    const w = this.def(); if (!w || w.kind !== 'ranged' || this.reloadLeft > 0 || this.drawLeft <= 0) return;
    this.ready(); this.reloadLeft = w.reloadSec; this.ports.playClip(reloadClip(w));
    this.submit({ t: 'combat_reload', seq: this.nextSeq() });
  }
  switchTo(id: WeaponId): void {
    const w = WEAPONS[id]; if (!w || id === this.weapon || !this.owned().includes(id) || this.reloadLeft > 0) return;
    this.weapon = id; this.combo = 0; this.comboLeft = 0; this.cooldown = 0;
    this.guardUp(); this.ports.setWeaponProp(w);
    this.submit({ t: 'combat_switch', seq: this.nextSeq(), weapon: id });
  }
  cycle(dir: 1 | -1): void {
    const own = this.owned(); if (own.length < 2 || !this.weapon) return;
    this.switchTo(own[(own.indexOf(this.weapon) + dir + own.length) % own.length]);
  }

  private tryAttack(): void {
    const w = this.def(); if (!w || this.cooldown > 0 || this.reloadLeft > 0) return;
    const comboIndex = w.kind === 'melee' ? Math.min(this.combo, w.comboLength - 1) : 0;
    this.ready(); this.cooldown = w.attackInterval;
    if (w.kind === 'melee') { if (comboIndex >= w.comboLength - 1) { this.combo = 0; this.comboLeft = 0; } else { this.combo = comboIndex + 1; this.comboLeft = w.comboWindowSec + w.attackInterval; } }
    this.ports.playClip(attackClip(w, comboIndex));
    this.submit({ t: 'combat_attack', seq: this.nextSeq(), weapon: w.id, aim: this.ports.aim() ?? 0 });
  }

  /** Advance timers; auto-repeat while the attack is held. */
  step(dt: number): void {
    this.cooldown = Math.max(0, this.cooldown - dt); this.reloadLeft = Math.max(0, this.reloadLeft - dt);
    if (this.drawLeft > 0) {
      // Held attack / guard / reload keeps the weapon out; otherwise it returns to the sheath after the timeout.
      if (this.attackHeld || this.guardHeld || this.reloadLeft > 0) this.drawLeft = SHEATHE_AFTER_SEC;
      else { this.drawLeft -= dt; if (this.drawLeft <= 0) { this.drawLeft = 0; this.ports.setDrawn?.(false); } }
    }
    if (this.comboLeft > 0) { this.comboLeft -= dt; if (this.comboLeft <= 0) { this.comboLeft = 0; this.combo = 0; } }
    if (!this.ports.active()) { this.attackHeld = false; if (this.guardHeld) this.guardUp(); this.sheathe(); return; }
    if (this.attackHeld) this.tryAttack();
  }

  /** Server verdict. A refused attack cancels its predicted animation and resets the local mirror. */
  onResult(r: CombatResult): void {
    const i = this.pending.get(r.seq); this.pending.delete(r.seq);
    if (r.ok || !i) return;
    if (i.t === 'combat_attack') { this.cooldown = 0; this.combo = 0; this.comboLeft = 0; this.ports.stopClip(); }
    if (i.t === 'combat_reload') { this.reloadLeft = 0; this.ports.stopClip(); }
    if (i.t === 'combat_guard' && i.on) { this.guardHeld = false; this.ports.setStance(null); }
    if (i.t === 'combat_switch' && r.reason === 'locked') this.weapon = null;
    this.ports.denied?.(r.reason, i);
  }

  /** Mouse wheel while the weapon is out: swap weapon (throttled). True when it was used. */
  wheel(dir: 1 | -1, nowSec: number): boolean {
    if (!this.ports.active() || this.drawLeft <= 0 || this.ports.mode?.() === 'deck' || this.owned().length < 2) return false;
    if (nowSec - this.lastWheel >= WHEEL_SWAP_SEC) { this.lastWheel = nowSec; this.cycle(dir); }
    return true;
  }
  private lastWheel = -1e9;

  key(code: string, down: boolean): boolean {
    if (!this.ports.active()) return false;
    const is = (id: string): boolean => controls.matches(id, code);
    if (this.ports.mode?.() === 'deck' && down && !deckKeyFree(code)) return false;
    if (is('onfoot.attack')) { down ? this.fightDown() : this.fightUp(); return true; }   // like the FIGHT button: the first press only draws
    if (is('onfoot.guard')) { down ? this.guardDown() : this.guardUp(); return true; }
    if (is('onfoot.equipment')) { if (down) this.ports.toggleEquipment?.(); return true; }
    if (is('onfoot.draw')) { if (down) this.toggleDraw(); return true; }
    const slot = SLOT_ACTIONS.findIndex((id) => is(id));
    if (!down) return is('onfoot.reload') || is('onfoot.next') || is('onfoot.prev') || slot >= 0;
    if (is('onfoot.reload')) { this.reload(); return true; }
    if (is('onfoot.next')) { this.cycle(1); return true; }
    if (is('onfoot.prev')) { this.cycle(-1); return true; }
    if (slot >= 0) { const fam = SLOT_FAMILIES[slot]; const id = this.owned().find((w) => WEAPONS[w].family === fam); if (id) this.switchTo(id); return true; }
    return false;
  }
  pointer(button: number, down: boolean): boolean {
    if (!this.ports.active() || this.ports.mode?.() === 'deck') return false;   // the deck's mouse belongs to the camera and prompts
    // A stray click never draws the weapon: only the FIGHT button / the attack and draw keys bring it out; the mouse attacks once it is out.
    if (button === BUTTONS.attack) { if (!down) this.attackUp(); else if (this.drawLeft > 0 || this.def()?.id === FISTS_ID) this.attackDown(); return true; }
    if (button === BUTTONS.guard) { down ? this.guardDown() : this.guardUp(); return true; }
    return false;
  }
}

// ───────── singleton surface for the on-foot owner ─────────
let controller: CombatController | null = null;
export function installCombat(ports: CombatPorts): CombatController { controller = new CombatController(ports); return controller; }
export const getCombat = (): CombatController | null => controller;
/** Returns true when the key was consumed by combat (on foot only). */
export function handleCombatKey(code: string, down: boolean): boolean { return controller ? controller.key(code, down) : false; }
export function handleCombatWheel(dir: 1 | -1, nowSec: number): boolean { return controller ? controller.wheel(dir, nowSec) : false; }
export function handleCombatPointer(button: number, down: boolean): boolean { return controller ? controller.pointer(button, down) : false; }
