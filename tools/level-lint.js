// tools/level-lint.js — every STATIC content rule for levels / trucks / strings in one place (no physics, no DOM, < 30 s).
//   CLI : node tools/level-lint.js [level ids...]      exit 1 on any FAIL; one PASS|FAIL line per level + a line per failing rule
//   Test: tests/physics-tests.js (tier lint) calls lintAll(); tests/index.html works too (pure data in, rows out).
// Rules live in LIMITS (named numbers, below); the physics content test imports the same LIMITS for the numbers it measures.
// A rule row is {scope, rule, ok, detail}; rule ids are the keys of RULES.
import * as LX from '../engine/levelx.js';
import { resolveRig } from '../engine/rig.js';
import { TUNING } from '../engine/tuning.js';

export const LIMITS = {
  signs: { textMax: LX.SIGN_TEXT_MAX, upper: true },                          // sign text (strings/en.json value) length / case
  stages: { count: 5, name: n => `STAGE ${n}` },                              // ordered posts inside (spawn, finish)
  length: { level: [245, 700], tutorial: [120, 1000] },                       // finish.x - spawn.x, m [min, max]
  section: { len: [25, 110], appliesToTutorial: true },        // stage-to-stage (or level `sections`) span [min, max] m; checkpoint + sign per section on tutorial levels
  flat: { maxBareM: 6, slope: 0.03, spawnPad: 4, finishPad: 3, step: 0.25 },  // bare flat span past the spawn pad needs `rough`; refuel / checkpoint (+-3 m) / bridge exempt
  line: { minWalls: 3, minKinds: 3, shelfDy: 0.6, ledgeDy: 0.3 },             // line-choice kit (non-tutorial): walls in both lanes, kinds of choice
  camber: { minZones: 2 }, rocks: { min: 3 },                                 // off-camber zones, embedded rocks per level
  face: { deg: 45, wheelFrac: 0.9, tags: ['winch-required', 'truck-gated', 'mash-gate'], tutorialTags: ['winch-required'], tagTol: 1.5, // > deg and taller than wheelFrac x smallest allowed wheel radius = a tagged face (max 1 per level; tutorial exactly 1)
    maxH: { 'winch-required': 2.0, 'truck-gated': 1.2, 'mash-gate': 0.8 } },  // tagged face height cap (m) by tag (rig limit: wall height the winch / ledge kit is tuned for)
  anchor: { max: 3, ahead: 14, crest: [0, 14], hangUpWindow: 14, climbDeg: 20, stage1Exempt: ['level01'] }, // anchor: <= count, within `ahead` m of the tagged obstacle and `crest` m past the face crest
  gap: { depthWheelFrac: 0.5, maxWidth: 3, wallDeg: 45 },                     // unbridged ditch deeper than 0.5 x smallest wheel radius, <= 3 m wide, both walls steeper than wallDeg (smooth dips are not gaps) = a gap (bridges exempt)
  rough: { amp: [0.02, 0.30], wave: [0.4, 3], styles: ['wave', 'lumps', 'roots', 'potholes'] },
  relief: { amount: [0, 2], share: [0, 3], field: { kinds: ['boulders'], minLen: 3, density: [0, 1], size: [0.1, 0.55], rough: [0, 1], bridgeClear: 2.5 } },   // step 6c: `seed`, `relief` stretches, boulder `fields`
  fuel: { per100m: [1.5, 14], plan: 9, endReserve: 0.1 },                     // per100m = measured crawl burn band (stock-tank %, physics test); plan = design burn used by the static leg check; endReserve = tank left at the finish
  stuck: { max: 70 },                                                         // stage `stuck` tip length (non-tutorial levels)
  slope: { minLen: 1.0, minRise: 0.25, tolDeg: 0.5 },                         // slope-grip (warn): a stretch steeper than atan(surface mu) + tolDeg that is >= minLen m along the ground or rises / drops >= minRise m
  manifest: { blurb: 20, trait: 20, chips: 2, convexPts: 8 },
};
export const SCHEMA = ['name', 'chassis', 'wheels', 'axles', 'engine', 'drivetrain', 'brakes', 'winch'];
export const CRAWL_FUEL = LIMITS.fuel.endReserve;

