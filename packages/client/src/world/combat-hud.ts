// Screen-space combat feedback: floating damage numbers and enemy health bars. `hudItems` is pure (projection injected);
// `CombatHud` is a thin DOM pool that renders it. Mount `CombatHud.el` over the canvas (pointer-events: none).
import type { EnemyView } from '@ahoy/shared';
import { showHealthBar, type FxState } from './combat-anim';

export type Project = (x: number, y: number, z: number) => { x: number; y: number; visible: boolean } | null;
export type HudItem =
  | { kind: 'text'; id: string; x: number; y: number; text: string; cls: string; alpha: number }
  | { kind: 'bar'; id: string; x: number; y: number; frac: number; cls: string };

export function hudItems(fx: FxState, enemies: readonly EnemyView[], headPos: (id: string) => { x: number; y: number; z: number } | null, project: Project, max = 24): HudItem[] {
  const out: HudItem[] = [];
  for (const e of enemies) {
    if (!showHealthBar(e)) continue;
    const h = headPos(e.id); if (!h) continue;
    const p = project(h.x, h.y + 0.25, h.z); if (!p || !p.visible) continue;
    out.push({ kind: 'bar', id: `bar:${e.id}`, x: p.x, y: p.y, frac: Math.max(0, Math.min(1, e.hp / e.maxHp)), cls: e.state === 'attack' ? 'alert' : '' });
  }
  for (const t of fx.texts) {
    const p = project(t.x, 2.2 + t.age * 1.2, t.z); if (!p || !p.visible) continue;
    out.push({ kind: 'text', id: `t:${t.id}`, x: p.x, y: p.y, text: t.text, cls: t.kind, alpha: Math.max(0, 1 - Math.max(0, t.age - t.ttl * 0.5) / (t.ttl * 0.5)) });
  }
  return out.length > max + 24 ? out.slice(0, max + 24) : out;
}

const CSS = `.combat-hud{position:absolute;inset:0;pointer-events:none;overflow:hidden;font:700 18px system-ui,sans-serif;text-shadow:0 1px 3px #000}
.combat-hud div{position:absolute;transform:translate(-50%,-50%);white-space:nowrap}
.combat-hud .dmg{color:#fff}.combat-hud .crit{color:#ffd24a;font-size:24px}.combat-hud .hurt{color:#ff6a5a}
.combat-hud .block{color:#9ad1ff}.combat-hud .parry{color:#7dffb0;font-size:22px}
.combat-hud .status{left:50%;bottom:92px;top:auto;transform:translateX(-50%);font-size:14px;text-align:center}.combat-hud .status b{display:block;margin-bottom:3px}.combat-hud .status .sta{width:140px;height:6px;margin:0 auto;background:#0008;border-radius:3px;overflow:hidden}.combat-hud .status .sta i{display:block;height:100%;background:#e8c14a}.combat-hud .status.guard b{color:#9ad1ff}
.combat-hud .bar{width:46px;height:6px;background:#0008;border:1px solid #000a;border-radius:3px;text-shadow:none}
.combat-hud .bar i{display:block;height:100%;background:#d94a3a;border-radius:2px}.combat-hud .bar.alert i{background:#ff9a2a}`;

export interface CombatStatusView { weapon: string; hp: number; stamina: number; mag: number; reserve: number; ranged: boolean; guarding: boolean }
/** Plain-text status line + stamina fraction (pure, for tests and the DOM panel). */
export function statusText(s: CombatStatusView): string { return s.ranged ? `${s.weapon}  ${s.mag} / ${s.reserve}` : s.weapon; }
export const staminaFrac = (stamina: number, max = 100): number => Math.max(0, Math.min(1, stamina / max));

export class CombatHud {
  readonly el: HTMLElement;
  private pool = new Map<string, HTMLElement>();
  constructor(doc: Document = document) {
    this.el = doc.createElement('div'); this.el.className = 'combat-hud'; this.el.setAttribute('aria-hidden', 'true');
    const s = doc.createElement('style'); s.textContent = CSS; this.el.append(s);
  }
  private statusEl: HTMLElement | null = null;
  /** Weapon / ammo / stamina panel; pass null to hide (not on foot, or unarmed). */
  setStatus(s: CombatStatusView | null): void {
    if (!s) { this.statusEl?.remove(); this.statusEl = null; return; }
    if (!this.statusEl) {
      const d = this.el.ownerDocument; const n = d.createElement('div'); n.className = 'status';
      const b = d.createElement('b'), sta = d.createElement('div'); sta.className = 'sta'; sta.append(d.createElement('i')); n.append(b, sta); this.el.append(n); this.statusEl = n;
    }
    const n = this.statusEl; n.className = `status${s.guarding ? ' guard' : ''}`;
    (n.firstChild as HTMLElement).textContent = statusText(s); ((n.lastChild as HTMLElement).firstChild as HTMLElement).style.width = `${Math.round(staminaFrac(s.stamina) * 100)}%`;
  }
  render(items: readonly HudItem[]): void {
    const live = new Set<string>();
    for (const it of items) {
      live.add(it.id);
      let n = this.pool.get(it.id);
      if (!n) {
        n = this.el.ownerDocument.createElement('div'); this.pool.set(it.id, n); this.el.append(n);
        if (it.kind === 'bar') { n.className = 'bar'; n.append(this.el.ownerDocument.createElement('i')); } else n.className = it.cls;
      }
      n.style.left = `${Math.round(it.x)}px`; n.style.top = `${Math.round(it.y)}px`;
      if (it.kind === 'bar') { n.className = `bar ${it.cls}`; (n.firstChild as HTMLElement).style.width = `${Math.round(it.frac * 100)}%`; }
      else { n.textContent = it.text; n.style.opacity = String(it.alpha); }
    }
    for (const [id, n] of this.pool) if (!live.has(id)) { n.remove(); this.pool.delete(id); }
  }
  dispose(): void { this.el.remove(); this.pool.clear(); }
}
