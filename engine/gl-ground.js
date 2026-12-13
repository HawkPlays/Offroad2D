// engine/gl-ground.js — WebGL ground look (no DOM): surface classes, the blended two-class PBR ground material (trail top, front
// face, boulders), the boulder mesh built from its physics shape, the contact-shadow blob texture. Used by renderer-gl.js.
import * as THREE from './vendor/three.mjs';
import { triDisp } from './gl-detail.js';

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
export const TEX_CLASSES = ['dirt', 'mud', 'rock', 'gravel', 'clay', 'grassdirt', 'boulder', 'log1', 'log2', 'plank_h', 'plank_v'];

const VERT_PARS = `attribute vec2 guv; attribute vec3 gcA; attribute vec3 gcB; attribute vec2 gw; attribute float gsh;
varying float vGsh; varying vec2 vGuv; varying vec3 vGcA; varying vec3 vGcB; varying vec2 vGw;`;
const FRAG_PARS = `uniform sampler2D gMapA, gNrmA, gMapB, gNrmB; uniform float gScA, gScB, gNrmS, gMacro, gWet, gDet; uniform vec3 gSky;
varying vec2 vGuv; varying vec3 vGcA; varying vec3 vGcB; varying vec2 vGw; varying float vGsh;
float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + 1.0), f.x), f.y); }
mat3 gTBN(vec3 p, vec3 N, vec2 uv) {                       // three's getTangentFrame (derivative TBN, no tangent attribute)
  vec3 q0 = dFdx(p), q1 = dFdy(p); vec2 st0 = dFdx(uv), st1 = dFdy(uv); N = normalize(N);
  vec3 q1p = cross(q1, N), q0p = cross(N, q0), T = q1p * st0.x + q0p * st1.x, B = q1p * st0.y + q0p * st1.y;
  float det = max(dot(T, T), dot(B, B)); float s = det == 0.0 ? 0.0 : inversesqrt(det); return mat3(T * s, B * s, N); }
// stochastic hex tiling (gStoch 1; Mikkelsen 2022): world uv on a triangle grid (cells ≈ 0.64 texture tile), each grid vertex
// a random rotation + offset; a pixel blends its 3 vertices' samples (barycentric^5, luminance-weighted: the seams follow the
// texture's own detail, no contrast loss). Gradients from the unrotated uv (no mip seams). Normal xy rotated back to uv space.
uniform float gStoch, gMacroL;
vec3 gHw; mat2 gHr[3]; vec2 gHo[3];
vec2 gH2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
void gHexInit(vec2 p) {
  vec2 sk = vec2(p.x - 0.57735027 * p.y, 1.15470054 * p.y) * 3.4641016;
  vec2 id = floor(sk); vec3 t = vec3(fract(sk), 0.0); t.z = 1.0 - t.x - t.y;
  float s = step(0.0, -t.z), s2 = 2.0 * s - 1.0;
  gHw = vec3(-t.z * s2, s - t.y * s2, s - t.x * s2);
  vec2 v0 = id + vec2(s), v1 = id + vec2(s, 1.0 - s), v2 = id + vec2(1.0 - s, s);
  for (int i = 0; i < 3; i++) { vec2 v = i == 0 ? v0 : i == 1 ? v1 : v2, h = gH2(v); float a = h.x * 6.2831853, c = cos(a), sn = sin(a); gHr[i] = mat2(c, sn, -sn, c); gHo[i] = gH2(v + 17.31); }
}
vec4 gColH(sampler2D t, vec2 u) {                            // first (colour A) lookup: also fixes the final weights gHw
  vec2 dx = dFdx(u), dy = dFdy(u); vec4 c0 = textureGrad(t, gHr[0] * u + gHo[0], gHr[0] * dx, gHr[0] * dy), c1 = textureGrad(t, gHr[1] * u + gHo[1], gHr[1] * dx, gHr[1] * dy), c2 = textureGrad(t, gHr[2] * u + gHo[2], gHr[2] * dx, gHr[2] * dy);
  vec3 L = vec3(dot(c0.rgb, vec3(0.3, 0.6, 0.1)), dot(c1.rgb, vec3(0.3, 0.6, 0.1)), dot(c2.rgb, vec3(0.3, 0.6, 0.1)));
  vec3 W = gHw * gHw; W = W * W * gHw * (0.35 + 1.3 * L); gHw = W / max(1e-5, W.x + W.y + W.z);
  return c0 * gHw.x + c1 * gHw.y + c2 * gHw.z;
}
vec4 gTexH(sampler2D t, vec2 u) {                            // later colour lookups (class B): the weights of gColH
  vec2 dx = dFdx(u), dy = dFdy(u);
  return textureGrad(t, gHr[0] * u + gHo[0], gHr[0] * dx, gHr[0] * dy) * gHw.x + textureGrad(t, gHr[1] * u + gHo[1], gHr[1] * dx, gHr[1] * dy) * gHw.y + textureGrad(t, gHr[2] * u + gHo[2], gHr[2] * dx, gHr[2] * dy) * gHw.z;
}
vec4 gNrmH(sampler2D t, vec2 u) {                            // normal map (xy rotated back into the uv frame) + roughness (b)
  vec2 dx = dFdx(u), dy = dFdy(u), xy = vec2(0.0); float b = 0.0;
  for (int i = 0; i < 3; i++) { vec4 n = textureGrad(t, gHr[i] * u + gHo[i], gHr[i] * dx, gHr[i] * dy); float w = i == 0 ? gHw.x : i == 1 ? gHw.y : gHw.z; xy += w * (transpose(gHr[i]) * (n.xy * 2.0 - 1.0)); b += w * n.b; }
  return vec4(xy * 0.5 + 0.5, b, 1.0);
}`;
// wet ground (surfaces with a wet roughness scale vGw.y < 1: mud, clay, slick, ford; off on LOW: gWet 0): darker damp patches
// with soft edges (world noise) + flat glossy puddle decals on the flat top only (no depth, no physics)
const WET_MAP = `
  float gWetK = 0.0, gPud = 0.0;
  if (gWet > 0.5 && vGw.y < 0.995) {
    vec3 gFn = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
    float gUp = abs(dot(gFn, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz))), gWk = clamp((1.0 - vGw.y) * 3.0, 0.0, 1.0);
    gWetK = gWk * smoothstep(0.4, 0.7, gNoise(vGuv * 0.42 + 2.3) * 0.7 + gNoise(vGuv * 1.7 + 0.7) * 0.3);
    gPud = gWk * smoothstep(0.95, 0.99, gUp) * smoothstep(0.74, 0.8, gNoise(vGuv * vec2(0.45, 0.8) + 5.1) * 0.75 + gNoise(vGuv * 2.3) * 0.25);   // few, small, soft-edged
    diffuseColor.rgb *= 1.0 - 0.34 * gWetK - 0.4 * gPud;
  }`;
