// Two people walk hand in hand. They can differ in height by any amount: a
// child and a parent, or two adults. World metres, +Y up, seconds.
//
// The two walks share one pace and one progress along the way. The held hands
// swing between the two natural arm swings, weighted by the mass of the arms,
// and hang as low as both arms allow. The clasp itself is rigid: palm on palm,
// with the fingers of each hand closed around the other until they touch.
import { CatmullRomCurve3, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { fittedPoints } from '../shared/hand-contact.mjs';
import { DIGITS, FINGERS, anglesOf, handModel } from '../shared/hand-model.mjs';
import { evaluateLocomotionPose, measureLegLength, planFootsteps } from './footstep-pose.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { naturalSpeed, teenGait } from './walker.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const at = bone => v().setFromMatrixPosition(bone.matrixWorld);
const Y = v(0, 1, 0);

// --- The clasp ---------------------------------------------------------------

// Capsules around the bones of one hand, in the frame of its hand joint and at
// world scale. Radii come from the skin that follows each bone, as age and
// build have shaped it.
function solid(figure, side) {
  const { skeleton } = figure, model = handModel(skeleton, side), s = side[0];
  const bones = new Map(skeleton.bones.map((bone, i) => [i, bone.name])), scale = model.hand.matrixWorld.getMaxScaleOnAxis();
  const { along, normal, radial } = model.palm, size = model.bind.middle_01.p.length();
  const links = {}, spread = [], flesh = [];
  for (const digit of DIGITS) model.digits[digit].forEach(({ name, bone }, i, chain) => {
    const next = chain[i + 1]?.bindP;
    links[name + '_' + s] = { from: model.bind[name].p, to: next ?? null, bone, reach: 0, radii: [] };
  });
  const p = v(), q = v();
  for (const mesh of figure.lod[0]) {
    if (mesh.material.name !== 'Human_skin') continue;
    const { skinIndex, skinWeight } = mesh.geometry.attributes, points = fittedPoints(mesh);
    for (let i = 0; i < skinIndex.count; i++) {
      let main = 0;
      for (let j = 1; j < 4; j++) if (skinWeight.getComponent(i, j) > skinWeight.getComponent(i, main)) main = j;
      const name = bones.get(skinIndex.getComponent(i, main))?.replace('_half_', '_');
      const link = links[name];
      if (!link && name !== 'hand_' + s) continue;
      p.fromArray(points, 3 * i).applyMatrix4(mesh.bindMatrix).applyMatrix4(model.toHand);
      const far = p.dot(along);
      if (far > .35 * size && far < .8 * size && Math.abs(p.dot(radial)) < .25 * size) spread.push(p.dot(normal));
      if (!link || /metacarpal/.test(name)) {
        flesh.push({ far: far / size, out: p.dot(radial), up: p.dot(normal) });
        continue;
      }
      const line = q.copy(link.to ?? p).sub(link.from), length = line.length();
      const t = clamp(v().subVectors(p, link.from).dot(line) / length ** 2, 0, 1);
      if (link.to) link.radii.push(v().subVectors(p, link.from).addScaledVector(line, -t).length());
      else link.reach = Math.max(link.reach, length);
    }
  }
  if (!spread.length) throw new Error('This figure has no skin on its ' + side + ' hand');
  spread.sort((a, b) => a - b);
  const back = spread[0], front = spread.at(-1);
  const middle = list => list.sort((a, b) => a - b)[list.length >> 1];
  for (const digit of DIGITS) {
    let last = .008;
    for (const { name } of model.digits[digit]) {
      const link = links[name + '_' + s];
      last = link.radius = link.radii.length ? middle(link.radii) : .92 * last;
    }
  }
  // The palm is four bars from the heel to the knuckles, as thick as the flesh
  // there. The outer two reach to the edges of the hand.
  const bars = FINGERS.map(finger => {
    const knuckle = model.bind[finger + '_01'].p, line = knuckle.dot(radial);
    const ends = [.22, .8].map(share => {
      const near = flesh.filter(q => Math.abs(q.far - share) < .14), beside = near.filter(q => Math.abs(q.out - line) < .14 * size);
      const [low, high] = [Math.min, Math.max].map(pick => pick(...beside.map(q => q.up))), r = .5 * (high - low);
      const edge = finger === 'pinky' ? Math.min(...near.map(q => q.out)) + r : finger === 'index' && share > .5 ? Math.max(...near.map(q => q.out)) - r : line;
      return { r, p: along.clone().multiplyScalar(share * size).addScaledVector(radial, edge).addScaledVector(normal, .5 * (low + high)) };
    });
    return { digit: 'palm', a: ends[0].p.multiplyScalar(scale), b: ends[1].p.multiplyScalar(scale), r: .5 * (ends[0].r + ends[1].r) * scale };
  });

  const [low, high] = [Math.min, Math.max].map(pick => pick(...flesh.filter(q => Math.abs(q.far - .8) < .14).map(q => q.out))), wide = high - low;

  // Finger and palm capsules for a set of joint angles.
  function shape(values) {
    model.solve(values);
    const list = [];
    for (const digit of DIGITS) model.digits[digit].forEach((hinge, i, chain) => {
      if (/metacarpal/.test(hinge.name)) return;
      const { radius, reach } = links[hinge.name + '_' + s], next = chain[i + 1];
      const end = next ? next.p.clone() : hinge.p.clone().add(v(0, Math.max(.004, reach - radius), 0).applyQuaternion(hinge.q));
      list.push({ digit, index: i, a: hinge.p.clone().multiplyScalar(scale), b: end.multiplyScalar(scale), r: radius * scale });
    });
    list.push(...bars);
    return list;
  }
  return { model, scale, along, normal, size: size * scale, front: front * scale, back: back * scale, wide: wide * scale, shape };
}

function segments(a, b) {
  const d = v().subVectors(a.b, a.a), f = v().subVectors(b.b, b.a), r = v().subVectors(a.a, b.a);
  const dd = d.lengthSq(), ff = f.lengthSq(), df = d.dot(f), dr = d.dot(r), fr = f.dot(r), den = dd * ff - df * df;
  let s = den > 1e-14 ? clamp((df * fr - dr * ff) / den, 0, 1) : 0, t = ff ? (df * s + fr) / ff : 0;
  if (t < 0 || t > 1) {
    t = clamp(t, 0, 1);
    s = dd ? clamp((df * t - dr) / dd, 0, 1) : 0;
  }
  return r.addScaledVector(d, s).addScaledVector(f, -t).length() - a.r - b.r;
}

const press = .0012;        // how far skin gives where two hands touch
const together = angles => Object.fromEntries(Object.entries(angles).map(([digit, a]) => [digit, 'spread' in a ? { ...a, spread: .3 * a.spread } : a]));
const open = together(HANDSHAPES.open.angles), fist = together(HANDSHAPES.fist.angles);
// The thumb of the larger hand stands off its palm and comes down over the back
// of the fingers in between. The other thumb lies along the palm it rests on.
const over = [{ abduct: 44, flex: -20, roll: 0, mcp: 0, ip: 0 }, { abduct: 6, flex: 30, roll: 24, mcp: 40, ip: 50 }];
const along = [{ abduct: -28, flex: -18, roll: 0, mcp: 0, ip: 4 }, { abduct: 10, flex: 10, roll: 12, mcp: 22, ip: 26 }];

const bends = { finger: [['mcp', 'pip', 'dip'], ['pip', 'dip'], ['dip']], thumb: [['abduct', 'flex', 'roll'], ['mcp', 'ip'], ['ip']] };

// Close one hand around the other. All joints of a digit bend together until
// it touches, then the ones past the contact go on.
function close(hand, values, others, end) {
  const gap = (digit, first = 0) => {
    let least = Infinity;
    for (const link of hand.shape(values)) if (link.digit === digit && link.index >= first) {
      for (const other of others) least = Math.min(least, segments(link, other));
    }
    return least;
  };
  for (const digit of [...FINGERS, 'thumb']) {
    for (const [first, controls] of (bends[digit] ?? bends.finger).entries()) {
      const list = controls.map(c => hand.model.find[digit + '.' + c].index), from = list.map(i => values[i]);
      const set = t => list.forEach((i, k) => { values[i] = lerp(from[k], end[i], t); });
      // Only the bones past this joint move. Never press deeper than they lie now.
      const least = Math.min(-press, gap(digit, first) - .0003), free = () => gap(digit, first) >= least;
      let lo = 0, hi = 0;
      // Find the first contact on the way, not a free pose behind the other hand.
      while (hi < 1) {
        hi = Math.min(1, hi + .05);
        set(hi);
        if (!free()) break;
        lo = hi;
      }
      for (let k = 0; k < 6 && lo < hi; k++) {
        const mid = (lo + hi) / 2;
        set(mid);
        if (free()) lo = mid; else hi = mid;
      }
      set(lo);
    }
  }
}

// Hold hand B in hand A. `cross` is the angle between the two directions of the
// fingers. Returns the place of hand B in the frame of hand A and the joint
// angles of both.
export function claspHands(a, sideA, b, sideB, { cross = 70 * Math.PI / 180 } = {}) {
  const A = solid(a, sideA), B = solid(b, sideB), swap = A.size < B.size;
  const [large, small] = swap ? [B, A] : [A, B];
  // The smaller hand goes in below the thumb of the larger one. Try how far
  // below, how far it reaches across and at which angle near the one asked for,
  // and keep the firmest hold.
  const web = large.shape(anglesOf(large.model, { ...open, thumb: over[0] })).find(link => link.digit === 'thumb').b.dot(large.along);
  let best;
  for (const turn of [0, -.2, .2, -.4, .4]) for (const below of [0, .1, .2, .3, .4]) for (const across of [.3, .4, .5, .6, .7]) {
    const next = hold(large, small, cross + turn, below + (web + small.wide / 2) / large.size, across);
    next.grip -= 4 * Math.abs(turn);
    if (!best || next.grip > best.grip) best = next;
  }
  const { place, back, angles, grip } = best;
  const move = matrix => link => ({ ...link, a: link.a.clone().applyMatrix4(matrix), b: link.b.clone().applyMatrix4(matrix) });
  const seat = swap ? { place: back, back: place, angles: angles.toReversed() } : { place, back, angles };
  return { ...seat, grip, hands: [A, B], links: () => [A.shape(seat.angles[0]), B.shape(seat.angles[1]).map(move(seat.place))] };
}

// Lay the smaller hand B in the larger hand A and close both. `out` and
// `across` say how far from the wrists the palms meet, as shares of each palm.
function hold(A, B, cross, out, across) {
  const palm = (hand, share) => hand.along.clone().multiplyScalar(share * hand.size).addScaledVector(hand.normal, hand.front);
  const turnOf = (along, normal) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(v().crossVectors(along, normal), along, normal));
  // B faces A, with its fingers turned towards the side of A's thumb.
  const facing = A.normal.clone().negate();
  const fingers = A.along.clone().multiplyScalar(Math.cos(cross)).addScaledVector(A.model.palm.radial, Math.sin(cross)).normalize();
  const q = turnOf(fingers, facing).multiply(turnOf(B.along, B.normal).invert());
  const p = palm(A, out).sub(palm(B, across).applyQuaternion(q)).addScaledVector(A.normal, -press);
  const place = new Matrix4().compose(p, q, v(1, 1, 1)), back = place.clone().invert();
  const move = (list, matrix) => list.map(link => ({ ...link, a: link.a.clone().applyMatrix4(matrix), b: link.b.clone().applyMatrix4(matrix) }));
  const angles = [anglesOf(A.model, { ...open, thumb: over[0] }), anglesOf(B.model, { ...open, thumb: along[0] })];
  // First the small fingers round the edge of the large hand, then the large ones round both.
  close(B, angles[1], move(A.shape(angles[0]), back), anglesOf(B.model, { ...fist, thumb: along[1] }));
  close(A, angles[0], move(B.shape(angles[1]), place), anglesOf(A.model, { ...fist, thumb: over[1] }));
  // A finger counts by how far its tip gets round to the back of the other hand,
  // less a point for every centimetre that it stands off and for every
  // millimetre that any finger lies too deep.
  let grip = 0, deep = 0;
  for (const [hand, values, others, into, other] of [[A, angles[0], move(B.shape(angles[1]), place), back, B], [B, angles[1], move(A.shape(angles[0]), back), place, A]]) {
    const links = hand.shape(values);
    for (const link of links) if (link.digit !== 'palm') for (const next of others) deep = Math.max(deep, -segments(link, next));
    for (const digit of hand === A ? DIGITS : FINGERS) {
      const tip = links.findLast(link => link.digit === digit), height = tip.b.clone().applyMatrix4(into).dot(other.normal);
      grip += clamp((other.front - height) / (other.front - other.back), -1, 1) - 100 * clamp(Math.min(...others.map(next => segments(tip, next))), 0, .03);
    }
  }
  // The small index finger goes in under the thumb with the others.
  const index = B.shape(angles[1]).findLast(link => link.digit === 'index').b.applyMatrix4(place), thumb = A.shape(angles[0]).findLast(link => link.digit === 'thumb' && link.index === 0).b;
  grip -= 100 * Math.max(0, thumb.dot(A.along) + .012 - index.dot(A.along));
  return { place, back, angles, deep, grip: grip - 1000 * Math.max(0, deep - .002) };
}

