// Shrinks the Siberian tiger for the web. Reads the original Sketchfab GLB (42 MB, left untouched) and writes two files into
// packages/client/public/models/animals/:
//   siberian_tiger.glb       the base tiger: body, eyes, tongue, whiskers, skeleton and the five clips (01_Idle .. 05_Roar)
//   siberian_tiger_fur.glb   ONLY the fur cards (+ the same skeleton so the skin matches), thinned to a fraction of the cards;
//                            loaded lazily, only on 'high' quality, and drawn only on tigers near the camera.
// What it does: (1) splits the 398,640-vertex `tiger_fur_cards` mesh out of the base file; (2) thins the fur cards by keeping a
// pseudo-random fraction of the connected card components (default 25%); (3) downscales the textures with the locally installed
// headless Chromium (canvas resize; skipped, with a warning, if no Chromium is found or it fails); (4) drops every accessor,
// buffer view, image and material the output no longer uses. No packages are installed; Node and Chromium only.
// Usage: node scripts/optimize-tiger.mjs [--src=<file.glb>] [--fur-keep=0.25] [--no-resize]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const args = Object.fromEntries(process.argv.slice(2).map(a => { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); return m ? [m[1], m[2] ?? true] : [a, true]; }));
const root = new URL('..', import.meta.url).pathname;
const SRC = args.src ?? path.join(root, 'siberian-tiger-rigged-animated-fur-amur 4/source/siberian_tiger_v3_sketchfab.glb');
const OUT = path.join(root, 'packages/client/public/models/animals');
const FUR_KEEP = Number(args['fur-keep'] ?? 0.25);

// Target size (longest side, px) and encoding of each texture, by image name.
const TEX = {
  tiger_body_normal: { max: 2048, type: 'image/jpeg', q: 0.92 },
  tiger_body_basecolor: { max: 2048, type: 'image/jpeg', q: 0.88 },
  tiger_body_roughness: { max: 1024, type: 'image/jpeg', q: 0.85 },
  tiger_eye_basecolor: { max: 512, type: 'image/jpeg', q: 0.9 },
  tiger_eye_roughness: { max: 128, type: 'image/jpeg', q: 0.9 },
  tiger_tongue_basecolor: { max: 512, type: 'image/jpeg', q: 0.9 },
  tiger_tongue_roughness: { max: 256, type: 'image/jpeg', q: 0.85 },
  tiger_fur_cards: { max: 1024, type: 'image/png' },   // keeps alpha
};

// ───────── GLB io ─────────
function readGlb(file) {
  const b = fs.readFileSync(file);
  if (b.toString('latin1', 0, 4) !== 'glTF') throw new Error('not a GLB');
  const jl = b.readUInt32LE(12);
  const json = JSON.parse(b.toString('utf8', 20, 20 + jl));
  const bl = b.readUInt32LE(20 + jl);
  return { json, bin: b.subarray(28 + jl, 28 + jl + bl) };
}
function writeGlb(file, json, bin) {
  let js = Buffer.from(JSON.stringify(json), 'utf8');
  js = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
  const bp = Buffer.concat([bin, Buffer.alloc((4 - bin.length % 4) % 4, 0)]);
  const head = Buffer.alloc(12); head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bp.length, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(js.length, 0); jh.write('JSON', 4, 'latin1');
  const bh = Buffer.alloc(8); bh.writeUInt32LE(bp.length, 0); bh.write('BIN\0', 4, 'latin1');
  fs.writeFileSync(file, Buffer.concat([head, jh, js, bh, bp]));
}
const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
function readAcc(src, i) {
  const a = src.json.accessors[i], v = src.json.bufferViews[a.bufferView], C = COMP[a.componentType], n = NCOMP[a.type];
  const off = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), len = a.count * n * C.BYTES_PER_ELEMENT;
  if (v.byteStride && v.byteStride !== n * C.BYTES_PER_ELEMENT) throw new Error('interleaved accessor not handled');
  return { a, n, C, data: new C(src.bin.buffer.slice(src.bin.byteOffset + off, src.bin.byteOffset + off + len)) };
}
/** Append a typed array as a new buffer view + accessor; returns the accessor index. */
function addAcc(src, arr, type, componentType, target, minmax) {
  const bytes = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
  const pad = (4 - src.bin.length % 4) % 4;
  const off = src.bin.length + pad;
  src.bin = Buffer.concat([src.bin, Buffer.alloc(pad), bytes]);
  src.json.bufferViews.push({ buffer: 0, byteOffset: off, byteLength: bytes.length, target });
  const acc = { bufferView: src.json.bufferViews.length - 1, componentType, count: arr.length / NCOMP[type], type };
  if (minmax) { acc.min = minmax.min; acc.max = minmax.max; }
  src.json.accessors.push(acc);
  return src.json.accessors.length - 1;
}

