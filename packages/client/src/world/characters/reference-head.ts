// Head and face: neck, skull, jaw, ears, eyes, lids/lashes, brows, nose, mouth, earrings.
// Region module of the reference-cast body (see reference-body.ts, which calls it). Shared kit + frozen head envelope: sculpt.ts.
// The skull, jaw, brow ridge, sockets, cheekbones, nose, lips and chin are ONE displaced mesh (head-mesh.ts) inside the
// frozen HEAD envelope; eyes and ears are small separate parts (head-parts.ts); lips, brows and age lines are thin
// patches laid on that same surface so their colour edges stay crisp.
import * as T from 'three';
import { B } from './rig';
import { gold, HEAD, type RefCtx } from './sculpt';
import { HeadSurface, headMesh, surfacePatch, tube, type FaceShape } from './head-mesh';
import { buildEar, buildEye, buildEyeLow, type EyeLook } from './head-parts';

type Face = Omit<FaceShape, 'F' | 'lod' | 'eye'> & {
  eye: Partial<FaceShape['eye']>;
  lid: { openU: number; openL: number; tilt: number };
  iris: string;
  /** Brow: inner/outer height, arch, inner/outer half width, thickness. */
  brow2: { yIn: number; yOut: number; arch: number; wIn: number; wOut: number; thick: number };
};

const M_EYE = { rx: .025, ry: .0165, rz: .018, sink: .002 };
const F_EYE = { rx: .0245, ry: .0178, rz: .018, sink: .0015 };
const M_BROW = { yIn: 1.884, yOut: 1.885, arch: .005, wIn: .0058, wOut: .0028, thick: .0024 };
const F_BROW = { yIn: 1.887, yOut: 1.889, arch: .0095, wIn: .0036, wOut: .0012, thick: .0014 };

