#!/usr/bin/env node
// Trail-edge props: assets/raw/props/** (transparent PNGs) -> one alpha atlas assets/gl/props/props.webp + its rects in
// assets/gl/manifest.json `props` (renderer-gl-props.md). Needs node + ffmpeg (decode / resize / WebP), pixel maths here.
//   node tools/process-props.mjs            (re-run after any raw prop changes)
// Every item: cropped to its alpha box, resized premultiplied (no grey fringe), colour bled into the clear texels (mipmaps stay
// clean), packed on shelves. The twig sheet is cut into separate twigs automatically (alpha connected components; none touch).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const RAW = path.join(ROOT, 'assets/raw/props'), OUT = path.join(ROOT, 'assets/gl/props'), MAN = path.join(ROOT, 'assets/gl/manifest.json');
const ATLAS = 2048, PAD = 6, QUAL = 86;
// raw file -> [kind, longest side px in the atlas, metres the longest side spans in the world (renderer default)]
const ITEMS = [
  ...Array.from({ length: 10 }, (_, i) => [`Debris_bits/Debris_bits_${String(i + 1).padStart(2, '0')}.png`, 'debris', 240, 0.9]),
  ['Grass/Green_grass_clump.png', 'grass', 280, 0.45],
  ['Grass/Less_Green_Grass_Clump.png', 'grass', 280, 0.45],
  ['Grass/Yellow_Grass_Clump.png', 'grass', 280, 0.45],
  ['Grass/Yellow_Grass_Clump_2.png', 'grass', 280, 0.45],
  ['Roots/Tree_stump.png', 'stump', 360, 0.9],
  ['Roots/Exposed_roots_sparsed.png', 'rootHang', 340, 0.35],
  ['Roots/Exposed_roots_sideways.png', 'rootSide', 340, 0.4],
  ['Twigs_branches.png', 'twig', 480, 0],   // sheet: the scale applies to the whole sheet, each twig keeps its share
];

