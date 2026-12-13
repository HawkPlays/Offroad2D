// WebGL scene parity pieces (renderer-gl.js): level water (muddy surface, depth tint, shore foam, ripples, near face),
// the wet look on rig parts that went under, signposts / stage posts / checkpoint + finish flags, camera shake.
// Render only: nothing here reads or writes physics. DOM only for the sign board paint (guarded: headless gets a plain board).
import * as THREE from './vendor/three.mjs';
import { TUNING } from './tuning.js';

const lin = h => new THREE.Color(h).convertSRGBToLinear();

// -- water ---------------------------------------------------------------------------------------------------------------------
/** Water surface + near face geometry of one level band q {x0, x1, y}: a grid over x0..x1 x −rim..rim at the surface height
 *  (attribute wd = water depth over the drawn ground there, < 0 = the ground stands above it: hidden + alpha 0) and the near
 *  face (z = rim, the trail edge) from the surface down to the drawn rim top where the water stands above it (a muddy wall,
 *  like the 2.5D near face). groundAt(x, z) = the drawn ground. */
export function waterGeometry(q, groundAt, rim, step = 0.2, yAt = null, zFar = -rim) {   // zFar: the surface's far end (gorge rivers: the wall)
  const nx = Math.max(2, Math.ceil((q.x1 - q.x0) / step)), nz = Math.max(2, Math.ceil((rim - zFar) / step));
  const pos = [], wd = [], idx = [];
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = q.x0 + (q.x1 - q.x0) * i / nx, z = zFar + (rim - zFar) * j / nz;
    const y = yAt ? yAt(x, z) : q.y; pos.push(x, y, z); wd.push(y - groundAt(x, z));
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
  const top = new THREE.BufferGeometry();
  top.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); top.setAttribute('wd', new THREE.Float32BufferAttribute(wd, 1));
  top.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).fill(0).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
  top.setIndex(idx); top.computeBoundingSphere();
  // near face: per x column, surface -> rim top (only where the water stands above it)
  const fp = [], fd = [], fi = [];
  for (let i = 0; i <= nx; i++) {
    const x = q.x0 + (q.x1 - q.x0) * i / nx, y = yAt ? yAt(x, rim) : q.y, g = Math.min(y, groundAt(x, rim));
    fp.push(x, y, rim, x, g, rim); fd.push(0, y - g);                // face: wd = depth BELOW the surface (0 at the top)
  }
  for (let i = 0; i < nx; i++) { const a = 2 * i; fi.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  const face = new THREE.BufferGeometry();
  face.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3)); face.setAttribute('wd', new THREE.Float32BufferAttribute(fd, 1));
  face.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(fp.length).map((_, k) => (k % 3 === 2 ? 1 : 0)), 3));
  face.setIndex(fi); face.computeBoundingSphere();
  let wet = 0; for (const d of wd) if (d > 0) wet++;
  return { top, face, wet };
}

/** Wet band on the drawn ground just above a water band's waterline (darker, damp earth), a vertex-alpha overlay 8 mm over the
 *  ground: alpha `a` at the waterline fading to 0 by `h` m above it (and quickly below it, under the water). Cells only near the shore. */
export function wetBandGeometry(q, groundAt, rim, h = 0.12, a = 0.38, step = 0.15) {
  const x0 = q.x0 - 1.5, x1 = q.x1 + 1.5, nx = Math.ceil((x1 - x0) / step), nz = Math.ceil(2 * rim / step), pos = [], col = [], idx = [], H = [];
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + (x1 - x0) * i / nx, z = -rim + 2 * rim * j / nz, g = groundAt(x, z), e = g - q.y;
    const al = e >= 0 ? a * Math.max(0, 1 - e / h) ** 1.5 : a * Math.max(0, 1 + e / 0.03);
    pos.push(x, g + 0.008, z); col.push(0.09, 0.07, 0.045, al); H.push(al);
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const p = j * (nx + 1) + i, b = p + 1, c = p + nx + 1, d = c + 1; if (H[p] + H[b] + H[c] + H[d] > 0.004) idx.push(p, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx); g.computeBoundingSphere(); return g;
}

