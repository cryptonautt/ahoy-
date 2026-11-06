// Nearby fish leap fully out of the sea, dive beneath it, and leave expanding splash rings.
// Two instanced draw calls, shader tail animation, no server traffic.
import * as THREE from 'three';
import { FACTION_IDS, HARBOR_POSITIONS, HARBOR_RADIUS, type HarborPublic } from '@ahoy/shared';
import { WAVE_GLSL, waveScaleUniform } from './waves';

function fishGeometry(): THREE.BufferGeometry {
  const positions: number[] = [], colors: number[] = [];
  const tri = (a: number[], b: number[], c: number[], color: number[]) => {
    positions.push(...a, ...b, ...c); colors.push(...color, ...color, ...color);
  };
  // +Z nose, tapered diamond body, forked tail, dorsal and pectoral fins.
  const nose = [0, 0, 0.85], tail = [0, 0, -0.65];
  const ring = [[0.24, 0, 0], [0, 0.28, 0], [-0.24, 0, 0], [0, -0.22, 0]];
  for (let i = 0; i < 4; i++) {
    const col = i < 2 ? [0.3, 0.65, 0.7] : [0.72, 0.86, 0.8];
    tri(nose, ring[i], ring[(i + 1) % 4], col);
    tri(tail, ring[(i + 1) % 4], ring[i], col);
  }
  for (const sign of [-1, 1]) {
    tri(tail, [0, sign * 0.42, -1.05], [0, sign * 0.05, -0.87], [0.2, 0.49, 0.56]);
    tri([sign * 0.16, 0, 0.2], [sign * 0.52, -0.03, -0.25], [sign * 0.18, 0, -0.3], [0.35, 0.64, 0.63]);
    tri([sign * 0.115, 0.05, 0.53], [sign * 0.15, 0.1, 0.43], [sign * 0.16, 0, 0.43], [0.035, 0.09, 0.12]);
  }
  tri([0, 0.2, 0.2], [0, 0.62, -0.23], [0, 0.17, -0.42], [0.22, 0.48, 0.53]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

/** Complete breach arc: start submerged, rise nose-first, dive nose-first, then stay underwater. */
export function fishLeap(t: number, index: number): { height: number; pitch: number; splashAge: number } {
  const duration = 2.6, period = 8.5;
  const cycle = ((t + index * 1.71) % period + period) % period;
  const size = 1.4 + (index % 5) * 0.18;
  const depth = -1.3 * size;
  const peak = 4.5 + (index % 4) * 0.6;
  const u = cycle / duration;
  const height = cycle <= duration ? depth + 4 * (peak - depth) * u * (1 - u) : depth;
  const pitch = cycle <= duration ? -Math.atan2(4 * (peak - depth) * (1 - 2 * u) / duration, 7) : 0;
  const crossing = (1 - Math.sqrt(1 + depth / (peak - depth))) / 2;
  const exitTime = crossing * duration, entryTime = (1 - crossing) * duration;
  const sinceExit = cycle - exitTime, sinceEntry = cycle - entryTime;
  const splashAge = sinceEntry >= 0 && sinceEntry < 0.85 ? sinceEntry : sinceExit >= 0 && sinceExit < 0.6 ? sinceExit : -1;
  return { height, pitch, splashAge };
}

interface School { x: number; z: number; born: number }
const DEFAULT_HARBORS = FACTION_IDS.map(f => ({ ...HARBOR_POSITIONS[f], radius: HARBOR_RADIUS }));

export class Fish {
  readonly mesh: THREE.InstancedMesh;
  private readonly schools: School[] = [];
  private readonly transform = new THREE.Object3D();
  private readonly material: THREE.ShaderMaterial;
  private count = 64;
  readonly splashes: THREE.InstancedMesh;
  private readonly splashLife = new THREE.InstancedBufferAttribute(new Float32Array(80), 1).setUsage(THREE.DynamicDrawUsage);
  private readonly jumps = new THREE.InstancedBufferAttribute(new Float32Array(80), 1).setUsage(THREE.DynamicDrawUsage);

  constructor(scene: THREE.Scene) {
    const geometry = fishGeometry();
    geometry.setAttribute('iJump', this.jumps);
    const phase = new Float32Array(80);
    for (let i = 0; i < phase.length; i++) phase[i] = i * 2.39996;
    geometry.setAttribute('iPhase', new THREE.InstancedBufferAttribute(phase, 1));
    this.material = new THREE.ShaderMaterial({
      side: THREE.DoubleSide, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
      vertexShader: `
        attribute vec3 color;
        attribute float iPhase;
        attribute float iJump;
        uniform float uTime;
        uniform float uWaveScale;
        varying vec3 vColor;
        #include <fog_pars_vertex>
        ${WAVE_GLSL}
        void main() {
          vec3 p = position;
          float tail = smoothstep(0.25, 1.05, -p.z);
          p.x += sin(uTime * 9.0 + iPhase + p.z * 3.0) * tail * 0.24;
          vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
          vec3 water = waveDisplace(wp.xz, uTime) * uWaveScale;
          // Full 3D bodies pass below the opaque sea on re-entry; no surface clamping.
          wp.y += water.y + iJump;
          wp.xz += water.xz;
          vec3 silver = vec3(0.82, 0.96, 1.0);
          vec3 gold = vec3(1.0, 0.65, 0.16);
          vec3 tint = mix(silver, gold, step(0.5, fract(iPhase * 0.37)));
          vColor = mix(color, tint, 0.62);
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        #include <fog_pars_fragment>
        void main() {
          gl_FragColor = vec4(vColor, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `,
    });
    this.material.uniforms.uWaveScale = waveScaleUniform;
    this.mesh = new THREE.InstancedMesh(geometry, this.material, 80);
    this.mesh.name = 'Sea fish schools';
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);
    const ring = new THREE.RingGeometry(0.72, 1, 24);
    ring.rotateX(-Math.PI / 2);
    ring.setAttribute('iLife', this.splashLife);
    const splashMaterial = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
      vertexShader: `
        uniform float uTime;
        uniform float uWaveScale;
        attribute float iLife;
        varying float vAlpha;
        #include <fog_pars_vertex>
        ${WAVE_GLSL}
        void main() {
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vec3 water = waveDisplace(wp.xz, uTime) * uWaveScale;
          wp.xyz += water + vec3(0.0, 0.14, 0.0);
          vAlpha = (1.0 - iLife) * 0.9;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        #include <fog_pars_fragment>
        void main() {
          gl_FragColor = vec4(0.85, 0.97, 1.0, vAlpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `,
    });
    splashMaterial.uniforms.uWaveScale = waveScaleUniform;
    this.splashes = new THREE.InstancedMesh(ring, splashMaterial, 80);
    this.splashes.name = 'Fish splash rings';
    this.splashes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.splashes.frustumCulled = false;
    this.splashes.count = 0;
    scene.add(this.splashes);
  }

  setCount(count: number): void { this.count = Math.max(0, Math.min(80, Math.floor(count))); }

  update(t: number, focus: { x: number; z: number }, harbors: readonly HarborPublic[]): void {
    this.material.uniforms.uTime.value = t;
    const islands = harbors.length ? harbors : DEFAULT_HARBORS;
    let visible = 0, splashCount = 0;
    (this.splashes.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
    for (let i = 0; i < this.count; i++) {
      const group = Math.floor(i / 8), member = i % 8;
      let school = this.schools[group];
      if (!school || Math.hypot(school.x - focus.x, school.z - focus.z) > 145) {
        const angle = group * 2.39996 + Math.floor(t / 20) * 0.7;
        school = this.schools[group] = { x: focus.x + Math.sin(angle) * (14 + group * 4), z: focus.z + Math.cos(angle) * (14 + group * 4), born: t };
      }
      const angle = t * (0.12 + group * 0.006) + group * 1.8;
      const radius = 7 + member * 0.65;
      const x = school.x + Math.sin(angle) * radius + Math.cos(group) * (member % 3) * 1.9;
      const z = school.z + Math.cos(angle) * radius + Math.sin(group) * (member % 3) * 1.9;
      // Match the actual lighthouse island offset in HarborVisual, rather than excluding safe harbor water.
      if (islands.some(h => {
        const length = Math.hypot(h.x, h.z) || 1;
        return Math.hypot(x - h.x - h.x / length * (h.radius + 30), z - h.z - h.z / length * (h.radius + 30)) < 32;
      })) continue;
      const leap = fishLeap(t, i);
      const fade = Math.min(1, Math.max(0, (t - school.born) / 1.2));
      const scale = (1.4 + (i % 5) * 0.18) * fade;
      this.transform.position.set(x, 0, z);
      this.transform.rotation.set(leap.pitch, Math.atan2(Math.cos(angle), -Math.sin(angle)), 0);
      this.transform.scale.setScalar(scale);
      this.transform.updateMatrix();
      this.mesh.setMatrixAt(visible, this.transform.matrix);
      this.jumps.setX(visible, leap.height);
      visible++;
      if (leap.splashAge >= 0 && fade > 0.5) {
        const age = leap.splashAge / 0.85;
        const splashAngle = (t - leap.splashAge) * (0.12 + group * 0.006) + group * 1.8;
        this.transform.position.set(
          school.x + Math.sin(splashAngle) * radius + Math.cos(group) * (member % 3) * 1.9, 0,
          school.z + Math.cos(splashAngle) * radius + Math.sin(group) * (member % 3) * 1.9,
        );
        this.transform.rotation.set(0, 0, 0);
        this.transform.scale.setScalar(0.5 + age * 3.8);
        this.transform.updateMatrix();
        this.splashes.setMatrixAt(splashCount, this.transform.matrix);
        this.splashLife.setX(splashCount++, age);
      }
    }
    this.splashes.count = splashCount;
    this.splashes.instanceMatrix.needsUpdate = true;
    this.splashLife.needsUpdate = true;
    this.mesh.count = visible;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.jumps.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.material.dispose(); this.mesh.dispose();
    this.splashes.removeFromParent(); this.splashes.geometry.dispose(); (this.splashes.material as THREE.Material).dispose(); this.splashes.dispose();
  }
}
