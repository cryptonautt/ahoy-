// Procedural skin / cloth / leather / hair / metal / wood detail for the one-draw-call character material.
// Pure module (no THREE, no DOM): surface-id codec, hash functions, per-surface parameter tables and the GLSL snippets
// that CharMaterial splices into the standard shader. Everything is keyed by surface type and bind-pose position
// (which rides the skeleton), so there are no UVs and no texture reads.
import type { Quality } from '../../state/store';
import { Y } from './rig';
import { FABRIC_TILE } from './fabric-texture';

export const SURFACE_IDS = { cloth: 0, leather: 1, skin: 2, hair: 3, metal: 4, wood: 5 } as const;
export type DetailSurface = keyof typeof SURFACE_IDS;
export const SURFACE_NAMES = Object.keys(SURFACE_IDS) as DetailSurface[];

/**
 * Backward-compatible surface id: the per-vertex `characterSurface` triple [roughness, metalness, grain] is unchanged;
 * the id is recovered from it. Grain is unique per dielectric surface and metalness separates metal. The GLSL decoder
 * below uses the same thresholds.
 */
export const GRAIN_THRESHOLDS = [0.0185, 0.030, 0.040, 0.050] as const; // skin | hair | leather | wood | cloth
export function decodeSurfaceId(_roughness: number, metalness: number, grain: number): number {
  if (metalness > 0.5) return SURFACE_IDS.metal;
  if (grain < GRAIN_THRESHOLDS[0]) return SURFACE_IDS.skin;
  if (grain < GRAIN_THRESHOLDS[1]) return SURFACE_IDS.hair;
  if (grain < GRAIN_THRESHOLDS[2]) return SURFACE_IDS.leather;
  if (grain < GRAIN_THRESHOLDS[3]) return SURFACE_IDS.wood;
  return SURFACE_IDS.cloth;
}
export function encodeSurfaceId(surface: readonly number[]): number { return decodeSurfaceId(surface[0], surface[1], surface[2]); }

/** Detail level driven by the shared quality uniform: 0 = legacy grain only, 1 = bump + weave, 2 = everything. */
export function detailLevel(q: Quality): 0 | 1 | 2 { return q === 'low' ? 0 : q === 'medium' ? 1 : 2; }
/** Textual defines mirroring the level (documentation / test hook; the runtime switch is the uniform). */
export function detailDefines(q: Quality): Record<string, number> {
  const l = detailLevel(q);
  return { AHOY_DETAIL_LEVEL: l, AHOY_BUMP: l >= 1 ? 1 : 0, AHOY_FULL: l >= 2 ? 1 : 0 };
}

/** Shared across every material instance and clone, so changing it never recompiles anything. */
export const characterDetailUniform = { value: 2 };
export function setCharacterDetailQuality(q: Quality): void { characterDetailUniform.value = detailLevel(q); }

// ---- hashing (mirrors the GLSL hash so tests can pin determinism) ----
const fract = (x: number) => x - Math.floor(x);
export function hash31(x: number, y: number, z: number): number {
  let px = fract(x * 0.1031), py = fract(y * 0.1031), pz = fract(z * 0.1031);
  const d = px * (pz + 31.32) + py * (py + 31.32) + pz * (px + 31.32);
  px += d; py += d; pz += d;
  return fract((px + py) * pz);
}
/** Deterministic 32-bit string hash for per-id parameters (never Math.random). */
export function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

