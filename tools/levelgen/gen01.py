#!/usr/bin/env python3
"""Build levels/level01.json (Timber Gulch redesign, spec-01) from section functions.
   Usage: python3 tools/levelgen/gen01.py levels/level01.json [hill=34 hillRise=4 chute=26 chuteRise=3 step=0.566 pitch=3.3]
   Data-only annotations (engine ignores them): obstacles[].hazards, level routes (risky shortcuts), rescue (anchors / safe flats)."""
import json, math, sys

K = dict(hill=34.0, hillRise=4.0, chute=26.0, chuteRise=3.0, step=0.566, pitch=3.3)
for a in sys.argv[2:]:
    k, v = a.split('='); K[k] = float(v)

R = lambda v: round(v, 3)
runs = []          # [surface, [[x, y], ...]]
cur = [0.0, 0.0]

def emit(surface, pts):
    """append points (absolute) continuing the current run or starting a new one (chained)."""
    global cur
    if runs and runs[-1][0] == surface:
        runs[-1][1].extend(pts)
    else:
        runs.append([surface, [list(cur)] + pts])
    cur = list(pts[-1])

def roll_section(surface, x1, grade=0.0, amp=1.0, dx=0.5, seed=0.0):
    """rolling ground from cur to x1 at a base grade, with a 0.06-0.14 m roll tapered to 0 at both ends."""
    x0, y0 = cur; n = max(1, round((x1 - x0) / dx)); pts = []
    L = x1 - x0
    for i in range(1, n + 1):
        x = x0 + L * i / n; u = (x - x0)
        taper = min(1.0, u / 1.0, (L - u) / 1.0) if L > 2 else 0
        taper = math.sin(math.pi / 2 * max(0, taper)) ** 2
        r = amp * (0.07 * math.sin(2 * math.pi * (x + seed) / 5.3) + 0.045 * math.sin(2 * math.pi * (x + seed) / 3.1 + 1.3))
        pts.append([R(x), R(y0 + grade * u + taper * r)])
    emit(surface, pts)

def slope(surface, deg, rise, trans=1.5, dx=0.25):
    """smooth climb (rise > 0) or descent (rise < 0) at `deg` with eased trans-m foot and crest."""
    x0, y0 = cur; g = math.tan(math.radians(deg)) * (1 if rise > 0 else -1)
    tr = 0.5 * trans * g * 2                 # rise in both transitions
    run = (rise - tr) / g
    if run < 0: raise SystemExit('slope too short')
    L = 2 * trans + run; n = max(2, round(L / dx)); pts = []
    def y_at(u):
        if u < trans: return g * u * u / (2 * trans)
        if u < trans + run: return g * trans / 2 + g * (u - trans)
        v = L - u; return rise - g * v * v / (2 * trans)
    for i in range(1, n + 1):
        u = L * i / n; pts.append([R(x0 + u), R(y0 + y_at(u))])
    emit(surface, pts)

def straight(surface, dx, dy):
    emit(surface, [[R(cur[0] + dx), R(cur[1] + dy)]])

def doorstep(n=3, last57=True):
    """L05 x 91-104 chamfered stair: tread, 0.3 m chamfer, 45° face, small top chamfer; the last face 57° (mash gate)."""
    faces = []
    tread = K['pitch'] - (0.3 + 0.575 + 0.125)
    for k in range(n):
        straight('rock', tread * 0.65, 0.026)
        straight('rock', tread * 0.35, 0.02)
        straight('rock', 0.3, 0.039)
        steep = last57 and k == n - 1
        faces.append(R(cur[0] + (0.175 if steep else 0.29)))
        straight('rock', 0.35 if steep else 0.575, K['step'])
        straight('rock', 0.35 if steep else 0.125, 0.046)
    return faces

def ground_y(x):
    for _, p in runs:
        for a, b in zip(p, p[1:]):
            if a[0] <= x <= b[0] and b[0] > a[0]:
                return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])
    raise ValueError(x)

