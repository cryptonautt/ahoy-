// Touch-control geometry, DOM-free (unit-tested in touch-layout.test.ts). world/touch.ts renders it.
//
// Every on-screen control is one movable item. Its default spot comes from TOUCH_LAYOUTS (px from the bottom-left or
// bottom-right corner; the fire / sail / JUMP / BACK buttons keep their places inside the old "cluster" box). A player
// can drag any item somewhere else (Settings → Button layout → Customize): the spot is saved per orientation as the
// item's centre in viewport fractions, so it survives other screen sizes, and is clamped on screen on every layout.
// `touchScale` grows / shrinks every control (defaults scale away from their corner, so they never overlap) and
// `touchOpacity` fades the whole layer.

/** Regions in CSS px from the bottom corners, before safe-area insets (portrait / default). */
export const TOUCH_LAYOUT = {
  stick: { left: 14, bottom: 204, size: 128 },
  cluster: { right: 10, bottom: 196, width: 186, height: 196 },
  /** v4 Phase C: External ⇄ On-board toggle, above the stick (64×44: room for "VIEW: OVERVIEW", a 44 px tap target). */
  view: { left: 14, bottom: 346, w: 64, h: 44 },
  /** Spec §4: NPC auto-fire ON/OFF, next to VIEW. */
  autoFire: { left: 84, bottom: 346, w: 64, h: 44 },
  /** HUD hook (ui/context-actions.ts): registered contextual actions, stacked upward from here above the cluster. */
  ctxActions: { right: 10, bottom: 400, w: 120, h: 52 },
};
export type TouchLayout = typeof TOUCH_LAYOUT;
export type TouchOrient = 'portrait' | 'landscape';

/** Every layout (later entries win when their media query matches). Landscape (phones on their side, tablets, touch
 *  laptops) puts the stick and the cluster in the bottom corners with VIEW beside the stick, so the HUD gets the middle
 *  and the top. */
export const TOUCH_LAYOUTS: { name: TouchOrient; media: string; layout: TouchLayout }[] = [
  { name: 'portrait', media: 'all', layout: TOUCH_LAYOUT },
  {
    name: 'landscape', media: '(orientation: landscape)',
    layout: {
      stick: { left: 16, bottom: 24, size: 116 },
      cluster: { right: 10, bottom: 8, width: 186, height: 196 },
      view: { left: 140, bottom: 24, w: 64, h: 44 },
      /** AUTO sits on VIEW, right of the stick: the left zone stays 204 px wide. */
      autoFire: { left: 140, bottom: 76, w: 64, h: 44 },
      ctxActions: { right: 10, bottom: 212, w: 120, h: 52 },
    },
  },
];

/** Reserved zones the UI must keep clear for the default layout (also the CSS fallback before JS runs). */
export function touchReserve(l: TouchLayout): { lw: number; lh: number; rw: number; rh: number; floor: number } {
  return {
    lw: Math.max(l.stick.left + l.stick.size, l.view.left + l.view.w, l.autoFire.left + l.autoFire.w),
    lh: Math.max(l.stick.bottom + l.stick.size, l.view.bottom + l.view.h, l.autoFire.bottom + l.autoFire.h),
    rw: l.cluster.right + l.cluster.width,
    rh: l.cluster.bottom + l.cluster.height,
    floor: Math.min(l.stick.bottom, l.cluster.bottom, l.view.bottom, l.autoFire.bottom),
  };
}

// ───────── Movable items ─────────

export const TOUCH_CONTROL_IDS = ['stick', 'view', 'autoFire', 'sail', 'bow', 'port', 'starboard', 'primary', 'return', 'actions'] as const;
export type TouchControlId = (typeof TOUCH_CONTROL_IDS)[number];

/** Centre of an item as fractions of the viewport (0..1). */
export interface TouchPos { x: number; y: number }
export type TouchPositions = Partial<Record<TouchControlId, TouchPos>>;
/** Saved custom spots, one set per orientation. Missing items use the default spot. */
export interface TouchLayoutPrefs { portrait?: TouchPositions; landscape?: TouchPositions }

export const TOUCH_SCALE = { min: 0.75, max: 1.3, def: 1 };
export const TOUCH_OPACITY = { min: 0.4, max: 1, def: 1 };

/** Buttons inside the default cluster box: offset from its bottom-right corner and base size (px). */
const CLUSTER_ITEMS: Record<'sail' | 'bow' | 'port' | 'starboard' | 'primary' | 'return', { right: number; bottom: number; w: number; h: number }> = {
  /** + / SAIL n / − column (one item). */
  sail: { right: 0, bottom: 30, w: 48, h: 138 },
  bow: { right: 89, bottom: 72, w: 58, h: 58 },
  port: { right: 124, bottom: 6, w: 58, h: 58 },
  starboard: { right: 56, bottom: 6, w: 58, h: 58 },
  primary: { right: 116, bottom: 140, w: 62, h: 52 },
  return: { right: 48, bottom: 140, w: 62, h: 52 },
};