// ───────── Fur thinning ─────────
const hash32 = x => { x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); return (x ^ (x >>> 16)) >>> 0; };
function thinFur(src, mesh, keep) {
  const prim = mesh.primitives[0], at = prim.attributes;
  const idx = readAcc(src, prim.indices).data, nV = src.json.accessors[at.POSITION].count;
  const uf = new Int32Array(nV).map((_, i) => i);
  const find = x => { while (uf[x] !== x) { uf[x] = uf[uf[x]]; x = uf[x]; } return x; };
  for (let t = 0; t < idx.length; t += 3) { const a = find(idx[t]), b = find(idx[t + 1]), c = find(idx[t + 2]); uf[b] = a; uf[find(c)] = a; }
  const comps = new Map();
  for (let v = 0; v < nV; v++) { const r = find(v); comps.set(r, (comps.get(r) ?? 0) + 1); }
  const sizes = [...comps.values()].sort((a, b) => b - a);
  console.log(`fur: ${nV} vertices, ${idx.length / 3} triangles, ${comps.size} connected cards (largest ${sizes[0]} vertices, median ${sizes[sizes.length >> 1]})`);
  if (sizes[0] > nV * 0.2) { console.warn('fur: one component is more than 20% of the mesh; not thinning'); return; }
  const keepRoot = r => hash32(r * 2654435761 >>> 0) / 4294967296 < keep;
  const remap = new Int32Array(nV).fill(-1); let nn = 0;
  const outIdx = [];
  for (let t = 0; t < idx.length; t += 3) {
    if (!keepRoot(find(idx[t]))) continue;
    for (let k = 0; k < 3; k++) { const v = idx[t + k]; if (remap[v] < 0) remap[v] = nn++; outIdx.push(remap[v]); }
  }
  const attrs = {};
  for (const [name, ai] of Object.entries(at)) {
    const { n, C, data } = readAcc(src, ai), out = new C(nn * n);
    for (let v = 0; v < nV; v++) if (remap[v] >= 0) for (let k = 0; k < n; k++) out[remap[v] * n + k] = data[v * n + k];
    let mm;
    if (name === 'POSITION') { const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (let v = 0; v < nn; v++) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], out[v * 3 + k]); mx[k] = Math.max(mx[k], out[v * 3 + k]); } mm = { min: mn, max: mx }; }
    if (name === 'WEIGHTS_0' && C === Float32Array) {   // 16 -> 4 bytes a vertex: normalised unsigned bytes, summing to exactly 255
      const q = new Uint8Array(nn * 4);
      for (let v = 0; v < nn; v++) {
        let sum = 0, big = 0; for (let k = 0; k < 4; k++) { q[v * 4 + k] = Math.round(out[v * 4 + k] * 255); sum += q[v * 4 + k]; if (out[v * 4 + k] > out[v * 4 + big]) big = k; }
        q[v * 4 + big] += 255 - sum;
      }
      attrs[name] = addAcc(src, q, 'VEC4', 5121, 34962); src.json.accessors[attrs[name]].normalized = true; continue;
    }
    attrs[name] = addAcc(src, out, src.json.accessors[ai].type, src.json.accessors[ai].componentType, 34962, mm);
  }
  prim.attributes = attrs;
  prim.indices = addAcc(src, nn < 65536 ? new Uint16Array(outIdx) : new Uint32Array(outIdx), 'SCALAR', nn < 65536 ? 5123 : 5125, 34963);
  console.log(`fur: kept ${(keep * 100).toFixed(0)}% of the cards: ${nn} vertices, ${outIdx.length / 3} triangles`);
}