const WET_ROUGH = `
  roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.45, gWetK); roughnessFactor = mix(roughnessFactor, 0.08, gPud);`;
// puddle: flat normal + the sky light colour as a faint reflection (gSky = hemi sky x intensity: something to reflect at dusk /
// overcast too; three's env map would treat the oblique view as grazing everywhere)
const WET_NORMAL = `
  normal = normalize(mix(normal, gN0, gPud)); totalEmissiveRadiance += gSky * (0.05 * gPud + 0.01 * gWetK);`;

// colour: class A / B texture x its tint (vertex), blended by the height-aware weight gB (vGw.x: 0 = A, 1 = B; the transition
// edge follows the texture's light / dark detail + world noise, so a class change never reads as a straight line); macro =
// low-frequency world noise (breaks the tile repeat); roughness = map x vGw.y (wet surfaces < 1); normal = blended map.
const FRAG_MAP = `vec2 uA = vGuv * gScA, uB = vGuv * gScB; vec3 cA, cB;
  if (gStoch > 0.5) { gHexInit(uA * 0.45); cA = gColH(gMapA, uA).rgb; cB = gTexH(gMapB, uB).rgb; } else { cA = texture2D(gMapA, uA).rgb; cB = texture2D(gMapB, uB).rgb; }
  float gB = vGw.x;
  if (gB > 0.001 && gB < 0.999) gB = clamp((gB - 0.5) * 1.3 + 0.5 + (dot(cB, vec3(0.3, 0.6, 0.1)) - dot(cA, vec3(0.3, 0.6, 0.1))) * 1.2
    + (gNoise(vGuv * 1.3) - 0.5) * 0.5 + (gNoise(vGuv * 4.1) - 0.5) * 0.2, 0.0, 1.0);
  float macro = 1.0 + ((gNoise(vGuv * 0.19) - 0.5) + (gNoise(vGuv * 0.61 + 7.3) - 0.5) * 0.5) * gMacro + (gNoise(vGuv * 0.045 + 3.1) - 0.5) * gMacro * gMacroL;
  diffuseColor.rgb *= mix(cA * vGcA, cB * vGcB, gB) * macro;`;
