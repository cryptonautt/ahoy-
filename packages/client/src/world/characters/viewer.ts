import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createCharacter, type Character, type Pose } from './index';
import { REFERENCE_CAST, referenceSpec, type ReferenceSpec } from './reference-cast';
import { variantReferenceId, type ArchetypeId } from './archetypes';
import { POSES } from './poses';
import { surfaceMaps, surfaceUVs, woodMaterial } from '../textures';

/** In-app review scene. Uses the exact meshes and animation code used on the ships. */
export function createCastViewer() {
  // Scripted review (scripts/cast-closeups.ts): ?cast=1&id=<cast id>&pose=<pose>&view=front|side|back|hero|threeq
  //   &focus=full|head|hands|handL|handR|torso|feet|cane&q=low|medium|high&t=<seconds, freezes the clip>&ui=0 (stage only)
  const params=new URLSearchParams(location.search);
  // &npcs=cook:0,fisher:2 shows archetype variants ('npc:<archetype>:<slot>') instead of the ten reference models.
  const npcList=(params.get('npcs')??'').split(',').filter(Boolean);
  const CAST:readonly ReferenceSpec[]=npcList.length?npcList.map(x=>{const [a,sl]=x.split(':');return referenceSpec(variantReferenceId(a as ArchetypeId,Number(sl)));}):REFERENCE_CAST;
  const qp=params.get('q'),quality=qp==='low'||qp==='medium'?qp:'high';
  const focusName=params.get('focus')??'full',frozenAt=params.has('t')?Number(params.get('t')):undefined;
  const POSE_LIST=[...new Set(['idle','walk','wave','helm','cannons','repair','bail','fishing','trade','swim','climb','board',...Object.keys(POSES)])] as Pose[];
  document.title = 'AHOY · Character dock';
  document.body.innerHTML = '';
  const style=document.createElement('style');
  style.textContent=`
    *{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;background:#122630;color:#f2e5c9;font:14px system-ui,sans-serif}
    .cast-shell{display:grid;grid-template-columns:minmax(0,1fr) 350px;height:100dvh}
    .cast-stage{position:relative;min-width:0;overflow:hidden}.cast-stage canvas{display:block;width:100%;height:100%;touch-action:none}
    .cast-brand{position:absolute;left:28px;top:24px;pointer-events:none}.cast-brand b{font:italic bold 44px Georgia,serif;letter-spacing:3px}.cast-brand p{font-size:10px;letter-spacing:3px;margin:4px 0;color:#cfb477}
    .cast-help{position:absolute;bottom:22px;left:26px;background:#10232bcc;padding:10px 15px;border:1px solid #b9975b55;border-radius:8px;font-size:12px}
    .cast-panel{padding:26px 22px;background:#10212a;overflow:auto;border-left:1px solid #b9975b55}
    .cast-panel h1{font:28px Georgia,serif;line-height:1.15;margin:14px 0 8px}.cast-panel p{color:#c1c9c7;font-size:13px;line-height:1.6}
    .cast-kicker{color:#d3af68;font-size:10px;letter-spacing:2px;text-transform:uppercase}.cast-panel label{display:block;font-size:11px;letter-spacing:1px;margin-top:20px;margin-bottom:8px;color:#d3af68}
    .cast-panel select,.cast-panel button,.cast-panel a{font:inherit;color:#f1e6d0;border:1px solid #688080;background:#203b43;padding:9px 10px;border-radius:5px;text-decoration:none;cursor:pointer}
    .cast-panel select{width:100%}.cast-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}.cast-actions button{flex:1}.cast-panel img{width:100%;border-radius:5px;margin-top:10px;display:block}.cast-caption{font-size:11px!important;color:#aebbb9!important}
    .cast-rule{border:0;border-top:1px solid #b9975b44;margin:22px 0}.cast-badge{display:inline-block;border:1px solid #b9975b66;color:#d3af68;padding:5px 8px;font-size:10px;letter-spacing:1px}
    .cast-shell.cast-noui{grid-template-columns:1fr;height:100dvh}.cast-shell.cast-noui .cast-stage{height:100dvh}.cast-noui .cast-panel,.cast-noui .cast-help,.cast-noui .cast-brand{display:none!important}
    @media(max-width:760px){.cast-shell{height:auto;grid-template-columns:1fr}.cast-stage{height:62dvh}.cast-panel{border-left:0;border-top:1px solid #b9975b55}.cast-brand b{font-size:30px}.cast-brand{left:16px;top:15px}}

    .cast-shell.cast-noui .cast-stage{height:100dvh}
  `;
  document.head.append(style);
  if(!document.querySelector('link[rel~="icon"]')){const icon=document.createElement('link');icon.rel='icon';icon.href='data:,';document.head.append(icon);}
  const shell=document.createElement('main');shell.className='cast-shell';
  const stage=document.createElement('section');stage.className='cast-stage';stage.setAttribute('aria-label','Interactive 3D character preview');
  const panel=document.createElement('aside');panel.className='cast-panel';
  panel.innerHTML=`<span class="cast-kicker">AHOY / Character dock</span><h1>Meet the crew</h1><span class="cast-badge">SCULPTED ASSET PASS</span><p>Ten rigged characters based on your turnaround sheets. Review their shapes, equipment and animation here.</p><label for="cast-select">CHARACTER</label><select id="cast-select"><option value="all">All 10 characters</option>${CAST.map(c=>`<option value="${c.id}">${c.name}</option>`).join('')}</select><h1 id="cast-name"></h1><p id="cast-location"></p><label>VIEW</label><div class="cast-actions"><button data-view="hero">Hero</button><button data-view="front">Front</button><button data-view="side">Side</button><button data-view="back">Back</button></div><label for="cast-pose">ANIMATION</label><select id="cast-pose">${POSE_LIST.map(p=>`<option>${p}</option>`).join('')}</select><div class="cast-actions"><button id="cast-pause">Pause</button><button id="cast-shot">Save image</button></div><hr class="cast-rule"><span class="cast-kicker">Your reference sheet</span><a id="cast-reference-link" target="_blank" rel="noopener" style="display:block;padding:0;border:0;background:none"><img id="cast-reference" alt="Original character turnaround sheet"></a><p class="cast-caption">The 3D model is procedural: sculpted faces, hands, hair and cloth folds, built in code with vertex colours. Exact likeness, embroidery and textures still need an artist.</p><div class="cast-actions"><a id="cast-download" hidden>Download GLB</a><a href="/">Enter game</a></div><p class="cast-caption" id="cast-download-note" hidden>GLB downloads are not bundled with this build. Run <code>npx tsx scripts/export-reference-cast.ts</code> to generate them.</p>`;
  stage.innerHTML='<div class="cast-brand"><b>AHOY</b><p>THE CHARACTER DOCK</p></div><div class="cast-help">Drag to orbit · Scroll to zoom · Right-drag to pan</div>';
  if(params.get('ui')==='0')shell.classList.add('cast-noui');
  shell.append(stage,panel);document.body.append(shell);
  const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.15;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;stage.prepend(renderer.domElement);
  const scene=new T.Scene();scene.background=new T.Color('#9abfc6');scene.fog=new T.Fog('#9abfc6',28,80);
  const camera=new T.PerspectiveCamera(38,1,.03,150);
  const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.minDistance=1.4;controls.maxDistance=50;controls.maxPolarAngle=Math.PI*.49;
  // Neutral outdoor environment gives the new brass/leather surfaces broad, soft reflections.
  const environmentScene=new T.Scene(),environmentGeometry=new T.SphereGeometry(60,24,12);
  const ep=environmentGeometry.getAttribute('position'),environmentColors=new Float32Array(ep.count*3);
  const skyColor=new T.Color('#c8e0ef'),groundColor=new T.Color('#766955'),horizonColor=new T.Color('#ebdfc4');
  for(let i=0;i<ep.count;i++){const y=ep.getY(i)/60,c=horizonColor.clone().lerp(y>0?skyColor:groundColor,Math.pow(Math.abs(y),.55));environmentColors.set([c.r,c.g,c.b],i*3);}
  environmentGeometry.setAttribute('color',new T.BufferAttribute(environmentColors,3));
  const environmentMaterial=new T.MeshBasicMaterial({vertexColors:true,side:T.BackSide});
  environmentScene.add(new T.Mesh(environmentGeometry,environmentMaterial));
  const pmrem=new T.PMREMGenerator(renderer),environmentTarget=pmrem.fromScene(environmentScene,.08,.1,100,{size:128});
  scene.environment=environmentTarget.texture;scene.environmentIntensity=.5;
  pmrem.dispose();environmentGeometry.dispose();environmentMaterial.dispose();
  scene.add(new T.HemisphereLight('#e1f0ff','#605047',1.5));
  const sun=new T.DirectionalLight('#fff0dc',2.5);sun.position.set(-6,10,8);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-12,right:12,top:9,bottom:-9,near:.1,far:40});sun.shadow.bias=-.0002;sun.shadow.normalBias=.015;sun.shadow.radius=2;scene.add(sun);
  const fill=new T.DirectionalLight('#bddbe6',.65);fill.position.set(5,4,-6);scene.add(fill);
  const ocean=new T.Mesh(new T.PlaneGeometry(200,200),new T.MeshStandardMaterial({color:'#397e89',roughness:.35,metalness:.15}));ocean.rotation.x=-Math.PI/2;ocean.position.y=-.58;scene.add(ocean);
  const woods=['#ab8b62','#a48660','#b2936c'].map(woodMaterial);
  for(let j=0;j<28;j++){
    const geometry=surfaceUVs(new T.BoxGeometry(.27,.18,17),2.16),uv=geometry.getAttribute('uv');
    for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)+j*.37,uv.getY(i)+(j%8)*.125+.0625);
    const plank=new T.Mesh(geometry,woods[j%woods.length]);plank.rotation.y=Math.PI/2;plank.position.set(0,-.11,-3.8+j*.29);plank.receiveShadow=true;scene.add(plank);
  }
  const poleMat=woodMaterial('#67523b');
  for(const x of [-8,8])for(const z of [-3.5,3.5]){const pole=new T.Mesh(surfaceUVs(new T.CylinderGeometry(.12,.16,1.3,10)),poleMat);pole.position.set(x,-.1,z);pole.castShadow=true;scene.add(pole);}
  // Buildings sit on one continuous quay, with rooflines and recessed dark openings.
  const stone=new T.MeshStandardMaterial({color:'#a49a82',...surfaceMaps('stone'),roughness:.96,bumpScale:.03});
  const quay=new T.Mesh(surfaceUVs(new T.BoxGeometry(54,1.1,13)),stone);quay.position.set(0,-.55,-28);scene.add(quay);
  const walls=['#b9ab90','#c7b99c'].map(color=>new T.MeshStandardMaterial({color,roughness:.96}));
  const roofMat=new T.MeshStandardMaterial({color:'#665e52',roughness:.95}),openingMat=new T.MeshStandardMaterial({color:'#4a4a43',roughness:1});
  for(let i=0;i<10;i++){
    const x=-19+i*4,z=-25-(i%2)*3,h=2+(i%3)*.65;
    const building=new T.Mesh(new T.BoxGeometry(2.7,h,3),walls[i%2]);building.position.set(x,h/2,z);scene.add(building);
    const roofShape=new T.Shape();roofShape.moveTo(-1.5,0);roofShape.lineTo(0,1);roofShape.lineTo(1.5,0);roofShape.closePath();
    const roof=new T.Mesh(new T.ExtrudeGeometry(roofShape,{depth:3.3,bevelEnabled:false}),roofMat);roof.position.set(x,h,z-1.65);scene.add(roof);
    for(const dx of [-.65,.65]){const window=new T.Mesh(new T.PlaneGeometry(.43,.6),openingMat);window.position.set(x+dx,h*.65,z+1.505);scene.add(window);}
    const door=new T.Mesh(new T.PlaneGeometry(.6,1.15),openingMat);door.position.set(x,.575,z+1.51);scene.add(door);
  }
  const figures:Character[]=CAST.map(spec=>{
    const c=createCharacter({look:0,role:spec.role,owner:spec.owner,quality,referenceId:spec.id});
    c.root.traverse(o=>{if(o instanceof T.Mesh){o.castShadow=true;o.receiveShadow=true;}});scene.add(c.root);return c;
  });
  const select=panel.querySelector<HTMLSelectElement>('#cast-select')!;
  // The GLBs are optional artist downloads (Docker images leave them out). The server answers
  // unknown paths with index.html, so only trust a manifest that parses and lists the file.
  const glbs=new Set<string>();let glbsChecked=false;
  fetch('/models/reference-cast/manifest.json').then(r=>r.ok?r.json():[]).catch(()=>[])
    .then((m:unknown)=>{if(Array.isArray(m))for(const e of m)if(e&&typeof e.id==='string'&&e.file===`${e.id}.glb`)glbs.add(e.id);})
    .finally(()=>{glbsChecked=true;updateDownload();});
  let selected='all',playing=frozenAt===undefined,time=frozenAt??0,currentView='front';
  // Close-up framing follows a bone (name, bone-local offset to the part's centre, camera distance).
  const FOCUS:Record<string,{bones:string[],offset:[number,number,number],dist:number}>={
    head:{bones:['ahoy_head'],offset:[0,.23,.03],dist:.78},hands:{bones:['ahoy_hdL','ahoy_hdR'],offset:[0,-.07,.01],dist:1.3},
    handL:{bones:['ahoy_hdL'],offset:[0,-.07,.01],dist:.5},handR:{bones:['ahoy_hdR'],offset:[0,-.07,.01],dist:.5},
    torso:{bones:['ahoy_chest'],offset:[0,.02,0],dist:1.75},cane:{bones:['ahoy_hdR'],offset:[0,-.42,.06],dist:1.5},feet:{bones:['ahoy_ftL','ahoy_ftR'],offset:[0,-.04,.06],dist:1.25},
  };
  const focus=FOCUS[focusName],focusTarget=new T.Vector3(),_fp=new T.Vector3();
  const viewAngle=(which:string)=>which==='side'?Math.PI/2:which==='back'?Math.PI:which==='hero'?.38:which==='threeq'?.75:0;
  function frameFocus() {
    if(!focus)return false;
    const fig=figures[Math.max(0,CAST.findIndex(c=>c.id===selected))];
    fig.root.updateMatrixWorld(true);focusTarget.set(0,0,0);let n=0;
    for(const name of focus.bones){const b=fig.root.getObjectByName(name);if(!b)continue;focusTarget.add(b.localToWorld(_fp.set(...focus.offset)));n++;}
    if(!n)return false;focusTarget.divideScalar(n);
    const a=viewAngle(currentView);controls.target.copy(focusTarget);
    camera.position.set(focusTarget.x+Math.sin(a)*focus.dist,focusTarget.y+focus.dist*.12,focusTarget.z+Math.cos(a)*focus.dist);camera.lookAt(focusTarget);return true;
  }
  function view(which:string) {
    currentView=which;
    const all=selected==='all',dist=all?Math.max(23,8.2/(Math.tan(T.MathUtils.degToRad(19))*camera.aspect))/Math.max(1,Number(params.get('zoom')??1)):4.5,target=new T.Vector3(0,all?1:1.05,0);
    controls.target.copy(target);
    const angle=viewAngle(which);
    camera.position.set(Math.sin(angle)*dist,all?5:1.7,Math.cos(angle)*dist);controls.update();
  }
  function updateDownload() {
    const download=panel.querySelector<HTMLAnchorElement>('#cast-download')!,note=panel.querySelector<HTMLElement>('#cast-download-note')!;
    const id=selected==='all'?undefined:selected,ready=!!id&&glbs.has(id);
    download.hidden=!ready;note.hidden=!id||ready||!glbsChecked;
    if(ready){download.href=`/models/reference-cast/${id}.glb`;download.download=`${id}.glb`;}
  }
  function choose() {
    selected=select.value;const spec=CAST.find(c=>c.id===selected);
    figures.forEach((f,i)=>{f.root.visible=!spec||CAST[i].id===selected;f.root.position.set(spec?0:(i-(CAST.length-1)/2)*1.48,0,0);});
    panel.querySelector('#cast-name')!.textContent=spec?.name??'The complete cast';
    panel.querySelector('#cast-location')!.textContent=spec?.location??'1 player captain · 4 faction characters · 5 NPCs';
    const ref=panel.querySelector<HTMLImageElement>('#cast-reference')!,link=panel.querySelector<HTMLAnchorElement>('#cast-reference-link')!;
    ref.hidden=!spec;link.hidden=!spec;updateDownload();
    if(spec){ref.src=`/character-references/${spec.id}.png`;ref.alt=`${spec.name}: original hero, front, side and back reference`;link.href=ref.src;}
    view(spec?'hero':'front');
  }
  select.onchange=choose;
  panel.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(b=>b.onclick=()=>view(b.dataset.view!));
  panel.querySelector<HTMLSelectElement>('#cast-pose')!.onchange=e=>{const pose=(e.target as HTMLSelectElement).value as Pose;figures.forEach(c=>c.setPose(pose));};
  panel.querySelector<HTMLButtonElement>('#cast-pause')!.onclick=e=>{playing=!playing;(e.target as HTMLButtonElement).textContent=playing?'Pause':'Play';};
  panel.querySelector<HTMLButtonElement>('#cast-shot')!.onclick=()=>{renderer.render(scene,camera);const a=document.createElement('a');a.download=`ahoy-${selected}.png`;a.href=renderer.domElement.toDataURL('image/png');a.click();};
  const resize=()=>{const w=stage.clientWidth,h=stage.clientHeight;renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();view(currentView);};new ResizeObserver(resize).observe(stage);resize();
  const idParam=params.get('id');if(idParam&&(idParam==='all'||CAST.some(c=>c.id===idParam)))select.value=idParam;
  choose();
  const poseParam=params.get('pose') as Pose|null;
  if(poseParam&&poseParam in POSES){panel.querySelector<HTMLSelectElement>('#cast-pose')!.value=poseParam;figures.forEach(c=>{c.setPose(poseParam);c.update(1,time);});}
  const viewParam=params.get('view');if(viewParam)view(viewParam);
  (window as unknown as {__castReady?:boolean}).__castReady=true;
  const clock=new T.Timer();renderer.setAnimationLoop(stamp=>{clock.update(stamp);const dt=Math.min(clock.getDelta(),.05);if(playing)time+=dt;for(const f of figures)if(f.root.visible)f.update(playing?dt:0,time);if(!frameFocus())controls.update();renderer.render(scene,camera);});
}
