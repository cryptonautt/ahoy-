/** Export the same rigged meshes used in-game. No external model generation service. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import * as T from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createCharacter, type Pose } from '../packages/client/src/world/characters/index';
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
const out=resolve('packages/client/public/models/reference-cast');mkdirSync(out,{recursive:true});
const summary:object[]=[];
const poses:Pose[]=['idle','wave','helm','cannons','repair','bail','fishing','trade','swim','climb','board'];
for(const spec of REFERENCE_CAST) {
  const c=createCharacter({look:0,role:spec.role,owner:spec.owner,quality:'high',referenceId:spec.id});
  let skin:T.SkinnedMesh|undefined;c.root.traverse(o=>{if(o instanceof T.SkinnedMesh)skin=o;});assert(skin);
  const mesh=skin!,bones=mesh.skeleton.bones;
  assert.equal(bones.length,19);assert.equal(new Set(bones.map(b=>b.name)).size,19);
  const si=mesh.geometry.getAttribute('skinIndex'),sw=mesh.geometry.getAttribute('skinWeight');
  for(let i=0;i<si.count;i++){assert(si.getX(i)<19);assert.equal(sw.getX(i)+sw.getY(i)+sw.getZ(i)+sw.getW(i),1);}
  const clips:T.AnimationClip[]=[];
  for(const pose of poses) {
    c.setPose(pose);c.update(1,0);
    const time:number[]=[],rot=bones.map(()=>[] as number[]),pos=bones.map(()=>[] as number[]);
    for(let frame=0;frame<=48;frame++) {
      const t=frame/24;c.update(1/24,t);c.root.updateMatrixWorld(true);time.push(t);
      bones.forEach((b,i)=>{assert(b.quaternion.toArray().every(Number.isFinite));rot[i].push(...b.quaternion.toArray());pos[i].push(...b.position.toArray());});
    }
    const tracks:T.KeyframeTrack[]=[];
    bones.forEach((b,i)=>{tracks.push(new T.QuaternionKeyframeTrack(`${b.name}.quaternion`,time,rot[i]),new T.VectorKeyframeTrack(`${b.name}.position`,time,pos[i]));});
    clips.push(new T.AnimationClip(pose,2,tracks));
  }
  c.setPose('idle');c.update(1,0);
  // Handheld station props are provided by the game. Export fixed clothing/gear and rig only.
  for(const child of [...c.root.children])if(child!==mesh)c.root.remove(child);
  mesh.material=new T.MeshStandardMaterial({vertexColors:true,roughness:.78,metalness:.08,side:T.DoubleSide});
  c.root.updateMatrixWorld(true);
  const binary=await new GLTFExporter().parseAsync(c.root,{binary:true,animations:clips,onlyVisible:true}) as ArrayBuffer;
  assert(binary instanceof ArrayBuffer);assert.equal(new DataView(binary).getUint32(0,true),0x46546c67);
  // Round-trip every file through the actual Three.js loader before writing it.
  const loaded=await new GLTFLoader().parseAsync(binary,'');
  assert.equal(loaded.animations.length,poses.length);
  let loadedSkin:T.SkinnedMesh|undefined;loaded.scene.traverse(o=>{if(o instanceof T.SkinnedMesh)loadedSkin=o;});assert(loadedSkin);
  const mixer=new T.AnimationMixer(loaded.scene);mixer.clipAction(loaded.animations[0]).play();mixer.update(.5);loaded.scene.updateMatrixWorld(true);
  assert(new T.Box3().setFromObject(loaded.scene).getSize(new T.Vector3()).toArray().every(Number.isFinite));
  writeFileSync(resolve(out,`${spec.id}.glb`),Buffer.from(binary));
  const triangles=mesh.geometry.getAttribute('position').count/3;
  summary.push({id:spec.id,name:spec.name,file:`${spec.id}.glb`,bytes:binary.byteLength,triangles,bones:19,animations:poses,status:'stylized-first-pass',materials:'vertex-colored PBR; no texture maps',reference:`../../character-references/${spec.id}.png`});
  console.log(`${spec.id}: ${triangles} triangles; ${binary.byteLength} bytes; 11 clips verified`);
  c.dispose();
}
writeFileSync(resolve(out,'manifest.json'),JSON.stringify(summary,null,2));
console.log('PASS: 10 GLBs round-tripped; 19-bone rigs and 110 animation clips verified.');
