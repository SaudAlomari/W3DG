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

Click the game screen to capture the mouse; press Esc to let it go.

| Key            | Action                                             |
|----------------|----------------------------------------------------|
| W A S D        | Move and strafe                                    |
| Mouse          | Look around                                        |
| Arrow keys     | Fallback: up/down move, left/right turn            |
| Shift          | Run                                                |
| V              | Cycle views: 1 first person, 2 shoulder (locked, turns with the mouse), 3 free third person |
| Left click / F | Use the weapon; depends on its type (below). Aiming from view 3 moves the camera to the shoulder until you're done |
| Right click    | Hold to block. While aiming or firing, cancels that instead |
| Q / mouse wheel | Switch weapon: sword, bow, flame glove            |
| 1              | Toggle vertex jitter (snap to whole pixels)        |
| 2              | Toggle affine texture mapping (off = perspective-correct) |
| 3              | Toggle distance fog                                |
| 4              | Toggle ordered dither + 15-bit colour              |
| P              | Pause                                              |

## Weapons

Every weapon has a type, which decides how left click works:

| Type        | Weapon      | Left click |
|-------------|-------------|------------|
| Melee       | Sword       | Click to swing; click late in a swing to chain the next |
| Single shot | Bow         | Hold to draw and aim, release to shoot one arrow |
| Rapid shot  | Flame glove | Hold to aim. Releasing alone does not fire. Release and press again within 0.15 s to start breathing fire; it keeps going until you release or right click |

Weapons are listed in `src/weapons.js`; a new weapon of an existing type is
one more entry there.

## Layout

- `index.html`: the page and the scaled-up 320x240 canvas
- `src/renderer.js`: software rasterizer (near clipping, culling, depth, fog, dither, coloured point lights, additive blending)
- `src/math.js`: matrix helpers
- `src/texture.js`: procedural textures
- `src/mesh.js`: models built from code (boxes, prisms, panels split into small quads)
- `src/scene.js`: the current test scene (layout, objects, colliders)
- `src/player.js`: player movement, mouse look and the player's visible body
- `src/camera.js`: the three views (first person, locked shoulder cam, free chase cam); third-person cameras pull in to avoid walls
- `src/sword.js`: the sword model and its painted texture
- `src/bow.js`: the bow and arrow models, their texture, and the bowstring
- `src/arrows.js`: arrows in flight (gravity, hits) and arrows stuck in walls and people
- `src/weapons.js`: the weapon list and the three weapon types (melee, single shot, rapid shot)
- `src/glove.js`: the flame glove model and its texture
- `src/flames.js`: the glove's fire (additive flame sprites, warm light, flinching whoever it touches; an optional bright line, unused for now)
- `src/collide.js`: ground-plane collision shared by the player and NPCs
- `src/character.js`: humanoid characters built from code (bone hierarchy, painted texture atlas, idle, walk and run animation)
- `src/npc.js`: wandering NPCs that stop to watch you when you get close
- `src/main.js`: game loop, HUD and effect toggles
