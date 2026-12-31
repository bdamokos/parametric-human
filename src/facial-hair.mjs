// Facial hair made of tapered strips, or of narrow cards that each carry a
// tuft of fine fibres. Every root keeps the same barycentric coordinates on
// its skin triangle through every expression.
import {
  BufferGeometry, Color, CustomBlending, DataTexture, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, LinearFilter,
  LinearMipmapLinearFilter, MathUtils, Matrix4, Mesh, MeshStandardMaterial, OneFactor, OneMinusSrcAlphaFactor, SrcAlphaFactor,
  SRGBColorSpace, Triangle, Vector3, ZeroFactor,
} from 'three';
import { contract } from './contract.mjs';
import { reaches } from './ladder.mjs';
import { finite } from './math.mjs';
import { WHITE } from './optics/fibres.mjs';
import { chartAt, onHead } from './skin/chart.mjs';
import { adultsOnly } from './shared/grown.mjs';
import { edit } from './shared/shader-edit.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
const generator = seed => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;

// Beard and scalp take their age from the same clock. A beard holds its
// pigment longer through the first greys and catches up in old age.
export const beardGrey = share => share ** 1.45;

// Each fibre keeps its rank as the beard ages. A little pigment remains as
// it starts turning, so the first white fibres don't look like white paint.
export function beardSilver(share, rank) {
  const span = lerp(.019, .1, smoothstep(rank, .015, .35));
  return smoothstep(share, rank * (1 - span), rank + span * (1 - rank)) * lerp(.68, 1, smoothstep(share, .2, .95));
}

// Four tufts side by side, from dense to a few stray hairs, with the roots at
// V = 0. Fibres differ in length, thickness, curl and tone. Scattered pale and
// dark hairs keep a tuft from reading as one flat colour. With age fibres
// lose their pigment at different times. With `glow` the pigmented fibres are
// brighter, as red and fair hair lets light through. A `thin` beard
// has two hairs in the last lane instead, wide enough to be seen one by one.
const SINGLE = 3;
const encoded = value => 255 * (value < .0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - .055);
function fibres(tint, share, glow, thin) {
  const width = 128, height = 512, size = width * 4, random = generator(4711);
  let hairs = 0;
  const pixels = new Uint8Array(size * height * 4);
  for (const [lane, count] of [26, 17, 9, thin ? 2 : 4].entries()) for (let i = 0; i < count; i++) {
    const centre = .1 + .8 * (i + random()) / count, lean = (random() - .5) * .22;
    const single = thin && lane === SINGLE, curl = (.012 + .05 * random() ** 2) * (single ? .6 : 1), turns = 4 + 7 * random(), phase = 6.3 * random();
    // Staggered roots keep the base of a card from reading as a cut edge.
    const start = .13 * random(), end = 1 - .5 * random() ** 1.5, radius = (1.15 + 1.15 * random()) * (single ? 4.6 : 1);
    const odd = random(), warm = .84 + .16 * random(), rank = ++hairs * .61803398875 % 1, level = .4 + .26 * (7 * rank % 1);
    const tone = lerp(odd < .07 ? .94 + .06 * random() : .46 + .46 * random(), 1, .6 * glow);
    const pale = beardSilver(share, rank);
    const red = lerp(tint.r * tone, WHITE.r * level, pale);
    const green = lerp(tint.g * tone * (.5 + .5 * warm), WHITE.g * level, pale);
    const blue = lerp(tint.b * tone * warm, WHITE.b * level, pale);
    for (let y = Math.floor(start * height); y < end * height; y++) {
      const t = y / height, near = Math.min(1, 3 * t);
      const bend = curl * (Math.sin(turns * t + phase) + .4 * Math.sin(2.7 * turns * t - phase));
      const x = width * (lane + clamp(centre + lean * t + near * bend, .03, .97));
      const r = radius * Math.sqrt(1 - smoothstep(t, end - .35, end) * .9) * (.45 + .55 * smoothstep(t, start, start + .06));
      const value = .9 + .1 * Math.sin(17 * t + phase);
      for (let j = Math.floor(x - r - 1); j <= x + r + 1; j++) {
        const at = 4 * (y * size + clamp(j, lane * width, lane * width + width - 1));
        const across = Math.abs(x - j - .5), coverage = 255 * clamp(r + .5 - across, 0, 1);
        if (pixels[at + 3] >= coverage) continue;
        // Round the fibre: darker towards its sides.
        const shade = value * (1 - .4 * Math.min(1, across / r) ** 2);
        pixels.set([encoded(red * shade), encoded(green * shade), encoded(blue * shade), coverage], at);
      }
    }
  }
  // Bleed colour into the gaps so filtered edges stay hair-coloured.
  const mean = [[tint.r, WHITE.r, .41], [tint.g, WHITE.g, .39], [tint.b, WHITE.b, .37]].map(([own, white, level]) => encoded(lerp(own * lerp(level, .6, glow), white * .45, share)));
  for (let i = 0; i < pixels.length; i += 4) if (!pixels[i + 3]) pixels.set(mean, i);
  const map = new DataTexture(pixels, size, height);
  map.name = 'Facial_hair_fibres';
  map.colorSpace = SRGBColorSpace;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = map.needsUpdate = true;
  map.anisotropy = 4;
  return map;
}

