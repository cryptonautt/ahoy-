// Graphics quality levels (W4) from store.settings.quality, plus the adaptive auto-drop: if the average frame rate
// stays below AUTO_DROP_FPS for AUTO_DROP_SEC at the current level, step down one level (persisted via
// store.updateSettings, announced with a toast). Never raises quality on its own.
// Phones and tablets (platform/device.ts) get their own render pixel-ratio ceiling per level (TOUCH_PIXEL_RATIO);
// desktop keeps the preset values. QualityManager.preset already carries the device-adjusted pixelRatio.
import { deviceClass, type DeviceClass } from '../platform/device';
import type { Quality, Store } from '../state/store';

export interface QualityPreset {
  /** Upper bound for renderer pixel ratio. */
  pixelRatio: number;
  /** Local sunlight shadow resolution; zero disables the extra render pass. */
  shadowSize: number;
  /** Ocean grid segments per side (one draw call; vertex count ~ segments²). */
  oceanSegments: number;
  /** Ocean fragment extras: sun glint + crest foam. */
  oceanDetail: boolean;
  /** Soft caps on live particles in the two pools (normal, additive). */
  particles: number;
  glowParticles: number;
  /** Multiplier for ambient emitter rates (wakes, trails, sabotage smoke). */
  emitScale: number;
  /** Label visibility distance multiplier and max simultaneously shown labels. */
  labelDist: number;
  maxLabels: number;
}

/**
 * FAIRNESS RULE: graphics quality changes only HOW the world is drawn (resolution, shadows, ocean mesh, shading
 * extras, anti-aliasing, post-processing, mesh detail), never WHAT is in it. Every level gets the same villagers,
 * animals, trees, props, sea life, weather, crew figures, name labels and effects (smoke can hide a ship, labels
 * identify one), so a player on low is never shown less of the game than a player on high.
 */
export const QUALITY_PRESETS: Record<Quality, QualityPreset> = {
  low: { shadowSize: 0, pixelRatio: 1, oceanSegments: 72, oceanDetail: false, particles: 3000, glowParticles: 900, emitScale: 1, labelDist: 1, maxLabels: 60 },
  medium: { shadowSize: 1024, pixelRatio: 1.5, oceanSegments: 110, oceanDetail: true, particles: 3000, glowParticles: 900, emitScale: 1, labelDist: 1, maxLabels: 60 },
  high: { shadowSize: 2048, pixelRatio: 2, oceanSegments: 150, oceanDetail: true, particles: 3000, glowParticles: 900, emitScale: 1, labelDist: 1, maxLabels: 60 },
};

/**
 * Render pixel-ratio ceilings for coarse-pointer devices (the final ratio is still min(this, devicePixelRatio)).
 * Phones/tablets have 2-3x screens; 1.0 looks soft there, full DPR is far too much fill for mobile GPUs.
 */
export const TOUCH_PIXEL_RATIO: Record<Exclude<DeviceClass, 'desktop'>, Record<Quality, number>> = {
  phone: { low: 1.25, medium: 1.5, high: 2 },
  tablet: { low: 1.25, medium: 1.75, high: 2 },
};

/**
 * First-run level on touch devices. Phones start at 'low': at 844x390 dpr 3 with 8 bots the game is CPU-bound and
 * medium sits at or under the 40 FPS auto-drop line even on a laptop CPU, so a phone would drop anyway after a
 * stuttering 5 s and a toast (numbers: responsive pass report). Tablets keep 'medium'.
 */
export const TOUCH_DEFAULT_QUALITY: Record<Exclude<DeviceClass, 'desktop'>, Quality> = { phone: 'low', tablet: 'medium' };

/** The preset for a level on a device class (desktop: QUALITY_PRESETS unchanged). */
export function presetFor(q: Quality, device: DeviceClass): QualityPreset {
  const base = QUALITY_PRESETS[q];
  return device === 'desktop' ? base : { ...base, pixelRatio: TOUCH_PIXEL_RATIO[device][q] };
}

