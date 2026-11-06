/** Measures the lowest skinned vertex of the coat-skirt bones (and of the whole figure) per pose, in figure-root space.
 *  Feet stand at y = 0 = deck, so a negative skirt minimum means the coat dips through the deck.
 *  Run: npx tsx scripts/measure-skirt.ts [pose…]   (default poses: repair work board cannons) */
import * as T from 'three';
import { createCharacter, type Pose } from '../packages/client/src/world/characters/index';
import { REFERENCE_CAST } from '../packages/client/src/world/characters/reference-cast';
import { encodeAppearance } from '../packages/shared/src/characters';
import { B } from '../packages/client/src/world/characters/rig';

const poses = (process.argv.slice(2).length ? process.argv.slice(2) : ['repair', 'work', 'board', 'cannons']) as Pose[];
const SKIRT = new Set([B.skL, B.skR]);

function minY(root: T.Object3D): { skirt: number; body: number } {
  root.updateMatrixWorld(true);
  let skirt = Infinity, body = Infinity;
  const v = new T.Vector3();
  root.traverse(o => {
    if (!(o instanceof T.SkinnedMesh)) return;
    o.skeleton.update();
    const pos = o.geometry.getAttribute('position'), idx = o.geometry.getAttribute('skinIndex'), wt = o.geometry.getAttribute('skinWeight');
    for (let i = 0; i < pos.count; i++) {
      o.getVertexPosition(i, v); v.applyMatrix4(o.matrixWorld);
      body = Math.min(body, v.y);
      let onSkirt = false;
      for (let k = 0; k < 4; k++) if (wt.getComponent(i, k) > 0.5 && SKIRT.has(idx.getComponent(i, k))) onSkirt = true;
      if (onSkirt) skirt = Math.min(skirt, v.y);
    }
  });
  return { skirt, body };
}

const subjects: { label: string; opts: Parameters<typeof createCharacter>[0] }[] = [
  ...REFERENCE_CAST.map(c => ({ label: c.id, opts: { look: 0, role: c.role, owner: c.owner, quality: 'high' as const, referenceId: c.id } as any })),
  { label: 'custom-longcoat-captain', opts: { look: encodeAppearance({ skin: 2, hair: 1, hat: 0, beard: 2, coat: 0, accent: 0, eyepatch: 0, build: 2 }), role: 'captain', owner: 'tide_reavers', quality: 'high' } },
];
let worst = 0;
for (const pose of poses) {
  console.log(`\n== ${pose} (min skirt y / min body y, metres; deck = 0)`);
  for (const s of subjects) {
    const c = createCharacter(s.opts);
    c.setPose(pose);
    // Sample several animation phases; keep the worst.
    let wSkirt = Infinity, wBody = Infinity;
    for (let f = 0; f < 120; f++) { c.update(1 / 20, f / 20); if (f % 10 === 9) { const m = minY(c.root); wSkirt = Math.min(wSkirt, m.skirt); wBody = Math.min(wBody, m.body); } }
    if (Number.isFinite(wSkirt)) worst = Math.min(worst, wSkirt);
    const flag = Number.isFinite(wSkirt) && wSkirt < -0.01 ? '  <-- through deck' : '';
    console.log(`${s.label.padEnd(26)} skirt ${Number.isFinite(wSkirt) ? wSkirt.toFixed(3) : '  n/a'}   body ${wBody.toFixed(3)}${flag}`);
    c.dispose();
  }
}
console.log(`\nWORST skirt dip: ${(worst * 100).toFixed(1)} cm`);
process.exit(worst < -0.01 ? 1 : 0);
