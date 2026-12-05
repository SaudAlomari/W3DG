// Weapons, and the three ways a weapon can work.
//
// Every weapon is one entry in WEAPONS: what it is (name, model, which
// hand, which set of arm poses) plus its `type`, which decides how it
// answers the mouse:
//
//   melee   (sword, bare hands)
//                     Left click swings (or punches, left and right in
//                     turn). Click again late in a swing to chain the next.
//                     Each swing costs stamina; winded, you can't swing.
//   single  (bow)     Hold left click to raise and aim; the longer you hold,
//                     the more power. Releasing shoots one projectile.
//   rapid   (flame glove)
//                     Hold left click to raise and aim. Releasing on its own
//                     does NOT fire: it just lowers the aim. Release and
//                     press again within TAP_WINDOW (0.15 s) and it starts
//                     firing, and keeps firing until left click is released
//                     or right click is pressed. Aim stays up while firing.
//                     Firing burns mana; run dry and the flame cuts out.
//
// For every type, right click cancels an aim (or the firing) and, while
// held, blocks.
//
// Each type is a small controller class holding that weapon's button state
// (TYPES below); the player makes a fresh one whenever you switch weapons.
// Adding another weapon of an existing type is just another WEAPONS entry
// (a fireball glove would be type 'single' with its own projectile). A new
// type is a new controller class with the same methods.
//
// Damage (see combat.js): melee `damage` per hit; bow `damage` at no draw
// up to `fullDamage` at full draw; flame glove `damage` per burn tick (every
// BURN_EVERY in flames.js, so about 31 a second). NPCs deal 60% of these.
//
// What the controllers expose, read by the player and main.js:
//   attack   melee swing progress 0..1, or -1
//   struck   true on the frame a melee swing connects
//   side     which hand the current punch is thrown with (0 right, 1 left)
//   aiming   weapon raised and aimed (the button is held)
//   aimAmt   0..1 how far the weapon is raised (animated)
//   charge   0..1 how far a single-shot weapon is drawn
//   shot     set on the frame a single shot is loosed: { power }
//   firing   a rapid weapon is firing this frame
//   heat     0..1 eases in and out with firing (for animation)
//   aimView  the camera should use the aiming (shoulder) view
//   zoom     degrees to narrow the field of view by
//   reticle  null, or { close: 0..1, full, hot } for the aim marks

import { swordMesh } from './sword.js';
import { bowMesh } from './bow.js';
import { gloveMesh } from './glove.js';

export const TAP_WINDOW = 0.15; // seconds: release-then-press quicker than this starts rapid fire

export const WEAPONS = [
  {
    id: 'sword', name: 'sword', type: 'melee', hand: 'R', mesh: swordMesh, pose: 'sword',
    swingTime: 0.6,   // seconds per swing
    hitAt: 0.45,      // point in the swing where the blade cuts (0..1)
    reach: 1.9,       // metres in front that a swing hits
    arc: 1.1,         // radians either side of straight ahead
    damage: 25,
    stamina: 14,      // per swing
    hint: 'left click / F swing · hold right click to block',
  },
  {
    id: 'bow', name: 'bow', type: 'single', hand: 'L', mesh: bowMesh, pose: 'bow',
    drawTime: 0.75,   // seconds to full draw
    holdAfter: 0.35,  // seconds the bow stays up after a shot
    aimSpeed: 0.5,    // walking speed while aiming
    zoom: 12,         // degrees narrower at full draw
    projectile: 'arrow',
    damage: 12, fullDamage: 45,
    strung: true,     // draw a bowstring (see Player.drawString)
    hint: 'hold left click to draw, release to shoot · right click cancels a shot, else blocks',
  },
  {
    id: 'flameGlove', name: 'flame glove', type: 'rapid', hand: 'R', mesh: gloveMesh, pose: 'glove',
    holdAfter: 0.3,   // seconds the arm stays up after letting go (covers the re-press)
    aimSpeed: 0.6,
    zoom: 5,
    beam: 'flame',    // what it fires (see flames.js)
    range: 8,         // metres the flame reaches
    damage: 11,       // per burn tick
    mana: 20,         // per second of fire
    hint: 'hold left click to aim · release and quickly click again to breathe fire, hold to keep going · right click stops, else blocks',
  },
  {
    // Nothing held: fists. Quick, cheap, weak, short reach.
    id: 'fists', name: 'bare hands', type: 'melee', hand: 'R', mesh: null, pose: 'fists',
    swingTime: 0.4,
    hitAt: 0.4,
    reach: 1.35,
    arc: 0.8,
    damage: 9,
    stamina: 6,
    hint: 'left click / F punch · hold right click to block',
  },
  {
    // The sword every new character starts with: short, light, weak.
    id: 'shortsword', name: 'shortsword', type: 'melee', hand: 'R', mesh: () => swordMesh(0.62), pose: 'sword',
    swingTime: 0.5, hitAt: 0.45, reach: 1.6, arc: 1.0,
    damage: 14,
    stamina: 10,
    hint: 'left click / F swing · hold right click to block',
  },
  {
    // A smith's best blade (cities only): long reach, heavy blows, slow.
    id: 'longsword', name: 'longsword', type: 'melee', hand: 'R', mesh: () => swordMesh(1.3), pose: 'sword',
    swingTime: 0.72, hitAt: 0.47, reach: 2.25, arc: 1.15,
    damage: 36,
    stamina: 18,
    hint: 'left click / F swing · hold right click to block',
  },
];

