// Touch controls for phones and tablets: an on-screen stick and buttons laid
// over the game (or out in the black side bars, in full screen on a phone
// held sideways, where there's room).
//
//   Left side
//     Stick         touch anywhere in the left half and drag: move. The stick
//                   comes to where your thumb lands. Any push past a small
//                   dead zone goes full speed (like WASD), in the
//                   direction you push.
//     ❚❚ (top left) pause menu
//     ☰  (beside it) game menu (open / close). While it's open only ❚❚ and
//                   ☰ stay; tap the menu's tabs on the screen itself.
//
//   Right side
//     Drag          anywhere in the right half that isn't a button: look
//     ATTACK        same as left mouse. Melee: tap to swing.
//                   Bow / flame glove: hold to aim and, while holding, drag
//                   to aim (the button follows your thumb). Let go to shoot
//                   the bow. Flame glove: let go and quickly press again to
//                   start breathing fire; hold to keep going.
//                   The glove's button waits where you let go of it for
//                   that 0.15 s, so the second press lands on it.
//                   While aiming, an ✕ appears top right: drag onto it and let go to
//                   cancel the shot.
//     BLOCK         hold to block (same as right mouse); drag it to look
//     RUN           on / off (goes off when you let go of the stick)
//     weapon name   next weapon
//     VIEW          cycle views (same as V)
//     USE           talk / read / open / go in: only there when something
//                   is in front of you, named for what it does
//   While ATTACK is held with the bow or glove (or waiting for the glove's
//   re-press), BLOCK, RUN, weapon and VIEW are hidden and do nothing.
//
// Pause menu > SETTINGS can turn them on or off on any device and move the
// right-hand buttons in from the right and bottom edges (settings.js).
// Switched off, touching the screen in game shows just ❚❚ and ☰ for 3 seconds.
//
// Only shown on touch screens (and only in game, not over the menus, which
// you just tap). Everything turns into the same calls the mouse and the
// gamepad make on the player, so the weapons can't tell the difference.

const LOOK = 0.0065;       // radians per CSS pixel dragged on the look area
const AIM_LOOK = 0.0045;   // finer while dragging the attack button to aim
const MAX_PITCH = 1.45;    // same as the mouse limit in player.js
const DEAD = 0.12;         // stick dead zone, as a share of its reach
const PAUSE_SHOWS = 3000; // ms the lone ❚❚ stays after a touch, with the controls switched off
const PARK = 150;          // ms a let-go ATTACK waits where it was dropped (rapid fire's re-press window, 0.15 s)

import { settings } from './settings.js';

const SHORT = { sword: 'SWORD', bow: 'BOW', flameGlove: 'FLAME', fists: 'FISTS' };

// Is this a touch screen? A phone or tablet says its main pointer is coarse
// and it can't hover. A laptop with a touch screen says neither, so there
// the controls show up the first time the screen is actually touched.
const touchFirst = () => matchMedia('(hover: none) and (pointer: coarse)').matches;