const ORDER: Quality[] = ['low', 'medium', 'high'];
const LABEL: Record<Quality, string> = { low: 'Low', medium: 'Medium', high: 'High' };

const AUTO_DROP_FPS = 40;
const AUTO_DROP_SEC = 5;
/** Ignore the first seconds after a level change (shader compiles, geometry rebuilds). */
const WARMUP_SEC = 3;

/** Harness / debugging escape hatch: `?autoquality=0` or `window.__ahoyNoAutoQuality = true`. */
function autoDropDisabled(): boolean {
  try {
    if ((window as unknown as { __ahoyNoAutoQuality?: boolean }).__ahoyNoAutoQuality) return true;
    return new URLSearchParams(location.search).get('autoquality') === '0';
  } catch { return false; }
}

export class QualityManager {
  private level: Quality;
  private listeners: ((p: QualityPreset, q: Quality) => void)[] = [];
  private warm = WARMUP_SEC;
  private window: number[] = [];
  private windowSum = 0;
  private readonly device: DeviceClass = deviceClass();
  private presets = new Map<Quality, QualityPreset>();

  constructor(private store: Store) {
    this.maybeDefaultForTouch();
    this.level = store.settings.quality in QUALITY_PRESETS ? store.settings.quality : 'high';
    store.subscribe(() => {
      const q = this.store.settings.quality;
      if (q !== this.level && q in QUALITY_PRESETS) this.apply(q);
    });
  }

  get quality(): Quality { return this.level; }
  /** Preset for the current level, with the device-class pixel-ratio ceiling applied (see TOUCH_PIXEL_RATIO). */
  get preset(): QualityPreset {
    let p = this.presets.get(this.level);
    if (!p) this.presets.set(this.level, p = presetFor(this.level, this.device));
    return p;
  }

  onChange(fn: (p: QualityPreset, q: Quality) => void): void { this.listeners.push(fn); fn(this.preset, this.level); }

  private apply(q: Quality): void {
    this.level = q;
    this.resetMeasure();
    for (const l of this.listeners) l(this.preset, q);
  }

  private resetMeasure(): void { this.warm = WARMUP_SEC; this.window.length = 0; this.windowSum = 0; }

  /**
   * Coarse-pointer devices start lower if the player never chose a quality: phones at 'low', tablets at 'medium'
   * (TOUCH_DEFAULT_QUALITY). "Never chose" = the persisted settings JSON has no `quality` key (store.updateSettings
   * writes the full object, so after the first save the choice — ours or theirs — sticks). Desktop is untouched.
   */
  private maybeDefaultForTouch(): void {
    try {
      if (this.device === 'desktop') return;
      const raw = localStorage.getItem('ahoy.settings');
      const saved = raw ? JSON.parse(raw) as Record<string, unknown> : {};
      if (!('quality' in saved) && this.store.settings.quality === 'high') this.store.updateSettings({ quality: TOUCH_DEFAULT_QUALITY[this.device] });
    } catch { /* storage unavailable: keep defaults */ }
  }

  /** Feed one raw (unclamped) frame delta in seconds. */
  sample(rawDt: number): void {
    if (document.hidden || rawDt <= 0 || rawDt > 0.25) return; // tab switches, stalls, breakpoints
    if (this.warm > 0) { this.warm -= rawDt; return; }
    this.window.push(rawDt);
    this.windowSum += rawDt;
    while (this.windowSum > AUTO_DROP_SEC && this.window.length > 1) this.windowSum -= this.window.shift()!;
    if (this.windowSum < AUTO_DROP_SEC * 0.98) return;
    const fps = this.window.length / this.windowSum;
    if (fps >= AUTO_DROP_FPS) return;
    const i = ORDER.indexOf(this.level);
    if (i <= 0 || autoDropDisabled()) { this.resetMeasure(); return; }
    const next = ORDER[i - 1];
    this.store.updateSettings({ quality: next }); // subscription applies it
    this.store.toast(`Low frame rate (${Math.round(fps)} FPS) — graphics quality set to ${LABEL[next]}`, 'info');
    this.resetMeasure();
  }
}
