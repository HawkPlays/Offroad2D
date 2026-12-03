#!/usr/bin/env node
// Render-angle harness: headless Chromium over CDP (no Playwright). Per rig x cam x atmo x pitch (x roll in 2.5D) it drives the
// renderer test hook (window.__O2D_TEST, engine/renderer.js) and checks (a) the near headlight beam origin sits on the bulb, (b) rigs with a hood scoop (Truggy): no scoop pixel inside the window mask
// (both drawn alone into offscreen canvases by the renderer hook __O2D_TEST.masks / _testMask).
// Usage: node tests/render-angle-tests.js [--tol px] [--rigs id,id] [--cams 2d,2.5d] [--atmos day,night] [--pitch deg,..] [--roll deg,..] (split runs: low memory)   Needs `python3 tools/serve.py <port>` NOT running (it starts its own).
// PNGs -> /tmp/o2d-render/. Output: PASS|FAIL lines only. Exit 1 on any FAIL. Hard timeout kills Chromium.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const TOL = +arg('--tol', 3), OUT = '/tmp/o2d-render', TIMEOUT = +arg('--timeout', 600) * 1000;
const PITCH = (arg('--pitch') || '-30,-15,0,15,30').split(',').map(Number), ROLL_25 = (arg('--roll') || '0,8').split(',').map(Number), ATMOS = (arg('--atmos') || 'day,night').split(','), CAMS = (arg('--cams') || '2d,2.5d').split(',');
const rigs = (arg('--rigs') || JSON.parse(fs.readFileSync(path.join(ROOT, 'content.json'), 'utf8')).vehicles.map(v => v.id || v).join(',')).split(',');
fs.mkdirSync(OUT, { recursive: true });
if (!process.env.O2D_CHILD) {   // memory (Termux signal 9): one fresh Chromium per rig x cam, sequential
  const { spawnSync } = await import('node:child_process');
  let bad = 0;
  for (const r of rigs) for (const cm of CAMS) { const c = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--rigs', r, '--cams', cm, '--tol', String(TOL), '--timeout', String(TIMEOUT / 1000), ...['--pitch', '--roll', '--atmos'].flatMap(k => arg(k) ? [k, arg(k)] : [])], { stdio: 'inherit', env: { ...process.env, O2D_CHILD: '1' } }); if (c.status) bad++; }
  console.log(`${bad ? 'FAIL' : 'PASS'}  render-angle all: ${bad} of ${rigs.length * CAMS.length} rig runs failed`);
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
const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.html': 'text/html', '.mp3': 'audio/mpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
const srv = http.createServer((q, r) => {
  const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

const port = 9300 + Math.floor(Math.random() * 500);
const ch = spawn('chromium', ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-extensions', '--disable-dev-shm-usage', '--renderer-process-limit=1',
  '--autoplay-policy=no-user-gesture-required', '--js-flags=--max-old-space-size=256', `--remote-debugging-port=${port}`, '--window-size=480,270', `--user-data-dir=/tmp/o2d-render-profile`, 'about:blank'], { stdio: 'ignore' });
procs.push(ch);
let ws, id = 0; const pend = new Map();
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async expr => { const r = await Promise.race([send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }), sleep(60000).then(() => { throw new Error("eval timeout 60 s"); })]); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };

let fails = 0, passes = 0;
const rep = (ok, name, detail) => { ok ? passes++ : fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + detail}`); };

try {
  let tabs; for (let k = 0; k < 50; k++) { try { tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch (_) { await sleep(200); } }
  ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } };
  dbg('connected'); await send('Runtime.enable'); await send('Page.enable'); dbg('enabled');
  await send('Emulation.setDeviceMetricsOverride', { width: 480, height: 270, deviceScaleFactor: 1, mobile: false });

  for (const rig of rigs) for (const cam of CAMS) {
    // fresh load per rig x cam; the hook is installed before any module runs
    if (!globalThis.__hooked) await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__O2D_TEST = { pitch: 0, roll: 0, atmo: "night", lamps: true, masks: true };' });
    globalThis.__hooked = true;
    await send('Page.navigate', { url: `${base}/index.html?vehicle=${rig}&cam=${cam}&atmo=night` });
    dbg('navigated', rig, cam); await sleep(2500);
    // no START: the start-screen build is enough; freeze the game loop as soon as it exists (physics headless ~700 ms/frame would starve us)
    for (let k = 0; k < 600; k++) { let ok = false; try { ok = await evalJs('!!(window.offroad && window.offroad.renderer && window.offroad.car)'); } catch (_) {} if (ok) { dbg('ready after', k); break; } await sleep(200); }
    dbg('freezing'); await evalJs(`(async()=>{ document.querySelector('.go').dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); await new Promise(r=>setTimeout(r,2500)); window.offroad.car.startEngine(); await new Promise(r=>setTimeout(r,1500)); window.requestAnimationFrame=()=>0; await new Promise(r=>setTimeout(r,1500)); return 1; })()`);
    dbg('started'); // game loop frozen above (rAF stub): this test draws by hand
    for (const atmo of ATMOS) for (const roll of cam === '2.5d' ? ROLL_25 : [0]) for (const pitch of PITCH) {
      const tag = `${rig} ${cam} ${atmo} pitch ${pitch}${cam === '2.5d' ? ' roll ' + roll : ''}`;
      try {
        const o = await evalJs(`(async()=>{ const T=window.__O2D_TEST, O=window.offroad; Object.assign(T,{atmo:${JSON.stringify(atmo)},pitch:${pitch}*Math.PI/180,roll:${roll}*Math.PI/180});
          // synchronous draws (same task as the canvas read-back): the live loop is far too slow headless (physics ~700 ms/frame)
          for (let i = 0; i < 2; i++) O.renderer.draw({ vehicle: O.car.getState(), dyn: O.phys.getDynamic(), cam: ${JSON.stringify(cam === '2d' ? '2D' : '2.5D')}, dt: 0.05, info: { fps: 60, steps: 1, time: O.phys.time } });
          let ov = null; const M = T.mask || {};
          if (M.scoop && M.window) { const a = M.scoop.getContext('2d').getImageData(0, 0, M.scoop.width, M.scoop.height).data, b = M.window.getContext('2d').getImageData(0, 0, M.window.width, M.window.height).data;
            ov = 0; let ns = 0; for (let i = 3; i < a.length; i += 4) { if (a[i] > 0) ns++; if (a[i] > 0 && b[i] > 0) ov++; } ov = [ov, ns]; }
          const s=T.scale||1, c=O.renderer.canvas; return { ov, bulb: T.bulb && T.bulb.map(x=>x*s), beam: T.beam && T.beam.map(x=>x*s), png: c.toDataURL('image/png').slice(22) }; })()`);
        fs.writeFileSync(`${OUT}/${rig}_${cam}_${atmo}_p${pitch}_r${roll}.png`, Buffer.from(o.png, 'base64')); delete o.png;
        if (o.ov && atmo === 'night') rep(o.ov[0] === 0 && o.ov[1] > 0, `b hood scoop clear of window: ${tag}`, `${o.ov[0]} scoop px inside the window mask (scoop ${o.ov[1]} px)`);
        if (atmo === 'day') continue;                                   // no headlight beam in bright day
        if (!o.beam) { rep(false, `a beam origin: ${tag}`, 'no beam origin recorded'); continue; }
        if (!o.bulb) { rep(false, `a beam origin within ${TOL}px of bulb: ${tag}`, 'rig draws no headlamp bulb (_headLamp never called) but the beam is drawn (origin falls back to the winch mount)'); continue; }
        const d = Math.hypot(o.bulb[0] - o.beam[0], o.bulb[1] - o.beam[1]);
        rep(d <= TOL, `a beam origin within ${TOL}px of bulb: ${tag}`, `${d.toFixed(1)}px bulb ${o.bulb.map(x => x.toFixed(0))} beam ${o.beam.map(x => x.toFixed(0))}`);
      } catch (e) { rep(false, `a ${tag}`, e.message); }
    }
  }
} catch (e) { rep(false, 'render-angle harness', e.message); }
clearTimeout(watchdog); killAll(); srv.close();
console.log(`${fails ? 'FAIL' : 'PASS'}  render-angle: ${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
