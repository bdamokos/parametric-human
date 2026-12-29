// Colour that was put into hair: highlights, painted lengths, stripes, two halves.
// It belongs to the strands, by where each one grows and how far along it a point
// lies, so it goes wherever a lock goes.
import { Color, MathUtils, Vector3 } from 'three';
import { expectNames } from '../shared/pose-names.mjs';
import { cardsOf } from './thin.mjs';

const { abs, acos, asin, atan2, cos, floor, max, min, sign, sin, sqrt, PI } = Math, { clamp, lerp, smoothstep } = MathUtils, tau = 2 * PI;
const HEX = /^#[0-9a-f]{6}$/i, luma = ({ r, g, b }) => .2126 * r + .7152 * g + .0722 * b;

const share = (value, label) => {
  if (!(value >= 0 && value <= 1)) throw new RangeError('Expected ' + label + ' from 0 to 1');
  return value;
};
const millimetres = most => (value, label) => {
  if (!(value >= 0 && value <= most)) throw new RangeError('Expected ' + label + ' from 0 to ' + most + ' millimetres');
  return value;
};
const oneOf = (...names) => (value, label) => {
  if (!names.includes(value)) throw new RangeError('Expected ' + label + ' as ' + names.join(', '));
  return value;
};
const angles = (value, label) => {
  const list = [value].flat();
  if (!list.length || list.length > 12 || list.some(a => !(abs(a) <= 180))) throw new RangeError('Expected ' + label + ' as one to twelve angles from -180 to 180 degrees');
  return list.map(a => a * PI / 180);
};
// What every dye takes, and what each kind takes besides: [default, check].
const common = { roots: [0, millimetres(300)], fade: [0, share], seed: [1, (value, label) => {
  if (!Number.isInteger(value)) throw new TypeError('Expected ' + label + ' as a whole number');
  return value;
}] };
const KINDS = {
  full: {},
  highlights: { share: [.3, share], around: ['all', oneOf('all', 'face', 'top')] },
  balayage: { share: [.8, share], start: [.4, share] },
  ombre: { start: [.5, share], soft: [.3, share] },
  stripes: { at: [[-45, 45], angles], width: [30, millimetres(120)] },
  split: { side: ['left', oneOf('left', 'right')] },
  under: { height: [.5, share] },
};

// These lighten the hair by a few levels when they are given no colour.
const LIFTS = ['highlights', 'balayage', 'ombre'];

/** Reads `hair.dye` into a list of layers, from the first dye to the last. */
export function readDye(dye) {
  if (dye == null) return [];
  return [dye].flat().map((item, i) => {
    const label = 'hair.dye' + (Array.isArray(dye) ? '[' + i + ']' : '');
    if (typeof item === 'function') return { own: item };
    if (!item || typeof item !== 'object') throw new TypeError('Expected ' + label + ' as { kind, color } or a function');
    const { kind, color, ...rest } = item, takes = Object.hasOwn(KINDS, kind) && { ...common, ...KINDS[kind] };
    if (!takes) throw new RangeError('Unknown kind ' + kind + ' of ' + label + '. Expected ' + Object.keys(KINDS).join(', '));
    expectNames(rest, Object.keys(takes), label);
    const colors = color === undefined && LIFTS.includes(kind) ? [] : [color].flat();
    if (color !== undefined && !colors.length || colors.length > 4 || !colors.every(c => typeof c === 'string' && HEX.test(c))) throw new TypeError('Expected ' + label + '.color as #rrggbb or a list of up to four');
    return { kind, colors, ...Object.fromEntries(Object.entries(takes).map(([name, [usual, check]]) => [name, check(rest[name] ?? usual, label + '.' + name)])) };
  });
}

// A number from 0 to 1 that belongs to strand `id`, one for each `use`.
function chance(id, use) {
  let h = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(use + 1, 0x85ebca6b);
  h = Math.imul(h ^ h >>> 15, 0xc2b2ae35);
  h = Math.imul(h ^ h >>> 13, 0x27d4eb2f);
  return ((h ^ h >>> 16) >>> 0) / 2 ** 32;
}
// Differs from one place on the scalp to the next, about every two centimetres.
const patchy = ({ x, y, z }, seed) => .5 + .5 * sin(17 * x + 5 * z + 2.1 * seed) * sin(19 * z - 7 * y + 1.3 * seed + 1) ;

// The same number for all the hair that runs beside each other to a tie, by where
// its line leaves the hairline. `count` is how often it changes round the head: cards
// that lie over each other are up to 14 mm wide and must agree on what they show.
const weave = (turn, count, use) => {
  const at = MathUtils.euclideanModulo(turn, tau) / tau * count, k = floor(at);
  return lerp(chance(k % count, use), chance((k + 1) % count, use), smoothstep(at - k, 0, 1));
};
const streak = (turn, seed) => .7 * weave(turn, 25, seed + 31) + .3 * weave(turn, 60, seed + 32);

