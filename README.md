# W3DG

A PS1-style 3D game built from scratch in the browser: plain HTML + JavaScript,
our own software renderer drawing pixels to a 320x240 canvas. No WebGL, no
engine, no libraries. All art and sound are generated in code.

## Run it

Play it on GitHub Pages, or locally with any static server (ES modules don't
load from `file://`):

```
python3 -m http.server
```

then open http://localhost:8000.

## Controls (test scene)

| Key   | Toggle                                               |
|-------|------------------------------------------------------|
| J     | Vertex jitter (snap to whole pixels)                 |
| A     | Affine texture mapping (off = perspective-correct)   |
| F     | Distance fog                                         |
| D     | Ordered dither + 15-bit colour                       |
| Space | Pause                                                |

## Layout

- `index.html`: the page and the scaled-up 320x240 canvas
- `src/renderer.js`: software rasterizer (near clipping, culling, depth, fog, dither)
- `src/math.js`: matrix helpers
- `src/texture.js`: procedural textures
- `src/mesh.js`: models built from code
- `src/main.js`: the current test scene and game loop
