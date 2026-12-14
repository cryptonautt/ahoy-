// Corner minimap (canvas 2D). World X → canvas x, world Z → canvas y (overhead view, no flip).
import { FACTIONS, ISLANDS, islandLayout, pierOf, shoreRadius, type DockInfo, type FactionId } from '@ahoy/shared';
import type { Store } from '../state/store';
import { h } from './dom';

const ENEMY = '#ff4a3d';
const NPC = '#9a9a9a';
const GOLD = '#f2c94c';

/** Should this island's pier be lit up on the map? (A ship that can moor there, or is moored.) Pure. */
export function pierHighlighted(dock: DockInfo | null | undefined, islandId: string): boolean {
  return !!dock && dock.islandId === islandId && (dock.state === 'near' || dock.state === 'docked' || dock.state === 'mooring');
}

export class Minimap {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cssSize = 0;
  private dpr = 1;
  /** Settlement markers drawn last frame (canvas px), for the hover tooltip. */
  private marks: { x: number; y: number; name: string; village: boolean; landing?: boolean; pier?: boolean }[] = [];

  constructor() {
    this.canvas = h('canvas', 'minimap-canvas', { 'aria-label': 'Minimap' });
    this.ctx = this.canvas.getContext('2d')!;
    this.canvas.addEventListener('mousemove', (e) => {
      const r = this.canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      let best = '', bd = 81;
      for (const m of this.marks) { const d = (m.x - x) ** 2 + (m.y - y) ** 2; if (d < bd) { bd = d; best = m.pier ? m.name : `${m.name} (${m.village ? 'village' : m.landing ? 'landing' : 'hamlet'})`; } }
      if (this.canvas.title !== best) this.canvas.title = best;
    });
    this.el = h('div', 'minimap panel', null, this.canvas,
      h('div', 'minimap-legend', null,
        h('span', 'lg lg-ally', null, 'Ally'),
        h('span', 'lg lg-enemy', null, 'Enemy'),
        h('span', 'lg lg-npc', null, 'NPC'),
        h('span', 'lg lg-coin', null, 'Merchant')));
  }

  private resize(): boolean {
    const size = Math.round(this.canvas.clientWidth);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (size <= 0) return false;
    if (size !== this.cssSize || dpr !== this.dpr) {
      this.cssSize = size;
      this.dpr = dpr;
      this.canvas.width = Math.round(size * dpr);
      this.canvas.height = Math.round(size * dpr);
    }
    return true;
  }

  draw(store: Store): void {
    const snap = store.snapshot;
    if (!snap || !this.resize()) return;
    const ctx = this.ctx;
    const S = this.cssSize;
    const half = store.worldSize / 2;
    const k = S / store.worldSize;
    const px = (x: number) => (x + half) * k;
    const pz = (z: number) => (z + half) * k;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // Sea
    const g = ctx.createRadialGradient(S / 2, S / 2, S * 0.1, S / 2, S / 2, S * 0.75);
    g.addColorStop(0, '#1d4a6b');
    g.addColorStop(1, '#0c2235');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    // Grid
    ctx.strokeStyle = 'rgba(234, 217, 176, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < 4; i++) {
      const v = Math.round((S * i) / 4) + 0.5;
      ctx.moveTo(v, 0); ctx.lineTo(v, S);
      ctx.moveTo(0, v); ctx.lineTo(S, v);
    }
    ctx.stroke();