// --- The walk ----------------------------------------------------------------

// The hold evens out the steps, so only the pace and their length go with the age.
const profileOf = figure => figure.meta?.kind !== 'child' ? {} : { profile: figure.age > 13.5 ? teenGait(figure.age).profile : 'child' };
const opposite = { left: 'right', right: 'left' };

function person(figure, side) {
  const { skeleton } = figure, bone = name => skeleton.getBoneByName(name + '_' + side[0]);
  figure.root.updateMatrixWorld(true);
  const shoulder = bone('upperarm'), elbow = bone('lowerarm'), hand = bone('hand');
  const upper = at(shoulder).distanceTo(at(elbow)), length = upper + at(elbow).distanceTo(at(hand));
  const reach = length + .7 * at(hand).distanceTo(at(bone('middle_01')));
  const wide = .5 * at(skeleton.getBoneByName('upperarm_l')).distanceTo(at(skeleton.getBoneByName('upperarm_r')));
  const collar = [bone('clavicle'), bone('scapula')].map(joint => [joint, joint.quaternion.clone()]);
  return { figure, side, shoulder, elbow, hand, collar, upper, length, reach, wide, height: at(shoulder).y, leg: measureLegLength(skeleton) };
}

// Plan a walk for two along the middle of the pair. `left` and `right` are
// assembled figures standing on the floor, named from their own point of view.
// `points` are { x, z } on the floor.
export function planHandInHand({ left, right, points, speed, apart, swing = 1, cross, seed = 0, variability = {} }) {
  if (!Array.isArray(points) || points.length < 2) throw new TypeError('Expected at least two points { x, z }');
  if (!left?.skeleton || !right?.skeleton || left === right) throw new TypeError('Expected two different figures');
  const pair = { left: person(left, 'right'), right: person(right, 'left') };
  const { left: L, right: R } = pair, sum = L.length + R.length;
  // The longer legs shorten their step. The shorter ones hurry a little.
  const own = side => naturalSpeed(pair[side].leg, profileOf(pair[side].figure).profile), slow = Math.min(own('left'), own('right'));
  speed ??= lerp(slow, Math.max(own('left'), own('right')), .12);
  // Where the hold hangs. The one whose hand hangs higher keeps a nearly straight
  // arm. The other bends the elbow, or lifts the arm to the side once the hold
  // is near the height of the shoulder.
  const lateral = { left: .09 + .065 * sum, right: .09 + .065 * sum }, between = apart && apart - L.wide - R.wide;
  if (apart !== undefined && !(between > .05 * sum && between < .9 * sum)) throw new RangeError('These hands cannot meet across ' + apart + ' m');
  let low;
  for (let pass = 0; pass < 8; pass++) {
    low = Math.max(...['left', 'right'].map(side => pair[side].height - Math.sqrt((.94 * pair[side].reach) ** 2 - Math.min(lateral[side], .5 * pair[side].reach) ** 2)));
    for (const side of ['left', 'right']) {
      const { height, reach } = pair[side];
      lateral[side] = Math.max(.09 + .065 * sum, Math.sqrt(Math.max(0, (.64 * reach) ** 2 - Math.max(0, height - low) ** 2)));
    }
    const scale = between ? between / (lateral.left + lateral.right) : 1;
    lateral.left *= scale;
    lateral.right *= scale;
  }
  apart = L.wide + R.wide + lateral.left + lateral.right;

  const middle = new CatmullRomCurve3(points.map(p => v(p.x, 0, p.z)));
  const across = u => { const t = middle.getTangentAt(u); return v(t.z, 0, -t.x); };       // to the walkers' left
  const length = middle.getLength(), straight = points.length === 2, stations = straight ? [0, 1] : [0];
  if (!straight) for (let i = 1, n = Math.max(4, Math.ceil(length / .8)); i <= n; i++) stations.push(i / n);
  const yaw = u => { const t = middle.getTangentAt(u); return Math.atan2(-t.x, t.z); };
  const plans = {}, tables = {};
  for (const [side, sign] of [['left', 1], ['right', -1]]) {
    const shift = sign * apart * (sign > 0 ? R.wide + lateral.right : L.wide + lateral.left) / apart;
    const way = stations.map(u => middle.getPointAt(u).addScaledVector(across(u), shift));
    const plan = plans[side] = planFootsteps({ skeleton: pair[side].figure.skeleton, ...profileOf(pair[side].figure), startPos: way[0], waypoints: way.slice(1, -1),
      targetPos: way.at(-1), startYaw: yaw(0), targetYaw: yaw(1), speed, seed: seed + (sign > 0 ? 0 : 1), variability: variability[side] ?? 0 });
    // Time against progress along the middle of the way.
    const rows = [[0, 0]];
    let from = 0;
    for (const knot of plan.knots) {
      let best = from, gap = Infinity;
      for (let u = from; u <= Math.min(1, from + .25 + 1.5 / length); u += .02 / length) {
        const d = middle.getPointAt(Math.min(1, u)).distanceToSquared(knot.center);
        if (d < gap) [gap, best] = [d, u];
      }
      from = best;
      if (best > rows.at(-1)[1] + 1e-4 && knot.time > rows.at(-1)[0]) rows.push([knot.time, best]);
    }
    rows.at(-1)[1] = 1;
    if (rows.at(-1)[0] < plan.duration) rows.push([plan.duration, 1 + 1e-6]);
    tables[side] = rows;
  }
  const timeAt = (rows, s) => {
    let i = 1;
    while (i < rows.length - 1 && rows[i][1] < s) i++;
    const [[t0, a], [t1, b]] = [rows[i - 1], rows[i]];
    return lerp(t0, t1, clamp((s - a) / (b - a), 0, 1));
  };
  // One clock for both: the mean of the two at the same progress.
  const clock = [];
  for (let i = 0, n = Math.ceil(length / .1); i <= n; i++) {
    const s = i / n * (1 + 1e-6), tl = timeAt(tables.left, s), tr = timeAt(tables.right, s);
    clock.push([(tl + tr) / 2, tl, tr]);
  }
  const duration = clock.at(-1)[0];
  const weight = L.length ** 3 / (L.length ** 3 + R.length ** 3);
  // The hands cross at the angle of the two forearms. The elbow points down.
  const forearm = side => {
    const who = pair[side], room = lateral[side], down = who.height - low, far = Math.min(.999 * who.reach, Math.hypot(room, down)), b = who.reach - who.upper;
    const along = Math.acos(clamp((b * b + far * far - who.upper ** 2) / (2 * b * far), -1, 1));
    return Math.atan2(room, down) + along;            // from straight down, towards the other
  };
  cross ??= clamp(forearm('left') + forearm('right'), .5, 2);
  const clasp = claspHands(left, 'right', right, 'left', { cross });
  const plan = { pair, plans, clock, duration, clasp, speed, apart, lateral, weight, low, swing, length, tilt: new Quaternion(), elbows: null };
  // Wrists have limits. Tilt the clasp once for the whole walk, to where both
  // arms take it best over a stride. That also tells where the elbows go. They
  // keep to that side for the whole walk, because the best place of one moment
  // can lie far from that of the next.
  const joints = [left, right].flatMap(({ root, skeleton }) => [root, ...skeleton.bones]).map(o => [o, o.position.clone(), o.quaternion.clone()]);
  const cycle = Math.min(1, 2 * plans.left.gait.stepLength / speed / duration);
  const settle = () => {
    const bent = { left: [], right: [] };
    let miss;
    for (let pass = 0; pass < 8; pass++) {
      const sum = v();
      miss = 0;
      bent.left.length = bent.right.length = 0;
      for (let i = 0; i < 6; i++) {
        const { strain, bend, error } = evaluateHandInHand(plan, (.5 + (i / 6 - .5) * cycle) * duration);
        sum.add(strain);
        miss = Math.max(miss, error.left.turn, error.right.turn);
        for (const side in bent) bent[side].push(bend[side]);
      }
      const angle = sum.multiplyScalar(1 / 6).length();
      if (angle < .004) break;
      plan.tilt.premultiply(new Quaternion().setFromAxisAngle(sum.normalize(), .8 * angle));
    }
    return { bent, miss };
  };
  const { bent } = settle(), back = { left: [v(0, 0, -1)], right: [v(0, 0, -1)] };
  const suited = { left: bent.left.map(({ way }) => way), right: bent.right.map(({ way }) => way) };
  let best;
  // First the side that suits the wrists. Where that asks too much of them once
  // the elbows are clear of the body, both elbows point back, and the hands
  // cross at another angle.
  for (const [ways, more] of [[suited, 0], [back, 0], [back, -.4], [back, .4], [back, -.8]]) {
    if (ways === back) plan.tilt.identity();
    if (more) plan.clasp = claspHands(left, 'right', right, 'left', { cross: cross + more });
    plan.elbows = { left: usual(ways.left), right: usual(ways.right) };
    let now = { bent };
    for (let round = 0; round < 2; round++) {
      plan.elbows = { left: clearOfBody(plan.elbows.left, now.bent.left, -1), right: clearOfBody(plan.elbows.right, now.bent.right, 1) };
      now = settle();
    }
    // A firm hold is worth a few degrees at the wrists.
    const cost = now.miss - .04 * plan.clasp.grip;
    if (!best || cost < best.cost) best = { cost, tilt: plan.tilt.clone(), elbows: plan.elbows, clasp: plan.clasp };
    if (now.miss < .14) break;
  }
  plan.tilt.copy(best.tilt);
  Object.assign(plan, { elbows: best.elbows, clasp: best.clasp });
  for (const [o, position, quaternion] of joints) {
    o.position.copy(position);
    o.quaternion.copy(quaternion);
  }
  for (const { root } of [left, right]) root.updateMatrixWorld(true);
  return plan;
}

