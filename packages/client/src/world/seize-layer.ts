// Perfect-centre SABOTAGE seize, drawn: the boarding party gathers at its own ship's rail, leaps across, fights the
// enemy crew (cutlass swings, sparks on every clash, hit reactions, defenders falling flat), cheers, then crosses back.
// Positions and poses come from the pure choreography (world/seize-choreo.ts) of ShipPublic.seize, so every client
// draws the same fight. The ships themselves are moved by the server (the home ship glides alongside).
import * as THREE from 'three';
import { defaultLook, type FactionId, type SeizePublic, type ShipPublic } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { createCharacter, type Character } from './characters';
import { createCrewCharacter } from './characters/model-character';
import type { Effects } from './effects';
import { seizeActors, type ActorState } from './seize-choreo';
import type { ShipRef } from './swimmers';

const LEAP_ARC = 1.9;
const CLASH_EVERY = 0.75;
const FADE_OUT_SEC = 0.6;

interface Fig { char: Character; alpha: number; phase: number; beat: number }
interface Entry {
  key: string;
  seize: SeizePublic;
  /** Local sequence clock (s), re-synced to the server's whenever a snapshot changes it. */
  sec: number;
  serverSec: number;
  figs: Map<string, Fig>;
  /** >0 while fading out after the seize left the snapshot. */
  leaving: number;
  /** Last actor states (kept to fade out in place). */
  last: ActorState[];
}

export interface SeizeFrame {
  t: number; dt: number;
  quality: Quality;
  myPlayerId: string | null;
  ship: (id: string) => ShipRef | null;
  /** Faction of a ship id from the snapshot (boarding party colours). */
  factionOf: (id: string) => FactionId | 'npc' | null;
  fx: Effects;
}

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), q = new THREE.Quaternion(), qYaw = new THREE.Quaternion(), qFall = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0), RIGHT = new THREE.Vector3(1, 0, 0);

export class SeizeLayer {
  private entries = new Map<string, Entry>();

  constructor(private scene: THREE.Scene) {}

  /** True while a seize is being drawn on this target ship (its own generated deck crew is hidden meanwhile). */
  active(shipId: string): boolean { return this.entries.has(shipId); }

  update(ships: readonly ShipPublic[], f: SeizeFrame): void {
    const seen = new Set<string>();
    for (const s of ships) {
      if (!s.seize) continue;
      seen.add(s.id);
      let e = this.entries.get(s.id);
      const key = `${s.seize.byPlayerId}:${s.seize.seed}`;
      if (e && e.key !== key) { this.remove(s.id); e = undefined; }
      if (!e) {
        e = { key, seize: s.seize, sec: s.seize.sec, serverSec: s.seize.sec, figs: new Map(), leaving: 0, last: [] };
        this.entries.set(s.id, e);
      }
      e.leaving = 0;
      e.seize = s.seize;
      if (s.seize.sec !== e.serverSec) {
        e.serverSec = s.seize.sec;
        // Follow the server clock; small drifts are eased out instead of snapping the figures.
        const err = s.seize.sec - e.sec;
        e.sec = Math.abs(err) > 0.6 ? s.seize.sec : e.sec + err * 0.35;
      }
      e.sec += f.dt;
      this.draw(s.id, e, f);
    }
    for (const [id, e] of this.entries) {
      if (seen.has(id)) continue;
      // The prize left the world (taken) or interest range: let the figures fade where they are.
      if (e.leaving <= 0) e.leaving = FADE_OUT_SEC;
      e.leaving -= f.dt;
      e.sec += f.dt;
      if (e.leaving <= 0 || !f.ship(id)) { this.remove(id); continue; }
      this.draw(id, e, f, e.leaving / FADE_OUT_SEC);
    }
  }

  private figFor(e: Entry, a: ActorState, f: SeizeFrame): Fig {
    let fig = e.figs.get(a.id);
    if (fig) return fig;
    const s = e.seize;
    const owner: FactionId | 'npc' = a.team === 'def' ? 'npc' : (f.factionOf(s.homeShipId) ?? 'npc');
    const look = a.leader ? (s.look > 0 ? s.look : defaultLook(s.byPlayerId)) : defaultLook(`${s.byPlayerId}:${s.seed}:${a.id}`);
    const own = a.leader && s.byPlayerId === f.myPlayerId;
    const char = createCrewCharacter({ look, role: a.leader ? 'captain' : a.team === 'def' ? 'smuggler' : 'crew', owner, quality: f.quality, own });
    if (own) char.setOwn(true);
    this.scene.add(char.root);
    let h = 0; for (const ch of a.id) h = (h * 31 + ch.charCodeAt(0)) | 0;
    fig = { char, alpha: -1, phase: (Math.abs(h) % 97) / 97, beat: -1 };
    e.figs.set(a.id, fig);
    return fig;
  }

