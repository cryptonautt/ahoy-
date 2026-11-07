// Static UI copy and inline SVG icons. Numbers always come from @ahoy/shared.
import { EXTRACTION, FISHING, REPAIR, type FactionId, type NpcStation, type SabotagePublic, type SkillId, type Station } from '@ahoy/shared';
import { MS_TO_KNOTS } from './dom';

/** Faction strengths from GDD §3 (display only — real modifiers live in balance.ts FACTIONS). */
export const FACTION_STRENGTHS: Record<FactionId, string[]> = {
  tide_reavers: ['Fast ships', 'Boarding', 'Close-range fights'],
  ember_fleet: ['Heavy guns', 'Durable hulls', 'Long-range fire'],
  saltborn: ['Quick repairs', 'Better fishing', 'Resource management'],
  stormcallers: ['Mobility', 'Hit-and-run', 'Sabotage'],
};

export const STATION_INFO: Record<Station, { label: string; key: string; hint: string }> = {
  helm: { label: 'Helm', key: '1', hint: 'Steer, set sail & fire the captain guns' },
  cannons: { label: 'Cannons', key: '2', hint: 'Man the broadsides and bow gun' },
  repair: { label: 'Repair', key: '3', hint: 'Patch hull holes to stop the leaks' },
  bail: { label: 'Bail', key: '4', hint: 'Pump flood water out of the hold' },
  fishing: {
    label: 'Fishing',
    key: '5',
    hint: `Catch food & finds — ship under ${Math.round(FISHING.maxSpeed * MS_TO_KNOTS)} kn`,
  },
};

/** v4 station spots (STATION_SPOTS): `spot` names one spot ("2 repair spots"), `at` places a sailor there. */
export const STATION_SPOT: Record<Station, { spot: string; at: string }> = {
  helm: { spot: 'helm', at: 'at the helm' },
  cannons: { spot: 'gun', at: 'at the guns' },
  repair: { spot: 'repair', at: 'at the repair station' },
  bail: { spot: 'bailing', at: 'at the pumps' },
  fishing: { spot: 'fishing', at: 'at the fishing lines' },
};

export const EXTRACT_MAX_KNOTS = Math.round(EXTRACTION.maxSpeed * MS_TO_KNOTS * 10) / 10;

const svg = (body: string, vb = '0 0 24 24') =>
  `<svg class="icon" viewBox="${vb}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICONS: Record<Station | 'coin' | 'anchor' | 'hull' | 'water' | 'ammo' | 'food' | 'crew' | 'cargo' | 'chat' | 'close'
  | 'gear' | 'eye' | 'star' | 'npc' | 'skills' | 'swim' | 'hook' | 'flag' | 'user' | 'sound' | 'mute' | 'trophy' | 'shard', string> = {
  helm: svg('<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M4.9 19.1l2.8-2.8M16.3 7.7l2.8-2.8"/>'),
  cannons: svg('<path d="M3 14l13-6 2 4-13 6z"/><circle cx="8" cy="18" r="3"/><path d="M18 10h3"/>'),
  repair: svg('<path d="M14 4l6 6-3 3-6-6z"/><path d="M11 7l-8 8 3 3 8-8"/>'),
  bail: svg('<path d="M5 8h14l-2 12H7z"/><path d="M7 8c0-3 2.2-5 5-5s5 2 5 5"/><path d="M9 13c1 1 5 1 6 0"/>'),
  fishing: svg('<path d="M14 3v11a4 4 0 1 1-8 0"/><path d="M6 14l-2-2"/><path d="M14 3h4"/>'),
  coin: svg('<circle cx="12" cy="12" r="8"/><path d="M12 7v10M9.5 9.5h4a1.5 1.5 0 0 1 0 3h-3a1.5 1.5 0 0 0 0 3h4"/>'),
  anchor: svg('<circle cx="12" cy="5" r="2"/><path d="M12 7v14M8 11h8M4 14a8 7 0 0 0 16 0"/>'),
  hull: svg('<path d="M3 12h18l-3 7H6z"/><path d="M12 12V3l6 7"/>'),
  water: svg('<path d="M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z"/>'),
  ammo: svg('<circle cx="8" cy="15" r="4"/><circle cx="16" cy="15" r="4"/><circle cx="12" cy="8" r="4"/>'),
  food: svg('<path d="M3 12c3-4 8-5 12-3l5-3-1 6 1 6-5-3c-4 2-9 1-12-3z"/><circle cx="8" cy="11" r="0.8"/>'),
  crew: svg('<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.4"/><path d="M15.5 14.2A5 5 0 0 1 21 19"/>'),
  cargo: svg('<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/>'),
  chat: svg('<path d="M4 5h16v11H9l-5 4z"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  eye: svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  star: svg('<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>'),
  npc: svg('<circle cx="12" cy="7" r="3.2"/><path d="M5 21c0-4 3.1-7 7-7s7 3 7 7"/><path d="M8.6 5.6h6.8"/>'),
  skills: svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  swim: svg('<circle cx="16" cy="6" r="2"/><path d="M3 15c2 1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0"/><path d="M3 19c2 1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0"/><path d="M6 12l4-4 3 2 3-1"/>'),
  hook: svg('<path d="M12 3v10a4 4 0 1 1-8 0"/><path d="M9 6h6M12 3l3 3"/>'),
  flag: svg('<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>'),
  user: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>'),
  sound: svg('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>'),
  mute: svg('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/>'),
  trophy: svg('<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 21h8M9 18h6"/>'),
  shard: svg('<path d="M12 2l6 7-6 13-6-13z"/><path d="M6 9h12M12 2v20"/>'),
};

export const SKILL_INFO: Record<SkillId, { label: string; desc: string }> = {
  sailing: { label: 'Sailing', desc: 'Earned at the helm by distance sailed' },
  gunnery: { label: 'Gunnery', desc: 'Earned by cannon hits and ships sunk' },
  boarding: { label: 'Boarding', desc: 'Earned by steals, sabotage and inspections' },
  fishing: { label: 'Fishing', desc: 'Earned with every catch' },
  repair: { label: 'Repair', desc: 'Earned by patching holes and bailing water' },
};

export const NPC_STATION_LABEL: Record<NpcStation, string> = {
  cannons: 'Cannons', repair: 'Repair', bail: 'Bail', fishing: 'Fishing',
};

export const SABOTAGE_LABEL: Record<SabotagePublic['kind'], string> = {
  mast: 'Mast damaged',
  cannons: 'Cannons fouled',
  helm: 'Helm jammed',
  slow: 'Drag anchor',
  disable_battery: 'Battery spiked',
  flood: 'Leak planted',
};

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export const CARGO_LABEL: Record<string, string> = {
  fish: 'Fish',
  materials: 'Materials',
  trade_goods: 'Trade goods',
  treasure: 'Treasure',
};

export const MERCHANT_ITEM_LABEL: Record<string, { label: string; desc: string }> = {
  ammo: { label: 'Cannonballs', desc: 'One round per unit' },
  food: { label: 'Rations', desc: 'Restocks the food stores' },
  materials: { label: 'Materials', desc: `Hull repairs (Patch: ${REPAIR.patch.materials} → +${Math.round(REPAIR.patch.hullFrac * 100)}% hull). Unused ones are banked for crafting on extraction` },
  repair_kit: { label: 'Repair kit', desc: `Stored aboard, no hold space. An Overhaul uses ${REPAIR.overhaul.kits} kit + ${REPAIR.overhaul.materials} materials: +${Math.round(REPAIR.overhaul.hullFrac * 100)}% hull and seals the worst hole` },
};
