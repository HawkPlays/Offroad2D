// tests/run-parallel.js — worker-process runner for physics-tests.js (`node tests/physics-tests.js --jobs N [--tier T] [--save-times]`).
// The master lists the tests (--list), splits them into N groups by their last measured time (tests/test-times.json; the content test is
// split per level through O2D_LEVELS), starts one `physics-tests.js` worker per group (O2D_NAMES = its exact test names) and merges the
// PASS / FAIL lines into one summary. Exit 1 when any test fails or any worker crashes. No DOM, node only.
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';

const SELF = new URL('./physics-tests.js', import.meta.url).pathname, TIMES = new URL('./test-times.json', import.meta.url);
const arg = (a, name) => { const i = a.findIndex(x => x === name || x.startsWith(name + '=')); return i < 0 ? null : a[i].includes('=') ? a[i].split('=')[1] : a[i + 1]; };
const noise = l => /MODULE_TYPELESS|Reparsing|eliminate this|trace-warnings/.test(l);

function run(args, env, onLine) {
  return new Promise(res => {
    const p = spawn(process.execPath, [SELF, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '', err = '';
    p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); } });
    p.stderr.on('data', d => { err += d; });
    p.on('close', code => { if (buf) onLine(buf); res({ code, err: err.split('\n').filter(l => l && !noise(l)).join('\n') }); });
  });
}

export async function main(argv = process.argv.slice(2)) {
  const jobs = Math.max(1, +arg(argv, '--jobs') || 2), tier = arg(argv, '--tier') || 'full', save = argv.includes('--save-times');
  const own = ['--jobs', '--crawl-hz'], pass = argv.filter((a, i) => a !== '--save-times' && !own.some(o => a === o || a.startsWith(o + '=') || argv[i - 1] === o));   // --tier / --only / --verbose go to the workers
  const t0 = Date.now(), names = [];
  await run(['--list', '--tier', tier], {}, l => { const m = /^(lint |smoke|full ) (\S+)\s+(.*)$/.exec(l); if (m) names.push(m[3]); });
  const times = await readFile(TIMES, 'utf8').then(JSON.parse, () => ({}));
  const content = JSON.parse(await readFile(new URL('../content.json', import.meta.url), 'utf8')).levels.map(l => l.id);
  // tasks (one worker process each, run `jobs` at a time, heaviest first): the content crawl test = one task per level at `--crawl-hz`
  // (default 120 = the game's step; 90 is faster but flips level03 + Bogger at its limit, see tests.md; 1 job = normal step), every other test packed
  // into 2 x jobs groups by last time
  const crawlHz = +arg(argv, '--crawl-hz') || 120, CRAWL = /^content: 5-stage/, tasks = [];
  for (const n of names.filter(n => CRAWL.test(n))) for (const id of content) tasks.push({ names: [n], levels: [id], w: (times[n] || 600) / content.length, hz: crawlHz !== 120 && jobs > 1 ? crawlHz : null });
  const rest = names.filter(n => !CRAWL.test(n)).map(n => ({ n, w: times[n] || 15 })).sort((a, b) => b.w - a.w), groups = Array.from({ length: Math.min(rest.length, 2 * jobs) }, () => ({ names: [], w: 0 }));
  for (const t of rest) { const g = groups.reduce((m, x) => (x.w < m.w ? x : m)); g.names.push(t.n); g.w += t.w; }
  tasks.push(...groups.filter(g => g.names.length));
  tasks.sort((a, b) => b.w - a.w);
  const merged = new Map(), secs = {}, xf = new Set(), fuel = { n: 0, per: [], mash: [] };
  const onLine = l => {
    const fs = /^\s*\[fuel-samples\] (.*)$/.exec(l);                // content split: crawl / masher burn rates of one level (judged below)
    if (fs) { const o = JSON.parse(fs[1]); fuel.n++; fuel.per.push(...o.per); fuel.mash.push(...o.mash); return; }
    const m = /^(PASS|FAIL|XFAIL)  (.*?)  \[([\d.]+)s\]$/.exec(l);
    if (m) { merged.set(m[2], (merged.get(m[2]) ?? true) && m[1] !== 'FAIL'); if (m[1] === 'XFAIL') xf.add(m[2]); secs[m[2]] = (secs[m[2]] || 0) + +m[3]; }
    if (!/tests passed|^\s*$/.test(l) && !noise(l)) console.log(l);
  };
  const runs = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(jobs, tasks.length) }, async () => {
    while (next < tasks.length) {
      const t = tasks[next++], k = next;
      const r = await run(pass.concat(['--tier', tier]), {
        O2D_NAMES: JSON.stringify(t.names), ...(t.hz ? { O2D_HZ: String(t.hz) } : {}), ...(t.levels ? { O2D_LEVELS: '^(' + t.levels.join('|') + ')$', O2D_SPLIT: '1' } : {}),
      }, onLine);
      if (r.code !== 0 && r.err) console.log(`task ${k} stderr: ${r.err.slice(0, 600)}`);
      runs.push(r);
    }
  }));
  // the content test's masher burn rate, over all levels like the single-process run: >= 1 masher sample, mean >= 1.8 x the crawl mean
  if (fuel.n) {
    const avg = a => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length), ok = fuel.mash.length > 0 && avg(fuel.mash) >= 1.8 * avg(fuel.per);
    console.log(`      ${ok ? 'ok  ' : 'FAIL'} content fuel, all levels: full-gas mashing burns >= 1.8x faster than a careful crawl  [per minute crawl ${(avg(fuel.per) * 6000).toFixed(1)} %, mash ${(avg(fuel.mash) * 6000).toFixed(1)} % (${fuel.mash.length} masher samples, ${fuel.n} levels)]`);
    if (!ok) for (const n of names.filter(n => CRAWL.test(n))) merged.set(n, false);
  }
  const failed = [...merged].filter(([, ok]) => !ok).map(([n]) => n), crashed = runs.filter(r => r.code !== 0 && !failed.length);
  console.log('');
  console.log(`${merged.size - failed.length}/${merged.size} tests passed${xf.size ? ` (${xf.size} expected-fail)` : ''}${failed.length ? ' — FAILED: ' + failed.join('; ') : ''} (${jobs} workers, ${((Date.now() - t0) / 1000).toFixed(0)} s wall, tier ${tier})`);
  if (save && !argv.includes('--only')) { await writeFile(TIMES, JSON.stringify(Object.fromEntries(Object.entries(secs).map(([n, s]) => [n, Math.round(s * 10) / 10]).sort()), null, 1) + '\n'); }
  process.exit(failed.length || crashed.length || merged.size === 0 ? 1 : 0);
}