# ---- pad + stage 1 (6.5-53): rolling dirt, logs, sunken far puddle, half trunks, partial boulder far -----------------
runs.append(['dirt', [[-14, 6], [-10, 0]] + [[x, 0] for x in range(-8, 7, 2)]]); cur = [6, 0]
roll_section('dirt', 53, grade=0.028, seed=0.4)
# ---- stage 2 (53-82): 34° dirt hill, 4 m rise ------------------------------------------------------------------------
roll_section('dirt', 56, grade=0.02, amp=0.5, seed=1.1)
hill_foot = cur[0]
slope('dirt', K['hill'], K['hillRise'])
hill_crest = cur[0]
roll_section('dirt', 83, grade=0.012, seed=2.0)
# ---- stage 3 (82-110): the Doorstep mash gate, rock garden bench ------------------------------------------------------
straight('rock', 0.5, 0.02)
faces = doorstep()
roll_section('rock', 99, grade=0.02, amp=0.8, seed=0.7)
roll_section('dirt', 112, grade=0.012, seed=3.3)
# ---- stage 4 (110-203): 9° dirt descent, 12 m ford, 12° climb-out, Old Mill Bridge, log garden -----------------------
slope('dirt', 9, -2.4, trans=2.0)
desc_end = cur[0]
roll_section('dirt', 129, grade=-0.03, amp=0.6, seed=0.2)
ford0 = cur[0]; x0, y0 = cur
emit('ford', [[R(x0 + u), R(y0 - 0.28 * math.sin(math.pi * u / 12) + 0.04 * math.sin(2 * math.pi * u / 2.7) * math.sin(math.pi * u / 12))]
              for u in [i * 0.5 for i in range(1, 25)]])
ford1 = cur[0]
roll_section('dirt', ford1 + 1.0, grade=0.03, amp=0.0)
slope('dirt', 12, 1.3, trans=1.5)
roll_section('dirt', 150.5, grade=0.02, seed=1.7)
BR0, BR1 = 150.5, 165.1
yb = cur[1]
depth = 3.0                                                       # gorge: 45° dirt banks (2WD can't climb them), mud river bed (no run-up)
emit('dirt', [[R(BR0 + depth + 0.01), R(yb - depth)]])
emit('mud', [[R(BR1 - depth - 0.01), R(yb - depth)]])
emit('dirt', [[BR1, R(yb)]])
roll_section('dirt', 203, grade=0.045, seed=0.9)
# ---- stage 5 (203-254.5): sunken far puddle, 26° gravel chute, run-out ------------------------------------------------
roll_section('dirt', 210, grade=0.01, amp=0.6, seed=2.6)
chute_foot = cur[0]
slope('gravel', K['chute'], K['chuteRise'])
chute_crest = cur[0]
roll_section('gravel', chute_crest + 3, grade=0.01, amp=0.5, seed=1.5)
roll_section('dirt', 254.5, grade=0.045, seed=0.3)
roll_section('dirt', 275, grade=0.03, seed=0.8)

for r in runs:     # drop zero-length duplicates
    p = r[1]; q = [p[0]]
    for a in p[1:]:
        if a[0] - q[-1][0] > 1e-3: q.append(a)
        else: q[-1] = a
    r[1] = q
# chain: first point of each run = last of the previous
for i in range(1, len(runs)): runs[i][1][0] = list(runs[i - 1][1][-1])

def log(x, r, **kw):
    d = dict(x=x, r=r); d.update(kw); d['y'] = R(ground_y(x) + r * (0.92 if kw.get('surface') == 'rock' and r > 0.5 else 1.0)); return d
