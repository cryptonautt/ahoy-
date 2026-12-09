// Ambient marine life renderer: orange fish schools, sharks and dolphin pods as instanced meshes with a speed-driven
// vertex swim shader, plus one pooled splash/ripple/wake mesh. Behaviour lives in marine-sim.ts. No server traffic.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FACTION_IDS, HARBOR_POSITIONS, HARBOR_RADIUS, ISLANDS, islandRel, shoreRadius, type HarborPublic } from '@ahoy/shared';
import { WAVE_GLSL, waveHeight, waveScaleUniform } from './waves';
import { dolphinGeometry } from './marine-geometry';
import {
  CAPS, DESPAWN_R, MarineSim, SPECIES, renderDepth, shipBeam, shipLength,
  type Disturbance, type Island, type MarineEvent, type SimShip, type Species,
} from './marine-sim';
import type { HunterShark, MarineHunters } from './shark-attack';

/** Extra shark instance slots for the sharks hunting swimmers (world/shark-attack.ts), on top of the ambient ones. */
const HUNTER_SLOTS = 8;

/** Rounded, closed fish anatomy with smooth normals, volumetric fins and raised facial detail. */
export type SeaFishKind = 'orange' | 'shark';
export function fishGeometry(kind: SeaFishKind = 'orange'): THREE.BufferGeometry {
  const shark = kind === 'shark';
  const parts: THREE.BufferGeometry[] = [];
  const add = (geometry: THREE.BufferGeometry, color?: THREE.ColorRepresentation, skin = 0) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g !== geometry) geometry.dispose();
    const count = g.getAttribute('position').count;
    if (color !== undefined) {
      const c = new THREE.Color(color), colors = new Float32Array(count * 3);
      for (let i=0;i<count;i++) c.toArray(colors, i*3);
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count*2),2));
    g.setAttribute('aSkin', new THREE.BufferAttribute(new Float32Array(count).fill(skin),1));
    parts.push(g);
  };
  // Elliptical cross sections: narrow tail peduncle, muscular shoulder, rounded tapered snout.
  // Shark: a heavy great-white torso (deepest just ahead of the dorsal fin), a thick tail stock and a conical snout.
  const profile = shark ? [
    [-1.25,0.045,0.07,0],[-1.02,0.1,0.15,0.015],[-0.7,0.21,0.27,0.03],
    [-0.3,0.33,0.37,0.045],[0.15,0.4,0.42,0.035],[0.55,0.38,0.39,0.01],
    [0.9,0.29,0.3,-0.02],[1.18,0.17,0.19,-0.04],[1.36,0.08,0.1,-0.06],[1.45,0.02,0.03,-0.07],
  ] : [
    [-0.92,0.055,0.11,0],[-0.68,0.16,0.27,0],[-0.39,0.31,0.43,0.015],
    [-0.05,0.39,0.52,0.02],[0.32,0.38,0.5,0.015],[0.61,0.3,0.39,0],
    [0.82,0.18,0.28,-0.015],[0.99,0.075,0.155,-0.02],
  ];
  const sample = (z: number) => {
    let k=0;
    while(k < profile.length-2 && z>profile[k+1][0]) k++;
    const a=profile[k], b=profile[k+1];
    const u=THREE.MathUtils.clamp((z-a[0])/(b[0]-a[0]),0,1);
    const s=u*u*(3-2*u);
    return [a[1]+(b[1]-a[1])*s,a[2]+(b[2]-a[2])*s,a[3]+(b[3]-a[3])*s];
  };
  const rings=shark ? 36 : 16, sides=shark ? 20 : 12, positions: number[]=[], colors: number[]=[], uv: number[]=[], indices: number[]=[];
  const back=new THREE.Color(shark ? '#4b5b67' : '#ffab57'), flank=new THREE.Color(shark ? '#7f8f9a' : '#f97b28'), belly=new THREE.Color(shark ? '#eceee8' : '#ffb56b');
  const z0=profile[0][0], z1=profile[profile.length-1][0];
  for(let r=0;r<=rings;r++) {
    const u=r/rings, z=z0+u*(z1-z0), [width,height,cy]=sample(z);
    for(let j=0;j<=sides;j++) {
      const v=j/sides, angle=v*Math.PI*2, sy=Math.sin(angle);
      positions.push(Math.cos(angle)*width,cy+sy*height,z);
      // Sharks: slate back over a crisp, ragged white belly line (countershading); fish keep a soft blend.
      const c=shark
        ? belly.clone().lerp(flank.clone().lerp(back,Math.pow(Math.max(0,sy),0.8)),THREE.MathUtils.smoothstep(sy+0.07*Math.sin(z*6.3+1.3)+0.04*Math.sin(z*17.1),-0.3,-0.08))
        : sy>0 ? flank.clone().lerp(back,Math.pow(sy,1.8)) : flank.clone().lerp(belly,-sy);
      c.toArray(colors,colors.length); uv.push(u,v);
      if(r<rings && j<sides) {
        const a=r*(sides+1)+j,b=a+sides+1;
        indices.push(a,a+1,b,a+1,b+1,b);
      }
    }
  }
  // Close the nose and tail, preserving a watertight, genuinely three-dimensional body.
  for(const [ring,z,cy,reverse] of [[0,z0-0.02,profile[0][3],0],[rings,z1+0.02,profile[profile.length-1][3],1]]) {
    const center=positions.length/3;
    positions.push(0,cy,z); flank.toArray(colors,colors.length); uv.push(reverse,0.5);
    for(let j=0;j<sides;j++) {
      const a=ring*(sides+1)+j;
      indices.push(...(reverse ? [center,a,a+1] : [center,a+1,a]));
    }
  }
  const body=new THREE.BufferGeometry();
  body.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  body.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  body.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  body.setIndex(indices); body.computeVertexNormals(); add(body,undefined,1);

  // Closed tapered fin lobes, with thickness so they remain visible edge-on.
  const fin = (outline: THREE.Vector3[], thickness: THREE.Vector3, color: string) => {
    const center=new THREE.Vector3(); for(const p of outline) center.add(p); center.divideScalar(outline.length);
    const pos: number[]=[], idx: number[]=[];
    for(const sign of [-1,1]) {
      pos.push(...center.clone().addScaledVector(thickness,sign).toArray());
      for(const p of outline) pos.push(...p.toArray());
    }
    const n=outline.length, stride=n+1;
    for(let i=0;i<n;i++) {
      const a=i+1,b=(i+1)%n+1;
      idx.push(0,b,a,stride,stride+a,stride+b,a,b,stride+b,a,stride+b,stride+a);
    }
    const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    geo.setIndex(idx);geo.computeVertexNormals();add(geo,color);
  };
  const v=(x:number,y:number,z:number)=>new THREE.Vector3(x,y,z);
  const sphere=(x:number,y:number,z:number,sx:number,sy:number,sz:number,color:string)=>{
    const g=new THREE.SphereGeometry(1,12,8);g.scale(sx,sy,sz);g.translate(x,y,z);add(g,color);
  };
  const line=(points:THREE.Vector3[],radius:number,color:string)=>{
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points),10,radius,4,false),color);
  };
  if (shark) {
    // Third reference: broad torpedo body, swept dorsal fin, long pectorals and asymmetric crescent tail.
    fin([v(0,0.29,0.32),v(0,1.0,-0.05),v(0,0.88,-0.22),v(0,0.28,-0.57)],v(0.045,0,0),'#536675');
    fin([v(0,0.18,-0.82),v(0,0.41,-0.94),v(0,0.14,-1.12)],v(0.025,0,0),'#657983');
    fin([v(0,0.02,-1.12),v(0,0.89,-2.02),v(0,0.73,-2.07),v(0,0.06,-1.68)],v(0.04,0,0),'#647985');
    fin([v(0,0.02,-1.14),v(0,-0.6,-1.99),v(0,-0.44,-1.98),v(0,0.06,-1.68)],v(0.038,0,0),'#81929a');
    for(const sign of [-1,1]) {
      fin([v(sign*0.29,-0.1,0.53),v(sign*1.12,-0.73,-0.48),v(sign*0.85,-0.69,-0.68),v(sign*0.21,-0.14,-0.28)],v(0,0.055,0),'#82969e');
      fin([v(sign*0.16,-0.18,-0.59),v(sign*0.44,-0.36,-1.02),v(sign*0.14,-0.19,-0.96)],v(0,0.025,0),'#9aa9ad');
      // Small black eyes set on the surface of the snout (the snout was widened, so place them from the profile).
      const eyeX=sample(0.98)[0]*0.93;
      sphere(sign*eyeX,0.09,0.98,0.034,0.046,0.046,'#0b1216');
      sphere(sign*(eyeX+0.024),0.106,1.0,0.008,0.012,0.012,'#dce8e8');
      for(let slit=0;slit<5;slit++) {
        const z=0.66-slit*0.095;
        const seam=[0.22,0.09,-0.06,-0.22].map(y=>{
          const zz=z+(y+0.22)*0.1, [width,height,cy]=sample(zz);
          return v(sign*(width*Math.sqrt(Math.max(0,1-((y-cy)/height)**2))+0.006),y,zz);
        });
        line(seam,0.011,'#3f5059');
      }
    }
    sphere(0,-0.15,1.33,0.15,0.06,0.04,'#202c31');
    // Two rows of small solid teeth at the mouth, rather than a painted-on texture.
    for(let i=-3;i<=3;i++) {
      const x=i*0.029;
      for(const upper of [true,false]) {
        const tooth=new THREE.ConeGeometry(0.015,0.045,3);
        if(upper) tooth.rotateZ(Math.PI);
        tooth.translate(x,upper ? -0.12 : -0.19,1.35-Math.abs(x)*0.15);
        add(tooth,'#e8e7d6');
      }
    }
  } else {
    // Second reference: plump orange body, broad fan tail, blocky fins and oversized white-rimmed eyes.
    fin([v(0,0.4,0.43),v(0,0.72,0.2),v(0,0.74,-0.18),v(0,0.35,-0.51)],v(0.055,0,0),'#ee742b');
    fin([v(0,0.07,-0.82),v(0,0.53,-1.42),v(0,0.12,-1.4),v(0,-0.47,-1.42),v(0,-0.08,-0.82)],v(0.065,0,0),'#ee772f');
    fin([v(0,-0.29,-0.38),v(0,-0.59,-0.59),v(0,-0.34,-0.72)],v(0.045,0,0),'#ec6e27');
    for(const sign of [-1,1]) {
      fin([v(sign*0.34,0.015,0.4),v(sign*0.46,-0.035,0.03),v(sign*0.43,-0.24,-0.13),v(sign*0.31,-0.19,0.18)],v(sign*0.045,0,0),'#e46722');
      fin([v(sign*0.15,-0.37,-0.12),v(sign*0.34,-0.58,-0.35),v(sign*0.13,-0.39,-0.48)],v(0,0.035,0),'#ffad60');
      sphere(sign*0.266,0.11,0.68,0.08,0.145,0.145,'#eeeae1');
      sphere(sign*0.325,0.11,0.7,0.058,0.101,0.101,'#111b20');
      sphere(sign*0.369,0.147,0.733,0.014,0.025,0.025,'#ffffff');
      line([v(sign*0.19,0.27,0.58),v(sign*0.303,0.06,0.54),v(sign*0.265,-0.23,0.48)],0.013,'#b84d22');
    }
    sphere(0,-0.11,1.004,0.09,0.025,0.025,'#6f311b');
    sphere(0,-0.205,0.96,0.104,0.052,0.09,'#ffa65e');
  }
  const geometry=mergeGeometries(parts,false)!;
  for(const part of parts) part.dispose();
  geometry.computeBoundingSphere();
  return geometry;
}

