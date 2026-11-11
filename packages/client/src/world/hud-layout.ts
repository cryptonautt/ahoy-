// HUD button geometry, DOM-free (unit-tested in hud-layout.test.ts). world/hud-buttons.ts applies it to the real HUD
// buttons; world/touch.ts draws the editor (Settings → Button layout → Customize).
//
// The player may move the HUD's panel buttons — MAP, CREW, SKILLS, CARGO, REPAIRS and CHAT — anywhere on screen. A
// moved button leaves its toolbar and is placed `position: fixed` at its saved spot (its centre as viewport fractions,
// like the touch controls), saved per HUD layout: compact landscape, compact portrait and roomy (wide keyboard screens,
// where Map / Cargo / Repairs are docked panels and have no button). Buttons never cover gameplay: a spot is clamped
// inside the safe area and pushed to the nearest free place clear of the obstacles (touch controls, the station-bar
// band, the docked panel columns, the buttons that stay in their toolbars and the other moved buttons).
import { hudZone, orientOf, type Box, type TouchPos, type TouchViewport } from './touch-layout';

export const HUD_ITEM_IDS = ['map', 'crew', 'skills', 'cargo', 'repairs', 'chat'] as const;
export type HudItemId = (typeof HUD_ITEM_IDS)[number];
export const HUD_ITEM_LABEL: Record<HudItemId, string> = { map: 'Map', crew: 'Crew', skills: 'Skills', cargo: 'Cargo', repairs: 'Repairs', chat: 'Chat' };

/** Compact HUD (phones, tablets, touch, small windows) per orientation, or the roomy wide-screen HUD. */
export type HudLayoutKey = 'landscape' | 'portrait' | 'roomy';
export const HUD_LAYOUT_KEYS: readonly HudLayoutKey[] = ['landscape', 'portrait', 'roomy'];
export type HudPositions = Partial<Record<HudItemId, TouchPos>>;
export type HudLayoutPrefs = Partial<Record<HudLayoutKey, HudPositions>>;

export function hudLayoutKey(vp: { w: number; h: number }, roomy: boolean): HudLayoutKey { return roomy ? 'roomy' : orientOf(vp); }

/** Free space kept between a moved button and anything it must not cover (px). */
export const HUD_GAP = 4;

/** A region a moved button must keep clear of; `except` = the one item allowed in it (its own default home). */
export interface HudZone { box: Box; label: string; except?: HudItemId }

export const STATION_ZONE_LABEL = 'STATION BAR — KEEP CLEAR';

/** Keyboard screens (no touch controls): the station bar (bottom centre, with its hint / on-board prompt above),
 *  EXTRACT (bottom-right, shows in extraction zones) and the chat input row (bottom-left, opens on Enter). */
export function keyboardZones(vp: TouchViewport): HudZone[] {
  const bottom = vp.h - vp.safe.b;
  const bandW = Math.min(vp.w - vp.safe.l - vp.safe.r - 16, 600), bandH = 150;
  return [
    { box: { left: (vp.w - bandW) / 2, top: bottom - bandH, w: bandW, h: bandH }, label: STATION_ZONE_LABEL },
    { box: { left: vp.w - vp.safe.r - 220, top: bottom - 110, w: 220, h: 110 }, label: 'EXTRACT' },
    { box: { left: vp.safe.l, top: bottom - 60, w: 360, h: 60 }, label: 'CHAT', except: 'chat' },
  ];
}

/** Touch screens: the station band of the touch layout (world/touch-layout hudZone). */
export function touchZones(vp: TouchViewport): HudZone[] {
  return [{ box: hudZone(vp), label: STATION_ZONE_LABEL }];
}

const EPS = 0.01;
export function overlapArea(a: Box, b: Box): number {
  const x = Math.min(a.left + a.w, b.left + b.w) - Math.max(a.left, b.left);
  const y = Math.min(a.top + a.h, b.top + b.h) - Math.max(a.top, b.top);
  return x > 0 && y > 0 ? x * y : 0;
}
const hits = (a: Box, b: Box, gap: number): boolean =>
  Math.min(a.left + a.w, b.left + b.w + gap) - Math.max(a.left, b.left - gap) > EPS &&
  Math.min(a.top + a.h, b.top + b.h + gap) - Math.max(a.top, b.top - gap) > EPS;

/** Keep a box inside the safe viewport (a box larger than the room is pinned to the top-left). */
export function clampToSafe(b: Box, vp: TouchViewport): Box {
  const left = Math.max(vp.safe.l, Math.min(vp.w - vp.safe.r - b.w, b.left));
  const top = Math.max(vp.safe.t, Math.min(vp.h - vp.safe.b - b.h, b.top));
  return { left, top, w: b.w, h: b.h };
}

/** The wanted box, inside the safe area, moved to the nearest spot that keeps `gap` px clear of every obstacle.
 *  The nearest free spot has each coordinate either at the wanted value, flush with an obstacle edge or at the safe
 *  edge, so trying every such pair finds it. With no free spot at all (a screen full of obstacles) the clamped box
 *  is returned and the editor flags the overlap. */