    // Islands: a sandy blob in the true shoreline shape, with a shallow halo.
    for (const isl of ISLANDS) {
      const trace = (scale: number) => {
        ctx.beginPath();
        for (let i = 0; i <= 28; i++) {
          const a = (i / 28) * Math.PI * 2, r = shoreRadius(isl, a) * scale * k;
          const x = px(isl.x) + Math.cos(a) * r, y = pz(isl.z) + Math.sin(a) * r;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath();
      };
      trace(1.5); ctx.fillStyle = 'rgba(80, 200, 190, 0.22)'; ctx.fill();
      trace(1); ctx.fillStyle = '#c9b985'; ctx.fill();
      ctx.strokeStyle = '#6f9a45'; ctx.lineWidth = 1; ctx.stroke();
    }
    // Settlements: a little house for each village (named when the map is big enough), a dot for each hamlet.
    this.marks = [];
    for (const isl of ISLANDS) {
      for (const st of islandLayout(isl).settlements) {
        const x = px(st.x), y = pz(st.z), village = st.kind === 'village';
        this.marks.push({ x, y, name: st.name, village, landing: st.kind === 'landing' });
        if (village) {
          ctx.fillStyle = '#f3e3b8'; ctx.fillRect(x - 2.2, y - 1, 4.4, 3.2);
          ctx.fillStyle = '#b4503a'; ctx.beginPath(); ctx.moveTo(x - 3, y - 1); ctx.lineTo(x, y - 3.8); ctx.lineTo(x + 3, y - 1); ctx.closePath(); ctx.fill();
          if (S >= 190) { ctx.font = '600 9px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillText(st.name, x, y + 11); }
        } else if (st.kind === 'landing') {
          // A landing (an island without a village): a small campfire mark, named like a village so every island is labelled.
          ctx.fillStyle = '#e9a24a'; ctx.beginPath(); ctx.moveTo(x - 2.6, y + 2); ctx.lineTo(x, y - 3.2); ctx.lineTo(x + 2.6, y + 2); ctx.closePath(); ctx.fill();
          if (S >= 190) { ctx.font = '600 9px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillText(st.name, x, y + 11); }
        } else {
          ctx.fillStyle = '#e8c88a'; ctx.beginPath(); ctx.arc(x, y, 1.6, 0, Math.PI * 2); ctx.fill();
        }
      }
    }

    // Island names: always drawn (the small corner map too), above each island, with a dark halo so they read on sand and sea.
    {
      const fs = S >= 190 ? 10 : S >= 120 ? 8.5 : 7.5;
      ctx.font = `700 ${fs}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.lineJoin = 'round'; ctx.lineWidth = 2.5; ctx.strokeStyle = 'rgba(8, 20, 32, 0.9)'; ctx.fillStyle = '#fff4d6';
      for (const isl of ISLANDS) {
        let top = Infinity;
        for (let i = 0; i < 16; i++) top = Math.min(top, pz(isl.z) + Math.sin((i / 16) * Math.PI * 2) * shoreRadius(isl, (i / 16) * Math.PI * 2) * k);
        // Keep the label on the map: clamp inside the canvas.
        const w = ctx.measureText(isl.name).width / 2 + 2;
        const x = Math.max(w, Math.min(S - w, px(isl.x))), y = Math.max(fs + 1, top - 3);
        ctx.strokeText(isl.name, x, y); ctx.fillText(isl.name, x, y);
      }
    }

    // Piers: a small anchor at each village pier, ringed in gold when you can moor there or are moored.
    for (const isl of ISLANDS) {
      const pier = pierOf(isl);
      if (!pier) continue;
      const x = px(pier.x + Math.sin(pier.yaw) * pier.d * 0.5), y = pz(pier.z + Math.cos(pier.yaw) * pier.d * 0.5);
      const lit = pierHighlighted(snap.you?.dock, isl.id);
      if (lit) { ctx.strokeStyle = GOLD; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(x, y, 5.2, 0, Math.PI * 2); ctx.stroke(); }
      ctx.strokeStyle = lit ? GOLD : '#dfe9f2'; ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x, y - 3); ctx.lineTo(x, y + 3);            // shank
      ctx.moveTo(x - 1.6, y - 1.6); ctx.lineTo(x + 1.6, y - 1.6); // stock
      ctx.moveTo(x - 2.6, y + 1.2); ctx.quadraticCurveTo(x, y + 4.6, x + 2.6, y + 1.2); // flukes
      ctx.stroke();
      this.marks.push({ x, y, name: `${isl.name} pier`, village: false, pier: true });
    }

    const you = snap.you;
    const me = you ? snap.ships.find((s) => s.id === you.shipId) : undefined;
    const myFaction: FactionId | 'npc' | undefined = me?.faction ?? store.profile?.faction ?? undefined;

    // Harbors
    for (const hb of store.harbors) {
      const c = FACTIONS[hb.faction]?.color ?? '#ccc';
      const r = Math.max(4, hb.radius * k);
      ctx.fillStyle = hexA(c, 0.28);
      ctx.strokeStyle = c;
      ctx.lineWidth = hb.faction === myFaction ? 2 : 1.2;
      ctx.beginPath(); ctx.arc(px(hb.x), pz(hb.z), r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      // tiny lighthouse square
      ctx.fillStyle = c;
      ctx.fillRect(px(hb.x) - 1.5, pz(hb.z) - 1.5, 3, 3);
    }

    // Extraction zones
    for (const ex of snap.extractions) {
      const r = Math.max(4, ex.radius * k);
      ctx.fillStyle = 'rgba(120, 230, 210, 0.22)';
      ctx.strokeStyle = 'rgba(150, 255, 235, 0.9)';
      ctx.setLineDash([3, 2]);
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(px(ex.x), pz(ex.z), r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.setLineDash([]);
    }

    // Wrecks
    ctx.strokeStyle = 'rgba(200, 170, 120, 0.85)';
    ctx.lineWidth = 1.4;
    for (const w of snap.wrecks) {
      const x = px(w.x), y = pz(w.z), d = 2.6;
      ctx.globalAlpha = 0.4 + 0.6 * w.remaining;
      ctx.beginPath(); ctx.moveTo(x - d, y - d); ctx.lineTo(x + d, y + d); ctx.moveTo(x + d, y - d); ctx.lineTo(x - d, y + d); ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Chests
    for (const c of snap.chests) {
      const x = px(c.x), y = pz(c.z);
      ctx.fillStyle = GOLD;
      ctx.strokeStyle = '#6b4a12';
      ctx.lineWidth = 1;
      ctx.fillRect(x - 2.5, y - 2, 5, 4);
      ctx.strokeRect(x - 2.5, y - 2, 5, 4);
    }

    // Merchants (gold coin)
    for (const m of snap.merchants) {
      const x = px(m.x), y = pz(m.z);
      ctx.fillStyle = GOLD;
      ctx.strokeStyle = '#fff6d8';
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(x, y, 3.6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#8a5a00';
      ctx.fillRect(x - 0.6, y - 2, 1.2, 4);
    }

    // Other ships
    for (const s of snap.ships) {
      if (me && s.id === me.id) continue;
      const x = px(s.x), y = pz(s.z);
      ctx.globalAlpha = s.sinking ? 0.35 : 1;
      if (s.isNpc || s.faction === 'npc') {
        shipArrow(ctx, x, y, s.heading, 4, NPC, 'rgba(0,0,0,0.6)');
      } else if (s.faction === myFaction) {
        shipArrow(ctx, x, y, s.heading, 4.4, FACTIONS[s.faction].color, '#fff');
      } else {
        // Enemy: red arrow inside a hollow red ring (distinct from ally colors by shape, not just hue).
        ctx.strokeStyle = ENEMY;
        ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.stroke();
        shipArrow(ctx, x, y, s.heading, 4, ENEMY, '#2a0000');
      }
    }
    ctx.globalAlpha = 1;

    // Own ship last, largest, with a halo
    if (me) {
      const x = px(me.x), y = pz(me.z);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
      const col = me.faction !== 'npc' ? FACTIONS[me.faction].color : '#fff';
      // heading line
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(me.heading) * 16, y + Math.cos(me.heading) * 16); ctx.stroke();
      shipArrow(ctx, x, y, me.heading, 6, '#ffffff', col, 2);
    }

    // Frame
    ctx.strokeStyle = 'rgba(201, 162, 74, 0.9)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, S - 2, S - 2);
  }
}

/** Arrow pointing along heading (forward = (sin h, cos h) → canvas (x, y)). */
function shipArrow(ctx: CanvasRenderingContext2D, x: number, y: number, heading: number, size: number, fill: string, stroke: string, lw = 1): void {
  const fx = Math.sin(heading), fy = Math.cos(heading);
  const rx = -fy, ry = fx;
  ctx.beginPath();
  ctx.moveTo(x + fx * size * 1.4, y + fy * size * 1.4);
  ctx.lineTo(x - fx * size + rx * size * 0.85, y - fy * size + ry * size * 0.85);
  ctx.lineTo(x - fx * size * 0.45, y - fy * size * 0.45);
  ctx.lineTo(x - fx * size - rx * size * 0.85, y - fy * size - ry * size * 0.85);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lw;
  ctx.stroke();
}

function hexA(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return `rgba(200,200,200,${a})`;
  return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${a})`;
}