export class Touch {
  // `stage` is the box holding the canvas (it's what goes full screen).
  // `on` has main.js's callbacks: view(), pause() and menu().
  constructor(stage, player, on) {
    this.player = player;
    this.on = on;
    this.enabled = touchFirst();
    this.shown = false;
    this.run = false;

    this.inGame = false;
    this.pauseUntil = 0; // controls off: ❚❚ alone shows until then (ms)
    stage.addEventListener('touchstart', () => {
      if (this.inGame && !this.wanted) this.pauseUntil = performance.now() + PAUSE_SHOWS;
    }, { capture: true, passive: true });

    const root = this.root = el('div', 'touch', stage);
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    this.moveZone = el('div', 'tzone tmove', root);
    this.lookZone = el('div', 'tzone tlook', root);
    this.base = el('div', 'tstick', this.moveZone);
    this.knob = el('div', 'tknob', this.base);

    // Buttons: [class, label, side, x, y, size], with x / y the button's
    // centre measured from that side's bottom corner, in units of --u.
    const b = (cls, label, side, x, y, size) => {
      const e = el('div', `tbtn ${cls}`, root);
      e.textContent = label;
      place(e, side, x, y, size);
      return e;
    };
    this.pause = b('tpause', '❚❚', 'top-left', 0.5, 0.5, 0.8);
    this.gmenu = b('tgmenu', '☰', 'top-left', 1.5, 0.5, 0.8);
    this.attack = b('tattack', 'ATTACK', 'right', 0.75, 0.75, 1.5);
    this.block = b('tblock', 'BLOCK', 'right', 2.4, 0.5, 1);
    this.runBtn = b('trun', 'RUN', 'right', 2.1, 2.1, 1);
    this.weapon = b('tweapon', '', 'right', 0.75, 2.35, 1);
    this.view = b('tview', 'VIEW', 'right', 0.75, 3.55, 1);
    this.cancel = b('tcancel', '✕', 'top-right', 0.75, 1.75, 1.05);
    // USE: talk, read, open, go in (shown only when there's something
    // in front of you; its label says what).
    this.useBtn = b('tuse', 'USE', 'right', 2.45, 3.35, 1.1);

    this.stick = null;   // { x, y } where the finger on the stick landed
    this.aim = null;     // { x0, y0, x, y } the finger on ATTACK: where the button's home is under it, where it is
    this.offset = [0, 0]; // how far ATTACK has been dragged from home (px)
    this.parked = 0;     // timer that sends a dropped ATTACK home
    this.waiting = false; // a dropped ATTACK is waiting for the rapid-fire re-press

    // Left half: the stick.
    this.finger(this.moveZone, {
      down: (t) => {
        if (this.stick) return false;
        const r = this.moveZone.getBoundingClientRect();
        this.stick = { x: t.clientX, y: t.clientY };
        this.base.classList.add('held');
        this.base.style.left = `${t.clientX - r.left}px`;
        this.base.style.top = `${t.clientY - r.top}px`;
        this.steer(t);
      },
      move: (t) => this.steer(t),
      up: () => this.letGoStick(),
    });

    // Right half: drag to look (any number of fingers).
    this.finger(this.lookZone, {
      down: (t, f) => { f.x = t.clientX; f.y = t.clientY; },
      move: (t, f) => {
        this.turn(t.clientX - f.x, t.clientY - f.y, LOOK);
        f.x = t.clientX; f.y = t.clientY;
      },
      up: () => {},
    });

    // ATTACK: press, drag to aim, let go to shoot (or on ✕ to cancel).
    this.finger(this.attack, {
      down: (t) => {
        if (this.aim) return false;
        // Pressed again while it waits where it was dropped: carry on from there.
        clearTimeout(this.parked);
        this.waiting = false;
        const [ox, oy] = this.offset;
        this.aim = { x0: t.clientX - ox, y0: t.clientY - oy, x: t.clientX, y: t.clientY };
        this.attack.classList.add('held');
        player.primaryDown();
      },
      move: (t) => {
        const a = this.aim;
        this.turn(t.clientX - a.x, t.clientY - a.y, AIM_LOOK);
        a.x = t.clientX; a.y = t.clientY;
        // The button follows the thumb, so you can see you're dragging
        // it, and the ✕ lights up while it's over it.
        this.shift(a.x - a.x0, a.y - a.y0);
        this.cancel.classList.toggle('hot', this.overCancel(a));
      },
      up: (t, f, lost) => this.letGoAttack(lost || this.overCancel(this.aim)),
    });

    // BLOCK: held, and dragging it looks around (like the look area).
    this.hold(this.block, () => player.secondaryDown(), () => { player.secondary = false; }, true);
    // The rest are taps.
    this.hold(this.runBtn, () => { this.run = !this.run; });
    this.hold(this.weapon, () => player.switchWeapon(1));
    this.hold(this.view, () => on.view());
    this.hold(this.useBtn, () => on.use());
    this.hold(this.pause, () => on.pause());
    this.hold(this.gmenu, () => on.menu());

    // A touch anywhere turns the controls on (touch-screen laptops); using
    // a real mouse turns them off again.
    window.addEventListener('touchstart', () => { this.enabled = true; }, { capture: true, passive: true });
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' && (e.movementX || e.movementY) && !touchFirst()) this.enabled = false;
    }, true);
  }

  // Wanted on this screen: the SETTINGS checkbox, or if that was never
  // touched, whether this is a touch screen.
  get wanted() {
    return settings.touch ?? this.enabled;
  }

  // Each frame from main.js: `show` is false while a menu is up or on the
  // title screen. `preview` shows them without working (behind the
  // SETTINGS page, so you can see where the buttons go). `gameMenu`: the
  // game menu is open, so only ❚❚ and ☰ stay and other taps go through to
  // the menu on the canvas.
  update(show, preview = false, gameMenu = false) {
    const p = this.player;
    this.inGame = show;
    // Touch controls switched off: a touch on the screen still brings up
    // the ❚❚ pause button on its own for a few seconds, so you can get to
    // the menu (and SETTINGS) without a keyboard.
    const pauseOnly = show && !this.wanted && performance.now() < this.pauseUntil;
    show = show && (this.wanted || pauseOnly);
    preview = preview && this.wanted && !show;
    if (show !== this.shown) {
      this.shown = show;
      if (!show) this.releaseAll();
    }
    this.root.classList.toggle('on', show || preview);
    this.root.classList.toggle('preview', preview);
    this.root.classList.toggle('pause-only', pauseOnly);
    const gm = show && gameMenu;
    if (gm && !this.root.classList.contains('gm-open')) this.releaseAll();
    this.root.classList.toggle('gm-open', gm);
    this.gmenu.classList.toggle('lit', gm);
    const m = `${settings.right}px ${settings.bottom}px`;
    if (this.margins !== m) {
      this.margins = m;
      this.root.style.setProperty('--mr', `${settings.right}px`);
      this.root.style.setProperty('--mb', `${settings.bottom}px`);
    }
    if (!show) return;
    // The ✕ only means something while a bow or glove is up.
    const aiming = !!this.aim && p.weapon.type !== 'melee';
    this.cancel.classList.toggle('on', aiming);
    if (!aiming) this.cancel.classList.remove('hot');
    // Aiming (ATTACK held, or just dropped and waiting for the glove's
    // re-press) with a bow or glove: only ATTACK and the ✕ stay on the
    // right, the other buttons go away.
    this.root.classList.toggle('aim-only', (!!this.aim || this.waiting) && p.weapon.type !== 'melee');
    this.runBtn.classList.toggle('lit', this.run);
    p.touchRun = this.run;
    this.block.classList.toggle('lit', p.blocking);
    const w = SHORT[p.weapon.id] ?? p.weapon.name.toUpperCase();
    if (this.weapon.textContent !== w) this.weapon.textContent = w;
    const v = `VIEW ${['first', 'shoulder', 'free'].indexOf(p.view) + 1}`;
    if (this.view.textContent !== v) this.view.textContent = v;
  }

  // --- Fingers -----------------------------------------------------------------

  // Follow fingers that land on `area`: down(touch, f) when one lands
  // (return false to ignore it), move(touch, f) as it slides (even off the
  // area: the browser keeps sending a finger's moves to what it first
  // touched), up(touch, f, lost) when it lifts (`lost`: the browser took it
  // away, e.g. a system gesture). `f` is a scratch object per finger.
  // Touch events rather than pointer events: every phone browser has them,
  // and a finger's moves stay with the element it pressed without asking.
  finger(area, { down, move, up }) {
    const fingers = new Map(); // touch identifier -> scratch object
    area.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (!this.shown) return;
      for (const t of e.changedTouches) {
        const f = {};
        if (down(t, f) !== false) fingers.set(t.identifier, f);
      }
    }, { passive: false });
    area.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) if (fingers.has(t.identifier)) move(t, fingers.get(t.identifier));
    }, { passive: false });
    const lift = (lost) => (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) {
        const f = fingers.get(t.identifier);
        if (!f) continue;
        fingers.delete(t.identifier);
        up(t, f, lost);
      }
    };
    area.addEventListener('touchend', lift(false), { passive: false });
    area.addEventListener('touchcancel', lift(true), { passive: false });
    // Forget every finger quietly (the controls were hidden).
    (this.areas ??= []).push(() => {
      for (const f of fingers.values()) up(null, f, true);
      fingers.clear();
    });
  }

  // A button: lit while a finger is on it; down() when pressed, up() when
  // let go (one finger at a time).
  // `look`: dragging the finger off it turns the camera.
  hold(button, down, up = () => {}, look = false) {
    this.finger(button, {
      down: (t, f) => {
        if (button.classList.contains('held')) return false;
        button.classList.add('held');
        f.x = t.clientX; f.y = t.clientY;
        down();
      },
      move: (t, f) => {
        if (!look) return;
        this.turn(t.clientX - f.x, t.clientY - f.y, LOOK);
        f.x = t.clientX; f.y = t.clientY;
      },
      up: () => { button.classList.remove('held'); up(); },
    });
  }

  // The stick: how far from where the thumb landed, as a share of its
  // reach, becomes { fwd, side } for player.update (like the pad stick).
  steer(t) {
    const s = this.stick, reach = this.unit() * 1.1;
    let dx = (t.clientX - s.x) / reach, dy = (t.clientY - s.y) / reach;
    const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
    this.knob.style.transform = `translate(${dx * reach}px, ${dy * reach}px)`;
    if (m < DEAD) { this.player.touchMove = null; return; }
    // Past the dead zone it's always full speed, like WASD: only the
    // direction comes from the thumb.
    const k = 1 / Math.min(m, 1);
    this.player.touchMove = { fwd: -dy * k, side: dx * k };
  }

  // Letting go of the stick stops you, and stops running too.
  letGoStick() {
    this.stick = null;
    this.run = false;
    this.player.touchMove = null;
    this.base.classList.remove('held');
    this.base.style.left = this.base.style.top = '';
    this.knob.style.transform = '';
  }

  letGoAttack(cancel) {
    const p = this.player;
    this.aim = null;
    this.attack.classList.remove('held');
    this.cancel.classList.remove('on', 'hot');
    // Rapid fire is let go and press again quickly: the button waits where
    // it was dropped for that long, so the second press lands on it.
    // Otherwise (and after that) it goes straight home.
    clearTimeout(this.parked);
    this.waiting = !cancel && p.weapon.type === 'rapid' && this.shown;
    if (this.waiting) this.parked = setTimeout(() => { this.waiting = false; this.shift(0, 0); }, PARK);
    else this.shift(0, 0);
    if (cancel) {
      p.control.cancel(p);
      p.primaryUp(true);
    } else {
      p.primaryUp();
    }
  }

  shift(x, y) {
    this.offset = [x, y];
    this.attack.style.transform = x || y ? `translate(${x}px, ${y}px)` : '';
  }

  overCancel(a) {
    if (!this.cancel.classList.contains('on')) return false;
    const r = this.cancel.getBoundingClientRect(), pad = r.width * 0.25;
    return a.x > r.left - pad && a.x < r.right + pad && a.y > r.top - pad && a.y < r.bottom + pad;
  }

  turn(dx, dy, rate) {
    const p = this.player;
    if (!p.alive) return;
    p.yaw -= dx * rate;
    p.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, p.pitch - dy * rate));
  }

  // Let go of everything (a menu came up): quietly, so nothing fires.
  releaseAll() {
    for (const forget of this.areas) forget();
    clearTimeout(this.parked);
    this.waiting = false;
    this.shift(0, 0);
    this.player.touchRun = false;
  }

  // Something to use in front of you: show USE with `label` on it (null hides it).
  setUse(label) {
    const on = !!label;
    if (this.useBtn.classList.contains('on') !== on) this.useBtn.classList.toggle('on', on);
    if (on && this.useBtn.textContent !== label) this.useBtn.textContent = label;
  }

  // The size unit buttons are measured in (CSS --u), in pixels.
  unit() {
    return this.attack.getBoundingClientRect().width / 1.5 || 50;
  }
}

function el(tag, cls, parent) {
  const e = document.createElement(tag);
  e.className = cls;
  parent.appendChild(e);
  return e;
}

// Put a button's centre at (x, y) units in from a corner.
function place(e, corner, x, y, size) {
  const u = (n) => `calc(var(--u) * ${n})`;
  e.style.width = e.style.height = u(size);
  e.style.fontSize = `calc(var(--u) * ${Math.min(0.24, 0.2 * size)})`;
  if (corner === 'top-left') {
    e.style.left = `calc(var(--sl) + var(--u) * ${x - size / 2})`;
    e.style.top = `calc(var(--st) + var(--u) * ${y - size / 2})`;
  } else if (corner === 'top-right') {
    e.style.right = `calc(var(--rr) + var(--u) * ${x - size / 2})`;
    e.style.top = `calc(var(--st) + var(--u) * ${y - size / 2})`;
  } else {
    // The right-hand cluster: --rr / --rb are the margins from SETTINGS.
    e.style.right = `calc(var(--rr) + var(--u) * ${x - size / 2})`;
    e.style.bottom = `calc(var(--rb) + var(--u) * ${y - size / 2})`;
  }
}
