// The people of a world: everyone who lives in its villages and cities
// (and the outlaws camped in its ruins), worked out from the seed like
// the land, so every player's browser knows the same people by the same
// names. Nobody is stored; a town's folk are made the first time anyone
// needs them (see society.js, which brings them to life near players).
//
// A person:
//   id          place id * 1000 + number (stable, so it can be sent and saved)
//   name        first name and family name ("EDRIC THATCHER")
//   sex, age    'm' | 'f'; years
//   stage       'child' | 'adult' | 'elder'
//   wealth      'poor' | 'common' | 'rich'
//   job         see JOBS (what they do all day, and where)
//   home        the building they sleep in (an index into town.buildings)
//   bed         where in it (a spot, see village.js)
//   work        { b, spot } where they work, or null
//   temper      'weak' | 'defensive' | 'hostile' (see npc.js)
//   good        -1 (wicked) .. 1 (good-hearted)
//   traits      a few words that colour how they talk (see talk.js)
//   look, size  what they look like (character.js), how tall
//   weapon      what they fight with if it comes to it (a WEAPONS id)

import { makeRng } from './names.js';
import { townNature } from './village.js';

const MALE = ['ADAM', 'ALDRIC', 'ALWIN', 'ANSEL', 'BALDRIC', 'BENNET', 'BERTRAM', 'COLIN', 'CUTHBERT', 'DUNSTAN', 'EDGAR', 'EDRIC', 'EDWIN', 'GARETH', 'GERVASE', 'GILES', 'GODWIN', 'GORAN', 'HAMO', 'HUGH', 'JOCELYN', 'LEOFRIC', 'MARTIN', 'NED', 'OSBERT', 'OSWIN', 'PIERS', 'RALF', 'ROBIN', 'ROGER', 'SIMKIN', 'THURSTAN', 'TOBIAS', 'ULRIC', 'WALTER', 'WAT', 'WULFRIC', 'WYMOND'];
const FEMALE = ['ADA', 'AGNES', 'ALICE', 'AVELINE', 'BEATRICE', 'CECILY', 'EDITH', 'ELLA', 'EMMA', 'ISOLDE', 'JOAN', 'JULIANA', 'MABEL', 'MARGERY', 'MARTA', 'MATILDA', 'MAUD', 'MILDRED', 'ODA', 'PETRONILLA', 'ROHESE', 'ROSAMUND', 'SIBYL', 'TIFFANY', 'WYNN', 'YSOLT'];
const FAMILY = ['ASHDOWN', 'ATWOOD', 'BARKER', 'BLACKWOOD', 'BRACKEN', 'CARTER', 'COLDWELL', 'CROFT', 'DYER', 'FENN', 'FLETCHER', 'GREAVES', 'HALE', 'HAYWARD', 'HOLT', 'KNAPP', 'LANGLEY', 'MARSH', 'MOSS', 'NASH', 'OAKES', 'PIKE', 'REEVE', 'ROOK', 'SAWYER', 'SHAW', 'STOKES', 'THATCHER', 'THORNE', 'TOOKE', 'UNDERHILL', 'WARD', 'WEAVER', 'WEBB', 'WYCH', 'YARROW'];
const OUTLAW = ['ONE-EAR', 'THE KNIFE', 'BLACKTOOTH', 'THE RAT', 'CROWBAIT', 'GALLOWS', 'THE HOUND', 'REDHAND', 'NO-NOSE', 'THE SHADE'];