// One strand: points as [distance to the tip, side, lift, shade], then faces.
const shapes = {
  // A short cut hair, nearly even in tone.
  bristle: { points: [[0, -1, 0, .82], [0, 1, 0, .82], [1, 0, 1, 1]], faces: [0, 1, 2] },
  // A tuft that narrows to an irregular point.
  card: {
    points: [[0, -.85, 0, .55], [0, .85, 0, .55], [.48, -1, .84, .95], [.48, 1, .84, .95], [1, -.36, 1, 1.15], [1, .36, 1, 1.15]],
    faces: [0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5],
  },
  flat: { points: [[0, -1, 0, .6], [0, 1, 0, .6], [1, -.6, 1, 1.1], [1, .6, 1, 1.1]], faces: [0, 1, 2, 2, 1, 3] },
};

// Outlines in millimetres from the midpoint of the template eyes: `x` to the
// side, `down`, and `z` forwards. Each returns a distance inside the edge.
const cheekLine = z => 62 + .6 * (z - 10) - 44 * smoothstep(-z, 23, 49);
// The same cheek under a full-width sideburn that reaches into the hairline.
const sideburnLine = z => 62 + .6 * (z - 10) - 48 * smoothstep(-z, 19, 45);
// Passes below the lower lip and rises outside the corners of the mouth.
const mouthLine = x => 95 - 8 * (1 - smoothstep(x, 2, 14)) - 32 * smoothstep(x, 13, 31);
const onLip = (x, down) => x < 30 && down < 70;
// The upper and lower outlines follow the nose and the bow of the upper lip.
// The hair lies either side of the philtrum without a shaved part through it.
const lipMargin = ({ x, down }) => 63 + .011 * x * x - down;
const lip = spot => {
  const { x, down } = spot;
  return Math.min(down - (49 + .011 * x * x + 2 * (1 - smoothstep(x, 0, 7))), lipMargin(spot), 33 - x);
};
const jaw = ({ x, down, z, temple }, line = cheekLine) => Math.min(down - line(z) + 8 * temple, x < 31 ? down - mouthLine(x) : Infinity,
  123 - .009 * x * x - down, z + 26 + .48 * x + 7 * temple, z + 59 + 10 * temple);
// Slow variation over the skin, from -1 to 1. It follows the signed position,
// so the two sides of the face never match.
const wave = ({ across, height, z }, scale, phase = 0) => (Math.sin((across + .4 * z) * scale + phase + 1.7 * Math.sin(height * scale * .61 + phase))
  + Math.sin((height * .8 - .55 * across + z) * scale * 1.37 + 2.3 * phase)) / 2;

// Comb outwards on the lip, inwards along the jaw and under the chin.
const lipSweep = x => .06 + .5 * smoothstep(x, 1, 14) - .56 * smoothstep(x, 18, 30);
const jawSweep = x => -.25 * smoothstep(x, 0, 40);

// Comb the tips sideways along the lower edge so the roots can reach up to
// the lip without long tips lying across the opening.
const longLip = (spot, length) => {
  const { x } = spot, low = 1 - smoothstep(lipMargin(spot), 0, 7), corner = smoothstep(x, 17, 30);
  return {
    growth: smoothstep(lip(spot), -1.5, 3) * (1 - .68 * corner),
    length: length * (.86 + .14 * smoothstep(x, 1, 13)) * (1 + .14 * wave(spot, .6)) * (1 - .36 * low) * (1 - .53 * corner),
    sweep: .09 + .85 * smoothstep(x, 1, 16) - .8 * corner + .64 * low * (1 - corner),
    stray: .7,
    lift: [.09, .19], width: [.25, .38], shade: 1 + .15 * wave(spot, .9),
  };
};
// A broad fringe of progressively shorter, finer hairs, with skin showing
// through to the roots. Keep a little more length on the inside of the beard.
const fringe = (edge, inside) => {
  const growth = smoothstep(edge, -9, 15);
  return { growth, cover: inside, taper: lerp(.48, 1, growth) };
};
// Keep the cheek fringe continuous through the bend below the sideburn.
// Higher up, use fewer, finer and shorter tufts where it meets temple hair.
function sideburnFringe(spot, edge, cover) {
  const { x, down, z, temple } = spot;
  const cheek = smoothstep(x, 41, 54) * smoothstep(-z, 6, 20) * (1 - smoothstep(-z, 36, 52))
    * smoothstep(down, 34, 47) * (1 - smoothstep(down, 68, 84));
  const feather = temple * (1 - smoothstep(down, -22, 38));
  // The rear of the fringe overlaps the short scalp hairs. Keep some fine
  // roots there while the exposed edge in front tapers back to skin.
  const overlap = smoothstep(x, 52, 62) * smoothstep(-z, 39, 57) * (1 - smoothstep(down, 4, 33));
  const growth = smoothstep(edge + 4.5 * cheek + 4 * overlap, -9, 15) * (1 - .72 * feather + .24 * overlap);
  return { growth, cover, taper: lerp(.48, 1, growth) * (1 - .3 * feather), feather };
}
const cards = (near, far) => [{ shape: 'card', density: near, radius: .001 }, { shape: 'flat', density: far, radius: .0023 }];

