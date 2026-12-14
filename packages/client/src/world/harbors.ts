// Faction harbors (from store.harbors, falling back to balance defaults) and the lobby's moored ship.
import { FIXED_QUALITY } from './quality';
import * as THREE from 'three';
import {
  FACTION_IDS, HARBOR_POSITIONS, HARBOR_RADIUS, SHIP_CLASSES, SHIP_CLASS_ORDER, defaultLook, npcLook,
  type FactionId, type HarborPublic, type ShipClassId,
} from '@ahoy/shared';
import type { Store } from '../state/store';
import type { Character, Pose } from './characters';
import { createCrewCharacter, crewModel } from './characters/model-character';
import { referenceFor, referenceSpec, useReferenceCast, type ReferenceId } from './characters/reference-cast';
import type { WorldModelId } from './model-library';
import { DeckCrew, type CrewSpec } from './crew';
import { HarborVisual } from './props';
import { NPC_TRADE, walkPlaceAt, type Stops } from '@ahoy/shared';
import { npcNowMs } from './npc-clock';
import { ShipVisual } from './ships';

function defaultHarbors(): HarborPublic[] {
  return FACTION_IDS.map((f) => ({ faction: f, x: HARBOR_POSITIONS[f].x, z: HARBOR_POSITIONS[f].z, radius: HARBOR_RADIUS }));
}

/** Stops on a faction pier for a harbor hand whose post is (x, z): two errands up the boards, the shore end to eat and sleep. */
function pierStops(id: string, x: number, z: number): Stops {
  const post = { x, z };
  const along = (zz: number) => ({ x: x * 0.4, z: zz });
  return { post, errands: [along(Math.min(-14, z + 12)), along(Math.max(-52, z - 11))], social: { x: 2.2, z: -9 }, home: { x: -2.2 - (id.length % 3), z: -7 }, face: { x: 0, z: 0 } };
}

export class HarborLayer {
  private visuals = new Map<FactionId, HarborVisual>();
  private cast: { character: Character; harbor: HarborVisual; id: string; stops: Stops; pose: string }[] = [];
  private sig = '';

  constructor(private scene: THREE.Scene) {}

  sync(store: Store): void {
    const list = store.harbors.length ? store.harbors : defaultHarbors();
    const sig = list.map((h) => `${h.faction}:${h.x}:${h.z}:${h.radius}`).join('|');
    if (sig === this.sig) return;
    this.sig = sig;
    for (const c of this.cast) c.character.dispose();
    this.cast = [];
    for (const v of this.visuals.values()) v.root.removeFromParent();
    this.visuals.clear();
    for (const h of list) {
      const v = new HarborVisual(h.faction, h.x, h.z, h.radius);
      this.scene.add(v.root);
      this.visuals.set(h.faction, v);
      if (useReferenceCast()) {
        // Harbor folk on the pier (site space: pier along -Z at x = 0, deck top y = 1.85, T-head at z ≈ -56 spanning
        // x ±7; the lobby ship moors to the T-head's +X side and the lobby camera looks in from about (20, -62)).
        // Each is played by a rigged world model (incoming-models/characters-animated) once it has loaded; the
        // code-built reference figure shows until then and wherever models cannot load.
        const cast: { id: ReferenceId; model: WorldModelId; x: number; z: number; yaw: number; pose: Pose }[] = [
          { id: 'harbor-quartermaster', model: 'mercenary_captain', x: 5.2, z: -55.3, yaw: 2.0, pose: 'idle' },        // T-head by the moored ship
          { id: 'shipwright-repair-master', model: 'dwarf_runesmith', x: 1.6, z: -45, yaw: Math.PI / 2, pose: 'repair' }, // pier edge, facing the hull
          { id: 'fisher-deckhand', model: 'harbour_cutthroat', x: -4.6, z: -57.3, yaw: Math.PI, pose: 'fishing' },    // T-head seaward edge
          { id: 'tavern-guide', model: 'sellsword', x: -1.0, z: -38, yaw: 2.4, pose: 'wave' },                // greeting arrivals mid-pier
          { id: referenceFor('crew', h.faction, 0), model: crewModel('crew', h.faction, 0), x: -1.2, z: -27, yaw: 2.4, pose: 'idle' }, // a faction hand by the crates
        ];
        cast.forEach(({ id, model, x, z, yaw, pose }) => {
          const spec = referenceSpec(id);
          const character = createCrewCharacter({ look: 0, role: spec.role, owner: spec.owner, quality: 'medium', referenceId: id }, model);
          character.root.position.set(x, 1.85, z);
          character.root.rotation.y = yaw;
          character.setPose(pose);
          v.characterSite.add(character.root);
          this.cast.push({ character, harbor: v, id: `${h.faction}:${id}`, stops: pierStops(id, x, z), pose: '' });
        });
      }
    }
  }

  get(f: FactionId): HarborVisual | undefined { return this.visuals.get(f); }