/** Default spot of an item: `x` px from the left / right edge, `bottom` px from the bottom edge; base (unscaled) size. */
export interface Anchor { side: 'l' | 'r'; x: number; bottom: number; w: number; h: number }

export function anchors(l: TouchLayout): Record<TouchControlId, Anchor> {
  const c = (k: keyof typeof CLUSTER_ITEMS): Anchor => {
    const it = CLUSTER_ITEMS[k];
    return { side: 'r', x: l.cluster.right + it.right, bottom: l.cluster.bottom + it.bottom, w: it.w, h: it.h };
  };
  return {
    stick: { side: 'l', x: l.stick.left, bottom: l.stick.bottom, w: l.stick.size, h: l.stick.size },
    view: { side: 'l', x: l.view.left, bottom: l.view.bottom, w: l.view.w, h: l.view.h },
    autoFire: { side: 'l', x: l.autoFire.left, bottom: l.autoFire.bottom, w: l.autoFire.w, h: l.autoFire.h },
    sail: c('sail'), bow: c('bow'), port: c('port'), starboard: c('starboard'), primary: c('primary'), return: c('return'),
    actions: { side: 'r', x: l.ctxActions.right, bottom: l.ctxActions.bottom, w: l.ctxActions.w, h: l.ctxActions.h },
  };
}

export interface Insets { t: number; r: number; b: number; l: number }
export interface TouchViewport { w: number; h: number; safe: Insets }
/** Visual (scaled) box in viewport px. */
export interface Box { left: number; top: number; w: number; h: number }

export function orientOf(vp: { w: number; h: number }): TouchOrient { return vp.w > vp.h ? 'landscape' : 'portrait'; }
export function layoutFor(orient: TouchOrient): TouchLayout { return TOUCH_LAYOUTS.find((x) => x.name === orient)!.layout; }

/** Items stay below the HUD's top dock (status chip, MAP / CREW / SETTINGS…): one row in landscape, up to three on a narrow portrait phone (measured: 158 px). */
export function minTop(vp: TouchViewport): number { return vp.safe.t + (orientOf(vp) === 'portrait' ? 170 : 64); }

export const clampNum = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Keep a box inside the safe viewport and below the top dock (a box larger than the room is pinned to the top-left). */
export function clampBox(b: Box, vp: TouchViewport): Box {
  const left = Math.max(vp.safe.l, Math.min(vp.w - vp.safe.r - b.w, b.left));
  const top = Math.max(Math.min(minTop(vp), vp.h - vp.safe.b - b.h), Math.min(vp.h - vp.safe.b - b.h, b.top));
  return { left, top, w: b.w, h: b.h };
}

/** The size multiplier actually used: the player's choice, reduced when the default left and right groups would not
 *  fit side by side (a narrow portrait phone at the largest size). */
export function effectiveScale(vp: TouchViewport, scale: number): number {
  const s = clampNum(scale, TOUCH_SCALE.min, TOUCH_SCALE.max);
  const r = touchReserve(layoutFor(orientOf(vp)));
  const fit = (vp.w - vp.safe.l - vp.safe.r - 8) / (r.lw + r.rw);
  return Math.max(TOUCH_SCALE.min, Math.min(s, Math.floor(fit * 100) / 100));
}

/** The HUD's station bar (+ hint and EXTRACT; measured up to ~170 px tall) lives in a bottom band above the touch layer: a moved control may not be
 *  dropped there or it would sit under the stations. Portrait: the whole bottom band (the HUD spans the width);
 *  landscape: the middle of it, between the default stick and fire groups. */
export function hudZone(vp: TouchViewport): Box {
  const portrait = orientOf(vp) === 'portrait';
  const bandH = portrait ? 180 : 175;
  const top = vp.h - vp.safe.b - bandH;
  if (portrait) return { left: 0, top, w: vp.w, h: vp.h - top };
  const r = touchReserve(layoutFor('landscape'));
  const half = clampNum((vp.w - vp.safe.l - vp.safe.r - r.lw - r.rw) / 2 - 4, 120, 160);
  return { left: vp.w / 2 - half, top, w: 2 * half, h: vp.h - top };
}

const intersects = (a: Box, b: Box, tol = 0): boolean =>
  Math.min(a.left + a.w, b.left + b.w) - Math.max(a.left, b.left) > tol && Math.min(a.top + a.h, b.top + b.h) - Math.max(a.top, b.top) > tol;

/** A player-placed box: on screen, below the top dock, and lifted out of the station band. */
export function placeCustom(b: Box, vp: TouchViewport): Box {
  const c = clampBox(b, vp);
  const z = hudZone(vp);
  if (!intersects(c, z)) return c;
  return { ...c, top: Math.max(minTop(vp), z.top - c.h) };
}

