// Low-poly humanoid characters built entirely from code, PS1 style.
//
// Look: realistic proportions in grim dark-fantasy gear (chainmail under a
// faded tabard, leather, rusty plate, hoods and ragged cloaks).
//
// A character is a small tree of rigid body parts (a "bone hierarchy"):
//
//   hips ─┬─ torso ─┬─ head
//         │         ├─ upper arm L ── forearm L
//         │         └─ upper arm R ── forearm R
//         ├─ thigh L ── shin L ── foot L
//         └─ thigh R ── shin R ── foot R
//
// Each part is one mesh (a few tapered boxes) modelled around its own joint,
// so rotating the joint swings the part and everything hanging off it. That's
// how most PS1 characters worked: no skinning, just segments that pivot.
//
// All of a character's skin, clothes, armour and face live in one 128x128
// texture atlas that is painted from code; each box face points at a region
// of it. The character faces +Z in its own space and stands on y = 0.

import { Mesh } from './mesh.js';
import { Texture, hash, fbm } from './texture.js';
import { multiply, translation, rotationX, rotationY, rotationZ } from './math.js';

const ATLAS = 128;

// Atlas regions in pixels: [x, y, width, height]. A hooded look paints its
// hood into the four head regions instead of a bare head.
const R = {
  face: [0, 0, 32, 32],
  headSide: [32, 0, 32, 32],   // drawn for the character's left; mirrored for the right
  headBack: [64, 0, 32, 32],
  hairTop: [96, 0, 32, 32],
  torsoFront: [0, 32, 32, 48],
  torsoBack: [32, 32, 32, 48],
  torsoSide: [64, 32, 16, 48],
  sleeve: [80, 32, 16, 32],     // upper arm
  fore: [96, 32, 16, 32],       // bracer or gauntlet
  hand: [112, 32, 16, 16],      // glove
  skin: [112, 48, 16, 16],
  plate: [80, 64, 16, 16],
  mail: [96, 64, 16, 16],
  leather: [112, 64, 16, 16],
  pelvisFront: [0, 80, 32, 16],
  pelvisSide: [32, 80, 16, 16],
  hair: [48, 80, 16, 16],
  pauldron: [64, 80, 16, 16],
  boot: [80, 80, 16, 16],
  wool: [96, 80, 16, 16],       // cloak / mantle / hood cloth
  thigh: [0, 96, 16, 32],
  shin: [16, 96, 16, 32],
  cloak: [32, 96, 32, 32],
  cloakSide: [64, 96, 16, 32],
  pack: [80, 96, 16, 16],
  packSide: [96, 96, 16, 16],
};
const mirror = (r) => [...r, true];

// --- Texture -------------------------------------------------------------

const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const mixc = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const grey = (c, t) => { const g = (c[0] + c[1] + c[2]) / 3; return mixc(c, [g, g, g], t); };

const METAL = [122, 118, 108], RUST = [110, 66, 40], MAIL = [108, 106, 100];