// ───────── renderer: maps MarineSim agents onto pooled instance slots (4 draw calls in total) ─────────

interface SwimLayer {
  mesh: THREE.InstancedMesh;
  /** Per instance: tail phase (rad), tail amplitude scale, height offset (m), turn bend. */
  swim: THREE.InstancedBufferAttribute;
  /** Per instance: 1 = ride the wave surface (height is relative), 0 = absolute height (airborne leap). */
  wave: THREE.InstancedBufferAttribute;
}

/** Swim-shader tuning per species: tail pivot / length in model units, body wave number and lateral amplitude. */
const SWIM_DEFINES: Record<Species, Record<string, string | number>> = {
  fish: { FISH_ORANGE: 1, MARINE_PIVOT: '0.05', MARINE_LEN: '1.4', MARINE_K: '2.8', MARINE_AMP: '0.24' },
  shark: { MARINE_PIVOT: '0.25', MARINE_LEN: '2.1', MARINE_K: '1.9', MARINE_AMP: '0.3' },
  dolphin: { DOLPHIN: 1, MARINE_PIVOT: '0.15', MARINE_LEN: '1.45', MARINE_K: '1.6', MARINE_AMP: '0.2' },
};

function swimMaterial(species: Species, time: { value: number }): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: species === 'fish', side: THREE.DoubleSide, envMapIntensity: 0.8,
    roughness: species === 'fish' ? 0.42 : species === 'shark' ? 0.3 : 0.34,
    metalness: species === 'fish' ? 0.06 : species === 'shark' ? 0.28 : 0.12,
  });
  material.defines = { ...material.defines, ...SWIM_DEFINES[species] };
  // Retain Three's full PBR lighting, normal shading and sky reflections; only the vertex stage is extended.
  material.onBeforeCompile = shader => {
    shader.uniforms.uTime = time;
    shader.uniforms.uWaveScale = waveScaleUniform;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
      #include <common>
      attribute float aSkin;
      attribute vec4 iSwim;
      attribute float iWave;
      uniform float uTime;
      uniform float uWaveScale;
      varying vec2 vFishUV;
      varying float vFishSkin;
      ${WAVE_GLSL}
    `);
    // Body wave travelling nose to tail (phase integrated on the CPU from speed), plus a turn bend.
    // Fish and sharks undulate side to side; dolphins beat their flukes up and down.
    shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', `
      #include <beginnormal_vertex>
      float mTail = clamp((MARINE_PIVOT - position.z) / MARINE_LEN, 0.0, 1.0);
      float mArg = iSwim.x + position.z * MARINE_K;
      float mAmp = MARINE_AMP * iSwim.y;
      float mWave = sin(mArg) * mTail * mTail * mAmp;
      float mDTail = (mTail > 0.0 && mTail < 1.0) ? -1.0 / MARINE_LEN : 0.0;
      float mSlope = mAmp * (MARINE_K * cos(mArg) * mTail * mTail + sin(mArg) * 2.0 * mTail * mDTail);
      #ifdef DOLPHIN
        objectNormal.z -= mSlope * objectNormal.y;
      #else
        objectNormal.z -= mSlope * objectNormal.x;
      #endif
      objectNormal.z -= 2.0 * iSwim.w * position.z * objectNormal.x;
    `);
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vFishUV = uv;
      vFishSkin = aSkin;
      #ifdef DOLPHIN
        transformed.y += mWave;
      #else
        transformed.x += mWave;
      #endif
      transformed.x += iSwim.w * position.z * position.z;
      mat4 fishMatrix = modelMatrix * instanceMatrix;
      vec4 fishWorld = fishMatrix * vec4(transformed, 1.0);
      vec3 waterOffset = waveDisplace(fishWorld.xz, uTime) * uWaveScale * iWave;
      waterOffset.y += iSwim.z;
      // Instances have uniform scale; convert world offsets back into the local model.
      mat3 basis = mat3(fishMatrix);
      transformed += transpose(basis) * waterOffset / max(dot(basis[0], basis[0]), 0.000001);
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
      #include <common>
      varying vec2 vFishUV;
      varying float vFishSkin;
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      // Small staggered scale rims (sharks only), filtered away before they shimmer at distance.
      vec2 grid = vFishUV * vec2(34.0, 16.0);
      grid.x += mod(floor(grid.y), 2.0) * 0.5;
      vec2 tile = fract(grid) - 0.5;
      float footprint = max(fwidth(grid.x), fwidth(grid.y));
      float scaleEdge = 1.0 - smoothstep(0.04, 0.11 + footprint, abs(length(tile * vec2(1.0, 1.25)) - 0.43));
      float scaleDetail = (1.0 - smoothstep(0.3, 1.2, footprint)) * vFishSkin;
      #ifdef FISH_ORANGE
        scaleDetail = 0.0;
      #endif
      diffuseColor.rgb *= 1.0 - scaleEdge * scaleDetail * 0.12;
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, 0.23 + scaleEdge * 0.13, scaleDetail);
    `);
  };
  material.customProgramCacheKey = () => 'marine-swim-v3-' + species;
  return material;
}

