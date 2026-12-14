// Swim material for the diver-view creatures: MeshStandardMaterial (so scene fog, lights and the sky env all apply) with the
// body wave / fin flutter / wing beat / bell pulse done in the vertex shader from per-material uniforms (uPhase, uAmp) and a
// per-instance offset (gl_InstanceID) for schools. Geometry layout: see fish-models.ts (attribute aFlex).
import * as THREE from 'three';
import { scaleTexture } from './fish-textures';

export type SwimMode = 'fish' | 'dolphin' | 'manta' | 'turtle' | 'jelly' | 'octopus';

export interface SwimUniforms {
  uTime: { value: number };
  uPhase: { value: number };
  uAmp: { value: number };
  uFlash: { value: number };
}

interface Config {
  mode: SwimMode;
  defines: Record<string, string | number>;
  roughness: number; metalness: number;
  sheen: [number, number, number];
  scales: boolean;
  glass?: boolean;
  emissive?: THREE.ColorRepresentation;
}

export const SWIM_CONFIG: Record<string, Config> = {
  reef_fish: { mode: 'fish', defines: { C_PIVOT: '0.05', C_LEN: '0.5', C_K: '5.5', C_AMP: '0.1', C_FLUT: '0.05', C_BURST: 1 }, roughness: 0.4, metalness: 0.12, sheen: [0.5, 0.8, 1], scales: true },
  angelfish: { mode: 'fish', defines: { C_PIVOT: '0.0', C_LEN: '0.45', C_K: '5.0', C_AMP: '0.07', C_FLUT: '0.06' }, roughness: 0.35, metalness: 0.2, sheen: [0.9, 0.8, 1], scales: true },
  reef_shark: { mode: 'fish', defines: { C_PIVOT: '0.25', C_LEN: '2.1', C_K: '1.9', C_AMP: '0.3', C_FLUT: '0.0' }, roughness: 0.3, metalness: 0.28, sheen: [0.4, 0.6, 0.7], scales: false },
  dolphin: { mode: 'dolphin', defines: { C_PIVOT: '0.15', C_LEN: '1.45', C_K: '1.6', C_AMP: '0.2', C_FLUT: '0.0', C_VERT: 1 }, roughness: 0.34, metalness: 0.1, sheen: [0.5, 0.7, 0.9], scales: false },
  manta_ray: { mode: 'manta', defines: { C_PIVOT: '0', C_LEN: '1', C_K: '1.6', C_AMP: '0.11', C_FLUT: '0.0' }, roughness: 0.45, metalness: 0.05, sheen: [0.4, 0.6, 0.9], scales: false },
  turtle: { mode: 'turtle', defines: { C_PIVOT: '0', C_LEN: '1', C_K: '1', C_AMP: '0.32', C_FLUT: '0.0' }, roughness: 0.55, metalness: 0.0, sheen: [0.3, 0.5, 0.3], scales: false },
  jellyfish: { mode: 'jelly', defines: { C_PIVOT: '0', C_LEN: '1', C_K: '1', C_AMP: '0.1', C_FLUT: '0.0' }, roughness: 0.25, metalness: 0.0, sheen: [0.9, 0.6, 1], scales: false, glass: true, emissive: '#7a3fb0' },
  octopus: { mode: 'octopus', defines: { C_PIVOT: '0', C_LEN: '1', C_K: '1', C_AMP: '0.1', C_FLUT: '0.0' }, roughness: 0.6, metalness: 0.0, sheen: [0.6, 0.3, 0.2], scales: false },
};

const MODE_DEFINE: Record<SwimMode, string> = { fish: 'M_FISH', dolphin: 'M_FISH', manta: 'M_MANTA', turtle: 'M_TURTLE', jelly: 'M_JELLY', octopus: 'M_OCTO' };

const VERT_PARS = /* glsl */ `
  #include <common>
  attribute vec2 aFlex;
  uniform float uTime;
  uniform float uPhase;
  uniform float uAmp;
`;