// gDet 0 (low tier): no normal-map reads: flat normal xy, mid roughness (GDET_N)
const GDET_N = 'vec4(0.5, 0.5, 0.85, 1.0)';
const FRAG_ROUGH = `vec4 nA, nB; if (gDet < 0.5) { nA = nB = ${GDET_N}; } else if (gStoch > 0.5) { nA = gNrmH(gNrmA, uA); nB = gNrmH(gNrmB, uB); } else { nA = texture2D(gNrmA, uA); nB = texture2D(gNrmB, uB); }
  float roughnessFactor = clamp(roughness * mix(nA.b, nB.b, gB) * mix(1.0, vGw.y, gWet), 0.05, 1.0);`;
const FRAG_NORMAL = `{ vec3 gN0 = normal; vec2 nxy = (mix(nA.xy, nB.xy, gB) * 2.0 - 1.0) * gNrmS;
  if (gDet > 0.5) normal = normalize(gTBN(-vViewPosition, normal, uA) * vec3(nxy, sqrt(max(0.0, 1.0 - dot(nxy, nxy)))));` + WET_NORMAL + ` }`;

// steep variant (trail top, o.steep): the top uv (arc along the run, z) smears into streaks on the near-vertical sides of zone
// steps / blocks (a side zone's walls face z, and its x-facing ends rise inside one arc step). Where the mesh normal is steep
// (|n.y| < 0.8 -> fully at < 0.5) colour, roughness and normal come from world projections instead: x-facing (z, y), z-facing
// (x, y), blended by |n|^4; the trail top itself (flat / sloped) keeps the top uv (no extra texture reads there: branch).
const STEEP_MAP = `vec2 uA = vGuv * gScA, uB = vGuv * gScB; vec3 cA, cB;
  if (gStoch > 0.5) { gHexInit(uA * 0.45); cA = gColH(gMapA, uA).rgb; cB = gTexH(gMapB, uB).rgb; } else { cA = texture2D(gMapA, uA).rgb; cB = texture2D(gMapB, uB).rgb; }
  vec3 gN = normalize(vON); float gSt = 1.0 - smoothstep(0.5, 0.8, abs(gN.y));
  vec2 wbw = pow(abs(gN.xz) + 1e-3, vec2(4.0)); wbw /= wbw.x + wbw.y;
  vec2 uWX = vOP.zy, uWZ = vOP.xy;
  if (gSt > 0.001) {
    cA = mix(cA, texture2D(gMapA, uWX * gScA).rgb * wbw.x + texture2D(gMapA, uWZ * gScA).rgb * wbw.y, gSt);
    cB = mix(cB, texture2D(gMapB, uWX * gScB).rgb * wbw.x + texture2D(gMapB, uWZ * gScB).rgb * wbw.y, gSt);
  }
  float gB = vGw.x;
  if (gB > 0.001 && gB < 0.999) gB = clamp((gB - 0.5) * 1.3 + 0.5 + (dot(cB, vec3(0.3, 0.6, 0.1)) - dot(cA, vec3(0.3, 0.6, 0.1))) * 1.2
    + (gNoise(vGuv * 1.3) - 0.5) * 0.5 + (gNoise(vGuv * 4.1) - 0.5) * 0.2, 0.0, 1.0);
  float macro = 1.0 + ((gNoise(vGuv * 0.19) - 0.5) + (gNoise(vGuv * 0.61 + 7.3) - 0.5) * 0.5) * gMacro + (gNoise(vGuv * 0.045 + 3.1) - 0.5) * gMacro * gMacroL;
  diffuseColor.rgb *= mix(cA * vGcA, cB * vGcB, gB) * macro;`;
const STEEP_ROUGH = `vec4 nA, nB, nWX = vec4(0.5, 0.5, 1.0, 1.0), nWZ = nWX;
  if (gDet < 0.5) { nA = nB = ${GDET_N}; nWX = nWZ = nA; } else if (gStoch > 0.5) { nA = gNrmH(gNrmA, uA); nB = gNrmH(gNrmB, uB); } else { nA = texture2D(gNrmA, uA); nB = texture2D(gNrmB, uB); }
  if (gSt > 0.001 && gDet > 0.5) {
    nWX = mix(texture2D(gNrmA, uWX * gScA), texture2D(gNrmB, uWX * gScB), gB);
    nWZ = mix(texture2D(gNrmA, uWZ * gScA), texture2D(gNrmB, uWZ * gScB), gB);
  }
  float roughnessFactor = clamp(roughness * mix(mix(nA.b, nB.b, gB), nWX.b * wbw.x + nWZ.b * wbw.y, gSt) * mix(1.0, vGw.y, gWet), 0.05, 1.0);`;