// The luck of strand `s`. Combed hair lies in many layers, so there neighbours share it.
const drawn = (s, use) => s.turn === undefined ? chance(s.id, use) : weave(s.turn, 60, use);

// How much of a layer strand `s` has taken `d` of its `long` millimetres from the
// scalp. `s.many` stands for a lock of many hairs, which shows their average.
const COVER = {
  full: () => () => 1,
  highlights: ({ share, around, seed }) => (s, d) => {
    // A foil starts a little way from the skin and gets fairer in the lengths.
    const face = smoothstep(s.root.z, .1, .75) * (1 - .4 * smoothstep(abs(s.bearing), 1, 2.4)), top = smoothstep(s.root.y, .3, .8);
    const where = { all: .55 + .4 * face + .45 * top, face: 1.9 * face, top: 1.7 * top }[around];
    const part = min(1, share * where * (.6 + .8 * patchy(s.root, seed)));
    const begun = (.12 + .88 * smoothstep(d, 3, 18)) * (.7 + .3 * smoothstep(d, 15, 110));
    if (s.many) return part * begun;
    if (s.turn !== undefined) return begun * min(.88, part * lerp(.15, 1.95, smoothstep(streak(s.turn, seed), .25, .75)));
    // It takes some hairs of a bundle and leaves others, more at one edge than at the other.
    const taken = 1 - smoothstep(chance(s.id, seed), 1.1 * part - .1, 1.1 * part + .1), [a, b] = [chance(s.id, seed + 21), chance(s.id, seed + 22)];
    return begun * lerp(.55 * part, .75, taken) * (1 - .6 * lerp(a, b, s.across) ** 1.5);
  },
  balayage: ({ share, start, seed }) => (s, d, long) => {
    const face = smoothstep(cos(s.bearing), .2, .8), from = start - .12 * face + .34 * (patchy(s.root, seed) - .5) + (s.many ? 0 : .22 * (drawn(s, seed) - .5));
    const taken = min(1, share * (1 + .25 * face)), some = s.many ? taken : 1 - smoothstep(drawn(s, seed + 40), taken - .12, taken + .12);
    // The brush leaves some strands paler than others, and none quite as they were.
    return lerp(.7 * taken, 1, some) * smoothstep(d / long, from, from + .42);
  },
  ombre: ({ start, soft, seed }) => (s, d, long) => {
    const from = start + (.04 + .1 * soft) * ((s.many ? patchy(s.root, seed) : drawn(s, seed)) - .5), half = max(.5 * soft, .004);
    return smoothstep(d / long, from - half, from + half);
  },
  stripes: ({ at, width }) => ({ id, root, hangs, falls, short, size, many }, d) => max(...at.map(a => {
    const edge = s => 1 - smoothstep(s, .5 * width - 3, .5 * width + 3), rough = many ? 0 : 7 * (chance(id, 9) - .5);
    // On a short cut a stripe runs straight back from the forehead.
    if (short && abs(a) <= PI / 3) return edge(abs(asin(clamp(root.x, -1, 1)) - asin(.8 * sin(a))) * size + rough) * smoothstep(root.z, -.5, -.2);
    const off = abs(MathUtils.euclideanModulo(hangs - (falls ? sign(a || 1) * max(abs(a), PI / 4) : a) + PI, tau) - PI) * size;
    // Hairs that cross the parting would carry it to the other side.
    return falls ? edge(off) * smoothstep(d, 3, 14) : edge(off + (short ? rough : 0));
  })),
  split: ({ side }) => s => +(s.side === side),
  // Parted hair hides the first ten centimetres or so, so none of them show between the locks on top.
  under: ({ height, seed }) => ({ id, root, low, falls, short, many }, d, long) => {
    const edge = height + (short ? .16 * (patchy(root, seed) - .5) + (many ? 0 : .14 * (chance(id, 9) - .5)) : 0);
    return (1 - smoothstep(low, edge - .03, edge + .03)) * (falls ? smoothstep(d, min(90, .35 * long), min(220, .75 * long)) : 1);
  },
};

