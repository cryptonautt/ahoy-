// Tavern rest points: the door of every village tavern.
import { ISLANDS } from '../islands.js';
import { doorOf, islandLayout } from '../settlements.js';

export interface RestPoint { id: string; islandId: string; name: string; x: number; z: number }
let memo: RestPoint[] | null = null;
export function restPoints(): RestPoint[] {
  if (memo) return memo;
  const out: RestPoint[] = [];
  for (const def of ISLANDS) {
    const v = islandLayout(def).settlements[0];
    const b = v?.buildings.find(x => x.kind === 'tavern');
    if (!v || !b) continue;
    const d = doorOf(b);
    out.push({ id: `rest_${def.id}`, islandId: def.id, name: `${v.name} tavern`, x: d.x, z: d.z });
  }
  return (memo = out);
}
export const restPointById = (id: string): RestPoint | undefined => restPoints().find(r => r.id === id);
