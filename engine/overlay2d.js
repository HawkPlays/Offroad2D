// engine/overlay2d.js — 2D canvas helpers for the WebGL renderer (the only game renderer since the canvas renderer was dropped):
//   - Overlay2D: the SPOTTER inset's data side on a 2D overlay canvas (level ground + colours, puddles, gorge rivers, rig
//     shape / paint / boxes) — spotter.js draws it; never draws the world itself.
//   - showroom backdrop painters (paintShowroomBg / paintShowroomTrack / paintPlatform: static 2.5D paint -> GL texture).
//   - shared look tables: ATMOS (sky, ridges, tint, sun, lamp per atmosphere), SKY_LAYERS, gradeHex / mix colour helpers.
// Consumes only plain data (getStatic / getShape); no physics.
import { TRAIL } from './trail.js';
import { Terrain, gorgeRivers } from './render-math.js';

const TAU = Math.PI * 2;
const BODY_COLORS = { frame: '#2a2d33', hood: '#d4622b', cab: '#d4622b', bed: '#b9531f' };
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const C30 = Math.cos(Math.PI / 6), S30 = 0.5;
const isWet = n => /mud|bog|clay|slick|swamp/.test(n);

export const ATMOS = {
  day:      { sky: ['#82b1da', '#dde8d6', '#d3c79f'], ridges: ['#adc3cf', '#93afab', '#6f957a', '#4a7450'], tint: null, sun: [0.8, 0.14, 0.045, '#fff7dc'] },
  dusk:     { sky: ['#3a4985', '#e48a62', '#f6c686'], ridges: ['#9a84a6', '#74658e', '#524d70', '#38404e'], tint: 'rgba(255,130,60,0.13)', sun: [0.18, 0.5, 0.07, '#ffd08a'], lamp: 0.45 },
  overcast: { sky: ['#8f9ba6', '#c3cac9', '#b9b6a6'], ridges: ['#a8b2b6', '#8f9e9a', '#738a7f', '#557062'], tint: 'rgba(110,122,132,0.16)', sun: null, lamp: 0.1 },
  night:    { sky: ['#060a1a', '#18223e', '#2a3146'], ridges: ['#28304a', '#1f273d', '#171d2d', '#11161f'], tint: 'rgba(6,12,36,0.52)', sun: [0.74, 0.16, 0.035, '#e8eef8'],
              stars: true, lights: true, lamp: 1 },
};
const hashStr = t => { let h = 2166136261; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const rngOf = seed => { let a = seed || 1; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const h01 = (i, k = 0) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };   // stable per-index noise
const hexRgb = h => { if (!/^#[0-9a-f]{3,6}$/i.test(h)) return [120, 120, 120]; const n = parseInt(h.slice(1), 16); return h.length === 4
  ? [((n >> 8) & 15) * 17, ((n >> 4) & 15) * 17, (n & 15) * 17] : [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export const mix = (h, to, t) => { const a = hexRgb(h), b = hexRgb(to);
  return `rgb(${Math.round(lerp(a[0], b[0], t))},${Math.round(lerp(a[1], b[1], t))},${Math.round(lerp(a[2], b[2], t))})`; };
/** Grounded colour grade for authored terrain colours: a little more saturation (capped, never neon) + contrast around
 *  mid-grey, earth tones nudged warmer, greens deeper + richer, near-greys a faint warm stone cast, water a touch bluer-teal. */
export function gradeHex(hex) {
  let [r, g, b] = hexRgb(hex).map(v => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0, l = (mx + mn) / 2;
  if (mx > mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = (mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60; }
  if (s < 0.08) { h = 34; s = Math.max(s, 0.07); }                       // grey rock / scree: faint warm stone
  else if (h >= 12 && h < 58) { h -= 3; s *= 1.12; }                     // earth / clay / mud: warmer, richer
  else if (h >= 58 && h < 170) { s *= 1.15; l *= 0.95; }                 // greens: deeper
  else if (h >= 170 && h < 215) { h += 4; s *= 1.12; }                   // water / teal
  s = clamp(s * 1.12 + 0.02, 0, 0.78); l = clamp(0.5 + (l - 0.5) * 1.1, 0.04, 0.94);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, P = 2 * l - q, f = t => { t = (t + 1) % 1;
    return t < 1 / 6 ? P + (q - P) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? P + (q - P) * (2 / 3 - t) * 6 : P; };
  return '#' + [f(h / 360 + 1 / 3), f(h / 360), f(h / 360 - 1 / 3)].map(v => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
}
/** Showroom-fresh paint: saturation x1.25 (capped) + a little contrast, so bodies don't read washed out under the tints. */
function paintHex(hex) {
  let [r, g, b] = hexRgb(hex).map(v => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0, l = (mx + mn) / 2;
  if (mx > mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = (mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60; }
  if (s < 0.12) return hex;                                             // greys / blacks stay as authored
  s = clamp(s * 1.25, 0, 0.92); l = clamp(0.5 + (l - 0.5) * 1.08, 0.05, 0.9);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, P = 2 * l - q, f = t => { t = (t + 1) % 1;
    return t < 1 / 6 ? P + (q - P) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? P + (q - P) * (2 / 3 - t) * 6 : P; };
  return '#' + [f(h / 360 + 1 / 3), f(h / 360), f(h / 360 - 1 / 3)].map(v => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
}
export const SKY_LAYERS = [[0.03, 0.47, 0.12, 0], [0.07, 0.55, 0.09, 1], [0.13, 0.63, 0.07, 2], [0.22, 0.71, 0.05, 3]], SKY_BASES = SKY_LAYERS.map(l => l[1]);

export class Overlay2D {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: !!opts.alpha });
    this.level = null; this.shape = null; this.trail = TRAIL; this.ground = []; this.puddles = []; this.rivers = [];
    this.q = { dpr: 2 };             // the GL renderer sets q.dpr to its own before resize()
    this.spotter = null;             // the GL renderer's Spotter (setLevel forwards the level to it)
    this._gradeMap = new Map();
    this.setAtmosphere(opts.atmo);
    this.resize();
  }

  resize() {
    const c = this.canvas, dpr = Math.max(0.5, Math.min(window.devicePixelRatio || 1, this.q.dpr));
    const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    this.w = w; this.h = h; this.dpr = dpr;
  }

  /** Level data the spotter reads: ground runs (base profile + top / cap colours), trail, puddles, gorge rivers, groundY. */
  setLevel(level) {
    this.level = level;
    const TR = this.terrain = new Terrain(level);                    // shared drawn-terrain math (render-math.js)
    this._gradeMap = new Map();
    this.trail = TR.trail;
    this.ground = TR.ground;
    for (const g of this.ground) { const c = this._surfColor(g.surface); g.top = mix(c, '#ffffff', 0.12); g.cap = mix(c, '#000000', 0.45); }
    if (this.spotter) this.spotter.setLevel(level);
    const R = rngOf(hashStr(level.name || 'level')), T = this.trail;
    this.puddles = [];                                               // glossy puddles on soft runs (seeded by level name)
    for (const g of this.ground) if (isWet(g.surface)) {
      const b = g.base;
      for (let x = b[0][0] + 1; x < b.at(-1)[0] - 0.8; x += 1.8 + R() * 2.6)
        this.puddles.push({ x, z: (R() * 2 - 1) * T.edge * 0.85, rx: 0.35 + R() * 0.55, rz: 0.12 + R() * 0.16, ph: R() * TAU });
    }
    this.rivers = gorgeRivers(level.bridges, x => this.groundY(x));   // gorges under the bridges: a river at the floor (render-math)
  }

  /** Rig data the spotter reads: shape, paint colours, per-kind chassis boxes. */
  setVehicle(shape) {
    this.shape = shape;
    const pt = shape.paint || {};
    this.colors = { ...BODY_COLORS, ...(pt.body ? { hood: pt.body, cab: pt.body } : {}), ...(pt.bed ? { bed: pt.bed } : {}), ...(pt.frame ? { frame: pt.frame } : {}),
      body: pt.body || BODY_COLORS.cab, trim: pt.trim || '#2a2c30', accent: pt.accent || '#16171a' };
    for (const k of ['hood', 'cab', 'bed', 'body']) if (this.colors[k]) this.colors[k] = paintHex(this.colors[k]);
    this.box = {};
    for (const s of shape.shapes) {
      const b = this.box[s.kind] || (this.box[s.kind] = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity });
      for (const p of s.points) { b.x0 = Math.min(b.x0, p[0]); b.x1 = Math.max(b.x1, p[0]); b.y0 = Math.min(b.y0, p[1]); b.y1 = Math.max(b.y1, p[1]); }
    }
  }

  /** Highest authored ground at x (render-math Terrain). */
  groundY(x) { return this.terrain ? this.terrain.groundY(x) : 0; }

  /** Lighting / atmosphere preset by name (ATMOS key); anything else picks one at random (per playthrough). */
  setAtmosphere(name) {
    const keys = Object.keys(ATMOS);
    this.atmoName = keys.includes(name) ? name : keys[Math.floor(Math.random() * keys.length)];
    this.atmo = ATMOS[this.atmoName];
    return this.atmoName;
  }

  _surfColor(name) {                                                // authored colour, colour-graded once (gradeHex), cached
    let c = this._gradeMap.get(name);
    if (!c) { const s = this.level.surfaces[name]; this._gradeMap.set(name, c = gradeHex((s && s.color) || '#777')); }
    return c;
  }
}

// -- showroom backdrop (static per framing; the GL renderer paints it on a 2D canvas -> texture). S = { ctx, w, h, _srG } ----

/** Warm studio backdrop: wall + floor gradients, dark side pillars, ceiling lamps with soft downward cones and wall washes. */
export function paintShowroomBg(S, hy, cx, cy, pl) {
  const { ctx, w, h } = S, key = w + '|' + h + '|' + Math.round(hy) + '|' + Math.round(cx);
  let G = S._srG;
  if (!G || G.key !== key) {
    G = S._srG = { key };
    G.wall = ctx.createLinearGradient(0, 0, 0, hy);
    G.wall.addColorStop(0, '#16110d'); G.wall.addColorStop(0.55, '#33281f'); G.wall.addColorStop(1, '#4a3b2e');
    G.floor = ctx.createLinearGradient(0, hy, 0, h);
    G.floor.addColorStop(0, '#5a4837'); G.floor.addColorStop(0.35, '#3e3227'); G.floor.addColorStop(1, '#1a1511');
    G.pool = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(pl * 1.6, w * 0.32));
    G.pool.addColorStop(0, 'rgba(255,214,160,0.30)'); G.pool.addColorStop(0.5, 'rgba(255,200,140,0.10)'); G.pool.addColorStop(1, 'rgba(255,200,140,0)');
    G.side = ctx.createLinearGradient(0, 0, w, 0);
    for (const [t, a] of [[0, 0.62], [0.12, 0.18], [0.2, 0.32], [0.3, 0], [0.7, 0], [0.8, 0.32], [0.88, 0.18], [1, 0.62]]) G.side.addColorStop(t, `rgba(8,6,4,${a})`);
    G.cone = ctx.createLinearGradient(0, 0, 0, hy + (h - hy) * 0.4);
    G.cone.addColorStop(0, 'rgba(255,226,180,0.20)'); G.cone.addColorStop(1, 'rgba(255,214,160,0)');
    G.wash = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    G.wash.addColorStop(0, 'rgba(255,214,160,0.26)'); G.wash.addColorStop(1, 'rgba(255,214,160,0)');
    G.lamp = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    G.lamp.addColorStop(0, 'rgba(255,246,226,1)'); G.lamp.addColorStop(0.25, 'rgba(255,226,180,0.55)'); G.lamp.addColorStop(1, 'rgba(255,214,160,0)');
  }
  ctx.fillStyle = G.wall; ctx.fillRect(0, 0, w, hy + 1);
  ctx.fillStyle = G.floor; ctx.fillRect(0, hy, w, h - hy);
  ctx.fillStyle = 'rgba(255,230,190,0.10)'; ctx.fillRect(0, hy - 1, w, Math.max(1, h * 0.004));   // wall / floor seam catches light
  for (const f of [0.08, 0.3, 0.7, 0.92]) {                         // wall washes (scalloped light below each lamp)
    ctx.setTransform(h * 0.2, 0, 0, h * 0.42, f * w, hy * 0.08); ctx.fillStyle = G.wash; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = G.cone;                                          // soft downward cones (haze), the centre key light widest
  for (const [f, a, b] of [[0.2, 0.02, 0.1], [0.8, 0.02, 0.1], [cx / w, 0.03, 0.2]]) {
    const x = f * w; ctx.beginPath(); ctx.moveTo(x - a * w, 0); ctx.lineTo(x + a * w, 0); ctx.lineTo(x + b * w, h); ctx.lineTo(x - b * w, h); ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = G.pool; ctx.fillRect(0, hy, w, h - hy);
  ctx.fillStyle = G.side; ctx.fillRect(0, 0, w, h);
  for (const f of [0.2, cx / w, 0.8]) {                             // ceiling lamps
    ctx.setTransform(h * 0.07, 0, 0, h * 0.03, f * w, h * 0.004); ctx.fillStyle = G.lamp; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** Dark glass slab, top at y = 0: x px ± PL, z ± PW, thickness PT (world, pre-transform). Lit edges, sheen, contact shadow. */
export function paintPlatform(S, px, PL, PW, PT, v) {
  const ctx = S.ctx, x0 = px - PL, x1 = px + PL;
  const P = (x, y, z) => [x + z * C30, y - z * S30];
  const fl = P(x0, 0, -PW), fr = P(x1, 0, -PW), nr = P(x1, 0, PW), nl = P(x0, 0, PW);
  const poly = (pts, fill) => { ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]); ctx.closePath(); if (fill) { ctx.fillStyle = fill; ctx.fill(); } };
  // floor shadow under the slab
  ctx.save(); ctx.transform(PL * 1.25, 0, PW * 1.3 * C30, -PW * 1.3 * S30, px, -PT - 0.02);
  let g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, 'rgba(0,0,0,0.5)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill(); ctx.restore();
  // left + near faces (thick glass: green-tinted, bright top lip)
  const d = [0, -PT];
  const add = (p, q) => [p[0] + q[0], p[1] + q[1]];
  // thick float glass seen edge-on: bright green-teal edge faces (light travels through the slab)
  g = ctx.createLinearGradient(0, 0, 0, -PT); g.addColorStop(0, 'rgba(190,240,225,0.85)'); g.addColorStop(0.45, 'rgba(90,160,145,0.7)'); g.addColorStop(1, 'rgba(40,90,82,0.8)');
  // (no end faces: the stone lane meets the glass ends flush, one solid surface)
  poly([nl, nr, add(nr, d), add(nl, d)], g);
  // top: lightly smoked glass (grey-black tint, floor still shows through), cooler far edge catching the room light
  poly([fl, fr, nr, nl], 'rgba(16,18,20,0.30)');
  g = ctx.createLinearGradient(0, fl[1], 0, nl[1]); g.addColorStop(0, 'rgba(200,225,220,0.24)'); g.addColorStop(0.5, 'rgba(120,150,148,0.10)'); g.addColorStop(1, 'rgba(40,50,52,0.26)');
  poly([fl, fr, nr, nl], g);
  ctx.save(); poly([fl, fr, nr, nl]); ctx.clip();
  ctx.save(); ctx.transform(PL * 0.9, 0, PW * C30, -PW * S30, px, 0);
  g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, 'rgba(255,214,160,0.16)'); g.addColorStop(1, 'rgba(255,214,160,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill(); ctx.restore();
  ctx.fillStyle = 'rgba(255,250,240,0.12)';                        // diagonal sheen bands (polished surface)
  for (const [a, b] of [[-0.55, -0.35], [-0.25, -0.18], [0.35, 0.6]]) {
    const ua = px + a * PL * 2, ub = px + b * PL * 2;
    poly([P(ua - 1.2, 0, -PW), P(ub - 1.2, 0, -PW), P(ub + 1.2, 0, PW), P(ua + 1.2, 0, PW)]);
    ctx.fill();
  }
  // contact shadow under the truck (body + tyres), tightens as it settles
  let gap = Infinity; for (const o of v.wheels) gap = Math.min(gap, o.y - (o.radius || 0.4));
  const lift = clamp(gap / 0.8, 0, 1);
  ctx.save(); ctx.transform(PL * 0.62, 0, 1.25 * C30, -1.25 * S30, v.x, 0);
  g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, `rgba(0,0,0,${(0.62 - 0.35 * lift).toFixed(3)})`); g.addColorStop(0.7, 'rgba(0,0,0,0.25)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill(); ctx.restore();
  ctx.restore();
  // edges: bright near lip, softer far + side edges
  ctx.lineWidth = 0.04; ctx.strokeStyle = 'rgba(235,255,248,0.9)';   // polished near lip catches the light
  ctx.beginPath(); ctx.moveTo(nl[0], nl[1]); ctx.lineTo(nr[0], nr[1]); ctx.stroke();
  ctx.lineWidth = 0.015; ctx.strokeStyle = 'rgba(220,240,232,0.5)';
  ctx.beginPath(); ctx.moveTo(fl[0], fl[1]); ctx.lineTo(fr[0], fr[1]); ctx.stroke();   // far edge only (ends meet the lane)
  ctx.strokeStyle = 'rgba(180,220,210,0.25)';
  ctx.beginPath(); ctx.moveTo(nl[0], nl[1] - PT); ctx.lineTo(nr[0], nr[1] - PT); ctx.stroke();
}

/** Showroom drive lane: dark slate pavers at y = 0 (the physics floor), wide enough for every truck, warm grout joints,
 *  a slim brushed-steel kerb on each side and a shallow near face. Flat fills (no gradients), static seeded tones. */
export function paintShowroomTrack(S, x0, x1, PT, g0, g1, TW) {
  // two runs, [x0, g0] and [g1, x1]: same width + thickness as the glass, so lane and stand meet edge to edge
  const ctx = S.ctx, P = (x, y, z) => [x + z * C30, y - z * S30];
  const quad = (a, b, c, d, fill) => { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); };
  const L = 0.95;
  for (const [ra, rb] of [[x0, g0], [g1, x1]]) {
    if (rb <= ra) continue;
    quad(P(ra, 0, TW), P(rb, 0, TW), P(rb, -PT, TW), P(ra, -PT, TW), '#1c1814');               // near face
    quad(P(ra, 0, -TW), P(rb, 0, -TW), P(rb, 0, TW), P(ra, 0, TW), '#221e1a');                 // grout bed
    for (let k = Math.floor(ra / L) - 1; k * L < rb; k++) for (const [za, zb, off] of [[-TW, 0, 0], [0, TW, 0.5]]) {   // pavers, staggered
      const xa = Math.max(ra, (k + off) * L + 0.02), xb = Math.min(rb, (k + off + 1) * L - 0.02), t = h01(k, za < 0 ? 3 : 7);
      if (xb <= xa) continue;
      quad(P(xa, 0, za + 0.03), P(xb, 0, za + 0.03), P(xb, 0, zb - 0.03), P(xa, 0, zb - 0.03), t < 0.33 ? '#3a342d' : t < 0.66 ? '#433b33' : '#362f29');
    }
    ctx.lineWidth = 0.04; ctx.strokeStyle = '#8d8a84';                                         // steel kerbs on the edges
    for (const z of [-TW, TW]) { const a = P(ra, 0, z), b = P(rb, 0, z); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
  }
}
