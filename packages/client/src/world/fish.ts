// Nearby fish leap fully out of the sea, dive beneath it, and leave expanding splash rings.
// Two instanced draw calls, shader tail animation, no server traffic.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FACTION_IDS, HARBOR_POSITIONS, HARBOR_RADIUS, type HarborPublic } from '@ahoy/shared';
import { WAVE_GLSL, waveScaleUniform } from './waves';

/** Rounded, closed fish anatomy with smooth normals, volumetric fins and raised facial detail. */
export function fishGeometry(): THREE.BufferGeometry {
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
  const profile = [
    [-0.93,0.025,0.045,-0.015],[-0.76,0.065,0.11,-0.01],[-0.53,0.15,0.24,0],
    [-0.25,0.245,0.36,0.015],[0.08,0.29,0.405,0.025],[0.36,0.26,0.36,0.02],
    [0.61,0.19,0.265,-0.005],[0.81,0.11,0.175,-0.035],[0.94,0.025,0.065,-0.055],
  ];
  const sample = (z: number) => {
    let k=0;
    while(k < profile.length-2 && z>profile[k+1][0]) k++;
    const a=profile[k], b=profile[k+1];
    const u=THREE.MathUtils.clamp((z-a[0])/(b[0]-a[0]),0,1);
    const s=u*u*(3-2*u);
    return [a[1]+(b[1]-a[1])*s,a[2]+(b[2]-a[2])*s,a[3]+(b[3]-a[3])*s];
  };
  const rings=36, sides=20, positions: number[]=[], colors: number[]=[], uv: number[]=[], indices: number[]=[];
  const back=new THREE.Color('#163d46'), flank=new THREE.Color('#afc8c3'), belly=new THREE.Color('#e4e8d6');
  for(let r=0;r<=rings;r++) {
    const u=r/rings, z=-0.93+u*1.87, [width,height,cy]=sample(z);
    for(let j=0;j<=sides;j++) {
      const v=j/sides, angle=v*Math.PI*2, sy=Math.sin(angle);
      positions.push(Math.cos(angle)*width,cy+sy*height,z);
      const c=sy>0 ? flank.clone().lerp(back,Math.pow(sy,1.8)) : flank.clone().lerp(belly,-sy);
      c.toArray(colors,colors.length); uv.push(u,v);
      if(r<rings && j<sides) {
        const a=r*(sides+1)+j,b=a+sides+1;
        indices.push(a,a+1,b,a+1,b+1,b);
      }
    }
  }
  // Close the nose and tail, preserving a watertight, genuinely three-dimensional body.
  for(const [ring,z,cy,reverse] of [[0,-0.965,-0.015,0],[rings,0.965,-0.055,1]]) {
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
  fin([v(0,0.28,0.35),v(0,0.68,0.02),v(0,0.49,-0.36),v(0,0.21,-0.58)],v(0.025,0,0),'#365b60');
  fin([v(0,-0.19,-0.28),v(0,-0.44,-0.48),v(0,-0.24,-0.67)],v(0.018,0,0),'#677d76');
  // Forked vertical caudal fin rather than the flat arrow silhouette of the original model.
  for(const sign of [-1,1]) {
    fin([v(0,0,-0.84),v(0,sign*0.48,-1.34),v(0,sign*0.32,-1.39),v(0,sign*0.055,-1.12)],v(0.024,0,0),'#426a70');
    fin([v(sign*0.24,-0.025,0.36),v(sign*0.48,-0.16,-0.12),v(sign*0.29,-0.14,-0.29)],v(0,0.014,0),'#7b968c');
    fin([v(sign*0.11,-0.25,-0.16),v(sign*0.25,-0.33,-0.45),v(sign*0.08,-0.27,-0.51)],v(0,0.01,0),'#8ca495');
  }
  const sphere=(x:number,y:number,z:number,sx:number,sy:number,sz:number,color:string)=>{
    const g=new THREE.SphereGeometry(1,10,7);g.scale(sx,sy,sz);g.translate(x,y,z);add(g,color);
  };
  const line=(points:THREE.Vector3[],radius:number,color:string)=>{
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points),12,radius,4,false),color);
  };
  for(const sign of [-1,1]) {
    // Recessed gold iris, protruding black pupil and small highlight on both sides of the head.
    sphere(sign*0.164,0.075,0.655,0.043,0.07,0.068,'#c1b56f');
    sphere(sign*0.193,0.075,0.66,0.028,0.045,0.045,'#071217');
    sphere(sign*0.213,0.093,0.677,0.009,0.014,0.014,'#f8ffff');
    // Curved operculum seams and a subtle lateral line follow the rounded flank.
    line([v(sign*0.115,0.23,0.54),v(sign*0.216,0.1,0.48),v(sign*0.23,-0.08,0.45),v(sign*0.15,-0.25,0.4)],0.008,'#315c60');
    line([v(sign*0.22,0.015,0.41),v(sign*0.294,0.025,0.06),v(sign*0.22,0.018,-0.31),v(sign*0.09,0,-0.7)],0.0035,'#839e96');
    // Fin rays give the membranes structure without large image textures.
    for(let r=1;r<5;r++) {
      const k=r/5;
      line([v(sign*0.245,-0.04,0.32),v(sign*(0.28+0.17*k),-0.14,0.15-0.36*k)],0.003,'#485f5b');
    }
  }
  line([v(-0.065,-0.07,0.893),v(0,-0.092,0.962),v(0.065,-0.07,0.893)],0.009,'#405c59');
  const geometry=mergeGeometries(parts,false)!;
  for(const part of parts) part.dispose();
  geometry.computeBoundingSphere();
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
  private readonly material: THREE.MeshStandardMaterial;
  private readonly time = { value: 0 };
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
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.29, metalness: 0.48, envMapIntensity: 1.1,
      side: THREE.DoubleSide,
    });
    // Retain Three's full PBR lighting, smooth normal shading and sky reflections.
    this.material.onBeforeCompile = shader => {
      shader.uniforms.uTime = this.time;
      shader.uniforms.uWaveScale = waveScaleUniform;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `
        #include <common>
        attribute float aSkin;
        attribute float iJump;
        attribute float iPhase;
        uniform float uTime;
        uniform float uWaveScale;
        varying vec2 vFishUV;
        varying float vFishSkin;
        varying float vFishVariant;
        ${WAVE_GLSL}
      `);
      shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', `
        #include <beginnormal_vertex>
        float tailWeight = clamp((-position.z + 0.05) / 1.4, 0.0, 1.0);
        float tailPhase = uTime * 8.0 + iPhase + position.z * 2.8;
        float weightDerivative = tailWeight > 0.0 && tailWeight < 1.0 ? -2.0 * tailWeight / 1.4 : 0.0;
        float bendDerivative = 0.24 * (2.8 * cos(tailPhase) * tailWeight * tailWeight + sin(tailPhase) * weightDerivative);
        objectNormal.z -= bendDerivative * objectNormal.x;
      `);
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vFishUV = uv;
        vFishSkin = aSkin;
        vFishVariant = fract(iPhase * 0.37);
        float tail = clamp((-position.z + 0.05) / 1.4, 0.0, 1.0);
        transformed.x += sin(uTime * 8.0 + iPhase + position.z * 2.8) * tail * tail * 0.24;
        mat4 fishMatrix = modelMatrix * instanceMatrix;
        vec4 fishWorld = fishMatrix * vec4(transformed, 1.0);
        vec3 waterOffset = waveDisplace(fishWorld.xz, uTime) * uWaveScale;
        waterOffset.y += iJump;
        // Instances have uniform scale; convert world wave motion back into the local model.
        mat3 basis = mat3(fishMatrix);
        transformed += transpose(basis) * waterOffset / max(dot(basis[0], basis[0]), 0.000001);
      `);
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
        #include <common>
        varying vec2 vFishUV;
        varying float vFishSkin;
        varying float vFishVariant;
      `);
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        // Small staggered scale rims, filtered away before they shimmer at distance.
        vec2 grid = vFishUV * vec2(34.0, 16.0);
        grid.x += mod(floor(grid.y), 2.0) * 0.5;
        vec2 tile = fract(grid) - 0.5;
        float footprint = max(fwidth(grid.x), fwidth(grid.y));
        float scaleEdge = 1.0 - smoothstep(0.04, 0.11 + footprint, abs(length(tile * vec2(1.0, 1.25)) - 0.43));
        float scaleDetail = (1.0 - smoothstep(0.3, 1.2, footprint)) * vFishSkin;
        diffuseColor.rgb *= 1.0 - scaleEdge * scaleDetail * 0.12;
        vec3 speciesTint = mix(vec3(0.85, 1.0, 1.04), vec3(1.12, 0.97, 0.77), step(0.65, vFishVariant));
        diffuseColor.rgb *= mix(vec3(1.0), speciesTint, vFishSkin);
      `);
      shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.23 + scaleEdge * 0.13, scaleDetail);
      `);
    };
    this.material.customProgramCacheKey = () => 'rounded-fish-pbr-v1';
    this.mesh = new THREE.InstancedMesh(geometry, this.material, 80);
    this.mesh.name = 'Sea fish schools';
    // Animated fish receive ship shadows; their standard depth pass would cast an undeformed silhouette.
    this.mesh.userData.skipAutoShadow = true;
    this.mesh.receiveShadow = true;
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
    this.time.value = t;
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