// Paint the atlas for one character. `look` holds the palette and options
// (see LOOKS at the bottom of this file).
export function characterTexture(look) {
  const tex = new Texture(ATLAS);
  const seed = look.seed;
  const { skin, hair, eyes, tabard, leather, trousers, boots, wool } = look;
  // Cropped hair is painted like short hair, shaved close to the scalp.
  const cropped = look.hairStyle === 'cropped';
  const style = cropped ? 'short' : look.hairStyle;
  const peasant = look.outfit === 'peasant';
  // Quilted or leather jacket colour (armour: padded jacket, jerkin).
  const jk = look.jerkinColor ?? leather;
  // A linen coif covering the hair, ears and neck (hair style 'covered').
  const covered = style === 'covered';
  const coifAt = (x, y) => mul(grime([196, 186, 164], x, y, 33), (x + y) % 7 === 0 ? 0.9 : 1);

  const paint = (rect, fn) => {
    const [rx, ry, rw, rh] = rect;
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const c = fn(x, y, rw, rh);
        tex.set(rx + x, ry + y, c[0], c[1], c[2]);
      }
    }
  };
  // Worn cloth and leather: blotchy dirt, the odd dark speck, a little
  // washed-out.
  const grime = (c, x, y, s = 0) => {
    let k = 0.74 + fbm(x / 32, y / 32, 3, seed + s) * 0.4;
    if (hash(x, y, seed + s) > 0.94) k *= 0.72;
    return grey(mul(c, k), 0.12);
  };
  // Dull plate: brushed streaks and patches of rust.
  const metal = (x, y, s = 0) => {
    let c = mul(METAL, 0.8 + hash(x, y >> 3, seed + s) * 0.15 + (hash(x, y, s) - 0.5) * 0.1);
    const r = fbm(x / 16, y / 16, 2, seed + s + 9);
    if (r > 0.62) c = mixc(c, RUST, (r - 0.62) * 2.5);
    return c;
  };
  // Chainmail: staggered rows of rings, rust creeping in.
  const mail = (x, y, s = 0) => {
    let c = mul(MAIL, ((x + (y >> 1)) & 1) === 0 ? 1 : 0.55);
    if (y & 1) c = mul(c, 0.82);
    const r = fbm(x / 16, y / 16, 2, seed + s + 3);
    if (r > 0.6) c = mixc(c, RUST, (r - 0.6) * 2);
    return mul(c, 0.85 + hash(x, y, s + 2) * 0.2);
  };
  const skinAt = (x, y) => mul(skin, 0.96 + (hash(x, y, seed + 4) - 0.5) * 0.06);
  const hairAt = (x, y) => mul(hair, 0.7 + hash(x, 0, seed + 5) * 0.35 + (hash(x, y >> 2, seed + 6) - 0.5) * 0.15);
  const scalpAt = cropped ? (x, y) => mixc(skinAt(x, y), hairAt(x, y), 0.62) : hairAt;
  const stubble = (c, x, y) => (look.shaven ? c : mixc(c, hair, 0.12 + hash(x, y, seed + 8) * 0.2));
  // Temperament headband (see npc.js): a strip of dyed cloth.
  const bandAt = (x, y, top) => mul(look.band, (y === top + 2 ? 0.75 : 1) * (0.9 + hash(x, y, seed + 9) * 0.14));
  const isBand = (y, top) => look.band && y >= top && y <= top + 2;

  if (look.hood) {
    // Hood: a rim of cloth round a deep shadow, a gaunt face half lost in it.
    paint(R.face, (x, y) => {
      if (x <= 3 || x >= 28 || y <= 3) {
        if (isBand(y, 4) || (y <= 3 && isBand(y + 3, 4))) return bandAt(x, y, 1);
        return mul(grime(wool, x, y), x <= 1 || x >= 30 || y <= 1 ? 0.8 : 1.1);
      }
      const light = Math.max(0, Math.min(1, (y - 6) / 14));
      let c = [20, 18, 16];
      if (x >= 7 && x <= 24 && y >= 11) {
        c = mul(skin, 0.3 + light * 0.75);
        if (x <= 8 || x >= 23) c = mul(c, 0.7);
        if (y === 15 && ((x >= 9 && x <= 13) || (x >= 18 && x <= 22))) c = mul(c, 0.4);
        if (y === 16 && ((x >= 10 && x <= 13) || (x >= 18 && x <= 21))) c = [12, 10, 10];
        if (y === 16 && (x === 12 || x === 19)) c = mixc(eyes, [200, 190, 160], 0.5);
        if (y >= 18 && y <= 22 && (x === 9 || x === 22)) c = mul(c, 0.7);
        if (y >= 17 && y <= 21 && x === 16) c = mul(c, 1.15);
        if (y === 22 && (x === 15 || x === 17)) c = mul(c, 0.6);
        if (look.scar && x >= 19 && x <= 20 && y >= 17 && y <= 24 && (x + y) % 2) c = mixc(c, [120, 60, 50], 0.5);
        if (y >= 23) c = mixc(c, mul(hair, 0.9), look.beard ? 0.7 : 0.3 + hash(x, y, 7) * 0.3);
        if (y === 25 && x >= 13 && x <= 19) c = [46, 30, 28];
      }
      return c;
    });
    paint(R.headSide, (x, y) => {
      if (isBand(y, 4)) return bandAt(x, y, 4);
      const c = grime(wool, x, y, 1);
      return (x + (y >> 2)) % 9 === 0 ? mul(c, 0.8) : c;
    });
    paint(R.headBack, (x, y) => {
      if (isBand(y, 4) || (look.band && y > 6 && y < 14 && (x === 15 || x === 16))) return bandAt(x, y, 4);
      const c = grime(wool, x, y, 2);
      return x === 15 ? mul(c, 0.75) : c;
    });
    paint(R.hairTop, (x, y) => grime(wool, x, y, 3));
  } else {
    // Bare head, 32x32: shaded sides, brows, eyes, nose, mouth, stubble or
    // a beard, and the hairline for the hair style.
    paint(R.face, (x, y) => {
      let c = skinAt(x, y);
      if (x <= 2 || x >= 29) c = mul(c, 0.8);
      else if (x <= 5 || x >= 26) c = mul(c, 0.9);
      if (y >= 30) c = mul(c, 0.78);
      if (y >= 16 && y <= 24 && (x === 6 || x === 25)) c = mul(c, 0.92);           // cheekbones
      if (y === 11 && ((x >= 6 && x <= 12) || (x >= 19 && x <= 25))) c = mul(hair, 0.8);
      if (y === 10 && ((x >= 7 && x <= 11) || (x >= 20 && x <= 24))) c = mul(hair, 0.9);
      if (y === 12 && ((x >= 6 && x <= 12) || (x >= 19 && x <= 25))) c = mul(c, 0.78);
      if (y === 13 && ((x >= 7 && x <= 11) || (x >= 20 && x <= 24))) c = mul(c, 0.55);
      if ((y === 14 || y === 15) && ((x >= 7 && x <= 11) || (x >= 20 && x <= 24))) {
        c = [200, 192, 178];
        if (x === 9 || x === 10 || x === 21 || x === 22) c = y === 14 ? mul(eyes, 0.7) : eyes;
      }
      if (y === 16 && ((x >= 7 && x <= 11) || (x >= 20 && x <= 24))) c = mul(c, 0.86); // tired eyes
      if (y >= 13 && y <= 20 && x === 16) c = mul(c, 1.07);                            // nose ridge
      if (y >= 14 && y <= 20 && x === 14) c = mul(c, 0.86);
      if (y === 21 && (x === 14 || x === 17)) c = mul(c, 0.62);
      if (y === 22 && x >= 14 && x <= 17) c = mul(c, 0.88);
      if ((y >= 23 && x >= 5 && x <= 26) || (y >= 18 && (x <= 6 || x >= 25))) c = stubble(c, x, y);
      if (look.beard && ((y >= 22 && !(y === 25 && x >= 12 && x <= 19)) || ((x <= 6 || x >= 25) && y >= 14))) c = hairAt(x, y);
      if (y === 25 && x >= 12 && x <= 19) c = [skin[0] * 0.66, skin[1] * 0.44, skin[2] * 0.42];
      if (y === 26 && x >= 13 && x <= 18 && !look.beard) c = [skin[0] * 0.8, skin[1] * 0.58, skin[2] * 0.54];
      if (look.moustache && (((y === 23 || y === 24) && x >= 11 && x <= 20) || (y >= 25 && y <= 27 && (x === 11 || x === 20)))) c = hairAt(x, y);
      if (look.scar && x >= 22 && x <= 23 && y >= 9 && y <= 20 && (x + y) % 2) c = mixc(c, [130, 64, 54], 0.55);
      // A woman's face: finer brows, a little colour in the lips.
      if (look.female) {
        if ((y === 10 || y === 11) && (x === 6 || x === 12 || x === 19 || x === 25)) c = skinAt(x, y);
        if (y === 25 && x >= 12 && x <= 19) c = [skin[0] * 0.78, skin[1] * 0.48, skin[2] * 0.48];
        if (y === 26 && x >= 13 && x <= 18) c = [skin[0] * 0.86, skin[1] * 0.6, skin[2] * 0.58];
      }
      if (covered && (y <= 7 || x <= 3 || x >= 28 || y >= 29)) return coifAt(x, y);
      // Hairline.
      if (style === 'short' && (y <= 4 || (y <= 6 && (x <= 4 || x >= 27)) || (y === 5 && x >= 18 && x <= 25))) c = scalpAt(x, y);
      if (style === 'long' && (y <= 5 || x <= 2 || x >= 29)) c = hairAt(x, y);
      if (style === 'bald' && y <= 1) c = mul(c, 0.9);
      if (isBand(y, 6)) c = bandAt(x, y, 6);
      return c;
    });
    // Head side, 32x32, with u = 0 at the front of the face.
    paint(R.headSide, (x, y) => {
      let c = skinAt(x, y);
      if (x <= 2) c = mul(c, 1.04);
      if (x >= 15 && x <= 19 && y >= 12 && y <= 21) c = mul(c, x === 15 || y === 21 ? 0.7 : x === 19 ? 0.82 : 0.92); // ear
      if (y >= 18 && x <= 12) c = stubble(c, x, y);
      if (look.beard && y >= 14 && x <= 14) c = hairAt(x, y);
      if (y >= 29 && x <= 18) c = mul(c, 0.82);
      if (style === 'short' && (y <= 7 || (x >= 20 && y <= 25) || (x >= 11 && x <= 14 && y <= 16))) c = scalpAt(x, y);
      if (style === 'long' && (y <= 7 || x >= 6)) c = hairAt(x, y);
      if (style === 'bald' && x >= 19 && y >= 8 && y <= 16) c = hairAt(x, y);
      if (covered && (x >= 4 || y <= 7 || y >= 26)) c = coifAt(x, y);
      if (isBand(y, 6)) c = bandAt(x, y, 6);
      return c;
    });
    paint(R.headBack, (x, y) => {
      let c = scalpAt(x, y);
      if (style === 'short' && y >= 26) c = mul(skinAt(x, y), y === 26 ? 0.75 : 0.9);
      if (style === 'bald' && (y < 8 || y > 16)) c = skinAt(x, y);
      if (covered) c = coifAt(x, y);
      if (isBand(y, 6) || (look.band && y > 8 && y < 16 && (x === 15 || x === 16))) c = bandAt(x, y, 6);
      return c;
    });
    paint(R.hairTop, (x, y) => (style === 'bald' ? mul(skinAt(x, y), 1.05) : x === 20 ? mul(scalpAt(x, y), 0.7) : scalpAt(x, y)));
  }
  if (covered) paint(R.hairTop, coifAt);
  paint(R.hair, (x, y) => (covered ? coifAt(x, y) : hairAt(x, y)));
  paint(R.skin, (x, y) => skinAt(x, y));

  // Torso: mail, a tabard down the middle with a faded sigil, a belt, and
  // a baldric across the chest. Backpack straps if there's a pack.
  const torso = (front) => (x, y, w) => {
    let c = look.jerkin ? grime(jk, x, y, 15) : mail(x, y);
    if (look.jerkin && (x % 6 === 0) && y > 4) c = mul(c, 0.82);          // quilting
    if (tabard && x >= 8 && x <= 23 && y >= 6) {
      c = grime(tabard, x, y, 4);
      if (x === 8 || x === 23) c = mul(c, 0.7);
      const d = Math.abs(x - 15.5) + Math.abs(y - 20);
      if (front && d < 5 && d > 3) c = grime(look.sigil, x, y, 5);
    }
    if (y >= 35 && y <= 38) { c = grime(leather, x, y, 6); if (front && x >= 14 && x <= 17) c = metal(x, y, 1); }
    if (front && !look.pack && Math.abs((x - 4) - (y - 2) * 0.8) < 1.6 && y < 35) c = grime(leather, x, y, 7);
    if (look.pack && front && y < 35 && (x === 4 || x === 5 || x === 26 || x === 27)) c = grime(look.strap, x, y, 7);
    if (x <= 1 || x >= w - 2) c = mul(c, 0.8);
    return c;
  };
  paint(R.torsoFront, torso(true));
  paint(R.torsoBack, torso(false));
  paint(R.torsoSide, (x, y) => (y >= 35 && y <= 38 ? grime(leather, x, y, 6) : look.jerkin ? grime(jk, x, y, 15) : mail(x, y, 1)));
  paint(R.plate, (x, y) => metal(x, y));
  paint(R.mail, (x, y) => (look.jerkin ? grime(jk, x, y, 15) : mail(x, y, 2)));
  paint(R.leather, (x, y) => grime(leather, x, y, 8));
  paint(R.pauldron, (x, y) => {
    let c = metal(x, y, 3);
    if (y === 0) c = mul(c, 1.3);
    if (y === 15 || x === 0 || x === 15) c = mul(c, 0.6);
    if ((x === 3 || x === 12) && y === 3) c = [170, 160, 140];               // rivets
    return c;
  });
  paint(R.sleeve, (x, y) => (look.jerkin ? mul(grime(jk, x, y, 16), x === 8 ? 0.8 : 1) : mail(x, y, 4)));
  // Forearm: plate gauntlet with lames if armoured, else a laced bracer.
  paint(R.fore, (x, y) => {
    if (look.armor) {
      let c = metal(x, y, 5);
      if (y % 7 === 0) c = mul(c, 0.6);
      if (y % 7 === 1) c = mul(c, 1.2);
      return c;
    }
    if (y < 8) return look.jerkin ? grime(jk, x, y, 16) : mail(x, y, 4);
    let c = grime(mul(leather, 0.8), x, y, 9);
    if (y === 8 || y === 31) c = mul(c, 0.6);
    if ((x === 7 || x === 8) && y % 4 === 2) c = [150, 130, 96];             // lacing
    return c;
  });
  paint(R.hand, (x, y) => {
    let c = grime(mul(leather, 0.75), x, y, 10);
    if (y === 4 && x % 4 === 1) c = mul(c, 0.75);                           // knuckles
    return y >= 14 ? mul(c, 0.75) : c;
  });
  paint(R.boot, (x, y) => { const c = grime(boots, x, y, 10); return y >= 13 ? mul(c, 0.6) : y === 0 ? mul(c, 1.2) : c; });
  // Shin: plate greave, or the top of a tall boot.
  paint(R.shin, (x, y) => {
    if (look.armor && y < 20) {
      let c = metal(x, y, 6);
      if (x === 7 || x === 8) c = mul(c, 1.2);
      if (y === 0 || y === 19) c = mul(c, 0.6);
      return c;
    }
    if (!look.armor && y < 10) return grime(trousers, x, y, 12);
    let c = grime(boots, x, y, 10);
    if (y === (look.armor ? 20 : 10)) c = mul(c, 1.3);
    return c;
  });
  // Pelvis: the tabard hanging down the front and back, ragged at the
  // hem, mail at the sides.
  const pelvis = (x, y) => {
    if (tabard && x >= 8 && x <= 23) {
      const c = grime(tabard, x, y, 4);
      return y >= 13 && hash(x, 0, seed + 11) > 0.5 ? mul(c, 0.4) : c;
    }
    return look.jerkin ? grime(jk, x, y, 15) : mail(x, y, 7);
  };
  paint(R.pelvisFront, pelvis);
  paint(R.pelvisSide, (x, y) => (look.jerkin ? grime(jk, x, y, 15) : mail(x, y, 7)));
  paint(R.thigh, (x, y) => { const c = grime(trousers, x, y, 12); return x === 0 || x === 15 ? mul(c, 0.85) : c; });
  paint(R.wool, (x, y) => grime(wool, x, y, 3));
  // Cloak: heavy wool with folds, worn ragged at the hem (black = torn away;
  // the hem strips are cut to different lengths too).
  const cloak = (x, y, h, s) => {
    let c = grime(wool, x, y, s);
    if (x % 8 === 0) c = mul(c, 0.75);
    if (x % 8 === 4) c = mul(c, 1.1);
    const tear = h - 1 - Math.floor(hash(x, 0, seed + s + 20) * 5);
    if (y > tear) return mul(wool, 0.25);
    if (y > tear - 3) c = mul(c, 0.7);
    return c;
  };
  paint(R.cloak, (x, y, w, h) => cloak(x, y, h, 13));
  paint(R.cloakSide, (x, y, w, h) => cloak(x, y, h, 14));

  if (peasant) paintPeasant(look, paint, grime, skinAt);
  if (look.undead) paintUndead(look, paint, grime);

  if (look.pack) {
    // Leather pack: a flap with a stitched edge and a brass clasp.
    const lth = look.strap;
    paint(R.pack, (x, y, w, h) => {
      let c = grime(lth, x, y, 17);
      if (x === 0 || x === w - 1 || y === h - 1) c = mul(c, 0.7);
      if (y <= 6) c = mul(c, 1.12);
      if (y === 7) c = mul(c, 0.6);
      if (y === 6 && x >= 2 && x <= w - 3 && (x & 1)) c = mul(c, 0.8);
      if (y >= 5 && y <= 8 && x >= 7 && x <= 8) c = [150, 126, 70];
      if (y === 12 && x >= 3 && x <= 12) c = mul(c, 0.82);
      return c;
    });
    paint(R.packSide, (x, y, w) => { const c = grime(lth, x, y, 17); return x === 0 || x === w - 1 ? mul(c, 0.75) : c; });
  }

  return tex;
}