// The way that most of these point. Those that point against it do not count,
// because an elbow has two good places at times and the middle is neither.
function usual(ways) {
  const support = way => ways.reduce((sum, other) => sum + Math.max(0, way.dot(other)), 0);
  const main = ways.reduce((best, way) => support(way) > support(best) ? way : best);
  return ways.filter(way => way.dot(main) > 0).reduce((sum, way) => sum.add(way), v());
}

// Turn the way of an elbow about the arm as little as it takes for the elbow to
// stay as far out as that of the arm at rest, which lies against the clothes.
// `bent` lists the arm through a stride and `out` is the side of the held hand.
// The elbow goes round behind the body, never in front of it.
function clearOfBody(way, bent, out) {
  const axis = bent.reduce((sum, { axis }) => sum.add(axis), v()).normalize(), start = way.clone().projectOnPlane(axis).normalize();
  let best, least = Infinity;
  for (let k = -36; k < 36; k++) {
    const angle = k * Math.PI / 36, to = start.clone().applyAxisAngle(axis, angle);
    let inside = 0;
    for (const { axis: line, middle, radius, free } of bent) {
      inside = Math.max(inside, free - out * (middle.x + radius * to.clone().projectOnPlane(line).normalize().x));
    }
    const cost = Math.abs(angle) + (k ? 2 * Math.max(0, to.z) : 0) + 1000 * inside;
    if (cost < least) [best, least] = [to, cost];
  }
  return best;
}

