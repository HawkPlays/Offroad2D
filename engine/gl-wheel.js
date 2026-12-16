// engine/gl-wheel.js — parametric code-built tyre + rim for the GL renderer (no DOM). One lathe around the axle (local z), a real
// tyre cross-section (not a drum): the wall leaves the rim bead, swells out to its widest (`bulge` past the physics half-width)
// at mid-height, rolls over a round shoulder (superellipse, `shoulderN`) into a narrower, slightly convex crown (`crown` of the
// half-width, `crownDrop`). Face art = a head-on photo, so it is projected by the true radius (bead .. the wall / tread split,
// where the surface turns `splitDeg` from facing sideways): its lug ring lands on the upper wall and shoulder like the photo.
// The tread art covers the rest (shoulder over the crown to the far shoulder), wrapped a whole number of times. Relief: the
// tread art's height (lugSample) and the face art's (faceSample) cut grooves INTO the surface along its normal (the crown never
// rises above the physics radius); groove bottoms + the bead crease are darkened (vertex colour, `ao`). The rim is separate
// geometry: a steel dish sunk inside the wall (bead flange -> barrel -> dish -> hub boss + lug nuts), both sides. Sized from the
// physics tyre radius + width (unchanged). Every tyre vertex sits on (ring, angle) so shapeTyre() can re-shape it in place.
//   params: radius, width (m), seg (around), bulge (m), crown, crownDrop, shoulderN, splitDeg, hole (rim bead radius / radius),
//   treadAspect (tread texture length / width), treadReps + treadU0 (lug-matched wraps + uv shift, optional), lugDepth (m), lugSample(u, v) -> 0..1 (1 = lug top) or null, inset (m),
//   faceSample(u, v) -> 0..1 (1 = raised; face art planar uv) + faceRelief (m): the sidewall's lugs / ribs cut into the wall; ao {lug, face, bead}.
import * as THREE from './vendor/three.mjs';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const spow = (v, e) => Math.sign(v) * Math.abs(v) ** e;
export const beadSink = p => p.bead ?? p.width * 0.09;

/** Half cross-section, bead -> crown centre (near side, z > 0), resampled: { side: rings bead .. split, band: rings split ..
 *  centre }, each ring [z, rho, nz, nrho (outward unit normal), t (0..1 along its part)]; c = crown half-width. */
function profile(p) {
  const w = p.width, r = p.radius, rh = r * (p.hole ?? 0.58), W = w / 2 + (p.bulge ?? 0), zb = w / 2 - beadSink(p);
  const c = Math.min(W - 0.02, (w / 2) * (p.crown ?? 0.72)), top = r - r * (p.crownDrop ?? 0.015), rm = rh + 0.5 * (r - rh), n = p.shoulderN ?? 3;
  const D = [], N = 240;
  for (let k = 0; k <= N; k++) { const s = k / N; D.push([zb + (W - zb) * Math.sin(Math.PI / 2 * s) + (p.rib ?? 0) * Math.exp(-(((s - 0.13) / 0.045) ** 2)), rh + (rm - rh) * s]); }   // lower wall: up off the bead flange (+ the rim protector rib), out to the widest
  for (let k = 1; k <= N; k++) { const a = k / N * Math.PI / 2; D.push([c + (W - c) * spow(Math.cos(a), 2 / n), rm + (top - rm) * spow(Math.sin(a), 2 / n)]); }   // shoulder
  const iC = D.length - 1;
  for (let k = 1; k <= N / 4; k++) { const z = c * (1 - k / (N / 4)); D.push([z, r - (r - top) * (z / c) ** 2]); }   // convex crown
  const acc = [0]; for (let k = 1; k < D.length; k++) acc.push(acc[k - 1] + Math.hypot(D[k][0] - D[k - 1][0], D[k][1] - D[k - 1][1]));
  const nrm = k => { const a = D[Math.max(0, k - 1)], b = D[Math.min(D.length - 1, k + 1)], tz = b[0] - a[0], tr = b[1] - a[1], l = Math.hypot(tz, tr) || 1; return [tr / l, -tz / l]; };
  const cosS = Math.cos((p.splitDeg ?? 60) * Math.PI / 180);   // split: the normal turned this far from the axle direction
  let iS = N; while (iS < iC && nrm(iS)[0] > cosS) iS++;   // searched over the shoulder only (from the widest point)
  const at = s => { let k = 1; while (k < acc.length - 1 && acc[k] < s) k++; const f = (s - acc[k - 1]) / Math.max(1e-9, acc[k] - acc[k - 1]), a = D[k - 1], b = D[k];
    const na = nrm(k - 1), nb = nrm(k), z = a[0] + (b[0] - a[0]) * f, rho = a[1] + (b[1] - a[1]) * f, nz = na[0] + (nb[0] - na[0]) * f, nr = na[1] + (nb[1] - na[1]) * f, l = Math.hypot(nz, nr) || 1; return [z, rho, nz / l, nr / l]; };
  const SW = p.sideSeg || 16, SH = 8, TB = 4, side = [], band = [];
  for (let k = 0; k <= SW; k++) side.push([...at(acc[iS] * k / SW), k / SW]);
  for (let k = 0; k <= SH; k++) band.push([...at(acc[iS] + (acc[iC] - acc[iS]) * k / SH), 0]);
  for (let k = 1; k <= TB; k++) band.push([...at(acc[iC] + (acc[D.length - 1] - acc[iC]) * k / TB), 0]);
  return { side, band, c, rh, rs: side[SW][1] };
}

