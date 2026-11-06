// Weather effects driven by world/atmosphere.ts: GPU-instanced rain streaks that wrap around the camera (no per-frame
// CPU work beyond a few uniforms) and the distant lightning bolt. Both are single draw calls and hidden when idle.
import * as THREE from 'three';
import type { LightningState } from '../../../shared/src/atmosphere';
import type { AtmoFrame } from './atmosphere-look';

const RAIN_BOX = 46;

const rainVert = /* glsl */ `
attribute vec3 aSeed;
uniform vec3 uCam;
uniform vec3 uOffset;
uniform vec3 uDir;
uniform float uBox;
uniform float uLen;
uniform float uWidth;
varying float vAlpha;
varying float vAlong;
void main() {
  // Each drop lives in a box that tiles space; wrap it around the camera so drops are always nearby.
  vec3 rel = mod(aSeed * uBox + uOffset - uCam + 0.5 * uBox, uBox) - 0.5 * uBox;
  rel.y = rel.y * 0.7 + 4.0; // flatter box, centred a little above the eye
  vec3 head = uCam + rel;
  float len = uLen * (0.65 + 0.7 * aSeed.x);
  vec3 view = normalize(cameraPosition - head);
  vec3 side = normalize(cross(uDir, view));
  vec3 p = head - uDir * len * position.y + side * position.x * uWidth;
  float dist = length(rel);
  vAlpha = (1.0 - smoothstep(0.32 * uBox, 0.5 * uBox, dist)) * smoothstep(0.8, 3.0, dist) * (0.55 + 0.45 * aSeed.z);
  vAlong = position.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const rainFrag = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlpha;
varying float vAlong;
void main() {
  float a = vAlpha * uOpacity * (1.0 - vAlong * 0.75);
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class Rain {
  readonly mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private mat: THREE.ShaderMaterial;
  private max = 0;
  private readonly capacity: number;
  private offset = new THREE.Vector3();

  constructor(scene: THREE.Scene, capacity = 7000) {
    this.capacity = capacity;
    const base = new THREE.BufferGeometry();
    base.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0], 3));
    base.setIndex([0, 2, 1, 1, 2, 3]);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.setAttribute('position', base.getAttribute('position'));
    const seeds = new Float32Array(capacity * 3);
    let s = 1234567;
    for (let i = 0; i < seeds.length; i++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; seeds[i] = s / 4294967296; }
    this.geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 3));
    this.geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: rainVert, fragmentShader: rainFrag,
      uniforms: {
        uCam: { value: new THREE.Vector3() }, uOffset: { value: new THREE.Vector3() }, uDir: { value: new THREE.Vector3(0, -1, 0) },
        uBox: { value: RAIN_BOX }, uLen: { value: 1.1 }, uWidth: { value: 0.028 },
        uColor: { value: new THREE.Color('#c8d2dc') }, uOpacity: { value: 0.3 },
      },
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Maximum streaks at full rain (quality); 0 disables. */
  setMax(n: number): void { this.max = Math.max(0, Math.min(this.capacity, Math.floor(n))); }

  update(f: AtmoFrame): void {
    const rain = f.state.rain;
    const count = Math.floor(this.max * rain * (0.75 + 0.25 * f.state.storm));
    this.mesh.visible = count > 8;
    if (!this.mesh.visible) return;
    this.geo.instanceCount = count;
    const u = this.mat.uniforms;
    const fall = 17 + 6 * f.state.storm;
    const vx = f.windX * 0.9, vz = f.windZ * 0.9;
    const dir = (u.uDir.value as THREE.Vector3).set(vx, -fall, vz);
    const speed = dir.length();
    dir.divideScalar(speed);
    // Integrate offset on the CPU (double precision, wrapped) so float precision never degrades over long sessions.
    const o = this.offset;
    o.x = (o.x + vx * f.dt) % RAIN_BOX; o.y = (o.y - fall * f.dt) % RAIN_BOX; o.z = (o.z + vz * f.dt) % RAIN_BOX;
    (u.uOffset.value as THREE.Vector3).copy(o);
    (u.uCam.value as THREE.Vector3).copy(f.camera.position);
    u.uLen.value = speed * 0.055;
    // Lit by the sky: brighter by day, bluish at night, white in a lightning flash.
    const c = u.uColor.value as THREE.Color;
    c.copy(f.fogColor).lerp(f.ambient, 0.35).multiplyScalar(1.25).addScalar(0.04 + f.flash * 0.8);
    u.uOpacity.value = 0.2 + 0.14 * f.state.storm;
  }

  dispose(): void { this.mesh.removeFromParent(); this.geo.dispose(); this.mat.dispose(); }
}

// ───────── Lightning bolt ─────────

const BOLT_SEGMENTS = 22;
const BRANCH_SEGMENTS = 8;
const BOLT_VERTS = (BOLT_SEGMENTS + 1 + (BRANCH_SEGMENTS + 1) * 2) * 2;

function prng(seed: number): () => number {
  let s = Math.floor(seed * 4294967296) >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

export class LightningBolt {
  readonly mesh: THREE.Mesh;
  private geo = new THREE.BufferGeometry();
  private mat: THREE.MeshBasicMaterial;
  private pos = new Float32Array(BOLT_VERTS * 3);
  private boltId = -1;
  enabled = true;

  constructor(scene: THREE.Scene) {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    const strip = (start: number, segs: number) => { for (let i = 0; i < segs; i++) { const a = start + i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } };
    strip(0, BOLT_SEGMENTS);
    strip((BOLT_SEGMENTS + 1) * 2, BRANCH_SEGMENTS);
    strip((BOLT_SEGMENTS + 1) * 2 + (BRANCH_SEGMENTS + 1) * 2, BRANCH_SEGMENTS);
    this.geo.setIndex(idx);
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.mat = new THREE.MeshBasicMaterial({ color: '#e8eeff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  update(f: AtmoFrame, l: LightningState): void {
    if (!this.enabled || !l.active) { this.mesh.visible = false; return; }
    if (l.id !== this.boltId) { this.boltId = l.id; this.build(f, l); }
    this.mesh.visible = true;
    this.mat.opacity = Math.min(1, l.flash * 1.4);
  }

  /** Jagged ribbon from the cloud base to the sea at the strike's compass bearing, facing the camera. */
  private build(f: AtmoFrame, l: LightningState): void {
    const rnd = prng(l.seed + 0.123);
    const cam = f.camera.position;
    const dist = 520 + l.seed * 520;
    const cx = cam.x + Math.cos(l.azimuth) * dist, cz = cam.z + Math.sin(l.azimuth) * dist;
    const sx = -Math.sin(l.azimuth), sz = Math.cos(l.azimuth); // across the line of sight
    const top = 260 + rnd() * 80;
    const width = 3.2;
    let w = 0;
    const put = (x: number, y: number, z: number, hw: number) => {
      this.pos[w++] = x - sx * hw; this.pos[w++] = y; this.pos[w++] = z - sz * hw;
      this.pos[w++] = x + sx * hw; this.pos[w++] = y; this.pos[w++] = z + sz * hw;
    };
    const main: [number, number][] = [];
    let off = 0;
    for (let i = 0; i <= BOLT_SEGMENTS; i++) {
      const k = i / BOLT_SEGMENTS;
      off += (rnd() - 0.5) * 34;
      main.push([off, top * (1 - k) - 2]);
      put(cx + sx * off, top * (1 - k) - 2, cz + sz * off, width * (1 - k * 0.5));
    }
    for (let b = 0; b < 2; b++) {
      const from = main[3 + Math.floor(rnd() * (BOLT_SEGMENTS / 2))];
      const dir = rnd() < 0.5 ? -1 : 1;
      let bo = from[0], by = from[1];
      for (let i = 0; i <= BRANCH_SEGMENTS; i++) {
        put(cx + sx * bo, by, cz + sz * bo, width * 0.55 * (1 - i / BRANCH_SEGMENTS) + 0.3);
        bo += dir * (6 + rnd() * 14); by -= 8 + rnd() * 12;
      }
    }
    const attr = this.geo.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
  }

  dispose(): void { this.mesh.removeFromParent(); this.geo.dispose(); this.mat.dispose(); }
}
