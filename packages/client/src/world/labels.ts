// Lightweight DOM overlay for floating labels (ship name + hull bar, swimmers, merchants, extraction zones).
// Lives inside the world host (pointer-events: none) so it never blocks the UI layer above.
// Density follows the quality level: a distance multiplier and a cap on simultaneously shown labels (nearest win;
// the player's own ship/swimmer always shows).
import * as THREE from 'three';

export interface LabelData {
  text: string;
  /** 0..1 health fraction, or null for no bar. */
  hp: number | null;
  kind: 'own' | 'ally' | 'enemy' | 'npc' | 'merchant' | 'zone';
  maxDist: number;
  /** Compact style (swimmers): smaller text and a short bar. */
  small?: boolean;
  /** 0..1 extra opacity (fading entities). */
  alpha?: number;
}

const COLORS: Record<LabelData['kind'], string> = {
  own: '#ffd76a', ally: '#bfe8ff', enemy: '#ffb4a4', npc: '#c9c9c9', merchant: '#ffe08a', zone: '#b8f6ff',
};

class Label {
  readonly el: HTMLDivElement;
  private nameEl: HTMLDivElement;
  private barWrap: HTMLDivElement;
  private bar: HTMLDivElement;
  private last = { text: '', hp: -1, kind: '', small: false };
  maxDist = 500;
  alpha = 1;
  own = false;
  shown = false;
  dist = 0;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap;text-align:center;will-change:transform;display:none;';
    this.nameEl = document.createElement('div');
    this.nameEl.style.cssText = 'font:600 12px/1.2 system-ui,sans-serif;text-shadow:0 1px 2px #000,0 0 4px rgba(0,0,0,.6);letter-spacing:.02em;';
    this.barWrap = document.createElement('div');
    this.barWrap.style.cssText = 'margin:3px auto 0;width:64px;height:5px;background:rgba(0,0,0,.55);border-radius:3px;overflow:hidden;box-shadow:0 0 0 1px rgba(0,0,0,.4);';
    this.bar = document.createElement('div');
    this.bar.style.cssText = 'height:100%;width:100%;border-radius:3px;';
    this.barWrap.appendChild(this.bar);
    this.el.append(this.nameEl, this.barWrap);
    parent.appendChild(this.el);
  }

  set(d: LabelData): void {
    this.maxDist = d.maxDist;
    this.alpha = d.alpha ?? 1;
    this.own = d.kind === 'own';
    const small = d.small === true;
    if (d.text !== this.last.text) { this.nameEl.textContent = d.text; this.last.text = d.text; }
    if (d.kind !== this.last.kind || small !== this.last.small) {
      this.nameEl.style.color = COLORS[d.kind];
      this.nameEl.style.fontSize = small ? (d.kind === 'own' ? '12px' : '11px') : d.kind === 'own' ? '13px' : '12px';
      this.barWrap.style.width = small ? '34px' : '64px';
      this.barWrap.style.height = small ? '4px' : '5px';
      this.last.kind = d.kind;
      this.last.small = small;
    }
    const hp = d.hp === null ? -2 : Math.round(d.hp * 100);
    if (hp !== this.last.hp) {
      this.last.hp = hp;
      if (d.hp === null) this.barWrap.style.display = 'none';
      else {
        this.barWrap.style.display = '';
        this.bar.style.width = `${Math.max(0, hp)}%`;
        this.bar.style.background = hp > 60 ? '#5fd16b' : hp > 30 ? '#f0c040' : '#e5533d';
      }
    }
  }

  hide(): void { if (this.shown) { this.el.style.display = 'none'; this.shown = false; } }
}

export class Labels {
  private layer: HTMLDivElement;
  private labels = new Map<string, Label>();
  private anchors = new Map<string, THREE.Vector3>();
  private v = new THREE.Vector3();
  private visible: { l: Label; x: number; y: number }[] = [];
  /** Quality: distance multiplier and max labels shown at once. */
  distScale = 1;
  maxShown = 60;
  /** Other people's labels farther than this (m) are hidden (inside a cave nothing far away is in view). */
  range = Infinity;

  constructor(host: HTMLElement) {
    this.layer = document.createElement('div');
    this.layer.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;user-select:none;';
    host.appendChild(this.layer);
  }

  /** Create/update a label; `anchor` is the world-space point it floats at. */
  upsert(id: string, anchor: THREE.Vector3, d: LabelData): void {
    let l = this.labels.get(id);
    if (!l) { l = new Label(this.layer); this.labels.set(id, l); this.anchors.set(id, new THREE.Vector3()); }
    l.set(d);
    this.anchors.get(id)!.copy(anchor);
  }

  remove(id: string): void {
    const l = this.labels.get(id);
    if (l) { l.el.remove(); this.labels.delete(id); this.anchors.delete(id); }
  }

  /** Remove every label whose id is not in `keep`. */
  retain(keep: Set<string>): void {
    for (const id of [...this.labels.keys()]) if (!keep.has(id)) this.remove(id);
  }

  clear(): void { for (const id of [...this.labels.keys()]) this.remove(id); }

  render(camera: THREE.PerspectiveCamera, w: number, h: number): void {
    const vis = this.visible;
    vis.length = 0;
    for (const [id, l] of this.labels) {
      const a = this.anchors.get(id)!;
      const dist = a.distanceTo(camera.position);
      const maxDist = l.own ? l.maxDist : l.maxDist * this.distScale;
      this.v.copy(a).project(camera);
      if (dist > maxDist || dist > this.range || l.alpha <= 0.02 || this.v.z > 1 || this.v.z < -1 || Math.abs(this.v.x) > 1.2 || Math.abs(this.v.y) > 1.2) {
        l.hide();
        continue;
      }
      l.dist = l.own ? -1 : dist / maxDist; // own first, then relative nearness
      vis.push({ l, x: (this.v.x * 0.5 + 0.5) * w, y: (-this.v.y * 0.5 + 0.5) * h });
    }
    if (vis.length > this.maxShown) vis.sort((p, q) => p.l.dist - q.l.dist);
    for (let i = 0; i < vis.length; i++) {
      const { l, x, y } = vis[i];
      if (i >= this.maxShown) { l.hide(); continue; }
      if (!l.shown) { l.el.style.display = ''; l.shown = true; }
      const maxDist = l.own ? l.maxDist : l.maxDist * this.distScale;
      const dist = l.own ? 0 : l.dist * maxDist;
      const s = Math.max(0.7, Math.min(1, 1.15 - dist / (maxDist * 1.6)));
      l.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%) scale(${s.toFixed(2)})`;
      const fade = dist > maxDist * 0.8 ? (maxDist - dist) / (maxDist * 0.2) : 1;
      l.el.style.opacity = (fade * l.alpha).toFixed(2);
    }
  }
}
