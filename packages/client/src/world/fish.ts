// Decorative near-surface schools. One draw call, shader tail animation, no server traffic.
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

interface School { x: number; z: number; born: number }
const DEFAULT_HARBORS = FACTION_IDS.map(f => ({ ...HARBOR_POSITIONS[f], radius: HARBOR_RADIUS }));

export class Fish {
  readonly mesh: THREE.InstancedMesh;
  private readonly schools: School[] = [];
  private readonly transform = new THREE.Object3D();
  private readonly material: THREE.ShaderMaterial;
  private count = 64;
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
          // The opaque ocean cannot reveal submerged geometry: flatten tinted silhouettes
          // onto its surface, then restore the full body during a breach. Depth testing
          // remains enabled so hulls and docks correctly hide the fish.
          wp.y = water.y + 0.09 + max(0.0, wp.y + iJump);
          wp.xz += water.xz;
          float airborne = smoothstep(0.0, 0.45, iJump);
          vColor = mix(vec3(0.045, 0.28, 0.32), color, 0.25 + airborne * 0.75);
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
  }

  setCount(count: number): void { this.count = Math.max(0, Math.min(80, Math.floor(count))); }

  update(t: number, focus: { x: number; z: number }, harbors: readonly HarborPublic[]): void {
    this.material.uniforms.uTime.value = t;
    const islands = harbors.length ? harbors : DEFAULT_HARBORS;
    let visible = 0;
    for (let i = 0; i < this.count; i++) {
      const group = Math.floor(i / 8), member = i % 8;
      let school = this.schools[group];
      if (!school || Math.hypot(school.x - focus.x, school.z - focus.z) > 145) {
        const angle = group * 2.39996 + Math.floor(t / 20) * 0.7;
        school = this.schools[group] = { x: focus.x + Math.sin(angle) * (22 + group * 9), z: focus.z + Math.cos(angle) * (22 + group * 9), born: t };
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
      const cycle = (t + i * 1.73) % 24;
      const jump = cycle < 1.1 ? Math.sin(cycle / 1.1 * Math.PI) * 2.2 : 0;
      const scale = (0.65 + (i % 5) * 0.13) * Math.min(1, Math.max(0, (t - school.born) / 2));
      this.transform.position.set(x, -0.4, z);
      this.transform.rotation.set(jump > 0 ? -Math.cos(cycle / 1.1 * Math.PI) * 0.65 : 0, Math.atan2(Math.cos(angle), -Math.sin(angle)), 0);
      this.transform.scale.setScalar(scale);
      this.transform.updateMatrix();
      this.mesh.setMatrixAt(visible, this.transform.matrix);
      this.jumps.setX(visible, jump);
      visible++;
    }
    this.mesh.count = visible;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.jumps.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.material.dispose(); this.mesh.dispose();
  }
}
