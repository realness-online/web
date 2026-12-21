---
name: animations
description: Animate a poster or drawing as SVG with CSS keyframes, and split a picture into objects that move on their own - mask, name, sort into paths, then motion. Runs on an actor, local or GCP, where the models are. Use when asked to "animate this drawing", "make this poster move", or "pull the parts out of this poster".
metadata:
  check: 'node --test scripts/check-parts.test.js scripts/drawing-motion.test.js scripts/itemid.test.js scripts/remote.test.js'
---

# Animations

Always run on an actor, local or GCP. No model weights sit on the actor: every
model call goes to the GPU machine `realness-gpu` through `realness-proxy`,
and the actor's halo signs the pass.

- From chat: your computer is an actor; run the scripts there.
- From the Mac terminal: start the project's actor with
  `realness task <plan> --start`, then run there.

Each script opens with what it does and how to run it. Read that line
first.

## The recipe: a poster into moving objects

`scripts/recipe.sh poster.svg [from step]` runs every step in a fresh work
folder that holds the person files. Steps, in order, each a script in
`scripts/`; **Person** marks a choice a person makes:

1. read: `render.js` - poster SVG to PNG, in Chrome.
   - Tone layers run light to shadows; shape layers coarse to fine.
2. find objects: `find.js` - detector boxes (cars, trees, dumpster, pole) to
   SAM first, then SAM with 3 grids; add masks, never cut.
   - **Person** boxes what no detector finds, as with scooters
     (`person-boxes.json`).
3. name objects: `name.js` - YOLO-World, then Jev at 75% or more.
   - **Person** names the rest (`jev.json`, `names.json`).
4. sort: `labels.js`, `propose.js`, `subject-names.js`, `sort.js`,
   `check-sorted.js` - every path in band, then object, then geology layer.
   - Grid pieces inside a boxed object join it; nearer objects paint over
     farther.
   - Each object carries its own tone, masked to its shapes.
5. front-of graph: `order.js` - whole objects and who stands in front of whom.
   - Cheapest first: lower ground contact, depth at the shared edge, the cut
     mask, then **Person** (`person-order.json`).
   - The graph sets draw order and each car's occluders; it sits beside the
     SVG as source of truth.
   - Cast shadows: `shadow-boxes.js` (paid) boxes each shadow and names its
     caster; `shadows.js` makes each its own object with `data-caster`. A
     shadow moves with its caster.
6. camera: `horizon.js` - GeoCalib horizon and ground grid. Photos only.
7. hidden parts: `hidden.js` - Gemini gets the crop, depth, and grid.
   - A hidden part continues the body; one front, one back.
   - Tires rest on the grid; roof and sill slant to its vanishing point.
   - A thin occluder Gemini keeps (trunk, pole) is inpainted from neighbors.
8. reject a guess off 3% in size, keeping an occluder, or adding under 5%.
   - Empty street: `street.js`, `street-paint.js` (paid), one vehicle per
     pass, far to near; reject if a detector still finds a vehicle.
9. rebake every Gemini picture through the poster pipeline.
10. motion: `motion.js` - trees sway with their own tone; cars drive the way
    they face.
    - **Person** gives each car its facing: left, right, or away
      (`person-ways.json`), and settles close draw-order pairs.
    - Away: the car scales toward the farthest parked car, in a loop.
11. save: check in Chrome, then save result, masks, person files, and hash.
    A rerun in a folder of the same name restores them and asks nothing.

A drawing skips 5's shadows and 6 to 9: no cast shadows, camera, or hidden
parts. Not yet in the recipe: scooters as objects, PSD export, 3D.

## Our posters

To animate a Realness poster, read the project `art-poster-decompression`
first:

- **Decisions** and **Open questions** - what is settled and what is not.
- **What is possible** - daylight and dark posters, and lost detail.
- `poster-3/` - a finished run: result, masks, and person choices. A rerun
  in a folder of the same name asks nothing.

## Drawings

`scripts/drawing-motion.js in.svg out.svg` moves a drawing by its layers.
The written poster takes a new itemid, so it never shares its source's address.
Each layer is a tone band spread over the whole picture, so it moves the
whole picture.

SAM returns a drawing as one sheet, and grouping its fragments gives one
mass. Split a drawing by its ink instead:

1. `scripts/paper.js in.svg clean.svg` drops light, grey paper fills.
2. Make `ink.png`: white where ink is darker than the paper near it.
   Hide the table with a polygon at the page edges.
3. `scripts/ink-parts.js clean.svg ink.png parts.svg` groups ink by
   distance; each group is a masked `<g itemprop="part">`.
   Two touching figures stay one part.

`scripts/check-parts.js split.svg` checks a drawing split by paths (steps 1
to 7): two or more named parts, each holding its own paths, every stroke in
exactly one part. It does not apply to masked parts from `ink-parts.js`.

The project `art-poster-decompression/art-drawing-animator` holds a finished
drawing run.

Save output beside the note that shows it, and link it by file name.

## Models

Depth Anything, YOLO-World, SAM 2.1, CLIP, and GeoCalib run on the GPU
machine `realness-gpu` in Iowa, through `realness-proxy` (`scripts/remote.js`).
The first call wakes it, in about 70 seconds; it stops 8 minutes after the
last call. `scripts/models.sh` installs the Node packages; no model weights
live on the Mac. The machine's setup is in the Models Server project.

Two scripts call paid models through OpenRouter: `shadow-boxes.js`
(Gemini 2.5 Pro) and `street-paint.js` (Nano Banana, the most costly). Both run
only with `PAID=yes`. `recipe.sh` stops before each paid step and prints the
most calls it can make: 1 for shadow boxes, 12 per moving car. Ask Scott
before you set `PAID=yes`; say how many calls and why.

For easing and timing, see the `page-motion` skill.
