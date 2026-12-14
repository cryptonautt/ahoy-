// Graphics quality (W4). AHOY has ONE visual profile: 'high'. There is no player-facing selector and no saved
// preference; the QualityPreset table below is the single place that holds the render budgets (shadow size, ocean
// grid, particle caps, ...). Lower tiers are kept only as internal inputs for per-system detail functions and tests;
// QualityManager never selects them at runtime.
// Smoothness on weaker devices comes from an adaptive *resolution* scale (never a lower look): if the frame rate stays
// below SCALE_DOWN_FPS for a few seconds the render pixel ratio is trimmed in small steps (floor MIN_SCALE), and it
// recovers when there is headroom. Shadows, lighting, water, foliage and textures are untouched.
// Phones and tablets (platform/device.ts) get their own pixel-ratio ceiling (TOUCH_PIXEL_RATIO) to bound fill cost.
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

/** The preset for a level on a device class (desktop: QUALITY_PRESETS unchanged). */
export function presetFor(q: Quality, device: DeviceClass): QualityPreset {
  const base = QUALITY_PRESETS[q];
  return device === 'desktop' ? base : { ...base, pixelRatio: TOUCH_PIXEL_RATIO[device][q] };
}

/** The one visual profile. */
export const FIXED_QUALITY: Quality = 'high';

const SCALE_DOWN_FPS = 42;
const SCALE_UP_FPS = 56;
const WINDOW_SEC = 4;
const MIN_SCALE = 0.75;
const SCALE_STEP = 0.05;
/** Ignore the first seconds after load and after each scale change (shader compiles, buffer reallocation). */
const WARMUP_SEC = 3;

/** Harness / debugging escape hatch: `?autoquality=0` or `window.__ahoyNoAutoQuality = true` keeps the scale at 1. */
function autoScaleDisabled(): boolean {
  try {
    if ((window as unknown as { __ahoyNoAutoQuality?: boolean }).__ahoyNoAutoQuality) return true;
    return new URLSearchParams(location.search).get('autoquality') === '0';
  } catch { return false; }
}

export class QualityManager {
  private scale = 1;
  private scaleListeners: (() => void)[] = [];
  private listeners: ((p: QualityPreset, q: Quality) => void)[] = [];
  private warm = WARMUP_SEC;
  private window: number[] = [];
  private windowSum = 0;
  private readonly device: DeviceClass = deviceClass();
  private readonly presetValue: QualityPreset = presetFor(FIXED_QUALITY, this.device);

  // `store` is kept so callers stay unchanged; quality no longer comes from settings.
  constructor(_store?: Store) {}

  get quality(): Quality { return FIXED_QUALITY; }
  get preset(): QualityPreset { return this.presetValue; }
  /** Render-resolution multiplier in [MIN_SCALE, 1] applied on top of preset.pixelRatio. */
  get resolutionScale(): number { return this.scale; }

  onChange(fn: (p: QualityPreset, q: Quality) => void): void { this.listeners.push(fn); fn(this.preset, FIXED_QUALITY); }
  /** Fires only when the adaptive resolution scale changes (cheap: callers just resize the renderer). */
  onResolutionChange(fn: () => void): void { this.scaleListeners.push(fn); }

  private resetMeasure(): void { this.warm = WARMUP_SEC; this.window.length = 0; this.windowSum = 0; }

  private setScale(v: number): void {
    this.scale = Math.round(v * 100) / 100;
    for (const l of this.scaleListeners) l();
    this.resetMeasure();
  }

  /** Feed one raw (unclamped) frame delta in seconds. */
  sample(rawDt: number): void {
    if (document.hidden || rawDt <= 0 || rawDt > 0.25) return; // tab switches, stalls, breakpoints
    if (this.warm > 0) { this.warm -= rawDt; return; }
    this.window.push(rawDt);
    this.windowSum += rawDt;
    while (this.windowSum > WINDOW_SEC && this.window.length > 1) this.windowSum -= this.window.shift()!;
    if (this.windowSum < WINDOW_SEC * 0.98) return;
    if (autoScaleDisabled()) { this.resetMeasure(); return; }
    const fps = this.window.length / this.windowSum;
    if (fps < SCALE_DOWN_FPS && this.scale > MIN_SCALE) this.setScale(Math.max(MIN_SCALE, this.scale - SCALE_STEP));
    else if (fps > SCALE_UP_FPS && this.scale < 1) this.setScale(Math.min(1, this.scale + SCALE_STEP));
    else this.resetMeasure();
  }
}