/** Ford shoreline (m, + = in the water): distance into a ford run [x0, x1] from its ragged ends (+-0.3 m wobble along z) and its
 *  ragged sides (soft over the last 0.5 m inside the rim). Drives the sheet's shade depth (shallows fade to clear, foam line) and the wet band. */
export function fordShore(x, z, x0, x1, rim) {
  const w = 0.18 * Math.sin(z * 2.1 + x0) + 0.12 * Math.sin(z * 5.3 + x1 * 1.7), ws = 0.08 * Math.sin(x * 1.9) + 0.05 * Math.sin(x * 4.7 + 1.3);
  return Math.min(x - x0 - 0.35 + w, x1 - x - 0.35 - w * 0.8, (rim - Math.abs(z)) * 1.4 - 0.15 + ws);
}
/** Darker wet ground just outside a ford's shoreline (alpha a at the waterline -> 0 by h m out), vertex RGBA, over the drawn ground. */
export function fordWetGeometry(x0, x1, groundAt, rim, h = 0.6, a = 0.38, step = 0.12) {
  const X0 = x0 - h - 0.2, X1 = x1 + h + 0.2, nx = Math.ceil((X1 - X0) / step), nz = Math.ceil(2 * rim / step), pos = [], col = [], idx = [], H = [];
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = X0 + (X1 - X0) * i / nx, z = -rim + 2 * rim * j / nz, d = -fordShore(x, z, x0, x1, rim);
    const al = d >= 0 ? a * Math.max(0, 1 - d / h) ** 1.5 : a * Math.max(0, 1 + d / 0.25);
    pos.push(x, groundAt(x, z) + 0.008, z); col.push(0.09, 0.07, 0.045, al); H.push(al);
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const p = j * (nx + 1) + i, b = p + 1, c = p + nx + 1, d = c + 1; if (H[p] + H[b] + H[c] + H[d] > 0.004) idx.push(p, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx); g.computeBoundingSphere(); return g;
}

/** Earth banks holding a water band at the far trail edge (a real pool, not a sheet standing over the rim; near side = the front face): a berm just
 *  OUTSIDE the rim (rim − 2 cm .. rim + 0.6 m: never where a tyre on the trail rides), its crest W.bank m above the water where
 *  the water stands above the rim top, flush with the rim top elsewhere (tapers out where the pool gets shallow), outer slope down
 *  onto the drawn edge drop. Ground attributes for a triplanar ground material (gcA / gcB shade: wet + dark under the crest). */
