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
  ell(x:number,y:number,z:number,sx:number,sy:number,sz:number) { return this.add(new T.SphereGeometry(1,this.seg,Math.max(6,this.seg/2)),x,y,z,sx,sy,sz); }
  box(x:number,y:number,z:number,w:number,h:number,d:number,rx=0,ry=0,rz=0) { return this.add(new T.BoxGeometry(w,h,d),x,y,z,1,1,1,rx,ry,rz); }
  cyl(x:number,y:number,z:number,top:number,bot:number,h:number,sx=1,sz=1,rx=0,ry=0,rz=0) { return this.add(new T.CylinderGeometry(top,bot,h,this.seg),x,y,z,sx,1,sz,rx,ry,rz); }
  ring(x:number,y:number,z:number,r:number,tube:number,sx=1,sy=1,rx=0,ry=0) { return this.add(new T.TorusGeometry(r,tube,6,this.seg),x,y,z,sx,sy,1,rx,ry); }
  line(points:number[][],r:number) { const curve=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p as [number,number,number])));return this.add(new T.TubeGeometry(curve,Math.max(4,points.length*3),r,5,false),0,0,0); }
  panel(points:number[][]) { const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(points.flat(),3));const idx:number[]=[];for(let i=1;i<points.length-1;i++)idx.push(0,i,i+1);g.setIndex(idx);g.computeVertexNormals();return this.add(g,0,0,0); }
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
  const rolled=is('shipwright','fisher','guide','quartermaster','survivor');
  const pants=is('survivor')?'#48463d':'#393536';
  // Rounded limbs, shaped boots, straps, soles, separate fingers.
  for(const side of [-1,1]) {
    const x=side*d.hw, th=side>0?B.thL:B.thR, sh=side>0?B.shL:B.shR, ft=side>0?B.ftL:B.ftR;
    s.paint(pants,th).ell(x,.76,0,d.leg*1.25,.27,d.leg*1.3);
    s.paint(pants,sh).ell(x,.47,0,d.leg*1.12,.16,d.leg*1.15);
    if(is('fisher','survivor')) {
      s.paint(c.skin,sh).cyl(x,.25,0,.060,.048,.3);
      s.paint(linen,sh).cyl(x,.40,0,.095,.093,.06);
    } else {
      s.paint(boot,sh).cyl(x,.28,0,d.leg*.97,d.leg*.82,.35);
      s.paint(leather,sh).cyl(x,.44,0,d.leg*1.17,d.leg*1.13,.10);
      s.paint(gold,sh).ring(x,.485,0,d.leg*1.16,.007,1,1,Math.PI/2);
      for(let j=0;j<3;j++) {
        s.paint(leather,sh).cyl(x,.19+j*.074,0,d.leg*.98,d.leg*.98,.027);
        s.paint(gold,sh).box(x+.04,.19+j*.074,.083,.028,.023,.012);
      }
    }
    s.paint(is('survivor')?c.skin:boot,ft).ell(x,.095,.055,d.leg*1.06,.085,.17);
    s.paint('#211c19',ft).ell(x,.035,.055,d.leg*1.1,.025,.177);
    if(is('survivor')) for(let j=0;j<3;j++)s.paint(leather,ft).box(x,.14,.02+j*.05,.16,.019,.025);
    if(detail) for(let j=0;j<4;j++)s.paint(rope,ft).line([[x-.05,.16-j*.007,.03+j*.022],[x+.05,.16-j*.007,.05+j*.022]],.005);
  }
  s.paint(pants,B.hips).ell(0,.93,0,d.ww*1.07,.16,d.wd);
  // Fitted torso and open shirt front.
  s.paint(c.coat,B.spine).cyl(0,1.15,0,d.tw*.94,d.ww,.33,1,d.td/d.tw);
  s.paint(c.coat,B.chest).ell(0,1.40,0,d.tw,.19,d.td);
  s.paint(c.coat,B.spine).ell(0,1.28,0,d.tw*.92,.07,d.td*.98);
  if(is('raider'))s.paint(c.skin,B.chest).ell(0,1.38,.055,d.tw*.75,.18,d.td*.8);
  else {
    s.paint(linen,B.chest).panel([[-.075,1.59,d.td*.65],[.075,1.59,d.td*.65],[.075,1.28,d.td+.009],[-.075,1.28,d.td+.009]]);
    for(const side of [-1,1])s.paint(is('merchant')?gold:c.coat,B.chest).panel([[side*.09,1.58,d.td*.64],[side*.18,1.49,d.td],[side*.07,1.30,d.td+.02],[side*.06,1.48,d.td+.04]]);
  }
  // Long split coat skirts, each following its corresponding thigh.
  if(long || ragged) {
    const bottom=long?.49:is('survivor')?.40:.65;
    for(const side of [-1,1]) {
      s.bone=side>0?B.skL:B.skR;
      const n=quality==='low'?4:7;
      for(let j=0;j<n;j++) {
        const a0=side*(.26+j*(Math.PI-.26)/n),a1=side*(.26+(j+1)*(Math.PI-.26)/n);
        const rtop=d.ww+0.025, rbot=d.ww+.13;
        const y0=bottom+(ragged?(j%2)*.09:0),y1=bottom+(ragged?((j+1)%2)*.09:0);
        const p0=[Math.sin(a0)*rtop,1.02,Math.cos(a0)*(d.wd+.025)];
        const p1=[Math.sin(a1)*rtop,1.02,Math.cos(a1)*(d.wd+.025)];
        const p2=[Math.sin(a1)*rbot,y1,Math.cos(a1)*(d.wd+.10)];
        const p3=[Math.sin(a0)*rbot,y0,Math.cos(a0)*(d.wd+.10)];
        s.paint(j%3===0?new T.Color(c.coat).multiplyScalar(.88).getStyle():c.coat).panel([p0,p1,p2,p3]);
        if(long) s.paint(gold).line([p3,p2],.009);
        if(detail && (j===0 || j===n-1))s.paint(gold).line([p0,p3],.006);
      }
    }
  }
  // Belt, buckle, layered sash, diagonal baldric.
  s.paint(c.accent,B.hips).cyl(0,1.01,0,d.ww+.025,d.ww+.03,.10,1,(d.wd+.025)/(d.ww+.025));
  s.paint(leather,B.hips).cyl(0,.965,0,d.ww+.04,d.ww+.04,.055,1,(d.wd+.035)/(d.ww+.04));
  s.paint(gold,B.hips).ring(0,.965,d.wd+.047,.042,.009,1.35,.7);
  s.paint(c.accent,B.skR).panel([[-.08,1.0,d.wd+.05],[-.18,1.0,d.wd+.055],[-.23,.52,d.wd+.115],[-.10,.57,d.wd+.13]]);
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
    s.paint(leather,fa).cyl(x,wrist+.07,0,d.arm*.95,d.arm,.10);
    s.paint(gold,fa).ring(x,wrist+.11,0,d.arm*.97,.006,1,1,Math.PI/2);
    s.paint(sleeveless?leather:c.skin,hand).ell(x,wrist-.05,.01,.055,.075,.037);
    for(let f=0;f<4;f++)s.paint(c.skin,hand).ell(x+(f-1.5)*.024,wrist-.115,.015,.012,.047,.018);
    s.paint(c.skin,hand).ell(x-side*.058,wrist-.06,.035,.021,.038,.02);
    if(long && detail)for(let j=0;j<4;j++)s.paint(gold,B.chest).ell(side*.115,1.28+j*.065,d.td+.028,.009,.009,.005);
  }
  // Smaller, shaped head with whites, irises, lids, nose and lips.
  s.paint(c.skin,B.chest).cyl(0,1.63,0,.062,.075,.14);
  const H=B.head;
  s.paint(c.skin,H).ell(0,1.83,0,.139,.203,.123);
  s.paint(c.skin,H).ell(0,1.72,.035,c.female?.105:.122,.09,.09);
  for(const side of [-1,1]) {
    s.paint(c.skin,H).ell(side*.14,1.82,0,.029,.048,.025);
    s.paint('#eee4d4',H).ell(side*.055,1.855,.112,.029,.012,.010);
    s.paint(is('captain','fisher')?'#705139':'#374346',H).ell(side*.055,1.854,.126,.013,.014,.004);
    s.paint('#15191a',H).ell(side*.055,1.854,.130,.006,.009,.003);
    s.paint('#fff5df',H).ell(side*.05,1.86,.132,.003,.003,.002);
    s.paint(c.hair,H).line([[side*.025,1.888,.115],[side*.055,1.898,.121],[side*.088,1.888,.107]],.007);
    s.paint(c.skin,H).ell(side*.07,1.795,.101,.047,.03,.021);
    if(!is('gunner','shipwright'))s.paint(gold,H).ring(side*.151,1.785,.009,.022,.004,1,1.2);
  }
  s.paint(c.skin,H).ell(0,1.812,.127,.019,.045,.025);
  s.paint(c.skin,H).ell(0,1.785,.142,.027,.017,.025);
  s.paint(c.female?'#974e47':'#805141',H).line([[-.034,1.748,.113],[0,1.751,.126],[.034,1.748,.113]],.006);
  // Hair built from curved locks, keeping all faces unobscured.
  if(!is('gunner')) {
    s.paint(c.hair,H).ell(0,1.977,-.012,.143,.072,.128);
    const n=detail?14:8;
    for(let j=0;j<n;j++) {
      const a=1.16+j*(Math.PI*2-2.32)/(n-1),x=Math.sin(a)*.14,z=Math.cos(a)*.125;
      const end=is('survivor','raider','saboteur')?1.54:1.76;
      s.paint(c.hair,H).line([[x*.65,2.005,z*.65],[x*1.1,1.92,z*1.12],[x*1.05,1.83,z*1.2],[x*1.14,end+(j%3)*.035,z*1.15-.035]],.016);
    }
    if(is('captain','fisher')) {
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
    // Open face hood; no cap across the eyes.
    for(let j=0;j<10;j++) {const a0=.62+j*(Math.PI*2-1.24)/10,a1=.62+(j+1)*(Math.PI*2-1.24)/10;
      s.paint(c.coat,H).panel([[Math.sin(a0)*.19,1.68,Math.cos(a0)*.16-.02],[Math.sin(a1)*.19,1.68,Math.cos(a1)*.16-.02],[Math.sin(a1)*.19,1.99,Math.cos(a1)*.17-.02],[0,2.09,-.04],[Math.sin(a0)*.19,1.99,Math.cos(a0)*.17-.02]]);
    }
    s.paint(gold,H).line([[-.11,1.68,.11],[-.12,1.99,.13],[0,2.09,-.04],[.12,1.99,.13],[.11,1.68,.11]],.006);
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
  if(is('gunner','merchant'))for(const side of [-1,1]) {
    s.paint(is('gunner')?darkGold:gold,B.chest).ell(side*d.sh,1.54,0,.145,.075,.15);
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
    s.paint(c.accent,B.chest).line([[-.08,1.58,.08],[0,1.52,.16],[.08,1.58,.08]],.025);
    s.paint(c.accent,B.chest).panel([[0,1.53,.17],[.07,1.43,.18],[.045,1.54,.17]]);
    s.paint(darkGold,B.hips).cyl(-d.ww-.08,.85,.08,.038,.05,.15);
    s.paint(gold,B.hips).ring(-d.ww-.08,.86,.08,.048,.005,1,1,Math.PI/2);
  }
  const geo=s.finish();geo.name=id;return geo;
}
