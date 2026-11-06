/**
 * Export the same rigged meshes used in-game as compact GLBs for artists (Blender etc.).
 * No external model generation service and no extra dependencies: three's own exporter plus
 * a few size passes that keep the 19-bone rig and every clip (one per pose in POSES) intact.
 *
 * Size passes (each one checked by the round-trip below):
 *  - weld: reference-body.ts builds every part non-indexed; mergeVertices re-indexes the mesh
 *    (same triangles, ~70% fewer vertices, 16-bit indices).
 *  - quantize, glTF core types only (no required extensions): JOINTS_0 u8, WEIGHTS_0 u8
 *    normalized, COLOR_0 u16 normalized. POSITION/NORMAL stay float for maximum DCC support.
 *  - keyframes: each clip is sampled at ~24 fps over exactly one natural loop of its pose (POSE_LOOP; the first
 *    and last keys are the same pose, so the GLB loops seamlessly), then keys that linear/slerp interpolation
 *    reproduces within a small tolerance are dropped (constant tracks keep only their ends).
 *
 * Usage: npx tsx scripts/export-reference-cast.ts [outDir]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import * as T from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { createCharacter, type Pose } from '../packages/client/src/world/characters/index';
import { POSES, POSE_LOOP } from '../packages/client/src/world/characters/poses';
import { REFERENCE_CAST } from '../packages/client/src/world/characters/reference-cast';

// GLTFExporter uses FileReader for binary packing, including in a Node-only export.
class NodeFileReader {
  result: ArrayBuffer | string | null = null;
  onloadend: (() => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  readAsArrayBuffer(blob: Blob) { blob.arrayBuffer().then(v=>{this.result=v;this.onloadend?.();}).catch(e=>this.onerror?.(e)); }
  readAsDataURL(blob: Blob) { blob.arrayBuffer().then(v=>{this.result=`data:${blob.type};base64,${Buffer.from(v).toString('base64')}`;this.onloadend?.();}).catch(e=>this.onerror?.(e)); }
}
Object.assign(globalThis, { FileReader: NodeFileReader });

const FPS=24;
const ROT_TOL=5e-4;   // radians (~0.03 degrees) of error allowed when dropping a rotation key
const POS_TOL=5e-5;   // metres allowed when dropping a translation key
const out=resolve(process.argv[2]??'packages/client/public/models/reference-cast');mkdirSync(out,{recursive:true});
const poses=Object.keys(POSES) as Pose[];
/** One loop of a pose in wall seconds for this figure (its animation clock runs at `rate`), sampled at ~FPS. */
function clipTiming(pose:Pose,rate:number){const duration=POSE_LOOP[pose]/rate,frames=Math.max(8,Math.round(duration*FPS));return {duration,frames,times:Array.from({length:frames+1},(_,k)=>k*duration/frames)};}

const qa=new T.Quaternion(),qb=new T.Quaternion(),qk=new T.Quaternion();
/** Error between key k and the interpolation of keys a..b at k's time. */
function keyError(times:number[],v:number[],stride:number,a:number,b:number,k:number) {
  const s=(times[k]-times[a])/(times[b]-times[a]);
  if(stride===4){qa.fromArray(v,a*4);qb.fromArray(v,b*4);qk.fromArray(v,k*4);qa.slerp(qb,s);return qa.angleTo(qk);}
  let e=0;for(let j=0;j<stride;j++)e=Math.max(e,Math.abs(v[a*stride+j]+(v[b*stride+j]-v[a*stride+j])*s-v[k*stride+j]));return e;
}
/** Greedy keyframe reduction: from each kept key, reach as far as interpolation stays in tolerance. */
function reduceTrack(times:number[],values:number[],stride:number,tol:number) {
  if(stride===4)for(let i=1;i<times.length;i++){ // keep quaternions in one hemisphere so slerp takes the short way
    let d=0;for(let j=0;j<4;j++)d+=values[i*4+j]*values[(i-1)*4+j];
    if(d<0)for(let j=0;j<4;j++)values[i*4+j]*=-1;
  }
  const keep=[0];let a=0;
  while(a<times.length-1){
    let b=a+1;
    while(b+1<times.length){let ok=true;for(let k=a+1;k<=b;k++)if(keyError(times,values,stride,a,b+1,k)>tol){ok=false;break;}if(!ok)break;b++;}
    keep.push(b);a=b;
  }
  return {times:keep.map(i=>times[i]),values:keep.flatMap(i=>values.slice(i*stride,i*stride+stride))};
}
/** Weld vertices and store skin/colour data in compact glTF-core component types. */
function compactGeometry(source:T.BufferGeometry) {
  const src=source.clone();
  for(const name of Object.keys(src.attributes))if(!['position','normal','color','skinIndex','skinWeight'].includes(name))src.deleteAttribute(name);
  const g=mergeVertices(src,1e-5);src.dispose();
  const n=g.getAttribute('position').count,si=g.getAttribute('skinIndex'),sw=g.getAttribute('skinWeight'),col=g.getAttribute('color');
  const joints=new Uint8Array(n*4),weights=new Uint8Array(n*4),colors=new Uint16Array(n*3);
  for(let i=0;i<n;i++){
    let sum=0,big=0;
    for(let j=0;j<4;j++){joints[i*4+j]=si.getComponent(i,j);weights[i*4+j]=Math.round(sw.getComponent(i,j)*255);sum+=weights[i*4+j];if(weights[i*4+j]>weights[i*4+big])big=j;}
    weights[i*4+big]+=255-sum; // normalized weights must still sum to exactly 1
    for(let j=0;j<3;j++)colors[i*3+j]=Math.round(T.MathUtils.clamp(col.getComponent(i,j),0,1)*65535);
  }
  g.setAttribute('skinIndex',new T.BufferAttribute(joints,4));
  g.setAttribute('skinWeight',new T.BufferAttribute(weights,4,true));
  g.setAttribute('color',new T.BufferAttribute(colors,3,true));
  g.computeBoundingBox();g.computeBoundingSphere();
  return g;
}

