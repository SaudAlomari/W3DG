// Talking to people, reading signposts, and buying and selling: a panel
// across the bottom of the screen with what's said, and a list of things
// you can say or do. The world keeps going (the person you're talking to
// stops and faces you).
//
// Pick with up / down (W S, arrows, D-pad, left stick) then E, Enter or A;
// or click or tap a line. Esc, B or LEAVE closes it; so does walking off.
//
// Each choice is a tall row (ROW pixels, easy to hit with a thumb). The
// panel stays about the size it would be with short rows, so only about
// half the choices show at once: the list scrolls. Swipe it with a finger,
// turn the mouse wheel over it, or just move down it (the keys, D-pad,
// stick): it follows the choice you're on. A bar on the right shows where
// you are in it.
//
// What people say depends on who they are (people.js): their job, how
// well off they are, whether they're good or wicked, a trait or two, the
// time of day, and whether you've been hurting folk in their town. They
// can tell you who they are, the way to other places (which then go on
// your map), the news (rumours of what's out there: see secrets.js), and
// whether they've seen any other travellers (the other players in the
// world, so friends can find each other). Smiths, innkeepers, priests and
// traders sell things and buy what you've found; an innkeeper will rent
// you a bed, which heals you and makes the inn where you wake up if you
// fall.

import { text, textWidth, rgb } from './font.js';
import { JOBS, title } from './people.js';
import { ITEMS, itemName, itemPrice, HORSE_PRICE } from './items.js';
import { ARMS, armsFor, condition, mendCost, sellValue } from './gear.js';
import { direction, howFar, HEARD } from './knowledge.js';

const W = 320, H = 240;
const LINE = 9, PAD = 6;
const ROW = 18;          // height of one choice
const SWIPE = 4;         // canvas pixels a finger may move and still be a tap

const C = {
  bg: 0xe0100c0a, edge: rgb(110, 92, 70), name: rgb(214, 172, 44), text: rgb(226, 216, 196),
  opt: rgb(190, 180, 160), sel: rgb(255, 238, 200), selBg: rgb(84, 18, 14), dim: rgb(130, 122, 108), coin: rgb(230, 200, 90),
  selEdge: rgb(176, 44, 30), rowEdge: rgb(52, 44, 36), bar: rgb(190, 170, 130), track: rgb(48, 40, 32),
};

// Break `s` into lines of at most `n` characters.
export function wrap(s, n = 50) {
  const out = [];
  let line = '';
  for (const w of s.split(' ')) {
    if ((line + ' ' + w).trim().length > n) { out.push(line); line = w; } else line = (line + ' ' + w).trim();
  }
  if (line) out.push(line);
  return out;
}

const pick = (seed, list) => list[((seed % list.length) + list.length) % list.length];

