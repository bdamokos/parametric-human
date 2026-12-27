// The shape of the feet as one identity target: a foot that stands on heel, ball,
// outer edge and toe pads, and the traits on top of it. Every rule is a smooth
// field in the millimetres of ./anatomy.mjs, so all levels of the mesh agree.
import { plain, turnedNormals } from '../geometry.mjs';
import { addShape, pointsNow, skinMeshes } from '../shared/body-shape.mjs';
import { legSkin, readFoot, smooth, soleAt, toeSides } from './anatomy.mjs';

const { abs, max, min, exp, sin, cos, hypot, atan2, PI } = Math;
const bell = x => exp(-.5 * x * x), lerp = (a, b, t) => a + t * (b - a);

// Height of the back of the foot over the floor at half its length, standing
// (McPoil et al. 2009), and what one step of the arch adds: two standard deviations.
const INSTEP = { female: 62, male: 69 }, STEP = 9;
// The free height under the inner edge: flat, normal and high.
const ARCH = [-1.2, 13.5, 25];
// How far each toe ends behind the longest one, for the three patterns.
const ENDS = { egyptian: [0, 8, 17, 27, 39], greek: [5, 0, 5, 15, 32], roman: [0, 0, 0, 7, 24] };
// Skin pressed this far into the floor spreads out flat on it.
const PRESS = 1.1, SOFT = 1.5;
// Room between neighbours at the pads of a foot that carries weight, from the big toe out.
const ROOM = [2.6, .8, .7, .2], FLESH = 1.2;
// The skin of each web reaches this much further along its toes, about half of the
// lesser ones, and the shafts beside it fill up until this much room is left.
const WEB = [6, 7.5, 9.5, 10.5], SLIT = .7, FILL = [4, 4, 4, 7];
const LEAN = 25 * PI / 180, ROLL = 10 * PI / 180, TUCK = -10 * PI / 180, BONE = 9;

// Smallest gap between two toes, from their slices as ellipses across their axes.
function gapBetween(a, b) {
  let least = Infinity;
  for (const p of a) for (const q of b) {
    if (abs(p.z - q.z) > 3) continue;
    const x = q.x - p.x, y = q.y - p.y, d = hypot(x, y), r = ({ wide, high }) => d ? 1 / hypot(x / d / wide, y / d / high) : 0;
    least = min(least, d - r(p) - r(q));
  }
  return least;
}

// The rings of the ankle and lower shin as convex outlines, for the hollows that swelling fills.
function outlines({ places }, top) {
  const rings = [], dirs = Array.from({ length: 36 }, (_, k) => [cos(k * PI / 18), sin(k * PI / 18)]);
  for (let y = 24; y <= top + 12; y += 6) {
    const ring = places.filter(p => abs(p[1] - y) < 9), xs = ring.map(p => p[0]), zs = ring.map(p => p[2]);
    rings.push(ring.length < 3 ? null : { x: (min(...xs) + max(...xs)) / 2, z: min(...zs) + min(45, (max(...zs) - min(...zs)) / 2), out: dirs.map(([c, s]) => max(...ring.map(p => c * p[0] + s * p[2]))) });
  }
  // The skin of the shin has long triangles: a height without points lies between the rings below and above it.
  const known = rings.flatMap((ring, k) => ring ? [k] : []);
  rings.forEach((ring, k) => {
    if (ring) return;
    const below = known.findLast(i => i < k) ?? known[0], above = known.find(i => i > k) ?? below, a = rings[below], b = rings[above], t = above > below ? (k - below) / (above - below) : 0;
    rings[k] = { x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t), out: a.out.map((v, d) => lerp(v, b.out[d], t)) };
  });
  return (x, y, z) => {
    const at = max(0, min(rings.length - 1.001, (y - 24) / 6)), k = Math.floor(at), t = at - k, a = rings[k], b = rings[k + 1];
    let gap = Infinity;
    dirs.forEach(([c, s], d) => { gap = min(gap, lerp(a.out[d], b.out[d], t) - c * x - s * z); });
    return { gap: max(0, gap), x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t) };
  };
}

