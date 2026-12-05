// What a player character looks like: picked on the NEW CHARACTER page,
// kept in the save, and sent to the other players so they see you as you
// made yourself.
//
// An appearance is a handful of small numbers (an index into each list
// below), so it's tiny to store and send, and easy to check when it comes
// in over the network:
//
//   { sex,       0 male, 1 female (characters from before: male)
//     skin, hair, hairColor, beard, eyes, scar, build, height, tunic,
//     seed,      1..999, varies the stains and wear on the clothes
//     outfit }   'peasant' or 'soldier' (characters made before
//                customization). No longer used: what you wear over your
//                clothes is your armour now (gear.js)
//
// lookFor() turns it, with the armour you wear (gear.js), into the `look`
// that character.js paints and builds. Each armour has a man's and a
// woman's cut of the same thing: on a woman it's longer, down to the
// ankles, with full sleeves; nothing is ever shown that shouldn't be. Plain
// clothes are a tunic and trousers for a man, a long dress with long
// sleeves for a woman. Anyone can wear a COVERED head (a linen coif).

import { PLAYER_LOOK } from './character.js';

// One entry per row of the customization page, in the order shown.
export const OPTIONS = [
  { key: 'sex', label: 'BODY', names: ['MALE', 'FEMALE'], values: ['m', 'f'] },
  { key: 'skin', label: 'SKIN', names: ['PALE', 'FAIR', 'TAN', 'OLIVE', 'BROWN', 'DARK'],
    values: [[222, 190, 166], [204, 158, 126], [186, 140, 104], [166, 126, 90], [134, 92, 64], [94, 62, 44]] },
  { key: 'hair', label: 'HAIR', names: ['SHORT', 'LONG', 'CROPPED', 'BALD', 'COVERED'],
    values: ['short', 'long', 'cropped', 'bald', 'covered'] },
  { key: 'hairColor', label: 'HAIR COLOUR', names: ['BLACK', 'DARK BROWN', 'BROWN', 'AUBURN', 'FAIR', 'GREY'],
    values: [[30, 26, 24], [44, 34, 28], [92, 68, 44], [116, 58, 34], [166, 136, 88], [130, 126, 120]] },
  { key: 'beard', label: 'BEARD', names: ['NONE', 'STUBBLE', 'MOUSTACHE', 'FULL'],
    values: ['none', 'stubble', 'moustache', 'full'] },
  { key: 'eyes', label: 'EYES', names: ['BROWN', 'BLUE', 'GREEN', 'GREY'],
    values: [[70, 48, 30], [60, 92, 124], [64, 80, 66], [98, 102, 106]] },
  { key: 'scar', label: 'SCAR', names: ['NONE', 'SCARRED'], values: [false, true] },
  { key: 'build', label: 'BUILD', names: ['SLIM', 'AVERAGE', 'BROAD'], values: [0.9, 1, 1.1] },
  { key: 'height', label: 'HEIGHT', names: ['SHORT', 'AVERAGE', 'TALL'], values: [0.95, 1, 1.05] },
  { key: 'tunic', label: 'TUNIC', names: ['UNDYED', 'BROWN', 'GREY', 'GREEN', 'MADDER'],
    values: [[150, 138, 112], [104, 80, 58], [106, 104, 98], [84, 92, 66], [122, 76, 56]] },
];

const pick = (list) => Math.floor(Math.random() * list.length);
const newSeed = () => 1 + Math.floor(Math.random() * 999);

// A fresh character: something plain to start from.
export function defaultAppearance() {
  return { sex: 0, skin: 1, hair: 0, hairColor: 2, beard: 1, eyes: 0, scar: 0, build: 1, height: 1, tunic: 0, seed: newSeed(), outfit: 'peasant' };
}

// Everything picked at random (the RANDOM button).
export function randomAppearance() {
  const a = { seed: newSeed(), outfit: 'peasant' };
  for (const o of OPTIONS) a[o.key] = pick(o.values);
  if (a.sex === 1) a.beard = 0;
  return a;
}

// What characters made before customization look like (the old player).
export const LEGACY = { sex: 0, skin: 1, hair: 0, hairColor: 1, beard: 1, eyes: 2, scar: 0, build: 1, height: 1, tunic: 0, seed: 7, outfit: 'soldier' };

// Make anything (an old save, a message from another player) into a valid
// appearance: unknown or out-of-range fields fall back to the defaults.
export function cleanAppearance(a) {
  if (!a || typeof a !== 'object') return { ...LEGACY };
  const out = { seed: Number.isInteger(a.seed) && a.seed > 0 && a.seed < 1000 ? a.seed : 7, outfit: a.outfit === 'peasant' ? 'peasant' : 'soldier' };
  for (const o of OPTIONS) {
    const v = a[o.key];
    out[o.key] = Number.isInteger(v) && v >= 0 && v < o.values.length ? v : LEGACY[o.key];
  }
  if (out.sex === 1) out.beard = 0;
  return out;
}

export const sameAppearance = (a, b) => !!a && !!b && OPTIONS.every((o) => a[o.key] === b[o.key]) && a.seed === b.seed && a.outfit === b.outfit;

// Plain peasant clothes: coarse trousers, cloth leg wraps, soft shoes.
const PEASANT = {
  trousers: [88, 76, 62], boots: [76, 56, 40], leather: [86, 64, 44],
  wool: [70, 64, 54], rope: [150, 128, 88], tabard: [0, 0, 0], sigil: [0, 0, 0],
};

// Armour over the clothes: what it switches on in character.js. The tabard
// on mail and plate is dyed your TUNIC colour.
const ARMOUR_LOOK = {
  padded: { jerkin: true, jerkinColor: [150, 138, 110], leather: [96, 74, 52], tabard: null },
  leather: { jerkin: true, jerkinColor: [92, 64, 42], leather: [70, 50, 34], tabard: null },
  mail: { leather: [72, 52, 36] },
  plate: { leather: [72, 52, 36], armor: true },
};

// The `look` for character.js, plus `size` (overall height scale), for
// someone who looks like `appearance` and wears `armour` (a gear.js id, or
// null for just their clothes).
export function lookFor(appearance, armour = null) {
  const a = cleanAppearance(appearance);
  const v = (key) => OPTIONS.find((o) => o.key === key).values[a[key]];
  const beard = v('beard'), female = v('sex') === 'f';
  const body = {
    seed: a.seed, female,
    skin: v('skin'), hair: v('hairColor'), eyes: v('eyes'), hairStyle: v('hair'),
    beard: !female && beard === 'full', moustache: !female && beard === 'moustache', shaven: female || beard === 'none',
    scar: v('scar'), build: v('build') * (female ? 0.94 : 1), size: v('height') * (female ? 0.97 : 1),
  };
  const tunic = v('tunic');
  const clothes = { ...PEASANT, ...body, outfit: 'peasant', tunic, dress: female };
  const over = ARMOUR_LOOK[armour];
  if (!over) return clothes;
  return {
    ...PLAYER_LOOK, ...PEASANT, ...body, pack: false, armor: false, outfit: 'soldier', tunic,
    tabard: tunic.map((c) => c * 0.8), sigil: tunic.map((c) => c * 0.55),
    dress: female, ...over,
    // The padded jacket is quilted from cloth of your tunic's colour.
    ...(armour === 'padded' ? { jerkinColor: tunic.map((c, i) => c * 0.6 + over.jerkinColor[i] * 0.45) } : {}),
  };
}

// The row values as text, for the menu ("SKIN: TAN").
export function optionName(appearance, o) {
  return o.names[appearance[o.key]] ?? '?';
}