/** Per-surface tuning (also documents what each shader branch does). Amplitudes are metres of fake relief. */
export interface DetailParams { bumpAmp: number; bumpFreq: number; roughJitter: number; colorJitter: number; sheen: number }
export const SURFACE_DETAIL: Record<DetailSurface, DetailParams> = {
  cloth: { bumpAmp: 0.00045, bumpFreq: 300, roughJitter: 0.04, colorJitter: 0.10, sheen: 0.05 },
  leather: { bumpAmp: 0.0005, bumpFreq: 120, roughJitter: 0.10, colorJitter: 0.14, sheen: 0.015 },
  skin: { bumpAmp: 0.00022, bumpFreq: 240, roughJitter: 0.10, colorJitter: 0.05, sheen: 0.01 },
  hair: { bumpAmp: 0.0004, bumpFreq: 400, roughJitter: 0.25, colorJitter: 0.20, sheen: 0.04 },
  metal: { bumpAmp: 0.00015, bumpFreq: 500, roughJitter: 0.08, colorJitter: 0.10, sheen: 0 },
  wood: { bumpAmp: 0.0006, bumpFreq: 60, roughJitter: 0.06, colorJitter: 0.20, sheen: 0 },
};

/** Body landmarks (bind pose, metres) baked into the shader as literals. */
export const LANDMARKS = {
  knee: Y.knee, hips: Y.hips, waist: Y.hips + 0.03, chest: Y.chest, shoulder: Y.shoulder, neck: Y.neck, headTop: Y.headTop,
  elbow: 1.21, wrist: 0.93, armX: 0.27,
  eyeY: 1.855, eyeX: 0.052, earY: 1.82, earX: 0.14, noseY: 1.80, mouthY: 1.75, browY: 1.89,
} as const;
const f = (n: number) => n.toFixed(4);

export const DETAIL_UNIFORMS = ['uAhoyDetail'] as const;

/** Global declarations + helper functions (fragment, after the uniform block). */
export function detailPars(): string {
  return [
    'uniform float uAhoyDetail;',
    'uniform sampler2D uAhoyFabric;',
    'varying vec3 vCharacterNormal;',
    'float aSkinW = 0.0;',
    'float ahoyH31(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }',
    'float ahoyN(vec3 p){',
    '  vec3 i = floor(p); vec3 q = fract(p); q = q * q * (3.0 - 2.0 * q);',
    '  float a = mix(mix(ahoyH31(i), ahoyH31(i + vec3(1.0,0.0,0.0)), q.x), mix(ahoyH31(i + vec3(0.0,1.0,0.0)), ahoyH31(i + vec3(1.0,1.0,0.0)), q.x), q.y);',
    '  float b = mix(mix(ahoyH31(i + vec3(0.0,0.0,1.0)), ahoyH31(i + vec3(1.0,0.0,1.0)), q.x), mix(ahoyH31(i + vec3(0.0,1.0,1.0)), ahoyH31(i + vec3(1.0,1.0,1.0)), q.x), q.y);',
    '  return mix(a, b, q.z);',
    '}',
    'float ahoyBlob(float v, float c, float w){ float t = (v - c) / w; return exp(-t * t); }',
  ].join('\n');
}