// The risen dead, painted over everything else. A skeleton: a skull, ribs
// in the dark of the chest, bare bones for limbs (rags and rusty bits of
// its old gear left where they were). A ghoul: grey flesh, sunken face,
// eyes that shine yellow.
function paintUndead(look, paint, grime) {
  const BONE = [196, 188, 160], DARK = [24, 20, 18];
  const bone = (x, y) => mul(BONE, 0.72 + hash(x, y, look.seed + 40) * 0.22 + (fbm(x / 16, y / 16, 2, look.seed) - 0.5) * 0.3);
  if (look.undead === 'ghoul') {
    paint(R.face, (x, y) => {
      let c = grime(look.skin, x, y, 41);
      if (y >= 12 && y <= 17 && ((x >= 6 && x <= 12) || (x >= 19 && x <= 25))) c = mul(c, 0.45);
      if ((y === 14 || y === 15) && (x === 9 || x === 10 || x === 21 || x === 22)) c = [255, 220, 70];
      if (y >= 23 && y <= 26 && x >= 10 && x <= 21) c = y === 23 || y === 26 ? [150, 140, 90] : DARK;
      return c;
    });
    return;
  }
  paint(R.face, (x, y) => {
    let c = bone(x, y);
    if (x <= 2 || x >= 29) c = mul(c, 0.75);
    // Eye sockets, nose hole, teeth.
    const eye = (cx) => (x - cx) ** 2 + ((y - 14) * 1.2) ** 2 < 11;
    if (eye(9) || eye(22)) c = DARK;
    if (look.glow && (y === 14 || y === 15) && (x === 9 || x === 22)) c = look.glow;
    if (y >= 18 && y <= 21 && x >= 15 && x <= 16 + (y - 18 > 1 ? 1 : 0)) c = DARK;
    if (y >= 24 && y <= 27 && x >= 9 && x <= 22) c = x % 2 ? mul(BONE, 0.95) : mul(BONE, 0.5);
    if (y === 25 || y === 26) c = y === 25 ? mul(c, 0.8) : c;
    if (y >= 29) c = mul(c, 0.6);
    return c;
  });
  paint(R.headSide, (x, y) => mul(bone(x, y), x > 20 ? 0.85 : 1));
  paint(R.headBack, (x, y) => mul(bone(x, y), 0.9));
  paint(R.hairTop, (x, y) => bone(x, y));
  paint(R.hair, (x, y) => bone(x, y));
  paint(R.skin, (x, y) => bone(x, y));
  // Ribs: curved bars down the chest with dark between, a spine at the back.
  const ribs = (spine) => (x, y, w) => {
    if (y >= 34) return y >= 40 ? mul(bone(x, y), 0.8) : grime([70, 56, 42], x, y, 42);
    const mid = Math.abs(x - w / 2);
    if (spine ? mid < 2 : mid < 1.5) return bone(x, y);
    const curve = (y + Math.floor(mid * mid / 40)) % 6;
    return curve < 3 ? mul(bone(x, y), 0.9 - curve * 0.05) : DARK;
  };
  paint(R.torsoFront, ribs(false));
  paint(R.torsoBack, ribs(true));
  paint(R.torsoSide, (x, y) => (y % 6 < 3 && y < 34 ? bone(x, y) : DARK));
  // Limbs: a bone down the middle of each face, dark round it.
  const limb = (x, y, w) => (Math.abs(x - w / 2) < w * 0.28 || y % 13 === 0 ? bone(x, y) : DARK);
  for (const r of [R.sleeve, R.fore, R.thigh, R.shin, R.hand]) paint(r, limb);
  paint(R.boot, (x, y) => (x % 4 === 0 ? DARK : bone(x, y)));
  paint(R.pelvisFront, (x, y, w) => (Math.abs(x - w / 2) < 10 && y < 9 ? bone(x, y) : y > 11 ? DARK : grime([60, 50, 40], x, y, 43)));
  paint(R.pelvisSide, (x, y) => (y < 7 ? bone(x, y) : DARK));
}

