// Shared sculpting kit for the reference-cast bodies (reference-body / -head / -hands / -hair).
// Smooth geometry + vertex-painted materials, not a photogrammetric reconstruction. Uses the game's 19-bone rig:
// every vertex is rigidly weighted to the bone given to paint() (see rig.ts).
// SHARED FILE: the region modules depend on this API; change it only additively.
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { B } from './rig';
import { referenceDims, referenceSpec, type ReferenceId, type ReferenceSpec } from './reference-cast';
import type { Quality } from '../../state/store';
import { CHARACTER_SURFACES, type CharacterSurface } from './materials';

/** Cloth surface triple with the tidy grain (still decoded as cloth: grain >= 0.05; see GRAIN_TIDY in surface-detail.ts). */
const TIDY_CLOTH = [CHARACTER_SURFACES.cloth[0], CHARACTER_SURFACES.cloth[1], 0.0575] as const;

export class Sculpt {
  parts: T.BufferGeometry[] = [];
  bone: number = B.hips;
  color = '#ffffff';
  /** Explicit surface for the current paint (overrides the color lookup in `surfaces`). */
  surface: CharacterSurface | undefined = undefined;
  surfaces = new Map<string, CharacterSurface>();
  /** Tailored cloth (fine wool, linen shirts): painted with a slightly higher grain so the shader leaves out the random sewn
   *  patches, salt streaks and stains (surface-detail.ts reads it back as `tidy`). Everything else stays on the plain cloth look. */
  tidy = false;
  /** Region currently being sculpted ('body' | 'head' | 'hands' | 'hair' | 'headwear'); tallied per triangle for the
   *  per-region budgets (scripts/character-stats.ts, reference-budget.test.ts). */
  region = 'body';
  readonly regionTris = new Map<string, number>();
  constructor(readonly seg: number) {}
  /** Set color, bone and (optionally) shading surface for the following parts. Without `surface`, the color is looked
   *  up in `surfaces` and unknown colors shade as cloth. */
  paint(c: string, bone = this.bone, surface?: CharacterSurface) { this.color = c; this.bone = bone; this.surface = surface; return this; }
  add(g: T.BufferGeometry, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
    const mat = new T.Matrix4().compose(new T.Vector3(x,y,z), new T.Quaternion().setFromEuler(new T.Euler(rx,ry,rz)), new T.Vector3(sx,sy,sz));
    g.applyMatrix4(mat);
    const count = g.getAttribute('position').count;
    this.regionTris.set(this.region, (this.regionTris.get(this.region) ?? 0) + (g.index ? g.index.count : count) / 3);
    const colors = new Float32Array(count * 3), indices = new Uint16Array(count * 4), weights = new Float32Array(count * 4);
    const surfaces = new Float32Array(count * 3);
    const sname = this.surface ?? this.surfaces.get(this.color) ?? 'cloth';
    const surface = this.tidy && sname === 'cloth' ? TIDY_CLOTH : CHARACTER_SURFACES[sname];
    const c = new T.Color(this.color), p = g.getAttribute('position');
    for (let i=0;i<count;i++) {
      // Small deterministic color variation: worn cloth / leather, no external textures.
      const n = 0.96 + Math.sin(p.getX(i)*183 + p.getY(i)*117 + p.getZ(i)*139)*0.04;
      colors.set([c.r*n,c.g*n,c.b*n],i*3); indices[i*4]=this.bone; weights[i*4]=1;
      surfaces.set(surface, i*3);
    }
    g.setAttribute('color',new T.BufferAttribute(colors,3));
    g.setAttribute('characterSurface',new T.BufferAttribute(surfaces,3));
    g.setAttribute('skinIndex',new T.BufferAttribute(indices,4)); g.setAttribute('skinWeight',new T.BufferAttribute(weights,4));
    g.deleteAttribute('uv');
    if (!g.index) { this.parts.push(g); } else { const ni=g.toNonIndexed();g.dispose();this.parts.push(ni); }
    return this;
  }
  /** Low LOD: fewer segments everywhere and tubes/rings collapse to a handful of facets. */
  get low() { return this.seg<=8; }
  ell(x:number,y:number,z:number,sx:number,sy:number,sz:number) { return this.add(new T.SphereGeometry(1,this.low?7:this.seg,this.low?5:Math.max(6,this.seg/2)),x,y,z,sx,sy,sz); }
  box(x:number,y:number,z:number,w:number,h:number,d:number,rx=0,ry=0,rz=0) { return this.add(new T.BoxGeometry(w,h,d),x,y,z,1,1,1,rx,ry,rz); }
  cyl(x:number,y:number,z:number,top:number,bot:number,h:number,sx=1,sz=1,rx=0,ry=0,rz=0) { return this.add(new T.CylinderGeometry(top,bot,h,this.low?7:this.seg,1,this.low&&Math.max(top,bot)<.05),x,y,z,sx,1,sz,rx,ry,rz); }
  ring(x:number,y:number,z:number,r:number,tube:number,sx=1,sy=1,rx=0,ry=0) { return this.add(new T.TorusGeometry(r,tube,this.low?3:6,this.low?7:this.seg),x,y,z,sx,sy,1,rx,ry); }
  line(points:number[][],r:number) { const curve=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p as [number,number,number])));return this.add(new T.TubeGeometry(curve,this.low?Math.max(2,points.length):Math.max(4,points.length*(this.seg>12?3:2)),r,this.low?3:5,false),0,0,0); }
  panel(points:number[][]) { const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(points.flat(),3));const idx:number[]=[];for(let i=1;i<points.length-1;i++)idx.push(0,i,i+1);g.setIndex(idx);g.computeVertexNormals();return this.add(g,0,0,0); }
  /** Partial ellipsoid shell (SphereGeometry phi/theta ranges); phi=PI/2 faces +Z. */
  shell(x:number,y:number,z:number,sx:number,sy:number,sz:number,phi0:number,phiLen:number,th0:number,thLen:number) { return this.add(new T.SphereGeometry(1,this.low?9:this.seg+4,this.low?5:Math.max(6,this.seg/2),phi0,phiLen,th0,thLen),x,y,z,sx,sy,sz); }
  /** Flat 4-point compass star (XY plane, facing +Z before rotation). */
  star(x:number,y:number,z:number,r:number,ry=0,rx=0) { const pts:number[][]=[[0,0,0]];for(let i=0;i<=8;i++){const a=i*Math.PI/4,rr=i%2?r*.3:r;pts.push([Math.sin(a)*rr,Math.cos(a)*rr,0]);}
    const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pts.flat(),3));const idx:number[]=[];for(let i=1;i<pts.length-1;i++)idx.push(0,i,i+1);g.setIndex(idx);g.computeVertexNormals();return this.add(g,x,y,z,1,1,1,rx,ry,0); }
  finish() { const g=mergeGeometries(this.parts)!;this.parts.forEach(p=>p.dispose());g.computeBoundingSphere();return g; }
}

