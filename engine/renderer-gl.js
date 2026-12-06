// engine/renderer-gl.js — WebGL renderer PROTOTYPE (three.js r170, engine/vendor/three.mjs), selected with ?r=gl.
// Same interface as renderer.js (setLevel / setVehicle / draw / setAtmosphere / setQuality / resize / clearFx / impact …);
// renderer.js stays the default + fallback. Consumes only plain data (getStatic / getDynamic / getShape / getState); shared
// geometry + camera framing come from render-math.js (the 2D renderer and the node tests use the same functions).
// Side camera: a perspective eye whose frustum is cut off-axis so the truck's depth plane maps EXACTLY like the 2D view
// (screen = ox + x·ppm, oy − y·ppm), raised TUNING.render.gl.elev m (lens shift) so the trail top reads in depth.
// headless (node tests: no WebGL): the scene graph is built and posed, nothing is drawn.
import * as THREE from './vendor/three.mjs';
import { TUNING } from './tuning.js';
import { edgeDrop } from './trail.js';
import { Terrain, lumpLayout, camPitch, zoomStep, camFollow, camHeave, viewOrigin, hubLocal } from './render-math.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const isRock = n => /rock|stone|boulder/.test(n || ''), isWet = n => /mud|bog|clay|slick|swamp/.test(n || ''), isWater = n => /ford|water|river/.test(n || '');
const QMODES = { low: 1, med: 1.5, high: 2 };

// atmospheres: sky top / horizon, fog (near, far m), hemisphere + sun, 4 background layers far -> near, lamp boost
const ATMOS = {
  day:      { top: '#5f9fd6', hor: '#cfe2ec', fog: '#c6d8e0', fn: 30, ff: 260, hs: '#e4f0ff', hg: '#6e5b45', hi: 1.7, sun: '#fff3df', si: 2.4, sd: [-0.35, 1, 0.55], lay: ['#9db4bf', '#7f9a8c', '#5f7d5f', '#3f5a3c'], night: 0 },
  dusk:     { top: '#33396a', hor: '#f2a56f', fog: '#c89074', fn: 25, ff: 220, hs: '#ffc9a0', hg: '#4a3a3a', hi: 1.0, sun: '#ffad73', si: 1.6, sd: [-0.8, 0.35, 0.4], lay: ['#a77e7f', '#7d6170', '#56485a', '#352f3d'], night: 0.4 },
  overcast: { top: '#8f989d', hor: '#c3c8ca', fog: '#b6bcbe', fn: 15, ff: 160, hs: '#dfe3e6', hg: '#5d5a52', hi: 1.9, sun: '#eef0f2', si: 0.6, sd: [0, 1, 0.3], lay: ['#a6aeb0', '#8c9693', '#6d7a72', '#4e5b52'], night: 0.1 },
  night:    { top: '#03060f', hor: '#16203a', fog: '#0c1222', fn: 10, ff: 130, hs: '#3a4a78', hg: '#0c0c10', hi: 0.25, sun: '#8ea6dc', si: 0.35, sd: [0.4, 1, 0.3], lay: ['#1a2238', '#141b2c', '#0f1522', '#0a0f18'], night: 1 },
};
const ATMO_KEYS = Object.keys(ATMOS);
const DUSTC = new THREE.Color('#e4d6b8'), SMOKEC = new THREE.Color('#3a3b3e');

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
    const k = 0.55 * v(x, y, 4) + 0.3 * v(x, y, 16) + 0.15 * rnd(), c = Math.round(150 + 105 * k), o = 4 * (y * n + x);
    d[o] = d[o + 1] = d[o + 2] = c; d[o + 3] = 255;
  }
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
  return t;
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

