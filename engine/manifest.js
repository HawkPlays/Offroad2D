// Static content manifest (no DOM). content.json is primary; this mirrors it so every level + truck still
// loads on static hosts (Netlify / GitHub Pages) when content.json is missing, stale-cached or fails to parse.
// No directory listing is ever needed. tests/physics-tests.js checks it matches content.json.
export const FALLBACK_MANIFEST = {
  levels: [
    { id: 'level01', file: 'levels/level01.json', thumb: 'levels/thumbs/level01.jpg', name: 'Log Jam Gulch', difficulty: 'Easy', blurb: 'Baby\'s first mud' },
    { id: 'level02', file: 'levels/level02.json', thumb: 'levels/thumbs/level02.jpg', name: 'Oh-No Gorge', difficulty: 'Hard', blurb: 'Bridges? Ha. Pray.' },
    { id: 'level03', file: 'levels/level03.json', thumb: 'levels/thumbs/level03.jpg', name: 'Cliff Says No', difficulty: 'Hard', blurb: 'Bring a spare spine' },
    { id: 'level05', file: 'levels/level05.json', thumb: 'levels/thumbs/level05.jpg', name: 'Rut Roulette', difficulty: 'Hard', blurb: 'Pick a rut. Pray.' },
  ],
  vehicles: [
    { id: 'crawler01', file: 'vehicles/crawler01.json', name: 'Grandpa\'s Goat', chips: ['1.4 t', '42:1 low'], trait: 'Tiny, stubborn, wins', stats: { power: 2, speed: 2, grip: 5, weight: 2 } },
    { id: 'crawler02', file: 'vehicles/crawler02.json', name: 'Mud Hippo', chips: ['2.3 t', 'mud tyres'], trait: 'Fat tyres, no hurry', stats: { power: 5, speed: 1, grip: 4, weight: 5 } },
    { id: 'crawler03', file: 'vehicles/crawler03.json', name: 'Cage Frog', chips: ['0.9 t', 'long travel'], trait: 'Light. Bouncy. Rude.', stats: { power: 3, speed: 4, grip: 4, weight: 1 } },
    { id: 'crawler04', file: 'vehicles/crawler04.json', name: 'Redline Rhino', chips: ['1.35 t', 'V8 torque'], trait: 'Loud. Needs hugs.', stats: { power: 4, speed: 3, grip: 3, weight: 2 } },
    { id: 'crawler05', file: 'vehicles/crawler05.json', name: 'Lost Italian', chips: ['1.5 t', 'V10 H-range'], trait: 'Wrong car. Vibes.', stats: { power: 4, speed: 5, grip: 2, weight: 3 } },
  ],
  vehicleSlots: 5,
};

/** content.json (may be null / partial) + fallback -> manifest: content.json order + fields win, fallback fills missing entries / fields. */
export function mergeManifest(primary) {
  const p = primary && typeof primary === 'object' ? primary : {}, f = FALLBACK_MANIFEST;
  const list = (a, b) => {
    const out = (Array.isArray(a) ? a : []).filter(x => x && x.id).map(x => ({ ...(b.find(y => y.id === x.id) || {}), ...x }));
    for (const y of b) if (!out.some(x => x.id === y.id)) out.push({ ...y });
    return out;
  };
  return { ...f, ...p, levels: list(p.levels, f.levels), vehicles: list(p.vehicles, f.vehicles) };
}

/** Playtest / debug build switch: true = the dev levels below are in the level list and the HUD DEBUG option starts on.
 *  Set false for a release build (the dev levels still load by `?level=<id>`). */
export const DEV_BUILD = true;
/** Dev levels (not in content.json; shipped in levels/): appended to the level list in debug builds only (withDevLevels). */
export const DEV_LEVELS = [
  { id: 'dev_rocks', file: 'levels/dev_rocks.json', name: 'DEV Rocks', difficulty: 'Dev', blurb: 'Boulders + relief', dev: true },
  { id: 'dev_prep', file: 'levels/dev_prep.json', name: 'DEV Prep', difficulty: 'Dev', blurb: 'Locks, ford, rough', dev: true },
];
/** Manifest + the dev levels (debug builds; `dev` = DEV_BUILD by default). The input is not changed. */
export function withDevLevels(manifest, dev = DEV_BUILD) {
  if (!dev) return manifest;
  return { ...manifest, levels: [...manifest.levels, ...DEV_LEVELS.filter(d => !manifest.levels.some(l => l.id === d.id)).map(d => ({ ...d }))] };
}
