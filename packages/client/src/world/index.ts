// AHOY 3D world (Agent W). Full-window WebGL renderer, ocean/sky, ships, swimmers & props from snapshots,
// event effects, chase camera, keyboard + touch sea input and graphics quality levels. Entry point called by main.ts.
import * as THREE from 'three';
import type { Connection } from '../net/connection';
import type { Mode, Store } from '../state/store';
import { CameraRig } from './camera';
import { Effects } from './effects';
import { EntityManager } from './entities';
import { HarborLayer, LobbyShip } from './harbors';
import { SailingInput } from './input';
import { Labels } from './labels';
import { Ocean } from './ocean';
import { Fish } from './fish';
import { PALETTE } from './palette';
import { QualityManager, type QualityPreset } from './quality';
import { Sky } from './sky';
import { TouchControls } from './touch';

const FOV = 55;

export function createWorld(host: HTMLElement, store: Store, net: Connection): void {
  Object.assign(host.style, {
    position: 'fixed', inset: '0', zIndex: '0', overflow: 'hidden', background: PALETTE.skyHorizon,
  } satisfies Partial<CSSStyleDeclaration>);

  const quality = new QualityManager(store);
  let preset: QualityPreset = quality.preset;
  const pixelRatio = () => Math.min(preset.pixelRatio, window.devicePixelRatio || 1);

  // Antialias is fixed at context creation: enable it unless we start on a dense (≥2x) screen or at 'low'.
  const renderer = new THREE.WebGLRenderer({ antialias: pixelRatio() < 2 && quality.quality !== 'low', powerPreference: 'high-performance' });
  renderer.setPixelRatio(pixelRatio());
  // Shader-status queries (getShaderInfoLog/getProgramInfoLog) are synchronous GPU round trips that stall the main
  // thread on every program link; only pay for them when debugging shaders (?debugShaders).
  renderer.debug.checkShaderErrors = new URLSearchParams(location.search).has('debugShaders');
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const canvas = renderer.domElement;
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;outline:none;';
  host.appendChild(canvas);
  host.addEventListener('contextmenu', (e) => e.preventDefault());

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 6000);
  camera.position.set(0, 30, 60);

  const sky = new Sky(scene);
  sky.createEnvironment(renderer, scene);
  const ocean = new Ocean(scene);
  const fish = new Fish(scene);
  const harbors = new HarborLayer(scene);
  const lobbyShip = new LobbyShip(scene);
  const labels = new Labels(host);
  let effects: Effects | null = null;
  const entities = new EntityManager(scene, labels, () => effects!);
  effects = new Effects(scene, entities);
  const fx = effects;
  const rig = new CameraRig(camera, host, () => store.mode === 'sea');
  window.addEventListener('keydown', e => {
    const el = document.activeElement;
    if (e.code !== 'KeyC' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || store.mode !== 'sea' || store.snapshot?.you?.swimmer) return;
    if (el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    rig.toggleView();
  });
  const input = new SailingInput(store, net, () => rig.forwardXZ());
  new TouchControls(store, input);

  let width = 1, height = 1;
  const resize = () => {
    width = Math.max(1, host.clientWidth || window.innerWidth);
    height = Math.max(1, host.clientHeight || window.innerHeight);
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const pr = renderer.getPixelRatio();
    fx.setScale((height * pr) / (2 * Math.tan(THREE.MathUtils.degToRad(FOV) / 2)));
  };
  window.addEventListener('resize', resize);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(host);

  quality.onChange((p) => {
    preset = p;
    renderer.shadowMap.enabled = p.shadowSize > 0;
    sky.setShadowQuality(p.shadowSize);
    ocean.setQuality(p.oceanSegments, p.oceanDetail);
    fish.setCount(p.shadowSize === 0 ? 24 : p.shadowSize <= 1024 ? 48 : 80);
    fx.normal.setBudget(p.particles);
    fx.glow.setBudget(p.glowParticles);
    fx.emitScale = p.emitScale;
    labels.distScale = p.labelDist;
    labels.maxShown = p.maxLabels;
    resize();
  });

  store.onEvent((e) => {
    if (store.mode === 'sea') fx.push(e, performance.now(), entities.delayMs);
  });

  // ── post-processing hook (game-aa) ──
  // Post-processing stack and combat camera shake/FOV kick live in world/post.ts and world/camerafx.ts. installPostFx
  // wraps renderer.render for the main scene and follows the quality level (auto-drop included) and the canvas size.
  void import('./post').then(({ installPostFx }) => installPostFx({
    renderer, scene, camera, store, quality, focus: () => rig.focus, delayMs: () => entities.delayMs,
  }));
  // ── end post-processing hook (game-aa) ──

  const start = performance.now();
  let last = start;
  let lastMode: Mode | null = null;
  const shadowConfigured = new WeakSet<THREE.Object3D>();
  let nextShadowScan = 0;

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const raw = (now - last) / 1000;
    const dt = Math.min(0.1, Math.max(0, raw));
    last = now;
    const t = (now - start) / 1000;
    quality.sample(raw);

    if (store.mode !== lastMode) {
      lastMode = store.mode;
      rig.resetNext();
      fx.clear();
      entities.clear();
    }

    harbors.sync(store);
    harbors.animate(t, dt, camera.position);

    if (store.mode === 'sea') {
      lobbyShip.hide();
      entities.sailOverride = input.atHelm ? input.localSail : null;
      entities.update(store, now, t, dt, rig.focus);
      const swimmer = store.snapshot?.you?.swimmer ? entities.ownSwimmerPose() : null;
      const own = entities.ownPose();
      if (swimmer) rig.followSwimmer(swimmer, dt, t, own ? own.heading + Math.PI : undefined, swimmer.phase === 'swimming' ? undefined : 0.55);
      else if (own) rig.follow(own, dt, t);
      else rig.idle(dt, t);
    } else {
      lobbyShip.update(store, harbors, t, dt);
      const f = lobbyShip.focus;
      rig.orbit(f.x, f.z, f.length, dt, t, f.yaw, f.subject);
    }

    ocean.update(t, rig.focus.x, rig.focus.z);
    fish.update(t, rig.focus, store.harbors);
    sky.followFocus(rig.focus.x, rig.focus.z);
    // Register newly spawned ships and crew at a bounded frequency.
    if (t >= nextShadowScan) {
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh) || shadowConfigured.has(object)) return;
        shadowConfigured.add(object);
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        if (materials.some(m => m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshLambertMaterial)) {
          object.castShadow = materials.every(m => !m.transparent);
          object.receiveShadow = true;
        }
      });
      nextShadowScan = t + 0.5;
    }
    sky.update(t, camera);
    fx.update(now, dt);
    renderer.render(scene, camera);
    labels.render(camera, width, height);
  };
  requestAnimationFrame(frame);
}