// Jobs: what they're called, where they work (a kind of building or a
// spot list in the town), whether they fight back (and with what).
export const JOBS = {
  farmer: { title: 'FARMER', at: 'field' },
  fisher: { title: 'FISHER', at: 'rack' },
  miner: { title: 'MINER', at: 'mine' },
  woodcutter: { title: 'WOODCUTTER', at: 'logs' },
  smith: { title: 'SMITH', at: 'smithy', fights: 'sword', sells: true },
  innkeeper: { title: 'INNKEEPER', at: 'tavern', sells: true, late: true },
  priest: { title: 'PRIEST', at: 'chapel', sells: true },
  miller: { title: 'MILLER', at: 'mill' },
  stablehand: { title: 'STABLEHAND', at: 'stable', sells: true },
  merchant: { title: 'MERCHANT', at: 'stall', sells: true },
  trader: { title: 'TRADER', at: 'hall', sells: true },
  guard: { title: 'GUARD', at: 'guard', fights: 'sword', guard: true },
  watchman: { title: 'WATCHMAN', at: 'watchtower', fights: 'bow', guard: true },
  lord: { title: 'LORD', at: 'keep' },
  lady: { title: 'LADY', at: 'keep' },
  reeve: { title: 'REEVE', at: 'manor' },
  hunter: { title: 'HUNTER', at: null, fights: 'bow', roams: true },
  labourer: { title: 'LABOURER', at: null, roams: true },
  beggar: { title: 'BEGGAR', at: null, roams: true },
  child: { title: 'CHILD', at: null, roams: true },
  elder: { title: 'ELDER', at: null },
  outlaw: { title: 'OUTLAW', at: null, fights: 'any' },
};

// What a trade's own people do (the many hands a village lives by).
const TRADE_JOB = { farming: 'farmer', fishing: 'fisher', mining: 'miner', logging: 'woodcutter', market: 'labourer' };
const HOMES = ['cottage', 'longhouse', 'townhouse', 'manor'];

const TRAITS_GOOD = ['KIND', 'HONEST', 'PIOUS', 'CHEERFUL', 'GENEROUS', 'BRAVE'];
const TRAITS_BAD = ['GREEDY', 'CRUEL', 'SLY', 'SURLY', 'COWARDLY', 'BITTER'];
const TRAITS_ANY = ['GOSSIP', 'TIRED', 'NERVOUS', 'DRUNKARD', 'CURIOUS', 'QUIET', 'SUPERSTITIOUS'];

// Colours for clothes.
const POOR_CLOTH = [[150, 138, 112], [104, 80, 58], [106, 104, 98], [96, 86, 70], [120, 108, 86]];
const COMMON_CLOTH = [[84, 92, 66], [122, 76, 56], [92, 70, 52], [70, 80, 92], [128, 112, 80]];
const RICH_CLOTH = [[120, 30, 34], [44, 58, 110], [40, 84, 60], [96, 40, 96], [150, 116, 40]];
const SKINS = [[222, 190, 166], [204, 158, 126], [186, 140, 104], [166, 126, 90], [134, 92, 64], [94, 62, 44]];
const HAIRS = [[30, 26, 24], [44, 34, 28], [92, 68, 44], [116, 58, 34], [166, 136, 88]];
const EYES = [[70, 48, 30], [60, 92, 124], [64, 80, 66], [98, 102, 106]];
const pick = (rng, list) => list[Math.floor(rng() * list.length)];

export class People {
  constructor(world) {
    this.world = world;
    this.map = world.map;
    this.towns = new Map();    // place id -> { place, town, folk }
  }

  // Everyone in a place (village, city, or the outlaws at a ruin).
  of(place) {
    let t = this.towns.get(place.id);
    if (!t) this.towns.set(place.id, t = this.populate(place));
    return t;
  }

  // A person by id (their town is made if need be), or null.
  person(id) {
    const place = this.map.places[Math.floor(id / 1000)];
    if (!place) return null;
    return this.of(place).folk[id % 1000] ?? null;
  }

