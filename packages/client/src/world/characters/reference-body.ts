// Reference-inspired production blockout: legs, boots, torso, clothing, sleeves, belts and equipment.
// Head/face, hands and hair/headwear live in reference-head.ts, reference-hands.ts and reference-hair.ts; the shared
// Sculpt kit, palette and frozen head envelope in sculpt.ts. Uses the game's existing 19-bone animation rig.
// Garments are sculpted cloth (cloth-geo.ts): lathed sleeves/trousers/torso with fold displacement, coat skirts as
// pleated shells with thickness and a bound hem, draped mantles and torn layered rags.
import * as T from 'three';
import { B, Y, LEN } from './rig';
import { referenceDims, type ReferenceId } from './reference-cast';
import type { Quality } from '../../state/store';
import { makeRefCtx, type Sculpt, gold, darkGold, leather, boot, linen, steel, rope } from './sculpt';
import { buildHead } from './reference-head';
import { buildHand } from './reference-hands';
import { buildHair, buildHeadwear } from './reference-hair';
import { smoothJointWeights } from './skin-weights';
import { sculptCaptain } from './captain-body';
import { sculptNpc } from './npc-body';
import { clothSheet, foldLathe, ellRings, zoneYs, tatter, hash, smooth, bump, type V3, type Fold } from './cloth-geo';

export function buildReferenceBody(id: ReferenceId, quality: Quality): T.BufferGeometry {
  const geo=sculptReferenceBody(id,quality).finish();
  smoothJointWeights(geo,referenceDims(id));
  geo.name=id;return geo;
}

const TAU=Math.PI*2;
/** Signed angle difference a-b in (-PI, PI]. */
const angd=(a:number,b:number)=>{let x=(a-b)%TAU;if(x>Math.PI)x-=TAU;if(x<=-Math.PI)x+=TAU;return x;};
const shade=(c:string,k:number)=>new T.Color(c).multiplyScalar(k).getStyle();

