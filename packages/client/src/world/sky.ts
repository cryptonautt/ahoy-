// Sunset sky dome (gradient + sun disk/halo + soft cloud streaks), scene fog and the fixed light rig.
// Lights are created once and never added/removed at runtime (avoids material recompiles).
import * as THREE from 'three';
import { FOG_FAR, FOG_NEAR, PALETTE, SUN_DIR } from './palette';

const vertexShader = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;

const fragmentShader = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform float uTime;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float y = d.y;
  vec3 col;
  if (y > 0.0) {
    float a = pow(clamp(y, 0.0, 1.0), 0.45);
    col = mix(uHorizon, uMid, smoothstep(0.0, 0.45, a));
    col = mix(col, uZenith, smoothstep(0.35, 1.0, a));
  } else {
    col = uHorizon;
  }
  float s = max(dot(d, uSunDir), 0.0);
  col += uSun * (pow(s, 6.0) * 0.35 + pow(s, 60.0) * 0.6);
  col = mix(col, uSun * 1.4, smoothstep(0.9985, 0.9993, s));

  // Stylized cloud streaks low over the horizon.
  float ang = atan(d.z, d.x);
  float band = smoothstep(0.03, 0.09, y) * (1.0 - smoothstep(0.12, 0.3, y));
  float streak = sin(ang * 5.0 + sin(ang * 3.0 + uTime * 0.01) * 1.5) * 0.5 + 0.5;
  streak *= sin(ang * 11.0 + 1.3) * 0.35 + 0.65;
  float cloud = band * smoothstep(0.55, 0.9, streak);
  vec3 cloudCol = mix(uMid * 0.85, uSun, pow(s, 3.0) * 0.8 + 0.1);
  col = mix(col, cloudCol, cloud * 0.4);

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class Sky {
  readonly dome: THREE.Mesh;
  private material: THREE.ShaderMaterial;
  readonly sunLight: THREE.DirectionalLight;

  constructor(scene: THREE.Scene) {
    scene.fog = new THREE.Fog(new THREE.Color(PALETTE.skyHorizon), FOG_NEAR, FOG_FAR);
    scene.background = new THREE.Color(PALETTE.skyHorizon);

    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenith: { value: new THREE.Color(PALETTE.skyZenith) },
        uMid: { value: new THREE.Color(PALETTE.skyMid) },
        uHorizon: { value: new THREE.Color(PALETTE.skyHorizon) },
        uSun: { value: new THREE.Color(PALETTE.sun) },
        uSunDir: { value: SUN_DIR.clone() },
        uTime: { value: 0 },
      },
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), this.material);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -2;
    scene.add(this.dome);

    const hemi = new THREE.HemisphereLight(new THREE.Color(PALETTE.hemiSky), new THREE.Color(PALETTE.hemiGround), 1.0);
    scene.add(hemi);
    this.sunLight = new THREE.DirectionalLight(new THREE.Color(PALETTE.sunLight), 1.9);
    this.sunLight.position.copy(SUN_DIR).multiplyScalar(500);
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);
  }

  update(t: number, camera: THREE.Camera): void {
    this.dome.position.copy(camera.position);
    this.material.uniforms.uTime.value = t;
  }
}
