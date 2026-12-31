// The individual hairs of one clump. Every strand card, coil band and loc wrap
// carries one of these small bundles, and every level of detail reads the same
// one: the card atlas is a picture of it, and individual strands follow it.
//
// A hair is { start, end, radius, tone, warm, at(t) }. `t` runs from the root
// of the card to its tip, and at(t) returns [across, height]: -1 to 1 over the
// width of the card and up to 1 off its surface, in half-widths.
import {
  DataTexture, LinearFilter, LinearMipmapLinearFilter, MathUtils, RGBAFormat,
} from 'three';
import { generator } from '../strands.mjs';
import { pixels } from '../shared/pixels.mjs';
import { rows } from '../shared/pose-grid.mjs';

const { sin, cos, abs, min, max, floor, ceil, sqrt, PI } = Math, { clamp, lerp, smoothstep } = MathUtils;
const tau = PI * 2;

// Hairs per lane, from the body of a lock to a few loose hairs, and the
// number of small bundles they gather into. `coil` is the number of turns a
// hair makes along a card and `swing` the radius of its helix. `phase` is how
// far hairs of a bundle lock into step, from 0 for a frizzy mass to 1 for one
// clean curl. `wild` is how much the turns of one hair differ in length and
// width. `fan` is how far a bundle opens from its root like a brush, with
// ragged ends. `aspect` is the usual length of a card over its half-width.
export const structures = {
  straight: { hairs: [150, 96, 30, 6], bundles: [9, 7, 5, 6], coil: 0, swing: 0, phase: 1, bend: .05, aspect: 26 },
  curly: { hairs: [110, 70, 24, 6], bundles: [6, 5, 4, 6], coil: 6, swing: .15, phase: .86, bend: .05, aspect: 9 },
  coily: { hairs: [92, 62, 26, 9], bundles: [9, 7, 6, 9], coil: 8, swing: .14, phase: .06, bend: .12, aspect: 4, wild: .7, fan: 1 },
  matted: { hairs: [230, 130, 34, 12], bundles: [14, 10, 8, 12], coil: 5, swing: .1, phase: .1, bend: .2, aspect: 5 },
};

/** Least and greatest warmth of a hair, evenly spread: red over green in the atlas. */
export const WARMTH = [.94, 1.04];
/** Strands of dyed hair side by side in hair that is combed to a tie, all round. */
export const FOILS = 400;

const bundles = new Map();
export function bundle(kind, lane) {
  const key = kind + lane;
  if (bundles.has(key)) return bundles.get(key);
  const { hairs, bundles: groups, coil, swing, phase: lock, bend, wild = 0, fan = 0 } = structures[kind];
  const random = generator(307 + 31 * lane + 977 * Object.keys(structures).indexOf(kind)), list = [];
  const count = groups[lane], loose = lane === 3;
  // Overlapping bundles with their own depth, tone and end. Within a bundle
  // hairs spread at the root and close in on a common tip.
  const clumps = Array.from({ length: count }, (_, i) => ({
    x: loose ? 1.5 * random() - .75 : -.86 + 1.72 * (i + .5 + .5 * (random() - .5)) / count,
    wide: 1.72 / count * (.8 + .5 * random()), z: .5 * random(), tone: random(), phase: tau * random(),
    rate: .85 + .3 * random(), hand: random() < .5 ? -1 : 1, end: lane === 0 ? .9 + .1 * random() : .78 + .22 * random(),
    drift: bend * (random() - .5), wave: tau * random(),
  }));
  for (let i = 0; i < hairs[lane]; i++) {
    const clump = clumps[i % count], stray = random() < (lane === 0 ? .05 : .1);
    const x = (random() + random() - 1), z = random(), own = tau * random(), step = lerp(own, clump.phase, lock) ;
    const reach = swing * (.65 + .7 * random()), lean = bend * (random() - .5) * (stray ? 2.4 : .6), kink = tau * random();
    // Staggered roots: a card that starts on top of others shows no edge.
    const start = .24 * random() ** 1.3, end = clamp(clump.end * (1 - .3 * fan * clump.x ** 2) - (stray ? .26 : lerp(.16, .62, fan)) * random() ** 1.5, lerp(.5, .24, fan), 1);
    // Loose hairs are finer. Darker, lower hairs give the bundle its depth.
    const radius = (loose ? .8 : 1) * (.0068 + .0052 * random());
    const tone = .66 + .2 * clump.tone + .26 * random() - .2 * (1 - z), warm = lerp(...WARMTH, random());
    const turns = tau * coil * clump.rate * clump.hand;
    list.push({
      start, end, radius, tone, warm, clump: i % count,
      at(t) {
        const close = smoothstep(t, .25, 1);
        const spread = clump.wide * (stray ? 1.35 : 1) * lerp(1, stray ? .8 : lerp(.22, 1.1, fan), close);
        const a = turns * t * (1 + .5 * wild * sin(3 * own)) + step + 2.4 * wild * sin(kink + 5.3 * t), open = smoothstep(t, 0, .12) * (1 + .9 * wild * sin(own + 9 * t));
        const spray = lerp(1, .42 + .58 * smoothstep(t, 0, .6), fan);
        const drift = clump.drift * sin(clump.wave + 5 * t) + lean * sin(kink + 7 * t) * (.3 + t);
        return [
          clamp(spray * (clump.x * (1 - .1 * close) + spread * x + drift) + reach * open * sin(a), -.985, .985),
          clump.z + .4 * z + reach * open * cos(a),
        ];
      },
    });
  }
  bundles.set(key, list);
  return list;
}

