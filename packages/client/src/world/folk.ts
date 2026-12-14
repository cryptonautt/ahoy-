// Folk: people and creatures drawn from the world models (world/model-library.ts) behind one small interface, so the
// village crowd, the fishermen and the creature camps drive a rigged model (clips) and a statue-like static model
// (a breathing sway) the same way. Positions are the caller's: a figure only animates in place.
import * as THREE from 'three';
import type { VillagerRole } from '@ahoy/shared';
import { hashStr } from './mesher';
import { loadWorldModels, worldModelNow, type ClipName, type WorldModelId, type WorldModelInstance } from './model-library';

/** What a figure is doing. Rigged models map it to a clip; static ones change how they sway. */
export type FolkAct = 'idle' | 'walk' | 'run' | 'look' | 'attack';
const CLIP: Record<FolkAct, ClipName> = { idle: 'Idle', walk: 'Walk', run: 'Run', look: 'LookAround', attack: 'Attack' };

export interface FolkFigure {
  readonly modelId: WorldModelId;
  /** Feet at y = 0, facing +Z. Position, turn and scale this. */
  readonly root: THREE.Group;
  /** Standing height (m) at scale 1. */
  readonly height: number;
  readonly rigged: boolean;
  setAct(act: FolkAct): void;
  /** `t` is any monotonic clock (seconds). */
  update(dt: number, t: number): void;
  dispose(): void;
}

/** A figure of a loaded model, or null if the model is not ready (call loadWorldModels first). */
export function createFolk(modelId: WorldModelId, seed = 0): FolkFigure | null {
  const inst: WorldModelInstance | null = worldModelNow(modelId);
  if (!inst) return null;
  const root = new THREE.Group();
  root.name = `folk:${modelId}`;
  root.add(inst.root);
  const rigged = inst.clips.length > 0;
  let act: FolkAct = 'idle';
  inst.play('Idle', 0);
  // Out of step with its neighbours.
  inst.update(seed * 4);
  inst.setSpeed(0.9 + 0.2 * seed);
  return {
    modelId, root, height: inst.size.y, rigged,
    setAct(next) {
      if (next === act) return;
      act = next;
      // Animals have no Attack clip: they look round instead.
      inst.play(inst.clips.includes(CLIP[next]) ? CLIP[next] : next === 'attack' ? 'LookAround' : 'Idle');
    },
    update(dt, t) {
      if (rigged) { inst.update(dt); return; }
      // No skeleton: breathe, shift weight, and bob along when moving, so it never reads as a statue.
      const m = inst.root, k = t + seed * 20;
      const moving = act === 'walk' || act === 'run';
      const pace = act === 'run' ? 9 : 5.5;
      m.scale.y = 1 + 0.012 * Math.sin(k * 1.7);
      m.rotation.z = moving ? 0.045 * Math.sin(k * pace) : 0.012 * Math.sin(k * 0.9);
      m.rotation.x = moving ? 0.03 : act === 'attack' ? -0.1 + 0.08 * Math.sin(k * 7) : 0.01 * Math.sin(k * 0.6 + 1);
      m.position.y = moving ? Math.abs(Math.sin(k * pace)) * 0.05 * inst.size.y / 2 : 0;
      m.rotation.y = act === 'look' ? 0.5 * Math.sin(k * 0.8) : 0;
    },
    dispose() { root.removeFromParent(); },
  };
}

// ───────── Casting ─────────

/** Who plays each village role. Fishers carry the cutthroat's pole across their shoulders; the hall elder is a dwarf. */
const CAST: Record<VillagerRole, readonly WorldModelId[]> = {
  villager: ['sellsword', 'bounty_hunter', 'harbour_cutthroat', 'crimson_pirate', 'sellsword', 'bounty_hunter', 'dwarf_runesmith'],
  merchant: ['mercenary_captain', 'crimson_pirate'],
  fisher: ['harbour_cutthroat'],
  guard: ['crimson_warlord', 'mercenary_captain'],
  child: ['sellsword', 'bounty_hunter'],
  elder: ['dwarf_runesmith'],
  farmer: ['bounty_hunter', 'crimson_pirate', 'sellsword'],
};

/** The model a villager is drawn with (stable for an id). */
export function villagerModel(id: string, role: VillagerRole): WorldModelId {
  const list = CAST[role];
  return list[Math.min(list.length - 1, Math.floor(hashStr(id, 3) * list.length))];
}

/** Every model the village crowd may need. */
export const VILLAGER_MODELS: readonly WorldModelId[] = [...new Set(Object.values(CAST).flat())];

let villagersLoad: Promise<void> | null = null;
/** Start (or reuse) the load of the villagers' models. */
export function loadVillagerModels(): Promise<void> { return villagersLoad ??= loadWorldModels(VILLAGER_MODELS); }