// ───────── Packing a subset ─────────
function walkTextureRefs(o, fn) {
  if (Array.isArray(o)) { o.forEach(x => walkTextureRefs(x, fn)); return; }
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (/Texture$/.test(k) && v && typeof v.index === 'number') fn(v); else walkTextureRefs(v, fn); }
}
/** A new GLB json+bin holding only `keepMeshes` (by name), optionally the animations, and what they use. */
function pack(src, keepMeshes, withAnims, imageBytes) {
  const j = structuredClone(src.json);
  const meshMap = new Map(); const meshes = [];
  j.meshes.forEach((m, i) => { if (keepMeshes.has(m.name)) { meshMap.set(i, meshes.length); meshes.push(m); } });
  for (const n of j.nodes) if (n.mesh !== undefined) { if (meshMap.has(n.mesh)) n.mesh = meshMap.get(n.mesh); else { delete n.mesh; delete n.skin; } }
  j.meshes = meshes;
  const matMap = new Map(), mats = [];
  for (const m of meshes) for (const p of m.primitives) if (p.material !== undefined) { if (!matMap.has(p.material)) { matMap.set(p.material, mats.length); mats.push(j.materials[p.material]); } p.material = matMap.get(p.material); }
  j.materials = mats;
  const texMap = new Map(), texs = [];
  walkTextureRefs(j.materials, r => { if (!texMap.has(r.index)) { texMap.set(r.index, texs.length); texs.push(j.textures[r.index]); } r.index = texMap.get(r.index); });
  j.textures = texs;
  const imgMap = new Map(), imgs = [], smpMap = new Map(), smps = [];
  for (const t of texs) {
    if (!imgMap.has(t.source)) { imgMap.set(t.source, imgs.length); imgs.push({ ...j.images[t.source], __old: t.source }); }
    t.source = imgMap.get(t.source);
    if (t.sampler !== undefined) { if (!smpMap.has(t.sampler)) { smpMap.set(t.sampler, smps.length); smps.push(j.samplers[t.sampler]); } t.sampler = smpMap.get(t.sampler); }
  }
  j.images = imgs; j.samplers = smps;
  if (!withAnims) delete j.animations;
  // accessors
  const accMap = new Map(), accs = [];
  const useAcc = i => { if (i === undefined) return undefined; if (!accMap.has(i)) { accMap.set(i, accs.length); accs.push(j.accessors[i]); } return accMap.get(i); };
  for (const m of meshes) for (const p of m.primitives) {
    for (const k of Object.keys(p.attributes)) p.attributes[k] = useAcc(p.attributes[k]);
    p.indices = useAcc(p.indices);
  }
  for (const s of j.skins ?? []) s.inverseBindMatrices = useAcc(s.inverseBindMatrices);
  for (const a of j.animations ?? []) for (const s of a.samplers) { s.input = useAcc(s.input); s.output = useAcc(s.output); }
  // buffer views
  const bvMap = new Map(), bvs = [];
  const useBv = i => { if (!bvMap.has(i)) { bvMap.set(i, bvs.length); bvs.push(j.bufferViews[i]); } return bvMap.get(i); };
  for (const a of accs) a.bufferView = useBv(a.bufferView);
  for (const im of imgs) { const old = im.__old; delete im.__old; if (imageBytes?.has(old)) { im.__bytes = imageBytes.get(old); im.mimeType = imageBytes.get(old).mime; } else im.bufferView = useBv(im.bufferView); }
  j.accessors = accs;
  const parts = []; let off = 0;
  const put = bytes => { const pad = (4 - off % 4) % 4; if (pad) { parts.push(Buffer.alloc(pad)); off += pad; } parts.push(bytes); const o = off; off += bytes.length; return o; };
  const newBvs = bvs.map(v => { const o = put(src.bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)); return { ...v, buffer: 0, byteOffset: o }; });
  for (const im of imgs) if (im.__bytes) { const bytes = im.__bytes.bytes; const o = put(bytes); newBvs.push({ buffer: 0, byteOffset: o, byteLength: bytes.length }); im.bufferView = newBvs.length - 1; delete im.__bytes; }
  j.bufferViews = newBvs;
  const bin = Buffer.concat(parts);
  j.buffers = [{ byteLength: bin.length }];
  const text = JSON.stringify(j.materials);
  j.extensionsUsed = (j.extensionsUsed ?? []).filter(e => text.includes(`"${e}"`));
  if (!j.extensionsUsed.length) delete j.extensionsUsed;
  j.asset = { version: '2.0', generator: 'ahoy scripts/optimize-tiger.mjs (from the original Sketchfab export)' };
  return { json: j, bin };
}

