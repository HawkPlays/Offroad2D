// engine/gl-wheel.js — parametric code-built tyre + rim for the GL renderer (no DOM). One lathe around the axle (local z):
// sidewall (an annulus from the rim bead out to the shoulder, bulging outward mid-height; the wheel-face art's ring [hole .. 1]
// mapped across it, far side mirrored) -> rounded shoulder -> flat tread band (tread art wrapped a whole number of times) ->
// shoulder -> far sidewall. Lug relief: the tread art's height (lugSample) cuts grooves INTO the band and the shoulders (the
// lugs wrap over the shoulder); the tread crown never rises above the physics radius. The rim is separate geometry: a steel
// dish sunk inside the sidewall (bead flange -> barrel -> dish -> hub boss + lug nuts), both sides. Sized from the physics tyre
// radius + width (unchanged). Every tyre vertex sits on (ring, angle) so shapeTyre() can re-shape it in place.
//   params: radius, width (m), seg (around), shoulder (fraction of width), bulge (m), hole (rim bead radius / radius),
//   treadAspect (tread texture length / width), treadReps + treadU0 (lug-matched wraps + uv shift, optional), lugDepth (m), lugSample(u, v) -> 0..1 (1 = lug top) or null, inset (m),
//   faceSample(u, v) -> 0..1 (1 = raised; face art planar uv) + faceRelief (m): the sidewall's lugs / ribs cut into the wall.
import * as THREE from './vendor/three.mjs';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** Sidewall z at t (0 bead .. 1 shoulder): the bead sits `bead` m inside the tread's outer plane, the wall swells out by `bulge`
 *  (sin² around mid-height) and meets the shoulder flat (no crease). */
const wallZ = (w, bead, bulge, t) => w / 2 - bead * (1 - t) * (1 - t) + bulge * Math.sin(Math.PI * t) ** 2;
export const beadSink = p => p.bead ?? p.width * 0.09;

/** Cross-section (near side z > 0 -> far side): [z, rho, kind (0 sidewall, 1 band), t (0..1 along the part)] per ring. */
function profile(p) {
  const w = p.width, r = p.radius, e = Math.min(w * (p.shoulder ?? 0.16), r * 0.3), rh = r * (p.hole ?? 0.58), b = p.bulge ?? 0;
  const side = [], band = [], SW = p.sideSeg || 16, SH = 6, TB = 6, bd = beadSink(p);
  for (let k = 0; k <= SW; k++) { const t = k / SW; side.push([wallZ(w, bd, b, t), rh + (r - e - rh) * t, 0, t]); }
  for (let k = 0; k <= SH; k++) { const a = k / SH * Math.PI / 2; band.push([w / 2 - e + e * Math.cos(a), r - e + e * Math.sin(a), 1, 0]); }
  for (let k = 1; k < TB; k++) band.push([(w / 2 - e) * (1 - 2 * k / TB), r, 1, 0]);
  for (let k = 0; k <= SH; k++) { const a = Math.PI / 2 + k / SH * Math.PI / 2; band.push([-(w / 2 - e) + e * Math.cos(a), r - e + e * Math.sin(a), 1, 0]); }
  return { side, band, e, rh };
}

