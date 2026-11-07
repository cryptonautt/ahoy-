// AHOY 3D world (Agent W). Full-window WebGL renderer, ocean/sky, ships, swimmers & props from snapshots,
// event effects, chase camera, keyboard + touch sea input and graphics quality levels. Entry point called by main.ts.
// v4 Phase C: two camera rigs write into scratch poses — the external chase rig (always updated: it also drives the
// ocean patch, crew budget and effect focus) and the on-board DeckCameraRig — and the render camera blends between them
// over 0.45 s (smoothstep: lerped position / FOV / far, slerped rotation, log-lerped near plane). The on-board
// controller (onboard.ts) is registered for the UI via onboard-api.ts `getOnboardApi()`.
import * as THREE from 'three';
import type { Connection } from '../net/connection';
import type { Mode, Store } from '../state/store';
import { CameraRig, DeckCameraRig, ONBOARD_FAR, ONBOARD_FOV, ONBOARD_NEAR } from './camera';
import { CAMERA_STATES, nextCameraState, type CameraState } from './camera-states';
import { Effects } from './effects';
import { EntityManager } from './entities';
import { HarborLayer, LobbyShip } from './harbors';
import { SailingInput } from './input';
import { Labels } from './labels';
import { Ocean } from './ocean';
import { createAtmosphere } from './atmosphere';
import { Fish } from './fish';
import { OnBoardController } from './onboard';
import { setOnboardApi } from './onboard-api';
import { PALETTE } from './palette';
import { QualityManager, type QualityPreset } from './quality';
import { Sky } from './sky';
import { TouchControls } from './touch';