  animate(t: number, dt = 0, focus?: THREE.Vector3): void {
    for (const v of this.visuals.values()) v.animate(t);
    for (const c of this.cast) {
      const near = !focus || Math.hypot(c.harbor.mooring.x-focus.x, c.harbor.mooring.z-focus.z) < 220;
      c.character.root.visible = near;
      if (near) {
        // A working day on the pier: errands up and down the boards, lunch and the evening at the pier's shore end,
        // the night ashore (the pier is site space: along -Z from the island).
        const trade = NPC_TRADE[c.id.slice(c.id.indexOf(':') + 1)] ?? 'quartermaster';
        const w = walkPlaceAt(c.id, trade, c.stops, npcNowMs());
        c.character.root.position.set(w.x, 1.85, w.z);
        c.character.root.rotation.y = w.yaw;
        const pose: Pose = w.moving ? 'walk' : (w.doing as Pose);
        if (pose !== c.pose) { c.pose = pose; c.character.setPose(pose); }
      }
      if (near) c.character.update(dt,t);
    }
  }
}

/** Lobby showcase (K4): the captain waves, then idles; the wave repeats every WAVE_CYCLE s and on every look change. */
const WAVE_SEC = 2.8;
const WAVE_CYCLE = 14;
/** The camera views the moored ship from its starboard bow quarter (the pier lies to port). */
const VIEW_YAW = -0.6;

/** The ship shown moored in the lobby: the player's best owned class at their faction's dock, with your captain aboard. */
export class LobbyShip {
  private vis: ShipVisual | null = null;
  private key = '';
  private crew: DeckCrew | null = null;
  private look = -1;
  private waveAt = 0;
  private tmp = new THREE.Vector3();
  /** Focus point for the orbit camera; `subject` = the captain's chest (world), framed by the lobby camera. */
  readonly focus: { x: number; z: number; length: number; yaw: number | undefined; subject: THREE.Vector3 | null } = { x: 0, z: 0, length: 10, yaw: undefined, subject: null };

  constructor(private scene: THREE.Scene) {}

  update(store: Store, harbors: HarborLayer, t: number, dt: number): void {
    const p = store.profile;
    const faction = p?.faction ?? null;
    let cls: ShipClassId = 'light_skiff';
    for (const c of SHIP_CLASS_ORDER) if (p?.ownedShips.includes(c)) cls = c;
    cls = store.previewShipClass ?? cls;
    const key = `${cls}|${faction ?? '-'}|${store.selectedShipDesign}`;
    if (key !== this.key) {
      this.key = key;
      this.crew?.dispose();
      this.vis?.dispose();
      this.vis = ShipVisual.forClass(cls, faction ? { kind: 'faction', faction } : { kind: 'neutral' }, store.selectedShipDesign);
      this.vis.setSail(1, true);
      this.scene.add(this.vis.root);
      this.crew = new DeckCrew(this.vis, 3);
    }
    const vis = this.vis!;
    const moor = faction ? harbors.get(faction)?.mooringFor(SHIP_CLASSES[cls].beam) : undefined;
    const x = moor?.x ?? 0, z = moor?.z ?? 0, heading = moor?.heading ?? 0.4;
    vis.root.visible = true;
    vis.root.position.set(x, 0, z);
    vis.root.rotation.y = heading;
    vis.animate(t, dt, 0, 0, 0);
    this.focus.x = x; this.focus.z = z; this.focus.length = vis.length;
    // Moored heading points from the island toward the harbor. View from the starboard bow quarter: open water behind
    // the camera, the pier on the far side, the lighthouse island in the background, the captain facing us.
    this.focus.yaw = heading + VIEW_YAW;

    // Showcase crew: your captain (live wardrobe preview) + two NPC sailors at the helm and the rail.
    const look = store.previewLook ?? p?.look ?? defaultLook(store.playerId ?? 'guest');
    if (look !== this.look) { this.look = look; this.waveAt = t; }
    const since = t - this.waveAt;
    const pose: Pose = since % WAVE_CYCLE < WAVE_SEC ? 'wave' : 'idle';
    const owner = faction ?? 'npc';
    const specs: CrewSpec[] = [
      { id: 'lobby:captain', look, role: 'captain', owner, station: 'showcase', pose, priority: 0 },
      { id: 'lobby:npc0', look: npcLook('lobby:npc0', 'npc_sailor'), role: 'npc_sailor', owner, station: 'helm', priority: 1 },
      { id: 'lobby:npc1', look: npcLook('lobby:npc1', 'npc_sailor'), role: 'npc_sailor', owner, station: 'fishing', priority: 2 },
    ];
    const crew = this.crew!;
    crew.setSpecs(specs, true);
    crew.update({ t, dt, fade: 1, shown: 3, quality: FIXED_QUALITY });
    const sp = vis.layout.showcase;
    vis.root.updateMatrixWorld();
    this.focus.subject = store.previewShipClass && store.previewLook === null ? null : vis.root.localToWorld(this.tmp.set(sp.x, sp.y + 1.3, sp.z));
  }

  hide(): void { if (this.vis) this.vis.root.visible = false; }
}