// What a toe lacks to be a soft, even rod: how much wider it gets between its
// knuckles and at its pad, and how far its back comes up or down to a straight line.
function fleshOf({ pieces, joint, along, reach }, k, pressed) {
  const list = pieces.map(({ x, y, z, wide, high }) => ({ s: (x - joint[0]) * along[0] + (z - joint[2]) * along[1], middle: (x - joint[0]) * along[1] - (z - joint[2]) * along[0], wide, top: y + high, half: high }));
  const widest = max(...list.map(({ wide }) => wide)), nail = reach - (k ? 11 : 18), read = (s, key) => {
    let sum = 0, all = 0;
    for (const one of list) { const w = bell((s - one.s) / 3) + 1e-9; sum += w * one[key]; all += w; }
    return sum / all;
  };
  const first = list[0].s, a = read(first, 'top'), b = read(nail, 'top');
  return s => {
    const wide = read(s, 'wide'), on = smooth(k ? 2 : 8, k ? 14 : 24, s), end = 1 - smooth(reach - 5, reach + 1, s);
    const full = (k ? .85 : .55) * (1 - .6 * pressed) * max(0, widest - wide) * end + (1 - pressed) * FLESH * smooth(reach - 24, reach - 11, s) * (1 - .4 * smooth(reach - 5, reach, s));
    const line = lerp(a, b, max(0, min(1, (s - first) / (nail - first)))), off = line - read(s, 'top');
    return { middle: read(s, 'middle'), wider: on * full / wide, level: on * (1 - smooth(nail - 4, nail + 1, s)) * max(-3.4, min(2.4, .5 * off)), wide, half: read(s, 'half') };
  };
}

