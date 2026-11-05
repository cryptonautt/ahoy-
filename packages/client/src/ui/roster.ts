// Crew roster rows with portraits (X4): used by the HUD crew panel and the NPC crew panel.
// Keyed by crew id: rows are created once and updated in place (snapshots arrive 10×/s).
import { NPC_STATIONS, npcName, type CrewPublic, type Station } from '@ahoy/shared';
import { h, html, setHidden, setText, setTitle, toggleClass } from './dom';
import { ICONS, STATION_INFO } from './content';
import { setPortrait, portrait, type PortraitOwner } from './portrait';

export type RosterStatus = Station | 'idle' | 'overboard';

export interface RosterEntry {
  id: string;
  name: string;
  /** Packed Appearance, or null when unknown (draws a silhouette). */
  look: number | null;
  owner: PortraitOwner;
  status: RosterStatus;
  captain?: boolean;
  you?: boolean;
  npc?: boolean;
}

interface Row { el: HTMLElement; img: HTMLImageElement; name: HTMLElement; st: HTMLElement; badge: HTMLElement; status: string }

export function statusLabel(st: RosterStatus): string {
  if (st === 'idle') return 'Idle';
  if (st === 'overboard') return 'Overboard';
  return STATION_INFO[st]?.label ?? st;
}

/** Sort order for NPC sailors: by station (cannons, repair, bail, fishing, idle), then by their index in the id. */
const NPC_ORDER: Record<string, number> = Object.fromEntries([...NPC_STATIONS, 'idle'].map((s, i) => [s, i]));
function idIndex(id: string): number { const m = /(\d+)$/.exec(id); return m ? Number(m[1]) : 0; }
export function npcEntries(crew: readonly CrewPublic[] | undefined, owner: PortraitOwner): RosterEntry[] {
  return (crew ?? []).filter((c) => c.isNpc)
    .sort((a, b) => (NPC_ORDER[a.station] ?? 9) - (NPC_ORDER[b.station] ?? 9) || idIndex(a.id) - idIndex(b.id))
    .map((c) => ({ id: c.id, name: npcName(c.id), look: c.look, owner, status: c.station, npc: true }));
}

export class RosterList {
  readonly el: HTMLUListElement;
  private rows = new Map<string, Row>();
  private orderKey = '';

  constructor(cls: string, private size: number) {
    this.el = h('ul', `roster ${cls}`);
  }

  get count(): number { return this.rows.size; }

  update(entries: RosterEntry[]): void {
    const seen = new Set<string>();
    for (const e of entries) {
      seen.add(e.id);
      let r = this.rows.get(e.id);
      if (!r) { r = this.makeRow(e); this.rows.set(e.id, r); }
      setPortrait(r.img, e.look, e.owner, this.size);
      setText(r.name, e.you ? `${e.name} (you)` : e.name);
      if (r.status !== e.status) {
        r.status = e.status;
        r.st.className = `crew-station st-${e.status}`;
        setText(r.st, statusLabel(e.status));
      }
      toggleClass(r.el, 'is-you', !!e.you);
      toggleClass(r.el, 'is-captain', !!e.captain);
      setHidden(r.badge, !e.captain);
      setTitle(r.el, `${e.name}${e.captain ? ' — captain' : e.npc ? ' — NPC sailor' : ''} · ${statusLabel(e.status)}`);
    }
    for (const [id, r] of this.rows) if (!seen.has(id)) { r.el.remove(); this.rows.delete(id); }
    const key = entries.map((e) => e.id).join('|');
    if (key !== this.orderKey) {
      this.orderKey = key;
      this.el.append(...entries.map((e) => this.rows.get(e.id)!.el));
    }
  }

  private makeRow(e: RosterEntry): Row {
    const img = portrait(e.look, e.owner, this.size, 'crew-portrait');
    const badge = h('span', 'captain-badge', { title: 'Captain' }, html(ICONS.anchor));
    const name = h('span', 'crew-name');
    const st = h('span', `crew-station st-${e.status}`, null, statusLabel(e.status));
    const el = h('li', `crew-row roster-row ${e.npc ? 'is-npc' : ''}`, null, h('span', 'crew-face', null, img, badge), name, st);
    return { el, img, name, st, badge, status: e.status };
  }
}
