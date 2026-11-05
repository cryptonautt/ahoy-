// Reference-inspired production blockout. Smooth geometry + vertex-painted materials,
// not a photogrammetric reconstruction. Uses the game's existing 19-bone animation rig.
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { B, Y, LEN } from './rig';
import { referenceDims, referenceSpec, type ReferenceId } from './reference-cast';
import type { Quality } from '../../state/store';

class Sculpt {
  parts: T.BufferGeometry[] = [];
  bone: number = B.hips;
  color = '#ffffff';
  constructor(readonly seg: number) {}
  paint(c: string, bone = this.bone) { this.color = c; this.bone = bone; return this; }
  add(g: T.BufferGeometry, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
    const mat = new T.Matrix4().compose(new T.Vector3(x,y,z), new T.Quaternion().setFromEuler(new T.Euler(rx,ry,rz)), new T.Vector3(sx,sy,sz));
    g.applyMatrix4(mat);
    const count = g.getAttribute('position').count;
    const colors = new Float32Array(count * 3), indices = new Uint16Array(count * 4), weights = new Float32Array(count * 4);
    const c = new T.Color(this.color), p = g.getAttribute('position');
    for (let i=0;i<count;i++) {
      // Small deterministic color variation: worn cloth / leather, no external textures.
      const n = 0.96 + Math.sin(p.getX(i)*183 + p.getY(i)*117 + p.getZ(i)*139)*0.04;
      colors.set([c.r*n,c.g*n,c.b*n],i*3); indices[i*4]=this.bone; weights[i*4]=1;
    }
    g.setAttribute('color',new T.BufferAttribute(colors,3));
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

const gold='#b9914d', darkGold='#7e5b2d', leather='#4b3023', boot='#382b25', linen='#ded0b7', steel='#a7afb2', rope='#aa8654';

export function buildReferenceBody(id: ReferenceId, quality: Quality): T.BufferGeometry {
  const c=referenceSpec(id), d=referenceDims(id), k=c.kind;
  const s=new Sculpt(quality==='high'?16:quality==='medium'?12:8);
  const detail=quality!=='low';
  const is=(...types:string[])=>types.includes(k);
  const long=is('captain','gunner','merchant','quartermaster');
  const ragged=is('raider','survivor','saboteur');
  const sleeveless=is('raider','saboteur');
  const rolled=is('shipwright','fisher','guide','quartermaster');
  const pants=is('survivor')?'#48463d':is('merchant')?'#4c3627':is('saboteur')?'#2c2b2e':is('guide')?'#30323d':is('fisher')?'#5a4636':is('raider')?'#4a4847':'#393536';
  // Rounded limbs, shaped boots, straps, soles, separate fingers.
  for(const side of [-1,1]) {
    const x=side*d.hw, th=side>0?B.thL:B.thR, sh=side>0?B.shL:B.shR, ft=side>0?B.ftL:B.ftR;
    s.paint(pants,th).ell(x,.76,0,d.leg*1.25,.27,d.leg*1.3);
    s.paint(pants,sh).ell(x,.47,0,d.leg*1.12,.16,d.leg*1.15);
    if(is('guide')&&detail) {
      // Pin-striped trousers: thin spindles hugging thigh and knee.
      for(let j=0;j<8;j++){const t=j*Math.PI/4+.2;
        s.paint('#8d8b86',th).add(new T.SphereGeometry(1,4,4),x+Math.sin(t)*d.leg*1.22,.76,Math.cos(t)*d.leg*1.27,.006,.24,.006);
        s.paint('#8d8b86',sh).add(new T.SphereGeometry(1,4,4),x+Math.sin(t)*d.leg*1.09,.50,Math.cos(t)*d.leg*1.12,.006,.11,.006);}
    }
    if(is('fisher','survivor')) {
      if(is('fisher'))s.paint('#5b3d2a',sh).cyl(x,.25,0,d.leg*.98,d.leg*.85,.3);
      else s.paint(c.skin,sh).cyl(x,.25,0,.060,.048,.3);
      s.paint(linen,sh).cyl(x,.40,0,.095,.093,.06);
    } else {
      s.paint(boot,sh).cyl(x,.28,0,d.leg*.97,d.leg*.82,.35);
      if(is('captain','quartermaster'))s.paint('#6a4a33',sh).cyl(x,.455,0,d.leg*1.42,d.leg*1.12,.13);
      else s.paint(leather,sh).cyl(x,.44,0,d.leg*1.17,d.leg*1.13,.10);
      if(!is('captain','quartermaster'))s.paint(gold,sh).ring(x,.485,0,d.leg*1.16,.007,1,1,Math.PI/2);
      for(let j=0;j<3;j++) {
        s.paint(leather,sh).cyl(x,.19+j*.074,0,d.leg*.98,d.leg*.98,.027);
        s.paint(gold,sh).box(x+.04,.19+j*.074,.083,.028,.023,.012);
      }
    }
    s.paint(is('survivor')?c.skin:is('fisher')?'#5b3d2a':boot,ft).ell(x,.095,.055,d.leg*1.06,.085,.17);
    s.paint('#211c19',ft).ell(x,.035,.055,d.leg*1.1,.025,.177);
    if(is('survivor')) for(let j=0;j<3;j++)s.paint(leather,ft).box(x,.14,.02+j*.05,.16,.019,.025);
    if(detail) for(let j=0;j<4;j++)s.paint(rope,ft).line([[x-.05,.16-j*.007,.03+j*.022],[x+.05,.16-j*.007,.05+j*.022]],.005);
  }
  s.paint(pants,B.hips).ell(0,.93,0,d.ww*1.07,.16,d.wd);
  // Fitted torso and open shirt front.
  s.paint(c.coat,B.spine).cyl(0,1.15,0,d.tw*.94,d.ww,.33,1,d.td/d.tw);
  s.paint(c.coat,B.chest).ell(0,1.40,0,d.tw,.19,d.td);
  s.paint(c.coat,B.spine).ell(0,1.28,0,d.tw*.92,.07,d.td*.98);
  if(is('raider')) {
    // Open vest over a bare chest and belly.
    s.paint(c.skin,B.chest).ell(0,1.38,.055,d.tw*.75,.18,d.td*.8);
    s.paint(c.skin,B.spine).ell(0,1.16,.035,d.ww*.62,.15,d.wd*.8);
  }
  else {
    s.paint(is('saboteur')?'#2c2b2e':linen,B.chest).panel([[-.075,1.59,d.td*.65],[.075,1.59,d.td*.65],[.075,1.28,d.td+.009],[-.075,1.28,d.td+.009]]);
    for(const side of [-1,1])s.paint(is('merchant')?gold:c.coat,B.chest).panel([[side*.09,1.58,d.td*.64],[side*.18,1.49,d.td],[side*.07,1.30,d.td+.02],[side*.06,1.48,d.td+.04]]);
  }
  // Long split coat skirts, each following its corresponding thigh. Hem height / flare per sheet.
  if(long || ragged) {
    const bottom=is('captain')?.30:is('gunner','merchant')?.30:is('quartermaster')?.33:is('saboteur')?.30:is('survivor')?.40:.65;
    const flare=is('captain')?.21:is('gunner')?.17:long?.15:is('saboteur')?.14:.13;
    const open=is('captain','merchant')?.36:is('saboteur')?.5:.26;
    const tatter=ragged?(is('saboteur')?.12:.09):0;
    for(const side of [-1,1]) {
      s.bone=side>0?B.skL:B.skR;
      const n=quality==='low'?5:quality==='medium'?8:10;
      for(let j=0;j<n;j++) {
        const a0=side*(open+j*(Math.PI-open)/n),a1=side*(open+(j+1)*(Math.PI-open)/n);
        const rtop=d.ww+0.025, rbot=d.ww+flare;
        // Front edge hangs a little shorter; ragged hems alternate.
        const y0=bottom+(ragged?(j%2)*tatter:0)+(j===0&&long?.03:0),y1=bottom+(ragged?((j+1)%2)*tatter:0);
        const p0=[Math.sin(a0)*rtop,1.02,Math.cos(a0)*(d.wd+.025)];
        const p1=[Math.sin(a1)*rtop,1.02,Math.cos(a1)*(d.wd+.025)];
        const p2=[Math.sin(a1)*rbot,y1,Math.cos(a1)*(d.wd+flare*.8)];
        const p3=[Math.sin(a0)*rbot,y0,Math.cos(a0)*(d.wd+flare*.8)];
        s.paint(j%3===0?new T.Color(c.coat).multiplyScalar(.88).getStyle():c.coat).panel([p0,p1,p2,p3]);
        if(long) s.paint(is('quartermaster','gunner')?darkGold:gold).line([p3,p2],.009);
        if(long && j===0) s.paint(gold).line([p0,p3],.008);
        else if(detail && j===n-1 && long) s.paint(gold).line([p0,p3],.006);
      }
      if(is('captain','merchant')) {
        // Compass stars on the lower front corners.
        const a=side*(open+.22), y=bottom+.12, t=(1.02-y)/(1.02-bottom), r=d.ww+.025+(flare-.025)*t+.012, rz=d.wd+.025+(flare*.8-.025)*t+.012;
        s.paint(gold).star(Math.sin(a)*r,y,Math.cos(a)*rz,.055,a,-.2);
      }
    }
    if(is('captain')) {
      // Big compass star on the back of the coat skirt.
      const y=bottom+.20, t=(1.02-y)/(1.02-bottom), rz=d.wd+.025+(flare*.8-.025)*t+.014;
      s.paint(gold,B.skR).star(0,y,-rz,.085,Math.PI,.2);
    }
  }
  if(is('quartermaster')) {
    // Layered brown under-skirt showing in the open front of the dress coat.
    for(const side of [-1,1]) for(let j=0;j<3;j++) {
      const a0=side*j*.26,a1=side*(j+1)*.26,rt=d.ww+.015,rb=d.ww+.11,y=.42+(j%2)*.03;
      s.paint(j%2?'#6e4c35':'#5e3f2c',side>0?B.skL:B.skR).panel([[Math.sin(a0)*rt,1.0,Math.cos(a0)*(d.wd+.015)],[Math.sin(a1)*rt,1.0,Math.cos(a1)*(d.wd+.015)],[Math.sin(a1)*rb,y,Math.cos(a1)*(d.wd+.09)],[Math.sin(a0)*rb,y,Math.cos(a0)*(d.wd+.09)]]);
    }
  }
  if(is('survivor')) {
    // Ragged green-brown layers: a shorter over-tunic and a hooded-poncho mantle, all with torn hems.
    const cols=['#5a5a41','#6b5a40','#4d4f3a','#5f4c36'];
    for(const side of [-1,1]) { const n=detail?7:4;
      for(let j=0;j<n;j++){const a0=side*(.1+j*(Math.PI-.1)/n),a1=side*(.1+(j+1)*(Math.PI-.1)/n),rt=d.ww+.04,rb=d.ww+.12,y=.66+((j+1)%2)*.07;
        s.paint(cols[j%4],side>0?B.skL:B.skR).panel([[Math.sin(a0)*rt,1.06,Math.cos(a0)*(d.wd+.04)],[Math.sin(a1)*rt,1.06,Math.cos(a1)*(d.wd+.04)],[Math.sin((a0+a1)/2)*rb,y-.05,Math.cos((a0+a1)/2)*(d.wd+.11)],[Math.sin(a0)*rb,y,Math.cos(a0)*(d.wd+.11)]]);}}
    const nm=detail?12:7;
    for(let j=0;j<nm;j++){const a0=j*Math.PI*2/nm,a1=(j+1)*Math.PI*2/nm,r0=.10,r1=d.sh+.07,y1=1.20+(j%3)*.06;
      s.paint(cols[(j+1)%4],B.chest).panel([[Math.sin(a0)*r0,1.66,Math.cos(a0)*r0*.9],[Math.sin(a1)*r0,1.66,Math.cos(a1)*r0*.9],[Math.sin(a1)*r1,y1+.05,Math.cos(a1)*(d.td+.09)],[Math.sin((a0+a1)/2)*r1,y1-.04,Math.cos((a0+a1)/2)*(d.td+.1)],[Math.sin(a0)*r1,y1,Math.cos(a0)*(d.td+.09)]]);}
  }
  if(is('raider')) {
    // Torn red rag strips hanging from the sash.
    const strips=detail?7:4;
    for(let j=0;j<strips;j++){const a=-1.9+j*3.8/(strips-1),x=Math.sin(a)*(d.ww+.04),z=Math.cos(a)*(d.wd+.05),len=.22+(j%3)*.09,bone=x>0?B.skL:B.skR;
      s.paint(j%2?c.accent:'#7a2a29',bone).panel([[x-.025*Math.cos(a),1.0,z+.025*Math.sin(a)],[x+.025*Math.cos(a),1.0,z-.025*Math.sin(a)],[x*1.15+.01,1.0-len,z*1.15],[x*1.15-.02,1.0-len+.04,z*1.15]]);}
  }
  if(is('fisher')) {
    // Net bag of fish at the hip.
    s.paint(rope,B.hips).ell(-d.ww-.09,.80,.10,.11,.13,.07);
    for(let j=0;j<3;j++)s.paint('#9fb0b4',B.hips).ell(-d.ww-.13+j*.04,.93,.12,.018,.07,.012);
    if(detail)for(let j=0;j<4;j++)s.paint('#7d6340',B.hips).ring(-d.ww-.09,.73+j*.05,.10,.105-Math.abs(j-1.5)*.012,.004,1,.65,Math.PI/2);
  }
  // Belt, buckle, layered sash, diagonal baldric.
  s.paint(c.accent,B.hips).cyl(0,1.01,0,d.ww+.025,d.ww+.03,.10,1,(d.wd+.025)/(d.ww+.025));
  s.paint(leather,B.hips).cyl(0,.965,0,d.ww+.04,d.ww+.04,.055,1,(d.wd+.035)/(d.ww+.04));
  s.paint(gold,B.hips).ring(0,.965,d.wd+.047,.042,.009,1.35,.7);
  const sashEnd=is('captain')?.44:.52;
  if(!is('merchant','quartermaster','saboteur'))s.paint(c.accent,B.skR).panel([[-.08,1.0,d.wd+.05],[-.18,1.0,d.wd+.055],[-.23,sashEnd,d.wd+.115],[-.10,sashEnd+.05,d.wd+.13]]);
  if(is('captain')) {
    s.paint(c.accent,B.hips).ell(-.12,1.0,d.wd+.06,.06,.045,.03);
    if(detail)for(let j=0;j<7;j++){const t=j/6,x=-.23+t*.13,y=sashEnd+t*.05,z=d.wd+.115+t*.015;s.paint('#7d2a2c',B.skR).line([[x,y,z],[x-.004,y-.05,z+.004]],.004);}
  }
  s.paint(leather,B.chest).line([[-d.tw*.8,1.54,d.td*.7],[0,1.37,d.td+.03],[d.tw*.7,1.23,d.td+.02]],.026);
  s.paint(gold,B.chest).ring(0,1.37,d.td+.055,.03,.006,1,1.25);
  for(const side of [-1,1]) {
    const x=side*d.sh,ua=side>0?B.uaL:B.uaR,fa=side>0?B.faL:B.faR,hand=side>0?B.hdL:B.hdR;
    const elbow=Y.shoulder-LEN.upperArm,wrist=elbow-LEN.foreArm;
    const sleeve=sleeveless?c.skin:rolled?linen:c.coat;
    s.paint(sleeve,B.chest).ell(side*(d.sh-.04),1.51,0,d.arm*1.4,.075,d.arm*1.15);
    s.paint(sleeve,ua).ell(x,1.38,0,d.arm*1.2,.19,d.arm*1.18);
    s.paint(rolled||sleeveless?c.skin:c.coat,fa).ell(x,elbow,0,d.arm,.065,d.arm);
    s.paint(rolled||sleeveless?c.skin:c.coat,fa).ell(x,1.075,0,d.arm,.16,d.arm*.95);
    if(rolled)s.paint(linen,fa).cyl(x,elbow-.025,0,d.arm*1.28,d.arm*1.28,.065);
    if(is('captain','merchant','quartermaster')) {
      // Turned-back cuffs.
      s.paint(is('captain')?linen:is('merchant')?gold:c.coat,fa).cyl(x,wrist+.075,0,d.arm*1.5,d.arm*1.22,.10);
      s.paint(gold,fa).ring(x,wrist+.125,0,d.arm*1.5,.006,1,1,Math.PI/2);
    } else if(is('gunner')) {
      // Brass bracers.
      s.paint('#a37c3c',fa).cyl(x,wrist+.09,0,d.arm*1.18,d.arm*1.05,.16);
      for(const dy of [.03,.15])s.paint(darkGold,fa).ring(x,wrist+dy,0,d.arm*1.13,.008,1,1,Math.PI/2);
    } else if(is('saboteur')) {
      // Cloth arm wraps up the forearm.
      for(let j=0;j<5;j++)s.paint(j%2?'#8b8574':'#6f6a5d',fa).cyl(x,wrist+.03+j*.045,0,d.arm*(1.02+j*.02),d.arm*(1.0+j*.02),.042,1,1,.12*(j%2?1:-1));
    } else {
      s.paint(leather,fa).cyl(x,wrist+.07,0,d.arm*.95,d.arm,.10);
      s.paint(gold,fa).ring(x,wrist+.11,0,d.arm*.97,.006,1,1,Math.PI/2);
    }
    s.paint(sleeveless?leather:is('captain','gunner','saboteur')?'#4e3424':c.skin,hand).ell(x,wrist-.05,.01,.055,.075,.037);
    if(detail)for(let f=0;f<4;f++)s.paint(c.skin,hand).ell(x+(f-1.5)*.024,wrist-.115,.015,.012,.047,.018);
    else s.paint(c.skin,hand).ell(x,wrist-.11,.015,.05,.05,.02);
    s.paint(c.skin,hand).ell(x-side*.058,wrist-.06,.035,.021,.038,.02);
    if(long && detail)for(let j=0;j<4;j++)s.paint(gold,B.chest).ell(side*.115,1.28+j*.065,d.td+.028,.009,.009,.005);
  }
  // Smaller, shaped head with whites, irises, lids, nose and lips. Female heads: narrower jaw, small cheeks, lash line.
  const F=c.female;
  s.paint(c.skin,B.chest).cyl(0,1.63,0,F?.052:.062,F?.064:.075,.14);
  const H=B.head;
  s.paint(c.skin,H).ell(0,1.83,0,F?.127:.139,F?.198:.203,F?.118:.123);
  if(F) s.paint(c.skin,H).ell(0,1.74,.03,.08,.08,.075);
  else s.paint(c.skin,H).ell(0,1.72,.035,.122,.09,.09);
  for(const side of [-1,1]) {
    s.paint(c.skin,H).ell(side*(F?.127:.14),1.82,0,.026,.044,.023);
    s.paint('#eee4d4',H).ell(side*.052,1.855,F?.108:.112,F?.027:.029,F?.013:.012,.010);
    s.paint(is('captain','fisher')?'#705139':'#374346',H).ell(side*.052,1.854,F?.122:.126,.013,.014,.004);
    s.paint('#15191a',H).ell(side*.052,1.854,F?.126:.130,.006,.009,.003);
    if(detail)s.paint('#fff5df',H).ell(side*.047,1.86,F?.128:.132,.003,.003,.002);
    if(F) {
      // Lash line and a thin, arched brow.
      s.paint('#1d1412',H).line([[side*.026,1.862,.118],[side*.052,1.871,.124],[side*.08,1.864,.112],[side*.088,1.868,.106]],.0042);
      s.paint(c.hair,H).line([[side*.026,1.894,.117],[side*.055,1.907,.119],[side*.088,1.897,.104]],.0045);
    } else {
      s.paint(c.hair,H).line([[side*.025,1.888,.115],[side*.055,1.898,.121],[side*.088,1.888,.107]],.007);
      s.paint(c.skin,H).ell(side*.07,1.795,.101,.047,.03,.021);
    }
    if(!is('gunner','shipwright'))s.paint(gold,H).ring(side*(F?.138:.151),1.775,.009,.022,.004,1,1.2);
  }
  s.paint(c.skin,H).ell(0,1.812,F?.121:.127,F?.014:.019,F?.04:.045,F?.022:.025);
  s.paint(c.skin,H).ell(0,1.787,F?.134:.142,F?.019:.027,F?.012:.017,F?.02:.025);
  if(F) {
    s.paint('#a4524a',H).line([[-.027,1.752,.116],[0,1.756,.124],[.027,1.752,.116]],.0055);
    s.paint('#94463f',H).ell(0,1.741,.113,.019,.0075,.008);
  } else s.paint('#805141',H).line([[-.034,1.748,.113],[0,1.751,.126],[.034,1.748,.113]],.006);
  // Hair built from curved locks, keeping all faces unobscured.
  if(is('captain')) {
    // Long wavy hair to the shoulder blades, centre part, low braid tied with a red ribbon.
    s.paint(c.hair,H).ell(0,1.99,-.035,.136,.075,.115);
    // Solid back mass so the locks read as one head of hair.
    s.paint(new T.Color(c.hair).multiplyScalar(.85).getStyle(),H).ell(0,1.72,-.115,.158,.21,.095);
    const n=detail?18:9;
    for(let j=0;j<n;j++) {
      const a=1.05+j*(Math.PI*2-2.1)/(n-1),sx=Math.sin(a),cz=Math.cos(a);
      const back=Math.max(0,-cz), end=1.47-back*.13+(j%3)*.03, w=(j%2?1:-1)*.018;
      const x=sx*.14,z=cz*.125;
      s.paint(j%4===1?new T.Color(c.hair).multiplyScalar(1.25).getStyle():c.hair,H).line([
        [x*.6,2.01,z*.6],[x*1.08,1.94,z*1.1],[x*1.18+w*sx,1.84,z*1.18],[x*1.3-w*sx,1.73,z*1.22-.02*back],
        [x*1.42+w*sx,1.62,z*1.3-.05*back],[x*1.45-w*sx,end,z*1.34-.08*back]],detail?.028:.034);
    }
    // Centre-parted fringe sweeping to the sides.
    for(const side of [-1,1])for(let j=0;j<(detail?3:2);j++)s.paint(c.hair,H).line([[side*.012,2.015,.07],[side*(.06+j*.02),1.99,.112],[side*(.115+j*.012),1.92,.10],[side*(.135+j*.008),1.84,.06]],.016);
    const nb=detail?9:5;
    for(let j=0;j<nb;j++){const t=j/(nb-1);s.paint(c.hair,H).ell(Math.sin(j*2.1)*.012,1.70-t*.46,-.225-Math.sin(t*1.4)*.035,.036-t*.012,.044,.032);}
    s.paint(c.accent,H).ring(0,1.50,-.245,.032,.009,1,1,Math.PI/2+.2);
    for(const side of [-1,1])s.paint(c.accent,H).ell(side*.036,1.51,-.265,.034,.018,.012);
    for(const side of [-1,1])s.paint(c.accent,H).line([[side*.008,1.50,-.268],[side*.03,1.38,-.275]],.007);
  } else if(!is('gunner')) {
    s.paint(c.hair,H).ell(0,1.977,-.012,.143,.072,.128);
    const n=detail?14:8;
    for(let j=0;j<n;j++) {
      const a=1.16+j*(Math.PI*2-2.32)/(n-1),x=Math.sin(a)*.14,z=Math.cos(a)*.125;
      const end=is('survivor','raider','saboteur')?1.54:1.76;
      s.paint(c.hair,H).line([[x*.65,2.005,z*.65],[x*1.1,1.92,z*1.12],[x*1.05,1.83,z*1.2],[x*1.14,end+(j%3)*.035,z*1.15-.035]],.016);
    }
    if(is('fisher')) {
      for(let j=0;j<8;j++)s.paint(c.hair,H).ell(Math.sin(j*2)*.025,1.85-j*.052,-.15-j*.012,.043-j*.002,.038,.036);
      s.paint(c.accent,H).ring(0,1.72,-.19,.045,.008,1,1,Math.PI/2);
    }
    // Swept fringe, above the eyes.
    for(let j=0;j<5;j++)s.paint(c.hair,H).line([[-.09+j*.023,2.005,.045],[-.12+j*.029,1.97,.115],[-.105+j*.015,1.916,.125]],.015);
  }
  if(is('gunner','survivor','merchant','shipwright','guide','raider')) {
    const full=is('gunner','survivor','merchant','shipwright');
    for(const side of [-1,1])s.paint(c.hair,H).line([[side*.008,1.77,.143],[side*.048,1.76,.136],[side*.09,1.775,.10]],.011);
    for(let j=0;j<(full?9:3);j++) {
      const x=(j-(full?4:1))*(full?.024:.02);
      s.paint(c.hair,H).line([[x,1.73,.10],[x*.9,1.67,.10],[x*.65,full?1.57+Math.abs(x)*.65:1.68,.07]],full?.018:.01);
    }
  }
  // Signature headwear.
  if(is('raider')) {
    s.paint(c.accent,H).cyl(0,1.953,0,.146,.146,.045,1,.90);
    s.paint(c.accent,H).panel([[.10,1.94,-.11],[.14,1.91,-.12],[.32,1.85,-.30],[.34,1.89,-.31]]);
  }
  if(is('fisher','survivor')) {
    s.paint(is('fisher')?'#b49456':'#5a5040',H).cyl(0,2.012,-.01,.30,.32,.025,1,.87);
    s.paint(is('fisher')?'#b49456':'#5a5040',H).cyl(0,2.07,-.01,.125,.17,.13,1,.90);
    s.paint(c.accent,H).cyl(0,2.035,-.01,.173,.173,.035,1,.90);
    if(detail)for(let j=0;j<28;j++) {const a=j*Math.PI/14;s.paint(rope,H).line([[Math.sin(a)*.17,2.03,Math.cos(a)*.15-.01],[Math.sin(a)*.30,2.029,Math.cos(a)*.26-.01]],.004);}
  }
  if(is('saboteur')) {
    // Deep open-faced hood with a back peak, plus a short tattered mantle over the shoulders.
    s.paint(c.coat,H).shell(0,1.875,-.02,.178,.235,.168,Math.PI/2+.78,Math.PI*2-1.56,0,Math.PI*.72);
    s.paint(new T.Color(c.coat).multiplyScalar(.7).getStyle(),H).shell(0,1.875,-.02,.17,.227,.16,Math.PI/2+.78,Math.PI*2-1.56,0,Math.PI*.72);
    s.paint(c.coat,H).panel([[-.07,2.07,-.10],[.07,2.07,-.10],[0,2.0,-.25]]);
    const nm=detail?12:7;
    for(let j=0;j<nm;j++){const a0=.55+j*(Math.PI*2-1.1)/nm,a1=.55+(j+1)*(Math.PI*2-1.1)/nm,r0=.10,r1=d.sh+.035,y1=1.44+(j%2)*.04;
      s.paint(j%2?c.coat:new T.Color(c.coat).multiplyScalar(.85).getStyle(),B.chest).panel([[Math.sin(a0)*r0,1.66,Math.cos(a0)*r0*.9],[Math.sin(a1)*r0,1.66,Math.cos(a1)*r0*.9],[Math.sin(a1)*r1,y1+.04,Math.cos(a1)*(d.td+.07)],[Math.sin(a0)*r1,y1,Math.cos(a0)*(d.td+.07)]]);}
    // Cloak back from the shoulders to the waist; the skirts carry it on to the calf.
    s.paint(c.coat,B.chest).panel([[-d.sh-.02,1.52,-d.td-.03],[d.sh+.02,1.52,-d.td-.03],[d.ww+.06,1.02,-d.wd-.06],[-d.ww-.06,1.02,-d.wd-.06]]);
    if(detail)s.paint('#b7c4d6',B.skR).line([[-.02,.78,-d.wd-.15],[.03,.70,-d.wd-.16],[-.01,.66,-d.wd-.165],[.04,.56,-d.wd-.18]],.007);
  }
  if(is('quartermaster')) {
    for(let j=0;j<14;j++) {const a=j*2.4;s.paint(c.hair,H).ell(Math.cos(a)*.12,1.98+Math.sin(j)*.065,-.10+Math.sin(a)*.09,.065,.063,.06);}
    s.paint(gold,H).line([[-.14,1.94,.01],[-.10,2.015,.07],[0,2.045,.08],[.10,2.015,.07],[.14,1.94,.01]],.017);
    for(const side of [-1,1])s.paint(gold,H).ring(side*.058,1.855,.139,.039,.004,1,.9);
    s.paint(gold,H).line([[-.02,1.86,.14],[.02,1.86,.14]],.004);
  }
  if(is('shipwright'))for(const side of [-1,1]) {
    s.paint(leather,H).ell(side*.067,1.98,.10,.058,.041,.025);
    s.paint(gold,H).ring(side*.067,1.98,.128,.038,.008,1,.8);
    s.paint('#4d8491',H).ell(side*.067,1.98,.13,.029,.025,.006);
  }
  // Pouches with flap and buckle.
  for(const side of [-1,1]) {
    const x=side*(d.ww+.055);
    s.paint(leather,B.hips).box(x,.91,.045,.12,.17,.12);
    s.paint('#70503a',B.hips).box(x,.98,.112,.127,.055,.018);
    s.paint(gold,B.hips).ring(x,.955,.128,.018,.005,1,1.2);
  }
  // Reference-specific equipment and silhouettes.
  if(is('merchant')) {
    // Gold waistcoat under the open coat, with buttons, and an anchor medallion on a chain.
    s.paint('#c69a3e',B.chest).panel([[-.12,1.52,d.td+.012],[.12,1.52,d.td+.012],[.115,1.30,d.td+.018],[-.115,1.30,d.td+.018]]);
    s.paint('#c69a3e',B.spine).panel([[-.12,1.31,d.td+.016],[.12,1.31,d.td+.016],[.13,1.02,d.wd+.04],[0,.97,d.wd+.045],[-.13,1.02,d.wd+.04]]);
    if(detail)for(let j=0;j<4;j++)s.paint(darkGold,B.spine).ell(0,1.27-j*.07,d.td+.025,.01,.01,.006);
    s.paint(gold,B.chest).line([[-.10,1.53,d.td+.01],[-.05,1.38,d.td+.04],[0,1.30,d.td+.05],[.05,1.38,d.td+.04],[.10,1.53,d.td+.01]],.006);
    s.paint(gold,B.chest).ell(0,1.27,d.td+.055,.048,.048,.01);
    s.paint(darkGold,B.chest).ring(0,1.27,d.td+.066,.04,.005);
    s.paint(darkGold,B.chest).line([[0,1.30,d.td+.068],[0,1.24,d.td+.068]],.005);
  }
  if(is('gunner','shipwright','guide')) {
    // Neckerchief knotted at the throat with a hanging point.
    const nc=is('guide')?'#d6a83c':'#a3302c';
    s.paint(nc,B.chest).ring(0,1.585,.0,.085,.022,1,.9,Math.PI/2);
    s.paint(nc,B.chest).ell(0,1.555,d.td*.75,.035,.03,.03);
    s.paint(nc,B.chest).panel([[-.05,1.55,d.td*.8],[.05,1.55,d.td*.8],[.01,1.42,d.td+.02]]);
  }
  if(is('gunner')) {
    // Bushy grey beard and moustache.
    s.paint(c.hair,B.head).ell(0,1.70,.07,.105,.12,.075);
    for(const side of [-1,1])s.paint(c.hair,B.head).ell(side*.04,1.77,.13,.045,.016,.02);
  }
  if(is('gunner','merchant'))for(const side of [-1,1]) {
    s.paint(is('gunner')?'#9b7638':gold,B.chest).ell(side*d.sh,1.54,0,.145,.075,.15);
    if(is('gunner'))s.paint('#7b5a2a',B.chest).ell(side*(d.sh+.04),1.49,0,.13,.05,.14);
    s.paint(gold,B.chest).ring(side*d.sh,1.55,0,.13,.009,1,1,Math.PI/2);
    if(is('merchant'))for(let j=0;j<7;j++)s.paint(gold,B.uaL+(side<0?3:0)).line([[side*(d.sh+.09),1.53,-.09+j*.03],[side*(d.sh+.11),1.43,-.09+j*.03]],.007);
  }
  if(is('shipwright')) {
    s.paint('#69492f',B.spine).box(0,1.15,d.td+.025,d.tw*1.25,.30,.035);
    s.paint('#69492f',B.hips).panel([[-d.ww*.9,1.03,d.wd+.07],[d.ww*.9,1.03,d.wd+.07],[d.ww,.52,d.wd+.09],[-d.ww,.52,d.wd+.09]]);
    for(let j=0;j<5;j++) {
      const x=(j-2)*.075;
      s.paint('#9a6c3f',B.hips).cyl(x,.85,d.wd+.12,.011,.011,.23);
      s.paint(steel,B.hips).box(x,.98,d.wd+.12,.06,.035,.035);
      s.paint(leather,B.hips).box(x,.87,d.wd+.145,.026,.04,.015);
    }
  }
  if(is('survivor','fisher')) {
    // Draped net behind shoulders; intersecting strands and buoy floats.
    const w=d.tw+.09;
    for(let j=0;j<7;j++) {
      const x=-w+j*w/3;
      s.paint(rope,B.chest).line([[x,1.52,-d.td-.03],[x*.85,1.3,-d.td-.10],[x*.75,1.1,-d.td-.13]],.006);
      s.paint(rope,B.chest).line([[-w,1.5-j*.06,-d.td-.06],[0,1.48-j*.06,-d.td-.14],[w,1.5-j*.06,-d.td-.06]],.006);
    }
    for(const side of [-1,1])s.paint('#a97b46',B.chest).ell(side*w,1.29,-d.td-.06,.04,.06,.04);
    for(let j=0;j<3;j++)s.paint(rope,B.hips).ring(d.ww+.09,.94-j*.015,.13,.09,.008,1,1.5);
  }
  if(is('captain','quartermaster','merchant')) {
    // Navigational emblem on back and rolled charts.
    s.paint(gold,B.chest).ring(0,1.40,-d.td-.012,.07,.005);
    for(let j=0;j<4;j++){const a=j*Math.PI/4;s.paint(gold,B.chest).line([[-Math.sin(a)*.10,1.40-Math.cos(a)*.10,-d.td-.02],[Math.sin(a)*.10,1.40+Math.cos(a)*.10,-d.td-.02]],.004);}
    for(let j=0;j<3;j++)s.paint(linen,B.hips).cyl(d.ww+.05+j*.022,1.065,.04,.013,.013,.17);
  }
  if(is('saboteur','gunner'))for(let j=0;j<3;j++) {
    s.paint('#343e49',B.hips).ell(d.ww+.04,.94-j*.09,.12,.039,.045,.039);
    s.paint(gold,B.hips).ring(d.ww+.04,.94-j*.09,.12,.039,.005,1,1,Math.PI/2);
    s.paint(gold,B.hips).cyl(d.ww+.04,.99-j*.09,.12,.012,.012,.018);
  }
  if(is('raider','saboteur','captain','gunner')) {
    const x=d.ww+.13;
    s.paint(leather,B.hips).line([[x,1.05,.01],[x+.09,.55,-.13]],.025);
    s.paint(gold,B.hips).line([[x-.05,1.05,.01],[x+.07,1.05,.01]],.014);
    s.paint(boot,B.hips).line([[x,1.05,.01],[x-.02,1.17,.04]],.018);
  }
  if(is('quartermaster')) {
    s.paint(gold,B.hips).ring(-d.ww-.09,.89,.09,.035,.006);
    for(let j=0;j<3;j++)s.paint(gold,B.hips).line([[-d.ww-.11+j*.022,.88,.09],[-d.ww-.11+j*.022,.77,.09],[-d.ww-.09+j*.022,.77,.09]],.005);
    s.paint(darkGold,B.hips).cyl(d.ww+.12,.78,.04,.06,.06,.14);
    s.paint('#f4b650',B.hips).cyl(d.ww+.12,.78,.04,.043,.043,.105);
    for(let j=0;j<4;j++){const a=j*Math.PI/2;s.paint(gold,B.hips).line([[d.ww+.12+Math.sin(a)*.055,.71,.04+Math.cos(a)*.055],[d.ww+.12+Math.sin(a)*.055,.85,.04+Math.cos(a)*.055]],.005);}
  }
  if(is('guide')) {
    s.paint(darkGold,B.hips).cyl(-d.ww-.08,.85,.08,.038,.05,.15);
    s.paint(gold,B.hips).ring(-d.ww-.08,.86,.08,.048,.005,1,1,Math.PI/2);
  }
  const geo=s.finish();geo.name=id;return geo;
}