export class Talk {
  constructor(canvas) {
    this.canvas = canvas;
    this.open = false;
    this.hidden = false; // a menu is over the talk: it waits, deaf, under it
    this.sel = 0;
    this.options = [];   // [{ label, act, dim }]
    this.lines = [];
    this.who = '';
    this.ctx = null;
    this.hover = -1;
    this.scroll = 0;     // pixels the list is scrolled (eases towards scrollTo)
    this.scrollTo = 0;
    this.optY = 0;       // where the list starts on screen (set by draw)
    this.vis = 0;        // how many rows show
    this.swipe = null;   // a finger on the list: { id, y, from, moved }
    const point = (e) => {
      const r = canvas.getBoundingClientRect();
      return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H];
    };
    canvas.addEventListener('mousemove', (e) => {
      if (!this.open || this.hidden || document.pointerLockElement) return;
      this.hover = this.optionAt(...point(e));
      if (this.hover >= 0) this.sel = this.hover;
    });
    canvas.addEventListener('click', (e) => {
      if (!this.open || this.hidden || document.pointerLockElement) return;
      const i = this.optionAt(...point(e));
      if (i >= 0) { this.sel = i; this.choose(); }
    });
    // Wheel over the list: a row at a time.
    canvas.addEventListener('wheel', (e) => {
      if (!this.open || this.hidden || document.pointerLockElement) return;
      e.preventDefault();
      this.scrollBy(Math.sign(e.deltaY) * ROW);
    }, { passive: false });
    // A finger on the list: drag it up and down; a tap (one that didn't
    // move) picks.
    canvas.addEventListener('touchstart', (e) => {
      if (!this.open || this.hidden || this.swipe) return;
      const t = e.changedTouches[0], [x, y] = point(t);
      if (!this.inList(x, y)) return;
      this.swipe = { id: t.identifier, y, from: this.scrollTo, moved: false };
    }, { passive: true });
    canvas.addEventListener('touchmove', (e) => {
      if (!this.open || this.hidden || !this.swipe) return;
      for (const t of e.changedTouches) {
        if (t.identifier !== this.swipe.id) continue;
        e.preventDefault();
        const y = point(t)[1];
        if (Math.abs(y - this.swipe.y) > SWIPE) this.swipe.moved = true;
        if (this.swipe.moved) { this.scrollTo = this.clampScroll(this.swipe.from - (y - this.swipe.y)); this.scroll = this.scrollTo; }
      }
    }, { passive: false });
    canvas.addEventListener('touchend', (e) => {
      if (!this.open || this.hidden) return;
      const t = e.changedTouches[0];
      const sw = this.swipe;
      if (sw && t.identifier !== sw.id) return;
      this.swipe = null;
      if (sw?.moved) { e.preventDefault(); return; }
      const i = this.optionAt(...point(t));
      if (i >= 0) { e.preventDefault(); this.sel = i; this.choose(); }
    }, { passive: false });
    canvas.addEventListener('touchcancel', () => { this.swipe = null; });
  }

  inList(x, y) {
    return x >= PAD && x <= W - PAD && y >= this.optY && y < this.optY + this.vis * ROW;
  }

  optionAt(x, y) {
    if (!this.inList(x, y)) return -1;
    const i = Math.floor((y - this.optY + this.scroll) / ROW);
    return i >= 0 && i < this.options.length ? i : -1;
  }

  // How many rows show for `n` choices: about half (the panel stays the
  // size short rows would make it), but at least two.
  static rows(n) { return Math.max(Math.min(n, 2), Math.ceil(n / 2)); }

  clampScroll(v) { return Math.max(0, Math.min(Math.max(0, (this.options.length - Talk.rows(this.options.length)) * ROW), v)); }
  scrollBy(d) { this.scrollTo = this.clampScroll(this.scrollTo + d); }

  // Scroll so the chosen row is in view.
  follow() {
    const vis = Talk.rows(this.options.length);
    if (this.sel * ROW < this.scrollTo) this.scrollTo = this.sel * ROW;
    else if ((this.sel + 1) * ROW > this.scrollTo + vis * ROW) this.scrollTo = (this.sel + 1 - vis) * ROW;
    this.scrollTo = this.clampScroll(this.scrollTo);
  }

  // Start: `ctx` is everything the conversation needs (see main.js).
  start(ctx) {
    this.ctx = ctx;
    this.open = true;
    if (ctx.sign) return this.readSign(ctx.sign);
    if (ctx.panel) return this.showPanel(ctx.panel);
    this.menu(greeting(ctx));
  }

  // Not a person: a few things to do with something (your tent, your
  // horse). `p`: { title, said, options: [{ label, act }] }; picking one
  // closes the panel, then does it.
  showPanel(p) {
    this.who = p.title;
    this.lines = wrap(p.said, 50).slice(0, 5);
    this.options = p.options.map((o) => ({ ...o, act: () => { this.close(); o.act(); } }));
    this.top();
  }

  // A new list: back to its top.
  top() { this.sel = 0; this.scroll = this.scrollTo = 0; this.swipe = null; }

  close() {
    if (!this.open) return;
    this.open = false;
    this.ctx?.onClose?.();
    this.ctx = null;
  }

  move(d) {
    if (!this.open || !this.options.length) return;
    this.sel = (this.sel + d + this.options.length) % this.options.length;
    this.follow();
  }
  choose() { const o = this.options[this.sel]; if (o && !o.dim) o.act(); }

  // Say `said`, offering `options` (defaults to the main list).
  show(said, options) {
    const ctx = this.ctx, p = ctx.person;
    this.who = p ? `${p.name}${title(p) ? ` . ${title(p)}` : ''}` : ctx.title ?? '';
    this.lines = wrap(said, 50).slice(0, 5);
    this.options = options;
    this.top();
  }

  // The main list of things to say.
  menu(said) {
    const ctx = this.ctx, p = ctx.person;
    const opts = [];
    if (ctx.refuse) { this.show(said, [{ label: 'LEAVE', act: () => this.close() }]); return; }
    opts.push({ label: 'WHO ARE YOU?', act: () => this.menu(whoAmI(ctx)) });
    opts.push({ label: 'WHICH WAY TO...?', act: () => this.ways() });
    opts.push({ label: 'ANY NEWS?', act: () => this.menu(news(ctx)) });
    opts.push({ label: 'SEEN ANY TRAVELLERS?', act: () => this.menu(travellers(ctx)) });
    if (JOBS[p.job]?.sells) opts.push({ label: 'TRADE', act: () => this.shop() });
    if (armsFor(p.job, true).length) {
      opts.push({ label: p.job === 'smith' ? 'BUY ARMS AND ARMOUR' : 'BUY BOWS AND SUCH', act: () => this.arms() });
      if (p.job === 'smith') opts.push({ label: 'MEND MY GEAR', act: () => this.mend() });
      opts.push({ label: 'SELL ARMS OR ARMOUR', act: () => this.sellArms() });
    }
    if (p.job === 'innkeeper') opts.push({ label: `A BED FOR THE NIGHT (${price(ctx, 6)} COINS)`, act: () => this.rest() });
    opts.push({ label: 'LEAVE', act: () => this.close() });
    this.show(said, opts);
  }

  // Ask the way: the nearest towns (and a city), plus anywhere you've heard of.
  ways() {
    const ctx = this.ctx, p = ctx.person, map = ctx.map;
    const here = map.places[p.place];
    const by = (kinds) => map.places.filter((q) => kinds.includes(q.kind) && q.id !== here.id)
      .sort((a, b) => Math.hypot(a.x - here.x, a.z - here.z) - Math.hypot(b.x - here.x, b.z - here.z));
    const asks = [];
    const add = (q, label) => { if (q && !asks.some((a) => a.q === q)) asks.push({ q, label }); };
    add(by(['village'])[0], 'THE NEAREST VILLAGE');
    add(by(['city'])[0], 'THE NEAREST CITY');
    add(by(['village', 'city'])[1], 'ANOTHER TOWN');
    for (const [id, how] of ctx.knowledge.places) {
      const q = map.places[id];
      if (how === HEARD && q.id !== here.id && asks.length < 6) add(q, q.name);
    }
    const opts = asks.map(({ q, label }) => ({ label, act: () => this.menu(theWay(ctx, q)) }));
    opts.push({ label: 'NEVER MIND', act: () => this.menu(pick(p.seed, ['WELL THEN?', 'ANYTHING ELSE?', 'HM?'])) });
    this.show(pick(p.seed + 3, ['WHERE ARE YOU HEADED?', 'LOST, ARE YOU?', 'WHERE TO?']), opts);
  }

  // Buy and sell.
  shop() {
    const ctx = this.ctx, p = ctx.person, bag = ctx.bag;
    // (A priest may keep one of the old books, see ancients.js.)
    const wares = [...shopWares(p, ctx.map), ...(ctx.books?.(p) ?? [])];
    const opts = [];
    for (const id of wares) {
      if (id === 'horse') {
        // Not for the bag: it follows you about (horse.js).
        const cost = price(ctx, HORSE_PRICE), have = ctx.hasHorse?.();
        opts.push({ label: have ? 'A HORSE (YOU HAVE ONE)' : 'BUY A HORSE', right: `${cost}`, dim: have || bag.coins < cost, act: () => {
          if (have || bag.coins < cost || !ctx.buyHorse) return;
          bag.coins -= cost;
          ctx.buyHorse();
          ctx.changed?.();
          this.shopSaid = pick(ctx.tick(), ['SHE IS YOURS. SHE WILL FOLLOW YOU.', 'A GOOD BEAST. FEED HER WELL.', 'TAKE CARE OF HIM.']);
          this.shop();
        } });
        continue;
      }
      const cost = price(ctx, itemPrice(id));
      opts.push({ label: `BUY ${itemName(id, ctx.map)}`, right: `${cost}`, dim: bag.coins < cost, act: () => {
        if (bag.coins < cost) return;
        bag.coins -= cost;
        bag.add(id);
        ctx.changed?.();
        this.shopSaid = pick(ctx.tick(), ['THERE YOU GO.', 'A FAIR PRICE.', 'ANYTHING ELSE?', 'MIND HOW YOU GO WITH IT.']);
        this.shop();
      } });
    }
    const sellable = bag.list().filter((id) => ITEMS[id]?.worth);
    if (sellable.length) {
      const id = sellable[0], gets = Math.max(1, Math.round(ITEMS[id].worth * (p.good < -0.3 ? 0.6 : 0.85)));
      opts.push({ label: `SELL ${itemName(id, ctx.map)} (${bag.count(id)})`, right: `+${gets}`, act: () => {
        if (!bag.take(id)) return;
        bag.coins += gets;
        ctx.changed?.();
        this.shopSaid = pick(ctx.tick(), ['I CAN USE THAT.', "DON'T ASK WHERE I'LL SELL IT.", 'DONE.']);
        this.shop();
      } });
    }
    opts.push({ label: 'BACK', act: () => this.menu(pick(p.seed, ['SUIT YOURSELF.', 'ANYTHING ELSE?'])) });
    const said = this.shopSaid ?? (p.good < -0.3 ? 'COIN FIRST. THEN WE TALK.' : 'HAVE A LOOK.');
    this.shopSaid = null;
    this.show(`${said} (YOU HAVE ${bag.coins} COINS)`, opts);
  }

  // Arms and armour (gear.js): buy one and it's in your hand or on your
  // back straight away (what you had goes in your bag).
  arms() {
    const ctx = this.ctx, p = ctx.person, bag = ctx.bag, g = bag.gear;
    const city = ctx.map.places[p.place]?.kind === 'city';
    const opts = armsFor(p.job, city).map((id) => {
      const a = ARMS[id], cost = price(ctx, a.price);
      return { label: `${a.name}${a.cut ? ` (${Math.round(a.cut * 100)}% LESS HURT)` : ''}`, right: `${cost}`, dim: bag.coins < cost || g.full, act: () => {
        if (bag.coins < cost) return;
        if (g.full) { this.armsSaid = "YOU CAN'T CARRY ANY MORE. SELL SOMETHING."; this.arms(); return; }
        bag.coins -= cost;
        g.use(g.add(id));
        ctx.changed?.();
        this.armsSaid = a.kind === 'a'
          ? pick(ctx.tick(), ['IT FITS YOU WELL.', 'WEAR IT IN GOOD HEALTH.', 'BETTER THAN WHAT YOU HAD.'])
          : pick(ctx.tick(), ['MIND THE EDGE.', 'GOOD STEEL, THAT.', 'USE IT WELL.']);
        this.arms();
      } };
    });
    opts.push({ label: 'BACK', act: () => this.menu(pick(p.seed, ['ANYTHING ELSE?', 'WELL?'])) });
    const said = this.armsSaid ?? (p.job === 'smith' ? (city ? 'THE FINEST IN THE LAND. HAVE A LOOK.' : "IT'S HONEST WORK. HAVE A LOOK.") : 'FROM FAR AWAY, SOME OF IT.');
    this.armsSaid = null;
    this.show(`${said} (YOU HAVE ${bag.coins} COINS)`, opts);
  }

  // A smith mends anything worn back to as good as new.
  mend() {
    const ctx = this.ctx, p = ctx.person, bag = ctx.bag, g = bag.gear;
    const worn = g.items.filter((t) => mendCost(t) > 0);
    const cost = (t) => price(ctx, mendCost(t));
    const fix = (list) => {
      const total = list.reduce((n, t) => n + cost(t), 0);
      if (!list.length || bag.coins < total) return;
      bag.coins -= total;
      for (const t of list) t.d = ARMS[t.id].max;
      ctx.changed?.();
      this.mendSaid = pick(ctx.tick(), ['GOOD AS NEW.', 'THERE. IT WILL HOLD.', 'TOOK SOME DOING, THAT.']);
      this.mend();
    };
    const opts = worn.map((t) => ({ label: `${ARMS[t.id].name} ${condition(t)}%`, right: `${cost(t)}`, dim: bag.coins < cost(t), act: () => fix([t]) }));
    if (worn.length > 1) {
      const all = worn.reduce((n, t) => n + cost(t), 0);
      opts.unshift({ label: 'MEND EVERYTHING', right: `${all}`, dim: bag.coins < all, act: () => fix(worn) });
    }
    opts.push({ label: 'BACK', act: () => this.menu(pick(p.seed, ['ANYTHING ELSE?', 'WELL?'])) });
    const said = this.mendSaid ?? (worn.length ? 'LET ME SEE IT. I CAN FIX THAT.' : 'NOTHING OF YOURS NEEDS MENDING.');
    this.mendSaid = null;
    this.show(`${said} (YOU HAVE ${bag.coins} COINS)`, opts);
  }

  // Sell what you don't have in hand or on.
  sellArms() {
    const ctx = this.ctx, p = ctx.person, bag = ctx.bag, g = bag.gear;
    const k = p.good < -0.3 ? 0.7 : 1;
    const opts = [];
    g.items.forEach((t, i) => {
      if (i === g.hand || i === g.worn) return;
      const gets = Math.max(1, Math.round(sellValue(t) * k));
      opts.push({ label: `SELL ${ARMS[t.id].name} ${condition(t)}%`, right: `+${gets}`, act: () => {
        g.remove(g.items.indexOf(t));
        bag.coins += gets;
        ctx.changed?.();
        this.sellSaid = pick(ctx.tick(), ['I CAN USE THAT.', 'DONE.', "I'LL FIND SOMEONE FOR IT."]);
        this.sellArms();
      } });
    });
    opts.push({ label: 'BACK', act: () => this.menu(pick(p.seed, ['ANYTHING ELSE?', 'WELL?'])) });
    const said = this.sellSaid ?? (opts.length > 1 ? 'WHAT HAVE YOU GOT?' : 'NOT WHAT YOU HOLD OR WEAR. PUT IT AWAY FIRST.');
    this.sellSaid = null;
    this.show(`${said} (YOU HAVE ${bag.coins} COINS)`, opts);
  }

  rest() {
    const ctx = this.ctx, cost = price(ctx, 6);
    if (ctx.bag.coins < cost) return this.menu("NO COIN, NO BED. THERE'S THE STABLE.");
    ctx.bag.coins -= cost;
    ctx.rest();
    this.menu('UP THE STAIRS, SECOND DOOR. YOU SLEEP SOUNDLY. IF YOU COME TO GRIEF OUT THERE, YOU WAKE UP HERE.');
  }

  readSign(sign) {
    const ctx = this.ctx, map = ctx.map;
    const lines = sign.roads.map((r) => {
      const q = map.places[r.to];
      ctx.knowledge.learn(q.id, HEARD);
      return `${q.name}: ${direction(sign.x, sign.z, sign.x + Math.cos(r.a) * 10, sign.z + Math.sin(r.a) * 10)}, ${Math.round(Math.hypot(q.x - sign.x, q.z - sign.z) / 1.5 / 50) * 50} PACES`;
    });
    this.who = `SIGNPOST AT ${map.places[sign.place].name}`;
    this.lines = lines.slice(0, 5);
    this.options = [{ label: 'LEAVE', act: () => this.close() }];
    this.top();
  }

  draw(renderer) {
    if (!this.open) return;
    const c = renderer.color;
    const n = this.options.length, vis = this.vis = Talk.rows(n);
    const h = 14 + this.lines.length * LINE + 4 + vis * ROW + PAD;
    const y0 = H - h - 3;
    for (let y = y0; y < H - 3; y++) for (let x = 3; x < W - 3; x++) {
      const edge = y === y0 || y === H - 4 || x === 3 || x === W - 4;
      if (edge) { c[y * W + x] = C.edge; continue; }
      const v = c[y * W + x];
      c[y * W + x] = 0xff000000 | (((v >> 16) & 0xff) >> 3 << 16) | (((v >> 8) & 0xff) >> 3 << 8) | ((v & 0xff) >> 3);
    }
    text(renderer, this.who, PAD + 2, y0 + 5, 1, C.name);
    if (this.ctx?.bag) text(renderer, `${this.ctx.bag.coins} COINS`, W - PAD - 2, y0 + 5, 1, C.coin, { align: 'right' });
    this.lines.forEach((l, i) => text(renderer, l, PAD + 2, y0 + 16 + i * LINE, 1, C.text));
    // The list: tall rows, scrolled, cut off at the top and bottom of its box.
    const top = this.optY = y0 + 16 + this.lines.length * LINE + 4, bottom = top + vis * ROW;
    this.scrollTo = this.clampScroll(this.scrollTo);
    this.scroll += (this.scrollTo - this.scroll) * 0.35;
    if (Math.abs(this.scrollTo - this.scroll) < 0.5) this.scroll = this.scrollTo;
    const more = n > vis;
    const right = W - PAD - (more ? 6 : 0);
    // Rows that stick out past the box are drawn whole, then what's under
    // the box's edges is put back.
    const keepA = c.slice((top - ROW) * W, top * W), keepB = c.slice(bottom * W, Math.min(H, bottom + ROW) * W);
    this.options.forEach((o, i) => {
      const y = Math.round(top + i * ROW - this.scroll);
      if (y + ROW <= top - 1 || y >= bottom + 1) return;
      const sel = i === this.sel;
      for (let yy = y + 1; yy < y + ROW - 1; yy++) for (let x = PAD; x < right; x++) {
        const edge = yy === y + 1 || yy === y + ROW - 2 || x === PAD || x === right - 1;
        if (sel) c[yy * W + x] = edge ? C.selEdge : C.selBg;
        else if (edge) c[yy * W + x] = C.rowEdge;
      }
      const col = o.dim ? C.dim : sel ? C.sel : C.opt;
      text(renderer, `${sel ? '>' : ' '} ${o.label}`, PAD + 2, y + 6, 1, col);
      if (o.right) text(renderer, o.right, right - 4, y + 6, 1, o.dim ? C.dim : C.coin, { align: 'right' });
    });
    c.set(keepA, (top - ROW) * W);
    c.set(keepB, bottom * W);
    // Where you are in a list longer than the box.
    if (more) {
      const x = W - PAD - 3, len = bottom - top, max = (n - vis) * ROW;
      const th = Math.max(6, Math.round(len * vis / n)), ty = top + Math.round((len - th) * (max ? this.scroll / max : 0));
      for (let y = top; y < bottom; y++) {
        const on = y >= ty && y < ty + th;
        c[y * W + x] = c[y * W + x + 1] = on ? C.bar : C.track;
      }
    }
  }
}

