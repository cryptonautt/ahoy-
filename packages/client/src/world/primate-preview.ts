// Primate preview (?primates=1): a chimpanzee and a gorilla side by side on flat ground, walking, running (the bound) and idling
// (cycling through their poses: sit, forage, scratch, look, bipedal stand, and the gorilla's chest-beat), each lane's ground a
// striped belt scrolling backwards at the lane's speed so a correctly planted foot or knuckle stays put against the stripes.
// Buttons: Skeleton (the rig's bones), Slow motion, Lanes / Close-up camera. Nothing here touches the game. Orbit with the mouse.
// ?shadow=0 turns shadows off; ?view=chimp|gorilla starts at a close-up; ?skeleton=1 shows the bones; ?pre=N advances the animation N seconds before
// the first frame (for still captures). The gorilla is the chimpanzee mesh re-proportioned (see CREDITS.md and primate-rig.ts).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PrimateRig, loadPrimateAsset } from './primates';
import type { Species } from './primate-rig';
import type { PoseName } from './primate-gait';

const TILE = 2;   // metres per stripe pair
const IDLE_CYCLE: Record<Species, PoseName[]> = { chimpanzee: ['stand', 'sit', 'forage', 'scratch', 'biped', 'look'], gorilla: ['stand', 'sit', 'forage', 'beat', 'look', 'scratch'] };

interface Lane { name: string; species: Species; speed: number; x: number; idle?: boolean }