const n2 = v => (Number.isFinite(v) ? v.toFixed(2) : String(v));
const span = br => [Math.min(br.from[0], br.to[0]), Math.max(br.from[0], br.to[0])];
const inBridge = (lv, x, pad = 0) => (lv.bridges || []).some(br => { const [a, b] = span(br); return x >= a - pad && x <= b + pad; });
const inRange = (list, x) => (list || []).some(q => x >= q.x0 && x <= q.x1);
const groundY = (lv, x) => { const y = LX.groundYOf(lv, x); return Number.isFinite(y) ? y : 0; };
const part = l => l.z0 != null || l.z1 != null;

/** Surface defs of a level: TUNING.surfaces (+ the legacy names) with the level's own on top. */
export function surfacesOf(lv) {
  const S = { ...TUNING.surfaces, wetwood: TUNING.surfaces.planks, wood: TUNING.surfaces.logs };
  for (const k in (lv.surfaces || {})) S[k] = { ...(S[k] || {}), ...lv.surfaces[k] };
  return S;
}
/** Sustained slopes steeper than the grip of their surface allows: consecutive ground segments (same direction) each over
 *  atan(mu) + tolDeg, together >= LIMITS.slope.minLen along the ground or >= minRise high. Surface = the run's, or a
 *  full-width zone's override. [{x0, x1, surface, mu, cap, deg (mean), max, len, h, dir up|down}] between spawn and finish, bridges exempt. */
export function steepSlopes(lv) {
  const S = surfacesOf(lv), out = [], DEG = 180 / Math.PI, tol = LIMITS.slope.tolDeg;
  const surfAt = (x, base) => { const z = (lv.zones || []).find(q => q.surface && !q.side && q.z0 == null && q.z1 == null && x >= (q.x0 ?? -1e9) && x <= (q.x1 ?? 1e9)); return z ? z.surface : base || 'dirt'; };
  let cur = null;
  const close = () => { if (cur && (cur.len >= LIMITS.slope.minLen || cur.h >= LIMITS.slope.minRise) && cur.x1 > lv.spawn.x && cur.x0 < lv.finish.x && !inBridge(lv, (cur.x0 + cur.x1) / 2, 1)) { cur.deg = Math.atan2(cur.h, cur.x1 - cur.x0) * DEG; out.push(cur); } cur = null; };
  for (const r of lv.ground) {
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1], b = r.points[i], dx = b[0] - a[0], dy = b[1] - a[1];
      if (!(dx > 1e-9)) { continue; }                                  // vertical step: the faces rule
      const name = surfAt((a[0] + b[0]) / 2, r.surface), mu = (S[name] || S.dirt).mu, cap = Math.atan(mu) * DEG, deg = Math.atan2(Math.abs(dy), dx) * DEG, dir = dy > 0 ? 'up' : 'down';
      if (deg > cap + tol) {
        if (cur && (cur.dir !== dir || cur.surface !== name)) close();
        if (!cur) cur = { x0: a[0], x1: b[0], surface: name, mu, cap, max: deg, len: 0, h: 0, dir };
        cur.x1 = b[0]; cur.max = Math.max(cur.max, deg); cur.len += Math.hypot(dx, dy); cur.h += Math.abs(dy);
      } else close();
    }
  }
  close();
  return out;
}

/** Rising ground faces steeper than LIMITS.face.deg and taller than faceH (consecutive steep segments add up) + full-width zone steps:
 *  [{x, crest, h, zone?}] between spawn and finish (bridge gorges exempt). */