/** Particle pool (one THREE.Points, uniform size, per-particle colour + alpha), swap-remove on death. */
class Pool {
  constructor(max, size, map, gravity, drag, rise) {
    this.max = max; this.n = 0; this.g = gravity; this.drag = drag; this.rise = rise;
    this.p = new Float32Array(max * 3); this.v = new Float32Array(max * 3); this.c = new Float32Array(max * 4);
    this.life = new Float32Array(max); this.T = new Float32Array(max); this.a0 = new Float32Array(max);
    const geo = new THREE.BufferGeometry();
    this.pa = new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage); this.ca = new THREE.BufferAttribute(this.c, 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.pa); geo.setAttribute('color', this.ca); geo.setDrawRange(0, 0);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);   // world-space pool: never frustum-culled
    this.obj = new THREE.Points(geo, new THREE.PointsMaterial({ size, map, vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true }));
    this.obj.frustumCulled = false;
  }
  spawn(x, y, z, vx, vy, vz, col, a, life) {
    if (this.n >= this.max) return;
    const i = this.n++, o = 3 * i, q = 4 * i;
    this.p[o] = x; this.p[o + 1] = y; this.p[o + 2] = z; this.v[o] = vx; this.v[o + 1] = vy; this.v[o + 2] = vz;
    this.c[q] = col.r; this.c[q + 1] = col.g; this.c[q + 2] = col.b; this.c[q + 3] = a; this.a0[i] = a; this.life[i] = life; this.T[i] = life;
  }
  step(dt, floor) {
    const P = this.p, V = this.v, k = Math.exp(-this.drag * dt);
    for (let i = 0; i < this.n;) {
      if ((this.life[i] -= dt) <= 0) {                                 // swap-remove
        const j = --this.n;
        if (i !== j) { for (let c = 0; c < 3; c++) { P[3 * i + c] = P[3 * j + c]; V[3 * i + c] = V[3 * j + c]; } for (let c = 0; c < 4; c++) this.c[4 * i + c] = this.c[4 * j + c]; this.life[i] = this.life[j]; this.T[i] = this.T[j]; this.a0[i] = this.a0[j]; }
        continue;
      }
      const o = 3 * i;
      V[o] *= k; V[o + 2] *= k; V[o + 1] = V[o + 1] * k + (this.g + this.rise) * dt;
      P[o] += V[o] * dt; P[o + 1] += V[o + 1] * dt; P[o + 2] += V[o + 2] * dt;
      const gy = floor(P[o]);
      if (P[o + 1] < gy) { P[o + 1] = gy; V[o + 1] = 0; V[o] *= 0.5; V[o + 2] *= 0.5; }
      const u = this.life[i] / this.T[i];
      this.c[4 * i + 3] = this.a0[i] * Math.min(1, u * 2.5);
      i++;
    }
    this.obj.geometry.setDrawRange(0, this.n);
    this.pa.needsUpdate = true; this.ca.needsUpdate = true;
  }
}