  populate(place) {
    const rng = makeRng(place.seed ^ 0x6c8e9cf5);
    const folk = [];
    if (place.kind === 'ruin') return { place, town: null, folk: this.outlaws(place, rng) };
    if (place.kind !== 'village' && place.kind !== 'city') return { place, town: null, folk };
    const pieces = this.world.layout(place), town = pieces.town;
    const B = town.buildings;
    const add = (o) => {
      const p = { id: place.id * 1000 + folk.length, place: place.id, ...o };
      folk.push(p);
      return p;
    };
    const family = () => pick(rng, FAMILY);
    const person = (sex, age, wealth, fam, home, bed) => {
      const first = this.firstName(rng, sex, folk);
      const stage = age < 14 ? 'child' : age >= 60 ? 'elder' : 'adult';
      const good = Math.max(-1, Math.min(1, (rng() + rng() + rng()) / 1.5 - 1 + (wealth === 'rich' ? -0.15 : 0)));
      const traits = [];
      traits.push(good > 0.2 ? pick(rng, TRAITS_GOOD) : good < -0.3 ? pick(rng, TRAITS_BAD) : pick(rng, TRAITS_ANY));
      if (rng() < 0.6) traits.push(pick(rng, TRAITS_ANY));
      return add({ name: `${first} ${fam}`, first, family: fam, sex, age, stage, wealth, job: stage === 'child' ? 'child' : stage === 'elder' ? 'elder' : null, home, bed, work: null, good, traits, seed: 1 + Math.floor(rng() * 998) });
    };

    // Households, one to each home, as many as its beds hold.
    const homes = B.map((b, i) => [b, i]).filter(([b]) => HOMES.includes(b.kind) || b.kind === 'barracks');
    for (const [b, i] of homes) {
      if (b.kind === 'barracks') continue;
      const beds = b.spots?.bed ?? [];
      if (!beds.length) continue;
      const wealth = b.kind === 'manor' ? 'rich' : b.kind === 'townhouse' ? (rng() < 0.35 ? 'rich' : 'common') : rng() < 0.45 ? 'poor' : 'common';
      const fam = family();
      let bed = 0;
      const adults = rng() < 0.82 ? 2 : 1;
      const first = rng() < 0.5 ? 'm' : 'f';
      for (let a = 0; a < adults; a++) person(a === 0 ? first : first === 'm' ? 'f' : 'm', 20 + Math.floor(rng() * 34), wealth, fam, i, beds[bed++ % beds.length]);
      // Children share a bed; an old parent may live with them.
      const kids = adults === 2 && rng() < 0.6 ? 1 + Math.floor(rng() * Math.min(3, beds.length)) : 0;
      for (let k = 0; k < kids; k++) person(rng() < 0.5 ? 'm' : 'f', 4 + Math.floor(rng() * 10), wealth, fam, i, beds[Math.min(beds.length - 1, bed + (k >> 1))]);
      if (beds.length > 2 && rng() < 0.3) person(rng() < 0.5 ? 'm' : 'f', 60 + Math.floor(rng() * 22), wealth, fam, i, beds[beds.length - 1]);
    }

    // Jobs: each workplace takes the adults it needs.
    const idle = () => folk.filter((p) => p.stage === 'adult' && !p.job);
    const hire = (job, b, spot, want = (p) => true) => {
      const free = idle().filter(want);
      if (!free.length) return null;
      const p = free[Math.floor(rng() * free.length)];
      p.job = job;
      p.work = { b, spot };
      return p;
    };
    B.forEach((b, i) => {
      const work = b.spots?.work ?? [];
      const job = { smithy: 'smith', tavern: 'innkeeper', chapel: 'priest', mill: 'miller', stable: 'stablehand', mine: 'miner', logs: 'woodcutter', rack: 'fisher', hall: 'trader', manor: 'reeve' }[b.kind] ?? (b.role === 'stall' ? 'merchant' : null);
      if (job && work.length) {
        const n = job === 'miner' ? 2 : 1;
        for (let k = 0; k < n; k++) hire(job, i, k % work.length);
      }
      if (b.kind === 'keep') {
        const lord = hire('lord', i, 0, (p) => p.wealth === 'rich') ?? hire('lord', i, 0);
        if (lord) {
          lord.wealth = 'rich';
          const spouse = folk.find((p) => p.home === lord.home && p !== lord && p.stage === 'adult' && !p.job);
          if (spouse) { spouse.job = spouse.sex === 'f' ? 'lady' : 'lord'; spouse.work = { b: i, spot: 0 }; }
        }
      }
    });
    // Guards: at the keep's gate, the town gates, the watchtowers.
    const posts = [];
    B.forEach((b, i) => { for (const s of b.spots?.guard ?? []) posts.push({ b: i, spot: s }); });
    B.forEach((b, i) => { if (b.kind === 'watchtower') posts.push({ b: i, spot: 0, job: 'watchman' }); });
    for (const g of town.gates) posts.push({ b: -1, spot: g });
    const barracks = B.findIndex((b) => b.kind === 'barracks');
    const nGuards = place.kind === 'city' ? posts.length * 2 : Math.min(posts.length, town.size === 'large' ? 3 : town.palisade ? 2 : 1);
    for (let k = 0; k < nGuards; k++) {
      const post = posts[k % posts.length];
      if (!post) break;
      let p = place.kind === 'city' && barracks >= 0 ? null : hire(post.job ?? 'guard', post.b, post.spot, (q) => q.sex === 'm' || rng() < 0.3);
      if (!p && barracks >= 0) {
        // City guards live in the barracks.
        const beds = B[barracks].spots?.bed ?? [];
        p = person(rng() < 0.85 ? 'm' : 'f', 20 + Math.floor(rng() * 25), 'common', family(), barracks, beds[k % Math.max(1, beds.length)]);
        p.job = post.job ?? 'guard';
        p.work = { b: post.b, spot: post.spot };
      }
      if (p) p.night = k % 2 === 1; // every other guard keeps watch at night
    }
    // Fields want farmers.
    for (const f of town.fields) {
      for (let k = 0; k < 2; k++) hire('farmer', -1, f.spots?.work?.[k] ?? { x: f.x, z: f.z, a: 0 });
    }
    // Everyone else lives by the trade, or hunts, labours or begs.
    for (const p of idle()) {
      const r = rng();
      p.job = place.kind === 'city'
        ? (p.wealth === 'poor' && r < 0.3 ? 'beggar' : r < 0.6 ? 'labourer' : 'merchant')
        : (town.style === 'forest' && r < 0.25 ? 'hunter' : r < 0.75 ? TRADE_JOB[town.trade] : 'labourer');
      if (p.job === 'merchant') { p.job = 'labourer'; }
    }
    for (const p of folk) {
      // Farmers and the like without a workplace of their own work wherever
      // their trade is in town.
      if (!p.work && JOBS[p.job]?.at) {
        const at = JOBS[p.job].at;
        const i = B.findIndex((b) => b.kind === at || b.role === at);
        if (i >= 0) p.work = { b: i, spot: Math.floor(rng() * Math.max(1, B[i].spots?.work?.length ?? 1)) };
        else if (at === 'field' && town.fields.length) {
          const f = pick(rng, town.fields);
          p.work = { b: -1, spot: pick(rng, f.spots?.work ?? [{ x: f.x, z: f.z, a: 0 }]) };
        }
      }
      this.dress(p, rng, place, town);
    }
    return { place, town, folk };
  }