// The whole rule of one foot: `(place, sides) => [dx, dy, dz]`.
function ruleOf(skin, ankle, traits, family) {
  const foot = readFoot(skin), { toes, webs, heel, length, edge, top } = foot, { arch, bunion, swelling, pattern } = traits, { places } = skin;
  const at = t => heel + t * length, high = max(0, arch), flat = max(0, -arch), shin = 1.85 * ankle[1];

  // How far the sole moves at points that carry the weight or span the arch.
  // Between them the way is a mean weighted by distance.
  const holds = [], lowest = pick => places.filter(pick).reduce((a, b) => b[1] < a[1] ? b : a);
  const hold = (p, to) => holds.push({ x: p[0], z: p[2], way: to - p[1] });
  hold(lowest(p => p[2] < at(.18)), -PRESS);
  const inner = z => edge(false, (z - heel) / length), outer = z => edge(true, (z - heel) / length);
  const ball = lowest(p => abs(p[2] - toes[0].joint[2]) < 14 && p[0] < inner(p[2]) + 26);
  hold(ball, -PRESS);
  hold(lowest(p => abs(p[2] - toes[2].joint[2]) < 10 && abs(p[0] - toes[2].joint[0]) < 9), -.6);
  hold(lowest(p => abs(p[2] - toes[4].joint[2]) < 12 && p[0] > toes[4].joint[0] - 9), -PRESS);
  for (const t of [.27, .38, .49]) hold(lowest(p => abs(p[2] - at(t)) < .05 * length && p[0] > lerp(inner(at(t)), outer(at(t)), .6)), lerp(-PRESS, 3 * (t > .3 ? 1 : .4), high));
  for (const [t, share] of [[.27, .62], [.4, 1], [.54, .8]]) {
    const x = inner(at(t)) + 12, free = arch < 0 ? lerp(ARCH[1], ARCH[0], flat) : lerp(ARCH[1], ARCH[2], high);
    hold([x, soleAt(skin, x, at(t)) ?? 0, at(t)], free > 0 ? free * share : free);
  }
  const sole = (x, z) => {
    let sum = 0, all = 0;
    for (const h of holds) {
      const w = 1 / (((x - h.x) / 14) ** 2 + ((z - h.z) / 20) ** 2 + .02) ** 2;
      sum += w * h.way;
      all += w;
    }
    return sum / all;
  };
  // The back of the foot sinks or rises with the arch, most at half its length.
  const instep = STEP * arch - max(0, min(5, top(.5) - INSTEP[family])), hump = z => smooth(at(.78), at(.52), z) * smooth(at(.12), at(.4), z);
  const crest = z => { const t = max(.05, min(.95, (z - heel) / length)); return min(80, crests[Math.floor(t * 20)] + (t * 20 % 1) * (crests[min(20, Math.floor(t * 20) + 1)] - crests[Math.floor(t * 20)])); };
  const rims = Array.from({ length: 21 }, (_, k) => [false, true].map(outer => edge(outer, max(.04, min(.96, k / 20))))), rim = z => {
    const t = 20 * max(0, min(.9999, (z - heel) / length)), k = Math.floor(t);
    return [0, 1].map(j => lerp(rims[k][j], rims[k + 1][j], t - k));
  };
  const crests = Array.from({ length: 21 }, (_, k) => top(min(.98, max(.02, k / 20))));

  // Toes: how much longer, which way they lean, how far they come down.
  const ends = toes.map(toe => toe.tip[2]), longest = ends[0] + (pattern ? ENDS[pattern][0] : 0);
  const bent = toes.map((toe, k) => ({ ...toe, grow: (pattern ? longest - ENDS[pattern][k] - ends[k] : 0) - (k ? 2.5 : 1) * high, lean: k ? 0 : LEAN * bunion, roll: [ROLL * bunion, 0, 0, 0, TUCK][k], lift: k === 1 ? 5 * bunion : 0, curl: [0, 0, 0, 3, 11][k] * (1 - bunion) * PI / 180, dip: [0, 16, 17, 15, 10][k] * PI / 180, shift: [0, 1, 2.2, 3.7, 5][k] * bunion, down: 0, form: fleshOf(toe, k, bunion) }));
  // The head of the first metatarsal stands out, its foot stays.
  const splay = z => smooth(at(.42), toes[0].joint[2], z) * -5.5 * bunion;
  const nail = k => k ? 13 : 21;
  const turn = (toe, k, x, y, z) => {
    // Flesh between the knuckles and on the pads, more to the sides than up.
    const { joint: [jx, jy, jz], along: [ax, az], reach } = toe;
    let s = (x - jx) * ax + (z - jz) * az, side = (x - jx) * az - (z - jz) * ax, up = y;
    const s0 = s, front = smooth(4, reach - nail(k), s);
    const { middle, wider, level, wide, half } = toe.form(s), below = 1 - .65 * smooth(jy, jy + half, up), off = side - middle, face = abs(off) / wide, gap = off > 0 ? k : k - 1, web = toe.bare ? undefined : toe.sides[gap];
    side = middle + off + max(-wide, min(wide, off)) * wider * below;
    if (web) {
      // The web comes forward at the sides that face each other, and the back of the foot runs out over it.
      const on = smooth(.2, .85, face), ahead = min(max(0, WEB[gap] * (gap ? 1 : 1 - .6 * bunion) - max(0, toe.grow * smooth(4, reach - nail(k), web.at))), .5 * (reach - web.at - 2));
      s += ahead * (.35 + .65 * smooth(0, .95, face)) * smooth(web.at - 24, web.at, s0) * (1 - smooth(web.at, reach - 2, s0));
      if (web.fill) side += Math.sign(off) * on * web.fill(s0);
    }
    up += level * smooth(jy - 2, jy + .8 * half, up);
    s += toe.grow * front;
    const thick = swelling * smooth(8, 26, s);
    side *= 1 + .03 * thick;
    up += .1 * thick * max(0, y - 6);
    // A soft knuckle at the middle joint, where a base has straight toes.
    if (family === 'female' && k && k < 4) up += 2.5 * bell((s - .62 * reach) / 6.5) * smooth(jy - half, jy + half, up) + .6 * bell((s - .6 * reach) / 9);
    // The third toe of the bases ends in a point; swelling rounds it by itself.
    if (k === 2) side = middle + (side - middle) * (1 + .1 * (1 - swelling) * smooth(reach - 10, reach - 3, s0)), s -= 1.1 * smooth(reach - 5, reach, s0);
    // A high arch pulls the toes up at their middle joint.
    up += (k ? 5 : 1.5) * high * bell((s - .58 * reach) / 9);
    // The small toes rise to their middle joint and bend down from there, so they stand on their pads.
    if (toe.dip) {
      const from = .5 * reach, t = max(0, min(1, (s0 - from) / (.3 * reach))), past = max(0, s0 - from), angle = toe.dip * t * t * (3 - 2 * t);
      up += .11 * toe.dip / .28 * min(max(0, s0), from) - past * sin(angle);
      s -= past * (1 - cos(angle));
    }
    if (toe.roll) {
      const roll = toe.roll * smooth(-4, 26, s0), c = cos(roll), d = sin(roll), h = up - jy;
      [side, up] = [side * c - h * d, jy + h * c + side * d];
    }
    const turned = toe.lean * (k ? smooth(-15, 17, s) : smooth(-18, 30, s)), c = cos(turned), d = sin(turned), shift = k ? toe.shift * smooth(-22, 10, s0) : splay(z);
    [s, side] = [s * c - side * d, side * c + s * d];
    if (toe.curl) {
      const more = -toe.curl * smooth(.42 * reach, .66 * reach, s0), e = cos(more), f = sin(more), knee = .52 * (reach + toe.grow), a = s - knee * c, b = side - knee * d;
      [s, side] = [knee * c + a * e - b * f, knee * d + b * e + a * f];
    }
    return [jx + s * ax + side * az + shift, up + toe.down * smooth(2, 26, s) + toe.lift * smooth(6, 30, s), jz + s * az - side * ax];
  };

  // Which toe skin belongs to: hard in front of the webs, shared behind them.
  const shares = ([x, , z], sides) => {
    const over = webs.map((web, k) => {
      const a = toes[k], b = toes[k + 1], mid = z > web[2] ? web[0] : (a.joint[0] + a.slope0 * (z - a.joint[2]) + b.joint[0] + b.slope0 * (z - b.joint[2])) / 2;
      const soft = smooth(k ? -9 : -9 - 4 * bunion, k ? 9 : 9 + 4 * bunion, x - lerp(mid, web[0], smooth(web[2] - 14, web[2], z)));
      return sides[k] < 0 ? soft : lerp(soft, sides[k], smooth(web[2], web[2] + (k < 3 ? 7 : 5), z));
    });
    let left = 1;
    return [...over.map(t => { const w = left * (1 - t); left *= t; return w; }), left];
  };
  for (const toe of toes) toe.slope0 = toe.along[0] / toe.along[1];
  // Where the webs lie along each toe.
  bent.forEach((toe, k) => {
    toe.bare = true;
    toe.sides = webs.map((web, gap) => gap === k || gap === k - 1 ? { at: (web[0] - toe.joint[0]) * toe.along[0] + (web[2] - toe.joint[2]) * toe.along[1] } : undefined);
  });

  // How far the bone of a bunion comes out on top of the turn of the toe.
  let bump = 0;
  const swell = swelling ? outlines(skin, ankle[1] + 170) : null;
  const move = (p, sides) => {
    let [x, y, z] = p;
    if (y > shin + 110) return [0, 0, 0];
    if (swell) {
      const ring = swell(x, y, z), dx = x - ring.x, dz = z - ring.z, d = hypot(dx, dz) || 1, fade = swelling * smooth(14, 52, y) * (1 - smooth(ankle[1] + 45, ankle[1] + 135, y));
      const fold = 3 * bell((y - ankle[1] - 24) / 7) * smooth(.2, .8, dz / d), more = fade * (4.7 + .8 * min(11, ring.gap) - fold);
      x += more * dx / d;
      z += more * dz / d;
      // The back of the foot puffs up between the toes and the ankle.
      const mid = (inner(p[2] > at(.75) ? at(.75) : max(at(.2), p[2])) + outer(p[2] > at(.75) ? at(.75) : max(at(.2), p[2]))) / 2, r = hypot(p[0] - mid, p[1] - 8) || 1;
      const puff = 6 * swelling * smooth(.15, .75, (p[1] - 8) / r) * smooth(at(.3), at(.45), p[2]) * (1 - smooth(at(.68), at(.86), p[2])) * (1 - smooth(50, 98, p[1]));
      x += puff * .5 * (p[0] - mid) / r;
      y += puff * (p[1] - 8) / r;
    }
    const w = shares(p, sides), to = [0, 0, 0];
    let toe = 0;
    toes.forEach((_, k) => {
      if (w[k] < 1e-4) return;
      const q = turn(bent[k], k, x, y, z);
      for (let j = 0; j < 3; j++) to[j] += w[k] * q[j];
      toe += w[k] * smooth(2, 26, (z - toes[k].joint[2]) / toes[k].along[1]);
    });
    // The bump of a bunion is round bone under the inner side of the ball.
    if (bunion) to[0] -= bump * smooth(-62, -3, p[2] - toes[0].joint[2]) * (1 - smooth(0, 42, p[2] - toes[0].joint[2])) * bell((p[1] - 17) / 22) * smooth(toes[0].joint[0] + 4, toes[0].joint[0] - 7, p[0]);
    const under = sole(p[0], p[2]) * (1 - toe), over = lerp(under, instep * hump(p[2]) * (1 - smooth(72, 108, p[1])), smooth(at(.8), at(.62), p[2])), h = p[1] / crest(p[2]);
    to[1] += lerp(under, over, smooth(.12, .9, h)) * (p[2] < at(.3) ? 1 - smooth(30, 70, p[1]) * smooth(at(.3), at(.2), p[2]) : 1);
    // Under weight the heel, the ball and the outer edge lie on the floor out to their rim and spread a little.
    if (p[1] < 30) {
      const x = rim(p[2]), half = (x[1] - x[0]) / 2, aside = max(-1, min(1, (p[0] - x[0] - half) / half)), back = max(0, min(1, (at(.13) - p[2]) / (.13 * length)));
      const ends = 1 - smooth(at(.56), at(.66), p[2]), span = smooth(at(.2), at(.3), p[2]) * ends;
      // On the inner side the arch begins at the heel itself.
      const inside = smooth(at(.12), at(.25), p[2]) * ends * (1 - smooth(-.25, .25, aside)), rest = (1 - toe) * (1 - inside) * (1 - high * span);
      const spread = 2.2 * rest * bell((p[1] - 7) / 7);
      to[1] -= 9 * (1 - .5 * back) * rest * (1 - smooth(6, 30, p[1]));
      to[0] += spread * aside ** 3;
      to[2] -= spread * back;
    }
    // Low and further back outside, higher and flatter inside; swelling hides both.
    const bone = (y, z, wide) => (1 - swelling) * bell((p[1] - ankle[1] - y) / wide) * bell((p[2] - ankle[2] - z) / wide);
    if (p[0] > ankle[0] + 8) to[0] += 5.6 * bone(-7, -8, 11) * smooth(ankle[0] + 8, ankle[0] + 22, p[0]);
    else if (p[0] < ankle[0] - 4) to[0] -= 3.2 * bone(4, 5, 11) * smooth(ankle[0] - 4, ankle[0] - 15, p[0]);
    if (flat) {
      const middle = bell((p[2] - at(.42)) / (.13 * length));
      to[0] -= 6.5 * flat * middle * bell((p[1] - 17) / 14) * smooth(inner(at(.42)) + 22, inner(at(.42)) + 3, p[0]);
      // The heel bone leans, its lower end to the outside.
      to[0] += 3 * flat * smooth(at(.36), at(.2), p[2]) * (1 - smooth(8, 62, p[1]));
    }
    if (to[1] < SOFT) to[1] = to[1] < -SOFT ? 0 : (to[1] + SOFT) ** 2 / (4 * SOFT);
    return [to[0] - p[0], to[1] - p[1], to[2] - p[2]];
  };

  // Toes make room for each other from the inner side to the outer, as far as they
  // did before, and then every pad comes down to the floor.
  const slices = k => toes[k].pieces.map(({ x, y, z, wide, high }) => {
    const [a, b, c, d] = [[x - wide, y], [x + wide, y], [x, y - high], [x, y + high]].map(([u, v]) => turn(bent[k], k, u, v, z)), turned = bent[k].lean - bent[k].curl * smooth(.42, .66, (z - toes[k].joint[2]) / toes[k].along[1] / toes[k].reach);
    return { x: (a[0] + b[0]) / 2, y: (c[1] + d[1]) / 2, z: (a[2] + b[2]) / 2, wide: hypot(b[0] - a[0], b[2] - a[2]) / 2 / cos(turned), high: (d[1] - c[1]) / 2 };
  });
  const gaps = webs.map((_, k) => min(.5, gapBetween(toes[k].pieces, toes[k + 1].pieces) + .5));
  for (let k = 1; k < 5; k++) {
    const before = slices(k - 1), last = min(...[before, toes[k].pieces].map(list => list.at(-1).z)) - 9, room = k > 1 ? ROOM[k - 1] : lerp(ROOM[0], 1.1, bunion);
    // Skin that lies in the new web may meet.
    const free = list => list.filter(({ z }) => z > min(webs[k - 1][2] + .8 * WEB[k - 1], last));
    const fits = () => {
      const now = slices(k), pads = list => list.filter(({ z }) => z > last);
      return gapBetween(free(before), free(now)) >= gaps[k - 1] + (k > 1 ? 0 : .7 * bunion) && gapBetween(pads(before), pads(now)) >= room;
    };
    // From well apart, inwards until they meet.
    bent[k].lean = .8;
    while (bent[k].lean > -.35 && fits()) bent[k].lean -= PI / 360;
    bent[k].lean += PI / 360;
  }
  // A toe that leans needs a little more length to end where its pattern says.
  if (pattern) bent.forEach((toe, k) => { toe.grow += longest - ENDS[pattern][k] - max(...toe.own.map(p => turn(toe, k, ...p)[2])) - (k ? 2.5 : 1) * high; });
  // The room that is left beside the shafts, half of it for each neighbour.
  bent.forEach(toe => { toe.bare = false; });
  // One line for each side of a gap, from its own web to the tip.
  const across = toeSides(skin, foot), lines = webs.map((web, gap) => [0, 1].map(outer => {
    const k = gap + outer, { joint, along } = toes[k], line = [], mine = places.filter((p, i) => across[gap][i] === outer && p[1] < 45);
    for (let z = web[2] + 2; z < toes[k].tip[2] - 1; z += 2.5) {
      const ring = mine.filter(p => abs(p[2] - z) < 3.5);
      if (!ring.length) continue;
      const far = ring.reduce((a, b) => (outer ? b[0] < a[0] : b[0] > a[0]) ? b : a), [x, , ahead] = turn(bent[k], k, ...far);
      line.push({ x, z: ahead, s: (far[0] - joint[0]) * along[0] + (far[2] - joint[2]) * along[1] });
    }
    return line.sort((a, b) => a.z - b.z);
  }));
  const beside = (list, z) => {
    if (!list.length) return null;
    const i = list.findIndex(one => one.z > z);
    return i < 0 ? null : i ? lerp(list[i - 1].x, list[i].x, (z - list[i - 1].z) / (list[i].z - list[i - 1].z)) : list[0].x;
  };
  const fills = bent.map((toe, k) => toe.sides.map((side, gap) => {
    if (!side || !lines[gap][gap === k ? 0 : 1].length) return null;
    const outer = gap === k ? 1 : 0, other = lines[gap][outer], give = gap ? 1 : 1 - bunion;
    const spots = lines[gap][1 - outer].map(({ s, x, z }) => {
      const next = beside(other, z);
      return { s, more: next === null ? 0 : give * max(0, min(FILL[gap], ((outer ? next - x : x - next) - SLIT) / 2)) };
    });
    return s => {
      let sum = 0, all = 0;
      for (const one of spots) { const w = bell((s - one.s) / 2.2) + 1e-9; sum += w * one.more; all += w; }
      return sum / all * smooth(side.at - 8, side.at + 3, s) * (1 - smooth(toe.reach - 5, toe.reach, s));
    };
  }));
  bent.forEach((toe, k) => toe.sides.forEach((side, gap) => { if (side) side.fill = fills[k][gap]; }));
  toes.forEach((toe, k) => {
    const pad = toe.own.filter(p => (p[0] - toe.joint[0]) * toe.along[0] + (p[2] - toe.joint[2]) * toe.along[1] > toe.reach - (k ? 14 : 24));
    bent[k].down = -PRESS - min(...pad.map(p => turn({ ...bent[k], lift: 0 }, k, ...p)[1]));
  });
  if (bunion) {
    const ball = places.map((p, i) => i).filter(i => places[i][1] < 40 && abs(places[i][2] - at(.7)) < .1 * length);
    const edgeOf = way => min(...ball.map(i => places[i][0] + way(places[i], across.map(side => side[i]))[0])), before = edgeOf(ruleOf(skin, ankle, { ...traits, bunion: 0 }, family).move), reached = () => before - edgeOf(move);
    for (let pass = 0; pass < 3; pass++) bump = max(0, bump + BONE * bunion - reached());
  }
  return { foot, bent, move };
}