const FOV = 55;
const NEAR = 0.5;
const FAR = 6000;
/** External ⇄ on-board camera blend (s). */
const BLEND_SEC = 0.45;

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
  const camera = new THREE.PerspectiveCamera(FOV, 1, NEAR, FAR);
  camera.position.set(0, 30, 60);
  /** The external chase rig's pose (the render camera blends from it to the on-board pose). */
  const extCam = new THREE.PerspectiveCamera(FOV, 1, NEAR, FAR);
  extCam.position.copy(camera.position);

  const sky = new Sky(scene);
  sky.createEnvironment(renderer, scene);
  const ocean = new Ocean(scene);
  // Day/night cycle, weather fronts, rain/lightning, clouds, gulls, distant islands (world/atmosphere.ts).
  const atmosphere = createAtmosphere(scene, renderer, store);
  const fish = new Fish(scene);
  const harbors = new HarborLayer(scene);
  const lobbyShip = new LobbyShip(scene);
  const labels = new Labels(host);
  let effects: Effects | null = null;
  const entities = new EntityManager(scene, labels, () => effects!);
  effects = new Effects(scene, entities);
  const fx = effects;
  const rig = new CameraRig(extCam, host, () => store.mode === 'sea' && ob.view === 'external');
  const deckRig = new DeckCameraRig(host, () => store.mode === 'sea' && ob.view === 'onboard');
  const ob = new OnBoardController(store, net, entities, deckRig, () => rig.forwardXZ());
  setOnboardApi(ob);
  // Camera states (camera-states.ts): C / touch VIEW cycles Overview → Close → On deck → Overview. On deck is the
  // on-board DeckCameraRig (V still toggles it directly); the other two are CameraRig states. The render camera blends.
  const cameraState = (): CameraState => ob.view === 'onboard' ? 'deck' : rig.state;
  const cycleCamera = (): void => {
    if (store.mode !== 'sea' || store.snapshot?.you?.swimmer) return;
    const cur = cameraState(), next = nextCameraState(cur, ob.available);
    if (next === cur) return;
    if (cur === 'deck') ob.toggle();
    if (next === 'deck') ob.toggle();
    else rig.setState(next);
    if (cameraState() === next) store.toast(`Camera: ${CAMERA_STATES[next].label}`, 'info');
  };
  window.addEventListener('keydown', e => {
    const el = document.activeElement;
    if (e.code !== 'KeyC' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    cycleCamera();
  });
  const input = new SailingInput(store, net, () => rig.forwardXZ());
  input.onboard = ob;
  input.camera = { cycle: cycleCamera, label: () => CAMERA_STATES[cameraState()].label };
  new TouchControls(store, input);
  let blend = 0; // 0 = external … 1 = on board (linear progress; eased below)

  let width = 1, height = 1;
  let scaleFov = -1;
  const setFxScale = () => {
    scaleFov = camera.fov;
    fx.setScale((height * renderer.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)));
  };
  const resize = () => {
    width = Math.max(1, host.clientWidth || window.innerWidth);
    height = Math.max(1, host.clientHeight || window.innerHeight);
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    extCam.aspect = width / height;
    extCam.updateProjectionMatrix();
    setFxScale();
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
      blend = 0; // voyage start / end: never blend into or out of the lobby
    }

    harbors.sync(store);
    harbors.animate(t, dt, camera.position);

    if (store.mode === 'sea') {
      lobbyShip.hide();
      entities.sailOverride = input.atHelm ? input.localSail : null;
      ob.preUpdate(dt, now);
      entities.ownOnboard = ob.view === 'onboard';
      entities.update(store, now, t, dt, rig.focus);
      const swimmer = store.snapshot?.you?.swimmer ? entities.ownSwimmerPose() : null;
      const own = entities.ownPose();
      if (swimmer) rig.followSwimmer(swimmer, dt, t, own ? own.heading + Math.PI : undefined, swimmer.phase === 'swimming' ? undefined : 0.55);
      else if (own) rig.follow(own, dt, t);
      else rig.idle(dt, t);
    } else {
      ob.preUpdate(dt, now);
      lobbyShip.update(store, harbors, t, dt);
      const f = lobbyShip.focus;
      rig.orbit(f.x, f.z, f.length, dt, t, f.yaw, f.subject);
    }

    // On-board camera pose (only while on board or blending), then blend into the render camera.
    let deckPose = false;
    if (store.mode === 'sea' && (ob.view === 'onboard' || blend > 0)) {
      const od = entities.ownDeck();
      const fig = entities.ownFigurePose();
      if (od && fig) {
        od.vis.root.updateMatrixWorld(true);
        const m = od.vis.motion;
        deckRig.update({
          deck: od.vis.deck, heading: od.heading, length: od.vis.length, feet: fig, layout: od.vis.layout,
          halfBeamAt: (z) => od.vis.halfBeamAt(z),
          motion: { pitch: m.pitch, roll: m.roll, heel: m.heel - od.list, list: od.list, floodPitch: m.floodPitch, floodRoll: m.floodRoll },
          sway: store.settings.cameraSway ?? 'reduced',
        }, dt);
        deckPose = true;
      }
    }
    blend = deckPose ? Math.max(0, Math.min(1, blend + (ob.view === 'onboard' ? dt : -dt) / BLEND_SEC)) : 0;
    const w = blend * blend * (3 - 2 * blend);
    entities.ownHidden = ob.view === 'onboard' && w > 0.5 && deckRig.firstPerson;
    if (w <= 0) {
      camera.position.copy(extCam.position);
      camera.quaternion.copy(extCam.quaternion);
    } else if (w >= 1) {
      camera.position.copy(deckRig.position);
      camera.quaternion.copy(deckRig.quaternion);
    } else {
      camera.position.lerpVectors(extCam.position, deckRig.position, w);
      camera.quaternion.slerpQuaternions(extCam.quaternion, deckRig.quaternion, w);
    }
    // External FOV comes from the camera state (overview 80 deg, close 60 deg; damped), on deck ONBOARD_FOV (52 deg).
    const extFov = store.mode === 'sea' ? rig.fov : FOV;
    const fov = extFov + (ONBOARD_FOV - extFov) * w;
    const near = Math.exp(Math.log(NEAR) + (Math.log(ONBOARD_NEAR) - Math.log(NEAR)) * w);
    const far = FAR + (ONBOARD_FAR - FAR) * w;
    if (camera.fov !== fov || camera.near !== near || camera.far !== far) {
      camera.fov = fov; camera.near = near; camera.far = far;
      camera.updateProjectionMatrix();
    }
    if (camera.fov !== scaleFov) setFxScale();

    ocean.update(t, rig.focus.x, rig.focus.z);
    fish.update(t, rig.focus, store.harbors, store.mode === 'sea' ? store.snapshot : null, id => entities.shipPose(id));
    sky.followFocus(rig.focus.x, rig.focus.z);
    // Register newly spawned ships and crew at a bounded frequency.
    if (t >= nextShadowScan) {
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh) || shadowConfigured.has(object) || object.userData.skipAutoShadow) return;
        shadowConfigured.add(object);
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        if (materials.some(m => m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshLambertMaterial)) {
          object.castShadow = materials.every(m => !m.transparent);
          object.receiveShadow = true;
        }
      });
      nextShadowScan = t + 0.5;
    }
    atmosphere.update(dt, t, camera);
    sky.update(t, camera);
    fx.update(now, dt);
    renderer.render(scene, camera);
    labels.render(camera, width, height);
  };
  requestAnimationFrame(frame);
}
