#!/usr/bin/env node
// Render-angle harness: headless Chromium over CDP (no Playwright). Per rig x cam x atmo x pitch (x roll in 2.5D) it drives the
// renderer test hook (window.__O2D_TEST, engine/renderer.js) and checks (a) the near headlight beam origin sits on the bulb, (b) rigs with a hood scoop (Truggy): no scoop pixel inside the window mask
// (both drawn alone into offscreen canvases by the renderer hook __O2D_TEST.masks / _testMask), (c) 2.5D night: a near-layer log placed over the bulb wins over the bulb glow (pixel with lamps on == lamps off, +-LITTOL), (d) night, a rock in the beam: its interior pixels match the same rock with lamps off (+-LITTOL). (e) far-tyre veil present (frame differs from veil 0), edge shade stable over 30 static frames (px delta < EDGETOL), no white patch (>=240 all channels) on logs. The night draw order is printed once (c/d are lit-vs-unlit pixel compares).
// Usage: node tests/render-angle-tests.js [--tol px] [--rigs id,id] [--cams 2d,2.5d] [--atmos day,night] [--pitch deg,..] [--roll deg,..] (split runs: low memory)   Needs `python3 tools/serve.py <port>` NOT running (it starts its own).
// PNGs -> /tmp/o2d-render/. Output: PASS|FAIL lines only. Exit 1 on any FAIL. Hard timeout kills Chromium.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const EDGETOL = +arg('--edgetol', 24), EDGEPX = +arg('--edgepx', 20), LITTOL = +arg('--littol', 10), TOL = +arg('--tol', 3), OUT = '/tmp/o2d-render', TIMEOUT = +arg('--timeout', 600) * 1000;
const PITCH = (arg('--pitch') || '-30,-15,0,15,30').split(',').map(Number), ROLL_25 = (arg('--roll') || '0,8').split(',').map(Number), ATMOS = (arg('--atmos') || 'day,night').split(','), CAMS = (arg('--cams') || '2d,2.5d').split(',');
const DRIVE_LOGS = (arg('--logs') || 'level01:0,level01:20').split(',').map(t => { const [l, i] = t.split(':'); return [l, +i]; });   // driven log scenarios level:logIndex
const DEPTHPX = +arg('--depthpx', 8);   // driven log depth order: px allowed (anti-alias on lug / tube edges at 300x150; the round-cap / hull bug was 20-100 px)
const UNDER_YAW = +arg('--underyaw', 26), ONLY_UNDER = process.argv.includes('--only-under'), ONLY_LOGS = process.argv.includes('--only-logs');   // debug: one live check only   // --only-under: live 4 only (debug)   // live 4 target |yaw| (deg; the crawl cap 30 is approached, never reached)
const LIVE_DPR = +(process.env.O2D_LIVE_DPR || 3);   // live canvas DPR (S23U: 3); lower it only to debug the harness
const LIVE = process.argv.includes('--live'), LIVE_YAWS = (arg('--yaws') || '-4,-8,-15,-22,-26').split(',').map(Number);   // --live: scoop yaw targets (deg)
const DPR = +arg('--dpr', 0), NOLOG = process.argv.includes('--nolog'), DRIVEONLY = process.argv.includes('--drive-only');
const YAWS = (arg('--yaw') || '-10,-25,-45,-65,180').split(',').map(Number);   // b turned-left headings (deg, - = nose left; 180 = facing left)
const rigs = (arg('--rigs') || JSON.parse(fs.readFileSync(path.join(ROOT, 'content.json'), 'utf8')).vehicles.map(v => v.id || v).join(',')).split(',');
fs.mkdirSync(OUT, { recursive: true });
if (!process.env.O2D_CHILD) {   // memory (Termux signal 9): one fresh Chromium per rig x cam, sequential
  const { spawnSync } = await import('node:child_process');
  let bad = 0;
  const LIVE_ONLY = process.argv.includes('--live-only'), runs = (LIVE_ONLY ? 0 : rigs.length * CAMS.length) + (process.argv.includes('--nolive') ? 0 : rigs.length);
  if (!LIVE_ONLY) for (const r of rigs) for (const cm of CAMS) { const c = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--rigs', r, '--cams', cm, '--tol', String(TOL), '--timeout', String(TIMEOUT / 1000), ...['--pitch', '--roll', '--atmos', '--yaw', '--dpr', '--logs'].flatMap(k => arg(k) ? [k, arg(k)] : []), ...['--nolog', '--drive-only'].filter(k => process.argv.includes(k))], { stdio: 'inherit', env: { ...process.env, O2D_CHILD: '1' } }); if (c.status) bad++; }
  if (!process.argv.includes('--nolive')) for (const r of rigs) {   // live: real game loop at phone size (one Chromium per rig)
    const c = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--rigs', r, '--live', '--timeout', String(Math.max(TIMEOUT / 1000, 9000)), ...['--logs', '--yaws', '--depthpx', '--underyaw'].flatMap(k => arg(k) ? [k, arg(k)] : []), ...(ONLY_UNDER ? ['--only-under'] : []), ...(ONLY_LOGS ? ['--only-logs'] : [])], { stdio: 'inherit', env: { ...process.env, O2D_CHILD: '1' } });
    if (c.status) bad++;
  }
  console.log(`${bad ? 'FAIL' : 'PASS'}  render-angle all: ${bad} of ${runs} rig runs failed`);
  process.exit(bad ? 1 : 0);
}

const dbg = (...a) => process.env.O2D_DEBUG && console.error('[dbg]', ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const procs = [];
const killAll = () => { for (const p of procs) try { process.kill(p.pid, 'SIGKILL'); } catch (_) {} };
process.on('exit', killAll);
const watchdog = setTimeout(() => { console.log('FAIL  render-angle: timeout'); killAll(); process.exit(1); }, TIMEOUT);

// static server (node, no python dependency)
const http = await import('node:http');
const MIME = { '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.html': 'text/html', '.mp3': 'audio/mpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
const srv = http.createServer((q, r) => {
  const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

const port = 9300 + Math.floor(Math.random() * 500);
const ch = spawn('chromium', ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-extensions', '--disable-dev-shm-usage', '--renderer-process-limit=1',
  '--autoplay-policy=no-user-gesture-required', '--js-flags=--max-old-space-size=256', `--remote-debugging-port=${port}`, LIVE ? '--window-size=915,412' : '--window-size=480,270', `--user-data-dir=/tmp/o2d-render-profile-${process.pid}`, 'about:blank'], { stdio: 'ignore' });
procs.push(ch);
let ws, id = 0; const pend = new Map();
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expr, ms = 60000) => { const r = await Promise.race([send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }), sleep(ms).then(() => { throw new Error(`eval timeout ${ms / 1000} s`); })]); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };

let fails = 0, passes = 0;
let _ordPrinted = false;
const NIGHT_ORDER = ['sky', 'far-ridges+haze', 'far-flora/props', 'terrain slabs far->near', 'near props', 'logs+rocks', 'truck (_tz parts by z)', 'water', 'fx', 'tint', 'LIGHT LAYER: beam fan far', 'beam fan near', 'near pool', 'pod pool', 'erase logs/rocks/near props', 'spill', 'lens bloom (bulb glow)', 'pod lenses', 'tail lights', 'erase parts nearer than the truck', 'layer added (lighter)', 'feel', 'spotter'];   // from _draw/_draw3d/_atmoPost: lights go to an offscreen layer, occluders erased, then added onto the scene
const rep = (ok, name, detail) => { ok ? passes++ : fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + detail}`); };

try {
  if (LIVE) {   // S23 Ultra landscape: 915 x 412 CSS px, DPR 3; the game's own rAF loop runs (no stub); see tests/render-live-page.js
    let tabs; for (let k = 0; k < 50; k++) { try { tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch (_) { await sleep(200); } }
    ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } };
    await send('Runtime.enable'); await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 915, height: 412, deviceScaleFactor: LIVE_DPR, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__O2D_TEST = { pitch: null, roll: null, atmo: "day", lamps: false, masks: false };' + (process.env.O2D_DEBUG ? 'window.__O2D_SHOTS = 1;' : '') });
    const rig = rigs[0], scoopRig = /"style":\s*"(truggy|buggy)"/.test(fs.readFileSync(path.join(ROOT, 'vehicles', rig + '.json'), 'utf8'));
    const LP = `const L = await import('/tests/render-live-page.js');`;
    const boot = async level => {
      await send('Page.navigate', { url: `${base}/index.html?r=canvas&vehicle=${rig}&cam=2.5d&atmo=day${level ? '&level=' + level : ''}` }); await sleep(3000);
      for (let k = 0; k < 600; k++) { let ok = false; try { ok = await evalJs('!!(window.offroad && window.offroad.renderer && window.offroad.car)'); } catch (_) {} if (ok) break; await sleep(300); }
      return evalJs(`(async()=>{ ${LP} L.install(); return L.setDpr(${LIVE_DPR}); })()`, 120000);
    };
    const sz = await boot(null); dbg('live canvas', sz);
    if (scoopRig && !ONLY_UNDER && !ONLY_LOGS) {
      const r = await evalJs(`(async()=>{ ${LP} return L.showroomScoop(); })()`, 300000);
      rep(!r.err && r.ov === 0, `live 1 scoop not inside the body, start screen (on the glass): ${rig}`, r.err || `${r.ov} visible scoop px inside the near-side body faces (scoop ${r.ns} px)`);
    }
    await evalJs(`(async()=>{ document.querySelector('.go').dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); await new Promise(r=>setTimeout(r,4000)); ${LP} return L.setDpr(${LIVE_DPR}); })()`, 120000);
    for (const atmo of ONLY_UNDER || ONLY_LOGS ? [] : ['day', 'night']) {
      const r = await evalJs(`(async()=>{ ${LP} window.offroad.car.startEngine(); await new Promise(r=>setTimeout(r,1500)); return L.bulb(${JSON.stringify(atmo)}); })()`, 300000);
      rep(!r.err && r.bad === 0, `live 3 head bulb opaque (body hidden behind it changes nothing, +-3): ${rig} ${atmo}`, r.err || `${r.bad} of ${r.n} bulb px changed (max ${r.mx}), bulb r ${r.r.toFixed(1)} px`);
      const q = await evalJs(`(async()=>{ ${LP} return L.innerLamp(${JSON.stringify(atmo)}); })()`, 300000);
      rep(!q.err && q.ov === 0, `live 3 no lamp seen through the body (lamps enclosed by a body panel: 0 visible px): ${rig} ${atmo}`, q.err || `${q.n} visible px of lamps inside the body`);
    }
    await evalJs(`(()=>{ window.__O2D_TEST.atmo = 'day'; return 1; })()`);
    for (const ua of ONLY_LOGS ? [] : ['day', 'dusk', 'night']) { const r = await evalJs(`(async()=>{ ${LP} return L.underTurn(${UNDER_YAW}, '${ua}'); })()`, 3600000);   // live 4: under-body parts inside the truck footprint
      if (process.env.O2D_DEBUG) { const sh = await evalJs('window.__shots || []'); sh.forEach((d, i) => fs.writeFileSync(`${OUT}/${rig}_live_under${i}.png`, Buffer.from(d.slice(22), 'base64'))); await evalJs('window.__shots = []'); const w = await evalJs('window.__worst || null'); if (w) fs.writeFileSync(`${OUT}/${rig}_live_underworst.png`, Buffer.from(w.slice(22), 'base64')); }
      for (const q of r) rep(!q.err && q.n > 0 && q.out === 0, `live 4 under-body parts inside the truck footprint, yaw ${q.yaw} ${q.mode}: ${rig}`, q.err || `${q.out} of ${q.n} axle / frame px outside the body + tyre box ${q.bb}`); }
    if (scoopRig && !ONLY_UNDER && !ONLY_LOGS) {
      const r = await evalJs(`(async()=>{ ${LP} return L.scoopTurn(${JSON.stringify(LIVE_YAWS)}); })()`, 3600000);
      if (r.reached < LIVE_YAWS.length) rep(false, `live 1 scoop turn (setup): ${rig}`, `reached ${r.reached} of ${LIVE_YAWS.length} yaw targets (yaw ${r.yaw.toFixed(1)})`);
      if (process.env.O2D_DEBUG) { const sh = await evalJs('window.__shots || []'); sh.forEach((d, i) => fs.writeFileSync(`${OUT}/${rig}_live_turn${i}.png`, Buffer.from(d.slice(22), 'base64'))); }
      for (const q of r.out) rep(!q.err && q.ns > 0 && q.ov === 0, `live 1 scoop not inside the body, slight left turn yaw ${q.target}: ${rig}`, q.err || `${q.ov} visible scoop px inside the near-side body faces (scoop ${q.ns} px, yaw ${q.yaw})`);
    }
    for (const [lvl, li] of ONLY_UNDER ? [] : DRIVE_LOGS) {
      if (lvl && lvl !== 'level01') { await boot(lvl); await evalJs(`(async()=>{ document.querySelector('.go').dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); await new Promise(r=>setTimeout(r,4000)); ${LP} return L.setDpr(${LIVE_DPR}); })()`, 120000); }
      const g = await evalJs(`(async()=>{ ${LP} return L.logDrive(${li}); })()`, 3600000);
      const tag = `${rig} ${lvl} log ${li}`;
      if (process.env.O2D_DEBUG) { const im = await evalJs('window.__dbgImg || null'); if (im) { fs.writeFileSync(`${OUT}/dbg_${im[0]}_A.png`, Buffer.from(im[1].slice(22), 'base64')); fs.writeFileSync(`${OUT}/dbg_${im[0]}_M.png`, Buffer.from(im[2].slice(22), 'base64')); await evalJs('window.__dbgImg = null'); } }
      if (g.err || !g.contact) { rep(false, `live 2 log roll-over (setup): ${tag}`, g.err || `no tyre touched the log (${g.frames} frames)`); continue; }
      for (const [n, q] of Object.entries(g.res)) rep(q.e1 <= DEPTHPX * LIVE_DPR && q.e2 <= DEPTHPX * LIVE_DPR, `live 2 log depth order vs ${n} (<= ${DEPTHPX * LIVE_DPR} px = ${DEPTHPX} x DPR; no tyre / chassis edge over or cut by the log): ${tag}`, `${q.e1} px drawn over a nearer log part (frame ${q.f1}), ${q.e2} px cut by a farther log part (frame ${q.f2})`);
    }
    throw { done: true };
  }
  let tabs; for (let k = 0; k < 50; k++) { try { tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch (_) { await sleep(200); } }
  ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } };
  dbg('connected'); await send('Runtime.enable'); await send('Page.enable'); dbg('enabled');
  await send('Emulation.setDeviceMetricsOverride', { width: 480, height: 270, deviceScaleFactor: 1, mobile: false });

  for (const rig of rigs) for (const cam of CAMS) {
    const HAS_SCOOP = /"style": *"(truggy|buggy)"/.test(fs.readFileSync(path.join(ROOT, 'vehicles', rig + '.json'), 'utf8'));   // hood scoop rig
    // fresh load per rig x cam; the hook is installed before any module runs
    if (!globalThis.__hooked) await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__O2D_TEST = { pitch: 0, roll: 0, atmo: "night", lamps: true, masks: true };' });
    globalThis.__hooked = true;
    const load = async level => {
      await send('Page.navigate', { url: `${base}/index.html?r=canvas&vehicle=${rig}&cam=${cam}&atmo=night${level ? '&level=' + level : ''}` });
      dbg('navigated', rig, cam); await sleep(2500);
      // no START: the start-screen build is enough; freeze the game loop as soon as it exists (physics headless ~700 ms/frame would starve us)
      for (let k = 0; k < 600; k++) { let ok = false; try { ok = await evalJs('!!(window.offroad && window.offroad.renderer && window.offroad.car)'); } catch (_) {} if (ok) { dbg('ready after', k); break; } await sleep(200); }
      dbg('freezing'); await evalJs(`(async()=>{ document.querySelector('.go').dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); await new Promise(r=>setTimeout(r,2500)); window.offroad.car.startEngine(); await new Promise(r=>setTimeout(r,1500)); window.requestAnimationFrame=()=>0; await new Promise(r=>setTimeout(r,1500)); return 1; })()`);
      dbg('started'); // game loop frozen above (rAF stub): this test draws by hand
      await evalJs('(()=>{ window.offroad.renderer._auto = null; return 1; })()');   // AUTO quality off: under CPU load it stepped resolution / detail mid-check (full-screen "flicker")
      if (DPR) await send('Emulation.setDeviceMetricsOverride', { width: 480, height: 270, deviceScaleFactor: DPR, mobile: false });
      if (DPR) await evalJs(`(()=>{ const R=window.offroad.renderer; R._auto=null; R.q.dpr=${DPR}; R.resize(); return R.canvas.width; })()`);   // --dpr: fixed canvas resolution (default: the AUTO pick)
    };
    await load(null);
    if (!DRIVEONLY) for (const atmo of ATMOS) for (const roll of cam === '2.5d' ? ROLL_25 : [0]) for (const pitch of PITCH) {
      const tag = `${rig} ${cam} ${atmo} pitch ${pitch}${cam === '2.5d' ? ' roll ' + roll : ''}`;
      try {
        const o = await evalJs(`(async()=>{ const T=window.__O2D_TEST, O=window.offroad; Object.assign(T,{atmo:${JSON.stringify(atmo)},pitch:${pitch}*Math.PI/180,roll:${roll}*Math.PI/180});
          // synchronous draws (same task as the canvas read-back): the live loop is far too slow headless (physics ~700 ms/frame)
          for (let i = 0; i < 2; i++) O.renderer.draw({ vehicle: O.car.getState(), dyn: O.phys.getDynamic(), cam: ${JSON.stringify(cam === '2d' ? '2D' : '2.5D')}, dt: 0.05, info: { fps: 60, steps: 1, time: O.phys.time } });
          const visScoop=draw=>{ const T=window.__O2D_TEST, R=window.offroad.renderer, c=R.canvas, cx=c.getContext('2d'), cam={...R.cam}, MR=Math.random, W=c.width, H=c.height;
            const run=h=>{ let q=7; Math.random=()=>((q=(q*1103515245+12345)>>>0)/4294967296); T.hide=h; try { Object.assign(R.cam,cam); draw(); Object.assign(R.cam,cam); draw(); } finally { T.hide=null; Math.random=MR; } return cx.getImageData(0,0,W,H).data; };
            T.masks=true; const A=run(null); T.masks=false; const M=T.mask||{}; T.mask=null; if (!M.scoop||!M.side) { Object.assign(R.cam,cam); return null; }
            const S=M.side.getContext('2d').getImageData(0,0,W,H).data, B=run({scoop:1}); Object.assign(R.cam,cam); draw();
            let ov=0, ns=0; for (let i=0;i<A.length;i+=4) if (Math.max(Math.abs(A[i]-B[i]),Math.abs(A[i+1]-B[i+1]),Math.abs(A[i+2]-B[i+2]))>16) { ns++; if (S[i+3]>=250) ov++; } return [ov, ns]; };   // VISIBLE scoop px (frame vs scoop hidden) on the near-side body faces
          const ov = ${!!HAS_SCOOP} && ${cam === '2.5d'} ? visScoop(() => O.renderer.draw({ vehicle: O.car.getState(), dyn: O.phys.getDynamic(), cam: '2.5D', dt: 0.05, info: { fps: 60, steps: 1, time: O.phys.time } })) : null;
          const s=T.scale||1, c=O.renderer.canvas; return { ov, bulb: T.bulb && T.bulb.map(x=>x*s), beam: T.beam && T.beam.map(x=>x*s), png: c.toDataURL('image/png').slice(22) }; })()`);
        fs.writeFileSync(`${OUT}/${rig}_${cam}_${atmo}_p${pitch}_r${roll}.png`, Buffer.from(o.png, 'base64')); delete o.png;
        if (o.ov && atmo === 'night') rep(o.ov[0] === 0 && o.ov[1] > 0, `b hood scoop not visible on the body faces: ${tag}`, `${o.ov[0]} visible scoop px on the near-side body faces (scoop ${o.ov[1]} px)`);
        if (o.ov && atmo === 'night' && cam === '2.5d') for (const yw of YAWS) {   // b, turned left: crawl yaw + full left steer, and the heading flipped (facing left)
          const b = await evalJs(`(async()=>{ const T=window.__O2D_TEST, O=window.offroad, R=O.renderer, st=O.car.getState(), yaw=${yw}*Math.PI/180;
            const v={...st, yaw, wheels: st.wheels.map(w=>({...w, steer: w.axle===0 ? -0.55 : 0}))};
            const visScoop=draw=>{ const T=window.__O2D_TEST, R=window.offroad.renderer, c=R.canvas, cx=c.getContext('2d'), cam={...R.cam}, MR=Math.random, W=c.width, H=c.height;
            const run=h=>{ let q=7; Math.random=()=>((q=(q*1103515245+12345)>>>0)/4294967296); T.hide=h; try { Object.assign(R.cam,cam); draw(); Object.assign(R.cam,cam); draw(); } finally { T.hide=null; Math.random=MR; } return cx.getImageData(0,0,W,H).data; };
            T.masks=true; const A=run(null); T.masks=false; const M=T.mask||{}; T.mask=null; if (!M.scoop||!M.side) { Object.assign(R.cam,cam); return null; }
            const S=M.side.getContext('2d').getImageData(0,0,W,H).data, B=run({scoop:1}); Object.assign(R.cam,cam); draw();
            let ov=0, ns=0; for (let i=0;i<A.length;i+=4) if (Math.max(Math.abs(A[i]-B[i]),Math.abs(A[i+1]-B[i+1]),Math.abs(A[i+2]-B[i+2]))>16) { ns++; if (S[i+3]>=250) ov++; } return [ov, ns]; };   // VISIBLE scoop px (frame vs scoop hidden) on the near-side body faces
            const r = visScoop(() => R.draw({ vehicle: v, dyn: O.phys.getDynamic(), cam: '2.5D', dt: 0.05, info: { fps: 60, steps: 1, time: O.phys.time } }));
            return r && { ov: r[0], ns: r[1], png: R.canvas.toDataURL('image/png').slice(22) }; })()`);
          if (!b) { rep(false, `b hood scoop not visible on the body faces, yaw ${yw} steer left: ${tag}`, 'no scoop / side mask (setup)'); continue; }
          fs.writeFileSync(`${OUT}/${rig}_${cam}_${atmo}_p${pitch}_r${roll}_y${yw}.png`, Buffer.from(b.png, 'base64'));
          rep(b.ov === 0 && b.ns > 0, `b hood scoop not visible on the body faces, yaw ${yw} steer left: ${tag}`, `${b.ov} visible scoop px on the near-side body faces (scoop ${b.ns} px)`);
        }
        if (atmo === 'day' && pitch === 0) {   // e: veil / edge-shade flicker / white log patch (day, level pose, once per rig x cam x roll)
          const e = await evalJs(`(async()=>{ const T=window.__O2D_TEST, O=window.offroad, R=O.renderer, c=R.canvas, cx=c.getContext('2d'), d3=${cam === '2.5d'};
            const { TUNING } = await import('/engine/tuning.js'); const K=TUNING.render.farTyre, v0=K.veil, st=O.car.getState();
            const FR=t=>({ vehicle: st, dyn: O.phys.getDynamic(), cam: d3?'2.5D':'2D', dt: 0.05, info: { fps: 60, steps: 1, time: t } });
            const shot=t=>{ T.masks=false; R.draw(FR(t)); R.draw(FR(t)); return cx.getImageData(0,0,c.width,c.height).data; };
            const out={}; try {
              for (let i=0;i<60;i++) R.draw(FR(1));   // settle: the camera eases back from the previous pose (pitch -30 / 15 frames), which read as flicker
              const A=shot(1); K.veil=0; const B=shot(1); K.veil=v0; let dk=0; for(let i=0;i<A.length;i+=4) if (B[i]+B[i+1]+B[i+2]-A[i]-A[i+1]-A[i+2]>6) dk++; out.veilPx=dk; out.veil=v0;
              // plant / grass wind sway (_plant: sin(t*1.3 + seed)) is intended animation: its clock is frozen here (it was the 2D band y 75-88 across the screen)
              const pl=R._plant; R._plant=function(...a){ const t=this.t; this.t=0; try { return pl.apply(this,a); } finally { this.t=t; } };
              let prev=shot(1), mx=0, bad=0; for(let f=1;f<=30;f++){ const cur=shot(1+f*0.05); let n=0; for(let i=Math.floor(c.height*0.45)*c.width*4;i<cur.length;i+=4){ const d=Math.max(Math.abs(cur[i]-prev[i]),Math.abs(cur[i+1]-prev[i+1]),Math.abs(cur[i+2]-prev[i+2])); if(d>mx) mx=d; if(d>${EDGETOL}){ n++; const q=i>>2, X=q%c.width, Y=(q-X)/c.width; if (Y<c.height*0.5) { n--; continue; } (out.bb=out.bb||[9e9,9e9,0,0]); out.bb=[Math.min(out.bb[0],X),Math.min(out.bb[1],Y),Math.max(out.bb[2],X),Math.max(out.bb[3],Y)]; } } bad=Math.max(bad,n); prev=cur; }
              out.fMax=mx; out.fBad=bad;
              const old=R.level.logDefs; R.level.logDefs=[{}]; try { const x=st.x+3, y=R._surfY(x,0)+0.4, base=shot(2); const dyn={logs:[{x,y,r:0.35,a:0}],planks:[]}; T.masks=false; R.draw({...FR(2),dyn}); R.draw({...FR(2),dyn});
                const L=cx.getImageData(0,0,c.width,c.height).data; let ch=0, wh=0; for(let i=0;i<L.length;i+=4){ if(Math.max(Math.abs(L[i]-base[i]),Math.abs(L[i+1]-base[i+1]),Math.abs(L[i+2]-base[i+2]))>4){ ch++; if(Math.min(L[i],L[i+1],L[i+2])>=240) wh++; } } out.logPx=ch; out.white=wh; } finally { R.level.logDefs=old; }
            } finally { K.veil=v0; T.masks=true; delete R._plant; }
            return out; })()`);
          rep(e.veilPx > 0, `e far-tyre veil present (veil ${e.veil}): ${tag}`, `veil on vs off differs on ${e.veilPx} px`);
          rep(e.fBad <= EDGEPX, `e edge shade stable over 30 frames, lower half (px delta > ${EDGETOL}: <= ${EDGEPX}): ${tag}`, `max delta ${e.fMax} bbox ${e.bb}, ${e.fBad} px over ${EDGETOL} in one frame`);
          rep(e.logPx > 0 && e.white === 0, `e no white patch on logs: ${tag}`, e.logPx ? `${e.white} white px of ${e.logPx} log px` : 'log not drawn (setup)');
        }
        if (atmo === 'night') {
          if (!_ordPrinted) { _ordPrinted = true; console.log('night draw order: ' + NIGHT_ORDER.join(' > ')); }
          const q = await evalJs(`(async()=>{ const T=window.__O2D_TEST, O=window.offroad, R=O.renderer, c=R.canvas, cx=c.getContext('2d'), d3=${cam === '2.5d'};
            const FR=dyn=>({ vehicle: O.car.getState(), dyn, cam: d3?'2.5D':'2D', dt: 0, info: { fps: 60, steps: 1, time: O.phys.time } });
            const px=(on,dyn,pt)=>{ T.lamps=on; T.mask=null; T.masks=false; R._lampK=on?1:0; R.draw(FR(dyn)); const a=cx.getImageData(Math.round(pt[0])-1,Math.round(pt[1])-1,3,3).data; let m=[0,0,0]; for(let i=0;i<a.length;i+=4){ m[0]+=a[i]; m[1]+=a[i+1]; m[2]+=a[i+2]; } return m.map(x=>x/9); };
            const raw=(dyn,pt)=>{ T.lamps=false; T.mask=null; T.masks=false; R._lampK=0; R.draw(FR(dyn)); return cx.getImageData(Math.round(pt[0])-1,Math.round(pt[1])-1,3,3).data; };
            const covMin=(dyn,pt)=>{ const a=raw(dyn,pt), b=raw({logs:[],planks:[]},pt); let m=1e9; for(let i=0;i<a.length;i+=4) m=Math.min(m,Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))); return m; }, cv=[];   // rock over all 9 sample px (unlit rock != unlit bare)
            const diff=(a,b)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
            const inv=(pt,z)=>[(pt[0]-R._ox)/R.ppm - z*${Math.cos(Math.PI / 6)}, -(pt[1]-R._oy)/R.ppm + z*${Math.sin(Math.PI / 6)}];   // canvas px -> world (x,y) on the plane depth z
            const empty={logs:[],planks:[]}; T.lamps=true; R._lampK=1; R.draw(FR(empty)); const bulb=T.bulb, beam=T.beam; if(!bulb) return {err:'no bulb'};
            const old=R.level.logDefs; const out={};
            try {
              if (d3) {   // c: near-layer log (plain log across the trail, near end face at depth LW) centred on the bulb
                const LW=R.trail.edge+R.trail.bermW*0.5, w=inv(bulb,LW), dyn={logs:[{x:w[0],y:w[1],r:0.3,a:0}],planks:[]}; R.level.logDefs=[{}];
                out.cOn=px(true,dyn,bulb); out.cOff=px(false,dyn,bulb);
              }
              // d: rock ~3 m ahead of the bulb, in the beam (full-width rock ridge cobbles / 2D lump), sampled 0.3 m under its centre
              // rock spot: beam points 1.5-4 m ahead, 2.5D 0.1-1 m above the drawn ground at z 0 (never inside the terrain: a buried lump seats flat, unseen), 2D 0.3 above to 2.5 m below the bulb, lit (bare g > 3 x littol), brightest first (bare scene lit-vs-unlit); the first where the
              // rock (centre 0.3 m above it) covers every sample px right before the lit / unlit pair (not buried, not its edge)
              const w0=inv(bulb,0), C=[];
              for (const dx of [1.5,2,3,4]) for (const h of d3 ? [0.1,0.3,0.6,1] : [0.3,0,-0.3,-0.6,-1,-1.5,-2,-2.5]) { const x=w0[0]+dx, y=d3 ? R._surfY(x,0)+h : w0[1]+h, dy=y-w0[1], sp=[R._ox+x*R.ppm, R._oy-y*R.ppm], A=px(true,empty,sp), B=px(false,empty,sp); C.push({g:A[0]+A[1]+A[2]-B[0]-B[1]-B[2],dx,dy,sp,A,B}); }
              C.sort((a,b)=>b.g-a.g); while (C.length && C[C.length-1].g <= ${3 * LITTOL}) C.pop(); R.level.logDefs=[{surface:'rock'}];
              for (const c of C) { const rd={logs:[{x:w0[0]+c.dx,y:w0[1]+c.dy+0.3,r:0.5,a:0}],planks:[]}; const cm=covMin(rd,c.sp); cv.push(c.dx+'/'+c.dy.toFixed(1)+':'+cm); if (cm<=4) continue;
                out.dOff=px(false,rd,c.sp); out.dOn=px(true,rd,c.sp); out.dpt=c.sp; out.bgOn=c.A; out.bgOff=c.B; break; }   // bg: the beam must reach the sample point (else the check is vacuous)
              if (!out.dOn) out.dErr=C.length ? 'rock never visible at a lit beam point (dx/dy:min px diff '+cv.slice(0,8).join(' ')+')' : 'beam lights no candidate point';
            } finally { R.level.logDefs=old; T.lamps=true; T.masks=true; }
            return out; })()`);
          if (q.err) rep(false, `c/d setup: ${tag}`, q.err);
          else {
            const df = (a, b) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
            if (cam === '2.5d') rep(df(q.cOn, q.cOff) <= LITTOL, `c near log wins over bulb (lit==unlit +-${LITTOL}): ${tag}`, `lit rgb ${q.cOn.map(x => x.toFixed(0))} unlit ${q.cOff.map(x => x.toFixed(0))}`);
            if (q.dErr) rep(false, `d rock visible in the beam (setup): ${tag}`, q.dErr);
            else if (df(q.bgOn, q.bgOff) <= LITTOL) rep(false, `d beam reaches the rock sample point (setup): ${tag}`, `bare scene lit ${q.bgOn.map(x => x.toFixed(0))} unlit ${q.bgOff.map(x => x.toFixed(0))} at ${q.dpt.map(x => x.toFixed(0))}`);
            else rep(df(q.dOn, q.dOff) <= LITTOL, `d night rock in beam matches unlit rock (+-${LITTOL}): ${tag}`, `lit rgb ${q.dOn.map(x => x.toFixed(0))} unlit ${q.dOff.map(x => x.toFixed(0))}`);
          }
        }
        if (atmo === 'day') continue;                                   // no headlight beam in bright day
        if (!o.beam) { rep(false, `a beam origin: ${tag}`, 'no beam origin recorded'); continue; }
        if (!o.bulb) { rep(false, `a beam origin within ${TOL}px of bulb: ${tag}`, 'rig draws no headlamp bulb (_headLamp never called) but the beam is drawn (origin falls back to the winch mount)'); continue; }
        const d = Math.hypot(o.bulb[0] - o.beam[0], o.bulb[1] - o.beam[1]);
        rep(d <= TOL, `a beam origin within ${TOL}px of bulb: ${tag}`, `${d.toFixed(1)}px bulb ${o.bulb.map(x => x.toFixed(0))} beam ${o.beam.map(x => x.toFixed(0))}`);
      } catch (e) { rep(false, `a ${tag}`, e.message); }
    }
    // e driven (2.5D): live physics over a wooden log (--logs level:index); per contact frame each touching tyre and the body are hidden
    // in turn: a part pixel inside a log part NEARER than the part's near face = part drawn over the log (e1); a part pixel lost to a log
    // part FARTHER than its far face = log drawn over the part (e2). Rigs with a hood scoop also drive with slight left steer: scoop vs window.
    const drive = (lvl, li0, atmo, steer, scoop) => evalJs(`(async()=>{ const T=window.__O2D_TEST, O=window.offroad, R=O.renderer, car=O.car, ph=O.phys, cx=R.canvas.getContext('2d');
        Object.assign(T,{atmo:${JSON.stringify(atmo)},pitch:null,roll:null,lamps:false,masks:false}); T.mask=null; R._auto=null;   // AUTO quality steps on wall-clock time: frames must not differ by it
        const defs=R.level.logDefs||[], dyn0=ph.getDynamic(), li=${li0}, d=defs[li]||{};
        if (!dyn0.logs[li] || /rock|stone/.test(d.surface||'')) return {err:'log '+li+' is not a wooden log'};
        const st0=car.getState(), hz=Math.max(...st0.wheels.map(o=>o.lz)), part=d.z0!=null||d.z1!=null, Tr=R.trail, LW=Tr.edge+Tr.bermW*0.5;
        const za=part?Math.max(-LW,d.z0??-LW):-LW, zb=part?Math.min(LW,d.z1??LW):LW, zm=Math.max(za+0.3,Math.min(zb-0.3,hz));   // the front-right tyre (lz hz) over the log's z span
        const x0=dyn0.logs[li].x-4; car.reset(x0, R._surfY(x0,zm-hz)+0.2, 0, zm-hz); car.startEngine(); const c=car.controls;
        Object.assign(c,{gate:null,range:'L',fourWD:true,lockF:true,lockR:true,throttle:0,brake:0,steer:0}); car._shift(0);
        const W=R.canvas.width, H=R.canvas.height, C30=Math.cos(Math.PI/6), S30=0.5, dm=R.dims;
        const FR=(dyn,dt)=>({ vehicle: car.getState(), dyn, cam: '2.5D', dt, info: { fps: 30, steps: 4, time: ph.time } });
        let cs=null; const MR=Math.random; const shot=(dyn)=>{ Object.assign(R.cam,cs); let q=12345; Math.random=()=>((q=(q*1103515245+12345)>>>0)/4294967296); try { R.draw(FR(dyn,0)); } finally { Math.random=MR; } return cx.getImageData(0,0,W,H).data; }, shot2=d=>{ shot(d); return shot(d); };   // shot2: switching logs on / off leaves one frame of state   // camera restored (its spring steps 16 ms even at dt 0), draw-time randomness seeded   // camera restored: its spring steps 16 ms even at dt 0
        const df=(a,b,i)=>Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));
        const hideW=n=>{ const f=R._wheel3; R._wheel3=function(o,...a){ return o.name===n ? undefined : f.call(this,o,...a); }; };
        const out={frames:0,contact:0,parts:{},sc:[0,0],scF:-1};
        for (let f=0; f<900; f++) {
          c.throttle = f<20 ? 0 : 0.6; c.steer = f<20 ? 0 : ${steer}; ph.step(1/30); ph.events.length=0;
          const st=car.getState(), L=ph.getDynamic().logs[li], dyn=ph.getDynamic();
          R.draw(FR(dyn,1/30)); out.frames++;
          if (${scoop} && f % 3 === 0) { const visScoop=draw=>{ const T=window.__O2D_TEST, R=window.offroad.renderer, c=R.canvas, cx=c.getContext('2d'), cam={...R.cam}, MR=Math.random, W=c.width, H=c.height;
            const run=h=>{ let q=7; Math.random=()=>((q=(q*1103515245+12345)>>>0)/4294967296); T.hide=h; try { Object.assign(R.cam,cam); draw(); Object.assign(R.cam,cam); draw(); } finally { T.hide=null; Math.random=MR; } return cx.getImageData(0,0,W,H).data; };
            T.masks=true; const A=run(null); T.masks=false; const M=T.mask||{}; T.mask=null; if (!M.scoop||!M.side) { Object.assign(R.cam,cam); return null; }
            const S=M.side.getContext('2d').getImageData(0,0,W,H).data, B=run({scoop:1}); Object.assign(R.cam,cam); draw();
            let ov=0, ns=0; for (let i=0;i<A.length;i+=4) if (Math.max(Math.abs(A[i]-B[i]),Math.abs(A[i+1]-B[i+1]),Math.abs(A[i+2]-B[i+2]))>16) { ns++; if (S[i+3]>=250) ov++; } return [ov, ns]; };   // VISIBLE scoop px (frame vs scoop hidden) on the near-side body faces
            const r = visScoop(() => R.draw(FR(dyn,0))); if (r) { const [ov, ns] = r; out.sc[1]=Math.max(out.sc[1],ns); if (ov>out.sc[0]) { out.sc[0]=ov; out.scF=f; out.png=R.canvas.toDataURL('image/png').slice(22); } } }
          if (Math.min(...st.wheels.map(o=>o.x-o.radius)) > L.x+L.r+0.4) break;
          const touch=st.wheels.filter(o=>Math.hypot(o.x-L.x,o.y-L.y) < o.radius+L.r+0.06);
          if (${scoop} || !touch.length) continue;
          out.contact++;
          const dynN={logs:dyn.logs.map((l,i)=>i===li?{...l,x:-1e4}:l),planks:dyn.planks};
          cs={...R.cam}; const A=shot2(dyn), ox=R._ox, oy=R._oy, ppm=R.ppm, AN=shot2(dynN);
          // log silhouette (shrunk 1 px): per pixel the z interval of the log covering it
          const X0=ox+L.x*ppm, Y0=oy-L.y*ppm, rp=L.r*ppm-2, P=[];   // 2 px in: the log edge anti-aliases with what is behind it
          for (let Y=Math.max(0,Math.floor(Y0-rp+za*S30*ppm)); Y<Math.min(H,Y0+rp+zb*S30*ppm+1); Y++) for (let X=Math.max(0,Math.floor(X0-rp+za*C30*ppm)); X<Math.min(W,X0+rp+zb*C30*ppm+1); X++) {
            const dx=X-X0, dy=Y-Y0, al=(dx*C30+dy*S30)/ppm, pp=Math.abs(dx*S30-dy*C30); if (pp>rp) continue;
            const hl=Math.sqrt(rp*rp-pp*pp)/ppm, lo=Math.max(za,al-hl), hi=Math.min(zb,al+hl); if (lo<=hi) P.push((Y*W+X)*4, lo, hi); }
          const yaw=st.yaw||0, parts=touch.map(o=>{ const hd=yaw+(o.steer||0), e=dm.tw/2*Math.abs(Math.cos(hd))+o.radius*Math.abs(Math.sin(hd)); return [o.name,o.z-e,o.z+e,()=>hideW(o.name)]; });
          const zc=st.z||0, eb=dm.B+0.25+3*Math.abs(Math.sin(yaw)); parts.push(['ctl',9,-9,   /* control: a pass-through stub must change nothing (frames deterministic) */()=>{ const f=R._wheel3; R._wheel3=function(...a){ return f.apply(this,a); }; }]); parts.push(['body',zc-eb,zc+eb,()=>{ R._body3=function(){}; }]);
          for (const [n,zF,zN,hide] of parts) {
            hide(); let B, BN; try { B=shot2(dyn); BN=shot2(dynN); } finally { delete R._wheel3; delete R._body3; }
            const VT=${atmo === 'night' ? 6 : 16};   // part-visibility threshold: at night a dark tyre over a dark log differs by < 16
            let e1=0, e2=0; const m1=[], m2=[]; for (let k=0;k<P.length;k+=3) { const i=P[k], vis=df(A,B,i)>VT, visN=df(AN,BN,i)>VT;
              if (P[k+2]>zN+0.05 && vis && df(B,BN,i)>16) { e1++; m1.push(i); if (e1<4) (out.px=out.px||[]).push([n,f,(i>>2)%W,(i>>2)/W|0,+P[k+2].toFixed(2),+zN.toFixed(2),A[i],A[i+1],A[i+2],B[i],B[i+1],B[i+2]]); } if (P[k+2]<zF-0.05 && visN && !vis && df(A,AN,i)>16) { e2++; m2.push(i); if (e2<3) (out.px2=out.px2||[]).push([n,f,(i>>2)%W,(i>>2)/W|0,+P[k+1].toFixed(2),+P[k+2].toFixed(2),+zF.toFixed(2)]); } }
            { const S1=new Set(m1), S2=new Set(m2), cl=(L,S)=>{ let c=0; for (const i of L) { let k=0; for (const d of [-4,4,-4*W,4*W,-4*W-4,-4*W+4,4*W-4,4*W+4]) if (S.has(i+d)) k++; if (k>=2) c++; } return c; }; e1=cl(m1,S1); e2=cl(m2,S2); }   // patches only: isolated AA dots along an edge drop out
            if (e2>4 && !out.dbgPng && ${!!process.env.O2D_DEBUG}) { const im=new ImageData(new Uint8ClampedArray(BN),W,H); for (let k=0;k<P.length;k+=3) { const i=P[k]; if (P[k+2]<zF-0.05 && df(AN,BN,i)>16 && !(df(A,B,i)>16)) { im.data[i]=255; im.data[i+1]=0; im.data[i+2]=255; } }
              const cv=document.createElement('canvas'); cv.width=W; cv.height=H; const g2=cv.getContext('2d'); g2.putImageData(new ImageData(new Uint8ClampedArray(A),W,H),0,0); const c2=document.createElement('canvas'); c2.width=W; c2.height=H; c2.getContext('2d').putImageData(im,0,0);
              out.dbgPng=[cv.toDataURL('image/png').slice(22), c2.toDataURL('image/png').slice(22), n, f]; }
            const q=out.parts[n]||(out.parts[n]={e1:0,e2:0,f1:-1,f2:-1}); if (e1>q.e1) { q.e1=e1; q.f1=f; } if (e2>q.e2) { q.e2=e2; q.f2=f; }
            if ((e1>4||e2>4) && !out.png) { Object.assign(R.cam,cs); R.draw(FR(dyn,0)); out.png=R.canvas.toDataURL('image/png').slice(22); out.pf=[n,f]; }
          }
        }
        R.draw(FR(ph.getDynamic(),0)); return out; })()`, 400000);
    if (!NOLOG && cam === '2.5d') for (const [lvl, li0] of DRIVE_LOGS) { await load(lvl); for (const atmo of ATMOS) for (const sc of [false, true]) {
      const tag = `${rig} ${cam} ${atmo} driven ${lvl} log ${li0}${sc ? ' steer left' : ''}`;
      try {
        if (sc && !HAS_SCOOP) continue;
        const g = await drive(lvl, li0, atmo, sc ? -0.3 : 0, sc);
        if (g.dbgPng) { fs.writeFileSync(`${OUT}/dbgA.png`, Buffer.from(g.dbgPng[0], 'base64')); fs.writeFileSync(`${OUT}/dbgM.png`, Buffer.from(g.dbgPng[1], 'base64')); dbg('dbgPng', g.dbgPng[2], g.dbgPng[3]); delete g.dbgPng; }
        if (g.png) fs.writeFileSync(`${OUT}/${rig}_${cam}_${atmo}_${lvl}_log${li0}${sc ? '_scoop' : ''}.png`, Buffer.from(g.png, 'base64')); delete g.png;
        dbg('drive', JSON.stringify(g));
        if (g.err) { rep(false, `e driven (setup): ${tag}`, g.err); continue; }
        if (sc) { rep(g.sc[0] === 0 && g.sc[1] > 0, `b hood scoop not visible on the body faces while driving: ${tag}`, `${g.sc[0]} visible scoop px on the near-side body faces (scoop ${g.sc[1]} px), frame ${g.scF}`); continue; }
        if (!g.contact) { rep(false, `e driven (setup): ${tag}`, `no tyre touched the log (${g.frames} frames)`); continue; }
        for (const [n, q] of Object.entries(g.parts)) rep(q.e1 <= DEPTHPX && q.e2 <= DEPTHPX, `e log depth order vs ${n} (<= ${DEPTHPX} px) (${g.contact} contact frames): ${tag}`, `${q.e1} px drawn over a nearer log part (frame ${q.f1}), ${q.e2} px hidden by a farther log part (frame ${q.f2})`);
      } catch (e) { rep(false, `e driven: ${tag}`, e.message); }
    } }
  }
} catch (e) { if (!e || !e.done) rep(false, 'render-angle harness', e && e.message); }
clearTimeout(watchdog); killAll(); srv.close();
console.log(`${fails ? 'FAIL' : 'PASS'}  render-angle: ${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