// Bleached hair, which a bright colour washes back to.
const BLEACHED = new Color('#e3cb9c'), WARM = new Color('#a8703f');
// A few levels lighter. Dark hair turns brown on the way, fair hair goes to blonde.
const lifted = natural => {
  const fair = smoothstep(luma(natural), .04, .22);
  return natural.clone().lerp(WARM.clone().lerp(BLEACHED, fair), lerp(.5, .35, fair));
};
// The colour of one layer on strand `s`. Highlights are mixed from two or three
// neighbouring tones, and no two strands take a dye alike.
function tonesOf({ kind, colors }, natural) {
  const given = colors.length ? colors.map(c => new Color(c)) : [lifted(natural)], [first] = given;
  const tones = given.length > 1 || kind !== 'highlights' && kind !== 'balayage' ? given : [first, first, first.clone().lerp(natural, .3), first.clone().lerp(luma(first) > luma(natural) ? BLEACHED : natural, .12)];
  const mean = tones.reduce((sum, c) => sum.add(c), new Color(0, 0, 0)).multiplyScalar(1 / tones.length);
  return { tones, mean };
}
function toneOf({ kind, colors, fade, seed }, natural) {
  const { tones, mean } = tonesOf({ kind, colors }, natural);
  return (s, d, long, out) => {
    if (s.many) out.copy(mean);
    else if (s.turn === undefined) out.copy(tones[floor(chance(s.id, seed + 7) * tones.length)]).multiplyScalar(.94 + .12 * chance(s.id, seed + 11));
    else {
      const at = weave(s.turn, 34, seed + 7) * (tones.length - 1), k = min(floor(at), tones.length - 2);
      out.copy(k < 0 ? tones[0] : tones[k]);
      if (k >= 0) out.lerp(tones[k + 1], at - k);
    }
    if (fade) {
      // The ends have been washed most often. Every strand holds the colour differently.
      const uneven = .55 + .5 * (d / long) + .5 * ((s.many ? .5 : drawn(s, seed + 13)) - .5) + .5 * (patchy(s.root, seed + 3) - .5);
      out.lerp(BLEACHED, clamp(fade * uneven, 0, .95));
    }
    return out;
  };
}

// Lets a layer grow out: the first `roots` millimetres are as they grew, a little
// more on one lock than on the next.
function grownOut({ roots, seed }) {
  if (!roots) return () => 1;
  return (s, d) => {
    const end = roots * (.86 + .16 * patchy(s.root, seed + 5) + (s.many ? .1 : .2 * drawn(s, seed + 17))), soft = 1.5 + .16 * roots;
    return smoothstep(d, end - soft, end + soft);
  };
}

const layer = (natural, given) => {
  const { own } = given;
  if (own) {
    const known = new Map();
    return (s, d, long, out) => {
      const { root: { x, y, z }, side, bearing } = s;
      const got = own({ root: { x, y, z }, side, angle: bearing * 180 / PI, strand: s.many ? .5 : drawn(s, 0), distance: d, length: long });
      if (got == null) return 0;
      if (typeof got !== 'string' || !HEX.test(got)) throw new TypeError('Expected the function in hair.dye to return #rrggbb or nothing');
      if (!known.has(got)) known.set(got, new Color(got));
      out.copy(known.get(got));
      return 1;
    };
  }
  const cover = COVER[given.kind](given), tone = toneOf(given, natural), grown = grownOut(given);
  return (s, d, long, out) => {
    const taken = cover(s, d, long) * grown(s, d);
    if (taken > 0) tone(s, d, long, out);
    return taken;
  };
};

