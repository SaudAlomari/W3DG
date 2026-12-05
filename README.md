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
straight to your worlds; **Log out** is under the world list. Type
straight into the boxes, tap a box on a phone for its keyboard, or press A
on a gamepad for the letter grid.

Accounts live in Cloudflare R2 (bucket `w3dg-accounts`), behind the same
Worker as the lobby (`server/accounts.js`). Passwords are stored only as
salted PBKDF2-SHA256 hashes; logins are random session tokens. There is no
email check yet. Worlds, characters and saves live there too (see
Worlds below).

Roles: every account is a player, except the very first account ever
registered, which the server makes admin (once; shown as ADMIN next to the
username). Nobody can ask for admin through the API.

New accounts wait for an admin: they can't log in until approved. Admins
see **Admin controls** next to Log out: **Users** → **Pending signups**
(approve or reject) and **Registered users** (ban / freeze, which also logs
them out everywhere, unfreeze, or delete). The server checks every admin
action itself, and refuses them on admin accounts, so admins can't lock
themselves out.

## Worlds

After logging in you **choose a world**: the worlds you own and the ones
you've been invited into, and **+ Add world**. Each account can own **2
worlds**. Characters made before worlds existed are gone.

1. **Add world**: name it, then make your character for it straight away
   (a name, then how they look: skin, hair style and colour, beard, eyes,
   scar, build, height and tunic colour, or RANDOM; new characters start
   in plain peasant clothes).
2. **The world page** shows its name and **world id**, with **Play** /
   **Continue**, and for the owner **Invite user** (type their username),
   **Members** (remove someone; their character there goes) and **Delete
   world**. Others get **Leave world**.
3. **Invited**: the world shows up in your list as *invited by ...*.
   **Join world** asks you to make a character for that world, then puts
   you in.

Your character in a world is saved **inside that world**, on the owner's
account, on the server. You only get it back by going into that world
again, and each world you play has its own character for you.

In game, **P** (or gamepad **Select**) opens the pause menu: Resume, Invite user
(owner), Players, Settings, Save game, Quit to worlds. The game also saves
on its own every 20 seconds and when the tab is hidden or closed. A save
holds where you stand and look, your view, the weapon in hand and your
health, stamina and mana, what's in your bag, the map you've explored and
the inn you last slept at. What players change in the world itself (who's
dead, curses lifted, hoards emptied) is saved once for the whole world
(see *Saving the world* below).

**Tab** (gamepad **Start**, or the ☰ touch button beside ❚❚) opens the game
menu: tabs along the top for CHARACTER, BAG and MAP. Switch tabs with Q / E or the left / right
arrows, LT / RT on a gamepad, or by clicking or tapping a tab. Tab, Esc,
Start, B or the ✕ closes it. On the map, zoom from 1x to 3x with the mouse
wheel, two fingers, + / -, or R3 on the pad (2x, 3x, back to 1x); zoomed
in, drag with the left button or a finger, or push the right stick, to
move round. You're the small triangle pointing the way you face. The world never stops for the game menu (even
on your own): you stand still while it's open and can still be attacked.

**Waypoint**: on the map, right click (or hold a finger still on it for
half a second, or on a gamepad move the + cursor with the left stick and
press A) to put a yellow flag down there. The same on the flag takes it
away, and so does getting there. It's kept in your save. The space right
of the map says how far it is and which way.