function swimLayer(scene: THREE.Scene, species: Species, geometry: THREE.BufferGeometry, time: { value: number }, name: string, extra = 0): SwimLayer {
  const cap = CAPS[species] + extra;
  const swim = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const wave = new THREE.InstancedBufferAttribute(new Float32Array(cap).fill(1), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('iSwim', swim);
  geometry.setAttribute('iWave', wave);
  const mesh = new THREE.InstancedMesh(geometry, swimMaterial(species, time), cap);
  mesh.name = name;
  // Animated bodies receive ship shadows; their standard depth pass would cast an undeformed silhouette.
  mesh.userData.skipAutoShadow = true;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  scene.add(mesh);
  return { mesh, swim, wave };
}

/** Splash / ripple pool: one instanced draw for exit and entry splashes (ring + spray crown), fin wakes and ripples. */
const SPLASH_MAX = 128;
interface SplashSlot { x: number; z: number; age: number; life: number; size: number; grow: number; crown: number; alpha: number }
function splashGeometry(): THREE.BufferGeometry {
  const ring = new THREE.RingGeometry(0.72, 1, 28, 1).toNonIndexed();
  ring.rotateX(-Math.PI / 2);
  ring.setAttribute('aCrown', new THREE.BufferAttribute(new Float32Array(ring.getAttribute('position').count), 1));
  const crown = new THREE.CylinderGeometry(0.62, 0.42, 1, 22, 1, true).toNonIndexed();
  crown.translate(0, 0.5, 0);
  crown.setAttribute('aCrown', new THREE.BufferAttribute(new Float32Array(crown.getAttribute('position').count).fill(1), 1));
  crown.deleteAttribute('normal'); ring.deleteAttribute('normal');
  const g = mergeGeometries([ring, crown], false)!;
  ring.dispose(); crown.dispose();
  return g;
}

/** `?marine=N` multiplies marine life density (debugging / screenshots). */
function debugDensity(): number {
  try {
    const v = Number(new URLSearchParams(location.search).get('marine'));
    return Number.isFinite(v) && v > 0 ? Math.min(v, 8) : 1;
  } catch { return 1; }
}

interface ShipLike { id: string; x: number; z: number; heading: number; speed: number; shipClass: string; sinking?: boolean }
interface SnapshotLike {
  ships?: readonly ShipLike[];
  swimmers?: readonly { x: number; z: number }[];
  projectiles?: readonly { x: number; y: number; z: number }[];
}
export type ShipPoseLookup = (id: string) => { x: number; z: number; heading: number } | null;

/** Fish keep this far (m) outside the waterline: the beach slope there is under ~1 m of water. */
const SHORE_CLEAR = 12;
const DEFAULT_HARBORS = FACTION_IDS.map(f => ({ ...HARBOR_POSITIONS[f], radius: HARBOR_RADIUS }));

/**
 * Ambient marine life: fish schools, sharks and dolphin pods near the camera focus, driven by MarineSim. Client-only.
 * Draw calls: fish, sharks, dolphins, splashes (4).
 */
export class Fish implements MarineHunters {
  readonly mesh: THREE.InstancedMesh;
  readonly sharks: THREE.InstancedMesh;
  readonly dolphins: THREE.InstancedMesh;
  readonly splashes: THREE.InstancedMesh;
  readonly sim = new MarineSim();
  /** World clock in seconds (wall time, shared by all players). Injectable for tests. */
  clock: () => number = () => Date.now() / 1000 - 1_700_000_000;
  private readonly layers: Record<Species, SwimLayer>;
  private readonly transform = new THREE.Object3D();
  private readonly time = { value: 0 };
  private readonly splashAttr = new THREE.InstancedBufferAttribute(new Float32Array(SPLASH_MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly splashPool: SplashSlot[] = [];
  private splashNext = 0;
  private lastT = NaN;
  private readonly debug = debugDensity();
  private readonly shipBuf: SimShip[] = [];
  private hunters: readonly HunterShark[] = [];
  private readonly disturbBuf: Disturbance[] = [];

  constructor(scene: THREE.Scene) {
    this.transform.rotation.order = 'YXZ';
    this.layers = {
      fish: swimLayer(scene, 'fish', fishGeometry('orange'), this.time, 'Sea fish schools'),
      shark: swimLayer(scene, 'shark', fishGeometry('shark'), this.time, 'Three-dimensional sharks', HUNTER_SLOTS),
      dolphin: swimLayer(scene, 'dolphin', dolphinGeometry(), this.time, 'Dolphin pods'),
    };
    this.mesh = this.layers.fish.mesh;
    this.sharks = this.layers.shark.mesh;
    this.dolphins = this.layers.dolphin.mesh;
    const geometry = splashGeometry();
    geometry.setAttribute('iSplash', this.splashAttr);
    const splashMaterial = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uWaveScale;
        attribute float aCrown;
        attribute vec3 iSplash; // life 0..1, crown height (m), alpha
        varying float vAlpha;
        varying float vCrown;
        varying float vR;
        varying vec2 vUv;
        #include <fog_pars_vertex>
        ${WAVE_GLSL}
        void main() {
          vec3 p = position;
          float life = iSplash.x;
          if (aCrown > 0.5) {
            // Spray sheet thrown up and falling back, flaring outwards as it goes.
            p.y *= iSplash.y * 4.0 * life * (1.0 - life) * 1.35;
            p.xz *= 1.0 + p.y * 0.25;
          }
          vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
          wp.xyz += waveDisplace(wp.xz, uTime) * uWaveScale + vec3(0.0, 0.06, 0.0);
          vAlpha = iSplash.z * (1.0 - life) * (aCrown > 0.5 ? step(0.001, iSplash.y) : 1.0);
          vCrown = aCrown;
          vR = length(position.xz);
          vUv = uv;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        varying float vCrown;
        varying float vR;
        varying vec2 vUv;
        #include <fog_pars_fragment>
        void main() {
          float a = vAlpha;
          if (vCrown > 0.5) {
            float streak = step(0.42, fract(sin(floor(vUv.x * 26.0) * 91.7) * 4375.5));
            a *= streak * (1.0 - vUv.y * 0.7) * 0.85;
          } else {
            a *= 1.0 - abs(vR - 0.86) / 0.14;
          }
          if (a < 0.01) discard;
          gl_FragColor = vec4(0.88, 0.96, 1.0, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `,
    });
    splashMaterial.uniforms.uWaveScale = waveScaleUniform;
    this.splashes = new THREE.InstancedMesh(geometry, splashMaterial, SPLASH_MAX);
    this.splashes.name = 'Marine splashes and ripples';
    this.splashes.userData.skipAutoShadow = true;
    this.splashes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.splashes.frustumCulled = false;
    this.splashes.count = 0;
    scene.add(this.splashes);
    this.setCount(80);
    try { if (this.debug !== 1) (window as unknown as { __ahoyMarine?: Fish }).__ahoyMarine = this; } catch { /* no window */ }
  }

  /** Graphics budget (index.ts passes 24 / 48 / 80 by quality): scales population density. */
  setCount(count: number): void {
    this.sim.density = Math.max(0, Math.min(80, Math.floor(count))) / 80 * this.debug;
  }

  /** Sharks hunting swimmers (world/shark-attack.ts), drawn in the same instanced layer as the ambient sharks. */
  setHunters(list: readonly HunterShark[]): void { this.hunters = list; }

  /** A splash ring (+ spray crown when `crown` > 0) on the water at (x, z): bites, breaches, fin wakes. */
  splashAt(x: number, z: number, size: number, crown: number): void {
    this.splash(x, z, crown > 0.3 ? 1.0 : 1.3, size, crown > 0.3 ? 2.6 : 2.0, crown, crown > 0.3 ? 1 : 0.5);
  }

  stats(): { drawCalls: number; fish: number; sharks: number; dolphins: number; splashes: number; groups: number } {
    return { drawCalls: 4, fish: this.mesh.count, sharks: this.sharks.count, dolphins: this.dolphins.count, splashes: this.splashes.count, groups: this.sim.groups.size };
  }

  update(t: number, focus: { x: number; z: number }, harbors: readonly HarborPublic[], snapshot?: SnapshotLike | null, poseOf?: ShipPoseLookup): void {
    const dt = Number.isFinite(this.lastT) ? Math.min(0.1, Math.max(0, t - this.lastT)) : 0;
    this.lastT = t;
    this.time.value = t;
    (this.splashes.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
    const wt = this.clock();
    // Match the actual lighthouse island offset in HarborVisual, rather than excluding safe harbor water.
    const islands: Island[] = (harbors.length ? harbors : DEFAULT_HARBORS).map(h => {
      const length = Math.hypot(h.x, h.z) || 1;
      return { x: h.x + h.x / length * (h.radius + 30), z: h.z + h.z / length * (h.radius + 30), r: 32 };
    });
    // The real, irregular island shores: fish stay in water and clear of the beach ramp (islandRel > 1).
    for (const d of ISLANDS) islands.push({ x: d.x, z: d.z, r: d.radius, edge: (x, z) => (islandRel(d, x, z) - 1) * shoreRadius(d, Math.atan2(z - d.z, x - d.x)) - SHORE_CLEAR });
    const ships = this.shipBuf; ships.length = 0;
    for (const s of snapshot?.ships ?? []) {
      const p = poseOf?.(s.id) ?? s;
      if (Math.hypot(p.x - focus.x, p.z - focus.z) > DESPAWN_R + 80) continue;
      ships.push({ id: s.id, x: p.x, z: p.z, heading: p.heading, speed: s.speed, length: shipLength(s.shipClass), beam: shipBeam(s.shipClass), sinking: s.sinking });
    }
    const dist = this.disturbBuf; dist.length = 0;
    for (const s of snapshot?.swimmers ?? []) dist.push({ x: s.x, z: s.z, radius: 9 });
    for (const p of snapshot?.projectiles ?? []) if (p.y < 4) dist.push({ x: p.x, z: p.z, radius: 12 });
    this.sim.update(dt, wt, focus, { ships, disturbances: dist, islands, surface: (x, z) => waveHeight(x, z, t) });
    for (const e of this.sim.events) this.onEvent(e);
    this.writeAnimals();
    this.writeSplashes(dt);
  }

  private onEvent(e: MarineEvent): void {
    const big = e.species === 'dolphin';
    switch (e.kind) {
      case 'exit': this.splash(e.x, e.z, 0.7, big ? 0.75 * e.size : 0.4 * e.size, 2.4, big ? 1.1 * e.size : 0.45 * e.size, 0.95); break;
      case 'entry': this.splash(e.x, e.z, 0.95, big ? 0.85 * e.size : 0.45 * e.size, 2.8, big ? 1.5 * e.size : 0.55 * e.size, 1); break;
      case 'ripple': this.splash(e.x, e.z, 1.7, 0.35 * e.size, 2.2, 0, 0.38); break;
      case 'wake': this.splash(e.x, e.z, 1.3, 0.3 * e.size, 2.0, 0.1 * e.size, 0.5); break;
      default: break;
    }
  }

  private splash(x: number, z: number, life: number, size: number, grow: number, crown: number, alpha: number): void {
    const slot: SplashSlot = { x, z, age: 0, life, size, grow, crown, alpha };
    if (this.splashPool.length < SPLASH_MAX) this.splashPool.push(slot);
    else { this.splashPool[this.splashNext] = slot; this.splashNext = (this.splashNext + 1) % SPLASH_MAX; }
  }

  private writeAnimals(): void {
    const n: Record<Species, number> = { fish: 0, shark: 0, dolphin: 0 };
    const tr = this.transform;
    for (const a of this.sim.animals()) {
      if (a.hidden || a.fade <= 0) continue;
      const layer = this.layers[a.species], i = n[a.species];
      if (i >= CAPS[a.species]) continue;
      const { y, follow } = renderDepth(a);
      tr.position.set(a.x, 0, a.z);
      tr.rotation.set(a.pitch, a.heading, a.roll);
      tr.scale.setScalar(a.scale * (0.55 + 0.45 * a.fade));
      tr.updateMatrix();
      layer.mesh.setMatrixAt(i, tr.matrix);
      layer.swim.setXYZW(i, a.phase, a.amp, y, a.bend);
      layer.wave.setX(i, follow);
      n[a.species] = i + 1;
    }
    const sharks = this.layers.shark;
    for (const h of this.hunters) {
      const i = n.shark;
      if (i >= CAPS.shark + HUNTER_SLOTS || h.fade <= 0) continue;
      tr.position.set(h.x, 0, h.z);
      tr.rotation.set(h.pitch, h.heading, h.roll);
      tr.scale.setScalar(h.scale * (0.6 + 0.4 * h.fade));
      tr.updateMatrix();
      sharks.mesh.setMatrixAt(i, tr.matrix);
      // Fading in / diving away also sinks it (like an ambient animal's spawn blend).
      sharks.swim.setXYZW(i, h.phase, h.amp, h.y - (1 - h.fade) * 3, h.bend);
      sharks.wave.setX(i, 1);
      n.shark = i + 1;
    }
    for (const s of SPECIES) {
      const l = this.layers[s];
      l.mesh.count = n[s];
      l.mesh.instanceMatrix.needsUpdate = true; l.swim.needsUpdate = true; l.wave.needsUpdate = true;
    }
  }

  private writeSplashes(dt: number): void {
    const tr = this.transform;
    let k = 0;
    for (let i = this.splashPool.length - 1; i >= 0; i--) {
      const s = this.splashPool[i];
      s.age += dt;
      if (s.age >= s.life) {
        this.splashPool[i] = this.splashPool[this.splashPool.length - 1]; this.splashPool.pop();
        this.splashNext = 0;
        continue;
      }
    }
    for (const s of this.splashPool) {
      const life = s.age / s.life;
      const r = s.size * (1 + s.grow * (1 - (1 - life) * (1 - life)));
      tr.position.set(s.x, 0, s.z);
      tr.rotation.set(0, 0, 0);
      tr.scale.set(r, 1, r);
      tr.updateMatrix();
      this.splashes.setMatrixAt(k, tr.matrix);
      this.splashAttr.setXYZ(k++, life, s.crown, s.alpha);
    }
    this.splashes.count = k;
    this.splashes.instanceMatrix.needsUpdate = true;
    this.splashAttr.needsUpdate = true;
  }

  dispose(): void {
    for (const s of SPECIES) {
      const m = this.layers[s].mesh;
      m.removeFromParent(); m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.dispose();
    }
    this.splashes.removeFromParent(); this.splashes.geometry.dispose(); (this.splashes.material as THREE.Material).dispose(); this.splashes.dispose();
  }
}
