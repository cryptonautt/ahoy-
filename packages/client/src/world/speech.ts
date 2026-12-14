// Speech bubbles: what a character is saying, floating over their head (conversations come from shared conversations.ts).
// One sprite per line being spoken, drawn on a canvas once per distinct text and cached. Bubbles pop in, fade out at the
// end of their line, and fade with distance from the camera so far-off talk does not clutter the view.
// In Node (tests, server) nothing is drawn.
import * as THREE from 'three';
import type { SpokenLine } from '@ahoy/shared';

const FONT_PX = 30;
const PAD = 16;
const TAIL = 14;
const MAX_LINE_CHARS = 24;
/** World height (m) of one line of text. */
const LINE_M = 0.34;
/** Bubbles are fully visible within NEAR metres of the camera and gone beyond FAR. */
export const SPEECH_NEAR = 26, SPEECH_FAR = 40;

/** Break a line into rows of at most `max` characters, at spaces. Pure. */
export function wrapSpeech(text: string, max = MAX_LINE_CHARS): string[] {
  const rows: string[] = [];
  let row = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (row && row.length + 1 + word.length > max) { rows.push(row); row = word; }
    else row = row ? `${row} ${word}` : word;
  }
  if (row) rows.push(row);
  return rows;
}

/** Opacity of a bubble over its life: quick pop-in, fade over the last 0.4 s. Pure. */
export function speechAlpha(age: number, dur: number): number {
  return Math.max(0, Math.min(1, age / 0.18, (dur - age) / 0.4));
}

interface Drawn { tex: THREE.CanvasTexture; w: number; h: number; used: number }
const drawn = new Map<string, Drawn>();
let stamp = 0;

function draw(text: string): Drawn | null {
  const hit = drawn.get(text);
  if (hit) { hit.used = ++stamp; return hit; }
  if (typeof document === 'undefined') return null;
  const rows = wrapSpeech(text);
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d');
  if (!g) return null;
  const font = `600 ${FONT_PX}px system-ui, "Segoe UI", sans-serif`;
  g.font = font;
  const textW = Math.max(...rows.map(r => g.measureText(r).width));
  const rowH = FONT_PX * 1.25;
  const w = Math.ceil(textW + PAD * 2 + 4), bodyH = Math.ceil(rows.length * rowH + PAD * 1.5), h = bodyH + TAIL + 2;
  canvas.width = w; canvas.height = h;
  g.font = font;
  // Parchment bubble with a dark outline and a small tail pointing down at the speaker.
  const r = 14, x0 = 2, y0 = 2, x1 = w - 2, y1 = bodyH;
  g.beginPath();
  g.moveTo(x0 + r, y0); g.lineTo(x1 - r, y0); g.quadraticCurveTo(x1, y0, x1, y0 + r);
  g.lineTo(x1, y1 - r); g.quadraticCurveTo(x1, y1, x1 - r, y1);
  g.lineTo(w / 2 + TAIL * 0.8, y1); g.lineTo(w / 2, y1 + TAIL); g.lineTo(w / 2 - TAIL * 0.8, y1);
  g.lineTo(x0 + r, y1); g.quadraticCurveTo(x0, y1, x0, y1 - r);
  g.lineTo(x0, y0 + r); g.quadraticCurveTo(x0, y0, x0 + r, y0);
  g.closePath();
  g.fillStyle = 'rgba(251, 243, 220, 0.96)'; g.fill();
  g.lineWidth = 3; g.strokeStyle = '#3a2a1a'; g.stroke();
  g.fillStyle = '#2a1d10'; g.textAlign = 'center'; g.textBaseline = 'middle';
  rows.forEach((row, i) => g.fillText(row, w / 2, y0 + PAD * 0.75 + rowH * (i + 0.5)));
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter;
  const d: Drawn = { tex, w, h, used: ++stamp };
  drawn.set(text, d);
  // Keep the cache small: drop the texts not used for longest.
  if (drawn.size > 48) {
    const old = [...drawn.entries()].sort((a, b) => a[1].used - b[1].used).slice(0, 12);
    for (const [k, v] of old) { v.tex.dispose(); drawn.delete(k); }
  }
  return d;
}

interface Bubble { sprite: THREE.Sprite; mat: THREE.SpriteMaterial; text: string; alpha: number; seen: boolean }

/** The bubbles of one group of characters. Add `group` where the characters' coordinates live. */
export class SpeechBubbles {
  readonly group = new THREE.Group();
  private bubbles = new Map<string, Bubble>();
  private readonly at = new THREE.Vector3();

  constructor() { this.group.name = 'speech'; }

  /**
   * Show the lines spoken this frame. `place` gives where a speaker's head is, in the group's coordinates
   * (null = not drawn: hidden or gone).
   */
  show(lines: readonly SpokenLine[], place: (speakerId: string) => { x: number; y: number; z: number } | null): void {
    for (const b of this.bubbles.values()) b.seen = false;
    for (const line of lines) {
      const p = place(line.speaker);
      if (!p) continue;
      let b = this.bubbles.get(line.speaker);
      if (!b || b.text !== line.text) {
        const d = draw(line.text);
        if (!d) continue;
        if (!b) {
          const mat = new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false, toneMapped: false, fog: false });
          const sprite = new THREE.Sprite(mat);
          sprite.center.set(0.5, 0);
          sprite.renderOrder = 900;
          sprite.userData.skipAutoShadow = true;
          b = { sprite, mat, text: '', alpha: 0, seen: false };
          // Fade with the distance to whichever camera draws it.
          sprite.onBeforeRender = (_r, _s, camera) => {
            const dist = camera.getWorldPosition(this.at).distanceTo(sprite.getWorldPosition(new THREE.Vector3()));
            mat.opacity = b!.alpha * Math.max(0, Math.min(1, (SPEECH_FAR - dist) / (SPEECH_FAR - SPEECH_NEAR)));
          };
          this.bubbles.set(line.speaker, b);
          this.group.add(sprite);
        }
        b.text = line.text;
        b.mat.map = d.tex; b.mat.needsUpdate = true;
        const rows = wrapSpeech(line.text).length;
        const hM = rows * LINE_M + 0.42;
        b.sprite.scale.set(hM * d.w / d.h, hM, 1);
      }
      b.seen = true;
      b.alpha = speechAlpha(line.age, line.dur);
      b.sprite.visible = b.alpha > 0.01;
      b.sprite.position.set(p.x, p.y, p.z);
    }
    for (const [id, b] of this.bubbles) if (!b.seen) { b.sprite.removeFromParent(); b.mat.dispose(); this.bubbles.delete(id); }
  }

  /** Bubbles on screen. */
  get count(): number { return this.bubbles.size; }

  dispose(): void {
    for (const b of this.bubbles.values()) { b.sprite.removeFromParent(); b.mat.dispose(); }
    this.bubbles.clear();
    this.group.removeFromParent();
  }
}