/** Tyre geometry: group 0 = tread band (shoulders + crown), group 1 = both sidewalls. Indexed, normals recomputed. */
export function tyreGeometry(p) {
  const seg = p.seg || 96, P = profile(p), pos = [], uv = [], idx = [], groups = [], kind = [], ringT = [];
  const ring = (z, rho, uvf, k, t) => { const base = pos.length / 3; for (let i = 0; i <= seg; i++) { const a = i / seg * TAU; pos.push(Math.cos(a) * rho, Math.sin(a) * rho, z); uv.push(...uvf(a, i)); kind.push(k); ringT.push(t); } return base; };
  const strip = (a, b, flip) => { for (let i = 0; i < seg; i++) { const p0 = a + i, p1 = a + i + 1, q0 = b + i, q1 = b + i + 1; if (flip) idx.push(p0, q0, p1, p1, q0, q1); else idx.push(p0, p1, q0, p1, q1, q0); } };
  // band: v = arc position across (shoulder to shoulder): the tread art covers the shoulders too (lugs wrap over them)
  let L = 0; const acc = [0], B = P.band; for (let k = 1; k < B.length; k++) { L += Math.hypot(B[k][0] - B[k - 1][0], B[k][1] - B[k - 1][1]); acc.push(L); }
  // whole copies of the strip around the tyre: one copy = treadAspect x the length the art's height covers (the band arc, shoulder
  // to shoulder), so the lugs keep the art's proportions (rounding: ≤ ~5 % squash / stretch); never stretched to a lug count
  // art with a lug match (manifest `reps` = face shoulder lugs / lugs per strip, `u0` = uv shift that puts a tread lug under the face's
  // top lug): that count wins, so every tread lug meets a shoulder lug
  const reps = p.treadReps || Math.max(1, Math.round(TAU * p.radius / (L * (p.treadAspect || 4)))), u0 = p.treadReps ? (p.treadU0 || 0) : 0;
  const s0 = idx.length; let prev = -1;
  B.forEach(([z, rho], k) => { const b = ring(z, rho, (a, i) => [i / seg * reps + u0, acc[k] / L], 1, acc[k] / L); if (prev >= 0) strip(prev, b, true); prev = b; });
  groups.push([s0, idx.length - s0, 0]);
  // sidewalls: bead -> shoulder; art ring [hole .. 1] spread over it (the art's own lug ring lands at the shoulder); far mirrored
  const s1 = idx.length, h = p.hole ?? 0.58;
  for (const sd of [1, -1]) {
    prev = -1;
    for (const [z, rho, , t] of P.side) {
      const f = h + (1 - h) * t;
      const b = ring(sd * z, rho, a => [0.5 + 0.5 * sd * f * Math.cos(a), 0.5 + 0.5 * f * Math.sin(a)], 0, t);
      if (prev >= 0) strip(prev, b, sd > 0); prev = b;
    }
  }
  groups.push([s1, idx.length - s1, 1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  for (const [s, n, m] of groups) g.addGroup(s, n, m);
  g.userData.params = { ...p, seg, reps, bandL: L };
  g.userData.rest = Float32Array.from(pos); g.userData.kind = Uint8Array.from(kind); g.userData.t = Float32Array.from(ringT);
  shapeTyre(g, p);
  return g;
}

/** (Re)apply the deformable params in place from the rest shape: lug grooves (band: radially in by lugDepth x (1 − lug height),
 *  deeper over the shoulders, none ever outward) + bulge already in the profile. Normals recomputed. */
export function shapeTyre(g, p = g.userData.params) {
  const Pa = g.attributes.position.array, R0 = g.userData.rest, K = g.userData.kind, UV = g.attributes.uv.array, r = p.radius;
  const ld = p.lugDepth ?? 0.02, S = p.lugSample, F = p.faceSample, fr = p.faceRelief ?? 0, T = g.userData.t;
  for (let i = 0, v = 0; i < Pa.length; i += 3, v++) {
    let x = R0[i], y = R0[i + 1], z = R0[i + 2];
    if (K[v] === 0 && F && fr > 0) {   // sidewall: the face art's height (lugs, ribs) cuts grooves INTO the wall (tops stay on the surface: width unchanged)
      const t = T[v], w = sstep(0.04, 0.2, t) * (1 - sstep(0.96, 1, t));
      z -= Math.sign(z) * fr * w * (1 - F(UV[2 * v], UV[2 * v + 1]));
    }
    if (K[v] === 1 && S) {
      const rho = Math.hypot(x, y), cross = Math.abs(UV[2 * v + 1] - 0.5) * 2;   // 0 centre .. 1 shoulder edge
      const d = ld * (1 + 0.6 * clamp((cross - 0.6) / 0.4, 0, 1)) * (1 - S(UV[2 * v], UV[2 * v + 1]));
      const q = Math.max(rho - d, rho * 0.8) / rho; x *= q; y *= q;
    }
    Pa[i] = x; Pa[i + 1] = y; Pa[i + 2] = z;
  }
  g.attributes.position.needsUpdate = true;
  g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}

/** Rim geometry (both sides): bead flange at the sidewall's inner edge -> barrel -> dish sunk `inset` m inside the sidewall ->
 *  hub boss + lug nuts. uv = the wheel-face art planar (art radius = tyre radius) for art rims; colour attribute: dish vents dark. */
export function rimGeometry(p) {
  const r = p.radius, w = p.width, rh = r * (p.hole ?? 0.58), inset = p.inset ?? Math.max(0.05, w * 0.22), seg = 96, bz = w / 2 - beadSink(p), pos = [], uv = [], col = [], idx = [];
  const nNuts = p.nuts || 6, vents = p.vents ?? 8;
  for (const sd of [1, -1]) {
    // lathe profile (z from the outer face of the tyre inward, rho): flange lip, barrel, dish (conical), hub boss, boss face
    const zf = bz + 0.004, zd = zf - inset, pr = [
      [zf + 0.004, rh * 1.035], [zf + 0.006, rh * 0.995], [zf - 0.01, rh * 0.965], [zd + 0.012, rh * 0.95], [zd, rh * 0.9],
      [zd - 0.008, rh * 0.62], [zd - 0.012, rh * 0.42], [zd - 0.004, rh * 0.36], [zd + inset * 0.45, rh * 0.33], [zd + inset * 0.5, rh * 0.26], [zd + inset * 0.5, 0.0005],
    ];
    let prev = -1;
    pr.forEach(([z, rho], k) => {
      const base = pos.length / 3;
      for (let i = 0; i <= seg; i++) {
        const a = i / seg * TAU, ca = Math.cos(a), sa = Math.sin(a);
        pos.push(ca * rho, sa * rho, sd * z); uv.push(0.5 + 0.5 * sd * rho / r * ca, 0.5 + 0.5 * rho / r * sa);
        // vents: dark ovals on the dish between rh 0.45-0.8 at `vents` angles
        let dark = 0; if (k === 5 || k === 6) { const g = Math.abs(Math.atan2(Math.sin(vents * a / 2 * 2), Math.cos(vents * a))) / Math.PI; dark = g < 0.18 ? 0.75 : 0; }
        const s = k <= 2 ? 0.9 : k >= 8 ? 1.05 : 1 - dark; col.push(s, s, s);
      }
      if (prev >= 0) for (let i = 0; i < seg; i++) { const p0 = prev + i, p1 = p0 + 1, q0 = base + i, q1 = q0 + 1; if (sd > 0) idx.push(p0, p1, q0, p1, q1, q0); else idx.push(p0, q0, p1, p1, q0, q1); }
      prev = base;
    });
    // lug nuts: small hex prisms on the boss ring
    for (let n = 0; n < nNuts; n++) {
      const a = n / nNuts * TAU + 0.3, cx = Math.cos(a) * rh * 0.3, cy = Math.sin(a) * rh * 0.3, nr = rh * 0.045, z0 = sd * (zd + inset * 0.47), z1 = sd * (zd + inset * 0.5 + 0.012);
      const b = pos.length / 3;
      for (const z of [z0, z1]) for (let i = 0; i < 6; i++) { const t = i / 6 * TAU; pos.push(cx + Math.cos(t) * nr, cy + Math.sin(t) * nr, z); uv.push(0.5, 0.5); col.push(1.15, 1.15, 1.15); }
      for (let i = 0; i < 6; i++) { const i1 = (i + 1) % 6; if (sd > 0) idx.push(b + i, b + i1, b + 6 + i, b + i1, b + 6 + i1, b + 6 + i); else idx.push(b + i, b + 6 + i, b + i1, b + i1, b + 6 + i, b + 6 + i1); }
      for (let i = 1; i < 5; i++) { if (sd > 0) idx.push(b + 6, b + 6 + i, b + 6 + i + 1); else idx.push(b + 6, b + 6 + i + 1, b + 6 + i); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  g.userData = { rh, inset };
  return g;
}

/** Tyre / rim material with a night-safe light floor + rim light + headlight spill (MeshStandard; uniforms on userData.tyre:
 *  uFloor (colour x albedo, never pure black), uRim (fresnel rim colour), uLamp (spill colour), uLampDir (view space)). */
export function tyreMaterial(o) {
  const { spec, f90, ...std } = o, m = new THREE.MeshStandardMaterial(std);
  const U = { uFloor: { value: new THREE.Color(0, 0, 0) }, uRim: { value: new THREE.Color(0, 0, 0) }, uLamp: { value: new THREE.Color(0, 0, 0) }, uLampDir: { value: new THREE.Vector3(1, 0, 0) },
    uSpec: { value: o.spec ?? 1 }, uF90: { value: o.f90 ?? 1 } };   // rubber: low specular (F0 x uSpec, grazing F90)
  m.userData.tyre = U;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uFloor, uRim, uLamp, uLampDir; uniform float uSpec, uF90;')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor *= uSpec; material.specularF90 *= uF90;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  { vec3 vd = normalize(vViewPosition); float fr = pow(1.0 - clamp(dot(normal, vd), 0.0, 1.0), 3.0);
    totalEmissiveRadiance += diffuseColor.rgb * uFloor + uRim * fr * (0.08 + diffuseColor.rgb) + uLamp * diffuseColor.rgb * max(0.0, dot(normal, uLampDir)); }`);
  };
  m.customProgramCacheKey = () => 'o2d-tyre';
  return m;
}

/** Tyre mesh [tread, sidewall] + rim mesh (separate geometry, same spin). mats: { tread, face, rim }. */
export function makeTyre(p, mats) {
  const m = new THREE.Mesh(tyreGeometry(p), [mats.tread, mats.face]);
  m.name = 'tyre';
  const rim = new THREE.Mesh(rimGeometry(p), mats.rim); rim.name = 'rim';
  m.add(rim);
  return m;
}