const STEEP_NORMAL = `{ vec3 gN0 = normal; vec2 nxy = (mix(nA.xy, nB.xy, gB) * 2.0 - 1.0) * gNrmS;
  vec3 nTop = gDet > 0.5 ? normalize(gTBN(-vViewPosition, normal, uA) * vec3(nxy, sqrt(max(0.0, 1.0 - dot(nxy, nxy))))) : normal;
  if (gSt > 0.001 && gDet > 0.5) {
    vec2 tx = (nWX.xy * 2.0 - 1.0) * gNrmS, tz = (nWZ.xy * 2.0 - 1.0) * gNrmS;
    vec3 wx = vec3(tx.xy + gN.zy, gN.x).zyx, wz = vec3(tz.xy + gN.xy, gN.z);
    nTop = normalize(mix(nTop, normalize(mat3(vTX, vTY, vTZ) * normalize(wx * wbw.x + wz * wbw.y)), gSt));
  }
  normal = nTop;` + WET_NORMAL + ` }`;

// triplanar variant for boulders, rock-strip stones and rock faces: object-space position / normal in metres (no swimming when a boulder moves,
// no stretching on the rounded ends); colour + roughness blended by |n|^4; normals: UDN blend of the 3 projections, object ->
// view through the object axes in view space (vertex varyings)
const TRI_VERT = `varying vec3 vOP; varying vec3 vON; varying vec3 vTX; varying vec3 vTY; varying vec3 vTZ;`;
const TRI_VERT_MAIN = `vOP = position; vON = normal; vTX = normalMatrix * vec3(1.0, 0.0, 0.0); vTY = normalMatrix * vec3(0.0, 1.0, 0.0); vTZ = normalMatrix * vec3(0.0, 0.0, 1.0);`;
const TRI_FRAG = `varying vec3 vOP; varying vec3 vON; varying vec3 vTX; varying vec3 vTY; varying vec3 vTZ;`;
// blend weights: a soft triplanar blend (|n| − 0.2, cubed, normalised): the projections cross-fade over ~35 deg around each
// box edge instead of the hard |n|^4 seams of a box projection, while a flat face still takes one projection only
const TRI_MAP = `vec3 tN = normalize(vON), bw = pow(max(abs(tN) - 0.2, 0.0), vec3(3.0)); bw /= bw.x + bw.y + bw.z + 1e-5;
  vec2 ux = vOP.zy * gScA, uy = vOP.xz * gScA, uz = vOP.xy * gScA, uA = uz; float gB = 0.0;
  vec3 tc = texture2D(gMapA, ux).rgb * bw.x + texture2D(gMapA, uy).rgb * bw.y + texture2D(gMapA, uz).rgb * bw.z;
  // detail layer (2.7x, offset): 30 % brightness modulation, so a 2 m boulder never shows one tile's pattern (not with gDet 0)
  if (gDet > 0.5) { vec3 td = texture2D(gMapA, ux * 2.7 + 0.31).rgb * bw.x + texture2D(gMapA, uy * 2.7 + 0.53).rgb * bw.y + texture2D(gMapA, uz * 2.7 + 0.17).rgb * bw.z;
    tc = mix(tc, tc * (0.6 + 0.8 * dot(td, vec3(0.2126, 0.7152, 0.0722)) / max(0.02, dot(tc, vec3(0.2126, 0.7152, 0.0722)))), 0.3); }
  float macro = 1.0 + ((gNoise(vOP.xz * 0.9 + vOP.y) - 0.5) + (gNoise(vOP.zy * 2.3) - 0.5) * 0.5) * gMacro;
  diffuseColor.rgb *= tc * vGcA * macro;`;
const TRI_ROUGH = `vec4 nX = ${GDET_N}, nY = nX, nZ = nX; if (gDet > 0.5) { nX = texture2D(gNrmA, ux); nY = texture2D(gNrmA, uy); nZ = texture2D(gNrmA, uz); }
  float roughnessFactor = clamp(roughness * dot(bw, vec3(nX.b, nY.b, nZ.b)) * mix(1.0, vGw.y, gWet), 0.05, 1.0);`;
