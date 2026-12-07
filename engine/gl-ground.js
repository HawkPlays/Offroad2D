// engine/gl-ground.js — WebGL ground look (no DOM): surface classes, the blended two-class PBR ground material (trail top, front
// face, boulders), the boulder mesh built from its physics shape, the contact-shadow blob texture. Used by renderer-gl.js.
import * as THREE from './vendor/three.mjs';

/** Trail-top texture class per surface name (first regex hit); ref = the class's reference colour (the surface the processed
 *  texture stands for as-is): another surface of the class is tinted by gradeHex(its colour) / gradeHex(ref). */
export const SURF_TEX = [
  ['rock', /rock|stone|boulder|slab|ledge|granite|concrete/, '#6e7379'],
  ['clay', /clay/, '#7a5a3e'],                                   // clay, slickclay (before mud: "slick")
  ['mud', /mud|bog|swamp|slick/, '#463325'],                     // mud, slickmud, deepmud
  ['gravel', /gravel|scree|ford|water|river|shale/, '#8f846f'],
  ['grassdirt', /grass/, '#5e5838'],                             // future top surface "grassdirt" (no level uses it yet)
  ['dirt', /./, '#7b5d3c'],
];
export const surfClass = n => SURF_TEX.find(c => c[1].test(n || 'dirt'));
/** Front-face texture class under a top surface: rock under rock / scree, gravel under gravel (ford), dirt under the rest. */
export const faceClass = n => (/scree/.test(n || '') ? 'rock' : (c => (c === 'rock' || c === 'gravel' ? c : 'dirt'))(surfClass(n)[0]));
export const TEX_CLASSES = ['dirt', 'mud', 'rock', 'gravel', 'clay', 'grassdirt', 'boulder', 'log1', 'log2'];

const VERT_PARS = `attribute vec2 guv; attribute vec3 gcA; attribute vec3 gcB; attribute vec2 gw;
varying vec2 vGuv; varying vec3 vGcA; varying vec3 vGcB; varying vec2 vGw;`;
const FRAG_PARS = `uniform sampler2D gMapA, gNrmA, gMapB, gNrmB; uniform float gScA, gScB, gNrmS, gMacro;
varying vec2 vGuv; varying vec3 vGcA; varying vec3 vGcB; varying vec2 vGw;
float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + 1.0), f.x), f.y); }
mat3 gTBN(vec3 p, vec3 N, vec2 uv) {                       // three's getTangentFrame (derivative TBN, no tangent attribute)
  vec3 q0 = dFdx(p), q1 = dFdy(p); vec2 st0 = dFdx(uv), st1 = dFdy(uv); N = normalize(N);
  vec3 q1p = cross(q1, N), q0p = cross(N, q0), T = q1p * st0.x + q0p * st1.x, B = q1p * st0.y + q0p * st1.y;
  float det = max(dot(T, T), dot(B, B)); float s = det == 0.0 ? 0.0 : inversesqrt(det); return mat3(T * s, B * s, N); }`;
// colour: class A / B texture x its tint (vertex), blended by the height-aware weight gB (vGw.x: 0 = A, 1 = B; the transition
// edge follows the texture's light / dark detail + world noise, so a class change never reads as a straight line); macro =
// low-frequency world noise (breaks the tile repeat); roughness = map x vGw.y (wet surfaces < 1); normal = blended map.
const FRAG_MAP = `vec2 uA = vGuv * gScA, uB = vGuv * gScB;
  vec3 cA = texture2D(gMapA, uA).rgb, cB = texture2D(gMapB, uB).rgb;
  float gB = vGw.x;
  if (gB > 0.001 && gB < 0.999) gB = clamp((gB - 0.5) * 1.3 + 0.5 + (dot(cB, vec3(0.3, 0.6, 0.1)) - dot(cA, vec3(0.3, 0.6, 0.1))) * 1.2
    + (gNoise(vGuv * 1.3) - 0.5) * 0.5 + (gNoise(vGuv * 4.1) - 0.5) * 0.2, 0.0, 1.0);
  float macro = 1.0 + ((gNoise(vGuv * 0.19) - 0.5) + (gNoise(vGuv * 0.61 + 7.3) - 0.5) * 0.5) * gMacro;
  diffuseColor.rgb *= mix(cA * vGcA, cB * vGcB, gB) * macro;`;
