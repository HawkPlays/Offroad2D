#!/usr/bin/env node
// tools/gl-luma.mjs — GL brightness report (REPORT ONLY: no pass / fail yet; bands get set once the GL look is approved).
// Drives phone Chrome over CDP (adb forward tcp:<port> localabstract:chrome_devtools_remote[_<pid>]; game served by
// tools/serve.py 8765 on the phone): tools/gl-compare.html per atmosphere -> o2dCompare() = mean luma (sRGB Y', 0-255) of the
// GL frame per region (all / sky / ground / truck) next to the 2.5D frame of the same sim, and GL / 2.5D.
//   node tools/gl-luma.mjs [--port 9334] [--level level02] [--vehicle crawler01] [--t 6] [--atmo day,dusk,overcast,night]
const args = process.argv.slice(2), arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const port = arg('--port', '9334'), host = arg('--host', 'http://127.0.0.1:8765');
const atmos = arg('--atmo', 'day,dusk,overcast,night').split(','), q = `level=${arg('--level', 'level02')}&vehicle=${arg('--vehicle', 'crawler01')}&t=${arg('--t', '6')}&cw=790`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 600000);
const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const tab = tabs.find(t => t.type === 'page' && t.url.startsWith(host)) || tabs.find(t => t.type === 'page');
const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; });
let id = 0; const pend = new Map();
ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } };
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Emulation.setDeviceMetricsOverride', { width: 790, height: 380, deviceScaleFactor: 0, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
console.log(`GL luma (report only) ${q}\nregion: 2.5D GL GL/2.5D`);
for (const a of atmos) {
  await send('Page.navigate', { url: `${host}/tools/gl-compare.html?atmo=${a}&${q}` }); await sleep(2500);
  const r = await send('Runtime.evaluate', { expression: 'window.o2dCompare()', awaitPromise: true, returnByValue: true, timeout: 120000 });
  if (r.exceptionDetails) { console.log(a, 'ERR', r.exceptionDetails.exception?.description || r.exceptionDetails.text); continue; }
  const v = r.result.value;
  console.log(a.padEnd(9) + ['all', 'sky', 'ground', 'truck'].map(k => `${k} ${v[k].split(' ').slice(0, 3).join(' ')}`).join(' | '));
}
await send('Emulation.clearDeviceMetricsOverride');
process.exit(0);