// ───────── Texture downscale via headless Chromium ─────────
function findChrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const base = path.join(os.homedir(), '.cache/ms-playwright');
  if (!fs.existsSync(base)) return null;
  for (const d of fs.readdirSync(base).sort().reverse()) {
    for (const rel of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux64/chrome']) {
      const p = path.join(base, d, rel); if (fs.existsSync(p)) return p;
    }
  }
  return null;
}
function resizeImages(src, names) {
  const chrome = findChrome();
  if (!chrome) { console.warn('textures: no local Chromium found; textures are kept as they are'); return null; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiger-tex-'));
  try {
    const jobs = [];
    src.json.images.forEach((im, i) => {
      const spec = TEX[im.name]; if (!spec) return;
      const v = src.json.bufferViews[im.bufferView];
      const file = `img${i}.${im.mimeType === 'image/png' ? 'png' : 'jpg'}`;
      fs.writeFileSync(path.join(dir, file), src.bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
      jobs.push({ i, file, ...spec });
    });
    fs.writeFileSync(path.join(dir, 'job.html'), `<!doctype html><pre id="o">pending</pre><script>
const jobs=${JSON.stringify(jobs)};const out={};
const el=document.getElementById('o');
function next(k){
  if(k>=jobs.length){el.textContent='RESULT'+JSON.stringify(out)+'END';return;}
  const j=jobs[k],img=new Image();
  img.onerror=()=>{el.textContent='ERROR loading '+j.file;};
  img.onload=()=>{try{
    const s=Math.min(1,j.max/Math.max(img.naturalWidth,img.naturalHeight));const w=Math.max(1,Math.round(img.naturalWidth*s)),h=Math.max(1,Math.round(img.naturalHeight*s));
    const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';g.drawImage(img,0,0,w,h);
    out[j.i]={url:c.toDataURL(j.type,j.q),w,h,from:[img.naturalWidth,img.naturalHeight]};next(k+1);
  }catch(e){el.textContent='ERROR '+e;}};
  img.src=j.file;
}
next(0);
</script>`);
    const dom = execFileSync(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--allow-file-access-from-files', '--virtual-time-budget=120000', '--dump-dom', 'file://' + path.join(dir, 'job.html')],
      { maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], timeout: 300000 }).toString();
    const m = /RESULT(\{.*\})END/s.exec(dom);
    if (!m) { console.warn('textures: Chromium did not return images (' + dom.slice(0, 200).replace(/\s+/g, ' ') + '); textures are kept as they are'); return null; }
    const res = JSON.parse(m[1]), map = new Map();
    for (const [i, r] of Object.entries(res)) {
      const mt = /^data:([^;]+);base64,(.*)$/s.exec(r.url); if (!mt) continue;
      const bytes = Buffer.from(mt[2], 'base64'), im = src.json.images[i], v = src.json.bufferViews[im.bufferView];
      console.log(`  ${im.name}: ${r.from.join('x')} ${(v.byteLength / 1024).toFixed(0)} KB -> ${r.w}x${r.h} ${mt[1].split('/')[1]} ${(bytes.length / 1024).toFixed(0)} KB`);
      map.set(Number(i), { bytes, mime: mt[1] });
    }
    return map;
  } catch (e) {
    console.warn('textures: Chromium could not run (' + String(e.message).split('\n')[0] + '); textures are kept as they are');
    return null;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ───────── Main ─────────
const src = readGlb(SRC);
console.log(`source ${SRC}: ${(fs.statSync(SRC).size / 1048576).toFixed(1)} MB`);
const furMesh = src.json.meshes.find(m => m.name === 'tiger_fur_cards');
if (!furMesh) throw new Error('no tiger_fur_cards mesh');
if (FUR_KEEP < 1) thinFur(src, furMesh, FUR_KEEP);
const tex = args['no-resize'] ? null : resizeImages(src);
fs.mkdirSync(OUT, { recursive: true });
const baseNames = new Set(src.json.meshes.map(m => m.name).filter(n => n !== 'tiger_fur_cards'));
const base = pack(src, baseNames, true, tex);
writeGlb(path.join(OUT, 'siberian_tiger.glb'), base.json, base.bin);
const fur = pack(src, new Set(['tiger_fur_cards']), false, tex);
writeGlb(path.join(OUT, 'siberian_tiger_fur.glb'), fur.json, fur.bin);
for (const f of ['siberian_tiger.glb', 'siberian_tiger_fur.glb']) console.log(`${f}: ${(fs.statSync(path.join(OUT, f)).size / 1048576).toFixed(2)} MB`);