  private draw(targetId: string, e: Entry, f: SeizeFrame, fadeMul = 1): void {
    const target = f.ship(targetId);
    if (!target) return;
    const home = f.ship(e.seize.homeShipId);
    const tv = target.vis;
    const dims = {
      length: tv.length, halfBeam: tv.halfBeamAt(0),
      homeLength: home?.vis.length ?? tv.length, homeHalfBeam: home ? home.vis.halfBeamAt(0) : tv.halfBeamAt(0),
    };
    const actors = fadeMul < 1 && e.last.length ? e.last : seizeActors(e.seize, e.sec, dims);
    e.last = actors;
    tv.body.updateMatrixWorld(true);
    home?.vis.body.updateMatrixWorld(true);
    const pos = new Map<string, THREE.Vector3>();
    for (const a of actors) {
      const fig = this.figFor(e, a, f);
      const root = fig.char.root;
      const alpha = Math.max(0, Math.min(1, a.alpha * fadeMul));
      if (alpha !== fig.alpha) { fig.alpha = alpha; fig.char.setFade(alpha); }
      root.visible = alpha > 0.01;
      if (!root.visible) continue;
      // Position: on the target deck, on the home deck, or along a leap between the two.
      const onTarget = (x: number, z: number, out: THREE.Vector3) => tv.body.localToWorld(out.set(x, tv.deckAt(z), z));
      const onHome = (x: number, z: number, out: THREE.Vector3) => home
        ? home.vis.body.localToWorld(out.set(x, home.vis.deckAt(z), z))
        : onTarget(e.seize.side * (dims.halfBeam + 3), z, out);
      if (a.mode === 'deck' || a.mode === 'down') {
        onTarget(a.x, a.z, root.position);
        if (a.mode === 'down') root.position.y += 0.12 * a.fall;
      } else if (a.leap) {
        onHome(a.leap.homeX, a.leap.homeZ, tmp);
        onTarget(a.x, a.z, tmp2);
        const k = a.mode === 'leap' ? Math.min(1, Math.max(0, a.leap.k)) : a.mode === 'gone' ? 1 : 0;
        const from = a.leap.dir === 'in' ? tmp : tmp2, to = a.leap.dir === 'in' ? tmp2 : tmp;
        root.position.copy(from).lerp(to, k);
        root.position.y += Math.sin(Math.PI * k) * LEAP_ARC;
      }
      // Orientation: the target deck's tilt (bob/roll), the actor's yaw, and a backward topple for the fallen.
      tv.body.getWorldQuaternion(q);
      qYaw.setFromAxisAngle(UP, a.yaw);
      root.quaternion.copy(q).multiply(qYaw);
      if (a.mode === 'down') root.quaternion.multiply(qFall.setFromAxisAngle(RIGHT, -Math.PI / 2 * a.fall));
      // A fallen defender keeps the doubled-over 'hurt' body, toppled flat about the feet ('defeated' is a water pose
      // that hangs below its root, so switching to it would make the body jump).
      const pose = a.mode === 'down' ? 'hurt' : a.pose;
      fig.char.setPose(pose);
      fig.char.update(f.dt, f.t);
      pos.set(a.id, root.position);
    }
    // Blades meeting: sparks between duellists on a steady, per-fighter rhythm.
    if (fadeMul >= 1) for (const a of actors) {
      if (a.team !== 'att' || !a.foe || a.pose !== 'attack') continue;
      const fig = e.figs.get(a.id)!, me = pos.get(a.id), foe = pos.get(a.foe);
      if (!me || !foe) continue;
      const beat = Math.floor(e.sec / CLASH_EVERY + fig.phase);
      if (beat === fig.beat) continue;
      const first = fig.beat < 0;
      fig.beat = beat;
      if (first) continue;
      tmp.copy(me).add(foe).multiplyScalar(0.5);
      f.fx.sparks(tmp.x, tmp.y + 1.35, tmp.z, 7, undefined, 2.5);
    }
  }

  private remove(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    for (const fig of e.figs.values()) { fig.char.root.removeFromParent(); fig.char.dispose(); }
    this.entries.delete(id);
  }

  clear(): void { for (const id of [...this.entries.keys()]) this.remove(id); }
}
