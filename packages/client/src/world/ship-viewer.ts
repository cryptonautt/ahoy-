// Ship dock (?ships=1): the Blender ship models side by side, drawn by the real ShipVisual code on a chosen class,
// with the waterline plane (y = 0) and the class hitbox (pointInHull ellipse, length × beam) outlined in gold.
// Use it to check a new model: bow toward the arrow (+Z), hull on the water, hull inside the ellipse.
//   ?ships=1&class=storm_brig|light_skiff|...&view=side|top|three&sail=0..3&tatter=0..1&n=<copies per model, perf check>
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SHIP_CLASSES, SHIP_CLASS_ORDER, SHIP_DESIGNS, SHIP_MODELS, isShipDesign, type ShipClassId, type ShipDesignId } from '@ahoy/shared';
import { ShipVisual } from './ships';
import { loadShipModel } from './ship-models';

export interface ShipCheck {
  design: ShipDesignId;
  hasModel: boolean;
  /** Visible geometry bounds in ship-root space (metres): x = across, y = up, z = along (+ = bow). */
  min: [number, number, number];
  max: [number, number, number];
  /** Bounds of the visible meshes below the deck line (≈ hull only, no bowsprit / yards). */
  hullMin: [number, number, number];
  hullMax: [number, number, number];
  /** Fraction of sampled hull vertices (below deck line) that lie inside the hitbox ellipse. */
  insideHitbox: number;
}

export function createShipViewer(): void {
  const params = new URLSearchParams(location.search);
  const cls = (SHIP_CLASS_ORDER as string[]).includes(params.get('class') ?? '') ? params.get('class') as ShipClassId : 'iron_frigate';
  const view = params.get('view') ?? 'three';
  const sail = Math.max(0, Math.min(3, Number(params.get('sail') ?? 3)));
  const tatter = Math.max(0, Math.min(1, Number(params.get('tatter') ?? 0)));
  const copies = Math.max(1, Math.min(10, Math.floor(Number(params.get('n') ?? 1))));
  const only = params.get('design');
  const designs = (Object.keys(SHIP_MODELS) as ShipDesignId[]).filter((d) => !only || d === only);
  if (only && isShipDesign(only) && !designs.length) designs.push(only);
  const stats = SHIP_CLASSES[cls];

  document.title = 'AHOY · Ship dock';
  document.body.innerHTML = '';
  document.body.style.cssText = 'margin:0;background:#0f2530;overflow:hidden;font:13px system-ui,sans-serif;color:#f2e5c9';
  const info = document.createElement('div');
  info.style.cssText = 'position:absolute;left:12px;top:10px;background:#10232bcc;padding:8px 12px;border-radius:6px;white-space:pre;line-height:1.45;pointer-events:none';
  document.body.append(info);

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.NeutralToneMapping;
  document.body.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#9cc3d6');
  scene.add(new THREE.HemisphereLight('#dcefff', '#2b4a55', 1.6));
  const sun = new THREE.DirectionalLight('#fff3dc', 2.4);
  sun.position.set(60, 120, 40);
  scene.add(sun);

  // Ships in a row along X, bows toward +Z, spaced by the class beam plus yard overhang.
  const gap = stats.beam * 2.6 + 6;
  const ships: { vis: ShipVisual; design: ShipDesignId }[] = [];
  const row = designs.length;
  designs.forEach((design, i) => {
    for (let c = 0; c < copies; c++) {
      const vis = ShipVisual.forClass(cls, { kind: 'faction', faction: 'tide_reavers' }, design);
      vis.root.position.set((i - (row - 1) / 2) * gap, 0, c * stats.length * 1.4);
      vis.setSail(sail, true);
      scene.add(vis.root);
      ships.push({ vis, design });
      if (c === 0) {
        // Hitbox ellipse (gold) at the waterline and a bow arrow.
        const pts = Array.from({ length: 65 }, (_, k) => { const a = (k / 64) * Math.PI * 2; return new THREE.Vector3(Math.sin(a) * stats.beam / 2, 0.05, Math.cos(a) * stats.length / 2); });
        const ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#ffd24a', depthTest: false }));
        ring.renderOrder = 10;
        vis.root.add(ring);
        const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0.1, stats.length / 2 + 1), stats.length * 0.25, '#ff4a2a');
        vis.root.add(arrow);
      }
    }
  });

  // Waterline plane, semi-transparent so the submerged hull reads.
  const water = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#1d6f8a', transparent: true, opacity: 0.55, roughness: 0.4, depthWrite: false }));
  scene.add(water);

  const span = Math.max(row * gap, stats.length * 2);
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 5000);
  const target = new THREE.Vector3(0, stats.length * 0.18, (copies - 1) * stats.length * 0.7);
  if (view === 'side') camera.position.set(-span * 1.05, stats.length * 0.12, target.z + 0.01);
  else if (view === 'top') camera.position.set(0.01, span * 1.25, target.z + 0.01);
  else camera.position.set(span * 0.55, span * 0.45, -span * 0.75);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(target);
  controls.update();
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

  let frames = 0, fpsT = performance.now(), fps = 0;
  const timer = new THREE.Timer();
  const w = window as unknown as { __shipCheck?: { ready: boolean; fps: number; drawCalls: number; triangles: number; ships: ShipCheck[] } };
  w.__shipCheck = { ready: false, fps: 0, drawCalls: 0, triangles: 0, ships: [] };
  (window as unknown as { __shipVisuals: ShipVisual[] }).__shipVisuals = ships.map((s) => s.vis);
  void Promise.all(designs.map((d) => loadShipModel(d))).then(() => setTimeout(() => {
    w.__shipCheck!.ships = ships.filter((_, i) => i % copies === 0).map(({ vis, design }) => measure(vis, design));
    w.__shipCheck!.ready = true;
  }, 300));

  renderer.setAnimationLoop(() => {
    timer.update();
    const dt = Math.min(0.05, timer.getDelta()), t = timer.getElapsed();
    for (const { vis } of ships) { vis.animate(t, dt, 0, 0, 0); if (tatter) vis.setSailTatter(tatter); }
    renderer.render(scene, camera);
    frames++;
    const now = performance.now();
    if (now - fpsT > 1000) {
      fps = (frames * 1000) / (now - fpsT); frames = 0; fpsT = now;
      w.__shipCheck!.fps = fps;
      w.__shipCheck!.drawCalls = renderer.info.render.calls;
      w.__shipCheck!.triangles = renderer.info.render.triangles;
      info.textContent = `${stats.displayName}: hitbox ${stats.length} × ${stats.beam} m (gold ellipse) · bow → red arrow\n` +
        designs.map((d) => `${SHIP_DESIGNS[d].name}${ships.find((s) => s.design === d)?.vis.hasModel ? '' : ' (procedural fallback)'}`).join(' · ') +
        `\n${ships.length} ships · ${fps.toFixed(0)} fps · ${renderer.info.render.calls} draw calls · ${(renderer.info.render.triangles / 1000).toFixed(0)}k tris`;
    }
  });
}