/** Per-sheet identity (kind → face). Ages: the gunner, merchant and shipwright are old; the saltborn is weathered. */
const FACES: Record<string, Face> = {
  captain: { age: 0, brow: .0035, cheekbone: .006, hollow: .0012, roundCheek: 0, chin: .005, jawAngle: 0, jawCut: .005, taper: .007,
    nose: { proj: .029, bridge: .0062, tip: .0105, ala: .0055, alaX: .0145, hump: 0, ball: .003, tipY: 1.799 },
    lips: { w: .025, upper: .003, lower: .0045, smile: .0012 }, eye: {}, lid: { openU: .44, openL: .36, tilt: .07 }, iris: '#6b5634', brow2: F_BROW },
  // The video captain: about fifty, gaunt and weathered. Deep-set eyes under a strong brow ridge, hollow cheeks, a long
  // straight nose with a slight bridge bump, thin set mouth, a firm jaw and chin; full age lines (crow's feet, nasolabial,
  // forehead, under-eye). Grey-streaked goatee and moustache live in reference-hair.ts.
  'sea-captain': { age: .8, brow: .0088, cheekbone: .0085, hollow: .0058, roundCheek: 0, chin: .0055, jawAngle: .006, jawCut: .008, taper: .005,
    nose: { proj: .037, bridge: .0088, tip: .0125, ala: .0072, alaX: .0165, hump: .004, ball: .0035, tipY: 1.795 },
    lips: { w: .027, upper: .0022, lower: .0034, smile: -.0012 }, eye: { ry: .0148, sink: .0032 }, lid: { openU: .34, openL: .28, tilt: -.01 }, iris: '#2f2018',
    brow2: { yIn: 1.881, yOut: 1.885, arch: .004, wIn: .0056, wOut: .003, thick: .0026 } },
  raider: { age: .25, brow: .0065, cheekbone: .0075, hollow: .004, roundCheek: 0, chin: .006, jawAngle: .004, jawCut: .007, taper: .003,
    nose: { proj: .033, bridge: .007, tip: .011, ala: .006, alaX: .0165, hump: .003, ball: .003, tipY: 1.797 },
    lips: { w: .028, upper: .0025, lower: .0035, smile: .0035 }, eye: {}, lid: { openU: .42, openL: .32, tilt: .05 }, iris: '#3b2a20',
    brow2: { ...M_BROW, yOut: 1.887, arch: .006 } },
  gunner: { age: 1, brow: .011, cheekbone: .006, hollow: .001, roundCheek: .004, chin: .007, jawAngle: .005, jawCut: .007, taper: .003,
    nose: { proj: .033, bridge: .0088, tip: .014, ala: .008, alaX: .019, hump: .001, ball: .005, tipY: 1.795 },
    lips: { w: .029, upper: .002, lower: .0035, smile: -.0015 }, eye: { ry: .015, sink: .0028 }, lid: { openU: .32, openL: .3, tilt: -.02 }, iris: '#4e5a5c',
    brow2: { yIn: 1.878, yOut: 1.884, arch: .004, wIn: .0072, wOut: .0042, thick: .0036 } },
  survivor: { age: .8, brow: .008, cheekbone: .008, hollow: .005, roundCheek: 0, chin: .006, jawAngle: .003, jawCut: .007, taper: .003,
    nose: { proj: .036, bridge: .0075, tip: .011, ala: .006, alaX: .016, hump: .004, ball: .003, tipY: 1.794 },
    lips: { w: .027, upper: .0018, lower: .003, smile: -.001 }, eye: { ry: .0155, sink: .0026 }, lid: { openU: .36, openL: .3, tilt: -.01 }, iris: '#56676b',
    brow2: { ...M_BROW, yOut: 1.881, wIn: .0062, wOut: .0034, thick: .003 } },
  saboteur: { age: .1, brow: .004, cheekbone: .007, hollow: .002, roundCheek: 0, chin: .005, jawAngle: 0, jawCut: .005, taper: .007,
    nose: { proj: .028, bridge: .006, tip: .0095, ala: .005, alaX: .0135, hump: .001, ball: .0025, tipY: 1.80 },
    lips: { w: .024, upper: .0028, lower: .004, smile: 0 }, eye: { ry: .0165 }, lid: { openU: .44, openL: .32, tilt: .11 }, iris: '#4d5d74',
    brow2: { ...F_BROW, yIn: 1.884, yOut: 1.892, arch: .007 } },
  merchant: { age: .85, brow: .008, cheekbone: .005, hollow: 0, roundCheek: .006, chin: .006, jawAngle: .003, jawCut: .007, taper: .003,
    nose: { proj: .034, bridge: .008, tip: .0135, ala: .0075, alaX: .018, hump: 0, ball: .006, tipY: 1.796 },
    lips: { w: .029, upper: .0022, lower: .0038, smile: .004 }, eye: { ry: .0155 }, lid: { openU: .34, openL: .26, tilt: .02 }, iris: '#5a6f7c',
    brow2: { yIn: 1.885, yOut: 1.881, arch: .007, wIn: .0066, wOut: .0036, thick: .0032 } },
  quartermaster: { age: .2, brow: .004, cheekbone: .006, hollow: 0, roundCheek: .004, chin: .005, jawAngle: 0, jawCut: .005, taper: .007,
    nose: { proj: .026, bridge: .0075, tip: .012, ala: .0075, alaX: .0175, hump: 0, ball: .004, tipY: 1.798 },
    lips: { w: .026, upper: .0038, lower: .0055, smile: .0015 }, eye: { ry: .018 }, lid: { openU: .44, openL: .37, tilt: .06 }, iris: '#3e2a1e',
    brow2: { ...F_BROW, wIn: .004, thick: .0016 } },
  shipwright: { age: .85, brow: .0105, cheekbone: .006, hollow: 0, roundCheek: .005, chin: .007, jawAngle: .005, jawCut: .007, taper: .003,
    nose: { proj: .033, bridge: .0085, tip: .0135, ala: .008, alaX: .0185, hump: 0, ball: .005, tipY: 1.795 },
    lips: { w: .029, upper: .002, lower: .0035, smile: .002 }, eye: { ry: .0155 }, lid: { openU: .36, openL: .3, tilt: 0 }, iris: '#4f6066',
    brow2: { yIn: 1.882, yOut: 1.882, arch: .005, wIn: .007, wOut: .004, thick: .0034 } },
  fisher: { age: .1, brow: .0035, cheekbone: .0055, hollow: 0, roundCheek: .003, chin: .0045, jawAngle: 0, jawCut: .005, taper: .007,
    nose: { proj: .027, bridge: .0065, tip: .0105, ala: .0055, alaX: .0145, hump: 0, ball: .0035, tipY: 1.80 },
    lips: { w: .025, upper: .003, lower: .0045, smile: .002 }, eye: {}, lid: { openU: .44, openL: .36, tilt: .06 }, iris: '#705139', brow2: F_BROW },
  guide: { age: .35, brow: .007, cheekbone: .007, hollow: .002, roundCheek: 0, chin: .006, jawAngle: .004, jawCut: .007, taper: .003,
    nose: { proj: .034, bridge: .0075, tip: .012, ala: .0065, alaX: .017, hump: .002, ball: .004, tipY: 1.797 },
    lips: { w: .028, upper: .0025, lower: .0038, smile: .0025 }, eye: { ry: .016 }, lid: { openU: .4, openL: .3, tilt: .03 }, iris: '#4a3424',
    brow2: { ...M_BROW, arch: .007 } },
};