const FRAG_ROUGH = `vec4 nA = texture2D(gNrmA, uA), nB = texture2D(gNrmB, uB);
  float roughnessFactor = clamp(roughness * mix(nA.b, nB.b, gB) * vGw.y, 0.05, 1.0);`;
const FRAG_NORMAL = `{ vec2 nxy = (mix(nA.xy, nB.xy, gB) * 2.0 - 1.0) * gNrmS;
  normal = normalize(gTBN(-vViewPosition, normal, uA) * vec3(nxy, sqrt(max(0.0, 1.0 - dot(nxy, nxy))))); }`;

// triplanar (box-projected) variant for boulders: object-space position / normal in metres (no swimming when a boulder moves,
// no stretching on the rounded ends); colour + roughness blended by |n|^4; normals: UDN blend of the 3 projections, object ->
// view through the object axes in view space (vertex varyings)
const TRI_VERT = `varying vec3 vOP; varying vec3 vON; varying vec3 vTX; varying vec3 vTY; varying vec3 vTZ;`;
const TRI_VERT_MAIN = `vOP = position; vON = normal; vTX = normalMatrix * vec3(1.0, 0.0, 0.0); vTY = normalMatrix * vec3(0.0, 1.0, 0.0); vTZ = normalMatrix * vec3(0.0, 0.0, 1.0);`;
const TRI_FRAG = `varying vec3 vOP; varying vec3 vON; varying vec3 vTX; varying vec3 vTY; varying vec3 vTZ;`;
const TRI_MAP = `vec3 tN = normalize(vON), bw = pow(abs(tN), vec3(4.0)); bw /= bw.x + bw.y + bw.z;
  vec2 ux = vOP.zy * gScA, uy = vOP.xz * gScA, uz = vOP.xy * gScA, uA = uz; float gB = 0.0;
  vec3 tc = texture2D(gMapA, ux).rgb * bw.x + texture2D(gMapA, uy).rgb * bw.y + texture2D(gMapA, uz).rgb * bw.z;
  float macro = 1.0 + ((gNoise(vOP.xz * 0.9 + vOP.y) - 0.5) + (gNoise(vOP.zy * 2.3) - 0.5) * 0.5) * gMacro;
  diffuseColor.rgb *= tc * vGcA * macro;`;
const TRI_ROUGH = `vec4 nX = texture2D(gNrmA, ux), nY = texture2D(gNrmA, uy), nZ = texture2D(gNrmA, uz);
  float roughnessFactor = clamp(roughness * dot(bw, vec3(nX.b, nY.b, nZ.b)) * vGw.y, 0.05, 1.0);`;
const TRI_NORMAL = `{ vec2 tx = (nX.xy * 2.0 - 1.0) * gNrmS, ty = (nY.xy * 2.0 - 1.0) * gNrmS, tz = (nZ.xy * 2.0 - 1.0) * gNrmS;
  vec3 wx = vec3(tx.xy + tN.zy, abs(tN.x) * sign(tN.x)).zyx, wy = vec3(ty.xy + tN.xz, tN.y).xzy, wz = vec3(tz.xy + tN.xy, tN.z);
  vec3 on = normalize(wx * bw.x + wy * bw.y + wz * bw.z);
  normal = normalize(mat3(vTX, vTY, vTZ) * on); }`;