// Draw the four lanes side by side: colour with coverage in alpha, and a flow
// map with the direction of the hair in the card (across, along, out) and its
// height. Colour spreads into the gaps, and each smaller level averages it by
// coverage, so that distant hair keeps the tone of its strands.
const drawn = new Map();
function* pyramids(kind, size) {
  const key = kind + size;
  if (drawn.has(key)) return drawn.get(key);
  const mips = { colour: [], flow: [] };
  let made;
  for (let n = size; n >= 1; n /= 2) for (const name of n < size ? ['colour', 'flow'] : ['colour']) {
    const k = mips[name].length;
    mips[name].push(yield* pixels({ width: n, height: n }, function* () { return (made ??= yield* draw(kind, size))[name][k]; }));
  }
  drawn.set(key, mips);
  return mips;
}
function* draw(kind, size) {
  // A mat shines along the cord it is wound into, whatever its hairs do.
  const { aspect } = structures[kind], grain = kind === 'matted' ? 4 * aspect : aspect, colour = new Float32Array(size * size * 4), flow = new Float32Array(size * size * 4);
  const width = size / 4, near = new Float32Array(size * size).fill(-Infinity);
  const lay = (hair, lane) => {
    const { start, end, radius, tone, warm } = hair, r0 = radius * width;
    const from = floor(start * size), to = min(size, ceil(end * size));
    let [x, z] = hair.at(from / size);
    for (let y = from; y < to; y++) {
      const t = (y + .5) / size, [nextX, nextZ] = hair.at((y + 1) / size);
      const taper = smoothstep(t, start, start + .05) * (1 - smoothstep(t, end - .16, end));
      const r = r0 * sqrt(taper), a = width * (lane + .5 + .5 * x), b = width * (lane + .5 + .5 * nextX);
      const left = min(a, b), right = max(a, b);
      // The hair may cross several texels of one row where a coil runs flat.
      const course = [(nextX - x) * size, grain, (nextZ - z) * size], length = Math.hypot(...course);
      const shade = tone * (.92 + .16 * clamp(z, -.2, 1)) * (1 + .05 * sin(13 * t + 40 * tone)), tint = [shade * warm, shade, shade / warm];
      for (let j = max(lane * width, floor(left - r)); j <= min((lane + 1) * width - 1, ceil(right + r)); j++) {
        const cover = clamp(r + .5 - max(left - j - .5, j + .5 - right, 0), 0, 1) * min(1, taper * 4);
        if (cover <= 0) continue;
        const k = y * size + j, o = 4 * k, over = z >= near[k] ? cover : cover * (1 - colour[o + 3]);
        if (z >= near[k] && cover > .5) near[k] = z;
        const keep = 1 - over;
        for (let c = 0; c < 3; c++) {
          colour[o + c] = colour[o + c] * keep + tint[c] * over;
          flow[o + c] = flow[o + c] * keep + course[c] / length * over;
        }
        flow[o + 3] = flow[o + 3] * keep + clamp(z, 0, 1) * over;
        colour[o + 3] = colour[o + 3] * keep + over;
      }
      x = nextX;
      z = nextZ;
    }
  };
  for (let lane = 0; lane < 4; lane++) for (const [i, hair] of bundle(kind, lane).entries()) {
    if (i % 8 === 0) yield;
    lay(hair, lane);
  }
  // Colour is premultiplied by coverage up to here, and through the pyramid.
  const levels = [{ size, colour, flow }];
  while (levels.at(-1).size > 1) {
    const last = levels.at(-1), n = last.size / 2, half = function* (a) {
      const next = new Float32Array(n * n * 4);
      yield* rows(n, y => {
        for (let x = 0; x < n; x++) for (let c = 0; c < 4; c++) {
          const o = 4 * (2 * y * last.size + 2 * x) + c, row = 4 * last.size;
          next[4 * (y * n + x) + c] = (a[o] + a[o + 4] + a[o + row] + a[o + row + 4]) / 4;
        }
      });
      return next;
    };
    levels.push({ size: n, colour: yield* half(last.colour), flow: yield* half(last.flow) });
  }
  // Fill what has no coverage from the next smaller level.
  for (let k = levels.length - 1; k >= 0; k--) {
    const { size: n, colour, flow } = levels[k], coarse = levels[k + 1];
    yield* rows(n, y => {
      for (let i = y * n; i < (y + 1) * n; i++) {
        const o = 4 * i, cover = colour[o + 3], p = coarse && 4 * ((y >> 1) * coarse.size + (i % n >> 1));
        const share = min(1, cover * 8);
        for (let c = 0; c < 4; c++) {
          if (c < 3) colour[o + c] = share * (cover ? colour[o + c] / cover : 0) + (1 - share) * (coarse ? coarse.colour[p + c] : .7);
          flow[o + c] = share * (cover ? flow[o + c] / cover : 0) + (1 - share) * (coarse ? coarse.flow[p + c] : c === 1 ? 1 : 0);
        }
      }
    });
  }
  // The mat of a loc is closed. Its gaps are a little darker, not open.
  if (kind === 'matted') for (const { size: n, colour } of levels) for (let y = 0; y < n; y++) for (let x = 0; x < max(1, n / 4); x++) {
    const o = 4 * (y * n + x), shade = .78 + .22 * min(1, colour[o + 3]);
    for (let c = 0; c < 3; c++) colour[o + c] *= shade;
    colour[o + 3] = 1;
  }
  function* pack(n, a, signed) {
    const bytes = new Uint8Array(a.length);
    yield* rows(n, y => {
      for (let i = 4 * n * y; i < 4 * n * (y + 1); i++) bytes[i] = 255 * clamp(signed && i % 4 < 3 ? .5 + .5 * a[i] : a[i], 0, 1) + .5;
    });
    return bytes;
  }
  const mips = { colour: [], flow: [] };
  for (const { size: n, colour, flow } of levels) {
    mips.colour.push(yield* pack(n, colour));
    if (mips.colour.length > 1) mips.flow.push(yield* pack(n, flow, true));
  }
  return mips;
}

function texture(name, mips) {
  const map = new DataTexture(null, 1, 1, RGBAFormat);
  map.image = mips[0];
  map.name = name;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.mipmaps = mips;
  map.generateMipmaps = false;
  map.anisotropy = 8;
  // Every figure disposes of a texture of its own, but textures with one source
  // share one copy on the graphics card.
  map.source = mips.source ??= map.source;
  map.version = map.source.version = 1;
  return map;
}

// The colour and flow textures of one hair structure for a figure.
export function* atlas(kind, size) {
  const mips = yield* pyramids(kind, size);
  return { map: texture('Strands_' + kind, mips.colour), flow: texture('Strands_' + kind + '_flow', mips.flow) };
}
