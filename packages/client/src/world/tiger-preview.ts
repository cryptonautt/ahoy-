// Tiger preview (?tigers=1): the five clips side by side on flat ground (Walk, Trot, Gallop, Idle, Roar), each lane's ground a
// striped belt scrolling backwards at the lane's speed so a correctly planted foot stays put against the stripes; and, further
// along, a small arena with ONE brain-driven tiger and a control panel to see every behaviour: Chase prey (a wandering dummy
// prey, stalk then chase then roar), Engage enemy (a dummy enemy, chased at once), Wound it (health 0.2 while engaged: it
// flees limping), Reset. Nothing here touches the game. Orbit with the mouse. ?shadow=0 turns shadows off; ?fur=0 skips the fur cards.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadFurAsset, loadTigerAsset, TigerRig } from './tigers';
import { TIGER_MODEL, TigerBrain, furVisible, openTerrain } from './tiger-plan';

const TILE = 2;   // metres per stripe pair
const ARENA = { x: 0, z: 48, r: 24 };

interface Dummy { mesh: THREE.Mesh; x: number; z: number; heading: number; speed: number }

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
  scene.fog = new THREE.Fog('#9cc9e6', 40, 160);
  scene.add(new THREE.HemisphereLight('#dcefff', '#6a7a58', 1.1));
  const sun = new THREE.DirectionalLight('#fff1d8', 2.4);
  sun.position.set(-8, 14, -6);
  sun.castShadow = renderer.shadowMap.enabled;
  Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 50 });
  sun.shadow.mapSize.set(2048, 2048);
  scene.add(sun, sun.target);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 240).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#6d8a4f', roughness: 1 }));
  ground.receiveShadow = true;
  scene.add(ground);
  const ring = new THREE.Mesh(new THREE.RingGeometry(ARENA.r - 0.3, ARENA.r, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#f2e5c9', transparent: true, opacity: 0.5 }));
  ring.position.set(ARENA.x, 0.02, ARENA.z);
  scene.add(ring);

  const c = document.createElement('canvas'); c.width = 64; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#8a7a52'; g.fillRect(0, 0, 64, 128); g.fillStyle = '#c9b987'; g.fillRect(0, 0, 64, 12); g.fillStyle = '#5a4a2c'; g.fillRect(0, 64, 64, 6);
  const stripes = new THREE.CanvasTexture(c);
  stripes.wrapS = stripes.wrapT = THREE.RepeatWrapping; stripes.colorSpace = THREE.SRGBColorSpace;

  const N = TIGER_MODEL.NATURAL_SPEED;
  const lanes: { name: string; speed: number; x: number; roar?: boolean }[] = [
    { name: 'Walk', speed: N.walk, x: -8 }, { name: 'Trot', speed: N.trot, x: -4 }, { name: 'Gallop', speed: N.gallop, x: 0 },
    { name: 'Idle', speed: 0, x: 4 }, { name: 'Roar', speed: 0, x: 8, roar: true },
  ];
  const belts: { tex: THREE.Texture; speed: number }[] = [];
  for (const l of lanes) {
    const t = stripes.clone(); t.needsUpdate = true; t.repeat.set(1, 40 / TILE);
    const belt = new THREE.Mesh(new THREE.PlaneGeometry(3, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: t, roughness: 1 }));
    belt.position.set(l.x, 0.01, 0); belt.receiveShadow = true;
    scene.add(belt); belts.push({ tex: t, speed: l.speed });
  }

  const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 400);
  camera.position.set(11, 3.4, -10);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.8, 0.5); controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.49; controls.minDistance = 2; controls.maxDistance = 60;
  controls.update();
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

  // ── the behaviour arena ──
  const brain = new TigerBrain(openTerrain(ARENA.x, ARENA.z, ARENA.r), ARENA.x, ARENA.z, 77);
  const dummies = { prey: [] as Dummy[], enemy: null as Dummy | null };
  brain.prey = () => dummies.prey;
  let demoRig: TigerRig | null = null, followDemo = false, spawnCount = 0, furOn = false;
  const dummyMesh = (color: string, tall: number): THREE.Mesh => {
    const m = new THREE.Mesh(new THREE.ConeGeometry(0.35, tall, 12), new THREE.MeshStandardMaterial({ color }));
    m.position.y = tall / 2; m.castShadow = true; scene.add(m); return m;
  };
  const spawnDummy = (color: string, tall: number, dist: number, speed: number): Dummy => {
    const a = (spawnCount++ * 2.399963) % (Math.PI * 2);   // golden angle: deterministic and spread out
    const x = Math.min(ARENA.x + ARENA.r - 2, Math.max(ARENA.x - ARENA.r + 2, brain.x + Math.sin(a) * dist)), z = brain.z + Math.cos(a) * dist;
    const d: Dummy = { mesh: dummyMesh(color, tall), x, z, heading: a + 1, speed };
    d.mesh.position.set(x, tall / 2, z); return d;
  };
  const clearDummies = (): void => {
    for (const d of [...dummies.prey, ...(dummies.enemy ? [dummies.enemy] : [])]) { scene.remove(d.mesh); d.mesh.geometry.dispose(); (d.mesh.material as THREE.Material).dispose(); }
    dummies.prey = []; dummies.enemy = null; brain.enemy = null;
  };
  const wander = (d: Dummy, dt: number, t: number): void => {
    d.heading += Math.sin(t * 0.7 + d.x) * dt * 0.8;
    let nx = d.x + Math.sin(d.heading) * d.speed * dt, nz = d.z + Math.cos(d.heading) * d.speed * dt;
    if (Math.hypot(nx - ARENA.x, nz - ARENA.z) > ARENA.r - 2) { d.heading += Math.PI * 0.6; nx = d.x; nz = d.z; }
    d.x = nx; d.z = nz; d.mesh.position.set(nx, d.mesh.position.y, nz);
  };
  const focus = (): void => {
    if (followDemo) return;
    followDemo = true;
    controls.target.set(brain.x, 0.8, brain.z);
    camera.position.set(brain.x + 12, 5, brain.z - 14);
  };
  const actions: Record<string, () => void> = {
    'Chase prey': () => { focus(); if (dummies.prey.length < 2) dummies.prey.push(spawnDummy('#caa14a', 0.7, 14, 0.7)); brain.health = 1; brain.debug('stalk-prey'); },
    'Engage enemy': () => { focus(); if (!dummies.enemy) dummies.enemy = spawnDummy('#b02a2a', 1.6, 16, 0.5); brain.enemy = () => dummies.enemy; brain.health = 1; },
    'Wound it': () => {
      focus();
      if (!dummies.enemy) dummies.enemy = spawnDummy('#b02a2a', 1.6, 12, 0.5);
      brain.enemy = () => dummies.enemy; brain.health = 0.2; brain.debug('flee');
    },
    'Reset': () => { clearDummies(); brain.health = 1; brain.x = ARENA.x; brain.z = ARENA.z; brain.speed = 0; brain.debug('rest'); },
    'Lanes': () => { followDemo = false; controls.target.set(0, 0.8, 0.5); camera.position.set(11, 3.4, -10); },
  };
  const panel = document.createElement('div');
  panel.style.cssText = 'position:absolute;left:12px;bottom:12px;display:flex;gap:6px;background:#10232bcc;padding:6px;border-radius:6px';
  for (const [name, fn] of Object.entries(actions)) {
    const b = document.createElement('button');
    b.textContent = name; b.style.cssText = 'font:12px system-ui,sans-serif;padding:4px 8px;border:0;border-radius:4px;background:#f2e5c9;color:#10232b;cursor:pointer';
    b.onclick = fn; panel.append(b);
  }
  document.body.append(panel);

  const rigs: { rig: TigerRig; lane: typeof lanes[number] }[] = [];
  void loadTigerAsset().then(async asset => {
    if (!asset) { info.textContent = 'The tiger model failed to load (see the console).'; return; }
    const fur = params.get('fur') === '0' ? null : await loadFurAsset();
    lanes.forEach((l, i) => {
      const rig = new TigerRig(asset, 100 + i, renderer.shadowMap.enabled);
      rig.root.position.set(l.x, 0, 0);
      rig.setMotion(l.speed);
      scene.add(rig.root); rigs.push({ rig, lane: l });
    });
    demoRig = new TigerRig(asset, 777, renderer.shadowMap.enabled);
    if (fur) { demoRig.attachFur(fur); for (const r of rigs) r.rig.attachFur(fur); }
    scene.add(demoRig.root);
    furOn = !!fur;
  });

  let last = performance.now(), clock = 0;
  const tick = (): void => {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now; clock += dt;
    for (const { rig, lane } of rigs) {
      // The roar lane re-roars every 7 s (the clip is 4.5 s long).
      rig.setMotion(lane.speed, lane.roar === true && clock % 7 < 4.4);
      rig.animate(dt);
      if (rig.furAttached) rig.setFurVisible(furVisible('high', camera.position.distanceTo(rig.root.position), rig.furVisible));
    }
    for (const b of belts) b.tex.offset.y -= b.speed * dt / TILE;
    for (const d of dummies.prey) wander(d, dt, clock);
    if (dummies.enemy) wander(dummies.enemy, dt, clock);
    brain.step(dt);
    if (demoRig) {
      demoRig.root.position.set(brain.x, 0, brain.z); demoRig.root.rotation.y = brain.yaw;
      demoRig.setMotion(brain.speed, brain.roaring, brain.crouch, brain.state === 'flee');
      demoRig.animate(dt);
      if (furOn) demoRig.setFurVisible(furVisible('high', camera.position.distanceTo(demoRig.root.position), demoRig.furVisible));
      if (followDemo) {
        const dx = (brain.x - controls.target.x) * 0.08, dz = (brain.z - controls.target.z) * 0.08;
        controls.target.x += dx; controls.target.z += dz; camera.position.x += dx; camera.position.z += dz;
      }
      info.textContent = `Siberian tiger (author and license not confirmed: see CREDITS.md)\nlanes, left to right: ${lanes.map(l => `${l.name}${l.speed ? ` ${l.speed} m/s` : ''}`).join(' | ')}\n`
        + `arena tiger: ${brain.state}${brain.roaring ? ' (roaring)' : ''}, ${brain.speed.toFixed(1)} m/s, clip ${demoRig.clip}, health ${brain.health.toFixed(1)}   `
        + `prey ${dummies.prey.length}, enemy ${dummies.enemy ? 'yes' : 'no'}\nDrag to orbit, wheel to zoom.`;
    }
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(tick);
  };
  tick();
}