/** Ground material (MeshStandard, metalness 0): textures of class a + class b (T[c] = {c: colour, n: normal xy + roughness}),
 *  uv in world metres (attribute guv) x 1 / tile metres (sa, sb). Vertex attributes: gcA / gcB = tint x shade per class, gw =
 *  (B weight, roughness scale). One shader program for every ground material. */
export function groundMaterial(T, a, b, sa, sb, o = {}) {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, flatShading: !!o.flat });
  const U = { gMapA: { value: T[a].c }, gNrmA: { value: T[a].n }, gMapB: { value: T[b].c }, gNrmB: { value: T[b].n },
    gScA: { value: 1 / sa }, gScB: { value: 1 / sb }, gNrmS: { value: o.normal ?? 1 }, gMacro: { value: o.macro ?? 0.22 } };
  m.userData.ground = U;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    const T3 = !!o.tri;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_PARS + (T3 ? TRI_VERT : ''))
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvGuv = guv; vGcA = gcA; vGcB = gcB; vGw = gw;' + (T3 ? TRI_VERT_MAIN : ''));
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG_PARS + (T3 ? TRI_FRAG : ''))
      .replace('#include <map_fragment>', T3 ? TRI_MAP : FRAG_MAP).replace('#include <roughnessmap_fragment>', T3 ? TRI_ROUGH : FRAG_ROUGH)
      .replace('#include <normal_fragment_maps>', T3 ? TRI_NORMAL : FRAG_NORMAL);
  };
  m.customProgramCacheKey = () => 'o2d-ground' + (o.flat ? '-flat' : '') + (o.tri ? '-tri' : '');
  return m;
}

/** Ground attributes on a geometry of n vertices (guv, gcA, gcB, gw), all zero. */
export function groundAttrs(geo, n) {
  geo.setAttribute('guv', new THREE.BufferAttribute(new Float32Array(2 * n), 2));
  geo.setAttribute('gcA', new THREE.BufferAttribute(new Float32Array(3 * n), 3));
  geo.setAttribute('gcB', new THREE.BufferAttribute(new Float32Array(3 * n), 3));
  geo.setAttribute('gw', new THREE.BufferAttribute(new Float32Array(2 * n), 2));
  return geo;
}

const hash = (i, k) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
/** Boulder mesh from its physics shape: a circle of radius r (planck CircleShape, local x-y, centre = body origin) swept over
 *  z0..z1 (the log's z span). Seeded per boulder (no two alike): the cross-section stays ON the circle where it can touch the
 *  ground or a tyre (radial jitter ≤ jit·r, zero mean, low order: lumps, not spikes), the ends taper round over `end` m (physics:
 *  a shallow z overlap < LOG.glance only brushes it), a slight twist + per-ring wobble. guv = (arc metres, z metres). */