**Compass**: top right, a small dial that turns with you (up is the way
you're looking; N in red). The places you know of within 600 m are dots
where they lie (dim: only heard of), with the name of the one most nearly
ahead under it, and your waypoint is a yellow diamond (held on the rim when
it's further off) with how far it is.

Menus: arrows or WASD and Enter / Esc, the mouse, or the gamepad (D-pad or
left stick, A pick, B back, X delete a letter, Start OK).

## Playing together

A world is open whenever any of its members is in it; **the owner doesn't
need to be online**. The first member to go in runs it (the host: their
browser runs the NPCs). Everyone going in after that joins them
automatically, no accepting needed: the server only lets members in. If
the host leaves, everyone else is dropped for a moment and goes straight
back in, and one of them takes over running the world.

Everyone sees everyone move, swing, aim and block. The NPCs see, chase and
hit every player, guests included. A guest's blows, arrows and fire on
the host's hostile NPCs are sent to the host's browser, which works them
out, and what a guest kills is theirs. Everyone sees everyone's arrows
fly and fire burn (players' and NPCs'), an NPC a guest talks to stops and
faces them, and guests see NPC health bars. Dungeons and sky islands are
shared too: the host runs the dead inside for whoever is in there, so
players who go down together fight the same monsters, and once nobody is
left inside it goes back as it was. Players can't hurt each other. Every
player, host or guest, saves their own character into the world.

**Pausing with others:** the world only stops when *every* player in it
is in the pause menu. While anyone is still playing it keeps going, and
whoever is in the pause menu is still standing there and can be attacked
(the pause menu warns you: *others are still playing*). On your own, the
pause menu stops the world as before.

How it's wired: the server (`server/`, a Cloudflare Worker) keeps the
accounts and worlds in R2 and checks every request: only members can read
a world or save into it, each member only writes their own character, and
only the owner invites, removes or deletes. Its lobby part keeps track of
who is running each world and passes the short "let me in" messages that
set up a direct connection; the game itself then runs straight between
the browsers (WebRTC). A public STUN server tells each browser its own
internet address. Many mobile networks block direct connections, so the
server can also hand out Cloudflare TURN relays (`GET /turn`): give the
worker the secrets `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` (a TURN key from
the Cloudflare dashboard, Realtime > TURN Server). Without them it falls back
to direct connections only.

Dropped connections: browsers ping the lobby every 5 s and each other
every second. A host that goes quiet (lost signal, a frozen background tab)
is let go of after a few seconds, and the others take the world over;
going in gives up after 50 s at most, with the reason and a RETRY.

The server deploys itself (`.github/workflows/deploy-lobby.yml`) when
`server/` changes on main, using the repository secrets
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. To run it locally:
`cd server && npx wrangler dev`, then open the game with
`?server=http://localhost:8787&lobby=ws://localhost:8787`. Each player
needs their own browser (or private window), since the login is kept per
browser.

## The world

Every world is grown from its seed, so everyone in it walks the same land.
It's about 4 km across, ringed by mountains. First the **world map** is
worked out (`src/worldmap.js`):

- **Regions**: 7 to 9 named lands (*Ashland*, *The Crow March*...), with
  wandering borders.
- **Rivers** run downhill from the hills into the lakes and marshes, wider
  the more land drains into them, always shallow enough to wade. Where
  a river has nowhere lower to go, there's a lake.
- **Places**, each with a name: 2 or 3 walled **cities**, 12 **villages**,
  8 **ruins**, 6 **dungeons** and 4 **stone circles**.
- **Roads** join the cities and villages along the easiest ground, with
  wooden **bridges** where they cross a river.

The land is then made in 16 m chunks round you as you go: roads levelled
and laid in dirt, river channels cut and filled, and level ground for each
place with its buildings on it (`src/village.js`).

### Towns

Each town is built to suit its land and its trade. Meadow towns are timber
and plaster under thatch, forest towns log-built, highland towns stone
under slate, marsh towns weathered wood. A town lives by farming (fields
round it, barns, a mill and granary), fishing, mining, logging or trade
(stalls, a hall), and that decides some of what's in it. Hamlets are a
few cottages; big villages get a palisade and a watchtower; cities have
a wall and gates, a keep with a lord, barracks, a cathedral, townhouses
and a market. Every town has a tavern, a well and **signposts** at its
roads naming where each goes. You can walk into the buildings.

### People

Everyone in a town is worked out from the seed (`src/people.js`): a name
and family, age (children, adults, elders), sex, wealth, a job (farmer,
smith, innkeeper, priest, guard, merchant, lord...), a home and a bed, a
workplace, a good or bad heart, and what they wear. Through the day they
follow a routine (`src/life.js`): up at dawn, to work, to the square or the
tavern, home to bed; guards walk their rounds and some keep the night
watch; rain sends folk indoors. Asleep in bed they lie still: they don't
turn to look at you, don't talk, and don't see anything (a hostile one
won't spot you). Only a blow wakes them, and then they act on it the way
their temper says (the weak run, fighters turn on you). Only the people near a player are walking
about at any time (`src/society.js`), so a town costs nothing until you're
in it. The temper rules still hold: children and most townsfolk are weak
and run when hit, fighters (guards, smiths, hunters) are defensive.
Hurting townsfolk is a crime: the town's guards come for you, and know
you on sight for a game day (and nobody will talk to you). The dead stay
dead for 3 game days, then someone new moves in. Some ruins have a band of
**outlaws** camped in them (red headbands, hostile).

**E** (gamepad **A**, or the touch **USE** button) talks to whoever's in
front of you: who they are, the way to a place (a bad sort might send you
the wrong way), news and rumours, whether they've seen any travellers (the
other players), and with traders, smiths, innkeepers and priests, **TRADE**
(buy and sell) and, at the inn, **A BED FOR THE NIGHT** (heals you, and you
wake there after dying). E also reads a signpost.

The choices are tall rows (easy to tap). About half of them show at once:
the list scrolls as you move down it (W / S, arrows, D-pad or left stick),
with the mouse wheel over it, or by swiping it with a finger. A bar on the
right shows where you are in it.

### Sleeping, tents and horses

From **sunset (18:00) to sunrise (06:00)** you can sleep: E at any bed
that nobody in town sleeps in (a dead person's bed is free; anyone else's
just says whose it is), or in your tent. The screen goes dark and the night
passes: you wake at sunrise, rested (health, stamina and mana full). With
others in the world, **the night only passes once everyone in it is
asleep** (it says how many are); until then you lie there, and E gets you
up again. A blow wakes you. In a bed in town something hostile can still
find you; in a tent, nothing can. The world's clock is then that much
further on for good (it's kept with the world's changes). The MAP tab
shows the time of day and whether you can sleep yet.

A **tent** (traders, merchants and innkeepers sell them) is pitched from
the BAG wherever you stand on open ground, outdoors. E at it: **SLEEP IN
IT** or **PACK IT UP** (back into your bag). One tent up each; it stays
where you left it, and everyone in the world sees it.

A **horse** (stablehands, traders and merchants, 120 coins) follows you
about: walking close behind, trotting or galloping to catch up, and
turning up beside you if it gets left far behind. It won't come indoors,
down a dungeon or up to a sky island: it waits outside and comes on when
you come out. E at it: **RIDE**, **WAIT HERE** / **FOLLOW ME**. It's kept in your
save, and the others in the world see it (your browser runs it and sends
where it is with your pose).

**Riding** (your own horse only): up in the saddle, the same controls
steer it (WASD, the left stick, the touch stick). It turns towards the way
you push and trots; run (Shift, L3, RUN) gallops, which costs the horse,
not your stamina. In first person (view 1), the shoulder view (2), or
while aiming a bow or the glove in any view, it faces where you look and
strafes: sideways at a bit over half pace, backwards at a walk. It still won't go under a roof. E (A, the USE button)
gets you down beside it; so does falling, going down a dungeon, or being
carried off. From the saddle only the bow and the flame glove work: no sword or fists (blocking still does). Everyone sees you riding
(your pose says so).

### Finding your way

You start in a village picked at random, knowing nothing else. The map
(**M**) is blank parchment except where you've walked (`src/knowledge.js`).
Places you've seen show with their names; places you've only heard of
(from a signpost, someone's directions, a rumour) blink with a "?". A
trader sells **maps** of a region, which fill in all its land and places.
Friends start in different villages and have to ask round to find each
other.

### Bag

The BAG tab holds your coins (15 to start) and things: bread, stew and ale,
healing draughts, mana tonics, holy water, torches, tents, maps, and what you take
off the things you kill (pelts, silk, bone charms, rings, void shards...),
which traders buy. Use things from there.

### Dangers and secrets

Each land has its own monsters (`src/monsters.js`), which turn up away
from towns, more at night: **wolves** in packs on the heath and in the
woods (on open meadow only at night), **giant spiders** in the forest at
night, **ghouls** in the marsh. They come looking for you.

- **Dungeons**: E at the iron door goes down into its halls (`src/pocket.js`),
  different in each: a maze of stone rooms, torches here and there,
  pillared halls, tombs, the dead and spiders waiting, and in the hall
  furthest from the stairs, the dead lord and his hoard. A hoard can be
  emptied once, for everyone. Players who go down the same door are in
  the same halls with the same dead.
- **Cursed ruins**: the air goes red, it saps you while you stay, and at
  night skeletons rise there. Holy water (from a priest), used there from
  the bag, lifts the curse for good.
- **Rifts**: on some nights a violet tear hangs in a ring of standing
  stones, watchers drift out of it breathing fire, and stepping through
  it takes you to another ring somewhere else.
- **Sky islands**: rarely, land floats in the sky. A stone on the ground
  below glows at night; touch it and you're up there.
- **The sky**: alone at night in open country, far from towns, now and
  then a light comes down. You wake up miles away with something strange
  in your bag.

Townsfolk's rumours (ANY NEWS?) are how you hear of all of it.

### The ancient ruins and their lords

How the game ends (`src/ancients.js`, built in `src/ancientbuild.js`).
Every world has **three ancient ruins**, one of each kind, placed by the
seed far out in the wilds: **the Obsidian Stair** (black glassy stone, a
stepped pyramid and obelisks), **the Sun Court** (gold sandstone, a ring
of columns and a great carved disc) and **the Root Gate** (mossy arches,
roots, a giant stone head). Each has a carved stone and an altar in its
own old letters.

- **Reading**: READ THE INSCRIPTION shows letters nobody knows. Each
  ruin's tongue is in one book (BOOK OF THE OBSIDIAN TONGUE...), sold by
  the priest of one town (picked by the seed, 120 coins). Use it from the
  BAG and you can read that tongue for good. Rumours tell where the ruins
  are and which priest has which book.
- **The recipe**: what the stone says: who sleeps there, and what to lay
  on the altar to wake them, for example *4 BONE CHARMS, 3 SPIDER SILK
  AND 3 HEALING DRAUGHTS*. Two things from monsters (only ones that world
  has: wolf pelts, spider silk and bone from dungeons, ghoul teeth if
  there's marsh, void shards if there are standing stones, rings if
  outlaws camp in a ruin) and one a shop sells.
- **Summoning**: with all of it in your bag, SUMMON THE ANCIENT LORD at
  the altar. It's taken, the lord rises in the ring and a **wall of
  light** stands up round it: whoever is inside, or walks in, can't get
  out until the fight ends. The lords are **the Hollow King** (a giant
  armoured skeleton with a great blade), **the Ash Prophet** (breathes
  fire) and **the Mother of Webs** (a giant spider); each calls up its own
  kind now and then. Its health shows along the bottom of the screen.
- **Won**: everyone inside gets the lord's trophy and 150 coins. The kill
  is kept for the whole world, for good (its altar goes cold).
- **Lost**: nobody alive left inside (dying is a dream: you wake far
  away) and after a few seconds the lord sinks back and the wall falls.
  The offering is gone, unless your dream gives it back.

Once all three are dead, something notices... (the Supreme Lord comes
later).

### Saving the world

The land, its towns and people all come from the seed, so a world's save
only holds what players changed (`src/changes.js`): who's been killed and
when, which curses were lifted, which hoards emptied, which ancient lords
are dead, where everyone's
tent stands, and how far the clock has been moved on by sleeping. Whoever is running
the world keeps it, passes it to everyone who joins, and saves it to the
server (`wchanges/<world id>` in R2, beside the world) every 30 s or so
when something changed; guests send their changes to them.

## Admin: the command block

Admins get a **COMMAND BLOCK** in the pause menu: type a command and
Enter (or RUN; on a gamepad, A on the box for the letter grid, which has
the brackets). Commands, upper or lower case:

- `help()`: lists the commands.
- `addGold(n)`: gives you n coins (a negative n takes them).
- `ghost(username)`: switches ghost mode on or off for that player (in
  the world with you), or `ghost()` for yourself. A ghost goes through
  anything, the NPCs and monsters can't see them, and they fly: forward
  is wherever the camera looks, up and down included (Space goes straight
  up, C straight down). For someone else, the command goes through
  whoever runs the world, and their browser asks the server
  (`GET /auth/role`) that the sender really is an admin before obeying.
- `ancients()`: for testing the ancient lords: you can read all three
  old tongues, every lord's offering goes in your bag, and the three ruins
  go on your map.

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
| P              | Pause menu (resume, invite, players, save, quit to worlds) |
| Tab            | Game menu (character, bag, map); Q / E switch tabs |
| M              | Game menu on the map tab                           |
| E              | Talk, read a signpost, open, go in (whatever's in front of you); on your horse, get down |
| Right click (map) | Put down / take away the waypoint                 |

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
| Start            | Game menu (LT / RT switch tabs, B closes)      |
| Select (Back)    | Pause menu                                     |
| A                | Talk, read, open, go in (what the prompt says); in a conversation, choose; on the map, put down / take away the waypoint at the + |
| Left stick (map) | Move the map's + cursor (the map follows it at the edges) |

## Weapons

Every weapon has a type, which decides how left click works:

| Type        | Weapon      | Left click |
|-------------|-------------|------------|
| Melee       | Sword, bare hands | Click to swing (or punch, alternating fists); click late in a swing to chain the next |
| Single shot | Bow         | Hold to draw and aim, release to shoot one arrow |
| Rapid shot  | Flame glove | Hold to aim. Releasing alone does not fire. Release and press again within 0.15 s to start breathing fire; it keeps going until you release or right click |

Weapons are listed in `src/weapons.js`; a new weapon of an existing type is
one more entry there.

## Arms and armour

You own your weapons and armour now (`src/gear.js`). Every new character
starts with a **shortsword** and a **padded jacket**; anything better is
bought. Q / the wheel / the D-pad switch between the weapons you own (and
bare hands). In the game menu's BAG, your arms and armour come first: pick
one to take it in hand or put it on (again to put it away / take it off).

| Thing | Sold by | Price | Notes |
|-------|---------|-------|-------|
| Shortsword | any smith | 12 | 14 damage, short reach |
| Arming sword | any smith | 70 | 25 damage |
| Longsword | city smiths | 170 | 36 damage, long reach, slow |
| Hunting bow | city traders | 60 | |
| Flame glove | city traders | 240 | |
| Padded jacket | any smith | 15 | 12% less hurt |
| Leather jerkin | smiths, city traders | 55 | 22% less hurt |
| Mail hauberk | any smith | 140 | 35% less hurt |
| Plate harness | city smiths | 320 | 50% less hurt |

Prices go up with a greedy or wicked shopkeeper. Every town has a smith.

**Wear.** Each blow a weapon lands, each arrow and each second of fire wears
it a point; each hit you take wears your armour. The BAG shows how much is
left (100% = as new). A thing worn down to 0% still works, at 10% of its
strength, until a smith mends it (**MEND MY GEAR**, cheaper the less worn).
Smiths and traders also buy arms and armour you aren't holding or wearing.
Dying puts your gear back as it was when you last woke, wear and all.

**Men and women.** The NEW CHARACTER page starts with BODY: MALE or FEMALE.
Every armour has a man's and a woman's cut of the same thing: on a woman it
is full length, down to the ankles, with full sleeves, and plain clothes are
a long dress with long sleeves. Anyone can pick the COVERED hair (a linen
coif). Characters from before this are male, with the starting kit.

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

At 0 health you fall, YOU DIED shows, and 5 s later you wake up as if it
was all a dream: back where you last woke from a night's sleep, with exactly
what you had then (coins, bag, weapon, horse, tent, inn). Anything used,
sold, bought or found since is undone. Each wake at sunrise writes this
respawn save; a character who never slept uses how they were when they
first came in. What you learned (map, rumours), the world's clock, other
players and the world's changes are not rewound. NPCs fall and lie there, sink away after 12 s, and a replacement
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
- `src/terrain.js`: the land of a world, made in chunks round you (heights, biomes, water, what grows, the buildings), and what you can bump into
- `src/noise.js`: seeded noise shared by the land and the map
- `src/worldmap.js`: the world map from the seed (regions, rivers, lakes, places, roads, bridges)
- `src/names.js`: names for places and regions
- `src/village.js`: buildings and props made of blocks, and how each kind of place is laid out
- `src/mapview.js`: the map on screen (M)
- `src/naturetex.js`: textures for the outdoors and the villages
- `src/sky.js`: day and night, rain and storms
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
- `src/people.js`, `src/life.js`, `src/society.js`: the people of each town, their days, and bringing them to life round the players
- `src/talk.js`, `src/items.js`, `src/knowledge.js`: talking and trading, the bag, what you know of the map
- `src/secrets.js`, `src/monsters.js`, `src/beasts.js`, `src/pocket.js`, `src/wonders.js`: the world's dangers and secrets, monsters and their bodies, dungeons and sky islands, and the strange things out there
- `src/ancients.js`, `src/ancientbuild.js`, `src/ancienttex.js`: the three ancient ruins, their books, recipes and lords, and the walled fights
- `src/changes.js`: what players changed in the world (the world's save)
- `src/horse.js`, `src/tent.js`: horses (their bodies, following you, being ridden, other players' horses) and tents
- `src/compass.js`: the compass, top right
- `src/worlds.js`: talking to the server about worlds and the characters in them
- `src/main.js`: game loop, HUD and effect toggles, going into a world (hosting or joining)
