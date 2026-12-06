// Static-ish world props: treasure chests, wrecks, extraction light pillars and faction harbors.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FACTIONS, SHIP_CLASSES, type FactionId } from '@ahoy/shared';
import { PALETTE } from './palette';
import { goldMaterial } from './ships';
import { additiveSprite, glowTexture, starTexture, surfaceMaps, surfaceUVs, woodMaterial } from './textures';
import { waveHeight } from './waves';
import { MaterialFader } from './fade';

const lambert = (color: THREE.ColorRepresentation, extra: THREE.MeshLambertMaterialParameters = {}) =>
  new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra });

function placed(g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return g.index ? g.toNonIndexed() : g;
}

function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return g;
}

// ───────── Chest ─────────

let chestGeo: { wood: THREE.BufferGeometry; trim: THREE.BufferGeometry } | null = null;
let chestWoodMat: THREE.Material | null = null;

function chestGeometry() {
  if (chestGeo) return chestGeo;
  const wood = merged([
    placed(new THREE.BoxGeometry(1.6, 0.9, 1.05), 0, 0.45, 0),
    placed(new THREE.CylinderGeometry(0.53, 0.53, 1.6, 7, 1, false, 0, Math.PI), 0, 0.9, 0, 0, 0, Math.PI / 2),
  ]);
  const trim = merged([
    placed(new THREE.BoxGeometry(0.16, 0.95, 1.1), -0.5, 0.46, 0),
    placed(new THREE.BoxGeometry(0.16, 0.95, 1.1), 0.5, 0.46, 0),
    placed(new THREE.BoxGeometry(1.64, 0.1, 1.1), 0, 0.9, 0),
    placed(new THREE.BoxGeometry(0.28, 0.32, 0.12), 0, 0.82, 0.56),
  ]);
  chestGeo = { wood, trim };
  return chestGeo;
}

export class ChestVisual {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private glint: THREE.Sprite;
  private halo: THREE.Sprite;
  private phase = Math.random() * 10;
  private fader: MaterialFader;
  private fade = 1;

  constructor() {
    const g = chestGeometry();
    if (!chestWoodMat) chestWoodMat = woodMaterial('#9f744b');
    this.body.add(new THREE.Mesh(g.wood, chestWoodMat));
    this.body.add(new THREE.Mesh(g.trim, goldMaterial()));
    this.body.scale.setScalar(1.7);
    this.root.add(this.body);
    this.fader = new MaterialFader(this.body);
    this.glint = additiveSprite(starTexture(), '#fff3c0', 1);
    this.glint.userData.selfFade = true;
    this.glint.position.set(0.6, 2.1, 0.5);
    this.root.add(this.glint);
    this.halo = additiveSprite(glowTexture(), PALETTE.gold, 0.35);
    this.halo.scale.setScalar(7);
    this.halo.position.y = 1;
    this.root.add(this.halo);
  }

  animate(t: number): void {
    const p = this.root.position;
    this.body.position.y = waveHeight(p.x, p.z, t) * 0.85 - 0.35;
    this.body.rotation.set(Math.sin(t * 1.3 + this.phase) * 0.12, t * 0.35 + this.phase, Math.cos(t * 1.1 + this.phase) * 0.1);
    // Sharp periodic glint.
    const c = (t * 0.6 + this.phase) % 1;
    const s = c < 0.12 ? Math.sin((c / 0.12) * Math.PI) : 0;
    this.glint.scale.setScalar(0.2 + s * 3.2);
    (this.glint.material as THREE.SpriteMaterial).opacity = s * this.fade;
    this.glint.position.y = this.body.position.y + 2.2;
    this.halo.position.y = this.body.position.y + 1;
    (this.halo.material as THREE.SpriteMaterial).opacity = (0.25 + 0.12 * Math.sin(t * 2 + this.phase)) * this.fade;
  }

  setFade(a: number): void { this.fade = a; this.fader.set(a); }

  dispose(): void {
    this.root.removeFromParent();
    this.fader.dispose();
    (this.glint.material as THREE.Material).dispose();
    (this.halo.material as THREE.Material).dispose();
  }
}

// ───────── Wreck ─────────