export function steepFaces(lv, faceH) {
  const faces = [], t = Math.tan(LIMITS.face.deg * Math.PI / 180);
  for (const r of lv.ground) {
    let rise = 0, x0 = null, x1 = null;
    for (let i = 1; i <= r.points.length; i++) {
      const a = r.points[i - 1], b = r.points[i], steep = b && b[1] - a[1] > 0 && b[1] - a[1] > t * (b[0] - a[0]);
      if (steep) { if (x0 == null) x0 = a[0]; x1 = b[0]; rise += b[1] - a[1]; continue; }
      if (x0 != null && rise > faceH && x0 > lv.spawn.x && x0 < lv.finish.x && !inBridge(lv, x0, 1)) faces.push({ x: x0, crest: x1, h: rise });
      rise = 0; x0 = null;
    }
  }
  for (const q of lv.zones || []) if ((q.dy || 0) > faceH && !q.side && q.z0 == null && q.z1 == null && q.x0 != null) faces.push({ x: q.x0, crest: q.x0, h: q.dy, zone: true });
  return faces;
}

/** Unbridged ditches: [{x, w, d}] (a local minimum with the ground back up by `depth` on both sides within `maxWidth`). */
export function gaps(lv, depth, maxWidth, wallDeg = LIMITS.gap.wallDeg) {
  const tw = Math.tan(wallDeg * Math.PI / 180);
  const out = [];
  for (const r of lv.ground) {
    const p = r.points;
    for (let i = 1; i < p.length - 1; i++) {
      if (!(p[i][1] < p[i - 1][1] && p[i][1] <= p[i + 1][1]) || inBridge(lv, p[i][0], 1)) continue;
      const y0 = p[i][1], reach = dir => {   // x where the ground climbs depth above the minimum, or null
        for (let j = i + dir; j >= 0 && j < p.length; j += dir) {
          const a = p[j - dir], b = p[j];
          if (b[1] - y0 >= depth) return a[0] + (b[0] - a[0]) * (a[1] === b[1] ? 0 : (y0 + depth - a[1]) / (b[1] - a[1]));
          if (b[1] < y0 - 1e-9) return null;
        }
        return null;
      };
      let iL = i, iR = i; while (iL > 0 && p[iL - 1][1] === y0) iL--; while (iR < p.length - 1 && p[iR + 1][1] === y0) iR++;   // flat bottom
      const xl = reach(-1), xr = reach(1);
      if (xl != null && xr != null && xr - xl <= maxWidth && depth >= tw * (p[iL][0] - xl) - 1e-9 && depth >= tw * (xr - p[iR][0]) - 1e-9) out.push({ x: p[i][0], w: xr - xl, d: depth });
    }
  }
  return out;
}

/** The sections of a level: its `sections [{x}]` (start points) or the spans between stage posts (first post .. last post .. finish). */
export function sectionsOf(lv) {
  const xs = (lv.sections && lv.sections.length ? lv.sections.map(s => s.x) : (lv.stages || []).map(s => s.x)).slice().sort((a, b) => a - b);
  return xs.map((x, i) => ({ x0: x, x1: i + 1 < xs.length ? xs[i + 1] : lv.finish.x, last: i + 1 >= xs.length }));
}