// How the feet of a figure were shaped, by their target on its finest skin.
const shapes = new WeakMap();

export function* shapeFeet({ bones, meshes }, meta, identity, name, value, own) {
  const { finest } = skinMeshes(meshes), points = pointsNow(finest, identity), rules = {};
  let floor = Infinity;
  for (let i = 1; i < points.length; i += 3) floor = min(floor, points[i]);
  for (const side of ['l', 'r']) {
    const e = bones['foot_' + side].matrixWorld.elements, sign = Math.sign(e[12]), offsets = Object.entries(meta.jointOffsets).reduce((s, [target, by]) => s.map((v, k) => v + (identity[target] ?? 0) * (by['foot_' + side]?.[k] ?? 0)), [e[12], e[13], e[14]]);
    const skin = legSkin(points, finest.geometry.index, sign, floor);
    yield;
    rules[side] = { sign, ...ruleOf(skin, [1e3 * sign * offsets[0], 1e3 * (offsets[1] - floor), 1e3 * offsets[2]], { arch: value.arch[side], bunion: value.bunion[side], swelling: value.swelling, pattern: value.toes }, /^male/.test(meta.family) ? 'male' : 'female') };
    yield;
  }
  const movers = (mesh, points) => {
    const feet = Object.values(rules).map(({ sign, foot, move }) => {
      const skin = legSkin(points, mesh.geometry.index, sign, floor), sides = toeSides(skin, foot);
      return { sign, of: skin.of, ways: skin.places.map((p, i) => move(p, sides.map(side => side[i]))) };
    });
    return (i, x, y, z, out) => {
      for (const { sign, of, ways } of feet) if (of[i] >= 0) {
        const way = ways[of[i]];
        out[0] = sign * way[0] / 1e3;
        out[1] = way[1] / 1e3;
        out[2] = way[2] / 1e3;
      }
    };
  };
  const shaped = yield* addShape(meshes, meta, identity, name, movers, own);
  shapes.set(finest, movers);
  return shaped;
}

/** Shape the points between those of the base too, once the skin of `mesh` is divided. */
export function* refineFeet(mesh, name) {
  const movers = shapes.get(mesh), k = mesh.morphTargetDictionary?.[name];
  if (!movers) return;
  const { geometry } = mesh, { position, normal } = geometry.morphAttributes, first = geometry.userData.sourceVertexCount, out = [0, 0, 0];
  // The person before the feet had their shape.
  const before = Object.fromEntries(Object.entries(mesh.morphTargetDictionary).filter(([, at]) => at < k).map(([one, at]) => [one, mesh.morphTargetInfluences[at]]));
  const points = pointsNow(mesh, before), moved = plain(position[k]), move = movers(mesh, points);
  yield;
  for (let i = first; i < points.length / 3; i++) {
    out.fill(0);
    move(i, 0, 0, 0, out);
    moved.set(out, 3 * i);
  }
  yield;
  if (normal) normal[k].array.set(turnedNormals(mesh, points, [moved], before)[0]);
}
