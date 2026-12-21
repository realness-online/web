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

`scripts/recipe.sh poster.svg` runs every step in a work folder. Steps, in
order, each a script in `scripts/`:

1. read: `render.js` - poster SVG to PNG
2. mask: `find.js` - SAM, one mask per object
3. name: `name.js` - YOLO-World names each mask
4. label: `labels.js` - which pixel belongs to which object, by depth
5. subjects: `propose.js`, `subject-names.js`, `subjects.js` - a mask to the
   poster strokes it covers, as `layer:index` keys in the SVG
6. shadows: `shadow-boxes.js` (paid), `shadows.js`
7. sort: `order.js`, `sort.js`, `check-sorted.js` - each object its own group
   of paths, back to front
8. camera: `horizon.js` - photos only
9. hidden: `hidden.js`, `street.js`, `street-paint.js` (paid) - photos only
10. motion: `motion.js` - photo posters

A drawing skips 6, 8, and 9: no cast shadows, camera, or hidden parts.

## Our posters

To animate a Realness poster, read the project `art-poster-decompression`
first. It holds what posters 2 and 3 taught:

- **Recipe** - each step's rules: when to reject a guess, which model goes
  first, and what a person decides.
- **Decisions** and **Open questions** - what is settled and what is not.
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
(Gemini 2.5 Pro) and `street-paint.js` (Nano Banana, the most costly). Ask
Scott before any call; say how many calls and why.

For easing and timing, see the `page-motion` skill.
