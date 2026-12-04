// The strange and dangerous things out in the world, as you meet them
// (what they are and where is in secrets.js; who turns up in monsters.js):
//
//   dungeon doors   "GO DOWN THE STEPS" by the iron door: into its halls
//                   (pocket.js).
//   cursed ruins    the air goes red; it saps your health while you stay.
//                   Holy water (from the BAG) lifts it for good, for
//                   everyone (a world change).
//   rifts           on a rift night, a violet tear hangs in the middle of the
//                   ring of stones. Step through it and you come out at
//                   another ring, somewhere else in the world.
//   sky islands     a stone glows on the ground beneath one at night: touch
//                   it and you're up there (pocket.js).
//   the sky         alone at night in open country, far from any town, now
//                   and then: a light from above, white, and then you wake up
//                   miles away with something on you that isn't of this
//                   world.
//
// main.js gives it a context of hooks (`ctx`) for what it can't do itself.

import { Mesh, box } from './mesh.js';
import { Texture, hash } from './texture.js';
import { multiply, translation, rotationY, scaling } from './math.js';
import { groundY } from './terrain.js';
import { Monsters } from './monsters.js';
import { SEEN } from './knowledge.js';

const NIGHT = (h) => h >= 20 || h < 5;
const DRAIN = 2.2;            // health a second in a cursed place
const TAKEN_ROLL = 20;        // seconds between chances of being taken
const TAKEN_CHANCE = 0.012;

let tearMesh = null, glowMesh = null, coldMesh = null;
function meshes() {
  if (tearMesh) return;
  const tex = (fn) => { const t = new Texture(16); for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) t.set(x, y, ...fn(x, y)); return t; };
  const tear = tex((x, y) => {
    const d = Math.abs(x - 7.5) / 8 + Math.abs(y - 7.5) / 16, k = Math.max(0, 1 - d * 1.6) * (0.7 + hash(x, y, 5) * 0.3);
    return [180 * k, 70 * k, 255 * k];
  });
  tearMesh = new Mesh(tear);
  // Two crossed panes, both sides.
  box(tearMesh, -0.6, 0, -0.02, 0.6, 3.2, 0.02, { tile: 4, texScale: 1.2, skip: ['top', 'bottom', '+x', '-x'] });
  box(tearMesh, -0.02, 0, -0.6, 0.02, 3.2, 0.6, { tile: 4, texScale: 1.2, skip: ['top', 'bottom', '+z', '-z'] });
  tearMesh.computeBounds(); tearMesh.additive = true;
  const glow = tex((x, y) => { const k = 0.55 + hash(x, y, 9) * 0.45; return [120 * k, 200 * k, 255 * k]; });
  glowMesh = new Mesh(glow);
  box(glowMesh, -0.35, -0.2, -0.3, 0.35, 1.3, 0.3, { tile: 1, texScale: 1 });
  glowMesh.computeBounds(); glowMesh.additive = true;
  const cold = tex((x, y) => { const k = 0.5 + hash(x, y, 4) * 0.25; return [110 * k, 116 * k, 124 * k]; });
  coldMesh = new Mesh(cold);
  box(coldMesh, -0.35, -0.2, -0.3, 0.35, 1.3, 0.3, { tile: 1, texScale: 1 });
  coldMesh.computeBounds();
}

export class Wonders {
  constructor(ctx) {
    this.ctx = ctx;
    this.cursed = null;      // the cursed place you're in
    this.sapped = 0;
    this.taken = null;       // being taken: { t, phase }
    this.roll = TAKEN_ROLL;
    this.time = 0;
    meshes();
  }

  get night() { return NIGHT(this.ctx.clock().hour); }
  get nightId() { return Monsters.night(this.ctx.clock().hours); }

  // The rings of stones with a tear open tonight.
  tears() {
    const { world, secrets } = this.ctx;
    if (!this.night || !secrets) return [];
    const id = this.nightId;
    return world.map.places.filter((p) => p.kind === 'stones' && secrets.riftOpen(p, id));
  }

