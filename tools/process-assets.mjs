#!/usr/bin/env node
// tools/process-assets.mjs — raw art (assets/raw/, git-ignored) -> GL renderer assets (assets/gl/, committed). Rerunnable.
// Needs node + ffmpeg (decode / resize / WebP encode); all pixel maths here (no PIL / sharp on the dev phone).
//   node tools/process-assets.mjs              list + map assets/raw, process everything, print the seam (offset) tests + sizes
//   node tools/process-assets.mjs --list       mapping only
//   node tools/process-assets.mjs --only dirt,sky_day   process these outputs only
//   --preview <dir>                            also write half-offset previews (seams in the middle) as PNG for a visual check
// Seam test: ratio = mean |difference across the wrap edge| / mean |difference between neighbouring texels| (~1 = seamless;
// fail > 1.3, alpha layers > 2).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const RAW = path.join(ROOT, 'assets/raw'), OUT = path.join(ROOT, 'assets/gl');
// assets/gl subfolder by type (manifest file / normal / disp paths are relative to assets/gl and include it)
const SUB = n => /^sky_/.test(n) ? 'sky' : /^bg_/.test(n) ? 'layers' : /^wheel_/.test(n) ? 'wheels'
  : /^tex_(log|plank)/.test(n) ? 'wood' : /^tex_(boulder)/.test(n) ? 'rock' : 'ground';
const rel = (n, suf) => `${SUB(n)}/${n}${suf}`, outp = (n, suf) => { fs.mkdirSync(path.join(OUT, SUB(n)), { recursive: true }); return path.join(OUT, rel(n, suf)); };
const args = process.argv.slice(2), arg = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const ONLY = arg('--only') ? new Set(arg('--only').split(',')) : null, PREVIEW = arg('--preview');

// raw file -> output + use. kind: sky (no tiling), layer (alpha key + tile x), tex (seamless x+y, POT), face (tile x, top = trail top),
// tread (tile along the length), wheel (circle cut), ref (measured only, not shipped), skip (not used in this pass)
const MAP = [
  ['Sky/Day.jpg',                    'sky_day',      'sky',   'sky, atmosphere day'],
  ['Sky/Dusk.webp',                  'sky_dusk',     'sky',   'sky, atmosphere dusk'],
  ['Sky/Overcast.jpg',               'sky_overcast', 'sky',   'sky, atmosphere overcast'],
  ['Sky/Night.jpg',                  'sky_night',    'sky',   'sky, atmosphere night'],
  ['Layers/Far_mountain_bg.jpg',        'bg_mountains', 'layer', 'far parallax layer (mountains)'],
  ['Layers/Mid_forest_bg.jpg',          'bg_pines',     'layer', 'mid parallax layer (pines + mist)'],
  ['Layers/Treeline_bg.jpg',            'bg_bushes',    'layer', 'near parallax layer (bushes)'],
  ['Tyres/Jeep_tyre.png',              'wheel_face',   'wheel', 'wheel cap (both sides), Jeep crawler01 (default): circular mask at the outer edge (hollow: 3D rim)'],
  ['Tyres/Jeep_tread_2.png',           'wheel_tread',  'treadv', 'tread wrap (vertical strip), Jeep crawler01 (default): centre sipes'],
  ['Tyres/Bogger_tyre.png',            'wheel_face_bogger',  'wheel', 'wheel cap, Mega Bogger (crawler02 look.tyreArt)'],
  ['Tyres/Bogger_tread.png',           'wheel_tread_bogger', 'treadv', 'tread wrap (vertical strip), Mega Bogger'],
  ['Tyres/Buggy_tyre.png',             'wheel_face_buggy',   'wheel', 'wheel cap, Rock Buggy (crawler03)'],
  ['Tyres/Buggy_tread.png',            'wheel_tread_buggy',  'treadv', 'tread wrap (vertical strip), Rock Buggy'],
  ['Tyres/Truggy_tyre.png',            'wheel_face_truggy',  'wheel', 'wheel cap, V8 Truggy (crawler04)'],
  ['Tyres/Truggy_tread.jpeg',          'wheel_tread_truggy', 'treadv', 'tread wrap (vertical strip), V8 Truggy'],
  ['Tyres/Fango_tyre.png',             'wheel_face_fango',   'wheel', 'wheel cap, Fango GT (crawler05)'],
  ['Tyres/Fango_tread.png',            'wheel_tread_fango',  'treadv', 'tread wrap (vertical strip), Fango GT'],
  ['Refs/Jeep_with_wheels_ref.jpg',   null,           'ref',   'reference: wheel size / position vs physics (not shipped)'],
  ['Refs/Jeep_empty_wells_side.jpg',  null,           'skip',  'future GLB body source (not processed yet)'],
  ['Refs/Jeep_empty_wells_front.jpg', null,           'skip',  'future GLB body source (not processed yet)'],
  ['Refs/Jeep_empty_wells_rear.jpg',  null,           'skip',  'future GLB body source (not processed yet)'],
  ['Refs/Jeep_rear_taillight_crop.jpg', null,     'ref',   'reference: rear tail lights (Goat body, not shipped)'],
];
const SIZE = { sky: 2048, layer: 2048, tex: 1024, face: 2048, tread: 1024, treadv: 1024, wheel: 1024 };   // wheel: min(raw circle, 1024)
const QUAL = { sky: 80, layer: 85, tex: 82, face: 84, tread: 84, treadv: 84, wheel: 86 };

