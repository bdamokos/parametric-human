// Skin that has lost its pigment (Ezzedine et al. 2012, Pigment Cell Melanoma
// Res 25:E1). Spots of different age spread from a few places and grow into
// each other on the skin itself, so a patch follows the body and its border is
// scalloped. Left and right have the same kinds of places but patches of their own.
import { Vector3 } from 'three';
import { random, smooth, UNIT } from './chart.mjs';
import { cloud } from './noise.mjs';
import { face, limb, scalp } from './places.mjs';

const { abs, cos, exp, floor, hypot, log, max, min, PI, sin } = Math, FRONT = new Vector3(0, 0, 1);
const lerp = (a, b, t) => a + (b - a) * t;
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
// Where it begins on a face, on the figure's left: place on the flat map, the way it spreads and how often.
const ROOTS = { eye: [.05, .335, 1.1, .75], mouth: [.082, .592, 1.2, .8], nostril: [.05, .455, -1.2, .3], chin: [.045, .69, 1.6, .35], cheek: [.16, .5, .9, .35], brow: [.13, .25, -1.4, .3], hairline: [.1, .1, 0, .25], temple: [.25, .3, 1.4, .25], jaw: [.2, .64, 1.8, .3] };
// Skin without melanin is about as light as the lightest that has some, and still holds blood.
const BARE = .3, PALE = .17;
const EYE = [.105, .345], LIPS = [.55, .628];

/**
 * Items of paint for `skinLayers`. White round both eyes and the whole mouth
 * would look like a mask: one eye stays free, the outer corner of the other keeps
 * its colour, and so does one half of the lips.
 */
export function vitiligo(surface, strength, { seed, skin }) {
  const next = random(seed), either = () => next() < .5 ? -1 : 1, items = [];
  const add = seeds => { if (seeds.length) items.push(patch(seeds, floor(1e6 * next()), strength, skin)); };
  add(onFace(surface, strength, next, either));
  // It has numbers of its own, so that the rest of the body keeps its patches.
  items.push(...onScalp(surface, strength, random(seed ^ 0x5ca1b)).map(({ seeds, seed }) => patch(seeds, seed, strength, skin)));
  // Both hands have the same kind, one of them more of it.
  const kind = next(), more = either();
  for (const [side, way] of [['l', 1], ['r', -1]]) {
    const power = strength * (way === more ? 1 : .35 + .5 * next());
    add(onHand(surface, side, power, kind, next));
    for (const [chain, t, angle, wide, chance] of [['arm', 1, -15, 22, .7], ['arm', 1.6, 25, 14, .4], ['leg', 1, 0, 26, .7], ['leg', 1.5, 10, 18, .4], ['leg', 2.5, 0, 18, .5], ['trunk', 4.35, 45 * way, 15, .45]]) {
      const seeds = [], chief = limb(surface, chain, chain === 'trunk' ? '' : side), go = next() < chance * (.4 + strength), size = 1.2 * wide * (.3 + .9 * strength) * (.45 + .8 * next());
      if (go && chief) grow(size, 3 + 5 * next(), 2 * PI * next(), next, (x, y, r) => {
        const point = chief([t + x / 260, angle + y * 1.3]);
        return point && seeds.push({ point, r });
      });
      add(seeds);
    }
  }
  return items;
}

/** A root and what grows from it, one from the other: `put(x, y, radius)` in millimetres returns whether there was room. */
function grow(size, count, way, next, put) {
  const grown = [];
  if (put(0, 0, .45 * size)) grown.push([0, 0, .45 * size]);
  for (let i = 0, turn = way; i < count; i++) {
    const [x, y, r] = grown[floor(grown.length * next() ** 1.3)] ?? [0, 0, .3 * size], young = size * (.1 + .45 * next() ** 1.2);
    turn = way + 2.6 * (next() + next() - 1);
    const far = (r + young) * (.55 + .4 * next()), to = [x + far * cos(turn), y + far * sin(turn), young];
    if (put(...to)) grown.push(to);
  }
  // A few young spots near it.
  for (let i = 0; i < 1 + 4 * next(); i++) {
    const turn = way + 3 * (next() + next() - 1), far = size * (.9 + 1.1 * next());
    put(far * cos(turn), far * sin(turn), .5 + 2.2 * next() ** 2);
  }
}

