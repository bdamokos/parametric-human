// Move the pelvis over two feet that stay where they are. Closed form, so a
// frame needs nothing but its own numbers. Controls as in the pose bridge:
// lengths in metres, angles in degrees, +X left, +Z forward.
import { atan2, cos, length, sin } from './exact-math.mjs';
import { tilt as lay } from './ground.mjs';

const degrees = 180 / Math.PI;
const straight = { thigh: .49, shank: .51 };

// Nobody balances with the hips right above the ankles. People at ease hang
// forward on their calves with the trunk upright: the centre of mass is 4.8 cm
// ahead of the ankles, the hips 6.2 cm (Hasegawa 2017, 136 adults on a force
// plate). The flesh of these bodies already is 2 to 3 cm ahead. The hips go the
// rest of the way, a share of the leg's length.
export const REST = .046;

// A pelvis-frame offset after `trunk` controls { lean, twist, side }.
function tilt([x, y, z], { lean = 0, twist = 0, side = 0 }) {
  const s = sin(-side / degrees), c = cos(side / degrees), x1 = x * c - y * s, y1 = x * s + y * c;
  const st = sin(twist / degrees), ct = cos(twist / degrees), x2 = x1 * ct + z * st, z2 = z * ct - x1 * st;
  const sl = sin(lean / degrees), cl = cos(lean / degrees);
  return [x2, y1 * cl - z2 * sl, y1 * sl + z2 * cl];
}

// Hip controls of a leg opened by `open` and raised by `swing` in the frame of
// a foot that is turned about the vertical and lies on a slope.
function turned(open, swing, turn, across, along, sign) {
  const sa = sin(open), ca = cos(open), sb = sin(-swing), cb = cos(swing), s = sin(turn), c = cos(turn);
  const ahead = ([x, , z]) => c * z - s * x, y = lay(across, along, [-sa * cb, ca * cb, sb]), up = ahead(y);
  return { abduct: sign * degrees * atan2(-c * y[0] - s * y[2], y[1]), raise: -degrees * atan2(up, Math.sqrt(Math.max(0, 1 - up * up))),
    twist: sign * degrees * atan2(-ahead(lay(across, along, [ca, sa, 0])), ahead(lay(across, along, [sa * sb, -ca * sb, cb]))) };
}

// `legs` comes from measureLegs, or is a bare length: then the knees stay
// straight and the pelvis level. `ease` is how far, in metres, the pelvis
// stays below the height that would lock a knee. `apart` is how far the left
// foot stands ahead of the right one. `feet` gives each foot a place of its
// own, as { left, right } with { x, y, z, turn, across, along }: metres from
// where it stands at rest, degrees turned to the left, and how the ground under
// it rises to its left and to its front. It needs measured legs.
export function solveStanding(legs, { x = 0, z = 0, pelvis = {}, ease = 0, apart = 0, feet = {} } = {}) {
  const measured = typeof legs === 'object';
  const parts = [['l', 1], ['r', -1]].map(([name, sign]) => {
    const { thigh, shank } = measured ? legs : { thigh: straight.thigh * legs, shank: straight.shank * legs };
    let dx = x, dy = 0, dz = z - sign * apart / 2, turn = 0, across = 0, along = 0;
    if (measured) {
      const foot = feet[sign > 0 ? 'left' : 'right'];
      const hip = legs.hips[name], moved = tilt(hip, pelvis);
      dx += moved[0] - hip[0];
      dy = moved[1] - hip[1];
      dz += moved[2] - hip[2];
      if (foot) {
        turn = (foot.turn ?? 0) / degrees;
        across = foot.across ?? 0;
        along = foot.along ?? 0;
        dy -= foot.y ?? 0;
        // Seen from the foot, so that the knee bends the way it points.
        const ahead = dz - (foot.z ?? 0), aside = dx - (foot.x ?? 0), s = sin(turn), c = cos(turn);
        dx = aside * c - ahead * s;
        dz = aside * s + ahead * c;
      }
    }
    const reach = thigh + shank, off = dx * dx + dz * dz;
    // Written so that nothing is lost for tiny offsets.
    return { name, sign, thigh, shank, reach, dx, dz, dy, turn, across, along, top: -off / (reach + Math.sqrt(reach * reach - off)) - dy };
  });
  const [a, b] = parts, gap = a.top - b.top;
  const y = measured ? (a.top + b.top - Math.sqrt(gap * gap + 4 * ease * ease)) / 2 : a.top;
  const joints = {};
  for (const part of parts) Object.assign(joints, bendLeg(part, part.reach + y + part.dy, measured));
  return { y, joints };
}

