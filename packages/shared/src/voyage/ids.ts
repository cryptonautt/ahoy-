// Ids for the voyage loop (Tavern Guide chart-fragment chain). One place so a rename is a one-line change.
export const VOYAGE_ITEM = {
  fragTide: 'chart_fragment_tide', fragEmber: 'chart_fragment_ember', fragSalt: 'chart_fragment_salt', fragStorm: 'chart_fragment_storm',
  chart: 'chart_voyage_assembled',
  gearTide: 'gear_tide_charm', gearEmber: 'gear_ember_cannon', gearSalt: 'gear_saltborn_lantern', gearStorm: 'gear_stormcaller_sail',
} as const;
export const VOYAGE_NPC = { guide: 'npc_gullet', fisher: 'npc_old_marrow', quartermaster: 'npc_quartermaster_vess' } as const;
export const VOYAGE_QUEST = { tide: 'q_voyage_tide', ember: 'q_voyage_ember', salt: 'q_voyage_salt', storm: 'q_voyage_storm', final: 'q_voyage_final' } as const;
export const VOYAGE_FLAG = { complete: 'flag_voyage_complete' } as const;
export const VOYAGE_ZONE = { anchorage: 'voyage_sunken_anchorage' } as const;
export const VOYAGE_DIALOGUE = 'dlg_gullet';
export const VOYAGE_GATE = { saltCave: 'gate_saltborn_cave', rumourBarrier: 'gate_rumour_barrier' } as const;
export const VOYAGE_GATE_FLAG = { saltCave: 'flag_salt_cave_open', rumourBarrier: 'flag_rumour_barrier_broken' } as const;
export const VOYAGE_ROD = 'fishing_rod', VOYAGE_BAIT = 'bait';
export const VOYAGE_MERCHANT = { fisher: 'merch_fisher', quartermaster: 'merch_quartermaster' } as const;