  firstName(rng, sex, folk) {
    const list = sex === 'f' ? FEMALE : MALE;
    for (let i = 0; i < 6; i++) {
      const n = pick(rng, list);
      if (!folk.some((p) => p.first === n)) return n;
    }
    return pick(rng, list);
  }

  // A small band of outlaws camped in a ruin.
  outlaws(place, rng) {
    if (rng() < 0.35) return [];
    const n = 2 + Math.floor(rng() * 3), folk = [];
    for (let i = 0; i < n; i++) {
      const sex = rng() < 0.8 ? 'm' : 'f';
      const first = this.firstName(rng, sex, folk);
      const p = {
        id: place.id * 1000 + i, place: place.id, name: `${first} ${pick(rng, OUTLAW)}`, first, family: '', sex,
        age: 18 + Math.floor(rng() * 30), stage: 'adult', wealth: 'poor', job: 'outlaw', home: -1, bed: null,
        work: { b: -1, spot: { x: place.x + (rng() - 0.5) * 10, z: place.z + (rng() - 0.5) * 10, a: rng() * 6 } },
        good: -0.6 - rng() * 0.4, traits: [pick(rng, TRAITS_BAD)], seed: 1 + Math.floor(rng() * 998),
      };
      folk.push(p);
      this.dress(p, rng, place, null);
    }
    return folk;
  }

