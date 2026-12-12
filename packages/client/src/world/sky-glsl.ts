// GLSL chunks for the sky dome (world/sky.ts): cheap hash noise, layered clouds (cirrus, mackerel sky, altocumulus,
// stratus + a short raymarch through a cumulus / cumulonimbus slab) and the moon disk. All edges ascend (e0 < e1).
// Defines (set by Sky): CLOUD_STEPS (0 = no march, 2D cumulus fallback), CLOUD_LIGHT_STEPS, SKY_MILKY.

/** Dependency-free noise (no sin hashes). */
export const SKY_NOISE_GLSL = /* glsl */ `
float h12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 h22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.103, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h12(i), h12(i + vec2(1.0, 0.0)), u.x), mix(h12(i + vec2(0.0, 1.0)), h12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float f2(vec2 p) {
  float v = n2(p) * 0.55;
  v += n2(p * 2.03 + 11.3) * 0.28;
  v += n2(p * 4.11 + 3.7) * 0.17;
  return v;
}
// Pseudo-3D value noise: two 2D slices blended along y (cheap billows that evolve with y / time).
float n3(vec3 p) {
  float iy = floor(p.y);
  float fy = fract(p.y);
  fy = fy * fy * (3.0 - 2.0 * fy);
  return mix(n2(p.xz + vec2(37.0, 17.0) * iy), n2(p.xz + vec2(37.0, 17.0) * (iy + 1.0)), fy);
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float hgPhase(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * 3.14159 * pow(1.0 + g2 - 2.0 * g * c, 1.5));
}
`;

/** Cloud uniforms shared by the layer functions. */
export const SKY_CLOUD_UNIFORMS_GLSL = /* glsl */ `
uniform vec4 uLayers;     // cirrus, cirrocumulus, altocumulus, stratus
uniform vec4 uCu;         // cumulus cover, cumulonimbus, base darkness, unused
uniform vec3 uCloudLightDir;
uniform vec3 uCloudLight; // key light colour x strength (sun by day, moon by night)
uniform float uWarm;      // 0..1 sunrise / sunset warmth for undersides
uniform vec2 uWindDir;    // unit wind heading on xz
`;