let wreckGeo: { wood: THREE.BufferGeometry; sail: THREE.BufferGeometry } | null = null;
let wreckMats: { wood: THREE.Material; sail: THREE.Material } | null = null;

function wreckGeometry() {
  if (wreckGeo) return wreckGeo;
  const wood = merged([
    // Bow section rearing out of the water.
    placed(new THREE.BoxGeometry(4.2, 2.4, 7), 0.5, 0.2, 3.2, -0.42, 0.15, 0.25),
    // Stern section, broken off and listing.
    placed(new THREE.BoxGeometry(4.6, 2.2, 5.5), -1.2, -0.5, -4.8, 0.18, -0.35, -0.5),
    // Ribs poking out.
    placed(new THREE.CylinderGeometry(0.16, 0.16, 3.4, 5), 1.8, 0.8, 0.0, 0.3, 0, 0.6),
    placed(new THREE.CylinderGeometry(0.16, 0.16, 3.0, 5), -0.6, 0.6, -0.8, -0.2, 0, -0.7),
    // Snapped mast, leaning.
    placed(new THREE.CylinderGeometry(0.22, 0.32, 11, 6), -0.8, 4.2, -2.2, 0.25, 0, -0.42),
    placed(new THREE.CylinderGeometry(0.12, 0.12, 5.5, 5), 0.4, 6.4, -1.4, 0.2, 0.3, 1.2),
    // Floating planks.
    placed(new THREE.BoxGeometry(0.5, 0.15, 3.2), 5.2, 0.05, -1.5, 0, 0.7, 0),
    placed(new THREE.BoxGeometry(0.45, 0.15, 2.6), -4.6, 0.05, 2.4, 0, -0.4, 0),
    placed(new THREE.BoxGeometry(0.4, 0.15, 2.0), 3.6, 0.05, -6.3, 0, 1.4, 0),
  ]);
  const sg = new THREE.PlaneGeometry(3.6, 2.6, 2, 2);
  const p = sg.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(i * 1.7) * 0.35);
  // Torn sail scrap hanging off the yard.
  const sail = placed(sg, -0.2, 6.0, -1.3, 0.2, 0.3, 0.9);
  sail.computeVertexNormals();
  wreckGeo = { wood, sail };
  return wreckGeo;
}

export class WreckVisual {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private phase = Math.random() * 10;
  private remaining = 1;

  constructor(seed: number) {
    const g = wreckGeometry();
    if (!wreckMats) wreckMats = { wood: woodMaterial('#706051'), sail: lambert('#8c8577', { side: THREE.DoubleSide }) };
    this.body.add(new THREE.Mesh(g.wood, wreckMats.wood));
    this.body.add(new THREE.Mesh(g.sail, wreckMats.sail));
    this.body.rotation.y = seed;
    this.root.add(this.body);
    this.fader = new MaterialFader(this.body);
  }

  private fader: MaterialFader;
  setFade(a: number): void { this.fader.set(a); }

  setRemaining(r: number): void { this.remaining = r; }

  animate(t: number): void {
    const p = this.root.position;
    // Settles lower as it is salvaged.
    this.body.position.y = waveHeight(p.x, p.z, t) * 0.5 - (1 - this.remaining) * 0.9;
    this.body.rotation.x = Math.sin(t * 0.5 + this.phase) * 0.03;
    this.body.rotation.z = Math.cos(t * 0.4 + this.phase) * 0.04;
  }

  dispose(): void { this.fader.dispose(); this.root.removeFromParent(); }
}

// ───────── Extraction pillar ─────────