/** Bounds of a ship's visible meshes in its root space (with the body at rest). */
function measure(vis: ShipVisual, design: ShipDesignId): ShipCheck {
  vis.body.position.set(0, 0, 0); vis.body.rotation.set(0, 0, 0);
  vis.root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(vis.root.matrixWorld).invert();
  const all = new THREE.Box3(), hull = new THREE.Box3();
  const v = new THREE.Vector3();
  const L = vis.length, B = vis.beam;
  let inside = 0, sampled = 0;
  const deckY = vis.damageHost.deckAt(0) + 0.2; // includes the crew lift onto a model's deck
  vis.body.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.visible || !isShown(o, vis.body)) return;
    const pos = o.geometry.getAttribute('position');
    const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    const step = Math.max(1, Math.floor(pos.count / 4000));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      all.expandByPoint(v);
      if (v.y < deckY) {
        hull.expandByPoint(v);
        sampled++;
        if ((v.z * v.z) / ((L / 2) ** 2) + (v.x * v.x) / ((B / 2) ** 2) <= 1.0001) inside++;
      }
    }
  });
  const r = (b: THREE.Vector3): [number, number, number] => [b.x, b.y, b.z].map((n) => Math.round(n * 100) / 100) as [number, number, number];
  return { design, hasModel: vis.hasModel, min: r(all.min), max: r(all.max), hullMin: r(hull.min), hullMax: r(hull.max), insideHitbox: sampled ? inside / sampled : 0 };
}

function isShown(o: THREE.Object3D, stop: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p && p !== stop; p = p.parent) if (!p.visible) return false;
  return true;
}
