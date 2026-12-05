// Puppets: characters driven by poses that arrive over the network, rather
// than by their own input or AI. Other players are puppets on your screen;
// when you've joined someone else's game, their NPCs are puppets too (the
// host's browser runs them and sends where they are and what they're doing).
//
// A pose is a small object, rounded so it's cheap to send:
//   x, z, h        position and body heading
//   w, r, p, t     walk / run blends, walk-cycle phase, time (idle sway)
//   hy, hp         head yaw / pitch
//   a, wp          attack progress (-1 = not swinging), weapon id
//   ar             a player's armour (gear.js id, or null): main.js dresses
//                  their puppet in it
//   b, ai, d, f    block, aim, bow draw, fire heat (0..1 each)
//   ap, s, l       aim pitch, punching side, arrow on the string
//   fl, fa, sk, g  flinch, fall (dead, or lying down), sink into the ground
//                  (negative: raised, on a bed or flying), gone
// NPCs also send:
//   hl, dead       health (0..1), dead
//   ho, fo         temper (0 weak, 1 hostile: a guest's blows can land, 2
//                  defensive), fighting someone
// Both, while breathing fire:
//   fd             which way the fire goes (unit vector): everyone sees it
// Players also send:
//   dd             dead
//   sl             asleep (1), for sleeping through the night together
//   hd             hidden (a ghost, or asleep in a tent): NPCs can't see them
//   hs             their horse, if they have one out (horse.js Horse.pose)
//   rd             riding it (1): sat in the saddle (sk lifts them up there)

import { groundY } from './terrain.js';
import { WEAPONS, MONSTER_WEAPONS } from './weapons.js';
import { blobShadow, translationXZ } from './npc.js';
import { drawBowString } from './bow.js';
import { text, rgb } from './font.js';
import { GLOVE_TIP } from './glove.js';
import { transformPoint } from './character.js';

const r3 = (v) => Math.round((v ?? 0) * 1000) / 1000;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const BY_ID = Object.fromEntries([...WEAPONS, ...MONSTER_WEAPONS].map((w) => [w.id, w]));

// The pose of the local player.
export function playerPose(p) {
  const c = p.control;
  return {
    x: r3(p.x), z: r3(p.z), h: r3(p.heading), w: r3(p.walk), r: r3(p.run), p: r3(p.phase), t: r3(p.time),
    hy: r3(p.headYaw), hp: r3(-p.pitch * 0.45), a: r3(p.attack), wp: p.weapon.id, b: r3(p.blockAmt),
    ai: r3(c.aimAmt), d: r3(c.charge), f: r3(c.heat), ap: r3(p.pitch), s: c.side ?? 0, l: !!c.loaded,
    fl: r3(p.flinch * 0.7), fa: r3(Math.max(p.fall, p.lie ?? 0)), sk: r3(-(p.alt ?? 0) - (p.seat ?? 0) - (p.lie ?? 0) * (p.sleep?.lift ?? 0)), g: false,
    dd: !p.alive, sl: p.sleep && (p.lie ?? 0) > 0.8 ? 1 : 0, hd: !!p.hidden, rd: p.mount ? 1 : 0,
    ar: p.armourId ?? null, ...(p.fireDir ? { fd: p.fireDir.map(r3) } : {}),
  };
}

// The pose of an NPC (on the host, to send to joiners).
export function npcPose(n) {
  const c = n.control;
  return {
    x: r3(n.x), z: r3(n.z), h: r3(n.heading), w: r3(n.dead ? 0 : n.walk), r: r3(n.run), p: r3(n.phase), t: r3(n.time),
    hy: r3(n.headYaw), hp: r3(n.headPitch), a: r3(n.attack), wp: n.weapon.id, b: r3(n.blockAmt),
    ai: r3(c.aimAmt), d: r3(c.charge), f: r3(c.heat), ap: r3(n.aimPitch), s: c.side ?? 0, l: !!c.loaded,
    fl: r3(n.flinch), fa: r3(Math.max(n.fall, n.lying ?? 0)), sk: r3(n.sink - (n.lying ?? 0) * (n.liftY ?? 0)), g: !!n.gone,
    hl: r3(n.stats.health / n.stats.max.health), dead: !!n.dead,
    ho: n.temper === 'hostile' ? 1 : n.temper === 'defensive' ? 2 : 0, fo: n.foe ? 1 : 0, ...(n.fireDir ? { fd: n.fireDir.map(r3) } : {}),
  };
}