// Plain peasant clothes, over the top of the regions painted above: a
// coarse tunic with a laced neck and a rope belt, sleeves rolled up to bare
// forearms, bare hands, trousers bound with cloth wraps, soft shoes.
function paintPeasant(look, paint, grime, skinAt) {
  const { tunic, trousers, boots, rope } = look;
  // Coarse weave: a faint crosshatch over the usual wear.
  const cloth = (x, y, s = 0) => mul(grime(tunic, x, y, 20 + s), ((x + y) & 1) ? 0.95 : 1.03);
  const ropeAt = (x, y) => mul(rope, (x + y) % 3 === 0 ? 0.7 : 0.95 + hash(x, y, 31) * 0.1);
  const torso = (front) => (x, y, w) => {
    let c = cloth(x, y);
    if (x === 7 || x === 24) c = mul(c, 0.88);                                // seams
    if (front && y <= 1 && x >= 12 && x <= 19) c = skinAt(x, y);              // neck
    if (front && y >= 2 && y <= 8 && x >= 15 && x <= 16) c = mul(skinAt(x, y), 0.85); // slit
    if (front && y >= 2 && y <= 8 && (x === 14 || x === 17) && y % 2 === 0) c = mul(rope, 0.8); // laces
    if (y >= 34 && y <= 36) c = ropeAt(x, y);                                 // belt
    if (front && x >= 11 && x <= 12 && y >= 37 && y <= 43) c = ropeAt(x, y);  // knot ends
    if (y >= 37 && y <= 38) c = mul(c, 0.86);                                 // gathered under the belt
    if (x <= 1 || x >= w - 2) c = mul(c, 0.82);
    return c;
  };
  paint(R.torsoFront, torso(true));
  paint(R.torsoBack, torso(false));
  paint(R.torsoSide, (x, y) => (y >= 34 && y <= 36 ? ropeAt(x, y) : cloth(x, y, 1)));
  paint(R.mail, (x, y) => cloth(x, y, 2));
  paint(R.sleeve, (x, y) => mul(cloth(x, y, 3), x === 8 ? 0.85 : 1));
  // Sleeve rolled up just below the elbow, then bare forearm (a woman's
  // dress has long sleeves, down to a cuff at the wrist).
  paint(R.fore, (x, y) => {
    if (look.female) return mul(cloth(x, y, 4), y >= 28 ? 0.8 : x === 8 ? 0.9 : 1);
    if (y < 9) return mul(cloth(x, y, 4), y === 8 ? 0.7 : y >= 6 ? 1.1 : 1);
    return mul(skinAt(x, y), y >= 30 ? 0.9 : 1);
  });
  paint(R.hand, (x, y) => {
    let c = skinAt(x, y);
    if (y === 4 && x % 4 === 1) c = mul(c, 0.82);                             // knuckles
    if (y >= 9 && x % 4 === 0) c = mul(c, 0.86);                              // fingers
    return y >= 14 ? mul(c, 0.8) : c;
  });
  // The tunic hangs to mid-thigh, its hem a little ragged.
  const skirt = (x, y) => {
    const c = cloth(x, y, 5);
    if (y >= 14 && hash(x, 0, look.seed + 12) > 0.6) return mul(c, 0.5);
    return y >= 13 ? mul(c, 0.82) : c;
  };
  paint(R.pelvisFront, skirt);
  paint(R.pelvisSide, skirt);
  paint(R.thigh, (x, y) => { const c = grime(trousers, x, y, 12); return x === 0 || x === 15 ? mul(c, 0.85) : c; });
  // Shins: trousers bound with criss-crossed cloth wraps, then the shoe.
  paint(R.shin, (x, y) => {
    if (y >= 24) { const c = grime(boots, x, y, 10); return y === 24 ? mul(c, 1.25) : c; }
    let c = grime(trousers, x, y, 12);
    if (y >= 6 && ((y + (x >> 1)) % 5 === 0 || (y - (x >> 1) + 16) % 5 === 0)) c = mul(grime(mul(tunic, 0.8), x, y, 13), 0.9);
    return c;
  });
  paint(R.boot, (x, y) => { const c = grime(boots, x, y, 10); return y >= 13 ? mul(c, 0.55) : y === 0 ? mul(c, 1.15) : c; });
  paint(R.leather, (x, y) => grime(boots, x, y, 8));
}

// --- Geometry ------------------------------------------------------------