const TRI_NORMAL = `{ vec2 tx = (nX.xy * 2.0 - 1.0) * gNrmS, ty = (nY.xy * 2.0 - 1.0) * gNrmS, tz = (nZ.xy * 2.0 - 1.0) * gNrmS;
  vec3 wx = vec3(tx.xy + tN.zy, abs(tN.x) * sign(tN.x)).zyx, wy = vec3(ty.xy + tN.xz, tN.y).xzy, wz = vec3(tz.xy + tN.xy, tN.z);
  vec3 on = normalize(wx * bw.x + wy * bw.y + wz * bw.z);
  normal = normalize(mat3(vTX, vTY, vTZ) * on); }`;

// sun shadow term x (1 - gsh)
const SUN_SHADOW = THREE.ShaderChunk.lights_fragment_begin.replace('directionalLightShadow.shadowIntensity', 'directionalLightShadow.shadowIntensity * (1.0 - vGsh)');
/** Wet ground knobs shared by every ground material: gWet (0 on LOW graphics: no wet patches / puddles / wet roughness),
 *  gSky (sky light colour x intensity, renderer _light), gDet (0 on tiers without `detail`: no normal-map / detail-layer reads). */
export const GROUND_WET = { gWet: { value: 1 }, gSky: { value: new THREE.Color(0, 0, 0) }, gDet: { value: 1 } };
/** Ground material (MeshStandard, metalness 0): textures of class a + class b (T[c] = {c: colour, n: normal xy + roughness}),
 *  uv in world metres (attribute guv) x 1 / tile metres (sa, sb). Vertex attributes: gcA / gcB = tint x shade per class, gw =
 *  (B weight, roughness scale), gsh (front faces only, unset = 0) = how far the sun shadow is faded out. One shader program for every ground material. */
export function groundMaterial(T, a, b, sa, sb, o = {}) {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, flatShading: !!o.flat });
  const U = { gMapA: { value: T[a].c }, gNrmA: { value: T[a].n }, gMapB: { value: T[b].c }, gNrmB: { value: T[b].n },
    gScA: { value: 1 / sa }, gScB: { value: 1 / sb }, gNrmS: { value: o.normal ?? 1 }, gMacro: { value: o.macro ?? 0.22 }, gStoch: { value: 0 }, gMacroL: { value: 0 } };
  m.userData.ground = U; m.userData.stochOK = !!o.stoch && !o.tri;   // stochastic tiling allowed (ground classes; never planks / bark: their grain has a direction)
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U, GROUND_WET);
    const T3 = !!o.tri, ST = !T3 && !!o.steep, OP = T3 || ST;          // OP: object-space position / normal varyings
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_PARS + (OP ? TRI_VERT : ''))
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvGuv = guv; vGcA = gcA; vGcB = gcB; vGw = gw; vGsh = gsh;' + (OP ? TRI_VERT_MAIN : ''));
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG_PARS + (OP ? TRI_FRAG : ''))
      .replace('#include <map_fragment>', T3 ? TRI_MAP : (ST ? STEEP_MAP : FRAG_MAP) + WET_MAP).replace('#include <roughnessmap_fragment>', T3 ? TRI_ROUGH : (ST ? STEEP_ROUGH : FRAG_ROUGH) + WET_ROUGH)
      .replace('#include <lights_fragment_begin>', SUN_SHADOW).replace('#include <normal_fragment_maps>', T3 ? TRI_NORMAL : ST ? STEEP_NORMAL : FRAG_NORMAL);
  };
  m.customProgramCacheKey = () => 'o2d-ground' + (o.flat ? '-flat' : '') + (o.tri ? '-tri' : o.steep ? '-steep' : '');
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

// -- boulders -----------------------------------------------------------------------------------------------------------------
const hash = (i, k) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
const h3 = (x, y, z, s) => { const v = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + s * 19.19) * 43758.5453; return v - Math.floor(v); };
/** Seeded 3D value noise (−1..1), smooth. */
function noise3(x, y, z, s) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), f = t => t * t * (3 - 2 * t);
  const u = f(x - xi), v = f(y - yi), w = f(z - zi), L = (a, b, t) => a + (b - a) * t;
  const c = (i, j, k) => h3(xi + i, yi + j, zi + k, s);
  return 2 * L(L(L(c(0, 0, 0), c(1, 0, 0), u), L(c(0, 1, 0), c(1, 1, 0), u), v), L(L(c(0, 0, 1), c(1, 0, 1), u), L(c(0, 1, 1), c(1, 1, 1), u), v), w) - 1;
}
export const fbm = (x, y, z, s, oct = 3) => { let a = 0, m = 0.5, q = 1; for (let o = 0; o < oct; o++) { a += m * noise3(x * q, y * q, z * q, s + o * 7); m *= 0.5; q *= 2.13; } return a; };