export function placeHudBox(want: Box, vp: TouchViewport, obstacles: readonly Box[], gap = HUD_GAP): Box {
  const c = clampToSafe(want, vp);
  const free = (b: Box) => !obstacles.some((o) => hits(b, o, gap));
  if (free(c)) return c;
  const minX = vp.safe.l, maxX = Math.max(minX, vp.w - vp.safe.r - c.w);
  const minY = vp.safe.t, maxY = Math.max(minY, vp.h - vp.safe.b - c.h);
  const xs = [c.left, minX, maxX], ys = [c.top, minY, maxY];
  for (const o of obstacles) {
    xs.push(o.left - gap - c.w, o.left + o.w + gap);
    ys.push(o.top - gap - c.h, o.top + o.h + gap);
  }
  const inX = xs.filter((x) => x >= minX - EPS && x <= maxX + EPS);
  const inY = ys.filter((y) => y >= minY - EPS && y <= maxY + EPS);
  let best: Box | null = null, bestD = Infinity;
  for (const x of inX) {
    for (const y of inY) {
      const d = (x - want.left) ** 2 + (y - want.top) ** 2;
      if (d >= bestD) continue;
      const b = { left: x, top: y, w: c.w, h: c.h };
      if (free(b)) { best = b; bestD = d; }
    }
  }
  return best ?? c;
}

/** Place the moved buttons one after another (in `order`; the one being dragged goes last so the others keep their
 *  spots): each placed button becomes an obstacle for the next. Zones apply to every item but their `except`. */
export function placeHudItems(
  order: readonly HudItemId[], want: Partial<Record<HudItemId, Box>>, vp: TouchViewport, obstacles: readonly Box[], zones: readonly HudZone[],
): Partial<Record<HudItemId, Box>> {
  const out: Partial<Record<HudItemId, Box>> = {};
  const placed: Box[] = [];
  for (const id of order) {
    const w = want[id];
    if (!w) continue;
    const obs = [...obstacles, ...zones.filter((z) => z.except !== id).map((z) => z.box), ...placed];
    const b = placeHudBox(w, vp, obs);
    out[id] = b;
    placed.push(b);
  }
  return out;
}

/** Saved spot (centre fractions) -> the wanted box of a button of size w × h. */
export function posToBox(pos: TouchPos, w: number, h: number, vp: { w: number; h: number }): Box {
  return { left: pos.x * vp.w - w / 2, top: pos.y * vp.h - h / 2, w, h };
}

/** A box -> its saved spot (centre as viewport fractions, after clamping into the safe area). */
export function hudBoxToPos(b: Box, vp: TouchViewport): TouchPos {
  const c = clampToSafe(b, vp);
  const r = (v: number) => Math.round(v * 10000) / 10000;
  return { x: r((c.left + c.w / 2) / vp.w), y: r((c.top + c.h / 2) / vp.h) };
}

/** Where the editor bar goes: the spot covering the least of the movable items (each overlap weighted, e.g. HUD
 *  buttons above touch controls), preferring the top of the screen, then the middle; so the bar does not hide a
 *  button the player wants to grab. */
export function editorBarSpot(
  vp: TouchViewport, bar: { w: number; h: number }, avoid: readonly { box: Box; weight: number }[],
): { left: number; top: number } {
  const loY = vp.safe.t + 8, hiY = Math.max(loY, vp.h - vp.safe.b - bar.h - 8);
  const loX = vp.safe.l + 8, hiX = Math.max(loX, vp.w - vp.safe.r - bar.w - 8);
  const midX = Math.min(hiX, Math.max(loX, (vp.w - bar.w) / 2));
  // x candidates from the centre outwards, so ties keep the bar centred.
  const xs = [midX];
  for (let d = 8; midX - d >= loX - EPS || midX + d <= hiX + EPS; d += 8) {
    if (midX - d >= loX - EPS) xs.push(midX - d);
    if (midX + d <= hiX + EPS) xs.push(midX + d);
  }
  let best = { left: midX, top: loY }, bestCost = Infinity;
  for (let y = loY; y <= hiY + EPS; y += 4) {
    for (const x of xs) {
      const box = { left: x, top: y, w: bar.w, h: bar.h };
      let cost = 0;
      for (const a of avoid) { cost += overlapArea(box, a.box) * a.weight; if (cost >= bestCost) break; }
      if (cost < bestCost - 0.5) { best = { left: x, top: y }; bestCost = cost; }
      if (bestCost === 0) return { left: Math.round(best.left), top: Math.round(best.top) };
    }
  }
  return { left: Math.round(best.left), top: Math.round(best.top) };
}

// ───────── Saved settings (localStorage is untrusted: keep only well-formed entries) ─────────

function cleanPositions(raw: unknown): HudPositions | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: HudPositions = {};
  for (const id of HUD_ITEM_IDS) {
    const p = (raw as Record<string, unknown>)[id] as { x?: unknown; y?: unknown } | undefined;
    if (p && typeof p.x === 'number' && typeof p.y === 'number' && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      out[id] = { x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) };
    }
  }
  return Object.keys(out).length ? out : undefined;
}

export function sanitizeHudLayout(raw: unknown): HudLayoutPrefs {
  const out: HudLayoutPrefs = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const k of HUD_LAYOUT_KEYS) {
    const p = cleanPositions((raw as Record<string, unknown>)[k]);
    if (p) out[k] = p;
  }
  return out;
}

export function isDefaultHud(prefs: HudLayoutPrefs): boolean {
  return !HUD_LAYOUT_KEYS.some((k) => prefs[k] && Object.keys(prefs[k]!).length > 0);
}