  update(dt) {
    const { player, secrets, world } = this.ctx;
    this.time += dt;
    if (this.taken) return this.beingTaken(dt);
    if (!secrets || this.ctx.inPocket() || !player.alive) { this.cursed = null; return; }
    // Cursed ground saps you.
    this.cursed = secrets.cursedAt(player.x, player.z);
    if (this.cursed) {
      player.stats.health = Math.max(0, player.stats.health - DRAIN * dt);
      if (player.stats.health <= 0) this.ctx.kill();
      if (this.sapped <= 0) this.ctx.tell('THE AIR IS THICK AND RED HERE. IT SAPS YOU.', 5);
      this.sapped = 30;
    } else this.sapped = Math.max(0, this.sapped - dt);
    // Out alone in open country at night: sometimes, the sky.
    this.roll -= dt;
    if (this.roll <= 0) {
      this.roll = TAKEN_ROLL;
      // (Not a ghost, or asleep in a tent: they can't find you.)
      if (!this.night || this.ctx.talking() || player.hidden) return;
      const near = world.map.nearest(player.x, player.z, ['village', 'city']);
      if (near && Math.hypot(near.x - player.x, near.z - player.z) < near.r + 140) return;
      const b = world.biomeAt(player.x, player.z);
      if (b !== 0 && b !== 2) return;
      if (Math.random() < TAKEN_CHANCE) this.take();
    }
  }

  take() {
    this.taken = { t: 0 };
    this.ctx.player.frozen = true;
    this.ctx.tell('A LIGHT IN THE SKY...', 4);
  }