export function bankGeometry(q, groundAt, rim, crest = 0.05, step = 0.2) {
  const x0 = q.x0 - 0.6, x1 = q.x1 + 0.6, nx = Math.max(2, Math.ceil((x1 - x0) / step)), PZ = [-0.02, 0.06, 0.22, 0.4, 0.6];
  const pos = [], sh = [], idx = [];
  for (const sd of [-1]) {                                          // far side only: the near side is the 2.5D cutaway (murky front face)
    const b = pos.length / 3;
    for (let i = 0; i <= nx; i++) {
      const x = x0 + (x1 - x0) * i / nx, gr = groundAt(x, sd * rim), inB = x >= q.x0 && x <= q.x1 ? 1 : Math.max(0, 1 - Math.min(Math.abs(x - q.x0), Math.abs(x - q.x1)) / 0.6);
      const top = Math.max(gr, gr + (q.y + crest - gr) * inB);       // crest over the water where it stands above the rim top
      PZ.forEach((u, k) => {
        const z = sd * (rim + u), y = k === 0 ? gr : k < 3 ? top - (k === 2 ? 0.02 : 0) : k === 3 ? top - 0.12 : Math.min(top - 0.3, groundAt(x, z) + 0.02);
        pos.push(x, Math.max(y, k === 0 ? y : groundAt(x, z) - 0.05), z); sh.push(k <= 1 ? 0.55 : k === 2 ? 0.7 : 0.8);   // wet + dark at the waterline
      });
    }
    const n = PZ.length;
    for (let i = 0; i < nx; i++) for (let k = 0; k + 1 < n; k++) {
      const a = b + i * n + k, c = a + n;
      if (sd > 0) idx.push(a, a + 1, c, c, a + 1, c + 1); else idx.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  const g = new THREE.BufferGeometry(), nv = pos.length / 3;
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const gcA = new Float32Array(3 * nv), gw = new Float32Array(2 * nv), guv = new Float32Array(2 * nv);
  for (let k = 0; k < nv; k++) { gcA.fill(sh[k], 3 * k, 3 * k + 3); gw[2 * k] = 0.35; gw[2 * k + 1] = sh[k] < 0.6 ? 0.5 : 0.9; guv[2 * k] = pos[3 * k]; guv[2 * k + 1] = pos[3 * k + 1] + Math.abs(pos[3 * k + 2]); }   // uv runs up the bank (no stretch on its slopes)
  g.setAttribute('gcA', new THREE.BufferAttribute(gcA, 3)); g.setAttribute('gcB', new THREE.BufferAttribute(gcA.slice(), 3));
  g.setAttribute('gw', new THREE.BufferAttribute(gw, 2)); g.setAttribute('guv', new THREE.BufferAttribute(guv, 2));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}

const waterPars = () => `uniform float uT; uniform sampler2D uNrm; uniform float uHasN; uniform vec4 uRip[4]; uniform vec3 uShal; uniform vec3 uDeep; uniform vec3 uFoam; uniform float uFace; uniform vec3 uSky; vec3 wNw = vec3(0.0, 1.0, 0.0);
varying float vWd; varying vec3 vWp;
float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + 1.0), f.x), f.y); }
// big slow swell: two drifting octaves of smooth noise (metres), its gradient = the large ripple normal
float wSwell(vec2 p) { return wNoise(p * ${(1 / TUNING.render.gl.water.swellL).toFixed(4)} + vec2(uT * 0.05, uT * 0.03)) + 0.5 * wNoise(p * ${(2.1 / TUNING.render.gl.water.swellL).toFixed(4)} - vec2(uT * 0.04, -uT * 0.06)); }`;

/** Muddy level water (MeshStandard: sun / lamp light, env reflections, shadows received). Colour from the depth (shallow ochre-
 *  brown silt -> dark brown), nearly opaque past ~0.4 m (no blue: trail water is mud), soft shore (alpha 0 at the waterline) with
 *  a broken dirty foam band, two scrolling layers of the water normal map (+ a slow swell), ripple rings around the wheels in
 *  it (uRip xyzw = x, z, strength, -), glossy. face: the near wall (darker, no foam). */
/** riv (gorge rivers, top only): { n1, n2, h } = the river pack (primary / detail normals, height): flowing water across the
 *  trail (+z), the two normal layers panning opposite ways (whiteout blend), troughs darker / crests lighter + foam streaks. */
export function waterMaterial(nrm, face = false, riv = null) {
  const W = TUNING.render.gl.water;
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: W.rough, metalness: 0, envMapIntensity: 0, transparent: true, depthWrite: false, side: face ? THREE.DoubleSide : THREE.FrontSide, forceSinglePass: true });
  const U = { uT: { value: 0 }, uNrm: { value: nrm || null }, uHasN: { value: nrm ? 1 : 0 }, uRip: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) },
    uShal: { value: lin(W.shallow) }, uSky: { value: new THREE.Color(0.5, 0.55, 0.6) }, uDeep: { value: lin(W.deep) }, uFoam: { value: lin(W.foam) }, uFace: { value: face ? 1 : 0 },
    uBack: { value: riv && riv.back != null ? riv.back : -99 }, uN1: { value: riv ? riv.n1 : null }, uN2: { value: riv ? riv.n2 : null }, uH: { value: riv ? riv.h : null } };
  const RB = !!(riv && !face), RV = RB && !!(riv.n1 && riv.n2 && riv.h), Rv = W.river;   // RB: river basics (shore, wall foam); RV: + the pack
  m.userData.water = U;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float wd; varying float vWd; varying vec3 vWp;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWd = wd; vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + waterPars() + (RB ? '\nuniform float uBack; float rH = 0.5;' : '') + (RV ? `
uniform sampler2D uN1, uN2, uH;
vec2 rUv1() { return vWp.xz / ${Rv.tile1.toFixed(3)} + vec2(uT * ${Rv.drift.toFixed(3)}, -uT * ${(Rv.flow / Rv.tile1).toFixed(4)}); }
vec2 rUv2() { return mat2(0.799, 0.602, -0.602, 0.799) * vWp.xz / ${Rv.tile2.toFixed(3)} +   // rotated 37°: no shared grid with layer 1
   vec2(-uT * ${(Rv.drift * 1.6).toFixed(3)}, -uT * ${(Rv.flow * 1.35 / Rv.tile2).toFixed(4)}); }` : ''))
      .replace('#include <color_fragment>', `#include <color_fragment>
  float dk = smoothstep(0.0, ${W.deepD.toFixed(3)}, vWd), dk2 = sqrt(dk);
  vec3 wc = mix(uShal, uDeep, dk2) * (0.94 + 0.12 * wNoise(vWp.xz * 0.3 + uT * 0.02));   // murky: darker with depth
  float shore = smoothstep(0.0, ${W.fadeD.toFixed(3)}, vWd);       // shallows fade to clear by depth: no hard line where it meets the ground
  float cl = (smoothstep(0.0, 0.012, vWd) - smoothstep(0.02, 0.07, vWd)) * (0.45 + 0.55 * wNoise(vWp.xz * 9.0 + vec2(uT * 0.3, -uT * 0.2)));   // faint ripple / foam contact line
  float foam = uFace > 0.5 ? 0.0 : max(cl * 0.6, (1.0 - smoothstep(0.0, ${W.foamD.toFixed(3)}, vWd)) * 0.5 * smoothstep(0.45, 0.8, wNoise(vWp.xz * 7.0 + vec2(uT * 0.25, -uT * 0.18)) * 0.7 + wNoise(vWp.xz * 2.1 - uT * 0.05) * 0.5));
  float rip = 0.0;
  for (int i = 0; i < 4; i++) { vec2 d = vWp.xz - uRip[i].xy; float r = length(d); rip += uRip[i].z * sin(r * 9.0 - uT * 5.0) * exp(-r * 1.6) * (1.0 - smoothstep(1.2, 2.6, r)); }
  foam = max(foam, clamp(abs(rip) * 0.55 - 0.12, 0.0, 0.5));` + (RB ? `
  shore = smoothstep(0.0, ${(W.fadeD * 3).toFixed(3)}, vWd + 0.07 * (wNoise(vWp.xz * 1.3) - 0.5) + 0.03 * (wNoise(vWp.xz * 4.7) - 0.5));   // river: ragged soft shore
  { float bw = 1.0 - smoothstep(0.0, 0.45, vWp.z - uBack - 0.08 * wNoise(vWp.xz * vec2(1.7, 0.6)));   // broken foam where it meets the wall
    foam = max(foam, bw * 0.25 * smoothstep(0.3, 0.7, wNoise(vWp.xz * vec2(3.0, 1.0) + vec2(uT * 0.2, 0.0)))); wc *= 1.0 - 0.35 * bw; }` : '') + (RV ? `
  rH = clamp((texture2D(uH, rUv1()).r * 0.65 + texture2D(uH, rUv2()).r * 0.35 - ${Rv.h0.toFixed(3)}) / ${(Rv.h1 - Rv.h0).toFixed(3)}, 0.0, 1.0);   // pack height spans h0..h1   // river: troughs darker, crests lighter, foam streaks
  { float rh = rH; wc *= ${(1 - Rv.shade).toFixed(3)} + ${(2 * Rv.shade).toFixed(3)} * rh; foam = max(foam, smoothstep(${Rv.foam0.toFixed(3)}, ${Rv.foam1.toFixed(3)}, rh) * smoothstep(0.5, 0.8, wNoise(vWp.xz * vec2(0.55, 0.12) + vec2(0.0, -uT * ${(Rv.flow * 0.12).toFixed(4)}))) * ${Rv.foamA.toFixed(3)} * dk); }   // sparse streaks along the flow` : '') + `
  if (uFace > 0.5) {                                                // near face = a murky cross-section: see-through at the top (the trail bed
    float fd = smoothstep(0.0, ${W.faceD.toFixed(3)}, vWd);         // shows faintly), darker + opaque with depth, a lighter surface line
    diffuseColor.rgb = mix(uShal * 1.05, uDeep * 0.75, fd) + uFoam * 0.35 * (1.0 - smoothstep(0.0, 0.025, vWd));
    diffuseColor.a = mix(${W.faceTopA.toFixed(3)}, ${W.faceA.toFixed(3)}, fd);
  } else {
    diffuseColor.rgb = mix(wc, uFoam, foam * 0.7);
    diffuseColor.a = max(mix(${W.shallowA.toFixed(3)}, ${W.deepA.toFixed(3)}, dk) * shore, foam * 0.35 * step(0.0, vWd));
  }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  if (uFace < 0.5) {
    // two scales: a big slow swell (noise gradient, swellL m, swellA) + faint fine ripples (the normal map, nTile m, nStr), slow drift
    float e = 0.08; vec2 sw = vec2(wSwell(vWp.xz + vec2(e, 0.0)) - wSwell(vWp.xz - vec2(e, 0.0)), wSwell(vWp.xz + vec2(0.0, e)) - wSwell(vWp.xz - vec2(0.0, e))) / (2.0 * e) * ${W.swellA.toFixed(4)};
    vec2 n1 = uHasN > 0.5 ? texture2D(uNrm, vWp.xz * ${(1 / W.nTile).toFixed(4)} + vec2(uT * 0.012, uT * 0.007)).xy * 2.0 - 1.0 : vec2(0.0);
    vec2 g = sw + n1 * ${W.nStr.toFixed(3)};` + (RV ? `
    { vec3 a = texture2D(uN1, rUv1()).xyz * 2.0 - 1.0, b = texture2D(uN2, rUv2()).xyz * 2.0 - 1.0;   // whiteout blend of the 2 layers
      g = sw * 0.5 + (a.xy + b.xy * ${Rv.detail.toFixed(3)}) * ${Rv.str.toFixed(3)}; }` : '') + `
    for (int i = 0; i < 4; i++) { vec2 d = vWp.xz - uRip[i].xy; float r = max(1e-3, length(d)); g += d / r * uRip[i].z * cos(r * 9.0 - uT * 5.0) * exp(-r * 1.6) * (1.0 - smoothstep(1.2, 2.6, r)) * 0.25; }
    wNw = normalize(vec3(-g.x, 1.0, -g.y)); normal = normalize((viewMatrix * vec4(wNw, 0.0)).xyz);
  }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = mix(roughnessFactor, 0.6, foam);' + (RV ? '\n  roughnessFactor = max(roughnessFactor, 0.7);   // river: broad sheen, no sun glitter specks' : ''))
      // sky reflection: the oblique 2.5D camera looks horizontally (every pixel 'grazing' for three's Fresnel), so Schlick runs
      // against a virtual view 35° down toward the camera side: faint looking down, brighter where a ripple tilts toward grazing
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  if (uFace < 0.5) { float cv = clamp(dot(wNw, vec3(0.0, 0.5736, 0.8192)), 0.0, 1.0), fr = 0.02 + 0.98 * pow(1.0 - cv, 5.0);
    totalEmissiveRadiance += uSky * fr * (1.0 - foam) * ${W.env.toFixed(3)};` + (RB ? `
    totalEmissiveRadiance += uSky * (${Rv.sky.toFixed(3)} * (0.1 + 0.9 * rH * rH) * (0.4 + 2.5 * min(fr, 0.25)) * (1.0 - foam) + ${Rv.foamSky.toFixed(3)} * foam)
      + diffuseColor.rgb * dot(uSky, vec3(0.3, 0.59, 0.11)) * ${Rv.body.toFixed(3)};   // murky body lit by the sky (no grey slab in the deck's shade)   // shaded gorge: the sky still lights it\n` : '') + ` }`);
  };
  m.customProgramCacheKey = () => 'o2d-water' + (RV ? '-river' : RB ? '-riverb' : '');
  return m;
}

