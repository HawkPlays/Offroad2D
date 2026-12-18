// engine/tuning.js — the ONE tuning object for the drivetrain / gearing / traction spec (Part 1) + sim timing + render scale.
// Pure data (no DOM, no planck): physics.js, vehicle.js, renderer-gl.js, audio.js, hud.js and index.html read it.
// SI units everywhere (m, kg, s, N, rad); km/h only in the human-facing gear table (converted by kmh()).
// Every number here is a starting value to tune (spec: "Off-Road Drivetrain and Suspension Spec", part 1).
export const kmh = v => v / 3.6;

export const TUNING = {
  // -- simulation timing: fixed base step + accumulator, independent of display refresh (60 / 90 / 120 Hz) ----------------
  sim: {
    hz: 120,            // base fixed step (vehicle logic, lanes, winch, logs, ruts, bridges, events)
    substeps: 2,        // planck world solve (tyre contacts + suspension joints + driveline) runs 2 × per base step = 240 Hz
    maxFrameDt: 0.05,   // s: a frame's dt is clamped to this (tab hidden / hitch: the sim slows instead of exploding)
  },

  // -- render scale ----------------------------------------------------------------------------------------------------
  render: {
    PX_PER_M: 40,       // CSS px per metre at zoom 1.0 on the reference view height below (drawing is the only px conversion)
    refViewPx: 332,     // reference CSS view height: 332 / 40 = 8.3 m visible (scaled with the screen so every phone frames alike)
    zoomMin: 0.75,      // camera zoom at zoomAtKmh (1.0 at a standstill): zooms out smoothly with speed to see ahead
    zoomAtKmh: 55,
    zoomTau: 0.6,       // s: zoom follows the (low-passed) speed — no pumping on bumps
    // WebGL prototype (renderer-gl.js, ?r=gl): perspective side camera whose truck plane maps exactly like the 2D view (off-axis
    // frustum); eye raised elev m above the view centre (lens shift) so the trail top reads; fov deg vertical
    gl: { fx: 600, dust: 0.42, smoke: 0.75, lampI: 6, lampNightI: 26, lampDist: 32, lampAngle: 0.5,
      // winch cable (renderer-gl _cable, code-built): galvanised grey, grime, rust flecks; strands per lay, lay length m, normal
      // bump + scale, metal / rough; hook (radius m, colour), ring radius m (the bowl sits on its rim), faded red tag w x h m, tied tagAt m up the cable
      cable: { color: '#7d8082', grime: '#3f3b34', rust: '#6b3e26', strands: 6, lay: 0.11, bump: 2.2, nrm: 1.2, metal: 0.55, rough: 0.5,
        hook: '#4a4c4e', hookR: 0.03, ringR: 0.075, tag: [0.045, 0.065], tagCol: '#7c5046', tagAt: 0.05 },
      zStep: 0.2, chunk: 64, rutDt: 0.12, rutChunks: 1,   // rut re-shape: every rutDt s, only the dug base columns, ≤ rutChunks chunks per frame (nearest first, the rest the next frames)
      // art (assets/gl, tools/process-assets.mjs; look: renderer-gl.md): texture tile (m, world metres) per class (gravel stones
      // 1-3 cm, clay cracks ~15 cm, next to the 0.46 m tyre radius); anisotropy cap; class blend zone (m into each run at a
      // surface change); normal strength; roughness scale per surface-name part (wet / slick shine); trail-top berm shade; front
      // face: face shade (x the top), dark lip strip (shade, depth m), fade to faceDark by faceFade m; boulder radial jitter
      // (fraction of r), underside seated this far into the drawn ground; contact-shadow blob opacity (rock / truck); sun shadow map (px, half span m, bias, normal bias)
      texM: { dirt: 2.0, gravel: 1.6, mud: 2.4, rock: 3.0, clay: 2.4, grassdirt: 2.0, boulder: 1.6, log1: 1.2, log2: 1.2, plank_h: 2.0, plank_v: 1.25 },
      aniso: 8, blendM: 1.2, nrm: 1.0,
      // normal strength per class (x nrm): the processed maps differ in mean tilt (boulder 0.12, log1 0.11, planks 0.06 vs mud
      // 0.28): weak ones are lifted toward ~0.2 so no surface reads flat
      nrmK: { dirt: 1.4, rock: 1.2, boulder: 1.7, log1: 1.8, log2: 1.0, plank_h: 2.6, plank_v: 2.6, gravel: 1.0, mud: 0.9, clay: 0.9, grassdirt: 1.0 },
      // bridge deck boards (gl-detail boardsGeometry): board width / open seam / top chamfer (m), variants cycled per plank, normal
      // map x nrm x nrmK x this, art board seams per pack (texture units: board k = off + k / n .. off + (k + 1) / n across the boards)
      // rock strips (full-width rock logs): base lift over the rock tint, per-stone tone ± / warm-cool hue, contact AO (shade at the
      // drawn ground, fades within aoH m + 0.2 r), contact-shadow blob opacity + half width (x r)
      strip: { lift: 1.12, tone: 0.14, hue: 0.12, ao: 0.42, aoH: 0.12, blob: 0.5, blobW: 1.5 },
      // step 6c relief patch meshes (renderer-gl _reliefMeshes): ground-level vertices sunk `sink` m, near-rim skirt depth, contact AO
      // (ledges / roots; rocks use strip.ao) within aoH m + 0.2 x the patch height, ledge tone over the rock tint, root colour
      relief: { sink: 0.004, skirt: 0.25, ao: 0.6, aoH: 0.05, ledgeLift: 1.06, rootCol: '#5a4532', rootSoil: [0.35, 0.5, 0.35], rootLift: 0.95, rootBark: 0.85 },   // roots: soil share = base + fbm x [1] + low-flank x [2] (0..1); bark / soil multipliers (x the textures, like logs / ground)
      // level water (gl-scene waterMaterial): muddy brown, never blue / grey: shallow / deep albedo (darker with depth), full deep at
      // deepD m, shore foam band (m), alpha shallow (see-through: a submerged tyre shows) / deep, shallows fade to clear by fadeD m, far earth bank crest over the water (m),
      // wet ground band above the waterline (height m, alpha), near face: full dark by faceD m, alpha at its top / deep, fine ripples = normal map
      // tile (m) + strength, big slow swell wavelength (m) + slope, roughness (direct sun sheen), env = sky reflection strength (manual Fresnel, virtual 35° view); ford sheet depth (m) over ford ground runs;
      // ford ground tint (overrides a level's teal ford colour in GL); wet rig parts dry over `dry` s
      // trail-edge props (gl-props.js, renderer-gl-props.md): section length (m); drawn edge offset past the physics rim (m, ragged,
      // never inside it); crumble ribbon column step (m) + ragged bottom depth (m) + overhang (m); shades (top / crumbled rim / under
      // the tip / crumble face / fresh spill); rates per metre (x density); density per texture class (grass, roots, debris, twigs)
      // and for stones; LOW share; grass on the near face share; wind per atmosphere (sway, x 0.16 m at a tip); tints / tones
      props: { section: 24, edgeMin: 0.0, edgeMax: 0.035,
        // drawn edge line (EdgeLine): tyreZ = the widest rig's outer tyre edge from its centre (test: >= every truck), inward <=
        // gap - inKeep, outward <= out, notch depth, no-inward pad (clear) + fade (m) round things at the edge
        line: { tyreZ: 1.30, inKeep: 0.15, out: 0.25, clear: 0.8, fade: 1.2, notch: 0.035 }, crumbleDx: 0.06, crumbleD: 0.12, crumbleJag: 0.03, overhang: 0.025,
        shTop: 0.9, shRim: 1.15, shUnder: 0.25, shFace: 1.6, shSpill: 0.9, bite: 0.05, rockK: 0.5,
        rate: { spill: 0.55, stoneLip: 0.75, stoneFace: 0.5, grass: 0.45, rootHang: 0.42, rootSide: 0.18, twigFace: 0.2, twigTop: 0.12, debris: 0.44, stump: 1 / 50 },
        // stoneLip / stoneFace = groups per m (n stones each: radius r (skewed small), smallShare of them small); grass = clumps per
        // m per side, in clusters of grassN with gaps between, bankShare of them as far-bank tufts bankZ m behind the rim (0: past the far
        // rim is the drop + haze: they floated); rootW = root card width (m)
        stoneGroup: { n: [3, 6], r: [0.025, 0.075], skew: 1.4, small: [0.01, 0.022], smallShare: 0.3 }, grassN: [2, 4], grassS: [0.6, 1.4], grassLean: 0.35, bankShare: 0, bankZ: [0.3, 1.5], rootW: [0.35, 0.7], debrisRim: 0.35, shHi: 1.3,
        dens: { dirt: 1, grassdirt: 1.25, mud: 0.55, clay: 0.6, gravel: 0.55, rock: 0.2 }, stoneDens: { dirt: 0.8, grassdirt: 0.7, mud: 0.35, clay: 0.5, gravel: 1.6, rock: 1.8 },
        lowShare: 0.4, grassFace: 0, grassCrop: 0.16, grassW: 0.72, tiltMax: 0.6, hideM: 0.02, wind: { day: 1, dusk: 0.7, overcast: 1.5, night: 0.45 },
        rootTints: [[1.22, 1.18, 1.12], [1.1, 1.04, 0.98], [1.0, 0.97, 0.92], [1.18, 1.1, 1.0]],
        // debris / lying-twig decals: saturation, contrast toward mid (art colour), alpha, surface tint share (was 0.3: reddish)
        decal: { sat: 0.65, con: 0.65, mid: [0.2, 0.14, 0.09], alpha: 0.85, tint: 0.1 },
        stoneCol: { rock: [0.62, 0.62, 0.62], gravel: [0.7, 0.69, 0.66], dirt: [0.62, 0.55, 0.46], grassdirt: [0.6, 0.54, 0.45], mud: [0.45, 0.38, 0.3], clay: [0.62, 0.5, 0.4] },
        clodCol: [0.62, 0.48, 0.36],
        // bushes (keyed photo cards, sway; gl-props _bushes): clusters per m on the far / near side (n bushes each, step m apart), scale,
        // far: z past the drawn rim + base sunk (x height) under the rim top; near (foreground): z past the rim, low kinds only, height
        // <= nearMax and under the rig line (near lane tyre bottoms on screen - rigPad); clear = m off logs, bridges, signs, water;
        // tint jitter, shade (x colour: the photo art read bright in the sun); stiffness (sway x height: grass ~1, woody less); mix per scenery palette (ferns: forest only), dryK x on rock /
        // gravel / clay ground, rockDens = share kept on rock
        bush: { rate: 0.45, nearRate: 0.14, n: [2, 4], step: [0.35, 1.2], s: [0.8, 1.25], farZ: [0.08, 0.4], sink: [0.06, 0.14],
          nearZ: [0.03, 0.12], nearMax: 0.6, rigPad: 0.08, clear: 0.6, tint: 0.07, shade: 0.86, rockDens: 0.55,
          low: ['bushKnee', 'fern', 'tussock', 'scrub'],
          stiff: { bushWaist: 0.35, bushKnee: 0.45, bushLarge: 0.22, scrub: 0.3, deadBush: 0.12, fern: 0.75, tussock: 0.9 },
          mix: { forest: { bushWaist: 3, bushKnee: 3, bushLarge: 1.6, tussock: 2, fern: 2.5, scrub: 0.5, deadBush: 0.3 },
            alpine: { bushWaist: 2, bushKnee: 2, bushLarge: 0.8, tussock: 3, scrub: 1.5, deadBush: 1 },
            dry: { bushWaist: 0.6, bushKnee: 1, bushLarge: 0.3, tussock: 2, scrub: 3, deadBush: 2 },
            canyon: { bushWaist: 0.4, bushKnee: 0.8, bushLarge: 0.2, tussock: 1.5, scrub: 3, deadBush: 2.5 } },
          dryK: { bushWaist: 0.4, bushKnee: 0.5, bushLarge: 0.3, fern: 0.2, scrub: 2.5, deadBush: 2.5 } },
        // objects (static cards, every tier): one per 1 / rate m slot (far side; tries random spots per slot), mix, z past the drawn rim, flat-ground limit (m bump over the card
        // width), clear m off logs / bridges / signs / water, sink x height (branches 0.4 of it)
        obj: { rate: 1 / 45, tries: 10, mix: { branch: 2, cairn: 1, drum: 1, tyre: 1 }, z: [0.15, 0.45], flat: 0.12, clear: 2.0, sink: 0.08 },   // the marker post is the stage / checkpoint post (marker below), never a random prop
        // stage / checkpoint marker post (renderer-gl _marker: the props-atlas 'post' photo, re-graded in code: darker x dark,
        // desat share toward the weathered grey-brown tint, like the stumps / logs); height m (stage / checkpoint), sink m; stage
        // number painted on (cream, worn: wear share of specks gone) at numY (share of the height from the top), size share of the width
        marker: { stageH: 1.5, cpH: 1.15, sink: 0.08, dark: 0.72, desat: 0.55, tint: '#76695a', paint: '#ddd3bd', numY: 0.27, numS: 0.72, wear: 0.1, scale: 4 } },
      // gl-dress.js ports of the canvas-only dressing (renderer-gl-dress.md), weathered (no toy colours): pump, paint marks; lv = level props:
      // far z past the drawn far rim, near z past the near rim, sink x height, rock radius x; reflect = showroom glass (alpha, RT scale, fade, dark, H m)
      dress: { pump: { body: '#4f3d36', cap: '#7c776d', nozzle: '#5a4c34', off: '#1a1f1c', on: '#2c6e44', glow: '#3f9a5e', glowA: 0.1 }, pad: { w: 1.8, end: 1.0, d: 1.1 }, mark: { lift: 0.008, red: '#8c3a2e', white: '#bdb6a6' },
        lv: { farZ: 0.3, nearZ: 0.08, sink: 0.08, stumpSink: 0.3, rockR: 0.6 },
        reflect: { a: 0.3, res: 0.5, fade: 0.85, dark: 0.6, H: 3.2 } },
      water: { shallow: '#6e5a3a', deep: '#2c2216', foam: '#8a7a5c', deepD: 0.6, fadeD: 0.12, foamD: 0.07, shallowA: 0.5, deepA: 0.93, bank: 0.06, wetH: 0.12, wetA: 0.38, faceD: 0.35, faceTopA: 0.45, faceA: 0.94, nTile: 2.4, nStr: 0.06, swellL: 2.6, swellA: 0.16, rough: 0.55, env: 1.0, ford: 0.05, fordLook: 0.35, fordFade: 1.0, fordWet: 0.6, fordCol: '#5e4b32', dry: 25, splash: '#5e4c34',
        // gorge rivers (river pack): tile m of the primary / detail layers, flow m/s across the trail, sideways drift, normal strength,
        // detail share, crest / trough shade (+-), foam on the crests (height foam0..foam1, alpha), sky reflection, foam + body (murky
        // water) lit by the sky; h0..h1 = the height map's value range (normalized)
        river: { pack: true, shallow: '#357f8c', deep: '#1a4650', foam: '#c4dcdc', tile1: 3.4, tile2: 1.6, flow: 0.35, drift: 0.01, str: 0.22, detail: 0.5, shade: 0.3, foam0: 0.8, foam1: 0.98, foamA: 0.5, sky: 0.05, foamSky: 0.2, body: 0.55, minD: 0.3, maxD: 0.45, h0: 0.05, h1: 0.76 } },
      deck: { board: 0.22, gap: 0.014, chamfer: 0.011, variants: 3, nrm: 1.4, seams: { plank_h: { off: 0.039, n: 13 }, plank_v: { off: 0, n: 10 } } },
      // displacement (assets/gl/*_disp.bin, gl-detail.js; once at build): amplitude (m) off the contact zone; the contact zone
      // (tyre / chassis) stays within gl-detail TOL (−7 % / +2 % of the physics radius); faceTop: no displacement this far (m)
      // below the rim (the edge lip is physics), full by faceFull; plank board gaps cut down ≤ groove m (deck top never rises)
      disp: { boulder: 0.07, log: 0.022, face: 0.16, faceTop: 0.22, faceFull: 0.7, lump: 0.05, groove: 0.012 },
      // tyres (gl-wheel.js, a real cross-section, not a drum): around segments, wall bulge past the physics half-width (m, widest at
      // mid-height), crown (flat-ish tread half-width, x half-width), crownDrop (crown convexity, x r), shoulderN (superellipse:
      // higher = squarer shoulder), splitDeg (face art / tread art seam where the surface normal is this far from the axle), lug
      // groove depth (fraction of r, ≤ the −7 % tolerance), tyreBead (bead sunk inside the physics half-width, x width), sideSeg
      // (sidewall rings), faceRelief (sidewall art grooves, x r), tyreAO (groove bottoms / bead crease darkening), rim dish sunk
      // inside the bead (m); contact darkening blob per tyre (day / night opacity);
      // night: light floor (x albedo: never pure black), fresnel rim light, headlight spill on the front tyres (x night share)
      wheelSeg: 192, bulge: 0.03, crown: 0.72, crownDrop: 0.025, shoulderN: 3, splitDeg: 60, tyreBead: 0.09, sideSeg: 24, faceRelief: 0.05,
      tyreAO: { lug: 0.5, face: 0.3, bead: 0.35 },
      // tyre dust film (albedo blends to col; real dusty rubber, grooves stay dark): groove bottoms (lug), sidewall art grooves (face),
      // whole wall, the lower wall by the bead, tread lug tops (top);
      // rimFrac: drawn rim bead radius (x r, at least the face art's hole; real wheels 0.5-0.56); tyreRib: rim protector rib (x r)
      tyreDust: { col: '#86786a', lug: 0, face: 0, wall: 0.07, bead: 0.1, top: 0.06 }, rimFrac: 0.52, tyreRib: 0.012,
      // rim design per look.rimFinish: 'holes' (n round holes at `at` x plate radius, radius r) | 'spoke' (n windows r0 .. r1, spoke half-width web)
      rimStyle: { steel: { kind: 'holes', n: 8, at: 0.66, r: 0.1 }, paint: { kind: 'holes', n: 10, at: 0.68, r: 0.085 }, matte: { kind: 'holes', n: 8, at: 0.66, r: 0.11 },
        gunmetal: { kind: 'holes', n: 12, at: 0.7, r: 0.075 }, bronze: { kind: 'spoke', n: 6, r0: 0.46, r1: 0.83, web: 0.09 }, alloy: { kind: 'spoke', n: 8, r0: 0.44, r1: 0.84, web: 0.07 } }, lugDepth: 0.05, rimInset: 0.075, blobTyre: 0.35, blobTyreNight: 0.7,
      tyreNight: { floor: 0.05, rim: '#6f86a8', rimI: 0.16, lamp: '#ffe9c0', lampI: 0.28 },
      // tyre rubber (tread + face): roughness, specular F0 x spec (0.04 x 0.5 = 0.02), grazing F90 (1 = a white sheen at
      // grazing angles: the moonlit tread read blue-white)
      tyreRubber: { rough: 0.9, spec: 0.5, f90: 0.35 },
      // rims (truck look.rimFinish, colour look.rim): metalness / roughness per finish; reflections from a small per-atmosphere
      // environment map built from its sky (renderer-gl _env: PMREM, rims only, the ground is not lit by it), x envI
      // spec (optional): specular F0 x spec (matte black: the sky's sheen greyed it)
      rimFinish: { paint: { metal: 0.15, rough: 0.36 }, steel: { metal: 0.9, rough: 0.52 }, matte: { metal: 0, rough: 0.9, spec: 0.35 }, gunmetal: { metal: 0.85, rough: 0.4 },
        bronze: { metal: 1, rough: 0.34 }, alloy: { metal: 1, rough: 0.26 } },
      rimMaxLum: 0.12,   // rim colour darkened (linear luminance cap, hue kept): steel / alloy read as dark steel, not flat light grey
      rimEnv: { day: 0.5, dusk: 0.6, overcast: 0.55, night: 1.4, showroom: 0.6 },
      // lamp fx (renderer-gl _lampFx): x lamp level (fx.js lampLevel: stall dim, crank dip) x atmo[atmosphere] (else its night).
      // Beam = fan quad in the body's x-y plane from each head lens, aim rad below the body x axis, len m, spread rad half-angle,
      // opacity [near, far]. Glows = camera-facing quads off m in front of the lens, depth-tested, x facing = smoothstep of (lens
      // normal . toward-camera) over face [from, to] (this view looks from behind-right: heads from ~25° right yaw, tails while
      // the tail face shows; never through the body): head halo / core [size m, opacity] (far lamp x far), dayCore = core floor
      // in daylight; tail glows x (tail[0] + tail[1] x brake), tailHalo / tailCore [size m, opacity]; tailLens = the tail lens
      // emissive (tailM) [base, x lamps on, x brake]; revLens = the Goat reverse lens (R, engine running) [day, + x night, rate /s]
      lampFx: { aim: -0.22, len: 10, spread: 0.24, beam: [0.32, 0.16], off: 0.03, face: [-0.3, 0.1], halo: [0.95, 0.55], core: [0.22, 1], far: 1, dayCore: 0.12,
        tail: [0.45, 0.55], tailHalo: [0.5, 0.35], tailCore: [0.14, 0.8], tailLens: [0.12, 0.5, 0.55], revLens: [0.45, 0.9, 14], atmo: { day: 0, overcast: 0.15, dusk: 0.75, night: 1 } },
      goatEnv: { body: 0.6, glass: 1.15, max: 0.6 },      // Goat body (gl-goat.js) env reflections: x min(rimEnv, max) per atmosphere (paint satin, glass glossy; no night boost)
      goatGlass: { dirt: 0.3 },                         // Goat window dirt level at the start (0 clean .. 1 heavy: a later procedural-dirt step raises it)
      // log variety: second-bark patch weight cap (mixed barks)
      barkMix: 0.75,
      logCap: 0.5,   // wood log end-cap shade (bark variant = the log's own `wood` key, level data)
      wet: { slick: 0.42, ford: 0.5, mud: 0.6, clay: 0.75 }, berm: 0.86,
      faceK: 0.64, lipK: 0.4, lipH: 0.07, faceFade: 4.5, faceDark: 0.3, faceSun: 0.8, boulderJit: 0.035, seatIn: 0.02, blobRock: 0.55, blobTruck: 0.62,
      shadow: { map: 1024, span: 9, bias: -0.0004, normalBias: 0.025 },
      reseat: { still: 8, perFrame: 2 },   // rock strip / boulder re-seat after a move: once still this many frames, at most perFrame per draw (renderer-gl _reseatOK)
      // graphics tiers (MENU -> GRAPHICS low / med / high; AUTO walks `auto.steps`): dpr = canvas scale cap (x CSS px, never above
      // the screen's), shadow = sun shadow map px (0 = no sun shadow: contact blobs only), env = rim env map (PMREM), stoch = hex
      // ground tiling + macro term, detail = ground / steep / boulder normal maps + the boulder detail layer (0: colour only, mid
      // roughness), wet = wet mud patches + puddles, river = gorge river pack, props = full trail-edge dressing + grass sway
      // (0: the lowShare core, still), dust = dust stirred by the truck's wake, mud = mud clump rate x, mudCap = no new clumps
      // while the dust pool holds this many particles (high = the pool size 600: unchanged). docs/renderer-gl.md "Graphics tiers".
      tiers: {
        low: { dpr: 1, shadow: 0, reflect: 0, env: 0, stoch: 0, detail: 0, wet: 0, river: 0, props: 0, dust: 0, mud: 0.4, mudCap: 90 },
        med: { dpr: 1.5, shadow: 1024, reflect: 1, env: 1, stoch: 1, detail: 1, wet: 1, river: 1, props: 1, dust: 1, mud: 0.65, mudCap: 180 },
        high: { dpr: 2, shadow: 1024, reflect: 1, env: 1, stoch: 1, detail: 1, wet: 1, river: 1, props: 1, dust: 1, mud: 1, mudCap: 600 },
      },
      warmBatch: 4, warmSliceMs: 24,                    // loading-screen warm-up: objects per first-draw step; ms of CPU chunks before yielding a frame
      settle: { frames: 12, gapMs: 50, maxMs: 6000 },    // loading screen stays until this many showroom frames in a row came within gapMs
      // AUTO (engine/gl-auto.js, docs/renderer-gl-perf.md): [tier, dpr] cheapest first; starts at the device's saved step, else its
      // benchmark pick, else `start`; windows of `win` frames (trim = worst intervals dropped), lag / smooth / worse = trimmed-mean
      // ratios to the draw interval. floor = lowest step shown at 60 fps (med@1: no blurry picture for frame rate); floorBad bad
      // windows there -> 30 fps with the full ladder. cpu60 = CPU ms per 60 fps frame over which lockAfter s of windows lock 30 fps;
      // cool / warm s, relax launches. bench (first launch only): `warm` frames at the top, then top-down `batches` x `frames` per
      // step down to the floor, pick = the first whose best ms per frame <= budget; top step > weak ms = 30 fps from the start
      auto: { steps: [['low', 0.75], ['low', 0.85], ['low', 1], ['med', 1], ['med', 1.25], ['med', 1.5]], start: 2, win: 30, trim: 2,
        lag: 1.06, smooth: 1.025, worse: 1.6, downAfter: 1, upAfter: 24, cool: 1, warm: 0.6, floor: 3, floorBad: 4,
        cpu60: 13, lockAfter: 5, relax: 3, minHz: 55, bench: { warm: 12, batches: 3, frames: 5, budget: 14, weak: 16, maxMs: 1800 } },
      // parallax layers far -> near: [parallax, top, height (fractions of the view height), haze at the top, haze at the foot,
      // foot darkening]; near bushes: small for their depth (a ~1.5 m bush 40+ m back), foot sinks into shade
      layers: [[0.03, 0.06, 0.40, 0.16, 0.5], [0.07, 0.17, 0.34, 0.1, 0.42], [0.14, 0.33, 0.16, 0.02, 0.12, 0.35]],
      // vertical parallax: a layer moves down the screen by (camera y − level mid height) x ppm x parallax x layerVy when the
      // camera climbs (far layers less); under the art's foot the layer continues as a hazy base (layerBase layer heights to
      // full haze, opaque): no bottom edge ever shows
      layerVy: 1.0, layerBase: 0.6 },
    pitchGain: 1.2,     // render only: body pitch relative to the axle line is drawn x this (physics angle unchanged)
    lockKickPx: 2,      // lock engage: camera kick (CSS px) ...
    lockKickS: 0.08,    // ... over this many seconds
    farTyre: { veil: 0.22 },   // far-lane tyres: dark translucent veil over the tyre (darker + softer than the near ones)
    propFadeA: 0.3,     // near props overlapping the truck fade to this alpha ...
    propFadeS: 0.2,     // ... in this many seconds (linear ramp; props a tyre touches stay opaque)
    treadBlurW: 15,     // rad/s: tread-blur band drawn over the lugs above this wheel speed (full at treadBlurW + treadBlurSpan)
    treadBlurSpan: 10,
    mudMax: 150,        // live mud particles (clumps / rooster tail) cap — inside the renderer's per-tier FX cap
    mudSinkRef: 0.12,   // m of drag sink at which the mud spray is at full depth (rate ×(0.7 … 1.0) with the sink)
    mudPerSlip: 8,      // mud spray spawn rate per tyre = mudPerSlip × slip speed (m/s) × mudDepth (surface dig) per second
  },

  // -- gearing: every gear = wheel-torque multiplier (× the truck's own H wheel torque) + a SURFACE-SPEED CAP -------------
  //   vCap     no driven wheel spins faster than vCap / r (per wheel: an unloaded open-diff wheel flares up to it, no further);
  //            Low gears: the SAME cap for every rig (L- 6.2 / L 10 / L+ 15 km/h) and the rpm map puts redline AT the cap:
  //            full gas on the flat reaches the rev limiter at the gear's top speed (Low pedal spans idle .. redline = vCap)
  //   ramp     s for the applied throttle to rise 0 -> 1 (release is instant)
  //   brakeG   flat engine braking (g of the whole truck's weight, at the wheels) used only when braked / winching / held
  //            uphill (static hold hand-over) / engine dead (x3). Running in gear, on the gas or idle-governing, every gear
  //            uses the rpm drag (TUNING.engDrag) instead.
  //   ratioOf  rpm mapping borrowed from another gear (R = L's ratio); low gears map redline to vCap (engine pitch per gear)
  //   revFuel  x the fuel rev term (burn ~ rpm^2) in that gear: Low ranges redline at their cap, so a crawl runs high revs;
  //            this keeps a careful crawl at ~15-45 % of a tank per level (tests 'content' fuel)
  //   staticG  in gear, off the gas, near standstill (driven tread < stiction.vStatic): the engine's static hold (g of the truck's
  //            weight at the wheels) on the driven wheels (their joint motors, shared). L- strongest; H (torque converter) weakest
  gears: {
    'L-': { torque: 5.0, vCapKmh: 6.2, ramp: 0.6,  brakeG: 0.25, staticG: 1.0, revFuel: 0.5 },
    L:    { torque: 3.0, vCapKmh: 10,  ramp: 0.4,  brakeG: 0.18, staticG: 0.8, revFuel: 0.5 },
    'L+': { torque: 1.8, vCapKmh: 15,  ramp: 0.25, brakeG: 0.10, staticG: 0.6, revFuel: 0.5 },
    H:    { torque: 1.0, vCapKmh: 55, ramp: 0.12, brakeG: 0.04, staticG: 0.55 },
    R:    { torque: 3.0, vCapKmh: 10, ramp: 0.4,  brakeG: 0.18, staticG: 0.8, ratioOf: 'L', revFuel: 0.5 },
    N:    { torque: 0,   vCapKmh: 0,  ramp: 0.12, brakeG: 0 },
  },
  // engDrag: real engine braking, ONE model for every gear (H, L+, L, L-, R): friction + pumping drag rising with rpm, at the
  // wheels through the gear's ratio. Numbers are at the `ref` gear (L-); any other gear x k = ratio(gear) / ratio(ref) (L 0.62,
  // L+ 0.41, H ~0.11-0.14 per rig): a taller gear spins the engine slower AND multiplies its drag less, so off the gas on the
  // same grade L- < L < L+ < H (H nearly free-wheels).
  //   dragG, dragP  drag = k x dragG x weight x r x x^dragP, x = (rpm - idle) / (redline - idle) (0 at or below idle, unclamped
  //            above redline: over-rev drags harder). g of the rig's own weight: every rig follows the same speed-vs-grade curve.
  //            L- settles ~2.5 / 4.5 / 6.2 km/h on 5 / 12 / 20 deg; steeper needs the brake.
  //   creepG   idle governor: off the gas (engine on, no brake, not winching) the engine fuels only below idle rpm and drives
  //            the shaft up to the idle speed with k x creepG (g): flat-ground idle creep (L- ~1, L ~1.5, L+ ~2.3 km/h; H none: the
  //            converter at idle passes no push, drag only). Stopped pointing uphill
  //            (drive direction) more than creepUpDeg it hands over to the gear's staticG hold. Gas on: plain throttle (no floor).
  engDrag: { ref: 'L-', dragG: 0.28, dragP: 1.23, creepG: 0.2, creepUpDeg: 3 },
  // flywheel carry (spinning tyres): in gear above the idle speed the engine turns with the shaft, engine.inertia x ratio² at the
  // wheels (Jeep L- ~8200 kg·m² vs 10 for its two tyres). A LOOSE driven tyre therefore cannot stop at once when the gas is eased
  // or lifted: the shaft falls at (drag x crank drag(rpm) + what the tyres scrub off / ratio) / (engine.inertia x ratio): the
  // revs wind down like the engine, slowest in L- (the tyres barely load the engine), quicker in taller gears, and the tyre
  // hooks up only once it is back at its peak slip. Hooked tyres, the brake (clutch out) and tread under the idle speed
  // (clutch slipping) are not carried.
  //   drag     x the engine's closed-throttle crank drag (engine.friction + compression x rpm share) while in gear
  flywheel: { drag: 1.5 },
  // stiction (near-zero-speed static holds): below vStatic (m/s of tread speed relative to the chassis) a braked wheel holds
  // with brake x brakeK x (tyre mu x load x r) on top of its dynamic brake torque (blended out by vStatic: braking distances
  // unchanged), so the tyre's grip -- not the brake -- is the limit; the gear's staticG holds the driven wheels the same way
  // hold: gas-off brake hold (every gear but N): `brake` = virtual brake pedal while held (stiction included); held after a key start
  // until the first gas, with the trail grade under `flatDeg` (+ `flatHyst` to re-enter), and with any tyre past the rim
  hold: { brake: 0.6, flatDeg: 4, flatHyst: 0.3, winchN: 2000 },   // winchN: rope tension (N) at which the holds are fully eased out (slack reel: holds stay)
  stiction: { vStatic: 0.15, brakeK: 2 },
  // H lug penalty: below lugKmh of driven tread speed (engine rpm in H; a truck stuck with its wheels spinning fast is not lugging) the H torque is × lugMul (ramps back to 1 over lugBlendKmh above it: no 2.5× torque step);
  // on a climb steeper than sputterDeg with > sputterGas throttle it also sputters (power × (1 − sputterCut) in ~0.1 s slots)
  lug: { lugKmh: 15, lugMul: 0.4, lugBlendKmh: 2, sputterDeg: 15, sputterGas: 0.5, sputterChance: 0.45, sputterCut: 0.35 },

  // -- shifting (H-gate slots and the legacy controls.range) ---------------------------------------------------------------
  //   L- / L / L+ swap any time, at any speed. H <-> any L: |v| <= hiLoKmh AND gas <= offGas. Into / out of R: |v| <= revKmh.
  //   A request outside its gate waits as pendingRange (gate pulses) at any speed and commits once the gate allows it
  //   (never refused: a refuse-above-1.5x rule was a regression, user 2026-12-01).
  shift: { hiLoKmh: 8, offGas: 0.05, revKmh: 3.5 },

  // -- 4WD (part-time: the centre locks with it — there is no separate centre-lock control) --------------------------------
  //   Off = rear-driven only, fronts free-roll. Toggle any time up to maxKmh, except while a wheel is airborne AND
  //   spinning > airSpin m/s off ground speed (engagement waits). Hard ground: rolling drag × (1 + drag); fuel × fuel;
  //   steering rack slew × rack and a firmer HUD steering feel (+steerLoad): 2WD steers lighter. Traction capacity
  //   (~+40 %) is not a multiplier: it comes from driving the front axle too (tests measure it).
  // refuel zones (level `refuel` [{x0, x1, rate}]): default rate = tank fraction per s; fills only below vStop m/s, engine off
  refuel: { rate: 0.08, vStop: 0.1 },
  phys: { presettle: 2 },   // s: level build lets logs / boulders / bridge planks settle + sink before the run (physics.js _presettle), clock reset after
  // run rules (engine/runrules.js): stars, field-repair kit, drivable floor, tow
  //   kitMax: RESET-tap uses per level run (survive respawns); heal: body / shock / axle-stress fraction healed per use
  //   fuelTargetK: fuel star = tank fractions BURNED <= level `fuelTarget` (default fuelTargetK x fuelRef)
  //   floor: respawn / tow 'drivable floor': body + shocks capped at `damage`, shafts / heat / dry cleared; fuel >= distance to the next
  //          refuel zone or finish x burn100 (design burn, tank fraction per 100 m of a stock tank = level-lint fuel.plan 9 %) / rig tank + reserve
  //   tow: fee = min(cap, perM x distance); currency comes later, 0 for now. holdMs = HUD hold time
  //   wreck: body damage from which RESET tap gives no help; failView: s of falling shown before LEVEL FAILED
  run: { kitMax: 2, heal: 0.6, wreck: 0.95, failView: 0.8, fuelTargetK: 0.3, finishBrake: 0.22,   // finishBrake: brake share after the line (runrules finishControls)
    floor: { damage: 0.3, burn100: 0.09, reserve: 0.1 },
    tow: { perM: 0, cap: 0, holdMs: 1200 } },
  fourWD: { maxKmh: 72, airSpin: 6, drag: 0.05, fuel: 1.12, rack: 0.85, steerLoad: 0.2 },

  // -- diff lockers (F, R). Open = equal split, torque limited by the weaker side (≈ 2·min C); locked = wL = wR (the grippy
  //   side takes it, ≈ C_near + C_far) — both solved inside the planck velocity solver (DrivelineJoint).
  //   F needs 4WD (undriven axle). Electronic-locker auto-out: above offKmh a requested lock disengages (HUD icon flashes)
  //   and re-engages below onKmh. Hard ground only (not mud / snow): yaw rate × yawF / yawR / yawAll (F+R+4WD) and
  //   rolling drag × (1 + scrub per engaged lock).
  locks: { offKmh: 20, onKmh: 18, yawF: 0.85, yawR: 0.90, yawAll: 0.70, scrub: 0.08 },

  // -- winch (physics Winch, vehicle.js _winchAngle): the motor's pull is x cos(rope angle off the heading, plan view: anchor
  //   at trail z 0 vs the bumper's z), so a side pull is slow, never a snap. Only shock loading (tension > breakTension, e.g.
  //   driving ahead of the line -> slack -> a jerk) snaps the rope. Anchors beyond the rig's maxLength never hook up.
  //   slackBoost  no-load line speed x reelSpeed (slack take-up); eases back to 1 over the last slackRef m of slack and as the
  //               tension reaches tensionRef x the motor's stall pull (no shock when the line goes taut)
  winchSlack: { slackBoost: 3, slackRef: 0.5, tensionRef: 0.1 },
  // -- winch rope path (trail.js ropeHull; physics pull + GL drawn rope share it): n samples on the straight mount -> anchor line
  //   (anchor row at z = -(rim + 0.05) + rowIn), r = rope radius (the path clears the ground / obstacle tops by 1.2 r)
  rope: { n: 32, r: 0.016, rowIn: 0.35, ring: 0.3 },   // ring: anchor ring centre, m in front of the post / trunk axis (rope end)

  // -- surfaces: soft = no 4WD / locker hard-ground penalties (mud, bog, clay, snow, sand, water) -------------------------
  softSurface: /mud|bog|clay|snow|sand|swamp|silt|water|river|ford/,

  // -- tyre set defaults (per rig: truck JSON `tuning.tyre`; runtime set = Vehicle.tyre, swappable / blendable: rig.js blendTyre) --
  //   mu         peak grip multiplier (x surface mu)          peakSlip   slip ratio of the grip peak
  //   spinFloor  grip left at full spin, share of the peak    relax      relaxation length (m of slip distance grip needs to follow)
  //   crr / crrSoft  rolling-resistance multiplier on hard / soft ground (x surface rr); wheel `inertia` comes from the rig
  //   airGain    extra peak grip of an aired-down tyre: x (1 + airGain x the surface's `air` share); 0 at road pressure
  //   roll       effective rolling radius / the physics radius (gearing: wheel torque / roll, gear speed caps x roll)
  //   dig        rut digging rate multiplier (flotation: a longer footprint carries the load at a lower ground pressure)
  //   stiff / deflMax  tyre spring rate / soft deflection range multipliers (x the axle's tyre spring kt, x tireMax): a softer
  //              carcass squats more and wraps further over an edge before it is rigid
  tyre: { mu: 1, peakSlip: 0.15, spinFloor: 0.7, crr: 1, crrSoft: 1, relax: 0.01, airGain: 0, roll: 1, dig: 1, stiff: 1, deflMax: 1, comp: 1, loadSens: 0 },
  // step 7 rig model (a truck JSON with `model: 7`; docs/rigs.md): effLow = transfer-case low stage on top of the rig's driveline
  //   efficiency; runOnKmh = the flat gas-off hold waits while the locked engine still turns the tread faster than this (it winds
  //   down with its own drag first: run-on); lsdRef rad/s = wheel speed difference at which a limited-slip diff transfers its full
  //   share (D2); arbEase s = a disconnecting sway bar lets go / takes up over this; tyre `comp` = carcass compliance x (air-down:
  //   1 / stiffness share of the pressure), `loadSens` = grip lost per 100 % load above the static corner load (T7; 0 = off)
  rig7: { effLow: 0.94, runOnKmh: 3, lsdRef: 2, arbEase: 0.4, stopEv: 0.5 },

  // -- tyre air (step 6b, docs/tyres.md "Air"): three presets, both axles together. The pressure is sim state (Vehicle.air.psi);
  //   it moves toward the requested preset (controls.air 0 road | 1 trail | 2 crawl) only while the rig is stopped, and up only
  //   with the engine running (onboard compressor). The tyre set = blendTyre(rig base set, crawl set, k), k = the share of the
  //   road -> crawl DEFLECTION, deflection ~ 1 / (psi + carcass): trail (18 psi) = 0.405.
  //   psi        road / trail / crawl (35-37" light-truck tyre: street 30-35, trail 15-20, crawl 8-12 without beadlocks)
  //   carcass    carcass stiffness as psi (a flat tyre still carries some load)
  //   downS / upS  s for the full road <-> crawl range (deflators / stock compressor; a faster compressor = a later upgrade)
  //   vStop / wStop  "stopped": chassis below vStop m/s and every tread below wStop m/s (a spinning stuck tyre is not stopped)
  //   mul / add  the crawl set from the rig's base set (key x mul + add). Why each number: docs/tyres.md
  //   minPsi     step 8 hook (bead unseat / rim damage below it): not used yet
  air: { psi: [32, 18, 10], carcass: 4, downS: 4, upS: 8, vStop: 0.15, wStop: 0.3, minPsi: 10,
    mul: { peakSlip: 1.4, crr: 2.0, crrSoft: 0.7, relax: 2, roll: 0.98, dig: 0.55, stiff: 0.8, deflMax: 1.25 }, add: { airGain: 0.3, spinFloor: 0.08 },
    idleFuel: 1.6 },   // compressor running: idle fuel x this (belt-driven load)

  // -- traction (per tyre, physics preSolve): planck contact friction = surface mu x tyre mu x bite ---------------------------
  //   slip ratio  λ = patch slip speed / max(|hub speed along the ground|, vMin), clamped to 0..1: at a standstill a turning
  //               tyre still gets a slip (sign rule), creeping tread (< peakSlip·vMin) counts as hooked up
  //   hooked      the tyre sticks (planck static friction) up to breakLoose x the peak force; pushed past it, it slides, λ
  //               passes peakSlip and it is LOOSE
  //   loose       bite follows the curve: 1 at peakSlip falling (smooth) to the tyre's spinFloor at full spin (λ 1); it hooks
  //               up again only when λ falls back to peakSlip (back off the gas)
  //   relaxation  bite moves to its target over the tyre's `relax` m of slip distance (no time filter): parked = frozen
  //   rrFade      0 = off: rolling resistance is a pure friction torque (stops a tyre, never reverses it, holds a parked rig on a
  //               slight slope: 'neutral = still'). > 0 (m/s, e.g. 0.1): x clamp(tread speed / rrFade, 0, 1), no hold at a standstill
  //   rock / mud  surface-name classes (impact sounds, bot gear choice)
  slip: { vMin: 1.2, breakLoose: 1.25, rrFade: 0,
    rock: /rock|stone|boulder|slab|ledge|granite|concrete/, mud: /mud|bog|clay|swamp|silt|snow/ },

  // -- surfaces: grip multiplier `mu` (x tyre mu) and rolling resistance `rr` (Crr, share of wheel load, x tyre crr) per class.
  //   A level's `surfaces` adds names / overrides these (its own name takes hold / spinFloor from the stock name it contains:
  //   slickmud -> mud). planks = bridge decks (legacy name wetwood), logs = timber (wood), boulder = loose rocks / rock logs.
  //   Soft ground costs far more to roll through than rock (mud 7x, sand 10x).
  //   mu         the PEAK: what a just-loose tyre drives with at its peak slip
  //   hold       hooked (static) cap = hold x mu; default slip.breakLoose 1.25. A braked rig stays put up to atan(hold x mu) and
  //              slides past it. Rigid ground (rock, wood, ice) keeps the full static bonus: rubber keys into a face that does
  //              not move. Ground that shears under the tyre has next to none (measured peak vs locked-slide: gravel 0.60 / 0.55,
  //              dry earth 0.68 / 0.65): dirt 1.1, clay / mud 1.05, gravel / scree / sand / river bed 1.0. docs/tyres.md
  //   spinFloor  grip left at full spin, share of mu (default: the tyre's 0.70). Mud / clay 0.55: a spun tyre smears the top
  //              layer to its remoulded strength
  //   air        share of the tyre's aired-down grip gain (tyre airGain) this ground gives: sand 1 (flotation), mud / clay 0.6,
  //              gravel / scree / river bed 0.45, dirt 0.35, rock / wood 0.15 (rubber friction rises a little as the contact
  //              pressure falls), ice 0.05. Default 0.3; a level's own name inherits it like hold. docs/tyres.md
  //   Optional per surface: dig, split, drag, rrSink (soft terrain, physics-tuning.md)
  surfaces: {
    rock:      { mu: 1.05, rr: 0.015, air: 0.15 },
    boulder:   { mu: 1.05, rr: 0.015, air: 0.15 },
    gravel:    { mu: 0.72, rr: 0.045, hold: 1.0, air: 0.45 },
    scree:     { mu: 0.62, rr: 0.040, hold: 1.0, air: 0.45 },
    dirt:      { mu: 0.85, rr: 0.030, hold: 1.1, air: 0.35 },
    grassdirt: { mu: 0.78, rr: 0.040, hold: 1.1, air: 0.35 },
    clay:      { mu: 0.40, rr: 0.060, hold: 1.05, spinFloor: 0.55, air: 0.6 },
    mud:       { mu: 0.26, rr: 0.110, hold: 1.05, spinFloor: 0.55, air: 0.6 },
    sand:      { mu: 0.55, rr: 0.150, hold: 1.0, air: 1 },
    planks:    { mu: 0.40, rr: 0.020, air: 0.15 },
    logs:      { mu: 0.60, rr: 0.020, air: 0.15 },
    ford:      { mu: 0.55, rr: 0.070, hold: 1.0, air: 0.45 },
    ice:       { mu: 0.08, rr: 0.010, air: 0.05 },
    berm:      { mu: 0.72, rr: 0.085, dig: 0, hold: 1.0, air: 0.45 },   // soft dirt trail-edge berms (TRAIL)
    // mud preset "deep": near lane softer (split), digs 2x, a sunk tyre bulldozes (drag x load x sink / r on the hub, rrSink 0):
    // stopped in it, 2WD or open diffs stay stuck; 4WD + both lockers reverse out; momentum in L / L+ carries through
    deepmud:   { mu: 0.26, rr: 0.080, dig: 2, split: 0.95, drag: 0.3, rrSink: 0, hold: 1.05, air: 0.6 },   // spin floor = the tyre's: a spun tyre digs down to firmer mud, its cost is the sink
  },

  // -- mud digging: sink += kDig · max(0, s − slip0) · mudDepth · (load share) dt per rut cell under the tyre (physics RUT);
  //   sink lowers the wheel (the rut is a real hole) and rolling resistance × (1 + rrSink · sink / r)
  // kDig 0.1 -> 0.025 + maxRate 0.18 -> 0.3 m/s (2026-11-28): the old 0.18 m/s cap clipped H to ~1.6x L- (spec: ~10x); now ~10x
  // Part 2: the drag sink of a tyre follows the rut under it up at once, but once the tread stops spinning (s < slip0) it only
  // recovers at `recover` m/s (mud clinging to the carcass / suction): easing off right after a dig still drags (spinning: no recovery)
  dig: { kDig: 0.025, slip0: 0.8, maxRate: 0.3, rrSink: 6, recover: 0.05 },

  // ======================================== Part 2: terrain / suspension / weight / variance ===============================
  // -- two-lane terrain: each axle has a near (+z) and a far (−z) contact patch on its own lane collider (physics addLane)
  //   laneZ       nominal lane offset (m) the per-level cross-height laneOffset(x) is defined at: level `laneOffset`
  //               [[x, h], ...] (piecewise linear, default 0 = existing levels unchanged) = near-lane height − far-lane height
  //               at z = ±laneZ; applied as a linear cross-slope, held flat past |z| = camberEdge
  //   polygons    rock polygons may set `lane: 'near' | 'far' | 'both'` (default both): only that half's tyres touch them
  terrain: { laneZ: 0.8, camberEdge: 1.9 },

  // -- trail edge types (level `edges` [{x0, x1, side near|far|both, type}], trail.js edgeOffset; default type = lip, no entry = lip)
  //   lip       berm + lip ridge + drop at the rim; NO hold: a tyre climbs the ridge or rolls off it by geometry alone
  //   shoulder  no berm / lip: from TRAIL.edge the ground slopes down and outward `shoulderDeg` to the rim (~1 m), then drops
  //   barrier   the lip geometry plus the hard sideways limit (vehicle.js _lipCross): a visible rock / log edge
  //   cliff     no berm, no lip: flat to the rim, then a direct drop
  //   ramp      m over which a type blends in / out at its x0 / x1 (no step in the lane)
  //   sideMu    side grip of a tyre against the edge profile's slope under it (vehicle.js _edgeSlide): a slope (envelope of the
  //             cross-profile under the rounded tyre, trail.js edgeEnv) steeper than this pushes the truck sideways down it with the
  //             excess (|s| − sideMu)·load; berms (<= ~0.47) hold, the lip faces (~1.1) and the rim corner roll a tyre off
  //   slopeMax  slope cap (the shoulder's tangent goes vertical at the side wall)   slideDecel / slideMax  slide braking (m/s²) / cap (m/s)
  //   climbV    a steered drive moving the truck up the slope at this lateral speed (m/s) fully overrides the push (pushed = climbs)
  //   sidewall  tyre cross-section (trail.js edgeEnv): flat tread, then a quarter-ellipse shoulder TRAIL.treadIn wide and
  //             sidewall × radius tall (the sidewall bulge): a tyre pushed sideways against the rim corner rides up it
  //   bellySpread  belly contact lever (physics _bellyAt): underside samples within this (m) of the highest share the contact
  //             (frame / skid-plate compliance): a near-level belly on a ledge corner = centred, no roll kick; a rolled body or
  //             one resting on the lip / rim = its low side, rolled back up
  //   bellyBrake, bellyBrakeMax  a tyre past the berm toe: a frame point dropping toward the belly lane (lip / rim) within bellyBrake m is braked to
  //            reach it at rest (decel v²/2·gap, <= bellyBrakeMax m/s²): frame + skid compliance; rigid, a frame falling onto the rim
  //            when tyres went over (far springs suddenly carrying it) stopped dead from ~0.7 m/s = 50-130 m/s² jolts
  //   yawTug   x the per-tyre edge-face side force's yaw moment (vehicle _edgeTug): a front tyre on the lip / berm face turns the
  //            heading away from it while rolling (natural steering resistance; no yaw cap)
  //   bellyRoundX  yawed body: the belly lane rounds off the rim corner over this much x (rounding = bellyRoundX·|tan yaw| of z)
  edges: { shoulderDeg: 26, ramp: 1.0, sideMu: 0.6, slopeMax: 3, slideDecel: 2.5, slideMax: 0.8, climbV: 0.1, sidewall: 0.5, bellySpread: 0.02, bellyRoundX: 0.3, bellyBrake: 0.15, bellyBrakeMax: 30, yawTug: 0.2 },

  // -- edge tip-over (vehicle.js _lateral / _startTip / _edgeSync): support = tyres on the trail top + the belly resting on the rim
  //   margin    the truck tips once its centre (trail z) is this far past the rim (m): hanging tyres alone only droop
  //   offHyst   a tyre past rim + dropW loses every collider but its lane; it gets them back only this far inside (m)
  //   hangLean  a tyre hanging over that side: the body lean toward it stops here (rad; the frame rests on the rim, no belly slam)
  //   plungeYaw  past the point of no return with |yaw| above this (rad, nose / tail first): no side-on pivot, it plunges at once
  //            (planck fall; its roll builds from rest to plungeRollV rad/s toward the drop)
  //   rimPen    a sideways move of a hanging tyre that would raise the ground under it (rounded-tread envelope) more than this (m)
  //             above where it is now (its bottom, or the ground it rests on) is refused: it climbs the rim corner gradually or the
  //             face stops it; never sinks in and pops out (vehicle _zBlocked)
  tip: { margin: 0.06, offHyst: 0.05, hangLean: 0.12, rimPen: 0.008, plungeYaw: 0.45, plungeRollV: 0.6 },

  // -- corner suspension (vehicle.js _suspension): a rigid chassis on 4 corner springs (near / far per axle) -> heave, pitch
  //   (planck chassis) and roll (vehicle DOF). Every number is DERIVED per truck from its chassis mass, COM and axle x:
  //   m_corner = sprung corner mass (static axle load split / 2); k0 = m_corner (2π hz)²; the preload at full droop puts the
  //   static load at `sag` of travel (if that would need a negative preload the corner frequency drops until it is 0)
  //   minPreload  the spring still pushes >= this share of the corner weight at full droop (a lifted axle FALLS to the strap
  //             and clunks; a long-travel truck that would need ~0 preload for its sag gets a slightly softer corner instead)
  //   prog      progressive rate: k(x) = k0 (1 + prog (x / travel)²), x = compression from full droop
  //   bumpAt / bumpK   bump stop: + bumpK·k0 from bumpAt of travel; the travel end itself is a hard stop
  //   zetaBump / zetaRebound   damping c = ζ · 2 sqrt(k0 m_corner), bump (compressing) / rebound (extending)
  //   digressV / digress  above digressV m/s the damper slope falls by `digress` (digressive valving)
  //   unsprung  wheel + axle mass per corner as a share of m_corner (the wheel body)
  //   tireK / tireZeta / tireMax  tyre spring = soft contact (planck patch): kt = tireK·k0, damping ζ on the unsprung mass,
  //             soft up to tireMax·radius of deflection (then rigid: the carcass bottoms on the rim)
  //   rollMax   roll angle clamp (rad, safety); rollI × the derived roll inertia (pitch inertia × (W² + H²)/(L² + H²))
  suspension: { hz: 0.95, sag: 0.275, minPreload: 0.25, prog: 1.8, bumpAt: 0.9, bumpK: 8, zetaBump: 0.45, zetaRebound: 0.75, digressV: 0.5, digress: 0.5,
    unsprung: 0.08, tireK: 6, tireZeta: 0.3, tireMax: 0.16, rollMax: 0.45, rollI: 1 },

  // -- weight transfer (vehicle.js DrivelineJoint): tyre forces act at the contact patches below the COM (planck), plus the
  //   drive-reaction torque on the sprung body tau = driveReaction × total wheel torque (the axle housings / links carry the
  //   rest into the ground): nose lifts under drive (L- most, slowly with its ramp), dips under engine braking
  //   gearMul   per-gear multiplier on that reaction (extra torque on top of driveReaction, applied to the chassis only):
  //             Low gears lift the nose more (L- most), H unchanged; pitchTau = low-pass (s) of the extra torque per gear: L- builds slowly
  //   engBrake  engine-braking dive (same path as the H brake dive, _brakeDive): nose-down torque = gain[gear] x mass x min(brakeG*g, real decel) x COM height,
  //             faded in with speed (smoothstep v0..v1 m/s, crawl speeds count), eased by `ease` s; gain = per-gear scale (L- strongest)
  weight: { driveReaction: 0.35,
    gearMul: { 'L-': 4.1, L: 1.3, 'L+': 1.1, H: 1.0, R: 1.3, N: 1 },
    pitchFade: [0.07, 0.26],   // extra (gearMul) torque fades out as the nose is already up: 4° -> 15° chassis pitch (rad): steep faces keep the front loaded
    pitchTau: { 'L-': 0.2, L: 0.12, 'L+': 0.08, H: 0.04, R: 0.12, N: 0.04 },
    engBrake: { gain: { 'L-': 1.0, L: 0.8, 'L+': 0.6, H: 0.4, R: 0.8, N: 0 }, v0: 0.05, v1: 0.5, ease: 0.15 } },

  // -- Part 3 feel / visuals / audio (render + sound only: nothing here feeds back into the physics) -----------------------
  //   camera   spring follow: critically damped 2nd-order spring (zeta), lag = the steady-state trail behind a constant-speed
  //            target (2·zeta/omega); look-ahead = lookBase + lookSpeed·speed (m, clamped ±lookMax) in the direction of travel;
  //            shakeMax clamps the total trauma 0..1 (shake ∝ trauma²)
  //   impact   per 'impact' event kind (Part 2: bump | droop | rock): strength k = clamp(½(speed/refV + impulse/refI), 0, 1);
  //            events with k < minK are dropped; one effect per KIND per minGap s (no spam); trauma = camera shake added,
  //            dust = puff count at the wheel, snd = audio.impact kind, vib = haptic kind (+ k)
  //   squash   tyre squash 5-8 %: s = clamp(min·load/staticLoad, 0, max) smoothed over tau s (height × (1 − s), width × (1 + s/2))
  //   sec      second-order springs (render): antenna whip, cargo crate bounce; chassis acceleration low-passed over accTau s, exaggerated
  //            by antGain / cargoGain (a crawl's 1-3 m/s² must show); smokeLag = exhaust smoke carried-velocity lag (s)
  fx: {
    camera: { lag: 0.15, zeta: 1, lookBase: 2.0, revTau: 0.6, lookSpeed: 0.35, lookMax: 3, shakeMax: 0.6,
      // winch framing: winch in use or an anchor within rope reach -> look-ahead biased so the anchor is on screen (margin m from
      // the screen edge; the truck keeps truckMargin m from the other edge); weight ramps at anchorRate /s through smoothstep
      // (ease in + out); the nudge is soft-capped at anchorCapX / anchorCapY m (tanh): a gentle nudge, never a re-centre
      anchorMargin: 1.5, truckMargin: 2.5, anchorRate: 1.6, anchorCapX: 2.2, anchorCapY: 1.0 },
    impact: { minGap: 0.08,
      bump:  { refV: 3,   refI: 300, minK: 0.1, trauma: 0.42, dust: 7, snd: 'bump',  vib: 'thump', vibK: 0.9 },
      droop: { refV: 0.6, refI: 120, minK: 0.1, trauma: 0.2,  dust: 4, snd: 'droop', vib: 'thump', vibK: 0.5 },
      rock:  { refV: 5,   refI: 100, minK: 0.1, trauma: 0.3,  dust: 5, snd: 'rock',  vib: 'thump', vibK: 0.6 } },
    squash: { min: 0.09, max: 0.16, bulge: 0.8, tau: 0.05,
      airBulge: 0.22 },   // aired down (both renderers, x the real-pressure share k): the contact pen becomes a flat footprint and the
                          // lower sidewall near it swells out this x radius along the axle (none at road pressure, never the whole tyre)
    //   body    render-only body motion applied to the drawn chassis (camera and physics untouched):
    //           rev tilt = engine torque reaction: roll ×(−1: near side up) revRollDeg · f, nose lift revPitchDeg · f, body lift revLift · f m, where
    //           f = clamp((Te / mass) / refNmPerKg, 0, fMax) (powerful light trucks rock more), 2nd-order spring at revHz / revZeta (a blip rocks it, ~1 overshoot);
    //           NO idle chassis shake (user 2026-11-29: a ~30 Hz twitch at rest read as jitter): the chassis is exactly still at idle; the idle cue is
    //           only an exhaust wobble `idleSmoke` m on the smoke puffs' spawn point (× engine size, fades with revs, ×idleMoving driving, ×crankMul cranking)
    body: { revRollDeg: 2.5, revPitchDeg: 1.0, revLift: 0.014, refNmPerKg: 0.31, fMax: 1.25, revHz: 3.2, revZeta: 0.4,
      idleSmoke: 0.014, refTorque: 400, sizeMin: 0.75, sizeMax: 1.35, idleFade: 1.6, idleMoving: 0.45, crankMul: 1.6,
      // stall cue (render only): fore-aft lurch = the drawn body pitches nose-down by ~stallDeg, then rocks back (spring stallHz / stallZeta);
      // stallLamp = headlight level while stalled (key off = 0)
      stallDeg: 2.2, stallHz: 2.4, stallZeta: 0.32, stallLamp: 0.65,
      // engine start cue (render only, body ROLL): starter tremor crankDeg, catch twist peak catchDeg (x torque / mass) at catchTp s, `catchPuff` smoke puffs
      crankDeg: 0.1, catchDeg: 1.3, catchTp: 0.065, catchPuff: 30,
      // starter draw: lamps at crankLamp while cranking, sagging crankDip more on each compression pulse (crankHz); lugging toward a
      // stall (hc.lug past lugFrom .. lugFull) the lamps flicker down by up to lugFlick (fx.js lampLevel; 0 at any rpm without lug)
      crankLamp: 0.5, crankDip: 0.16, crankHz: 5, lugFrom: 0.08, lugFull: 0.6, lugFlick: 0.28 },
    //   sound   impact voicing (fx.js createImpactVoicer -> audio.impact): `v[cls]` = 5 variants of layers [take, gain ×, rate, lowpass Hz (0 = by strength), start s, max s];
    //           picked at random (never the same twice in a row), rate × (1 ± pitch); `under[mat]` = the ground layer by surface (rock / dirt / mud);
    //           `cool` = per-class cooldown s; cluster: after `n` impacts inside `window` s the next ones play at `mul`; `gain` = [quiet, loud] peak per class;
    //           `limiter` = impact-bus compressor (dB / ratio / s) so piled-up hits never spike over the mix
    sound: { pitch: 0.10, cool: { bump: 0.14, strap: 0.12, rock: 0.13 }, cluster: { n: 2, window: 0.5, mul: 0.5 },
      limiter: { thr: -14, knee: 6, ratio: 10, atk: 0.002, rel: 0.12 },
      gain: { bump: [0.25, 0.95], strap: [0.2, 0.7], rock: [0.15, 0.9], under: [0.08, 0.45] },
      v: {
        bump: [[['metal1', 1, 0.82, 0, 0, 0]], [['metal2', 1, 0.78, 0, 0, 0]], [['metal1', 1, 0.95, 0, 0.01, 0], ['metal2', 0.55, 0.7, 0, 0.03, 0]],
               [['metal2', 1, 0.9, 0, 0.02, 0.35]], [['metal1', 1, 0.7, 0, 0, 0], ['boulder', 0.4, 1.3, 900, 0, 0.3]]],
        strap: [[['metal1', 1, 1.3, 0, 0, 0.2]], [['metal2', 1, 1.2, 0, 0.01, 0.18]], [['metal1', 1, 1.55, 0, 0, 0.15]],
                [['metal2', 0.9, 1.45, 0, 0.02, 0.2], ['metal1', 0.4, 1.1, 0, 0, 0.12]], [['metal1', 1, 1.4, 0, 0.015, 0.22]]],
        rock: [[['boulder', 1, 1, 0, 0, 0]], [['boulder', 1, 0.85, 0, 0.02, 0]], [['boulder', 1, 1.15, 0, 0, 0.5], ['metal1', 0.35, 1.2, 0, 0, 0.15]],
               [['boulder', 1, 0.92, 0, 0.04, 0]], [['boulder', 1, 1.05, 0, 0.01, 0.6], ['metal2', 0.3, 1.3, 0, 0, 0.12]]] },
      under: {
        rock: [[['boulder', 1, 1.15, 700, 0, 0.35]], [['boulder', 0.9, 1.3, 900, 0.02, 0.3]], [['boulder', 1, 1.05, 600, 0, 0.4]]],
        dirt: [[['boulder', 1, 0.62, 380, 0, 0.45]], [['boulder', 0.9, 0.7, 450, 0.03, 0.4]], [['boulder', 1, 0.55, 330, 0, 0.5]], [['boulder', 0.8, 0.75, 520, 0.05, 0.35]], [['boulder', 1, 0.66, 420, 0.02, 0.45]]],
        mud: [[['mud', 1, 1.0, 700, 0, 0.5], ['boulder', 0.5, 0.6, 300, 0, 0.4]], [['mud', 1, 0.85, 600, 0.05, 0.5]], [['mud', 0.9, 1.15, 800, 0.1, 0.45], ['boulder', 0.4, 0.55, 280, 0, 0.4]]] } },
    sec: { antGain: 8, cargoGain: 2.5, accTau: 0.09, antHz: 3.4, antZeta: 0.14, antMax: 0.5, cargoHz: 2.6, cargoZeta: 0.25, cargoMax: 0.08, smokeLag: 0.6 },
  },

  // -- variance + impact events (Part 2 stage 5; deterministic hash noise: replays stay bit-identical)
  //   noiseAmp / noiseWave / noiseZ / noiseRes  terrain micro-noise on the tyre lanes (drawn too: render-math): ~1-3 cm, two octaves of
  //             smooth value noise along x (wavelengths m) and across z (noiseZ m); hard-ground lane vertices resampled to <= noiseRes;
  //             eased out over noiseFade m inside the trail edge (no height step where it ends)
  //   muJitter / muWave  per-wheel tyre grip x (1 ± muJitter), varying smoothly over muWave m of travel
  //   shakeRoll / shakeFade  idle engine shake: roll rock of ~shakeRoll rad at the crank frequency (rpm / 60) at idle, fading
  //             out by shakeFade x idle rpm above idle and with throttle (body roll DOF only)
  //   bumpV     'impact' {kind 'bump'} when a corner hits its bump stop closing faster than this (m/s) (1.5 -> 1.0, 2026-11-29)
  //   bumpEvAt  event-only trigger depth (fraction of travel, <= suspension.bumpAt; physics unchanged): drops of 0.9 m fired only for the Jeep at bumpAt 0.9 (closing speed is 3-5 m/s: bumpV was never the limit)
  //   droopV    'impact' {kind 'droop'} when a wheel clunks onto its droop strap extending faster than this (m/s)
  //   rockV / rockCool  'impact' {kind 'rock'} when a tyre hits rock (surface / boulder) faster than rockV m/s (per wheel cooldown s)
  variance: { noiseAmp: 0.025, noiseWave: [1.6, 0.55], noiseZ: 0.8, noiseRes: 0.5, noiseFade: 0.4, muJitter: 0.05, muWave: 0.9,
    shakeRoll: 0, shakeFade: 0.8, bumpV: 1.0, bumpEvAt: 0.78, droopV: 0.25, rockV: 1.0, rockCool: 0.15 },

  // -- step 6c relief (engine/relief.js; a level with a `seed`): bedded rocks + per-surface micro-relief, drawn = touched ----------
  //   zMax      rock rows / boulder fields reach |z| <= zMax (past the rim: no way round on the berm)
  //   zFade     ledges / roots fade out over ± zFade around the trail-top edge       tread   tyre shoulder left out of the tread lines (m)
  //   surfMin   a tyre on a bedded rock higher than this grips as rock               minDx   closest two patch columns (m)
  //   bellyMin  patches lower than this (ledges, roots) are not on the chassis belly lane (it never reaches them; their lane vertices are skipped there)
  //   meshTol / meshMax  drawn mesh: a cell is split n x n (n <= meshMax) until its fan is within meshTol m of the bilinear surface
  //   und       undulation: two octaves of value noise, wavelengths `wave` along x / `zWave` across (m), amplitudes per stock surface
  //             [long, mid] (m, ±); eased to 0 between grades `grade`; tables every `step` m. Real unpaved roads (docs/relief.md):
  //             washboard ~2 cm peak to peak at 0.3-1 m, IRI ~5 m/km fresh graded to > 20 worn; ours is the long-wave part only
  //             (lane vertices are <= 0.5 m apart: washboard is too short for them)
  //   micro     share of the 1-3 cm lane micro-noise (variance.noiseAmp) kept per surface (soft ground levels itself; default 1)
  //   row       bedded rock row: columns every r / 5 clamped to dx, rows dz; stones `slot` m wide, `scale` x the old circle's height
  //             (one keeps 1), shifted <= shift x r along x, width x `width`, crest leaning <= lean x r fore / aft, facets ± facet;
  //             each stone is a dome across z, down to the ground at its sides, overlapping its neighbours by lap x its width
  //   field     boulder field: grid dx (columns jittered ± jit) x dz; rock radius rad[0] + rad[1] x size, count from density /
  //             (cover x area); rubble radius / height / count per m2; facet ± m x rough; faces <= slope[0] (slope[1] when size > tall:
  //             the 45° rule) along x, zSlope across; fade m at the ends
  //   ledge     rock: one per ~`per` m where |grade| <= grade: h high, face m long, back `run` m long (tail share tilted down), line
  //             skewed <= skew (m per m of z) + jag; `down` share face the other way; lipShare are lips (lipH x lipW)
  //   root      dirt: one per ~`per` m: ridge h high, half width w. skew / jag / wander are 0: a slanted line needs a lane vertex every
  //             few cm over its whole band (15-24 columns: +30 % step cost while a rig stands on it); straight across = 4-6 columns,
  //             the two lanes still meet different heights
  relief: {
    zMax: 2.95, zFade: 0.3, tread: 0.03, surfMin: 0.015, minDx: 0.035, bellyMin: 0.12, meshTol: 0.003, meshMax: 4,
    und: { step: 0.5, wave: [4.6, 1.9], zWave: [2.6, 1.3], grade: [0.25, 0.55],
      surf: { dirt: [0.022, 0.008], grassdirt: [0.024, 0.008], gravel: [0.014, 0.012], scree: [0.016, 0.014], rock: [0.008, 0.006], clay: [0.012, 0.003],
        mud: [0.006, 0], sand: [0.016, 0.002], ford: [0.008, 0.004], ice: [0, 0], planks: [0, 0], logs: [0, 0], def: [0.01, 0.004] } },
    micro: { mud: 0.5, sand: 0.4, clay: 0.7, ford: 0.6, ice: 0.3, planks: 0.3 },
    row: { dx: [0.05, 0.08], dz: 0.1, slot: [0.45, 0.85], scale: [0.72, 1], shift: 0.25, width: [0.85, 1.15], lap: 1.05, lean: 0.22, facet: 0.08 },
    field: { dx: 0.17, jit: 0.25, dz: 0.14, fade: 1.5, zFade: 0.3, rad: [0.25, 1.3], cover: 1.15, rubble: [0.1, 0.22], rubbleH: [0.04, 0.11], rubbleN: 1.2,
      facet: 0.02, slope: [1.4, 0.95], tall: 0.34, zSlope: 1.4 },
    ledge: { per: 7, grade: 0.35, h: [0.035, 0.08], run: [1.5, 4], tail: 0.7, face: 0.06, skew: 0, jag: 0, down: 0.3, lipShare: 0.3, lipH: [0.03, 0.05], lipW: [0.25, 0.5], dx: 0.09, dz: 0.3 },
    root: { per: 16, grade: 0.35, h: [0.03, 0.055], w: [0.08, 0.14], skew: 0, wander: 0, dx: 0.06, dz: 0.3 },
  },

  // -- level water (spec-00, level `water` [{x0, x1, y}]; vehicle.js _water) -------------------------------------------------
  //   grip      per-wheel grip x (1 − grip · d / 2r), d = immersion clamp(y − (hub − r), 0, 2r)
  //   buoy      chassis buoyancy at full chassis-box submersion = buoy x truck weight (∝ submerged box area, applied at its centroid)
  //   cd / cdW  quadratic drag N per (m/s)² on the chassis x submerged box fraction / per wheel x its immersion fraction
  //   splash    m/s: wheel entry faster than this = splash event (audio); intake under the surface = stall {cause 'water'} + hc.water
  water: { grip: 0.30, buoy: 0.35, cd: 2500, cdW: 600, maxG: 0.5 },   // maxG: total water drag (wheels + body, applied at the submerged centroid) <= 0.5 g x weight
    // cdW tuned: 5 km/h axle-deep in L costs 0.15 / 0.9 / 0.3 km/h (Jeep / Truggy / Fango), ~2.8 / 3.3 (Bogger / Buggy: ~3-6 % pedal at 5 km/h)

  // -- audio --------------------------------------------------------------------------------------------------------------
  //   gear whine: a straight-cut gear tone from the DRIVELINE (audio.js whineMix): gain per gear (strong in low range, faint in H, none in N),
  //           pitch = hz per m/s of driven tread speed, level rises to `full` x the gear's cap speed and with load (|wheel torque| / (weight x radius), full at `load`); `base` = share without load (coasting / decel)
  whine: { 'L-': 0.16, L: 0.115, 'L+': 0.07, R: 0.125, H: 0.015, N: 0, hz: { 'L-': 370, L: 230, 'L+': 155, R: 230, H: 50 }, full: 0.7, base: 0.45, load: 0.35, maxHz: 2400 },
};

/** Gear config for a committed range + direction (reverse -> 'R', neutral -> 'N'). */
export const gearOf = (range, reverse, neutral) => TUNING.gears[neutral ? 'N' : reverse ? 'R' : range] || TUNING.gears.H;
/** Loose-tyre bite vs slip ratio (share of the peak): 1 up to peakSlip, smooth fall to `floor` at full spin (λ = 1). */
export function slipCurve(lam, peak, floor) {
  if (lam <= peak) return 1;
  const k = Math.min(1, (lam - peak) / (1 - peak));
  return 1 - (1 - floor) * k * k * (3 - 2 * k);
}
/** Hard ground (4WD / locker penalties apply)? */
export const hardGround = name => !!name && !TUNING.softSurface.test(name);
