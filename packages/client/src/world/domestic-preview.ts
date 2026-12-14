// Domestic-animal preview (?domestic=1): a dog, a horse and a rat each in three lanes on striped ground: Walk, Run and Stop (run,
// then a clean stop into a standing pose, a pause, and off again). The ground is plain stripes and the animals really travel over
// it (the camera follows the chosen lane), so a planted paw that slides shows up against the stripes. "Stop now" brakes every lane at
// once so the settle into the standing pose can be watched; "Go" sets them off again. Nothing here touches the game.
// Orbit with the mouse. ?shadow=0 turns shadows off. ?q=low|medium|high.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadDomestic } from './domestic-assets';
import { QuadAnimator, type Command } from './domestic-anim';
import { DOG_SPEC, RAT_SPEC } from './domestic-gait';
import { DogRig, RatRig, type Rig } from './domestic-rig';
import { HorseRig } from './domestic-horse-rig';
import { HorseBody } from './domestic-plan';
import { HORSE } from './domestic-horse';

interface Lane {
  name: string; kind: 'dog' | 'horse' | 'rat'; x: number; mode: 'walk' | 'run' | 'stop';
  /** Wanted speed while "going". */ speed: number;
  stand: number;      // seconds spent standing in the stop cycle
  cycle: number;
  step(dt: number, going: boolean): void;
  pos(): { x: number; z: number };
  readout(): string;
  root: THREE.Object3D;
}

