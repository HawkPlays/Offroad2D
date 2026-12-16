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
  // (Grass/*.png: painted clumps, retired 2026-12-16: cartoony next to the photo art; grass cards use the tussock photos)
  ['Roots/Tree_stump.png', 'stump', 280, 0.9],
  ['Roots/Exposed_roots_sparsed.png', 'rootHang', 280, 0.35],
  ['Roots/Exposed_roots_sideways.png', 'rootSide', 280, 0.4],
  ['Branches/Twigs_branches.png', 'twig', 480, 0],   // sheet: the scale applies to the whole sheet, each twig keeps its share
  // opaque photos on a flat neutral grey (keyed here: key()): bushes (sway) + branches + objects. metres = real HEIGHT (bushes,
  // objects) or LENGTH (branches) of the item; the renderer scales by it (gl-props.js bushes / objects)
  ['Bushes/Green_shrub.jpg', 'bushWaist', 180, 0.9], ['Bushes/Green_shrub2.jpeg', 'bushWaist', 180, 0.9],
  ['Bushes/Medium_shrub.jpeg', 'bushKnee', 170, 0.5], ['Bushes/Flowering_shrub.jpg', 'bushKnee', 170, 0.5],
  ['Bushes/Large_bush.jpeg', 'bushLarge', 220, 1.6],
  ['Bushes/Dry.png', 'scrub', 170, 0.6], ['Bushes/Dead_thorny_bush.jpg', 'deadBush', 190, 0.8],
  ['Bushes/Fern.jpeg', 'fern', 160, 0.5],
  ['Bushes/Tussock.jpeg', 'tussock', 170, 0.6], ['Bushes/Tussock2.jpeg', 'tussock', 170, 0.6],
  ['Branches/Thick_branch.png', 'branch', 220, 1.8], ['Branches/Thin_branch.jpeg', 'branch', 220, 1.3],
  ['Objects/Post.jpeg', 'post', 140, 1.1], ['Objects/Cairn.jpeg', 'cairn', 120, 0.5],
  ['Objects/Drum.jpeg', 'drum', 140, 0.9], ['Objects/Half_buried_tyre.jpeg', 'tyre', 130, 0.55],
];
const KEYED = /\.jpe?g$|^Bushes\/Dry|^Branches\/Thick/;   // no alpha: key the grey studio background (+ its soft floor shadow)
const KEY_RES = 1024;                                          // keyed at this size (the atlas items are <= 220 px: ~3x their on-screen size at HIGH)

function ff(argv, input) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...argv], { input, maxBuffer: 1 << 29 });
  if (r.status !== 0) throw new Error('ffmpeg: ' + String(r.stderr));
  return r.stdout;
}
/** Key a studio photo: flat neutral background B (border median) + its soft neutral floor shadow -> alpha. Background-like
 *  texels (neutral, luma B-ish or a darker shadow share) flood-filled from the border; enclosed holes = strict bg match;
 *  object texels next to the background unmixed against B (alpha = |C - B| / |F - B|, F = the nearby solid colour): no grey halo. */
