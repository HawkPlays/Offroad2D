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
const DPR = +arg('--dpr', 0);
const YAWS = (arg('--yaw') || '-10,-25,-45,-65,180').split(',').map(Number);   // b turned-left headings (deg, - = nose left; 180 = facing left)
const rigs = (arg('--rigs') || JSON.parse(fs.readFileSync(path.join(ROOT, 'content.json'), 'utf8')).vehicles.map(v => v.id || v).join(',')).split(',');
fs.mkdirSync(OUT, { recursive: true });
if (!process.env.O2D_CHILD) {   // memory (Termux signal 9): one fresh Chromium per rig x cam, sequential
  const { spawnSync } = await import('node:child_process');
  let bad = 0;
  for (const r of rigs) for (const cm of CAMS) { const c = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--rigs', r, '--cams', cm, '--tol', String(TOL), '--timeout', String(TIMEOUT / 1000), ...['--pitch', '--roll', '--atmos', '--yaw', '--dpr'].flatMap(k => arg(k) ? [k, arg(k)] : [])], { stdio: 'inherit', env: { ...process.env, O2D_CHILD: '1' } }); if (c.status) bad++; }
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
let _ordPrinted = false;
const NIGHT_ORDER = ['sky', 'far-ridges+haze', 'far-flora/props', 'terrain slabs far->near', 'near props', 'logs+rocks', 'truck (_tz parts by z)', 'water', 'fx', 'tint', 'LIGHT LAYER: beam fan far', 'beam fan near', 'near pool', 'pod pool', 'erase logs/rocks/near props', 'spill', 'lens bloom (bulb glow)', 'pod lenses', 'tail lights', 'erase parts nearer than the truck', 'layer added (lighter)', 'feel', 'spotter'];   // from _draw/_draw3d/_atmoPost: lights go to an offscreen layer, occluders erased, then added onto the scene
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
    if (DPR) await send('Emulation.setDeviceMetricsOverride', { width: 480, height: 270, deviceScaleFactor: DPR, mobile: false });
    if (DPR) await evalJs(`(()=>{ const R=window.offroad.renderer; R._auto=null; R.q.dpr=${DPR}; R.resize(); return R.canvas.width; })()`);   // --dpr: fixed canvas resolution (default: the AUTO pick)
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
        if (o.ov && atmo === 'night' && cam === '2.5d') for (const yw of YAWS) {   // b, turned left: crawl yaw + full left steer, and the heading flipped (facing left)
          const b = await evalJs(`(async()=>{ const T=window.__O2D_TEST, O=window.offroad, R=O.renderer, st=O.car.getState(), yaw=${yw}*Math.PI/180;
            const v={...st, yaw, wheels: st.wheels.map(w=>({...w, steer: w.axle===0 ? -0.55 : 0}))};
            for (let i = 0; i < 2; i++) R.draw({ vehicle: v, dyn: O.phys.getDynamic(), cam: '2.5D', dt: 0.05, info: { fps: 60, steps: 1, time: O.phys.time } });
            const M=T.mask||{}; if (!M.scoop||!M.window) return null; const a=M.scoop.getContext('2d').getImageData(0,0,M.scoop.width,M.scoop.height).data, b=M.window.getContext('2d').getImageData(0,0,M.window.width,M.window.height).data;
            let ov=0, ns=0; for (let i=3;i<a.length;i+=4){ if(a[i]>0) ns++; if(a[i]>0&&b[i]>0) ov++; } return { ov, ns, png: R.canvas.toDataURL('image/png').slice(22) }; })()`);
          if (!b) { rep(false, `b hood scoop clear of window, yaw ${yw} steer left: ${tag}`, 'no scoop / window mask (setup)'); continue; }
          fs.writeFileSync(`${OUT}/${rig}_${cam}_${atmo}_p${pitch}_r${roll}_y${yw}.png`, Buffer.from(b.png, 'base64'));
          rep(b.ov === 0 && b.ns > 0, `b hood scoop clear of window, yaw ${yw} steer left: ${tag}`, `${b.ov} scoop px inside the window mask (scoop ${b.ns} px)`);
        }
        if (atmo === 'day' && pitch === 0) {   // e: veil / edge-shade flicker / white log patch (day, level pose, once per rig x cam x roll)
          const e = await evalJs(`(async()=>{ const T=window.__O2D_TEST, O=window.offroad, R=O.renderer, c=R.canvas, cx=c.getContext('2d'), d3=${cam === '2.5d'};
            const { TUNING } = await import('/engine/tuning.js'); const K=TUNING.render.farTyre, v0=K.veil, st=O.car.getState();
            const FR=t=>({ vehicle: st, dyn: O.phys.getDynamic(), cam: d3?'2.5D':'2D', dt: 0.05, info: { fps: 60, steps: 1, time: t } });
            const shot=t=>{ T.masks=false; R.draw(FR(t)); R.draw(FR(t)); return cx.getImageData(0,0,c.width,c.height).data; };
            const out={}; try {
              const A=shot(1); K.veil=0; const B=shot(1); K.veil=v0; let dk=0; for(let i=0;i<A.length;i+=4) if (B[i]+B[i+1]+B[i+2]-A[i]-A[i+1]-A[i+2]>6) dk++; out.veilPx=dk; out.veil=v0;
              let prev=shot(1), mx=0, bad=0; for(let f=1;f<=30;f++){ const cur=shot(1+f*0.05); let n=0; for(let i=Math.floor(c.height*0.45)*c.width*4;i<cur.length;i+=4){ const d=Math.max(Math.abs(cur[i]-prev[i]),Math.abs(cur[i+1]-prev[i+1]),Math.abs(cur[i+2]-prev[i+2])); if(d>mx) mx=d; if(d>${EDGETOL}){ n++; const q=i>>2, X=q%c.width, Y=(q-X)/c.width; if (Y<c.height*0.5) { n--; continue; } (out.bb=out.bb||[9e9,9e9,0,0]); out.bb=[Math.min(out.bb[0],X),Math.min(out.bb[1],Y),Math.max(out.bb[2],X),Math.max(out.bb[3],Y)]; } } bad=Math.max(bad,n); prev=cur; }
              out.fMax=mx; out.fBad=bad;
              const old=R.level.logDefs; R.level.logDefs=[{}]; try { const x=st.x+3, y=R._surfY(x,0)+0.4, base=shot(2); const dyn={logs:[{x,y,r:0.35,a:0}],planks:[]}; T.masks=false; R.draw({...FR(2),dyn}); R.draw({...FR(2),dyn});
                const L=cx.getImageData(0,0,c.width,c.height).data; let ch=0, wh=0; for(let i=0;i<L.length;i+=4){ if(Math.max(Math.abs(L[i]-base[i]),Math.abs(L[i+1]-base[i+1]),Math.abs(L[i+2]-base[i+2]))>4){ ch++; if(Math.min(L[i],L[i+1],L[i+2])>=240) wh++; } } out.logPx=ch; out.white=wh; } finally { R.level.logDefs=old; }
            } finally { K.veil=v0; T.masks=true; }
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
  }
} catch (e) { rep(false, 'render-angle harness', e.message); }
clearTimeout(watchdog); killAll(); srv.close();
console.log(`${fails ? 'FAIL' : 'PASS'}  render-angle: ${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