ROCK = dict(surface='rock', density=2600)
BOULDER = dict(ROCK, length=1.6, embed=0.1)
NEAR, FAR = dict(z0=0.75, z1=2.5), dict(z0=-2.5, z1=-0.75)
logs = [
    log(15, 0.2, embed=0.4), log(23.5, 0.22, embed=0.4),                       # drive-over logs
    log(31, 0.27, embed=0.35, z0=-2.6, z1=0.15), log(37, 0.27, embed=0.35, z0=-0.15, z1=2.6),   # half trunks far, near
    log(46, 0.84, **BOULDER, **FAR),                                           # partial boulder far
    log(hill_crest + 4.5, 0.84, **BOULDER, **NEAR, formation=True),             # gatepost formation (block far, boulder near)
    log(hill_crest + 13.5, 0.8, **BOULDER, **NEAR),                             # partial boulder near
] + [log(x, r, **ROCK, length=0.8, embed=0.45) for x, r in [(faces[-1] + 3.2, 0.22), (faces[-1] + 4.6, 0.24), (faces[-1] + 6.1, 0.2), (faces[-1] + 7.4, 0.23)]] + [
    log(ford0 + 4.3, 0.22, **ROCK, length=0.8, embed=0.45), log(ford0 + 8.1, 0.24, **ROCK, length=0.8, embed=0.45),   # ford stones
    log(172, 0.27, embed=0.35, z0=-0.15, z1=2.6), log(179.5, 0.25, embed=0.35, z0=-2.6, z1=0.15), log(186.5, 0.27, embed=0.35, z0=-2.6, z1=0.15),
    log(195, 0.84, **BOULDER, **NEAR),                                         # log garden boulder near
    log(chute_crest + 9, 0.84, **BOULDER, **FAR, formation=True),               # run-out formation: boulder far, block near
    log(chute_crest + 22, 0.8, **BOULDER, **NEAR),
    log(248, 0.6, **ROCK, length=1.2, embed=0.15, z0=1.95, z1=2.6),           # lookout rock at the trail edge
]
fc = hill_crest + 4.5; rc = chute_crest + 9
zones = [
    dict(x0=24.5, x1=30.0, surface='mud', side='L', dy=-0.15),                  # sunken puddle (far half)
    dict(x0=9.0, x1=12.5, surface='gravel', side='R'),
    dict(x0=R(fc - 1.7), x1=R(fc + 1.7), surface='rock', z0=-2.6, z1=0.75, dy=0.38, climb=True),
    dict(x0=R(faces[-1] + 2.5), x1=R(faces[-1] + 5.0), surface='gravel', side='R'),
    dict(x0=R(chute_foot - 6.5), x1=R(chute_foot - 1.0), surface='mud', side='L', dy=-0.15),   # puddle at the chute foot
    dict(x0=R(rc - 1.7), x1=R(rc + 1.7), surface='rock', z0=-0.75, z1=2.6, dy=0.38, climb=True),
]
def gy(x): return R(ground_y(x))
anchors = [dict(x=R(hill_crest + 1.5), y=R(gy(hill_crest + 1.5) + 1.0), name='hill-crest pine'),
           dict(x=R(chute_crest + 1.5), y=R(gy(chute_crest + 1.5) + 1.0), name='chute-top stump')]