const mix = (a: string, b: string, t: number, k = 1) => '#' + new T.Color(a).lerp(new T.Color(b), t).multiplyScalar(k).getHexString();

/** Face shape for a sheet kind (exported for head-envelope.test.ts). */
export function faceShapeFor(kind: string, F: boolean, lod: 0 | 1 | 2): FaceShape {
  const face=FACES[kind]??FACES.guide;
  return {...face,F,lod,eye:{...(F?F_EYE:M_EYE),...face.eye}};
}

export function buildHead(r: RefCtx): void {
  const {s,c,is,quality}=r;
  const F=c.female, H=B.head, lod=quality==='high'?2:quality==='medium'?1:0, hi=lod===2;
  const fk=c.faceKind??r.k;
  const face=FACES[fk]??FACES.guide;
  const shape=faceShapeFor(fk,F,lod);
  const surf=new HeadSurface(shape);
  const skin=c.skin;
  // Neck (chest-weighted, the skinning pass blends it into the head) with an Adam's apple on the men.
  s.paint(skin,B.chest,'skin').cyl(0,1.63,0,F?.052:.062,F?.064:.075,.14);
  if(!F&&lod>0)s.paint(skin,B.chest,'skin').add(new T.SphereGeometry(1,6,4),0,1.62,.064,.0105,.017,.0085);
  // Skull + face: one displaced mesh.
  s.paint(skin,H,'skin').add(headMesh(surf),0,0,0);
  // Eyes.
  const eye: EyeLook={...face.lid,iris:face.iris,white:face.age>.5?'#dcd1bf':'#e6ddce',lash:mix(c.hair,'#120d0b',F?.75:.45),
    lashR:F?.0013:.0009,flick:F,skin};
  for(const side of [-1,1]) { if(lod===0) buildEyeLow(s,surf,side,eye,F); else buildEye(s,surf,side,eye,lod); }
  // Brows: thick tapered patches on the brow ridge (old: bushier, lower outer end).
  const b=face.brow2;
  for(const side of [-1,1]) {
    if(lod===0) {
      s.paint(c.hair,H,'hair').line([0,.5,1].map(t=>{const x=side*(.017+.077*t),y=b.yIn+(b.yOut-b.yIn)*t+b.arch*Math.sin(Math.PI*t**.85),p=surf.at(x,y);return [x,y,p.z+.002];}),F?.0042:.0065);
      continue;
    }
    const cen=(t:number):[number,number]=>[side*(.017+.077*t),b.yIn+(b.yOut-b.yIn)*t+b.arch*Math.sin(Math.PI*t**.85)];
    s.paint(c.hair,H,'hair').add(surfacePatch(surf,hi?12:8,hi?3:2,(t,v)=>{
      const [x,y]=cen(t),[x1,y1]=cen(Math.min(1,t+.02)),[x0,y0]=cen(Math.max(0,t-.02)),tx=x1-x0,ty=y1-y0,l=Math.hypot(tx,ty);
      const hw=(b.wIn+(b.wOut-b.wIn)*t)*(.45+.55*Math.min(1,t/.12)**.5);
      return [x-ty/l*(2*v-1)*hw,y+tx/l*(2*v-1)*hw];
    },(t,v)=>.0006+b.thick*Math.sin(Math.PI*v)**.7*(1-.5*t)),0,0,0);
  }
  // Mouth: upper and lower lip patches (cupid's bow, fuller lower lip) and the dark line between them.
  const L=face.lips, mw=L.w, lipU=mix(skin,F?'#a03a3c':'#7c3d35',F?.62:.34,.92), lipL=mix(skin,F?'#b24c4c':'#8a4a40',F?.55:.28), line=mix(skin,'#2a1512',.62);
  const ym=(x:number)=>HEAD.mouthY+L.smile*(x/mw)**2;
  const env=(x:number)=>Math.max(0,1-(x/mw)**2);
  if(lod>0) {
    const uh=(F?.0095:.0082)*(1+L.upper*60), lh=(F?.0118:.0102)*(1+L.lower*40);
    s.paint(lipU,H,'skin').add(surfacePatch(surf,hi?14:10,hi?3:2,(t,v)=>{
      const x=mw*(2*t-1)*.99,X=Math.abs(x),bow=1+.28*Math.exp(-(((X-.0075)/.0045) ** 2))-.18*Math.exp(-((x/.0028) ** 2));
      return [x,ym(x)+v*uh*env(x)**.55*bow];
    },(t,v)=>{const x=mw*(2*t-1);return .0007+(F?.0016:.0011)*env(x)**.5*Math.sin(Math.PI*v**.7);}),0,0,0);
    s.paint(lipL,H,'skin').add(surfacePatch(surf,hi?14:10,hi?3:2,(t,v)=>{
      const x=mw*(2*t-1)*.99;
      return [x,ym(x)-v*lh*env(x)**.5];
    },(t,v)=>{const x=mw*(2*t-1);return .0008+(F?.0024:.0017)*env(x)**.5*Math.sin(Math.PI*v**.8);}),0,0,0);
    const lp=[-1,-.7,-.35,0,.35,.7,1].map(u=>{const x=u*mw*1.03,p=surf.at(x,ym(x));p.addScaledVector(surf.normalAt(x,ym(x)),.0012);return p.toArray();});
    s.paint(line,H,'skin').add(tube(lp,F?.001:.0011,hi?12:8,3),0,0,0);
    // Nostrils: dark ovals tucked under the tip, either side of the columella.
    const n=face.nose;
    for(const side of [-1,1]) {
      const x=side*n.tip*.6,y=1.7852,p=surf.at(x,y);
      s.paint(mix(skin,'#1d0f0c',.6),H,'skin').add(new T.SphereGeometry(1,6,4),x,y,p.z-.0022,.0045,.0021,.0058,-.3,side*.25,0);
    }
  } else {
    // Low: a nose tip ball and wings, a mouth line and a lower lip so the face reads at distance.
    const n=face.nose,tp=surf.at(0,n.tipY);
    s.paint(skin,H,'skin').ell(0,n.tipY-.004,tp.z-.006,n.tip*1.25,.011,.012);
    s.paint(line,H,'skin').line([-1,0,1].map(u=>{const x=u*mw*.9,p=surf.at(x,ym(x));return [x,ym(x),p.z+.004-.0015*Math.abs(u)];}),.0024);
    if(F)s.paint(lipL,H,'skin').ell(0,HEAD.mouthY-.0075,surf.at(0,HEAD.mouthY-.0075).z-.002,mw*.62,.0058,.005);
  }
  // Age lines (crow's feet, nasolabial line, forehead lines, under-eye line) and the gunner's forehead scar.
  if(face.age>.5&&lod>0) {
    const wr=mix(skin,'#4a2a20',.32);
    const stroke=(pts:[number,number][],hw:number,ns=6)=>s.paint(wr,H,'skin').add(surfacePatch(surf,ns,1,(t,v)=>{
      const f=t*(pts.length-1),i=Math.min(pts.length-2,Math.floor(f)),u=f-i,[x0,y0]=pts[i],[x1,y1]=pts[i+1],l=Math.hypot(x1-x0,y1-y0);
      const w=hw*Math.sin(Math.PI*Math.min(1,Math.max(.08,t)))**.5;
      return [x0+(x1-x0)*u-(y1-y0)/l*(2*v-1)*w,y0+(y1-y0)*u+(x1-x0)/l*(2*v-1)*w];
    },()=>.00045),0,0,0);
    for(const side of [-1,1]) {
      const ox=side*(HEAD.eyeX+.029),oy=HEAD.eyeY+.001;
      for(const a of hi?[.42,.05,-.38]:[.3,-.3])stroke([[ox,oy],[ox+side*.016*Math.cos(a),oy+.016*Math.sin(a)]],.0007,hi?4:3);
      stroke([[side*.027,1.789],[side*(.036+mw*.2),1.765],[side*(.041+mw*.25),1.743]],.0009,hi?6:4);
      if(hi)stroke([[side*.036,HEAD.eyeY-.0175],[side*.054,HEAD.eyeY-.0205],[side*.071,HEAD.eyeY-.016]],.0006,4);
    }
    for(const y of hi?[1.93,1.947,1.962]:[1.935,1.955])stroke([[-.052,y-.003],[-.02,y+.001],[.02,y+.001],[.052,y-.003]],.00075,hi?8:5);
  }
  if((is('gunner')||c.scar)&&lod>0) {
    const sc=mix(skin,'#e8b0a4',.4);
    s.paint(sc,H,'skin').add(surfacePatch(surf,5,1,(t,v)=>[.034+.022*t+(2*v-1)*.0016,1.975-.07*t],()=>.0007),0,0,0);
  }
  if (fk==='sea-captain'&&lod>0) {
    // Grey-black stubble over the cheeks and jaw (a slightly cooler, darker skin tone laid on the surface) and the
    // sinews of the neck running from behind the ears to the collarbones.
    // Soft edges: nested patches, each a little darker and smaller than the one under it, so the shadow fades out
    // instead of ending on a hard outline.
    for(const [k,sc,z] of [[.07,1,.0004],[.13,.78,.0005],[.2,.56,.0006]] as const) {
      const stub=mix(skin,'#58504a',k);
      for(const side of [-1,1]) s.paint(stub,H,'skin').add(surfacePatch(surf,hi?14:8,2,(t,v)=>{
        const a=t*Math.PI*2, rr=v*sc*(.95+.1*Math.cos(3*a));
        return [side*(.064+.03*rr*Math.cos(a)),1.735+.034*rr*Math.sin(a)];
      },()=>z),0,0,0);
    }
    for(const side of [-1,1]) {
      const pts=[[side*.058,1.70,-.035],[side*.052,1.64,.0],[side*.034,1.585,.058],[side*.014,1.552,.082]];
      s.paint(skin,B.chest,'skin').add(tube(pts,.0072,hi?8:5,4),0,0,0);
    }
  }
  // Ears, with gold hoops for everyone but the gunner and the shipwright.
  for(const side of [-1,1]) {
    const lobe=buildEar(s,side,F,lod,{skin,shade:mix(skin,'#3a1d16',.35)});
    if(!is('gunner','shipwright')&&fk!=='sea-captain'&&(!c.outfit||c.outfit.earring))s.paint(gold,H).add(new T.TorusGeometry(.02,.0036,lod===0?3:hi?4:3,lod===0?7:hi?12:10),lobe.x+side*.002,lobe.y-.019,lobe.z+.004,1,1.2,1,0,side*.9);
  }
}