// -- wet look --------------------------------------------------------------------------------------------------------------------
/** Wet state uniforms of one rig: uWet = (water line y in the chassis frame, wetness 0..1, -), uRootInv = world -> chassis. */
export const wetUniforms = () => ({ uWet: { value: new THREE.Vector3(-99, 0, 0) }, uRootInv: { value: new THREE.Matrix4() } });
/** Patch a rig material: below the (chassis-frame) water line the albedo darkens + goes muddy and Standard materials turn
 *  glossy, by wetness; `whole` = the entire part (spinning tyres: the water reached all of it). Chains any existing patch. */
export function wetPatch(m, U, whole = false) {
  if (!m || m.userData.wet) return m;
  m.userData.wet = true;
  const prev = m.onBeforeCompile, key = m.customProgramCacheKey && m.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey ? m.customProgramCacheKey.bind(m) : null;
  m.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(m, sh, r);
    sh.uniforms.uWet = U.uWet; sh.uniforms.uRootInv = U.uRootInv;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uRootInv; varying float vWetY;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWetY = (uRootInv * modelMatrix * vec4(transformed, 1.0)).y;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uWet; varying float vWetY;')
      .replace('#include <color_fragment>', `#include <color_fragment>
  float wetM = uWet.y * ${whole ? '1.0' : 'smoothstep(uWet.x + 0.025, uWet.x - 0.025, vWetY)'};
  float wetL = ${whole ? '0.0' : 'uWet.y * (1.0 - smoothstep(0.0, 0.03, abs(vWetY - uWet.x)))'};
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.48, 0.40), wetM) * (1.0 - 0.35 * wetL);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.4, wetM);');
  };
  m.customProgramCacheKey = () => (key ? key() : m.type) + (whole ? '-wetall' : '-wet');
  m.needsUpdate = true;
  return m;
}

// -- signs, stage posts, flags ---------------------------------------------------------------------------------------------------
/** Paint a sign board face (icon + short text, cream on dark stained wood) to a canvas texture; null headless. paint(ctx, w, h). */
export function boardTexture(wPx, hPx, paint) {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = wPx; cv.height = hPx;
  const ctx = cv.getContext('2d'); if (!ctx) return null;
  const g = ctx.createLinearGradient(0, 0, 0, hPx); g.addColorStop(0, '#5e4a33'); g.addColorStop(1, '#4a3a28');
  ctx.fillStyle = g; ctx.fillRect(0, 0, wPx, hPx);
  for (let i = 0; i < 40; i++) { ctx.fillStyle = `rgba(${i % 2 ? '20,14,8' : '120,96,64'},${0.05 + 0.05 * ((i * 7) % 3)})`; ctx.fillRect(0, ((i * 37) % hPx), wPx, 1 + (i % 3)); }   // grain
  ctx.strokeStyle = 'rgba(20,14,8,0.7)'; ctx.lineWidth = Math.max(2, hPx * 0.04); ctx.strokeRect(0, 0, wPx, hPx);
  paint(ctx, wPx, hPx);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** Triangular cloth flag (local: hoist along +y at x = 0, fly toward +x): a strip grid, waved per frame by waveFlag. */
export function flagGeometry(len, h, nx = 8) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= nx; i++) { const u = i / nx, hh = h * (1 - u) * 0.5; pos.push(u * len, -hh, 0, u * len, hh, 0); uv.push(u, 0, u, 1); }
  for (let i = 0; i < nx; i++) { const a = 2 * i; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals(); g.userData = { len, h, nx, rest: Float32Array.from(pos) };
  return g;
}
/** Wave a flag (render time t, phase ph): z ripple growing toward the fly end, a slight droop. */
export function waveFlag(g, t, ph = 0) {
  const P = g.attributes.position, R = g.userData.rest, L = g.userData.len;
  for (let k = 0; k < P.count; k++) { const x = R[3 * k], u = x / L; P.setXYZ(k, x, R[3 * k + 1] - 0.04 * u * u, Math.sin(x * 9 - t * 6.5 + ph) * 0.06 * u + Math.sin(x * 4.1 - t * 3.3 + ph) * 0.03 * u); }
  P.needsUpdate = true; g.computeVertexNormals();
}

// -- camera shake --------------------------------------------------------------------------------------------------------------
/** Camera trauma (renderer.js parity: shake ∝ trauma², 4-8 Hz two-sine noise, ≤ 1.3 % of the short side, decays ~0.55 s from
 *  full; locker clunk = one half-sine dip). Kicks: impact events + state edges (chassis / tyre strikes, bottom-outs, axle and
 *  rope snaps). step() -> [dx, dy] screen px. */
export function createShake() {
  const S = { trauma: 0, t: 0, ph: [1.3, 4.1], lk: null, cool: new Float32Array(5), comp: new Float32Array(4), axle: [false, false], rope: false, o: [0, 0] };
  S.kick = (k, cap = 1) => { if (k > 0) S.trauma = Math.min(cap, Math.max(S.trauma, k) + k * 0.25); };
  S.feel = (v, dt) => {
    const C = S.cool; for (let i = 0; i < 5; i++) C[i] = Math.max(0, C[i] - dt);
    if (!dt || !v) return;
    let cv = 0; for (const c of v.chassisContacts || []) cv = Math.max(cv, c.vn || 0);
    if (cv > 1.6 && C[4] <= 0) { C[4] = 0.15; S.kick((cv - 1.2) / 5); }
    (v.wheels || []).forEach((o, i) => {
      if (i > 3) return;
      let wv = 0; for (const c of o.contacts || []) wv = Math.max(wv, c.vn || 0);
      if (wv > 2.4 && C[i] <= 0) { C[i] = 0.18; S.kick((wv - 2) / 9); }
      const cp = o.compression ?? 0;
      if (cp >= 0.96 && S.comp[i] < 0.96 && Math.abs(o.susSpeed || 0) > 0.6 && C[i] <= 0.1) { S.kick(0.1 + Math.min(0.3, Math.abs(o.susSpeed) * 0.08)); C[i] = 0.18; }
      S.comp[i] = cp;
    });
    const ab = (v.hardcore && v.hardcore.axleBroken) || [];
    for (let a = 0; a < 2; a++) { if (ab[a] && !S.axle[a]) S.kick(0.8); S.axle[a] = !!ab[a]; }
    const wb = !!(v.winch && v.winch.broken); if (wb && !S.rope) S.kick(0.6); S.rope = wb;
  };
  S.step = (dt, w, h, scale = 1, dpr = 1) => {
    S.t += dt; S.trauma = Math.max(0, S.trauma - dt * 1.8);
    const a = S.trauma * S.trauma * Math.min(w, h) * 0.013 * scale, t = S.t, o = S.o;
    o[0] = a * (0.7 * Math.sin(t * 29.3 + S.ph[0]) + 0.3 * Math.sin(t * 47.9 + S.ph[1]));
    o[1] = a * (0.7 * Math.sin(t * 33.1 + S.ph[1]) + 0.3 * Math.sin(t * 51.7 + S.ph[0]));
    if (S.lk != null) { const Z = TUNING.render, u = S.lk / Z.lockKickS; if (u >= 1) S.lk = null; else { o[1] += Math.sin(Math.PI * u) * Z.lockKickPx * dpr * scale; S.lk += dt; } }
    return o;
  };
  S.reset = () => { S.trauma = 0; S.lk = null; S.cool.fill(0); S.comp.fill(0); };
  return S;
}