function onFace(surface, strength, next, either) {
  const at = face(surface), eye = either(), corner = either(), seeds = [];
  const room = (s, y, r) => {
    const near = (a, b, wide, tall) => hypot((s - a) / (wide + r), (y - b) / (tall + r)) < 1;
    // A single drop on the lips would look like food.
    if (r < .025 && y + r > LIPS[0] - .01 && y - r < LIPS[1] + .01) return false;
    if (near(-eye * EYE[0], EYE[1], .05, .03) || near(eye * .152, .35, .012, .016)) return false;
    return !(s * corner - r < -.004 && y + r > LIPS[0] && y - r < LIPS[1]);
  };
  for (const [name, [s, y, way, chance]] of Object.entries(ROOTS)) for (const side of [1, -1]) {
    const go = next() < chance * (.35 + strength), size = (8 + 24 * strength) * (.35 + .9 * next() ** 1.3), count = 5 + 8 * next();
    if (!go || (name === 'eye' && side !== eye) || (name === 'mouth' && side !== corner)) continue;
    grow(size, count, way, next, (a, b, r) => {
      const place = [side * (s + a / UNIT), y + b / UNIT];
      if (!room(...place, r / UNIT)) return false;
      const point = at(place);
      return point && seeds.push({ point, r });
    });
  }
  return seeds;
}

// Up to three patches under the hair, whose hairs turn white with the skin.
function onScalp(surface, strength, next) {
  const at = scalp(surface), found = [];
  if (at) for (const chance of [.15 + .45 * strength, .35 * strength, .2 * strength]) {
    const go = next() < chance, turn = (next() < .5 ? -1 : 1) * PI * next() ** .8, up = .35 + .55 * next(), size = (9 + 15 * strength) * (.5 + .7 * next()), count = 3 + 6 * next(), way = 2 * PI * next(), seed = floor(1e6 * next()), seeds = [];
    // Over the ears it starts higher than at the nape.
    const y = max(up, .85 * abs(sin(turn))), root = new Vector3(sin(turn), 0, cos(turn)).multiplyScalar(Math.sqrt(1 - y * y)).setY(y), right = new Vector3(cos(turn), 0, -sin(turn)), above = root.clone().cross(right);
    if (go) grow(size, count, way, next, (x, y, r) => {
      const point = at(root.clone().addScaledVector(right, x / 95).addScaledVector(above, y / 95).normalize());
      return point && seeds.push({ point, r });
    });
    if (seeds.length) found.push({ seeds, seed });
  }
  return found;
}

// Scattered patches, white ends of the fingers, or most of the hand.
function onHand(surface, side, power, kind, next) {
  const back = limb(surface, 'arm', side), fingers = FINGERS.map(name => limb(surface, name, side)), seeds = [];
  if (!back) return seeds;
  const put = (point, r, tip) => point && seeds.push({ point, r, tip }), scattered = kind < .5, whole = kind > .84;
  const spread = (t, beside, size, count) => grow(size, count, 2 * PI * next(), next, (x, y, r) => put(back([t + x / 95, 0, max(-36, min(36, beside + y))]), r));
  for (let i = 0; i < (scattered ? 1 + 3 * power : whole ? 3 + 3 * power : 1.5 * next()); i++) spread(1.85 + 1.15 * next(), 56 * (next() - .5), (whole ? 24 : 17) * (.4 + .7 * power) * (.4 + .9 * next()), 4 + 6 * next());
  fingers.forEach(finger => {
    if (!finger) return;
    // Knuckles and the sides of the fingers.
    for (const joint of [0, 1, 2]) if (next() < (scattered ? .3 : .18) * (.4 + power)) grow(4 + 6 * power * next(), 1 + 3 * next(), 2 * PI * next(), next, (x, y, r) => put(finger([max(0, joint + x / 28), 50 * (next() - .5) + 7 * y]), r));
    // From the tip and the skin around the nail, on each finger as far as it has come.
    if (scattered ? next() < .15 : next() < .55 + .4 * power) {
      const come = (.25 + 1.8 * power * next() ** 1.2) * (whole ? 1.3 : 1);
      for (const angle of [0, 90, 180, 270]) for (let t = 3.05, to = 3.05 - come * (.45 + .9 * next()); t > to; t -= .2) if (next() < .9) put(finger([max(0, t), angle + 40 * (next() - .5)]), 4 + 4 * next(), true);
    }
  });
  return seeds;
}