// What NPCs (townsfolk, outlaws) pick from when they're handed a weapon.
export const NPC_WEAPONS = ['sword', 'bow', 'flameGlove', 'fists'].map((id) => WEAPONS.find((w) => w.id === id));

export const weaponById = (id) => WEAPONS.find((w) => w.id === id) ?? null;

const approach = (v, target, rate, dt) => v + (target - v) * Math.min(1, rate * dt);

// Defaults shared by every type. `p` is whoever holds it (the player or an
// NPC), for its button state (p.primary = left held, p.secondary = right
// held) and its stats (p.stats: stamina for swings, mana for fire).
class Control {
  constructor(def) {
    this.def = def;
    this.attack = -1;
    this.struck = false;
    this.aiming = false;
    this.aimAmt = 0;
    this.charge = 0;
    this.shot = null;
    this.firing = false;
    this.heat = 0;
  }
  down(p) {}             // left pressed
  up(p, quiet) {}        // left released (`quiet`: window lost focus; never fire)
  cancel(p) {}           // right pressed
  update(dt, p) {}
  get aimView() { return false; }
  get zoom() { return 0; }
  get reticle() { return null; }
  get speed() { return this.aiming ? this.def.aimSpeed ?? 1 : 1; }
}

// Sword-style: click to swing.
class Melee extends Control {
  constructor(def) {
    super(def);
    this.queued = false; // another swing asked for mid-swing
    this.side = 1;       // punches alternate hands; the first is a right
  }

  // Start a swing if there's the stamina for it.
  swing(p) {
    if (p.stats && !p.stats.spend('stamina', this.def.stamina)) return false;
    this.attack = 0;
    this.side ^= 1;
    return true;
  }

  down(p) {
    if (p.secondary) return;
    if (this.attack < 0) this.swing(p);
    else if (this.attack > 0.5) this.queued = true;
  }

  update(dt, p) {
    this.struck = false;
    if (this.attack < 0) return;
    const before = this.attack, hitAt = this.def.hitAt;
    this.attack += dt / this.def.swingTime;
    if (before < hitAt && this.attack >= hitAt) this.struck = true;
    if (this.attack >= 1) {
      this.attack = -1;
      if (this.queued) this.swing(p);
      this.queued = false;
    }
  }
}

// Bow-style: hold to draw and aim, release to shoot once.
class SingleShot extends Control {
  constructor(def) {
    super(def);
    this.cancelled = false; // aim cancelled; wait for left to come up
    this.loaded = false;    // a projectile is ready (an arrow on the string)
    this.afterShot = 0;     // seconds left holding up after a shot
  }

  down() { this.cancelled = false; }

  up(p, quiet) {
    this.cancelled = false;
    if (!this.aiming) return;
    this.aiming = false;
    if (quiet) return;
    this.shot = { power: this.charge };
    this.loaded = false;
    // Stay up for a moment after the shot (the string hand by the cheek).
    this.afterShot = this.def.holdAfter;
  }

  cancel() {
    if (!this.aiming) return;
    this.aiming = false;
    this.cancelled = true;
  }

  update(dt, p) {
    // Holding left raises and draws (unless that press was cancelled, or
    // you're blocking). `shot` is picked up (and cleared) by main.js.
    if (p.primary && !this.cancelled && !p.secondary && !this.aiming && this.afterShot <= 0.15) {
      this.aiming = true;
      this.loaded = true;
    }
    this.afterShot = Math.max(0, this.afterShot - dt);
    if (this.aiming) this.charge = Math.min(1, this.charge + dt / this.def.drawTime);
    else if (this.afterShot <= 0) this.charge = approach(this.charge, 0, 7, dt); // let down gently
    if (!this.aiming && this.aimAmt < 0.3) this.loaded = false;
    this.aimAmt = approach(this.aimAmt, this.aiming || this.afterShot > 0 ? 1 : 0, this.aiming ? 12 : 6, dt);
  }

  get aimView() { return this.aiming || this.afterShot > 0; }
  get zoom() { return this.def.zoom * this.charge * this.aimAmt; }
  get reticle() {
    return this.aimAmt > 0.5 ? { close: this.charge, full: this.charge >= 1, hot: false } : null;
  }
}