// `lods` sets the strand shape, strands per square millimetre and half width
// in metres. `reach` is the lowest root on the neck. `grow` returns the hair at one point
// of the skin: `growth` fades the edge from 0 to 1, `cover` thins the hair
// inside it, and `sweep` and `comb` lean it outwards and forwards.
const profiles = {
  trim: {
    lods: [{ shape: 'flat', density: 1.2, radius: .0011 }, { shape: 'flat', density: .4, radius: .0021 }],
    grow(spot) {
      const { x, down } = spot, look = { stray: .8, lift: [.1, .26], width: [.4, .5], shade: 1 + .1 * wave(spot, .7) };
      if (onLip(x, down)) return { growth: smoothstep(lip(spot), -2, 3), length: 7, sweep: lipSweep(x), ...look };
      const edge = Math.min(jaw(spot), down + 15);
      return { ...sideburnFringe(spot, edge, 1), length: (5.5 + 4 * smoothstep(down, 68, 105)) * (1 - .22 * spot.temple), sweep: jawSweep(x), ...look };
    },
  },
  stubble: {
    lods: [{ shape: 'bristle', density: 1.75, radius: .001 }, { shape: 'bristle', density: .6, radius: .0018 }], reach: 146,
    grow(spot) {
      const { x, down, z } = spot, upper = onLip(x, down);
      const growth = upper ? smoothstep(lip(spot), -1.5, 3)
        : smoothstep(Math.min(down - sideburnLine(z) + 5, z + 57), -16, 20)
          * (x < 31 ? smoothstep(down - mouthLine(x), -6, 6) : 1) * (1 - smoothstep(down, 117, 145)) * smoothstep(down, -20, -6);
      return {
        growth, cover: .74 + .2 * wave(spot, .3), taper: lerp(.6, 1, growth), length: 2.3 + .4 * wave(spot, .5), sweep: upper ? lipSweep(x) : jawSweep(x),
        stray: 1.7, lift: [.12, .5], width: [.055, .085],
      };
    },
  },
  moustache: {
    lods: cards(2.45, .76),
    grow: spot => onLip(spot.x, spot.down) ? longLip(spot, 9.5) : undefined,
  },
  // A few long, soft hairs, most of them at the corners of the upper lip and under the chin.
  wisps: {
    lods: [{ shape: 'card', density: .44, radius: .001 }, { shape: 'flat', density: .22, radius: .0015 }], sparse: true,
    grow(spot) {
      const { x, down, z } = spot, look = { stray: 1.15, lift: [.1, .3], width: [.24, .2], shade: 1.05 + .12 * wave(spot, .8) };
      if (onLip(x, down)) return { growth: smoothstep(lip(spot), -1.5, 4), cover: .45 + .55 * smoothstep(x, 5, 18), length: 5 + 2.5 * smoothstep(x, 4, 20), sweep: .1 + .6 * smoothstep(x, 1, 16), ...look };
      const edge = Math.min(down - mouthLine(x) - 3, 21 - x, z + 12, 124 - .009 * x * x - down), chin = smoothstep(down, 92, 112);
      return { growth: smoothstep(edge, -3, 9), cover: (.3 + .7 * chin) * (.72 + .28 * wave(spot, .4)), length: 7 + 8 * chin, sweep: -.2 * smoothstep(x, 4, 26), comb: -.2 + .3 * chin, ...look };
    },
  },
  goatee: {
    lods: cards(3, .8),
    grow(spot) {
      const { x, down, z } = spot;
      if (onLip(x, down)) return longLip(spot, 9);
      const edge = Math.min(down - mouthLine(x), 33 - 6 * smoothstep(down, 76, 108) - x, z + 4, 123 - .009 * x * x - down);
      const chin = smoothstep(down, 78, 106);
      return {
        ...fringe(edge, .72),
        length: (6.5 + 8 * chin) * (1 + .12 * wave(spot, .6)),
        sweep: -.35 * smoothstep(x, 4, 26), comb: -.15 + .35 * chin, stray: .75, lift: [.09, .24], width: [.38, .4], shade: 1 + .12 * wave(spot, .8),
      };
    },
  },
  full_beard: {
    lods: cards(1.48, .5),
    grow(spot) {
      const { x, down, z } = spot;
      if (onLip(x, down)) return longLip(spot, 10.5);
      const edge = Math.min(jaw(spot, sideburnLine), down + 17, z + 72 - 40 * smoothstep(down, 82, 108));
      const low = smoothstep(down, 50, 104), chin = low * smoothstep(z, -8, 18);
      return {
        ...sideburnFringe(spot, edge, .52),
        length: (8.5 + 6.5 * low + 8 * chin) * (1 + .14 * wave(spot, .5)) * (1 - .35 * spot.temple),
        sweep: -.3 * smoothstep(x, 4, 40) + .22 * wave(spot, .45), comb: -.3 + .5 * chin, stray: .85,
        lift: [.09, .26], width: [.46, .5], shade: 1 + .13 * wave(spot, .6),
      };
    },
  },
};