export function boulderGeometry(r, z0, z1, seed, o = {}) {
  const NA = o.seg || 22, span = Math.max(0.05, z1 - z0), E = Math.min(o.end ?? 0.32, span / 2), jit = o.jit ?? 0.035;
  const zr = [];                                                      // ring z: dense over the rounded ends, coarse between
  for (let k = 0; k <= 4; k++) zr.push(z0 + E * (1 - Math.cos(k / 4 * Math.PI / 2)));
  const mid = Math.max(1, Math.round((span - 2 * E) / 0.35));
  for (let k = 1; k < mid; k++) zr.push(z0 + E + (span - 2 * E) * k / mid);
  for (let k = 4; k >= 0; k--) zr.push(z1 - E * (1 - Math.cos(k / 4 * Math.PI / 2)));
  const Z = [...new Set(zr.map(z => +z.toFixed(5)))].sort((a, b) => a - b), NZ = Z.length;
  const ph = [0, 1, 2, 3].map(k => hash(seed, k) * Math.PI * 2), am = [0, 1, 2, 3].map(k => (hash(seed, k + 9) - 0.5) * 2);
  const nv = NZ * NA + 2, pos = new Float32Array(3 * nv), uv = new Float32Array(2 * nv), idx = [];
  for (let j = 0; j < NZ; j++) {
    const z = Z[j], e = Math.min(z - z0, z1 - z) / E, taper = e >= 1 ? 1 : 0.42 + 0.58 * Math.sqrt(Math.max(0, 1 - (1 - e) ** 2));
    const tw = (hash(seed, 20 + j) - 0.5) * 0.25 + (z - z0) * 0.35 * am[3];
    for (let i = 0; i < NA; i++) {
      const a = i / NA * Math.PI * 2 + tw;
      // low-order lumps (2nd-4th harmonics) + a small per-vertex chip; e < 1: the end cap is free to be rougher
      let d = am[0] * Math.cos(2 * a + ph[0]) * 0.5 + am[1] * Math.cos(3 * a + ph[1]) * 0.35 + am[2] * Math.cos(4 * a + ph[2] + z * 3) * 0.25
        + (hash(seed * 7 + j, i) - 0.5) * 0.5;
      d *= jit * (e >= 1 ? 1 : 1.6);
      const R = r * taper * (1 + d), k = j * NA + i;
      pos[3 * k] = Math.cos(a) * R; pos[3 * k + 1] = Math.sin(a) * R; pos[3 * k + 2] = z;
      uv[2 * k] = (a / (Math.PI * 2)) * 2 * Math.PI * r; uv[2 * k + 1] = z;
    }
  }
  const c0 = NZ * NA, c1 = c0 + 1;                                   // end cap centres
  pos.set([0, 0, Z[0] - 0.02], 3 * c0); pos.set([0, 0, Z[NZ - 1] + 0.02], 3 * c1); uv.set([0, Z[0]], 2 * c0); uv.set([0.5, Z[NZ - 1]], 2 * c1);
  for (let j = 0; j < NZ - 1; j++) for (let i = 0; i < NA; i++) {
    const i1 = (i + 1) % NA, a = j * NA + i, b = j * NA + i1, c = (j + 1) * NA + i1, d = (j + 1) * NA + i;
    idx.push(a, b, c, a, c, d);
  }
  for (let i = 0; i < NA; i++) { const i1 = (i + 1) % NA; idx.push(c0, i1, i); idx.push(c1, (NZ - 1) * NA + i, (NZ - 1) * NA + i1); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); groundAttrs(geo, nv);
  geo.attributes.guv.array.set(uv); geo.setIndex(idx); geo.computeVertexNormals(); geo.computeBoundingSphere();
  return geo;
}
/** Radial distance of a boulder mesh's cross-section from its circle (tests: visual vs collision shape) over the full-radius rings
 *  (|z − end| ≥ end taper; rest = the unseated shape): { out: max outward, inn: max inward (≤ 0) } in m. */
export function boulderFit(geo, r, z0, z1, end = 0.32, rest = null) {
  const P = rest || geo.attributes.position.array, E = Math.min(end, (z1 - z0) / 2); let out = 0, inn = 0;
  for (let k = 0; k < P.length / 3 - 2; k++) {
    if (P[3 * k + 2] < z0 + E - 1e-4 || P[3 * k + 2] > z1 - E + 1e-4) continue;
    const d = Math.hypot(P[3 * k], P[3 * k + 1]) - r; out = Math.max(out, d); inn = Math.min(inn, d);
  }
  return { out, inn };
}

/** Soft blob (contact shadow): alpha = (1 − d²)² radial, white RGB; n² texels. */
export function blobTexture(n = 64) {
  const d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x + 0.5) / n * 2 - 1, v = (y + 0.5) / n * 2 - 1, q = Math.max(0, 1 - (u * u + v * v)), i = 4 * (y * n + x);
    d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = Math.round(q * q * 255);
  }
  const t = new THREE.DataTexture(d, n, n); t.needsUpdate = true; t.magFilter = t.minFilter = THREE.LinearFilter; return t;
}