function key(im) {
  const { w, h, d } = im, N = w * h, L = new Float32Array(N), Cc = new Float32Array(N);
  for (let i = 0; i < N; i++) { const r = d[4 * i], g = d[4 * i + 1], b = d[4 * i + 2]; L[i] = (r + g + b) / 3; Cc[i] = Math.max(r, g, b) - Math.min(r, g, b); }
  const bd = []; for (let x = 0; x < w; x += 4) bd.push(L[x], L[(h - 1) * w + x]); for (let y = 0; y < h; y += 4) bd.push(L[y * w], L[y * w + w - 1]);
  bd.sort((a, b) => a - b); const B = bd[bd.length >> 1];
  // bg-like: neutral (chroma <= tc) and luma within [B * shLo, B + 14]; shadow texels are neutral and darker
  const tc = 9, shLo = 0.62, like = i => Cc[i] <= tc + Math.max(0, L[i] - B) * 0.1 && L[i] >= B * shLo && L[i] <= B + 14;
  const bg = new Uint8Array(N), st = [];
  const seed = i => { if (!bg[i] && like(i)) { bg[i] = 1; st.push(i); } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); } for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  while (st.length) { const i = st.pop(), x = i % w, y = (i / w) | 0; if (x > 0) seed(i - 1); if (x < w - 1) seed(i + 1); if (y > 0) seed(i - w); if (y < h - 1) seed(i + w); }
  for (let i = 0; i < N; i++) if (!bg[i] && Cc[i] <= 5 && Math.abs(L[i] - B) <= 7) bg[i] = 2;   // enclosed holes (between leaves)
  // edge unmix: object texels within 2 px of the background
  const out = new Uint8Array(N * 4), near = (x, y, r) => { for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < w && Y < h && bg[Y * w + X]) return true; } return false; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, o = 4 * i; if (bg[i]) continue;
    let r = d[o], g = d[o + 1], b = d[o + 2], a = 255;
    if (near(x, y, 2)) {
      let fr = 0, fg = 0, fb = 0, n = 0;                                        // solid colour nearby: texels >= 3 px from the background
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y * w + X; if (bg[j] || near(X, Y, 2)) continue; fr += d[4 * j]; fg += d[4 * j + 1]; fb += d[4 * j + 2]; n++; }
      const dc = Math.hypot(r - B, g - B, b - B), df = n ? Math.hypot(fr / n - B, fg / n - B, fb / n - B) : 70;
      const al = Math.min(1, dc / Math.max(25, df));
      if (al < 0.08) continue;
      r = B + (r - B) / al; g = B + (g - B) / al; b = B + (b - B) / al; a = al * 255;
    }
    out[o] = Math.max(0, Math.min(255, r)); out[o + 1] = Math.max(0, Math.min(255, g)); out[o + 2] = Math.max(0, Math.min(255, b)); out[o + 3] = a;
  }
  return { w, h, d: out, B };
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
  let im = load(file);
  if (KEYED.test(f)) {
    if (Math.max(im.w, im.h) > KEY_RES) { const k = KEY_RES / Math.max(im.w, im.h); im = { w: Math.round(im.w * k), h: Math.round(im.h * k), d: new Uint8Array(ff(['-i', file, '-frames:v', '1', '-vf', `scale=${Math.round(im.w * k)}:${Math.round(im.h * k)}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'])) }; }
    im = key(im);
    if (process.env.PREVIEW) ff([...rawIn(im), '-frames:v', '1', path.join(process.env.PREVIEW, path.basename(f).replace(/\.\w+$/, '.png'))], Buffer.from(im.d.buffer));
  }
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
  parts.push({ name: path.basename(f).replace(/\.\w+$/, '').replace(/[^A-Za-z0-9]+/g, '_').toLowerCase(), kind, src: f, im: c, sc: px / Math.max(r.w, r.h), metres });
}
for (const p of parts) {
  const w = Math.max(4, Math.round(p.im.w * p.sc)), h = Math.max(4, Math.round(p.im.h * p.sc));
  p.raw = [p.im.w, p.im.h]; p.im = bleed(resize(p.im, w, h));
}
// -- shelf pack (tallest first) ----------------------------------------------------------------------------------------------------
parts.sort((a, b) => b.im.h - a.im.h || b.im.w - a.im.w);   // first fit, decreasing height: each item on the first shelf with room
const shelves = [];
for (const p of parts) {
  let sh = shelves.find(s => s.x + p.im.w + PAD <= ATLAS);
  if (!sh) { const l = shelves[shelves.length - 1]; sh = { y: l ? l.y + l.h + PAD : PAD, h: p.im.h, x: PAD }; shelves.push(sh); }
  p.x = sh.x; p.y = sh.y; sh.x += p.im.w + PAD;
}
const used = shelves.length ? shelves[shelves.length - 1].y + shelves[shelves.length - 1].h + PAD : PAD, H = 2 ** Math.ceil(Math.log2(used));
if (used > ATLAS) throw new Error(`props atlas overflow: ${used} px > ${ATLAS}`);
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
