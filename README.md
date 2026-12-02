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

## Accounts

The game opens on a **log in** page: email or username, and password, or
**Create an account** (email, username, password, confirm password). Once
logged in, the browser remembers it for 30 days, so next time it goes
straight to the characters; **Log out** is under the character list. Type
straight into the boxes, tap a box on a phone for its keyboard, or press A
on a gamepad for the letter grid.

Accounts live in Cloudflare R2 (bucket `w3dg-accounts`), behind the same
Worker as the lobby (`server/accounts.js`). Passwords are stored only as
salted PBKDF2-SHA256 hashes; logins are random session tokens. There is no
email check yet. Characters and saves are still kept in the browser.

Roles: every account is a player, except the very first account ever
registered, which the server makes admin (once; shown as ADMIN next to the
username). Nobody can ask for admin through the API.

New accounts wait for an admin: they can't log in until approved. Admins
see **Admin controls** next to Log out: **Users** → **Pending signups**
(approve or reject) and **Registered users** (ban / freeze, which also logs
them out everywhere, unfreeze, or delete). The server checks every admin
action itself, and refuses them on admin accounts, so admins can't lock
themselves out.

## Title menu and saves

The game opens on a title menu over the courtyard:

1. **Choose your character**: your saved characters (most recent first) and
   **+ New character**, which asks for a name (type it, or pick letters on
   the on-screen grid with the mouse, a tap or the gamepad), then how they
   look: skin, hair style and colour, beard, eyes, scar, build, height and
   tunic colour, beside a preview of them in the courtyard (or RANDOM).
   New characters start in plain peasant clothes. Up to 8. Characters made
   before customization keep their old mail and plate. Other players see
   you as you made yourself.
2. **Character**: **Play** (or **Continue** once it has a save), **Join other
   game**, **Delete character**.
3. **Join other game**: paste the invite code the host sent you (Ctrl+V,
   or the Paste code button), press Join, then copy the reply code it
   makes and send that back to the host.

In game, **P** (or **Start**) opens the pause menu: Resume, Save game, Quit
to title. The game also saves on its own every 20 seconds and when the tab
is hidden or closed. A save holds where you stand and look, your view, the
weapon in hand and your health, stamina and mana. Saves live in this
browser's local storage, so they stay on this device and browser.

Menus: arrows or WASD and Enter / Esc, the mouse, or the gamepad (D-pad or
left stick, A pick, B back, X delete a letter, Start OK).

## Playing together

Every browser gets its own player id the first time the game opens (four
letters and two digits, like `hyst15`; shown top right on the title menu).

Hosting, from the pause menu (P / Start) → **Multiplayer**:

- **Go public**: your game shows up for everyone on their **Join other
  game** page. Someone asking to join gets you an **Accept / Decline**.
- **Invite a character**: type `playerid/character`, e.g. `hyst15/saud`.
  The invite shows on that character's **Join other game** page; picking it
  joins straight away.
- **Players**: who's in, with **Kick**.

Joining: pick your character → **Join other game** → pick an invite or a
public game.

Joiners walk around in the host's world and everyone sees everyone move,
swing, aim and block; the host runs the NPCs. For now hits only count in
your own world (a joiner can't hurt anyone and can't be hurt), and nothing
is saved to a joiner's character while joined.

How it's wired: a tiny lobby server (`server/`, a Cloudflare Worker) only
passes the short "here's a public game / you're invited / let me in"
messages and helps the browsers connect; the game itself then runs straight
between the browsers (WebRTC). Google's public STUN server tells each
browser its own internet address. Some strict networks block direct
connections.

The lobby server deploys itself (`.github/workflows/deploy-lobby.yml`)
when `server/` changes on main, using the repository secrets
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. To run it locally:
`cd server && npx wrangler dev`, then open the game with
`?lobby=ws://localhost:8787` (add `&pid=someone` for extra tabs).

## Controls (test scene)

Click the game screen to capture the mouse; press Esc to let it go.

| Key            | Action                                             |
|----------------|----------------------------------------------------|
| W A S D        | Move and strafe                                    |
| Mouse          | Look around                                        |
| Arrow keys     | Fallback: up/down move, left/right turn            |
| Shift          | Run (uses stamina)                                 |
| V              | Cycle views: 1 first person, 2 shoulder (locked, turns with the mouse), 3 free third person |
| Left click / F | Use the weapon; depends on its type (below). Aiming from view 3 moves the camera to the shoulder until you're done |
| Right click    | Hold to block. While aiming or firing, cancels that instead |
| Q / mouse wheel | Switch weapon: sword, bow, flame glove, bare hands |
| 1              | Toggle vertex jitter (snap to whole pixels)        |
| 2              | Toggle affine texture mapping (off = perspective-correct) |
| 3              | Toggle distance fog                                |
| 4              | Toggle ordered dither + 15-bit colour              |
| P              | Pause menu (resume, save, quit to title)           |