// Add a box to `m`, tapered so the top can be a different size from the
// bottom. It spans y0..y1 around the part's joint, centred on x = xOff and
// z = zOff. `faces` maps front/back/left/right/top/bottom to atlas regions
// (left is the character's left, +X); a missing face isn't built.
function partBox(m, { w, d, wt = w, dt = d, y0, y1, x = 0, z = 0 }, faces) {
  // Corner from signs: sx, sz in {-1, 1}; sy picks bottom (-1) or top (+1).
  const P = (sx, sy, sz) => {
    const hw = (sy > 0 ? wt : w) / 2, hd = (sy > 0 ? dt : d) / 2;
    return [x + sx * hw, sy > 0 ? y1 : y0, z + sz * hd];
  };
  const quads = {
    front: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
    back: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
    left: [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]],
    right: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]],
    top: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]],
    bottom: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
  };
  // Corner order is bottom-left, bottom-right, top-right, top-left of the
  // texture region. Insetting a quarter texel keeps samples off the
  // neighbouring region when the interpolated UV lands on an edge.
  const st = [[0, 1], [1, 1], [1, 0], [0, 0]];
  for (const [name, rect] of Object.entries(faces)) {
    if (!rect) continue;
    const [rx, ry, rw, rh, flip] = rect;
    const idx = quads[name].map((c, i) => {
      const p = P(...c);
      const s = flip ? 1 - st[i][0] : st[i][0];
      const u = (rx + 0.25 + s * (rw - 0.5)) / ATLAS;
      const v = (ry + 0.25 + st[i][1] * (rh - 0.5)) / ATLAS;
      return m.addVertex(p[0], p[1], p[2], u, v);
    });
    m.addQuad(idx[0], idx[1], idx[2], idx[3]);
  }
}

// Same region on all four sides, with separate top and bottom.
const sides = (side, top, bottom = top) => ({
  front: side, back: side, left: side, right: mirror(side), top, bottom,
});

// Cloak hem: each strip of the cloak ends at its own length.
const HEM = [-0.5, -0.6, -0.46, -0.64, -0.54];

// Body plan in metres for a character about 1.8 m tall. Each part has a
// parent, a joint position relative to the parent's joint, and its boxes.
// The joints sit where they always have, so the poses, weapons and cameras
// all still line up.
function bodyPlan(look) {
  const head = look.hood
    ? [
      [{ w: 0.1, d: 0.11, y0: -0.01, y1: 0.08 }, sides(R.skin, R.skin)],
      [{ w: 0.25, d: 0.28, wt: 0.21, dt: 0.25, y0: 0.02, y1: 0.33, z: -0.01 },
        { front: R.face, back: R.headBack, left: R.headSide, right: mirror(R.headSide), top: R.hairTop, bottom: R.wool }],
      // The hood's peak.
      [{ w: 0.12, d: 0.12, wt: 0.02, dt: 0.04, y0: 0.32, y1: 0.39, z: -0.07 }, sides(R.wool, R.wool)],
    ]
    : [
      [{ w: 0.1, d: 0.11, y0: -0.01, y1: 0.08 }, sides(R.skin, R.skin)],
      // Skull, narrower at the jaw; a nose that sticks out; ears.
      [{ w: 0.165, d: 0.2, wt: 0.2, dt: 0.23, y0: 0.06, y1: 0.3, z: 0.01 },
        { front: R.face, back: R.headBack, left: R.headSide, right: mirror(R.headSide), top: R.hairTop, bottom: R.skin }],
      [{ w: 0.035, d: 0.04, wt: 0.025, dt: 0.02, y0: 0.14, y1: 0.195, z: 0.13 }, sides(R.skin, R.skin)],
      ...[-1, 1].map((ex) => [{ w: 0.02, d: 0.05, y0: 0.14, y1: 0.2, x: ex * 0.1, z: -0.005 }, sides(R.skin, R.skin)]),
      // Hair has some volume: a cap over the top and a layer down the back.
      ...(look.hairStyle === 'bald' || look.hairStyle === 'cropped' ? [] : [
        [{ w: 0.214, d: 0.244, wt: 0.2, dt: 0.23, y0: 0.26, y1: 0.325 }, sides(R.hair, R.hairTop, R.hair)],
        [{ w: 0.2, d: 0.04, wt: 0.21, dt: 0.05, y0: look.hairStyle === 'long' || look.hairStyle === 'covered' ? -0.06 : 0.09, y1: 0.29, z: -0.11 }, sides(R.hair, R.hair)],
      ]),
    ];
  return [
    { name: 'hips', parent: null, at: [0, 0.92, 0], boxes: [
      // Tabard skirt over the top of the thighs (a long dress or robe
      // instead, down to the ankles, flaring out).
      look.dress
        ? [{ w: 0.46, d: 0.36, wt: 0.33, dt: 0.21, y0: -0.78, y1: 0.04 },
          { front: R.pelvisFront, back: R.pelvisFront, left: R.pelvisSide, right: mirror(R.pelvisSide), top: R.mail, bottom: R.leather }]
        : [{ w: 0.35, d: 0.23, wt: 0.33, dt: 0.21, y0: -0.2, y1: 0.04 },
          { front: R.pelvisFront, back: R.pelvisFront, left: R.pelvisSide, right: mirror(R.pelvisSide), top: R.mail, bottom: R.leather }],
    ] },
    { name: 'torso', parent: 'hips', at: [0, 0.04, 0], boxes: [
      [{ w: 0.31, d: 0.2, wt: look.female ? 0.38 : 0.42, dt: 0.23, y0: 0, y1: 0.5 },
        { front: R.torsoFront, back: R.torsoBack, left: R.torsoSide, right: mirror(R.torsoSide), top: R.mail, bottom: R.mail }],
      // Cloak: a mantle round the shoulders and five ragged strips.
      ...(look.cloak ? [
        [{ w: 0.48, d: 0.31, wt: 0.3, dt: 0.26, y0: 0.35, y1: 0.53, z: -0.01 }, sides(R.wool, R.wool, R.cloakSide)],
        ...HEM.map((y0, i) => [{ w: 0.09, d: 0.03, y0, y1: 0.42, x: -0.18 + i * 0.09, z: -0.145 },
          { back: [R.cloak[0] + i * 6, R.cloak[1], 6, R.cloak[3]], front: R.cloakSide, left: R.cloakSide, right: R.cloakSide }]),
      ] : []),
      ...(look.pack
        ? [[{ w: 0.28, d: 0.13, wt: 0.25, dt: 0.11, y0: 0.1, y1: 0.45, z: -0.16 },
          { front: R.packSide, back: R.pack, left: R.packSide, right: R.packSide, top: R.packSide, bottom: R.packSide }]]
        : []),
    ] },
    { name: 'head', parent: 'torso', at: [0, 0.5, 0], boxes: head },
    ...['L', 'R'].flatMap((s) => {
      const x = s === 'L' ? 1 : -1;
      return [
        { name: 'arm' + s, parent: 'torso', at: [x * (look.female ? 0.24 : 0.255), 0.45, 0], boxes: [
          ...(look.armor ? [
            [{ w: 0.18, d: 0.19, wt: 0.13, dt: 0.15, y0: -0.05, y1: 0.08, x: x * 0.012 }, sides(R.pauldron, R.plate, R.plate)],
            [{ w: 0.16, d: 0.17, wt: 0.16, dt: 0.17, y0: -0.12, y1: -0.04, x: x * 0.012 }, sides(R.pauldron, R.plate, R.plate)],
          ] : []),
          [{ w: 0.105, d: 0.115, wt: 0.125, dt: 0.135, y0: -0.3, y1: 0.05 }, sides(R.sleeve, R.mail, R.mail)],
        ] },
        { name: 'fore' + s, parent: 'arm' + s, at: [0, -0.29, 0], boxes: [
          [{ w: 0.09, d: 0.1, wt: 0.11, dt: 0.12, y0: -0.24, y1: 0.02 }, sides(R.fore, R.mail, R.leather)],
          // Gloved hand.
          [{ w: 0.075, d: 0.1, wt: 0.085, dt: 0.1, y0: -0.34, y1: -0.23, z: 0.005 }, sides(R.hand, R.hand, R.hand)],
        ] },
        { name: 'thigh' + s, parent: 'hips', at: [x * 0.095, -0.06, 0], boxes: [
          [{ w: 0.13, d: 0.14, wt: 0.16, dt: 0.17, y0: -0.42, y1: 0.03 }, sides(R.thigh, R.leather, R.leather)],
        ] },
        { name: 'shin' + s, parent: 'thigh' + s, at: [0, -0.41, 0], boxes: [
          [{ w: 0.115, d: 0.13, wt: 0.13, dt: 0.15, y0: -0.41, y1: 0.03 }, sides(R.shin, R.leather, R.boot)],
        ] },
        { name: 'foot' + s, parent: 'shin' + s, at: [0, -0.41, 0], boxes: [
          [{ w: 0.12, d: 0.26, wt: 0.11, dt: 0.2, y0: -0.04, y1: 0.06, z: 0.05 }, sides(R.boot, R.boot, R.boot)],
        ] },
      ];
    }),
  ];
}

