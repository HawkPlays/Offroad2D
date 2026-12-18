# Rig models: look rules (apply to every new rig from the start)

What the reviews of the Buggy, Bogger and Truggy settled. Build the next rig (Fango) to this list; check zoomed crops against
the ref and this list before reporting. Kit: `renderer-gl-rigkit.md`. Models: `renderer-gl-rigs.md`. Status: `rig-models-status.md`.

## Quality bar and judging
- The Jeep is the quality bar. The user judges at the game camera on the phone: it is OBLIQUE (depth shifts right / down by
  cos 30° / sin 30°): the near side and every top surface show (roof, bonnet, deck), front faces never, a rocker hides the
  underbody inboard of it. Spend the detail on the side and the tops.
- Self-check before reporting: game camera day + night, showroom 3/4, front, rear, pure side, a LOW-tier frame; each next to
  its ref (`compose.sh`). Fix what fails, then report.

## Proportions and stance
- Art leads: draw at the ref's true proportions INCLUDING WIDTH (body ~1.9-2.0 m wide for a full-size shell). Hubs, track and
  tyre size come from the physics; collision and lanes are never touched. Record every art-vs-physics gap (height, width,
  length, CoM, intake) in `identity.art` + the status file for step 7 phase C.
- Width rule (test): shell ≤ `art.halfBody`, every part (flares, mirrors, gear) ≤ the rig's own tyre outer face ≤ 1.30 m.
  A narrow body over wide axles is a toy cue.
- Lifted stance: never let the body sit on the tyres. Draw the body in its own frame and store it `LIFT` higher (`Acc` lift);
  open each arch round the hub's FULL-BUMP position (radius = tyre + ~6 cm): the tyre stands ~0.4-0.5 m under the arch top at
  rest and fills the arch at full bump.
- Real arch openings: cut through the shell as a dark tunnel, a liner sheet inboard of the frame rails, the kit's stepped
  flare round the edge. In the gap show the frame rail kicked up over the axle, a shock tower / hoop and the coil-over.
- Under the body: ladder / tube frame, engine sump, gearbox, transfer case (`drive` outputs), link brackets (`susp.links`),
  offset diffs (`susp.diffZ`) so the driveshafts show under the rocker, a belly skid = `art.bellyY` (not under the physics belly).

## Suspension mounts (the spring-top rule)
- A coil-over must look MOUNTED: its top either sits on a drawn tower / hoop in full view inside an arch (front), or runs up
  behind a SOLID body edge that hides its top, as the Buggy's rear quarter panel does. Never leave a spring ending in the
  open under a deck, a floor or a tube.
- Truggy fix (2026-12-18, two rounds): the rear spring ran to a tab under the open tube deck = "attached to the bed"; a shock
  hoop poking up through the deck still looked wrong. Accepted: a solid sheet skirt under the deck's outer rail (a fender
  over the rear tyre), the top eye on a gusset under the uncut deck plate behind it.
- Open tube sides over a wheel need a solid band at their top edge for this reason.

## Shared kit parts (never flat boxes)
- Lamps in real housings: `tailLamp`, `headLampRound` (give it a pod when it does not sit in a panel hole), `headLampRect`,
  `markerLamp`. Also `doorMirror`, `doorHandle`, `flareSection` + `archFlare`, `exhaustStack`, the renderer's suspension pieces
  via `susp`. The Jeep's geometry / atlas hashes must stay identical after any kit change.
- Big smooth parts (pipes, stacks, snorkels, trim, lamp housings, thin bright trim) use the smooth kinds on the clean swatch
  (polish, shield, satin, trim, cast): the grunge atlas reads lumpy on them, and `chrome` on a thin strip sparkles.
- Tube cages dark grey (`cageD`), only the tubes the refs show; 6 cm main tubes so they read.

## Paint and weathering
- Never clean, never saturated. Old single-stage paint: the kit's muted base × a darker / greyer tint (+ a grey-brown wash for
  reds), dead flat (roughness ~0.8 everywhere, NO low-roughness sheen blots, no clear-coat look).
- Chalky oxidation (`K.chalk`) on everything that faces the sky (roof, bonnet, shoulders, rails), graded down the sides.
  Too much reads pink / peach: judge on the phone in day light and in the (brighter, warmer) showroom.
- Graded grime only (`K.grime`): a film heavier toward the sills + a fan thrown up and back by each tyre; no flecks, no
  polka dots, no hard-edged mud patches. Rust low, on arch lips, door bottoms and cut edges; wear on edges.
- Decal / number slots stay faint (a ghost of a removed panel): a clean pale rectangle is the first thing the eye lands on.
- Black body regions (bonnet centre, rocker, bumpers) are paint-kind panels painted black in the atlas (they wear and take
  mud) and are re-darkened after the masks and the chalk.

## Rims, design, touches
- Rims per rig (`look.rim` + `rimFinish`): Bogger matte black (needs the low specular), Buggy gunmetal, Truggy bronze, Fango
  silver alloy. Check they do not grey out under the sky.
- A ref that resembles a real car is not copied: keep the proportions, replace the face (grille, lamps, scoop, bumper),
  no badges, stripes or signature lines.
- Add 2-3 unasked touches per rig that help upgrades / customisation, and list them.

## Budget and tests
- 2 draw calls, ≤ 16 000 triangles fitted / 8 400 LOW (test), phone frame cost ≤ the Jeep's on MED and LOW (`o2dAB`, whole
  rig on / off, pages alternated). Over it: stop and report.
- Render only: sim untouched, smoke green. A model's exhaust outlet must be clear of the body: behind it, above it, or a side
  pipe outboard of the chassis (test `webgl particles`).