// The outlines above are drawn on the face of the male base. These points of the
// female base, each with the way to the same spot of the face map on the male one,
// carry them over. Both are bind shapes: face traits, build and age move the skin
// afterwards, and the roots go along.
const FEMALE = [
  [43.5, 13.5, 14.5, -1, -3.5, -2], [43.5, 4, 6, 0, 0.5, 1], [57.5, 0, -7.5, 0.5, 0.5, 2.5], [63, -9, -19.5, 3, 1, -3.5], [18, -11, 11, 0, 1.5, -1],
  [49, -23, 7.5, -1.5, 1, -3], [0, -43.5, 38, 0, -5, -4.5], [16.5, -43.5, 25, -1, -3, -3.5], [62, -52.5, -59, 6.5, 2, -6.5], [50.5, -55, -3, 2, -1.5, -2.5],
  [9, -58, 34, 0, -5.5, -4], [0.5, -58.5, 36.5, 0, -6.5, -4], [18, -65.5, 27, 0, -5.5, -3.5], [50.5, -69, -16, 6, -4, -4.5], [25.5, -70, 20, -0.5, -5, -4],
  [18, -72.5, 25.5, -0.5, -4.5, -4], [54, -72.5, -51, 6.5, -2, -9], [43, -75.5, -3.5, 4, -4.5, -3], [0.5, -76.5, 31.5, 0, -4.5, -3.5], [48, -77, -19, 6.5, -8, -7.5],
  [47.5, -82, -54, 8.5, -5.5, -11.5], [43, -88.5, -27, 5.5, -9.5, -10.5], [37.5, -96, -42.5, 5.5, -8.5, -9], [0, -96.5, 21.5, 0, -10, -1.5], [31, -99.5, -19, 1, -9.5, -6],
  [29.5, -102.5, -36.5, 2, -10, -4], [21, -103.5, -25.5, 0.5, -13, 0.5], [15, -105.5, -30.5, 1, -14.5, 4], [0, -106.5, -5.5, 0, -13, -0.5], [0, -107, -30, 0, -15, 8.5],
];
const onMale = ({ x, y, z }) => {
  let total = 0, right = 0, up = 0, ahead = 0;
  for (const [a, b, c, dx, dy, dz] of FEMALE) {
    const share = ((x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2 + 6) ** -2;
    total += share;
    right += share * dx;
    up += share * dy;
    ahead += share * dz;
  }
  return { x: Math.max(0, x + right / total), y: y + up / total, z: z + ahead / total };
};

// How far a beard has come in, from 0 to 1. The corners of the upper lip and the
// chin fill first, then the jaw and the neck, and the cheeks last. `patchy` leaves bare islands
// that seldom reach the lip and the chin, and often part the two.
function fill(spot, density, patchy) {
  const { x, down, z } = spot;
  const early = onLip(x, down) ? .55 + .45 * smoothstep(x, 3, 17) : smoothstep(down, 84, 98) * (1 - smoothstep(x, 20, 44));
  const late = (1 - early) * (.55 + .45 * (1 - smoothstep(down, 66, 100)) * smoothstep(-z, -14, 6));
  const between = smoothstep(x, 19, 25) * (1 - smoothstep(x, 33, 42)) * smoothstep(down, 62, 70) * (1 - smoothstep(down, 82, 94));
  // Blots about two centimetres wide over the unrolled face, other ones on each side.
  const round = Math.sign(spot.across) * (x - z), blot = Math.sin(.17 * round + 1.9 * Math.sin(.13 * spot.height + 1)) + Math.sin(.19 * spot.height + 1.7 * Math.sin(.14 * round + 2));
  const island = smoothstep(.5 * blot + .2 * wave(spot, .43, 1.1) + .35 * late + .5 * between, -.35, 1);
  return density ** (.75 + 1.1 * late) * (1 - patchy * (.36 + .64 * island) * (.3 + .7 * Math.max(late, between)));
}

// One entry per style for galleries and pickers, each with a natural colour for it.
export const facialHairCatalog = [
  { id: 'trim', label: 'Trimmed beard', color: '#482f25' },
  { id: 'stubble', label: 'Stubble', color: '#33241e' },
  { id: 'wisps', label: 'Wisps', color: '#4b382e' },
  { id: 'moustache', label: 'Moustache', color: '#4a3226' },
  { id: 'goatee', label: 'Goatee', color: '#46342a' },
  { id: 'full_beard', label: 'Full beard', color: '#5a3b28' },
];

// A point of the skin in the coordinates of the outlines, or nothing inside the
// mouth and nose, on the ears and on the lower neck.
function locate(point, normal, female, reach = 133) {
  const side = Math.sign(point.x), { x, y, z } = female ? onMale({ x: Math.abs(point.x), y: point.y, z: point.z }) : { x: Math.abs(point.x), y: point.y, z: point.z }, down = -y;
  const upper = onLip(x, down), facing = normal.x * side + normal.z;
  // Follow the skin back to the temple. The short hairs there overlap the
  // sideburn above it, before the edge sweeps down and forward on the cheek.
  const temple = smoothstep(x, 47, 59) * smoothstep(-z, 26, 48) * (1 - smoothstep(down, 40, 77));
  // The skin between the philtrum and vermilion faces up as it rounds over
  // the lip. Further down, keep the separate test for the underside of the jaw.
  if (down < -20 - 8 * temple || down > reach || z < -60 - 10 * temple || x > 73 + 3 * temple ||
    (upper ? facing < .43 || z < Math.min(26, 27.5 - .61 * x) : facing - normal.y < .45)) return;
  // The mapped mouth corners are wider than the male outline. Leave room
  // for them on the female base, including when a beard is grown hair by hair.
  if (female && x < 29 && down > Math.min(70, 64.5 + .015 * x * x) && down < Math.max(76, 80 - .0125 * x * x)) return;
  const spot = { x, down, z, temple, across: female ? side * x : point.x, height: down };
  // Let the outline wander, more on the cheeks than around the mouth.
  const stroll = .9 + 3.3 * smoothstep(x, 24, 46);
  spot.down += stroll * (.7 * wave(spot, .13, 1) + .45 * wave(spot, .47, 2));
  spot.x = Math.max(0, x + .8 * wave(spot, .19, 4));
  return spot;
}
const COMB = -.28, swirl = spot => .2 * wave(spot, .085, 5);

// Both bases use the same face chart. Keep roots off the lips and ears,
// including individual hairs whose placement is evaluated separately.
export function beardRootMask({ uv, uv1 }) {
  if (!uv || !uv1) return;
  return (a, b = a, c = a, u = 1, v = 0, w = 0) => {
    const x = u * uv.getX(a) + v * uv.getX(b) + w * uv.getX(c);
    const y = u * uv.getY(a) + v * uv.getY(b) + w * uv.getY(c);
    if (!onHead(x, y)) return false;
    const [across, down] = chartAt(x, y), side = Math.abs(across);
    const lip = Math.max(0, 1 - (side / .072) ** 2) ** .6;
    return down > .582 - .043 * lip && down < .582 + .036 * lip ||
      Math.hypot((side - .478) / .05, (down - .375) / .085) < 1;
  };
}

/** Whether a beard is so thin that its hairs show one by one. */
export const standsSingly = ({ id, density = 1, patchy = 0 }) => Object.hasOwn(profiles, id) && id !== 'stubble' && (!!profiles[id].sparse || density < .97 || patchy > .03);

/**
 * The hair of such a beard at one point, given as for `beardGrowth`: with `length` in
 * millimetres, `lift`, `stray` and `shade` besides, or nothing where none grows.
 */
export function beardHair(point, normal, female, { id, density = 1, patchy = 0 }) {
  const { grow, reach, sparse } = profiles[id], spot = locate(point, normal, female, reach), hair = spot && grow(spot);
  if (!hair || !(hair.growth > 0)) return;
  const { growth, cover = 1, sweep, comb = COMB, stray = 1, lift, shade = 1, taper = 1 } = hair, filled = fill(spot, density, patchy);
  return { growth: growth * lerp(growth, 1, filled), filled, cover: sparse ? cover * filled : filled, length: hair.length * taper * (.5 + .5 * Math.sqrt(filled)), lift: lift[0] + .5 * lift[1], stray, shade, sparse, flow: new Vector3(Math.sign(point.x) * sweep + swirl(spot), -1, comb).normalize() };
}

/**
 * The hair that a razor would find at one point of the face and the upper neck, or
 * nothing where none grows. `point` is in millimetres from the midpoint of the eyes
 * and `normal` its unit normal, both on the skin of the base in its bind shape, before
 * any morph. `growth` fades the edge of the beard from 0 to 1, `cover` is the share of
 * follicles inside it that carry a hair, and `flow` the direction in which they lie.
 */
export function beardGrowth(point, normal, female = false, { density = 1, patchy = 0 } = {}) {
  const { grow, reach } = profiles.stubble, spot = locate(point, normal, female, reach);
  if (!spot) return;
  const { growth, cover, sweep } = grow(spot);
  if (!(growth > 0)) return;
  return { growth, cover: cover * fill(spot, density, patchy), flow: new Vector3(Math.sign(point.x) * sweep + swirl(spot), -1, COMB).normalize() };
}

// Lay out the style before fitting so it moves with the expression.
function groom(point, normal, female, random, { grow, reach, sparse }, fine, { density, patchy }) {
  const spot = locate(point, normal, female, reach), hair = spot && grow(spot);
  if (!hair) return;
  const side = Math.sign(point.x), full = density === 1 && !patchy, filled = full ? 1 : fill(spot, density, patchy);
  const { cover = 1, sweep, comb = COMB, stray = 1, lift = [.24, .32], width: [narrow, wide] = [.56, .75], shade = 1, taper = 1 } = hair;
  // Where a beard is thin, its hairs are finer and shorter and its edge gives way.
  // Tufts would stand there as islands, so single hairs take over from them,
  // in a patchy beard also in part where it is full.
  const growth = full ? hair.growth : hair.growth * lerp(hair.growth, 1, filled), length = hair.length * taper * (.5 + .5 * Math.sqrt(filled));
  const thin = full ? 0 : smoothstep(1 - filled * hair.growth, .05 - .8 * patchy, .5), single = fine && (sparse || !full && random() < thin), finer = full || fine ? 1 : .6 + .4 * filled;
  if (random() >= growth * cover * (single ? filled ** 1.5 : filled)) return;
  const strand = {
    flow: new Vector3(side * sweep + swirl(spot) + .58 * stray * (random() - .5), -1, comb + .48 * stray * (random() - .5)),
    length: .001 * length * (.74 + .51 * random()) * (.42 + .58 * growth),
    lift: lift[0] + lift[1] * random(),
    width: (narrow + wide * random()) * finer * (.24 + .76 * growth),
    front: (1 - smoothstep(spot.x, 20, 36)) * smoothstep(spot.z, -14, 2),
    feather: hair.feather ?? 0,
    tone: shade * (.55 + .96 * random()), warm: 1, bend: 0, roll: 0,
  };
  // Cards bow sideways, twist and thin out towards the edge of the beard.
  if (!fine) return strand;
  return {
    ...strand, length: .001 * length * (.5 + .85 * random()) * (.3 + .7 * growth), tone: shade * (.84 + .95 * random() ** 1.8),
    warm: .93 + .14 * random(), bend: .4 * (random() - .5), roll: 1.8 * (random() - .5),
    // The tufts between single hairs are small ones.
    lane: clamp(Math.floor(4 * (1 - growth * filled) + 1.3 * random()), Math.min(SINGLE - 1, Math.ceil(5 * thin)), full ? SINGLE : SINGLE - 1), slice: random(), flip: random() < .5,
    ...thin && { width: strand.width * (1 - .4 * Math.min(1, 3 * thin)) },
    ...single && { lane: SINGLE, whole: true, width: .42 * (.75 + .5 * random()) * (.6 + .4 * filled) },
  };
}

function scatter(body, { eyes, family }, profile, { density, shape, radius }, { bald, white } = {}, lost, amount) {
  const { index, attributes } = body.geometry, { position } = attributes, exclude = beardRootMask(attributes);
  const centre = new Vector3().fromArray(eyes.l).lerp(new Vector3().fromArray(eyes.r), .5);
  const face = new Triangle(), p = new Vector3(), normal = new Vector3();
  const corners = new Map(), patches = [], cheeks = [], around = new Map();
  const point = i => new Vector3().fromBufferAttribute(position, i).sub(centre).multiplyScalar(1000);
  function corner(i) {
    if (!corners.has(i)) corners.set(i, new Vector3());
    return corners.get(i);
  }
  // Keep the sample pattern repeatable and unique to this mesh.
  const random = generator(937), fine = shape === 'card' || shape === 'flat';
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    if (position.getY(a) < centre.y - .15 || position.getY(a) > centre.y + .03) continue;
    face.set(point(a), point(b), point(c));
    face.getNormal(normal);
    // Sample by area, including fractional counts on small lip triangles.
    const count = Math.floor(face.getArea() * density + random()), strands = [];
    for (let j = 0; j < count; j++) {
      const t = Math.sqrt(random()), u = 1 - t, v = random() * t, w = t - v;
      p.copy(face.a).multiplyScalar(u).addScaledVector(face.b, v).addScaledVector(face.c, w);
      const strand = groom(p, normal, family === 'female', random, profile, fine, amount);
      // No hair grows through a scar, and an illness can take some or all of it.
      if (!strand || lost && random() < lost || bald?.(p.multiplyScalar(.001).add(centre), true)) continue;
      if (face.a.y > -90 && exclude?.(a, b, c, u, v, w)) continue;
      if (white) strand.pale = white(bald ? p : p.multiplyScalar(.001).add(centre), true);
      strands.push({ u, v, w, ...strand });
    }
    if (strands.length) patches.push({ a: corner(a), b: corner(b), c: corner(c), strands });
    if (shape !== 'bristle') continue;
    // How much of the skin round each corner the bristles cover, and their tone.
    const area = face.getArea() * 1e-6, hair = strands.reduce((sum, { width, length }) => sum + width * radius * length, 0);
    cheeks.push([a, b, c]);
    for (const i of [a, b, c]) {
      const sum = around.get(i) ?? around.set(i, { skin: 0, hair: 0, strands: [] }).get(i);
      sum.skin += area;
      sum.hair += hair;
      sum.strands.push(...strands);
    }
  }
  const faces = cheeks.filter(triangle => triangle.some(i => around.get(i).hair)), points = new Map();
  for (const triangle of faces) for (const i of triangle) if (!points.has(i)) {
    const { skin, hair, strands } = around.get(i);
    // The bare corners at the edge fade out in the tone of the others.
    points.set(i, { id: points.size, at: corner(i), cover: hair / skin, strands: hair ? strands : triangle.flatMap(j => around.get(j).strands) });
  }
  return { corners, patches, sheet: { points: [...points.values()], faces: faces.flat().map(i => points.get(i).id) } };
}