export function createPrimatePreview(): void {
  const params = new URLSearchParams(location.search);
  document.title = 'AHOY · Primates';
  document.body.innerHTML = '';
  document.body.style.cssText = 'margin:0;background:#9cc9e6;overflow:hidden;font:13px system-ui,sans-serif;color:#f2e5c9';
  const info = document.createElement('div');
  info.style.cssText = 'position:absolute;left:12px;top:10px;background:#10232bcc;padding:8px 12px;border-radius:6px;white-space:pre;line-height:1.45;pointer-events:none';
  info.textContent = 'Loading the chimpanzee...';
  document.body.append(info);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = params.get('shadow') !== '0';
  document.body.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#9cc9e6');
  scene.fog = new THREE.Fog('#9cc9e6', 40, 160);
  scene.add(new THREE.HemisphereLight('#dcefff', '#6a7a58', 1.1));
  const sun = new THREE.DirectionalLight('#fff1d8', 2.4);
  sun.position.set(-8, 14, -6);
  sun.castShadow = renderer.shadowMap.enabled;
  Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 14, bottom: -14, near: 1, far: 50 });
  sun.shadow.mapSize.set(2048, 2048);
  scene.add(sun, sun.target);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 240).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#6d8a4f', roughness: 1 }));
  ground.receiveShadow = true;
  scene.add(ground);

  const c = document.createElement('canvas'); c.width = 64; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#8a7a52'; g.fillRect(0, 0, 64, 128); g.fillStyle = '#c9b987'; g.fillRect(0, 0, 64, 12); g.fillStyle = '#5a4a2c'; g.fillRect(0, 64, 64, 6);
  const stripes = new THREE.CanvasTexture(c);
  stripes.wrapS = stripes.wrapT = THREE.RepeatWrapping; stripes.colorSpace = THREE.SRGBColorSpace;

  const lanes: Lane[] = [
    { name: 'Chimp walk', species: 'chimpanzee', speed: 1.0, x: -12.5 }, { name: 'Chimp run (bound)', species: 'chimpanzee', speed: 4.0, x: -7.5 }, { name: 'Chimp idle', species: 'chimpanzee', speed: 0, x: -2.5, idle: true },
    { name: 'Gorilla walk', species: 'gorilla', speed: 0.85, x: 2.5 }, { name: 'Gorilla run (bound)', species: 'gorilla', speed: 3.5, x: 7.5 }, { name: 'Gorilla idle', species: 'gorilla', speed: 0, x: 12.5, idle: true },
  ];
  const belts: { tex: THREE.Texture; speed: number }[] = [];
  for (const l of lanes) {
    const t = stripes.clone(); t.needsUpdate = true; t.repeat.set(1, 40 / TILE);
    const belt = new THREE.Mesh(new THREE.PlaneGeometry(4, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: t, roughness: 1 }));
    belt.position.set(l.x, 0.01, 0); belt.receiveShadow = true;
    scene.add(belt); belts.push({ tex: t, speed: l.speed });
  }

  const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 400);
  const wide = (): void => { camera.position.set(17, 4.2, -15); controls.target.set(0, 0.8, 0.5); };
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.49; controls.minDistance = 2; controls.maxDistance = 70;
  wide(); controls.update();
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

  let slow = false, bones = false;
  const rigs: { rig: PrimateRig; lane: Lane; z: number; helper: THREE.SkeletonHelper | null }[] = [];
  const toggles: Record<string, () => void> = {
    'Skeleton': () => { bones = !bones; for (const r of rigs) if (r.helper) r.helper.visible = bones; },
    'Slow motion': () => { slow = !slow; },
    'Wide': wide,
    'Chimp close-up': () => { controls.target.set(-7.5, 0.7, 0.5); camera.position.set(-3, 1.6, -4); },
    'Gorilla close-up': () => { controls.target.set(2.5, 0.9, 0.5); camera.position.set(6, 1.8, -4.5); },
  };
  const panel = document.createElement('div');
  panel.style.cssText = 'position:absolute;left:12px;bottom:12px;display:flex;gap:6px;background:#10232bcc;padding:6px;border-radius:6px';
  for (const [name, fn] of Object.entries(toggles)) {
    const b = document.createElement('button');
    b.textContent = name; b.style.cssText = 'font:12px system-ui,sans-serif;padding:4px 8px;border:0;border-radius:4px;background:#f2e5c9;color:#10232b;cursor:pointer';
    b.onclick = fn; panel.append(b);
  }
  document.body.append(panel);

  void loadPrimateAsset().then(asset => {
    if (!asset) { info.textContent = 'The chimpanzee model failed to load (see the console).'; return; }
    lanes.forEach((l, i) => {
      const rig = new PrimateRig(asset, { species: l.species, seed: 100 + i, silverback: l.species === 'gorilla', shadows: renderer.shadowMap.enabled });
      rig.root.position.set(l.x, 0, 0);
      scene.add(rig.root);
      const helper = new THREE.SkeletonHelper(rig.mesh); helper.visible = false; scene.add(helper);
      rigs.push({ rig, lane: l, z: 0, helper });
    });
    if (params.get('skeleton') === '1') toggles['Skeleton']!();
    const view = params.get('view');
    if (view === 'chimp') toggles['Chimp close-up']!(); else if (view === 'gorilla') toggles['Gorilla close-up']!();
    const pre = Number(params.get('pre') ?? 0);
    for (let t = 0; t < pre; t += 1 / 60) step(1 / 60);
  });

  let last = performance.now(), clock = 0;
  const step = (dt: number): void => {
    clock += dt;
    for (const r of rigs) {
      const { rig, lane } = r;
      r.z += lane.speed * dt;
      const cyc = IDLE_CYCLE[lane.species], pose = lane.idle ? cyc[Math.floor(clock / 5) % cyc.length]! : 'stand';
      rig.update(dt, { x: lane.x, z: r.z, yaw: 0, speed: lane.speed, turn: 0, pose, look: null, ground: () => 0 });
    }
    for (const b of belts) b.tex.offset.y -= b.speed * dt / TILE;
  };
  const tick = (): void => {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000) * (slow ? 0.25 : 1); last = now;
    step(dt);
    if (rigs.length) {
      info.textContent = 'Chimpanzee (3D model free: author and license not confirmed, see CREDITS.md) and a gorilla (the same mesh re-proportioned: no gorilla model exists)\n'
        + rigs.map(r => {
          const a = r.rig.animator;
          return `${r.lane.name}: ${r.lane.idle ? 'pose ' + IDLE_CYCLE[r.lane.species][Math.floor(clock / 5) % IDLE_CYCLE[r.lane.species].length] : `${r.lane.speed} m/s, ${a.kind}, ${a.sample.f.toFixed(2)} strides/s`}, torso ${(a.torsoElev * 57.3).toFixed(0)} deg`;
        }).join('\n') + '\nDrag to orbit, wheel to zoom. The belts scroll at each lane\'s speed: planted feet and knuckles stay put against the stripes.';
    }
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(tick);
  };
  tick();
}
