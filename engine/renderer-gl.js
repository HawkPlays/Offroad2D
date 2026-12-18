// engine/renderer-gl.js — the game renderer: WebGL (three.js r170, engine/vendor/three.mjs). No WebGL = index.html shows a
// "device not supported" screen (the old 2D canvas renderer is gone). Consumes only plain data (getStatic / getDynamic /
// getShape / getState); shared geometry + camera framing come from render-math.js (the node tests use the same functions).
// Camera = the 2.5D view: oblique parallel projection, screen = ox + (x + z·cos30)·ppm, oy − (y − z·sin30)·ppm, framing by
// camFollow with the trail-depth follow. Background = screen-space sky + parallax ridges + atmosphere tint (bg pass; colours
// = overlay2d.js ATMOS); the world is lit (sRGB out, ACES) per atmosphere. 2D canvas helpers (spotter overlay, showroom
// backdrop paint): overlay2d.js.
// headless (node tests: no WebGL): the scene graph is built and posed, nothing is drawn.
import * as THREE from './vendor/three.mjs';
import { TUNING } from './tuning.js';
import { BRIDGE } from './physics.js';
import { createBodyFx, sootOf, lampLevel, lampRate } from './fx.js';
import { edgeDrop, ropeHull, ropeRowZ, ropeEndZ, rutAt } from './trail.js';
import { Terrain, lumpLayout, camPitch, zoomStep, camFollow, camHeave, viewOrigin, bodyBasis, C30, S30, gorgeRivers } from './render-math.js';
import { Overlay2D, ATMOS as ATMOS25, SKY_LAYERS, gradeHex, mix, paintShowroomBg, paintShowroomTrack, paintPlatform } from './overlay2d.js';
import { makeTyre, tyreMaterial } from './gl-wheel.js';
import { rigModel } from './gl-rigs.js';
import { suspTube, suspDiff, suspCoil } from './gl-rigkit.js';
import { fanSprite, glowSprite } from './lights.js';
import { dispMap, triDisp, logGeometry, lumpStone, boardsGeometry, postGeometry } from './gl-detail.js';
import { waterGeometry, bankGeometry, wetBandGeometry, fordShore, fordWetGeometry, waterMaterial, wetUniforms, wetPatch, boardTexture, flagGeometry, waveFlag, createShake } from './gl-scene.js';
import { Spotter } from './spotter.js';
import { reliefMesh, reliefTyre, reliefAt, patchAt } from './relief.js';
import { createGlAuto } from './gl-auto.js';
import { EdgeProps, EdgeLine } from './gl-props.js';
import { pumpX, pumpZ, padGeometry, buildPump, tickPump, buildMarks, tickMarks, secStep, buildAntenna, poseAntenna, buildCan } from './gl-dress.js';
import { paintIcon } from './icons.js';
import { str } from './strings.js';
import { SURF_TEX, surfClass, faceClass, TEX_CLASSES, groundMaterial, groundAttrs, boulderGeometry, creaseNormals, blobTexture, fbm, GROUND_WET } from './gl-ground.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const UP3 = new THREE.Vector3(0, 1, 0);
/** How dusty a surface is (haze, grit) 0..1: bare rock / wood hardly give any, wet ground none. */
export const dustOf = n => (/mud|bog|clay|slick|swamp|ford|water|river|wet|ice|snow/.test(n || '') ? [0, 0] : /wood|log|plank|bridge/.test(n || '') ? [0.04, 0] : /scree|gravel/.test(n || '') ? [0.6, 1]
  : /rock|stone|boulder|granite|slab/.test(n || '') ? [0.12, 0.2] : /grass/.test(n || '') ? [0.35, 0.5] : [1, 0.7]);
/** Dust made by one tyre (pure): slip = contact slip m/s, v = truck m/s -> { haze puffs / s, grit grains / s, spin 0..1, roll 0..1 }. Nothing below a
 *  brisk walk or a slight slip (a crawl raises no dust): tyres lift fines by spinning, or by the air they drag along at speed. */
export function tyreDust(surface, slip, v, load = 1) {
  const sm = (x, a, b) => { const u = clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); }, [h, g] = dustOf(surface);
  const spin = sm(Math.abs(slip), 0.8, 4.5), roll = sm(Math.abs(v), 3, 13), L = clamp(load, 0, 1.3);
  return { haze: h * L * (12 * spin + 9 * roll), grit: g * L * (16 * spin + 3 * roll * roll), spin, roll };
}
/** Air the truck drags through hanging dust (pure): puff at (dx, dy, dz) from the truck's ground point, R 0..1 its random -> out [target vx, vy, vz,
 *  strength 0..1], false = untouched. Under / beside the body the air is carried along, squeezed out to the sides and rolled up; just behind
 *  the tail the low pressure sucks it after the truck. Grows with speed (none at a crawl). */
export function dustWake(dx, dy, dz, w, R, out) {
  const sp = Math.abs(w.vx), f = clamp((sp - 1) / 5, 0, 1), dir = w.vx < 0 ? -1 : 1, ax = dx * dir, W = w.B + 0.5;
  if (f <= 0 || dy > w.H || dy < -0.5 || Math.abs(dz) > W || ax > w.L + 0.4 || ax < -w.L - 2.5) return false;
  const tail = ax < -w.L, side = dz < 0 ? -1 : 1, k = tail ? 1 + (ax + w.L) / 2.5 : 1, edge = clamp((W - Math.abs(dz)) / 0.5, 0, 1);
  out[0] = w.vx * (tail ? 0.45 * k : 0.3 + 0.25 * R); out[1] = sp * (tail ? 0.10 : 0.05 + 0.12 * R); out[2] = (w.vz || 0) + (tail ? -dz * 0.8 : side * sp * (0.12 + 0.16 * R));
  out[3] = f * k * edge;
  return out[3] > 0.02;
}
const WFX = { wetD: 0.03, splashV: 0.8, splashRef: 8, splashMin: 4, splashMax: 34, bowV: 1.5, bowRate: 9, bowMax: 60 };
const isRock = n => /rock|stone|boulder/.test(n || ''), isWet = n => /mud|bog|clay|slick|swamp/.test(n || ''), isWater = n => /ford|water|river/.test(n || '');
const QMODES = { low: 1, med: 1.5, high: 2 };
// art (assets/gl, built by tools/process-assets.mjs from the git-ignored assets/raw): ground classes = gl-ground.js SURF_TEX
// (colour + normal/roughness per class), skies, parallax layers, wheel. Until every file has loaded (and headless) the untextured look.
const ART = typeof document !== 'undefined' ? new URL('../assets/gl/', import.meta.url).href : null;
const LAYER_ART = ['bg_mountains', 'bg_pines', 'bg_bushes'];

// world light per atmosphere (physical units, r170): hemisphere sky / ground + intensity, sun colour + intensity + direction, ambient,
// tone-mapping exposure, lamp night share. Sky, ridges + tint = overlay2d.js ATMOS. Tuned on the phone: average luminance
// of the GL frame within ~10 % of the 2.5D frame per atmosphere (tools/gl-compare.html).
// world light per atmosphere (physical units, r170; Standard/Lambert diffuse = albedo x irradiance / pi): hemisphere sky / ground +
// intensity, sun colour + intensity + direction (also the shadow), ambient, rim (back light: colour, intensity, direction from the
// truck), tone-mapping exposure, lamp night share, parallax layer colour / haze / grade (con = contrast about mid grey, sat).
// Style: dark, earthy, deep shadows (low fill), warm low sun; night = moon + headlights, rock stays dark.
const ATMOS = {
  day:      { hs: '#c4d2e6', hg: '#5a4632', hi: 0.75, sun: '#ffe2bc', si: 4.4, sd: [-0.62, 0.62, 0.48], amb: '#e8ecf4', ai: 0.3,
    rim: '#ffe4bc', ri: 1.4, rd: [0.75, 0.45, -0.85], exp: 1, night: 0, lay: '#f0f0f0', haze: '#b8c6d4', con: 1.3, sat: 1.12 },
  dusk:     { hs: '#d8b0a0', hg: '#4a3226', hi: 0.6, sun: '#ffa868', si: 4.4, sd: [-0.88, 0.32, 0.42], amb: '#ffd8c4', ai: 0.25,
    rim: '#ffb070', ri: 2.0, rd: [0.85, 0.3, -0.7], exp: 1.1, night: 0.4, lay: '#c49c94', haze: '#cc8c74', con: 1.25, sat: 1.05 },
  overcast: { hs: '#c8d0d8', hg: '#4e4a44', hi: 1.8, sun: '#e8ecf0', si: 1.6, sd: [-0.2, 1, 0.35], amb: '#e6e8ea', ai: 0.45,
    rim: '#dce4ea', ri: 0.5, rd: [0.6, 0.6, -0.8], exp: 1, night: 0.1, lay: '#d0d4d6', haze: '#a8aeb4', con: 1.2, sat: 0.95 },
  night:    { hs: '#405078', hg: '#14161e', hi: 1.0, sun: '#8ea6dc', si: 1.3, sd: [0.45, 0.8, 0.35], amb: '#4c5888', ai: 0.25,
    rim: '#9cb4ee', ri: 0.7, rd: [-0.6, 0.5, -0.8], exp: 1, night: 1, lay: '#3c4866', haze: '#1c2438', con: 1.15, sat: 0.9 },
  showroom: { hs: '#ffe6c8', hg: '#c0a888', hi: 2.0, sun: '#fff0dc', si: 2.5, sd: [0.1, 1, 0.5], amb: '#ffe0c0', ai: 3.0, exp: 1, night: 0 },
};
const ATMO_KEYS = ['day', 'dusk', 'overcast', 'night'];
/** Bark texture of a wood log = its level data (`wood: 'a' | 'b'`, visual only; missing = 'a'), never picked by the renderer. */
const woodTex = d => (d.wood === 'b' ? 'log2' : 'log1');
// per-vehicle tyre art (truck JSON look.tyreArt: '' = the default wheel_face / wheel_tread), displacement map classes
const TYRE_ART = ['', 'bogger', 'buggy', 'truggy', 'fango'];
const DISP_CLASSES = ['rock', 'boulder', 'log1', 'log2', 'plank_h', 'plank_v'];
const ROPE_N = TUNING.rope.n, ROPE_R = TUNING.rope.r;   // winch rope: segments, radius (m) (shared with the physics pull)
const DECK_W = 1.9;   // bridge deck half width (rope rails at physics BRIDGE.rail 1.85)
const DUSTC = new THREE.Color('#e4d6b8'), SMOKEC = new THREE.Color('#3a3b3e'), SOOTC = new THREE.Color('#0b0b0c'), STEAMC = new THREE.Color('#f2f4f5'), GREYC = new THREE.Color('#a3a6a9');

let seed = 0x9e3779b9;                                                  // render-only noise (never touches the sim)
const rnd = () => { seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) | 0; return ((seed >>> 0) % 100000) / 100000; };
const lin = (hex, out = new THREE.Color()) => out.set(hex);             // sRGB hex -> working (linear) colour

/** Tiled grey noise texture (no canvas: works headless), value noise over 2 octaves + grain. */
function noiseTex(n = 128) {
  const d = new Uint8Array(n * n * 4), g = new Float32Array(17 * 17);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  const v = (x, y, s) => { const fx = x / n * s, fy = y / n * s, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy, w = k => k % s;
    const at = (a, b) => g[w(a) * 17 + w(b)], sm = t => t * t * (3 - 2 * t);
    return lerp(lerp(at(ix, iy), at(ix + 1, iy), sm(tx)), lerp(at(ix, iy + 1), at(ix + 1, iy + 1), sm(tx)), sm(ty)); };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const k = 0.55 * v(x, y, 4) + 0.3 * v(x, y, 16) + 0.15 * rnd(), c = Math.round(204 + 51 * k), o = 4 * (y * n + x);
    d[o] = d[o + 1] = d[o + 2] = c; d[o + 3] = 255;
  }
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;          // linear 0.8 .. 1 (detail, not a darkening)
  return t;
}
/** Old steel winch cable (code-built, no art): one tile = the full circumference (u) x one lay length (v) of a 6-strand rope.
 *  Returns {map, normal}: map = galvanised grey with dark grooves between the strands, grime in the grooves and a few rust
 *  flecks (linear, x the instance colour); normal = the strand humps + the fine wire twist inside each strand (opposite lay). */
function cableTex(n = 64) {
  const C = TUNING.render.gl.cable, S = C.strands, h = new Float32Array(n * n), hump = f => Math.sqrt(Math.max(0, 1 - (2 * f - 1) ** 2));
  const fr = x => x - Math.floor(x), hs = (x, y) => fr(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n, v = y / n, f = fr(u * S + v * S), w = fr((u * S - v * S * 0.5) * 4);   // strand phase (one turn per lay), wire phase
    h[y * n + x] = hump(f) * (0.8 + 0.2 * hump(w));
  }
  const nd = new Uint8Array(n * n * 4), cd = new Uint8Array(n * n * 4), base = new THREE.Color(C.color), dirt = new THREE.Color(C.grime), rust = new THREE.Color(C.rust), c = new THREE.Color();
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const at = (a, b) => h[((b + n) % n) * n + ((a + n) % n)], dx = (at(x + 1, y) - at(x - 1, y)) * C.bump, dy = (at(x, y + 1) - at(x, y - 1)) * C.bump, l = Math.hypot(dx, dy, 1), o = 4 * (y * n + x);
    nd[o] = Math.round((0.5 - 0.5 * dx / l) * 255); nd[o + 1] = Math.round((0.5 - 0.5 * dy / l) * 255); nd[o + 2] = Math.round((0.5 + 0.5 / l) * 255); nd[o + 3] = 255;
    const H = at(x, y), g = 1 - H, r = hs(x, y);
    c.copy(base).multiplyScalar(0.55 + 0.45 * H).lerp(dirt, Math.min(1, g * g * 1.3 + 0.25 * r));   // grooves dark + grimy
    if (r > 0.965) c.lerp(rust, 0.6);                                     // rust flecks
    cd[o] = Math.round(c.r * 255); cd[o + 1] = Math.round(c.g * 255); cd[o + 2] = Math.round(c.b * 255); cd[o + 3] = 255;
  }
  const mk = (d, cs) => { const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.colorSpace = cs; t.needsUpdate = true; return t; };
  return { map: mk(cd, THREE.NoColorSpace), normal: mk(nd, THREE.NoColorSpace) };   // colours above are already linear
}
/** Soft round particle sprite (alpha falls off to the rim). */
function softTex(n = 32) {
  const d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const r = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / (n / 2), a = clamp(1 - r, 0, 1), o = 4 * (y * n + x);
    d[o] = d[o + 1] = d[o + 2] = 255; d[o + 3] = Math.round(255 * a * a * (3 - 2 * a));
  }
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

/** Smoke sprite sheet (2 x 2 billows, 128 px each, made once): R = density (warped billow noise under a ragged round falloff), G / B = its slope
 *  (screen-space shading), so a puff has wisps, holes and a lit side instead of a blurred disc. WISP_FRAG picks + turns a cell per particle. */
let wispCache = null;
function wispTex(n = 128) {
  if (wispCache) return wispCache;
  const P = new Float32Array(65536); let r = 7; for (let i = 0; i < 65536; i++) { r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff; P[i] = r / 0x7fffffff; }
  const sm = t => t * t * (3 - 2 * t), vn = (x, y) => { const ix = Math.floor(x), iy = Math.floor(y), tx = sm(x - ix), ty = sm(y - iy), at = (a, b) => P[((b & 255) << 8) | (a & 255)]; return lerp(lerp(at(ix, iy), at(ix + 1, iy), tx), lerp(at(ix, iy + 1), at(ix + 1, iy + 1), tx), ty); };
  const bil = (x, y) => { let a = 0, w = 0.56; for (let o = 0; o < 4; o++) { const q = vn(x, y); a += w * lerp(q, 1 - Math.abs(2 * q - 1), 0.5); x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; w *= 0.52; } return a; };   // soft lobes
  const N = 2 * n, D = new Float32Array(N * N), d = new Uint8Array(N * N * 4);
  for (let c = 0; c < 4; c++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x + 0.5) / n * 2 - 1, v = (y + 0.5) / n * 2 - 1, ox = 31.7 * c + 5, oy = 12.3 * c + 3, wx = vn(u * 1.6 + ox, v * 1.6 + oy) - 0.5, wy = vn(u * 1.6 + oy + 40, v * 1.6 + ox) - 0.5;
    const rr = Math.hypot(u + 0.45 * wx, v + 0.45 * wy), edge = clamp(1 - Math.hypot(u, v), 0, 1), fall = sm(clamp((0.95 - rr) / 0.95, 0, 1)) * sm(Math.min(1, edge * 3));
    D[(y + (c >> 1) * n) * N + x + (c & 1) * n] = clamp(fall * (-0.25 + 2 * bil(u * 2.1 + ox + 1.3 * wx, v * 2.1 + oy + 1.3 * wy)), 0, 1);
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const o = y * N + x, g = (dx, dy) => D[Math.min(N - 1, Math.max(0, y + dy)) * N + Math.min(N - 1, Math.max(0, x + dx))];
    d[4 * o] = Math.round(255 * D[o]); d[4 * o + 1] = Math.round(127.5 + 127.5 * clamp(4 * (g(-3, 0) - g(3, 0)), -1, 1)); d[4 * o + 2] = Math.round(127.5 + 127.5 * clamp(4 * (g(0, -3) - g(0, 3)), -1, 1)); d[4 * o + 3] = 255;
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
  return (wispCache = t);
}
/** vR = random 0..1 (cell + turn; >= 1 = a solid mud clump), vA = age 0..1: the thin parts of the billow dissolve first. */
const WISP_FRAG = `
  vec2 q = gl_PointCoord - 0.5;
  if (vR >= 1.0) diffuseColor.a *= smoothstep(0.5, 0.3, length(q));
  else {
    float an = vR * 6.2832 + (fract(vR * 5.7) - 0.5) * 2.2 * vA, cs = cos(an), sn = sin(an);
    vec2 p2 = vec2(cs * q.x - sn * q.y, sn * q.x + cs * q.y), cell = vec2(step(0.5, fract(vR * 7.3)), step(0.5, fract(vR * 13.7)));
    vec4 tx = texture2D(map, (clamp(p2 + 0.5, 0.01, 0.99) + cell) * 0.5);
    float e = 0.02 + 0.42 * vA * vA; vec2 nr = tx.gb * 2.0 - 1.0; nr = vec2(cs * nr.x + sn * nr.y, -sn * nr.x + cs * nr.y);
    diffuseColor.a *= smoothstep(e, e + 0.7, tx.r) * 1.15;
    diffuseColor.rgb *= clamp(0.95 - 0.12 * nr.x - 0.26 * nr.y, 0.6, 1.3);
  }`;
/** Particle pool (one THREE.Points, per-particle size (m) / growth (m/s) / colour / alpha), swap-remove on death. The camera is orthographic, so
 *  three's point size is plain px (sizeAttenuation does nothing: a 0.75 m puff was drawn 0.75 px wide): _placeCamera sets material.size = px per m. */
class Pool {
  constructor(max, size, map, gravity, drag, rise, glow = false, wisp = null) {
    this.max = max; this.wisp = wisp; this.q = new Float32Array(max * 2); this.clock = 0; this.size = size; this.s = new Float32Array(max); this.gr = new Float32Array(max); this.n = 0; this.g = gravity; this.drag = drag; this.rise = rise;
    this.p = new Float32Array(max * 3); this.v = new Float32Array(max * 3); this.c = new Float32Array(max * 4);
    this.life = new Float32Array(max); this.T = new Float32Array(max); this.a0 = new Float32Array(max);
    const geo = new THREE.BufferGeometry();
    this.pa = new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage); this.ca = new THREE.BufferAttribute(this.c, 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.pa); geo.setAttribute('color', this.ca); geo.setDrawRange(0, 0);
    this.sa = new THREE.BufferAttribute(this.s, 1).setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aSize', this.sa);
    this.qa = new THREE.BufferAttribute(this.q, 2).setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aRA', this.qa);   // random, age
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);   // world-space pool: never frustum-culled
    this.obj = new THREE.Points(geo, new THREE.PointsMaterial({ size: 1, map, vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: false, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending }));
    this.obj.material.onBeforeCompile = sh => { sh.vertexShader = 'attribute float aSize; attribute vec2 aRA; varying float vR; varying float vA;\n' + sh.vertexShader.replace('gl_PointSize = size;', 'gl_PointSize = size * aSize; vR = aRA.x; vA = aRA.y;' + (wisp && wisp.near ? ` gl_Position.z -= ${(wisp.near * 2 / 99).toFixed(5)} * aSize * gl_Position.w;` : ''));   // near: drawn as if `near` x its size closer, so the trail surface in front never slices a puff's lower half off flat
      if (wisp) sh.fragmentShader = 'varying float vR; varying float vA;\n' + sh.fragmentShader.replace('#include <map_particle_fragment>', WISP_FRAG); };
    this.obj.material.customProgramCacheKey = () => (wisp ? 'wisp' + (wisp.near || 0) : 'soft');
    this.obj.frustumCulled = false;
  }
  spawn(x, y, z, vx, vy, vz, col, a, life, size = this.size, grow = 0, clump = false) {
    if (this.n >= this.max) return;
    const i = this.n++, o = 3 * i, q = 4 * i;
    this.p[o] = x; this.p[o + 1] = y; this.p[o + 2] = z; this.v[o] = vx; this.v[o + 1] = vy; this.v[o + 2] = vz;
    this.c[q] = col.r; this.c[q + 1] = col.g; this.c[q + 2] = col.b; this.c[q + 3] = a; this.a0[i] = a; this.life[i] = life; this.T[i] = life; this.s[i] = size; this.gr[i] = grow; this.q[2 * i] = clump ? 1.5 : 0.999 * rnd(); this.q[2 * i + 1] = 0;
  }
  /** wisp {ramp s, turb m/s², calm 1/s, fade s}: puffs fade IN over `fade` (never pop up as a blob); buoyancy + curl only build up with age (hot gas leaves as a jet, slows, then curls and rises). */
  step(dt, floor) {
    this._step(dt, floor);
  }
  /** The truck driving through hanging dust (dustWake per puff; grains / clumps keep flying): w {x, y, z, vx, vz, L half length, B half width, H height}. */
  stir(dt, w) {
    const P = this.p, V = this.v, o = this._wk || (this._wk = [0, 0, 0, 0]);
    let n = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.q[2 * i] >= 1) continue;
      const q = 3 * i;
      if (!dustWake(P[q] - w.x, P[q + 1] - w.y, P[q + 2] - w.z, w, this.q[2 * i], o)) continue;
      const a = 1 - Math.exp(-7 * o[3] * dt); n++;
      V[q] += (o[0] - V[q]) * a; V[q + 1] += (o[1] - V[q + 1]) * a; V[q + 2] += (o[2] - V[q + 2]) * a;
      this.s[i] += 0.5 * o[3] * dt; this.life[i] = Math.min(this.T[i], this.life[i] + 0.35 * o[3] * dt);   // torn open + stirred up again: spreads, hangs a little longer
    }
    return n;
  }
  /** Smoke blown at the ground (nose-up truck, the pipe points down): the puff stops on it (centre `lift` x its size above), what it had
   *  into the ground turns into a spread along it (`spread`, every way, per-puff random), the rest keeps `keep`; it swells by
   *  the hit and lies there until its buoyancy lifts it. No extra puffs: same pool, same life. Past the trail rim there is no ground. */
  _pool(i, o, gy, floor, K) {
    const P = this.p, V = this.v, pen = gy + K.lift * this.s[i] - P[o + 1];
    if (pen <= 0 || Math.abs(P[o + 2]) > (this.rim ?? 2.85)) return;
    const m = (floor(P[o] + 0.15) - floor(P[o] - 0.15)) / 0.3, ny = 1 / Math.sqrt(1 + m * m), nx = -m * ny;   // ground normal (steep: pushed out sideways, never popped up a cliff)
    P[o] += nx * pen * ny; P[o + 1] += ny * pen * ny;
    const vn = V[o] * nx + V[o + 1] * ny; if (vn >= 0) return;
    const hit = -vn, R = this.q[2 * i], a = 6.2832 * ((R * 7.31) % 1), s = hit > 0.3 ? K.spread * hit * (0.4 + 0.8 * ((R * 13.7) % 1)) : 0;
    const vt = (V[o] * ny - V[o + 1] * nx) * (s ? K.keep : 1) + s * Math.cos(a);
    V[o] = vt * ny; V[o + 1] = -vt * nx; V[o + 2] = V[o + 2] * (s ? K.keep : 1) + s * Math.sin(a);
    if (s) this.gr[i] += Math.min(K.growMax, K.grow * hit);
  }
  _step(dt, floor) {
    const P = this.p, V = this.v, k = Math.exp(-this.drag * dt), W = this.wisp, kg = W ? Math.exp(-W.calm * dt) : 1, kc = Math.exp(-0.35 * dt), T0 = (this.clock += dt);
    for (let i = 0; i < this.n;) {
      if ((this.life[i] -= dt) <= 0) {                                 // swap-remove
        const j = --this.n;
        if (i !== j) { for (let c = 0; c < 3; c++) { P[3 * i + c] = P[3 * j + c]; V[3 * i + c] = V[3 * j + c]; } for (let c = 0; c < 4; c++) this.c[4 * i + c] = this.c[4 * j + c]; this.life[i] = this.life[j]; this.T[i] = this.T[j]; this.a0[i] = this.a0[j]; this.s[i] = this.s[j]; this.gr[i] = this.gr[j]; this.q[2 * i] = this.q[2 * j]; }
        continue;
      }
      const o = 3 * i, age = this.T[i] - this.life[i], R = this.q[2 * i], solid = W && R >= 1, kd = solid ? kc : k;   // grains fly, dust hangs in the air
      V[o] *= kd; V[o + 2] *= kd; V[o + 1] = V[o + 1] * kd + (W && !solid ? 0 : this.g) * dt;
      if (W && R < 1) {
        const a = Math.min(1, age / W.ramp), b = a * a * (3 - 2 * a), ph = 6.28 * R;
        V[o + 1] += (this.rise * b + W.turb * b * 0.6 * Math.sin(2.7 * P[o] - 1.3 * T0 + ph)) * dt; V[o] += W.turb * b * Math.sin(2.3 * P[o + 1] + 1.1 * P[o + 2] + 1.7 * T0 + 2 * ph) * dt; this.gr[i] *= kg;
      } else if (!solid) V[o + 1] += this.rise * dt;
      this.q[2 * i + 1] = age / this.T[i];
      P[o] += V[o] * dt; P[o + 1] += V[o + 1] * dt; P[o + 2] += V[o + 2] * dt;
      const gy = floor(P[o]);
      if (W && W.pool) this._pool(i, o, gy, floor, W.pool);
      else if (P[o + 1] < gy) { P[o + 1] = gy; V[o + 1] = 0; V[o] *= 0.5; V[o + 2] *= 0.5; }
      const u = this.life[i] / this.T[i]; this.s[i] += this.gr[i] * dt;
      this.c[4 * i + 3] = this.a0[i] * Math.min(1, u * (W && !solid ? 1.6 : 2.5)) * (W && !solid ? Math.min(1, age / W.fade) : 1);
      i++;
    }
    this.obj.geometry.setDrawRange(0, this.n);
    this.pa.needsUpdate = this.ca.needsUpdate = this.sa.needsUpdate = this.qa.needsUpdate = true;
  }
}

const h01r = (i, k = 0) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };   // stable sky noise
/** CSS colour (hex / rgb / rgba) -> [linear Color, alpha]. */
function cssCol(c) {
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (!m) return [new THREE.Color(c), 1];
  const p = m[1].split(',').map(Number);
  return [new THREE.Color().setRGB(p[0] / 255, p[1] / 255, p[2] / 255, THREE.SRGBColorSpace), p.length > 3 ? p[3] : 1];
}

/** Background pass (screen px, y down, drawn before the world, not tone mapped): the sky: gradient,
 *  stars, sun / moon + halo, 4 parallax ridges + pine fringe + haze bands, then the atmosphere tint. Showroom: the 2.5D
 *  showroom backdrop + lane + glass stand painted by overlay2d.js on a 2D canvas (static per framing) as one textured quad.
 *  The world's tint share is matched by the GL lighting (ATMOS), not by an overlay. */
