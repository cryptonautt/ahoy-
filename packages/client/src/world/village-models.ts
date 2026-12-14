// The village's buildings as models: the Blender set (env-models.ts buildings.glb) with the stilt houses, the old hall
// and the curing rack from the world models (model-library.ts) laid over it. Both are optional; a kind without a
// model keeps its code-built shape (world/settlements.ts).
import { loadBuildingModels, type BuildingModel, type BuildingModels } from './env-models';
import { loadWorldModels, worldModelTriangles, type WorldModelId } from './model-library';

/**
 * Building kind (settlements.ts buildingModelKey) → the world models that may stand in for it. `tall` is how many
 * times the building's wall height the whole model stands (a house's `h` is its walls only; these models carry their
 * roof and stilts).
 */
const STAND_INS: Record<string, { ids: readonly WorldModelId[]; tall: number }> = {
  house_thatch: { ids: ['rusty_house_a', 'rusty_house_b', 'rusty_house_c'], tall: 2.15 },
  house_tile: { ids: ['rusty_house_c', 'rusty_house_a', 'rusty_house_b'], tall: 2.15 },
  hut: { ids: ['rusty_house_b', 'rusty_house_c'], tall: 1.9 },
  longhouse: { ids: ['prehistoric_house'], tall: 1.75 },
  fishing_rack: { ids: ['meat_rail'], tall: 1.15 },
};
const IDS = [...new Set(Object.values(STAND_INS).flatMap(s => s.ids))];

function standIn(id: WorldModelId, tall: number): BuildingModel | null {
  const t = worldModelTriangles(id);
  if (!t) return null;
  return { name: id, w: t.size.x, d: t.size.z, h: t.size.y / tall, parts: [{ slot: 'solid', detail: 0, pos: t.pos, col: t.col }] };
}

let promise: Promise<BuildingModels | null> | null = null;
let ready: BuildingModels | null | undefined;

/** Start (or reuse) the load of every building model. Resolves to null when there are none. */
export function loadVillageModels(): Promise<BuildingModels | null> {
  promise ??= Promise.all([loadBuildingModels(), loadWorldModels(IDS)]).then(([base]) => {
    const out: BuildingModels = new Map(base ?? []);
    for (const [key, s] of Object.entries(STAND_INS)) {
      const list = s.ids.map(id => standIn(id, s.tall)).filter((m): m is BuildingModel => !!m);
      if (list.length) out.set(key, list);
    }
    ready = out.size ? out : null;
    return ready;
  });
  return promise;
}
/** The building models if already loaded, null if there are none, undefined while loading (or before the first load). */
export function villageModelsNow(): BuildingModels | null | undefined { return ready; }
