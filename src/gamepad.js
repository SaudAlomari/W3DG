// Gamepad input (the browser's Gamepad API, "standard" button layout, so an
// Xbox or PlayStation pad, or most others, works the same way).
//
//   Left stick      move (how far you push it is how fast you go)
//   L3 (click it)   run, until the stick is let go (or click again to walk)
//   Right stick     look / turn the camera
//   R3 (click it)   cycle views (same as V)
//   RT              left mouse: use the weapon. Hold, release, double-press
//                   all work exactly like the mouse button (see weapons.js)
//   LT              right mouse: block, or cancel an aim
//   D-pad left/right  switch weapon (previous / next)
//   Start           game menu (open / close)
//   Select (Back)   pause
//   A               talk / read / open / go in (whatever the prompt says)
//
// In the game menu: LT / RT switch tabs, Start or B closes it, Select
// pauses. You don't move or fight while it's open. On the map, R3 zooms
// (2x, 3x, 1x), the right stick moves the view, the left stick moves a
// cursor (the view follows it at the edges) and A puts a waypoint under
// it (A on the waypoint takes it away).
//
// Talking (talk.js): D-pad or left stick up / down picks (the list
// scrolls along), A chooses, B leaves; Start / Select bring the game
// menu / pause up over the talk, which comes back when they close.
//
// Browsers only reveal a pad after a button on it is pressed while the
// page is open, so press any button first.
//
// The pad is polled once a frame from main.js. Buttons turn into the same
// press/release calls the mouse makes on the player, only on the frame they
// change, so the weapon controllers can't tell which device you used.

// Standard-mapping button indices.
const A = 0, B = 1, LT = 6, RT = 7, SELECT = 8, START = 9, L3 = 10, R3 = 11, UP = 12, DOWN = 13, LEFT = 14, RIGHT = 15;

const DEAD = 0.18;       // stick dead zone (pads rest a little off centre)
const LOOK_YAW = 3.2;    // radians per second at full right-stick tilt
const LOOK_PITCH = 2.2;
const MAX_PITCH = 1.45;  // same as the mouse limit in player.js
const MAP_PAN = 160;     // map pixels per second at full right-stick tilt
const CURSOR = 90;       // map cursor, pixels per second at full left-stick tilt
const REPEAT = 0.22;     // seconds between steps holding the left stick up / down in a list
// Analogue triggers count as pressed above PRESS and released below LET_GO,
// so a trigger resting near the line doesn't flicker on and off.
const PRESS = 0.5, LET_GO = 0.3;

// Dead zone on the stick as a whole (not per axis, which makes diagonals
// sticky), with the rest rescaled so movement still starts from zero.
function stick(x, y) {
  const m = Math.hypot(x, y);
  if (m < DEAD) return [0, 0, 0];
  const k = Math.min(1, (m - DEAD) / (1 - DEAD));
  return [x / m * k, y / m * k, k];
}

export class Gamepad {
  constructor() {
    this.held = new Set();  // buttons held last frame
    this.connected = false; // a pad has been seen
    this.name = '';
    this.sprint = false;    // L3 toggled run on
    this.repeat = 0;        // left stick held up / down in a list: seconds to the next step
  }

  // Left stick up / down as list steps (-1 / 1, or 0): one step when pushed,
  // then more while it's held.
  listStep(p, dt) {
    const y = p.axes[1] ?? 0;
    if (Math.abs(y) < 0.6) { this.listHeld = false; return 0; }
    if (!this.listHeld) { this.listHeld = true; this.repeat = 0.4; return Math.sign(y); } // a longer wait before repeating
    this.repeat -= dt;
    if (this.repeat > 0) return 0;
    this.repeat = REPEAT;
    return Math.sign(y);
  }

  // The first standard pad plugged in (or any pad, failing that).
  pad() {
    const pads = navigator.getGamepads?.() ?? [];
    let any = null;
    for (const p of pads) {
      if (!p || !p.connected) continue;
      if (p.mapping === 'standard') return p;
      any ??= p;
    }
    return any;
  }