/** Where every item goes: its saved spot (centre fractions) or its default corner spot, scaled, clamped on screen. */
export function computeBoxes(vp: TouchViewport, scale: number, custom: TouchPositions | undefined): Record<TouchControlId, Box> {
  const s = effectiveScale(vp, scale);
  const a = anchors(layoutFor(orientOf(vp)));
  const out = {} as Record<TouchControlId, Box>;
  for (const id of TOUCH_CONTROL_IDS) {
    const an = a[id];
    const w = an.w * s, h = an.h * s;
    const pos = custom?.[id];
    out[id] = pos
      ? placeCustom({ left: pos.x * vp.w - w / 2, top: pos.y * vp.h - h / 2, w, h }, vp)
      : clampBox({
        left: an.side === 'l' ? vp.safe.l + an.x * s : vp.w - vp.safe.r - an.x * s - w,
        top: vp.h - vp.safe.b - an.bottom * s - h, w, h,
      }, vp);
  }
  return out;
}

/** A dragged box -> the saved spot (its centre as viewport fractions, after placing it). */
export function boxToPos(b: Box, vp: TouchViewport): TouchPos {
  const c = placeCustom(b, vp);
  const r = (v: number) => Math.round(v * 10000) / 10000;
  return { x: r((c.left + c.w / 2) / vp.w), y: r((c.top + c.h / 2) / vp.h) };
}

export interface Reserve { lw: number; lh: number; rw: number; rh: number; floor: number }

/** Zones the HUD keeps clear (viewport px incl. safe area, like the CSS --tc-*): items left of centre make the left
 *  zone, the rest the right zone. Widths count only items down in the station band (they decide how wide the bottom
 *  HUD row may be); heights count every item. `actions` (the context-action slot) counts only while an action shows.
 *  Each zone is capped so the HUD always keeps a middle column and its top rows. */
export function reserveFromBoxes(boxes: Record<TouchControlId, Box>, vp: TouchViewport, withActions: boolean): Reserve {
  let lw = 0, lh = 0, rw = 0, rh = 0, floor = Infinity;
  const bandTop = hudZone(vp).top;
  for (const id of TOUCH_CONTROL_IDS) {
    if (id === 'actions' && !withActions) continue;
    const b = boxes[id];
    const fromBottom = vp.h - b.top;
    const inBand = b.top + b.h > bandTop;
    if (b.left + b.w / 2 < vp.w / 2) { if (inBand) lw = Math.max(lw, b.left + b.w); lh = Math.max(lh, fromBottom); }
    else { if (inBand) rw = Math.max(rw, vp.w - b.left); rh = Math.max(rh, fromBottom); }
    if (id !== 'actions') floor = Math.min(floor, vp.h - (b.top + b.h));
  }
  const capW = vp.w * 0.42, capH = vp.h * 0.8;
  return {
    lw: Math.round(Math.min(lw, capW)), lh: Math.round(Math.min(lh, capH)),
    rw: Math.round(Math.min(rw, capW)), rh: Math.round(Math.min(rh, capH)),
    floor: Math.round(Math.max(0, floor === Infinity ? 0 : floor)),
  };
}

/** Items whose boxes overlap (by more than `tol` px each way) — the editor flags them. */
export function overlapping(boxes: Partial<Record<TouchControlId, Box>>, tol = 2): Set<TouchControlId> {
  const ids = Object.keys(boxes) as TouchControlId[];
  const hit = new Set<TouchControlId>();
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      if (intersects(boxes[ids[i]]!, boxes[ids[j]]!, tol)) { hit.add(ids[i]); hit.add(ids[j]); }
    }
  }
  return hit;
}

// ───────── Saved settings (localStorage is untrusted: keep only well-formed entries) ─────────

function cleanPositions(raw: unknown): TouchPositions | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: TouchPositions = {};
  for (const id of TOUCH_CONTROL_IDS) {
    const p = (raw as Record<string, unknown>)[id] as { x?: unknown; y?: unknown } | undefined;
    if (p && typeof p.x === 'number' && typeof p.y === 'number' && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      out[id] = { x: clampNum(p.x, 0, 1), y: clampNum(p.y, 0, 1) };
    }
  }
  return Object.keys(out).length ? out : undefined;
}

export function sanitizeTouchLayout(raw: unknown): TouchLayoutPrefs {
  const out: TouchLayoutPrefs = {};
  if (!raw || typeof raw !== 'object') return out;
  const p = cleanPositions((raw as TouchLayoutPrefs).portrait), l = cleanPositions((raw as TouchLayoutPrefs).landscape);
  if (p) out.portrait = p;
  if (l) out.landscape = l;
  return out;
}

export function sanitizeNumber(raw: unknown, range: { min: number; max: number; def: number }): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? clampNum(raw, range.min, range.max) : range.def;
}

/** True when nothing is customised (layout, size and opacity all default). */
export function isDefaultTouch(prefs: TouchLayoutPrefs, scale: number, opacity: number): boolean {
  return !prefs.portrait && !prefs.landscape && scale === TOUCH_SCALE.def && opacity === TOUCH_OPACITY.def;
}