/** Tyre geometry: group 0 = tread band (shoulders + crown), group 1 = both sidewalls. Indexed, normals recomputed. */
export function tyreGeometry(p) {
  const seg = p.seg || 96, P = profile(p), pos = [], uv = [], idx = [], groups = [], kind = [], ringT = [], pn = [];
  const ring = (z, rho, nz, nr, uvf, k, t) => { const base = pos.length / 3; for (let i = 0; i <= seg; i++) { const a = i / seg * TAU; pos.push(Math.cos(a) * rho, Math.sin(a) * rho, z); uv.push(...uvf(a, i)); kind.push(k); ringT.push(t); pn.push(nz, nr); } return base; };
  const strip = (a, b, flip) => { for (let i = 0; i < seg; i++) { const p0 = a + i, p1 = a + i + 1, q0 = b + i, q1 = b + i + 1; if (flip) idx.push(p0, q0, p1, p1, q0, q1); else idx.push(p0, p1, q0, p1, q1, q0); } };
  // band: near split -> crown centre -> far split; v = arc position across (the tread art covers the shoulders too)
  const B = [...P.band, ...P.band.slice(0, -1).reverse().map(([z, rho, nz, nr]) => [-z, rho, -nz, nr])];
  let L = 0; const acc = [0]; for (let k = 1; k < B.length; k++) { L += Math.hypot(B[k][0] - B[k - 1][0], B[k][1] - B[k - 1][1]); acc.push(L); }
  // whole copies of the strip around the tyre: one copy = treadAspect x the length the art's height covers (the band arc, shoulder
  // to shoulder), so the lugs keep the art's proportions (rounding: ≤ ~5 % squash / stretch); never stretched to a lug count
  // art with a lug match (manifest `reps` = face shoulder lugs / lugs per strip, `u0` = uv shift that puts a tread lug under the face's
  // top lug): that count wins, so every tread lug meets a shoulder lug
  const reps = p.treadReps || Math.max(1, Math.round(TAU * p.radius / (L * (p.treadAspect || 4)))), u0 = p.treadReps ? (p.treadU0 || 0) : 0;
  const s0 = idx.length; let prev = -1;
  B.forEach(([z, rho, nz, nr], k) => { const b = ring(z, rho, nz, nr, (a, i) => [i / seg * reps + u0, acc[k] / L], 1, acc[k] / L); if (prev >= 0) strip(prev, b, true); prev = b; });
  groups.push([s0, idx.length - s0, 0]);
  // sidewalls: bead -> split; the face art projected by the true radius (art ring [hole .. 0.985] over [bead .. split]); far mirrored
  const s1 = idx.length, h = p.artHole ?? p.hole ?? 0.58, fMax = 0.985;
  for (const sd of [1, -1]) {
    prev = -1;
    for (const [z, rho, nz, nr, t] of P.side) {
      const f = h + (fMax - h) * (rho - P.rh) / (P.rs - P.rh);
      const b = ring(sd * z, rho, sd * nz, nr, a => [0.5 + 0.5 * sd * f * Math.cos(a), 0.5 + 0.5 * f * Math.sin(a)], 0, t);
      if (prev >= 0) strip(prev, b, sd > 0); prev = b;
    }
  }
  groups.push([s1, idx.length - s1, 1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.length).fill(1), 3));
  g.setAttribute('dust', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3), 1));
  g.setIndex(idx);
  for (const [s, n, m] of groups) g.addGroup(s, n, m);
  g.userData.params = { ...p, seg, reps, bandL: L, crownZ: P.c };
  g.userData.rest = Float32Array.from(pos); g.userData.kind = Uint8Array.from(kind); g.userData.t = Float32Array.from(ringT); g.userData.pn = Float32Array.from(pn);
  shapeTyre(g, p);
  return g;
}