  // Read the pad and drive the player. `on` has callbacks for things that
  // belong to main.js: on.view() cycles the camera, on.pause() pauses,
  // on.menu() opens / closes the game menu, on.tab(±1) switches its tab,
  // on.mapZoom() / on.mapPan(dx, dy) work the map.
  // `inMenu`: the game menu is open.
  // `talking`: a conversation is up (talk.js): the D-pad picks, A
  // chooses, B leaves.
  update(dt, player, on, paused, inMenu = false, talking = false) {
    const p = this.pad();
    this.connected = !!p;
    if (!p) {
      this.release(player);
      return;
    }
    this.name = p.id;
    const now = this.read(p);
    const prev = this.held;
    const pressed = (i) => now.has(i) && !prev.has(i);
    const released = (i) => !now.has(i) && prev.has(i);

    if (pressed(SELECT)) on.pause();
    if (paused) {
      // Only Select counts while paused; other buttons are looked at again
      // on resume, so a trigger let go during the pause still lets go.
      if (now.has(SELECT)) this.held.add(SELECT); else this.held.delete(SELECT);
      player.padMove = null;
      return;
    }
    this.held = now;

    if (inMenu) {
      // The game menu: the player was let go of when it opened (main.js),
      // so the buttons only work the menu.
      player.padMove = null;
      this.sprint = false;
      if (pressed(SELECT)) return;
      if (pressed(START) || pressed(B)) on.menu();
      else if (pressed(LT)) on.tab(-1);
      else if (pressed(RT)) on.tab(1);
      else if (pressed(R3)) on.mapZoom();
      else if (pressed(UP)) on.menuMove?.(-1);
      else if (pressed(DOWN)) on.menuMove?.(1);
      else if (pressed(A)) on.menuPick?.();
      // Push the stick the way you want to look: the map slides the other way.
      const [lx, ly, l] = stick(p.axes[2] ?? 0, p.axes[3] ?? 0);
      if (l) on.mapPan(-lx * l * MAP_PAN * dt, -ly * l * MAP_PAN * dt);
      // Left stick: the map's cursor (in a list, up / down).
      const [cx, cy, cl] = stick(p.axes[0] ?? 0, p.axes[1] ?? 0);
      if (cl) on.mapCursor?.(cx * cl * CURSOR * dt, cy * cl * CURSOR * dt);
      const d = this.listStep(p, dt);
      if (d) on.menuMove?.(d);
      return;
    }
    if (pressed(SELECT)) return;
    if (talking) {
      player.padMove = null;
      const d = this.listStep(p, dt);
      if (pressed(UP) || d < 0) on.talkMove(-1);
      else if (pressed(DOWN) || d > 0) on.talkMove(1);
      else if (pressed(A)) on.talkPick();
      else if (pressed(B)) on.talkClose();
      else if (pressed(START)) on.menu(); // the game menu over the talk
      return;
    }
    if (pressed(START)) { on.menu(); return; }
    if (pressed(A)) on.use?.();

    // Triggers: exactly the mouse buttons.
    if (pressed(RT)) player.primaryDown();
    if (released(RT)) player.primaryUp();
    if (pressed(LT)) player.secondaryDown();
    if (released(LT)) player.secondary = false;
    if (pressed(LEFT)) player.switchWeapon(-1);
    if (pressed(RIGHT)) player.switchWeapon(1);
    if (pressed(R3)) on.view();

    // Left stick: move. Up on the stick is negative y.
    const [mx, my, m] = stick(p.axes[0] ?? 0, p.axes[1] ?? 0);
    if (pressed(L3)) this.sprint = !this.sprint;
    if (m === 0) this.sprint = false;
    player.padMove = m ? { fwd: -my, side: mx } : null;
    player.padRun = this.sprint;

    // Right stick: look. lx/ly are already scaled by the tilt l, so
    // multiplying by l again gives a squared curve: fine aim near the
    // centre, full speed at the edge.
    const [lx, ly, l] = stick(p.axes[2] ?? 0, p.axes[3] ?? 0);
    if (l && player.alive) {
      player.yaw -= lx * l * LOOK_YAW * dt;
      player.pitch -= ly * l * LOOK_PITCH * dt;
      player.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, player.pitch));
    }
  }

  // The buttons down on pad `p` now. Triggers use the analogue value with
  // hysteresis; others are plain.
  read(p) {
    const now = new Set();
    p.buttons.forEach((b, i) => {
      const v = typeof b === 'object' ? b.value : b;
      const down = (i === LT || i === RT)
        ? v > (this.held.has(i) ? LET_GO : PRESS)
        : (typeof b === 'object' ? b.pressed : v > 0.5);
      if (down) now.add(i);
    });
    return now;
  }

  // Back in the game from a menu: buttons held right now (the Select that
  // closed the pause menu, say) don't count as fresh presses. The triggers
  // are left out so one held on the way back still works as usual.
  sync() {
    const p = this.pad();
    if (!p) return;
    const now = this.read(p);
    for (const i of now) if (i !== LT && i !== RT) this.held.add(i);
  }

  // The pad went away: let go of anything it was holding.
  release(player) {
    if (this.held.has(RT)) player.primaryUp(true);
    if (this.held.has(LT)) player.secondary = false;
    this.held.clear();
    this.sprint = false;
    player.padMove = null;
    player.padRun = false;
  }
}