export class RendererGL {
  constructor(canvas, opts = {}) {
    this.canvas = canvas; this.kind = 'gl';
    this.headless = !!opts.headless || typeof document === 'undefined';
    this.gl = null;
    if (!this.headless) {
      this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false });
      this.gl.setPixelRatio(1);
      canvas.addEventListener('webglcontextlost', e => e.preventDefault());
    }
    this.viewHeight = opts.viewHeight || TUNING.render.refViewPx / TUNING.render.PX_PER_M;
    this.minViewWidth = opts.minViewWidth || 15;
    this.zoom = 1; this.cam = { x: 0, y: 0, ready: false }; this.t = 0; this.shakeScale = 1;
    this.q = { mode: 'auto', dpr: 1.5, detail: true, lite: false, cap: 0 };
    this.autoMemory = null; this.onAutoMemory = null; this.onKick = null;
    this.level = null; this.terrain = null; this.shape = null; this.showroom = false; this._lampK = 0;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(TUNING.render.gl.fov, 16 / 9, TUNING.render.gl.near, TUNING.render.gl.far);
    this.camera.matrixAutoUpdate = true;
    this.tex = noiseTex(); this.soft = softTex();
    const G = TUNING.render.gl;
    this.dust = new Pool(G.fx, G.dust, this.soft, -2.2, 1.6, 0);
    this.smoke = new Pool(Math.round(G.fx / 2), G.smoke, this.soft, 0, 0.9, 0.9);
    this.world = new THREE.Group(); this.scene.add(this.world);
    this.scene.add(this.dust.obj, this.smoke.obj);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1); this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.sky = this._skyMesh(); this.scene.add(this.sky);
    this.platform = new THREE.Mesh(new THREE.BoxGeometry(9, 0.3, 4), new THREE.MeshLambertMaterial({ color: 0x24262b }));
    this.platform.position.set(0, -0.15, 0); this.platform.visible = false; this.scene.add(this.platform);
    this.truck = null;
    this.setAtmosphere(opts.atmo);
    this.resize();
  }

  // -- interface (renderer.js parity) --------------------------------------------------------------------------------------
  get frameCap() { return 0; }
  /** ?fps=1 overlay: last frame's draw calls + triangles. */
  stats() { const r = this.gl && this.gl.info.render; return r ? { calls: r.calls, tris: r.triangles } : null; }
  get quality() { return { mode: this.q.mode, dpr: this.dpr, detail: true, lite: false, cap: 0, fps: null, gl: true }; }
  setQuality(mode = 'auto') {
    const dev = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    this.q.mode = mode in QMODES || mode === 'auto' ? mode : 'auto';
    this.q.dpr = this.q.mode === 'auto' ? Math.min(dev, 1.5) : Math.min(dev, QMODES[this.q.mode]);
    this.resize();
  }
  resize() {
    const c = this.canvas, dpr = Math.max(0.5, Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, this.q.dpr));
    const w = Math.max(1, Math.round((c.clientWidth || 800) * dpr)), h = Math.max(1, Math.round((c.clientHeight || 450) * dpr));
    if (this.gl && (c.width !== w || c.height !== h)) this.gl.setSize(w, h, false);
    this.w = w; this.h = h; this.dpr = dpr;
    this.ppm = this.ppmBase = Math.min(h / this.viewHeight, w / this.minViewWidth);
  }
  setAtmosphere(name) {
    this.atmoName = ATMO_KEYS.includes(name) ? name : ATMO_KEYS[Math.floor(Math.random() * ATMO_KEYS.length)];
    const A = this.atmo = ATMOS[this.atmoName];
    this.scene.fog = new THREE.Fog(lin(A.fog), A.fn, A.ff);
    this.scene.background = lin(A.hor);
    this.hemi.color.set(A.hs); this.hemi.groundColor.set(A.hg); this.hemi.intensity = A.hi;
    this.sun.color.set(A.sun); this.sun.intensity = A.si;
    this._paintSky(); if (this.layers) this._buildLayers();
    return this.atmoName;
  }
  setShowroom(on = true) { this.showroom = !!on; }
  showroomSwap() {}
  setCheckpoints() {}
  checkpointPass() {}
  lockKick() {}
  clearFx() { this.dust.n = 0; this.smoke.n = 0; this.dust.step(0, () => -1e9); this.smoke.step(0, () => -1e9); }
  impact(f) {                                                           // impact dust puff at the wheel (no camera shake in the prototype)
    const o = this._v && this._v.wheels && this._v.wheels[f.wheel];
    if (!o || !(f.dust > 0)) return;
    const c = this._surfCol(o.surface), y = (o.hy ?? o.y) - o.radius;
    for (let i = 0; i < Math.min(24, f.dust * 2); i++) this.dust.spawn(o.x, y + 0.05, o.z, (rnd() - 0.5) * 2, 0.6 + rnd() * 1.2, (rnd() - 0.5) * 1.6, c, 0.6, 0.9 + rnd() * 0.6);
  }

  // -- level ------------------------------------------------------------------------------------------------------------------
  setLevel(level) {
    this.level = level; this.cam.ready = false; this._heave = null;
    const TR = this.terrain = new Terrain(level);
    this.surfaces = level.surfaces || {};
    for (const c of [...this.world.children]) { this.world.remove(c); c.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
    this.chunks = []; this.logObjs = []; this._rutT = 0;
    this.terrainMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: this.tex });
    this.rockMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, map: this.tex });
    const T = TR.trail, rim = T.rim ?? 2.85, dW = T.dropW || 0.3;
    // depth rows (z): coarse in the lanes, fine over berm / lip / rim drop, then a valley floor out to rim + 3 m
    const half = [], push = z => { if (!half.length || z > half[half.length - 1] + 1e-6) half.push(+z.toFixed(4)); };
    const G = TUNING.render.gl;
    for (let z = 0; z < T.edge - 1e-6; z += G.zStep) push(z);
    for (let z = T.edge; z < T.lipZ - T.lipW - 1e-6; z += 0.1) push(z);
    for (let z = T.lipZ - T.lipW; z < rim - 1e-6; z += 0.04) push(z);
    for (let z = rim; z <= rim + dW + 1e-6; z += dW / 6) push(z);
    push(rim + dW + 3);
    this.zs = [...half.slice(1).map(z => -z).reverse(), ...half];
    for (let r = 0; r < TR.ground.length; r++) {
      const g = TR.ground[r], n = g.base.length;
      if (n < 2) continue;
      for (let i0 = 0; i0 < n - 1; i0 += G.chunk) this.chunks.push(this._chunk(g, i0, Math.min(n - 1, i0 + G.chunk)));
    }
    for (const c of this.chunks) this.world.add(c.mesh);
    this.layers = []; this._buildLayers();
    this.planks = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: lin('#7a5b3a'), map: this.tex }), 512);
    this.planks.count = 0; this.planks.frustumCulled = false; this.world.add(this.planks);
    this.logDefs = level.logDefs || [];
  }

  _surfCol(name, out) { return lin((this.surfaces[name] && this.surfaces[name].color) || (isWater(name) ? '#4c6a6c' : '#7a6a55'), out); }

  /** Terrain chunk: base columns i0..i1 of run g x the depth rows; y = Terrain.nodeY (+ the rim drop past the rim). */
  _chunk(g, i0, i1) {
    const zs = this.zs, nz = zs.length, nc = i1 - i0 + 1, pos = new Float32Array(nc * nz * 3), col = new Float32Array(nc * nz * 3), uv = new Float32Array(nc * nz * 2);
    const idx = [];
    for (let i = 0; i < nc - 1; i++) for (let j = 0; j < nz - 1; j++) { const a = i * nz + j, b = a + nz; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setIndex(idx);
    const c = { g, i0, i1, nz, geo, mesh: new THREE.Mesh(geo, this.terrainMat), x0: g.base[i0][0], x1: g.base[i1][0] };
    const base = this._surfCol(g.surface), berm = base.clone().lerp(lin('#3b2e22'), 0.25), wall = base.clone().multiplyScalar(0.55), tmp = new THREE.Color();
    const T = this.terrain.trail, rim = T.rim ?? 2.85;
    for (let i = 0; i < nc; i++) for (let j = 0; j < nz; j++) {
      const k = i * nz + j, z = zs[j], az = Math.abs(z);
      tmp.copy(az > rim + 0.02 ? wall : az > T.edge ? berm : base);
      if (isWater(g.surface) && az < T.edge) tmp.lerp(lin('#5aa0aa'), 0.5);
      col.set([tmp.r, tmp.g, tmp.b], 3 * k);
    }
    this._chunkY(c);
    return c;
  }
  _chunkY(c) {
    const TR = this.terrain, T = TR.trail, rim = T.rim ?? 2.85, zs = this.zs, nz = c.nz, P = c.geo.attributes.position.array, U = c.geo.attributes.uv.array;
    for (let i = c.i0; i <= c.i1; i++) {
      const x = c.g.base[i][0];
      for (let j = 0; j < nz; j++) {
        const z = zs[j], az = Math.abs(z), k = (i - c.i0) * nz + j;
        const y = TR.nodeY(c.g, i, az > rim ? Math.sign(z) * rim : z) - (az > rim ? edgeDrop(T, z) : 0);
        P[3 * k] = x; P[3 * k + 1] = y; P[3 * k + 2] = z;
        U[2 * k] = x * 0.45; U[2 * k + 1] = z * 0.45 + y * 0.45;
      }
    }
    c.geo.attributes.position.needsUpdate = true; c.geo.attributes.uv.needsUpdate = true;
    c.geo.computeVertexNormals(); c.geo.computeBoundingSphere();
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
      for (let i = c.i0; i < c.i1; i++) {
        if (x < B[i][0] || x > B[i + 1][0]) continue;
        const dx = B[i + 1][0] - B[i][0], tx = dx > 1e-6 ? (x - B[i][0]) / dx : 1, a = (i - c.i0) * nz + j, b = a + nz;
        const Y = q => P[3 * q + 1];
        // triangles (a, b, a+1) / (b, b+1, a+1): split on the diagonal b..a+1
        const v = tx + tz <= 1 ? Y(a) + (Y(b) - Y(a)) * tx + (Y(a + 1) - Y(a)) * tz : Y(b + 1) + (Y(a + 1) - Y(b + 1)) * (1 - tx) + (Y(b) - Y(b + 1)) * (1 - tz);
        if (v > y) y = v;
      }
    }
    return y;
  }

  /** Background: sky gradient quad (follows the camera, no fog) + 4 hill / tree-line layers at depth (fogged by distance). */
  _skyMesh() {
    const geo = new THREE.PlaneGeometry(4000, 1400, 1, 8);
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3));
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, depthWrite: false }));
    m.renderOrder = -10; m.frustumCulled = false;
    return m;
  }
  _paintSky() {
    if (!this.sky) return;
    const A = this.atmo, P = this.sky.geometry.attributes.position, C = this.sky.geometry.attributes.color, top = lin(A.top), hor = lin(A.hor), c = new THREE.Color();
    for (let i = 0; i < P.count; i++) { const t = clamp((P.getY(i) + 40) / 520, 0, 1); c.copy(hor).lerp(top, Math.sqrt(t)); C.setXYZ(i, c.r, c.g, c.b); }
    C.needsUpdate = true;
  }
  _buildLayers() {
    for (const L of this.layers || []) { this.world.remove(L); L.geometry.dispose(); }
    this.layers = [];
    if (!this.terrain) return;
    const TR = this.terrain, A = this.atmo, DEP = [-150, -85, -42, -16], AMP = [26, 14, 7, 3.2], LIFT = [30, 14, 5, 1.2], WAV = [0.012, 0.025, 0.05, 0.4];
    for (let l = 0; l < 4; l++) {
      const d = -DEP[l], x0 = TR.x0 - 80 - d * 1.2, x1 = TR.x1 + 80 + d * 1.2, step = l === 3 ? 0.7 : 3, n = Math.ceil((x1 - x0) / step) + 1;
      const pos = new Float32Array(n * 2 * 3), col = new Float32Array(n * 2 * 3), idx = [], top = lin(A.lay[l]), bot = top.clone().multiplyScalar(0.55), ph = l * 17.3;
      for (let i = 0; i < n; i++) {
        const x = x0 + i * step, gx = clamp(x, TR.x0, TR.x1);
        let gb = 0; for (let k = -2; k <= 2; k++) gb += TR.gy(gx + k * 8 * (l + 1)); gb /= 5;
        let h = Math.sin(x * WAV[l] + ph) * 0.6 + Math.sin(x * WAV[l] * 2.3 + ph * 2) * 0.3 + Math.sin(x * WAV[l] * 5.1 + ph * 3) * 0.1;
        if (l === 3) h = 0.4 + 0.6 * Math.abs(Math.sin(x * 1.7 + ph)) * Math.abs(Math.sin(x * 0.53 + 1.1));   // near tree line: spiky
        const yt = gb + LIFT[l] + AMP[l] * h;
        pos.set([x, yt, DEP[l], x, gb - 20 - d * 0.3, DEP[l]], 6 * i); col.set([top.r, top.g, top.b, bot.r, bot.g, bot.b], 6 * i);
        if (i < n - 1) { const a = 2 * i; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setIndex(idx);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true }));
      m.renderOrder = -5 + l; this.layers.push(m); this.world.add(m);
    }
  }

  // -- truck ------------------------------------------------------------------------------------------------------------------
  setVehicle(shape) {
    this.shape = shape;
    if (this.truck) { this.scene.remove(this.truck.root); this.truck.root.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
    const pt = shape.paint || {}, lk = shape.look || {}, tube = new Set(lk.tube || []);
    const r = shape.wheelRadius, h = shape.halfTrack || 0.9, tw = shape.tyreWidth || 0.4, B = h - tw / 2 - 0.1;
    const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
    const mats = { frame: pt.frame || '#2a2d33', hood: pt.body || '#d4622b', cab: pt.body || '#d4622b', bed: pt.bed || pt.body || '#b9531f' };
    const box = {};
    for (const s of shape.shapes) {
      const b = box[s.kind] || (box[s.kind] = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity });
      for (const p of s.points) { b.x0 = Math.min(b.x0, p[0]); b.x1 = Math.max(b.x1, p[0]); b.y0 = Math.min(b.y0, p[1]); b.y1 = Math.max(b.y1, p[1]); }
      const hw = s.kind === 'frame' ? B * 0.62 : B, geo = this._extrude(s.points, hw);
      if (tube.has(s.kind)) {
        body.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: lin(mats[s.kind] || pt.body || '#888') })));
      } else body.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: lin(mats[s.kind] || pt.body || '#c06030'), flatShading: true })));
    }
    const cab = shape.shapes.find(s => s.kind === 'cab');
    if (cab && !tube.has('cab')) {                                      // side windows: the cab outline shrunk toward its centre
      let cx = 0, cy = 0; for (const p of cab.points) { cx += p[0]; cy += p[1]; } cx /= cab.points.length; cy /= cab.points.length;
      const win = cab.points.map(p => [lerp(cx, p[0], 0.74), lerp(cy + 0.1, p[1], 0.66)]);
      body.add(new THREE.Mesh(this._extrude(win, B + 0.012), new THREE.MeshLambertMaterial({ color: lin('#1b2730'), emissive: lin('#0a1218') })));
    }
    const fb = box.frame || { x0: -2, x1: 2, y0: -0.2, y1: 0.3 }, hb = box.hood || fb, cb = box.cab || fb;
    // lamps: emissive headlight blocks + red tail lights; one spot light (the headlight beam)
    const lampM = new THREE.MeshBasicMaterial({ color: lin('#fff2c4') }), tailM = new THREE.MeshBasicMaterial({ color: lin('#ff3020') });
    const front = Math.max(fb.x1, hb.x1), ly = clamp(hb.y0 + 0.12, fb.y0, hb.y1);
    for (const sd of [-1, 1]) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.2), lampM); l.position.set(front - 0.04, ly, sd * B * 0.68); body.add(l);
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.1, 0.14), tailM); t.position.set(fb.x0 + 0.02, fb.y1 - 0.06, sd * B * 0.8); body.add(t);
    }
    const G = TUNING.render.gl, spot = new THREE.SpotLight(0xfff0d0, 0, G.lampDist, G.lampAngle, 0.55, 1.2);
    spot.position.set(front, ly, 0); spot.target.position.set(front + 10, ly - 1.6, 0); body.add(spot, spot.target);
    // wheels: tyre (faceted: rotation reads), rim disc, a hub bar; children of the chassis frame (posed per frame)
    const tyreM = new THREE.MeshLambertMaterial({ color: lin('#1d1d1f'), flatShading: true, map: this.tex }), rimM = new THREE.MeshLambertMaterial({ color: lin(lk.rim || '#b8bcc4'), flatShading: true });
    const wheels = [];
    for (let i = 0; i < 4; i++) {
      // w (hub, steer) -> sq (tyre squash along the contact normal: rotate, scale, rotate back) -> un -> spin (rolling) -> meshes
      const w = new THREE.Group(), sq = new THREE.Group(), un = new THREE.Group(), spin = new THREE.Group(); w.add(sq); sq.add(un); un.add(spin);
      const ty = new THREE.Mesh(new THREE.CylinderGeometry(r, r, tw, 18, 1), tyreM); ty.rotation.x = Math.PI / 2; spin.add(ty);
      const rm = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.58, r * 0.58, tw + 0.02, 10, 1), rimM); rm.rotation.x = Math.PI / 2; spin.add(rm);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(r * 1.1, r * 0.16, tw + 0.04), rimM); spin.add(bar);
      Object.assign(w.userData, { spin, sq, un, pen: 0 }); root.add(w); wheels.push(w);
    }
    const shockM = new THREE.MeshLambertMaterial({ color: lin((lk.coil && lk.coil.spring) || '#f0c020') }), shocks = [];
    for (let i = 0; i < 4; i++) { const s = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1, 6, 1), shockM); root.add(s); shocks.push(s); }
    // exhaust outlet (chassis frame): behind the cab above the roof, or a hidden tail pipe for open styles
    let stack = { x: cb.x0 - 0.07, y: cb.y1 + 0.28, z: -B * 0.55 };
    if (lk.style && lk.style !== 'truck') stack = { x: fb.x0 + 0.1, y: fb.y0 + 0.08, z: B * 0.5 };
    this.scene.add(root);
    this.truck = { root, body, wheels, shocks, spot, lampM, r, tw, B, stack, front };
  }
  _extrude(pts, hw) {
    const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
    const g = new THREE.ExtrudeGeometry(s, { depth: 2 * hw, bevelEnabled: false, curveSegments: 1 });
    g.translate(0, 0, -hw);
    return g;
  }

  /** Pose the truck from getState (physics pose, no render gain): chassis frame = (x, y + rollDy, z) · yaw · edge roll · pitch
   *  (render-math bodyPoint); sprung body + body roll; wheels at the hubs (suspension) with steer + spin; shocks mount->hub. */
  _poseTruck(v) {
    const K = this.truck, root = K.root;
    root.position.set(v.x, v.y + (v.rollDy || 0), v.z || 0);
    root.rotation.set(v.roll || 0, -(v.yaw || 0), v.angle, 'YXZ');
    K.body.rotation.set(clamp(v.bodyRoll || 0, -0.45, 0.45), 0, 0);
    root.updateMatrixWorld(true);
    const inv = this._inv || (this._inv = new THREE.Matrix4()), H = this._H || (this._H = new THREE.Vector3());
    inv.copy(root.matrixWorld).invert();
    const hl = this._hl || (this._hl = [0, 0]), ml = this._ml || (this._ml = [0, 0]);
    for (let i = 0; i < K.wheels.length && i < v.wheels.length; i++) {
      const o = v.wheels[i], w = K.wheels[i];
      // hub = the physics wheel body (planar x, y incl. the yaw anchor shift + trail z): soft contact ON the shared ground
      H.set(o.x, o.y, o.z).applyMatrix4(inv); hl[0] = H.x; hl[1] = H.y;
      w.position.copy(H);
      w.rotation.set(0, -(o.steer || 0), 0);
      w.userData.spin.rotation.z = o.angle - v.angle;
      this._squash(v, o, w.userData);
      hubLocal(v, { hx: o.mountX, hy: o.mountY }, ml);
      const s = K.shocks[i], dx = hl[0] - ml[0], dy = hl[1] - ml[1], L = Math.hypot(dx, dy) || 1e-3, lz = o.lz * 0.78;
      s.position.set((hl[0] + ml[0]) / 2, (hl[1] + ml[1]) / 2, lz); s.scale.set(1, L, 1); s.rotation.set(0, 0, Math.atan2(-dx, dy));
    }
    root.updateMatrixWorld(true);
  }

  /** Drawn ground at (x, z): the shared surface (render-math) + the rim drop past the rim (as the mesh). */
  _groundAt(x, z) {
    const TR = this.terrain, T = TR.trail, rim = T.rim ?? 2.85, az = Math.abs(z);
    return az > rim ? TR.surfY(x, Math.sign(z) * rim) - edgeDrop(T, z) : TR.surfY(x, z);
  }
  /** Tyre squash: the physics tyre is a soft contact (its rigid circle sinks a few cm into the ground at rest); the drawn tyre
   *  flattens along the ground normal by that sink (≤ 0.16 r: an aired-down crawler tyre) so its tread sits ON the drawn surface (top unchanged). */
  _squash(v, o, U) {
    let pen = 0, ang = 0;
    if (this.terrain && !this.showroom && o.grounded && o.contacts.length && o.contacts.every(c => c.terrain)) {
      const P = [o.x, o.y, o.z], r = o.radius, hw = Math.max(0, (this.truck.tw || 0.4) / 2 - (this.terrain.trail.treadIn || 0));   // flat tread (rounded shoulders: trail.js edgeEnv)
      let d = Infinity, bx = 0, by = -1;
      const probe = x => {
        let y = -Infinity; for (let k = -2; k <= 2; k++) y = Math.max(y, this._groundAt(x, P[2] + k * hw / 2));
        const q = Math.hypot(x - P[0], y - P[1]); if (q < d) { d = q; bx = x - P[0]; by = y - P[1]; }
      };
      for (let x = P[0] - r * 1.2; x <= P[0] + r * 1.2; x += 0.03) probe(x);   // coarse, then refine around the nearest point
      for (let x0 = P[0] + bx, x = x0 - 0.03; x <= x0 + 0.03; x += 0.005) probe(x);
      pen = clamp(r - d, 0, 0.16 * r);
      ang = Math.atan2(by, bx) + Math.PI / 2 - v.angle;                // contact direction (down = 0) in the pitched chassis frame
    }
    U.pen = pen;
    const r = o.radius, k = (2 * r - pen) / (2 * r);
    U.sq.rotation.z = ang; U.un.rotation.z = -ang; U.sq.scale.set(1, k, 1); U.sq.position.set(-Math.sin(ang) * pen / 2, Math.cos(ang) * pen / 2, 0);
  }

  // -- frame ------------------------------------------------------------------------------------------------------------------
  draw(frame) {
    const v = frame.vehicle, dt = clamp(frame.dt || 0, 0, 0.05), G = TUNING.render.gl;
    this._v = v;
    const SR = this.showroom && frame.showroom;
    this.world.visible = !SR; this.platform.visible = !!SR; this.dust.obj.visible = this.smoke.obj.visible = !SR;
    let ox, oy, zRef = 0;
    if (SR) {
      this.ppm = SR.ppm > 0 ? SR.ppm : this.ppmBase;
      this.cam.x = SR.x; this.cam.y = SR.y; this.cam.ready = false;
      [ox, oy] = viewOrigin(this.w, this.h, this.ppm, this.cam, 0, frame.anchor || [0.5, 0.6]);
      this.platform.position.x = SR.x;
    } else if (v) {
      zoomStep(this, v, frame.dt);
      this.ppm = this.ppmBase * this.zoom;
      if (camFollow(this, v, camPitch(v), frame.dt, this.level && this.level.anchors, this.w / this.ppm, this.h / this.ppm, frame.anchor, 0)) this._heave = null;
      const hv = camHeave(this, v, dt, this.shakeScale);
      [ox, oy] = viewOrigin(this.w, this.h, this.ppm, this.cam, hv.y, frame.anchor);
      zRef = v.z || 0;
    } else return;
    this._ox = ox; this._oy = oy;
    this._placeCamera(ox, oy, zRef, SR ? 0.6 : G.elev);
    if (v && this.truck) {
      this._poseTruck(v);
      const on = v.engineOn && !(v.falling || Math.abs(v.roll || 0) > 0.15) ? 1 : 0;
      this._lampK += (on - this._lampK) * Math.min(1, dt * 15);
      const A = this.atmo, lk = this._lampK * (0.35 + 0.65 * A.night);
      this.truck.spot.intensity = this._lampK * lerp(G.lampI, G.lampNightI, A.night);
      this.truck.lampM.color.setRGB(0.25 + lk * 0.75, 0.24 + lk * 0.7, 0.2 + lk * 0.55);
    }
    if (!SR && this.terrain) {
      const dyn = frame.dyn;
      if (dyn) {
        if (this.terrain.syncRuts(dyn.ruts)) this._rutDirty = true;
        if (this._rutDirty && (this._rutT += dt) >= G.rutDt && v) {     // re-shape the chunks near the truck (ruts dug this frame)
          this._rutDirty = false; this._rutT = 0;
          for (const c of this.chunks) if (c.x1 > v.x - 6 && c.x0 < v.x + 6) this._chunkY(c);
        }
        this._logs(dyn.logs || []); this._planks(dyn.planks || []);
      }
      if (v && dt > 0) this._emit(v, dt);
      const floor = x => this.terrain.gy(x) - 0.3;
      this.dust.step(dt, floor); this.smoke.step(dt, () => -1e9);
    }
    // sun follows the camera (directional: only its direction matters); sky quad behind everything
    const A = this.atmo, c = this.camera.position;
    this.sun.position.set(c.x + A.sd[0] * 50, c.y + A.sd[1] * 50, A.sd[2] * 50); this.sun.target.position.set(c.x, c.y, 0);
    this.sky.position.set(c.x, c.y + 120, -700);
    this.t += dt;
    if (this.gl) this.gl.render(this.scene, this.camera);
  }

  /** Off-axis perspective: the screen window on the plane z = zRef is exactly the 2D view's (ox, oy, ppm); eye raised elev m. */
  _placeCamera(ox, oy, zRef, elev) {
    const { w, h, ppm } = this, G = TUNING.render.gl, cam = this.camera;
    const xL = -ox / ppm, xR = (w - ox) / ppm, yT = oy / ppm, yB = (oy - h) / ppm;
    const D = (h / ppm) / 2 / Math.tan(G.fov * Math.PI / 360), ex = (xL + xR) / 2, ey = (yT + yB) / 2 + elev, n = G.near, k = n / D;
    cam.position.set(ex, ey, zRef + D); cam.quaternion.identity(); cam.updateMatrixWorld(true);
    cam.projectionMatrix.makePerspective((xL - ex) * k, (xR - ex) * k, (yT - ey) * k, (yB - ey) * k, n, G.far);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  }
  /** World point -> device px (tests: framing vs the 2D view). */
  project(x, y, z) {
    const p = new THREE.Vector3(x, y, z).project(this.camera);
    return [(p.x + 1) / 2 * this.w, (1 - p.y) / 2 * this.h];
  }

  _logs(logs) {
    const T = this.terrain.trail;
    for (let i = 0; i < logs.length; i++) {
      const l = logs[i], d = this.logDefs[i] || {};
      if (isRock(d.surface) || !d.surface) {                          // rock: the 2.5D lump layout, one merged mesh per log (one draw call)
        const L = this._lumpL || (this._lumpL = []); L.length = 0; let fresh = false;
        lumpLayout(T, d, i, l, (key, cz, rz, box) => { const q = this.terrain.lump(key, l, cz, l.r, rz, 0, box); L.push(q.m); fresh = fresh || q.fresh; });
        let o = this.logObjs[i];
        if (o && !fresh) continue;
        if (!o) { o = this.logObjs[i] = new THREE.Mesh(new THREE.BufferGeometry(), this.rockMat); this.world.add(o); }
        else { o.geometry.dispose(); o.geometry = new THREE.BufferGeometry(); }   // moved: fresh buffers (no stale GPU copies)
        this._lumpGeo(o.geometry, L, d.surface || 'rock');
      } else {
        let o = this.logObjs[i];
        if (!o) {
          const LW = (d.length || 2 * (T.rim ?? 2.85)) / 2, z0 = d.z0 ?? -LW, z1 = d.z1 ?? LW;
          o = new THREE.Mesh(new THREE.CylinderGeometry(l.r, l.r, z1 - z0, 12, 1), new THREE.MeshLambertMaterial({ color: lin('#6b4a2e'), map: this.tex }));
          o.geometry.rotateX(Math.PI / 2); o.geometry.translate(0, 0, (z0 + z1) / 2); this.logObjs[i] = o; this.world.add(o);
        }
        o.position.set(l.x, l.y, 0); o.rotation.set(0, 0, l.a);
      }
    }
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
  _planks(P) {
    const M = this._pm || (this._pm = new THREE.Matrix4()), q = this._pq || (this._pq = new THREE.Quaternion()), s = this._ps || (this._ps = new THREE.Vector3()), p = this._pp || (this._pp = new THREE.Vector3());
    const Z = this._pz || (this._pz = new THREE.Vector3(0, 0, 1)), n = Math.min(P.length, 512);
    for (let i = 0; i < n; i++) {
      const k = P[i]; p.set(k.x, k.y, 0); q.setFromAxisAngle(Z, k.a); s.set(2 * k.hw, 2 * k.hh, 3.8);
      this.planks.setMatrixAt(i, M.compose(p, q, s));
    }
    this.planks.count = n; this.planks.instanceMatrix.needsUpdate = true;
  }

  /** Tyre dust / mud clumps ∝ wheelspin + speed on grounded wheels; exhaust smoke ∝ rpm (engine on). */
  _emit(v, dt) {
    const acc = this._acc || (this._acc = new Float32Array(5)), c = this._ec || (this._ec = new THREE.Color());
    for (let i = 0; i < v.wheels.length && i < 4; i++) {
      const o = v.wheels[i];
      if (!o.grounded || isWater(o.surface)) continue;
      const slip = o.slip || 0, sp = Math.abs(v.speed || 0), wet = isWet(o.surface);
      acc[i] += dt * clamp(Math.abs(slip) * 9 + sp * 1.6, 0, 45) * (wet ? 0.8 : 1);
      this._surfCol(o.surface, c); if (!wet) c.lerp(DUSTC, 0.45);
      const y = (o.hy ?? o.y) - o.radius + 0.06, back = -Math.sign(slip || v.speed || 1);
      while (acc[i] >= 1) {
        acc[i] -= 1;
        if (wet) this.dust.spawn(o.x + back * 0.2, y, o.z, back * (1 + Math.abs(slip) * 0.5) * (0.6 + rnd()), 1.5 + rnd() * 2, (rnd() - 0.5) * 1.2, c, 0.95, 0.7 + rnd() * 0.4);
        else this.dust.spawn(o.x + back * 0.2, y, o.z + (rnd() - 0.5) * 0.3, back * (0.3 + rnd() * 0.8) + (v.vx || 0) * 0.2, 0.5 + rnd() * 0.9, (rnd() - 0.5) * 0.8, c, 0.45, 1.1 + rnd() * 0.8);
      }
    }
    if (v.engineOn && this.truck) {
      const red = (this.shape && this.shape.redlineRpm) || 3000, k = clamp((v.rpm || 0) / red, 0, 1), K = this.truck;
      acc[4] += dt * (5 + 30 * k * k);
      if (acc[4] >= 1) {
        const p = new THREE.Vector3(K.stack.x, K.stack.y, K.stack.z).applyMatrix4(K.root.matrixWorld);
        c.copy(SMOKEC);
        while (acc[4] >= 1) { acc[4] -= 1; this.smoke.spawn(p.x, p.y, p.z, (v.vx || 0) * 0.3 - 0.3 + (rnd() - 0.5) * 0.3, 0.3 + rnd() * 0.3, (rnd() - 0.5) * 0.3, c, 0.25 + 0.25 * k, 1.4 + rnd()); }
      }
    }
  }
}