/** (Re)apply the deformable params in place from the rest shape: lug grooves (band: in along the surface normal by lugDepth x
 *  (1 − lug height), deeper over the shoulders, none ever outward), sidewall grooves from the face art, cavity darkening
 *  (colour). Normals recomputed. */
export function shapeTyre(g, p = g.userData.params) {
  const Pa = g.attributes.position.array, R0 = g.userData.rest, K = g.userData.kind, UV = g.attributes.uv.array, PN = g.userData.pn, C = g.attributes.color.array, DU = g.attributes.dust.array;
  const ld = p.lugDepth ?? 0.02, S = p.lugSample, F = p.faceSample, fr = p.faceRelief ?? 0, T = g.userData.t, AO = p.ao || {}, DS = p.dust || {};
  for (let i = 0, v = 0; i < Pa.length; i += 3, v++) {
    let x = R0[i], y = R0[i + 1], z = R0[i + 2], d = 0, dark = 0, dust = 0;
    if (K[v] === 0) {   // sidewall: the face art's height (lugs, ribs) cuts grooves INTO the wall (tops stay on the surface)
      const t = T[v], w = (0.35 + 0.65 * sstep(0.5, 0.65, t)) * sstep(0.04, 0.2, t) * (1 - sstep(0.97, 1, t)), g0 = F && fr > 0 ? w * (1 - F(UV[2 * v], UV[2 * v + 1])) : 0;   // full depth on the upper wall (shoulder lugs), shallow on the lettering
      d = fr * g0; dark = (AO.face ?? 0) * g0 + (AO.bead ?? 0) * (1 - sstep(0, 0.07, t)); dust = (DS.wall ?? 0) + (DS.face ?? 0) * g0 + (DS.bead ?? 0) * (1 - sstep(0.05, 0.3, t));
    } else if (S) {
      const cross = Math.abs(UV[2 * v + 1] - 0.5) * 2, g0 = 1 - S(UV[2 * v], UV[2 * v + 1]);   // cross: 0 centre .. 1 band edge
      d = ld * (1 + 0.6 * clamp((cross - 0.6) / 0.4, 0, 1)) * g0; dark = (AO.lug ?? 0) * g0; dust = (DS.lug ?? 0) * sstep(0.25, 0.8, g0) + (DS.top ?? 0) * (1 - g0);
    }
    if (d > 0) { const rho = Math.hypot(x, y), nr = PN[2 * v + 1], q = Math.max(rho - d * nr, rho * 0.8) / rho; x *= q; y *= q; z -= PN[2 * v] * d; }
    Pa[i] = x; Pa[i + 1] = y; Pa[i + 2] = z;
    C[i] = C[i + 1] = C[i + 2] = 1 - clamp(dark, 0, 0.9); DU[v] = clamp(dust, 0, 0.8);
  }
  g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = g.attributes.dust.needsUpdate = true;
  g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}