function patch(seeds, seed, strength, { melanin, blood }) {
  const BAND = 9, FLOW = 1.5, spots = seeds.map(({ point, r }) => [point.x, point.y, point.z, .001 * (r + BAND)]), chief = seeds.reduce((a, b) => b.r > a.r ? b : a);
  const pale = min(PALE, .8 * blood), bare = min(BARE, .6 * melanin), edge = random(seed), returns = edge() < .65;
  // Colour comes back round single hairs of the older patches, in groups: often near the
  // border, seldom in the middle, and never at the tips of the fingers, which have none.
  const back = [], inside = (a, b, z) => max(...seeds.map(({ point, r }) => r - 1000 * hypot(point.x - a, point.y - b, point.z - z)));
  if (returns) for (const { point: { x, y, z }, r, tip } of seeds) {
    if (tip || r < 5 || edge() < .35) continue;
    const turn = 2 * PI * edge(), far = .001 * r * edge() ** .4, a = x + far * cos(turn), b = y + far * sin(turn), many = 3 + 9 * edge(), wide = 2.2 + 3.2 * edge();
    if (edge() > exp(-max(0, inside(a, b, z) - 3) / 5)) continue;
    for (let i = 0; i < many; i++) {
      const way = 2 * PI * edge(), away = .001 * wide * edge() ** .6, u = a + away * cos(way), v = b + away * sin(way);
      if (inside(u, v, z) > .5) back.push([u, v, z, .5 + .9 * edge() ** 2, .5 + .45 * edge()]);
    }
  }
  return {
    point: chief.point, n: FRONT, spots, white: true, large: strength > .3,
    paint(p, n, out, close, texel = 0) {
      let near = -Infinity;
      for (const i of close ?? spots.keys()) near = max(near, 1000 * (spots[i][3] - hypot(p[0] - spots[i][0], p[1] - spots[i][1], p[2] - spots[i][2])));
      if (near < -12) return;
      const mm = (size, more, wide = 0) => cloud((1000 * p[0] + wide) / size, 1000 * p[1] / size, 1000 * p[2] / size, seed + more), rough = (size, more) => .67 * mm(size, more) + .33 * mm(.45 * size, more + 1);
      const a = p[0] + .0042 * mm(15, 0) + .0009 * mm(4, 1), b = p[1] + .0042 * mm(15, 0, 135) + .0009 * mm(4, 1, 36);
      // Spots that meet flow into each other, and the border wanders by itself.
      let sum = 0;
      const test = i => { sum += exp((1000 * (spots[i][3] - hypot(a - spots[i][0], b - spots[i][1], p[2] - spots[i][2])) - BAND) / FLOW); };
      if (close) close.forEach(test); else for (let i = 0; i < spots.length; i++) test(i);
      const inner = FLOW * log(sum);
      if (!(inner > -2 - BAND)) return;
      const deep = inner + 1.7 * mm(6, 2) + .7 * min(1, .8 / texel) * mm(2.3, 3), blur = max(.35, .75 * texel);
      // The border is crisp in some places. In others half of the pigment is gone in a band
      // outside it, which frays and ends in small drops.
      let all = smooth(-blur, blur, deep);
      if (all < 1) {
        const loose = smooth(0, .45, mm(26, 4) + .15), band = loose && loose * (.4 + .12 * mm(5, 11)) * smooth(-4.6, -3.6 + texel, deep + 1.6 * mm(3.1, 10)), drops = loose && .8 * loose * smooth(.3, .3 + .5 * max(1, texel), mm(1.9, 12)) * smooth(-6.5, -3.5, deep);
        all = max(all, band, drops);
        // The skin along a crisp border is often a little darker.
        out[0] += .12 * melanin * (1 - all) * (1 - loose) * exp(-((min(0, deep) / 1.8) ** 2)) * (.6 + .8 * mm(12, 7));
      }
      if (!all) return;
      let kept = 0;
      for (const [x, y, z, r, brown] of back) {
        const far = abs(p[1] - y) < .004 ? 1000 * hypot(p[0] - x, p[1] - y, .5 * (p[2] - z)) : 9;
        if (far < 4) kept = max(kept, brown * smooth(1.35 * max(r, .6 * texel), .6 * r, far + .35 * mm(1.1, 5)));
      }
      all *= 1 - kept;
      out[0] = lerp(out[0], bare * (1 + .5 * rough(9, 9)) - melanin, all);
      out[1] = lerp(out[1], pale + .16 * rough(10, 8) + .05 * mm(1.7, 13) - blood, all);
      out[6] = max(out[6], all);
    },
  };
}