function bindHair(mesh, body, meta, profile, lod, grey, pigment, skin, lost, amount) {
  const { shape, radius } = profile.lods[lod], { points, faces } = shapes[shape];
  const { corners, patches, sheet } = scatter(body, meta, profile, profile.lods[lod], skin, lost, amount);
  const { geometry } = mesh, colors = [], indices = [], uv = [];
  const { map } = mesh.material;
  const mixed = !map && grey > 0 || skin?.white;
  if (mixed) {
    const age = generator(7103), skinTone = generator(7121);
    const tint = [pigment.r, pigment.g, pigment.b], silver = [WHITE.r, WHITE.g, WHITE.b];
    for (const { strands } of patches) for (const strand of strands) {
      const pale = Math.max(beardSilver(grey, age()), skinTone() < .8 * strand.pale ? 1 : 0);
      const light = (.48 + .26 * age()) / strand.tone;
      strand.shade = tint.map((value, k) => lerp(value, silver[k] * light, pale));
    }
  }
  const silver = smoothstep(grey, .03, .37) * (1 - .5 * smoothstep(grey, .65, 1));
  for (const { strands } of patches) for (const { tone, warm, width, lane, slice, flip, whole, feather, shade: [red, green, blue] = [1, 1, 1] } of strands) {
    const first = colors.length / 3;
    // A card shows as much of the atlas lane as it is wide, so that fibres
    // keep one thickness and few cards share a pattern.
    const span = whole ? 1 : clamp(width * radius / .0013, .25, 1), centre = .5 + (slice - .5) * (1 - span);
    // At the temple the wispy ends are lighter and cooler as grey comes in.
    const pale = feather * silver, light = tone * (1 + 1.65 * pale), warmth = warm * (1 - .14 * pale);
    for (const [t, side, , shade] of points) {
      colors.push(light * shade * warmth * red, light * shade * green, light * shade / warmth * blue);
      if (mesh.material.map) uv.push((lane + centre + (flip ? -.5 : .5) * span * Math.sign(side)) / 4, t);
    }
    for (const i of faces) indices.push(first + i);
  }
  if (uv.length) geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  const bristles = colors.length / 3, spread = sheet.points.length && new Float32BufferAttribute(new Float32Array(4 * (bristles + sheet.points.length)), 4).setUsage(DynamicDrawUsage);
  // Tapers show more of their pale tip than of their root, by area.
  const bristle = shapes.bristle.points.reduce((sum, [, , , shade]) => sum + shade / 3, 0);
  for (const { cover, strands } of sheet.points) {
    const mean = [0, 0, 0], all = strands.reduce((sum, { width, length }) => sum + width * length, 0);
    for (const { tone, width, length, shade = [1, 1, 1] } of strands) shade.forEach((v, k) => { mean[k] += bristle * tone * v * width * length / all; });
    spread.setW(colors.length / 3, 1 + cover);
    colors.push(...mean);
  }
  const position = new Float32BufferAttribute(colors.length, 3).setUsage(DynamicDrawUsage);
  const normals = new Float32BufferAttribute(colors.length, 3).setUsage(DynamicDrawUsage);
  geometry.setIndex([...sheet.faces.map(k => bristles + k), ...indices]).setAttribute('position', position).setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setAttribute('normal', normals);
  if (spread) geometry.setAttribute('spread', spread);
  const toHead = new Matrix4(), root = new Vector3(), normal = new Vector3();
  const along = new Vector3(), across = new Vector3(), point = new Vector3(), out = new Vector3();
  const moved = new Set(), slopes = sheet.points.map(() => new Vector3());
  let at;
  function vertex(t, side, height, front) {
    point.copy(root).addScaledVector(along, t).addScaledVector(across, side).addScaledVector(normal, height);
    // Round the mouth and on the chin, an expression can turn the skin
    // sharply inwards. Let the tips brush over it instead of pointing back
    // through the lip or the gums. Leave the two root vertices on the skin.
    point.z += front * Math.max(0, root.z - point.z);
    position.setXYZ(at, point.x, point.y, point.z);
    normals.setXYZ(at, out.x, out.y, out.z);
    at++;
  }
  return () => {
    // Skin each shared corner once, then work in the mesh frame to avoid
    // applying the head transform twice. Ignore roundoff during rigid turns.
    toHead.copy(mesh.matrixWorld).invert().multiply(body.matrixWorld);
    moved.clear();
    for (const [i, p] of corners) {
      body.getVertexPosition(i, point).applyMatrix4(toHead);
      if (p.distanceToSquared(point) > 1e-20) moved.add(p.copy(point));
    }
    if (!moved.size) return;
    at = 0;
    for (const { a, b, c, strands } of patches) {
      if (!moved.has(a) && !moved.has(b) && !moved.has(c)) {
        at += strands.length * points.length;
        continue;
      }
      Triangle.getNormal(a, b, c, normal);
      for (const { u, v, w, flow, length, lift, width, bend, roll, front } of strands) {
        root.copy(a).multiplyScalar(u).addScaledVector(b, v).addScaledVector(c, w);
        across.crossVectors(flow, normal).setLength(radius * width);
        along.crossVectors(normal, across).setLength(length);
        out.copy(normal).addScaledVector(along, -lift / length).normalize();
        const height = length * lift;
        const drift = bend * length / (radius * width), twist = roll * radius * width;
        for (const [t, side, rise] of points) vertex(t, side + drift * t * t, rise * height + twist * t * side, t ? front : 0);
      }
    }
    // The sheet waits in one point until the shader opens it, so nobody else
    // who reads the mesh finds it beside the hairs.
    for (const slope of slopes) slope.set(0, 0, 0);
    for (let i = 0; i < sheet.faces.length; i += 3) {
      const a = sheet.faces[i], b = sheet.faces[i + 1], c = sheet.faces[i + 2], { at: from } = sheet.points[a];
      across.subVectors(sheet.points[b].at, from).cross(along.subVectors(sheet.points[c].at, from));
      slopes[a].add(across);
      slopes[b].add(across);
      slopes[c].add(across);
    }
    sheet.points.forEach(({ at: corner }, k) => {
      const i = bristles + k;
      point.copy(corner).addScaledVector(slopes[k].normalize(), .0002);
      // Hair that lies downwards faces up a little more than the skin.
      out.copy(slopes[k]).y += .3;
      out.normalize();
      normals.setXYZ(i, out.x, out.y, out.z);
      spread.setXYZ(i, point.x, point.y, point.z);
    });
    if (spread) spread.needsUpdate = true;
    position.needsUpdate = normals.needsUpdate = true;
    geometry.boundingBox = geometry.boundingSphere = null;
  };
}