// Hair that is gathered comes from the hairline all round. By the direction about
// the tie: how far the hairline is from it and where, `far` in radians.
// Between two ties the hair parts where `leftOf` changes.
function gathered(ties, height, flow, leftOf, line) {
  const two = ties.length === 2 && leftOf, belongs = (d, tie) => two ? leftOf(d) === (tie === (ties[0].x > ties[1].x ? ties[0] : ties[1])) : ties.every(other => other.dot(d) <= tie.dot(d));
  const fields = ties.map(tie => {
    const a = new Vector3(1, 0, 0).addScaledVector(tie, -tie.x).normalize(), b = tie.clone().cross(a), d = new Vector3();
    const at = (turn, arc) => d.copy(tie).multiplyScalar(cos(arc)).addScaledVector(a, sin(arc) * cos(turn)).addScaledVector(b, sin(arc) * sin(turn)).normalize();
    const far = Float32Array.from({ length: 96 }, (_, k) => {
      // The hairline over the forehead can lie behind the notch at the ear.
      let last = .2;
      for (let arc = .2; arc < 2.8 && arc < last + .4; arc += .025) {
        at(tau * k / 96, arc);
        if (d.y >= height(atan2(d.x, d.z)) && belongs(d, tie)) last = arc + .025;
      }
      return last;
    });
    const reach = turn => {
      const k = MathUtils.euclideanModulo(turn, tau) / tau * 96, i = floor(k);
      return lerp(far[i % 96], far[(i + 1) % 96], k - i);
    };
    // Past the tie every hair takes as much room as the next, so the wide sides of the
    // head fill more of a tail than the narrow ones. The widest keeps its place.
    const widest = far.indexOf(max(...far)), upTo = [0];
    for (let k = 0; k < 96; k++) upTo.push(upTo[k] + 2 - cos(far[(widest + k) % 96]) - cos(far[(widest + k + 1) % 96]));
    const past = turn => {
      const at = MathUtils.euclideanModulo(turn / tau - widest / 96, 1) * upTo[96], k = clamp(upTo.findLastIndex(sum => sum <= at), 0, 95);
      return tau * (widest + k + (at - upTo[k]) / (upTo[k + 1] - upTo[k])) / 96;
    };
    // Combed hair bends on its way. `lines` holds, for rings about the tie, the
    // direction in which the hair that crosses there left the hairline.
    const rings = 28, spokes = 120, lines = flow && Array.from({ length: rings }, () => []);
    const follow = (from, found) => {
      let last;
      for (let s = 0; s <= 60; s++) {
        const p = flow(from, tie, s / 60), ring = acos(clamp(p.dot(tie), -1, 1)) / PI * rings, way = atan2(p.dot(b), p.dot(a));
        if (last) for (let r = floor(last.ring); r > ring && r >= 0; r--) {
          const between = way - last.way - tau * Math.round((way - last.way) / tau);
          lines[r]?.push({ way: last.way + between * (last.ring - r) / (last.ring - ring), ...found });
        }
        last = { ring, way };
      }
    };
    if (flow) for (let k = 0; k < 480; k++) {
      const turn = tau * k / 480;
      follow(at(turn, reach(turn)).clone(), { left: new Vector3(cos(turn), sin(turn)) });
      // About a low tie some lines cross the hairline more than once, so start on it as well.
      const y = height(turn), root = new Vector3(sin(turn) * sqrt(1 - y * y), y, cos(turn) * sqrt(1 - y * y));
      if (belongs(root, tie)) follow(root, { root });
    }
    if (flow && two) for (const q of line) {
      const root = q.clone();
      root.x += .01 * sign(tie.x);
      follow(root.normalize(), { root });
    }
    // For every ring and spoke the mean of what is known of the lines that cross nearby.
    const table = key => lines?.map(found => {
      const sums = Array.from({ length: spokes }, () => new Vector3());
      for (const { way, [key]: known } of found) if (known) {
        const middle = Math.round(way / tau * spokes);
        for (let k = middle - 12; k <= middle + 12; k++) sums[MathUtils.euclideanModulo(k, spokes)].addScaledVector(known, Math.exp(400 * (cos(way - tau * k / spokes) - 1)));
      }
      return sums.map(sum => sum.normalize());
    });
    const ways = table('left'), roots = table('root'), turnOf = v => atan2(v.dot(b), v.dot(a));
    const read = (table, v) => {
      const sum = new Vector3();
      if (!table) return sum;
      const ring = clamp(acos(clamp(v.dot(tie), -1, 1)) / PI * rings, 0, rings - 1.001), k = MathUtils.euclideanModulo(turnOf(v), tau) / tau * spokes, i = floor(k), r = floor(ring);
      for (const [q, m] of [[r, 1 - ring + r], [r + 1, ring - r]]) for (const [j, n] of [[i, 1 - k + i], [i + 1, k - i]]) sum.addScaledVector(table[q][j % spokes], m * n);
      return sum;
    };
    // In which direction from the tie the line through `v` left the hairline.
    const lineOf = v => {
      const { x, y } = read(ways, v);
      return x || y ? atan2(y, x) : turnOf(v);
    };
    const root = turn => at(turn, reach(turn) - .02).clone();
    // Where the hair at `v` grows.
    const rootOf = v => {
      const found = read(roots, v);
      return found.lengthSq() ? found.normalize() : root(lineOf(v));
    };
    return { tie, reach, past, lineOf, rootOf, turnOf, root };
  });
  return d => fields.find(({ tie }) => belongs(d, tie)) ?? fields[0];
}

/**
 * The colour of the roots in the skin where a fresh dye covers all of the hair, or
 * nothing. On a `short` cut they show at the nape and the temples, in the under layer.
 */
export const atRoot = (layers, short) => layers.findLast(({ kind, roots }) => (kind === 'full' || kind === 'under' && short) && !roots)?.colors[0];

/**
 * The colour of the last highlights as a multiple of the hair they were woven into,
 * or nothing. The material shows them hair by hair, where `part.foil` holds their share
 * and a number for the card.
 */