const summary:object[]=[];let totalBytes=0;
for(const spec of REFERENCE_CAST) {
  const c=createCharacter({look:0,role:spec.role,owner:spec.owner,quality:'high',referenceId:spec.id});
  let skin:T.SkinnedMesh|undefined;c.root.traverse(o=>{if(o instanceof T.SkinnedMesh)skin=o;});assert(skin);
  const mesh=skin!,bones=mesh.skeleton.bones;
  assert.equal(bones.length,19);assert.equal(new Set(bones.map(b=>b.name)).size,19);
  const si=mesh.geometry.getAttribute('skinIndex'),sw=mesh.geometry.getAttribute('skinWeight');
  for(let i=0;i<si.count;i++){assert(si.getX(i)<19);assert(Math.abs(sw.getX(i)+sw.getY(i)+sw.getZ(i)+sw.getW(i)-1)<1e-6);}
  const sourceTriangles=(mesh.geometry.index?.count??mesh.geometry.getAttribute('position').count)/3;
  // The figure's private animation rate (T = t·rate + phase): a loop of POSE_LOOP T-units lasts POSE_LOOP/rate seconds.
  const rate=(c as unknown as {rate:number}).rate;assert(rate>0.9&&rate<1.1,`unexpected rate ${rate}`);
  const raw:{pose:Pose,time:number[],rot:number[][],pos:number[][],duration:number}[]=[],sampled=new Map<string,number[][]>();
  for(const pose of poses) {
    c.setPose(pose);c.update(1,0);
    const {duration,frames,times}=clipTiming(pose,rate);
    const time:number[]=[],rot=bones.map(()=>[] as number[]),pos=bones.map(()=>[] as number[]);
    for(let frame=0;frame<=frames;frame++) {
      const t=times[frame];c.update(duration/frames,t);c.root.updateMatrixWorld(true);time.push(t);
      bones.forEach((b,i)=>{assert(b.quaternion.toArray().every(Number.isFinite));rot[i].push(...b.quaternion.toArray());pos[i].push(...b.position.toArray());});
    }
    // Seamless loop: the last sample is the first pose again.
    for(let i=0;i<bones.length;i++){qa.fromArray(rot[i],0);qb.fromArray(rot[i],frames*4);assert(qa.angleTo(qb)<1e-4,`${spec.id}/${pose}: loop seam on ${bones[i].name} (${qa.angleTo(qb)} rad)`);}
    sampled.set(pose,rot.map(r=>r.slice()));raw.push({pose,time,rot,pos,duration});
  }
  c.setPose('idle');c.update(1,0);
  // The exported node transforms are this rest pose. A bone whose translation never leaves its
  // rest value in any clip gets no translation channels at all, so no clip can leave it moved
  // (safe in three.js and in Blender's action switching). Every bone keeps a rotation channel.
  const movesPosition=bones.map((b,i)=>raw.some(r=>r.pos[i].some((v,k)=>Math.abs(v-b.position.getComponent(k%3))>POS_TOL)));
  const clips:T.AnimationClip[]=[];let keysBefore=0,keysAfter=0;
  for(const {pose,time,rot,pos,duration} of raw) {
    const tracks:T.KeyframeTrack[]=[];
    bones.forEach((b,i)=>{
      const r=reduceTrack(time,rot[i],4,ROT_TOL);keysBefore+=time.length*2;keysAfter+=r.times.length;
      tracks.push(new T.QuaternionKeyframeTrack(`${b.name}.quaternion`,r.times,r.values));
      if(movesPosition[i]){const p=reduceTrack(time,pos[i],3,POS_TOL);keysAfter+=p.times.length;tracks.push(new T.VectorKeyframeTrack(`${b.name}.position`,p.times,p.values));}
    });
    clips.push(new T.AnimationClip(pose,duration,tracks));
  }
  // Handheld station props are provided by the game. Export fixed clothing/gear and rig only.
  for(const child of [...c.root.children])if(child!==mesh)c.root.remove(child);
  const sourceGeometry=mesh.geometry;mesh.geometry=compactGeometry(sourceGeometry);
  const vertices=mesh.geometry.getAttribute('position').count,triangles=mesh.geometry.index!.count/3;
  assert.equal(triangles,sourceTriangles);
  mesh.material=new T.MeshStandardMaterial({vertexColors:true,roughness:.78,metalness:.08,side:T.DoubleSide});
  c.root.updateMatrixWorld(true);
  const binary=await new GLTFExporter().parseAsync(c.root,{binary:true,animations:clips,onlyVisible:true}) as ArrayBuffer;
  assert(binary instanceof ArrayBuffer);assert.equal(new DataView(binary).getUint32(0,true),0x46546c67);
  const json=JSON.parse(new TextDecoder().decode(new Uint8Array(binary,20,new DataView(binary).getUint32(12,true))));
  assert.deepEqual(json.extensionsRequired??[],[],'GLB must stay glTF-core (no required extensions)');

  // Round-trip every file through the actual Three.js loader before writing it.
  const loaded=await new GLTFLoader().parseAsync(binary.slice(0),'');
  assert.equal(loaded.animations.length,poses.length);
  let loadedSkin:T.SkinnedMesh|undefined;loaded.scene.traverse(o=>{if(o instanceof T.SkinnedMesh)loadedSkin=o;});assert(loadedSkin);
  assert.equal(loadedSkin!.skeleton.bones.length,19);
  assert.equal(loadedSkin!.geometry.index!.count/3,triangles);
  assert.equal(loadedSkin!.geometry.getAttribute('position').count,vertices);
  const loadedBones=loadedSkin!.skeleton.bones;
  assert.deepEqual(loadedBones.map(b=>b.name),bones.map(b=>b.name));
  // Played back clips must match the in-game sampled rotations.
  let maxErr=0,worst='',maxPosErr=0;
  for(const clip of loaded.animations) {
    const ref=sampled.get(clip.name as Pose);assert(ref,`unexpected clip ${clip.name}`);
    const {duration,frames,times}=clipTiming(clip.name as Pose,rate);
    assert(Math.abs(clip.duration-duration)<1e-5,`${clip.name} duration ${clip.duration} != ${duration}`);
    const mixer=new T.AnimationMixer(loaded.scene);const action=mixer.clipAction(clip).setLoop(T.LoopOnce,1);action.clampWhenFinished=true;action.play();
    for(let frame=0;frame<=frames;frame+=frame+3>frames&&frame<frames?frames-frame:3){
      mixer.setTime(times[frame]);
      loadedBones.forEach((b,i)=>{const e=b.quaternion.angleTo(qk.fromArray(ref[i],frame*4));if(e>maxErr){maxErr=e;worst=`${clip.name}/${b.name}@${frame}`;}});
      const rp=raw.find(r=>r.pose===clip.name)!.pos;loadedBones.forEach((b,i)=>{maxPosErr=Math.max(maxPosErr,b.position.distanceTo(new T.Vector3().fromArray(rp[i],frame*3)));});
    }
    mixer.stopAllAction();mixer.uncacheRoot(loaded.scene);
  }
  assert(maxErr<ROT_TOL*2,`${spec.id}: clip playback differs from the game by ${maxErr} rad at ${worst}`);
  assert(maxPosErr<POS_TOL*4,`${spec.id}: clip translation differs from the game by ${maxPosErr}`);
  assert(new T.Box3().setFromObject(loaded.scene).getSize(new T.Vector3()).toArray().every(Number.isFinite));
  writeFileSync(resolve(out,`${spec.id}.glb`),Buffer.from(binary));totalBytes+=binary.byteLength;
  summary.push({id:spec.id,name:spec.name,file:`${spec.id}.glb`,bytes:binary.byteLength,triangles,vertices,bones:19,animations:poses,clipSeconds:Object.fromEntries(raw.map(r=>[r.pose,+r.duration.toFixed(4)])),status:'stylized-first-pass',materials:'vertex-colored PBR; no texture maps',reference:`../../character-references/${spec.id}.png`});
  console.log(`${spec.id}: ${triangles} tris, ${sourceGeometry.getAttribute('position').count}->${vertices} verts, keys ${keysBefore}->${keysAfter}, ${(binary.byteLength/1024).toFixed(0)} KB, ${movesPosition.filter(Boolean).length} bones translate, max clip error ${maxErr.toExponential(1)} rad / ${maxPosErr.toExponential(1)} m`);
  sourceGeometry.dispose();c.dispose();
}
writeFileSync(resolve(out,'manifest.json'),JSON.stringify(summary,null,2));
console.log(`PASS: ${summary.length} GLBs (${(totalBytes/1048576).toFixed(2)} MB) round-tripped; 19-bone rigs, ${summary.length*poses.length} clips and triangle counts verified.`);