// Up close every fibre has an edge. From further off its texels average with the
// gaps beside it: most would fall below the cut, and a moustache would vanish
// some metres away. There the average itself says how much of a pixel is hair.
// A tuft is 128 texels wide, and `hairs` counts those in one pixel.
function thicken(shader) {
  shader.fragmentShader = '' + edit('facial hair', shader.fragmentShader).replace('#include <alphatest_fragment>', `
    #ifdef ALPHA_TO_COVERAGE
      float hairs = fwidth( vMapUv.x ) * float( textureSize( map, 0 ).x );
      diffuseColor.a = mix( smoothstep( alphaTest, alphaTest + fwidth( diffuseColor.a ), diffuseColor.a ), saturate( 2.2 * diffuseColor.a ), smoothstep( 40.0, 160.0, hairs ) );
      if ( diffuseColor.a < .03 ) discard;
    #else
      #include <alphatest_fragment>
    #endif`);
}

// A bristle is far thinner than a pixel some metres away, and the few samples
// that hit one would make dark dots. There a sheet over the skin takes over that
// shows as much hair as the bristles cover on average.
function even(shader) {
  shader.vertexShader = 'attribute vec4 spread;\nvarying float vHair;\n' + edit('facial hair', shader.vertexShader).replace('#include <begin_vertex>', `
    #include <begin_vertex>
    transformed += spread.xyz;
    vHair = spread.w;`);
  shader.fragmentShader = 'varying float vHair;\n' + edit('facial hair', shader.fragmentShader).replace('#include <alphatest_fragment>', `
    // Metres that a pixel spans.
    float pixel = isOrthographic ? abs( dFdx( vViewPosition.x ) ) : abs( dFdx( vViewPosition.x / vViewPosition.z ) * vViewPosition.z );
    float far = smoothstep( .0004, .0018, pixel );
    // Bristles stand off the skin a little, so they hide more than they cover.
    diffuseColor.a = vHair < .5 ? 1.0 - far : far * ( 1.0 - exp( 1.15 * ( 1.0 - vHair ) ) );
    if ( diffuseColor.a < .004 ) discard;`);
}