// --- Character -----------------------------------------------------------

export class Character {
  // `look`: palette + hair style (see characterTexture); `scale` stretches the
  // whole body (1 = about 1.8 m).
  // `look.build` makes the body (not the head) slimmer or broader: < 1 or
  // > 1 scales its width, and its depth by half as much.
  constructor(look, scale = 1) {
    this.texture = characterTexture(look);
    this.parts = [];
    const byName = {};
    const bx = look.build ?? 1, bz = 1 + (bx - 1) * 0.5;
    for (const p of bodyPlan(look)) {
      const mesh = new Mesh(this.texture);
      for (const [spec, faces] of p.boxes) partBox(mesh, spec, faces);
      const wide = p.name !== 'head', pos = mesh.positions;
      for (let i = 0; i < pos.length; i += 3) {
        pos[i] *= scale * (wide ? bx : 1);
        pos[i + 1] *= scale;
        pos[i + 2] *= scale * (wide ? bz : 1);
      }
      mesh.computeBounds();
      const part = {
        name: p.name,
        parent: p.parent ? byName[p.parent] : null,
        at: p.at.map((v, i) => v * scale * (i === 0 ? bx : 1)),
        mesh,
        rot: [0, 0, 0],        // joint angles about X, Y, Z (radians)
        lift: 0,               // extra height (used for the hips bob)
        world: null,
      };
      byName[p.name] = part;
      this.parts.push(part); // parents always come before children
    }
    this.joint = byName;
    this.scale = scale;
  }

  // Put `mesh` in a hand ('R' or 'L'); calling it again swaps what's held.
  // The mesh is modelled with its handle at the origin and pointing up +Y
  // (see sword.js, bow.js); pose() aims it. `null`: empty hands.
  hold(mesh, hand = 'R') {
    let part = this.joint.held;
    if (!part) {
      part = { name: 'held', rot: [0, 0, 0], lift: 0, world: null };
      this.parts.push(part);
      this.joint.held = part;
    }
    part.mesh = mesh;
    part.hand = hand;
    part.parent = this.joint['fore' + hand];
    part.at = [0, -0.265 * this.scale, 0.01 * this.scale];
  }

  // Where the right hand grips, in world space, as of the last draw().
  handR() {
    return transformPoint(this.joint.foreR.world, [0, -0.265 * this.scale, 0.01 * this.scale]);
  }

