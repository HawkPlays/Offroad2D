// engine/gl-wheel.js — parametric code-built tyre for the GL renderer (no DOM). One lathe around the axle (local z): side caps
// (flat discs, the wheel-face art on both, mirrored on the far one so both read from outside) -> rounded shoulders -> the tread
// band (tread art wrapped around a whole number of times so the lugs keep their shape). Sized from the physics tyre radius +
// width. Every vertex sits on (ring, angle) so a later tyre-air step can deform it in place (squash / bulge per angle) without
// rebuilding: positions are recomputed by shapeTyre() from the same params.
//   params: radius (m), width (m), seg (around), shoulder (rounded tread edge, fraction of width), bulge (m, sidewall bulge
//   outward at mid sidewall height; 0 now), treadAspect (tread texture length / width).
import * as THREE from './vendor/three.mjs';

const TAU = Math.PI * 2;

/** Profile across the tyre (cap centre -> cap edge -> shoulder -> tread -> other side): [z, rho, kind, v] per ring;
 *  kind 0 = cap (face art), 1 = tread band (tread art, v across its width). */
function profile(p) {
  const w = p.width, r = p.radius, e = Math.min(w * (p.shoulder ?? 0.14), r * 0.3), R = [], capN = 4, shN = 4;
  for (const sd of [-1, 1]) {
    const caps = [], band = [];
    for (let k = 0; k <= capN; k++) caps.push([sd * w / 2, (r - e) * k / capN, 0]);           // cap disc, centre -> edge
    for (let k = 0; k <= shN; k++) { const a = k / shN * Math.PI / 2; band.push([sd * (w / 2 - e + e * Math.cos(a)), r - e + e * Math.sin(a), 1]); }
    if (sd < 0) R.push({ caps, band }); else R.push({ caps, band: band.reverse() });
  }
  return { far: R[0], near: R[1], e };
}

/** Build the tyre geometry: group 0 = tread band (both shoulders + flat), group 1 = both caps. */
export function tyreGeometry(p) {
  const seg = p.seg || 32, P = profile(p), pos = [], uv = [], idx = [], groups = [];
  const ring = (z, rho, u0, vfn) => {                                   // seg + 1 vertices (u seam duplicated)
    const base = pos.length / 3;
    for (let i = 0; i <= seg; i++) { const a = i / seg * TAU; pos.push(Math.cos(a) * rho, Math.sin(a) * rho, z); uv.push(...vfn(a, i)); }
    return base;
  };
  const strip = (a, b, flip) => { for (let i = 0; i < seg; i++) { const p0 = a + i, p1 = a + i + 1, q0 = b + i, q1 = b + i + 1; if (flip) idx.push(p0, q0, p1, p1, q0, q1); else idx.push(p0, p1, q0, p1, q1, q0); } };
  // tread band: far shoulder (cap edge -> flat) + flat + near shoulder (flat -> cap edge); v = arc position across the band
  const bandPts = [...P.far.band, ...P.near.band];
  let L = 0; const acc = [0]; for (let k = 1; k < bandPts.length; k++) { L += Math.hypot(bandPts[k][0] - bandPts[k - 1][0], bandPts[k][1] - bandPts[k - 1][1]); acc.push(L); }
  const reps = Math.max(1, Math.round(TAU * p.radius / (p.width * (p.treadAspect || 4))));
  const s0 = idx.length; let prev = -1;
  bandPts.forEach(([z, rho], k) => { const b = ring(z, rho, 0, (a, i) => [i / seg * reps, acc[k] / L]); if (prev >= 0) strip(prev, b, false); prev = b; });
  groups.push([s0, idx.length - s0, 0]);
  // caps: rings centre -> edge; face uv = the art circle (radius = tyre radius); far cap mirrored in u
  const s1 = idx.length;
  for (const [cap, sd] of [[P.far.caps, -1], [P.near.caps, 1]]) {
    prev = -1;
    for (const [z, rho] of cap) {
      const b = ring(z, rho, 0, a => [0.5 + 0.5 * sd * rho / p.radius * Math.cos(a), 0.5 + 0.5 * rho / p.radius * Math.sin(a)]);
      if (prev >= 0) strip(prev, b, sd > 0); prev = b;
    }
  }
  groups.push([s1, idx.length - s1, 1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  for (const [s, n, m] of groups) g.addGroup(s, n, m);
  g.userData.params = { ...p, seg };
  g.userData.rest = Float32Array.from(pos);                           // undeformed positions (shapeTyre starts from these)
  shapeTyre(g, p);
  return g;
}

/** (Re)apply the deformable params in place: bulge now (sidewall pushed out along z at mid height); squash / contact patch
 *  later (tyre air). Normals recomputed. */
export function shapeTyre(g, p = g.userData.params) {
  const P = g.attributes.position.array, R0 = g.userData.rest, r = p.radius, b = p.bulge || 0;
  for (let i = 0; i < P.length; i += 3) {
    const rho = Math.hypot(R0[i], R0[i + 1]), z = R0[i + 2], t = rho / r;
    const bz = b * Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.55) / 0.45)));   // 0 at the rim, max mid sidewall, 0 at the tread
    P[i] = R0[i]; P[i + 1] = R0[i + 1]; P[i + 2] = z + Math.sign(z) * bz;
  }
  g.attributes.position.needsUpdate = true;
  g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}

/** Tyre mesh: [tread, face] materials (Lambert; maps set when the art is loaded). */
export function makeTyre(p, mats) {
  const m = new THREE.Mesh(tyreGeometry(p), [mats.tread, mats.face]);
  m.name = 'tyre';
  return m;
}
