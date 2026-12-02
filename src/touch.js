// Touch controls for phones and tablets: an on-screen stick and buttons laid
// over the game (or out in the black side bars, in full screen on a phone
// held sideways, where there's room).
//
//   Left side
//     Stick         touch anywhere in the left half and drag: move. The stick
//                   comes to where your thumb lands. Push it all the way
//                   out to go full speed.
//     ❚❚ (top left) pause / menu
//
//   Right side
//     Drag          anywhere in the right half that isn't a button: look
//     ATTACK        same as left mouse. Melee: tap to swing.
//                   Bow / flame glove: hold to aim and, while holding, drag
//                   to aim (the button follows your thumb). Let go to shoot
//                   the bow. Flame glove: let go and quickly press again to
//                   start breathing fire; hold to keep going.
//                   While aiming, an ✕ appears: drag onto it and let go to
//                   cancel the shot.
//     BLOCK         hold to block (same as right mouse)
//     RUN           on / off
//     weapon name   next weapon
//     VIEW          cycle views (same as V)
//
// Only shown on touch screens (and only in game, not over the menus, which
// you just tap). Everything turns into the same calls the mouse and the
// gamepad make on the player, so the weapons can't tell the difference.

const LOOK = 0.0065;       // radians per CSS pixel dragged on the look area
const AIM_LOOK = 0.0045;   // finer while dragging the attack button to aim
const MAX_PITCH = 1.45;    // same as the mouse limit in player.js
const DEAD = 0.12;         // stick dead zone, as a share of its reach
const TAP_WINDOW = 0.3;    // seconds to press ATTACK again for rapid fire (thumbs are slower than a mouse)

const SHORT = { sword: 'SWORD', bow: 'BOW', flameGlove: 'FLAME', fists: 'FISTS' };

// Is this a touch screen? A phone or tablet says its main pointer is coarse
// and it can't hover. A laptop with a touch screen says neither, so there
// the controls show up the first time the screen is actually touched.
const touchFirst = () => matchMedia('(hover: none) and (pointer: coarse)').matches;

export class Touch {
  // `stage` is the box holding the canvas (it's what goes full screen).
  // `on` has main.js's callbacks: view() and pause().
  constructor(stage, player, on) {
    this.player = player;
    this.on = on;
    this.enabled = touchFirst();
    this.shown = false;
    this.run = false;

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
    this.attack = b('tattack', 'ATTACK', 'right', 0.75, 0.75, 1.5);
    this.block = b('tblock', 'BLOCK', 'right', 2.4, 0.5, 1);
    this.runBtn = b('trun', 'RUN', 'right', 2.1, 2.1, 1);
    this.weapon = b('tweapon', '', 'right', 0.75, 2.35, 1);
    this.view = b('tview', 'VIEW', 'right', 0.75, 3.55, 1);
    this.cancel = b('tcancel', '✕', 'right', 2.75, 2.75, 1.05);

    this.stick = null;   // { x, y } where the finger on the stick landed
    this.aim = null;     // { x0, y0, x, y } the finger on ATTACK: where it landed, where it is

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
        this.aim = { x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY };
        this.attack.classList.add('held');
        player.tapWindow = TAP_WINDOW;
        player.primaryDown();
      },
      move: (t) => {
        const a = this.aim;
        this.turn(t.clientX - a.x, t.clientY - a.y, AIM_LOOK);
        a.x = t.clientX; a.y = t.clientY;
        // The button follows the thumb (a little way), so you can see
        // you're dragging it, and the ✕ lights up while it's over it.
        const dx = a.x - a.x0, dy = a.y - a.y0, reach = this.unit() * 3.2, d = Math.hypot(dx, dy);
        const k = d > reach ? reach / d : 1;
        this.attack.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
        this.cancel.classList.toggle('hot', this.overCancel(a));
      },
      up: (t, f, lost) => this.letGoAttack(lost || this.overCancel(this.aim)),
    });

    // BLOCK: held.
    this.hold(this.block, () => player.secondaryDown(), () => { player.secondary = false; });
    // The rest are taps.
    this.hold(this.runBtn, () => { this.run = !this.run; });
    this.hold(this.weapon, () => player.switchWeapon(1));
    this.hold(this.view, () => on.view());
    this.hold(this.pause, () => on.pause());

    // A touch anywhere turns the controls on (touch-screen laptops); using
    // a real mouse turns them off again.
    window.addEventListener('touchstart', () => { this.enabled = true; }, { capture: true, passive: true });
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' && (e.movementX || e.movementY) && !touchFirst()) this.enabled = false;
    }, true);
  }

  // Each frame from main.js: `show` is false while a menu is up or on the
  // title screen.
  update(show) {
    const p = this.player;
    show = show && this.enabled;
    if (show !== this.shown) {
      this.shown = show;
      this.root.classList.toggle('on', show);
      if (!show) this.releaseAll();
    }
    if (!show) return;
    // The ✕ only means something while a bow or glove is up.
    const aiming = !!this.aim && p.weapon.type !== 'melee';
    this.cancel.classList.toggle('on', aiming);
    if (!aiming) this.cancel.classList.remove('hot');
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
  hold(button, down, up = () => {}) {
    this.finger(button, {
      down: () => {
        if (button.classList.contains('held')) return false;
        button.classList.add('held');
        down();
      },
      move: () => {},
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
    const k = Math.min(1, (Math.min(m, 1) - DEAD) / (1 - DEAD)) / Math.min(m, 1);
    this.player.touchMove = { fwd: -dy * k, side: dx * k };
  }

  letGoStick() {
    this.stick = null;
    this.player.touchMove = null;
    this.base.classList.remove('held');
    this.base.style.left = this.base.style.top = '';
    this.knob.style.transform = '';
  }

  letGoAttack(cancel) {
    const p = this.player;
    this.aim = null;
    this.attack.classList.remove('held');
    this.attack.style.transform = '';
    this.cancel.classList.remove('on', 'hot');
    if (cancel) {
      p.control.cancel(p);
      p.primaryUp(true);
    } else {
      p.primaryUp();
    }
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
    this.player.touchRun = false;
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
  } else {
    e.style.right = `calc(var(--sr) + var(--u) * ${x - size / 2})`;
    e.style.bottom = `calc(var(--sb) + var(--u) * ${y - size / 2})`;
  }
}