function attach({ figure, meta, own, addMesh }, material, profile, lod, grey, pigment, amount) {
  const body = figure.lod[lod].find(mesh => mesh.material.name === contract.asset.materials.skin);
  const mesh = new Mesh(own(new BufferGeometry()), material);
  mesh.name = 'LOD' + lod + '_facial_hair';
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  // Stubble blends with the skin, so that has to be there before it.
  if (!material.map) mesh.renderOrder = 1;
  addMesh(mesh, { bone: 'head', lod, space: 'fitted' });

  // The ready hook runs after any skin subdivision but before the first
  // expression. Sample those triangles once, then carry the roots with them.
  return () => bindHair(mesh, body, meta, profile, lod, grey, pigment, figure.skin ?? undefined, figure.hairLoss?.lost.beard, amount);
}

function install(id, context) {
  const { options: { color = context.recipe.hair?.color ?? '#482f25', density = 1, patchy = 0 }, own, figure, meta, recipe } = context;
  adultsOnly(figure, 'Facial hair', [], 18);
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) throw new TypeError('Expected facial hair color as #rrggbb');
  for (const [name, value] of Object.entries({ density, patchy })) if (finite(value, 'facial hair ' + name) < 0 || value > 1) throw new RangeError('Expected facial hair ' + name + ' from 0 to 1');
  const grey = beardGrey(figure.years?.grey ?? 0);
  const fine = profiles[id].lods[0].shape !== 'bristle';
  const pigment = new Color(color), most = Math.max(pigment.r, pigment.g, pigment.b), least = Math.min(pigment.r, pigment.g, pigment.b);
  const glow = smoothstep(most, .1, .25) * smoothstep(1 - least / (most || 1), .5, .8);
  // White skin takes the colour of whole tufts, on top of that of single hairs.
  // Red and fair beards retain their colour through the first white fibres.
  const mixed = figure.skin?.white ? 0 : grey * (1 - .45 * glow * (1 - grey));
  const material = own(new MeshStandardMaterial({
    name: 'Facial_hair', color: grey || figure.skin?.white ? '#ffffff' : color, vertexColors: true, roughness: fine ? .82 : .69, side: DoubleSide,
    // Coverage picks the samples a fibre fills. Those are opaque: keep the
    // alpha of the canvas, or the page shines through every edge.
    ...(fine ? { map: own(fibres(mixed ? pigment : new Color('#ffffff'), mixed, glow, profiles[id].sparse || density < 1 || patchy > 0)), alphaTest: .35, alphaToCoverage: true,
      blending: CustomBlending, blendSrc: OneFactor, blendDst: ZeroFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor } : {
      depthWrite: false, blending: CustomBlending, blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor }),
  }));
  material.onBeforeCompile = fine ? thicken : even;
  // The layer of single hairs draws a thin beard on the detailed body.
  const single = figure.features.has('body-hair') && figure.detail.body !== 'coarse' && reaches(figure.detail, 'hair', 'cards') && standsSingly({ id, density, patchy });
  const meshes = (single ? [1] : [0, 1]).map(lod => attach(context, material, profiles[id], lod, grey, pigment, { density, patchy }));
  const fitted = [];
  return {
    * ready() {
      for (const prepare of meshes) {
        fitted.push(prepare());
        yield;
      }
    },
    afterPose() { for (const update of fitted) update(); },
  };
}

export const facialHair = Object.fromEntries(Object.keys(profiles).map(id => [id, { families: ['male', 'female'], options: ['color', 'density', 'patchy'], install: context => install(id, context) }]));
