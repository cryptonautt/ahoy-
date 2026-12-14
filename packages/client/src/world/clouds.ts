// Layered cloud billboards (high quality): one instanced draw of soft, self-shadowed puffs at 280–480 m, drifting
// with the shared wind and wrapping around the camera. Lit by the current sun/moon (silver lining toward the sun),
// hazed into the horizon colour with distance/visibility, and thinned or thickened by cloud cover.
// The texture atlas is generated once on the CPU (no downloads). Instances are CPU-sorted back to front each frame.
import * as THREE from 'three';
import type { AtmoFrame } from './atmosphere-look';

const AREA = 4200;
const TILE = 128;

function cloudAtlas(): THREE.DataTexture {
  const size = TILE * 2;
  const dens = new Float32Array(size * size);
  let s = 987654321;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let tile = 0; tile < 4; tile++) {
    const ox = (tile % 2) * TILE, oy = Math.floor(tile / 2) * TILE;
    const blobs: [number, number, number][] = [];
    const n = 16 + Math.floor(rnd() * 8);
    for (let i = 0; i < n; i++) {
      const u = 0.18 + rnd() * 0.64;
      // Taller in the middle, flat-ish bottom (cumulus).
      const hump = 1 - Math.abs(u - 0.5) * 1.6;
      const r = (0.07 + rnd() * 0.1) * (0.6 + hump * 0.7);
      const v = 0.38 + r * 0.6 + rnd() * hump * 0.28;
      blobs.push([u, v, r]);
    }
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      const u = (x + 0.5) / TILE, v = (y + 0.5) / TILE;
      let d = 0;
      for (const [bu, bv, br] of blobs) {
        const dx = u - bu, dy = v - bv;
        d += Math.exp(-(dx * dx + dy * dy) / (br * br));
      }
      // Soft cut at the bottom and fade at the tile border.
      const edge = Math.min(u, 1 - u, v, 1 - v);
      d *= Math.min(1, edge / 0.08) * Math.min(1, Math.max(0, (v - 0.3) / 0.12));
      dens[(oy + y) * size + ox + x] = d;
    }
  }
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    const a = Math.min(1, dens[i] * 0.9);
    // Self-shadow: density further "up" (toward v = 1) in the same tile darkens this texel.
    const ty = Math.floor(y / TILE) * TILE;
    let above = 0;
    for (let k = 1; k <= 3; k++) { const yy = Math.min(ty + TILE - 1, y + k * 6); above += dens[yy * size + x]; }
    const light = Math.max(0, Math.min(1, 1 - above * 0.22));
    data[i * 4] = Math.round(a * 255);
    data[i * 4 + 1] = Math.round(light * 255);
    data[i * 4 + 2] = 0;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const vert = /* glsl */ `
attribute vec3 iPos;
attribute vec3 iData;   // width, height, tile
attribute vec2 iMisc;   // alpha, haze
varying vec2 vUv;
varying vec2 vMisc;
varying vec3 vDir;
void main() {
  vec4 mv = viewMatrix * vec4(iPos, 1.0);
  mv.xy += position.xy * iData.xy;
  vUv = (uv + vec2(mod(iData.z, 2.0), floor(iData.z / 2.0))) * 0.5;
  vMisc = iMisc;
  vDir = normalize(iPos - cameraPosition);
  gl_Position = projectionMatrix * mv;
}
`;