// --- What people say ----------------------------------------------------------------

function price(ctx, base) {
  const p = ctx.person;
  let k = 1 + (p.good < -0.3 ? 0.4 : 0) + (p.traits.includes('GREEDY') ? 0.3 : 0) - (p.traits.includes('GENEROUS') ? 0.2 : 0);
  if (ctx.wanted) k += 1;
  return Math.max(1, Math.round(base * k));
}

function shopWares(p, map) {
  const region = map.places[p.place].region;
  switch (p.job) {
    case 'innkeeper': return ['bread', 'stew', 'ale', 'tent', `map:${region}`];
    case 'stablehand': return ['horse'];
    case 'smith': return ['torch', 'bread'];
    case 'priest': return ['draught', 'tonic', 'holywater'];
    default: {
      // Traders and merchants: potions, torches, and maps of this region and
      // the ones round about.
      const near = map.regions.map((r, i) => [Math.hypot(r.x - map.places[p.place].x, r.z - map.places[p.place].z), i]).sort((a, b) => a[0] - b[0]).slice(0, 3).map(([, i]) => `map:${i}`);
      return ['draught', 'tonic', 'torch', 'tent', 'horse', ...near];
    }
  }
}

function greeting(ctx) {
  const p = ctx.person, s = p.seed + ctx.day;
  const hour = ctx.hour;
  if (ctx.wanted) {
    ctx.refuse = p.stage !== 'child';
    return pick(s, ["YOU'RE THE ONE WHO'S BEEN HURTING FOLK. GET AWAY FROM ME.", 'MURDERER! SOMEBODY CALL THE GUARD!', 'I WANT NOTHING TO DO WITH YOU.']);
  }
  if (p.job === 'outlaw') return pick(s, ['YOUR PURSE. NOW.', 'WRONG PLACE TO WANDER, FRIEND.']);
  if (p.stage === 'child') return pick(s, ['ARE YOU A KNIGHT?', 'MAM SAYS NOT TO TALK TO STRANGERS.', 'WANT TO SEE A FROG?', "YOU TALK FUNNY. WHERE ARE YOU FROM?"]);
  if (ctx.lying) return pick(s, ['MM? WHA... IT IS THE MIDDLE OF THE NIGHT!', 'GET OUT OF MY HOUSE!']);
  const time = hour < 5 || hour >= 22 ? 'NIGHT' : hour < 12 ? 'MORNING' : hour < 18 ? 'DAY' : 'EVENING';
  const hi = time === 'NIGHT' ? "IT'S LATE TO BE ABOUT." : `GOOD ${time}.`;
  if (p.good < -0.4) return pick(s, ['WHAT DO YOU WANT?', 'MAKE IT QUICK.', `${hi} WHAT'S IT TO YOU?`, "YOU'VE A FAT PURSE, STRANGER."]);
  if (p.wealth === 'rich') return pick(s, [`${hi} YOU ARE NOT FROM HERE, I THINK.`, 'YES? I AM BUSY.', `${hi} STATE YOUR BUSINESS.`]);
  if (p.traits.includes('CHEERFUL') || p.traits.includes('KIND')) return pick(s, [`${hi} WELCOME TO ${ctx.map.places[p.place].name}!`, `${hi} YOU LOOK WEARY, TRAVELLER.`, 'WELL MET, STRANGER!']);
  if (p.traits.includes('NERVOUS')) return pick(s, ['OH! YOU STARTLED ME.', 'Y-YES?']);
  if (p.traits.includes('DRUNKARD') && hour >= 17) return pick(s, ['ANOTHER ONE! ...HIC.', 'HAVE WE MET? YOU HAVE TWO HEADS.']);
  return pick(s, [`${hi}`, `${hi} CAN I HELP YOU?`, 'AYE?', 'STRANGER.']);
}

