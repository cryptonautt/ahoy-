// Prepares the domestic-animal models for the web. Reads the original Sketchfab GLBs from the repo root (left untouched) and writes
// packages/client/public/models/animals/{dog,rat,horse}.glb:
//   dog.glb   'German Shepherd Rig' (Puppies4life, CC-BY-4.0): body and head textures re-encoded from 1.3 MB PNGs to JPEG, the fur-card
//             mask shrunk to 512 px (keeps its alpha). Geometry, skeleton and materials untouched.
//   rat.glb   'Low poly Realistic Rat 3d model free' (iRahulRajput, CC-BY-4.0): the 1024 px JPEG re-encoded at 768 px.
//   horse.glb 'Horse Walk' (Amitesh Nandan, CC-BY-ND-4.0): a BYTE-FOR-BYTE COPY. The licence forbids derivatives, so nothing in this
//             file is resized, re-encoded or edited.
// Textures are downscaled with the locally installed headless Chromium (canvas), as scripts/optimize-tiger.mjs does. No installs.
// Usage: node scripts/optimize-domestic.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const OUT = path.join(root, 'packages/client/public/models/animals');
// image index -> { max (longest side px), type, q }
const JOBS = {
  'german_shepherd_rig.glb': { out: 'dog.glb', images: { 0: { max: 1024, type: 'image/jpeg', q: 0.86 }, 1: { max: 1024, type: 'image/jpeg', q: 0.86 }, 2: { max: 512, type: 'image/png' } } },
  'low_poly_realistic_rat_3d_model_free.glb': { out: 'rat.glb', images: { 0: { max: 768, type: 'image/jpeg', q: 0.86 } } },
};

function readGlb(file) {
  const b = fs.readFileSync(file), jl = b.readUInt32LE(12);
  return { json: JSON.parse(b.toString('utf8', 20, 20 + jl)), bin: b.subarray(28 + jl, 28 + jl + b.readUInt32LE(20 + jl)) };
}
function writeGlb(file, json, bin) {
  let js = Buffer.from(JSON.stringify(json), 'utf8'); js = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
  const bp = Buffer.concat([bin, Buffer.alloc((4 - bin.length % 4) % 4, 0)]);
  const head = Buffer.alloc(12); head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bp.length, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(js.length, 0); jh.write('JSON', 4, 'latin1');
  const bh = Buffer.alloc(8); bh.writeUInt32LE(bp.length, 0); bh.write('BIN\0', 4, 'latin1');
  fs.writeFileSync(file, Buffer.concat([head, jh, js, bh, bp]));
}
function findChrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const base = path.join(os.homedir(), '.cache/ms-playwright');
  if (!fs.existsSync(base)) return null;
  for (const d of fs.readdirSync(base).sort().reverse()) for (const rel of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux64/chrome']) { const p = path.join(base, d, rel); if (fs.existsSync(p)) return p; }
  return null;
}
function resize(src, specs) {
  const chrome = findChrome();
  if (!chrome) { console.warn('no local Chromium: textures kept'); return new Map(); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'domestic-tex-'));
  try {
    const jobs = [];
    for (const [i, spec] of Object.entries(specs)) {
      const im = src.json.images[i], v = src.json.bufferViews[im.bufferView], file = `img${i}.${im.mimeType === 'image/png' ? 'png' : 'jpg'}`;
      fs.writeFileSync(path.join(dir, file), src.bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
      jobs.push({ i, file, ...spec });
    }
    fs.writeFileSync(path.join(dir, 'job.html'), `<!doctype html><pre id="o">pending</pre><script>
const jobs=${JSON.stringify(jobs)};const out={};const el=document.getElementById('o');
function next(k){if(k>=jobs.length){el.textContent='RESULT'+JSON.stringify(out)+'END';return;}
const j=jobs[k],img=new Image();img.onerror=()=>{el.textContent='ERROR loading '+j.file;};
img.onload=()=>{try{const s=Math.min(1,j.max/Math.max(img.naturalWidth,img.naturalHeight));const w=Math.max(1,Math.round(img.naturalWidth*s)),h=Math.max(1,Math.round(img.naturalHeight*s));
const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';g.drawImage(img,0,0,w,h);
out[j.i]={url:c.toDataURL(j.type,j.q),w,h};next(k+1);}catch(e){el.textContent='ERROR '+e;}};img.src=j.file;}
next(0);</script>`);
    const dom = execFileSync(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--allow-file-access-from-files', '--virtual-time-budget=120000', '--dump-dom', 'file://' + path.join(dir, 'job.html')], { maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], timeout: 300000 }).toString();
    const m = /RESULT(\{.*\})END/s.exec(dom);
    if (!m) { console.warn('Chromium returned nothing: textures kept'); return new Map(); }
    const map = new Map();
    for (const [i, r] of Object.entries(JSON.parse(m[1]))) { const mt = /^data:([^;]+);base64,(.*)$/s.exec(r.url); if (mt) map.set(Number(i), { bytes: Buffer.from(mt[2], 'base64'), mime: mt[1], w: r.w, h: r.h }); }
    return map;
  } catch (e) { console.warn('Chromium failed: ' + String(e.message).split('\n')[0]); return new Map(); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

fs.mkdirSync(OUT, { recursive: true });
for (const [srcName, job] of Object.entries(JOBS)) {
  const file = path.join(root, srcName);
  if (!fs.existsSync(file)) { console.warn(`${srcName}: not found, skipped`); continue; }
  const src = readGlb(file), tex = resize(src, job.images);
  // rebuild the binary chunk: every buffer view in order, the replaced images swapped in
  const repl = new Map();
  for (const [i, t] of tex) { const im = src.json.images[i]; repl.set(im.bufferView, t.bytes); im.mimeType = t.mime; }
  const parts = []; let off = 0;
  src.json.bufferViews.forEach((v, k) => {
    const data = repl.get(k) ?? src.bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    const pad = (4 - off % 4) % 4; if (pad) { parts.push(Buffer.alloc(pad)); off += pad; }
    v.byteOffset = off; v.byteLength = data.length; parts.push(data); off += data.length;
  });
  src.json.buffers[0].byteLength = off;
  src.json.asset = { ...src.json.asset, generator: `${src.json.asset?.generator ?? ''} | textures downscaled by ahoy scripts/optimize-domestic.mjs`.trim() };
  writeGlb(path.join(OUT, job.out), src.json, Buffer.concat(parts));
  console.log(`${job.out}: ${(fs.statSync(file).size / 1048576).toFixed(2)} MB -> ${(fs.statSync(path.join(OUT, job.out)).size / 1048576).toFixed(2)} MB`);
}
// the horse is copied untouched (CC-BY-ND-4.0: no derivatives)
const horse = path.join(root, 'horse_walk.glb');
if (fs.existsSync(horse)) { fs.copyFileSync(horse, path.join(OUT, 'horse.glb')); console.log(`horse.glb: byte-for-byte copy, ${(fs.statSync(horse).size / 1048576).toFixed(2)} MB`); }
