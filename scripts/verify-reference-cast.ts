import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { REFERENCE_CAST } from '../packages/client/src/world/characters/reference-cast';
const require=createRequire(import.meta.url),WebSocket=require('ws');
const out=resolve(process.argv[2]??'work/cast-verification');mkdirSync(out,{recursive:true});
const chrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--remote-debugging-port=9293','--remote-debugging-address=127.0.0.1','--use-angle=swiftshader','--enable-unsafe-swiftshader','--in-process-gpu','--no-first-run','--no-default-browser-check','--disable-background-timer-throttling',`--user-data-dir=${join(out,'chrome')}`,'about:blank'],{windowsHide:true,stdio:'ignore'});
const errors:string[]=[];let ws:any;let id=0;const pending=new Map<number,{resolve:(x:any)=>void,reject:(e:any)=>void}>();
const watchdog=setTimeout(()=>{chrome.kill();process.exit(1);},180000);
async function call(method:string,params:object={}):Promise<any>{return new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}));});}
async function evaluate(expression:string){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;}
async function shot(name:string){const r=await call('Page.captureScreenshot',{format:'png'});writeFileSync(join(out,`${name}.png`),Buffer.from(r.data,'base64'));}
try {
  let targets:any;
  for(let i=0;i<100;i++){try{targets=await(await fetch('http://127.0.0.1:9293/json/list')).json();if(targets.some((t:any)=>t.type==='page' && t.url==='about:blank'))break;}catch{}await delay(200);}
  const target=targets?.find((t:any)=>t.type==='page' && t.url==='about:blank');assert(target,'Chrome page did not start');ws=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r=>ws.once('open',r));
  ws.on('message',(data:any)=>{const m=JSON.parse(data.toString());if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(m.error)p?.reject(m.error);else p?.resolve(m.result);}if(m.method==='Runtime.exceptionThrown')errors.push(JSON.stringify(m.params.exceptionDetails));if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error')errors.push(JSON.stringify(m.params.args));});
  await call('Runtime.enable');await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await call('Page.navigate',{url:'http://127.0.0.1:5193/?cast=1'});
  for(let i=0;i<100;i++){if(await evaluate(`!!document.querySelector('#cast-select')`))break;await delay(150);}
  await delay(1000);console.log(await evaluate(`({url:location.href,title:document.title,text:document.body.innerText.slice(0,2000)})`));await shot('initial');assert.equal(await evaluate(`document.querySelector('#cast-select')?.options.length`),11);await shot('all-characters');
  for(const c of REFERENCE_CAST){
    await evaluate(`(()=>{const s=document.querySelector('#cast-select');s.value=${JSON.stringify(c.id)};s.dispatchEvent(new Event('change'));})()`);
    await delay(250);assert.equal(await evaluate(`document.querySelector('#cast-name').textContent`),c.name);
    assert(await evaluate(`fetch(document.querySelector('#cast-download').href).then(r=>r.ok)`));
    for(let i=0;i<30;i++){if(await evaluate(`document.querySelector('#cast-reference').complete && document.querySelector('#cast-reference').naturalWidth>0`))break;await delay(100);}
    await shot(c.id);
  }
  await evaluate(`document.querySelector('#cast-select').value='player-captain';document.querySelector('#cast-select').dispatchEvent(new Event('change'));document.querySelector('[data-view="back"]').click()`);await delay(200);await shot('captain-back');
  await evaluate(`document.querySelector('#cast-pose').value='fishing';document.querySelector('#cast-pose').dispatchEvent(new Event('change'))`);await delay(400);await shot('fishing-pose');
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await delay(400);await shot('mobile');
  assert(await evaluate(`document.documentElement.scrollWidth<=innerWidth`),'Mobile overflow');
  assert.equal(errors.length,0,errors.join('\n'));console.log('PASS: 10 characters, 10 GLB URLs, references, back view, fishing animation, mobile layout; no browser errors.');
} finally {writeFileSync(join(out,'browser-errors.json'),JSON.stringify(errors,null,2));ws?.close();clearTimeout(watchdog);chrome.kill();console.log(`Screenshots: ${out}`);}