function whoAmI(ctx) {
  const p = ctx.person, here = ctx.map.places[p.place].name, s = p.seed;
  if (p.job === 'outlaw') return `${p.name}. REMEMBER IT WHEN THEY HANG ME.`;
  if (p.stage === 'child') return `I'M ${p.first}! I'M ${p.age}. ${pick(s, ['I CAN WHISTLE.', 'MY DA IS STRONG.', 'I FOUND A DEAD RAT.'])}`;
  const job = {
    farmer: 'I WORK THE FIELDS. BACK-BREAKING, AND THE RAIN RUINS HALF OF IT.',
    fisher: 'I FISH. THE RIVER GIVES, WHEN IT WANTS TO.',
    miner: 'I DIG. ORE, COAL, WHATEVER THE HILL GIVES UP.',
    woodcutter: 'I CUT WOOD. SOMEONE HAS TO KEEP THE FIRES GOING.',
    smith: 'I KEEP THE FORGE. BLADES AND ARMOUR, AND I MEND WHAT YOU BREAK.',
    innkeeper: 'I KEEP THE INN. ALE, STEW, A BED IF YOU PAY.',
    priest: 'I KEEP THE CHAPEL, AND PRAY FOR SOULS. YOURS TOO.',
    miller: 'I GRIND THE GRAIN AT THE MILL.',
    stablehand: 'I MIND THE HORSES. THEY ARE BETTER COMPANY THAN MOST.',
    merchant: 'I BUY AND SELL. MOSTLY SELL.',
    trader: 'I TRADE IN THE HALL. MAPS, CURES, ALL SORTS.',
    guard: `I KEEP THE PEACE IN ${here}. SO KEEP IT.`,
    watchman: 'I WATCH THE ROAD. NOTHING GETS PAST ME. MOSTLY.',
    lord: `THIS IS MY TOWN. YOU ARE IN MY TOWN.`,
    lady: 'I AM THE LADY OF THIS HOUSE.',
    reeve: 'I KEEP THE ACCOUNTS AND THE PEACE FOR THE LORD.',
    hunter: 'I HUNT THE WOODS. DEER, BOAR. WOLVES, WHEN THEY COME TOO CLOSE.',
    labourer: 'I DO WHAT WORK THERE IS.',
    beggar: 'NOBODY. A COPPER FOR NOBODY?',
    elder: `I'VE LIVED IN ${here} ${p.age - 10} YEARS AND MORE.`,
  }[p.job] ?? 'NOBODY YOU NEED TO KNOW.';
  const trait = {
    PIOUS: 'GOD KEEP YOU.', GREEDY: 'TIME IS MONEY, MIND.', CRUEL: 'NOW GO AWAY.', SLY: "AND WHO ARE YOU, I WONDER?",
    GOSSIP: 'AND I HEAR EVERYTHING, ASK ANYONE.', SUPERSTITIOUS: "DON'T WHISTLE AFTER DARK. THEY HEAR.", TIRED: 'AND I AM TIRED.',
  }[p.traits[0]] ?? '';
  return `${p.name}. ${job} ${trait}`.trim();
}