const frag = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uLit;
uniform vec3 uShade;
uniform vec3 fogColor; // three.js output-space fog colour (material.fog = true)
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform float uFlash;
varying vec2 vUv;
varying vec2 vMisc;
varying vec3 vDir;
void main() {
  vec4 t = texture2D(uMap, vUv);
  float a = t.r * vMisc.x;
  if (a < 0.01) discard;
  vec3 col = mix(uShade, uLit, t.g);
  float fwd = pow(max(dot(vDir, uSunDir), 0.0), 8.0);
  col += uSunCol * fwd * (1.0 - t.r) * 0.9;
  col += vec3(0.75, 0.8, 1.0) * uFlash * 0.6;
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // Haze toward the exact colour fogged geometry gets, after output conversion (no seam against the sky).
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, vMisc.y);
}
`;

interface CloudDef { x: number; z: number; y: number; w: number; tile: number; rank: number }

export class Clouds {
  readonly mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private mat: THREE.ShaderMaterial;
  private defs: CloudDef[] = [];
  private pos: Float32Array; private data: Float32Array; private misc: Float32Array;
  private order: number[] = [];
  private dist: Float32Array;
  private max = 0;
  private driftX = 0; private driftZ = 0;
  /** Opacity multiplier: the sky dome's volumetric clouds carry the look on medium/high, so the billboards only add a few near puffs. */
  strength = 1;

  constructor(scene: THREE.Scene, private capacity = 64) {
    let s = 24681357;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    for (let i = 0; i < capacity; i++) {
      this.defs.push({ x: rnd() * AREA, z: rnd() * AREA, y: 280 + rnd() * 200, w: 240 + rnd() * 300, tile: Math.floor(rnd() * 4), rank: (i + rnd()) / capacity });
    }
    this.pos = new Float32Array(capacity * 3);
    this.data = new Float32Array(capacity * 3);
    this.misc = new Float32Array(capacity * 2);
    this.dist = new Float32Array(capacity);
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.getAttribute('position'));
    this.geo.setAttribute('uv', quad.getAttribute('uv'));
    const dyn = (a: Float32Array, n: number) => new THREE.InstancedBufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('iPos', dyn(this.pos, 3));
    this.geo.setAttribute('iData', dyn(this.data, 3));
    this.geo.setAttribute('iMisc', dyn(this.misc, 2));
    this.geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uMap: { value: cloudAtlas() }, uLit: { value: new THREE.Color() }, uShade: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() },
        uFlash: { value: 0 },
      },
      transparent: true, depthWrite: false, fog: true,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Number of billboards (quality); 0 hides the layer (the sky's own cloud band remains). */
  setMax(n: number): void { this.max = Math.max(0, Math.min(this.capacity, Math.floor(n))); }

  update(f: AtmoFrame, sunDir: THREE.Vector3, sunVis: number): void {
    this.mesh.visible = this.max > 0;
    if (!this.mesh.visible) return;
    const st = f.state;
    const cam = f.camera.position;
    this.driftX = (this.driftX + f.windX * 1.6 * f.dt) % AREA;
    this.driftZ = (this.driftZ + f.windZ * 1.6 * f.dt) % AREA;
    const cover = st.cloudCover;
    const coverage = Math.min(1, 0.22 + cover * 0.85);
    const grow = 1 + Math.max(0, cover - 0.5) * 0.9;
    const half = AREA / 2;
    const hazeK = 1 / (st.visibility * 2.1);
    this.order.length = 0;
    const n = this.max;
    for (let i = 0; i < n; i++) {
      const d = this.defs[i];
      const rx = ((((d.x + this.driftX - cam.x + half) % AREA) + AREA) % AREA) - half;
      const rz = ((((d.z + this.driftZ - cam.z + half) % AREA) + AREA) % AREA) - half;
      const vis = Math.max(0, Math.min(1, (coverage - d.rank) / 0.12));
      const edge = 1 - Math.max(0, Math.min(1, (Math.max(Math.abs(rx), Math.abs(rz)) / half - 0.72) / 0.26));
      const alpha = vis * edge * (0.78 + 0.2 * cover) * this.strength;
      if (alpha <= 0.01) continue;
      const hd = Math.hypot(rx, rz);
      const i3 = this.order.length * 3;
      this.order.push(i);
      this.dist[i] = hd;
      this.pos[i3] = cam.x + rx; this.pos[i3 + 1] = d.y - cover * 60; this.pos[i3 + 2] = cam.z + rz;
      const w = d.w * grow;
      this.data[i3] = w; this.data[i3 + 1] = w * 0.5; this.data[i3 + 2] = d.tile;
      const i2 = (this.order.length - 1) * 2;
      this.misc[i2] = alpha;
      this.misc[i2 + 1] = Math.min(0.97, Math.pow(Math.min(1, hd * hazeK), 1.3) + 0.08);
    }
    // Back-to-front (stable enough for soft puffs): re-pack sorted instances.
    const count = this.order.length;
    if (count > 1) {
      const idx = this.order.map((_, k) => k).sort((a, b) => this.dist[this.order[b]] - this.dist[this.order[a]]);
      const p = this.pos.slice(0, count * 3), dd = this.data.slice(0, count * 3), m = this.misc.slice(0, count * 2);
      idx.forEach((src, dst) => {
        this.pos.set(p.subarray(src * 3, src * 3 + 3), dst * 3);
        this.data.set(dd.subarray(src * 3, src * 3 + 3), dst * 3);
        this.misc.set(m.subarray(src * 2, src * 2 + 2), dst * 2);
      });
    }
    this.geo.instanceCount = count;
    for (const name of ['iPos', 'iData', 'iMisc']) {
      const a = this.geo.getAttribute(name) as THREE.InstancedBufferAttribute;
      a.clearUpdateRanges(); a.addUpdateRange(0, count * a.itemSize); a.needsUpdate = true;
    }
    const u = this.mat.uniforms;
    (u.uLit.value as THREE.Color).copy(f.look.cloudLit);
    (u.uShade.value as THREE.Color).copy(f.look.cloudShade);
    (u.uSunDir.value as THREE.Vector3).copy(sunDir);
    (u.uSunCol.value as THREE.Color).copy(f.look.sun).multiplyScalar(sunVis);
    u.uFlash.value = f.flash;
  }

  dispose(): void {
    this.mesh.removeFromParent(); this.geo.dispose();
    (this.mat.uniforms.uMap.value as THREE.Texture).dispose(); this.mat.dispose();
  }
}