const PILLAR_H = 220;
const pillarVert = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const pillarFrag = /* glsl */ `
uniform vec3 uColor;
uniform float uTime;
uniform float uPulse;
varying vec2 vUv;
void main() {
  float h = vUv.y;
  float a = pow(1.0 - h, 1.6) * 0.42;
  a *= 0.75 + 0.25 * sin(h * 40.0 - uTime * 3.0);
  a *= 0.8 + 0.2 * sin(vUv.x * 6.2831 * 6.0 + uTime * 0.8);
  a *= uPulse;
  gl_FragColor = vec4(uColor * a, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
let pillarGeo: THREE.CylinderGeometry | null = null;
let zoneRingGeo: THREE.RingGeometry | null = null;

export class ExtractionVisual {
  readonly root = new THREE.Group();
  private mat: THREE.ShaderMaterial;
  private ringMat: THREE.MeshBasicMaterial;
  private pillar: THREE.Mesh;
  private ring: THREE.Mesh;
  private expiresIn = 999;

  constructor() {
    if (!pillarGeo) { pillarGeo = new THREE.CylinderGeometry(1, 1, PILLAR_H, 40, 1, true); pillarGeo.translate(0, PILLAR_H / 2, 0); }
    if (!zoneRingGeo) zoneRingGeo = new THREE.RingGeometry(0.965, 1, 72).rotateX(-Math.PI / 2);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: pillarVert, fragmentShader: pillarFrag,
      uniforms: { uColor: { value: new THREE.Color(PALETTE.extraction) }, uTime: { value: 0 }, uPulse: { value: 1 } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.pillar = new THREE.Mesh(pillarGeo, this.mat);
    this.pillar.renderOrder = 4;
    this.root.add(this.pillar);
    this.ringMat = new THREE.MeshBasicMaterial({ color: PALETTE.extraction, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    this.ring = new THREE.Mesh(zoneRingGeo, this.ringMat);
    this.ring.position.y = 0.5;
    this.ring.renderOrder = 4;
    this.root.add(this.ring);
  }

  setRadius(r: number): void {
    this.pillar.scale.set(r, 1, r);
    this.ring.scale.set(r, 1, r);
  }

  setExpires(s: number): void { this.expiresIn = s; }

  private fade = 1;
  setFade(a: number): void { this.fade = a; this.root.visible = a > 0.001; }

  animate(t: number): void {
    this.mat.uniforms.uTime.value = t;
    // Blink faster as the zone is about to expire.
    const urgent = this.expiresIn < 30;
    const pulse = urgent ? 0.6 + 0.4 * Math.abs(Math.sin(t * 4)) : 0.9 + 0.1 * Math.sin(t * 1.2);
    this.mat.uniforms.uPulse.value = pulse * this.fade;
    this.ringMat.opacity = (0.5 * pulse + 0.2) * this.fade;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.mat.dispose();
    this.ringMat.dispose();
  }
}

// ───────── Harbor (dock + lighthouse + radius ring) ─────────

const beamFrag = /* glsl */ `
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  float a = vUv.y * vUv.y * 0.22; // cone uv.y = 1 at the apex (lantern), fading toward the far end
  gl_FragColor = vec4(uColor * a, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Half-width of the pier's T-head (local x); the moored ship lies along +x of it. */
const T_HEAD_HALF = 7;
/** Water gap between a moored hull's side (beam / 2) and the T-head end (gun muzzles stand ~0.5 m proud). */
const MOOR_CLEARANCE = 1.5;
const MAX_BEAM = Math.max(...Object.values(SHIP_CLASSES).map((c) => c.beam));

export class HarborVisual {
  readonly root = new THREE.Group();
  readonly characterSite = new THREE.Group();
  /** Where a moored ship sits (world space) and its heading. */
  readonly mooring: { x: number; z: number; heading: number };
  private readonly moorSite: { x: number; z: number; outward: number; localZ: number };
  private beam: THREE.Group;
  private lamp: THREE.Sprite;
  private ringMat: THREE.MeshBasicMaterial;

  constructor(faction: FactionId, x: number, z: number, radius: number) {
    const color = new THREE.Color(FACTIONS[faction].color);
    this.root.position.set(x, 0, z);
    // The island sits just outside the ring, toward the world corner (outward from the origin).
    const len = Math.hypot(x, z) || 1;
    const ox = x / len, oz = z / len;
    const outward = Math.atan2(ox, oz);
    const islandDist = radius + 30;

    const site = new THREE.Group();
    site.position.set(ox * islandDist, 0, oz * islandDist);
    site.rotation.y = outward; // local +Z points away from the harbor center
    this.root.add(site);
    site.add(this.characterSite);

    // Island: flattened, jittered icosahedron + grassy cap.
    const rock = new THREE.IcosahedronGeometry(24, 1);
    const rp = rock.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < rp.count; i++) {
      const vx = rp.getX(i), vy = rp.getY(i), vz = rp.getZ(i);
      const n = 1 + Math.sin(vx * 0.7 + vz * 0.3) * 0.12 + Math.cos(vz * 0.9) * 0.08;
      rp.setXYZ(i, vx * n, vy * 0.3 - 2.5, vz * n);
    }
    rock.computeVertexNormals();
    site.add(new THREE.Mesh(rock, lambert(PALETTE.rock)));
    const grass = new THREE.CylinderGeometry(13, 17, 2.4, 9);
    grass.translate(0, 4.2, 4);
    site.add(new THREE.Mesh(grass, lambert(PALETTE.grass)));

    // Dock: pier from the island toward the harbor center, planks on piles.
    const pierLen = 46;
    const deck: THREE.BufferGeometry[] = [placed(new THREE.BoxGeometry(5, 0.5, pierLen), 0, 1.6, -pierLen / 2 - 10)];
    const piles: THREE.BufferGeometry[] = [];
    for (let i = 0; i <= 6; i++) {
      const pz = -12 - (i / 6) * (pierLen - 4);
      // Tops at y 1.8, tucked 5 cm under the deck top (1.85) so they don't show through the planks.
      for (const px of [-2.2, 2.2]) piles.push(placed(new THREE.CylinderGeometry(0.3, 0.35, 5, 6), px, -0.7, pz));
    }
    // A T-head at the end of the pier, and a couple of crates.
    deck.push(placed(new THREE.BoxGeometry(T_HEAD_HALF * 2, 0.5, 4), 0, 1.6, -pierLen - 10));
    deck.push(placed(new THREE.BoxGeometry(1.4, 1.4, 1.4), 1.2, 2.55, -20, 0, 0.4, 0));
    deck.push(placed(new THREE.BoxGeometry(1.1, 1.1, 1.1), -1.4, 2.4, -31, 0, 0.9, 0));
    site.add(new THREE.Mesh(surfaceUVs(merged(deck)), woodMaterial('#b8a07d')));
    site.add(new THREE.Mesh(merged(piles), woodMaterial('#665746')));

    // Iron mooring cleats and rope coils sit on the outer T-head, away from crew stations.
    const fittings: THREE.BufferGeometry[] = [];
    const ropes: THREE.BufferGeometry[] = [];
    for (const px of [-6, 6]) {
      fittings.push(placed(new THREE.CylinderGeometry(0.12, 0.17, 0.45, 8), px, 2.05, -57));
      fittings.push(placed(new THREE.BoxGeometry(0.75, 0.12, 0.14), px, 2.27, -57));
      for (let coil = 0; coil < 3; coil++) ropes.push(placed(new THREE.TorusGeometry(0.28 + coil * 0.065, 0.035, 4, 18), px, 1.9, -56.25, Math.PI / 2));
    }
    site.add(new THREE.Mesh(merged(fittings), new THREE.MeshStandardMaterial({ color: '#596064', metalness: 0.7, roughness: 0.48 })));
    site.add(new THREE.Mesh(merged(ropes), new THREE.MeshStandardMaterial({ color: '#a18d6c', roughness: 1 })));

    // Lighthouse: striped tapered tower, lantern room with faction-colored light, conical cap.
    const tower = new THREE.Group();
    tower.position.set(-4, 4.5, 8);
    site.add(tower);
    const white = new THREE.MeshStandardMaterial({ color: '#efe7da', ...surfaceMaps('stone'), roughness: 0.9, bumpScale: 0.035 });
    const stripe = new THREE.MeshStandardMaterial({ color, ...surfaceMaps('stone'), roughness: 0.86, bumpScale: 0.025 });
    const H = 26, seg = 4;
    for (let i = 0; i < seg; i++) {
      const y0 = (i / seg) * H, y1 = ((i + 1) / seg) * H;
      const r0 = 3.4 - (y0 / H) * 1.3, r1 = 3.4 - (y1 / H) * 1.3;
      const g = new THREE.CylinderGeometry(r1, r0, y1 - y0, 24);
      g.translate(0, (y0 + y1) / 2, 0);
      tower.add(new THREE.Mesh(g, i % 2 ? stripe : white));
    }
    const gallery = new THREE.CylinderGeometry(3, 3, 0.5, 10); gallery.translate(0, H + 0.25, 0);
    tower.add(new THREE.Mesh(gallery, lambert(PALETTE.woodDark)));
    const lantern = new THREE.CylinderGeometry(1.6, 1.6, 2.6, 10); lantern.translate(0, H + 1.8, 0);
    tower.add(new THREE.Mesh(lantern, new THREE.MeshBasicMaterial({ color: color.clone().lerp(new THREE.Color('#ffffff'), 0.35) })));
    const cap = new THREE.ConeGeometry(2.3, 2.6, 10); cap.translate(0, H + 4.4, 0);
    tower.add(new THREE.Mesh(cap, lambert('#3a2b25')));
    this.lamp = additiveSprite(glowTexture(), color, 0.9);
    this.lamp.scale.setScalar(26);
    this.lamp.position.set(0, H + 1.8, 0);
    tower.add(this.lamp);

    // Rotating light beams (two opposing additive cones).
    this.beam = new THREE.Group();
    this.beam.position.set(0, H + 1.8, 0);
    tower.add(this.beam);
    const beamGeo = new THREE.ConeGeometry(7, 140, 12, 1, true);
    beamGeo.translate(0, -70, 0);
    beamGeo.rotateZ(Math.PI / 2);
    const beamMat = new THREE.ShaderMaterial({
      vertexShader: pillarVert, fragmentShader: beamFrag, uniforms: { uColor: { value: color.clone() } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const b1 = new THREE.Mesh(beamGeo, beamMat);
    const b2 = new THREE.Mesh(beamGeo, beamMat); b2.rotation.y = Math.PI;
    b1.renderOrder = b2.renderOrder = 4;
    this.beam.add(b1, b2);

    // Harbor radius ring on the water + buoys.
    this.ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(radius - 1.4, radius, 96).rotateX(-Math.PI / 2), this.ringMat);
    ring.position.y = 0.6;
    ring.renderOrder = 3;
    this.root.add(ring);
    const buoys: THREE.BufferGeometry[] = [];
    const tops: THREE.BufferGeometry[] = [];
    const nb = 14;
    for (let i = 0; i < nb; i++) {
      const a = (i / nb) * Math.PI * 2;
      const bx = Math.sin(a) * radius, bz = Math.cos(a) * radius;
      buoys.push(placed(new THREE.CylinderGeometry(0.7, 0.9, 2.2, 7), bx, 0.4, bz));
      tops.push(placed(new THREE.ConeGeometry(0.6, 1.2, 7), bx, 2.1, bz));
    }
    this.root.add(new THREE.Mesh(merged(buoys), white));
    this.root.add(new THREE.Mesh(merged(tops), stripe));

    site.traverse((object) => { if (object instanceof THREE.Mesh && !(object.material instanceof THREE.ShaderMaterial)) { object.castShadow = true; object.receiveShadow = true; } });

    // Mooring spot: beside the pier's T-head, parallel to the pier. Default clears the widest class (Sovereign → x 13.5).
    this.moorSite = { x: x + ox * islandDist, z: z + oz * islandDist, outward, localZ: -pierLen - 4 };
    this.mooring = this.mooringFor(MAX_BEAM);
  }

  /** Mooring for a hull of the given beam: its side sits MOOR_CLEARANCE outboard of the T-head end (local x = T_HEAD_HALF). */
  mooringFor(beam: number): { x: number; z: number; heading: number } {
    const s = this.moorSite;
    const local = new THREE.Vector3(T_HEAD_HALF + beam / 2 + MOOR_CLEARANCE, 0, s.localZ);
    local.applyAxisAngle(new THREE.Vector3(0, 1, 0), s.outward);
    return { x: s.x + local.x, z: s.z + local.z, heading: s.outward + Math.PI };
  }

  animate(t: number): void {
    this.beam.rotation.y = t * 0.6;
    (this.lamp.material as THREE.SpriteMaterial).opacity = 0.75 + 0.2 * Math.sin(t * 2.2);
    this.ringMat.opacity = 0.35 + 0.12 * Math.sin(t * 1.4);
  }
}