/** Merge non-indexed copies of geometries (position, normal, color; uv planar 0.5) into one BufferGeometry. */
function mergeParts(parts) {
  const P = [], N = [], C = [];
  for (const g0 of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0; if (!g.attributes.normal) g.computeVertexNormals();
    const pa = g.attributes.position.array, na = g.attributes.normal.array, ca = g.attributes.color && g.attributes.color.array, k = g.userData.col ?? 1;
    for (let i = 0; i < pa.length; i++) { P.push(pa[i]); N.push(na[i]); C.push(ca ? ca[i] : k); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(P.length / 3 * 2).fill(0.5), 2));
  return g;
}
/** Lathe around z: profile [[z, rho, colour]] walked inward (outer face normal = +z for sd > 0), mirrored for sd < 0. */
function lathe(pr, sd, seg) {
  const pos = [], col = [], idx = [];
  pr.forEach(([z, rho, c]) => { for (let i = 0; i <= seg; i++) { const a = i / seg * TAU; pos.push(Math.cos(a) * rho, Math.sin(a) * rho, sd * z); col.push(c, c, c); } });
  for (let k = 1; k < pr.length; k++) for (let i = 0; i < seg; i++) {
    const p0 = (k - 1) * (seg + 1) + i, p1 = p0 + 1, q0 = k * (seg + 1) + i, q1 = q0 + 1;
    if (sd > 0) idx.push(p0, p1, q0, p1, q1, q0); else idx.push(p0, q0, p1, p1, q0, q1);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}
/** Hex bolt heads / nuts: n on a circle (radius rc, phase a0) at z0 .. z1 (outward), across-flats size s. */
function bolts(n, rc, a0, z0, z1, s, sd, col) {
  const parts = [];
  for (let k = 0; k < n; k++) {
    const a = a0 + k / n * TAU, g = new THREE.CylinderGeometry(s, s, z1 - z0, 6, 1).rotateX(Math.PI / 2).rotateZ(a);
    g.translate(Math.cos(a) * rc, Math.sin(a) * rc, sd * (z0 + z1) / 2); g.userData.col = col; parts.push(g);
  }
  return parts;
}
/** Rim geometry (both sides), a real wheel: rolled flange lip just inside the tyre bead -> barrel -> a pierced centre plate sunk
 *  `inset` m inside the bead (style.kind 'holes': n round holes, 'spoke': n spoke windows; real cut-outs, bevelled edges) with
 *  the dark barrel interior seen through it -> hub boss + centre cap + lug nuts, valve stem; `beadlock`: a bolted clamp ring
 *  over the bead. One merged mesh (vertex colour: shading of the inner parts). */
export function rimGeometry(p) {
  const r = p.radius, w = p.width, rh = r * (p.hole ?? 0.58), inset = p.inset ?? Math.max(0.05, w * 0.22), seg = 96, bz = w / 2 - beadSink(p);
  const st = p.style || { kind: 'holes', n: 8 }, zd = bz - inset, th = 0.007, rp = rh * 0.9, parts = [];
  for (const sd of [1, -1]) {
    // flange lip (rolled, catches the light) -> barrel -> conical step down to the plate's outer edge
    parts.push(lathe([[bz - 0.006, rh * 1.02, 1], [bz + 0.005, rh * 1.015, 1.05], [bz + 0.009, rh * 0.995, 1.1], [bz + 0.007, rh * 0.972, 1], [bz - 0.004, rh * 0.962, 0.85],
      [bz - inset * 0.45, rh * 0.952, 0.7], [zd + 0.012, rh * 0.93, 0.8], [zd + th, rp + 0.002, 0.9]], sd, seg));
    // barrel interior behind the plate (dark) down to a dark backing disc (axle side): what the holes show
    const zb2 = Math.max(0.004, zd - 0.06);
    parts.push(lathe([[zd - th, rh * 0.93, 0.32], [zb2, rh * 0.93, 0.16], [zb2, rh * 0.5, 0.1], [zb2, 0.001, 0.08]], sd, 48));
    // centre plate with real cut-outs (extruded, bevelled), hub bore left open for the boss
    const sh = new THREE.Shape(); sh.absarc(0, 0, rp, 0, TAU, false);
    const hole = (path) => sh.holes.push(path);
    if (st.kind === 'spoke') {
      const n = st.n || 6, r0 = rp * (st.r0 ?? 0.46), r1 = rp * (st.r1 ?? 0.83), hw = rp * (st.web ?? 0.085);   // spokes keep a constant width hw x 2
      for (let k = 0; k < n; k++) {
        const a0 = (k + 0.5) / n * TAU - Math.PI / n, a1 = a0 + TAU / n, P = new THREE.Path(), M = 10;
        const o0 = a0 + Math.asin(hw / r1), o1 = a1 - Math.asin(hw / r1), i0 = a0 + Math.asin(Math.min(0.99, hw / r0)), i1 = a1 - Math.asin(Math.min(0.99, hw / r0));
        for (let m = 0; m <= M; m++) { const a = o0 + (o1 - o0) * m / M; (m ? P.lineTo : P.moveTo).call(P, Math.cos(a) * r1, Math.sin(a) * r1); }
        for (let m = 0; m <= M; m++) { const a = i1 + (i0 - i1) * m / M; P.lineTo(Math.cos(a) * r0, Math.sin(a) * r0); }
        P.closePath(); hole(P);
      }
    } else {
      const n = st.n || 8, rc = rp * (st.at ?? 0.66), hr = rp * (st.r ?? 0.1);
      for (let k = 0; k < n; k++) { const a = (k + 0.5) / n * TAU, P = new THREE.Path(); P.absarc(Math.cos(a) * rc, Math.sin(a) * rc, hr, 0, TAU, true); hole(P); }
    }
    const bore = new THREE.Path(); bore.absarc(0, 0, rh * 0.21, 0, TAU, true); hole(bore);
    const pl = new THREE.ExtrudeGeometry(sh, { depth: th, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 1, curveSegments: 16 });
    pl.deleteAttribute('uv'); pl.translate(0, 0, zd - th);
    if (sd < 0) pl.rotateY(Math.PI);
    pl.userData.col = 1; parts.push(pl);
    // hub boss -> centre cap dome; lug nuts on the bolt circle; valve stem by the barrel
    parts.push(lathe([[zd - 0.002, rh * 0.215, 0.9], [zd + 0.018, rh * 0.21, 0.95], [zd + 0.024, rh * 0.19, 1.05], [zd + 0.026, rh * 0.15, 1.05], [zd + 0.031, rh * 0.145, 1.1],
      [zd + 0.034, rh * 0.13, 1.1], [zd + 0.035, rh * 0.115, 1.1], [zd + 0.035, rh * 0.06, 1.1], [zd + 0.035, 0.0005, 1.1]], sd, 48));
    parts.push(...bolts(p.nuts || 6, rh * 0.31, 0.3, zd - 0.002, zd + 0.016, rh * 0.042, sd, 1.15));
    const vs = new THREE.CylinderGeometry(0.0045, 0.006, 0.03, 8, 1).rotateX(Math.PI / 2); vs.translate(Math.cos(2.2) * rh * 0.86, Math.sin(2.2) * rh * 0.86, sd * (zd + 0.012)); vs.userData.col = 0.35; parts.push(vs);
    if (p.beadlock) {   // clamp ring over the bead, bolted
      const ring = new THREE.Shape(); ring.absarc(0, 0, rh * 1.075, 0, TAU, false); const ih = new THREE.Path(); ih.absarc(0, 0, rh * 0.9, 0, TAU, true); ring.holes.push(ih);
      const rg = new THREE.ExtrudeGeometry(ring, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 1, curveSegments: 40 });
      rg.deleteAttribute('uv'); rg.translate(0, 0, bz + 0.008); if (sd < 0) rg.rotateY(Math.PI); rg.userData.col = 1; parts.push(rg);
      parts.push(...bolts(p.beadlockBolts || 20, rh * 0.99, 0, bz + 0.02, bz + 0.03, rh * 0.024, sd, 1.2));
    }
  }
  const g = mergeParts(parts); g.computeBoundingSphere();
  g.userData = { rh, inset };
  return g;
}

