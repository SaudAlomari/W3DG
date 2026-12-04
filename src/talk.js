// Talking to people, reading signposts, and buying and selling: a panel
// across the bottom of the screen with what's said, and a list of things
// you can say or do. The world keeps going (the person you're talking to
// stops and faces you).
//
// Pick with up / down (W S, arrows, D-pad) then E, Enter or A; or click
// or tap a line. Esc, B or LEAVE closes it; so does walking off.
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
import { ITEMS, itemName, HORSE_PRICE } from './items.js';
import { direction, howFar, HEARD } from './knowledge.js';

const W = 320, H = 240;
const PANEL_Y = 128, LINE = 9, PAD = 6;

const C = {
  bg: 0xe0100c0a, edge: rgb(110, 92, 70), name: rgb(214, 172, 44), text: rgb(226, 216, 196),
  opt: rgb(190, 180, 160), sel: rgb(255, 238, 200), selBg: rgb(84, 18, 14), dim: rgb(130, 122, 108), coin: rgb(230, 200, 90),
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
    this.sel = 0;
    this.options = [];   // [{ label, act, dim }]
    this.lines = [];
    this.who = '';
    this.ctx = null;
    this.hover = -1;
    const point = (e) => {
      const r = canvas.getBoundingClientRect();
      return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H];
    };
    canvas.addEventListener('mousemove', (e) => {
      if (!this.open || document.pointerLockElement) return;
      this.hover = this.optionAt(...point(e));
      if (this.hover >= 0) this.sel = this.hover;
    });
    canvas.addEventListener('click', (e) => {
      if (!this.open || document.pointerLockElement) return;
      const i = this.optionAt(...point(e));
      if (i >= 0) { this.sel = i; this.choose(); }
    });
    canvas.addEventListener('touchend', (e) => {
      if (!this.open) return;
      const t = e.changedTouches[0];
      const i = this.optionAt(...point(t));
      if (i >= 0) { e.preventDefault(); this.sel = i; this.choose(); }
    }, { passive: false });
  }

  optionAt(x, y) {
    if (x < PAD || x > W - PAD) return -1;
    const i = Math.floor((y - this.optY) / LINE);
    return i >= 0 && i < this.options.length ? i : -1;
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
    this.sel = 0;
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.ctx?.onClose?.();
    this.ctx = null;
  }

  move(d) { if (this.open && this.options.length) this.sel = (this.sel + d + this.options.length) % this.options.length; }
  choose() { const o = this.options[this.sel]; if (o && !o.dim) o.act(); }

  // Say `said`, offering `options` (defaults to the main list).
  show(said, options) {
    const ctx = this.ctx, p = ctx.person;
    this.who = p ? `${p.name}${title(p) ? ` . ${title(p)}` : ''}` : ctx.title ?? '';
    this.lines = wrap(said, 50).slice(0, 5);
    this.options = options;
    this.sel = 0;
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
    const wares = shopWares(p, ctx.map);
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
      const cost = price(ctx, id.startsWith('map:') ? 30 : ITEMS[id].price);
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
    this.sel = 0;
  }

  draw(renderer) {
    if (!this.open) return;
    const c = renderer.color;
    const h = 14 + this.lines.length * LINE + 4 + this.options.length * LINE + PAD;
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
    this.optY = y0 + 16 + this.lines.length * LINE + 4;
    this.options.forEach((o, i) => {
      const y = this.optY + i * LINE;
      if (i === this.sel) for (let yy = y - 1; yy < y + 8; yy++) for (let x = PAD; x < W - PAD; x++) c[yy * W + x] = C.selBg;
      const col = o.dim ? C.dim : i === this.sel ? C.sel : C.opt;
      text(renderer, `${i === this.sel ? '>' : ' '} ${o.label}`, PAD + 2, y, 1, col);
      if (o.right) text(renderer, o.right, W - PAD - 4, y, 1, o.dim ? C.dim : C.coin, { align: 'right' });
    });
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
    smith: 'I KEEP THE FORGE. TOOLS, NAILS, THE ODD BLADE.',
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