/** Boulder mesh from its physics shape: the planck circle (radius r, body origin, local x-y) over the log's z span z0..z1.
 *  Contact zone (above centre − 0.35 r, inside the ends: what a tyre / chassis can touch) stays on the circle within
 *  o.jit·r (low 3D noise lumps, shallow chips); the underside (buried / seated) and the ends (physics only brushes a shallow z
 *  overlap, LOG.glance) are free: deeper lumps, blunt asymmetric broken ends (superellipse taper, power per end), flat chipped
 *  facets (seeded plane cuts), creased normals (sharp edges between facets, smooth inside). Per-vertex `cav` (−1 hollow .. 1
 *  bump) for the colour pass. Non-indexed. */
export function boulderGeometry(r, z0, z1, seed, o = {}) {
  const NA = o.seg || 40, span = Math.max(0.1, z1 - z0), jit = o.jit ?? 0.035, S = seed % 1000 + 1;
  const E0 = Math.min(span * 0.3, 0.45, r * (0.35 + 0.2 * hash(S, 1))), E1 = Math.min(span * 0.3, 0.45, r * (0.35 + 0.2 * hash(S, 2)));   // ends ≤ 0.45 m
  const p0 = 3 + 2 * hash(S, 3), p1 = 3 + 2 * hash(S, 4);     // superellipse power: > 2 = blunter than a pill
  const Z = [], NZm = Math.max(2, Math.round((span - E0 - E1) / (o.dz || 0.1)));
  for (let k = 0; k <= 7; k++) Z.push(z0 + E0 * (1 - Math.cos(k / 7 * Math.PI / 2)));
  for (let k = 1; k < NZm; k++) Z.push(z0 + E0 + (span - E0 - E1) * k / NZm);
  for (let k = 7; k >= 0; k--) Z.push(z1 - E1 * (1 - Math.cos(k / 7 * Math.PI / 2)));
  const NZ = Z.length, nv = NZ * NA, P = new Float32Array(3 * nv), cav = new Float32Array(nv), zone = new Float32Array(nv), ring = new Float32Array(nv);
  // plane cuts (facets): normal mostly radial at a random angle, tilted along z; depth by zone
  const cuts = [];
  const nc = 14 + Math.floor(hash(S, 5) * 8);
  for (let c = 0; c < nc; c++) {
    const a = hash(S, 10 + c) * Math.PI * 2, zc = z0 + span * hash(S, 30 + c), tilt = (hash(S, 50 + c) - 0.5) * 0.5;
    const end = zc - z0 < E0 * 1.2 ? -1 : z1 - zc < E1 * 1.2 ? 1 : 0;
    const nz = end ? end * (0.6 + 0.4 * hash(S, 70 + c)) : tilt, n = [Math.cos(a), Math.sin(a), nz], L = Math.hypot(...n);
    const contact = !end && Math.sin(a) > -0.35;
    const depth = r * (contact ? jit * (0.5 + 0.5 * hash(S, 90 + c)) : end ? 0.08 + 0.14 * hash(S, 90 + c) : 0.06 + 0.12 * hash(S, 90 + c));
    cuts.push({ n: n.map(v => v / L), c: [Math.cos(a) * r, Math.sin(a) * r, end ? (end < 0 ? z0 : z1) : zc], depth, zc, w: end ? r : r * (0.6 + 0.8 * hash(S, 110 + c)) });
  }
  const fz = 1.6 / r;                                                  // noise frequency: a few lumps per diameter
  for (let j = 0; j < NZ; j++) {
    const z = Z[j], e0 = (z - z0) / E0, e1 = (z1 - z) / E1, e = Math.min(e0, e1), p = e0 < e1 ? p0 : p1;
    const taper = e >= 1 ? 1 : Math.pow(Math.max(0, 1 - Math.pow(1 - Math.max(0, e), p)), 1 / p);
    const rr0 = Math.max(0.5 + 0.15 * hash(S, e0 < e1 ? 6 : 7), taper);   // blunt broken end face, not a pill tip
    for (let i = 0; i < NA; i++) {
      const a = i / NA * Math.PI * 2 + (hash(S, 200 + j) - 0.5) * 0.04, ca = Math.cos(a), sa = Math.sin(a), k = j * NA + i;
      // contact zone = the whole top (sa > −0.35) over the WHOLE physics z span, ends included (a tyre or the chassis can touch
      // it anywhere): no end taper there, it blends in below (sa −0.6..−0.35); the ends' breakage lives on the underside + caps
      const contact = sa > -0.35, wt = Math.min(1, Math.max(0, (sa + 0.6) / 0.25)), rr = rr0 + (1 - rr0) * wt * wt * (3 - 2 * wt);
      const amp = contact ? jit : sa < -0.35 ? 0.12 : 0.1 + 0.05 * (1 - Math.min(1, e));
      let d = fbm(ca * r * fz, sa * r * fz, z * fz, S) * amp + fbm(ca * r * fz * 4, sa * r * fz * 4, z * fz * 4, S + 3, 2) * amp * 0.25;
      if (contact) d = Math.max(-jit, Math.min(jit * 0.6, d));        // never above the circle by more than 0.6 jit
      let R = r * rr * (1 + d), x = ca * R, y = sa * R, zz = z;
      if (e < 1 && !contact) zz = z + (e0 < e1 ? -1 : 1) * fbm(ca * 3, sa * 3, z, S + 9) * 0.06 * r * (1 - e) * (1 - wt);   // ragged end (below the top)
      // facets: push points beyond each plane back onto it (within the cut's width along z)
      for (const C of cuts) {
        if (Math.abs(zz - C.zc) > C.w && !(C.n[2] && Math.abs(C.n[2]) > 0.5)) continue;
        const px = x - (C.c[0] - C.n[0] * C.depth), py = y - (C.c[1] - C.n[1] * C.depth), pz = zz - (C.c[2] - C.n[2] * C.depth);
        const s = px * C.n[0] + py * C.n[1] + pz * C.n[2];
        if (s > 0) { x -= C.n[0] * s; y -= C.n[1] * s; zz -= C.n[2] * s; }
      }
      if (o.disp) {                                                    // displacement map (triplanar, registered with the texture)
        const en = e < 1 ? (e0 < e1 ? -1 : 1) * (1 - Math.max(0, e)) : 0, nl = Math.hypot(ca, sa, en);
        const dd = triDisp(o.disp, x, y, zz, ca / nl, sa / nl, en / nl, o.tile || 1.6, o.lod || 0) * (o.amp ?? 0.07) * 2;
        x += ca / nl * dd; y += sa / nl * dd; zz += en / nl * dd;
      }
      if (contact) {                                                   // contact zone: facets stay shallow (≤ 2 jit in, 0.6 jit out)
        const q = Math.hypot(x, y), qc = Math.max(r * (1 - 2 * jit), Math.min(r * (1 + 0.6 * jit), q)); x *= qc / q; y *= qc / q; zz = z;
      }
      P[3 * k] = x; P[3 * k + 1] = y; P[3 * k + 2] = zz;
      cav[k] = Math.max(-1, Math.min(1, (Math.hypot(x, y) / (r * rr) - 1) / 0.08)); zone[k] = contact ? (e >= 1 ? 1 : 3) : e >= 1 ? 2 : 0; ring[k] = j;
    }
  }
  // triangles (non-indexed: creased normals); ends closed by a fan to a jittered centre
  const tri = [], push = (a, b, c) => tri.push(a, b, c);
  for (let j = 0; j < NZ - 1; j++) for (let i = 0; i < NA; i++) { const i1 = (i + 1) % NA, a = j * NA + i, b = j * NA + i1, c = (j + 1) * NA + i1, d = (j + 1) * NA + i; push(a, b, c); push(a, c, d); }
  const ends = [[0, -1], [NZ - 1, 1]], extra = [];
  for (const [j, sg] of ends) {
    let cx = 0, cy = 0, cz = 0; for (let i = 0; i < NA; i++) { cx += P[3 * (j * NA + i)] / NA; cy += P[3 * (j * NA + i) + 1] / NA; cz += P[3 * (j * NA + i) + 2] / NA; }
    extra.push([cx + (hash(S, 8 + j) - 0.5) * 0.2 * r, cy + (hash(S, 9 + j) - 0.3) * 0.2 * r, cz + sg * (0.04 + 0.1 * hash(S, 12 + j)) * r]);   // off-centre, slightly domed fracture face
    const ci = nv + extra.length - 1;
    for (let i = 0; i < NA; i++) { const i1 = (i + 1) % NA; if (sg < 0) push(ci, j * NA + i1, j * NA + i); else push(ci, j * NA + i, j * NA + i1); }
  }
  const PP = new Float32Array(3 * (nv + 2)); PP.set(P); extra.forEach((e, q) => PP.set(e, 3 * (nv + q)));
  const CV = new Float32Array(nv + 2), ZN = new Float32Array(nv + 2), RN = new Float32Array(nv + 2).fill(-1); CV.set(cav); ZN.set(zone); RN.set(ring);
  const n = tri.length, pos = new Float32Array(3 * n), cv = new Float32Array(n), zn = new Float32Array(n), rn = new Float32Array(n);
  for (let t = 0; t < n; t++) { pos.set(PP.subarray(3 * tri[t], 3 * tri[t] + 3), 3 * t); cv[t] = CV[tri[t]]; zn[t] = ZN[tri[t]]; rn[t] = RN[tri[t]]; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); groundAttrs(geo, n);
  geo.setAttribute('cav', new THREE.BufferAttribute(cv, 1)); geo.setAttribute('zone', new THREE.BufferAttribute(zn, 1)); geo.setAttribute('ring', new THREE.BufferAttribute(rn, 1));   // zone 1 = contact (top), 3 = top over an end, 2 = full-ring underside, 0 = end below the top; ring = row
  creaseNormals(geo, o.crease ?? 24); geo.computeBoundingSphere();
  return geo;
}
/** Normals of a non-indexed mesh: per vertex, the area-weighted mean of the faces at that position within `deg` of its own
 *  face (smooth over a lump, sharp at a chipped facet edge). */