  // Temper, weapon and clothes.
  dress(p, rng, place, town) {
    const job = JOBS[p.job] ?? JOBS.labourer;
    if (p.job === 'outlaw') p.temper = 'hostile';
    else if (p.stage !== 'adult') p.temper = 'weak';
    else if (job.fights) p.temper = 'defensive';
    else p.temper = rng() < (p.good < -0.3 ? 0.55 : 0.3) ? 'defensive' : 'weak';
    p.weapon = p.temper === 'weak' ? 'none'
      : job.fights === 'any' ? pick(rng, ['sword', 'sword', 'bow', 'fists', 'flameGlove'])
        : job.fights ?? (rng() < 0.7 ? 'fists' : 'sword');

    const f = p.sex === 'f';
    const cloth = pick(rng, p.wealth === 'rich' ? RICH_CLOTH : p.wealth === 'poor' ? POOR_CLOTH : COMMON_CLOTH);
    const grey = p.stage === 'elder';
    const hair = grey ? [130 + rng() * 30, 126 + rng() * 30, 120 + rng() * 30] : pick(rng, HAIRS);
    const hairStyle = f ? (rng() < 0.75 ? 'long' : 'short') : grey && rng() < 0.5 ? 'bald' : pick(rng, ['short', 'short', 'cropped', 'long', 'bald']);
    const beardRoll = rng();
    const look = {
      seed: p.seed, outfit: 'peasant', skin: pick(rng, SKINS), hair, eyes: pick(rng, EYES), hairStyle,
      beard: !f && p.stage !== 'child' && beardRoll < 0.3, moustache: !f && p.stage !== 'child' && beardRoll >= 0.3 && beardRoll < 0.45,
      shaven: f || p.stage === 'child' || beardRoll > 0.75, scar: p.job === 'outlaw' || (p.temper !== 'weak' && rng() < 0.15),
      build: p.stage === 'child' ? 0.85 : f ? 0.88 + rng() * 0.08 : 0.92 + rng() * 0.2,
      tunic: cloth, trousers: p.wealth === 'rich' ? [60, 50, 46] : [88, 76, 62], boots: [76, 56, 40], leather: [86, 64, 44],
      wool: p.wealth === 'rich' ? cloth.map((c) => c * 0.6) : [70, 64, 54], rope: p.wealth === 'rich' ? [170, 140, 70] : [150, 128, 88],
      tabard: [0, 0, 0], sigil: [0, 0, 0], dress: f && p.stage !== 'child' ? true : f && rng() < 0.5,
    };
    if (p.wealth === 'rich' && p.stage === 'adult') look.cloak = rng() < 0.7;
    if (p.job === 'priest') { look.hood = true; look.cloak = true; look.wool = [58, 52, 48]; look.tunic = [62, 56, 50]; look.dress = true; }
    if (p.job === 'outlaw') { look.hood = rng() < 0.6; look.cloak = rng() < 0.5; look.wool = [48, 44, 38]; }
    if (p.job === 'hunter') { look.cloak = true; look.wool = [70, 82, 52]; }
    if (p.job === 'guard' || p.job === 'watchman') {
      // Guards wear the soldier's mail under a tabard in their town's colours.
      const colours = [[110, 30, 28], [40, 58, 96], [44, 78, 52], [120, 100, 40], [70, 40, 90]];
      const c = colours[(place.seed >>> 3) % colours.length];
      Object.assign(look, { outfit: 'soldier', tabard: c, sigil: [190, 170, 120], armor: p.job === 'guard', trousers: [56, 52, 50], boots: [40, 32, 26], wool: [52, 50, 44], dress: false });
    }
    if (p.job === 'lord' || p.job === 'lady') { look.cloak = true; look.wool = [90, 20, 24]; }
    p.size = p.stage === 'child' ? 0.6 + Math.min(1, (p.age - 4) / 10) * 0.2 : p.stage === 'elder' ? 0.94 : (f ? 0.94 : 0.98) + rng() * 0.08;
    look.size = p.size;
    p.look = look;
  }
}

// What to call someone: "EDRIC THATCHER, THE SMITH".
export function title(p) {
  const j = JOBS[p.job]?.title ?? '';
  if (p.job === 'child') return p.sex === 'f' ? 'A GIRL' : 'A BOY';
  if (p.job === 'elder') return p.sex === 'f' ? 'AN OLD WOMAN' : 'AN OLD MAN';
  return j;
}

export { townNature };