/** All parts of one reference body, before merging (scripts/character-stats.ts reads `regionTris`). */
export function sculptReferenceBody(id: ReferenceId, quality: Quality): Sculpt {
  const r=makeRefCtx(id,quality);
  // The hero captain (the video reference) has his own garment-based builder; archetype captains keep the code below.
  if(id==='player-captain')return sculptCaptain(r);
  // Wardrobe NPCs (npc-outfits.ts) are dressed piece by piece from their outfit.
  if(r.c.outfit)return sculptNpc(r);
  const {s,c,d,is,detail,long,ragged,sleeveless,rolled}=r;
  const hi=quality==='high', med=quality==='medium';
  const lseg=s.low?7:s.seg;                     // lathe segments around (matches ell())
  const limbRings=hi?7:med?6:5;                 // base rings down a lathed limb (fold zones add more at medium/high)
  /** Fold band (centre, half height, wavelength): rings every quarter wavelength at high, every ~third at medium. */
  const zone=(c:number,w:number,lambda:number)=>({c,w,step:lambda/(hi?4:3)});
  const thick=hi?.008:med?.006:0;               // cloth thickness (low: single face, double-sided material)
  const lathe=(rings:Parameters<typeof foldLathe>[0],o:Parameters<typeof foldLathe>[2]={})=>s.add(foldLathe(rings,lseg,o),0,0,0);
  const sheet=(...a:Parameters<typeof clothSheet>)=>s.add(clothSheet(...a),0,0,0);
  /** Cheap button / rivet (the ell() kit sphere costs 224 tris at high). */
  const stud=(x:number,y:number,z:number,rx:number,ry:number,rz:number)=>s.add(new T.SphereGeometry(1,6,4),x,y,z,rx,ry,rz);
  /** Trim ring / bead: the kit torus and sphere spend 192-224 tris at high on 1-2 cm parts; these keep the same placement for less. */
  const ringT=(x:number,y:number,z:number,rr:number,tube:number,sx=1,sy=1,rx=0,ry=0)=>detail?s.add(new T.TorusGeometry(rr,tube,4,hi?12:10),x,y,z,sx,sy,1,rx,ry):s.ring(x,y,z,rr,tube,sx,sy,rx,ry);
  const bead=(x:number,y:number,z:number,rx:number,ry:number,rz:number)=>detail?s.add(new T.SphereGeometry(1,hi?10:8,hi?7:6),x,y,z,rx,ry,rz):s.ell(x,y,z,rx,ry,rz);
  const pants=is('survivor')?'#48463d':is('merchant')?'#4c3627':is('saboteur')?'#2c2b2e':is('guide')?'#30323d':is('fisher')?'#5a4636':is('raider')?'#4a4847':'#393536';
  const tallCuff=is('captain','quartermaster'), bareShin=is('fisher','survivor');
  // Trousers: lathed thigh + shin (one per bone, overlapping at the knee) with crotch creases, knee bunching and a
  // bloused overhang where they tuck into the boot top.
  for(const side of [-1,1]) {
    const x=side*d.hw, th=side>0?B.thL:B.thR, sh=side>0?B.shL:B.shR, ft=side>0?B.ftL:B.ftR;
    const inner=side>0?-Math.PI/2:Math.PI/2;
    const thighFold:Fold=(t,y)=>{
      if(!detail)return 0;
      const di=angd(t,inner), g=Math.exp(-di*di/.6);
      const crotch=bump(y,.89,.10)*g*Math.sin((y-.89)/.06*TAU+2.6*di*side)*.012;
      const back=.4+.6*Math.max(0,-Math.cos(t));
      const knee=bump(y,.555,.065)*back*Math.sin(y/.045*TAU+1.5*Math.cos(t))*.009;
      const drape=Math.sin(3*t+side)*.004*smooth(.6,.8,y)*(1-smooth(.9,1,y));
      return crotch+knee+drape;
    };
    const blouse=!bareShin&&!tallCuff;
    const shinFold:Fold=(t,y)=>{
      if(!detail)return 0;
      const back=.4+.6*Math.max(0,-Math.cos(t));
      return bump(y,.605,.045)*back*Math.sin(y/.04*TAU+1.3*Math.cos(t))*.007
        +(blouse?bump(y,.51,.035)*Math.sin(5*t+side)*.006:0);
    };
    s.paint(pants,th);lathe(ellRings([{x,cy:.76,rx:d.leg*1.25,ry:.27,rz:d.leg*1.3}],1.03,.49,zoneYs(1.03,.49,limbRings,detail?[zone(.89,long?.05:.075,.06),zone(.555,.055,.045)]:[])),{fold:thighFold,capTop:0,capBot:0});
    const shinEll=[{x,cy:.47,rx:d.leg*1.12,ry:.16,rz:d.leg*1.15}];
    if(blouse&&detail)shinEll.push({x,cy:.51,rx:d.leg*1.2,ry:.05,rz:d.leg*1.23});
    s.paint(pants,sh);lathe(ellRings(shinEll,.63,.31,zoneYs(.63,.31,limbRings,detail?[zone(.605,.03,.04),...(blouse?[zone(.51,.03,.05)]:[])]:[])),{fold:shinFold,capTop:0,capBot:0});
    if(is('guide')&&detail) {
      // Pin-striped trousers: thin spindles hugging thigh and knee.
      for(let j=0;j<8;j++){const t=j*Math.PI/4+.2;
        s.paint('#8d8b86',th).add(new T.SphereGeometry(1,4,4),x+Math.sin(t)*d.leg*1.24,.76,Math.cos(t)*d.leg*1.29,.006,.24,.006);
        s.paint('#8d8b86',sh).add(new T.SphereGeometry(1,4,4),x+Math.sin(t)*d.leg*1.11,.50,Math.cos(t)*d.leg*1.14,.006,.11,.006);}
    }
    if(bareShin) {
      if(is('fisher'))s.paint('#5b3d2a',sh).cyl(x,.25,0,d.leg*.98,d.leg*.85,.3);
      else s.paint(c.skin,sh).cyl(x,.25,0,.060,.048,.3);
      s.paint(linen,sh).cyl(x,.40,0,.095,.093,.06);
    } else {
      s.paint(boot,sh).cyl(x,.28,0,d.leg*.97,d.leg*.82,.35);
      if(!detail) {
        if(tallCuff)s.paint('#6a4a33',sh).cyl(x,.455,0,d.leg*1.42,d.leg*1.12,.13);
        else s.paint(leather,sh).cyl(x,.44,0,d.leg*1.17,d.leg*1.13,.10);
      } else if(tallCuff) {
        // Folded-down bucket cuff: a thick leather tube with a rolled, slightly wavy top edge.
        const cuffFold:Fold=(t,y)=>Math.sin(5*t+side*.7)*.006*smooth(.40,.52,y);
        s.paint('#6a4a33',sh);lathe([{x,y:.522,r:d.leg*1.43},{x,y:.47,r:d.leg*1.31},{x,y:.39,r:d.leg*1.12}],{fold:cuffFold,thick:.011});
      } else {
        // Boot top: open leather tube with a visible rim the bloused trousers sit in.
        s.paint(leather,sh);lathe([{x,y:.49,r:d.leg*1.19},{x,y:.39,r:d.leg*1.13}],{thick:.009,fold:(t)=>Math.sin(4*t+side)*.002});
      }
      if(!tallCuff)s.paint(gold,sh),ringT(x,.485,0,d.leg*1.17,.007,1,1,Math.PI/2);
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
  // Fitted torso with tension folds pulled up from the belt and sash, and an open shirt front.
  const torsoFold:Fold=(t,y)=>{
    if(!detail)return 0;
    const w=smooth(1.03,1.075,y)*(1-smooth(1.08,1.27,y));
    const ridge=Math.sin(6*t+5*(y-1.06)*Math.sin(t));
    return w*.012*Math.max(0,ridge)*Math.max(0,ridge);
  };
  {
    const rz=d.td/d.tw, n=hi?7:med?5:2, rings=[];
    for(let k=0;k<n;k++){const t=k/(n-1),y=1.315-.33*t,rr=d.tw*.94+(d.ww-d.tw*.94)*t;rings.push({y,r:rr,rz:rr*rz});}
    s.paint(c.coat,B.spine);lathe(rings,{fold:torsoFold,capTop:0,capBot:0,seg:hi?24:med?18:lseg});
  }
  s.paint(c.coat,B.chest).ell(0,1.40,0,d.tw,.19,d.td);
  s.paint(c.coat,B.spine).ell(0,1.28,0,d.tw*.92,.07,d.td*.98);
  if(is('raider')) {
    // Open vest over a bare chest and belly.
    s.paint(c.skin,B.chest).ell(0,1.38,.055,d.tw*.75,.18,d.td*.8);
    s.paint(c.skin,B.spine).ell(0,1.16,.035,d.ww*.62,.15,d.wd*.8);
  }
  else {
    const shirt=is('saboteur')?'#2c2b2e':linen;
    // Shirt front between the lapels; z follows the chest from the collarbone to the waist.
    const shirtZ=(y:number)=>d.td*.65+(d.td+.009-d.td*.65)*(1.59-y)/.31;
    s.paint(shirt,B.chest).panel([[-.075,1.59,d.td*.65],[.075,1.59,d.td*.65],[.075,1.28,d.td+.009],[-.075,1.28,d.td+.009]]);
    if(detail&&!is('saboteur','gunner')) {
      // Button placket down the opening, and a turned shirt collar whose points fall over the lapels.
      s.paint(shade(linen,.9),B.chest);
      sheet((u,v)=>{const y=1.53-.24*v;return [(u-.5)*.024,y,shirtZ(y)+.004];},1,hi?3:2,{thick:.004,out:()=>[0,0,1],rims:{u0:true,u1:true,hem:true}});
      s.paint(shade(linen,.75),B.chest);for(let j=0;j<3;j++){const y=1.5-j*.075;stud(0,y,shirtZ(y)+.009,.006,.006,.003);}
      for(const side of [-1,1]) {
        s.paint(linen,B.chest);
        sheet((u,v)=>{
          // u: from the back of the neck (0) round to the collar point (1); v: fold line (0) to outer edge (1).
          const a=side*(Math.PI*.95-u*(Math.PI*.95-.32)), rn=(r.F?.066:.078)+.004;
          const ro=rn+.035*v+.02*v*u, y=1.635-.012*u-v*(.03+.05*u*u);
          return [Math.sin(a)*ro,y,Math.cos(a)*(ro*.95)+(u>.6?(u-.6)*.02*v:0)];
        },hi?6:4,1,{thick:.003,rims:{hem:true,u1:true}});
      }
    }
    for(const side of [-1,1])s.paint(is('merchant')?gold:c.coat,B.chest).panel([[side*.09,1.58,d.td*.64],[side*.18,1.49,d.td],[side*.07,1.30,d.td+.02],[side*.06,1.48,d.td+.04]]);
  }
  // Long split coat skirts, each following its corresponding thigh. Hem height / flare per sheet. Each side is one
  // pleated shell (flutes deepen toward the hem) with real thickness; long coats get a bound gold hem and front edge.
  if(long || ragged) {
    const bottom=is('captain')?.30:is('gunner','merchant')?.30:is('quartermaster')?.33:is('saboteur')?.30:is('survivor')?.40:.65;
    const flare=is('captain')?.21:is('gunner')?.17:long?.15:is('saboteur')?.14:.13;
    const open=is('captain','merchant')?.36:is('saboteur')?.5:.26;
    const tat=ragged?(is('saboteur')?.12:.09):0;
    const top=1.02, rtop=d.ww+.025, ztop=d.wd+.025, rbot=d.ww+flare, zbot=d.wd+flare*.8;
    const P=ragged?3:4, A=(long?.036:.032)*(detail?1:.75);
    const teeth=is('saboteur')?(hi?6:med?5:3):(hi?7:med?5:3);
    const nu=ragged?teeth*(hi?4:2):hi?24:med?16:6, nv=hi?6:med?4:2;
    const hem=(side:number,u:number)=>ragged?bottom+tat*(1-tatter(u,teeth,side>0?11:23)):bottom+(long?.03*(1-smooth(0,.1,u)):0);
    const taper=(u:number)=>long?smooth(.03,.16,u)*(1-smooth(.85,.98,u)):smooth(0,.08,u)*(1-smooth(.9,1,u));
    /** Skirt surface: u from the front edge (0) round to the centre back (1), v from the waist (0) to the hem (1). */
    const S=(side:number,u:number,v:number,lift=0):V3=>{
      const a=side*(open+u*(Math.PI-open)), y=top+(hem(side,u)-top)*v;
      const k=Math.min(P-1,Math.floor(u*P)), amp=A*(.7+.6*hash(k,side+3))*Math.pow(v,1.5)*taper(u);
      const pl=amp*(.1-.5*Math.cos(TAU*P*u))+lift;
      return [Math.sin(a)*(rtop+(rbot-rtop)*v+pl),y,Math.cos(a)*(ztop+(zbot-ztop)*v+pl)];
    };
    const bandV=.04/(top-bottom), bandU=.03/((Math.PI-open)*rtop);
    for(const side of [-1,1]) {
      const bn=side>0?B.skL:B.skR;
      if(long) {
        const back=detail?bandU:0, bt=thick?thick+.003:0;
        s.paint(c.coat,bn);sheet((u,v)=>S(side,bandU+u*(1-bandU-back),v*(1-bandV)),nu,nv,{thick,rims:{u1:!detail}});
        s.paint(is('quartermaster','gunner')?darkGold:gold,bn);sheet((u,v)=>S(side,u,1-bandV+v*bandV),nu,1,{thick:bt,lift:.0015});
        s.paint(gold,bn);sheet((u,v)=>S(side,u*bandU,v*(1-bandV)),1,nv,{thick:bt,lift:.0015,rims:{u0:true,u1:true}});
        if(detail){s.paint(gold,bn);sheet((u,v)=>S(side,1-back+u*back,v*(1-bandV)),1,nv,{thick:bt,lift:.0015,rims:{u0:true,u1:true}});}
      } else {
        s.paint(c.coat,bn);sheet((u,v)=>S(side,u,v),nu,nv,{thick});
      }
      if(is('captain','merchant')) {
        // Compass stars on the lower front corners.
        const u=.22/(Math.PI-open), y=bottom+.12, p=S(side,u,(top-y)/(top-hem(side,u)),.012);
        s.paint(gold,bn).star(p[0],p[1],p[2],.055,side*(open+.22),-.2);
      }
    }
    if(is('captain')) {
      // Big compass star on the back of the coat skirt.
      const y=bottom+.20, p=S(-1,1,(top-y)/(top-bottom),.014);
      s.paint(gold,B.skR).star(0,y,p[2],.085,Math.PI,.2);
    }
    if(is('saboteur')&&detail) {
      // Pale lightning bolts on the back of the cloak skirt and on the left front panel.
      const bolt=(side:number,uv:number[][])=>s.paint('#b7c4d6',side>0?B.skL:B.skR).line(uv.map(([u,v])=>S(side,u,v,.008)),.007);
      bolt(-1,[[.93,.33],[.985,.45],[.95,.50],[.995,.64]]);
      bolt(1,[[.16,.42],[.11,.55],[.15,.58],[.10,.72]]);
    }
  }
  if(is('quartermaster')) {
    // Pleated brown under-skirt showing in the open front of the dress coat (knife pleats, darker hem band).
    const nu=hi?20:med?12:4, nv=hi?4:med?3:1;
    const U=(side:number,u:number,v:number,lift=0):V3=>{
      const a=side*u*.9, saw=(u*5)%1, pl=(detail?.012*Math.pow(v,1.2)*saw:0)+lift, y=1.0-(.58-.025*Math.sin(u*9))*v;
      return [Math.sin(a)*(d.ww+.015+.095*v+pl),y,Math.cos(a)*(d.wd+.015+.075*v+pl)];
    };
    for(const side of [-1,1]){const bn=side>0?B.skL:B.skR;
      s.paint('#664632',bn);sheet((u,v)=>U(side,u,v*.9),nu,nv,{thick,rims:{u0:true}});
      s.paint('#4d3324',bn);sheet((u,v)=>U(side,u,.9+v*.1),nu,1,{thick:thick&&thick+.002,lift:.001,rims:{hem:true,u0:true}});}
  }
  if(is('survivor')) {
    // Ragged green-brown layers: a shorter over-tunic and a hooded-poncho mantle, all with torn hems.
    const cols=['#5a5a41','#6b5a40','#4d4f3a','#5f4c36'];
    const teeth=hi?6:med?5:3, nu=teeth*(hi?4:2), nv=hi?4:med?3:1;
    for(const side of [-1,1]) {
      const bn=side>0?B.skL:B.skR, rt=d.ww+.04, rb=d.ww+.13;
      s.paint(cols[side>0?0:1],bn);
      sheet((u,v)=>{
        const a=side*(.1+u*(Math.PI-.1)), hy=.64+.11*(1-tatter(u,teeth,side>0?5:7));
        const pl=(detail?.016*Math.pow(v,1.5)*(.5-.5*Math.cos(TAU*3*u)):0);
        return [Math.sin(a)*(rt+(rb-rt)*v+pl),1.06-(1.06-hy)*v,Math.cos(a)*(d.wd+.04+.07*v+pl)];
      },nu,nv,{thick});
    }
    // Poncho mantle in two overlapping torn layers: the longer back half and a shorter, lifted front half.
    const mn=hi?24:med?14:6, mv=hi?5:med?3:2;
    const mantle=(a0:number,a1:number,hemY:number,depth:number,lift:number,seed:number,mteeth:number)=>clothSheet((u,v)=>{
      const a=a0+u*(a1-a0), e=Math.sin(v*Math.PI/2), hy=hemY+depth*(1-tatter(u,mteeth,seed));
      const pl=(detail?.03*Math.pow(v,1.4)*(.5-.5*Math.cos(TAU*4*u)):0)+lift;
      return [Math.sin(a)*(.10+(d.sh+.10-.10)*e+pl),1.66-(1.66-hy)*Math.pow(v,1.5),Math.cos(a)*(.09+(d.td+.10-.09)*e+pl)];
    },mn,mv,{thick,rims:{hem:true,u0:true,u1:true}});
    s.paint(cols[3],B.chest).add(mantle(Math.PI/2-.05,Math.PI*1.5+.05,1.16,.16,0,3,hi?6:3),0,0,0);
    s.paint(cols[2],B.chest).add(mantle(-Math.PI/2-.3,Math.PI/2+.3,1.31,.15,.008,9,hi?6:3),0,0,0);
  }
  if(is('raider')) {
    // Torn red rag strips hanging from the sash: twisted, thin, with torn ends.
    const strips=detail?7:4;
    for(let j=0;j<strips;j++){const a=-1.9+j*3.8/(strips-1),R=d.ww+.04,len=.22+(j%3)*.09,bone=Math.sin(a)>0?B.skL:B.skR,tw=(hash(j,5)-.5)*.6;
      s.paint(j%2?c.accent:'#7a2a29',bone);
      sheet((u,v)=>{
        const w=.05*(1-.35*v), aa=a+(u-.5)*w/R+tw*v*.3, rr=R*(1+.15*v)+.012*Math.sin(v*3+j)*v;
        const tipY=len*(1-.18*(1-tatter(u,2,j)));
        return [Math.sin(aa)*rr+(u-.5)*w*Math.cos(a)*tw*v,1.0-tipY*v,Math.cos(aa)*rr];
      },detail?2:1,detail?3:1,{thick:detail?.004:0});}
  }
  if(is('fisher')) {
    // Net bag of fish at the hip.
    s.paint(rope,B.hips).ell(-d.ww-.09,.80,.10,.11,.13,.07);
    for(let j=0;j<3;j++)s.paint('#9fb0b4',B.hips).ell(-d.ww-.13+j*.04,.93,.12,.018,.07,.012);
    if(detail)for(let j=0;j<4;j++)s.paint('#7d6340',B.hips),ringT(-d.ww-.09,.73+j*.05,.10,.105-Math.abs(j-1.5)*.012,.004,1,.65,Math.PI/2);
  }
  // Sash wound round the waist (diagonal drag folds), belt, buckle, knotted sash tail, diagonal baldric.
  {
    const rx=d.ww+.025, rz=(d.wd+.025), sashFold:Fold=(t,y)=>detail?Math.sin((y-.96)/.05*TAU+3*t)*.006+.004:0;
    const n=hi?7:med?5:2, rings=[];
    for(let k=0;k<n;k++){const t=k/(n-1);rings.push({y:1.06-.10*t,r:rx+.005*t,rz:rz+.005*t});}
    s.paint(c.accent,B.hips);lathe(rings,{fold:sashFold,capTop:0,capBot:0});
  }
  s.paint(leather,B.hips).cyl(0,.965,0,d.ww+.04,d.ww+.04,.055,1,(d.wd+.035)/(d.ww+.04));
  s.paint(gold,B.hips),ringT(0,.965,d.wd+.047,.042,.009,1.35,.7);
  const sashEnd=is('captain')?.44:.52;
  const sashTail=!is('merchant','quartermaster','saboteur');
  if(sashTail) {
    // Knot: a squashed core with two lobes, then the hanging tail (thick, rippled, frayed for the ragged kinds).
    s.paint(c.accent,B.hips).ell(-.12,1.0,d.wd+.06,.06,.045,.03);
    if(detail){s.paint(shade(c.accent,.85),B.hips).ell(-.165,1.02,d.wd+.05,.035,.03,.025);s.paint(shade(c.accent,.85),B.hips).ell(-.08,.985,d.wd+.065,.03,.028,.022);}
    const q:V3[]=[[-.08,1.0,d.wd+.05],[-.18,1.0,d.wd+.055],[-.23,sashEnd,d.wd+.115],[-.10,sashEnd+.05,d.wd+.13]];
    const frayed=is('raider','survivor');
    s.paint(c.accent,B.skR);
    sheet((u,v)=>{
      const vv=frayed?v*(1-.12*(1-tatter(u,3,7))):v;
      const top=[q[0][0]+(q[1][0]-q[0][0])*u,q[0][1],q[0][2]+(q[1][2]-q[0][2])*u], bot=[q[3][0]+(q[2][0]-q[3][0])*u,q[3][1]+(q[2][1]-q[3][1])*u,q[3][2]+(q[2][2]-q[3][2])*u];
      const rip=detail?Math.sin(u*TAU*1.5+vv*2.5)*.011*vv:0;
      return [top[0]+(bot[0]-top[0])*vv,top[1]+(bot[1]-top[1])*vv,top[2]+(bot[2]-top[2])*vv+rip];
    },hi?5:med?3:1,hi?6:med?4:1,{thick:detail?.005:0,out:()=>[0,0,1]});
  }
  if(is('captain')) {
    if(detail)for(let j=0;j<7;j++){const t=j/6,x=-.23+t*.13,y=sashEnd+t*.05,z=d.wd+.115+t*.015;s.paint('#7d2a2c',B.skR).line([[x,y,z],[x-.004,y-.05,z+.004]],.004);}
  }
  s.paint(leather,B.chest).line([[-d.tw*.8,1.54,d.td*.7],[0,1.37,d.td+.03],[d.tw*.7,1.23,d.td+.02]],.026);
  s.paint(gold,B.chest),ringT(0,1.37,d.td+.055,.03,.006,1,1.25);
  for(const side of [-1,1]) {
    const x=side*d.sh,ua=side>0?B.uaL:B.uaR,fa=side>0?B.faL:B.faR,hand=side>0?B.hdL:B.hdR;
    const elbow=Y.shoulder-LEN.upperArm,wrist=elbow-LEN.foreArm;
    const sleeve=sleeveless?c.skin:rolled?linen:c.coat, fore=rolled||sleeveless?c.skin:c.coat;
    // Sleeves: lathed upper arm and forearm with cloth bunching into the crook of the elbow (skin stays smooth).
    const crook=(t:number)=>.35+.65*(.5+.5*Math.cos(t));
    const upperFold:Fold=(t,y)=>detail&&!sleeveless?bump(y,elbow+.035,.07)*crook(t)*Math.sin((y-elbow)/.045*TAU+1.7*Math.sin(t)*side)*.01+Math.sin(4*t+side)*.003*bump(y,1.36,.12):0;
    const foreFold:Fold=(t,y)=>detail&&fore===c.coat?bump(y,elbow-.025,.06)*crook(t)*Math.sin((y-elbow)/.045*TAU-1.5*Math.sin(t)*side)*.009+bump(y,wrist+.15,.04)*Math.sin(6*t)*.004:0;
    s.paint(sleeve,B.chest).ell(side*(d.sh-.04),1.51,0,d.arm*1.4,.075,d.arm*1.15);
    s.paint(sleeve,ua);lathe(ellRings([{x,cy:1.38,rx:d.arm*1.2,ry:.19,rz:d.arm*1.18}],1.57,1.19,zoneYs(1.57,1.19,limbRings,detail&&!sleeveless?[zone(elbow+.04,.05,.045)]:[])),{fold:upperFold,capTop:0,capBot:0});
    s.paint(fore,fa);lathe(ellRings([{x,cy:elbow,rx:d.arm,ry:.065,rz:d.arm},{x,cy:1.075,rx:d.arm,ry:.16,rz:d.arm*.95}],elbow+.065,.915,zoneYs(elbow+.065,.915,limbRings,detail&&fore===c.coat?[zone(elbow-.02,.045,.045)]:[])),{fold:foreFold,capTop:0,capBot:0});
    if(rolled) {
      if(!detail)s.paint(linen,fa).cyl(x,elbow-.025,0,d.arm*1.28,d.arm*1.28,.065);
      else {
        // Shirt sleeve rolled into a bunched band above the bare forearm.
        const rollFold:Fold=(t,y)=>Math.sin(7*t+side*1.3+y*40)*.006*bump(y,elbow-.03,.04);
        s.paint(linen,fa);lathe([{x,y:elbow+.012,r:d.arm*.95},{x,y:elbow-.002,r:d.arm*1.28},{x,y:elbow-.03,r:d.arm*1.38},{x,y:elbow-.058,r:d.arm*1.28},{x,y:elbow-.07,r:d.arm*.9}],{fold:rollFold});
      }
    }
    if(is('captain','merchant','quartermaster')) {
      // Turned-back cuffs: a thick flared band with a visible turned edge.
      const cc=is('captain')?linen:is('merchant')?gold:c.coat;
      if(!detail)s.paint(cc,fa).cyl(x,wrist+.075,0,d.arm*1.5,d.arm*1.22,.10);
      else{s.paint(cc,fa);lathe([{x,y:wrist+.125,r:d.arm*1.5},{x,y:wrist+.075,r:d.arm*1.33},{x,y:wrist+.025,r:d.arm*1.22}],{thick:.008,capBot:0,fold:(t,y)=>Math.sin(5*t+side)*.004*smooth(wrist+.06,wrist+.125,y)});}
      s.paint(gold,fa),ringT(x,wrist+.125,0,d.arm*1.5,.006,1,1,Math.PI/2);
    } else if(is('gunner')) {
      // Brass bracers.
      s.paint('#a37c3c',fa).cyl(x,wrist+.09,0,d.arm*1.18,d.arm*1.05,.16);
      for(const dy of [.03,.15])s.paint(darkGold,fa),ringT(x,wrist+dy,0,d.arm*1.13,.008,1,1,Math.PI/2);
    } else if(is('saboteur')) {
      // Cloth arm wraps up the forearm.
      for(let j=0;j<5;j++)s.paint(j%2?'#8b8574':'#6f6a5d',fa).cyl(x,wrist+.03+j*.045,0,d.arm*(1.02+j*.02),d.arm*(1.0+j*.02),.042,1,1,.12*(j%2?1:-1));
    } else {
      s.paint(leather,fa).cyl(x,wrist+.07,0,d.arm*.95,d.arm,.10);
      s.paint(gold,fa),ringT(x,wrist+.11,0,d.arm*.97,.006,1,1,Math.PI/2);
    }
    s.region='hands';buildHand(r,side,x,wrist,hand);s.region='body';
    if(long && detail)for(let j=0;j<4;j++)s.paint(gold,B.chest,'metal'),stud(side*.115,1.28+j*.065,d.td+.028,.009,.009,.005);
  }
  s.region='head';buildHead(r);
  s.region='hair';buildHair(r);
  s.region='headwear';buildHeadwear(r);
  s.region='body';
  if(is('saboteur')) {
    // Short tattered mantle draped over the shoulders (the hood itself is in reference-hair.ts): a domed sheet open at
    // the front, with drape folds deepening toward a torn, pointed hem that hangs lower front and back.
    const teeth=hi?9:med?7:4, nu=teeth*2, nv=hi?5:med?4:2, a0=.55, a1=TAU-.55;
    const r1x=d.sh+.085, r1z=d.td+.07;
    s.paint(c.coat,B.chest);
    sheet((u,v)=>{
      const a=a0+u*(a1-a0), e=Math.sin(v*Math.PI/2);
      const sideRaise=.07*Math.pow(Math.abs(Math.sin(a)),2);
      const hy=1.38+sideRaise+.08*(1-tatter(u,teeth,13));
      const pl=(detail?.022*Math.pow(v,1.4)*(.5-.5*Math.cos(TAU*6*u)):0);
      return [Math.sin(a)*(.10+(r1x-.10)*e+pl),1.66-(1.66-hy)*Math.pow(v,1.6),Math.cos(a)*(.09+(r1z-.09)*e+pl)];
    },nu,nv,{thick,rims:{hem:true,u0:true,u1:true}});
    // Cloak back from the shoulders to just below the belt, curving round the back with vertical drape folds and a torn
    // hem; the skirts carry it on to the calf.
    const cteeth=hi?4:med?4:2;
    s.paint(shade(c.coat,.92),B.chest);
    sheet((u,v)=>{
      const hy=.90+.08*(1-tatter(u,cteeth,17)), y=1.52-(1.52-hy)*v;
      const w=(d.sh+.02)+(d.ww+.07-d.sh-.02)*Math.min(1,v/.8), x=(u*2-1)*w, zb=d.td+.03+(d.wd+.09-d.td-.03)*v;
      const fold=detail?.035*Math.pow(v,1.3)*(.5-.5*Math.cos(TAU*3*u)):0;
      return [x,y,-zb-.035*(1-(u*2-1)*(u*2-1))-fold];
    },cteeth*(hi?4:2),hi?6:med?4:1,{thick,out:()=>[0,0,-1],rims:{hem:true,u0:true,u1:true}});
  }
  // Pouches with flap and buckle.
  for(const side of [-1,1]) {
    const x=side*(d.ww+.055);
    s.paint(leather,B.hips).box(x,.91,.045,.12,.17,.12);
    s.paint('#70503a',B.hips).box(x,.98,.112,.127,.055,.018);
    s.paint(gold,B.hips),ringT(x,.955,.128,.018,.005,1,1.2);
  }
  // Reference-specific equipment and silhouettes.
  if(is('merchant')) {
    // Gold waistcoat under the open coat, with buttons, and an anchor medallion on a chain.
    s.paint('#c69a3e',B.chest).panel([[-.12,1.52,d.td+.012],[.12,1.52,d.td+.012],[.115,1.30,d.td+.018],[-.115,1.30,d.td+.018]]);
    s.paint('#c69a3e',B.spine).panel([[-.12,1.31,d.td+.016],[.12,1.31,d.td+.016],[.13,1.02,d.wd+.04],[0,.97,d.wd+.045],[-.13,1.02,d.wd+.04]]);
    if(detail)for(let j=0;j<4;j++){s.paint(darkGold,B.spine);stud(0,1.27-j*.07,d.td+.025,.01,.01,.006);}
    s.paint(gold,B.chest).line([[-.10,1.53,d.td+.01],[-.05,1.38,d.td+.04],[0,1.30,d.td+.05],[.05,1.38,d.td+.04],[.10,1.53,d.td+.01]],.006);
    s.paint(gold,B.chest).ell(0,1.27,d.td+.055,.048,.048,.01);
    s.paint(darkGold,B.chest),ringT(0,1.27,d.td+.066,.04,.005);
    s.paint(darkGold,B.chest).line([[0,1.30,d.td+.068],[0,1.24,d.td+.068]],.005);
  }
  if(is('gunner','shipwright','guide')) {
    // Neckerchief knotted at the throat with a hanging point.
    const nc=is('guide')?'#d6a83c':'#a3302c';
    s.paint(nc,B.chest).ring(0,1.585,.0,.085,.022,1,.9,Math.PI/2);
    s.paint(nc,B.chest).ell(0,1.555,d.td*.75,.035,.03,.03);
    s.paint(nc,B.chest).panel([[-.05,1.55,d.td*.8],[.05,1.55,d.td*.8],[.01,1.42,d.td+.02]]);
  }
  if(is('gunner','merchant'))for(const side of [-1,1]) {
    s.paint(is('gunner')?'#9b7638':gold,B.chest).ell(side*d.sh,1.54,0,.145,.075,.15);
    if(is('gunner'))s.paint('#7b5a2a',B.chest).ell(side*(d.sh+.04),1.49,0,.13,.05,.14);
    s.paint(gold,B.chest),ringT(side*d.sh,1.55,0,.13,.009,1,1,Math.PI/2);
    if(is('merchant'))for(let j=0;j<7;j++)s.paint(gold,B.uaL+(side<0?3:0)).line([[side*(d.sh+.09),1.53,-.09+j*.03],[side*(d.sh+.11),1.43,-.09+j*.03]],.007);
  }
  if(is('shipwright')) {
    s.paint('#69492f',B.spine).box(0,1.15,d.td+.025,d.tw*1.25,.30,.035);
    // Heavy work apron: a thick sheet curving round the hips with soft vertical folds.
    s.paint('#69492f',B.hips);
    sheet((u,v)=>{const w=d.ww*(.9+.1*v), x=(u*2-1)*w, z=d.wd+.07+.02*v-.03*(u*2-1)*(u*2-1)+(detail?.006*v*Math.sin(u*TAU*2.5):0);return [x,1.03-.51*v,z];},
      hi?8:med?6:1,hi?4:med?3:1,{thick:detail?.007:0,out:()=>[0,0,1]});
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
    for(let j=0;j<3;j++)s.paint(rope,B.hips),ringT(d.ww+.09,.94-j*.015,.13,.09,.008,1,1.5);
  }
  if(is('captain','quartermaster','merchant')) {
    // Navigational emblem on back and rolled charts.
    s.paint(gold,B.chest),ringT(0,1.40,-d.td-.012,.07,.005);
    for(let j=0;j<4;j++){const a=j*Math.PI/4;s.paint(gold,B.chest).line([[-Math.sin(a)*.10,1.40-Math.cos(a)*.10,-d.td-.02],[Math.sin(a)*.10,1.40+Math.cos(a)*.10,-d.td-.02]],.004);}
    for(let j=0;j<3;j++)s.paint(linen,B.hips).cyl(d.ww+.05+j*.022,1.065,.04,.013,.013,.17);
  }
  if(is('saboteur','gunner'))for(let j=0;j<3;j++) {
    s.paint('#343e49',B.hips),bead(d.ww+.04,.94-j*.09,.12,.039,.045,.039);
    s.paint(gold,B.hips),ringT(d.ww+.04,.94-j*.09,.12,.039,.005,1,1,Math.PI/2);
    s.paint(gold,B.hips).cyl(d.ww+.04,.99-j*.09,.12,.012,.012,.018);
  }
  if(is('raider','saboteur','captain','gunner')) {
    const x=d.ww+.13;
    s.paint(leather,B.hips).line([[x,1.05,.01],[x+.09,.55,-.13]],.025);
    s.paint(gold,B.hips).line([[x-.05,1.05,.01],[x+.07,1.05,.01]],.014);
    s.paint(boot,B.hips).line([[x,1.05,.01],[x-.02,1.17,.04]],.018);
  }
  if(is('quartermaster')) {
    s.paint(gold,B.hips),ringT(-d.ww-.09,.89,.09,.035,.006);
    for(let j=0;j<3;j++)s.paint(gold,B.hips).line([[-d.ww-.11+j*.022,.88,.09],[-d.ww-.11+j*.022,.77,.09],[-d.ww-.09+j*.022,.77,.09]],.005);
    s.paint(darkGold,B.hips).cyl(d.ww+.12,.78,.04,.06,.06,.14);
    s.paint('#f4b650',B.hips).cyl(d.ww+.12,.78,.04,.043,.043,.105);
    for(let j=0;j<4;j++){const a=j*Math.PI/2;s.paint(gold,B.hips).line([[d.ww+.12+Math.sin(a)*.055,.71,.04+Math.cos(a)*.055],[d.ww+.12+Math.sin(a)*.055,.85,.04+Math.cos(a)*.055]],.005);}
  }
  if(is('guide')) {
    s.paint(darkGold,B.hips).cyl(-d.ww-.08,.85,.08,.038,.05,.15);
    s.paint(gold,B.hips),ringT(-d.ww-.08,.86,.08,.048,.005,1,1,Math.PI/2);
  }
  return s;
}