/** Tyre / rim material with a night-safe light floor + rim light + headlight spill (MeshStandard; uniforms on userData.tyre:
 *  uFloor (colour x albedo, never pure black), uRim (fresnel rim colour), uLamp (spill colour), uLampDir (view space)). */
export function tyreMaterial(o) {
  const { spec, f90, dust, air, ...std } = o, m = new THREE.MeshStandardMaterial(std);
  const U = { uAirA: { value: new THREE.Vector4(0, -1, 1e3, 0) }, uAirB: { value: new THREE.Vector3(0.3, 0.5, 0.2) }, uFloor: { value: new THREE.Color(0, 0, 0) }, uRim: { value: new THREE.Color(0, 0, 0) }, uLamp: { value: new THREE.Color(0, 0, 0) }, uLampDir: { value: new THREE.Vector3(1, 0, 0) },
    uSpec: { value: o.spec ?? 1 }, uF90: { value: o.f90 ?? 1 }, uDust: { value: dust || new THREE.Color(0, 0, 0) } };   // rubber: low specular (F0 x uSpec, grazing F90); dust: the albedo blends to uDust by the geometry's `dust` attribute
  m.userData.tyre = U;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    // aired-down look (render only, per wheel: renderer-gl _squash): uAirA = (contact-down direction in the tyre's own xy, flat cap
    // along it, sidewall bulge m), uAirB = (bead radius, radius, half-width). Everything past the cap moves back onto the flat
    // (footprint); the lower sidewall near the contact swells out along the axle (none at the bead or the shoulder, none on top).
    if (air) {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform vec4 uAirA; uniform vec3 uAirB;').replace('#include <begin_vertex>', `#include <begin_vertex>
  { float ac = dot(transformed.xy, uAirA.xy);
    if (uAirA.w > 0.0) { float rr = max(length(transformed.xy), 1e-4), s = clamp((rr - uAirB.x) / (uAirB.y - uAirB.x), 0.0, 1.0);
      float wb = smoothstep(0.3, 0.95, ac / rr) * sin(3.14159 * clamp(s * 1.2, 0.0, 1.0)) * smoothstep(0.45, 0.85, abs(transformed.z) / uAirB.z);
      transformed.z += sign(transformed.z) * uAirA.w * wb; }
    if (ac > uAirA.z) transformed.xy -= uAirA.xy * (ac - uAirA.z); }`);
    }
    if (dust) {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float dust; varying float vDust;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvDust = dust;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vDust; uniform vec3 uDust;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, uDust, vDust);');
    }
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uFloor, uRim, uLamp, uLampDir; uniform float uSpec, uF90;')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor *= uSpec; material.specularF90 *= uF90;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  { vec3 vd = normalize(vViewPosition); float fr = pow(1.0 - clamp(dot(normal, vd), 0.0, 1.0), 3.0);
    totalEmissiveRadiance += diffuseColor.rgb * uFloor + uRim * fr * (0.08 + diffuseColor.rgb) + uLamp * diffuseColor.rgb * max(0.0, dot(normal, uLampDir)); }`);
  };
  m.customProgramCacheKey = () => (dust ? 'o2d-tyre-dust' : 'o2d-tyre') + (air ? '-air' : '');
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