export function createDomesticPreview(): void {
  const params = new URLSearchParams(location.search);
  document.title = 'AHOY · Domestic animals';
  document.body.innerHTML = '';
  document.body.style.cssText = 'margin:0;background:#9cc9e6;overflow:hidden;font:13px system-ui,sans-serif;color:#f2e5c9';
  const info = document.createElement('div');
  info.style.cssText = 'position:absolute;left:12px;top:10px;background:#10232bcc;padding:8px 12px;border-radius:6px;white-space:pre;line-height:1.45;pointer-events:none';
  info.textContent = 'Loading the animals...';
  document.body.append(info);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = params.get('shadow') !== '0';
  document.body.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#9cc9e6'); scene.fog = new THREE.Fog('#9cc9e6', 40, 160);
  scene.add(new THREE.HemisphereLight('#dcefff', '#6a7a58', 1.1));
  const sun = new THREE.DirectionalLight('#fff1d8', 2.4); sun.position.set(-8, 14, -6); sun.castShadow = renderer.shadowMap.enabled;
  Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 60 }); sun.shadow.mapSize.set(2048, 2048);
  scene.add(sun, sun.target);

  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const g2 = c.getContext('2d')!; g2.fillStyle = '#8a7a52'; g2.fillRect(0, 0, 64, 64); g2.fillStyle = '#c9b987'; g2.fillRect(0, 0, 64, 8); g2.fillStyle = '#5a4a2c'; g2.fillRect(0, 32, 64, 4);
  const stripes = new THREE.CanvasTexture(c); stripes.wrapS = stripes.wrapT = THREE.RepeatWrapping; stripes.colorSpace = THREE.SRGBColorSpace; stripes.repeat.set(30, 400);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: stripes, roughness: 1 }));
  ground.receiveShadow = true; scene.add(ground);

  const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.05, 500);
  camera.position.set(6, 2.2, -4);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.49; controls.minDistance = 0.8; controls.maxDistance = 40;
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

  const lanes: Lane[] = [];
  let going = true, focus = 0;
  const flat = (): number => 0;
  const shadows = renderer.shadowMap.enabled;
  const LEN = 70;

  function quadLane(kind: 'dog' | 'rat', rig: Rig, x: number, mode: Lane['mode'], name: string): Lane {
    const spec = kind === 'dog' ? DOG_SPEC : RAT_SPEC;
    const run = kind === 'dog' ? 5 : 1.7, walk = kind === 'dog' ? 1.1 : 0.2;
    const an = new QuadAnimator(kind, spec, flat, x, -LEN / 2, 0, x * 7 + 3);
    scene.add(rig.root);
    let t = 0, last = '';
    return {
      name, kind, x, mode, speed: mode === 'walk' ? walk : run, stand: 4, cycle: 0, root: rig.root,
      step(dt, go) {
        t += dt;
        let want = go ? (mode === 'walk' ? walk : run) : 0;
        if (go && mode === 'stop') { this.cycle += dt; const ph = this.cycle % (kind === 'dog' ? 9 : 6); want = ph < (kind === 'dog' ? 3.5 : 2.5) ? run : 0; }
        const cmd: Command = { speed: want, heading: 0 };
        const p = an.update(dt, cmd);
        if (an.z > LEN / 2) an.teleport(x, -LEN / 2, 0);
        rig.apply(p, dt);
        last = `${p.gait} ${p.speed.toFixed(2)} m/s  ${p.act}${an.gait.allDown ? '' : ' (paw up)'}`;
        void t;
      },
      pos: () => ({ x: an.x, z: an.z }),
      readout: () => `${name}: ${last}`,
    };
  }
  function horseLane(rig: HorseRig, x: number, mode: Lane['mode'], name: string): Lane {
    const body = new HorseBody(x, -LEN / 2, 0);
    scene.add(rig.root);
    const walk = 1.2, run = HORSE.NATURAL_SPEED * HORSE.MAX_RATE;
    let last = '';
    return {
      name, kind: 'horse', x, mode, speed: mode === 'walk' ? walk : run, stand: 5, cycle: 0, root: rig.root,
      step(dt, go) {
        let want = go ? (mode === 'walk' ? walk : run) : 0;
        if (go && mode === 'stop') { this.cycle += dt; want = this.cycle % 11 < 4.5 ? run : 0; }
        body.update(dt, { speed: want, heading: 0 });
        if (body.z > LEN / 2) { body.z = -LEN / 2; }
        rig.apply({ x: body.x, y: 0, z: body.z, yaw: body.yaw, pitch: 0, roll: 0, phase: body.motion.phase, breathe: Math.sin(performance.now() / 700) });
        last = `${body.gait} ${body.motion.speed.toFixed(2)} m/s  rate ${body.motion.rate.toFixed(2)}${body.motion.standing ? ' (held frame)' : ''}`;
      },
      pos: () => ({ x: body.x, z: body.z }),
      readout: () => `${name}: ${last}`,
    };
  }

  const panel = document.createElement('div');
  panel.style.cssText = 'position:absolute;right:12px;top:10px;background:#10232bcc;padding:8px 10px;border-radius:6px;display:flex;flex-direction:column;gap:6px;max-width:300px';
  const btn = (label: string, on: () => void): HTMLButtonElement => {
    const b = document.createElement('button'); b.textContent = label; b.style.cssText = 'padding:4px 8px;font:12px system-ui;cursor:pointer'; b.onclick = on; return b;
  };
  const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap';
  const stopBtn = btn('Stop now', () => { going = false; }), goBtn = btn('Go', () => { going = true; });
  row.append(stopBtn, goBtn);
  const focusRow = document.createElement('div'); focusRow.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap';
  panel.append(row, focusRow);
  document.body.append(panel);

  void Promise.all([loadDomestic('dog'), loadDomestic('horse'), loadDomestic('rat')]).then(([dog, horse, rat]) => {
    let x = -16;
    const names = { walk: 'Walk', run: 'Run', stop: 'Stop' } as const;
    for (const kind of ['dog', 'horse', 'rat'] as const) for (const mode of ['walk', 'run', 'stop'] as const) {
      const nm = `${kind} ${names[mode]}`;
      if (kind === 'dog' && dog) lanes.push(quadLane('dog', new DogRig(dog.scene, shadows), x, mode, nm));
      else if (kind === 'rat' && rat) lanes.push(quadLane('rat', new RatRig(rat.scene, shadows), x, mode, nm));
      else if (kind === 'horse' && horse) lanes.push(horseLane(new HorseRig(horse.scene, horse.clip, shadows), x, mode, nm));
      x += 4;
    }
    lanes.forEach((l, i) => focusRow.append(btn(l.name, () => { focus = i; prevTarget.set(0, 0, 0); const p = l.pos(); controls.target.set(p.x, 0.5, p.z); camera.position.set(p.x + 5, 2.2, p.z - 4); })));
    if (lanes[0]) { const p = lanes[0].pos(); controls.target.set(p.x, 0.5, p.z); camera.position.set(p.x + 5, 2.2, p.z - 4); }
    if (!lanes.length) info.textContent = 'No model could be loaded (see the console).';
    // line the lanes up at the same start so they can be compared
  });

  const clock = new THREE.Clock();
  const target = new THREE.Vector3(), prevTarget = new THREE.Vector3();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(0.05, clock.getDelta());
    for (const l of lanes) l.step(dt, going);
    const f = lanes[focus];
    if (f) {
      const p = f.pos(); target.set(p.x, f.kind === 'horse' ? 0.9 : f.kind === 'dog' ? 0.4 : 0.08, p.z);
      const d = target.clone().sub(prevTarget);
      if (prevTarget.lengthSq() > 0 && d.lengthSq() < 200) { camera.position.add(d); controls.target.add(d); }
      controls.target.lerp(target, 0.0); prevTarget.copy(target);
      info.textContent = `Domestic animals: ${lanes.length} lanes, ${going ? 'going' : 'STOPPED'}\nFollowing ${f.name}\n` + lanes.map(l => l.readout()).join('\n');
    }
    controls.update();
    renderer.render(scene, camera);
  });
}
