# Tracer

The poster tracer, built to WebAssembly. It runs the
[vtracer](https://github.com/visioncortex/vtracer) 1.0 mosaic: cells meet
edge to edge, and each shared border is traced once.

## Build

```bash
npm run build:wasm
npm run build:workers
```

`build:wasm` writes the package to the output folder; `build:workers` copies
`tracer_bg.wasm` to `public/wasm/`.

## Files

- Rust source: `tracer/src/color_image.rs`
- Worker and settings: `src/app/workers/tracer.js`
- Layer sorting: `src/app/utils/layer-by-size.js`
- Build config: `workers.config.js`

## Settings

Speckle 13, color precision 8, gradient step 13, simplify 2, optimize 1,
path precision 0. The worker sends one cell per tick; progress reads 40 after
the colors are grouped, 50 after the cells are traced, then climbs to 100.
