// Tiger preview (?tigers=1): a walking, a running and a standing tiger side by side on flat ground, to judge the model, the
// walk/run cadence and foot planting before they roam the islands. Each lane's ground is a striped belt scrolling backwards at
// the lane's speed, so a foot planted correctly stays put against the stripes. Orbit with the mouse. ?speed=<m/s> adds a
// fourth tiger at that speed; ?shadow=0 turns shadows off.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadTigerAsset, TigerRig } from './tigers';
import { NATURAL_SPEED, METRES_PER_LOOP } from './tiger-plan';

const TILE = 2;   // metres per stripe pair

export function createTigerPreview(): void {
  const params = new URLSearchParams(location.search);
  document.title = 'AHOY · Tigers';
  document.body.innerHTML = '';
  document.body.style.cssText = 'margin:0;background:#9cc9e6;overflow:hidden;font:13px system-ui,sans-serif;color:#f2e5c9';
  const info = document.createElement('div');
  info.style.cssText = 'position:absolute;left:12px;top:10px;background:#10232bcc;padding:8px 12px;border-radius:6px;white-space:pre;line-height:1.45;pointer-events:none';
  info.textContent = 'Loading the tiger...';
  document.body.append(info);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = params.get('shadow') !== '0';
  document.body.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#9cc9e6');
  scene.fog = new THREE.Fog('#9cc9e6', 40, 140);
  scene.add(new THREE.HemisphereLight('#dcefff', '#6a7a58', 1.1));
  const sun = new THREE.DirectionalLight('#fff1d8', 2.4);
  sun.position.set(-8, 14, -6);
  sun.castShadow = renderer.shadowMap.enabled;
  Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 50 });
  sun.shadow.mapSize.set(2048, 2048);
  scene.add(sun);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#6d8a4f', roughness: 1 }));
  ground.receiveShadow = true;
  scene.add(ground);

  const c = document.createElement('canvas'); c.width = 64; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#8a7a52'; g.fillRect(0, 0, 64, 128); g.fillStyle = '#c9b987'; g.fillRect(0, 0, 64, 12); g.fillStyle = '#5a4a2c'; g.fillRect(0, 64, 64, 6);
  const stripes = new THREE.CanvasTexture(c);
  stripes.wrapS = stripes.wrapT = THREE.RepeatWrapping; stripes.colorSpace = THREE.SRGBColorSpace;

  const lanes: { name: string; speed: number; x: number }[] = [
    { name: 'walk', speed: 2.0, x: -4 }, { name: 'run', speed: 7.0, x: 0 }, { name: 'rest', speed: 0, x: 4 },
  ];
  const extra = Number(params.get('speed'));
  if (extra > 0) lanes.push({ name: `${extra} m/s`, speed: extra, x: 8 });
  const belts: { tex: THREE.Texture; speed: number }[] = [];
  for (const l of lanes) {
    const t = stripes.clone(); t.needsUpdate = true; t.repeat.set(1, 40 / TILE);
    const belt = new THREE.Mesh(new THREE.PlaneGeometry(3, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: t, roughness: 1 }));
    belt.position.set(l.x, 0.01, 0); belt.receiveShadow = true;
    scene.add(belt); belts.push({ tex: t, speed: l.speed });
  }

  const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 400);
  camera.position.set(9, 3.2, -9);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0.5, 0.8, 0.5); controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.49; controls.minDistance = 2; controls.maxDistance = 40;
  controls.update();
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

  const rigs: TigerRig[] = [];
  void loadTigerAsset().then(asset => {
    if (!asset) { info.textContent = 'The tiger model failed to load (see the console).'; return; }
    lanes.forEach((l, i) => {
      const rig = new TigerRig(asset, 100 + i, renderer.shadowMap.enabled);
      rig.root.position.set(l.x, 0, 0);
      rig.setSpeed(l.speed);
      scene.add(rig.root); rigs.push(rig);
    });
    info.textContent = `Tigers (CC-BY-4.0, "Running Tiger" by Amil)\nleft to right: ${lanes.map(l => `${l.name} ${l.speed} m/s`).join(' | ')}\n`
      + `clip at 1x: ${NATURAL_SPEED.toFixed(1)} m/s, ${METRES_PER_LOOP.toFixed(2)} m per loop. Drag to orbit, wheel to zoom.`;
  });

  let last = performance.now();
  const tick = (): void => {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    for (const r of rigs) r.animate(dt);
    // Belt moves toward -z at the lane's speed (tigers face +z): the texture offset runs the other way.
    for (const b of belts) b.tex.offset.y -= b.speed * dt / TILE;
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(tick);
  };
  tick();
}