export function foiled(layers, natural) {
  const last = layers.findLastIndex(({ kind }) => kind === 'highlights');
  if (last < 0) return undefined;
  const under = layers.slice(0, last).findLast(({ kind }) => kind === 'full'), below = under ? new Color(under.colors[0]) : natural, own = tonesOf(layers[last], natural).mean;
  return new Vector3(...['r', 'g', 'b'].map(c => own[c] / max(below[c], .004)));
}

/** Turns the shaded tone of a dyed part into its colour, as a multiple of the `natural` one. */
export function tinted({ colors, dyed }, natural) {
  natural.toArray().forEach((c, k) => {
    for (let i = k; i < colors.length; i += 3) colors[i] *= dyed[i] / max(c, .002);
  });
}

// Cards have rows only where they bend. Adds some where the colour changes, at the
// places in `cuts`: for a row, how far it lies towards the next one.
const sizes = { positions: 3, colors: 3, uv: 2, bind: 2, source: 1 };
function addRows(part, cards, cuts, mirrored) {
  const made = Object.fromEntries(Object.keys(sizes).map(key => [key, []])), triangles = [], moved = new Uint32Array(part.positions.length / 3 + 1);
  let count = 0;
  for (const { start, across, rows } of cards) {
    const first = count;
    for (let r = 0; r < rows; r++) for (const f of [0, ...cuts.get(start + r * across) ?? []]) for (let j = 0; j < across; j++) {
      const a = start + r * across + j, b = f ? a + across : a;
      if (!f) moved[a] = count;
      for (const [key, size] of Object.entries(sizes)) for (let k = 0; k < size; k++) {
        const from = part[key][size * a + k], to = part[key][size * b + k];
        made[key].push(f && key !== 'source' && !(key === 'bind' && !k) ? lerp(from, to, f) : from);
      }
      count++;
    }
    for (let i = first + across; i < count; i += across) for (let j = 1; j < across; j++) {
      const b = i + j, a = b - across;
      triangles.push(...mirrored ? [a, a - 1, b - 1, b, a, b - 1] : [a - 1, a, b - 1, a, b, b - 1]);
    }
  }
  moved[moved.length - 1] = count;
  const { fine, temples } = part;
  if (fine) for (const key in fine) fine[key] = Array.isArray(fine[key]) ? fine[key].map(i => moved[i]) : moved[fine[key]];
  if (temples) part.temples = temples.map(range => range.map(i => moved[i]));
  Object.assign(part, made, { triangles });
}

// A solid lock begins in one point, and its first stretch is long enough to smear the
// roots into spikes. Adds a ring on both sides of the place where they end. `far` tells
// how far a point is from the parting.
function addRings(part, roots, far) {
  const { bind, triangles } = part, rings = new Map(), made = [];
  const between = (a, b) => {
    const start = far(a), long = max(1, far(b) - start);
    if (!rings.has(b)) rings.set(b, [.85, 1.15].map((share, i) => {
      const count = part.positions.length / 3, f = clamp((share * roots - start) / long, .1 + .4 * i, .5 + .4 * i);
      for (const [key, size] of Object.entries(sizes)) if (part[key]) for (let k = 0; k < size; k++) {
        const from = part[key][size * a + k], to = part[key][size * b + k];
        part[key].push(key === 'source' || key === 'bind' && !k ? from : lerp(from, to, f));
      }
      return count;
    }));
    return rings.get(b);
  };
  part.source = [...part.source];
  for (let i = 0; i < triangles.length; i += 3) {
    const abc = triangles.slice(i, i + 3), points = abc.filter(v => bind[2 * v] >= 0 && bind[2 * v + 1] === 0);
    if (points.length !== 1) {
      made.push(...abc);
      continue;
    }
    const k = abc.indexOf(points[0]), [a, b, c] = [0, 1, 2].map(j => abc[(k + j) % 3]), [b1, b2] = between(a, b), [c1, c2] = between(a, c);
    made.push(a, b1, c1, b1, b2, c2, b1, c2, c1, b2, b, c, b2, c, c2);
  }
  part.triangles = made;
}

/**
 * Works out the colours of the parts of one level of a style and leaves them in
 * `part.dyed`, with the share that is dyed and not of the `natural` colour in
 * `part.covered`. `height` is the hairline by angle. Hair that stands off the head
 * has the `structure` coily and is as long as the mass is deep.
 */