/** All rule rows for one level. ctx = {vehicles: {id: json}, strings, icons, vehicleIds}. */
export function lintLevel(id, lv, ctx) {
  const rows = [], add = (rule, ok, detail = '') => rows.push({ scope: id, rule, ok: !!ok, detail });
  const warn = (rule, clean, detail = '') => rows.push({ scope: id, rule, ok: true, warn: !clean, detail });   // report-only rule: listed, never fails the lint
  const L = LIMITS, tut = !!lv.tutorial, st = lv.stages || [], len = lv.finish.x - lv.spawn.x;
  const rigs = LX.allowedRigs(lv, ctx.vehicleIds) || ctx.vehicleIds, rigCfg = rigs.map(r => ctx.vehicles[r]).filter(Boolean);
  const minR = Math.min(...rigCfg.map(v => v.wheels.radius));
  // ---- ground + rigs
  const cont = lv.ground.every((r, i) => i === 0 || (r.points[0][0] === lv.ground[i - 1].points.at(-1)[0] && r.points[0][1] === lv.ground[i - 1].points.at(-1)[1]));
  add('ground', cont && lv.finish.x > lv.spawn.x && rigCfg.length > 0, `${n2(len)} m, ${rigs.length} rig(s)${cont ? '' : ', runs not continuous'}`);
  // ---- stages + lengths
  const [lmin, lmax] = tut ? L.length.tutorial : L.length.level;
  add('stages', st.length === L.stages.count && st.every((s, i) => s.name === L.stages.name(i + 1) && (i === 0 || s.x > st[i - 1].x) && s.x > lv.spawn.x && s.x < lv.finish.x), `${st.length} posts`);
  add('length', len >= lmin && len <= lmax, `${n2(len)} m, ${tut ? 'tutorial ' : ''}[${lmin}, ${lmax}]`);
  const secs = sectionsOf(lv).filter(s => lv.sections || !s.last);   // derived: stage-to-stage spans (the last post -> finish run-out is not a section)
  const bad = secs.filter(s => s.x1 - s.x0 < L.section.len[0] || s.x1 - s.x0 > L.section.len[1]);
  add('section-len', !bad.length, bad.map(s => `${n2(s.x0)}-${n2(s.x1)} ${n2(s.x1 - s.x0)} m`).join(', ') || `${secs.length} sections [${L.section.len}]`);
  if (tut && L.section.appliesToTutorial) {
    const miss = sectionsOf(lv).filter(s => !(lv.checkpoints || []).some(c => c.x >= s.x0 && c.x < s.x1) || !(lv.signs || []).some(g => g.x >= s.x0 && g.x < s.x1));
    add('section-kit', !miss.length, miss.map(s => `${n2(s.x0)}-${n2(s.x1)}`).join(', ') || 'checkpoint + sign in every section');
  }
  // ---- flats + rough
  const exempt = x => inRange(lv.rough, x) || inRange(lv.refuel, x) || (lv.checkpoints || []).some(c => Math.abs(x - c.x) <= 3) || inBridge(lv, x);
  let run = 0, max = 0, at = null; const F = L.flat;
  for (let x = lv.spawn.x + F.spawnPad; x < lv.finish.x - F.finishPad; x += F.step) {
    run = Math.abs(groundY(lv, x + F.step) - groundY(lv, x)) < F.slope * F.step && !exempt(x + F.step / 2) ? run + F.step : 0;
    if (run > max) { max = run; at = x + F.step - run; }
  }
  add('flats', max <= F.maxBareM, `bare flat ${n2(max)} m${max > F.maxBareM ? ' from x ' + n2(at) : ''} (max ${F.maxBareM})`);
  const rb = (lv.rough || []).filter(q => !(q.x1 > q.x0) || (q.amp != null && (q.amp < L.rough.amp[0] || q.amp > L.rough.amp[1])) || (q.wave != null && (q.wave < L.rough.wave[0] || q.wave > L.rough.wave[1])) || (q.style != null && !L.rough.styles.includes(q.style)));
  add('rough', !rb.length, rb.map(q => `${q.x0}-${q.x1}`).join(', ') || `${(lv.rough || []).length} zones`);
  // step 6c relief (engine/relief.js): an integer `seed` (shapes are generated from it), valid `relief` stretches and boulder `fields`
  { const RL = L.relief, FL = RL.field, inR = (v, r) => v == null || (Number.isFinite(v) && v >= r[0] && v <= r[1]), why = [];
    if (!Number.isInteger(lv.seed)) why.push('no integer seed');
    if (lv.relief != null && lv.relief !== false && !Array.isArray(lv.relief)) why.push('relief is not a list / false');
    for (const q of Array.isArray(lv.relief) ? lv.relief : []) if (!(q.x1 > q.x0) || !inR(q.amount, RL.amount) || !inR(q.ledges, RL.share) || !inR(q.roots, RL.share)) why.push(`relief ${q.x0}-${q.x1}`);
    for (const q of lv.fields || []) {
      const bad = !(q.x1 - q.x0 >= FL.minLen) || !FL.kinds.includes(q.kind || 'boulders') || !inR(q.density, FL.density) || !inR(q.size, FL.size) || !inR(q.rough, FL.rough) || (q.z0 != null && q.z1 != null && !(q.z1 > q.z0))
        || (lv.bridges || []).some(b => b.from && b.to && q.x1 > b.from[0] - FL.bridgeClear && q.x0 < b.to[0] + FL.bridgeClear) || (lv.water || []).some(w => q.x1 > w.x0 && q.x0 < w.x1) || (lv.rough || []).some(w => q.x1 > w.x0 && q.x0 < w.x1);
      if (bad) why.push(`field ${q.x0}-${q.x1}`);
    }
    add('relief', !why.length, why.join(', ') || `seed ${lv.seed}, ${(lv.fields || []).length} fields, ${Array.isArray(lv.relief) ? lv.relief.length : 0} relief stretches`); }
  // wood bark variant (visual only): `wood` is 'a' | 'b' and only on wood logs
  const wb = (lv.logs || []).map((l, i) => [l, i]).filter(([l]) => l.wood != null && (!['a', 'b'].includes(l.wood) || /rock|stone|boulder/.test(l.surface || '')));
  add('wood', !wb.length, wb.map(([l, i]) => `log ${i}: wood ${JSON.stringify(l.wood)}`).join(', ') || `${(lv.logs || []).filter(l => l.wood).length} set`);
  // bridge plank pack (visual only, GL deck + approach slabs): every bridge names its `wood`, 'brown' | 'grey' (never picked by the renderer)
  const bw = (lv.bridges || []).map((b, i) => [b, i]).filter(([b]) => !['brown', 'grey'].includes(b.wood));
  add('bridge-wood', !bw.length, bw.map(([b, i]) => `bridge ${i}: wood ${JSON.stringify(b.wood)}`).join(', ') || `${(lv.bridges || []).length} bridges`);
  // ---- design kit
  const Z = lv.zones || [];
  const split = Z.some(z => z.side === 'L') && Z.some(z => z.side === 'R');
  const rocks = (lv.logs || []).filter(l => l.surface === 'rock' && l.embed > 0).length, camber = Z.filter(z => z.dy).length;
  add('kit', split && rocks >= L.rocks.min && camber >= L.camber.minZones, `split ${split}, rocks ${rocks} (>= ${L.rocks.min}), camber zones ${camber} (>= ${L.camber.minZones})`);
  if (!tut) {
    const wallL = (lv.logs || []).filter(l => part(l) && /rock/.test(l.surface || '')).map(l => (l.z1 < 0 ? 'L' : 'R')).concat(Z.filter(q => (q.dy || 0) >= L.line.shelfDy).map(q => (q.side === 'L' || q.z1 < 0 ? 'L' : 'R')));
    const kinds = new Set([...(lv.logs || []).filter(part).map(l => (/rock/.test(l.surface || '') ? 'boulder' : 'trunk')), ...Z.filter(q => (q.dy || 0) >= L.line.shelfDy).map(() => 'shelf'),
      ...Z.filter(q => q.dy >= L.line.ledgeDy && q.dy < L.line.shelfDy).map(() => 'ledge'), ...Z.filter(q => q.dy < 0).map(() => 'bog'), ...Z.filter(q => q.climb).map(() => 'formation')]);
    add('line-choice', wallL.length >= L.line.minWalls && wallL.includes('L') && wallL.includes('R') && kinds.size >= L.line.minKinds, `${wallL.length} walls, ${[...kinds].join('/')}`);
  }
  // ---- steep faces, step + gap heights vs the allowed rigs
  const faceH = L.face.wheelFrac * minR, faces = steepFaces(lv, faceH), anchors = lv.anchors || [];
  const tags = tut ? L.face.tutorialTags : L.face.tags;
  const tagAt = f => (lv.obstacles || []).find(o => tags.includes(o.tag) && Math.abs(o.x - f.x) <= L.face.tagTol && (o.tag === 'mash-gate' || anchors.some(a => a.x === o.anchor)));
  add('faces', faces.length <= 1 && faces.every(tagAt) && (!tut || faces.length === 1),
    faces.map(f => `x ${n2(f.x)}-${n2(f.crest)} h ${n2(f.h)} > ${L.face.deg}°${f.zone ? ' zone' : ''} ${(tagAt(f) || { tag: 'UNTAGGED' }).tag}`).join(', ') || `none (> ${L.face.deg}° and > ${n2(faceH)} m)`);
  // ---- sustained slopes vs the grip of their surface (warn: the list for the level rebuild); a tagged face (winch / gate) is named as such
  const steep = steepSlopes(lv), tagOf = q => ((lv.obstacles || []).find(o => tags.includes(o.tag) && o.x >= q.x0 - L.face.tagTol && o.x <= q.x1 + L.face.tagTol) || {}).tag;
  warn('slope-grip', !steep.length, steep.map(q => `x ${n2(q.x0)}-${n2(q.x1)} ${q.surface} ${q.dir} ${q.deg.toFixed(1)}° (max ${q.max.toFixed(1)}°) > cap ${q.cap.toFixed(1)}° (mu ${q.mu}), ${n2(q.len)} m, ${q.dir === 'up' ? 'rise' : 'drop'} ${n2(q.h)}${tagOf(q) ? ' [' + tagOf(q) + ']' : ''}`).join('; ') || 'every sustained slope <= atan(surface mu)');
  const tall = faces.filter(f => { const o = tagAt(f); return o && f.h > L.face.maxH[o.tag]; });
  add('step-height', !tall.length, tall.map(f => `x ${n2(f.x)} h ${n2(f.h)} > ${L.face.maxH[tagAt(f).tag]} (${tagAt(f).tag})`).join(', ') || `tagged faces <= ${JSON.stringify(L.face.maxH)}, ordinary <= ${n2(faceH)} m`);
  const gp = gaps(lv, L.gap.depthWheelFrac * minR, L.gap.maxWidth);
  add('gap', !gp.length, gp.map(g => `x ${n2(g.x)} ${n2(g.w)} m wide`).join(', ') || `no unbridged ditch > ${n2(L.gap.depthWheelFrac * minR)} m deep, <= ${L.gap.maxWidth} m wide`);
  // ---- anchors
  const dig = n => /mud|bog|clay/.test(n) || ((lv.surfaces || {})[n] || {}).dig > 0, W = L.anchor.hangUpWindow;
  const hangUp = a => Z.some(z => (z.dy || dig(z.surface)) && (z.x1 ?? 1e9) >= a.x - W && (z.x0 ?? -1e9) <= a.x + 2) ||
    lv.ground.some(r => dig(r.surface) && r.points.at(-1)[0] >= a.x - W && r.points[0][0] <= a.x + 2) ||
    Array.from({ length: 2 * W + 3 }, (_, k) => a.x - W + k * 0.5).some(x => Math.atan2(groundY(lv, x + 3) - groundY(lv, x), 3) >= L.anchor.climbDeg * Math.PI / 180);
  add('anchors', anchors.length <= L.anchor.max && anchors.every(a => hangUp(a) && (tut || L.anchor.stage1Exempt.includes(id) || a.x > (st[1] || {}).x)), `${anchors.length}: ${anchors.map(a => `${a.name || ''} x ${a.x}`).join(', ')}`);
  const far = (lv.obstacles || []).filter(q => q.anchor != null).map(o => {
    const a = anchors.find(q => q.x === o.anchor), f = faces.find(q => Math.abs(q.x - o.x) <= L.face.tagTol), crest = f ? f.crest : o.x, past = a ? a.x - crest : NaN;
    return { o, ok: !!a && a.x - o.x >= 0 && o.anchor - o.x <= L.anchor.ahead && past >= L.anchor.crest[0] && past <= L.anchor.crest[1], past };
  }).filter(r => !r.ok);
  add('anchor-dist', !far.length, far.map(r => `${r.o.tag} x ${r.o.x} anchor ${r.o.anchor} (${n2(r.past)} m past the crest)`).join(', ') || `tagged anchors within ${L.anchor.ahead} m ahead, ${L.anchor.crest} m past the crest`);
  // ---- signs (strings), refuel, checkpoints, edges
  const sg = LX.checkSigns(lv, ctx.icons, ctx.strings).filter(g => !g.ok), rf = LX.checkRefuel(lv).filter(g => !g.ok);
  add('signs', !sg.length && !rf.length, sg.concat(rf).map(g => `x ${g.x} ${g.why.join('/')}`).join(', ') || `${(lv.signs || []).length} signs, ${(lv.refuel || []).length} refuel`);
  const cp = LX.checkCheckpoints(lv).filter(c => !c.ok), eg = LX.checkEdges(lv).filter(e => !e.ok);
  add('checkpoints+edges', !cp.length && !eg.length, cp.map(c => `cp ${c.x} ${c.why.join('/')}`).concat(eg.map(e => `edge ${e.x} ${e.why.join('/')}`)).join(', ') || `${(lv.checkpoints || []).length} checkpoints, ${(lv.edges || []).length} edges`);
  // ---- fuel plan: the longest leg between fuel stops at the design burn must leave endReserve in every allowed rig's tank
  const stops = [lv.spawn.x, ...(lv.refuel || []).map(q => (q.x0 + q.x1) / 2), lv.finish.x].sort((a, b) => a - b);
  const leg = Math.max(...stops.slice(1).map((x, i) => x - stops[i]));
  const worst = Math.min(...rigCfg.map(v => (v.fuel || {}).tank ?? 1)) * (lv.tank ?? 1);
  const need = leg / 100 * L.fuel.plan / 100;                                  // stock tanks burned over the longest leg
  add('fuel-plan', need <= worst * (1 - L.fuel.endReserve), `longest leg ${n2(leg)} m x ${L.fuel.plan} %/100 m = ${n2(need * 100)} % of a stock tank, smallest allowed tank ${n2(worst * 100)} %`);
  // ---- stage text
  const iconOnly = id === 'level01' || tut;
  if (iconOnly) add('icon-only', st.every(s => !s.hint && !s.stuck), 'level01 + tutorial levels: no stage hint / stuck text');
  else add('stuck-tips', st.every(s => !s.hint && typeof s.stuck === 'string' && s.stuck.length > 0 && s.stuck.length <= L.stuck.max), `every stage: short stuck tip <= ${L.stuck.max} ch, no crossing hint`);
  if (id === 'level01') {
    const glows = st.flatMap(s => s.glow || []).concat(lv.glow || []), need2 = ['key', 'wheel', 'fourWD', 'shifter', 'lockF', 'lockR', 'winch'];
    add('tutorial-glows', need2.every(k => glows.includes(k)), glows.join(' '));
  }
  return rows;
}