H = lambda *h: list(h)
obstacles = [
    dict(x=31, kind='trunk', tag='line-choice', hazards=H('hard-landing')),
    dict(x=46, kind='boulder', tag='line-choice', hazards=H('rock-hit')),
    dict(x=R(hill_foot + 3), kind='climb', tag='4wd-gate', deg=K['hill'], surface='dirt', hazards=H('overheat-climb', 'rollover-risk'), anchor=anchors[0]['x']),
    dict(x=faces[-1], kind='riser', tag='mash-gate', hazards=H('rock-hit', 'hard-landing')),
    dict(x=R(desc_end - 6), kind='descent', tag='engine-braking', deg=9, hazards=H('hard-landing')),
    dict(x=R(ford0 + 6), kind='ford', tag='water', hazards=H('water-depth', 'rock-hit')),
    dict(x=BR0, kind='bridge', tag='go-steady', hazards=H('hard-landing', 'rollover-risk')),
    dict(x=180, kind='off-camber', tag='unassisted', hazards=H('rollover-risk')),
    dict(x=195, kind='boulder', tag='line-choice', hazards=H('rock-hit')),
    dict(x=R(chute_foot + 3), kind='climb', tag='4wd-gate', deg=K['chute'], surface='gravel', hazards=H('overheat-climb', 'rollover-risk'), anchor=anchors[1]['x']),
]
routes = [   # risky shortcuts (design notes, not read by the engine)
    dict(x0=R(hill_foot - 4), x1=R(hill_crest), kind='shortcut', risk='high', note='charge the 34° hill in 2WD H: a fast run-up can carry it but lands hard on the crest (shocks); a 2WD crawl stops on the face: winch from the crest pine'),
    dict(x0=R(faces[0] - 2), x1=R(faces[-1] + 1), kind='shortcut', risk='high', note='mash the Doorstep in H: bounces off the 57° face, bends shocks'),
    dict(x0=110, x1=R(ford1), kind='shortcut', risk='medium', note='coast the 9° descent in H into the ford: stones hit at 20+ km/h'),
    dict(x0=BR0, x1=BR1, kind='shortcut', risk='high', note='rush the bridge > 32 km/h: it collapses, level failed'),
    dict(x0=46, x1=48, kind='shortcut', risk='medium', note='squeeze the boulder on the rim side: lip at 2.65, tip-over past the rim'),
]
rescue = [   # where a stuck truck gets out (anchors = winch points; flats = safe RESET / restart spots)
    dict(x=anchors[0]['x'], kind='anchor', note='winch up the 4WD hill'),
    dict(x=R(faces[-1] + 2), kind='safe-flat', note='Doorstep bench: recover lands here'),
    dict(x=R(ford1 + 0.5), kind='safe-flat', note='ford exit'),
    dict(x=R(BR1 + 2), kind='safe-flat', note='bridge far bank'),
    dict(x=anchors[1]['x'], kind='anchor', note='winch up the gravel chute'),
]
level = {
    'name': 'Level 01 — Timber Gulch (Tutorial)', 'gravity': [0, -9.81], 'bottom': -6.01,
    'spawn': {'x': 2, 'y': 0, 'angle': 0}, 'winchOk': True, 'finish': {'x': 254.5},
    'laneOffset': [[168, 0], [173, 0.12], [187, 0.12], [192, 0]],
    'surfaces': {'gravel': {'mu': 0.72, 'rr': 0.045, 'color': '#8f846f'}, 'ford': {'mu': 0.55, 'rr': 0.07, 'color': '#4c6a6c'}},
    'glow': ['key'],
    'stages': [
        {'x': 6.5, 'name': 'STAGE 1', 'glow': ['wheel']},
        {'x': 53, 'name': 'STAGE 2', 'glow': ['fourWD']},
        {'x': 82, 'name': 'STAGE 3', 'glow': ['shifter']},
        {'x': 110, 'name': 'STAGE 4', 'glow': ['shifter']},
        {'x': 203, 'name': 'STAGE 5', 'glow': ['fourWD', 'shifter', 'lockF', 'lockR', 'winch']},
    ],
    'ground': [{'surface': s, 'points': p} for s, p in runs], 'polygons': [], 'zones': zones, 'logs': logs,
    'bridges': [{'from': [BR0, R(yb)], 'to': [BR1, R(yb)], 'thickness': 0.14, 'plankMass': 150, 'surface': 'wood'}],
    'obstacles': obstacles, 'routes': routes, 'rescue': rescue, 'anchors': anchors, 'par': 245,
    'scenery': {'pal': 'forest', 'pine': 0.45, 'bush': 0.3, 'fern': 0.15, 'gap0': 0.7, 'gapR': 1.8, 'bright': 0.35},
}
json.dump(level, open(sys.argv[1], 'w'), separators=(',', ':'))
print('hill', R(hill_foot), R(hill_crest), 'faces', faces, 'desc_end', R(desc_end), 'ford', R(ford0), R(ford1), 'bridge y', R(yb),
      'chute', R(chute_foot), R(chute_crest), 'finish y', gy(254.5))