export function* dyeHair(layers, { crown, lengths, parts, fit, natural, height, structure, mirrored }) {
  const { centre, radii } = fit, size = (radii.x + radii.y + radii.z) / 3, paint = layers.map(given => layer(natural, given));
  const p = new Vector3(), d = new Vector3(), at = (positions, i, out = d) => out.fromArray(positions, 3 * i).sub(centre).divide(radii);
  const line = crown.parting?.map(q => q.clone().sub(centre).divide(radii).normalize()), nearest = (d, points = line) => points.reduce((best, q) => q.dot(d) > best.dot(d) ? q : best);
  const field = crown.ties && gathered(crown.ties, height, crown.flow, line && (d => d.x > nearest(d).x), line);
  const spans = new Map([crown, lengths].map(hair => [hair, hair.guides.map(({ points, count }) => points.reduce((sum, q, i) => sum + (i && q.distanceTo(points[i - 1]) / count), 0))]));
  // How long the hair is that hangs free, or that is wound up in a knot.
  const free = [crown, lengths].reduce((most, hair) => hair.marks.reduce((most, { guide, tie }) => guide >= 0 && (tie || !field) ? max(most, spans.get(hair)[guide]) : most, most), 0);
  // Long curls fall to both sides without a parting, so their roots show along the middle.
  const front = asin(height(0)), seam = line ?? (free && !field && structure === 'curly' ? Array.from({ length: 16 }, (_, k) => {
    const up = lerp(front, 1.9, k / 15);
    return new Vector3(0, sin(up), cos(up));
  }) : null);
  const sideOf = (root, bearing) => {
    if (crown.ties?.length === 2) return field(root).tie.x > 0 ? 'left' : 'right';
    if (field || free || !line) return sin(bearing) > 0 ? 'left' : 'right';
    const near = line.reduce((best, q) => abs(q.z - root.z) < abs(best.z - root.z) ? q : best);
    return root.x > near.x ? 'left' : 'right';
  };
  // Parted hair falls to the side. The first lock beside the face counts as 45 degrees.
  const first = field || !free || !line ? PI / 4 : lengths.marks.reduce((least, { guide, ahead }) => guide < 0 ? least : min(least, abs(atan2(ahead.x - centre.x, ahead.z - centre.z))), 1.2);
  const hanging = turn => sign(turn) * (abs(turn) < first ? abs(turn) * PI / 4 / first : PI - (PI - abs(turn)) * .75 * PI / (PI - first));
  // How low hair starts, for the layer under the rest: never in front. Loose locks also
  // count by how many start lower, because most locks of a full head start high. Of hair
  // that is tied up the nape and the hair behind the ears lie under, and where only the
  // top is tied all that hangs loose.
  const loose = lengths.marks.filter(({ guide, tie }) => guide >= 0 && !tie), half = !!field && loose.length > 0;
  const starts = loose.map(({ from }) => (from.y - centre.y) / from.clone().sub(centre).divide(radii).length() / radii.y).sort((a, b) => a - b);
  const lowOf = ({ y }, bearing, tied) => {
    const off = abs(bearing);
    if (half) return tied ? 2 : -2;
    if (field) return y + .35 + 2 * (1 - smoothstep(off, 1.5, 1.9));
    const rank = starts.length && starts.findLastIndex(start => start < y) / starts.length;
    return max(y, rank / .6) + 2 * (1 - smoothstep(off, .7, 1));
  };
  const rooted = (root, bearing, tied) => ({ root, bearing, hangs: hanging(bearing), low: lowOf(root, bearing, tied) });
  const strandAt = (id, root, bearing, many, seen = root) => ({ id, ...rooted(root, bearing), falls: !field && free > 0 && !!line, short: !field && !free, side: sideOf(seen, bearing), size, many, across: .5 });
  // The top of half-tied hair goes straight back, so a strand belongs to the place on the
  // hairline in front of it.
  const swept = ({ x, y, z }) => y > .5 ? asin(clamp(x / .87, -1, 1)) : atan2(x, z);
  // Short hair on the head goes the way of the lock beside it. Without one it goes `turn`.
  const courses = (half ? [crown] : !field && free && line ? [crown, lengths] : []).flatMap(({ marks }) => marks.filter(({ path, tie }) => path && !tie).map(({ path, from, ahead }) => {
    return { turn: half ? swept(from.clone().sub(centre).divide(radii).normalize()) : atan2(ahead.x - centre.x, ahead.z - centre.z), points: path };
  }));
  const courseOf = (v, turn) => {
    let x = 0, y = 0;
    for (const { turn, points } of courses) {
      const near = Math.exp(-points.reduce((least, q) => min(least, q.distanceToSquared(v)), Infinity) / 72);
      x += near * cos(turn);
      y += near * sin(turn);
    }
    return abs(x) + abs(y) > (half ? 1e-3 : 1e-9) ? atan2(y, x) : turn;
  };
  // Combed hair at `d` and vertex `i`, from where it left the hairline.
  const comesFrom = (positions, i) => {
    if (half) {
      const way = courseOf(p.fromArray(positions, 3 * i), null), root = d.clone();
      return rooted(root, way ?? atan2(root.x, root.z), way !== null);
    }
    const root = field(d).rootOf(d);
    return rooted(root, atan2(root.x, root.z));
  };
  // The hair a mark speaks for: where it grows, and how far it has come before it hangs free.
  function markedAt(hair, k, id, many) {
    const { from, ahead, tie, spread } = hair.marks[k];
    if (tie) {
      const { reach, past, turnOf, root } = field(p.copy(tie).sub(centre).divide(radii).normalize()), turn = turnOf(d.copy(from).sub(tie).divide(radii));
      const grows = turn => {
        const at = root(past(turn));
        return rooted(at, atan2(at.x, at.z), true);
      };
      const own = grows(turn), strand = { ...strandAt(id, own.root, own.bearing, many, p.copy(tie).sub(centre).divide(radii).normalize()), ...own };
      // A thick strand takes in hair from a stretch of the hairline.
      if (spread) strand.several = Array.from({ length: 9 }, (_, k) => grows(turn + spread * ((k + .5) / 9 - .5)));
      return { lead: reach(past(turn)) * size, strand };
    }
    const root = p.copy(from).sub(centre).divide(radii).normalize().clone();
    d.copy(ahead).sub(centre);
    const strand = strandAt(id, root, half && hair === crown ? swept(root) : atan2(d.x, d.z), many);
    if (loose.length && hair === crown) strand.low = 2;
    return { lead: 0, strand };
  }
  const tone = new Color(), mixed = new Color(), all = new Color(), woven = layers.findLastIndex(({ kind }) => kind === 'highlights');
  let foil = 0;
  for (const part of parts) {
    const hair = part === crown || part === crown.cards ? crown : lengths, own = spans.get(hair);
    const blend = (strand, distance, long) => {
      let left = 1;
      foil = 0;
      mixed.copy(natural);
      for (const [k, lay] of paint.entries()) {
        const taken = clamp(lay(strand, distance, max(long, distance, 1), tone), 0, 1);
        if (!taken) continue;
        mixed.lerp(tone, taken);
        left *= 1 - taken;
        foil = k === woven ? taken : foil * (1 - taken);
      }
      return 1 - left;
    };
    const mix = (strand, distance, long) => {
      const { several } = strand;
      if (!several) return blend(strand, distance, long);
      let covered = 0, woven = 0;
      all.setRGB(0, 0, 0);
      for (const place of several) {
        covered += blend({ ...strand, ...place }, distance, long) / several.length;
        woven += foil / several.length;
        all.add(mixed);
      }
      foil = woven;
      mixed.copy(all).multiplyScalar(1 / several.length);
      return covered;
    };
    // Where hair lies on the head without a guide: how far from its root a point is.
    const lying = i => {
      at(part.positions, i);
      const r = d.length();
      if (field) {
        d.divideScalar(r);
        const { tie, reach, turnOf } = field(d), turn = turnOf(d), all = reach(turn) * size;
        return [max(0, all - acos(clamp(tie.dot(d), -1, 1)) * size), all + free];
      }
      if (seam) return [d.divideScalar(r).angleTo(nearest(d, seam)) * size, free || 90];
      return null;
    };
    // Locks start beside the parting, under hair that grew at it, or run across it from
    // the other side. So near the parting all of them count from there.
    const along = (i, distance) => {
      if (field || !seam) return distance;
      const [near] = lying(i);
      return lerp(near, max(distance, min(45, near)), smoothstep(near, 15, 45));
    };
    // A coil is about twice as long as it stands.
    const standing = structure === 'coily' ? i => 2 * max(0, at(part.positions, i).length() - 1) * size : null;
    // The strand and the place along it of each vertex.
    function* placed(visit) {
      const { positions, bind, uv, source } = part;
      let id = 0;
      for (const card of cardsOf(uv)) {
        const { start, across, rows } = card, guide = bind[2 * start];
        if (!(++id % 256)) yield;
        if (guide >= 0) {
          // A loc is one strand, the same one at both levels of detail.
          const { lead, strand } = markedAt(hair, source[start], across > 3 ? source[start] : id, false);
          visit(card, strand, i => [along(i, lead + bind[2 * i + 1] * own[guide]), lead + own[guide]]);
          continue;
        }
        let root = at(positions, start, p).clone().add(at(positions, start + across - 1, d)).normalize(), turn = atan2(root.x, root.z), length = 0;
        const runs = [0];
        for (let r = 1; r < rows; r++) runs.push(length += p.fromArray(positions, 3 * (start + r * across)).distanceTo(d.fromArray(positions, 3 * (start + (r - 1) * across))));
        // Of short hair the outer half shows.
        if (!field && !free) {
          const i = start + floor(.7 * (rows - 1)) * across;
          root = at(positions, i, p).clone().add(at(positions, i + across - 1)).normalize();
          turn = atan2(root.x, root.z);
        }
        const seen = root;
        let grows;
        if (field) {
          // The locks of half-tied hair meet at the tie, so go by where the strand starts.
          const i = half ? start : start + floor(rows / 2) * across;
          at(positions, i).normalize();
          ({ root, bearing: turn } = grows = comesFrom(positions, i));
        } else if (free && line) {
          at(positions, start + (rows - 1) * across);
          turn = courseOf(p.fromArray(positions, 3 * (start + (rows - 1) * across)), atan2(d.x, d.z));
        }
        const strand = Object.assign(strandAt(id, root, turn, false, seen), grows);
        // Short hair under loose locks goes with the top as far as it comes from there.
        if (loose.length && !field) strand.low = lowOf({ y: max(root.y, at(positions, start + (rows - 1) * across).normalize().y) }, turn);
        if (field) {
          at(positions, start + floor(rows / 2) * across).normalize();
          strand.turn = field(d).lineOf(d);
        }
        // Beside the parting short cards lie every way, so they too count from it.
        visit(card, strand, field || free && seam ? lying : standing ? i => [standing(i), 90] : i => [runs[floor((i - start) / across)], max(length, free)]);
      }
    }
    if (part.uv) {
      const cuts = new Map(), cards = [], steps = 8;
      yield* placed((card, strand, place) => {
        const { start, across, rows } = card;
        cards.push(card);
        for (let r = 0; across < 4 && r < rows - 1; r++) {
          const i = start + r * across, [from, long] = place(i), [to] = place(i + across), found = [];
          const seen = Array.from({ length: steps + 1 }, (_, k) => mix(strand, lerp(from, to, k / steps), long));
          for (let k = 0; k < steps;) {
            let next = k + 1;
            const straight = end => {
              for (let m = k + 1; m < end; m++) if (abs(seen[m] - lerp(seen[k], seen[end], (m - k) / (end - k))) > .1) return false;
              return true;
            };
            while (next < steps && straight(next + 1)) next++;
            if (next < steps) found.push(next / steps);
            k = next;
          }
          if (found.length) cuts.set(i, found);
        }
      });
      if (cuts.size) addRows(part, cards, cuts, mirrored);
    }
    if (part === lengths && free && seam && !field && layers.some(({ roots }) => roots)) addRings(part, max(...layers.map(({ roots }) => roots || 0)), i => lying(i)[0]);
    const { positions, bind, source } = part, count = positions.length / 3, dyed = part.dyed = new Float32Array(3 * count), covered = part.covered = new Float32Array(count), foils = part.uv && woven >= 0 ? part.foil = new Float32Array(2 * count) : null;
    const put = (i, strand, distance, long) => {
      covered[i] = mix(strand, distance, long);
      if (foils) foils.set([foil, strand.turn === undefined ? .999 * chance(strand.id, 3) : 2 + strand.turn / tau], 2 * i);
      mixed.toArray(dyed, 3 * i);
    };
    if (part.uv) {
      yield* placed(({ start, across, rows }, strand, place) => {
        const middle = strand.turn;
        for (let i = start; i < start + across * rows; i++) {
          strand.across = across > 3 ? .3 : (i - start) % across / (across - 1);
          if (strand.turn !== undefined) {
            at(positions, i).normalize();
            const turn = field(d).lineOf(d);
            // A card across the seam goes on counting.
            strand.turn = turn - tau * Math.round((turn - middle) / tau);
            if (!half) Object.assign(strand, comesFrom(positions, i));
          }
          put(i, strand, ...place(i));
        }
      });
      continue;
    }
    // Solid hair stands for all the strands of a lock.
    const locks = new Map();
    for (let i = 0; i < count; i++) {
      if (i % 4096 === 4095) yield;
      const guide = bind[2 * i], k = source[i];
      if (guide >= 0) {
        if (!locks.has(k)) locks.set(k, markedAt(hair, k, k, true));
        const { lead, strand } = locks.get(k);
        put(i, strand, along(i, lead + bind[2 * i + 1] * own[guide]), lead + own[guide]);
        continue;
      }
      at(positions, i).normalize();
      const seen = d.clone(), from = field ? comesFrom(positions, i) : rooted(seen, courseOf(p.fromArray(positions, 3 * i), atan2(d.x, d.z)));
      const strand = Object.assign(strandAt(i, from.root, from.bearing, true, seen), from);
      // Near a tie on the crown the locks lie over each other, so a stripe on the body
      // under them would show between strands of another lock.
      if (half && hair.cards) strand.hangs = PI;
      put(i, strand, ...lying(i) ?? (standing ? [standing(i), 90] : free ? [60, free] : [32, 36]));
    }
  }
}