The **Full screen** button under the game fills the screen with it, kept at
4:3 with black bars. Esc or the ✕ in the corner leaves. On iPhone, where
browsers can't truly go full screen, it fills the browser window instead
(turn the phone sideways; adding the page to the home screen hides Safari's
bars too).

### Gamepad

Any standard pad (Xbox, PlayStation, ...). Press a button once after the
page opens so the browser shows the pad to the game.

| Pad              | Action                                         |
|------------------|------------------------------------------------|
| Left stick       | Move (analogue: a half push walks slowly)      |
| L3 (click left stick) | Run, until you let go of the stick        |
| Right stick      | Look                                           |
| R3 (click right stick) | Cycle views (same as V)                  |
| RT               | Same as left click (hold, release and double-press all work the same) |
| LT               | Same as right click (block / cancel)           |
| D-pad left/right | Previous / next weapon                         |
| Start            | Pause menu                                     |

## Weapons

Every weapon has a type, which decides how left click works:

| Type        | Weapon      | Left click |
|-------------|-------------|------------|
| Melee       | Sword, bare hands | Click to swing (or punch, alternating fists); click late in a swing to chain the next |
| Single shot | Bow         | Hold to draw and aim, release to shoot one arrow |
| Rapid shot  | Flame glove | Hold to aim. Releasing alone does not fire. Release and press again within 0.15 s to start breathing fire; it keeps going until you release or right click |

Weapons are listed in `src/weapons.js`; a new weapon of an existing type is
one more entry there.

## Combat

You and every NPC have health, stamina and mana (bars bottom left for you;
a small bar over an NPC that's been hurt lately or is fighting).

| | Damage | Cost |
|---|---|---|
| Sword | 25 per hit | 14 stamina per swing |
| Bare hands | 9 per punch | 6 stamina per punch |
| Bow | 12 (quick shot) to 45 (full draw) | free |
| Flame glove | 11 every 0.35 s (about 31 a second) | 20 mana a second |

NPCs deal 60% of these. Running costs 11 stamina a second. Stamina comes
back at 24/s after 0.8 s, mana at 9/s after 1.2 s, health at 1.5/s after
8 s without being hit. Run stamina or mana dry and that pool is locked
(the bar blinks) until it refills to 25 / 20.

Blocking (hold right click) stops blows from the front (within about 70
degrees): 85% of a melee hit, all of an arrow, 60% of fire. Each point
stopped costs 0.9 stamina; without enough, the guard breaks for 1.2 s.

At 0 health you fall, YOU DIED shows, and you get up at the spawn point
5 s later. NPCs fall and lie there, sink away after 12 s, and a replacement
of the same kind (with a new random weapon) walks in 20 s after the death.

NPCs come in three kinds, told apart by their headband:

| Kind | Band | Health | When hit | Attacks |
|---|---|---|---|---|
| Weak | none | 60 | Staggers, then runs away from whoever hit it (6 s, or until 14 m off) | Never (carries no weapon) |
| Defensive | gold | 100 | Turns on whoever hit it | Only after being hit |
| Hostile | red | 100 | Turns on whoever hit it | The player on sight (12 m, roughly in front, not behind a wall) |

Every defensive and hostile NPC gets a random weapon (sword, bow, flame glove or bare hands) and
uses it like you do. Fighters sometimes block your swings, chase you
(you can outrun them), and give up if you get 22 m away or stay out of
sight for 8 s. Hits land on anyone, so an NPC's stray arrow or flame can
start a fight between NPCs.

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
- `src/flames.js`: the glove's fire (additive flame sprites, warm light, burning whoever it touches; an optional bright line, unused for now)
- `src/combat.js`: health, stamina and mana, blocking, and what a hit does
- `src/hud.js`: bars, NPC health bars, the hurt flash and the death screen, drawn straight into the frame
- `src/collide.js`: ground-plane collision shared by the player and NPCs
- `src/character.js`: humanoid characters built from code (bone hierarchy, painted texture atlas, idle, walk and run animation)
- `src/npc.js`: NPCs: wandering, watching you, their three temperaments, fighting with any weapon, dying and being replaced
- `src/main.js`: game loop, HUD and effect toggles