function times(plan, t) {
  const { clock } = plan;
  let i = 1;
  while (i < clock.length - 1 && clock[i][0] < t) i++;
  const [a, b] = [clock[i - 1], clock[i]], u = clamp((t - a[0]) / Math.max(1e-9, b[0] - a[0]), 0, 1);
  return { left: lerp(a[1], b[1], u), right: lerp(a[2], b[2], u) };
}

// Pose both figures at one moment. Any moment can be asked for in any order.
// Run the helper driver of each figure afterwards.
export function evaluateHandInHand(plan, t) {
  const { pair, plans, clasp, lateral, weight, low, swing, elbows } = plan, when = times(plan, t), state = {}, shoulder = {}, ahead = {}, free = {};
  for (const side of ['left', 'right']) {
    const who = pair[side];
    for (const [joint, relaxed] of who.collar) joint.quaternion.copy(relaxed);          // a walk leaves the girdle alone
    state[side] = evaluateLocomotionPose(who.figure.skeleton, plans[side], when[side]);
    who.figure.root.updateMatrixWorld(true);
    shoulder[side] = at(who.shoulder);
    ahead[side] = at(who.hand).sub(shoulder[side]);
    free[side] = at(who.elbow).sub(shoulder[side]);
  }
  // Axes of the pair: to its left and ahead.
  const span = shoulder.left.clone().sub(shoulder.right).setY(0), turn = lerp(state.left.yaw, state.right.yaw, .5);
  const front = v(-Math.sin(turn), 0, Math.cos(turn)), side = v().crossVectors(Y, front);
  const sway = clamp(swing * (weight * ahead.left.dot(front) + (1 - weight) * ahead.right.dot(front)) * .75, -.3, .3);
  const { left: L, right: R } = pair;
  const bounce = weight * (shoulder.left.y - L.height) + (1 - weight) * (shoulder.right.y - R.height);
  const hold = shoulder.right.clone().addScaledVector(span, lateral.right / (lateral.left + lateral.right)).addScaledVector(front, sway);
  hold.y = low + bounce + sway * sway / (2 * Math.min(L.length, R.length));

  // The palm of the larger hand faces back and towards the smaller figure.
  const [A, B] = clasp.hands, lead = L.height >= R.height, sign = lead ? 1 : -1;
  const facing = front.clone().multiplyScalar(-.86).addScaledVector(side, -sign * .5).normalize();
  const along = (from, normal) => hold.clone().sub(from).projectOnPlane(normal).normalize();
  const basis = (hand, dir, normal) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(v().crossVectors(dir, normal), dir, normal))
    .multiply(new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(v().crossVectors(hand.along, hand.normal), hand.along, hand.normal)).invert());
  const own = lead ? A : B, dir = along(lead ? shoulder.left : shoulder.right, facing);
  const heading = new Quaternion().setFromAxisAngle(Y, -turn), tilt = heading.clone().multiply(plan.tilt).multiply(heading.clone().invert());
  const turned = tilt.multiply(basis(own, dir, facing)), error = {}, bend = {}, strain = v(), back = heading.clone().invert();
  const wrist = hold.clone().sub(own.along.clone().multiplyScalar(.75 * own.size).addScaledVector(own.normal, own.front).applyQuaternion(turned));
  const first = new Matrix4().compose(wrist, turned, v(1, 1, 1)), second = first.clone().multiply(lead ? clasp.place : clasp.back);
  for (const [name, goal] of Object.entries(lead ? { left: first, right: second } : { left: second, right: first })) {
    const who = pair[name], position = v(), quaternion = new Quaternion();
    goal.decompose(position, quaternion, v());
    const solved = solveHandChain(who.figure.skeleton, who.side, { position, quaternion,
      ...elbows && { elbowPole: elbows[name].clone().applyQuaternion(heading).add(position), elbowFixed: true } }, { spine: false });
    error[name] = { position: solved.positionError, turn: solved.orientationError };
    // How far the elbow stands off the line from shoulder to wrist, and where.
    const axis = solved.position.clone().sub(solved.shoulder).normalize().applyQuaternion(back), middle = solved.elbow.clone().sub(solved.shoulder).applyQuaternion(back);
    const way = middle.clone().projectOnPlane(axis);
    bend[name] = { way, axis, middle: middle.sub(way), radius: way.length(), free: (name === 'left' ? -1 : 1) * free[name].applyQuaternion(back).x };
    const rest = solved.quaternion.clone().multiply(quaternion.invert());
    if (rest.w < 0) rest.set(-rest.x, -rest.y, -rest.z, -rest.w);
    const half = Math.sqrt(Math.max(0, 1 - rest.w * rest.w));
    if (half > 1e-6) strain.add(v(rest.x, rest.y, rest.z).multiplyScalar(2 * Math.atan2(half, rest.w) / half));
  }
  strain.applyQuaternion(back);
  for (const [i, name] of ['left', 'right'].entries()) {
    const who = pair[name];
    clasp.hands[i].model.apply(clasp.angles[i]);
    who.figure.root.updateMatrixWorld(true);
  }
  return { ...state, hold, sway, error, strain, bend, time: when };
}