/** Cloud functions. Needs SKY_NOISE_GLSL + SKY_CLOUD_UNIFORMS_GLSL + uWind, uTime, uSun, uSunVis, uDeckLit, uDeckShade. */
export const SKY_CLOUDS_GLSL = /* glsl */ `
// Over a layer plane: ray direction -> plane coordinates (perspective compression toward the horizon).
vec2 layerUv(vec3 d, float scale) { return d.xz / (d.y + 0.07) * scale; }

// Returns alpha in .a, lit factor (0 shade .. 1 lit) in .x.
vec2 cirrusLayer(vec3 d, float amount) {
  vec2 uv = layerUv(d, 0.9) + uWind * 7.0;
  vec2 r = vec2(dot(uv, uWindDir), dot(uv, vec2(-uWindDir.y, uWindDir.x)));
  r.y += (n2(r * 0.35 + 5.0) - 0.5) * 2.4;          // curl
  float streak = f2(vec2(r.x * 0.35, r.y * 2.6) + uTime * 0.004);
  float fine = n2(vec2(r.x * 1.2, r.y * 9.0));
  float a = smoothstep(0.55 - amount * 0.28, 0.9 - amount * 0.2, streak) * (0.45 + 0.55 * fine);
  return vec2(1.0, a * 0.62 * amount);
}

vec2 mackerelLayer(vec3 d, float amount) {
  vec2 uv = layerUv(d, 1.3) + uWind * 5.0;
  float patchN = f2(uv * 0.55 + 21.0 + uTime * 0.0015);
  float cells = n2(uv * 7.0) * 0.6 + n2(uv * 15.0 + 3.0) * 0.4;
  float mask = smoothstep(0.62 - amount * 0.3, 0.84 - amount * 0.25, patchN);
  float a = mask * smoothstep(0.38, 0.72, cells);
  float lit = clamp(0.6 + (n2(uv * 7.0) - n2(uv * 7.0 + uCloudLightDir.xz * 0.4)) * 2.5, 0.0, 1.0);
  return vec2(lit, a * 0.7);
}

vec2 altoLayer(vec3 d, float amount) {
  vec2 uv = layerUv(d, 1.0) + uWind * 4.0;
  vec2 r = vec2(dot(uv, uWindDir), dot(uv, vec2(-uWindDir.y, uWindDir.x)));
  float warp = f2(r * 0.5 + 9.0) * 3.0;
  float rolls = 0.5 + 0.5 * sin(r.y * 4.2 + warp * 2.0 + uTime * 0.01);
  float patchN = f2(uv * 0.45 + 40.0 + uTime * 0.002);
  float body = f2(uv * 2.4 + vec2(0.0, uTime * 0.003));
  float dens = smoothstep(0.66 - amount * 0.34, 0.95 - amount * 0.3, patchN) * (0.35 + 0.65 * rolls) * smoothstep(0.28, 0.62, body + rolls * 0.2);
  float lit = clamp(0.55 + (body - f2(uv * 2.4 + uCloudLightDir.xz * 0.25)) * 3.2, 0.0, 1.0);
  return vec2(lit, clamp(dens * 1.15, 0.0, 0.92));
}

vec2 stratusLayer(vec3 d, float amount) {
  vec2 uv = layerUv(d, 0.75) + uWind * 3.0;
  float n = f2(uv * 1.1 + uTime * 0.002);
  float dens = clamp(amount * (0.62 + 0.9 * (n - 0.35)), 0.0, 0.96);
  float lit = clamp(0.35 + 0.35 * n - uCu.z * 0.25, 0.0, 1.0);
  return vec2(lit, dens);
}

#if CLOUD_STEPS > 0
const float CU_BASE = 1.5;   // km
float cuThick() { return mix(1.5, 4.2, uCu.y); }

// Slab density at world position p (km). cheapOnly skips the billow detail (used by the light march).
float cuDensity(vec3 p, bool cheapOnly, float lod) {
  float thick = cuThick();
  float h = (p.y - CU_BASE) / thick;
  if (h < 0.0 || h > 1.0) return 0.0;
  vec2 q = p.xz * 0.6 + uWind * 5.0;
  float cov = f2(q * 0.55 + 3.1 + uTime * 0.0004);
  float thr = mix(0.72, 0.38, uCu.x);
  float base = cov - thr;
  if (base <= 0.0 && uCu.y < 0.05) return 0.0;
  float topH = clamp(0.28 + base * 4.0 + uCu.y * 0.5, 0.2, 1.0);
  float prof = smoothstep(0.0, 0.08, h) * (1.0 - smoothstep(topH * 0.45, topH, h));
  float core = clamp(base * (1.4 + 2.2 * lod), 0.0, 1.0) * prof;
  // Cumulonimbus anvil: the tower spreads wide at the top.
  float anvil = uCu.y * smoothstep(0.5, 0.72, h) * (1.0 - smoothstep(0.78, 1.0, h)) * smoothstep(thr - 0.18, thr + 0.04, cov);
  if (cheapOnly) return max(core * 0.8, anvil * 0.7);
  float detail = n3(vec3(p.xz * 2.6 + uWind * 5.0, h * 2.6 + uTime * 0.012)) * 0.6 + n3(vec3(p.xz * 6.5 - uWind * 5.0, h * 5.0 + 7.0 + uTime * 0.02)) * 0.4;
  float d = clamp((core - (1.0 - detail) * 0.62 * lod) * 2.4, 0.0, 1.0);
  return max(d, anvil * clamp(detail * 1.5, 0.0, 1.0) * 0.85);
}

// Marches the slab. Returns premultiplied scattered light in rgb and coverage (1 - transmittance) in a.
vec4 cuMarch(vec3 d) {
  float thick = cuThick();
  float t0 = CU_BASE / d.y, t1 = (CU_BASE + thick) / d.y;
  float dt = (t1 - t0) / float(CLOUD_STEPS);
  float t = t0 + dt * (0.5 * ign(gl_FragCoord.xy) + 0.5 * h12(gl_FragCoord.xy * 0.731 + 17.0));
  vec3 ldir = normalize(vec3(uCloudLightDir.x, max(uCloudLightDir.y, 0.06), uCloudLightDir.z));
  float cosT = dot(d, normalize(uCloudLightDir));
  float phase = mix(hgPhase(cosT, -0.2), hgPhase(cosT, 0.62), 0.4) * 4.0 + 0.35;
  vec3 sum = vec3(0.0);
  float T = 1.0;
  for (int i = 0; i < CLOUD_STEPS; i++) {
    vec3 p = d * t;
    float dens = cuDensity(p, false, 1.0 - smoothstep(0.6, 2.5, dt));
    if (dens > 0.015) {
      float ld = 0.0;
      for (int j = 0; j < CLOUD_LIGHT_STEPS; j++) {
        float fj = float(j) + 1.0;
        ld += cuDensity(p + ldir * (0.22 * fj * fj), true, 0.0);
      }
      float beer = exp(-ld * 1.6);
      float powder = 1.0 - exp(-dens * 5.0);
      float h = clamp((p.y - CU_BASE) / thick, 0.0, 1.0);
      float direct = clamp(beer * (0.5 + 0.5 * powder) * phase * 1.5, 0.0, 1.3);
      vec3 shade = uDeckShade * (0.55 + 0.45 * h) * (1.0 - 0.55 * uCu.z * (1.0 - h * 0.6));
      vec3 L = mix(shade, uDeckLit, clamp(direct, 0.0, 1.0)) + uCloudLight * max(direct - 1.0, 0.0) * 0.4;
      // Warm sunrise / sunset glow on the flat, shaded undersides.
      L += uDeckLit * uWarm * (1.0 - h) * (0.25 + 0.55 * max(dot(normalize(d.xz + 1e-4), normalize(uCloudLightDir.xz + 1e-4)), 0.0));
      float a = 1.0 - exp(-dens * dt * 5.5);
      sum += T * a * L;
      T *= 1.0 - a;
      if (T < 0.03) break;
    }
    t += dt;
  }
  return vec4(sum, 1.0 - T);
}
#endif

// Composite every cloud layer over col (back to front). y = sky elevation. Returns the final colour; A = total cover.
vec3 skyClouds(vec3 col, vec3 d, float y, float s, out float A) {
  A = 0.0;
  float fade = smoothstep(0.03, 0.22, y);
  // aerial haze toward the horizon colour with perspective (no seam)
  float hz = clamp(pow(1.0 - clamp(y * 1.9, 0.0, 1.0), 2.4) * 0.9 + uHaze * (1.0 - smoothstep(0.0, 0.45, y)), 0.0, 1.0);
  vec3 silver = uCloudLight * pow(max(dot(d, normalize(uCloudLightDir)), 0.0), 5.0);
  float dark = uCu.z;
  float cirrus = uLayers.x;
  // High thin layers first (furthest), tinted by the sun even after sunset.
  if (cirrus > 0.01) {
    vec2 c = cirrusLayer(d, cirrus);
    vec3 cc = mix(uDeckShade, uDeckLit, 0.82) + uDeckLit * uWarm * 0.45 + silver * 0.5;
    cc = mix(cc, uHorizon, hz);
    float a = c.y * fade;
    col = mix(col, cc, a);
    A = max(A, a * 0.6);
  }
  if (uLayers.y > 0.01) {
    vec2 c = mackerelLayer(d, uLayers.y);
    vec3 cc = mix(uDeckShade, uDeckLit, c.x) + uDeckLit * uWarm * 0.35 + silver * 0.35;
    cc *= 1.0 - 0.3 * dark;
    cc = mix(cc, uHorizon, hz);
    float a = c.y * fade;
    col = mix(col, cc, a);
    A = max(A, a * 0.8);
  }
  if (uLayers.z > 0.01) {
    vec2 c = altoLayer(d, uLayers.z);
    vec3 cc = mix(uDeckShade, uDeckLit, c.x) + uDeckLit * uWarm * 0.3 + silver * 0.3;
    cc *= 1.0 - 0.4 * dark;
    cc = mix(cc, uHorizon, hz);
    float a = c.y * fade;
    col = mix(col, cc, a);
    A = max(A, a);
  }
  if (uLayers.w > 0.01) {
    vec2 c = stratusLayer(d, uLayers.w);
    vec3 cc = mix(uDeckShade, uDeckLit, c.x) * (1.0 - 0.45 * dark) + uDeckLit * uWarm * 0.2;
    cc = mix(cc, uHorizon, hz * 0.8);
    float a = c.y * fade;
    col = mix(col, cc, a);
    A = max(A, a);
  }
#if CLOUD_STEPS > 0
  if ((uCu.x > 0.03 || uCu.y > 0.05) && y > 0.012) {
    vec4 m = cuMarch(d);
    float a = m.a * fade;
    vec3 straight = m.rgb / max(m.a, 1e-3);
    // Bright rim / silver lining where thin cloud edges sit toward the light.
    straight += silver * (1.0 - m.a) * 0.55;
    straight = mix(straight, uHorizon, hz);
    col = mix(col, straight, a);
    A = max(A, a);
  }
#endif
  return col;
}
`;