class Backdrop {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(0, 1, 0, -1, -10, 10);
    const mk = (n, alpha) => {
      const g = new THREE.BufferGeometry(), P = new Float32Array(n * 3), C = new Float32Array(n * 4);
      g.setAttribute('position', new THREE.BufferAttribute(P, 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('color', new THREE.BufferAttribute(C, 4).setUsage(THREE.DynamicDrawUsage));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: alpha, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, forceSinglePass: true }));
      m.frustumCulled = false; m.renderOrder = this.scene.children.length; this.scene.add(m);
      return { m, g, P, C, n: 0, max: n };
    };
    this.sky = mk(1 << 15, true);                                   // everything of the sky pass in one triangle soup (painter order)
    this.sr = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ toneMapped: false, depthTest: false, depthWrite: false }));
    this.sr.frustumCulled = false; this.sr.visible = false; this.scene.add(this.sr);
    this.srKey = ''; this.srCanvas = null; this.seed = Math.random() * 1000;
  }
  _tri(ax, ay, bx, by, cx, cy, ca, cb = ca, cc = ca) {
    const S = this.sky; if (S.n + 3 > S.max) return;
    const P = S.P, C = S.C, i = S.n;
    P[3 * i] = ax; P[3 * i + 1] = -ay; P[3 * i + 3] = bx; P[3 * i + 4] = -by; P[3 * i + 6] = cx; P[3 * i + 7] = -cy;
    P[3 * i + 2] = P[3 * i + 5] = P[3 * i + 8] = 0;
    C.set(ca, 4 * i); C.set(cb, 4 * i + 4); C.set(cc, 4 * i + 8); S.n += 3;
  }
  _quad(x0, y0, x1, y1, ct, cb = ct) { this._tri(x0, y0, x1, y0, x1, y1, ct, ct, cb); this._tri(x0, y0, x1, y1, x0, y1, ct, cb, cb); }
  _rgba(c, a = null) { const [col, al] = cssCol(c); return [col.r, col.g, col.b, a ?? al]; }
  setAtmo(name) {
    this.name = name;
    const A = this.A = ATMOS25[name] || ATMOS25.day, k = this.K = {};
    k.sky = A.sky.map(c => this._rgba(c));
    k.ridge = A.ridges.map(c => this._rgba(c));
    k.haze0 = this._rgba(name === 'night' ? 'rgba(40,50,80,0)' : 'rgba(235,238,230,0)');
    k.haze1 = this._rgba(name === 'night' ? 'rgba(40,50,80,0.18)' : 'rgba(235,238,230,0.16)');
    k.star = this._rgba('rgba(235,240,255,0.8)');
    k.tint = A.tint ? this._rgba(A.tint) : null;
    if (A.sun) { const sc = this._rgba(A.sun[3]); k.sun = sc; k.halo0 = [sc[0], sc[1], sc[2], 0.35]; k.halo1 = [1, 1, 1, 0]; }
  }
  /** One frame of the 2.5D sky for the camera cam {x, y} at ppm, w x h device px. */
  /** Art backdrop (assets/gl): the sky picture of the atmosphere (cover, top-anchored, never tiled) + the parallax layers far ->
   *  near (repeat in x, offset by camera x · parallax, lifted by camera y like the 2.5D ridges, tinted + hazed per atmosphere,
   *  each reaching the view bottom: the last texel row repeats under it). */
  initArt(art) {
    const plane = () => new THREE.PlaneGeometry(1, 1);
    this.art = art;
    this.artSky = new THREE.Mesh(plane(), new THREE.MeshBasicMaterial({ toneMapped: false, depthTest: false, depthWrite: false }));
    this.artSky.frustumCulled = false; this.artSky.renderOrder = -10; this.artSky.visible = false; this.scene.add(this.artSky);
    this.artLayers = art.layers.map((t, i) => {
      const m = new THREE.Mesh(plane(), new THREE.ShaderMaterial({
        uniforms: { map: { value: t }, uRep: { value: 1 }, uOff: { value: 0 }, uVs: { value: 1 }, uBase: { value: 0.6 }, mul: { value: new THREE.Color() }, fogC: { value: new THREE.Color() }, fog: { value: 0 }, fogB: { value: 0 }, con: { value: 1 }, sat: { value: 1 }, dark: { value: 0 } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        // grade (linear): saturation, contrast about mid grey 0.18; haze: fog at the layer top -> fogB at its foot (mist between
        // the ridges: depth reads); dark = foot darkening (near bushes sink into the trail's shade instead of a hard line)
        // base: under the art's foot (tv > 1) the last rows continue (clamped) into haze: alpha -> 1 and colour -> fogC over
        // uBase layer heights, so a climb that lifts the view above a layer's foot shows a hazy valley, never its bottom edge
        fragmentShader: `uniform sampler2D map; uniform float uRep, uOff, uVs, fog, fogB, con, sat, dark, uBase; uniform vec3 mul, fogC; varying vec2 vUv;
          void main() { float tv = (1.0 - vUv.y) * uVs; vec4 t = texture2D(map, vec2(vUv.x * uRep + uOff, 1.0 - min(tv, 0.995)));
            vec3 c = t.rgb * mul; float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
            c = max(mix(vec3(l), c, sat), 0.0); c = 0.18 * pow(c / 0.18 + 1e-4, vec3(con));
            float f = mix(fog, fogB, smoothstep(0.2, 1.0, tv)); c *= 1.0 - dark * smoothstep(0.55, 1.0, min(tv, 1.0));
            float b = smoothstep(0.9, 1.0 + uBase, tv), a = mix(t.a, 1.0, smoothstep(0.92, 1.0 + uBase * 0.5, tv));
            gl_FragColor = vec4(mix(mix(c, fogC, f), fogC, b), a);
            #include <colorspace_fragment>
          }`,
        transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
      m.frustumCulled = false; m.renderOrder = -9 + i; m.visible = false; this.scene.add(m);
      return m;
    });
  }
  _artSky(w, h, ppm, cam) {
    const T = this.art.sky[this.name] || this.art.sky.day, A = ATMOS[this.name] || ATMOS.day, G = TUNING.render.gl;
    this.sky.m.visible = false;
    const iw = T.image.width, ih = T.image.height, k = Math.max(w / iw, h / ih), sw = iw * k, sh = ih * k;
    const S = this.artSky; S.visible = true; S.material.map !== T && (S.material.map = T, S.material.needsUpdate = true);
    S.position.set(w / 2, -sh / 2, 0); S.scale.set(sw, sh, 1);
    this.artLayers.forEach((m, i) => {
      const [par, top, hf, haze, hazeB, dark] = G.layers[i] || G.layers[G.layers.length - 1], t = m.material.uniforms.map.value;
      // vertical parallax by depth: the camera climbing (cam.y above the level's mid height yRef) moves the layer DOWN the screen
      // by par x layerVy of the world's own move (far layers move least); the quad always reaches the view bottom (hazy base)
      const Ht = h * hf, tw = Ht * t.image.width / t.image.height, lift = (cam.y - (this.yRef || 0)) * ppm * par * (G.layerVy ?? 1) + h * 0.02;
      const y0 = h * top + lift, Hm = Math.max(1, h - y0);
      const U = m.material.uniforms; U.uBase.value = G.layerBase ?? 0.6;
      U.uRep.value = w / tw; U.uOff.value = ((cam.x * ppm * par) / tw + i * 0.37) % 1; U.uVs.value = Hm / Ht;
      U.mul.value.set(A.lay || '#ffffff'); U.fogC.value.set(A.haze || '#c4d0dc'); U.fog.value = haze; U.fogB.value = hazeB ?? haze;
      U.con.value = A.con || 1; U.sat.value = A.sat || 1; U.dark.value = dark || 0;
      m.position.set(w / 2, -(y0 + Hm / 2), 0); m.scale.set(w, Hm, 1); m.visible = true;
    });
  }
  sky25(w, h, ppm, cam, dpr) {
    const A = this.A, K = this.K; this.sky.n = 0; this.sky.m.visible = true; this.sr.visible = false;
    this.camera.right = w; this.camera.bottom = -h; this.camera.updateProjectionMatrix();
    if (this.art) return this._artSky(w, h, ppm, cam);
    const g0 = 0.62 * h;
    this._quad(0, 0, w, g0, K.sky[0], K.sky[1]); this._quad(0, g0, w, h, K.sky[1], K.sky[2]);
    if (A.stars) for (let i = 0; i < 90; i++) {
      const sx = h01r(i, this.seed) * w, sy = h01r(i + 500, this.seed) * h * 0.5, r = (h01r(i + 900) < 0.15 ? 1.6 : 0.9) * dpr;
      this._quad(sx, sy, sx + r, sy + r, K.star);
    }
    if (A.sun) {
      const [sx, sy, sr] = A.sun, X = sx * w, Y = sy * h, R = sr * h, N = 40;
      for (let i = 0; i < N; i++) {                                 // halo: radial 0.5 R (sun colour, 0.35) -> 5 R (clear)
        const a0 = i / N * Math.PI * 2, a1 = (i + 1) / N * Math.PI * 2, c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        const r0 = 0.5 * R, r1 = 5 * R;
        this._tri(X, Y, X + c0 * r0, Y + s0 * r0, X + c1 * r0, Y + s1 * r0, K.halo0);
        this._tri(X + c0 * r0, Y + s0 * r0, X + c0 * r1, Y + s0 * r1, X + c1 * r1, Y + s1 * r1, K.halo0, K.halo1, K.halo1);
        this._tri(X + c0 * r0, Y + s0 * r0, X + c1 * r1, Y + s1 * r1, X + c1 * r0, Y + s1 * r0, K.halo0, K.halo1, K.halo0);
      }
      for (let i = 0; i < N; i++) {
        const a0 = i / N * Math.PI * 2, a1 = (i + 1) / N * Math.PI * 2;
        this._tri(X, Y, X + Math.cos(a0) * R, Y + Math.sin(a0) * R, X + Math.cos(a1) * R, Y + Math.sin(a1) * R, K.sun);
      }
    }
    for (const [par, base, amp, li] of SKY_LAYERS) {
      const off = cam.x * ppm * par, lift = -cam.y * ppm * par * 0.3 + h * 0.02, col = K.ridge[li];
      const yAt = x => { const u = (x + off) / h;
        return h * (base - amp * (Math.sin(u * (2.1 + li * 0.7) + li) * 0.55 + Math.sin(u * (5.3 + li) + 1.7) * 0.3 + Math.sin(u * 13.1 + li * 2) * 0.15)) + lift; };
      const step = w / (48 + li * 24);
      let px = 0, py = yAt(0);
      for (let x = step; x <= w + step; x += step) { const y = yAt(x); this._tri(px, py, x, y, x, h, col); this._tri(px, py, x, h, px, h, col); px = x; py = y; }
      if (li >= 2) {                                                // pine fringe
        const sp = (li === 2 ? 0.012 : 0.02) * h, th = (li === 2 ? 0.025 : 0.045) * h;
        for (let k = Math.floor(-off / sp) - 1, n = 0; n < w / sp + 3; k++, n++) {
          const X = ((k * sp - (off % sp)) + sp * 4) - sp * 4, r = h01r(k, li);
          if (r < 0.25) continue;
          const y = yAt(X), hh = th * (0.6 + r * 0.7);
          this._tri(X - sp * 0.42, y + 2, X, y - hh, X + sp * 0.42, y + 2, col);
        }
      }
      this._quad(0, h * base + lift, w, h * (base + 0.12) + lift, K.haze0, K.haze1);
    }
    if (K.tint) this._quad(0, 0, w, h, K.tint);
    this._flush();
  }
  /** Showroom: overlay2d.js paints the backdrop, lane and glass stand (2.5D, static per framing) onto a 2D canvas -> texture. */
  showroom(w, h, ppm, ox, oy, px, carX) {
    this.sky.m.visible = false; this.sr.visible = true;
    if (this.art) { this.artSky.visible = false; for (const m of this.artLayers) m.visible = false; }
    this.camera.right = w; this.camera.bottom = -h; this.camera.updateProjectionMatrix();
    const key = [w, h, ppm.toFixed(2), Math.round(ox), Math.round(oy), px].join('|');
    if (key !== this.srKey && typeof document !== 'undefined') {
      this.srKey = key;
      const cv = this.srCanvas || (this.srCanvas = document.createElement('canvas'));
      cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d'), F = { ctx, w, h, _srG: null }, PL = 3.6, PW = 1.6, PT = 0.14;   // glass stand half-length / half-width / thickness (m)
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      paintShowroomBg(F, oy - (PW * S30 + 0.3) * ppm, ox + px * ppm, oy, PL * ppm);
      ctx.setTransform(ppm, 0, 0, -ppm, ox, oy); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      paintShowroomTrack(F, -ox / ppm - 3, (w - ox) / ppm + 3, PT, px - PL, px + PL, PW);
      paintPlatform(F, px, PL, PW, PT, { x: carX, wheels: [{ y: 0.45, radius: 0.45 }] });
      if (this.sr.material.map) this.sr.material.map.dispose();
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false;
      this.sr.material.map = t; this.sr.material.needsUpdate = true;
    }
    this.sr.scale.set(w, h, 1); this.sr.position.set(w / 2, -h / 2, 0);
  }
  _flush() {
    const S = this.sky, g = S.g;
    g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true;
    g.attributes.position.updateRanges.length = 0; g.attributes.position.addUpdateRange(0, S.n * 3);
    g.attributes.color.updateRanges.length = 0; g.attributes.color.addUpdateRange(0, S.n * 4);
    g.setDrawRange(0, S.n);
  }
}

// renderer fields that belong to the built level (setLevel + helpers): parked together for the showroom (_park / _unpark)
const LEVEL_FIELDS = ['level', 'terrain', 'surfaces', 'chunks', 'logObjs', 'reliefObjs', '_stripBlobs', '_gmats', '_tints', 'topMat', 'faceMat', '_arc', 'rockMat', 'zs', 'zf',
  'edgeL', 'props', 'logDefs', 'flags', 'rivers', 'waterObjs', '_cpObjs', 'bridgeObjs', 'anchorObjs', 'rope', 'polyObjs', '_dynWarm', 'cps'];

export class RendererGL {
  static ATMOS = ATMOS;                                                // tools/gl-compare.html light sweeps
  constructor(canvas, opts = {}) {
    this.canvas = canvas; this.kind = 'gl';
    this.headless = !!opts.headless || typeof document === 'undefined';
    this.gl = null;
    if (!this.headless) {
      this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false });
      this.gl.setPixelRatio(1);
      this.gl.outputColorSpace = THREE.SRGBColorSpace;
      this.gl.toneMapping = THREE.ACESFilmicToneMapping;               // world only (backdrop materials: toneMapped false)
      this.gl.autoClear = false;
      this.gl.shadowMap.enabled = true; this.gl.shadowMap.type = THREE.PCFShadowMap;   // one sun shadow map (PCF 2x2: mobile-cheap)
      canvas.addEventListener('webglcontextlost', e => e.preventDefault());
    }
    this.viewHeight = opts.viewHeight || TUNING.render.refViewPx / TUNING.render.PX_PER_M;
    this.minViewWidth = opts.minViewWidth || 15;
    this.zoom = 1; this.cam = { x: 0, y: 0, ready: false }; this.t = 0;
    this.shakeScale = opts.shake ?? (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.3 : 1);
    this.shake = createShake(); this.cps = []; this.spotter = new Spotter();
    this.q = { mode: 'auto', dpr: 1.5, tier: 'med', T: TUNING.render.gl.tiers.med, cap: 0 };   // setQuality (glue) picks the real one
    this.autoMemory = null; this.onAutoMemory = null; this.onKick = null;
    this.loadMs = {}; this.cpu60 = 0;                                  // load breakdown (stutter log 'loads'); glue: last frame's CPU ms per 60 fps frame (AUTO lock)
    this.level = null; this.terrain = null; this.shape = null; this.showroom = false; this._lampK = 0;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 100);   // projection set per frame (_placeCamera: 2.5D oblique)
    this.bg = new Backdrop();
    this.tex = noiseTex(); this.soft = softTex();
    const G = TUNING.render.gl;
    this.dust = new Pool(G.fx, G.dust, wispTex(), -9.8, 1.5, 0.05, false, { ramp: 1, turb: 0.35, calm: 0.8, fade: 0.3, near: 0.9 });   // haze + grit / mud clumps (ballistic)
    this.smoke = new Pool(Math.round(G.fx / 2), G.smoke, wispTex(), 0, 2.2, 1.15, false, { ramp: 0.9, turb: 1.5, calm: 0.9, fade: 0.03, near: 0.5, pool: { lift: 0.3, spread: 0.7, keep: 0.8, grow: 0.22, growMax: 0.8 } });
    this.flame = new Pool(80, 0.2, this.soft, 0, 5, 0, true);            // backfire flames + their glow (additive)
    this.world = new THREE.Group(); this.scene.add(this.world);
    this.scene.add(this.dust.obj, this.smoke.obj, this.flame.obj);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1); this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.amb = new THREE.AmbientLight(0xffffff, 0); this.rim = new THREE.DirectionalLight(0xffffff, 0);
    const SH = G.shadow; this.sun.castShadow = true; this.sun.shadow.mapSize.set(SH.map, SH.map);
    this.sun.shadow.bias = SH.bias; this.sun.shadow.normalBias = SH.normalBias; Object.assign(this.sun.shadow.camera, { near: 1, far: 120 });
    this.scene.add(this.hemi, this.sun, this.sun.target, this.amb, this.rim, this.rim.target);
    this.truck = null; this.art = null;
    this.setAtmosphere(opts.atmo);
    this.resize();
    if (this.gl && ART && opts.art !== false) this._loadArt();
  }

  /** Load assets/gl (all or nothing): then rebuild the level + truck with the art (the camera keeps its place). */
  _loadArt() {
    const L = new THREE.TextureLoader(), an = this.gl.capabilities.getMaxAnisotropy(), G = TUNING.render.gl;
    const tyres = TYRE_ART.flatMap(k => { const s = k ? '_' + k : ''; return ['wheel_face' + s, 'wheel_tread' + s, 'wheel_face' + s + '_n', 'wheel_tread' + s + '_n']; });
    const names = ['sky_day', 'sky_dusk', 'sky_overcast', 'sky_night', ...LAYER_ART, ...tyres, ...TEX_CLASSES.flatMap(c => ['tex_' + c, 'tex_' + c + '_n'])];
    // manifest paths (assets/gl/<type>/...): name -> file, name_n -> that entry's normal
    const fileOf = (man, n) => { const e = man[n.replace(/_n$/, '')]; const f = e && (n.endsWith('_n') && !man[n] ? e.normal : e.file); if (!f) throw new Error('asset not in manifest: ' + n); return f; };
    const get = (man, n) => L.loadAsync(ART + fileOf(man, n)).then(t => {
      if (this.stutter) this.stutter.note('tex ' + n);
      const nrm = n.endsWith('_n');                                    // normal xy + roughness: data, no sRGB decode
      t.colorSpace = nrm ? THREE.NoColorSpace : THREE.SRGBColorSpace;
      t.anisotropy = n.startsWith('tex_') ? Math.min(G.aniso, an) : Math.min(4, an);   // trail top: grazing view
      return t;
    });
    // displacement maps (*_disp.bin, DISP² bytes): applied once to meshes at build (gl-detail.js), never per frame
    const disp = man => Promise.all(DISP_CLASSES.map(c => { const e = man['tex_' + c]; return e && e.disp ? fetch(ART + e.disp).then(r => r.arrayBuffer()).then(b => [c, dispMap(new Uint8Array(b), e.dispN)]) : [c, null]; }))
      .then(L => Object.fromEntries(L.filter(e => e[1])));
    this.artReady = fetch(ART + 'manifest.json').then(r => r.json()).then(man => Promise.all([man, disp(man), man.tex_water ? get(man, 'tex_water_n') : null, man.props ? get(man, 'props') : null,
      Promise.all(['tex_river_n1', 'tex_river_n2', 'tex_river_h'].map(n => man[n] ? get(man, n) : null)), ...names.map(n => get(man, n))])).then(([man, D, wn, pa, rv, ...tx]) => {
      const T = {}; names.forEach((n, i) => { T[n] = tx[i]; });
      if (wn) { wn.wrapS = wn.wrapT = THREE.RepeatWrapping; T.tex_water_n = wn; }   // water ripple normals (optional asset)
      if (rv.every(t => t)) { for (const t of rv) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; } [T.tex_river_n1, T.tex_river_n2, T.tex_river_h] = rv; }   // gorge river pack (optional)
      if (pa) T.props = pa;                                            // trail-edge props atlas (gl-props.js)
      for (const n of LAYER_ART) T[n].wrapS = THREE.RepeatWrapping;
      for (const n of names) if (n.startsWith('tex_') || n.startsWith('wheel_tread')) T[n].wrapS = T[n].wrapT = THREE.RepeatWrapping;
      const ground = {}; for (const c of TEX_CLASSES) ground[c] = { c: T['tex_' + c], n: T['tex_' + c + '_n'] };
      this.art = { T, man, ground, disp: D };
      this.bg.initArt({ sky: { day: T.sky_day, dusk: T.sky_dusk, overcast: T.sky_overcast, night: T.sky_night }, layers: LAYER_ART.map(n => T[n]) });
      if (this.level) { const cam = { ...this.cam }, z = this.zoom; this.setLevel(this.level); Object.assign(this.cam, cam); this.zoom = z; }
      if (this.shape) this.setVehicle(this.shape);
      if (this.level) this.prewarm();
      if (this.stutter) this.stutter.note('art loaded + rebuilt');
      return true;
    }).catch(e => { console.warn('GL art not loaded (untextured look):', e); return false; });
  }

  /** Pre-warm (level load, and again when the art arrives): compile every program, upload every texture, and draw the whole
   *  level + truck + particle pools + backdrop once into a 64² target through a camera spanning the level, so no shader, texture
   *  or mesh buffer is first met mid-drive (stutter log: first-use events). Returns the program count. */
  prewarm(dyn) { const it = this.prewarmSteps(dyn); for (;;) { const r = it.next(); if (r.done) return r.value; } }
  /** prewarm in pieces: `split` (loading screen) = logs one by one, a texture per step and the first draw a few objects at a
   *  time, each yield = one frame for the glue; else the whole level in one draw. */
  *prewarmSteps(dyn, split = false) {
    const t0 = performance.now();
    if (split && dyn && this.terrain) for (let i = 1; i < (dyn.logs || []).length; i++) { this._logs(dyn.logs.slice(0, i)); yield; }
    if (dyn && this.terrain) { this._logs(dyn.logs || []); this._planks(dyn.planks || []); this._dynWarm = dyn; }   // logs / stones / decks built now, not in the first frame
    else if (this._dynWarm && this.terrain) { this._logs(this._dynWarm.logs || []); this._planks(this._dynWarm.planks || []); }
    const gl = this.gl; if (!gl || !this.terrain) return 0;
    if (this.stutter) { this._traceDraws(); this._drawLog = false; }
    const tLogs = performance.now() - t0;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const g of this.terrain.ground) for (const p of g.base) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    if (!(x1 > x0)) return 0;
    const cam = new THREE.OrthographicCamera(x0 - 5, x1 + 5, y1 + 12, y0 - 12, -200, 200); cam.position.set(0, 0, 100); cam.updateMatrixWorld(true);
    let tTex = 0;
    if (this.art) for (const k in this.art.T) { const tt = performance.now(); gl.initTexture(this.art.T[k]); tTex += performance.now() - tt; if (split) yield; }
    if (split) yield;
    // particle pools: one live particle each so their programs compile + draw
    this.dust.spawn((x0 + x1) / 2, y1, 0, 0, 0, 0, DUSTC, 0.01, 0.05); this.smoke.spawn((x0 + x1) / 2, y1, 0, 0, 0, 0, SMOKEC, 0.01, 0.05);
    this.flame.spawn((x0 + x1) / 2, y1, 0, 0, 0, 0, SMOKEC, 0.01, 0.05);
    for (const p of [this.dust, this.smoke, this.flame]) p.step(0, () => -1e9);
    // everything hidden right now (winch rope, contact blobs, flags, …) shown for the compile + draw, so its programs (+ shadow
    // depth variants) are built here, not at its first use mid-drive
    // frustum culling off: every object of the level is drawn (and every shadow caster rendered into the sun map) once
    const hid = [], cul = []; this.scene.traverse(o => { if (!o.visible && o !== this.scene) { hid.push(o); o.visible = true; } if (o.frustumCulled) { cul.push(o); o.frustumCulled = false; } });
    const tc = performance.now(); gl.compile(this.scene, cam); const tCompile = performance.now() - tc;
    // drawn into the real canvas framebuffer (a 64² corner of it; the next frame overwrites it before anything is shown): the GPU
    // driver builds its per-target pipeline / shader variants here. A 64² render target was a different target: the A07 still
    // hitched 800 ms on the first sight of an object after it. Sun shadow box over the whole level: every caster's depth pass.
    const sun = this.sun, sc = sun.shadow.camera, keep = [sc.left, sc.right, sc.top, sc.bottom, sc.near, sc.far], A = this.atmo || {};
    const sd = new THREE.Vector3(...(A.sd || [0.3, 1, 0.3])).normalize(), mx = (x0 + x1) / 2, my = (y0 + y1) / 2, hs = (x1 - x0) / 2 + 12;
    sun.target.position.set(mx, my, 0); sun.position.set(mx + sd.x * 300, my + sd.y * 300, sd.z * 300); sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
    Object.assign(sc, { left: -hs, right: hs, top: hs, bottom: -hs, near: 1, far: 700 }); sc.updateProjectionMatrix();
    const td = performance.now(), prev = gl.getRenderTarget(), vp = gl.getViewport(new THREE.Vector4());
    // split: objects join the draw a few per step (their program links / buffer uploads land in that step), the rest sit on an
    // unused layer (layers, not `visible`: a hidden parent would hide its children too)
    const objs = []; if (split) this.scene.traverse(o => { if (o.isMesh || o.isPoints || o.isLine || o.isSprite) objs.push([o, o.layers.mask]); });
    for (const [o] of objs) o.layers.set(31);
    const PB = TUNING.render.gl.warmBatch;
    for (let i = 0; ; i += PB) {
      for (const [o, m] of objs.slice(i, i + PB)) o.layers.mask = m;
      gl.setRenderTarget(null); gl.setViewport(0, 0, 64, 64); gl.clear(); gl.render(this.scene, cam);
      if (i + PB >= objs.length) break;
      this._finish(); gl.setRenderTarget(prev); gl.setViewport(vp); yield;
    }
    if (this.bg) { this.bg.sky25(64, 64, this.ppm || 40, this.cam, 1); gl.render(this.bg.scene, this.bg.camera); }
    gl.setRenderTarget(prev); gl.setViewport(vp);
    [sc.left, sc.right, sc.top, sc.bottom, sc.near, sc.far] = keep; sc.updateProjectionMatrix();
    for (const o of hid) o.visible = false; for (const o of cul) o.frustumCulled = true;
    const tDraw = performance.now() - td;
    if (split) { this._finish(); yield; }
    const te0 = performance.now();
    if (this.atmoName && (!this.q.T || this.q.T.env)) this._env(this.atmoName);   // rim env map (PMREM) of this atmosphere: built now, not in the first frame
    this.clearFx();
    this._np = gl.info.programs ? gl.info.programs.length : 0; this._gpuMark();
    const ms = Math.round(performance.now() - t0), r = Math.round, P = this.loadMs.prewarm = { ms, logs: r(tLogs), tex: r(tTex), compile: r(tCompile), draw: r(tDraw), env: r(performance.now() - te0) };
    if (this.stutter) this.stutter.note(`gl prewarm ${this._np} programs ${ms} ms (logs ${P.logs}, tex ${P.tex}, compile ${P.compile}, draw ${P.draw}, env ${P.env})`);
    return this._np;
  }

  /** Run start, after prewarm (glue start(), behind the menu / at the respawn): n real frames at full size with dt 0 (nothing moves),
   *  each GPU-finished (1-px readback): the full-size shadow pass, env map, first presents and any lazy upload happen here, not in
   *  the first driven frames (stutter log: 178 / 284 ms draws after the prewarm). Returns ms. */
  warmFrames(frame, n = 3) {
    if (!this.gl || !this.terrain) return 0;
    const t0 = performance.now(), gl = this.gl.getContext(), px = new Uint8Array(4); this.resize();
    for (let i = 0; i < n; i++) { this.draw({ ...frame, dt: 0 }); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
    this._spotWarm(frame);                                             // spotter inset: first 2D draw + raster here, not mid-drive
    if (this._auto) this._auto.hold();                                 // AUTO: the run's first frames only learn
    this._gpuMark();
    const ms = Math.round(performance.now() - t0); if (this.stutter) this.stutter.note(`warm frames ${n} ${ms} ms`); return ms;
  }
  /** First-launch GPU benchmark (AUTO, once per device; glue warm-up behind the loading screen, the selected level built): the
   *  real scene at the spawn view, full size. `warm` frames at the top step first (shader variants + GPU clocks up: a cold GPU
   *  read 2-5x slow), then each ladder step from the top down: 1 frame (re-tier), then `batches` x `frames` frames back to back
   *  + one readback each = the pipelined frame cost (CPU submit or GPU, whichever is slower); the best batch counts (stray
   *  stalls). Picks the first step within `budget` ms (step 0 if none, or when `maxMs` runs out). Saved; AUTO starts there. */
  bench(frame) { const it = this.benchSteps(frame); for (;;) { const r = it.next(); if (r.done) return r.value; } }
  /** bench in pieces (a yield between ladder steps). Also with a fixed graphics mode selected: a throwaway AUTO takes the
   *  result (saved for when AUTO is picked), then the fixed tier is put back. */
  *benchSteps(frame) {
    if (!this.gl || !this.terrain) return null;
    const fixed = this._auto ? null : { tier: this.q.tier, dpr: this.q.dpr };
    const A = this._auto || (this._auto = createGlAuto(TUNING.render.gl.auto, this.autoMemory && this.autoMemory.gl3));
    const P = TUNING.render.gl.auto, S = P.steps, B = P.bench, gl = this.gl.getContext(), px = new Uint8Array(4), ms = [], t0 = performance.now();
    const W = this._dynWarm, f0 = { ...frame, dt: 0, dyn: W && frame.dyn ? { ...frame.dyn, logs: W.logs, planks: W.planks } : frame.dyn };   // settled poses: no re-seat at stray poses
    const fin = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px), draw = () => this.draw(f0);
    this._tier(S[S.length - 1][0], S[S.length - 1][1]);
    for (let k = 0; k < B.warm; k++) { draw(); if (k % 4 === 3) fin(); }
    fin();
    let pick = P.floor, weak = false, waited = 0;
    for (let i = S.length - 1; i >= P.floor; i--) {
      { const w = performance.now(); yield; waited += performance.now() - w; }
      this._tier(S[i][0], S[i][1]); draw(); fin();
      let best = Infinity;
      for (let b = 0; b < B.batches; b++) { const t = performance.now(); for (let k = 0; k < B.frames; k++) draw(); fin(); best = Math.min(best, (performance.now() - t) / B.frames); }
      ms[i] = +best.toFixed(1);
      if (i === S.length - 1 && best > B.weak) { weak = true; pick = i; break; }      // 30 fps device: nothing else to measure
      if (best <= B.budget) { pick = i; break; }
      if (performance.now() - t0 - waited > B.maxMs) { pick = Math.max(P.floor, i - 1); break; }
    }
    A.useBench({ pick, ms, weak, v: 3 });
    this._autoSave();
    if (fixed) { this._auto = null; this.q.cap = 0; this._tier(fixed.tier, fixed.dpr); } else this._autoApply();
    const tot = Math.round(performance.now() - t0), txt = `bench ${ms.map((m, i) => m == null ? '' : `${S[i][0][0]}${S[i][1]} ${m}`).filter(Boolean).reverse().join(', ')} -> step ${A.step}${weak ? ' @30 fps' : ''} (${tot} ms)`;
    if (this.stutter) { this.stutter.note(txt); this.stutter.info.bench = txt; }
    console.log('[auto] ' + txt);
    return A.bench;
  }
  /** Wait for the GPU (1-px readback): chunked warm-up work does not pile up behind a frame. */
  _finish() { const gl = this.gl.getContext(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this._px || (this._px = new Uint8Array(4))); }
  /** Stutter log: every object + material's FIRST draw (main and shadow pass) and every texture re-upload, noted in the frame it
   *  happens (renderer.info counters only see new programs / textures / geometries). Draws before `_drawLog` only mark. */
  _traceDraws() {
    const gl = this.gl; if (!gl || this._traced || !gl.renderBufferDirect) return; this._traced = true;
    const seen = new WeakMap(), vers = new WeakMap(), draw = gl.renderBufferDirect;
    const name = (o, m) => `${o.name || (o.userData && o.userData.kind) || (o.parent && o.parent.name) || o.type}/${m.name || m.type}${m.transparent ? ' t' : ''}`;
    gl.renderBufferDirect = (cam, scene, geo, m, o, group) => {
      let S = seen.get(o); if (!S) seen.set(o, S = new Set());
      if (!S.has(m)) { S.add(m); if (this._drawLog && this.stutter) this.stutter.note(`first draw ${name(o, m)}${m.isMeshDepthMaterial || m.isMeshDistanceMaterial ? ' (shadow)' : ''} ${geo.attributes.position ? geo.attributes.position.count : 0}v`); }
      const t = m.map; if (t) { const v = vers.get(t); if (v !== t.version) { vers.set(t, t.version); if (v !== undefined && this._drawLog && this.stutter) this.stutter.note(`reupload ${name(o, m)}`); } }
      return draw.call(gl, cam, scene, geo, m, o, group);
    };
  }
  /** GPU resources now (programs, textures, geometries): the baseline for the "after prewarm" log in draw(). */
  _gpuMark() { const I = this.gl && this.gl.info; if (I) this._gpuN = { p: I.programs ? I.programs.length : 0, t: I.memory.textures, g: I.memory.geometries }; }

  // -- interface ---------------------------------------------------------------------------------------------------------
  /** Frame-rate cap the glue honours (0 = none, 30 = AUTO's last resort). */
  get frameCap() { return this.q.cap || 0; }
  /** ?fps=1 overlay: last frame's draw calls + triangles. */
  stats() { const r = this.gl && this.gl.info.render; return r ? { calls: r.calls, tris: r.triangles } : null; }
  /** MENU readout + stutter log: mode, actual canvas scale, the tier in use, AUTO step / cap / last window fps. */
  get quality() {
    const A = this._auto;
    return { mode: this.q.mode, dpr: this.dpr, tier: this.q.tier, detail: this.q.tier !== 'low', lite: this.q.tier === 'low', cap: this.q.cap || 0,
      step: A ? A.step : null, lock: A ? A.lock : 0, fps: A && A.mean ? Math.round(1000 / A.mean) : null, gl: true };
  }
  /** Graphics: 'auto' (default) | 'low' | 'med' | 'high' (TUNING.render.gl.tiers). AUTO (engine/gl-auto.js) walks the
   *  `auto.steps` ladder from the measured frame interval; it starts at the device's saved step (autoMemory.gl) or the top. */
  setQuality(mode = 'auto') {
    mode = mode in QMODES || mode === 'auto' ? mode : 'auto';
    if (mode === 'auto' && this._auto) return;                       // already adapting: keep its state (no reset, no jump)
    this.q.mode = mode;
    if (mode === 'auto') {
      const m = this.autoMemory && this.autoMemory.gl3;                // gl3: quality floor (older 'gl' / 'gl2' memory ignored)
      this._auto = createGlAuto(TUNING.render.gl.auto, m);
      this._autoLast = 0;
      if (m) this._autoSave();                                       // aged / relaxed memory written back
      this._autoApply();
    } else { this._auto = null; this.q.cap = 0; this._tier(mode, QMODES[mode]); }
  }
  _autoApply() { const A = this._auto, [t, d] = TUNING.render.gl.auto.steps[A.step]; this.q.cap = A.cap; this._tier(t, d); }
  _autoSave() { const m = { ...(this.autoMemory || {}), gl3: this._auto.mem() }; delete m.gl; delete m.gl2; this.autoMemory = m; try { this.onAutoMemory?.(m); } catch (_) {} }
  /** Stutter log header: AUTO memory + its last windows. */
  autoInfo() { const A = this._auto; return A ? `auto ${JSON.stringify(A.mem())}\nauto windows:\n  ${A.log.slice(-12).join('\n  ')}` : `gfx ${this.q.mode}`; }
  /** AUTO without a benchmark yet on this device (glue: run bench() once, behind the loading screen). */
  get needsBench() { const m = this._auto || (this.autoMemory && this.autoMemory.gl3); return !!(this.gl && !(m && m.bench)); }
  /** AUTO: one run frame (not the showroom, not dt 0): the interval since the last one; a step change re-tiers before this draw. */
  _autoTick() {
    const A = this._auto, now = performance.now(), dt = this._autoLast ? now - this._autoLast : 0; this._autoLast = now;
    const d = A.tick(dt, this.cpu60); if (!d) return;
    if (typeof console !== 'undefined') console.log(`[auto] step ${d < 0 ? 'DOWN' : 'up'} -> ${A.step}${A.cap ? ' (30 fps cap)' : ''}: ${A.log[A.log.length - 1]}`);
    if (this.stutter) this.stutter.note(`auto ${d < 0 ? 'down' : 'up'} -> ${A.step}${A.cap ? (A.lock ? ' lock30' : ' cap30') : ''} (${A.why})`);
    this._autoSave(); this._autoApply();
  }
  /** Apply tier `name` (TUNING.render.gl.tiers) at canvas scale cap `dpr`: every GL cost knob (see tuning.js tiers). */
  _tier(name, dpr) {
    const T = TUNING.render.gl.tiers[name], dev = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, was = this.q.tier;
    this.q.tier = name; this.q.T = T; this.q.dpr = Math.min(dev, dpr);
    this._stochAll();
    if (this.props) this.props.setLow(!T.props);
    this._riverQ();
    GROUND_WET.gWet.value = T.wet ? 1 : 0; GROUND_WET.gDet.value = T.detail ? 1 : 0;
    if (this.sun) {                                                    // shadow map: size per tier, none on LOW (a program change: once per switch)
      const on = T.shadow > 0; if (this.sun.castShadow !== on) this.sun.castShadow = on;
      if (on && this.sun.shadow.mapSize.x !== T.shadow) { this.sun.shadow.mapSize.set(T.shadow, T.shadow); if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; } }
    }
    if (was !== name) { this._envOn = null; this._modelQ(); }          // rim env map on / off: re-applied next frame; Goat body full / cut-down
    this.resize();
  }
  /** Gorge river material per quality: the river pack (normals + height) except where the tier has no `river`. */
  _riverQ() { for (const o of this.waterObjs || []) if (o.userData.river) o.material = o.userData.river[this.q && this.q.T && !this.q.T.river ? 1 : 0]; }
  /** Stochastic (hex) ground tiling on every ground material that allows it, where the tier has `stoch` (else plain tiling: cheaper). */
  _stochAll() { if (this._gmats) for (const m of this._gmats.values()) this._stochSet(m); }
  /** Ground material quality knobs: stochastic tiling (gStoch) + the ~22 m macro term (gMacroL, 1.1 x gMacro), off without `stoch`. */
  _stochSet(m) { if (!m.userData.stochOK) return; const on = this.q && this.q.T && !this.q.T.stoch ? 0 : 1; m.userData.ground.gStoch.value = on; m.userData.ground.gMacroL.value = 1.1 * on; }
  resize() {
    const c = this.canvas, dpr = Math.max(0.5, Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, this.q.dpr));
    const w = Math.max(1, Math.round((c.clientWidth || 800) * dpr)), h = Math.max(1, Math.round((c.clientHeight || 450) * dpr));
    if (this.gl && (c.width !== w || c.height !== h)) this.gl.setSize(w, h, false);
    this.w = w; this.h = h; this.dpr = dpr;
    this.ppm = this.ppmBase = Math.min(h / this.viewHeight, w / this.minViewWidth);
  }
  setAtmosphere(name) {
    this.atmoName = ATMO_KEYS.includes(name) ? name : ATMO_KEYS[Math.floor(Math.random() * ATMO_KEYS.length)];
    this.atmo = ATMOS[this.atmoName];
    this.bg.setAtmo(this.atmoName);
    this._light(this.atmo);
    return this.atmoName;
  }
  /** Small environment map (PMREM, cached per key) for the rim reflections: the atmosphere's sky picture (art) over the upper
   *  hemisphere, else a hemi-light gradient; the lower hemisphere = the hemi ground colour (dark earth). Rims only. */
  _env(key) {
    if (!this.gl || this.headless) return null;
    const ck = key + (this.art ? '|art' : ''), C = this._envs || (this._envs = new Map());
    if (C.has(ck)) return C.get(ck);
    const A = ATMOS[key] || this.atmo, sc = new THREE.Scene(), sky = this.art && key !== 'showroom' ? this.art.T['sky_' + key] : null;
    let up;
    if (sky) { const t = sky.clone(); t.repeat.set(1, 2); t.offset.set(0, -1); t.wrapS = THREE.RepeatWrapping; t.needsUpdate = true;
      up = new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide }); }
    else up = new THREE.MeshBasicMaterial({ color: lin(A.hs).multiplyScalar(A.hi * 0.6), side: THREE.BackSide });
    sc.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), up));
    const lo = new THREE.Mesh(new THREE.SphereGeometry(9.5, 32, 8, 0, Math.PI * 2, Math.PI / 2 + 0.04, Math.PI / 2 - 0.04),
      new THREE.MeshBasicMaterial({ color: lin(A.hg).multiplyScalar(Math.max(0.35, A.hi * 0.8)), side: THREE.BackSide }));
    sc.add(lo);
    const pm = new THREE.PMREMGenerator(this.gl), rt = pm.fromScene(sc, 0.02, 0.1, 50); pm.dispose();
    sc.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    if (this.stutter) this.stutter.note('env ' + ck);
    C.set(ck, rt.texture); return rt.texture;
  }
  /** Rim reflections: the env map of the current atmosphere (showroom = its own) on both rim materials, x TUNING rimEnv. */
  _applyEnv(key) {
    const ck = key + (this.art ? '|art' : '');
    if (this._envOn === ck || !this._tyreMats) return;
    this._envOn = ck; const on = !this.q.T || this.q.T.env, e = on ? this._env(key) : null, k = TUNING.render.gl.rimEnv[key] ?? 1;   // tier without env: plain rims
    for (const M of this._tyreMats) { M.rim.envMap = e; M.rim.envMapIntensity = k; M.rim.needsUpdate = true; }
    const G = this.truck && this.truck.model; if (G) { const GE = TUNING.render.gl.goatEnv; for (const [m, f] of [[G.cur.materials.body, GE.body], [G.cur.materials.glass, GE.glass]]) { m.envMap = e; m.envMapIntensity = Math.min(k, GE.max) * f; m.needsUpdate = true; } }
  }
  _light(A) {
    if (this._litBy === A) return;
    this._litBy = A;
    this.hemi.color.set(A.hs); this.hemi.groundColor.set(A.hg); this.hemi.intensity = A.hi;
    this.sun.color.set(A.sun); this.sun.intensity = A.si;
    this.amb.color.set(A.amb); this.amb.intensity = A.ai;
    this.rim.color.set(A.rim || '#ffffff'); this.rim.intensity = A.ri || 0;
    GROUND_WET.gSky.value.copy(this.hemi.color).multiplyScalar(this.hemi.intensity);   // wet ground: sky light to reflect
    if (this.gl) this.gl.toneMappingExposure = A.exp;
  }
  setShowroom(on = true) { this.showroom = !!on; }
  showroomSwap() {}
  /** Level checkpoints [{x}]: a post + cloth flag on the far edge (amber, green once passed; a pass flashes it). */
  setCheckpoints(cps) { this.cps = (cps || []).map(c => ({ x: c.x, flash: 0, passed: false })); if (this.terrain) this._cpFlags(); }
  checkpointPass(i) { const c = this.cps && this.cps[i]; if (c) { c.flash = 1; c.passed = true; } }
  lockKick() { this.shake.lk = 0; }
  clearFx() { this._pops = null; for (const p of [this.dust, this.smoke, this.flame]) { p.n = 0; p.step(0, () => -1e9); } }
  impact(f) {                                                           // impact: camera shake + a dust puff at the wheel
    if (f && f.trauma) this.shake.kick(f.trauma, TUNING.fx.camera.shakeMax);
    const o = f && this._v && this._v.wheels && this._v.wheels[f.wheel];
    if (!o || !(f.dust > 0)) return;
    if (this.stutter) this.stutter.first('fx', 'impact ' + (f.kind || ''));
    const c = this._surfCol(o.surface), y = (o.hy ?? o.y) - o.radius;
    const [h, g] = dustOf(o.surface), n = Math.min(14, f.dust);
    for (let i = 0; i < Math.round(n * Math.sqrt(h)); i++) { const a = rnd() * 6.28, s = 0.5 + rnd() * 1.8; this.dust.spawn(o.x, y + 0.08, o.z, Math.cos(a) * s, 0.1 + rnd() * 0.3, Math.sin(a) * s, this._dustCol(c, o.surface), 0.13, 0.9 + rnd() * 0.9, 0.35 + rnd() * 0.25, 0.9); }
    this._surfCol(o.surface, c).multiplyScalar(0.8);
    for (let i = 0; i < Math.round(n * g); i++) this.dust.spawn(o.x + (rnd() - 0.5) * 0.3, y + 0.04, o.z + (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 3, 0.8 + rnd() * 1.6, (rnd() - 0.5) * 2, c, 0.95, 0.35 + rnd() * 0.3, 0.025 + rnd() * 0.035, 0, true);
  }

  // -- level ------------------------------------------------------------------------------------------------------------------
  /** Level build (or reuse). level.key (glue: the level id) names a built scene: the same key again (REPLAY, restart, respawn
   *  after a finish) keeps the built scene and only resets its run state (ruts, moved logs, fx, wet look, camera); the showroom
   *  (level.showroom) parks the built level aside, so PLAY on the same level after the menu restores it (no rebuild). */
  setLevel(level) { for (const _ of this.levelSteps(level)); }
  /** setLevel in pieces (the loading screen's warm-up yields a frame between them; setLevel runs them in one go). */
  *levelSteps(level) {
    this.loadMs = {};
    const t0 = performance.now(), key = level.key && !level.showroom ? level.key + (this.art ? '|art' : '') : null;
    if (key && this.level && this._lvKey === key) { this._levelReset(); this.loadMs.level = { ms: Math.round(performance.now() - t0), reuse: 'kept' }; return; }
    if (key && this._stash && this._stash.key === key) {
      this._unpark(); this._levelReset(); this.loadMs.level = { ms: Math.round(performance.now() - t0), reuse: 'parked' }; return;
    }
    if (level.showroom && this._lvKey && this.level) this._park();     // menu: keep the level scene (and its GPU buffers) aside
    else if (this._stash) this._dropStash();                           // another level: the parked one goes
    if (level !== this.level) this._dynWarm = null;                    // prewarm dyn belongs to its level (art reload keeps it)
    this._lvKey = key;
    this.level = level; this.cam.ready = false; this._heave = null;
    const TR = this.terrain = new Terrain(level);
    this.surfaces = level.surfaces || {}; this._scol = new Map();
    for (const c of [...this.world.children]) { this.world.remove(c); c.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
    this.chunks = []; this.logObjs = []; this.reliefObjs = []; this._stripBlobs = []; this._rutT = 0; this._gmats = new Map(); this._tints = new Map();
    this.topMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: this.tex });   // untextured look (no art / headless)
    this.faceMat = this.topMat;
    this._arc = new Map();
    this.rockMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, map: this.tex });   // rock strips (2.5D lumps)
    const T = TR.trail, rim = T.rim ?? 2.85, dW = T.dropW || 0.3;
    // depth rows (z): coarse in the lanes, fine over berm / lip / rim drop (+ 2 rows just under the rim: the face's lip strip),
    // then a valley floor out to rim + 3 m
    const half = [], push = z => { if (!half.length || z > half[half.length - 1] + 1e-6) half.push(+z.toFixed(4)); };
    const G = TUNING.render.gl;
    for (let z = 0; z < T.edge - 1e-6; z += G.zStep) push(z);
    for (let z = T.edge; z < T.lipZ - T.lipW - 1e-6; z += 0.1) push(z);
    for (let z = T.lipZ - T.lipW; z < rim - 1e-6; z += 0.04) push(z);
    push(rim); push(rim + 0.016); push(rim + 0.03);
    for (let z = rim + dW / 6; z <= rim + dW + 1e-6; z += dW / 6) push(z);
    push(rim + dW + 3);
    const zAll = [...half.slice(1).map(z => -z).reverse(), ...half];
    this.zs = zAll.filter(z => z <= rim + 1e-6);                         // trail top (+ the far drop / floor): surface texture
    this.zf = zAll.filter(z => z >= rim - 1e-6);                         // near rim drop + floor: the front face
    // surface transitions: a run's neighbour = the run that starts / ends at its first / last column (other surface); chunks
    // break where the blend zone (G.blendM m along the arc, ≤ half the run) ends, so a chunk blends toward ONE neighbour
    // start-screen showroom level (glue preview: level.showroom): draw() hides the world there (platform + backdrop + rig only), so
    // no ground chunks / edge props / compile are built for it (returning to the menu cost a ~300 ms frame on an A07 building them)
    const SRL = !!level.showroom;
    this.edgeL = SRL ? null : new EdgeLine(level, TR);                    // drawn edge line (visual only): the mesh, crumble + props follow it
    const runs = SRL ? [] : TR.ground.filter(g => g.base.length >= 2), near = (a, b) => Math.abs(a[0] - b[0]) < 0.05 && Math.abs(a[1] - b[1]) < 0.3;
    for (const g of runs) {
      const n = g.base.length, arc = this._arcOf(g), L = arc[n - 1];
      const prev = runs.find(h => h !== g && h.surface !== g.surface && near(h.base[h.base.length - 1], g.base[0]));
      const next = runs.find(h => h !== g && h.surface !== g.surface && near(h.base[0], g.base[n - 1]));
      const bs = prev ? Math.min(G.blendM, L / 2) : 0, be = next ? Math.min(G.blendM, L / 2) : 0;
      const cuts = new Set([0, n - 1]);
      for (let i = 0; i < n - 1; i += G.chunk) cuts.add(i);
      if (bs) cuts.add(arc.findIndex(s => s >= bs));
      if (be) { let i = n - 1; while (i > 0 && arc[i] > L - be) i--; cuts.add(i); }
      const cs = [...cuts].filter(i => i >= 0).sort((a, b) => a - b);
      for (let k = 0; k < cs.length - 1; k++) {
        const i0 = cs[k], i1 = cs[k + 1];
        if (i1 <= i0) continue;
        const blend = bs && arc[i0] < bs - 1e-6 ? { side: -1, h: prev, bw: bs } : be && arc[i1] > L - be + 1e-6 ? { side: 1, h: next, bw: be } : null;
        this.chunks.push(this._chunk(g, i0, i1, blend)); yield;
      }
    }
    for (const c of this.chunks) { this.world.add(c.mesh, c.fmesh); c.mesh.receiveShadow = c.fmesh.receiveShadow = true; }
    yield;
    this._bridges(level); yield;
    this._anchors(level);
    this._polygons(level);
    this._reliefMeshes(level); yield;
    this._sceneLevel(level); this._riverQ();
    // trail-edge dressing (visual only) LAST of the ground steps: it measures the drawn far rim line from the final terrain meshes
    // (gl-props _silBuild): any step that reshapes the ground goes above this line
    this.props = SRL ? null : new EdgeProps(this).build(level, this.art && this.art.T.props, this.art ? this.art.man.props : this._propsMan);
    if (this.props) { this.props.setLow(!!(this.q && this.q.T && !this.q.T.props)); this.world.add(this.props.group); }
    this.logDefs = level.logDefs || [];
    { const ys = []; for (const g of TR.ground) for (const p of g.base) ys.push(p[1]); ys.sort((a, b) => a - b); this.bg.yRef = ys.length ? ys[ys.length >> 1] : 0; }
    // no first-sight hitch: upload this level's ground textures + compile the programs now (a class entering the view mid-drive
    // cost one ~80 ms frame on the phone); unused classes (e.g. grassdirt) are never uploaded
    if (this.gl && this.art && !SRL) {
      if (this.logDefs.some(d => isRock(d.surface) && (d.z0 != null || d.z1 != null))) this._gmat('boulder', 'boulder', true);
      if (this.logDefs.some(d => isRock(d.surface) && d.z0 == null && d.z1 == null)) this._gmat('boulder', 'rock', true);   // rock strips (bedded rock rows / fields: built in _reliefMeshes)
      for (const d of this.logDefs) if (!isRock(d.surface)) { const v = woodTex(d); this._gmat(v, v); }
      for (const m of this._gmats.values()) for (const k of ['gMapA', 'gNrmA', 'gMapB', 'gNrmB']) this.gl.initTexture(m.userData.ground[k].value);
      this.gl.compile(this.scene, this.camera);
    }
    this.loadMs.level = { ms: Math.round(performance.now() - t0), reuse: '' };
  }
  /** Showroom: move the built level (world children + its fields) aside, unchanged. */
  _park() {
    if (this._stash) this._dropStash();
    const st = this._stash = { key: this._lvKey, kids: [...this.world.children], yRef: this.bg.yRef, f: {} };
    for (const k of LEVEL_FIELDS) st.f[k] = this[k];
    for (const c of st.kids) this.world.remove(c);
    this._lvKey = null;
  }
  _unpark() {
    const st = this._stash; this._stash = null;
    for (const c of [...this.world.children]) { this.world.remove(c); c.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
    for (const k of LEVEL_FIELDS) this[k] = st.f[k];
    for (const c of st.kids) this.world.add(c);
    this.bg.yRef = st.yRef; this._lvKey = st.key;
    if (this.props) this.props.setLow(!!(this.q && this.q.T && !this.q.T.props));
    this._stochAll(); this._riverQ();                                  // tier may have changed while parked
  }
  _dropStash() { const st = this._stash; this._stash = null; if (st) for (const c of st.kids) c.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
  /** A kept level scene back to its run-start state: ruts gone (re-shaped chunks), logs / boulders moved by the last run rebuilt
   *  at the settled poses (next prewarm), particles, wet look, water ripples, spotter, camera. */
  _levelReset() {
    this.cam.ready = false; this._heave = null; this._rutDirty = false; this._rutT = 0;
    const TR = this.terrain; TR.rutVer = -1;
    for (const g of TR.ground) g.d = null;
    for (const c of this.chunks) c.dS = null;
    for (const c of this.chunks) if (c.rutted) { c.rutted = false; this._chunkY(c); }
    const W = this._dynWarm && this._dynWarm.logs;                     // settled poses (glue settledDyn): moved ones rebuilt there
    for (let i = 0; i < this.logObjs.length; i++) {
      const o = this.logObjs[i], l = W && W[i], u = o && o.userData; if (!o) continue;
      if (l && u && u.x != null && Math.abs(u.x - l.x) < 0.01 && Math.abs(u.y - l.y) < 0.01 && Math.abs(u.a - l.a) < 0.01) continue;
      if (l && u && u.x == null && Math.abs(o.position.x - l.x) < 0.01 && Math.abs(o.position.y - l.y) < 0.01 && Math.abs(o.rotation.z - l.a) < 0.01) continue;
      this.world.remove(o); o.geometry.dispose(); this.logObjs[i] = undefined;
    }
    this.clearFx(); this.spotter.a = 0; this.spotter.lead = null; this.spotter.zc = null;
    if (this._wMat) for (const r of this._wMat.userData.water.uRip.value) r.z = 0;
    const K = this.truck; if (K && K.wet) { K.wet.uWet.value.y = 0; for (const T of K.wetT || []) T.uWet.value.y = 0; }
  }

  /** Level scene parity (setLevel): water bands (muddy surface + near face), a shallow water sheet over ford ground runs,
   *  signposts, stage posts, the finish gate, checkpoint flags (setCheckpoints). Visual only. */
  _sceneLevel(level) {
    const T = this.terrain.trail, rim = T.rim ?? 2.85, W = TUNING.render.gl.water, nrm = this.art && this.art.T.tex_water_n;
    const top = this._wMat || (this._wMat = waterMaterial(nrm)), face = this._wFace || (this._wFace = waterMaterial(nrm, true));
    if (top.userData.water.uNrm.value !== (nrm || null)) { for (const m of [top, face]) { m.userData.water.uNrm.value = nrm || null; m.userData.water.uHasN.value = nrm ? 1 : 0; } }
    this.waterObjs = [];
    const add = (geo, m) => { const o = new THREE.Mesh(geo, m); o.receiveShadow = true; o.renderOrder = 2; o.userData.kind = 'water'; this.world.add(o); this.waterObjs.push(o); return o; };
    const gA = (x, z) => this._groundAt(x, z);
    for (const q of level.water || []) {
      const G = waterGeometry(q, gA, rim); add(G.top, top); add(G.face, face);
      if (this.art) { const b = new THREE.Mesh(bankGeometry(q, gA, rim, W.bank), this._gmat('dirt', 'mud')); b.castShadow = b.receiveShadow = true; b.userData.kind = 'bank'; this.world.add(b); }   // far earth bank holds it
      const wb = new THREE.Mesh(wetBandGeometry(q, gA, rim, W.wetH, W.wetA), this._wetBandM || (this._wetBandM = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })));
      wb.renderOrder = 1; wb.userData.kind = 'wetband'; this.world.add(wb);   // damp earth above the waterline
    }
    // gorge rivers under the bridges (render-math gorgeRivers): the band water look, no earth bank
    this.rivers = gorgeRivers(level.bridges, x => this.terrain.groundY(x));
    // teal like the canvas river (water.river colours); the surface runs back to the gorge wall (no cut-off edge over the drop),
    // its depth fades out toward the span ends past the far rim (soft ends), a wet band + foam at the wall (_gorgeWall / shader)
    const A = this.art && this.art.T, Rv = W.river, zBack = -(rim + (T.dropW || 0.3) + 3) + 0.12;
    const pack = Rv.pack && A && A.tex_river_n1 ? { n1: A.tex_river_n1, n2: A.tex_river_n2, h: A.tex_river_h, back: zBack } : null;
    if (this._rMat && this._rMat.userData.pack !== !!pack) this._rMat = null;   // built before the art loaded: rebuild with the pack
    const rTop = this.rivers.length ? (this._rMat || (this._rMat = waterMaterial(nrm, false, pack || { back: zBack }))) : top; rTop.userData.pack = !!pack;
    const rFace = this.rivers.length ? (this._rFace || (this._rFace = waterMaterial(nrm, true))) : face;
    const rLow = this.rivers.length && pack ? (this._rMatLow || (this._rMatLow = waterMaterial(nrm, false, { back: zBack }))) : null;   // LOW graphics: no pack
    for (const m of [rTop, rFace, rLow]) { if (!m) continue; const U = m.userData.water, S = top.userData.water; U.uT = S.uT; U.uSky = S.uSky; U.uRip = S.uRip; U.uNrm = S.uNrm; U.uHasN = S.uHasN; U.uShal.value = lin(Rv.shallow); U.uDeep.value = lin(Rv.deep); U.uFoam.value = lin(Rv.foam); }   // shared per-frame uniforms, own colours
    for (const q of this.rivers) {
      const G = waterGeometry(q, gA, rim, 0.2, null, zBack), P = G.top.attributes.position, D = G.top.attributes.wd;
      for (let k = 0; k < D.count; k++) { const x = P.getX(k), z = P.getZ(k); const ed = Math.min(x - q.x0, q.x1 - x); D.setX(k, Math.min(Math.max(D.getX(k), Math.min(Rv.minD, ed * 0.45)), Rv.maxD)); if (z >= -rim) continue;   // shade depth in minD..maxD away from the span ends (the lip ridges under it read as lines); past the far rim: soft ends
        const e = Math.min(x - q.x0, q.x1 - x) * 0.45 - 0.04 + 0.05 * Math.sin(x * 3.1 + z * 2.3) + 0.03 * Math.sin(z * 7.7 - x * 1.3); D.setX(k, Math.min(D.getX(k), e)); }
      const o = add(G.top, rTop); o.userData.river = [rTop, rLow || rTop]; add(G.face, rFace);
      const wb = new THREE.Mesh(wetBandGeometry(q, gA, rim, W.wetH, W.wetA), this._wetBandM || (this._wetBandM = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })));
      wb.renderOrder = 1; wb.userData.kind = 'wetband'; this.world.add(wb);
    }
    // fords (ground runs on a water surface): a thin sheet W.ford over the drawn ground, its depth breathing a little (ripples / sheen)
    for (const g of this.terrain.ground) if (isWater(g.surface) && g.base.length >= 2) {
      const x0 = g.base[0][0], x1 = g.base[g.base.length - 1][0];
      const fg = waterGeometry({ x0, x1, y: 0 }, gA, rim - 0.06, 0.25, (x, z) => gA(x, z) + W.ford * (0.7 + 0.3 * Math.sin(x * 2.3 + z * 1.7))).top;
      // shade depth: a 5 cm sheet faded to clear (fadeD) and read as bare ground; murky like a band, fading in over the run's first / last metre
      const P = fg.attributes.position, D = fg.attributes.wd, fr = rim - 0.06;
      // ragged shoreline: shade depth 0 at the shore (the shader fades the shallows to clear + its foam line), full fordLook 1 m in
      for (let k = 0; k < D.count; k++) { const e = fordShore(P.getX(k), P.getZ(k), x0, x1, fr); D.setX(k, W.fordLook * clamp(e / W.fordFade, -0.2, 1)); }
      add(fg, top);
      const fw = new THREE.Mesh(fordWetGeometry(x0, x1, gA, fr, W.fordWet, W.wetA), this._wetBandM || (this._wetBandM = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })));
      fw.renderOrder = 1; fw.userData.kind = 'wetband'; this.world.add(fw);   // damp ground round the ford
    }
    // signposts (level signs: icon + short text from strings), stage posts (flag icon + number), finish gate
    const zA = ropeRowZ(T), postM = this.art ? this._gmat('plank_v', 'plank_v') : new THREE.MeshLambertMaterial({ color: lin('#4a3420'), map: this.tex });
    const post = (x, z, h, r = 0.065) => { const gy = this.terrain.surfY(x, z), m = new THREE.Mesh(postGeometry(r, (h + 0.15) / 2, r, x), postM); m.position.set(x, gy - 0.15 + (h + 0.15) / 2, z); m.castShadow = m.receiveShadow = true; this.world.add(m); return gy; };
    const board = (x, z, y, w, h, paint) => {
      const tex = boardTexture(Math.round(w * 160), Math.round(h * 160), paint), mats = new THREE.MeshLambertMaterial({ color: lin('#4b3b2a') });
      const front = tex ? new THREE.MeshLambertMaterial({ map: tex }) : mats;
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), [mats, mats, mats, mats, front, mats]); m.position.set(x, y, z + 0.08); m.castShadow = m.receiveShadow = true; this.world.add(m); return m;
    };
    const ink = '#e9dcbf';
    for (const g0 of level.signs || []) {
      if (!Number.isFinite(g0.x)) continue;
      const text = str(g0.key).slice(0, 12).toUpperCase(), z = g0.layer === 'far' ? zA - 0.1 : -(T.edge + 0.25), tw = text ? 0.155 * text.length + 0.12 : 0, w = 0.62 + tw, h = 0.56;
      const gy = post(g0.x, z, 1.55);
      board(g0.x, z, gy + 1.55 - h / 2, w, h, (c, W2, H2) => { const k = H2 / 56; c.save(); c.translate(6 * k, 6 * k); paintIcon(c, g0.icon, 0, 0, 44 * k, { color: ink, lw: 2.6 * k });
        if (text) { c.fillStyle = ink; c.font = `bold ${Math.round(24 * k)}px system-ui, sans-serif`; c.textBaseline = 'middle'; c.fillText(text, 52 * k, 22 * k); } c.restore(); });
    }
    for (const st of level.stages || []) {
      const num = (String(st.name || '').match(/\d+/) || [''])[0], mk = this._marker(st.x, zA, TUNING.render.gl.props.marker.stageH, num);
      if (mk) { this.world.add(mk); continue; }                         // the trail marker post, stage number painted on (no props art: plank post + board)
      const gy = post(st.x, zA, 1.9, 0.08);
      board(st.x, zA, gy + 1.7, 1.5, 0.5, (c, W2, H2) => { const k = H2 / 50; c.fillStyle = ink; c.textAlign = 'center'; c.textBaseline = 'middle';
        if (num) { paintIcon(c, 'flag', W2 / 2 - 52 * k, H2 / 2 - 19 * k, 38 * k, { color: ink, lw: 2.6 * k }); c.font = `bold ${Math.round(34 * k)}px system-ui, sans-serif`; c.fillText(num, W2 / 2 + 18 * k, H2 / 2); }
        else { c.font = `bold ${Math.round(30 * k)}px system-ui, sans-serif`; c.fillText(String(st.name || ''), W2 / 2, H2 / 2); } });
    }
    this.flags = [];
    if (level.finish) {                                                // finish gate: a pole on each edge, checkered cloth (dull, not toy-bright)
      const x = level.finish.x, chk = boardTexture(96, 64, c => { for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) { c.fillStyle = (i + j) % 2 ? '#141414' : '#d8d4c8'; c.fillRect(i * 32, j * 32, 32, 32); } });
      for (const z of [-rim + 0.25, rim - 0.25]) {
        const gy = post(x, z, 2.4, 0.045), geo = flagGeometry(0.9, 0.6, 10), m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: chk ? 0xffffff : 0xd0ccc0, map: chk, roughness: 0.9, side: THREE.DoubleSide }));
        m.position.set(x + 0.04, gy + 2.05, z); m.castShadow = true; this.world.add(m); this.flags.push({ m, ph: z });
      }
    }
    this._cpFlags();
    // refuel pumps (the zone's far end, on a pad of trail ground carried past the far rim; display green while filling) + rock paint marks (gl-dress.js)
    this.pumps = (level.refuel || []).filter(q => Number.isFinite(q.x0) && Number.isFinite(q.x1)).map(q => {
      const x = pumpX(q), z = pumpZ(rim), run = this.terrain.ground.find(r => r.base.length >= 2 && x >= r.base[0][0] && x <= r.base[r.base.length - 1][0]);
      const cls = surfClass(run ? run.surface : 'dirt')[0], pad = new THREE.Mesh(padGeometry(x, gA, rim), this.art ? this._gmat(cls, cls) : new THREE.MeshLambertMaterial({ color: lin('#7a5a3c') }));
      pad.receiveShadow = true; pad.userData.kind = 'pumpPad'; this.world.add(pad);
      const g = buildPump(x, this.terrain.surfY(x, -rim), z); g.userData.q = q; this.world.add(g); return g; });
    this.paintMarks = buildMarks(level, (x, z) => this.terrain.surfY(x, z)); for (const m of this.paintMarks) this.world.add(m);
  }
  /** Trail marker post (props atlas 'post' photo) as a standing card at (x, z) facing the camera, h m tall, base sunk into the
   *  ground; re-graded darker / greyer in code (TUNING props.marker) with the stage number `num` painted on ('' = plain).
   *  Textures cached per number. null without the props art or a canvas (headless): callers fall back to the plank post. */
  _marker(x, z, h, num) {
    const A = this.art, tex = A && A.T.props, it = A && A.man.props && (A.man.props.items || []).find(i => i.name === 'post');
    if (!tex || !tex.image || !it || typeof document === 'undefined') return null;
    const K = TUNING.render.gl.props.marker, C = this._mkTex || (this._mkTex = new Map()); let t = C.get(num);
    if (!t) {
      const [rx, ry, rw, rh] = it.rect, W = rw * K.scale, H = rh * K.scale, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const c = cv.getContext('2d'); if (!c) return null;
      try { c.drawImage(tex.image, rx, ry, rw, rh, 0, 0, W, H); } catch (e) { return null; }
      const D = c.getImageData(0, 0, W, H), d = D.data, tc = new THREE.Color(K.tint), tl = 0.3 * tc.r + 0.59 * tc.g + 0.11 * tc.b;   // sRGB tint, as authored
      for (let i = 0; i < d.length; i += 4) {                         // weathered: darker, part desaturated toward grey-brown (luma kept: grain stays)
        const r = d[i], g = d[i + 1], b = d[i + 2], l = (0.3 * r + 0.59 * g + 0.11 * b) / tl;
        d[i] = (r + (l * tc.r - r) * K.desat) * K.dark; d[i + 1] = (g + (l * tc.g - g) * K.desat) * K.dark; d[i + 2] = (b + (l * tc.b - b) * K.desat) * K.dark;
      }
      c.putImageData(D, 0, 0);
      if (num) {                                                         // painted number: cream, worn specks, only on the post (source-atop)
        const pc = document.createElement('canvas'); pc.width = W; pc.height = H; const q = pc.getContext('2d');
        q.fillStyle = K.paint; q.textAlign = 'center'; q.textBaseline = 'middle'; q.font = `bold ${Math.round(W * K.numS)}px system-ui, sans-serif`; q.fillText(num, W / 2, H * K.numY);
        q.globalCompositeOperation = 'destination-out'; const sp = Math.max(1, Math.round(W / 40));
        for (let y = 0; y < H * (K.numY * 2); y += sp) for (let x2 = 0; x2 < W; x2 += sp) if (h01r(x2 * 0.37 + y * 1.31, 7) < K.wear) q.fillRect(x2, y, sp, sp);
        c.globalCompositeOperation = 'source-atop'; c.globalAlpha = 0.9; c.drawImage(pc, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
      }
      t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; C.set(num, t);
    }
    const w = h * it.rect[2] / it.rect[3], gy = this.terrain.surfY(x, z), g = new THREE.PlaneGeometry(w, h);
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: t, alphaTest: 0.22, side: THREE.DoubleSide }));
    m.position.set(x, gy - K.sink + h / 2, z); m.receiveShadow = true; m.userData.kind = 'marker';
    return m;
  }
  /** Checkpoint posts + flags (rebuilt on setCheckpoints / setLevel), at the anchor row + 0.2 m like 2.5D. */
  _cpFlags() {
    for (const c of this._cpObjs || []) { this.world.remove(c.g); c.g.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
    this._cpObjs = [];
    if (!this.terrain) return;
    const z = ropeRowZ(this.terrain.trail) + 0.2, postM = this.art ? this._gmat('plank_v', 'plank_v') : new THREE.MeshLambertMaterial({ color: lin('#4a3420') });
    for (const c of this.cps) {
      const MK = TUNING.render.gl.props.marker, g = new THREE.Group(), gy = this.terrain.surfY(c.x, z), mk = this._marker(c.x, z, MK.cpH, '');
      const p = mk || new THREE.Mesh(postGeometry(0.045, 0.7, 0.045, c.x), postM); if (!mk) p.position.set(c.x, gy + 0.55, z);   // marker post (no props art: plank pole)
      const mat = new THREE.MeshStandardMaterial({ color: lin('#c79a32'), roughness: 0.85, side: THREE.DoubleSide, emissive: 0x000000 }), f = new THREE.Mesh(flagGeometry(0.5, 0.3, 8), mat);
      f.position.set(c.x + (mk ? 0.02 : 0.045), mk ? gy - MK.sink + MK.cpH - 0.2 : gy + 1.08, z + (mk ? 0.01 : 0)); p.castShadow = f.castShadow = true; g.add(p, f); this.world.add(g);
      this._cpObjs.push({ g, f, mat, c });
    }
  }
  /** Per frame (play): water time + wheel ripples, flags waving, checkpoint flash / colour, the rig's wet look. */
  _sceneTick(v, dt) {
    const t = this.t, W = TUNING.render.gl.water;
    for (const m of [this._wMat, this._wFace]) if (m) m.userData.water.uT.value = t;
    if (this._wMat) this._wMat.userData.water.uSky.value.copy(this.hemi.color).multiplyScalar(this.hemi.intensity);   // sky light colour for the reflection
    if (this._wMat) {                                                  // ripple rings round the tyres in the water (stronger when moving)
      const R = this._wMat.userData.water.uRip.value, wd = v && v.wade, sp = v ? Math.hypot(v.vx || 0, v.vy || 0) : 0;
      for (let i = 0; i < 4; i++) {
        const o = v && v.wheels && v.wheels[i], d = wd && o ? wd.depth[i] || 0 : 0, k = d > 0.03 ? Math.min(1, 0.25 + sp * 0.35) * Math.min(1, d / 0.2) : 0;
        if (o) { R[i].x = o.x; R[i].y = o.z ?? 0; } R[i].z += (k - R[i].z) * Math.min(1, dt * 4);
      }
    }
    for (const F of this.flags || []) waveFlag(F.m.geometry, t, F.ph);
    for (const C of this._cpObjs || []) {
      const c = C.c; waveFlag(C.f.geometry, t, c.x);
      if (c.flash > 0) c.flash = Math.max(0, c.flash - dt * 1.4);
      C.mat.color.copy(lin(c.passed ? '#3f8f58' : '#c79a32')).lerp(lin('#fff0c8'), c.flash); C.mat.emissive.setRGB(0.5 * c.flash, 0.42 * c.flash, 0.2 * c.flash);
    }
    for (const g of this.pumps || []) { const q = g.userData.q; tickPump(g, !!(v && v.refuelling && v.x >= q.x0 && v.x <= q.x1), t); }
    if (this.paintMarks && this.paintMarks.length) tickMarks(this.paintMarks, this._dynLogs, (this.level && this.level.logDefs) || [], (x, z) => this.terrain.surfY(x, z));
    const K = this.truck; if (!K || !K.wet || !v) return;
    // wet look: under the water line (chassis frame) while wading; it stays and dries over W.dry s once out
    const U = K.wet, wd = v.wade, P = this._wp || (this._wp = new THREE.Vector3()), dry = dt / W.dry;
    U.uRootInv.value.copy(K.root.matrixWorld).invert();
    if (wd && wd.y != null && wd.depth.some(d => d > 0.03)) {
      const ly = P.set(v.x, wd.y, v.z || 0).applyMatrix4(U.uRootInv.value).y;
      U.uWet.value.x = U.uWet.value.y > 0.5 ? Math.max(U.uWet.value.x, ly) : ly; U.uWet.value.y = 1;
    } else U.uWet.value.y = Math.max(0, U.uWet.value.y - dry);
    for (let a = 0; a < 2; a++) { const T2 = K.wetT[a].uWet.value, inW = wd && (wd.depth[2 * a] > 0.03 || wd.depth[2 * a + 1] > 0.03); T2.y = inW ? 1 : Math.max(0, T2.y - dry); T2.x = 99; K.wetT[a].uRootInv.value.copy(U.uRootInv.value); }
  }
  /** SPOTTER inset (spotter.js on a 2D overlay canvas above the GL view). The overlay's
   *  data side is an Overlay2D (level, ground, colours, rig shape), never drawn itself. */
  _spot(v, frame, dt) {
    if (typeof document === 'undefined' || !this.canvas || !this.canvas.parentNode) return;
    const sp = frame && frame.spot, want = v && sp && sp.box && sp.mode !== 'off' && this.level;
    if (!want && !this._spotOn) return;
    if (!this._ov) {
      const c = this._ov = document.createElement('canvas'); c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;display:block';
      this.canvas.parentNode.insertBefore(c, this.canvas.nextSibling);
      this._r2 = new Overlay2D(c, { atmo: this.atmoName, alpha: true }); this._r2.spotter = this.spotter;
    }
    const R2 = this._r2, ctx = R2.ctx;
    R2.q.dpr = this.dpr || 1; R2.resize();
    if (R2.level !== this.level && this.level) { R2.setLevel(this.level); this._r2Shape = null; }
    if (this.shape && this._r2Shape !== this.shape) { R2.setVehicle(this.shape); this._r2Shape = this.shape; }
    if (R2.atmoName !== this.atmoName) R2.setAtmosphere(this.atmoName);
    R2._lampK = this._lampK;
    if (this._spotDrew) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, R2.w, R2.h); }   // faded out: the empty overlay is not re-rastered every frame
    this._spotOn = !!want;
    if (want) this.spotter.draw(R2, v, frame.dyn || {}, sp.box, sp.mode, dt);
    this._spotDrew = !!want && this.spotter.a >= 0.01;
  }
  /** Run start (warmFrames): build the overlay + its 2D level and draw the spotter once at full strength, then clear it, so its
   *  canvas paths / gradients / font raster are set up here (A07 log: its first auto fade-in mid-drive = a 29 ms draw + two
   *  132 / 203 ms GPU stalls). */
  _spotWarm(frame) {
    if (!frame || !frame.vehicle || typeof document === 'undefined') return;
    const sp = frame.spot && frame.spot.box ? frame.spot : { box: { x: 8, y: 8, w: 220, h: 120 } }, S = this.spotter, keep = { a: S.a, lead: S.lead, zc: S.zc };
    S.a = 1; this._spot(this._v || frame.vehicle, { ...frame, spot: { box: sp.box, mode: 'on' } }, 0);
    Object.assign(S, keep); this._spotDrew = true; this._spotOn = true;
    this._spot(null, { spot: null }, 0);                               // cleared (the next run frame draws it if wanted)
  }
  /** Surface colour: gradeHex of the authored colour (as the spotter's Overlay2D _surfColor). */
  _surfCol(name, out) {   // graded linear colour per surface name, cached per level (no hex parse per wheel per frame)
    const M = this._scol || (this._scol = new Map()); let k = M.get(name);
    if (!k) { k = this._surfCol0(name); M.set(name, k); }
    return out ? out.copy(k) : k.clone();
  }
  _surfCol0(name, out) { return lin(gradeHex(isWater(name) ? TUNING.render.gl.water.fordCol : (this.surfaces[name] && this.surfaces[name].color) || '#7a6a55'), out); }   // water: muddy (a level's teal ford reads blue)
  /** Texture tint of surface `name` drawn with texture class cls: graded colour / graded class reference (per channel, 0.5-1.6). */
  _tint(name, cls) {
    const key = name + '|' + cls; let t = this._tints.get(key);
    if (!t) {
      const a = this._surfCol(name), ref = cls === 'boulder' ? '#6e7379' : SURF_TEX.find(c => c[0] === cls)[2], r = lin(gradeHex(ref));
      t = new THREE.Color(clamp(a.r / r.r, 0.5, 1.6), clamp(a.g / r.g, 0.5, 1.6), clamp(a.b / r.b, 0.5, 1.6));
      this._tints.set(key, t);
    }
    return t;
  }
  /** Roughness scale of a surface (wet / slick < 1: shinier under the sun). */
  _rough(name) { const W = TUNING.render.gl.wet; for (const k in W) if ((name || '').includes(k)) return W[k]; return 1; }
  /** Shared ground material for texture classes a -> b (gl-ground.js; one shader program for all). */
  /** Ground material of classes a / b (cached); tri = triplanar (rocks, faces), 'steep' = trail top (world projections on the
   *  near-vertical sides of zone steps / blocks, top uv elsewhere). */
  _gmat(a, b, tri = false) {
    const key = a + '|' + b + (tri ? '|' + (tri === 'steep' ? 'steep' : 'tri') : ''); let m = this._gmats.get(key);
    if (!m) {
      const G = TUNING.render.gl, M = G.texM, K = G.nrmK, nk = ((K[a] ?? 1) + (K[b] ?? 1)) / 2, T3 = tri === true;   // per-class strength (weak maps lifted)
      const ground = c => !/^(log|plank|boulder)/.test(c);           // directional grain (bark, boards) keeps plain tiling
      m = groundMaterial(this.art.ground, a, b, M[a], M[b], { normal: G.nrm * nk * (T3 ? 1.2 : 1), tri: T3, steep: tri === 'steep', stoch: ground(a) && ground(b) }); this._gmats.set(key, m);
      this._stochSet(m);
      if (this.stutter) this.stutter.note('mat ' + key);
    }
    return m;
  }

  /** Bridge board material (cached per pack): the ground material of the plank pack with TUNING gl.deck.nrm x the normal map
   *  (the grain + board edges read in relief, not as flat paper). */
  _deckMat(pk) {
    const key = 'deck|' + pk; let m = this._gmats.get(key);
    if (!m) { const G = TUNING.render.gl; m = groundMaterial(this.art.ground, pk, pk, G.texM[pk], G.texM[pk], { normal: G.nrm * (G.nrmK[pk] ?? 1) * G.deck.nrm, macro: 0.1 }); this._gmats.set(key, m); }
    return m;
  }
  /** Terrain chunk: base columns i0..i1 of run g x the depth rows; y = Terrain.nodeY (+ the rim drop past the rim). Two meshes:
   *  the trail top (rows zs) and the near front face (rows zf: rim -> drop -> floor). With art: ground material of this run's
   *  class (top) / face class (face); blend = {side −1 start / +1 end, h: the neighbour run, bw: zone m}: the chunk blends
   *  toward that run's class (A = the left run, B = the right one, B weight 0.5 at the joint: both sides agree there). */
  _chunk(g, i0, i1, blend) {
    const nc = i1 - i0 + 1, mk = (nz) => {
      const geo = new THREE.BufferGeometry(), idx = [];
      // winding: counter-clockwise on screen in the oblique view (front faces), so the normals point up (top) / out (+z face);
      // same split diagonal b..a+1 as meshY
      for (let i = 0; i < nc - 1; i++) for (let j = 0; j < nz - 1; j++) { const a = i * nz + j, b = a + nz; idx.push(a, a + 1, b, b, a + 1, b + 1); }
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nc * nz * 3), 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(nc * nz * 3), 3)); geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(nc * nz * 2), 2));
      if (this.art) groundAttrs(geo, nc * nz);
      if (this.art && nz === this.zf.length) geo.setAttribute('gsh', new THREE.BufferAttribute(new Float32Array(nc * nz), 1));
      geo.setIndex(idx);
      return geo;
    };
    const zs = this.zs, nz = zs.length, geo = mk(nz), fgeo = mk(this.zf.length);
    const L = blend && blend.side < 0 ? blend.h.surface : g.surface, R = blend && blend.side > 0 ? blend.h.surface : g.surface;
    const c = { g, i0, i1, nz, geo, fgeo, nf: this.zf.length, blend, sL: L, sR: R, x0: g.base[i0][0], x1: g.base[i1][0] };
    if (this.art) {
      c.mesh = new THREE.Mesh(geo, this._gmat(surfClass(L)[0], surfClass(R)[0], 'steep'));
      c.fmesh = new THREE.Mesh(fgeo, this._gmat(faceClass(L), faceClass(R)));
    } else { c.mesh = new THREE.Mesh(geo, this.topMat); c.fmesh = new THREE.Mesh(fgeo, this.faceMat); }
    const col = geo.attributes.color.array, tmp = new THREE.Color(), T = this.terrain.trail, rim = T.rim ?? 2.85;
    const gc = gradeHex((this.surfaces[g.surface] && this.surfaces[g.surface].color) || (isWater(g.surface) ? '#4c6a6c' : '#7a6a55'));
    const base = lin(mix(gc, '#ffffff', 0.12)), berm = lin(mix(gc, '#000000', 0.1));   // 2.5D shades: top / lane (untextured)
    c.wall = lin(mix(gc, '#000000', 0.22));
    for (let i = 0; i < nc; i++) for (let j = 0; j < nz; j++) {
      const az = Math.abs(zs[j]);
      tmp.copy(az > rim + 0.02 ? c.wall : az > T.edge ? berm : base);
      if (isWater(g.surface) && az < T.edge) tmp.lerp(lin('#5aa0aa'), 0.5);
      col.set([tmp.r, tmp.g, tmp.b], 3 * (i * nz + j));
    }
    if (this.art) this._chunkArt(c);
    this._chunkY(c);
    if (this.art && this.art.disp.rock && faceClass(L) === 'rock' && faceClass(R) === 'rock') {   // rock wall: dense, displaced, triplanar
      c.fgeo.dispose(); c.fgeo = c.fmesh.geometry = this._rockFace(c); c.fmesh.material = this._gmat('rock', 'rock', true); c.dense = true;
    }
    return c;
  }
  /** Rock front face (built once: ruts never reach it): columns every ~0.15 m along x (base columns interpolated), rows every
   *  ~0.14 m of depth below the rim down the drop (z from the inverse of edgeDrop) + the valley floor. The rock displacement map
   *  (triplanar) pushes it out / in along +z (and a little along x): none for disp.faceTop m below the rim (the edge lip is
   *  physics, the trail top is never displaced), full by disp.faceFull. Shade by depth (_faceShade) x the rock tint. */
  _rockFace(c) {
    const TR = this.terrain, T = TR.trail, rim = T.rim ?? 2.85, dW = T.dropW || 0.3, dH = T.dropH || 8, G = TUNING.render.gl, GD = G.disp, D = this.art.disp.rock, tile = G.texM.rock;
    const X = [], Y = [];
    for (let i = c.i0; i < c.i1; i++) {
      const [xa] = c.g.base[i], [xb] = c.g.base[i + 1], ya = TR.nodeY(c.g, i, rim), yb = TR.nodeY(c.g, i + 1, rim), m = Math.max(1, Math.round((xb - xa) / 0.15));
      for (let k = 0; k < m; k++) { X.push(xa + (xb - xa) * k / m); Y.push(ya + (yb - ya) * k / m); }
    }
    X.push(c.g.base[c.i1][0]); Y.push(TR.nodeY(c.g, c.i1, rim));
    X[0] -= 0.04; X[X.length - 1] += 0.04;                               // overlap the neighbour face by 4 cm (its coarse rows chord the drop)
    const dep = []; for (let d = 0; d < dH - 1e-6; d += d < 0.3 ? 0.035 : 0.14) dep.push(d); dep.push(dH);
    const zOf = d => { let lo = 0, hi = 1; for (let k = 0; k < 22; k++) { const t = (lo + hi) / 2; if (edgeDrop(T, rim + t * dW) < d) lo = t; else hi = t; } return rim + (lo + hi) / 2 * dW; };
    const Zd = dep.map(zOf), nx = X.length, nr = dep.length + 1, pos = new Float32Array(3 * nx * nr), idx = [], lod = D.lodFor(0.14, tile);
    const geo = new THREE.BufferGeometry(); groundAttrs(geo, nx * nr);
    geo.setAttribute('gsh', new THREE.BufferAttribute(new Float32Array(nx * nr), 1));
    const A = geo.attributes, t = c.fTint[0];
    for (let i = 0; i < nx; i++) for (let j = 0; j < nr; j++) {
      const floor = j === nr - 1, d = floor ? dH : dep[j], k = i * nr + j;
      let x = X[i], y = Y[i] - d, z = (floor ? rim + dW + 3 : Zd[j]) + (this.edgeL ? this.edgeL.off(X[i], 1) : 0);
      // displacement fades out over 0.4 m at the chunk's end columns (shared with the neighbour chunk: no crack at the joint)
      const fe = clamp(Math.min(X[i] - X[0], X[nx - 1] - X[i]) / 0.4, 0, 1);
      const f = floor ? 0 : clamp((d - GD.faceTop) / (GD.faceFull - GD.faceTop), 0, 1) * fe * fe * (3 - 2 * fe);
      if (f > 0) { const q = triDisp(D, x, y, z, 0, 0, 1, tile, lod); z += q * GD.face * 2 * f; x += triDisp(D, z, y, x, 1, 0, 0, tile * 0.7, lod) * GD.face * 0.5 * f; }
      pos[3 * k] = x; pos[3 * k + 1] = y; pos[3 * k + 2] = z;
      const sh = this._faceShade(d); A.gcA.setXYZ(k, t.r * sh, t.g * sh, t.b * sh); A.gcB.setXYZ(k, t.r * sh, t.g * sh, t.b * sh); A.gw.setXY(k, 0, 1); A.gsh.setX(k, this._faceSun(d));
      if (i < nx - 1 && j < nr - 1) { const a = k, b = k + nr; idx.push(a, a + 1, b, b, a + 1, b + 1); }
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals(); geo.computeBoundingSphere();
    return geo;
  }
  /** Art attributes (static): tints x shades for both classes, B weight + roughness per vertex (top + face). */
  _chunkArt(c) {
    const G = TUNING.render.gl, T = this.terrain.trail, rim = T.rim ?? 2.85, zs = this.zs, nz = c.nz, nf = c.nf, B = c.blend;
    const arc = this._arcOf(c.g), Ln = arc[c.g.base.length - 1], cl = [surfClass(c.sL)[0], surfClass(c.sR)[0]], fc = [faceClass(c.sL), faceClass(c.sR)];
    const tA = this._tint(c.sL, cl[0]), tB = this._tint(c.sR, cl[1]), fA = this._tint(c.sL, fc[0]), fB = this._tint(c.sR, fc[1]);
    const rA = this._rough(c.sL), rB = this._rough(c.sR), wa = new THREE.Color(), wb = new THREE.Color(), water = lin('#5aa0aa');
    const g = c.geo.attributes, f = c.fgeo.attributes;
    for (let i = c.i0; i <= c.i1; i++) {
      const ii = i - c.i0, s = arc[i];
      // B weight: 0.5 at the joint -> 1 (start side: own run = B) / 0 (end side: own run = A) bw metres into the run
      const w = !B ? 0 : B.side < 0 ? 0.5 + 0.5 * clamp(s / B.bw, 0, 1) : 0.5 - 0.5 * clamp((Ln - s) / B.bw, 0, 1);
      for (let j = 0; j < nz; j++) {
        const az = Math.abs(zs[j]), k = ii * nz + j, sh = az > rim + 0.02 ? G.faceK : az > T.edge ? G.berm : 1;
        wa.copy(tA).multiplyScalar(sh); wb.copy(tB).multiplyScalar(sh);
        if (az < T.edge) { if (isWater(c.sL)) wa.lerp(water, 0.5); if (isWater(c.sR)) wb.lerp(water, 0.5); }
        g.gcA.array.set([wa.r, wa.g, wa.b], 3 * k); g.gcB.array.set([wb.r, wb.g, wb.b], 3 * k);
        g.gw.array[2 * k] = w; g.gw.array[2 * k + 1] = lerp(rA, rB, w);
      }
      for (let j = 0; j < nf; j++) {
        const k = ii * nf + j;
        f.gw.array[2 * k] = w; f.gw.array[2 * k + 1] = lerp(rA, rB, w);   // face shade: _chunkY (depth below the rim)
        f.gcA.array.set([fA.r, fA.g, fA.b], 3 * k); f.gcB.array.set([fB.r, fB.g, fB.b], 3 * k);
      }
    }
    c.fTint = [fA, fB];
  }
  /** Arc length along run g's base profile at each column (trail-top u: world metres along the slope, no stretch on climbs). */
  _arcOf(g) {
    let s = this._arc.get(g);
    if (!s) {
      const B = g.base; s = new Float32Array(B.length);
      for (let i = 1; i < B.length; i++) s[i] = s[i - 1] + Math.hypot(B[i][0] - B[i - 1][0], B[i][1] - B[i - 1][1]);
      this._arc.set(g, s);
    }
    return s;
  }
  /** Face shade at depth d (m) below the trail top: dark lip strip (lipH) -> face (faceK of the top) -> faceDark by faceFade m. */
  _faceShade(d) {
    const G = TUNING.render.gl;
    if (d <= G.lipH) return G.lipK;
    if (d < G.lipH * 3) return lerp(G.lipK, G.faceK, (d - G.lipH) / (G.lipH * 2));
    return lerp(G.faceK, G.faceDark, clamp((d - G.lipH * 3) / G.faceFade, 0, 1));
  }
  /** Share of the sun shadow faded out at depth d (m) down the front face: the low sun grazes it, so a truck over the edge smeared
   *  its shadow into long sharp triangles there. Full shadow at the lip, none from faceSun m down. */
  _faceSun(d) { const t = clamp(d / TUNING.render.gl.faceSun, 0, 1); return t * t * (3 - 2 * t); }
  /** Ruts dug since the last re-shape: per chunk near the truck (±6 m), only the base columns whose rut depths changed (diff
   *  against the per-run snapshot of what the meshes show), at most TUNING gl.rutChunks chunks per call (the rest stay dirty for
   *  the next rutDt tick: a spinning tyre in mud never re-shapes every chunk in one frame). Same mesh as a full re-shape. */
  _rutReshape(xc) {
    const T = this.terrain.trail, nz = T.nz, zb = (nz / 2 + 0.5) * T.lane, todo = this._rutTodo || (this._rutTodo = []), snap = [];   // zb: rutAt is 0 past it
    todo.length = 0;
    for (const c of this.chunks) {
      if (!(c.x1 > xc - 6 && c.x0 < xc + 6)) continue;
      const d = c.g.d; if (!d) continue;
      const S = c.dS || (c.dS = new Float32Array((c.i1 - c.i0 + 1) * nz)), q0 = c.i0 * nz;   // per chunk: a joint column is shared
      let lo = -1, hi = -1;
      for (let i = c.i0; i <= c.i1; i++) for (let q = i * nz, q1 = q + nz; q < q1; q++) if (d[q] !== S[q - q0]) { if (lo < 0) lo = i; hi = i; break; }
      if (hi >= 0) todo.push([c, lo, hi]);
    }
    const max = TUNING.render.gl.rutChunks;
    if (todo.length > max) { todo.sort((a, b) => Math.abs((a[0].x0 + a[0].x1) / 2 - xc) - Math.abs((b[0].x0 + b[0].x1) / 2 - xc)); todo.length = max; this._rutDirty = true; this._rutT = TUNING.render.gl.rutDt; }   // the rest next frame
    for (const [c, lo, hi] of todo) {
      if (this._rutFull) this._chunkY(c); else this._rutRows(c, lo, hi, zb);
      if (!c.rutted && !this._rutFull) c.geo.boundingSphere.radius += 1;   // ruts only sink the surface: no per-dig sphere pass
      c.rutted = true; snap.push(c);
    }
    for (const c of snap) { const S = c.dS, d = c.g.d, q0 = c.i0 * nz; for (let q = q0, q1 = (c.i1 + 1) * nz; q < q1; q++) S[q - q0] = d[q]; }
  }
  /** Ruts dug into chunk c at base columns ia..ib: only the depth rows the ruts reach (|z| ≤ zb: rutAt is 0 past it, so the
   *  outer rows and the front face keep their shape) get y = rut-free height (cached on the first dig, c.yB) − rut depth and
   *  uv.y; normals of rows ia-1..ib+1 (three's computeVertexNormals: same triangles, same order, float32 sums); only those
   *  rows are uploaded. Same mesh as a full re-shape (< 0.01 mm). */
  _rutRows(c, ia, ib, zb) {
    const TR = this.terrain, T = TR.trail, g = c.g, d = g.d, nz = c.nz, nc = c.i1 - c.i0 + 1, zs = this.zs, geo = c.geo;
    const P = geo.attributes.position.array, U = geo.attributes.uv.array, N = geo.attributes.normal.array;
    let ja = 0, jb = nz - 1; while (ja < nz - 1 && Math.abs(zs[ja]) > zb) ja++; while (jb > 0 && Math.abs(zs[jb]) > zb) jb--;
    const B = c.yB || (c.yB = new Float32Array(nc * nz)), F = c.yBi || (c.yBi = new Uint8Array(nc));   // per column, on its first dig
    g.d = null; for (let i = ia; i <= ib; i++) if (!F[i - c.i0]) { F[i - c.i0] = 1; for (let j = ja; j <= jb; j++) B[(i - c.i0) * nz + j] = TR.nodeY(g, i, zs[j]); } g.d = d;
    for (let i = ia; i <= ib; i++) for (let j = ja; j <= jb; j++) { const k = (i - c.i0) * nz + j, z = zs[j], y = B[k] - rutAt(T, d, i, z); P[3 * k + 1] = y; U[2 * k + 1] = z * 0.45 + y * 0.45; }
    // normals of the vertex rect rows ra..rb x cols na..nb (positions changed in ia..ib x ja..jb)
    const ra = Math.max(0, ia - c.i0 - 1), rb = Math.min(nc - 1, ib - c.i0 + 1), na = Math.max(0, ja - 1), nb = Math.min(nz - 1, jb + 1);
    const W = nb - na + 1, A = this._nrmA && this._nrmA.length >= (rb - ra + 1) * W * 3 ? this._nrmA : (this._nrmA = new Float32Array((rb - ra + 1) * W * 6));
    A.fill(0, 0, (rb - ra + 1) * W * 3);
    const add = (i, j, x, y, z) => { if (i < ra || i > rb || j < na || j > nb) return; const o = 3 * ((i - ra) * W + j - na); A[o] += x; A[o + 1] += y; A[o + 2] += z; };
    for (let i = Math.max(0, ra - 1), i1 = Math.min(nc - 2, rb); i <= i1; i++) for (let j = Math.max(0, na - 1), j1 = Math.min(nz - 2, nb); j <= j1; j++) {
      const a = 3 * (i * nz + j), a1 = a + 3, b = a + 3 * nz, b1 = b + 3;
      for (let t = 0; t < 2; t++) {                                     // triangles (a, a+1, b), (b, a+1, b+1): x = (C - B) x (A - B)
        const pa = t ? b : a, pb = a1, pc = t ? b1 : b;
        const ux = P[pc] - P[pb], uy = P[pc + 1] - P[pb + 1], uz = P[pc + 2] - P[pb + 2], wx = P[pa] - P[pb], wy = P[pa + 1] - P[pb + 1], wz = P[pa + 2] - P[pb + 2];
        const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
        if (t) { add(i + 1, j, x, y, z); add(i, j + 1, x, y, z); add(i + 1, j + 1, x, y, z); } else { add(i, j, x, y, z); add(i, j + 1, x, y, z); add(i + 1, j, x, y, z); }
      }
    }
    for (let i = ra; i <= rb; i++) for (let j = na; j <= nb; j++) {
      const o = 3 * ((i - ra) * W + j - na), x = A[o], y = A[o + 1], z = A[o + 2], q = 3 * (i * nz + j), k = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      N[q] = x * k; N[q + 1] = y * k; N[q + 2] = z * k;
    }
    for (const [n, m] of [['position', 3], ['uv', 2], ['normal', 3]]) { const at = geo.attributes[n]; at.clearUpdateRanges(); at.addUpdateRange(ra * nz * m, (rb - ra + 1) * nz * m); at.needsUpdate = true; }
  }
  /** Re-shape a chunk (heights, uv, face shade) from Terrain.nodeY. */
  _chunkY(c) {
    const TR = this.terrain, T = TR.trail, rim = T.rim ?? 2.85, zs = this.zs, zf = this.zf, nz = c.nz, nf = c.nf;
    // a dense rock-wall face (_rockFace: built once, ground attributes only, no uv / colour) is skipped below: never read it here
    // (it threw "reading 'array'" when ruts re-shaped the chunks near the truck at a rock wall: driving, respawn / tow)
    const P = c.geo.attributes.position.array, U = c.geo.attributes.uv.array, FA = c.dense ? null : c.fgeo.attributes;
    const FP = FA && FA.position.array, FU = FA && FA.uv.array, FC = FA && FA.color.array;
    const art = this.art, arc = this._arcOf(c.g), GU = art && c.geo.attributes.guv.array, FG = art && FA && FA.guv.array;
    const fA = art && FA && FA.gcA.array, fB = art && FA && FA.gcB.array;
    const EL = this.edgeL;
    for (let i = c.i0; i <= c.i1; i++) {
      const x = c.g.base[i][0], ii = i - c.i0, oN = EL ? EL.off(x, 1) : 0, oF = EL ? EL.off(x, -1) : 0;
      for (let j = 0; j < nz; j++) {
        const z = zs[j], az = Math.abs(z), k = ii * nz + j;
        const y = TR.nodeY(c.g, i, az > rim ? Math.sign(z) * rim : z) - (az > rim ? edgeDrop(T, z) : 0);
        P[3 * k] = x; P[3 * k + 1] = y; P[3 * k + 2] = EL ? EL.warp(z, z > 0 ? oN : oF) : z;
        U[2 * k] = x * 0.45; U[2 * k + 1] = z * 0.45 + y * 0.45;
        if (art) { GU[2 * k] = arc[i]; GU[2 * k + 1] = z; }               // world metres (arc along the slope, depth)
      }
      // front face: rim row = the trail top edge, then down the drop; world-space uv = (x, y) metres (dense rock face: built once)
      if (c.dense) continue;
      const yTop = TR.nodeY(c.g, i, rim), lipD = EL ? EL.lipDark(x, 1) : 1, G0 = TUNING.render.gl;
      for (let j = 0; j < nf; j++) {
        const z = zf[j], k = ii * nf + j, y = yTop - edgeDrop(T, z), d = yTop - y;
        FP[3 * k] = x; FP[3 * k + 1] = y; FP[3 * k + 2] = EL ? EL.warp(z, oN) : z;
        FU[2 * k] = x * 0.45; FU[2 * k + 1] = y * 0.45; FC[3 * k] = c.wall.r; FC[3 * k + 1] = c.wall.g; FC[3 * k + 2] = c.wall.b;
        if (art) {
          FG[2 * k] = x; FG[2 * k + 1] = y;
          const sh0 = this._faceShade(d), sh = d < G0.lipH * 3 ? lerp(G0.faceK, sh0, lipD) : sh0, [a, b] = c.fTint; FA.gsh.array[k] = this._faceSun(d);   // patchy lip strip
          fA[3 * k] = a.r * sh; fA[3 * k + 1] = a.g * sh; fA[3 * k + 2] = a.b * sh; fB[3 * k] = b.r * sh; fB[3 * k + 1] = b.g * sh; fB[3 * k + 2] = b.b * sh;
        }
      }
    }
    for (const g of c.dense ? [c.geo] : [c.geo, c.fgeo]) {
      for (const n of ['position', 'uv', 'color', 'guv', 'gcA', 'gcB', 'gw', 'gsh', 'normal']) { const at = g.attributes[n]; if (at) { at.clearUpdateRanges(); if (n !== 'normal') at.needsUpdate = true; } }   // whole buffers (after a rut re-shape's row ranges)
      g.computeVertexNormals(); g.computeBoundingSphere();
    }
  }
  /** Drawn mesh height at (x, z) (tests: the interpolated triangle surface, not the analytic one). */
  meshY(x, z) {
    let y = -Infinity;
    const zs = this.zs;
    let j = 0; while (j < zs.length - 2 && zs[j + 1] < z) j++;
    const tz = clamp((z - zs[j]) / (zs[j + 1] - zs[j]), 0, 1);
    for (const c of this.chunks) {
      if (x < c.x0 || x > c.x1) continue;
      const B = c.g.base, P = c.geo.attributes.position.array, nz = c.nz;
      let i = c.i0, hi = c.i1;                                         // first column whose right end reaches x (base x never decreases)
      while (i < hi) { const m = (i + hi) >> 1; if (B[m + 1][0] < x) i = m + 1; else hi = m; }
      for (; i < c.i1 && B[i][0] <= x; i++) {
        const dx = B[i + 1][0] - B[i][0], tx = dx > 1e-6 ? (x - B[i][0]) / dx : 1, a = (i - c.i0) * nz + j, b = a + nz;
        const Y = q => P[3 * q + 1];
        // triangles (a, b, a+1) / (b, b+1, a+1): split on the diagonal b..a+1
        const v = tx + tz <= 1 ? Y(a) + (Y(b) - Y(a)) * tx + (Y(a + 1) - Y(a)) * tz : Y(b + 1) + (Y(a + 1) - Y(b + 1)) * (1 - tx) + (Y(b) - Y(b + 1)) * (1 - tz);
        if (v > y) y = v;
      }
    }
    return y;
  }

  // -- truck ------------------------------------------------------------------------------------------------------------------
  /** Build (or reuse) the truck rig for a physics shape. Built rigs are cached per shape + art state (a rig switch in the
   *  showroom swaps in the cached group: no geometry, lug sampling or program work; prewarmRigs builds them all up front). */
  setVehicle(shape) {
    this.shape = shape;
    const key = JSON.stringify(shape) + (this.art ? '|art' : ''), RC = this._rigs || (this._rigs = new Map());
    if (this.truck) this.scene.remove(this.truck.root);
    const hit = RC.get(key);
    if (hit) { this.truck = hit.truck; this._tyreMats = hit.mats; this._envOn = null; this.scene.add(hit.truck.root); this._modelQ(); return; }
    if (RC.size && [...RC.keys()].some(k => k.endsWith('|art') !== !!this.art)) {   // art arrived: drop the untextured rigs
      for (const [k, r] of RC) if (k.endsWith('|art') !== !!this.art) { r.truck.root.traverse(o => { if (o.geometry) o.geometry.dispose(); }); RC.delete(k); }
    }
    const pt = shape.paint || {}, lk = shape.look || {}, tube = new Set(lk.tube || []), MD = rigModel(lk.model), model = !!MD;   // model: a code-built body (gl-rigs.js: gl-goat.js, gl-buggy.js) replaces the placeholder
    // body panels = the physics chassis exactly: its x-y outline (shape.shapes, no arch cut-outs) and its z half-width
    // (vehicle _chW = halfTrack − tyreWidth / 2, the tyre inner faces): the chassis collides, so a wider drawn body read as clipping.
    // The tyres run beside the body (no fenders / flares past B); the ladder frame stays inside (F)
    const r = shape.wheelRadius, h = shape.halfTrack || 0.9, tw = shape.tyreWidth || 0.4, B = Math.max(0.3, h - tw / 2), F = (h - tw / 2 - 0.1) * 0.62;
    const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
    const mats = { frame: pt.frame || '#2a2d33', hood: pt.body || '#d4622b', cab: pt.body || '#d4622b', bed: pt.bed || pt.body || '#b9531f' };
    const box = {};
    // wheel arches: the upper outlines are cut round each tyre at full bump (Rw = r + 5 cm), as high as the panel above allows, so a compressed
    // wheel moves up INTO an arch and not through the body side; a dark inner well closes the tunnel between the two tyres of an axle
    const SH = shape.shapes.map(s => { if (s.kind !== 'bed' || lk.style !== 'jeep') return s; const mx = Math.max(...s.points.map(p => p[0])); return { ...s, points: s.points.map(p => (p[0] > mx - 1e-6 ? [p[0] + 0.14, p[1]] : p)), draw: 0.004 }; });   // the bed runs a little under the cab's slanted back: no V gap (4 mm narrower: no flicker)
    const panels = SH.filter(s => s.kind !== 'frame' && !tube.has(s.kind)), Rw = r + 0.05, topAt = x => { let t = -Infinity; for (const s of panels) for (let i = 0; i < s.points.length; i++) { const a = s.points[i], b = s.points[(i + 1) % s.points.length];
      if (Math.abs(a[0] - b[0]) > 1e-6 && x >= Math.min(a[0], b[0]) - 1e-6 && x <= Math.max(a[0], b[0]) + 1e-6) t = Math.max(t, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])); } return t; };
    const arches = (shape.axles || []).map(a => { let yc = a.y1; for (let u = -0.8; u <= 0.801; u += 0.2) { const t = topAt(a.x + u * Rw); if (t > -Infinity) yc = Math.min(yc, t - 0.09 - Rw * Math.sqrt(1 - u * u)); } return { x: a.x, yc }; });
    const archY = x => { let y = -Infinity; for (const a of arches) { const d = Math.abs(x - a.x); if (d < Rw) y = Math.max(y, a.yc + Math.sqrt(Rw * Rw - d * d)); } return y; };
    const cut = pts => {                                               // an outline with its flat bottom edge replaced by the arches over it
      const y0 = Math.min(...pts.map(p => p[1])), n = pts.length, k = pts.findIndex((p, i) => Math.abs(p[1] - y0) < 1e-6 && Math.abs(pts[(i + 1) % n][1] - y0) < 1e-6);
      if (k < 0) return pts;
      const a = pts[k], b = pts[(k + 1) % n], X = [a[0], b[0]], lo = Math.min(a[0], b[0]), hi = Math.max(a[0], b[0]);
      for (const w of arches) for (let i = 0; i <= 14; i++) { const x = w.x - Rw * Math.cos(Math.PI * i / 14); for (const q of i === 0 ? [x - 1e-4, x + 1e-4] : i === 14 ? [x - 1e-4, x + 1e-4] : [x]) if (q > lo + 1e-3 && q < hi - 1e-3) X.push(q); }
      X.sort((p, q) => (a[0] < b[0] ? p - q : q - p));
      const low = X.map(x => [x, Math.max(y0, archY(x))]), rest = []; for (let i = 2; i < n; i++) rest.push(pts[(k + i) % n]);
      return [...low, ...rest];
    };
    for (const [si, s0] of shape.shapes.entries()) {
      const s = SH[si], b = box[s.kind] || (box[s.kind] = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity });
      for (const p of s0.points) { b.x0 = Math.min(b.x0, p[0]); b.x1 = Math.max(b.x1, p[0]); b.y0 = Math.min(b.y0, p[1]); b.y1 = Math.max(b.y1, p[1]); }
      const hw = s.kind === 'frame' ? F : B - (s.draw || 0), geo = this._extrude(s.points, hw);
      if (!tube.has(s.kind) && !model) body.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: lin(mats[s.kind] || pt.body || '#c06030'), flatShading: true })));
    }
    const cab = shape.shapes.find(s => s.kind === 'cab');
    if (cab && !tube.has('cab') && !model) {                            // side windows: the cab outline shrunk toward its centre
      let cx = 0, cy = 0; for (const p of cab.points) { cx += p[0]; cy += p[1]; } cx /= cab.points.length; cy /= cab.points.length;
      const win = cab.points.map(p => [lerp(cx, p[0], 0.74), lerp(cy + 0.1, p[1], 0.66)]);
      body.add(new THREE.Mesh(this._extrude(win, B + 0.004), new THREE.MeshLambertMaterial({ color: lin('#1b2730'), emissive: lin('#0a1218') })));
    }
    const fb = box.frame || { x0: -2, x1: 2, y0: -0.2, y1: 0.3 }, hb = box.hood || fb, cb = box.cab || fb;
    // lamps: emissive headlight blocks + red tail lights; one spot light (the headlight beam)
    const lampM = new THREE.MeshBasicMaterial({ color: lin('#fff2c4') }), tailM = new THREE.MeshBasicMaterial({ color: lin('#ff3020') });
    const PR = model ? [] : this._rigParts(shape, { fb, hb, cb, bb: box.bed || null, B, F, r, pt, style: lk.style || 'truck', cab, bed: shape.shapes.find(s => s.kind === 'bed'), lampM, tailM, arches, Rw, cut, zi: h - tw / 2 - 0.06 }); for (const m of PR) body.add(m);
    // secondary motion parts (gl-dress.js, as 2.5D): antenna whip (not the wedge; the Goat's on the cowl, else the cab's rear corner,
    // near side), cargo = a jerry can on the Goat's roof rack (bounces up off it)
    const sec = { tx: NaN, ty: NaN }, st = lk.style || 'truck';
    const revC = new THREE.Color(0, 0, 0), goat = model ? this._modelBuild(shape, lampM, tailM, this._modelLite(), revC) : null;
    const antAt = goat && goat.attach && goat.attach.antenna;        // a model's own antenna mount (kit attach point), else the cowl
    if (st !== 'wedge') { sec.ant = model ? buildAntenna(...(antAt || [hb.x0 + 0.06, hb.y1 - 0.02, B * 0.9]), 1.15) : buildAntenna(cb.x0 + 0.14, cb.y1 - 0.02, B * 0.82, 1.15); body.add(sec.ant); }
    { const rk = model && (shape.collide || []).find(c => c.kind === 'rack'); if (rk) { const xs = rk.points.map(p => p[0]), top = Math.max(...rk.points.map(p => p[1])); sec.can = buildCan(Math.max(...xs) - 0.45, top - 0.11, -0.26); body.add(sec.can); } }
    if (goat) body.add(goat.group);
    const front = Math.max(fb.x1, hb.x1), ly = clamp(hb.y0 + 0.12, fb.y0, hb.y1);
    const G = TUNING.render.gl, spot = new THREE.SpotLight(0xfff0d0, 0, G.lampDist, G.lampAngle, 0.55, 1.2);
    spot.position.set(front, ly, 0); spot.target.position.set(front + 10, ly - 1.6, 0); body.add(spot, spot.target);
    const lfx = this._lampFxBuild(body, goat ? goat.heads : [[front, ly, B * 0.42], [front, ly, -B * 0.42]], goat ? goat.tails : []);   // headlight beams + lens glows, tail glows
    // wheels (gl-wheel.js, parametric: physics tyre radius + width): tread art wrapped around, face art on both caps; untextured
    // until the art has loaded (+ a hub bar so the rolling reads). Children of the chassis frame (posed per frame).
    // tyre art per truck (look.tyreArt: bogger | buggy | truggy | fango, '' = default), its tread + face normal maps; lug relief
    // sampled from the tread art's brightness (lugs light); rim: separate steel dish + hub (gl-wheel rimGeometry, art centre
    // on the dish when the face art has a drawn rim, i.e. not hollow)
    const AT = this.art && this.art.T, ta = lk.tyreArt && TYRE_ART.includes(lk.tyreArt) ? '_' + lk.tyreArt : '', man = this.art && this.art.man;
    const fm = man && man['wheel_face' + ta], tm = man && man['wheel_tread' + ta], G0 = TUNING.render.gl;
    const rimCol0 = lin(lk.rim || '#9aa0a8'), rl = 0.2126 * rimCol0.r + 0.7152 * rimCol0.g + 0.0722 * rimCol0.b, rimCol = rimCol0.clone().multiplyScalar(Math.min(1, G0.rimMaxLum / Math.max(1e-4, rl))), hole = fm ? fm.hole : 0.58, artRim = fm && !fm.hollow;
    const mkM = front => {
      const T2 = AT ? { tread: AT['wheel_tread' + ta], face: AT['wheel_face' + ta], tn: AT['wheel_tread' + ta + '_n'], fn: AT['wheel_face' + ta + '_n'] } : null;
      const RB = G0.tyreRubber, rub = { roughness: RB.rough, metalness: 0, spec: RB.spec, f90: RB.f90, vertexColors: true, dust: lin(G0.tyreDust.col), air: true };   // vertex colour = cavity darkening   // rubber: rough, low specular
      const M = T2 ? { tread: tyreMaterial({ map: T2.tread, normalMap: T2.tn, ...rub }), face: tyreMaterial({ map: T2.face, normalMap: T2.fn, ...rub }) }
        : { tread: tyreMaterial({ color: lin('#1d1d1f'), map: this.tex, ...rub }), face: tyreMaterial({ color: lin('#3a3a3e'), map: this.tex, ...rub }) };
      if (T2) { M.tread.normalScale.set(1.2, 1.2); M.face.normalScale.set(1.1, -1.1); }   // face uv: v up = art up (y flip in the art = −y)
      const RF = G0.rimFinish[lk.rimFinish] || G0.rimFinish.paint;   // metal / paint finish (look.rimFinish), reflections: _applyEnv
      M.rim = tyreMaterial({ air: false, color: artRim && !lk.rimTint ? 0xffffff : rimCol, map: artRim && T2 ? T2.face : null, vertexColors: true, side: THREE.DoubleSide, roughness: artRim && !lk.rimTint ? 0.6 : RF.rough, metalness: artRim && !lk.rimTint ? 0.2 : RF.metal, ...(RF.spec != null ? { spec: RF.spec } : {}) });   // look.rimTint: the art rim x look.rim + its finish
      M.front = front; return M;
    };
    const tyreMats = [mkM(true), mkM(true), mkM(false), mkM(false)];   // per wheel (own aired-down uniforms), same programs
    this._tyreMats = tyreMats; this._envOn = null;                     // rims pick up the atmosphere env map on the next draw
    const steelM = new THREE.MeshLambertMaterial({ color: lin(pt.frame || '#2a2d33') });
    const tyreP = { radius: r, width: tw, seg: G0.wheelSeg, artHole: hole, rib: G0.tyreRib * r, dust: G0.tyreDust, style: G0.rimStyle[lk.rimFinish] || G0.rimStyle.steel, beadlock: !!lk.beadlock, bulge: G0.bulge, crown: G0.crown, crownDrop: G0.crownDrop, shoulderN: G0.shoulderN, splitDeg: G0.splitDeg, ao: G0.tyreAO, bead: G0.tyreBead * tw, sideSeg: G0.sideSeg, hole: Math.max(hole, G0.rimFrac), inset: G0.rimInset, lugDepth: G0.lugDepth * r,
      treadAspect: (tm && tm.aspect) || 4, treadReps: (tm && tm.reps) || 0, treadU0: (tm && tm.u0) || 0, lugSample: AT ? this._lugSampler(AT['wheel_tread' + ta]) : null,
      faceSample: AT ? this._faceSampler(AT['wheel_face' + ta], hole) : null, faceRelief: G0.faceRelief * r };
    const wheels = [], knuckleG = new THREE.CylinderGeometry(r * 0.3, r * 0.3, 0.12, 12, 1).rotateX(Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      // w (hub, steer) -> sq (tyre squash along the contact normal: rotate, scale, rotate back) -> un -> spin (rolling) -> meshes
      const w = new THREE.Group(), sq = new THREE.Group(), un = new THREE.Group(), spin = new THREE.Group(); w.add(sq); sq.add(un); un.add(spin);
      spin.add(makeTyre(tyreP, tyreMats[i]));
      const kn = new THREE.Mesh(knuckleG, steelM); w.add(kn);              // hub knuckle: inboard of the tyre, steers, no spin
      Object.assign(w.userData, { spin, sq, un, kn, pen: 0, air: [tyreMats[i].tread.userData.tyre, tyreMats[i].face.userData.tyre], airB: [r * tyreP.hole, tw / 2 + (G0.bulge || 0)] }); root.add(w); wheels.push(w);
    }
    // suspension, posed from the physics each frame: per axle a solid axle tube (inboard hub -> hub) + diff, per wheel a link
    // (frame pivot -> axle) and a coil-over (shock mount -> axle: coil spring around a damper)
    // The pieces are the kit's (gl-rigkit suspTube / suspDiff / suspCoil); a kit model's `susp` sizes them for its rig (bigger
    // axles + a real diff housing with a pinion, fatter coil-overs, lighter steel that reads under a lifted body).
    const SP = (goat && goat.susp) || {}, unitY = suspTube(), axles = [], links = [], shocks = [], coils = [];
    const suspM = SP.color ? new THREE.MeshLambertMaterial({ color: lin(SP.color) }) : steelM;
    for (let a = 0; a < 2; a++) {
      const tube = new THREE.Mesh(unitY, suspM), diff = new THREE.Mesh(suspDiff(SP.diffR || Math.min(0.2, r * 0.36), SP.pinion || 0), suspM);
      if (SP.pinion && a === 0) diff.rotation.y = Math.PI;             // the front diff's pinion points back at the transfer case
      root.add(tube, diff); axles.push({ tube, diff });
    }
    const coilM = new THREE.MeshLambertMaterial({ color: lin((lk.coil && lk.coil.spring) || '#f0c020') }), damperM = new THREE.MeshLambertMaterial({ color: lin('#2b2b2e') });
    const coilG = SP.coilR ? suspCoil(SP.coilR, SP.wire, SP.turns, this._modelLite() ? 84 : SP.turns * 14, this._modelLite() ? 4 : 5) : suspCoil();
    for (let i = 0; i < 4; i++) {
      const l = new THREE.Mesh(unitY, suspM), s = new THREE.Mesh(unitY, damperM), c = new THREE.Mesh(coilG, coilM);
      root.add(l, s, c); links.push(l); shocks.push(s); coils.push(c);
    }
    const shafts = goat && goat.drive ? [0, 1].map(() => { const m = new THREE.Mesh(unitY, SP.color ? suspM : damperM); root.add(m); return m; }) : null;   // a kit model's driveshafts: transfer case -> each diff
    // exhaust outlet (chassis frame): behind the cab above the roof, or a tail pipe just BEHIND the body (inside it the body hides the smoke)
    let stack = { x: cb.x0 - 0.09, y: cb.y1 + 0.3, z: B * 0.5, twin: true };   // = the Bogger's drawn stacks, one each side (z and -z): both smoke
    if (lk.style && lk.style !== 'truck' && lk.style !== 'bogger') stack = { x: fb.x0 - 0.05, y: lk.style === 'buggy' ? fb.y1 - 0.05 : fb.y0 + (lk.style === 'truggy' ? 0.2 : 0.08), z: lk.style === 'buggy' ? 0 : B * 0.6 };
    if (goat && goat.smoke) stack = { ...goat.smoke };                 // a kit model's own pipe end(s) (twin: both sides)
    const hood = { x: lerp(hb.x0, hb.x1, 0.6), y: hb.y1 + 0.05, z: 0 };     // overheat steam
    root.traverse(o => { if (o.isMesh && o.name !== 'lampfx') { o.castShadow = o.name !== 'rig-glass'; o.receiveShadow = true; } });
    this.scene.add(root);
    if (!this.truckBlob) { this.truckBlob = this._blob(22, 10, TUNING.render.gl.blobTruck, this.scene); }
    if (!this.tyreBlobs) this.tyreBlobs = [0, 1, 2, 3].map(() => this._blob(8, 6, TUNING.render.gl.blobTyre, this.scene));
    if (goat && goat.lift) { hood.y += goat.lift; spot.position.y += goat.lift; spot.target.position.y += goat.lift; }   // a lifted art body: steam + beam from where it is drawn
    this._sec = null; this.truck = { root, body, wheels, sec, shocks, coils, links, axles, spot, lampM, r, tw, B, stack, hood, front, box: (() => { let x0 = 9, x1 = -9, y0 = 9, y1 = -9; for (const s of shape.shapes) for (const [x, y] of s.points) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return { x0, x1, y0, y1 }; })(), skin: x => Math.min(topAt(x - 0.08), topAt(x + 0.08)) };   // skin: top of the panels over x (-Infinity: open)
    this.truck.lfx = lfx; this.truck.tailM = tailM; this.truck.revC = revC; this.truck.revK = 0; this.truck.tailBase = tailM.color.clone();
    if (goat) { this.truck.model = { v: { [goat.lite]: goat }, cur: goat, shape, lampM, tailM, revC }; this.truck.shockZ = goat.shockZ ?? B - 0.07; this.truck.shockTops = goat.shocks || null; this.truck.shafts = shafts; this.truck.drive = goat.drive || null; this.truck.susp = goat.susp || null; }   // coil tops inside the wells (not through the flares); a model's own coil-over tops (cage / frame brackets)
    this.truck.hull = this._hullPts(this.truck);                       // fall clearance hull (built once per rig, with the rig)
    // wet look (gl-scene wetPatch): every lit part darkens + glosses under the chassis-frame water line; tyres whole (front / rear axle)
    { const K = this.truck; K.wet = wetUniforms(); K.wetT = [wetUniforms(), wetUniforms()];
      for (let a = 0; a < 4; a++) for (const m of [tyreMats[a].tread, tyreMats[a].face, tyreMats[a].rim]) wetPatch(m, K.wetT[a < 2 ? 0 : 1], true);
      root.traverse(o => { if (o.isMesh && o.material) for (const m of [].concat(o.material)) if (!m.isMeshBasicMaterial && !m.userData.wet) wetPatch(m, K.wet); }); }
    RC.set(key, { truck: this.truck, mats: tyreMats });
  }
  /** Start screen: build every rig once (geometry, tyre lug sampling, materials + env map, GPU programs + texture uploads into a
   *  64² target), then put the current one back. One rig per call: the caller spreads the list over frames. Returns ms. */
  prewarmRig(shape) {
    if (!this.gl || !this.art) return 0;
    const t0 = performance.now(), cur = this.shape, SR = !!this.showroom;
    this.setVehicle(shape); this._applyEnv(SR ? 'showroom' : this.atmoName);
    const K = this.truck, cam = new THREE.OrthographicCamera(-4, 4, 3, -3, -50, 50); cam.position.set(K.root.position.x, K.root.position.y, 20); cam.updateMatrixWorld(true);
    const gl = this.gl, rt = this._pwRT || (this._pwRT = new THREE.WebGLRenderTarget(64, 64)), prev = gl.getRenderTarget();
    gl.compile(this.scene, cam); gl.setRenderTarget(rt); gl.clear(); gl.render(this.scene, cam); gl.setRenderTarget(prev);
    if (cur) this.setVehicle(cur);
    const ms = performance.now() - t0; if (this.stutter) this.stutter.note(`rig prewarm ${Math.round(ms)} ms`);
    return ms;
  }
  /** Lug height sampler from the tread art (DOM: canvas readback, once per truck): brightness, 5th..95th percentile -> 0..1,
   *  u wraps (around), v clamps (across). Null if the pixels can't be read. */
  _lugSampler(tex) {
    try {
      const img = tex && tex.image; if (!img || typeof document === 'undefined') return null;
      const W = 128, H = 64, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0, W, H);
      const d = cx.getImageData(0, 0, W, H).data, L = new Float32Array(W * H);
      for (let i = 0; i < W * H; i++) L[i] = 0.2126 * d[4 * i] + 0.7152 * d[4 * i + 1] + 0.0722 * d[4 * i + 2];
      const q = Float32Array.from(L).sort(), lo = q[Math.floor(q.length * 0.05)], hi = q[Math.floor(q.length * 0.95)];
      for (let i = 0; i < L.length; i++) L[i] = clamp((L[i] - lo) / Math.max(1, hi - lo), 0, 1);
      return (u, v) => { const x = ((Math.floor((u % 1) * W) % W) + W) % W, y = clamp(Math.floor((1 - v) * H), 0, H - 1); return L[y * W + x]; };
    } catch (e) { return null; }
  }
  /** Sidewall relief sampler from the face art (DOM: canvas readback, once per truck): 256² luminance, high-passed (box blur ~1/24),
   *  5th..95th percentile over the sidewall ring [hole .. 0.985] -> 0..1 (1 = raised), bilinear, uv = the art's planar uv. */
  _faceSampler(tex, hole) {
    try {
      const img = tex && tex.image; if (!img || typeof document === 'undefined') return null;
      const N = 256, cv = document.createElement('canvas'); cv.width = N; cv.height = N;
      const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0, N, N);
      const d = cx.getImageData(0, 0, N, N).data, L = new Float32Array(N * N), B = new Float32Array(N * N), rad = Math.round(N / 24);
      for (let i = 0; i < N * N; i++) L[i] = (0.2126 * d[4 * i] + 0.7152 * d[4 * i + 1] + 0.0722 * d[4 * i + 2]) / 255;
      const tmp = new Float32Array(N * N);   // separable box blur
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let a = 0; for (let k = -rad; k <= rad; k++) a += L[y * N + clamp(x + k, 0, N - 1)]; tmp[y * N + x] = a / (2 * rad + 1); }
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let a = 0; for (let k = -rad; k <= rad; k++) a += tmp[clamp(y + k, 0, N - 1) * N + x]; B[y * N + x] = a / (2 * rad + 1); }
      const ring = [], Hh = new Float32Array(N * N);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x; Hh[i] = L[i] - B[i]; const r = Math.hypot(x + 0.5 - N / 2, y + 0.5 - N / 2) / (N / 2); if (r > hole && r < 0.985) ring.push(Hh[i]); }
      ring.sort((a, b) => a - b); const lo = ring[Math.floor(ring.length * 0.05)], hi = ring[Math.floor(ring.length * 0.95)];
      for (let i = 0; i < Hh.length; i++) Hh[i] = clamp((Hh[i] - lo) / Math.max(1e-4, hi - lo), 0, 1);
      return (u, v) => {   // texture v up (flipY): row = (1 - v) N
        const fx = clamp(u * N - 0.5, 0, N - 1.001), fy = clamp((1 - v) * N - 0.5, 0, N - 1.001), x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0, i = y0 * N + x0;
        return (Hh[i] * (1 - tx) + Hh[i + 1] * tx) * (1 - ty) + (Hh[i + N] * (1 - tx) + Hh[i + N + 1] * tx) * ty;
      };
    } catch (e) { return null; }
  }
  /** Swap the placeholder body (one group: panels, windows, lamps) for a model, e.g. a GLB scene. Model space = the chassis
   *  frame (x forward, y up, z = truck right, metres, origin = the physics chassis origin). The headlight spot stays. */
  swapBody(obj) {
    const K = this.truck; if (!K) return;
    for (const c of [...K.body.children]) if (c !== K.spot && c !== K.spot.target) K.body.remove(c);
    K.body.add(obj);
  }
  /** Headlight beams + lens glows, tail glows (TUNING.render.gl.lampFx), children of the body. Per head lens: a beam fan in the
   *  body's x-y plane (light in the air ahead; depth-tested: ground, body and near tyre cut it) + halo / core glows; per tail lens
   *  red glows. Glows are camera-facing quads AT the lens, depth-tested, scaled by how far the lens faces the camera (this view
   *  looks from behind-right: the heads show only at hard right yaw, the tails while the tail face is seen): never through the
   *  body. Additive, no depth write. None headless. */
  _lampFxBuild(body, heads, tails = []) {
    if (this.headless || !heads || !heads.length) return null;
    const T = this._lampTex || (this._lampTex = (() => {
      const f = fanSprite(), g = glowSprite(255, 236, 200, 2.4), r = glowSprite(255, 44, 30, 2.2); if (!f || !g || !r) return null;
      const t = c => { const x = new THREE.CanvasTexture(c); x.colorSpace = THREE.SRGBColorSpace; return x; };
      return { fan: t(f.img), glow: t(g), red: t(r) };
    })());
    if (!T) return null;
    const L = TUNING.render.gl.lampFx, mat = map => new THREE.MeshBasicMaterial({ map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0 });
    const beamG = new THREE.PlaneGeometry(L.len, 2 * L.len * Math.tan(L.spread)).translate(L.len / 2, 0, 0), quad = new THREE.PlaneGeometry(1, 1), zMax = Math.max(...heads.map(h => h[2]));
    const add = m => { m.visible = false; m.castShadow = m.receiveShadow = false; m.name = 'lampfx'; body.add(m); return m; };
    const lamps = heads.map(h => {
      const beam = add(new THREE.Mesh(beamG, mat(T.fan))); beam.position.set(h[0] + 0.01, h[1], h[2]); beam.rotation.z = L.aim; beam.renderOrder = 3;
      const halo = add(new THREE.Mesh(quad, mat(T.glow))), core = add(new THREE.Mesh(quad, mat(T.glow))); halo.renderOrder = core.renderOrder = 4;
      return { p: new THREE.Vector3(...h), n: new THREE.Vector3(1, 0, 0), head: true, near: h[2] >= zMax - 1e-6, beam, halo, core };
    });
    for (const h of tails) {
      const halo = add(new THREE.Mesh(quad, mat(T.red))), core = add(new THREE.Mesh(quad, mat(T.red))); halo.renderOrder = core.renderOrder = 4;
      lamps.push({ p: new THREE.Vector3(...h), n: new THREE.Vector3(-1, 0, 0), head: false, halo, core });
    }
    return { lamps, body, q: new THREE.Quaternion(), qi: new THREE.Quaternion(), o: new THREE.Vector3(), w: new THREE.Vector3(), c: new THREE.Vector3(-C30, S30, 1).normalize() };
  }
  /** Per frame: lamp level k (lampLevel, smoothed: stall dim, crank dip) x atmosphere factor n (+ brake for the tails) -> beam /
   *  glow opacity; glows x the lens facing (smoothstep of lens normal . toward-camera over L.face). */
  _lampFx(F, k, n, brake = 0) {
    if (!F) return;
    const L = TUNING.render.gl.lampFx, I = k * n;
    F.body.updateMatrixWorld(); F.body.getWorldQuaternion(F.q); F.qi.copy(F.q).invert();
    for (const l of F.lamps) {
      if (l.beam) { l.beam.visible = I > 0.004; l.beam.material.opacity = I * L.beam[l.near ? 0 : 1]; }
      const d = F.w.copy(l.n).applyQuaternion(F.q).dot(F.c), x = Math.max(0, Math.min(1, (d - L.face[0]) / (L.face[1] - L.face[0]))), face = x * x * (3 - 2 * x);
      const lit = l.head ? Math.max(I, k * L.dayCore) : I * (L.tail[0] + L.tail[1] * brake), G = l.head ? [L.halo, L.core] : [L.tailHalo, L.tailCore];
      F.o.copy(l.n).multiplyScalar(L.off);                             // just in front of the lens (along its normal), body-local
      for (const [m, [sz, a]] of [[l.halo, G[0]], [l.core, G[1]]]) {
        const v = a * lit * face * (l.head && !l.near ? L.far : 1);
        m.visible = v > 0.004; m.material.opacity = v; m.scale.set(sz, sz, 1);
        m.position.copy(l.p).add(F.o); m.quaternion.copy(F.qi);       // camera-facing (world identity)
      }
    }
  }
  /** Generator: the slow CPU part of a rig build, a slice per step (the loading-screen warm-up drains it between frames): the
   *  code-built Goat's atlas paint + part geometry for the current tier (cached in gl-goat.js; setVehicle / prewarmRig then only
   *  merge + upload). both: the other tier's build too (an AUTO tier switch mid-run then only re-merges). Nothing for placeholders. */
  *rigSteps(shape, both = false) {
    const MD = shape && shape.look && rigModel(shape.look.model); if (!MD) return;
    const pt = shape.paint || {}, paint = pt.body || MD.paint, cur = this._modelLite();
    for (const lite of both ? [cur, !cur] : [cur]) {
      const tex = this.headless ? null : yield* MD.textureSteps(lite ? 512 : 1024, paint, shape);
      yield* MD.steps(shape, { lite, tex, paint });
    }
  }
  /** Low tier draws the cut-down Goat body. */
  _modelLite() { return !!(this.q && this.q.T && !this.q.T.detail); }
  /** Build the code-built Goat body (gl-goat.js): full or cut-down (lite), its canvas atlas (none headless). */
  _modelBuild(shape, lampM, tailM, lite, revC) {
    const MD = rigModel(shape.look.model), pt = shape.paint || {}, paint = pt.body || MD.paint, tex = this.headless ? null : MD.textures(lite ? 512 : 1024, paint, shape);
    return MD.build(shape, { lite, tex, lampM, tailM, revC, glassDirt: TUNING.render.gl.goatGlass.dirt, paint });
  }
  /** Tier switch: swap the Goat body for its full / cut-down build (built once each, on first need). */
  _modelQ() {
    const K = this.truck, G = K && K.model, lite = this._modelLite(); if (!G || G.cur.lite === lite) return;
    const g = G.v[lite] || (G.v[lite] = this._modelBuild(G.shape, G.lampM, G.tailM, lite, G.revC));
    K.body.remove(G.cur.group); K.body.add(g.group); G.cur = g;
    for (const m of g.group.children) { m.castShadow = m.name !== 'rig-glass'; m.receiveShadow = true; if (K.wet && !m.material.userData.wet) wetPatch(m.material, K.wet); }
    K.hull = this._hullPts(K); this._envOn = null;
  }
  /** Placeholder details on top of the physics outlines (the 3D models will replace the whole body group, swapBody): per style glass, flares,
   *  bumpers, lights, cage / rear end. Everything stays within a few cm of the physics boxes. One merged mesh per colour (few draw calls).
   *  Chassis frame: x forward, y up, z right; B = half body width (tyre outer face), r = tyre radius, wheels at x = +-wheelbase / 2. */
  _rigParts(shape, { fb, hb, cb, bb, B, F, r, pt, style, cab, bed, lampM, tailM, arches, Rw, cut, zi }) {
    const L = new Map(), wb = (shape.wheelbase || 2.6) / 2, trim = pt.trim || '#2a2b2f', dark = '#17181b', glass = '#1b2730', steel = '#8d939b', body = pt.body || '#c06030';
    const put = (c, g) => { const a = g.index ? g.toNonIndexed() : g; (L.get(c) || L.set(c, []).get(c)).push(a.attributes.position.array, a.attributes.normal.array); };
    const box = (c, x0, x1, y0, y1, z0, z1, both = true) => { for (const s of both && z0 > -z1 + 1e-6 ? [1, -1] : [1]) put(c, new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, s * (z0 + z1) / 2)); };
    const prism = (c, pts, z0, z1) => put(c, this._extrude(pts, (z1 - z0) / 2).translate(0, 0, (z0 + z1) / 2));
    const tube = (c, a, b, rad = 0.03) => { const A = new THREE.Vector3(...a), D = new THREE.Vector3(...b).sub(A), n = D.length(); if (n < 1e-3) return;
      put(c, new THREE.CylinderGeometry(rad, rad, n, 6, 1).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), D.normalize())).translate(A.x + D.x * n / 2, A.y + D.y * n / 2, A.z + D.z * n / 2)); };
    const disc = (c, x, y, z, rad, w = 0.05) => put(c, new THREE.CylinderGeometry(rad, rad, w, 14, 1).rotateZ(Math.PI / 2).translate(x, y, z));   // faces fore / aft
    const cage = (c, pts, hw, rad) => { for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; for (const s of [-1, 1]) tube(c, [p[0], p[1], s * hw], [q[0], q[1], s * hw], rad); tube(c, [p[0], p[1], -hw], [p[0], p[1], hw], rad); } };
    // a pane laid just outside the edge p -> q of a (counter-clockwise) side outline, from share a to b of it
    const pane = (c, p, q, a, b, hw) => { const dx = q[0] - p[0], dy = q[1] - p[1], n = Math.hypot(dx, dy), nx = dy / n * 0.012, ny = -dx / n * 0.012, at = u => [p[0] + dx * u, p[1] + dy * u], P = at(a), Q = at(b);
      prism(c, [[P[0] - nx, P[1] - ny], [Q[0] - nx, Q[1] - ny], [Q[0] + nx, Q[1] + ny], [P[0] + nx, P[1] + ny]], -hw, hw); };
    const noseY = hb.y1 - 0.02, hx = hb.x1, rx = bb ? bb.x0 : fb.x0, tailTop = bb ? bb.y1 : cb.y0;
    // (no arch wells / flare bands: the body is the physics chassis, inboard of the tyres: nothing to cut, nothing past B)
    // front + rear bumper
    const by = fb.y0 + 0.08, bt = by + (style === 'bogger' ? 0.24 : 0.17);
    const bc = style === 'wedge' || style === 'truggy' ? dark : trim;
    if (style !== 'buggy') { box(bc, fb.x1 - 0.14, fb.x1 + 0.04, by, bt, -B * 0.92, B * 0.92, false); box(bc, fb.x0 - 0.04, fb.x0 + 0.12, by, bt, -B * 0.92, B * 0.92, false); }
    // glass: windscreen on the cab's front edge, rear window on its back edge
    if (cab && !((shape.look || {}).tube || []).includes('cab')) {
      const P = cab.points, n = P.length; let wi = -1, ri = -1;
      for (let i = 0; i < n; i++) { const a = P[i], b = P[(i + 1) % n], rise = b[1] - a[1]; if (rise > 0.2 && b[0] < a[0] - 0.1) wi = i; if (rise < -0.2 && b[0] <= a[0] - 0.05 + 0.3 && a[0] < (cb.x0 + cb.x1) / 2) ri = ri < 0 ? i : ri; }
      if (wi >= 0) pane(glass, P[wi], P[(wi + 1) % n], 0.1, 0.92, B * 0.86);
      if (ri >= 0) pane(glass, P[ri], P[(ri + 1) % n], 0.08, 0.5, B * 0.78);
    }
    const lamp = (kind, x, y, z, a, b) => { for (const s of [-1, 1]) kind === 'round' ? (disc(dark, x - 0.02, y, s * z, a * 1.2, 0.06), disc('lamp', x + 0.012, y, s * z, a, 0.04)) : box('lamp', x - 0.03, x + 0.03, y - b, y + b, s * z - a, s * z + a, false); };
    const tail = (x, y, z, a, b) => { for (const s of [-1, 1]) box('tail', x - 0.02, x + 0.03, y - b, y + b, s * z - a, s * z + a, false); };
    if (style === 'jeep') {
      box(dark, hx - 0.03, hx + 0.01, hb.y0 + 0.03, noseY - 0.03, -B * 0.42, B * 0.42, false); for (let i = -3; i <= 3; i++) box(body, hx - 0.02, hx + 0.02, hb.y0 + 0.025, noseY - 0.024, i * B * 0.12 - 0.02, i * B * 0.12 + 0.02, false);
      lamp('round', hx, hb.y0 + 0.17, B * 0.62, 0.09); tail(rx, tailTop - 0.12, B * 0.84, 0.06, 0.09);
      disc('#1a1a1c', rx - 0.06, hb.y0 + 0.28, 0, r * 0.72, 0.16); disc(steel, rx - 0.15, hb.y0 + 0.28, 0, r * 0.34, 0.03);           // spare on the tailgate
      const ry = cb.y1 + 0.09, a = cb.x0 + 0.1, b = cb.x1 - 0.45; for (const s of [-1, 1]) { tube(dark, [a, ry, s * B * 0.78], [b, ry, s * B * 0.78], 0.02); for (const x of [a, b]) tube(dark, [x, cb.y1, s * B * 0.78], [x, ry, s * B * 0.78], 0.016); }
      for (let i = 0; i <= 4; i++) { const x = lerp(a, b, i / 4); tube(dark, [x, ry, -B * 0.78], [x, ry, B * 0.78], 0.016); }                  // roof rack
    } else if (style === 'bogger') {
      box(dark, hx - 0.03, hx + 0.012, hb.y0 + 0.05, noseY - 0.04, -B * 0.5, B * 0.5, false); for (let i = 0; i < 3; i++) box(steel, hx - 0.02, hx + 0.02, hb.y0 + 0.09 + i * 0.1, hb.y0 + 0.12 + i * 0.1, -B * 0.485, B * 0.485, false);
      lamp('box', hx, hb.y0 + 0.2, B * 0.72, 0.11, 0.08); tail(rx, tailTop - 0.14, B * 0.86, 0.06, 0.11);
      for (const s of [-1, 1]) { const x = cb.x0 - 0.09; tube(steel, [x, fb.y1 + 0.03, s * B * 0.5], [x, cb.y1 + 0.3, s * B * 0.5], 0.055); }                  // twin stacks behind the cab
      box(dark, cb.x1 - 0.62, cb.x1 - 0.48, cb.y1, cb.y1 + 0.13, -B * 0.7, B * 0.7, false); for (let i = 0; i < 4; i++) disc('lamp', cb.x1 - 0.47, cb.y1 + 0.065, (i - 1.5) * B * 0.36, 0.05, 0.03);
      if (bb) { box(dark, bb.x0 + 0.08, bb.x1 - 0.2, bb.y1 - 0.02, bb.y1 + 0.006, -B * 0.86, B * 0.86, false); for (const s of [-1, 1]) { tube(trim, [bb.x0 + 0.06, bb.y1 + 0.1, s * B * 0.95], [bb.x1 - 0.2, bb.y1 + 0.1, s * B * 0.95], 0.03); for (const x of [bb.x0 + 0.1, (bb.x0 + bb.x1) / 2, bb.x1 - 0.24]) tube(trim, [x, bb.y1 - 0.02, s * B * 0.95], [x, bb.y1 + 0.1, s * B * 0.95], 0.022); } }   // open bed + rails
    } else if (style === 'buggy') {
      const C = cab ? cab.points : [], cg = '#c9ced6', H = B - 0.05; if (C.length) cage(cg, C, H, 0.032);
      const top = C.reduce((m, p) => (p[1] > m[1] + 1e-6 || (Math.abs(p[1] - m[1]) < 1e-6 && p[0] < m[0]) ? p : m), [0, -9]);
      for (const s of [-1, 1]) { tube(cg, [top[0], top[1], s * H], [fb.x0 + 0.08, fb.y1 + 0.12, s * H * 0.8], 0.032); tube(cg, [fb.x0 + 0.08, fb.y1 + 0.12, s * H * 0.8], [fb.x0 + 0.08, fb.y0 + 0.3, s * H * 0.8], 0.032); }   // rear stays
      tube(cg, [fb.x0 + 0.08, fb.y1 + 0.12, -H * 0.8], [fb.x0 + 0.08, fb.y1 + 0.12, H * 0.8], 0.032);
      box(body, cb.x0 + 0.1, cb.x1 - 0.02, cb.y0 + 0.01, cb.y0 + 0.19, H - 0.02, H + 0.045);                                                   // door panels
      for (const s of [-1, 1]) { box(dark, -0.62, -0.1, cb.y0, cb.y0 + 0.14, s * H * 0.45 - 0.2, s * H * 0.45 + 0.2, false); box(dark, -0.74, -0.6, cb.y0, cb.y0 + 0.62, s * H * 0.45 - 0.2, s * H * 0.45 + 0.2, false); }   // seats
      box('#4b5058', fb.x0 + 0.2, cb.x0 - 0.02, fb.y1, fb.y1 + 0.3, -B * 0.34, B * 0.34, false); box(steel, fb.x0 + 0.3, cb.x0 - 0.12, fb.y1 + 0.3, fb.y1 + 0.36, -B * 0.22, B * 0.22, false);   // rear engine
      for (const s of [-1, 1]) tube(cg, [fb.x1 - 0.15, fb.y0 + 0.1, s * B * 0.45], [fb.x1 + 0.03, fb.y0 + 0.36, s * B * 0.45], 0.03); tube(cg, [fb.x1 + 0.03, fb.y0 + 0.36, -B * 0.5], [fb.x1 + 0.03, fb.y0 + 0.36, B * 0.5], 0.03);
      lamp('round', hx - 0.02, hb.y0 + 0.16, B * 0.42, 0.08); box(dark, top[0] + 1.06, top[0] + 1.16, top[1] + 0.02, top[1] + 0.1, -H * 0.8, H * 0.8, false); box('lamp', top[0] + 1.15, top[0] + 1.18, top[1] + 0.03, top[1] + 0.09, -H * 0.76, H * 0.76, false);
      tail(fb.x0 + 0.06, fb.y1 + 0.1, H * 0.62, 0.07, 0.035);
    } else if (style === 'truggy') {
      const acc = pt.accent || dark, cg = '#d7dbe0', H = B * 0.8;
      box(acc, hx - 0.02, hx + 0.014, hb.y0 + 0.02, hb.y0 + 0.13, -B * 0.5, B * 0.5, false); lamp('box', hx, hb.y0 + 0.17, B * 0.66, 0.16, 0.035);
      prism(acc, [[hb.x0 + 0.3, hb.y1 - 0.015], [hx - 0.42, hb.y1 - 0.055], [hx - 0.42, hb.y1 - 0.03], [hb.x0 + 0.3, hb.y1 + 0.05]], -B * 0.3, B * 0.3);   // hood scoop
      if (bb && bed) {                                                            // rear end: floor, half sides, tailgate, cage, spare, fuel cell
        box(dark, bb.x0 + 0.06, bb.x1 - 0.01, bb.y0 + 0.01, bb.y0 + 0.06, -zi, zi, false); const side = cut([[bb.x0, bb.y0], [bb.x1, bb.y0], [bb.x1, bb.y0 + 0.36], [bb.x0, bb.y0 + 0.36]]); prism(pt.bed || body, side, B - 0.05, B); prism(pt.bed || body, side, -B, -B + 0.05); box(pt.bed || body, bb.x0, bb.x0 + 0.05, bb.y0 + 0.004, bb.y0 + 0.33, -B + 0.05, B - 0.05, false);
        const ch = B - 0.07, T = bed.points.filter(p => p[1] > bb.y0 + 0.2).sort((p, q) => p[0] - q[0]), e0 = [T[0][0] + 0.04, T[0][1]], e1 = [T[T.length - 1][0] - 0.04, T[T.length - 1][1]], lo = bb.y0 + 0.34;   // cage stands on the bed sides, clear of the tyres
        for (const s of [-1, 1]) { tube(cg, [...e0, s * ch], [...e1, s * ch], 0.034); tube(cg, [e0[0], lo, s * ch], [...e0, s * ch], 0.034); tube(cg, [e1[0], lo, s * ch], [...e1, s * ch], 0.034); tube(cg, [e0[0], lo, s * ch], [...e1, s * ch], 0.026); }
        for (const e of [e0, e1]) tube(cg, [...e, -ch], [...e, ch], 0.034);
        put('#1a1a1c', new THREE.CylinderGeometry(r * 0.74, r * 0.74, 0.22, 16, 1).rotateZ(0.5).translate(lerp(bb.x0, bb.x1, 0.42), bb.y0 + 0.42, 0)); put(steel, new THREE.CylinderGeometry(r * 0.34, r * 0.34, 0.25, 12, 1).rotateZ(0.5).translate(lerp(bb.x0, bb.x1, 0.42), bb.y0 + 0.42, 0));
        box(steel, bb.x1 - 0.3, bb.x1 - 0.06, bb.y0 + 0.05, bb.y0 + 0.32, -B * 0.4, B * 0.4, false);
      }
      box(dark, cb.x1 - 0.62, cb.x1 - 0.52, cb.y1, cb.y1 + 0.08, -B * 0.62, B * 0.62, false); box('lamp', cb.x1 - 0.53, cb.x1 - 0.505, cb.y1 + 0.015, cb.y1 + 0.068, -B * 0.58, B * 0.58, false);
      tail(rx - 0.005, fb.y1 + 0.22, B * 0.8, 0.1, 0.05);
    } else if (style === 'wedge') {
      const acc = pt.accent || '#e6e6ec', sy = cb.y1 - 0.06, tx = fb.x0;
      lamp('box', hx - 0.02, hb.y0 + 0.05, B * 0.64, 0.22, 0.026); box('tail', tx - 0.02, tx + 0.03, (bb ? bb.y0 : fb.y1) + 0.06, (bb ? bb.y0 : fb.y1) + 0.11, -B * 0.84, B * 0.84, false);
      box(dark, fb.x1 - 0.2, fb.x1 + 0.05, fb.y0, fb.y0 + 0.035, -B * 0.96, B * 0.96, false);                                                      // splitter
      for (const s of [-1, 1]) { box(body, tx + 0.16, tx + 0.36, (bb ? bb.y1 : fb.y1) - 0.1, sy, s * B * 0.74 - 0.02, s * B * 0.74 + 0.02, false); box(dark, -0.78, -0.36, cb.y0 + 0.02, cb.y0 + 0.11, Math.min(s * (B - 0.024), s * (B + 0.002)), Math.max(s * (B - 0.024), s * (B + 0.002)), false); }   // wing posts, side intakes
      prism(body, [[tx + 0.04, sy], [tx + 0.44, sy - 0.05], [tx + 0.44, sy - 0.015], [tx + 0.04, sy + 0.035]], -B * 0.96, B * 0.96);                // rear wing
      if (bb) for (let i = 0; i < 4; i++) { const x = bb.x1 - 0.12 - i * 0.15, y = bb.y1 - 0.004 - i * 0.012; box(dark, x - 0.1, x, y, y + 0.02, -B * 0.5, B * 0.5, false); }   // engine louvres
      prism(acc, [[cb.x1 + 0.1, hb.y1 - 0.02], [hx - 0.1, hb.y0 + 0.125], [hx - 0.1, hb.y0 + 0.137], [cb.x1 + 0.1, hb.y1 - 0.008]], -0.1, 0.1);     // nose stripe
    }
    const out = [];
    for (const [c, A] of L) {
      let n = 0; for (let i = 0; i < A.length; i += 2) n += A[i].length;
      const p = new Float32Array(n), q = new Float32Array(n); let o = 0; for (let i = 0; i < A.length; i += 2) { p.set(A[i], o); q.set(A[i + 1], o); o += A[i].length; }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(q, 3));
      out.push(new THREE.Mesh(g, c === 'lamp' ? lampM : c === 'tail' ? tailM : new THREE.MeshLambertMaterial({ color: lin(c), emissive: c === glass ? lin('#0a1218') : 0x000000 })));
    }
    return out;
  }
  _extrude(pts, hw) {
    const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
    const g = new THREE.ExtrudeGeometry(s, { depth: 2 * hw, bevelEnabled: false, curveSegments: 1 });
    g.translate(0, 0, -hw);
    return g;
  }

  /** Pose the truck from getState (physics pose, no render gain): chassis frame = (x, y + rollDy, z) · yaw · edge roll · body
   *  basis on the physics chassis plane (render-math bodyBasis / bodyPoint); sprung body + body roll; wheels at the hubs
   *  (suspension) with steer + spin; shocks mount->hub. */
  _poseTruck(v) {
    const K = this.truck, root = K.root;
    root.position.set(v.x, v.y + (v.rollDy || 0), v.z || 0);
    const B = bodyBasis(v, this._bb || (this._bb = new Array(9))), M = this._bm || (this._bm = new THREE.Matrix4());
    M.set(B[0], B[3], B[6], 0, B[1], B[4], B[7], 0, B[2], B[5], B[8], 0, 0, 0, 0, 1);
    const q = this._bq || (this._bq = new THREE.Quaternion());
    root.rotation.set(v.roll || 0, -(v.yaw || 0), 0, 'YXZ');
    root.quaternion.multiply(q.setFromRotationMatrix(M));
    K.body.rotation.set(clamp((v.bodyRoll || 0) + (this._twist || 0), -0.45, 0.45), 0, this._lurch || 0);   // + engine-start twist, stall lurch (fx body, render only)
    root.updateMatrixWorld(true);
    const inv = this._inv || (this._inv = new THREE.Matrix4()), H = this._H || (this._H = new THREE.Vector3());
    inv.copy(root.matrixWorld).invert();
    if (v.roll || v.rollDy) {                                        // tipping / falling over the edge: the state's hubs + mounts are planar (they know no
      // edge roll), so they are taken in the frame BEFORE the roll and then roll with the truck (else the body rolled into its own wheels, 40 cm at 45°)
      const U = this._unroll || (this._unroll = new THREE.Object3D()); U.position.set(v.x, v.y, v.z || 0); U.rotation.set(0, -(v.yaw || 0), 0, 'YXZ'); U.quaternion.multiply(q.setFromRotationMatrix(M)); U.updateMatrixWorld(true);
      inv.copy(U.matrixWorld).invert();
    }
    const hl = this._hl || (this._hl = [0, 0]), ml = this._ml || (this._ml = [0, 0]);
    for (let i = 0; i < K.wheels.length && i < v.wheels.length; i++) {
      const o = v.wheels[i], w = K.wheels[i];
      // hub = the physics wheel body (planar x, y incl. the yaw anchor shift + trail z): soft contact ON the shared ground
      H.set(o.x, o.y, o.z).applyMatrix4(inv); hl[0] = H.x; hl[1] = H.y;
      w.position.copy(H);
      w.rotation.set(0, -(o.steer || 0), 0);
      w.userData.spin.rotation.z = o.angle - v.angle;
      this._squash(v, o, w.userData);
      H.set(o.mountX, o.mountY, o.z).applyMatrix4(inv); ml[0] = H.x; ml[1] = H.y;   // damper mount in the chassis frame
      const inb = -Math.sign(o.lz || 1), kz = inb * (K.tw / 2 + 0.06);
      w.userData.kn.position.set(0, 0, kz);
      // spring + damper: the upper mount belongs to the sprung BODY (it leans, dips and twists with it) and sits >= 13 cm under the panel above;
      // left in the chassis frame the body leaned down past it and the spring stood out of the hood
      const s = K.shocks[i], lz = K.shockZ ? Math.sign(o.lz) * Math.min(Math.abs(o.lz * 0.78), K.shockZ) : o.lz * 0.78, top = K.skin(ml[0]), M3 = this._m3 || (this._m3 = new THREE.Vector3()), D3 = this._d3v || (this._d3v = new THREE.Vector3()), Q3 = this._q3 || (this._q3 = new THREE.Quaternion());
      // a model's coil-over top (kit `shocks`: front / rear bracket on its cage or frame, near side) else the physics mount under the panel
      const sT = K.shockTops && K.shockTops[ml[0] > 0 ? 0 : 1];
      if (sT) M3.set(sT[0], sT[1], Math.sign(o.lz) * sT[2]).applyEuler(K.body.rotation);
      else M3.set(ml[0], top > -1e3 ? Math.min(ml[1], top - 0.13) : ml[1], lz).applyEuler(K.body.rotation);
      // lower eye on a bracket on top of the axle tube, just inboard of the knuckle: it rides with the wheel travel
      const bz = w.position.z + kz + inb * 0.05, by = hl[1] + 0.05;
      D3.set(M3.x - hl[0], M3.y - by, M3.z - bz); const L = Math.max(0.05, D3.length()); D3.divideScalar(L); Q3.setFromUnitVectors(UP3, D3);
      const SP = K.susp, dr = (SP && SP.damperR) || 0.028;
      s.position.set((hl[0] + M3.x) / 2, (by + M3.y) / 2, (bz + M3.z) / 2); s.scale.set(dr, L, dr); s.quaternion.copy(Q3);
      K.coils[i].position.set(hl[0] * 0.35 + M3.x * 0.65, by * 0.35 + M3.y * 0.65, bz * 0.35 + M3.z * 0.65); K.coils[i].scale.set(1, L * 0.62, 1); K.coils[i].quaternion.copy(Q3);
      // link: frame pivot (world -> chassis frame) to the axle just inboard of the hub
      const lp = SP && SP.links && SP.links[ml[0] > 0 ? 0 : 1];       // a model's own link bracket on its frame (sprung body, near side), else the physics pivot
      if (lp) { M3.set(lp[0], lp[1], Math.sign(o.lz) * lp[2]).applyEuler(K.body.rotation); this._seg(K.links[i], M3.x, M3.y, M3.z, w.position.x, w.position.y - 0.04, w.position.z + kz + inb * 0.1, SP.linkR || 0.035); }
      else { H.set(o.linkX ?? o.mountX, o.linkY ?? o.mountY, o.z).applyMatrix4(inv);
        this._seg(K.links[i], H.x, H.y, o.lz * 0.7, w.position.x, w.position.y, w.position.z + kz, 0.035); }
    }
    // solid axle per axle: inboard knuckle to inboard knuckle (the two physics hubs), diff at the middle
    for (let a = 0; a < K.axles.length; a++) {
      const L = K.wheels[2 * a], R = K.wheels[2 * a + 1], X = K.axles[a];
      if (!L || !R) { X.tube.visible = X.diff.visible = false; continue; }
      const pa = L.position, pb = R.position, za = pa.z + L.userData.kn.position.z, zb = pb.z + R.userData.kn.position.z;
      const SP = K.susp; this._seg(X.tube, pa.x, pa.y, za, pb.x, pb.y, zb, (SP && SP.axleR) || 0.06);
      X.diff.position.set((pa.x + pb.x) / 2, (pa.y + pb.y) / 2 - 0.02, (za + zb) / 2);
      if (SP && SP.diffZ) X.diff.position.z += SP.diffZ;               // offset diff (near side)
      if (K.shafts) {                                                  // driveshaft: the transfer case (sprung body) to the diff's pinion, rides with the axle
        const T3 = this._t3 || (this._t3 = new THREE.Vector3()), tc = a === 0 && K.drive.tcF ? K.drive.tcF : K.drive.tc, D = X.diff.position, sx = Math.sign(tc[0] - D.x) || 1;   // front output / rear output
        T3.set(tc[0], tc[1], tc[2]).applyEuler(K.body.rotation);
        if (SP && SP.pinion) this._seg(K.shafts[a], T3.x, T3.y, T3.z, D.x + sx * (SP.diffR + SP.pinion + 0.04), D.y + 0.05, D.z, SP.shaftR || 0.038);
        else this._seg(K.shafts[a], T3.x, T3.y, T3.z, D.x + sx * 0.16, D.y + 0.03, D.z, 0.038);
      }
    }
    root.updateMatrixWorld(true);
    this._fallClear(v);
  }
  /** Falling off the edge (visual only): the drawn truck never sinks through the trail (the free fall drops every contact, a
   *  rear end still over the trail at an angle went straight down through it). Body box corners + tyre
   *  bottoms / sides found inside the drawn ground (below _groundAt by > 2 cm) need the whole rig moved OUT (toward the side it
   *  went off: +z toward the camera, −z away) until the ground under each such point has dropped below it (the rim / face);
   *  the shift only grows during one fall (it tips over the lip, then falls away, never back into the trail). */
  /** Per mesh of the rig: its extreme vertices along 26 directions (local coords, deduplicated): a cheap hull for _fallClear. */
  _hullPts(K) {
    const dirs = m => { const D = []; for (let x = -m; x <= m; x++) for (let y = -m; y <= m; y++) for (let z = -m; z <= m; z++) if (x || y || z) D.push([x, y, z]); return D; }, D1 = dirs(1), out = [], G = new Map();
    K.root.traverse(o => {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
      const hit = G.get(o.geometry); if (hit) { out.push([o, hit]); return; }   // shared geometry: once
      if (o.name === 'rim' || o.name === 'lampfx') return;            // inside the tyre / headlight beams + glows (light, not body)
      if (o.name === 'tyre') {                                          // tyre: its outer cylinder (r, ±tw/2 and centre), 20 angles: no vertex scan
        const pts = []; for (let i = 0; i < 20; i++) { const a = i / 20 * Math.PI * 2; for (const z of [-K.tw / 2, 0, K.tw / 2]) pts.push(Math.cos(a) * K.r, Math.sin(a) * K.r, z); }
        G.set(o.geometry, pts); out.push([o, pts]); return;
      }
      const D = D1;
      const P = o.geometry.attributes.position, best = D.map(() => [-Infinity, -1]);
      for (let k = 0; k < P.count; k++) { const x = P.getX(k), y = P.getY(k), z = P.getZ(k); for (let d = 0; d < D.length; d++) { const q = x * D[d][0] + y * D[d][1] + z * D[d][2]; if (q > best[d][0]) { best[d][0] = q; best[d][1] = k; } } }
      const ks = [...new Set(best.map(b => b[1]).filter(k => k >= 0))], pts = [];
      for (const k of ks) pts.push(P.getX(k), P.getY(k), P.getZ(k));
      G.set(o.geometry, pts); out.push([o, pts]);
    });
    return out;
  }
  _fallClear(v) {
    const K = this.truck, root = K.root;
    if (!v.falling || !K.box) { this._fallDz = 0; return 0; }       // tipping = an exact pivot about the rim (physics): only the free fall needs it
    const sd = Math.sign(v.z || v.roll || 1), P = this._fcP || (this._fcP = new THREE.Vector3()), W = this._fcW || (this._fcW = []);
    if (!K.hull) K.hull = this._hullPts(K);                             // extreme vertices of every drawn part (once per rig)
    // world points low enough to meet the trail (below its highest top + 0.4 m); then the smallest shift >= the last one that
    // clears ALL of them at once (a point clear at its own shift can be back inside the lip / berm at a larger one)
    let n = 0;
    for (const [o, pts] of K.hull) {
      if (!o.visible) continue;
      for (let k = 0; k < pts.length; k += 3) {
        P.set(pts[k], pts[k + 1], pts[k + 2]).applyMatrix4(o.matrixWorld);
        if (P.y < this._groundAt(P.x, 0) + 0.8) { W[n++] = P.x; W[n++] = P.y; W[n++] = P.z; }
      }
    }
    const clear = d => { for (let i = 0; i < n; i += 3) if (W[i + 1] < this._groundAt(W[i], W[i + 2] + sd * d) + 0.01) return false; return true; };   // 1 cm clear: the hull is sparse
    let dz = this._fallDz || 0;
    if (!clear(dz)) { let lo = dz; dz += 0.04; while (dz < 3 && !clear(dz)) { lo = dz; dz += 0.04 + (dz - (this._fallDz || 0)) * 0.25; }
      for (let it = 0; it < 4; it++) { const m = (lo + dz) / 2; if (clear(m)) dz = m; else lo = m; } }   // refine the step it cleared at
    this._fallDz = dz;
    if (dz > 0) { root.position.z += sd * dz; root.updateMatrixWorld(true); }
    return dz;
  }

  /** Tyre / rim light terms (gl-wheel tyreMaterial): a floor x albedo + a cool fresnel rim light grow with the atmosphere's
   *  night share (faces never go pure black); the front tyres get a warm headlight spill on their forward faces (lamps on). */
  _tyreLight(v, SR) {
    const TN = TUNING.render.gl.tyreNight, A = SR ? ATMOS.showroom : this.atmo, n = A.night || 0, k = 0.15 + 0.85 * n;
    const dir = this._tld || (this._tld = new THREE.Vector3());
    dir.set(Math.cos(v.angle || 0), Math.sin(v.angle || 0), 0).transformDirection(this.camera.matrixWorldInverse);
    for (const M of this._tyreMats || []) for (const m of [M.tread, M.face, M.rim]) {
      const U = m.userData.tyre; if (!U) continue;
      U.uFloor.value.setScalar(TN.floor * k); U.uRim.value.set(TN.rim).multiplyScalar(TN.rimI * k);
      U.uLamp.value.set(TN.lamp).multiplyScalar(M.front ? TN.lampI * this._lampK * (0.3 + 0.7 * n) : 0); U.uLampDir.value.copy(dir);
    }
  }
  /** Unit-Y cylinder mesh m stretched from a to b (chassis frame), radius rad. */
  _seg(m, ax, ay, az, bx, by, bz, rad) {
    const d = this._sd || (this._sd = new THREE.Vector3()), up = this._su || (this._su = new THREE.Vector3(0, 1, 0));
    d.set(bx - ax, by - ay, bz - az); const L = d.length() || 1e-3;
    m.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2); m.scale.set(rad, L, rad);
    m.quaternion.setFromUnitVectors(up, d.multiplyScalar(1 / L));
  }
  /** Drawn ground at (x, z): the shared surface (render-math) + the rim drop past the rim (as the mesh). */
  _groundAt(x, z) {
    const TR = this.terrain, T = TR.trail, rim = T.rim ?? 2.85, EL = this.edgeL;
    if (EL) z = EL.unwarp(z, EL.off(x, z > 0 ? 1 : -1));                 // drawn edge line: the physics row under drawn z
    const az = Math.abs(z);
    return az > rim ? TR.surfY(x, Math.sign(z) * rim) - edgeDrop(T, z) : TR.surfY(x, z);
  }
  /** Tyre squash: the physics tyre is a soft contact (its rigid circle sinks a few cm into the ground at rest); the drawn tyre
   *  flattens along the ground normal by that sink (≤ 0.16 r: an aired-down crawler tyre) so its tread sits ON the drawn surface (top unchanged). */
  _squash(v, o, U) {
    let pen = 0, ang = 0;
    if (this.terrain && !this.showroom && o.grounded && o.contacts.length && o.contacts.every(c => c.terrain)) {
      const P0 = o.x, P1 = o.y, P2 = o.z, r = o.radius, hw = Math.max(0, (this.truck.tw || 0.4) / 2 - (this.terrain.trail.treadIn || 0));   // flat tread (rounded shoulders: trail.js edgeEnv)
      const C = U._sqc || (U._sqc = [NaN, 0, 0, 0, 0, -1, 0, 0, 0]), rv = this.terrain.rutVer;
      if (U._sqT !== this.terrain || C[0] !== P0 || C[1] !== P1 || C[2] !== P2 || C[3] !== r || C[4] !== hw || C[5] !== rv) {   // parked / unchanged: last result
        // nearest drawn-ground point to the hub (max over 5 depths across the tread): coarse 3 cm, then 5 mm around the best. Only
        // probes with |dx| <= r can be inside the tyre (d >= |dx|): the others are skipped. Depth-outer order: surfY's edge-noise
        // vertex cache hits (same z, same base vertices) -- same numbers, ~4x fewer noise evaluations.
        const X = this._sqX || (this._sqX = new Float64Array(96)), Y = this._sqY || (this._sqY = new Float64Array(96));
        const RL = Math.abs(P2) < (this.terrain.trail.rim ?? 2.85) ? this.terrain.relief : null, tw2 = (this.truck.tw || 0.4) / 2;
        let d = Infinity, bx = 0, by = -1;
        const pass = n => {
          for (let i = 0; i < n; i++) Y[i] = -Infinity;
          for (let k = -2; k <= 2; k++) { const z = P2 + k * hw / 2; for (let i = 0; i < n; i++) { const y = this._groundAt(X[i], z); if (y > Y[i]) Y[i] = y; } }
          // bedded rocks / relief patches: physics rides the highest of 5 lines out to the tread edge (relief.js reliefTyre, wider than
          // the flat tread above): the same lines here, so a tyre that meets a stone with its shoulder is squashed against it, not drawn through it
          if (RL) for (let i = 0; i < n; i++) if (patchAt(RL, X[i])) { const y = this._groundAt(X[i], P2) + reliefTyre(RL, X[i], P2, tw2) - reliefAt(RL, X[i], P2); if (y > Y[i]) Y[i] = y; }
          for (let i = 0; i < n; i++) { const q = Math.hypot(X[i] - P0, Y[i] - P1); if (q < d) { d = q; bx = X[i] - P0; by = Y[i] - P1; } }
        };
        let n = 0;
        for (let x = P0 - r * 1.2; x <= P0 + r * 1.2 && n < 96; x += 0.03) if (Math.abs(x - P0) <= r) X[n++] = x;
        pass(n); n = 0;
        for (let x0 = P0 + bx, x = x0 - 0.03; x <= x0 + 0.03 && n < 96; x += 0.005) X[n++] = x;
        pass(n);
        U._sqT = this.terrain; C[0] = P0; C[1] = P1; C[2] = P2; C[3] = r; C[4] = hw; C[5] = rv; C[6] = d; C[7] = bx; C[8] = by;
      }
      pen = clamp(r - C[6], 0, o.tMax ?? 0.16 * r * (1 + ((TUNING.air.mul.deflMax || 1) - 1) * (v.air ? v.air.k : 0)));   // soft range of the carcass (tireMax; aired down: x the tyre set's deflMax)
      ang = Math.atan2(C[8], C[7]) + Math.PI / 2 - v.angle;            // contact direction (down = 0) in the pitched chassis frame
    }
    U.pen = pen;
    // aired down (v.air.k, the real pressure): the carcass no longer squashes as a whole; the contact pen goes into a flat
    // footprint (vertex shader: everything past the cap lands on the ground plane) + a lower-sidewall bulge near the contact.
    // Road pressure (k 0): the whole-tyre squash as before, no flat, no bulge. Never wider as a whole.
    const r = o.radius, Q = TUNING.fx.squash, ak = v.air ? v.air.k : 0, pu = pen * (1 - ak), k = (2 * r - pu) / (2 * r);
    U.sq.rotation.z = ang; U.un.rotation.z = -ang; U.sq.scale.set(1, k, 1); U.sq.position.set(-Math.sin(ang) * pu / 2, Math.cos(ang) * pu / 2, 0);
    if (U.air) {
      const th = ang - ((o.angle || 0) - (v.angle || 0)), on = ak > 0.005, cap = on ? (r - pen + pu / 2) / k : 1e3, b = on ? Q.airBulge * ak * r : 0;
      for (const A of U.air) { A.uAirA.value.set(Math.sin(th), -Math.cos(th), cap, b); A.uAirB.value.set(U.airB[0], r, U.airB[1]); }
    }
  }

  // -- frame ------------------------------------------------------------------------------------------------------------------
  /** One frame: render pitch (pitchGain), camFollow with the trail-depth follow (z3 = truck z), heave,
   *  viewOrigin -> oblique camera; backdrop pass (2.5D sky / showroom) then the lit world. */
  draw(frame) {
    const v0 = frame.vehicle, dt = clamp(frame.dt || 0, 0, 0.05), G = TUNING.render.gl;
    this._P = this.stutter && this.stutter.on ? this.stutter.sys : null; if (this._P) this._pt = performance.now();   // stutter columns: per-section ms
    if (this.props) this.props.tick(dt, this.atmoName);
    this._mark('scene');
    const SR = this.showroom && frame.showroom;
    if (this._auto) { if (!SR && frame.dt > 0) this._autoTick(); else this._autoLast = 0; }   // AUTO: run frames only (a step re-tiers before this draw)
    const v = v0 && !SR ? { ...v0, angle: camPitch(v0) } : v0;       // render-only body pitch (pitchGain on pitchDyn)
    this._v = v;
    this.world.visible = !SR; this.dust.obj.visible = this.smoke.obj.visible = this.flame.obj.visible = !SR;
    let ox, oy;
    if (SR) {
      this.ppm = SR.ppm > 0 ? SR.ppm : this.ppmBase;
      this.cam.x = SR.x; this.cam.y = SR.y; this.cam.ready = false;
      [ox, oy] = viewOrigin(this.w, this.h, this.ppm, this.cam, 0, frame.anchor || [0.5, 0.6]);
    } else if (v) {
      zoomStep(this, v, frame.dt);
      this.ppm = this.ppmBase * this.zoom;
      if (camFollow(this, v, v.angle || 0, frame.dt, this.level && this.level.anchors, this.w / this.ppm, this.h / this.ppm, frame.anchor, v.z || 0)) { this._heave = null; this._sec = null; }
      const hv = camHeave(this, v, dt, this.shakeScale);
      this.shake.feel(v, dt); const sk = this.shake.step(dt, this.w, this.h, this.shakeScale, this.dpr || 1);   // trauma² shake (screen px)
      [ox, oy] = viewOrigin(this.w, this.h, this.ppm, this.cam, hv.y, frame.anchor, sk[0], sk[1]);
    } else return;
    this._ox = ox; this._oy = oy;
    this._placeCamera(ox, oy, v ? v.z || 0 : 0);
    this._light(SR ? ATMOS.showroom : this.atmo);
    this._mark('cam');
    if (v && this.truck) {
      if (!SR) {                                                      // fx body: the stall lurch + engine-start twist are drawn here (render only)
        const bf = this._bfx || (this._bfx = createBodyFx()), I = this._bfI || (this._bfI = {});
        I.on = !!v.engineOn; I.stalled = !!v.stalled; I.cranking = !!(v.hardcore && v.hardcore.cranking); I.rpm = v.rpm; I.idleRpm = v.idleRpm; I.torqueMax = v.engineTorqueMax; I.mass = (v.weightN || 0) / 9.81;
        const o = bf.step(I, dt); this._lurch = o.lurch; this._twist = o.twist; if (o.caught) this._catchPuff = TUNING.fx.body.catchPuff;
      } else this._lurch = this._twist = 0;
      this._poseTruck(v);
      if (this.truck.sec) { const S = this.truck.sec, e = SR ? null : (this._sec = dt > 0 ? secStep(this._sec, v, dt) : this._sec);   // antenna whip + cargo bounce (render only)
        if (S.ant) { const tx = e ? e.aX.x : 0, ty = e ? e.aY.x : 0; if (tx !== S.tx || ty !== S.ty) { poseAntenna(S.ant, tx, ty); S.tx = tx; S.ty = ty; } }
        if (S.can) S.can.position.y = S.can.userData.y0 + (e ? Math.max(0, e.cY.x) : 0); }
      const on = !SR && !(v.falling || Math.abs(v.roll || 0) > 0.15) ? lampLevel(v, this._lampT = (this._lampT || 0) + dt) : 0;   // stalled: dimmed, cranking: dips, lugging: flickers
      this._lampK += (on - this._lampK) * Math.min(1, dt * lampRate(v));
      const A = this.atmo, lk = this._lampK * (0.35 + 0.65 * A.night);
      this.truck.spot.intensity = this._lampK * lerp(G.lampI, G.lampNightI, A.night);
      this.truck.lampM.color.setRGB(0.25 + lk * 0.75, 0.24 + lk * 0.7, 0.2 + lk * 0.55);
      this._lampFx(this.truck.lfx, this._lampK, TUNING.render.gl.lampFx.atmo[this.atmoName] ?? (A.night || 0), clamp(v.brake || 0, 0, 1));
      { const tk = TUNING.render.gl.lampFx.tailLens, b = clamp(v.brake || 0, 0, 1) * this._lampK; this.truck.tailM.color.copy(this.truck.tailBase).multiplyScalar(tk[0] + tk[1] * this._lampK + tk[2] * b); }   // tail lenses: lamps on + brake brightening
      { const T = this.truck, rl = TUNING.render.gl.lampFx.revLens, on = !SR && v.reverse && v.engineOn && !v.stalled ? 1 : 0;   // reverse lens (Goat): lit in R only
        T.revK += (on - T.revK) * Math.min(1, dt * rl[2]); T.revC.setRGB(1, 0.95, 0.86).multiplyScalar(T.revK * (rl[0] + rl[1] * (A.night || 0))); }
      this._mark('rig'); this._rope(v); this._mark('rope');
      this._tyreLight(v, SR); this._mark('rig');
    }
    if (!SR && this.terrain) {
      const dyn = frame.dyn;
      if (dyn) {
        if (this.terrain.syncRuts(dyn.ruts)) this._rutDirty = true;
        if (this._rutDirty && (this._rutT += dt) >= G.rutDt && v) {     // re-shape the chunks near the truck (ruts dug this frame)
          this._rutDirty = false; this._rutT = 0; this._rutReshape(v.x);
        }
        this._logs(dyn.logs || []); this._planks(dyn.planks || []); this._dynLogs = dyn.logs || null;
      }
      this._mark('chunk');
      if (v && dt > 0) this._emit(v, dt);
      const floor = x => this.terrain.gy(x) - 0.3;
      if (v && dt > 0 && this.truck && this.q.T.dust && this.dust.n) {   // LOW graphics: the dust just hangs
        const w = this._wake || (this._wake = {}), r = this.truck.r || 0.5; w.x = v.x; w.y = Infinity; for (const o of v.wheels) w.y = Math.min(w.y, o.y - r); w.z = v.z || 0; w.vx = v.vx || 0; w.vz = v.vz || 0; w.L = 1.9; w.B = this.truck.B + 0.3; w.H = 1.6;
        this._stirred = this.dust.stir(dt, w);
      }
      this.dust.step(dt, floor); this.smoke.rim = this.terrain.trail.rim; this.smoke.step(dt, x => this.terrain.gy(x)); this.flame.step(dt, () => -1e9);
      this._mark('fx');
    }
    // sun (directional: only its direction matters) follows the truck
    // sun: direction per atmosphere, shadow box centred on the view (half span ≥ half the view width), rim light from behind
    const A = SR ? ATMOS.showroom : this.atmo, cx = SR || !v ? (v ? v.x : 0) : this.cam.x, cy = SR || !v ? (v ? v.y : 0) : this.cam.y, cz = v ? v.z || 0 : 0;
    this._applyEnv(SR ? 'showroom' : this.atmoName);
    const sd = this._sd3 || (this._sd3 = new THREE.Vector3()); sd.set(A.sd[0], A.sd[1], A.sd[2]).normalize();
    const sc = this.sun.shadow.camera, span = Math.max(G.shadow.span, 0.55 * this.w / this.ppm);
    if (sc.right !== span) { sc.left = -span; sc.right = span; sc.top = span * 0.75; sc.bottom = -span * 0.75; sc.updateProjectionMatrix(); }
    // shadow box centre snapped to whole shadow-map texels in light space (the light camera's x / y axes: lookAt with up +y): a box
    // that slides with the camera by sub-texel steps re-rasterises every shadow edge each frame (shimmer / flicker while crawling)
    { const ms = this.sun.shadow.mapSize, tx = 2 * span / ms.x, ty = 1.5 * span / ms.y;
      const ax = this._shX || (this._shX = new THREE.Vector3()), ay = this._shY || (this._shY = new THREE.Vector3()), up = this._shU || (this._shU = new THREE.Vector3(0, 1, 0));
      ax.crossVectors(up, sd).normalize(); ay.crossVectors(sd, ax);
      const pu = cx * ax.x + cy * ax.y + cz * ax.z, pv = cx * ay.x + cy * ay.y + cz * ay.z, du = Math.round(pu / tx) * tx - pu, dv = Math.round(pv / ty) * ty - pv;
      this.sun.target.position.set(cx + ax.x * du + ay.x * dv, cy + ax.y * du + ay.y * dv, cz + ax.z * du + ay.z * dv);
      const t = this.sun.target.position; this.sun.position.set(t.x + sd.x * 60, t.y + sd.y * 60, t.z + sd.z * 60); }
    const rd = A.rd || [0.5, 0.4, -1]; this.rim.position.set(cx + rd[0] * 60, cy + rd[1] * 60, cz + rd[2] * 60); this.rim.target.position.set(cx, cy, cz);
    // contact shadows sit on the ground a tyre touches: none when the drawn ground is far below it (bridge deck, airborne)
    // contact weight per tyre (0..1) from its gap over the drawn ground: full within 3 cm, none past 25 cm. Continuous: the physics
    // `grounded` flag blinks while crawling over a bump (micro-hops), and a blob keyed to it flickered on / off every few frames
    const gW = o => { const g = o.y - o.radius - this._groundAt(o.x, o.z ?? 0); return g >= 0.25 ? 0 : clamp(1 - (g - 0.03) / 0.22, 0, 1); };
    const ease = (b, op) => { const k = Math.min(1, (dt > 0 ? dt : 1 / 60) * 12), u = b.userData; u.opE = u.opE == null || !(dt > 0) ? op : u.opE + (op - u.opE) * k; return u.opE; };   // short render-side ease (no step)
    if (this.truckBlob) {
      const tb = this.truckBlob;
      if (!this.terrain) tb.visible = false; else
      if (v && !SR && v.wheels && v.wheels.length) {
        let x0 = Infinity, x1 = -Infinity, zc = 0, ng = 0;
        for (const o of v.wheels) { x0 = Math.min(x0, o.x); x1 = Math.max(x1, o.x); zc += (o.z ?? cz) / v.wheels.length; ng += gW(o); }
        const r = this.truck.r, hz = (this.shape.halfTrack || 0.9) + this.truck.tw / 2 + 0.12, n = v.wheels.length;
        this._blobPlace(tb, (x0 + x1) / 2, zc, (x1 - x0) / 2 + r * 1.1, hz, v.yaw || 0, ease(tb, G.blobTruck * Math.min(1, ng) * (0.35 + 0.65 * ng / n)));
      } else tb.visible = false;
    }
    if (this.tyreBlobs) {                                             // contact darkening under each tyre (deeper at night)
      const ok = v && !SR && this.terrain && v.wheels, A = this.atmo, op = lerp(G.blobTyre, G.blobTyreNight, A.night || 0);
      this.tyreBlobs.forEach((b, i) => {
        const o = ok && v.wheels[i], w = o ? ease(b, op * gW(o)) : 0;
        if (!o || w <= 0.01) { b.visible = false; if (!o) b.userData.opE = 0; return; }
        this._blobPlace(b, o.x, o.z ?? 0, o.radius * 0.95, (this.truck.tw || 0.4) * 0.75, v.yaw || 0, w);
      });
    }
    if (SR) this.bg.showroom(this.w, this.h, this.ppm, ox, oy, SR.x, SR.x);
    else this.bg.sky25(this.w, this.h, this.ppm, this.cam, this.dpr);
    this.t += dt;
    if (!SR) this._sceneTick(v, dt);
    this._mark('scene');
    if (this.gl) {
      if (this.stutter) { this._traceDraws(); this._drawLog = !SR && frame.dt > 0; }
      this.gl.clear();
      this.gl.render(this.bg.scene, this.bg.camera);
      this.gl.clearDepth();
      this._srReflect(SR, v);
      this.gl.render(this.scene, this.camera);
      if (this.stutter) {                                              // stutter log: shader programs compiled / textures + geometries uploaded this frame
        const I = this.gl.info, np = I.programs ? I.programs.length : 0, g = this._gpuN;
        if (np !== this._np) { this.stutter.note(`shader +${np - (this._np || 0)} (${np})`); this._np = np; }
        if (g && (I.memory.textures !== g.t || I.memory.geometries !== g.g)) {
          const dt = I.memory.textures - g.t, dg = I.memory.geometries - g.g;
          if (dt > 0 || dg > 0) this.stutter.note(`upload${dt > 0 ? ` tex +${dt}` : ''}${dg > 0 ? ` geo +${dg}` : ''}`);
          g.t = I.memory.textures; g.g = I.memory.geometries;
        }
      }
    }
    this._mark('gl');
    this._spot(SR ? null : v, frame, dt);
    this._mark('spot'); this._P = null;
  }
  /** Showroom glass reflection (as 2.5D: the rig mirrored in the slab top, faded out below the near tyres' contact line, then
   *  darkened): the rig rendered mirrored about the glass top (y = 0) into a reduced render target, drawn by a quad on the glass
   *  top (x px ± 3.6, z ± 1.6 = overlay2d's stand) sampling it at screen position. Tier key `reflect` (LOW: off). Render only. */
  _srReflect(SR, v) {
    const K = this.truck, on = !!(SR && K && v && this.q && this.q.T && this.q.T.reflect), RF = TUNING.render.gl.dress.reflect;
    if (this._srQ) this._srQ.visible = false;
    if (!on) return;
    const gl = this.gl, sz = gl.getDrawingBufferSize(this._srSz || (this._srSz = new THREE.Vector2())), W = Math.max(2, Math.round(sz.x * RF.res)), H = Math.max(2, Math.round(sz.y * RF.res));
    let RT = this._srRT; if (!RT) RT = this._srRT = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, depthBuffer: true }); else if (RT.width !== W || RT.height !== H) RT.setSize(W, H);
    let Q = this._srQ;
    if (!Q) {
      const U = { tR: { value: RT.texture }, uRes: { value: new THREE.Vector2() }, uY0: { value: 0 }, uH: { value: 1 }, uA: { value: RF.a }, uDark: { value: RF.dark }, uFade: { value: RF.fade } };
      Q = this._srQ = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 3.2).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, premultipliedAlpha: true, blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `uniform sampler2D tR; uniform vec2 uRes; uniform float uY0, uH, uA, uDark, uFade;
          void main() { vec4 c = texture2D(tR, gl_FragCoord.xy / uRes); float d = clamp((uY0 - gl_FragCoord.y) / uH, 0.0, 1.0);
            float a1 = uA * c.a * (1.0 - d), a2 = uDark * clamp(d / uFade, 0.0, 1.0); gl_FragColor = vec4(c.rgb, 1.0) * a1;
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
            gl_FragColor = vec4(gl_FragColor.rgb * (1.0 - a2), a1 + a2 - a1 * a2); }` }));
      Q.name = 'srReflect'; Q.frustumCulled = false; Q.renderOrder = 3; this.scene.add(Q);
    }
    // contact line: the near tyres' ground row (z = half track) on screen; fade over min(above it, below it, H m)
    const Y0 = this._oy + ((this.shape && this.shape.halfTrack) || 0.9) * S30 * this.ppm, Hp = Math.min(Y0, this.h - Y0, RF.H * this.ppm), k = sz.y / this.h;
    if (!(Hp > 4)) return;
    const U = Q.material.uniforms; U.uRes.value.copy(sz); U.uY0.value = sz.y - Y0 * k; U.uH.value = Hp * k; U.tR.value = RT.texture;
    Q.position.set(SR.x, 0.002, 0);
    // mirrored pass: world matrices updated, the rig's mirrored about y = 0 (three flips the winding for a negative determinant)
    const sc = this.scene, M = this._srM || (this._srM = new THREE.Matrix4().makeScale(1, -1, 1)), sa = gl.shadowMap.autoUpdate, cc = gl.getClearColor(this._srC || (this._srC = new THREE.Color())), ca = gl.getClearAlpha();
    sc.updateMatrixWorld(); K.root.traverse(o => o.matrixWorld.premultiply(M));
    sc.matrixWorldAutoUpdate = false; gl.shadowMap.autoUpdate = false;
    gl.setRenderTarget(RT); gl.setClearColor(0x000000, 0); gl.clear(); gl.render(sc, this.camera); gl.setRenderTarget(null);
    gl.setClearColor(cc, ca); sc.matrixWorldAutoUpdate = true; gl.shadowMap.autoUpdate = sa;
    Q.visible = true;
  }
  /** Stutter columns: ms since the last mark -> section k (only while the stutter overlay is on). */
  _mark(k) { const P = this._P; if (!P) return; const n = performance.now(); P[k] += n - this._pt; this._pt = n; }

  /** 2.5D oblique parallel projection: device px = (ox + (x + z·C30)·ppm, oy − (y − z·S30)·ppm). View space =
   *  world shifted to an eye at z = zRef + 40 looking down −z, so depth (= nearer along the projection ray) is −z_view. */
  _placeCamera(ox, oy, zRef) {
    const { w, h, ppm } = this, cam = this.camera, Zc = zRef + 40, n = 1, f = 100, sx = 2 * ppm / w, sy = 2 * ppm / h;
    cam.position.set(0, 0, Zc); cam.quaternion.identity(); cam.updateMatrixWorld(true);
    cam.projectionMatrix.set(
      sx, 0, sx * C30, 2 * (ox + Zc * C30 * ppm) / w - 1,
      0, sy, -sy * S30, 1 - 2 * (oy + Zc * S30 * ppm) / h,
      0, 0, -2 / (f - n), -(f + n) / (f - n),
      0, 0, 0, 1);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    for (const p of [this.dust, this.smoke, this.flame]) p.obj.material.size = ppm;
    const lit = lerp(1, 0.3, (this.atmo && this.atmo.night) || 0); this.dust.obj.material.color.setScalar(lit); this.smoke.obj.material.color.setScalar(lerp(1, 0.45, (this.atmo && this.atmo.night) || 0));   // unlit points: darken with the scene   // particle sizes are metres
  }
  /** World point -> device px (tests: framing vs the 2.5D view). */
  project(x, y, z) {
    const p = new THREE.Vector3(x, y, z).project(this.camera);
    return [(p.x + 1) / 2 * this.w, (1 - p.y) / 2 * this.h];
  }

  /** Logs (visual only; the physics circle is the shape): a full-width rock log (no z0 / z1: the rock strip) = the 2.5D lump
   *  cluster across the trail (lumpLayout, unchanged); a partial rock log (z0 / z1: boulder) = boulderGeometry (the circle swept
   *  over its z span, jittered, triplanar boulder texture) + a contact blob; anything else (no surface = physics 'wood') = a bark
   *  cylinder (bark from the log's own `wood` key: woodTex, darker end caps). */
  /** Re-seat gate for a built rock strip / boulder that moved off its built pose: while it is still moving it just follows
   *  rigidly (seating a falling / rolling log is wasted work: the run-start settle re-built every strip each frame = a 150 ms
   *  frame on the S23U); once still for G.reseat.still frames it re-seats, at most G.reseat.perFrame per draw (the rest wait). */
  _reseatOK(u, l) {
    const mv = !(Math.abs(u.px - l.x) < 0.002 && Math.abs(u.py - l.y) < 0.002 && Math.abs(u.pa - l.a) < 0.002);
    u.px = l.x; u.py = l.y; u.pa = l.a; u.still = mv ? 0 : (u.still || 0) + 1;
    const R = TUNING.render.gl.reseat; if (u.still < R.still || this._reseatN >= R.perFrame) return false;
    this._reseatN++; return true;
  }
  _logs(logs) {
    this._logsNow = logs;                                              // live poses (winch rope drapes over them)
    const T = this.terrain.trail, G = TUNING.render.gl, DS = this.art ? this.art.disp : {}, GD = G.disp;
    this._reseatN = 0;
    for (let i = 0; i < logs.length; i++) {
      const l = logs[i], d = this.logDefs[i] || {}, rock = isRock(d.surface), strip = rock && d.z0 == null && d.z1 == null;
      let o = this.logObjs[i];
      if (strip && this.art) {                                         // rock strip: varied stones (gl-detail lumpStone), one mesh
        const u = o && o.userData;
        if (o && ((Math.abs(u.x - l.x) < 0.01 && Math.abs(u.y - l.y) < 0.01 && Math.abs(u.a - l.a) < 0.01) || !this._reseatOK(u, l))) { o.position.set(l.x, l.y, 0); o.rotation.set(0, 0, l.a); continue; }
        if (o) { this.world.remove(o); o.geometry.dispose(); }
        o = this.logObjs[i] = this._stripMesh(i, l, d); this.world.add(o);
        Object.assign(o.userData, { x: l.x, y: l.y, a: l.a, px: l.x, py: l.y, pa: l.a, still: 0, kind: 'log', idx: i });
        const SB = this._stripBlobs || (this._stripBlobs = []), sb = SB[i] || (SB[i] = this._blob(10, 24, G.strip.blob));   // contact shadow under the strip
        this._blobPlace(sb, l.x, 0, l.r * G.strip.blobW, T.rim ?? 2.85, 0, G.strip.blob);
        o.position.set(l.x, l.y, 0); o.rotation.set(0, 0, l.a);
        continue;
      }
      if (strip) {                                                     // untextured: the 2.5D lump layout, one merged mesh (one draw call)
        const L = this._lumpL || (this._lumpL = []); L.length = 0; let fresh = false;
        lumpLayout(T, d, i, l, (key, cz, rz, box) => { const q = this.terrain.lump(key, l, cz, l.r, rz, 0, box); L.push(q.m); fresh = fresh || q.fresh; });
        if (o && !fresh) continue;
        if (!o) { o = this.logObjs[i] = new THREE.Mesh(new THREE.BufferGeometry(), this.rockMat); o.castShadow = o.receiveShadow = true; o.userData.kind = 'log'; o.userData.idx = i; this.world.add(o); }
        else { o.geometry.dispose(); o.geometry = new THREE.BufferGeometry(); }   // moved: fresh buffers (no stale GPU copies)
        this._lumpGeo(o.geometry, L, d.surface || 'rock');
        continue;
      }
      if (!o) {
        const LW = (d.length || 2 * (T.rim ?? 2.85)) / 2, z0 = d.z0 ?? -LW, z1 = d.z1 ?? LW;
        if (rock) {
          const D = DS.boulder, geo = boulderGeometry(l.r, z0, z1, i * 7919 + 13, { jit: G.boulderJit, disp: D, tile: G.texM.boulder, amp: GD.boulder,
            seg: D ? 64 : 40, dz: D ? 0.06 : 0.1, lod: D ? D.lodFor(0.06, G.texM.boulder) : 0 });
          let mat;
          if (this.art) {
            // colour pass: per-boulder tone (± brightness, warm / cool), hollows darker (cav < 0), bumps + up-facing tops a
            // little lighter (weathered), underside darker, earthy soil stain within ~0.25 r of the ground line, rough varies
            const t = this._tint(d.surface, 'boulder'), n = geo.attributes.position.count, P = geo.attributes.position.array, N = geo.attributes.normal.array;
            const cav = geo.attributes.cav.array, h = (k) => { const v = Math.sin((i + 1) * 91.7 + k * 47.3) * 43758.5453; return v - Math.floor(v); };
            const tone = 0.88 + 0.22 * h(1), warm = (h(2) - 0.5) * 0.12, soil = lin('#4a3624'), c = new THREE.Color();
            for (let k = 0; k < n; k++) {
              const y = P[3 * k + 1] / l.r, up = N[3 * k + 1];
              let sh = tone * lerp(0.6, 1, clamp(y * 0.8 + 0.6, 0, 1)) * (1 + 0.28 * Math.min(0, cav[k]) + 0.08 * Math.max(0, cav[k])) * (1 + 0.1 * Math.max(0, up));
              // mineral patches + streaks (3D noise on the rest shape): ± ~18 % brightness, slight warm shift in the dark ones
              const px = P[3 * k] * 2.2, py = P[3 * k + 1] * 2.2, pz = P[3 * k + 2] * 2.2, f = fbm(px, py, pz, i + 5), st = fbm(px * 0.6, py * 5, pz * 0.6, i + 11, 2);
              sh *= 1 + 0.18 * f - 0.1 * Math.max(0, st);
              c.setRGB(t.r * sh * (1 + warm + 0.05 * Math.max(0, -f)), t.g * sh, t.b * sh * (1 - warm));
              c.lerp(soil, 0.55 * clamp((-0.45 - y) / 0.35, 0, 1));
              geo.attributes.gcA.array.set([c.r, c.g, c.b], 3 * k); geo.attributes.gw.array[2 * k + 1] = clamp(1 + 0.15 * cav[k], 0.8, 1.15);
            }
            geo.attributes.gcB.array.set(geo.attributes.gcA.array);
            mat = this._gmat('boulder', 'boulder', true);
          } else mat = this.rockMat;
          o = new THREE.Mesh(geo, mat);
          o.userData.blob = this._blob(10, 6, G.blobRock); o.userData.span = [z0, z1];
        } else if (this.art) {
          // wood (gl-detail logGeometry): bark ridges, knots, stubs, broken / split ends, bark displacement, the level's bark
          // (wood a / b = A) mixed with patches of the other (B), end grain caps darker (gcA shade < 0 marks a cap: logCap)
          const v = woodTex(d), w2 = v === 'log1' ? 'log2' : 'log1', D = DS[v];
          const geo = logGeometry(l.r, z0, z1, { seed: i * 131 + 7, disp: D, tile: G.texM[v], amp: GD.log, trail: (T.rim ?? 2.85) + 0.05, down: -Math.PI / 2 - l.a });
          const A = geo.attributes, cap = A.cap.array, n = A.position.count;
          for (let k = 0; k < n; k++) {
            const sh = A.gcA.getX(k) * (cap[k] ? G.logCap * 1.6 : 1), wb = cap[k] ? 0 : Math.min(G.barkMix, A.gw.getX(k));
            A.gcA.setXYZ(k, sh * 1.02, sh, sh * 0.97); A.gcB.setXYZ(k, sh, sh, sh); A.gw.setX(k, wb);
          }
          o = new THREE.Mesh(geo, this._gmat(v, w2));
        } else {
          const geo = new THREE.CylinderGeometry(l.r, l.r, z1 - z0, 18, Math.max(1, Math.round((z1 - z0) / 0.5)));
          geo.rotateX(Math.PI / 2); geo.translate(0, 0, (z0 + z1) / 2);
          o = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: lin('#6b4a2e'), map: this.tex }));
        }
        o.castShadow = o.receiveShadow = true; o.userData.kind = 'log'; o.userData.idx = i;
        this.logObjs[i] = o; this.world.add(o);
      }
      o.position.set(l.x, l.y, 0); o.rotation.set(0, 0, l.a);
      const b = o.userData.blob, fresh = b && b.userData.x === Infinity;   // never seated: now
      if (b && (Math.abs(b.userData.x - l.x) > 0.01 || Math.abs(b.userData.y - l.y) > 0.01 || Math.abs(b.userData.a - l.a) > 0.01) && (fresh || this._reseatOK(o.userData, l))) {   // moved (and still): re-seat
        b.userData.x = l.x; b.userData.y = l.y; b.userData.a = l.a;
        this._seatBoulder(o, l);
        const [z0, z1] = o.userData.span, gy = this.terrain.surfY(l.x, (z0 + z1) / 2), seat = clamp(1 - (l.y - l.r - gy) / (0.6 * l.r), 0, 1);
        this._blobPlace(b, l.x, (z0 + z1) / 2, l.r * 1.35, (z1 - z0) / 2 + 0.3, 0, G.blobRock * seat);
      }
    }
  }
  /** Rock strip with art: the lumpLayout stones (one per slot), each varied (gl-detail lumpStone: size, yaw, squareness, lean,
   *  rock displacement), merged into one mesh in the log's frame; triplanar rock material (object space), per-vertex tone. */
  _stripMesh(i, l, d) {
    const T = this.terrain.trail, G = TUNING.render.gl, D = this.art.disp.rock, ca = Math.cos(l.a), t = this._tint(d.surface || 'rock', 'rock');
    const parts = [];
    const gy = (X, Z) => { const g = this.terrain.surfY(l.x + X * ca, Z); return Number.isFinite(g) ? g - l.y : null; };
    const h = (a, b) => { const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return v - Math.floor(v); };
    lumpLayout(T, d, i, l, (key, cz, rz, box) => {
      parts.push(lumpStone(key, l.r, cz, rz, { disp: D, tile: G.texM.rock, amp: G.disp.lump, box, gy }));
      // rubble: 0-2 small stones at the foot, in front / behind (below the circle: never where the tyre rides)
      for (let q = 0, nq = Math.floor(h(key, 1) * 2.6); q < nq; q++) {
        const sc = 0.28 + 0.22 * h(key, 2 + q), side = h(key, 5 + q) < 0.5 ? -1 : 1;
        parts.push(lumpStone(key * 13 + q + 1, l.r, cz + (h(key, 8 + q) - 0.5) * rz * 1.4, rz * 0.6, { disp: D, tile: G.texM.rock, amp: G.disp.lump * 0.5, box: true, gy, sub: true,
          scale: sc, cx: side * l.r * (0.85 + 0.35 * h(key, 11 + q)), cy: -l.r + sc * l.r * 0.55, NR: 8, NL: 14 }));
      }
    });
    const nv = parts.reduce((a, q) => a + q.pos.length / 3, 0), pos = new Float32Array(3 * nv), idx = [], cav = new Float32Array(nv), pid = new Uint16Array(nv);
    let o = 0;
    parts.forEach((q, pi) => { pos.set(q.pos, 3 * o); cav.set(q.cav, o); pid.fill(pi, o, o + q.pos.length / 3); for (const k of q.idx) idx.push(k + o); o += q.pos.length / 3; });
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); groundAttrs(geo, nv);
    geo.setIndex(idx); geo.computeVertexNormals(); geo.computeBoundingSphere();
    // stones read apart from rock ground (same rock class under them): boulder art blended with rock per stone (gw.x), each stone its
    // own tone / hue (± 14 %, warm / cool) on a lighter base (S.lift), weathered tops; contact AO: darker toward the drawn ground
    // (S.ao within S.aoH m + 0.2 r of it) and on the underside, so every stone sits IN the ground with a dark seam at its base
    const S = G.strip, A = geo.attributes, N = A.normal.array;
    for (let k = 0; k < nv; k++) {
      const p = pid[k], tone = S.lift * (1 + S.tone * (h(i * 31 + p, 21) * 2 - 1)), warm = (h(i * 31 + p, 22) - 0.5) * S.hue, mix = clamp(0.25 + 0.6 * h(i * 31 + p, 23), 0, 1);
      const X = pos[3 * k], Y = pos[3 * k + 1], Z = pos[3 * k + 2], g = gy(X, Z), above = g == null ? 1 : Y - g;
      const ao = lerp(S.ao, 1, clamp(above / (S.aoH + 0.2 * l.r), 0, 1) ** 0.7) * (1 - 0.25 * Math.max(0, -N[3 * k + 1]));
      const y = Y / l.r, sh = tone * ao * (0.7 + 0.3 * clamp(y * 0.7 + 0.7, 0, 1)) * (1 + 0.24 * Math.min(0, cav[k]) + 0.08 * Math.max(0, cav[k])) * (1 + 0.14 * fbm(X * 2, Y * 2, Z * 2, i + 3, 2)) * (1 + 0.08 * Math.max(0, N[3 * k + 1]));
      const r = t.r * sh * (1 + warm), gg = t.g * sh, b = t.b * sh * (1 - warm);
      A.gcA.setXYZ(k, r, gg, b); A.gcB.setXYZ(k, r * 0.96, gg * 0.96, b * 0.96); A.gw.setXY(k, mix, clamp(1 + 0.12 * cav[k], 0.85, 1.12));
    }
    const m = new THREE.Mesh(geo, this._gmat('boulder', 'rock', true)); m.castShadow = m.receiveShadow = true;
    return m;
  }
  /** Step 6c relief patches (relief.js: bedded rock rows, boulder fields, rock ledges / lips, roots): one mesh per patch, built
   *  from the physics height grid itself (reliefMesh: a fan per cell, sub-cells where the surface twists: within
   *  TUNING.relief.meshTol of the collider) on the lane surface it stands on (Terrain.surfY0). What is drawn = what a tyre
   *  touches; the same geometry on every graphics tier. Rows / fields: boulder art blended with rock, one tone per stone,
   *  contact AO toward the ground; ledges: the rock class; roots: bark. Vertices at ground level sit `sink` under it (no
   *  z-fight with the trail top); a front skirt closes rocks cut by the near rim. */
  _reliefMeshes(level) {
    this.reliefObjs = [];
    const RL = level.relief; if (!RL || !RL.patches.length) return;
    const TR = this.terrain, T = TR.trail, rim = T.rim ?? 2.85, G = TUNING.render.gl, S = G.relief, ST = G.strip;
    const hh = (a, b) => { const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return v - Math.floor(v); };
    const runAt = x => { for (const g of TR.ground) { const b = g.base; if (b.length > 1 && x >= b[0][0] && x <= b[b.length - 1][0]) return g.surface; } return 'rock'; };
    RL.patches.forEach((P, pi) => {
      const M = reliefMesh(P, rim), n0 = M.nv; if (!n0) return;
      const rocky = !!P.surface, root = P.kind === 'root', name = runAt((P.x0 + P.x1) / 2);
      // near-rim skirt: boundary-row vertices with height, joined along x down to the ground line
      const edge = []; for (let k = 0; k < n0; k++) if (M.z[k] >= rim - 1e-5) edge.push(k);
      edge.sort((a, b) => M.x[a] - M.x[b]);
      const sk = []; for (let k = 0; k < edge.length - 1; k++) if (M.h[edge[k]] > 1e-4 || M.h[edge[k + 1]] > 1e-4) sk.push(edge[k], edge[k + 1]);
      const nv = n0 + 2 * sk.length, pos = new Float32Array(3 * nv), hv = new Float32Array(nv), idv = new Uint16Array(nv), idx = Array.from(M.idx);
      for (let k = 0; k < n0; k++) {
        const x = M.x[k], z = M.z[k], h = M.h[k], y0 = TR.surfY0(x, z);
        pos[3 * k] = x; pos[3 * k + 1] = y0 + (h > 1e-4 ? h : -S.sink); pos[3 * k + 2] = z; hv[k] = h; idv[k] = M.id[k];
      }
      for (let q = 0, k = n0; q < sk.length; q += 2, k += 4) {           // skirt quad: top a, b (copies: own normals) + feet
        const a = sk[q], b = sk[q + 1];
        for (let e = 0; e < 2; e++) {
          const v = e ? b : a, o = 3 * (k + 2 * e);
          pos[o] = M.x[v]; pos[o + 1] = pos[3 * v + 1]; pos[o + 2] = rim; hv[k + 2 * e] = M.h[v]; idv[k + 2 * e] = M.id[v];
          pos[o + 3] = M.x[v]; pos[o + 4] = pos[3 * v + 1] - Math.max(M.h[v], 0) - S.skirt; pos[o + 5] = rim + 0.01; hv[k + 2 * e + 1] = 0; idv[k + 2 * e + 1] = M.id[v];
        }
        idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
      }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setIndex(idx); geo.computeVertexNormals(); geo.computeBoundingSphere();
      const N = geo.attributes.normal.array, col = new Float32Array(3 * nv);
      const cls = root ? 'log1' : 'rock', t = this.art ? this._tint(rocky ? 'rock' : name, root ? 'rock' : 'rock') : this._surfCol(rocky ? 'rock' : name);
      // roots: bark (texture A, multiplier ~1 like the logs) blended with the run's own soil texture (B) in patches + on the low flanks
      const sCls = root ? surfClass(name)[0] : null, soilA = root ? this._surfCol(name) : null, soilT = root && this.art ? this._tint(name, sCls) : null;
      if (this.art) groundAttrs(geo, nv);
      const A = geo.attributes, rootC = lin(S.rootCol);
      for (let k = 0; k < nv; k++) {
        const key = pi * 131 + idv[k], h = hv[k], X = pos[3 * k], Y = pos[3 * k + 1], Z = pos[3 * k + 2];
        const tone = rocky ? ST.lift * (1 + ST.tone * (hh(key, 21) * 2 - 1)) : root ? 1 : S.ledgeLift, warm = rocky ? (hh(key, 22) - 0.5) * ST.hue : 0;
        const ao = lerp(rocky ? ST.ao : S.ao, 1, clamp(h / (S.aoH + 0.2 * P.hmax), 0, 1) ** 0.7);
        const sh = tone * ao * (1 + 0.12 * fbm(X * 2, Y * 2, Z * 2, pi + 3, 2)) * (1 + 0.08 * Math.max(0, N[3 * k + 1]));
        let rc = rootC, ks = 0;
        if (root) { ks = clamp(S.rootSoil[0] + S.rootSoil[1] * fbm(X * 1.3, 0, Z * 1.7, pi + 9, 2) + S.rootSoil[2] * (1 - clamp(h / Math.max(0.01, P.hmax), 0, 1)), 0, 1);   // soil share: low flanks + patches along it
          rc = this._rcT || (this._rcT = new THREE.Color()); rc.copy(rootC).lerp(soilA, ks); }
        const r = (root ? rc.r : t.r) * sh * (1 + warm), g = (root ? rc.g : t.g) * sh, b = (root ? rc.b : t.b) * sh * (1 - warm);
        col[3 * k] = r; col[3 * k + 1] = g; col[3 * k + 2] = b;
        if (this.art && root) { const bk = S.rootBark * sh; A.gcA.setXYZ(k, bk, bk * 0.93, bk * 0.86); A.gcB.setXYZ(k, soilT.r * sh * S.rootLift, soilT.g * sh * S.rootLift, soilT.b * sh * S.rootLift); A.gw.setXY(k, ks, 1); A.guv.setXY(k, Z / G.texM.log1, X / G.texM.log1); }
        else if (this.art) { A.gcA.setXYZ(k, r, g, b); A.gcB.setXYZ(k, r * 0.96, g * 0.96, b * 0.96); A.gw.setXY(k, rocky ? clamp(0.25 + 0.6 * hh(key, 23), 0, 1) : 0, 1); A.guv.setXY(k, Z / G.texM.log1, X / G.texM.log1); }
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const mat = !this.art ? this.rockMat : root ? this._gmat('log1', sCls) : rocky ? this._reliefMat() : this._gmat('rock', 'rock', true);
      const m = new THREE.Mesh(geo, mat); m.castShadow = !root; m.receiveShadow = true;   // a 3-5 cm root's sun shadow read as a black line across the trail
      m.userData = { kind: 'relief', patch: pi, n0, cls };
      this.reliefObjs.push(m); this.world.add(m);
    });
  }
  /** Bedded-rock material (rows / fields): boulder art over rock, triplanar, FLAT shaded: every cell of the physics grid reads
   *  as a chipped facet (smooth normals turned a row of stones into one rounded tube). */
  _reliefMat() {
    let m = this._gmats.get('relief');
    if (!m) { const G = TUNING.render.gl, M = G.texM, K = G.nrmK; m = groundMaterial(this.art.ground, 'boulder', 'rock', M.boulder, M.rock, { normal: G.nrm * ((K.boulder ?? 1) + (K.rock ?? 1)) / 2 * 1.2, tri: true, flat: true });
      this._gmats.set('relief', m); this._stochSet(m); if (this.stutter) this.stutter.note('mat relief'); }
    return m;
  }
  /** Seat a boulder on the drawn ground: the physics circle rests on the 2D ground profile, the 3D lanes can dip a few cm below
   *  it (camber, lanes, berm) -> underside vertices (below the centre − 0.3 r, never the top half a tyre climbs) that float above
   *  the drawn ground at their (x, z) by < 0.2 m + 0.4 r (lumps, chipped underside) drop onto it (− seatIn m): a settled foot instead of a gap. Rest shape kept for re-seats. */
  _seatBoulder(o, l) {
    const P = o.geometry.attributes.position, rest = o.userData.rest || (o.userData.rest = Float32Array.from(P.array)), A = P.array;
    const c = Math.cos(l.a), s = Math.sin(l.a), sink = TUNING.render.gl.seatIn;
    for (let k = 0; k < P.count; k++) {
      const px = rest[3 * k], py = rest[3 * k + 1], z = rest[3 * k + 2], wx = l.x + px * c - py * s, wy = l.y + px * s + py * c;
      A[3 * k] = px; A[3 * k + 1] = py;
      if (wy > l.y - 0.3 * l.r) continue;
      const g = this._groundAt(wx, z) - sink;
      if (wy > g && wy - g < 0.2 + 0.4 * l.r) { const dy = g - wy;   // beyond: a real overhang (ledge, drop) stays as built
        A[3 * k] = px + dy * s; A[3 * k + 1] = py + dy * c; }   // world −y in the local frame
    }
    P.needsUpdate = true; creaseNormals(o.geometry); o.geometry.computeBoundingSphere();
  }
  /** Contact-shadow blob: a ground-hugging grid (nx x nz) with the soft blob texture, dark, drawn over the terrain. */
  _blob(nx, nz, op, parent = this.world) {
    const geo = new THREE.PlaneGeometry(1, 1, nx, nz), m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x000000, map: this.blobTex || (this.blobTex = blobTexture()),
      transparent: true, opacity: op, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, toneMapped: false, forceSinglePass: true }));   // one pass: three draws a transparent DoubleSide twice (back, front) and re-derives its program each time
    m.frustumCulled = false; m.renderOrder = 1; m.userData = { nx, nz, x: Infinity, y: Infinity, a: Infinity }; parent.add(m);
    return m;
  }
  /** Lay blob b on the drawn ground: centre (x, z), half sizes hx (along x) / hz (z), yaw (rad), opacity. It ends at the trail rim:
   *  past it the grid would hang down the front face as thin dark triangles (its rows are coarser than the drop). */
  /** Lay a contact-shadow blob (centre x, z; half sizes hx, hz; yaw) on the drawn ground. The grid is WORLD-anchored (vertices on a
   *  fixed lattice of cell cx x cz, kept while the blob fits; the texture moves through it by uv): a grid that moved with the truck
   *  re-sampled a sharp step / bump at new points every frame, its flat cells cut into the ground there and the hidden part
   *  jumped (flicker while crawling). Each vertex sits on the HIGHEST drawn ground round it (its cell's corners + centre): the
   *  cells never sink into an edge. */
  _blobPlace(b, x, z, hx, hz, yaw, op) {
    const D = b.userData.pc || (b.userData.pc = {}), rv = this.terrain.rutVer;   // unchanged placement (parked): keep the grid
    b.material.opacity = op; b.visible = op > 0.01;
    if (D.T === this.terrain && D.x === x && D.z === z && D.hx === hx && D.hz === hz && D.a === yaw && D.rv === rv) return;
    const P = b.geometry.attributes.position, T = b.geometry.attributes.uv, { nx, nz } = b.userData, c = Math.cos(yaw), s = Math.sin(yaw), rim = this.terrain.trail.rim ?? 2.85;
    const ex = Math.abs(hx * c) + Math.abs(hz * s), ez = Math.abs(hx * s) + Math.abs(hz * c);
    // lattice cells: kept while nx (nz) cells still cover the box with a cell to spare, else re-sized (1 cm steps, 15 % slack)
    if (!D.cx || nx * D.cx < 2 * ex + D.cx || D.cx > 2.2 * ex / (nx - 1)) D.cx = Math.ceil(2 * ex / (nx - 1) * 1.15 * 100) / 100;
    if (!D.cz || nz * D.cz < 2 * ez + D.cz || D.cz > 2.2 * ez / (nz - 1)) D.cz = Math.ceil(2 * ez / (nz - 1) * 1.15 * 100) / 100;
    const cx = D.cx, cz = D.cz, X0 = Math.floor((x - ex) / cx) * cx, Z0 = Math.floor((z - ez) / cz) * cz;
    const reuseH = D.T === this.terrain && D.rv === rv && D.X0 === X0 && D.Z0 === Z0 && D.cx2 === cx && D.cz2 === cz;   // same lattice: heights stand
    D.T = this.terrain; D.x = x; D.z = z; D.hx = hx; D.hz = hz; D.a = yaw; D.rv = rv; D.X0 = X0; D.Z0 = Z0; D.cx2 = cx; D.cz2 = cz;
    const G = (X, Z) => this._groundAt(X, clamp(Z, -rim, rim));
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const X = X0 + i * cx, Zw = Z0 + j * cz, Z = clamp(Zw, -rim, rim), k = j * (nx + 1) + i, dx = X - x, dz = Zw - z;
      const u = dx * c + dz * s, w = -dx * s + dz * c;
      T.setXY(k, 0.5 + u / (2 * hx), 0.5 - w / (2 * hz));               // unclamped z: the texture stays put where a vertex stops at the rim
      if (!reuseH) { const a = cx / 2, e = cz / 2; P.setXYZ(k, X, Math.max(G(X, Zw), G(X - a, Zw - e), G(X + a, Zw - e), G(X - a, Zw + e), G(X + a, Zw + e)) + 0.015, Z); }
    }
    T.needsUpdate = true; if (!reuseH) P.needsUpdate = true; b.material.opacity = op; b.visible = op > 0.01;
  }
  _lumpGeo(geo, ms, surface) {
    const nv = ms.reduce((a, m) => a + (m.NR + 1) * m.NL, 0), pos = new Float32Array(nv * 3), col = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), idx = [];
    const c = this._surfCol(surface), dk = c.clone().multiplyScalar(0.6);
    let o = 0;
    for (const m of ms) {
      const { V, NR, NL } = m;
      for (let i = 0; i < (NR + 1) * NL; i++) {
        const k = o + i; pos[3 * k] = V[3 * i]; pos[3 * k + 1] = V[3 * i + 1]; pos[3 * k + 2] = V[3 * i + 2];
        const q = m.G[i] ? dk : c; col[3 * k] = q.r; col[3 * k + 1] = q.g; col[3 * k + 2] = q.b; uv[2 * k] = V[3 * i] + V[3 * i + 2]; uv[2 * k + 1] = V[3 * i + 1];
      }
      for (let j = 0; j < NR; j++) for (let k = 0; k < NL; k++) {
        const k1 = (k + 1) % NL, a = o + j * NL + k, b = o + j * NL + k1, c2 = o + (j + 1) * NL + k1, d = o + (j + 1) * NL + k;
        idx.push(a, d, c2, a, c2, b);
      }
      o += (NR + 1) * NL;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals(); geo.computeBoundingSphere();
  }
  /** Bridges (built at setLevel): per bridge G.deck.variants InstancedMeshes of deck planks (gl-detail boardsGeometry: real
   *  ≈ 22 cm boards across the trail on the physics plank, tops never above it), the 4 physics entry / exit posts (static ground fixtures:
   *  exact boxes, plank_v grain along the post), middle posts riding their plank (bound once, like 2.5D) and sagging rope rails
   *  through the post tops (instanced segments; a span stretched > 1.6x its rest length = snapped, hidden). */
  _bridges(level) {
    this.bridgeObjs = [];
    const G = TUNING.render.gl, W = DECK_W, BR = level.bridges || [];
    const art = this.art, deckOf = def => (def.wood === 'grey' ? 'plank_v' : 'plank_h');   // level data: bridge wood brown (default) | grey
    const postM = art ? this._gmat('plank_v', 'plank_v') : new THREE.MeshLambertMaterial({ color: lin('#4a3420'), map: this.tex });
    const ropeM = new THREE.MeshLambertMaterial({ color: lin('#b8966a') }), unit = new THREE.CylinderGeometry(1, 1, 1, 5, 1);
    BR.forEach((def, bi) => {
      const ax = def.from[0], ay = def.from[1], bx = def.to[0], by = def.to[1], span = Math.hypot(bx - ax, by - ay);
      const n = def.planks ?? Math.max(6, Math.round(span / 0.9)), t = def.thickness ?? 0.14, hw = span / n / 2;   // ≈ physics (sag adds < 0.3 %)
      const pk = deckOf(def), deckM = art ? this._gmat(pk, pk) : new THREE.MeshLambertMaterial({ color: lin(def.wood === 'grey' ? '#6e6a62' : '#7a5b3a'), map: this.tex });
      // deck = real boards (gl-detail boardsGeometry, ≈ G.board m wide, across the trail) on the physics planks; G.deckVar variants
      // (board pick / jitter) cycled plank by plank so the pattern doesn't repeat every plank; boards get a stronger normal map
      const DK = G.deck, boardM = art ? this._deckMat(pk) : deckM, decks = [];
      for (let v = 0; v < DK.variants; v++) {
        const geo = boardsGeometry(hw, t / 2, W, { seed: v + bi * 7, tile: G.texM[pk], seams: DK.seams[pk], vert: pk === 'plank_v', board: DK.board, gap: DK.gap, chamfer: DK.chamfer });
        const m = new THREE.InstancedMesh(geo, boardM, Math.ceil((n + 2) / DK.variants) + 1);
        m.count = 0; m.frustumCulled = false; m.castShadow = m.receiveShadow = true; m.userData = { kind: 'plank', bridge: bi, variant: v };
        decks.push(m);
      }
      const deck = decks[0];
      const posts = [];
      for (const [px, py] of [[ax, ay], [bx, by]]) for (const sd of [-1, 1]) {   // physics: BoxShape(0.09, 0.7) at (px ± 0.15, py + 0.55)
        const m = new THREE.Mesh(postGeometry(0.09, 0.7, 0.09, posts.length + bi * 4), postM);
        m.position.set(px + (px === ax ? 0.15 : -0.15), py + 0.55, sd * (W + 0.02)); m.castShadow = m.receiveShadow = true;
        m.userData = { kind: 'post', bridge: bi, x: m.position.x, y: m.position.y, hx: 0.09, hy: 0.7 };
        posts.push(m); this.world.add(m);
      }
      const xa = ax + 0.15, xb = bx - 0.15, nm = Math.max(1, Math.round((xb - xa) / 3.5)), mids = [];
      for (let k = 1; k < nm; k++) for (const sd of [-1, 1]) {
        const m = new THREE.Mesh(postGeometry(0.075, 0.55, 0.075, 9 + k * 2 + sd), postM); m.castShadow = true; m.userData = { kind: 'midpost', k, sd };
        mids.push(m); this.world.add(m);
      }
      const rails = new THREE.InstancedMesh(unit, ropeM, 2 * (nm + 1) * 6); rails.count = 0; rails.frustumCulled = false; rails.userData.kind = 'rail';
      this.world.add(...decks, rails);
      const appr = [this._approach(def, ax, ay, 1, pk, deckM), this._approach(def, bx, by, -1, pk, deckM)];
      this.bridgeObjs.push({ def, deck, decks, posts, mids, rails, xa, xb, nm, bind: null, appr });
      this._gorgeWall(def);
    });
  }
  /** Bridge approach piece (visual): a timber slab over each deck end. Physics fills an abutment under the first BRIDGE.abut m
   *  of the span, flush with the UNLOADED deck (abutGround), and the end plank swings under load: drawn alone, the deck sank
   *  into that fill. The slab covers the bank end (pre m onto the bank) + the abutment; its top follows max(fill, the swinging
   *  plank top) per x every frame = the surface a tyre actually rides there, so the deck end meets it seamlessly. Boards
   *  across the trail in the bridge's own plank pack; a deep end face reads as the abutment sill. dir +1 = entry, −1 = exit. */
  _approach(def, ex, ey, dir, pk, mat) {
    const A = BRIDGE.abut, pre = 0.5, W = DECK_W - 0.02, NX = 13, dep = 0.32, x0 = ex - dir * pre, x1 = ex + dir * A;
    const xs = [], ground = [];
    for (let i = 0; i < NX; i++) { const x = x0 + (x1 - x0) * i / (NX - 1); xs.push(x); const y = this.terrain.surfY(x, 0); ground.push(Number.isFinite(y) ? y : ey); }
    // vertices: top strip (far, near per x), near side (top, bottom), far side (top, bottom), inner end cap (4), bank end cap (4)
    const n = NX * 6 + 8, pos = new Float32Array(3 * n), idx = [];
    for (let i = 0; i + 1 < NX; i++) {
      const t = 2 * i, s1 = 2 * NX + 2 * i, s2 = 4 * NX + 2 * i;
      if (dir > 0) idx.push(t, t + 1, t + 2, t + 2, t + 1, t + 3, s1, s1 + 1, s1 + 2, s1 + 2, s1 + 1, s1 + 3, s2, s2 + 2, s2 + 1, s2 + 1, s2 + 2, s2 + 3);
      else idx.push(t, t + 2, t + 1, t + 2, t + 3, t + 1, s1, s1 + 2, s1 + 1, s1 + 1, s1 + 2, s1 + 3, s2, s2 + 1, s2 + 2, s2 + 1, s2 + 3, s2 + 2);
    }
    const c0 = 6 * NX, c1 = c0 + 4;
    idx.push(c0, c0 + 1, c0 + 2, c0, c0 + 2, c0 + 3, c1, c1 + 2, c1 + 1, c1, c1 + 3, c1 + 2);
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)); geo.setIndex(idx);
    if (this.art) {
      groundAttrs(geo, n); const U = geo.attributes.guv, C = geo.attributes.gcA, B = geo.attributes.gcB, Wt = geo.attributes.gw, V = pk === 'plank_v';
      const set = (k, u, v, sh) => { U.setXY(k, u, v); C.setXYZ(k, sh, sh, sh); B.setXYZ(k, sh, sh, sh); Wt.setXY(k, 0, 1); };
      for (let i = 0; i < NX; i++) {
        const x = xs[i];
        for (const sd of [0, 1]) { const z = sd ? W : -W; set(2 * i + sd, V ? x : z, V ? z : x, 1); }
        set(2 * NX + 2 * i, x, 0, 0.6); set(2 * NX + 2 * i + 1, x, -dep, 0.6);       // near side (u = x, v = y)
        set(4 * NX + 2 * i, x + 3, 0, 0.55); set(4 * NX + 2 * i + 1, x + 3, -dep, 0.55);
      }
      for (let k = 0; k < 4; k++) { set(c0 + k, [W, -W, -W, W][k], [0, 0, -dep, -dep][k], 0.5); set(c1 + k, [W, -W, -W, W][k], [0, 0, -dep, -dep][k], 0.5); }
    }
    const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; m.frustumCulled = false;
    m.userData = { kind: 'approach', dir, xs, ground, W, dep, NX };
    this.world.add(m);
    this._approachTop(m, null);
    return m;
  }
  /** Approach slab top per x: the abutment fill / bank ground (static) or the deck plank top under load, whichever is higher. */
  _approachTop(m, PL) {
    const { xs, ground, W, dep, NX, dir } = m.userData, P = m.geometry.attributes.position, lift = 0.012;
    const ends = PL && PL.length ? (dir > 0 ? PL.slice(0, 3) : PL.slice(-3).reverse()) : [];
    const topAt = x => { let y = -Infinity;
      for (const Q of ends) { const c = Math.cos(Q.a), sn = Math.sin(Q.a), s = (x - Q.x + sn * Q.hh) / (Math.abs(c) > 1e-3 ? c : 1e-3);
        if (s >= -Q.hw - 1e-3 && s <= Q.hw + 1e-3) y = Math.max(y, Q.y + sn * s + c * Q.hh); }
      return y; };
    const ty = []; for (let i = 0; i < NX; i++) ty.push(Math.max(ground[i], topAt(xs[i])) + lift);
    for (let i = 0; i < NX; i++) {
      const x = xs[i], y = ty[i];
      P.setXYZ(2 * i, x, y, -W); P.setXYZ(2 * i + 1, x, y, W);
      P.setXYZ(2 * NX + 2 * i, x, y, W); P.setXYZ(2 * NX + 2 * i + 1, x, y - dep, W);
      P.setXYZ(4 * NX + 2 * i, x, y, -W); P.setXYZ(4 * NX + 2 * i + 1, x, y - dep, -W);
    }
    const c0 = 6 * NX, c1 = c0 + 4, xi = xs[NX - 1], yi = ty[NX - 1], xo = xs[0], yo = ty[0], f = dir > 0;
    // inner end (faces the span) and bank end (buried): winding by facing
    const capI = !f ? [[xi, yi, W], [xi, yi, -W], [xi, yi - dep, -W], [xi, yi - dep, W]] : [[xi, yi, -W], [xi, yi, W], [xi, yi - dep, W], [xi, yi - dep, -W]];
    const capO = f ? [[xo, yo, -W], [xo, yo, W], [xo, yo - dep, W], [xo, yo - dep, -W]] : [[xo, yo, W], [xo, yo, -W], [xo, yo - dep, -W], [xo, yo - dep, W]];
    capI.forEach((q, k) => P.setXYZ(c0 + k, ...q)); capO.forEach((q, k) => P.setXYZ(c1 + k, ...q));
    P.needsUpdate = true; m.geometry.computeVertexNormals(); m.geometry.computeBoundingSphere();
  }
  /** Winch anchors (level data: kind tree | post) at the far trail side (2.5D zA), + the winch rope (one stretched cylinder,
   *  drum -> hooked anchor, yellow while hooked / tight). Tree: tapered bark trunk + a dark crown of lumpy spheres + strap. */
  _anchors(level) {
    this.anchorObjs = [];
    const T = this.terrain.trail, zA = ropeRowZ(T), zR = ropeEndZ(T), art = this.art;
    const bark = art ? this._gmat('log1', 'log1') : null, postM = art ? this._gmat('plank_v', 'plank_v') : new THREE.MeshLambertMaterial({ color: lin('#5b4026'), map: this.tex });
    const crownM = new THREE.MeshLambertMaterial({ color: lin('#2f5a2a'), flatShading: true }), strapM = new THREE.MeshLambertMaterial({ color: lin('#e2742a') });
    const steelM = new THREE.MeshStandardMaterial({ color: lin('#6d6a64'), metalness: 0.7, roughness: 0.45 });
    // the ring = the rope's end (ropeEndZ, shared with the physics rope): a steel ring lying in the rope's x-z plane, centred on
    // (a.x, a.y, zR), held by a bolt (post) or a strap tab (tree) from the post / trunk face
    const ringAt = (g, a, z0, tabM, tab) => {
      const RR = 0.075, ring = new THREE.Mesh(new THREE.TorusGeometry(RR, 0.017, 8, 20), steelM); ring.rotation.x = Math.PI / 2; ring.position.set(a.x, a.y, zR); g.add(ring);
      const L = zR - RR - z0 + 0.02, sh = tab ? new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.012, L), tabM) : new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, L, 8), tabM);
      if (!tab) sh.rotation.x = Math.PI / 2;
      sh.position.set(a.x, a.y, z0 + L / 2 - 0.02); g.add(sh);
    };
    for (const a of level.anchors || []) {
      const gy = this.terrain.surfY(a.x, zA), g = new THREE.Group(); g.userData = { kind: 'anchor', x: a.x, y: a.y };
      if (a.kind === 'tree') {
        const top = Math.max(a.y + 1.6, gy + 2.8), H = top - gy + 0.12, tr = new THREE.CylinderGeometry(0.15, 0.26, H, 12, Math.max(2, Math.round(H / 0.3)));
        if (art) { groundAttrs(tr, tr.attributes.position.count); const P = tr.attributes.position, A = tr.attributes;
          for (let k = 0; k < P.count; k++) { A.guv.setXY(k, Math.atan2(P.getZ(k), P.getX(k)) * 0.2, P.getY(k)); A.gcA.setXYZ(k, 0.9, 0.9, 0.9); A.gcB.setXYZ(k, 0.9, 0.9, 0.9); A.gw.setXY(k, 0, 1); } }
        const trunk = new THREE.Mesh(tr, bark || new THREE.MeshLambertMaterial({ color: lin('#5a3f27'), map: this.tex })); trunk.position.set(a.x, gy - 0.12 + H / 2, zA);
        g.add(trunk);
        const k = (a.x * 7.13) % 1;
        for (const [dx, dy, r, dz] of [[0, 0.5, 1.2, 0], [-0.85, 0.05, 0.85, 0.3], [0.9, 0.1 + 0.2 * k, 0.85, -0.3], [0.15, 1.35, 0.85, 0.1], [-0.3, 0.75, 0.6, 0.5]]) {
          const c = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), crownM); c.position.set(a.x + dx, top + dy, zA + dz); g.add(c);
        }
        const s = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.08, 14, 1, true), strapM); s.position.set(a.x, a.y, zA); g.add(s);
        ringAt(g, a, zA + 0.25, strapM, true);
      } else {
        const h = a.y + 0.25 - (gy - 0.1), m = new THREE.Mesh(postGeometry(0.11, h / 2, 0.11, a.x), postM); m.position.set(a.x, gy - 0.1 + h / 2, zA); g.add(m);
        ringAt(g, a, zA + 0.11, steelM, false);
      }
      g.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
      this.world.add(g); this.anchorObjs.push(g);
    }
    this.rope = this._cable(); this.rope.userData.zA = zR; this.rope.userData.kind = 'rope'; this.world.add(this.rope); this.world.add(this.rope.userData.end);
  }
  /** Old steel cable (TUNING gl.cable): instanced segments, MeshStandard with the code-built strand map + normal map (cableTex);
   *  the texture runs along the cable by arc length (per-instance aS = arc length at the segment centre, so the lay never
   *  restarts at a joint), grime per segment (instance colour). userData.end = hook + faded red tag at the anchor end. */
  _cable() {
    const C = TUNING.render.gl.cable, tx = this._cableTx || (this._cableTx = cableTex()), geo = new THREE.CylinderGeometry(1, 1, 1, 8, 1);
    const aS = new THREE.InstancedBufferAttribute(new Float32Array(ROPE_N), 1).setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aS', aS);
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, map: tx.map, normalMap: tx.normal, normalScale: new THREE.Vector2(C.nrm, C.nrm), metalness: C.metal, roughness: C.rough });
    m.onBeforeCompile = sh => {
      sh.vertexShader = 'attribute float aS;\n' + sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
#ifdef USE_INSTANCING
  { float vv = (aS + (uv.y - 0.5) * length(instanceMatrix[1].xyz)) / ${C.lay.toFixed(4)};   // arc length / lay length
    #ifdef USE_MAP
    vMapUv.y = vv;
    #endif
    #ifdef USE_NORMALMAP
    vNormalMapUv.y = vv;
    #endif
  }
#endif`);
    };
    m.customProgramCacheKey = () => 'cable';
    const R = new THREE.InstancedMesh(geo, m, ROPE_N);
    for (let i = 0; i < ROPE_N; i++) { const k = 0.82 + 0.18 * h01r(i, 3); R.setColorAt(i, new THREE.Color(k, k * 0.985, k * 0.96)); }   // grime varies per segment
    R.userData.aS = aS; R.count = 0; R.frustumCulled = false; R.castShadow = true; R.visible = false;
    // hook (J: shank + bowl + eye, in its local frame: +y = up the cable toward the truck, the bowl catches the ring rim at the
    // origin) + a faded red tag tied on the cable just above it, hanging down
    const end = new THREE.Group(), steel = new THREE.MeshStandardMaterial({ color: lin(C.hook), metalness: 0.75, roughness: 0.5 }), H = C.hookR, t = H * 0.3;
    const bowl = new THREE.Mesh(new THREE.TorusGeometry(H, t, 6, 14, Math.PI * 1.25), steel); bowl.rotation.z = -Math.PI * 1.25; bowl.position.x = -H; end.add(bowl);
    const shank = new THREE.Mesh(new THREE.CylinderGeometry(t, t * 1.15, H * 3, 6), steel); shank.position.set(0, H * 1.5, 0); end.add(shank);
    const eye = new THREE.Mesh(new THREE.TorusGeometry(H * 0.45, t * 0.8, 6, 12), steel); eye.position.set(0, H * 3 + H * 0.4, 0); eye.rotation.y = Math.PI / 2; end.add(eye);
    const tag = new THREE.Mesh(new THREE.BoxGeometry(C.tag[0], C.tag[1], 0.003), new THREE.MeshStandardMaterial({ color: lin(C.tagCol), roughness: 0.92, metalness: 0 }));
    tag.position.set(0, 0, 0); end.add(tag); end.userData.tag = tag; end.userData.eyeY = H * 3 + H * 0.85;
    end.traverse(o => { if (o.isMesh) o.castShadow = true; }); end.visible = false; R.userData.end = end;
    return R;
  }
  /** Winch rope: a polyline of ROPE_N segments. Taut = the shortest path that stays on / above the drawn ground (trail.js
   *  ropeHull: upper convex hull of the ground + obstacle tops under the line: it bends over crests, trail edges, rocks and logs;
   *  the physics pull runs along the same hull's segment at the truck); slack (paid-out length past that path) sags as a parabola
   *  and lies on the ground where it reaches it. Yellow while pulling. */
  _rope(v) {
    const W = v.winch, R = this.rope; if (!R) return;
    const E = R.userData.end;
    R.visible = E.visible = !!(W && W.attached && !W.broken);
    if (!R.visible) { R.count = 0; return; }
    const P = this.ropePath(W, v.z || 0), M = this._pm || (this._pm = new THREE.Matrix4()), q = this._rq || (this._rq = new THREE.Quaternion());
    const p = this._rp || (this._rp = new THREE.Vector3()), s = this._rs || (this._rs = new THREE.Vector3()), A = this._ra2 || (this._ra2 = new THREE.Vector3()), U = this._ru2 || (this._ru2 = new THREE.Vector3(0, 1, 0));
    // hook: its bowl on the ring rim nearest the truck, shank up the last segment; the cable ends at the hook eye
    const C = TUNING.render.gl.cable, e = P[ROPE_N], f = P[ROPE_N - 1], ux = f[0] - e[0], uy = f[1] - e[1], uz = f[2] - e[2], ul = Math.hypot(ux, uy, uz) || 1;
    const Y = this._hy || (this._hy = new THREE.Vector3()), X = this._hx || (this._hx = new THREE.Vector3()), Z = this._hz || (this._hz = new THREE.Vector3());
    Y.set(ux / ul, uy / ul, uz / ul); Z.set(0, 1, 0).cross(Y); if (Z.lengthSq() < 1e-6) Z.set(0, 0, 1); Z.normalize(); X.crossVectors(Y, Z);   // hook plane = cable + up (seen from the side)
    // the ring rim nearest the truck (ring in the x-z plane) sits in the bottom of the bowl: hook origin = rim + X·H + Y·0.75H
    const hl = Math.hypot(Y.x, Y.z) || 1, rr = C.ringR, H = C.hookR, rx = e[0] + Y.x / hl * rr, rz = e[2] + Y.z / hl * rr, eyeY = E.userData.eyeY;
    const hx = rx + X.x * H + Y.x * 0.75 * H, hy = e[1] + X.y * H + Y.y * 0.75 * H, hz = rz + X.z * H + Y.z * 0.75 * H;
    M.makeBasis(X, Y, Z); M.setPosition(hx, hy, hz); E.matrixAutoUpdate = false; E.matrix.copy(M);
    const end = this._rEnd || (this._rEnd = [0, 0, 0]); end[0] = hx + Y.x * eyeY; end[1] = hy + Y.y * eyeY; end[2] = hz + Y.z * eyeY;
    { const tg = E.userData.tag, k = C.tagAt; tg.position.set(0, eyeY + k, 0);   // tag: tied on the cable, hangs straight down (world), faces the camera
      tg.matrixAutoUpdate = false; const g = this._tgm || (this._tgm = new THREE.Matrix4()), inv = this._tgi || (this._tgi = new THREE.Matrix4());
      g.makeTranslation(hx + Y.x * (eyeY + k), hy + Y.y * (eyeY + k) - C.tag[1] / 2 - 0.006, hz + Y.z * (eyeY + k) + 0.02); g.multiply(this._tgr || (this._tgr = new THREE.Matrix4().makeRotationZ(0.18)));
      tg.matrix.copy(inv.copy(M).invert().multiply(g)); }
    const aS = R.userData.aS.array; let arc = 0;
    for (let i = 0; i < ROPE_N; i++) {
      const a = P[i], b = i === ROPE_N - 1 ? end : P[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], d = Math.hypot(dx, dy, dz) || 1e-3;
      p.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2); A.set(dx / d, dy / d, dz / d); q.setFromUnitVectors(U, A); s.set(ROPE_R, d + ROPE_R, ROPE_R);
      R.setMatrixAt(i, M.compose(p, q, s)); aS[i] = arc + d / 2; arc += d;
    }
    R.count = ROPE_N; R.instanceMatrix.needsUpdate = true; R.userData.aS.needsUpdate = true;
  }
  /** Rope polyline (ROPE_N + 1 points [x, y, z]) from the winch state (mount mx/my at truck z mz -> anchor ax/ay at the anchor
   *  row z, paid-out length W.length). Exposed for tests. */
  ropePath(W, mz) {
    const N = ROPE_N, zA = this.rope ? this.rope.userData.zA : 0, out = this._rpath || (this._rpath = Array.from({ length: N + 1 }, () => [0, 0, 0]));
    const dxz = Math.hypot(W.ax - W.mx, zA - mz) || 1e-3, g = this._rg || (this._rg = []), hu = ropeHull(W.my, W.ay, N, u => {
      const x = W.mx + (W.ax - W.mx) * u, z = mz + (zA - mz) * u;
      return Math.max(this._groundAt(x, z), this._obstTop(x, z)) + ROPE_R * 1.2;
    }, this._rhu || (this._rhu = []), g);
    for (let i = 0; i <= N; i++) { const u = i / N; out[i][0] = W.mx + (W.ax - W.mx) * u; out[i][2] = mz + (zA - mz) * u; }
    const H = hu.n;
    let Lh = 0, L2 = 0, k = 0, dX = W.ax - W.mx;
    for (let i = 1; i < H; i++) { const dy = hu[i][1] - hu[i - 1][1], du = hu[i][0] - hu[i - 1][0]; Lh += Math.hypot(du * dxz, dy); L2 += Math.hypot(du * dX, dy); }
    // W.length = the physics rope length, measured in x-y (Winch.path): the drawn rope sags exactly when the physics has slack
    const slack = Math.max(0, (W.length || 0) - L2), h = Math.min(6, Math.sqrt(3 * Lh * slack / 8));   // parabola sag of that extra length
    for (let i = 0; i <= N; i++) {
      const u = i / N; while (k < H - 2 && hu[k + 1][0] < u) k++;
      const a = hu[k], b = hu[Math.min(k + 1, H - 1)], t = b[0] > a[0] ? (u - a[0]) / (b[0] - a[0]) : 0;
      let y = a[1] + (b[1] - a[1]) * t - h * 4 * u * (1 - u);
      if (i > 0 && i < N) y = Math.max(y, g[i]);                       // slack lies on the ground
      out[i][1] = y;
    }
    return out;
  }
  /** Highest obstacle top at (x, z) for the rope: every log from its live physics pose (rock strip, boulder, wood log: circle
   *  r + 3 % (the drawn stones / bark stay within +2 %) over its z span) and the static rock polygons over their lane span. */
  _obstTop(x, z) {
    let y = -Infinity; const L = this._logsNow || [], D = this.logDefs || [], rim = this.terrain.trail.rim ?? 2.85;
    for (let i = 0; i < L.length; i++) {
      const l = L[i], d = D[i] || {}, R = l.r * 1.03, dx = x - l.x; if (Math.abs(dx) >= R) continue;
      const LW = (d.length || 2 * rim) / 2, z0 = d.z0 ?? -LW, z1 = d.z1 ?? LW; if (z < z0 - 0.05 || z > z1 + 0.05) continue;
      y = Math.max(y, l.y + Math.sqrt(R * R - dx * dx));
    }
    for (const poly of (this.level && this.level.polygons) || []) {
      const [za, zb] = poly.lane === 'near' ? [0, rim] : poly.lane === 'far' ? [-rim, 0] : [-rim, rim]; if (z < za || z > zb) continue;
      const P = poly.points;
      for (let k = 0; k < P.length; k++) { const a = P[k], b = P[(k + 1) % P.length]; if ((x - a[0]) * (x - b[0]) > 0 || a[0] === b[0]) continue; y = Math.max(y, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])); }
    }
    return y;
  }
  /** Static rock polygons (level `polygons`, physics chain loops on the ground body): extruded across their lane span (near =
   *  z 0..rim, far = −rim..0, both = the trail width), rock material (triplanar with art). */
  _polygons(level) {
    this.polyObjs = [];
    const rim = this.terrain.trail.rim ?? 2.85, mat = this.art ? this._gmat('rock', 'rock', true) : this.rockMat;
    for (const poly of level.polygons || []) {
      const [za, zb] = poly.lane === 'near' ? [0, rim] : poly.lane === 'far' ? [-rim, 0] : [-rim, rim];
      const g = new THREE.ExtrudeGeometry(new THREE.Shape(poly.points.map(p => new THREE.Vector2(p[0], p[1]))), { depth: zb - za, bevelEnabled: false });
      g.translate(0, 0, za);
      if (this.art) { const n = g.attributes.position.count; groundAttrs(g, n); const t = this._tint(poly.surface || 'rock', 'rock');
        for (let k = 0; k < n; k++) { g.attributes.gcA.setXYZ(k, t.r, t.g, t.b); g.attributes.gcB.setXYZ(k, t.r, t.g, t.b); g.attributes.gw.setXY(k, 0, 1); } }
      const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; m.userData = { kind: 'polygon' };
      this.world.add(m); this.polyObjs.push(m);
    }
  }
  /** Gorge under a bridge: the far side of the trail drops away there, so the view looked through to the sky haze. A far cliff
   *  wall (z just past the far valley floor, x over the span ± 1.5 m, from 8 m under the gorge floor up to where its top shows
   *  just under the deck on screen),
   *  rock displacement (z) + rock face material, shaded darker with depth. Visual only (no physics there). */
  _gorgeWall(def) {
    const T = this.terrain.trail, rim = T.rim ?? 2.85, z0 = -(rim + (T.dropW || 0.3) + 3), xa = def.from[0] - 1.5, xb = def.to[0] + 1.5 - z0 * C30;   // + the oblique shift (−z·cos30)
    let fy = Infinity; for (let x = def.from[0]; x <= def.to[0]; x += 0.5) { const y = this.terrain.surfY(x, 0); if (Number.isFinite(y)) fy = Math.min(fy, y); }
    if (!Number.isFinite(fy)) return;
    const yb = fy - (T.dropH || 8), yt = Math.min(def.from[1], def.to[1]) - 0.2 + z0 * S30,   // top seen just under the deck (oblique lift −z·sin30)
      nx = Math.max(2, Math.round((xb - xa) / 0.3)), ny = Math.max(2, Math.round((yt - yb) / 0.15));
    const rv = gorgeRivers([def], x => this.terrain.groundY(x))[0], wl = rv ? rv.y : -Infinity;   // its river: wet band at the waterline
    const geo = new THREE.PlaneGeometry(xb - xa, yt - yb, nx, ny); geo.translate((xa + xb) / 2, (yt + yb) / 2, z0);
    const P = geo.attributes.position, D = this.art && this.art.disp.rock, n = P.count;
    if (this.art) groundAttrs(geo, n);
    const t = this.art ? this._tint('rock', 'rock') : null;
    for (let k = 0; k < n; k++) {
      const x = P.getX(k), y = P.getY(k), edge = Math.min(1, Math.min(x - xa, xb - x) / 1.2);
      P.setZ(k, z0 + (D ? triDisp(D, x, y, z0, 0, 0, 1, 3, 1) * 0.5 : 0) - (1 - edge) * 0.6);
      if (this.art) { const wet = y > wl - 0.3 ? 1 - 0.5 * clamp(1 - (y - wl) / 0.45, 0, 1) : 0.5, sh = 0.55 * clamp((y - yb) / (yt - yb), 0.25, 1) * wet; geo.attributes.guv.setXY(k, x, y); geo.attributes.gcA.setXYZ(k, t.r * sh, t.g * sh, t.b * sh); geo.attributes.gcB.setXYZ(k, t.r * sh, t.g * sh, t.b * sh); geo.attributes.gw.setXY(k, 0, 1); }
    }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, this.art ? this._gmat('rock', 'rock') : this.faceMat); m.receiveShadow = true; m.userData.kind = 'gorge';
    this.world.add(m);
  }
  _planks(P) {
    const M = this._pm || (this._pm = new THREE.Matrix4()), q = this._pq || (this._pq = new THREE.Quaternion()), s = this._ps || (this._ps = new THREE.Vector3()), p = this._pp || (this._pp = new THREE.Vector3());
    const Z = this._pz || (this._pz = new THREE.Vector3(0, 0, 1)), one = this._p1 || (this._p1 = new THREE.Vector3(1, 1, 1));
    for (const B of this.bridgeObjs || []) for (const D of B.decks) D.count = 0;
    const lists = this._plk || (this._plk = []);
    for (const B of this.bridgeObjs || []) { const L = lists[B.deck.userData.bridge] || (lists[B.deck.userData.bridge] = []); L.length = 0; }
    for (let i = 0; i < P.length; i++) {
      const k = P[i], B = this.bridgeObjs && this.bridgeObjs[k.b]; if (!B) continue;
      const D = B.decks[lists[k.b].length % B.decks.length]; if (D.count >= D.instanceMatrix.count) continue;   // plank i -> variant i % n
      p.set(k.x, k.y, 0); q.setFromAxisAngle(Z, k.a);
      D.setMatrixAt(D.count++, M.compose(p, q, one)); lists[k.b].push(k);
    }
    for (const B of this.bridgeObjs || []) {
      for (const D of B.decks) D.instanceMatrix.needsUpdate = true;
      const PL = lists[B.deck.userData.bridge] || [], ya = B.def.from[1], yb = B.def.to[1];
      if (B.appr) for (const m of B.appr) this._approachTop(m, PL);
      // middle posts: bound once to the plank under their rest station (index + offset along it), then ride it
      if (!B.bind || B.bind.n !== PL.length) {
        B.bind = { n: PL.length, k: [] }; const sp = (B.xb - B.xa) / B.nm;
        for (let k = 1; k < B.nm; k++) { const x = B.xa + k * sp; let qi = -1, d = Infinity; for (let i = 0; i < PL.length; i++) { const e = Math.abs(PL[i].x - x); if (e < d) { d = e; qi = i; } }
          B.bind.k.push(qi >= 0 ? [qi, clamp((x - PL[qi].x) / Math.max(1e-6, Math.cos(PL[qi].a)), -PL[qi].hw, PL[qi].hw)] : null); }
      }
      const tops = [[B.xa, ya + 1.2]];
      B.bind.k.forEach((bk, k) => {
        const Q = bk && PL[bk[0]];
        for (const m of B.mids) if (m.userData.k === k + 1) {
          if (!Q) { m.visible = false; continue; }
          const c = Math.cos(Q.a), sn = Math.sin(Q.a), x = Q.x + c * bk[1] - sn * Q.hh, y = Q.y + sn * bk[1] + c * Q.hh;
          m.visible = true; m.position.set(x, y + 0.45, m.userData.sd * (DECK_W - 0.05)); m.rotation.set(0, 0, Q.a * 0.5);
          if (m.userData.sd > 0) tops.push([x, y + 0.95]);
        }
      });
      tops.push([B.xb, yb + 1.2]);
      // rope rails: 6 segments per span, parabolic sag 0.12 m; snapped (stretched) spans hidden
      let r = 0; const rest = (B.xb - B.xa) / B.nm, A = this._ra || (this._ra = new THREE.Vector3()), U = this._ru || (this._ru = new THREE.Vector3(0, 1, 0));
      for (const sd of [-1, 1]) for (let k = 0; k + 1 < tops.length; k++) {
        const [x0, y0] = tops[k], [x1, y1] = tops[k + 1], L = Math.hypot(x1 - x0, y1 - y0); if (L > rest * 1.6) continue;
        const z = sd * (DECK_W + 0.02), pt = u => [x0 + (x1 - x0) * u, y0 + (y1 - y0) * u - 0.48 * 0.25 * 4 * u * (1 - u) * Math.min(1, L / 3)];
        for (let g = 0; g < 6; g++) {
          const [px0, py0] = pt(g / 6), [px1, py1] = pt((g + 1) / 6), d = Math.hypot(px1 - px0, py1 - py0) || 1e-3;
          p.set((px0 + px1) / 2, (py0 + py1) / 2, z); A.set((px1 - px0) / d, (py1 - py0) / d, 0); q.setFromUnitVectors(U, A); s.set(0.018, d, 0.018);
          B.rails.setMatrixAt(r++, M.compose(p, q, s));
        }
      }
      B.rails.count = r; B.rails.instanceMatrix.needsUpdate = true;
    }
  }
  /** Exhaust outlet in the world: [point, unit direction it blows (backwards)]. Twin stacks: side 1 = right, -1 = left. */
  _pipe(side = 1) {
    const K = this.truck, m = K.root.matrixWorld, e = m.elements;
    const far = K.stack.twin && side < 0 && K.stack.xFar != null;     // staggered twin stacks (a kit model's smoke.xFar / yFar)
    return [new THREE.Vector3(far ? K.stack.xFar : K.stack.x, far ? K.stack.yFar : K.stack.y, K.stack.twin ? side * K.stack.z : K.stack.z).applyMatrix4(m), new THREE.Vector3(-e[0], -e[1], -e[2]).normalize()];
  }
  /** Backfire (glue: audio.onPop), k 0..1: drawn with the next frame. */
  pop(k) { (this._pops || (this._pops = [])).push(k); }
  /** A spit of flame out of the pipe (blue root, white-yellow core, orange tongues) + its glow on the dark (stronger at night) + a wisp of
   *  smoke; light ticks (k < 0.3) only smoke. */
  _popFx(k, v, c) {
    const [p, d] = this._pipe(this._popSide = -(this._popSide || -1)), F = this.flame, vx = v.vx || 0, vy = v.vy || 0, night = this.atmo ? this.atmo.night || 0 : 0;
    if (k >= 0.3) {
      F.spawn(p.x, p.y, p.z, vx, vy, 0, c.set('#ff9a3c'), (0.12 + 0.4 * night) * k, 0.12, 1.2 + 1.6 * k);
      F.spawn(p.x, p.y, p.z, vx + d.x, vy + d.y, d.z, c.set('#5f7cff'), 0.45, 0.06, 0.16);
      const n = 5 + Math.round(5 * k), len = 0.25 + 0.5 * k;            // tongues laid out along the jet from the first frame
      for (let i = 0; i < n; i++) { const u = i / n, s = (2.5 + 5.5 * k) * (0.35 + u) * (0.8 + 0.4 * rnd());
        F.spawn(p.x + d.x * u * len, p.y + d.y * u * len + (rnd() - 0.5) * 0.07 * (1 + u), p.z, vx + d.x * s, vy + d.y * s + (rnd() - 0.4) * 0.8, d.z * s + (rnd() - 0.5) * 0.8, c.set(u < 0.25 ? '#ffd98a' : u < 0.6 ? '#ff9a30' : '#f2500c'), 0.6, 0.06 + 0.07 * rnd(), (0.3 - 0.12 * u) * (0.6 + 0.5 * k)); }
    }
    for (let i = 0; i < 1 + Math.round(2 * k); i++) { const s = 1.2 + rnd() * 3 * k, u = rnd() * (0.15 + 0.07 * Math.abs(vx)); this.smoke.spawn(p.x + d.x * u, p.y, p.z + d.z * u, vx * 0.5 + d.x * s, vy * 0.5 + d.y * s + (rnd() - 0.4) * 0.3, d.z * s, c.copy(SMOKEC).lerp(GREYC, 0.45), 0.14 + 0.2 * k, 0.8 + rnd() * 0.7, 0.18 + 0.12 * k, 0.7); }
  }
  /** Tyre dust / mud clumps ∝ wheelspin + speed on grounded wheels; exhaust smoke ∝ rpm (engine on). Dust: tyreDust. */
  _dustCol(c, surface) { return this._surfCol(surface, c).lerp(DUSTC, 0.5); }
  _emit(v, dt) {
    const acc = this._acc || (this._acc = new Float32Array(9)), c = this._ec || (this._ec = new THREE.Color());
    for (let i = 0; i < v.wheels.length && i < 4; i++) {
      const o = v.wheels[i];
      if (!o.grounded || isWater(o.surface)) continue;
      const slip = o.slip || 0, sp = Math.abs(v.speed || 0), y = (o.hy ?? o.y) - o.radius, hw = ((this.truck && this.truck.tw) || 0.4) / 2;
      const back = -Math.sign(Math.abs(slip) > 0.3 ? slip : v.speed || 1);   // the side the tread throws to (wheelspin), else behind the truck
      if (isWet(o.surface)) {                                          // mud: clumps off the tread, only when it spins or at speed
        const QT = this.q && this.q.T, mk = QT ? QT.mud ?? 1 : 1, cap = QT ? QT.mudCap ?? Infinity : Infinity;   // tier: clump rate x mk, ≤ cap live particles
        acc[i] += dt * mk * Math.min(30, Math.max(0, Math.abs(slip) - 0.6) * 9 + Math.max(0, sp - 2.5) * 3);
        if (this.dust.n >= cap) acc[i] = Math.min(acc[i], 0.99);
        for (this._surfCol(o.surface, c); acc[i] >= 1; acc[i]--) {
          if (this.stutter) this.stutter.first('fx', 'mud');
          const s = (0.5 + rnd()) * (1 + Math.min(5, Math.abs(slip) * 0.6 + sp * 0.2));
          this.dust.spawn(o.x + back * o.radius * 0.6, y + 0.1 + rnd() * 0.1, o.z + (rnd() - 0.5) * 2 * hw, (v.vx || 0) * 0.5 + back * s * 0.8, s * 0.75 + rnd() * 0.6, (rnd() - 0.5) * 1.2, c, 0.95, 0.5 + rnd() * 0.5, 0.04 + 0.08 * rnd() * rnd(), 0, true);
        }
        continue;
      }
      const D = tyreDust(o.surface, slip, sp, (o.load || 0) / (((v.weightN || 15000) / 4)));
      // haze: big, faint, low; it starts at the tread, is dragged along a little, then hangs where it was made and spreads
      const nv = Math.min(2.8, 1 + 0.28 * sp), big = 1 + 0.07 * sp;      // moving: more, fainter, longer puffs, so they overlap into one veil (no string of balls)
      acc[i] += dt * D.haze * nv;
      for (; acc[i] >= 1; acc[i]--) {
        if (this.stutter) this.stutter.first('fx', 'dust');
        const s = 0.3 + 2.2 * D.spin * rnd();
        this.dust.spawn(o.x + back * (0.1 + 0.35 * rnd()) - (v.vx || 0) * 0.06 * rnd(), y + 0.04 + 0.1 * rnd(), o.z + (rnd() - 0.5) * 2 * hw, (v.vx || 0) * 0.22 + back * s, 0.05 + 0.3 * rnd() * (D.spin + 0.4 * D.roll), (rnd() - 0.5) * 0.7,
          this._dustCol(c, o.surface), (0.09 + 0.15 * Math.max(D.spin, 0.7 * D.roll)) * (0.6 + 0.8 * rnd()) / Math.pow(nv, 0.6), 1.1 + 1.4 * rnd(), (0.35 + 0.4 * rnd()) * big, 0.8 + 0.7 * rnd());
      }
      // grit: small grains flung off a spinning tread on an arc
      acc[5 + i] += dt * D.grit;
      for (; acc[5 + i] >= 1; acc[5 + i]--) {
        const s = (0.8 + rnd() * 1.4) * (0.8 + 2.2 * D.spin);
        this._surfCol(o.surface, c).multiplyScalar(0.65 + 0.35 * rnd());
        this.dust.spawn(o.x + back * 0.15, y + 0.04, o.z + (rnd() - 0.5) * 2 * hw, (v.vx || 0) * 0.4 + back * s, s * (0.3 + 0.5 * rnd()), (rnd() - 0.5) * 0.9, c, 0.95, 0.3 + 0.4 * rnd(), 0.02 + 0.035 * rnd(), 0, true);
      }
    }
    // level water : an entry SPLASH per tyre going in (sized by speed) + a BOW WAVE off the
    // leading tyres pushing through faster than bowV; muddy drops (ballistic clumps) + a little spray haze
    const wd = v.wade, wet = this._wetW || (this._wetW = [0, 0, 0, 0]);
    if (wd || wet[0] || wet[1] || wet[2] || wet[3]) {
      const F = WFX, sp = Math.hypot(v.vx || 0, v.vy || 0), fwd = (v.vx || 0) >= 0 ? 1 : -1, hw = ((this.truck && this.truck.tw) || 0.4) / 2;
      c.copy(lin(TUNING.render.gl.water.splash));
      for (let i = 0; i < v.wheels.length && i < 4; i++) {
        const o = v.wheels[i], d = wd ? wd.depth[i] || 0 : 0, inW = d > F.wetD, yw = wd && wd.y != null ? wd.y : o.y - o.radius + d, zo = Math.sign((o.z ?? 0) - (v.z || 0)) || 1;
        if (inW && !wet[i] && sp > F.splashV) {
          const k = clamp((sp - F.splashV) / F.splashRef, 0, 1), n = Math.round(F.splashMin + (F.splashMax - F.splashMin) * k);
          for (let j = 0; j < n; j++) { const up = 1 + rnd() * (1.5 + 4 * k), out = (rnd() - 0.3) * (0.8 + 2.2 * k);
            this.dust.spawn(o.x + (rnd() - 0.5) * o.radius, yw + rnd() * 0.05, o.z + (rnd() - 0.5) * 2 * hw, (v.vx || 0) * (0.15 + 0.35 * rnd()) + out * fwd * 0.6, up, zo * (0.3 + rnd() * (0.8 + 1.6 * k)), c, 0.9, 0.5 + rnd() * (0.4 + 0.5 * k), (0.025 + rnd() * 0.03) * (1 + 1.2 * k), 0, true); }
          for (let j = 0; j < 3 + 6 * k; j++) this.dust.spawn(o.x, yw + 0.1, o.z, (rnd() - 0.5) * 1.5, 0.5 + rnd(), (rnd() - 0.5) * 1.5, c, 0.12, 0.6 + rnd() * 0.5, 0.3 + rnd() * 0.3, 0.8);   // spray mist
        }
        wet[i] = inW ? 1 : 0;
        const ahead = (i < 2) === (fwd > 0), vx = Math.abs(v.vx || 0), q = 20 + i;
        if (!inW || !ahead || vx < F.bowV) { this._acc2 = this._acc2 || new Float32Array(32); this._acc2[q] = 0; continue; }
        const A2 = this._acc2 || (this._acc2 = new Float32Array(32));
        A2[q] += dt * Math.min(F.bowMax, F.bowRate * (vx - F.bowV) * Math.min(1, d / o.radius));
        for (; A2[q] >= 1; A2[q]--) this.dust.spawn(o.x + fwd * o.radius * (0.7 + 0.4 * rnd()), yw + rnd() * 0.04, o.z + zo * rnd() * 0.15, (v.vx || 0) * (0.9 + 0.3 * rnd()), 0.4 + rnd() * (0.4 + 0.12 * vx), zo * (0.4 + rnd() * 0.25 * vx), c, 0.85, 0.35 + rnd() * 0.35, 0.03 + rnd() * 0.035, 0, true);
      }
    }
    if (this._catchPuff > 0 && this.truck) {                          // engine just caught: one thick puff out of the pipe
      const L = [this._pipe(1), this._pipe(-1)];
      for (let i = 0; i < this._catchPuff; i++) { const [p, d] = L[i & 1], s = 0.8 + rnd() * rnd() * 6.5, u = rnd() * 0.08;
        this.smoke.spawn(p.x + d.x * u * s, p.y, p.z, (v.vx || 0) * 0.3 + d.x * s, d.y * s + (rnd() - 0.45) * 0.5, d.z * s + (rnd() - 0.4) * 0.6, c.copy(SMOKEC).lerp(GREYC, 0.45 + 0.35 * rnd()), 0.34, 1.1 + rnd() * 1.4, 0.24 + rnd() * 0.22, 1.1); }
    }
    this._catchPuff = 0;
    if (this._pops && this.truck) for (const k of this._pops) this._popFx(k, v, c);
    this._pops = null;
    if (v.hardcore && v.hardcore.engineHot && this.truck && (this._steamT = (this._steamT || 0) + dt * 14) >= 1) {   // boiling: white steam off the bonnet
      const H = this.truck.hood, p = new THREE.Vector3(H.x, H.y, H.z).applyMatrix4(this.truck.root.matrixWorld);
      for (; this._steamT >= 1; this._steamT--) this.smoke.spawn(p.x + (rnd() - 0.5) * 0.4, p.y, p.z + (rnd() - 0.5) * 0.7, (v.vx || 0) * 0.5 - 0.2, 0.7 + rnd() * 0.6, (rnd() - 0.5) * 0.3, c.copy(STEAMC), 0.4, 1 + rnd() * 0.7, 0.35, 0.6);
    }
    if (v.engineOn && this.truck) {
      const red = (this.shape && this.shape.redlineRpm) || 3000, k = clamp((v.rpm || 0) / red, 0, 1);
      const so = this._soot = (this._soot || 0) + (sootOf(v, red) - (this._soot || 0)) * Math.min(1, dt / 0.3);   // black only when floored + bogged (fx.js sootOf)
      acc[4] += dt * (5 + 30 * k * k + 22 * so) * (this.truck.stack.twin ? 1.4 : 1);   // twin stacks share the puffs (x 1.4, not 2: each a bit thinner)
      if (acc[4] >= 1) {
        const L = [this._pipe(1), this._pipe(-1)];
        c.copy(SMOKEC).lerp(GREYC, 0.5).lerp(SOOTC, so);                // thin grey haze, a little denser with the revs; soot black when bogged
        if (this.stutter) this.stutter.first('fx', 'smoke');
        while (acc[4] >= 1) { acc[4] -= 1; const [p, d] = L[this._side = 1 - (this._side || 0)], s = (0.9 + 3.4 * k) * (0.7 + 0.6 * rnd()), u = rnd() * 0.06 * Math.abs(v.vx || 0); this.smoke.spawn(p.x + d.x * u, p.y, p.z + d.z * u, (v.vx || 0) * 0.5 + d.x * s, (v.vy || 0) * 0.5 + d.y * s + (rnd() - 0.5) * 0.15, d.z * s + (rnd() - 0.5) * 0.2, c, 0.14 + 0.1 * k + 0.3 * so, 1 + 0.8 * rnd() + 0.5 * so, 0.13 + 0.08 * rnd() + 0.015 * Math.abs(v.vx || 0) + 0.06 * so, 0.65 + 0.35 * so); }
      }
    }
  }
}