export class Puppet {
  constructor(character, seed, name = '') {
    this.character = character;
    this.seed = seed;
    this.name = name;
    this.pose = null;     // the latest pose received
    this.x = 0; this.z = 0; this.h = 0;
    this.weaponId = null;
    this.age = 0;         // seconds since the last pose arrived
  }

  set(pose) {
    if (!pose) return;
    if (!this.pose || Math.hypot(pose.x - this.x, pose.z - this.z) > 4) {
      this.x = pose.x; this.z = pose.z; this.h = pose.h; // first pose, or a jump: snap
    }
    this.pose = pose;
    this.age = 0;
    if (pose.wp !== this.weaponId) {
      this.weaponId = pose.wp;
      const def = BY_ID[pose.wp] ?? BY_ID.fists;
      this.character.hold(def.mesh ? def.mesh() : null, def.hand);
    }
  }

  // Glide towards the latest pose, so 15 updates a second look smooth.
  update(dt) {
    this.age += dt;
    const p = this.pose;
    if (!p) return;
    const k = Math.min(1, dt * 14);
    this.x += (p.x - this.x) * k;
    this.z += (p.z - this.z) * k;
    this.h = wrap(this.h + wrap(p.h - this.h) * k);
  }

  // Dress them differently (their look arrived or changed): the next pose
  // puts their weapon back in hand.
  setCharacter(character) {
    this.character = character;
    this.weaponId = null;
  }

  get visible() { return !!this.pose && !this.pose.g; }

  draw(renderer, eye) {
    const p = this.pose;
    if (!this.visible) return;
    const def = BY_ID[p.wp] ?? BY_ID.fists;
    if (!p.fa && !(p.sk < -0.3)) renderer.drawMesh(blobShadow(), translationXZ(this.x, this.z));
    this.character.pose({
      walk: p.w, run: p.r, phase: p.p, time: p.t, headYaw: p.hy, headPitch: p.hp, seed: this.seed,
      flinch: p.fl, attack: p.a, weapon: def.pose, block: p.b, aim: p.ai, draw: p.d, fire: p.f,
      aimPitch: p.ap, side: p.s, fall: p.fa, ride: p.rd ? 1 : 0,
    });
    this.character.draw(renderer, this.x, this.z, this.h, groundY(this.x, this.z) - (p.sk ?? 0));
    if (def.strung) drawBowString(renderer, this.character, { loaded: p.l, aimAmt: p.ai }, eye);
    // Where their fire comes out (main.js draws it from the pose's `fd`).
    this.muzzle = def.beam && this.character.joint?.held?.world ? transformPoint(this.character.joint.held.world, GLOVE_TIP) : null;
  }

  // The name floating over their head (after the 3D drawing, like HUD bars).
  label(renderer) {
    if (!this.visible || !this.name) return;
    const at = project(renderer, this.x, groundY(this.x, this.z) - (this.pose.sk ?? 0) + 2.05 * this.character.scale, this.z);
    if (!at || at[2] > 14) return;
    text(renderer, this.name, at[0], at[1] - 8, 1, rgb(230, 220, 190), { align: 'center' });
  }
}

// World point -> [screen x, screen y, distance], or null if off screen or
// behind a wall.
export function project(renderer, x, y, z) {
  const v = renderer.view, p = renderer.proj, W = renderer.width, H = renderer.height;
  const vx = v[0] * x + v[4] * y + v[8] * z + v[12];
  const vy = v[1] * x + v[5] * y + v[9] * z + v[13];
  const vz = v[2] * x + v[6] * y + v[10] * z + v[14];
  if (-vz < 0.5) return null;
  const cx = p[0] * vx + p[8] * vz, cy = p[5] * vy + p[9] * vz, cw = -vz;
  const sx = Math.round((cx / cw * 0.5 + 0.5) * W), sy = Math.round((0.5 - cy / cw * 0.5) * H);
  if (sx < 0 || sx >= W || sy < 0 || sy >= H) return null;
  if (renderer.depth[sy * W + sx] > (1 / cw) * 1.03) return null;
  return [sx, sy, cw];
}