export function creaseNormals(geo, deg = 24) {
  const P = geo.attributes.position.array, n = P.length / 3, cosT = Math.cos(deg * Math.PI / 180);
  const N = geo.attributes.normal ? geo.attributes.normal.array : new Float32Array(3 * n);
  const fnA = new Float32Array(3 * (n / 3));
  for (let t = 0; t < n / 3; t++) {
    const a = 9 * t, ux = P[a + 3] - P[a], uy = P[a + 4] - P[a + 1], uz = P[a + 5] - P[a + 2], vx = P[a + 6] - P[a], vy = P[a + 7] - P[a + 1], vz = P[a + 8] - P[a + 2];
    fnA[3 * t] = uy * vz - uz * vy; fnA[3 * t + 1] = uz * vx - ux * vz; fnA[3 * t + 2] = ux * vy - uy * vx;
  }
  const key = k => `${Math.round(P[3 * k] * 1e4)},${Math.round(P[3 * k + 1] * 1e4)},${Math.round(P[3 * k + 2] * 1e4)}`, M = new Map();
  for (let k = 0; k < n; k++) { const q = key(k); let L = M.get(q); if (!L) M.set(q, L = []); L.push(k); }
  for (const L of M.values()) for (const k of L) {
    const t = (k / 3) | 0, ax = fnA[3 * t], ay = fnA[3 * t + 1], az = fnA[3 * t + 2], al = Math.hypot(ax, ay, az) || 1;
    let sx = 0, sy = 0, sz = 0;
    for (const m of L) {
      const u = (m / 3) | 0, bx = fnA[3 * u], by = fnA[3 * u + 1], bz = fnA[3 * u + 2], bl = Math.hypot(bx, by, bz) || 1;
      if ((ax * bx + ay * by + az * bz) / (al * bl) >= cosT || u === t) { sx += bx; sy += by; sz += bz; }
    }
    const l = Math.hypot(sx, sy, sz) || 1; N[3 * k] = sx / l; N[3 * k + 1] = sy / l; N[3 * k + 2] = sz / l;
  }
  if (!geo.attributes.normal) geo.setAttribute('normal', new THREE.BufferAttribute(N, 3)); else geo.attributes.normal.needsUpdate = true;
}
/** Radial distance of a boulder's CONTACT zone (attribute zone = 1: above centre − 0.35 r, inside the rounded ends: what a tyre
 *  or the chassis can touch) from its circle (tests: visual vs collision shape; rest = the unseated shape): { out, inn ≤ 0 } m. */
export function boulderFit(geo, r, rest = null) {
  const P = rest || geo.attributes.position.array, Z = geo.attributes.zone.array; let out = 0, inn = 0, n = 0;
  for (let k = 0; k < P.length / 3; k++) {
    if (Z[k] !== 1 && Z[k] !== 3) continue;                           // the whole top: inside the ends (1) + over the ends (3)
    const d = Math.hypot(P[3 * k], P[3 * k + 1]) - r; out = Math.max(out, d); inn = Math.min(inn, d); n++;
  }
  return { out, inn, n };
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