  // Set joint angles for one frame.
  //   walk    0..1, how much of the walk cycle to blend in over the idle pose
  //   phase   walk-cycle phase in radians (one full stride every 2π)
  //   time    seconds, drives idle breathing and sway
  //   run     0..1, how much the walk turns into a run (bigger swings,
  //           bent elbows, more lean)
  //   headYaw / headPitch  where the head is looking, relative to the body
  //   attack  0..1 progress through a sword swing, or < 0 for none
  //   flinch  0..1, recoiling from being hit
  //   weapon  which arm poses: 'sword', 'bow' (left hand), 'glove', 'fists',
  //           or 'none' (empty hands, arms left to the walk and idle)
  //   block   0..1, how far into the guard pose
  //   aim     0..1, bow raised to aim; draw 0..1, string pulled back
  //   fire    0..1, the glove is breathing fire (adds a shudder)
  //   aimPitch  radians the aim is above the horizon
  //   side    bare hands: which fist is punching (0 right, 1 left)
  //   fall    0..1, dead: toppled over backwards onto the ground
  //   ride    0..1, sitting astride a horse (knees out round its barrel,
  //           shins down its sides); `run` then leans you into a gallop
  pose({ walk = 0, run = 0, phase = 0, time = 0, headYaw = 0, headPitch = 0, seed = 0, attack = -1, flinch = 0,
    weapon = 'sword', block = 0, aim = 0, draw = 0, fire = 0, aimPitch = 0, side = 0, fall = 0, ride = 0 }) {
    const j = this.joint, idle = 1 - walk;
    const r = run * walk;
    const s = Math.sin(phase), c = Math.cos(phase);
    const breathe = Math.sin(time * 1.7 + seed);
    const sway = Math.sin(time * 0.6 + seed * 3);

    // Legs: thighs swing opposite each other; the swinging leg bends its knee
    // on the way forward. Negative X rotation swings a limb forward.
    const legSwing = 0.5 + 0.25 * r, knee = 0.75 + 0.65 * r;
    j.thighL.rot = [-legSwing * s * walk - 0.12 * r, 0, 0.015 * idle];
    j.thighR.rot = [legSwing * s * walk - 0.12 * r, 0, -0.015 * idle];
    j.shinL.rot = [(0.08 + knee * Math.max(0, c)) * walk + 0.15 * r + 0.03 * idle, 0, 0];
    j.shinR.rot = [(0.08 + knee * Math.max(0, -c)) * walk + 0.15 * r + 0.03 * idle, 0, 0];
    // Feet stay roughly level: undo most of the thigh + knee angle.
    j.footL.rot = [-(j.thighL.rot[0] + j.shinL.rot[0]) * 0.6, 0, 0];
    j.footR.rot = [-(j.thighR.rot[0] + j.shinR.rot[0]) * 0.6, 0, 0];

    // Hips dip when the legs are spread and rise as they pass; they also roll
    // a little side to side. Idle: a slow weight shift.
    // Running adds a little airborne bounce at mid-stride.
    j.hips.lift = (-0.065 * Math.abs(s) * walk - 0.01 * idle * (1 + sway * 0.5)
      - 0.04 * r + 0.035 * r * Math.abs(c)) * this.scale;
    j.hips.rot = [0, 0.1 * s * walk, 0.03 * c * walk + 0.02 * sway * idle];

    // Torso leans into the walk, counter-twists against the hips, breathes.
    j.torso.rot = [0.06 * walk + 0.16 * r - 0.015 * breathe * idle, -0.16 * s * walk, -j.hips.rot[2] * 0.8];

    // Arms swing opposite the legs with a soft elbow; idle they hang loose.
    const armSwing = 0.45 + 0.35 * r;
    j.armL.rot = [armSwing * s * walk + 0.03 * breathe * idle, 0, 0.09 + 0.02 * breathe * idle];
    j.armR.rot = [-armSwing * s * walk + 0.03 * breathe * idle, 0, -0.09 - 0.02 * breathe * idle];
    j.foreL.rot = [-0.25 - 0.25 * walk * Math.max(0, s) - 0.9 * r, 0, 0];
    j.foreR.rot = [-0.25 - 0.25 * walk * Math.max(0, -s) - 0.9 * r, 0, 0];

    // Head: counter the torso twist so the gaze stays steady, then look.
    j.head.rot = [headPitch + 0.02 * breathe * idle - 0.04 * walk - 0.12 * r, headYaw - j.torso.rot[1] - j.hips.rot[1], 0];

    // In the saddle: thighs forward and out round the horse, shins hanging
    // down its sides, feet in the stirrups. Leaning in at a gallop.
    if (ride > 0) {
      const m = (a, b) => a * (1 - ride) + b * ride;
      j.thighL.rot = [m(j.thighL.rot[0], -1.2), 0, m(j.thighL.rot[2], 0.5)];
      j.thighR.rot = [m(j.thighR.rot[0], -1.2), 0, m(j.thighR.rot[2], -0.5)];
      j.shinL.rot = [m(j.shinL.rot[0], 1.45), 0, m(0, -0.3)];
      j.shinR.rot = [m(j.shinR.rot[0], 1.45), 0, m(0, 0.3)];
      j.footL.rot = [m(j.footL.rot[0], -0.2), 0, 0];
      j.footR.rot = [m(j.footR.rot[0], -0.2), 0, 0];
      j.hips.lift *= 1 - ride;
      j.hips.rot = j.hips.rot.map((v) => v * (1 - ride));
      j.torso.rot[0] += (0.05 + 0.22 * run) * ride;
      // Hands low in front, on the reins (a weapon's stance takes over below).
      j.armL.rot = [m(j.armL.rot[0], -0.45), 0, m(j.armL.rot[2], 0.12)];
      j.armR.rot = [m(j.armR.rot[0], -0.45), 0, m(j.armR.rot[2], -0.12)];
      j.foreL.rot = [m(j.foreL.rot[0], -0.75), 0, 0];
      j.foreR.rot = [m(j.foreR.rot[0], -0.75), 0, 0];
    }

    // Holding something: the arms come up into a stance for that weapon
    // (only a little of the walk swing left), and attacks, aiming and the
    // guard take over from there.
    if (j.held && weapon !== 'none') {
      const sw = 0.12 * s * walk;
      let k;
      if (weapon === 'bow') {
        // Bow: hanging at the side -> raised and aimed (drawn back by
        // `draw`) -> held up across the body as a guard.
        k = mix(mix(BOW_IDLE, mix(BOW_AIM, BOW_DRAWN, draw), aim), BOW_GUARD, block);
        // Both arms follow the aim up and down.
        const p = aimPitch * aim * (1 - block);
        k.armL[0] -= p; k.arm[0] -= p * 0.9;
      } else if (weapon === 'glove') {
        // Glove: arm at the side -> thrust straight out at the target, the
        // other fist braced by the chest -> forearm up as a guard. Firing
        // makes the arm shudder and pushes the body back a touch.
        k = mix(mix(GLOVE_IDLE, GLOVE_AIM, aim), GLOVE_GUARD, block);
        const p = aimPitch * aim * (1 - block);
        k.arm[0] -= p;
        k.arm[0] += fire * 0.035 * Math.sin(time * 47);
        k.arm[1] += fire * 0.025 * Math.sin(time * 31 + 1);
        k.lean -= fire * 0.05;
      } else if (weapon === 'fists') {
        // Bare hands: both fists up by the chin; a punch throws one straight
        // out (alternating hands) with the shoulders turning into it. Guard:
        // forearms up in front of the face.
        k = mix(FIST_READY, FIST_GUARD, block);
        if (attack >= 0) {
          const p = keyPose(PUNCH, attack);
          if (side === 0) { k.arm = p.arm; k.fore = p.fore; } else { k.armL = [p.arm[0], -p.arm[1], -p.arm[2]]; k.foreL = p.fore; }
          k.twist = side === 0 ? p.twist : -p.twist;
          k.lean = p.lean;
        }
        k.both = true;
      } else {
        k = attack >= 0 ? keyPose(SWING, attack) : mix(READY, GUARD, block);
      }
      j.armR.rot = [k.arm[0] - sw + 0.02 * breathe * idle, k.arm[1], k.arm[2]];
      j.foreR.rot = [k.fore - 0.15 * r, 0, 0];
      if (k.armL) {
        const a = k.both ? 1 : Math.max(aim, block);
        j.armL.rot = j.armL.rot.map((v, n) => v * (1 - a) + k.armL[n]);
        j.foreL.rot = [j.foreL.rot[0] * (1 - a) + k.foreL, 0, 0];
      }
      j.held.rot = k.held.slice();
      j.torso.rot[1] += k.twist;
      j.torso.rot[0] += k.lean;
      j.hips.rot[1] += k.twist * 0.4;
      j.head.rot[1] -= k.twist * 1.4; // keep looking where you're aiming
    }

    // Hit: snap back at the waist, head jerks, arms fly up a little.
    if (flinch > 0) {
      const f = flinch * flinch;
      j.torso.rot[0] -= 0.45 * f;
      j.head.rot[0] -= 0.35 * f;
      j.armL.rot[0] -= 0.7 * f; j.armL.rot[2] += 0.4 * f;
      j.armR.rot[0] -= 0.7 * f; j.armR.rot[2] -= 0.4 * f;
      j.hips.lift -= 0.04 * f * this.scale;
    }

    // Dead: topple over backwards about the hips and lie on the ground, arms
    // flung out, head lolling.
    if (fall > 0) {
      const e = fall * fall;
      j.hips.rot[0] -= 1.5 * e;
      j.hips.lift -= 0.74 * e * this.scale;
      j.torso.rot[0] *= 1 - e;
      j.armL.rot = [j.armL.rot[0] * (1 - e) - 0.4 * e, 0, j.armL.rot[2] * (1 - e) + 1.1 * e];
      j.armR.rot = [j.armR.rot[0] * (1 - e) - 0.2 * e, 0, j.armR.rot[2] * (1 - e) - 0.9 * e];
      j.foreL.rot[0] *= 1 - e * 0.6;
      j.foreR.rot[0] *= 1 - e * 0.6;
      j.head.rot = [j.head.rot[0] * (1 - e) - 0.25 * e, j.head.rot[1] * (1 - e) + 0.5 * e, 0];
      j.thighL.rot = [j.thighL.rot[0] * (1 - e) - 0.05 * e, 0, 0.12 * e];
      j.thighR.rot = [j.thighR.rot[0] * (1 - e) - 0.2 * e, 0, -0.1 * e];
      j.shinL.rot[0] *= 1 - e * 0.7;
      j.shinR.rot[0] = j.shinR.rot[0] * (1 - e) + 0.35 * e;
    }
  }

  // Draw at (x, z) on the ground, facing `heading` (0 = +Z). Parts named in
  // `hide` are still posed (their children need them) but not drawn.
  draw(renderer, x, z, heading, y = 0, hide = null) {
    const root = multiply(translation(x, y, z), rotationY(heading));
    for (const p of this.parts) {
      const parent = p.parent ? p.parent.world : root;
      const [rx, ry, rz] = p.rot;
      let local = translation(p.at[0], p.at[1] + p.lift, p.at[2]);
      if (ry) local = multiply(local, rotationY(ry));
      if (rx) local = multiply(local, rotationX(rx));
      if (rz) local = multiply(local, rotationZ(rz));
      p.world = multiply(parent, local);
      if (p.mesh && (!hide || !hide.has(p.name))) renderer.drawMesh(p.mesh, p.world);
    }
  }
}

// --- Sword swing -----------------------------------------------------------
//
// One diagonal slash, from high over the right shoulder down and across to
// the left. Each key gives the right upper arm's [pitch, yaw, roll], the
// elbow bend, the held item's angle in the hand, and how much the torso
// twists (+ = to the character's left) and leans. Times are 0..1 of the
// whole swing: a quick wind-up, a fast cut, and a slower recovery.