// Bend a leg between its hip and its foot. The hip is `down` above the ankle
// and dx and dz from it, as the foot sees it.
export function bendLeg({ name, sign, thigh, shank, dx: aside, dz: ahead, turn = 0, across = 0, along = 0 }, down, measured = true) {
  // From the ankle to its hip, on the slope of the foot.
  const [dx, up, dz] = across || along ? lay(-across, -along, [aside, down, ahead]) : [aside, down, ahead];
  const reach = thigh + shank, plane = length(dx, up), span = dx * dx + dz * dz + up * up;
  const half = Math.sqrt(Math.max(0, measured ? (reach * reach - span) / (4 * thigh * shank) : 0));
  const bend = 2 * atan2(half, Math.sqrt(1 - half * half));
  const swing = atan2(-dz, plane) + atan2(shank * sin(bend), thigh + shank * cos(bend));
  const open = atan2(-dx, up) * degrees * sign;
  return {
    ['hip_' + name]: turn || across || along ? turned(open / degrees * sign, swing, turn, across, along, sign) : { abduct: open, raise: swing * degrees },
    ['knee_' + name]: { flex: bend * degrees },
    ['ankle_' + name]: { flex: (swing - bend) * degrees, invert: open },
  };
}

const clamp = (x, low, high) => Math.min(high, Math.max(low, x));

// How far the hips go to stand over one foot, in metres: x and z.
export function strideOf({ legs, feet: { left, right } }) {
  return { x: .34 * (legs.hips.l[0] - legs.hips.r[0] + left.x - right.x), z: .34 * (left.z - right.z) };
}

// Whoever stands about rests on one leg: most of the weight is there, whichever
// side it is on.
export const settled = load => load * (1.5 - .5 * load * load);

// The same controls, each from several poses with these weights.
export function blend(list, w) {
  return Object.fromEntries(Object.keys(list[0]).map(key => [key, typeof list[0][key] === 'number' ? list.reduce((sum, a, j) => sum + w[j] * a[key], 0) : blend(list.map(a => a[key]), w)]));
}

// A smooth curve through evenly spaced poses, from 0 to 1.
function through(keys, u) {
  const last = keys.length - 1, x = clamp(u, 0, 1) * last, i = Math.min(last - 1, Math.floor(x)), f = x - i;
  return blend([i - 1, i, i + 1, i + 2].map(j => keys[clamp(j, 0, last)]),
    [f * (f * (2 - f) - 1) / 2, (f * f * (3 * f - 5) + 2) / 2, f * (f * (4 - 3 * f) + 1) / 2, f * f * (f - 1) / 2]);
}