/** Manifest, trucks and strings: rows scoped 'manifest' / truck id / 'strings'. data = {manifest, fallback, vehicles, strings, icons, levels}. */
export function lintGlobal(data) {
  const rows = [], add = (scope, rule, ok, detail = '') => rows.push({ scope, rule, ok: !!ok, detail }), M = LIMITS.manifest;
  const same = (A, B, ks) => A.length === B.length && A.every((x, i) => ks.every(k => JSON.stringify(x[k]) === JSON.stringify(B[i][k])));
  const man = data.manifest, fb = data.fallback;
  add('manifest', 'mirror', same(fb.levels, man.levels, ['id', 'file', 'thumb', 'name', 'difficulty', 'blurb']) && same(fb.vehicles, man.vehicles, ['id', 'file', 'name', 'chips', 'trait', 'stats']),
    'engine/manifest.js FALLBACK_MANIFEST mirrors content.json');
  add('manifest', 'card-text', man.levels.every(l => !l.blurb || l.blurb.length <= M.blurb) && man.vehicles.every(v => (v.chips || []).length <= M.chips && (!v.trait || v.trait.length <= M.trait)),
    `blurb / trait <= ${M.blurb}, chips <= ${M.chips}`);
  for (const [vid, v] of Object.entries(data.vehicles)) add(vid, 'schema', SCHEMA.every(k => k in v) && v.axles.length === 2 && v.chassis.shapes.every(sh => sh.points.length <= M.convexPts), `${v.name}: keys, 2 axles, convex parts <= ${M.convexPts} pts`);
  // strings: every sign key exists, every en sign text fits
  const S = data.strings || {}, keys = Object.entries(S).filter(([k]) => k.startsWith('sign.'));
  const badS = keys.filter(([, t]) => typeof t !== 'string' || t.length > LIMITS.signs.textMax || t !== t.toUpperCase());
  const used = new Set(Object.values(data.levels).flatMap(lv => (lv.signs || []).map(g => g.key)).filter(Boolean)), miss = [...used].filter(k => typeof S[k] !== 'string');
  add('strings', 'en', !badS.length && !miss.length, badS.map(([k, t]) => `${k} "${t}"`).concat(miss.map(k => `missing ${k}`)).join(', ') || `${keys.length} sign texts <= ${LIMITS.signs.textMax} ch, ${used.size} keys used`);
  return rows;
}