// Flame-glove-style: hold to aim; release and quickly press again to fire
// continuously until released (or right click).
class RapidShot extends Control {
  constructor(def) {
    super(def);
    this.cancelled = false;
    this.linger = 0;        // seconds the aim stays up after letting go
    this.sinceUp = Infinity; // seconds since an aim was let go of
    this.armed = false;     // that let-go can be followed by a quick re-press
    this.tapped = false;    // this press came quickly enough: fire
  }

  down(p) {
    this.cancelled = false;
    this.tapped = this.armed && this.sinceUp < TAP_WINDOW && !p.secondary && (p.stats?.can('mana') ?? true);
    this.armed = false;
    // Start right away (not next frame), so even a very quick click
    // counts as an aim that a re-press can follow.
    this.update(0, p);
  }

  up(p, quiet) {
    this.cancelled = false;
    this.tapped = false;
    if (!this.aiming) return;
    // Letting go never fires by itself; it just opens the re-press window.
    this.aiming = false;
    this.firing = false;
    this.linger = this.def.holdAfter;
    this.armed = !quiet;
    this.sinceUp = 0;
  }

  cancel() {
    this.armed = false;
    this.tapped = false;
    if (!this.aiming) return;
    this.aiming = false;
    this.firing = false;
    this.cancelled = true;
  }

  update(dt, p) {
    this.sinceUp += dt;
    if (p.primary && !this.cancelled && !p.secondary && !this.aiming) {
      this.aiming = true;
      this.firing = this.tapped;
      this.tapped = false;
    }
    // Fire burns mana; when it runs out the flame stops (aim stays up).
    if (this.firing && p.stats && !p.stats.drain('mana', this.def.mana * dt)) this.firing = false;
    this.linger = Math.max(0, this.linger - dt);
    const up = this.aiming || this.linger > 0;
    this.aimAmt = approach(this.aimAmt, up ? 1 : 0, this.aiming ? 12 : 6, dt);
    this.heat = approach(this.heat, this.firing ? 1 : 0, this.firing ? 14 : 5, dt);
  }

  get aimView() { return this.aiming || this.linger > 0; }
  get zoom() { return this.def.zoom * this.aimAmt; }
  get reticle() {
    return this.aimAmt > 0.5 ? { close: this.firing ? 1 : 0.55, full: this.firing, hot: this.firing } : null;
  }
}

// Empty hands that never fight (weak NPCs): no model, arms hang relaxed
// (pose 'none'). Not in WEAPONS, so nobody switches to it or is handed it.
export const UNARMED = {
  id: 'none', name: 'nothing', type: 'melee', hand: 'R', mesh: null, pose: 'none',
  swingTime: 1, hitAt: 1, reach: 0, arc: 0, damage: 0, stamina: 0, hint: '',
};

// What monsters fight with (never in a player's hands): teeth and claws.
export const MONSTER_WEAPONS = [
  { id: 'bite', name: 'bite', type: 'melee', hand: 'R', mesh: null, pose: 'none', swingTime: 0.75, hitAt: 0.5, reach: 1.7, arc: 0.8, damage: 11, stamina: 5, hint: '' },
  { id: 'fangs', name: 'fangs', type: 'melee', hand: 'R', mesh: null, pose: 'none', swingTime: 0.9, hitAt: 0.55, reach: 2.1, arc: 0.9, damage: 16, stamina: 5, hint: '' },
  { id: 'claws', name: 'claws', type: 'melee', hand: 'R', mesh: null, pose: 'fists', swingTime: 0.55, hitAt: 0.45, reach: 1.5, arc: 0.9, damage: 13, stamina: 5, hint: '' },
  { id: 'voidfire', name: 'void fire', type: 'rapid', hand: 'R', mesh: null, pose: 'none', holdAfter: 0.3, aimSpeed: 0.6, zoom: 0, beam: 'flame', range: 7, damage: 9, mana: 14, hint: '' },
  // The ancient lords' (ancients.js): a giant's blade, a giant spider's
  // fangs, and fire from the hands.
  { id: 'greatblade', name: 'great blade', type: 'melee', hand: 'R', mesh: () => swordMesh(1.5), pose: 'sword', swingTime: 1.05, hitAt: 0.5, reach: 3.4, arc: 1.2, damage: 30, stamina: 8, hint: '' },
  { id: 'webfangs', name: 'great fangs', type: 'melee', hand: 'R', mesh: null, pose: 'none', swingTime: 1.0, hitAt: 0.55, reach: 3.6, arc: 1.0, damage: 27, stamina: 6, hint: '' },
  { id: 'ashfire', name: 'ash fire', type: 'rapid', hand: 'R', mesh: null, pose: 'glove', holdAfter: 0.3, aimSpeed: 0.6, zoom: 0, beam: 'flame', range: 11, damage: 11, mana: 9, hint: '' },
];

export const TYPES = { melee: Melee, single: SingleShot, rapid: RapidShot };

export function controlFor(def) {
  return new TYPES[def.type](def);
}