// The arms on their way, from 0, hanging, to 1. `left` goes from 0 to 1 on the
// way back, whatever `u` was before. `load` is the weight from the right leg
// (-1) to the left one. `bent` is how much of what the use asks of the rest of
// the body is there. `leaves` is how much somebody else may have of each arm:
// nothing before it has come `clear` of what it is about.
export function sampleHandUse({ use, sides, keys, back, shifts, body, pockets, clear: [from, to] = [0, 0] }, u, load = 0, left = 0) {
  const off = clamp((1 - u * (1 - left) - from) / (to - from || 1), 0, 1), leaves = Object.fromEntries(sides.map(side => [side, to ? off * off * (3 - 2 * off) : 1]));
  if (pockets) {
    // First the arm bends until the hand is over the mouth, then the hand goes
    // in and slows down on the way.
    const x = clamp(u * (1 - left), 0, 1), y = clamp(2 * x - 1, 0, 1), depth = x < .5 ? .4 * x : .2 + .8 * y * (1 + y * (1 - y));
    return { use, leaves, joints: {}, fingers: {}, bent: 0, armShare: {}, pockets: Object.fromEntries(Object.entries(pockets).map(([side, how]) => [side, { ...how, depth }])) };
  }
  const step = (a, b) => { const x = clamp((u * (1 - left) - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
  let at = through(keys, u);
  if (left) at = blend([through(back, left), at, keys.at(-1)], [1, 1 - left, left - 1]);
  const { joints, fingers, bent } = at;
  // Each arm leaves how it hangs as it moves. Of two, the first starts later.
  const shares = Object.fromEntries(sides.map((side, i) => [side, sides.length > 1 && !i ? step(.2, .7) : step(0, .45)])), out = blend([joints, through(shifts, .5 + .5 * load)], [1, step(.5, 1)]);
  // A shoulder has no share of its own. It starts from where the arm hangs.
  const hung = (left ? back.at(-1) : keys[0]).joints;
  for (const side of sides) {
    const name = 'clavicle_' + side[0];
    out[name] = blend([out[name], hung[name]], [1, shares[side] - 1]);
  }
  return { use, joints: out, fingers, body, bent, armShare: shares, leaves };
}

// Add to a pose what a use of the hands asks of the rest of the body.
export function joinBody(joints, body, share) {
  const out = { ...joints };
  for (const name in body) {
    out[name] = { ...out[name] };
    for (const key in body[name]) out[name][key] = (out[name][key] ?? 0) + share * body[name][key];
  }
  return out;
}

// How far on the way there somebody is, from 0 to 1. The last fifth of a second
// brings the arms to rest, also where they push each other aside to the end.
function arriving(since, seconds) {
  const last = Math.min(.2, seconds / 2), u = clamp(since, 0, seconds), over = Math.max(0, u - seconds + last);
  return (u - over * over / (2 * last)) / (seconds - last / 2);
}

// What the hands do at this moment. The figure goes from one way to the next,
// lets the arms hang in between and stays for about half a minute. `way` holds
// one of them. `free` from 1 to 0 lets go. `stir` from 0 to 1 moves the hands a
// little from where they rest.
export function sampleWays({ ways, first, every }, t, { way, load, free = 1, stir = 0 } = {}) {
  const n = ways.length, up = use => free * (1 - use.stir * stir), at = k => ways[((way ?? first + k) % n + n) % n];
  if (way != null) return at(0) && sampleHandUse(at(0), up(at(0)), load);
  const k = Math.floor(t / every + .5), since = t - (k - .5) * every, before = at(k - 1), now = at(k);
  if (n < 2) return null;
  if (before && since < before.leaves) return sampleHandUse(before, up(before), load, since / before.leaves);
  return now && sampleHandUse(now, up(now) * arriving(since - (before?.leaves ?? 0) - now.lead, now.seconds), load);
}

const soft = x => { const u = clamp(x, 0, 1); return u * u * u * (10 + u * (6 * u - 15)); };
const pulse = (t, from, top, to) => soft((t - from) / (top - from)) * (1 - soft((t - top) / (to - top)));

// Only the free foot moves. Transfer weight before lift-off, keep the
// planted sole still, and keep the new stance until the next such step.
// Work from the time alone, including when seeking into a long stand.
export function stepAtRest({ change, feet }, t) {
  const { side, at, period, duration, lift, x, z } = change;
  const n = Math.max(0, Math.floor((t - at) / period + .5)), since = t - at - n * period;
  const over = soft((since + 1.15) / 1.1) - soft((since - duration - .1) / 1.4);
  const u = since / duration, along = n % 2 ? 1 - soft(u) : soft(u);
  const foot = feet[side], y = lift * pulse(u, 0, .45, 1);
  return { feet: { ...feet, [side]: { ...foot, x: foot.x + along * x, z: foot.z + along * z, y } },
    over, support: side === 'left' ? -1 : 1 };
}

// What the rest of the body does about it, `t` seconds after somebody begins to
// do something with the hands: the trunk gives before the arms start, the chest
// fills as they rise, the shoulders close round what the hands have found, and
// a breath out lets them sink. The look goes elsewhere, twice, the eyes ahead of the
// head. Some of the weight goes over to the other leg, just before the arms set
// out. All of it ends with the use. Then the arms swing on past where they hang
// and come back. Degrees, `shift` from 0 to 1.
function about({ use, lead, seconds, leaves, look, rest = 0 }, t, stays) {
  const there = lead + seconds, much = use === 'crossed' ? 1 : .58, gone = 1 - soft((t - stays) / 1.1), next = Math.min(there + 2.6 + 2 * rest, .55 * stays), last = Math.min(next + 5 + 4 * rest, stays - 1);
  const [first, second] = look, turned = t => { const one = soft((t - .1) / .7) - soft((t - next) / .8), two = soft((t - next) / .8) - soft((t - last) / 1); return [0, 1].map(k => first[k] * one + second[k] * two); };
  const [yaw, pitch] = turned(t), ahead = turned(t + .16);
  const swing = late => { const u = t - stays - leaves + .4 - late; return u > 0 ? much * soft(u / .45) * Math.exp(-u / .5) * Math.sin(2 * Math.PI * u / 1.2) : 0; };
  return { lean: much * (3.4 * pulse(t, 0, lead + .25, there) + 2.2 * pulse(t, there - .3, there + .15, there + .9) + .95 * pulse(t, there, next, last)),
    lift: much * (4.5 * pulse(t, .1, there - .35, there + .1) - gone * (2.6 * pulse(t, there - .2, there + .75, there + 3.4) + 1.2 * soft((t - there) / 1.5))),
    protract: much * 4 * pulse(t, there - .35, there + .12, there + 1),
    yaw, pitch: pitch + 4.5 * much * pulse(t, .05, lead + .45, there + .85), eyes: { yaw: 1.2 * (ahead[0] - yaw), pitch: 1.2 * (ahead[1] - pitch) },
    shift: soft(t / 1.1) - soft((t - stays + .15) / 1.3), swing: [swing(0), swing(.07)] };
}

// Whoever begins to do something with the hands does not change legs in the
// middle of it. For each use near this moment, when it begins (`since`) and how far
// the weight keeps to where it was then, from 0 to 1.
export function sampleKept({ ways, first, every }, t, way) {
  const n = ways?.length ?? 0, k = Math.floor(t / every + .5);
  if (n < 2 || way != null) return [];
  return [k - 1, k, k + 1].filter(k => ways[((first + k) % n + n) % n]).map(k => {
    const since = (k - .5) * every;
    return { since, share: soft((t - since + 1.5) / 1.5) * (1 - soft((t - since - 4.5) / 2.6)) };
  }).filter(({ share }) => share > 0);
}

// The same from the clock of sampleWays, with the moment `since` which.
export function sampleAbout({ ways, first, every }, t, way) {
  const n = ways?.length ?? 0;
  if (n < 2 || way != null) return null;
  const k = Math.floor(t / every + .5), at = k => ways[((first + k) % n + n) % n], from = k => (k - .5) * every;
  const parts = [k - 1, k].filter(at).map(k => ({ ...about(at(k), t - from(k), every), since: from(k), sides: at(k).sides }));
  if (!parts.length) return null;
  const sum = key => parts.reduce((total, part) => total + part[key], 0);
  return { lean: sum('lean'), lift: sum('lift'), protract: sum('protract'), yaw: sum('yaw'), pitch: sum('pitch'), eyes: { yaw: parts.reduce((x, part) => x + part.eyes.yaw, 0), pitch: parts.reduce((x, part) => x + part.eyes.pitch, 0) }, shifts: parts.filter(part => part.shift > 0),
    swing: Object.fromEntries(['left', 'right'].map(side => [side, parts.reduce((total, { sides, swing }) => total + (swing[sides.indexOf(side)] ?? 0), 0)])) };
}

// Whoever stands in a way of their own changes legs less often.
export const restlessnessOf = standing => standing ? 1.2 : 1.8;