function ff(argv, input) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...argv], { input, maxBuffer: 1 << 29 });
  if (r.status !== 0) throw new Error('ffmpeg: ' + String(r.stderr));
  return r.stdout;
}
function load(f) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]);
  const [w, h] = String(r.stdout).trim().split(',').map(Number);
  return { w, h, d: new Uint8Array(ff(['-i', f, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'])) };
}
const rawIn = im => ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${im.w}x${im.h}`, '-i', '-'];
/** Alpha bounding box (alpha > thr) of the region (x0, y0, w, h). */
function abox(im, thr = 8, x0 = 0, y0 = 0, w = im.w, h = im.h) {
  let a = Infinity, b = Infinity, c = -1, e = -1;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (im.d[4 * (y * im.w + x) + 3] > thr) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > e) e = y; }
  return c < 0 ? null : { x: a, y: b, w: c - a + 1, h: e - b + 1 };
}
/** Crop box r out of im; mask (optional, label image + id) clears every texel not of that component (twig neighbours). */
function crop(im, r, mask, id) {
  const d = new Uint8Array(r.w * r.h * 4);
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
    const s = 4 * ((r.y + y) * im.w + r.x + x), t = 4 * (y * r.w + x);
    if (mask && mask.lab[Math.floor((r.y + y) / mask.k) * mask.w + Math.floor((r.x + x) / mask.k)] !== id) continue;
    d[t] = im.d[s]; d[t + 1] = im.d[s + 1]; d[t + 2] = im.d[s + 2]; d[t + 3] = im.d[s + 3];
  }
  return { w: r.w, h: r.h, d };
}
/** Lanczos resize with premultiplied alpha (straight in, straight out): the clear texels' colour never bleeds into the edge. */
function resize(im, w, h) {
  const p = new Uint8Array(im.d.length);
  for (let i = 0; i < p.length; i += 4) { const a = im.d[i + 3] / 255; p[i] = im.d[i] * a; p[i + 1] = im.d[i + 1] * a; p[i + 2] = im.d[i + 2] * a; p[i + 3] = im.d[i + 3]; }
  const d = new Uint8Array(ff([...rawIn(im), '-vf', `scale=${w}:${h}:flags=lanczos`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], p));
  for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; if (a > 0) for (let k = 0; k < 3; k++) d[i + k] = Math.min(255, Math.round(d[i + k] * 255 / a)); }
  return { w, h, d };
}
/** Colour of (near-)clear texels = mean of their solid neighbours, grown ring by ring (n passes): straight-alpha filtering and
 *  mipmaps sample the art's own colour at the silhouette, never black / grey. */
function bleed(im, n = 8) {
  const { w, h, d } = im, ok = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) ok[i] = d[4 * i + 3] > 24 ? 1 : 0;
  for (let it = 0; it < n; it++) {
    const add = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (ok[i]) continue;
      let r = 0, g = 0, b = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const j = Y * w + X; if (!ok[j]) continue; r += d[4 * j]; g += d[4 * j + 1]; b += d[4 * j + 2]; c++;
      }
      if (c) add.push(i, r / c, g / c, b / c);
    }
    for (let k = 0; k < add.length; k += 4) { const i = add[k]; d[4 * i] = add[k + 1]; d[4 * i + 1] = add[k + 2]; d[4 * i + 2] = add[k + 3]; ok[i] = 1; }
    if (!add.length) break;
  }
  return im;
}
/** Connected components of alpha > thr on a k-downsampled grid (8-connected): label image + boxes in full-res px. */
function components(im, k = 4, thr = 40) {
  const w = Math.ceil(im.w / k), h = Math.ceil(im.h / k), on = new Uint8Array(w * h), lab = new Int32Array(w * h);
  for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) if (im.d[4 * (y * im.w + x) + 3] > thr) on[Math.floor(y / k) * w + Math.floor(x / k)] = 1;
  const boxes = [], st = [];
  for (let s = 0; s < w * h; s++) {
    if (!on[s] || lab[s]) continue;
    const id = boxes.length + 1, b = { x0: 1e9, y0: 1e9, x1: -1, y1: -1, n: 0 };
    lab[s] = id; st.push(s);
    while (st.length) {
      const i = st.pop(), x = i % w, y = (i / w) | 0; b.n++;
      if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const j = Y * w + X; if (on[j] && !lab[j]) { lab[j] = id; st.push(j); }
      }
    }
    boxes.push({ id, n: b.n, x: b.x0 * k, y: b.y0 * k, w: Math.min(im.w, (b.x1 + 1) * k) - b.x0 * k, h: Math.min(im.h, (b.y1 + 1) * k) - b.y0 * k });
  }
  return { lab, w, k, boxes };
}

// -- cut + scale every item ------------------------------------------------------------------------------------------------------
const parts = [];
for (const [f, kind, px, metres] of ITEMS) {
  const file = path.join(RAW, f);
  if (!fs.existsSync(file)) { console.log(`  MISSING ${f}`); continue; }
  const im = load(file);
  if (kind === 'twig') {
    const C = components(im), big = Math.max(...C.boxes.map(b => b.n)), keep = C.boxes.filter(b => b.n > big * 0.04);
    const sc = px / Math.max(im.w, im.h);
    keep.sort((a, b) => a.y - b.y || a.x - b.x).forEach((b, i) => {
      const r = abox(crop(im, b, C, b.id)); if (!r) return;
      const box = { x: b.x + r.x, y: b.y + r.y, w: r.w, h: r.h }, c = crop(im, box, C, b.id);
      parts.push({ name: `twig${i}`, kind, src: f, im: c, sc, len: Math.hypot(r.w, r.h) / Math.max(im.w, im.h) });
    });
    console.log(`  ${f}: ${C.boxes.length} components, ${keep.length} twigs (specks < 4 % of the biggest dropped)`);
    continue;
  }
  const r = abox(im); const c = crop(im, r);
  parts.push({ name: path.basename(f, '.png').replace(/[^A-Za-z0-9]+/g, '_').toLowerCase(), kind, src: f, im: c, sc: px / Math.max(r.w, r.h), metres });
}
for (const p of parts) {
  const w = Math.max(4, Math.round(p.im.w * p.sc)), h = Math.max(4, Math.round(p.im.h * p.sc));
  p.raw = [p.im.w, p.im.h]; p.im = bleed(resize(p.im, w, h));
}
// -- shelf pack (tallest first) ----------------------------------------------------------------------------------------------------
parts.sort((a, b) => b.im.h - a.im.h);
let x = PAD, y = PAD, shelf = 0;
for (const p of parts) {
  if (x + p.im.w + PAD > ATLAS) { x = PAD; y += shelf + PAD; shelf = 0; }
  p.x = x; p.y = y; x += p.im.w + PAD; shelf = Math.max(shelf, p.im.h);
}
const H = 2 ** Math.ceil(Math.log2(y + shelf + PAD));
if (y + shelf + PAD > ATLAS) throw new Error(`props atlas overflow: ${y + shelf + PAD} px > ${ATLAS}`);
const A = { w: ATLAS, h: H, d: new Uint8Array(ATLAS * H * 4) };
for (const p of parts) for (let yy = 0; yy < p.im.h; yy++) A.d.set(p.im.d.subarray(4 * yy * p.im.w, 4 * (yy + 1) * p.im.w), 4 * ((p.y + yy) * ATLAS + p.x));
bleed(A, 3);                                                     // the gaps between items take their neighbours' colour too
fs.mkdirSync(OUT, { recursive: true });
const out = path.join(OUT, 'props.webp');
ff([...rawIn(A), '-frames:v', '1', '-c:v', 'libwebp', '-quality', String(QUAL), '-compression_level', '6', '-pix_fmt', 'yuva420p', out], Buffer.from(A.d.buffer));
// -- manifest ------------------------------------------------------------------------------------------------------------------------
const man = JSON.parse(fs.readFileSync(MAN, 'utf8'));
const items = parts.map(p => ({ name: p.name, kind: p.kind, src: p.src, raw: p.raw, rect: [p.x, p.y, p.im.w, p.im.h], ...(p.metres ? { metres: p.metres } : { len: +p.len.toFixed(3) }) }))
  .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, 'en', { numeric: true }));
man.props = { file: 'props/props.webp', w: ATLAS, h: H, bytes: fs.statSync(out).size, items };
fs.writeFileSync(MAN, JSON.stringify(man, null, 1) + '\n');
console.log(`props atlas ${ATLAS}x${H}, ${(man.props.bytes / 1024).toFixed(0)} KB, ${items.length} items`);
for (const it of items) console.log(`  ${it.kind.padEnd(8)} ${it.name.padEnd(28)} raw ${it.raw.join('x').padEnd(9)} -> ${it.rect[2]}x${it.rect[3]}`);