  beingTaken(dt) {
    const k = this.taken, { player, world } = this.ctx;
    k.t += dt;
    if (k.t > 4.5 && !k.moved) {
      k.moved = true;
      // Somewhere far off, on dry land, away from towns.
      const m = world.map;
      for (let i = 0; i < 60; i++) {
        const x = (Math.random() * 2 - 1) * (m.half - 200), z = (Math.random() * 2 - 1) * (m.half - 200);
        if (Math.hypot(x - player.x, z - player.z) < 900) continue;
        if (world.landHeight(x, z) < world.waterAt(x, z) + 0.3 || m.siteAt(x, z)) continue;
        if (m.places.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + 40)) continue;
        this.ctx.teleport(x, z, Math.random() * Math.PI * 2);
        break;
      }
      player.stats.stamina = 0;
      this.ctx.bag.add('metal');
    }
    if (k.t > 8) {
      this.taken = null;
      player.frozen = false;
      this.ctx.tell('YOU WAKE IN THE GRASS. HOURS HAVE PASSED. THERE IS SOMETHING IN YOUR BAG.', 7);
    }
  }

  // White over the screen while you're taken (0..1).
  get whiteout() {
    const t = this.taken?.t ?? -1;
    if (t < 0) return 0;
    if (t < 3) return (t / 3) ** 2 * 0.7;
    if (t < 5.5) return Math.min(1, 0.7 + (t - 3));
    return Math.max(0, 1 - (t - 5.5) / 2.5);
  }

  // Things to use in front of you.
  uses() {
    const { player, world, secrets } = this.ctx;
    if (this.ctx.inPocket() || !secrets) return [];
    const out = [];
    for (const p of world.map.places) {
      if (Math.abs(p.x - player.x) > 30 || Math.abs(p.z - player.z) > 30) continue;
      if (p.kind === 'dungeon') {
        const turn = world.layout(p).turn;
        const x = p.x - 2.9 * Math.sin(turn), z = p.z + 2.9 * Math.cos(turn);
        out.push({ label: 'GO DOWN THE STEPS', x, z, reach: 2.4, cone: 1.3, act: () => this.ctx.enterDungeon(p) });
      }
    }
    for (const p of this.tears()) {
      out.push({ label: 'STEP THROUGH THE TEAR', x: p.x, z: p.z, reach: 2.2, cone: 1.4, act: () => this.stepThrough(p) });
    }
    for (const isl of secrets.islands) {
      if (Math.abs(isl.x - player.x) > 10 || Math.abs(isl.z - player.z) > 10) continue;
      out.push({ label: 'TOUCH THE STONE', x: isl.x, z: isl.z, reach: 2, cone: 1.3, act: () => {
        if (!this.night) return this.ctx.tell('THE STONE IS COLD. IT ONLY GLOWS AT NIGHT.');
        this.ctx.enterIsland(isl);
      } });
    }
    return out;
  }

  stepThrough(from) {
    const { world, knowledge } = this.ctx;
    const rings = world.map.places.filter((p) => p.kind === 'stones' && p.id !== from.id);
    if (!rings.length) return;
    const to = rings[Math.floor(Math.random() * rings.length)];
    this.ctx.teleport(to.x + 2.5, to.z + 2.5, Math.random() * Math.PI * 2);
    knowledge.learn(to.id, SEEN, true);
    this.ctx.tell(`YOU STEP THROUGH... AND STAGGER OUT AT ${to.name}.`, 6);
  }

  // Holy water, used here: lift the curse. Returns what happened, or null.
  cleanse() {
    const p = this.cursed ?? this.ctx.secrets?.cursedAt(this.ctx.player.x, this.ctx.player.z);
    if (!p) return null;
    this.ctx.changed({ t: 'cleanse', id: p.id });
    this.cursed = null;
    return `THE RED LIFTS FROM ${p.name}. THE CURSE IS GONE.`;
  }

  // Lights: the tears and the island stones at night.
  lights(list) {
    const { player } = this.ctx;
    if (this.ctx.inPocket()) return;
    for (const p of this.tears()) {
      if (Math.hypot(p.x - player.x, p.z - player.z) < 40) list.push({ pos: [p.x, groundY(p.x, p.z) + 1.8, p.z], color: [0.8, 0.3, 1.2], radius: 10 + Math.sin(this.time * 7) * 1.2 });
    }
    if (!this.night) return;
    for (const isl of this.ctx.secrets?.islands ?? []) {
      if (Math.hypot(isl.x - player.x, isl.z - player.z) < 30) list.push({ pos: [isl.x, groundY(isl.x, isl.z) + 1.2, isl.z], color: [0.4, 0.7, 1.0], radius: 6 });
    }
  }

  draw(renderer) {
    if (this.ctx.inPocket()) return;
    const { player } = this.ctx;
    for (const p of this.tears()) {
      if (Math.hypot(p.x - player.x, p.z - player.z) > 40) continue;
      const s = 1 + Math.sin(this.time * 5) * 0.08;
      renderer.drawMesh(tearMesh, multiply(multiply(translation(p.x, groundY(p.x, p.z) + 0.3, p.z), rotationY(this.time * 0.7)), scaling(s, 1 + Math.sin(this.time * 3) * 0.05, s)));
    }
    for (const isl of this.ctx.secrets?.islands ?? []) {
      if (Math.hypot(isl.x - player.x, isl.z - player.z) > 40) continue;
      renderer.drawMesh(this.night ? glowMesh : coldMesh, translation(isl.x, groundY(isl.x, isl.z), isl.z));
    }
  }

  // Tint the light: red in a cursed place.
  tint(renderer) {
    if (!this.cursed) return;
    const f = renderer.fog;
    f.color = [Math.min(255, f.color[0] * 0.6 + 70), f.color[1] * 0.3, f.color[2] * 0.3].map(Math.round);
    f.far = Math.min(f.far, 16);
    renderer.ambient = [renderer.ambient[0] * 1.1 + 0.05, renderer.ambient[1] * 0.6, renderer.ambient[2] * 0.6];
    if (renderer.sky) renderer.sky = { top: [60, 10, 12], horizon: f.color };
  }
}