/** Spliced after the legacy grain lines in #include <color_fragment>. Declares aH (relief), aRough, aSheen, aEyeW. */
export function detailColor(): string {
  const L = LANDMARKS;
  return [
    'float aH = 0.0; float aRough = 0.0; float aSheen = 0.0; float aEye = 0.0;',
    'vec3 aP = vCharacterPosition;',
    // Triplanar fetch of the shared fabric tile (fabric-texture.ts) from bind-pose position; outside any branch so mip derivatives stay valid.
    'vec3 aTn = pow(abs(normalize(vCharacterNormal)), vec3(4.0)); aTn /= (aTn.x + aTn.y + aTn.z + 1e-4);',
    `float aTs = ${f(1 / FABRIC_TILE)};`,
    'vec4 aTex = texture2D(uAhoyFabric, aP.zy * aTs) * aTn.x + texture2D(uAhoyFabric, aP.xz * aTs) * aTn.y + texture2D(uAhoyFabric, aP.xy * aTs) * aTn.z;',
    // Fades from the screen-space footprint of each frequency band (derivatives stay outside the divergent branches).
    'float aFine = 1.0 - smoothstep(0.35, 1.3, fwidth(aP.x * 260.0) + fwidth(aP.y * 260.0) + fwidth(aP.z * 260.0));',
    'float aMid = 1.0 - smoothstep(0.35, 1.3, fwidth(aP.x * 60.0) + fwidth(aP.y * 60.0) + fwidth(aP.z * 60.0));',
    'if (uAhoyDetail > 0.5) {',
    '  bool aHi = uAhoyDetail > 1.5;',
    `  float aG = vCharacterSurface.z; float aId = vCharacterSurface.y > 0.5 ? 4.0 : (aG < ${f(GRAIN_THRESHOLDS[0])} ? 2.0 : (aG < ${f(GRAIN_THRESHOLDS[1])} ? 3.0 : (aG < ${f(GRAIN_THRESHOLDS[2])} ? 1.0 : (aG < ${f(GRAIN_THRESHOLDS[3])} ? 5.0 : 0.0))));`,
    '  float aY = aP.y; float aX = abs(aP.x); float aZ = aP.z;',
    '  vec3 aC = diffuseColor.rgb;',
    '  if (aId < 0.5) {',
    // ---- CLOTH ----
    // tidy: tailored cloth (grain 0.0575) skips the random sewn patches, salt streaks and stains, and wears more gently.
    '    float tidy = smoothstep(0.0565, 0.0585, aG);',
    '    float coarse = step(0.55, ahoyH31(floor(aP * 5.0)));',
    '    float sc = mix(300.0, 170.0, coarse);',
    '    float wa = (aP.x * 0.8 + aP.z * 0.6) * sc; float wb = aY * sc;',
    '    float ta = ahoyH31(vec3(floor(wa), 3.0, coarse)); float tb = ahoyH31(vec3(floor(wb), 7.0, coarse));',
    '    float plain = sin(wa * 6.2832) * sin(wb * 6.2832);',
    '    float twill = sin((wa + wb) * 6.2832);',
    `    float knitBand = smoothstep(${f(L.hips - 0.07)}, ${f(L.hips - 0.04)}, aY) * (1.0 - smoothstep(${f(L.hips + 0.07)}, ${f(L.hips + 0.10)}, aY));`,
    '    float knit = abs(fract(wa * 0.5 + abs(fract(wb * 0.5) - 0.5)) - 0.5) * 4.0 - 1.0;',
    `    float weave = mix(mix(plain, twill, step(${f(L.hips + 0.12)}, aY)), knit, knitBand);`,
    '    float slub = (ta + tb) * 0.5 - 0.5;',
    '    aH += weave * 0.00045 * aFine;',
    '    aC *= 1.0 + (weave * 0.07 + slub * 0.16) * aFine + slub * 0.05;',
    '    aRough += slub * 0.04 * aFine;',
    // texture: woven threads (plain weave blended with wool twill) plus dye / wear mottling
    '    float aFab = mix(aTex.r, aTex.b, 0.5) - 0.5;',
    '    aH += aFab * 0.0011; aC *= 1.0 + aFab * 0.34; aC *= 0.86 + 0.28 * aTex.a; aRough += (aTex.a - 0.5) * 0.12;',
    '    aSheen = 0.05;',
    '    if (aHi) {',
    // folds: ridges warped by noise, concentrated at elbows, knees, waist and armpits
    `      float armM = smoothstep(0.17, 0.22, aX) * ahoyBlob(aY, ${f(L.elbow)}, 0.07);`,
    `      float kneeM = ahoyBlob(aY, ${f(L.knee)}, 0.08);`,
    `      float waistM = ahoyBlob(aY, ${f(L.waist)}, 0.05);`,
    `      float pitM = smoothstep(0.14, 0.2, aX) * ahoyBlob(aY, ${f(L.shoulder - 0.1)}, 0.06);`,
    '      float foldM = max(max(armM, kneeM), max(waistM, pitM));',
    '      float fn = ahoyN(aP * vec3(9.0, 6.0, 9.0));',
    '      float fr = 0.5 + 0.5 * sin(aY * 85.0 + (aP.x + aP.z) * 30.0 * waistM + fn * 6.0);',
    '      aH += foldM * fr * 0.0016 * aMid;',
    '      aC *= 1.0 - 0.22 * foldM * (1.0 - fr) * aMid;',
    // wear: dirt at hems / cuffs / knees, salt streaks, threadbare patches
    '      float wn = ahoyN(aP * 14.0);',
    `      float hem = (1.0 - smoothstep(0.18, 0.42, aY)) + (1.0 - smoothstep(${f(L.wrist)}, ${f(L.wrist + 0.1)}, aY)) * step(0.2, aX) + kneeM * 0.6;`,
    '      aC *= 1.0 - clamp(hem, 0.0, 1.0) * (0.12 + 0.28 * wn) * (1.0 - 0.5 * tidy);',
    '      float salt = smoothstep(0.68, 0.86, ahoyN(vec3(aP.x * 22.0, aY * 2.5, aP.z * 22.0)));',
    '      aC = mix(aC, aC * 0.55 + vec3(0.42, 0.42, 0.40), salt * 0.26 * (1.0 - tidy));',
    '      float thin = (1.0 - smoothstep(0.12, 0.26, ahoyN(aP * 7.0 + 11.0)));',
    '      aC = mix(aC, aC * 1.18 + 0.03, thin * 0.5 * (1.0 - 0.7 * tidy)); aH -= thin * 0.00025; aRough += thin * 0.03;',
    // stains + stitched side seams + rare hash-placed patches
    '      float stain = smoothstep(0.72, 0.9, ahoyN(aP * 5.0 + 3.0)) * 0.22 * (1.0 - tidy); aC *= 1.0 - stain;',
    `      float seam = (1.0 - smoothstep(0.0015, 0.0045, abs(aX - 0.172))) * step(0.5, fract(aY * 150.0)) * step(${f(L.hips)}, aY) * (1.0 - step(${f(L.shoulder)}, aY));`,
    '      aC *= 1.0 - seam * 0.3; aH -= seam * 0.0004;',
    `      vec3 pc = aP * 8.0; vec3 pid = floor(pc); float pr = ahoyH31(pid + 17.0);`,
    `      vec2 pl = fract(pc.xy); float inside = step(0.18, pl.x) * step(pl.x, 0.82) * step(0.18, pl.y) * step(pl.y, 0.82);`,
    `      float edge = (1.0 - step(0.26, min(min(pl.x, 1.0 - pl.x), min(pl.y, 1.0 - pl.y)))) * step(0.5, fract((pl.x + pl.y) * 22.0));`,
    `      float patchOn = step(0.955, pr) * inside * step(0.25, aY) * (1.0 - step(${f(L.shoulder)}, aY)) * step(aX, 0.4) * (1.0 - tidy);`,
    '      vec3 pcol = vec3(ahoyH31(pid + 5.0), ahoyH31(pid + 9.0), ahoyH31(pid + 13.0)) * 0.45 + 0.18;',
    '      aC = mix(aC, pcol * (0.8 + 0.4 * (aC.r + aC.g + aC.b) / 3.0 + 0.2), patchOn * 0.85);',
    '      aC *= 1.0 - edge * patchOn * 0.35; aH += patchOn * 0.0004;',
    '    }',
    '  } else if (aId < 1.5) {',
    // ---- LEATHER ----
    '    float ln = ahoyN(aP * 120.0); float crackN = ahoyN(aP * 55.0 + 4.0);',
    '    float crack = 1.0 - smoothstep(0.0, 0.035, abs(crackN - 0.5));',
    '    aH += (ln - 0.5) * 0.0005 * aFine - crack * 0.0007 * aMid;',
    '    aC *= 1.0 + (ln - 0.5) * 0.18 * aFine - crack * 0.28 * aMid;',
    '    aRough += (ln - 0.5) * 0.10;',
    '    aH += (aTex.g - 0.5) * 0.0012; aC *= 1.0 + (aTex.g - 0.5) * 0.38; aC *= 0.84 + 0.32 * aTex.a; aRough += (aTex.a - 0.5) * 0.14;',
    '    if (aHi) { float scuff = smoothstep(0.66, 0.9, ahoyN(aP * 24.0 + 9.0)); aC = mix(aC, aC * 1.35 + 0.02, scuff * 0.5); aRough += scuff * 0.15; aRough -= (1.0 - smoothstep(0.0, 0.1, ahoyN(aP * 6.0))) * 0.08; }',
    '    aSheen = 0.015;',
    '  } else if (aId < 2.5) {',
    // ---- SKIN ----
    '    float pore = ahoyN(aP * 240.0); float micro = ahoyN(aP * 90.0 + 2.0);',
    '    aH += ((pore - 0.5) * 0.00022 * aFine + (micro - 0.5) * 0.00035 * aMid);',
    '    aC *= 1.0 + (pore - 0.5) * 0.06 * aFine;',
    '    if (aHi) {',
    `      float head = smoothstep(${f(L.neck - 0.02)}, ${f(L.neck + 0.1)}, aY);`,
    `      float neckM = smoothstep(${f(L.neck - 0.2)}, ${f(L.neck - 0.1)}, aY) * (1.0 - head);`,
    '      float front = smoothstep(-0.01, 0.06, aZ);',
    `      float forearm = step(0.2, aX) * (1.0 - smoothstep(${f(L.elbow + 0.1)}, ${f(L.elbow + 0.25)}, aY));`,
    '      float hand = forearm * (1.0 - smoothstep(0.93, 1.0, aY));',
    '      float sun = clamp(max(max(head, neckM), forearm), 0.0, 1.0);',
    `      float inner = step(aX, 0.255) * step(0.2, aX) * smoothstep(${f(L.wrist)}, ${f(L.wrist + 0.2)}, aY) * (1.0 - smoothstep(${f(L.shoulder - 0.05)}, ${f(L.shoulder)}, aY)) * (1.0 - head);`,
    '      float mott = ahoyN(aP * 16.0) - 0.5;',
    // large-scale colour: sunburn tint, flushed cheeks / nose / ears / knuckles, paler inner arms
    '      vec3 burn = vec3(1.0, 0.80, 0.72);',
    '      aC *= mix(vec3(1.0), burn, sun * (0.45 + mott * 0.5));',
    `      float cheek = ahoyBlob(length(vec2(aX - 0.085, aY - 1.79)), 0.0, 0.045) * front * head;`,
    `      float nose = ahoyBlob(length(vec2(aX, aY - ${f(L.noseY)})), 0.0, 0.028) * step(0.05, aZ) * head;`,
    `      float ear = smoothstep(0.115, 0.14, aX) * ahoyBlob(aY, ${f(L.earY)}, 0.05) * head;`,
    '      float knuckle = hand * 0.45;',
    '      float flush = clamp(cheek * 0.55 + nose * 0.7 + ear * 0.8 + knuckle, 0.0, 1.0);',
    '      aC = mix(aC, aC * vec3(1.12, 0.72, 0.68), flush * 0.8);',
    '      aC = mix(aC, aC * 1.06 + 0.015, inner * 0.7);',
    '      aC *= 1.0 + mott * 0.12;',
    // freckles and moles by position hash
    '      vec3 fc = aP * 170.0; vec3 fid = floor(fc);',
    '      float fd = length(fract(fc) - 0.5);',
    '      float freckle = step(0.94, ahoyH31(fid + 3.0)) * (1.0 - smoothstep(0.18, 0.42, fd)) * sun * aFine;',
    '      vec3 mc = aP * 42.0; float mole = step(0.992, ahoyH31(floor(mc))) * (1.0 - smoothstep(0.2, 0.34, length(fract(mc) - 0.5))) * aMid;',
    '      aC *= 1.0 - freckle * 0.28 - mole * 0.55; aC.r += freckle * 0.01;',
    // fine wrinkles: forehead lines, eye corners, knuckles
    `      float fore = smoothstep(${f(L.browY + 0.02)}, ${f(L.browY + 0.04)}, aY) * (1.0 - smoothstep(1.97, 2.0, aY)) * front * step(aX, 0.1);`,
    '      float line = 0.5 + 0.5 * sin(aY * 330.0 + ahoyN(aP * 25.0) * 3.0);',
    `      float crow = ahoyBlob(length(vec2(aX - 0.092, aY - ${f(L.eyeY - 0.005)})), 0.0, 0.016) * front * head;`,
    '      float crowL = 0.5 + 0.5 * sin((aY - aX * 1.6) * 520.0);',
    '      float knk = hand * 0.5 * (0.5 + 0.5 * sin(aY * 420.0 + ahoyN(aP * 40.0) * 2.0));',
    '      float wr = fore * (1.0 - line) + crow * (1.0 - crowL) + knk;',
    '      aH -= wr * 0.0005 * aMid; aC *= 1.0 - wr * 0.08;',
    // gloss: oily T-zone, drier cheeks / hands / arms
    `      float tzone = head * front * step(aX, 0.05) * smoothstep(1.7, 1.78, aY) * (1.0 - smoothstep(1.93, 1.99, aY));`,
    '      aRough += -0.14 * tzone + 0.1 * (forearm + inner) + (pore - 0.5) * 0.12;',
    // eyes: wet cornea, iris ring, bloodshot sclera (eyes are skin-surface discs; detect by position)
    `      vec2 ep = vec2(aX - ${f(L.eyeX)}, (aY - ${f(L.eyeY)}) * 1.25);`,
    '      float er = length(ep);',
    '      aEye = (1.0 - smoothstep(0.014, 0.017, er)) * step(0.075, aZ) * head;',
    '      if (aEye > 0.0) {',
    '        float irisM = 1.0 - smoothstep(0.0085, 0.0105, er);',
    '        float ang = atan(ep.y, ep.x + 1e-5);',
    '        float fibre = 0.5 + 0.5 * sin(ang * 26.0 + ahoyN(vec3(ang * 3.0, er * 300.0, 1.0)) * 4.0);',
    '        float ring = smoothstep(0.0072, 0.0092, er) * (1.0 - smoothstep(0.0092, 0.0106, er));',
    '        aC *= mix(1.0, 0.8 + 0.4 * fibre, irisM * 0.6);',
    '        aC *= 1.0 - ring * 0.45;',
    '        float vein = smoothstep(0.72, 0.9, ahoyN(vec3(aX * 500.0, aY * 500.0, 2.0))) * (1.0 - irisM) * smoothstep(0.0105, 0.0135, er);',
    '        aC = mix(aC, aC * vec3(1.0, 0.62, 0.6), vein * 0.5 + (1.0 - irisM) * 0.05);',
    '        aH *= 0.0; aRough = -0.5;',
    '      }',
    '      aSkinW = 1.0 - aEye;',
    '    }',
    '    aSheen = 0.01;',
    '  } else if (aId < 3.5) {',
    // ---- HAIR ----
    '    float st = ahoyN(vec3(aP.x * 420.0, aY * 9.0, aP.z * 420.0));',
    '    float st2 = ahoyN(vec3(aP.x * 150.0, aY * 5.0, aP.z * 150.0) + 6.0);',
    '    aC *= 0.78 + 0.44 * (st * 0.6 + st2 * 0.4) * (0.4 + 0.6 * aFine) + 0.0;',
    '    aH += (st - 0.5) * 0.0004 * aFine;',
    `    float band = ahoyBlob(aY, ${f(L.headTop - 0.14)}, 0.05);`,
    '    aRough -= 0.22 * band * (0.4 + st) + 0.1 * (st2 - 0.5);',
    '    aSheen = 0.04;',
    '  } else if (aId < 4.5) {',
    // ---- METAL ----
    '    float br = ahoyN(vec3(aP.x * 500.0, aY * 14.0, aP.z * 500.0));',
    '    float scr = 1.0 - smoothstep(0.0, 0.025, abs(ahoyN(vec3(aP.x * 30.0, aY * 340.0, aP.z * 30.0)) - 0.5));',
    '    aH += (br - 0.5) * 0.00015 * aFine - scr * 0.0003 * aMid;',
    '    aC *= 0.9 + 0.2 * br * (0.5 + 0.5 * aFine) + scr * 0.12 * aMid;',
    '    aRough += (br - 0.5) * 0.12 + scr * 0.12;',
    '  } else {',
    // ---- WOOD ----
    '    float wn = ahoyN(vec3(aP.x * 40.0, aY * 3.0, aP.z * 40.0));',
    '    float rings = 0.5 + 0.5 * sin((aP.x + aP.z) * 120.0 + wn * 7.0);',
    '    float fine = ahoyN(vec3(aP.x * 300.0, aY * 12.0, aP.z * 300.0));',
    '    aH += (rings - 0.5) * 0.0006 * aMid + (fine - 0.5) * 0.0003 * aFine;',
    '    aC *= 0.82 + 0.3 * rings * (0.5 + 0.5 * aMid) + (fine - 0.5) * 0.12 * aFine;',
    '    aRough += (fine - 0.5) * 0.1;',
    '  }',
    '  diffuseColor.rgb = aC;',
    '}',
    'float aHx = dFdx(aH); float aHy = dFdy(aH);',
  ].join('\n');
}