function theWay(ctx, q) {
  const p = ctx.person, here = ctx.map.places[p.place];
  const d = Math.hypot(q.x - here.x, q.z - here.z);
  // The wicked sometimes send you the wrong way (but you still learn of it).
  const lie = p.good < -0.5 && (p.seed + q.id) % 3 === 0;
  const dir = direction(here.x, here.z, q.x, q.z);
  const wrong = { NORTH: 'SOUTH', SOUTH: 'NORTH', EAST: 'WEST', WEST: 'EAST' };
  const said = lie ? dir.replace(/NORTH|SOUTH|EAST|WEST/g, (m) => wrong[m]) : dir;
  ctx.knowledge.learn(q.id, HEARD);
  const road = ctx.map.roads.some((r) => !r.lane && ((r.from === here.id && r.to === q.id) || (r.to === here.id && r.from === q.id)));
  return `${q.name}? ${said} OF HERE, ${howFar(d)}.${road ? ' FOLLOW THE ROAD, THERE IS A SIGN.' : ''}${q.kind === 'city' ? ' BIG PLACE. WALLS.' : ''}`;
}

function news(ctx) {
  const p = ctx.person, list = ctx.rumours;
  if (!list.length) return 'NOTHING EVER HAPPENS HERE.';
  // Each person knows a few rumours: the ones nearest them, and changes by the day.
  const here = ctx.map.places[p.place];
  const near = list.map((r) => [r.x === undefined ? 400 : Math.hypot(r.x - here.x, r.z - here.z), r])
    .sort((a, b) => a[0] - b[0]).slice(0, p.traits.includes('GOSSIP') ? 12 : 6).map(([, r]) => r);
  const r = near[(p.seed + ctx.day * 7 + (ctx.asked = (ctx.asked ?? 0) + 1)) % near.length];
  if (r.place !== undefined) ctx.knowledge.learn(r.place, HEARD);
  const opener = pick(p.seed + ctx.asked, ['THEY SAY', 'I HEARD', 'FOLK SAY', 'WORD IS']);
  return `${opener} ${r.text(here)}`;
}