/** Everything: global rows + one lintLevel per manifest level. data adds {levels: {id: json}}. */
export function lintAll(data) {
  const ids = Object.keys(data.vehicles), rows = lintGlobal(data);
  const ctx = { vehicles: data.vehicles, strings: data.strings, icons: data.icons, vehicleIds: ids };
  for (const l of data.manifest.levels) if (data.levels[l.id]) rows.push(...lintLevel(l.id, data.levels[l.id], ctx));
  return rows;
}

/** Node: load everything from disk. */
export async function loadData(root = new URL('../', import.meta.url)) {
  const fs = await import('node:fs/promises'), rd = async rel => JSON.parse(await fs.readFile(new URL(rel, root), 'utf8'));
  const manifest = await rd('content.json'), levels = {}, vehicles = {};
  for (const l of manifest.levels) levels[l.id] = await rd(l.file);
  for (const v of manifest.vehicles) vehicles[v.id] = resolveRig(await rd(v.file));
  const { FALLBACK_MANIFEST } = await import('../engine/manifest.js'), { ICONS } = await import('../engine/icons.js');
  return { manifest, fallback: FALLBACK_MANIFEST, levels, vehicles, strings: await rd('strings/en.json'), icons: ICONS };
}

/** Print rows tersely: one PASS|FAIL line per scope, the failing rules under it. Returns the number of failing rows. */
export function report(rows, log = console.log, only = null) {
  const scopes = [...new Set(rows.map(r => r.scope))].filter(s => !only || only.includes(s));
  let bad = 0;
  for (const s of scopes) {
    const rs = rows.filter(r => r.scope === s), f = rs.filter(r => !r.ok);
    bad += f.length;
    log(`${f.length ? 'FAIL' : 'PASS'}  lint ${s} (${rs.length} rules)`);
    for (const r of f) log(`      FAIL ${r.rule}  [${r.detail}]`);
    for (const r of rs.filter(r => r.warn)) log(`      WARN ${r.rule}  [${r.detail}]`);
  }
  return bad;
}

if (typeof process !== 'undefined' && process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()) && /level-lint\.js$/.test(process.argv[1])) {
  const t0 = Date.now(), only = process.argv.slice(2).filter(a => !a.startsWith('-')), rows = lintAll(await loadData());
  const bad = report(rows, console.log, only.length ? only : null);
  console.log(`${bad ? bad + ' rule(s) FAILED' : 'lint ok'} (${rows.length} rules, ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  process.exitCode = bad ? 1 : 0;
}