// -- io (ffmpeg) ------------------------------------------------------------------------------------------------------------
function ff(argv, input) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...argv], { input, maxBuffer: 1 << 29 });
  if (r.status !== 0) throw new Error('ffmpeg: ' + String(r.stderr));
  return r.stdout;
}
function probe(f) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]);
  const [w, h] = String(r.stdout).trim().split(',').map(Number); return { w, h };
}
/** Image as float RGBA 0..1 (straight alpha). */
function load(f) {
  const { w, h } = probe(f), b = ff(['-i', f, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  const d = new Float32Array(w * h * 4); for (let i = 0; i < d.length; i++) d[i] = b[i] / 255;
  return { w, h, d };
}
const bytes = im => { const b = Buffer.alloc(im.w * im.h * 4); for (let i = 0; i < b.length; i++) b[i] = Math.round(Math.min(1, Math.max(0, im.d[i])) * 255); return b; };
const raw = im => ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${im.w}x${im.h}`, '-i', '-'];
function resize(im, w, h) {
  if (w === im.w && h === im.h) return im;
  const b = ff([...raw(im), '-vf', `scale=${w}:${h}:flags=lanczos`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], bytes(im));
  const d = new Float32Array(w * h * 4); for (let i = 0; i < d.length; i++) d[i] = b[i] / 255;
  return { w, h, d };
}
function saveWebp(im, file, q, alpha) {
  ff([...raw(im), '-frames:v', '1', '-c:v', 'libwebp', '-quality', String(q), '-compression_level', '6',
    '-pix_fmt', alpha ? 'yuva420p' : 'yuv420p', file], bytes(im));
}
const savePng = (im, file) => ff([...raw(im), '-frames:v', '1', file], bytes(im));

// -- pixel maths ---------------------------------------------------------------------------------------------------------------
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const px = (im, x, y) => 4 * (y * im.w + x);
const dist = (d, i, c) => Math.hypot(d[i] - c[0], d[i + 1] - c[1], d[i + 2] - c[2]);
function median(v) { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; }
/** Flat background colour: median of the top rows (bg art: plain grey sky above the silhouette). */
function bgColour(im, rows = Math.max(2, Math.round(im.h * 0.01))) {
  const c = [[], [], []];
  for (let y = 0; y < rows; y++) for (let x = 0; x < im.w; x += 3) { const i = px(im, x, y); for (let k = 0; k < 3; k++) c[k].push(im.d[i + k]); }
  return c.map(median);
}
/** Soft alpha key: alpha = smoothstep(lo, hi, |rgb − bg|) (thin mist ends up semi-transparent), then decontaminate the colour
 *  (remove the bg share: c = (I − (1 − a)·bg) / a) so no grey fringe is left on the edges. */
function keyAlpha(im, bg, lo, hi) {
  const d = im.d;
  for (let i = 0; i < d.length; i += 4) {
    const a = smooth(lo, hi, dist(d, i, bg)), aa = Math.max(a, 0.04);
    for (let k = 0; k < 3; k++) d[i + k] = Math.min(1, Math.max(0, (d[i + k] - (1 - aa) * bg[k]) / aa));
    d[i + 3] = a;
  }
  return im;
}
/** Colour under (near-)transparent texels = the nearest solid colour of the column below (else above), so bilinear filtering and
 *  mipmaps never pull a grey / noisy fringe into the silhouette (straight alpha in WebGL). */
function fillClear(im) {
  const { w, h, d } = im;
  for (let x = 0; x < w; x++) for (const dir of [-1, 1]) {
    let c = null;
    for (let y = dir < 0 ? h - 1 : 0; y >= 0 && y < h; y += dir) {
      const i = px(im, x, y);
      if (d[i + 3] > 0.5) c = [d[i], d[i + 1], d[i + 2]];
      else if (d[i + 3] < 0.05 && c) { d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; }
    }
  }
  return im;
}
function crop(im, x0, y0, w, h) {
  const d = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) d.set(im.d.subarray(px(im, x0, y0 + y), px(im, x0, y0 + y) + 4 * w), 4 * y * w);
  return { w, h, d };
}
/** Horizontal tile for alpha layers: drop the last W columns and crossfade them into the first W (premultiplied). */
function tileXFade(im, frac = 0.1) {
  const W = Math.round(im.w * frac), w = im.w - W, o = crop(im, 0, 0, w, im.h), d = im.d;
  for (let y = 0; y < im.h; y++) for (let x = 0; x < W; x++) {
    const t = smooth(0, 1, (x + 0.5) / W), a = px(im, x, y), b = px(im, w + x, y), j = 4 * (y * w + x);
    const aa = d[a + 3] * t, ab = d[b + 3] * (1 - t), A = aa + ab;
    for (let k = 0; k < 3; k++) o.d[j + k] = A > 1e-5 ? (d[a + k] * aa + d[b + k] * ab) / A : d[a + k];
    o.d[j + 3] = A;
  }
  return o;
}
/** Seamless along one axis (opaque textures): blend with the copy rolled by half a period, weight 0 at the wrap edge -> 1 in
 *  the middle, variance-preserving (no washed-out blend band): out = mean + (m·(I − mean) + (1 − m)·(S − mean)) / |(m, 1 − m)|. */
function seamless(im, axis, band = 0.25) {
  const { w, h, d } = im, o = new Float32Array(d.length), mean = [0, 0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 4; k++) mean[k] += d[i + k] / (w * h);
  const n = axis === 'x' ? w : h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = axis === 'x' ? x : y, e = Math.min(p + 0.5, n - p - 0.5) / (n * band), m = smooth(0, 1, e), s = 1 - m, nrm = Math.hypot(m, s);
    const i = px(im, x, y), j = axis === 'x' ? px(im, (x + (w >> 1)) % w, y) : px(im, x, (y + (h >> 1)) % h);
    for (let k = 0; k < 4; k++) o[i + k] = mean[k] + (m * (d[i + k] - mean[k]) + s * (d[j + k] - mean[k])) / nrm;
  }
  return { w, h, d: o };
}
/** Offset (wrap) test: |diff across the wrap edge| / |diff between neighbours| (colour, alpha-weighted). */
function seamRatio(im, axis) {
  const { w, h, d } = im, D = (i, j) => Math.abs(d[i] * d[i + 3] - d[j] * d[j + 3]) + Math.abs(d[i + 1] * d[i + 3] - d[j + 1] * d[j + 3])
    + Math.abs(d[i + 2] * d[i + 3] - d[j + 2] * d[j + 3]) + Math.abs(d[i + 3] - d[j + 3]);   // premultiplied: hidden colour never counts
  let edge = 0, inner = 0, ne = 0, ni = 0;
  if (axis === 'x') for (let y = 0; y < h; y += 2) { edge += D(px(im, w - 1, y), px(im, 0, y)); ne++; for (let x = 0; x < w - 1; x += 7) { inner += D(px(im, x, y), px(im, x + 1, y)); ni++; } }
  else for (let x = 0; x < w; x += 2) { edge += D(px(im, x, h - 1), px(im, x, 0)); ne++; for (let y = 0; y < h - 1; y += 7) { inner += D(px(im, x, y), px(im, x, y + 1)); ni++; } }
  return (edge / ne) / Math.max(1e-6, inner / ni);
}
function roll(im, dx, dy) {
  const { w, h, d } = im, o = new Float32Array(d.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o.set(d.subarray(px(im, x, y), px(im, x, y) + 4), px(im, (x + dx) % w, (y + dy) % h));
  return { w, h, d: o };
}
/** Rows whose mean distance to bg is above thr (content band), as [first, last]. */
function contentRows(im, bg, thr, frac) {
  let y0 = -1, y1 = -1;
  for (let y = 0; y < im.h; y++) {
    let n = 0; for (let x = 0; x < im.w; x += 2) if (dist(im.d, px(im, x, y), bg) > thr) n++;
    if (n / Math.ceil(im.w / 2) >= frac) { if (y0 < 0) y0 = y; y1 = y; }
  }
  return [y0, y1];
}
const pot = v => 2 ** Math.round(Math.log2(v));
const flatten = im => { for (let i = 3; i < im.d.length; i += 4) im.d[i] = 1; return im; };

/** Tread wrap length: the L in [0.55 w, w − W] whose columns L.. best repeat columns 0.. (mean |lum diff| over 16 columns). */
function bestPeriod(im, W) {
  const { w, h, d } = im, col = (x, y) => lum(d, px(im, x, y)), K = 16;
  const C = [];
  for (let L = Math.round(w * 0.55); L <= w - Math.max(W, K); L++) {
    let c = 0; for (let k = 0; k < K; k++) for (let y = 0; y < h; y += 2) c += Math.abs(col(k, y) - col(L + k, y));
    C.push([c, L]);
  }
  // the 12 best matches: keep the one whose faded wrap scores best on the offset test
  C.sort((a, b) => a[0] - b[0]);
  let best = C[0][1], bs = Infinity;
  for (const [, L] of C.slice(0, 12)) { const r = seamRatio(wrapFade(im, L, W), 'x'); if (r < bs) { bs = r; best = L; } }
  return best;
}
/** Wrap a strip at length L using its own continuation: columns 0..W−1 crossfade from columns L..L+W−1 (what really follows
 *  column L − 1) to themselves, so column L − 1 -> column 0 is the art's real neighbour pair (no half-offset ghosts). */
function wrapFade(im, L, W) {
  const o = crop(im, 0, 0, L, im.h);
  for (let y = 0; y < im.h; y++) for (let x = 0; x < W; x++) {
    const t = smooth(0, 1, (x + 0.5) / W), a = px(im, L + x, y), j = 4 * (y * L + x);
    for (let k = 0; k < 3; k++) o.d[j + k] = im.d[a + k] * (1 - t) + o.d[j + k] * t;
  }
  return o;
}
/** Resize with the x edge wrapping (pad P columns from the other end, scale, crop): lanczos never sees a hard edge at the wrap. */
function resizeWrapX(im, w, h) {
  const P = 16, pw = im.w + 2 * P, p = { w: pw, h: im.h, d: new Float32Array(pw * im.h * 4) };
  for (let y = 0; y < im.h; y++) for (let x = 0; x < pw; x++) p.d.set(im.d.subarray(px(im, (x - P + im.w) % im.w, y), px(im, (x - P + im.w) % im.w, y) + 4), 4 * (y * pw + x));
  const W = Math.round(pw * w / im.w), r = resize(p, W, h), x0 = Math.round((W - w) / 2);
  return crop(r, x0, 0, w, h);
}
/** Swap x / y (a vertical strip -> horizontal). */
function transpose(im) {
  const { w, h, d } = im, o = new Float32Array(d.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o.set(d.subarray(px(im, x, y), px(im, x, y) + 4), 4 * (x * h + y));
  return { w: h, h: w, d: o };
}
/** Tread strip (rolling along x): drop the rows at the top / bottom (the tyre's sides) that are background grey or far off the
 *  tread's own brightness (light margins), then 1 % more so no fringe is left. */
function cropMargins(im) {
  const L = [], S = [];
  for (let y = 0; y < im.h; y++) { let m = 0, v = 0; for (let x = 0; x < im.w; x++) { const l = lum(im.d, px(im, x, y)); m += l; v += l * l; } m /= im.w; L.push(m); S.push(Math.sqrt(Math.max(0, v / im.w - m * m))); }
  const mL = median(L.slice(im.h >> 2, im.h - (im.h >> 2))), mS = median(S.slice(im.h >> 2, im.h - (im.h >> 2)));
  const bad = y => L[y] > mL * 1.35 + 0.03 || S[y] < mS * 0.35;      // light margin or flat grey
  let y0 = 0, y1 = im.h - 1; while (y0 < im.h >> 2 && bad(y0)) y0++; while (y1 > im.h - (im.h >> 2) && bad(y1)) y1--;
  const e = Math.round(im.h * 0.01); y0 += e; y1 -= e;
  return crop(im, 0, y0, im.w, y1 - y0 + 1);
}
const FACE_RMS = 0.05, FACE_K = 18.0;   // tyre face normal: height RMS over the sidewall ring, strength k (was k 7 on the raw luminance)
/** Normal map from an art picture's luminance (raised = light): high-passed height (blur radius 1/24 of the width), Sobel,
 *  strength k. wrapX: the x edge wraps (tread). Out: R G = tangent normal x y (OpenGL), B = 0.5 + 0.5 z, A 1. */
function heightNormal(im, wrapX, k, ring) {
  const { w, h } = im, H = new Float32Array(w * h); for (let i = 0; i < H.length; i++) H[i] = lum(im.d, 4 * i);
  const B = blurWrap(H, w, h, Math.max(2, Math.round(w / 24))); for (let i = 0; i < H.length; i++) H[i] -= B[i];
  // ring [lo, hi] (fractions of the half width): scale the height so its RMS over the ring = FACE_RMS (dark and light arts get the same
  // relief strength; the hole and the outside carry no detail)
  if (ring) {
    let sq = 0, n = 0; const R = w / 2;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const r = Math.hypot(x + 0.5 - R, y + 0.5 - R) / R; if (r > ring[0] && r < ring[1]) { sq += H[y * w + x] ** 2; n++; } }
    const g = FACE_RMS / Math.max(1e-4, Math.sqrt(sq / Math.max(1, n))); ring.rms = +Math.sqrt(sq / Math.max(1, n)).toFixed(4); for (let i = 0; i < H.length; i++) H[i] *= g;
  }
  const at = (x, y) => { x = wrapX ? (x + w) % w : Math.min(w - 1, Math.max(0, x)); y = Math.min(h - 1, Math.max(0, y)); return H[y * w + x]; };
  let tl = 0, tn = 0; const o = { w, h, d: new Float32Array(4 * w * h) }, s = k * Math.max(w, h) / 512;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const gx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)) / 8;
    const gy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)) / 8;
    // image y runs down, OpenGL tangent y up: +gy (height rising downward) tilts the normal up
    let nx = -gx * s, ny = gy * s, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const i = 4 * (y * w + x); o.d[i] = 0.5 + 0.5 * nx; o.d[i + 1] = 0.5 + 0.5 * ny; o.d[i + 2] = 0.5 + 0.5 * nz; o.d[i + 3] = 1;
    if (ring) { const r = Math.hypot(x + 0.5 - w / 2, y + 0.5 - w / 2) / (w / 2); if (r > ring[0] && r < ring[1]) { tl += Math.hypot(nx, ny); tn++; } }
  }
  if (ring) ring.tilt = +(tl / Math.max(1, tn)).toFixed(3);   // mean slope sin(angle) over the ring (log)
  return o;
}
/** Normal map file: cwebp near-lossless 60 (ffmpeg lossless without cwebp); returns the bytes. */
function saveNormal(im, file) {
  const png = file.replace(/\.webp$/, '.tmp.png'); savePng(im, png);
  const cw = spawnSync('cwebp', ['-quiet', '-lossless', '-near_lossless', '60', '-z', '6', png, '-o', file]);
  if (cw.status !== 0) ff([...raw(im), '-frames:v', '1', '-c:v', 'libwebp', '-lossless', '1', '-compression_level', '6', '-pix_fmt', 'bgra', file], bytes(im));
  fs.rmSync(png, { force: true }); return fs.statSync(file).size;
}

// -- tyre art: delight, lug counts, lug match ---------------------------------------------------------------------------------
/** Delight (flatten the baked shading): colour x (masked mean of the blur / blur), the blur = a heavily blurred copy of the
 *  luminance over the mask (normalised: texels outside the mask do not leak in). Then a soft highlight shoulder (knee `knee` x the
 *  mean, tanh above it, no hard clamp) and rubber toward a neutral dark grey (`desat` of the way to its own luminance). */
const DELIGHT_ON = process.argv.includes('--delight');                 // optional (off): flatten baked shading, soft highlights, neutral rubber
const DELIGHT = { blur: 0.22, knee: 1.5, desat: 0.55, gainMax: 2.5, gainMin: 0.45 };
function delight(im, mask, r, wrapY) {
  const { w, h, d } = im, L = new Float32Array(w * h), M = new Float32Array(w * h);
  for (let i = 0; i < L.length; i++) { M[i] = mask ? mask[i] : 1; L[i] = lum(d, 4 * i) * M[i]; }
  const bl = blurWrap(L, w, h, r, wrapY), bm = blurWrap(M, w, h, r, wrapY);
  let mean = 0, n = 0; for (let i = 0; i < L.length; i++) if (M[i] > 0.5) { mean += L[i]; n++; } mean /= Math.max(1, n);
  const B = new Float32Array(w * h); let bsum = 0; for (let i = 0; i < B.length; i++) { B[i] = bl[i] / Math.max(1e-3, bm[i]); if (M[i] > 0.5) bsum += B[i]; }
  const bmean = bsum / Math.max(1, n), knee = DELIGHT.knee * bmean;
  for (let i = 0; i < L.length; i++) {
    if (M[i] < 0.5) continue;
    const j = 4 * i, g = Math.min(DELIGHT.gainMax, Math.max(DELIGHT.gainMin, bmean / Math.max(0.01, B[i])));
    let l = lum(d, j) * g;
    const l2 = l <= knee ? l : knee + (1 - knee) * Math.tanh((l - knee) / (1 - knee)) * 0.6;   // soft shoulder, tops out below 1
    for (let k = 0; k < 3; k++) { const c = d[j + k] * g * (l > 1e-4 ? l2 / l : 1); d[j + k] = l2 + (c - l2) * (1 - DELIGHT.desat); }
  }
  return { mean, bmean };
}
/** Bilinear sample of luminance. */
function lumAt(im, x, y) {
  x = Math.min(im.w - 1.001, Math.max(0, x)); y = Math.min(im.h - 1.001, Math.max(0, y));
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, a = lum(im.d, px(im, x0, y0)), b = lum(im.d, px(im, x0 + 1, y0)), c = lum(im.d, px(im, x0, y0 + 1)), e = lum(im.d, px(im, x0 + 1, y0 + 1));
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
}
/** Shoulder lugs of a tyre face: DFT of the luminance around rings of radius 0.88..0.98 R (R = half the image), summed over
 *  rings; k = lug count (peak in 12..80), `phase` = angle (rad, ccw from +x, art up = +y) of the brightest part of the lug cycle. */
function faceLugs(im) {
  const R = im.w / 2, N = 1440, S = new Float32Array(100), rings = [0.88, 0.91, 0.94, 0.97], re = new Float32Array(100), imv = new Float32Array(100);
  for (const rho of rings) {
    const s = new Float32Array(N); let m = 0;
    for (let i = 0; i < N; i++) { const a = i / N * 2 * Math.PI; s[i] = lumAt(im, R + Math.cos(a) * rho * R, R - Math.sin(a) * rho * R); m += s[i] / N; }
    const ks = []; for (let k = 8; k < 100; k++) { let c = 0, q = 0; for (let i = 0; i < N; i++) { const a = 2 * Math.PI * k * i / N; c += (s[i] - m) * Math.cos(a); q += (s[i] - m) * Math.sin(a); } ks.push([k, c / N, q / N]); }
    const tot = ks.reduce((t, [, c, q]) => t + Math.hypot(c, q), 0);
    for (const [k, c, q] of ks) { S[k] += Math.hypot(c, q) / tot; re[k] += c / tot; imv[k] += q / tot; }
  }
  const pk = [...S.keys()].filter(k => k >= 12 && k <= 80).sort((a, b) => S[b] - S[a]);
  const k = pk[0], phase = Math.atan2(imv[k], re[k]) / k;               // brightest at angle phase / k + 2πj/k ... (ccw from +x)
  return { k, phase, peaks: pk.slice(0, 4).map(v => `${v}:${(S[v] / S[k]).toFixed(2)}`).join(' ') };
}
/** Rotate the picture about its centre by `a` rad (ccw on screen), bilinear, edge clamp. */
function rotateImg(im, a) {
  const { w, h } = im, o = { w, h, d: new Float32Array(im.d.length) }, c = Math.cos(a), s = Math.sin(a), cx = (w - 1) / 2, cy = (h - 1) / 2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = x - cx, dy = y - cy, sx = cx + c * dx - s * dy, sy = cy + s * dx + c * dy;   // inverse map (screen y down: ccw = this sign)
    const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0, j = px(o, x, y);
    for (let k = 0; k < 3; k++) { const g = (xx, yy) => im.d[px(im, Math.min(w - 1, Math.max(0, xx)), Math.min(h - 1, Math.max(0, yy))) + k];
      o.d[j + k] = (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy; }
    o.d[j + 3] = 1;
  }
  return o;
}
/** Lug pitch of a tread strip (rolling along x): the lag (px) whose columns best repeat themselves, refined over the longest
 *  clean multiple. `circ` = the strip already wraps (circular lags). */
function stripPitch(im, circ) {
  const { w, h, d } = im, ys = []; for (let y = Math.round(h * 0.05); y < h * 0.95; y += 3) ys.push(y);
  const col = Float32Array.from({ length: w * ys.length }, (_, i) => lum(d, px(im, Math.floor(i / ys.length), ys[i % ys.length])));
  const cost = lag => { let c = 0, n = 0; for (let x = 0; x < (circ ? w : w - lag); x += 2) { const xa = x, xb = circ ? (x + lag) % w : x + lag; for (let y = 0; y < ys.length; y++) { c += Math.abs(col[xa * ys.length + y] - col[xb * ys.length + y]); n++; } } return c / n; };
  const lo = Math.round(w / 60), hi = Math.round(w * 0.8), C = new Float32Array(hi + 2); let med = []; for (let L = lo; L <= hi; L++) { C[L] = cost(L); med.push(C[L]); }
  const mC = median(med); let p0 = 0;
  for (let L = lo + 1; L < hi; L++) if (C[L] <= C[L - 1] && C[L] <= C[L + 1] && C[L] < mC * 0.7) { let best = L; for (let j = L; j < Math.min(hi, L + Math.max(3, L >> 3)); j++) if (C[j] < C[best]) best = j; p0 = best; break; }
  if (!p0) return { p: 0 };
  let bl = p0, bn = 1; for (let n = 2; n * p0 <= hi * 1.02; n++) { const c0 = Math.round(n * p0); let b = c0; for (let j = Math.max(lo, c0 - (p0 >> 2)); j <= Math.min(hi, c0 + (p0 >> 2)); j++) if (C[j] < C[b]) b = j; if (C[b] < C[bl] * 1.15 + 1e-4) { bl = b; bn = n; } }
  return { p: bl / bn, p0, n: bn, cost: +(C[bl] / mC).toFixed(2) };
}
/** Lug phase of a strip with m lugs over its width: x (0..1 of the width) of the brightest part of the lug cycle (rows 5-95 %). */
function stripPhase(im, m) {
  const { w, h } = im; let c = 0, q = 0;
  for (let x = 0; x < w; x++) { let l = 0; for (let y = Math.round(h * 0.05); y < h * 0.95; y += 3) l += lum(im.d, px(im, x, y)); const a = 2 * Math.PI * m * x / w; c += l * Math.cos(a); q += l * Math.sin(a); }
  const t = Math.atan2(q, c) / (2 * Math.PI * m); return ((t % (1 / m)) + 1 / m) % (1 / m);   // fraction of the width (< one lug pitch)
}
const divisors = n => { const o = []; for (let i = 1; i <= n; i++) if (n % i === 0) o.push(i); return o; };
/** Tyre face: delight over the sidewall ring [lo .. 0.985] R, count the shoulder lugs, rotate the art so a lug is straight up
 *  (the mirrored far sidewall then shows lugs at the same angles). Mutates im; returns meta fields. */
function tyreFace(im, lo) {
  const R = im.w / 2, mask = new Float32Array(im.w * im.h);
  for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) { const r = Math.hypot(x - R + 0.5, y - R + 0.5) / R; mask[y * im.w + x] = r > lo && r < 0.985 ? 1 : 0; }
  const dl = DELIGHT_ON ? delight(im, mask, Math.round(R * DELIGHT.blur), true) : null;
  const f0 = faceLugs(im), rot = (Math.PI / 2 - f0.phase) % (2 * Math.PI / f0.k), a = Math.abs(rot) > Math.PI / f0.k ? rot - Math.sign(rot) * 2 * Math.PI / f0.k : rot;
  const o = rotateImg(im, a); im.d.set(o.d);
  const f1 = faceLugs(im);
  return { lugs: f1.k, lugPeaks: f1.peaks, lugPhaseDeg: +(f1.phase * 180 / Math.PI).toFixed(2), faceRotDeg: +(a * 180 / Math.PI).toFixed(2), ...(dl ? { delit: true, lumMean: +dl.mean.toFixed(3) } : {}) };
}
/** Tread strip with the face's lug count: pick m lugs per strip (a divisor of the face's count), reps = lugs / m copies around the
 *  tyre, so every tread lug meets a shoulder lug; delight; lug phase for the uv offset. `circ`: the strip already wraps (tiled).
 *  Returns { im, meta }; aspect scale = new length / old length. */
function lugStrip(im, Nf, circ) {
  const st = stripPitch(im, circ), w = im.w, W = circ ? 0 : Math.round(Math.min(w * 0.1, st.p * 0.5));
  if (!st.p) return null;
  let m = 1; for (const q of divisors(Nf)) if (q * st.p <= w - W + 0.5) m = q;
  const T = circ ? (() => { const o = { w: 2 * w, h: im.h, d: new Float32Array(im.d.length * 2) }; for (let y = 0; y < im.h; y++) { o.d.set(im.d.subarray(px(im, 0, y), px(im, w, y)), 4 * y * 2 * w); o.d.set(im.d.subarray(px(im, 0, y), px(im, w, y)), 4 * (y * 2 * w + w)); } return o; })() : im;
  let L0 = Math.round(m * st.p), best = L0, bs = Infinity, out;
  if (circ) {   // already periodic (its own wrap blend sits at the start): fractional pitch by a fine scan of the self-match,
    // then the m-pitch window resampled (x only, linear) straight to the output width: an exact period, no rounding seam
    const ys = []; for (let y = 8; y < im.h - 8; y += 4) ys.push(y);
    const colAt = (x, y) => { const x0 = Math.floor(x), f = x - x0; return lum(T.d, px(T, x0, y)) * (1 - f) + lum(T.d, px(T, x0 + 1, y)) * f; };
    let bp = st.p, bc = Infinity;
    for (let q = st.p * 0.97; q <= st.p * 1.03; q += st.p * 0.0005) { let c = 0; for (let x = Math.round(w * 0.3); x < w * 0.7; x += 2) for (const y of ys) c += Math.abs(colAt(x, y) - colAt(x + q * 3, y)); if (c < bc) { bc = c; bp = q; } }
    const Lf = m * bp, Wo = Math.min(SIZE.tread, Math.max(64, pot(Lf)));
    let x0 = w * 0.3, bg = Infinity;   // start the window where the picture is flattest (the seam falls in a gap, never on a bevel)
    for (let x = Math.round(w * 0.3); x < w * 0.3 + bp; x++) { let g = 0; for (const y of ys) g += Math.abs(colAt(x + 1, y) - colAt(x - 1, y)) + Math.abs(colAt(x + bp + 1, y) - colAt(x + bp - 1, y)); if (g < bg) { bg = g; x0 = x; } }
    best = Wo;
    out = { w: Wo, h: im.h, d: new Float32Array(Wo * im.h * 4) };
    for (let y = 0; y < im.h; y++) for (let x = 0; x < Wo; x++) { const sx = x0 + (x + 0.5) * Lf / Wo - 0.5, i0 = Math.floor(sx), f = sx - i0, j = px(out, x, y); for (let k = 0; k < 3; k++) out.d[j + k] = T.d[px(T, i0, y) + k] * (1 - f) + T.d[px(T, i0 + 1, y) + k] * f; out.d[j + 3] = 1; }
    st.p = bp; bs = seamRatio(out, 'x'); best = Lf;
  } else {
    for (let L = L0 - Math.max(2, st.p >> 3); L <= L0 + Math.max(2, st.p >> 3); L++) { if (L + W > T.w || L < 8) continue; const r = seamRatio(wrapFade(T, L, W), 'x'); if (r < bs) { bs = r; best = L; } }
    out = wrapFade(T, best, W);
  }
  const dl = DELIGHT_ON ? delight(out, null, Math.max(8, Math.min(out.w >> 2, Math.round(Math.max(out.h * DELIGHT.blur, best / m)))), false) : null;
  const c0 = stripPhase(out, m), reps = Nf / m, u0 = (((c0 - reps / 4) % (1 / m)) + 1 / m) % (1 / m);
  return { im: out, scale: best / w, meta: { lugsStrip: m, reps, pitchPx: +st.p.toFixed(2), pitchCost: st.cost, seamStrip: +bs.toFixed(2), lugPhase: +c0.toFixed(4), u0: +u0.toFixed(4), lugsFace: Nf, ...(dl ? { delit: true, lumMean: +dl.mean.toFixed(3) } : {}) } };
}
// -- per kind ---------------------------------------------------------------------------------------------------------------
const report = [];
function processOne(file, name, kind, opt = {}) {
  const im0 = load(path.join(RAW, file)), meta = { src: file, kind };
  // transparent art (a cut-out tyre face): composite over a flat key grey first, so the background / hole detection below
  // sees one plain background (transparent texels carry arbitrary colour)
  if (kind === 'wheel' && im0.d.some((v, i) => (i & 3) === 3 && v < 0.99)) {
    for (let i = 0; i < im0.d.length; i += 4) { const a = im0.d[i + 3]; for (let k = 0; k < 3; k++) im0.d[i + k] = im0.d[i + k] * a + 0.5 * (1 - a); im0.d[i + 3] = 1; }
    meta.alphaKey = true;
  }
  let im = im0, alpha = false, seams = {}, normalOut = null;
  if (kind === 'sky') {
    flatten(im); const W = Math.min(SIZE.sky, im.w); im = resize(im, W, Math.round(im.h * W / im.w));
  } else if (kind === 'layer') {
    const bg = bgColour(im); meta.bg = bg.map(v => +v.toFixed(3));
    keyAlpha(im, bg, 0.035, 0.2); fillClear(im);
    let y0 = 0; for (; y0 < im.h; y0++) { let m = 0; for (let x = 0; x < im.w; x += 2) m = Math.max(m, im.d[px(im, x, y0) + 3]); if (m > 0.03) break; }
    y0 = Math.max(0, y0 - 2); im = crop(im, 0, y0, im.w, im.h - y0);
    meta.rawSeamX = +seamRatio(im, 'x').toFixed(2);
    im = fillClear(tileXFade(im, 0.1));
    const W = SIZE.layer; im = resize(im, W, Math.round(im.h * W / im.w)); alpha = true;
    seams.x = seamRatio(im, 'x');
    let cov = 0; for (let i = 3; i < im.d.length; i += 4) cov += im.d[i]; meta.coverage = +(cov / (im.w * im.h)).toFixed(2);
  } else if (kind === 'tex') {
    flatten(im);
    meta.rawSeam = [seamRatio(im, 'x'), seamRatio(im, 'y')].map(v => +v.toFixed(2));
    if (meta.rawSeam[0] > 1.25) im = seamless(im, 'x');
    if (meta.rawSeam[1] > 1.25) im = seamless(im, 'y');
    const S = pot(Math.min(SIZE.tex, im.w)); im = resize(im, S, S);
    seams = { x: seamRatio(im, 'x'), y: seamRatio(im, 'y') };
  } else if (kind === 'face') {
    const bg = bgColour(im), [y0] = contentRows(im, bg, 0.12, 0.985);   // first row that is soil across (nearly) every column
    im = crop(im, 0, y0 + 2, im.w, im.h - y0 - 2); flatten(im);
    meta.rawSeamX = +seamRatio(im, 'x').toFixed(2);
    if (meta.rawSeamX > 1.25) im = seamless(im, 'x', 0.2);
    const W = SIZE.face; im = resize(im, W, Math.round(im.h * W / im.w));
    seams.x = seamRatio(im, 'x');
  } else if (kind === 'tread' || kind === 'treadv') {
    // strip art: tread = rolling along x (rows = across the tyre), treadv = rolling along y (columns across): transposed to x.
    // Grey / light side margins (lines across the rolling axis that are partly background or off the tread's brightness) are cropped.
    flatten(im); if (kind === 'treadv') im = transpose(im);
    im = cropMargins(im); flatten(im);
    meta.aspect = +(im.w / im.h).toFixed(3);                             // tread tile length = aspect x tyre width
    meta.rawSeamX = +seamRatio(im, 'x').toFixed(2);
    const Nf = (man[name.replace('wheel_tread', 'wheel_face')] || {}).lugs, ls = Nf ? lugStrip(im, Nf, false) : null;
    if (ls) { im = ls.im; Object.assign(meta, ls.meta); meta.aspect = +(im.w / im.h).toFixed(3); meta.period = im.w; }
    else
    // periodic lugs: crop to the length L whose column L best repeats column 0 (a whole number of tread pitches = a natural
    // wrap, no ghosted blend); a blend over the last 4 % only if that still leaves a visible seam
    if (meta.rawSeamX > 1.25) { const W = Math.round(im.w * 0.1), L = bestPeriod(im, W); im = wrapFade(im, L, W); meta.aspect = +(im.w / im.h).toFixed(3); meta.period = L; }
    im = meta.lugsStrip ? resizeWrapX(im, Math.min(SIZE.tread, pot(im.w)), Math.min(SIZE.tread, pot(im.h)))   // lug-matched: native density, a few lugs only
      : resizeWrapX(im, SIZE.tread, Math.min(SIZE.tread, pot(SIZE.tread / meta.aspect)));   // ≤ 1024²
    seams.x = seamRatio(im, 'x'); seams.y = 1;                           // y never wraps (shoulder to shoulder)
    normalOut = heightNormal(im, true, 9.0);
  } else if (kind === 'wheel') {
    // the tyre circle: bbox of the pixels far from the corner grey, square crop; outside the circle = the outer tread colour;
    // hole = the inner background disc (hollow art: the rim is separate geometry) or, without one, the drawn rim edge (meta.hole,
    // fraction of R: the renderer cuts the sidewall there and sinks a 3D rim inside); the hole is filled with the ring colour
    const bg = bgColour(im); let x0 = im.w, x1 = 0, y0 = im.h, y1 = 0;
    for (let y = 0; y < im.h; y += 2) for (let x = 0; x < im.w; x += 2) if (dist(im.d, px(im, x, y), bg) > 0.08) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, R = Math.max(x1 - x0, y1 - y0) / 2;
    im = crop(im, Math.round(cx - R), Math.round(cy - R), Math.round(2 * R), Math.round(2 * R)); flatten(im);
    const ring = (a, b) => { const c = [0, 0, 0]; let n = 0;
      for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) { const r = Math.hypot(x - R, y - R) / R; if (r > a && r < b) { const i = px(im, x, y); for (let k = 0; k < 3; k++) c[k] += im.d[i + k]; n++; } }
      return c.map(v => v / Math.max(1, n)); };
    // hole: walk out from the centre: the first radius where < 50 % of a thin ring is background
    let hole = 0;
    for (let r = 0.05; r < 0.9; r += 0.01) { let nb = 0, n = 0;
      for (let a = 0; a < 360; a += 3) { const x = Math.round(R + Math.cos(a * Math.PI / 180) * r * R), y = Math.round(R + Math.sin(a * Math.PI / 180) * r * R); n++; if (dist(im.d, px(im, x, y), bg) < 0.07) nb++; }
      if (nb / n < 0.5) { hole = r; break; } }
    meta.hollow = hole > 0.1 && hole < 0.85;
    meta.hole = +(meta.hollow ? hole + 0.01 : 0.58).toFixed(3);          // no hole in the art (Jeep): cut at its drawn rim edge
    Object.assign(meta, tyreFace(im, meta.hole));                         // shoulder lug count + a lug straight up (+ delight with --delight)
    const co = ring(0.9, 0.96), ci = ring(meta.hole + 0.02, meta.hole + 0.06);
    for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) {
      const r = Math.hypot(x - R, y - R) / R, t = smooth(0.995, 1.0, r), i = px(im, x, y), u = meta.hollow ? 1 - smooth(meta.hole - 0.02, meta.hole, r) : 0;
      for (let k = 0; k < 3; k++) im.d[i + k] = (im.d[i + k] * (1 - t) + co[k] * t) * (1 - u) + ci[k] * u;
    }
    meta.circle = { cx: Math.round(cx), cy: Math.round(cy), r: Math.round(R) };
    const S = Math.min(SIZE.wheel, pot(2 * R) > 2 * R * 1.2 ? pot(2 * R) / 2 : pot(2 * R)); im = resize(im, S, S);
    { const ring = [meta.hole, 0.985]; normalOut = heightNormal(im, false, FACE_K, ring); meta.heightRms = ring.rms; meta.normalTilt = ring.tilt; }
    // circular mask at the tyre's outer edge (JPG art has no alpha): soft ±1 px, colour outside = the ring colour (no dark fringe)
    const Re = S / 2 * 0.995; alpha = true;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) im.d[px(im, x, y) + 3] = 1 - smooth(Re - 1, Re + 1, Math.hypot(x + 0.5 - S / 2, y + 0.5 - S / 2));
  }
  const out = outp(name, '.webp');
  saveWebp(im, out, QUAL[kind], alpha);
  if (PREVIEW) { fs.mkdirSync(PREVIEW, { recursive: true }); const pv = kind === 'sky' || kind === 'wheel' ? im : roll(im, im.w >> 1, kind === 'tex' ? im.h >> 1 : 0); savePng(resize(pv, Math.min(1024, pv.w), Math.round(pv.h * Math.min(1024, pv.w) / pv.w)), path.join(PREVIEW, name + '.png')); }
  Object.assign(meta, { file: rel(name, '.webp'), w: im.w, h: im.h, alpha, bytes: fs.statSync(out).size });
  if (normalOut) { meta.normal = rel(name, '_n.webp'); meta.bytesN = saveNormal(normalOut, outp(name, '_n.webp')); }
  for (const k in seams) meta['seam' + k.toUpperCase()] = +seams[k].toFixed(2);
  report.push([name, meta]);
  return meta;
}

// -- PBR ground textures (assets/raw/textures/<Name>(<source>).zip: diffuse, normalGL, packed ARM = R AO, G rough, B metal) --------
// Output per class: tex_<c>.webp (colour, lossy; AO baked in, low-frequency brightness flattened, mean scaled to `mean`) and
// tex_<c>_n.webp (near-lossless WebP 60, ~46 dB PSNR: R, G = tangent normal x, y (OpenGL, z rebuilt in the shader), B = roughness; metalness is 0 everywhere).
// flat = share of the low-frequency luminance removed (blur radius = flatR x size, wrapped); ao = AO share baked into the colour.
const PBR = [
  ['Dirt',       'tex_dirt',      { mean: [0.36, 0.27, 0.19], flat: 0.9, ao: 0.6 }, 'trail top dirt (+ face under dirt / mud / clay)'],
  ['Mud',        'tex_mud',       { mean: [0.27, 0.19, 0.13], flat: 0.95, ao: 0.6, sat: 1.25 }, 'trail top mud, slickmud (own tint), browner'],
  ['Rock',       'tex_rock',      { mean: [0.33, 0.315, 0.29], flat: 0.9, ao: 0.7 }, 'trail top rock (+ face under rock / scree)'],
  ['Gravel',     'tex_gravel',    { mean: [0.44, 0.44, 0.43], flat: 0.8, ao: 0.6, sat: 0.5 }, 'grey stony gravel (not dirt): trail top gravel, scree, ford bed (+ face under gravel)'],
  ['Clay',       'tex_clay',      { mean: [0.48, 0.34, 0.24], flat: 0.8, ao: 0.6 }, 'trail top clay, slickclay (own tint)'],
  ['Grass_dirt', 'tex_grassdirt', { mean: [0.36, 0.30, 0.20], flat: 0.9, ao: 0.6 }, 'future "grassdirt" top surface (no level uses it yet)'],
  ['Log_1',      'tex_log1',      { mean: [0.30, 0.23, 0.17], flat: 0.8, ao: 0.6 }, 'wood logs, variant 1 (cedar bark; grain along v = the log axis)'],
  ['Log_2',      'tex_log2',      { mean: [0.27, 0.20, 0.15], flat: 0.8, ao: 0.6 }, 'wood logs, variant 2 (brown bark 02; grain along v)'],
  ['brown_planks_horiz', 'tex_plank_h', { mean: [0.30, 0.21, 0.15], flat: 0.85, ao: 0.6 }, 'bridge deck: boards run along u (horizontal in the art) -> laid across the trail (u = z)'],
  ['grey_planks_vert',   'tex_plank_v', { mean: [0.26, 0.25, 0.23], flat: 0.85, ao: 0.6 }, 'bridge posts / stringers: boards run along v (vertical in the art) -> grain along the part'],
  ['Boulder',    'tex_boulder',   { mean: [0.40, 0.38, 0.35], flat: 0.8, ao: 0.7 }, 'boulders (rock logs), mesh from the physics shape'],
];
const TEXS = 1024, FLAT_R = 1 / 10;
const TMP = path.join(process.env.TMPDIR || '/tmp', 'o2d-pbr');
/** 16-bit load (normal maps from 16-bit PNGs keep their precision until the final 8-bit write). */
function load16(f) {
  const { w, h } = probe(f), b = ff(['-i', f, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba64le', '-']);
  const d = new Float32Array(w * h * 4); for (let i = 0; i < d.length; i++) d[i] = b.readUInt16LE(2 * i) / 65535;
  return { w, h, d };
}
/** Wrapped box blur of one channel (3 passes ≈ gaussian), radius r px. */
function blurWrap(src, w, h, r, wrapY = true) {
  let a = Float32Array.from(src), b = new Float32Array(src.length);
  for (let pass = 0; pass < 3; pass++) for (const ax of [0, 1]) {
    const n = ax ? h : w, m = ax ? w : h;                                // ax 0: along x (u = row y); ax 1: along y
    for (let u = 0; u < m; u++) {
      const wi = i => (ax && !wrapY ? Math.min(n - 1, Math.max(0, i)) : ((i % n + n) % n));   // y clamps for a strip (shoulders never meet)
      const row = i => (ax ? a[wi(i) * w + u] : a[u * w + wi(i)]);
      let s = 0; for (let i = -r; i <= r; i++) s += row(i);
      for (let i = 0; i < n; i++) { b[ax ? i * w + u : u * w + i] = s / (2 * r + 1); s += row(i + r + 1) - row(i - r); }
    }
    [a, b] = [b, a];
  }
  return a;
}
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
/** Low-frequency brightness spread: std / mean of the wrapped-blurred luminance (big patches, bands, corners). */
function lowFreq(im) {
  const L = new Float32Array(im.w * im.h); for (let i = 0; i < L.length; i++) L[i] = lum(im.d, 4 * i);
  const B = blurWrap(L, im.w, im.h, Math.round(im.w * FLAT_R)); let m = 0, v = 0;
  for (const x of B) m += x / B.length; for (const x of B) v += (x - m) ** 2 / B.length;
  return Math.sqrt(v) / m;
}
function processPbr(zip, name, o) {
  const dir = path.join(TMP, name); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const r = spawnSync('unzip', ['-oqj', zip, '-d', dir]); if (r.status !== 0) throw new Error('unzip ' + zip);
  const pick = re => { const f = fs.readdirSync(dir).find(f => re.test(f)); if (!f) throw new Error(`${zip}: no ${re}`); return path.join(dir, f); };
  let D = load16(pick(/diff/)), N = load16(pick(/nor_gl/)), A = load16(pick(/arm/));
  [D, N, A] = [D, N, A].map(im => resize16(im, TEXS));
  const n = TEXS * TEXS, meta = { src: path.basename(zip), kind: 'pbr', lfRaw: +lowFreq(D).toFixed(3) };
  meta.rawSeam = [seamRatio(D, 'x'), seamRatio(D, 'y')].map(v => +v.toFixed(2));
  // seams: the same half-offset blend on every map (identical weights -> the maps stay registered)
  // displacement (zip *disp* or the sibling textures/<name>_disp.png): registered with the colour (same resize + seam blend)
  const dzip = fs.readdirSync(dir).find(f => /disp/.test(f)), dside = path.join(path.dirname(zip), name + '_disp.png');
  let H = dzip ? load16(path.join(dir, dzip)) : fs.existsSync(dside) ? load16(dside) : null;
  if (H) H = resize16(H, TEXS);
  for (const [k, ax] of [[0, 'x'], [1, 'y']]) if (meta.rawSeam[k] > 1.25) { D = seamless(D, ax); N = seamless(N, ax); A = seamless(A, ax); if (H) H = seamless(H, ax); }
  if (H && Math.max(seamRatio(H, 'x'), seamRatio(H, 'y')) > 1.25) { if (seamRatio(H, 'x') > 1.25) H = seamless(H, 'x'); if (seamRatio(H, 'y') > 1.25) H = seamless(H, 'y'); }   // its own seam (colour wrapped fine)
  if (H) Object.assign(meta, saveDisp(H, name, dzip || path.basename(dside)));
  // flatten low-frequency brightness: colour x (mean / blurred luminance)^flat; AO the same; normals: remove the blurred tilt
  const R = Math.round(TEXS * FLAT_R), L = new Float32Array(n), AO = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = lum(D.d, 4 * i); AO[i] = A.d[4 * i]; }
  const LB = blurWrap(L, TEXS, TEXS, R), AB = blurWrap(AO, TEXS, TEXS, R);
  let lm = 0, am = 0; for (let i = 0; i < n; i++) { lm += LB[i] / n; am += AB[i] / n; }
  const NX = new Float32Array(n), NY = new Float32Array(n); for (let i = 0; i < n; i++) { NX[i] = N.d[4 * i]; NY[i] = N.d[4 * i + 1]; }
  const NXB = blurWrap(NX, TEXS, TEXS, R), NYB = blurWrap(NY, TEXS, TEXS, R);
  for (let i = 0; i < n; i++) {
    const f = clamp01x(Math.pow(lm / Math.max(1e-3, LB[i]), o.flat), 0.5, 2), fa = clamp01x(Math.pow(am / Math.max(1e-3, AB[i]), o.flat), 0.5, 2);
    const ao = Math.min(1, A.d[4 * i] * fa), k = f * (1 - o.ao + o.ao * ao);
    for (let c = 0; c < 3; c++) D.d[4 * i + c] *= k;
    N.d[4 * i] = 0.5 + (NX[i] - NXB[i]); N.d[4 * i + 1] = 0.5 + (NY[i] - NYB[i]);
  }
  // colour: optional saturation, then scale each channel so the mean = o.mean (sRGB values)
  const mean = [0, 0, 0]; for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) mean[c] += D.d[4 * i + c] / n;
  const sat = o.sat || 1, ml = (mean[0] + mean[1] + mean[2]) / 3;
  for (let i = 0; i < n; i++) {
    const p = 4 * i, g = (D.d[p] + D.d[p + 1] + D.d[p + 2]) / 3;
    for (let c = 0; c < 3; c++) D.d[p + c] = (g + (D.d[p + c] - g) * sat) * o.mean[c] / (ml + (mean[c] - ml) * sat);
  }
  const out = { w: TEXS, h: TEXS, d: new Float32Array(4 * n) };            // normal x, y + roughness, opaque
  for (let i = 0; i < n; i++) { out.d[4 * i] = N.d[4 * i]; out.d[4 * i + 1] = N.d[4 * i + 1]; out.d[4 * i + 2] = A.d[4 * i + 1]; out.d[4 * i + 3] = 1; }
  flatten(D);
  const fc = outp(name, '.webp'), fnrm = outp(name, '_n.webp');
  saveWebp(D, fc, 88, false);
  // normals: near-lossless (cwebp -near_lossless 60: ~46 dB, 30 % smaller than lossless; lossy WebP = 4:2:0 chroma = 19-28 dB on
  // x / y, unusable); ffmpeg lossless if cwebp is missing
  const png = path.join(TMP, name + '_n.png'); savePng(out, png);
  const cw = spawnSync('cwebp', ['-quiet', '-lossless', '-near_lossless', '60', '-z', '6', png, '-o', fnrm]);
  if (cw.status !== 0) ff([...raw(out), '-frames:v', '1', '-c:v', 'libwebp', '-lossless', '1', '-compression_level', '6', '-pix_fmt', 'bgra', fnrm], bytes(out));
  let rm = 0; for (let i = 0; i < n; i++) rm += A.d[4 * i + 1] / n;
  Object.assign(meta, { file: rel(name, '.webp'), normal: rel(name, '_n.webp'), w: TEXS, h: TEXS, alpha: false, lf: +lowFreq(D).toFixed(3),
    mean: o.mean, rough: +rm.toFixed(2), bytes: fs.statSync(fc).size, bytesN: fs.statSync(fnrm).size,
    seamX: +seamRatio(D, 'x').toFixed(2), seamY: +seamRatio(D, 'y').toFixed(2), seamNX: +seamRatio(out, 'x').toFixed(2), seamNY: +seamRatio(out, 'y').toFixed(2) });
  if (PREVIEW) { fs.mkdirSync(PREVIEW, { recursive: true }); savePng(resize(roll(D, TEXS >> 1, TEXS >> 1), 512, 512), path.join(PREVIEW, name + '.png')); }
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(png, { force: true });
  return meta;
}
/** Displacement height (grey) -> assets/gl/<name>_disp.bin: DISP² bytes (row-major, 0..255 = 1st..99th percentile of the raw
 *  height, 128 = its median is NOT implied), wrapped-area downscale. Small on purpose: applied once at load to meshes whose vertices
 *  sit ≥ ~3 cm apart (a 1.2-3 m tile / 128 = 1-2.3 cm per texel). */
const DISP = 128;
function saveDisp(H, name, src) {
  const S = TEXS / DISP, o = new Float32Array(DISP * DISP);
  for (let y = 0; y < DISP; y++) for (let x = 0; x < DISP; x++) { let m = 0; for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) m += H.d[4 * ((y * S + j) * TEXS + x * S + i)]; o[y * DISP + x] = m / (S * S); }
  const q = [...o].sort((a, b) => a - b), lo = q[Math.floor(q.length * 0.01)], hi = q[Math.floor(q.length * 0.99)];
  const b = Buffer.alloc(DISP * DISP); for (let i = 0; i < b.length; i++) b[i] = Math.round(Math.min(1, Math.max(0, (o[i] - lo) / Math.max(1e-6, hi - lo))) * 255);
  const f = rel(name, '_disp.bin'); fs.writeFileSync(outp(name, '_disp.bin'), b);
  let m = 0; for (const v of b) m += v / b.length;
  const sr = seamRatio({ w: DISP, h: DISP, d: Float32Array.from({ length: 4 * DISP * DISP }, (_, i) => (i & 3) === 3 ? 1 : b[i >> 2] / 255) }, 'x');
  return { disp: f, dispSrc: src, dispN: DISP, dispMean: +(m / 255).toFixed(3), dispSeamX: +sr.toFixed(2), bytesD: b.length };
}
const clamp01x = (v, a, b) => Math.min(b, Math.max(a, v));
function resize16(im, S) {
  if (im.w === S && im.h === S) return im;
  const b = Buffer.alloc(im.w * im.h * 8); for (let i = 0; i < im.d.length; i++) b.writeUInt16LE(Math.round(Math.min(1, Math.max(0, im.d[i])) * 65535), 2 * i);
  const o = ff(['-f', 'rawvideo', '-pix_fmt', 'rgba64le', '-s', `${im.w}x${im.h}`, '-i', '-', '-vf', `scale=${S}:${S}:flags=lanczos`, '-f', 'rawvideo', '-pix_fmt', 'rgba64le', '-'], b);
  const d = new Float32Array(S * S * 4); for (let i = 0; i < d.length; i++) d[i] = o.readUInt16LE(2 * i) / 65535;
  return { w: S, h: S, d };
}

// -- main ---------------------------------------------------------------------------------------------------------------------
// raw files by folder (Sky/, Layers/, Tyres/, Refs/; Textures/ = PBR zips below, Props/ = tools/process-props.mjs)
const walk = (d, r = '') => fs.readdirSync(d).filter(f => !f.startsWith('.')).flatMap(f => { const p = path.join(d, f), q = r ? r + '/' + f : f;
  return fs.statSync(p).isDirectory() ? (/^(textures|props)$/i.test(q) ? [] : walk(p, q)) : [q]; });
const files = fs.existsSync(RAW) ? walk(RAW).sort() : [];
const TDIR = fs.existsSync(RAW) ? fs.readdirSync(RAW).find(f => /^textures$/i.test(f)) : null;
const zips = TDIR ? fs.readdirSync(path.join(RAW, TDIR)).filter(f => f.endsWith('.zip')).sort() : [];
console.log(`assets/raw: ${files.length} files`);
for (const f of files) {
  const m = MAP.find(e => e[0] === f);
  console.log(`  ${f.padEnd(28)} -> ${m ? (m[1] ? m[1] + '.webp' : '-').padEnd(18) + m[3] : 'UNMAPPED (add it to MAP)'}`);
}
console.log(`assets/raw/textures: ${zips.length} zips`);
const zipOf = k => zips.find(z => z.replace(/\.zip$/, '').split('(')[0].toLowerCase() === k.toLowerCase());
for (const z of zips) { const m = PBR.find(e => zipOf(e[0]) === z); console.log(`  ${z.padEnd(34)} -> ${m ? (m[1] + '(_n).webp').padEnd(22) + m[3] : 'UNMAPPED (add it to PBR)'}`); }
for (const m of MAP) if (!files.includes(m[0]) && m[1]) console.log(`  MISSING ${m[0]} (keeps the committed ${m[1]}.webp)`);
if (args.includes('--list')) process.exit(0);
fs.mkdirSync(OUT, { recursive: true });
const manPath = path.join(OUT, 'manifest.json'), man = fs.existsSync(manPath) ? JSON.parse(fs.readFileSync(manPath, 'utf8')) : {};
for (const [f, name, kind, , opt] of MAP) {
  if (!name || !files.includes(f) || (ONLY && !ONLY.has(name))) continue;
  const t0 = Date.now(), m = processOne(f, name, kind, opt || {});
  man[name] = m;
  const seam = ['seamX', 'seamY'].filter(k => k in m).map(k => `${k} ${m[k]}`).join(' ');
  console.log(`${name.padEnd(13)} ${String(m.w + 'x' + m.h).padEnd(10)} ${(m.bytes / 1024).toFixed(0).padStart(4)} KB ${seam}${m.rawSeam ? ' (raw ' + m.rawSeam.join('/') + ')' : m.rawSeamX ? ' (raw ' + m.rawSeamX + ')' : ''}  ${Date.now() - t0} ms`);
}
// raw gone (Jeep tread / face): upgrade the committed WebP once (`lugsFace` flag): lug count + match (+ optional delight), normal map
for (const [f, name, kind] of MAP) {
  if (!name || files.includes(f) || !man[name] || (ONLY && !ONLY.has(name)) || man[name].lugsFace || !/^wheel_/.test(name)) continue;
  const file = path.join(OUT, man[name].file); if (!fs.existsSync(file)) continue;
  let im = flatten(load(file)); const m = man[name]; let k = FACE_K, wrap = false;
  if (kind === 'wheel') { Object.assign(m, tyreFace(im, m.hollow ? m.hole : 0.58)); saveWebp(im, file, QUAL.wheel, false); }
  else {
    const Nf = (man[name.replace('wheel_tread', 'wheel_face')] || {}).lugs, ls = Nf ? lugStrip(im, Nf, true) : null;
    if (!ls) continue;
    im = ls.im; m.aspect = +(m.aspect * ls.scale).toFixed(3); Object.assign(m, ls.meta);
    m.w = im.w; m.h = im.h; m.seamX = +seamRatio(im, 'x').toFixed(2); saveWebp(im, file, QUAL.treadv, false); k = 9.0; wrap = true;
  }
  m.bytes = fs.statSync(file).size; m.normal = rel(name, '_n.webp'); m.bytesN = saveNormal(heightNormal(im, wrap, k, kind === 'wheel' ? [m.hole, 0.985] : null), outp(name, '_n.webp'));
  console.log(`${name.padEnd(18)} upgraded from the committed WebP (${m.w}x${m.h}, ${m.lugs ? m.lugs + ' face lugs' : m.lugsStrip + ' lugs x ' + m.reps + ' reps'}, normal ${(m.bytesN / 1024).toFixed(0)} KB)`);
}
for (const [k, name, o] of PBR) {
  const z = zipOf(k); if (!z || (ONLY && !ONLY.has(name))) continue;
  const t0 = Date.now(), m = processPbr(path.join(RAW, TDIR, z), name, o); man[name] = m;
  console.log(`${name.padEnd(14)} ${(m.bytes / 1024).toFixed(0).padStart(4)} + ${(m.bytesN / 1024).toFixed(0).padStart(4)} KB seam ${m.seamX}/${m.seamY} n ${m.seamNX}/${m.seamNY} (raw ${m.rawSeam.join('/')}) lowfreq ${m.lfRaw} -> ${m.lf}  ${Date.now() - t0} ms`);
}
// water ripple normal map (assets/raw/textures/water_map_n.png, OpenGL tangent normals, tiles): lossless WebP as-is (it is data)
{ const src = path.join(RAW, TDIR, 'water_map_n.png'), name = 'tex_water';
  if (fs.existsSync(src) && (!ONLY || ONLY.has(name))) {
    fs.mkdirSync(path.join(OUT, 'water'), { recursive: true }); const out = path.join(OUT, 'water', 'tex_water_n.webp');
    const cw = spawnSync('cwebp', ['-quiet', '-lossless', '-z', '6', src, '-o', out]);
    if (cw.status !== 0) ff(['-i', src, '-c:v', 'libwebp', '-lossless', '1', '-compression_level', '6', out]);
    man[name] = { src: 'water_map_n.png', kind: 'normal', file: 'water/tex_water_n.webp', normal: 'water/tex_water_n.webp', bytes: fs.statSync(out).size };
    console.log(`${name.padEnd(14)} ${(man[name].bytes / 1024).toFixed(0).padStart(4)} KB (normal only)`);
  } }
// gorge river pack (assets/raw/textures/river/: normal-primary-opengl.png, normal-detail-opengl.png, height.png; 1024² seamless,
// OpenGL normals): 512² lossless WebP each (data: no sRGB), manifest tex_river_n1 / tex_river_n2 / tex_river_h
{ const dir = path.join(RAW, TDIR || 'textures', 'river'), parts = [['tex_river_n1', 'normal-primary-opengl.png'], ['tex_river_n2', 'normal-detail-opengl.png'], ['tex_river_h', 'height.png']];
  if (fs.existsSync(dir) && (!ONLY || parts.some(p => ONLY.has(p[0])))) {
    fs.mkdirSync(path.join(OUT, 'water'), { recursive: true });
    for (const [name, f] of parts) {
      const src = path.join(dir, f); if (!fs.existsSync(src)) continue;
      const out = path.join(OUT, 'water', name.replace('tex_', '') + '.webp');
      ff(['-i', src, '-vf', 'scale=512:512:flags=lanczos' + (name.endsWith('_h') ? ',format=gray' : ''), '-c:v', 'libwebp', '-lossless', '1', '-compression_level', '6', out]);
      man[name] = { src: 'river/' + f, kind: name.endsWith('_h') ? 'height' : 'normal', file: 'water/' + path.basename(out), bytes: fs.statSync(out).size };
      console.log(`${name.padEnd(14)} ${(man[name].bytes / 1024).toFixed(0).padStart(4)} KB`);
    } } }
for (const k of Object.keys(man)) if (man[k] && man[k].file && !fs.existsSync(path.join(OUT, man[k].file))) delete man[k];   // removed outputs
man.skyMap = { day: 'sky_day', dusk: 'sky_dusk', overcast: 'sky_overcast', night: 'sky_night' };
fs.writeFileSync(manPath, JSON.stringify(man, null, 1) + '\n');
const all = fs.readdirSync(OUT, { recursive: true }).filter(f => /\.(webp|bin)$/.test(f)); let tot = 0; for (const f of all) tot += fs.statSync(path.join(OUT, f)).size;
console.log('sky per atmosphere: ' + Object.entries(man.skyMap).map(([a, s]) => `${a} -> ${s}`).join(', '));
console.log(`assets/gl total: ${(tot / 1024).toFixed(0)} KB (${all.filter(f => f.endsWith('.webp')).length} WebP)`);
// limit: 1.3; alpha layers 2.0 (the neighbour mean is tiny over smooth mist / clear sky, so the ratio overstates; check the preview)
const bad = [...report, ...PBR.filter(e => man[e[1]]).map(e => [e[1], man[e[1]]])].filter(([, m]) => Math.max(m.seamX || 0, m.seamY || 0, m.seamNX || 0, m.seamNY || 0) > (m.kind === 'layer' ? 2 : 1.3));
if (bad.length) { console.log('SEAM FAIL: ' + bad.map(([n]) => n).join(', ')); process.exitCode = 1; }
