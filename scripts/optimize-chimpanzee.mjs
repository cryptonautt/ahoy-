// Prepares the chimpanzee for the web. Reads the original "Chimpanzee monkey 3D model free" GLB (one static mesh, one 4096x4096
// JPEG base-colour texture, 5 MB; left untouched in the repo root) and writes packages/client/public/models/animals/chimpanzee.glb
// with the SAME mesh and the texture downscaled (default 1536 px, JPEG 0.86) through the locally installed headless Chromium
// (canvas resize, as scripts/optimize-tiger.mjs does). Nothing is installed. If no Chromium is found the texture is kept as is.
// Usage: node scripts/optimize-chimpanzee.mjs [--src=<file.glb>] [--max=1536]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const args = Object.fromEntries(process.argv.slice(2).map(a => { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); return m ? [m[1], m[2] ?? true] : [a, true]; }));
const root = new URL('..', import.meta.url).pathname;
const SRC = args.src ?? path.join(root, 'chimpanzee-monkey-3d-model-free/source/74dad3ed-72ed-4500-a6f0-a25c89325f2c_glb.glb');
const OUT = path.join(root, 'packages/client/public/models/animals/chimpanzee.glb');
const MAX = Number(args.max ?? 1536);

const b = fs.readFileSync(SRC);
if (b.toString('latin1', 0, 4) !== 'glTF') throw new Error('not a GLB');
const jl = b.readUInt32LE(12), json = JSON.parse(b.toString('utf8', 20, 20 + jl)), bl = b.readUInt32LE(20 + jl), bin = b.subarray(28 + jl, 28 + jl + bl);

function findChrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const base = path.join(os.homedir(), '.cache/ms-playwright');
  if (!fs.existsSync(base)) return null;
  for (const d of fs.readdirSync(base).sort().reverse())
    for (const rel of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux64/chrome']) { const p = path.join(base, d, rel); if (fs.existsSync(p)) return p; }
  return null;
}
function resize(bytes, mime) {
  const chrome = findChrome();
  if (!chrome) { console.warn('no local Chromium; texture kept'); return null; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chimp-tex-'));
  try {
    fs.writeFileSync(path.join(dir, 'in.jpg'), bytes);
    fs.writeFileSync(path.join(dir, 'job.html'), `<!doctype html><pre id="o">pending</pre><script>
const img=new Image(),el=document.getElementById('o');
img.onerror=()=>{el.textContent='ERROR'};
img.onload=()=>{const s=Math.min(1,${MAX}/Math.max(img.naturalWidth,img.naturalHeight)),w=Math.round(img.naturalWidth*s),h=Math.round(img.naturalHeight*s);
const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');g.imageSmoothingQuality='high';g.drawImage(img,0,0,w,h);
el.textContent='RESULT'+c.toDataURL('image/jpeg',0.86)+'~~~';};
img.src='in.jpg';</script>`);
    const dom = execFileSync(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--allow-file-access-from-files', '--virtual-time-budget=60000', '--dump-dom', 'file://' + path.join(dir, 'job.html')],
      { maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], timeout: 180000 }).toString();
    const m = /RESULTdata:image\/jpeg;base64,([^<~]*)~~~/s.exec(dom);
    return m ? Buffer.from(m[1], 'base64') : null;
  } catch (e) { console.warn('Chromium failed:', String(e.message).split('\n')[0]); return null; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const im = json.images[0], v0 = json.bufferViews[im.bufferView];
const orig = bin.subarray(v0.byteOffset ?? 0, (v0.byteOffset ?? 0) + v0.byteLength);
const small = resize(orig, im.mimeType);
const img = small && small.length < orig.length ? small : orig;
console.log(`texture ${(orig.length / 1024).toFixed(0)} KB -> ${(img.length / 1024).toFixed(0)} KB`);
// Repack the buffer: every view in order, 4-byte aligned, the image view replaced.
const parts = []; let off = 0;
json.bufferViews.forEach((v, i) => {
  const data = i === im.bufferView ? img : bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
  const pad = (4 - off % 4) % 4; if (pad) { parts.push(Buffer.alloc(pad)); off += pad; }
  v.byteOffset = off; v.byteLength = data.length; parts.push(data); off += data.length;
});
const nb = Buffer.concat([...parts, Buffer.alloc((4 - off % 4) % 4)]);
json.buffers[0].byteLength = nb.length;
json.asset = { version: '2.0', generator: 'ahoy scripts/optimize-chimpanzee.mjs (from the original GLB, texture downscaled)' };
let js = Buffer.from(JSON.stringify(json), 'utf8'); js = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
const head = Buffer.alloc(12); head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + nb.length, 8);
const jh = Buffer.alloc(8); jh.writeUInt32LE(js.length, 0); jh.write('JSON', 4, 'latin1');
const bh = Buffer.alloc(8); bh.writeUInt32LE(nb.length, 0); bh.write('BIN\0', 4, 'latin1');
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, Buffer.concat([head, jh, js, bh, nb]));
console.log(`${OUT}: ${(fs.statSync(OUT).size / 1048576).toFixed(2)} MB`);
