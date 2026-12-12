// Settlement arrival toasts: when the local swimmer walks into a village or hamlet (shared settlementAt) its name is
// announced once per approach. Leaving and coming back announces it again.
import { islandById, settlementAt, type Settlement } from '@ahoy/shared';
import type { Store } from '../state/store';

/** The toast text for a settlement: its name, what it is and which island it is on. */
export function arrivalText(s: Pick<Settlement, 'name' | 'kind' | 'islandId'>): string {
  const island = islandById(s.islandId)?.name ?? 'the island';
  return s.kind === 'village' ? `${s.name}: the village of ${island}. Walk the square, find the tavern and the market.` : s.kind === 'landing' ? `${s.name}: a landing on ${island}. A merchant's shed, a campfire and a castaway who knows the island.` : `${s.name}: a small settlement on ${island}.`;
}

/** Given the settlement id you were in last frame and where you are now, say whether to announce something. */
export function nextArrival(lastId: string | null, x: number, z: number): { id: string | null; announce: Settlement | null } {
  const s = settlementAt(x, z);
  const id = s?.id ?? null;
  return { id, announce: s && id !== lastId ? s : null };
}

export class SettlementToasts {
  private last: string | null = null;
  constructor(private store: Store) {}

  update(): void {
    const s = this.store;
    const sw = s.mode === 'sea' ? s.snapshot?.you?.swimmer : undefined;
    if (!sw || !sw.ashore) { this.last = null; return; }
    const r = nextArrival(this.last, sw.x, sw.z);
    this.last = r.id;
    if (r.announce) s.toast(arrivalText(r.announce), 'info');
  }
}