/** After <normal_fragment_maps>: screen-space-derivative bump (no tangents). */
export function detailNormal(): string {
  return [
    'if (uAhoyDetail > 0.5) {',
    '  vec3 aSx = dFdx(-vViewPosition); vec3 aSy = dFdy(-vViewPosition);',
    '  vec3 aR1 = cross(aSy, normal); vec3 aR2 = cross(normal, aSx);',
    '  float aDet = dot(aSx, aR1);',
    '  if (abs(aDet) > 1e-12) { vec3 aGrad = sign(aDet) * (aHx * aR1 + aHy * aR2); normal = normalize(abs(aDet) * normal - aGrad); }',
    '}',
  ].join('\n');
}

/** After <emissivemap_fragment>: cloth fuzz sheen, skin subsurface glow (thin ears / grazing edges), wet eye highlight. */
export function detailEmissive(): string {
  return [
    'if (uAhoyDetail > 0.5) {',
    '  float aNV = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);',
    '  float aGraze = pow(1.0 - aNV, 2.6);',
    '  totalEmissiveRadiance += diffuseColor.rgb * aSheen * aGraze * 0.5;',
    '  if (uAhoyDetail > 1.5) {',
    '    totalEmissiveRadiance += diffuseColor.rgb * vec3(0.55, 0.12, 0.07) * aSkinW * aGraze * 0.14;',
    `    float aThin = smoothstep(0.115, 0.14, abs(vCharacterPosition.x)) * ahoyBlob(vCharacterPosition.y, ${f(LANDMARKS.earY)}, 0.05) * aSkinW;`,
    '    totalEmissiveRadiance += diffuseColor.rgb * vec3(0.35, 0.08, 0.04) * aThin * (0.12 + aGraze * 0.5);',
    '  }',
    '}',
  ].join('\n');
}

/** Wrap-diffuse with a warm terminator, applied inside RE_Direct_Physical when aSkinW > 0. */
export const WRAP_TARGET = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
export function detailWrap(): string {
  return [
    WRAP_TARGET,
    'if (aSkinW > 0.0) {',
    '  float aWrapNL = clamp((dot(geometryNormal, directLight.direction) + 0.45) / 1.45, 0.0, 1.0);',
    '  float aTerm = aWrapNL - dotNL;',
    '  reflectedLight.directDiffuse += directLight.color * aTerm * diffuseBRDF * vec3(1.0, 0.42, 0.3) * aSkinW * 0.8;',
    '}',
  ].join('\n');
}

/** The complete set of snippets (for tests and the material). */
export function detailGlsl() {
  return { pars: detailPars(), color: detailColor(), normal: detailNormal(), emissive: detailEmissive(), wrap: detailWrap() };
}