function travellers(ctx) {
  const p = ctx.person, here = ctx.map.places[p.place];
  const others = ctx.others.filter((o) => o.name);
  if (!others.length) return pick(p.seed, ['NOBODY BUT YOU. STRANGE TIMES.', "STRANGERS? JUST YOU.", 'NO ONE COMES THIS WAY.']);
  const o = others[(ctx.asked2 = (ctx.asked2 ?? -1) + 1) % others.length];
  const d = Math.hypot(o.x - here.x, o.z - here.z);
  const near = ctx.map.nearest(o.x, o.z, ['village', 'city', 'ruin', 'stones', 'dungeon']);
  if (d < here.r + 40) return `ONE CALLED ${o.name} IS HERE IN ${here.name} NOW. ${direction(here.x, here.z, o.x, o.z)} SIDE OF TOWN.`;
  ctx.knowledge.learn(near.id, HEARD);
  if (d < 700) return `AYE, ONE CALLED ${o.name} WENT BY NOT LONG AGO. NOW NEAR ${near.name}, ${direction(here.x, here.z, near.x, near.z)} OF HERE, THEY SAY.`;
  return `A STRANGER CALLED ${o.name}? I HEARD TELL OF ONE OUT NEAR ${near.name}. ${direction(here.x, here.z, near.x, near.z)}, A LONG WAY.`;
}