/** Moon disk with maria + craters (procedural), phase terminator, limb darkening. Returns rgb in .rgb and coverage in .a. */
export const SKY_MOON_GLSL = /* glsl */ `
uniform float uMoonPhase;
uniform float uMoonVis;

float craters(vec2 p) {
  float c = 0.0;
  vec2 g = floor(p);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 cell = g + vec2(float(i), float(j));
      vec2 r = h22(cell);
      float rad = 0.12 + 0.3 * h12(cell + 7.7);
      float dist = length(p - cell - r) / rad;
      // dark floor, bright rim
      c += (1.0 - smoothstep(0.0, 0.85, dist)) * -0.2 + smoothstep(0.7, 1.0, dist) * (1.0 - smoothstep(1.0, 1.3, dist)) * 0.18;
    }
  }
  return c;
}

vec4 moonDisk(vec3 d, float mdot) {
  const float R = 0.042; // angular radius (rad): ~1.7x the old disk
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir));
  vec3 up2 = cross(uMoonDir, right);
  vec2 p = vec2(dot(d, right), dot(d, up2)) / (mdot * R);
  float rr = length(p);
  if (rr > 1.02) return vec4(0.0);
  float zz = sqrt(max(1.0 - rr * rr, 0.0));
  vec3 n = vec3(p, zz);
  float a = 6.2831853 * uMoonPhase;
  vec3 L = normalize(vec3(-sin(a), 0.15, -cos(a)));
  float lit = smoothstep(-0.03, 0.14, dot(n, L));
  // surface: maria (big dark patches), highland mottling, craters
  float mare = smoothstep(0.47, 0.6, f2(p * 1.5 + 4.2) + 0.12 * p.x - 0.05);
  float albedo = 0.95 - 0.5 * mare + (f2(p * 6.0 + 1.3) - 0.5) * 0.18 + craters(p * 5.0 + 2.0) * (1.0 - 0.6 * mare);
  float limb = 0.62 + 0.38 * pow(max(zz, 0.0), 0.35);
  float light = lit + (1.0 - lit) * 0.05; // earthshine on the dark side
  vec3 tint = mix(vec3(1.0), vec3(1.0, 0.72, 0.48), 0.85 * (1.0 - smoothstep(0.0, 0.4, uMoonDir.y)));
  vec3 rgb = uMoonCol * tint * albedo * light * limb * 1.3;
  float cover = 1.0 - smoothstep(0.93, 1.0, rr);
  return vec4(rgb, cover);
}
`;