const READY = { arm: [-0.4, -0.04, -0.14], fore: -0.95, held: [2.2, 0, 0.35], twist: 0, lean: 0,
  armL: [0, 0, 0], foreL: 0 };
const SWING = [
  [0.0, READY],
  [0.3, { arm: [-2.45, -0.45, -0.3], fore: -0.95, held: [1.9, 0, 0.7], twist: -0.4, lean: -0.08 }],
  [0.42, { arm: [-2.0, 0.05, -0.1], fore: -0.35, held: [2.5, 0, 0.45], twist: 0, lean: 0.1 }],
  [0.56, { arm: [-1.5, 0.45, 0.1], fore: -0.1, held: [3.0, 0, 0.15], twist: 0.3, lean: 0.15 }],
  [1.0, READY],
];

// Guard: the blade held up and across in front of the face, edge out, tip
// up to the left; the free hand comes up behind it.
const GUARD = { arm: [-0.6, 0, 0.2], fore: -1.8, held: [-3.1, 0, -0.8], twist: 0.25, lean: -0.04,
  armL: [-0.35, 0, 0.12], foreL: -0.9 };

// Bare-hands poses. Both arms are posed (`both`), so the left fist doesn't
// swing with the walk.
const FIST_READY = { arm: [-0.55, 0.3, -0.05], fore: -1.95, held: [0, 0, 0], twist: 0, lean: 0.02,
  armL: [-0.5, -0.3, 0.05], foreL: -2.0 };
const FIST_GUARD = { arm: [-1.0, 0.45, 0.05], fore: -2.25, held: [0, 0, 0], twist: 0, lean: -0.04,
  armL: [-1.0, -0.45, -0.05], foreL: -2.25 };
// A straight punch with the right fist (the left is the mirror image).
const PUNCH = [
  [0.0, FIST_READY],
  [0.15, { arm: [-0.45, 0.2, -0.15], fore: -2.1, held: [0, 0, 0], twist: -0.18, lean: 0 }],
  [0.36, { arm: [-1.55, 0.2, 0], fore: -0.06, held: [0, 0, 0], twist: 0.42, lean: 0.12 }],
  [0.55, { arm: [-1.5, 0.2, 0], fore: -0.15, held: [0, 0, 0], twist: 0.38, lean: 0.1 }],
  [1.0, FIST_READY],
];

// Bow poses (left hand holds the bow, right hand works the string). The
// torso turns side-on, left shoulder towards the target, like an archer.
const BOW_IDLE = { arm: [0.02, 0, -0.1], fore: -0.3, held: [0.45, -0.5, -0.15], twist: 0, lean: 0,
  armL: [0, 0.5, 0], foreL: -0.3 };
const BOW_AIM = { arm: [-1.4, 1.15, 0], fore: -0.8, held: [2, -1.3, -1.35], twist: -0.55, lean: 0,
  armL: [-1.7, 0.35, 0], foreL: 0 };
const BOW_DRAWN = { arm: [-1, 1.2, 0], fore: -1.7, held: [2.05, -1.3, -1.35], twist: -0.65, lean: 0,
  armL: [-1.7, 0.55, 0], foreL: 0 };
// Bow guard: held crosswise in front of the chest, the right hand near it.
const BOW_GUARD = { arm: [0, 0.3, -0.2], fore: -1.5, held: [1.85, -1.1, -2.3], twist: 0.1, lean: -0.04,
  armL: [-0.8, -0.1, -0.4], foreL: -0.9 };

// Flame glove poses (worn on the right hand; it never turns in the hand).
const GLOVE_IDLE = { arm: [0.02, 0, -0.1], fore: -0.35, held: [0, 0, 0], twist: 0, lean: 0,
  armL: [0, 0, 0], foreL: 0 };
const GLOVE_AIM = { arm: [-1.52, 0.05, 0], fore: -0.1, held: [0, 0, 0], twist: 0.2, lean: 0.03,
  armL: [-0.45, 0, 0.2], foreL: -1.3 };
const GLOVE_GUARD = { arm: [-0.6, 0, 0.2], fore: -1.8, held: [0, 0, 0], twist: 0.25, lean: -0.04,
  armL: [-0.35, 0, 0.12], foreL: -0.9 };

const lerp = (a, b, t) => a + (b - a) * t;
// Blend two poses (any mix of numbers and arrays of numbers).
function mix(a, b, t) {
  const out = {};
  for (const key in a) {
    const x = a[key], y = b[key] ?? x;
    out[key] = Array.isArray(x) ? x.map((v, n) => lerp(v, y[n], t)) : lerp(x, y, t);
  }
  return out;
}

export function transformPoint(m, [x, y, z]) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

// Pose at time t (0..1) through a keyframed move (SWING, PUNCH).
function keyPose(keys, t) {
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1][0]) i++;
  const [t0, a] = keys[i], [t1, b] = keys[i + 1];
  let u = Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
  u = u * u * (3 - 2 * u);
  return {
    arm: a.arm.map((v, n) => lerp(v, b.arm[n], u)),
    fore: lerp(a.fore, b.fore, u),
    held: a.held.map((v, n) => lerp(v, b.held[n], u)),
    twist: lerp(a.twist, b.twist, u),
    lean: lerp(a.lean, b.lean, u),
  };
}

// The cast's looks. Grim, muted colours that sit in the grey-green fog.
//   hood / cloak / armor (pauldrons, gauntlets, greaves) / jerkin (quilted
//   leather instead of mail) switch pieces of gear on; hairStyle is
//   'short', 'long' or 'bald'; `band` is added by npc.js for temperament.
export const LOOKS = [
  // Hooded veteran: mail, rusty plate and a ragged cloak.
  { seed: 1, hood: true, cloak: true, armor: true, scar: true, hairStyle: 'short', beard: false, eyes: [70, 66, 50],
    skin: [158, 136, 116], hair: [74, 70, 64], tabard: [86, 38, 32], sigil: [150, 140, 110],
    leather: [72, 52, 36], trousers: [58, 48, 40], boots: [40, 32, 26], wool: [52, 50, 44] },
  // Wanderer: long hair, quilted leather jerkin, cloak, no plate.
  { seed: 2, jerkin: true, cloak: true, hairStyle: 'long', beard: false, eyes: [44, 70, 76],
    skin: [200, 164, 134], hair: [96, 74, 48], tabard: [50, 62, 44], sigil: [130, 120, 90],
    leather: [84, 62, 42], trousers: [62, 56, 48], boots: [46, 36, 28], wool: [62, 56, 46] },
  // Bald, bearded man-at-arms in mail and plate.
  { seed: 3, armor: true, hairStyle: 'bald', beard: true, eyes: [40, 32, 26],
    skin: [150, 104, 78], hair: [108, 104, 98], tabard: [56, 62, 80], sigil: [140, 132, 100],
    leather: [66, 48, 34], trousers: [56, 52, 50], boots: [40, 32, 26], wool: [48, 46, 44] },
];

// The player: mail and plate under a deep teal tabard with a mustard sigil,
// bareheaded, with a leather backpack, so you can tell yourself apart from
// the locals at a glance (and the pack gives a clear shape from behind).
export const PLAYER_LOOK = {
  seed: 7, armor: true, pack: true, hairStyle: 'short', beard: false, eyes: [64, 80, 66],
  skin: [204, 158, 126], hair: [44, 34, 28], tabard: [34, 80, 86], sigil: [196, 154, 62],
  leather: [72, 52, 36], trousers: [54, 52, 56], boots: [44, 34, 26], wool: [50, 48, 44], strap: [100, 68, 42],
};