/** Shared palette. Surfaces for these are registered in makeRefCtx. */
export const gold='#b9914d', darkGold='#7e5b2d', leather='#4b3023', boot='#382b25', linen='#ded0b7', steel='#a7afb2', rope='#aa8654';

/** Everything a region builder needs about the character being sculpted. */
export interface RefCtx {
  id: ReferenceId;
  quality: Quality;
  s: Sculpt;
  c: ReferenceSpec;
  d: ReturnType<typeof referenceDims>;
  /** Sheet kind ('captain', 'raider', ...). */
  k: string;
  /** medium/high: fine detail on. */
  detail: boolean;
  is: (...types: string[]) => boolean;
  /** Female head/face variant. */
  F: boolean;
  long: boolean; ragged: boolean; sleeveless: boolean; rolled: boolean;
}

export function makeRefCtx(id: ReferenceId, quality: Quality): RefCtx {
  const c=referenceSpec(id), d=referenceDims(id), k=c.kind;
  const s=new Sculpt(quality==='high'?16:quality==='medium'?12:8);
  s.surfaces = new Map<string, CharacterSurface>([
    [c.skin, 'skin'], [c.hair, 'hair'], [gold, 'metal'], [darkGold, 'metal'], [steel, 'metal'],
    [leather, 'leather'], [boot, 'leather'], ['#211c19', 'leather'], ['#6a4a33', 'leather'], ['#5b3d2a', 'leather'],
  ]);
  const is=(...types:string[])=>types.includes(k);
  return {
    id, quality, s, c, d, k, detail: quality!=='low', is, F: c.female,
    long: is('captain','gunner','merchant','quartermaster'),
    ragged: is('raider','survivor','saboteur'),
    sleeveless: is('raider','saboteur'),
    rolled: is('shipwright','fisher','guide','quartermaster'),
  };
}

/**
 * FROZEN head envelope (root space, meters, facing +Z). reference-hair.ts places hair locks, beards and hats against
 * these numbers, so reference-head.ts may sculpt detail inside the skull but must keep the outer skull ellipsoid,
 * the eye/brow/ear/mouth heights and the eye spacing. Change them only together with the hair/headwear.
 */
export const HEAD = {
  /** Skull ellipsoid centre (x = 0, z = 0) and radii; female heads use the F variants. */
  cy: 1.83,
  rx: { m: .139, f: .127 }, ry: { m: .203, f: .198 }, rz: { m: .123, f: .118 },
  /** Top of the skull ≈ cy + ry. */
  top: { m: 2.033, f: 2.028 },
  eyeY: 1.855, eyeX: .052,
  browY: 1.89,
  earY: 1.82, earX: { m: .14, f: .127 },
  noseY: 1.80, mouthY: 1.75,
  /** Neck: B.chest-weighted cylinder centred at neckY. */
  neckY: 1.63,
  /** Jaw/chin mass (ellipsoid centre y/z and radii). Beards, moustaches and stubble sit on its front surface, so keep
   *  the jaw/chin front within ~8 mm of this. */
  jaw: { m: { cy: 1.72, cz: .035, rx: .122, ry: .09, rz: .09 }, f: { cy: 1.74, cz: .03, rx: .08, ry: .08, rz: .075 } },
} as const;
