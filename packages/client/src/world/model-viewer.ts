// Model yard (?models=1): every world model (world/model-library.ts) on a grid, at its game size, with a 1.8 m post
// for scale and an arrow along +Z (the way a model must face). Use it to check a new model's facing, size and clips.
//   ?models=1&only=<id,id>&clip=Idle|Walk|Run|Attack&view=front|side|top|three&cols=6
//   ?models=1&crew=<pose>   the ship characters instead (characters/model-character.ts): each faction's captain and
//                           three hands in that pose (idle, helm, walk, swim, tread, defeated, slash …) over a water plane at y = 0.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ConversationPlanner, FACTION_IDS, talkContext, type Speaker, type SpeakerKind } from '@ahoy/shared';
import { SpeechBubbles } from './speech';
import { createCrewCharacter } from './characters/model-character';
import type { Character, Pose } from './characters';
import { WORLD_MODEL_IDS, loadWorldModels, worldModelNow, type ClipName, type WorldModelId, type WorldModelInstance } from './model-library';

export function createModelViewer(): void {
  const params = new URLSearchParams(location.search);
  const only = params.get('only')?.split(',');
  const ids = WORLD_MODEL_IDS.filter(id => !only || only.includes(id));
  const clip = (params.get('clip') ?? 'Idle') as ClipName;
  const view = params.get('view') ?? 'three';
  const cols = Math.max(1, Number(params.get('cols') ?? Math.ceil(Math.sqrt(ids.length * 1.6))));

  document.title = 'AHOY · Model yard';
  document.body.innerHTML = '';
  document.body.style.cssText = 'margin:0;background:#0f2530;overflow:hidden;font:12px system-ui,sans-serif;color:#f2e5c9';
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.NeutralToneMapping;
  document.body.append(renderer.domElement);
  const labels = document.createElement('div');
  labels.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  document.body.append(labels);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#9cc3d6');
  scene.add(new THREE.HemisphereLight('#dcefff', '#4a5a3a', 1.7));
  const sun = new THREE.DirectionalLight('#fff3dc', 2.2);
  sun.position.set(30, 60, 40);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.1, 2000);
  const controls = new OrbitControls(camera, renderer.domElement);
  const live: { inst: WorldModelInstance; at: THREE.Vector3; tag: HTMLDivElement }[] = [];
  const crewPose = params.get('crew') as Pose | null;
  const crew: Character[] = [];
  if (crewPose) {
    const water = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#1d6f8a', transparent: true, opacity: 0.6, depthWrite: false }));
    scene.add(water);
    FACTION_IDS.forEach((f, i) => {
      [['captain', 0], ['crew', 11], ['crew', 222], ['crew', 3333]].forEach(([role, look], j) => {
        const c = createCrewCharacter({ look: look as number, role: role as 'captain' | 'crew', owner: f, quality: 'high', own: i === 0 && j === 0 });
        if (i === 0 && j === 0) c.setOwn(true);
        c.root.position.set((j - 1.5) * 2.6, 0, (i - 1.5) * 3.2);
        c.setPose(crewPose);
        scene.add(c.root); crew.push(c);
      });
    });
    camera.position.set(view === 'side' ? 16 : 7, view === 'side' ? 1.5 : 7, view === 'side' ? 0 : 13);
    controls.target.set(0, 0.6, 0); controls.update();
    setTimeout(() => { (window as unknown as { __modelsReady?: boolean }).__modelsReady = true; }, 2500);
  }

  // ?models=1&talk=<island id>: six villagers in pairs talking (shared conversations.ts + world/speech.ts); &hour=20 &rain=1.
  const talkIsland = params.get('talk');
  let converse: ((dt: number) => void) | null = null;
  if (talkIsland) {
    const cast: [SpeakerKind, number, number][] = [['fisher', -5, 0], ['villager', -3, 0.6], ['merchant', 0, 0], ['elder', 2, 0.5], ['guard', 5, -0.4], ['child', 6.6, 0.8]];
    const people = cast.map(([kind, x, z], i) => {
      const c = createCrewCharacter({ look: i * 97 + 3, role: i === 2 ? 'merchant' : 'crew', owner: 'saltborn', quality: 'high' });
      c.root.position.set(x, 0, z); c.root.scale.setScalar(kind === 'child' ? 0.64 : 1); c.setPose('idle');
      scene.add(c.root); crew.push(c);
      return { id: `p${i}`, kind, x, z, yaw: 0, c };
    });
    const planner = new ConversationPlanner('viewer', { max: 3, rest: [2, 4] });
    const bubbles = new SpeechBubbles();
    scene.add(bubbles.group);
    const ctx = talkContext('village', Number(params.get('hour') ?? 13), Number(params.get('rain') ?? 0), 0, talkIsland);
    converse = dt => {
      const speakers: Speaker[] = people.map(p => ({ id: p.id, x: p.x, z: p.z, kind: p.kind, free: true }));
      planner.update(dt, speakers, ctx, { x: 0, z: 30 });
      for (const p of people) {
        const to = planner.facing(p.id);
        const want = to ? Math.atan2(to.x - p.x, to.z - p.z) : 0;
        p.yaw += Math.atan2(Math.sin(want - p.yaw), Math.cos(want - p.yaw)) * Math.min(1, dt * 4);
        p.c.root.rotation.y = p.yaw;
      }
      bubbles.show(planner.lines(), id => { const p = people.find(q => q.id === id)!; return { x: p.x, y: p.c.height * (p.kind === 'child' ? 0.64 : 1) + 0.25, z: p.z }; });
      (window as unknown as { __talkLines?: string[] }).__talkLines = planner.lines().map(l => `${l.speaker}: ${l.text}`);
    };
    camera.position.set(0.8, 3.4, 16); controls.target.set(0.8, 1.9, 0); controls.update();
    setTimeout(() => { (window as unknown as { __modelsReady?: boolean }).__modelsReady = true; }, 9000);
  }
  if (!crewPose && !talkIsland) void loadWorldModels(ids).then(() => {
    let x = 0, z = 0, rowDepth = 0, col = 0;
    const bounds = new THREE.Box3();
    for (const id of ids as WorldModelId[]) {
      const inst = worldModelNow(id);
      if (!inst) continue;
      const cell = Math.max(inst.size.x, inst.size.z) + 2;
      if (col >= cols) { col = 0; x = 0; z += rowDepth + 2; rowDepth = 0; }
      const at = new THREE.Vector3(x + cell / 2, 0, z + cell / 2);
      inst.root.position.copy(at);
      inst.play(clip, 0);
      scene.add(inst.root);
      // Ground tile, scale post (1.8 m) and the +Z arrow.
      const tile = new THREE.Mesh(new THREE.PlaneGeometry(cell - 0.4, cell - 0.4), new THREE.MeshLambertMaterial({ color: '#6f8f5a' }));
      tile.rotation.x = -Math.PI / 2; tile.position.copy(at); scene.add(tile);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.8, 0.08), new THREE.MeshBasicMaterial({ color: '#d33' }));
      post.position.set(at.x - cell / 2 + 0.4, 0.9, at.z + cell / 2 - 0.4); scene.add(post);
      scene.add(new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(at.x, 0.05, at.z + cell / 2 - 1.2), 1, 0xffd040, 0.5, 0.35));
      const tag = document.createElement('div');
      tag.textContent = `${id} ${inst.size.x.toFixed(1)}×${inst.size.y.toFixed(1)}×${inst.size.z.toFixed(1)}`;
      tag.style.cssText = 'position:absolute;transform:translate(-50%,0);background:#10232bcc;padding:1px 5px;border-radius:4px;white-space:nowrap';
      labels.append(tag);
      live.push({ inst, at, tag });
      bounds.expandByPoint(new THREE.Vector3(x, 0, z)).expandByPoint(new THREE.Vector3(x + cell, inst.size.y, z + cell));
      x += cell; rowDepth = Math.max(rowDepth, cell); col++;
    }
    const c = bounds.getCenter(new THREE.Vector3()), s = bounds.getSize(new THREE.Vector3()), r = Math.max(s.x, s.z, s.y * 1.6);
    controls.target.set(c.x, s.y * 0.35, c.z);
    // Front = looking at the model's face: the camera stands on +Z and looks toward −Z.
    const fit = (wide: number, tall: number) => Math.max(wide / camera.aspect, tall) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.2;
    // Front = looking at the model's face: the camera stands on +Z and looks toward −Z.
    if (view === 'front') camera.position.set(c.x, s.y * 0.5, c.z + s.z / 2 + fit(s.x, s.y));
    else if (view === 'side') camera.position.set(c.x + s.x / 2 + fit(s.z, s.y), s.y * 0.5, c.z);
    else if (view === 'top') camera.position.set(c.x, s.y + fit(s.x, s.z), c.z + 0.01);
    else camera.position.set(c.x + r * 0.5, r * 0.55, c.z + r * 0.9);
    controls.update();
    (window as unknown as { __modelsReady?: boolean }).__modelsReady = true;
  });

  addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
  const clock = new THREE.Clock(), v = new THREE.Vector3();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(0.1, clock.getDelta());
    for (const c of crew) c.update(dt, clock.elapsedTime);
    converse?.(dt);
    for (const l of live) {
      l.inst.update(dt);
      v.copy(l.at).project(camera);
      l.tag.style.left = `${(v.x * 0.5 + 0.5) * innerWidth}px`;
      l.tag.style.top = `${(-v.y * 0.5 + 0.5) * innerHeight + 4}px`;
    }
    controls.update();
    renderer.render(scene, camera);
  });
}