const VERT_BODY = /* glsl */ `
  #include <begin_vertex>
  float cid = 0.0;
  #ifdef USE_INSTANCING
    cid = float(gl_InstanceID);
  #endif
  float ph = uPhase * (1.0 + 0.05 * cid) + cid * 1.9;
  float wt = aFlex.x;
  float kd = aFlex.y;
  #if defined(M_FISH)
    float tl = clamp((C_PIVOT - position.z) / C_LEN, 0.0, 1.0);
    float amp = C_AMP * uAmp;
    #ifdef C_BURST
      amp *= 0.45 + 0.55 * smoothstep(-0.3, 0.7, sin(uTime * 0.9 + cid * 2.3));
    #endif
    float wv = sin(ph + position.z * C_K) * tl * tl * amp;
    #ifdef C_VERT
      transformed.y += wv;
    #else
      transformed.x += wv;
      transformed.x -= sin(ph + C_PIVOT * C_K) * 0.12 * amp * (1.0 - tl) * clamp(position.z * 2.0, 0.0, 1.0);
    #endif
    transformed += normal * sin(ph * 1.6 + position.z * 7.0 + cid) * wt * C_FLUT * uAmp;
  #elif defined(M_MANTA)
    if (kd < 0.5) {
      float ax = abs(position.x);
      transformed.y += sin(ph - ax * C_K) * C_AMP * uAmp * ax * ax;
      transformed.z += cos(ph - ax * C_K) * 0.03 * uAmp * ax * ax;
    } else {
      transformed.x += sin(ph * 0.8 - wt * 5.0) * wt * 0.14 * uAmp;
      transformed.y += sin(ph * 0.8 - wt * 5.0 + 1.2) * wt * 0.05 * uAmp;
    }
  #elif defined(M_TURTLE)
    float sg = position.x >= 0.0 ? 1.0 : -1.0;
    float alt = kd > 1.5 ? sg * 1.7 : 0.0;
    float stroke = sin(ph + alt);
    transformed.y += stroke * wt * C_AMP * uAmp;
    transformed.z -= cos(ph + alt) * wt * 0.1 * uAmp;
    transformed.x += sg * stroke * wt * 0.06 * uAmp;
  #elif defined(M_JELLY)
    float pulse = sin(ph);
    if (kd < 0.5) {
      transformed.xz *= 1.0 - pulse * 0.16 * wt;
      transformed.y *= 1.0 + pulse * 0.08;
    } else {
      transformed.xz *= 1.0 - pulse * 0.1 * (1.0 - wt);
      float lag = ph - wt * 3.5;
      transformed.x += sin(lag + position.z * 5.0) * wt * C_AMP * uAmp;
      transformed.z += cos(lag * 0.9 + position.x * 5.0) * wt * C_AMP * uAmp;
      transformed.y += pulse * wt * 0.05;
    }
  #elif defined(M_OCTO)
    if (kd > 0.5) {
      float lag = ph * 0.8 - wt * 4.0;
      transformed.x += sin(lag + position.z * 3.0) * wt * 0.12 * uAmp;
      transformed.z += cos(lag + position.x * 3.0) * wt * 0.12 * uAmp;
      transformed.y += sin(lag * 1.3) * wt * 0.04;
    } else {
      transformed *= 1.0 + sin(ph * 0.7) * 0.02;
    }
  #endif
`;

const FRAG_PARS = /* glsl */ `
  #include <common>
  uniform float uFlash;
  uniform vec3 uSheen;
`;

const FRAG_GLOW = /* glsl */ `
  #include <emissivemap_fragment>
  float fres = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 3.0);
  totalEmissiveRadiance += uSheen * fres * 0.14 + vec3(0.5, 0.58, 0.66) * uFlash * 0.55;
  #ifdef C_GLASS
    diffuseColor.a *= mix(0.38, 0.95, fres);
    totalEmissiveRadiance += uSheen * 0.12;
  #endif
`;

export interface SwimMaterial { material: THREE.MeshStandardMaterial; uniforms: SwimUniforms }

/** One material per drawn creature (per-creature phase uniforms); the compiled program is shared via customProgramCacheKey. */
export function swimMaterial(species: string, time: { value: number }): SwimMaterial {
  const cfg = SWIM_CONFIG[species] ?? SWIM_CONFIG.reef_fish;
  const uniforms: SwimUniforms = { uTime: time, uPhase: { value: 0 }, uAmp: { value: 1 }, uFlash: { value: 0 } };
  const tex = cfg.scales ? scaleTexture() : null;
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, side: THREE.DoubleSide, roughness: cfg.roughness, metalness: cfg.metalness, envMapIntensity: 0.9,
    transparent: !!cfg.glass, depthWrite: !cfg.glass, opacity: cfg.glass ? 0.8 : 1,
    emissive: cfg.emissive ?? '#000000', emissiveIntensity: cfg.glass ? 0.7 : 0,
    roughnessMap: tex, bumpMap: tex, bumpScale: 0.6,
  });
  material.defines = { ...(material.defines ?? {}), [MODE_DEFINE[cfg.mode]]: 1, ...cfg.defines, ...(cfg.glass ? { C_GLASS: 1 } : {}) };
  const sheen = new THREE.Vector3(...cfg.sheen);
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, { uSheen: { value: sheen } });
    shader.vertexShader = shader.vertexShader.replace('#include <common>', VERT_PARS).replace('#include <begin_vertex>', VERT_BODY);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', FRAG_PARS).replace('#include <emissivemap_fragment>', FRAG_GLOW);
  };
  material.customProgramCacheKey = () => 'sealife-swim-v1-' + species;
  return { material, uniforms };
}
