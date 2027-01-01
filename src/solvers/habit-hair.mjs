// Tuck the hair at one side behind the ear. The tips of index and middle finger
// take its front edge at the temple, lead it back over the top of the ear and
// lay it down behind, as far as the lobe. The hair goes with them and stays.
import { Quaternion } from 'three';
import { patch, patchNormal, patchPoint, poseSkin, handSkin } from '../shared/hand-contact.mjs';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { poseInSteps } from '../shared/pose-grid.mjs';
import { clamp, DEG, ease, facing, vec } from './habit-body.mjs';
import { armOf, basis, freeing, reachFor } from './habit-carry.mjs';
import { planningHandshape } from './handshapes.mjs';
import { meetHand } from './touch-nod.mjs';
import { tuckHair } from './tucked-hair.mjs';

// Two fingers side by side and nearly straight, so that the palm stays off the
// cheek while the tips touch. The others are lifted a little further.
const { relaxed, flat } = HANDSHAPES;
const lead = { ...relaxed.angles, index: { mcp: 2, pip: 16, dip: 8, spread: 0 }, middle: { mcp: 4, pip: 18, dip: 9, spread: 1 }, ring: { mcp: -4, pip: 24, dip: 10, spread: 1 }, pinky: { mcp: -8, pip: 26, dip: 10, spread: 4 }, thumb: { ...flat.angles.thumb, abduct: -20 } };
// The head turns its ear to the hand. Degrees.
const NOD = { pitch: 4, tilt: 6, eyes: 5 };
const SWEEP = 1.1;

function* fingersOf(human, side) {
  const name = side === 'l' ? 'left' : 'right', skin = handSkin(human.skeleton, name), { values } = yield* planningHandshape(human.skeleton, name, { angles: lead });
  poseSkin(skin, values);
  const mean = read => ['index.pad', 'middle.pad'].map(place => read(skin, patch(skin, place), vec())).reduce((a, b) => a.add(b)).multiplyScalar(.5);
  const middle = mean(patchPoint), normal = mean(patchNormal), knuckle = skin.model.digits.index.at(-3).p.clone().lerp(skin.model.digits.middle.at(-3).p, .5);
  return { skin, values, middle, frame: basis(normal, middle.clone().sub(knuckle)) };
}

export function* planningTuck({ human, touch, under }, { hand, start, reach = .8, hold = 0, leave = .8, keep = Infinity }) {
  const side = hand[0], s = side === 'l' ? 1 : -1, name = 'hand_' + side, { bones } = human, contact = start + reach, laid = contact + SWEEP, release = laid + (hold === true ? Infinity : +hold);
  const loose = release + leave + keep;
  // Head and eyes go with the hand and come back with it.
  const bowed = (t, entry) => {
    const share = ease(t, start + .1, contact) * (1 - ease(t, release, release + leave));
    return share ? meetHand(entry, NOD, side, { head: share, trunk: 0, rest: 0, eyes: share }) : entry;
  };
  const stands = t => bowed(t, under(t));
  yield* poseInSteps(human, under(start));
  yield;
  const tuck = tuckHair(human, side), { ear } = tuck, inHead = p => p.applyMatrix4(ear.bind.clone().invert());
  yield;
  yield* poseInSteps(human, stands(contact));
  yield;

  // Where the fingertips go, up from the ear and back from the front edge.
  const { top, back, low, lobe } = ear, front = Math.min(tuck.front, lobe.z + .05), ways = [[top + .002, front], [top + .014, lobe.z + .012], [top + .004, back + .004], [top - .02, back - .01], [low + .012, back - .006]];
  const fingers = yield* fingersOf(human, side), { parts } = yield* touch.resolving(touch.anchor('ear', side), side);
  const own = facing(human, 'head').invert(), out = vec(s, 0, 0);
  // The space of the joint against the figure's directions.
  const turnIn = bones.head.getWorldQuaternion(new Quaternion()).invert().multiply(own.invert());
  const stations = [];
  for (const [k, [y, z]] of ways.entries()) {
    const x = k < 2 ? ear.outer(y, z) + .002 : ear.skull(y, z) + .005, point = inHead(vec(s * x, y, z)), tries = [];
    for (const up of [15, 40, 65, 90]) for (const inward of [8, 24, 40, 56]) for (const roll of [-30, 0, 30]) {
      const ahead = vec(-s * Math.sin(inward * DEG), Math.cos(inward * DEG) * Math.sin(up * DEG), -Math.cos(inward * DEG) * Math.cos(up * DEG)), pad = vec(-s, 0, 0).applyAxisAngle(ahead, s * roll * DEG);
      const q = turnIn.clone().multiply(basis(pad, ahead)).multiply(fingers.frame.clone().invert()), p = point.clone().sub(fingers.middle.clone().applyQuaternion(q));
      tries.push({ p, q, up, inward, roll, ...reachFor(human, side, 'head', p, q, ((up - 30) / 40) ** 2 + ((inward - 20) / 30) ** 2 + (roll / 40) ** 2) });
    }
    const row = [];
    for (const one of tries.sort((a, b) => a.cost - b.cost).slice(0, 8)) {
      const lift = yield* freeing(fingers, parts, one, out.clone().applyQuaternion(turnIn));
      row.push({ ...one, ...lift, cost: one.cost + (lift.off / .008) ** 2 });
    }
    stations.push(row);
  }
  // The hand turns as little as it can on the way.
  let routes = stations[0].map(one => ({ cost: one.cost, list: [one] }));
  for (const next of stations.slice(1)) routes = next.map(one => routes.map(({ cost, list }) => ({ cost: cost + one.cost + (list.at(-1).q.angleTo(one.q) / .35) ** 2, list: [...list, one] })).reduce((a, b) => b.cost < a.cost ? b : a));
  const { list } = routes.reduce((a, b) => b.cost < a.cost ? b : a);
  for (let k = 1; k < list.length; k++) if (list[k].q.dot(list[k - 1].q) < 0) list[k].q.set(...list[k].q.toArray().map(x => -x));
  const rows = list.map(({ p, q, arm }) => [...p.toArray(), ...q.toArray(), ...bones.spine_03.worldToLocal(arm.elbow.clone()).toArray()]), marks = [0];
  for (let k = 1; k < list.length; k++) marks.push(marks[k - 1] + list[k].p.distanceTo(list[k - 1].p) + .04 * list[k].q.angleTo(list[k - 1].q));
  const digits = Array.from(fingers.values), last = rows.length - 1;
  // A smooth way through rows of numbers, one to a station.
  const through = (rows, share) => {
    const x = clamp(share) * marks[last], i = Math.min(last - 1, marks.findLastIndex(at => at <= x)), span = marks[i + 1] - marks[i], t = (x - marks[i]) / span;
    const slope = (k, c) => k === 0 || k === last ? 0 : (rows[k + 1][c] - rows[k - 1][c]) / (marks[k + 1] - marks[k - 1]) * span;
    return rows[i].map((a, c) => { const b = rows[i + 1][c], m = slope(i, c), n = slope(i + 1, c); return a + t * (m + t * (3 * (b - a) - 2 * m - n + t * (m + n - 2 * (b - a)))); });
  };
  const turnAt = (row, at) => new Quaternion(...row.slice(at, at + 4)).normalize().toArray();
  const along = share => { const row = through(rows, share); return { frame: 'head', position: row.slice(0, 3), quaternion: turnAt(row, 3), digits, elbow: row.slice(7) }; };
  const way = out.clone().multiplyScalar(.8).add(vec(0, -.2, .5)).applyQuaternion(turnIn).toArray(), using = { patch: 'index.pad', approach: .03 };
  const come = yield* touch.planning({ hand, place: { ...along(0), way, hair: false }, using, start, reach, hold: .1, leave, nod: false }, { pose: stands });
  const go = yield* touch.planning({ hand, place: { ...along(1), way, hair: false }, using, start: laid - reach, reach, hold: release - laid, leave, nod: false }, { pose: stands });
  const [{ solved: [first], keys: [{ dent }] }] = come.tracks, [{ solved: [then] }] = go.tracks;
  // The arm at every station. Between them its joints go over into each other, and
  // the hand is put in place from there.
  const arms = [];
  for (const [k, at] of marks.entries()) {
    if (k === 0 || k === last) { arms.push((k ? then : first).joints.flat()); continue; }
    const entry = stands(contact);
    yield* poseInSteps(human, { ...entry, hands: { ...entry.hands, [name]: { ...along(at / marks[last]), weight: 1 } } });
    arms.push(armOf(human, side).flatMap(bone => bone.quaternion.toArray()));
  }
  for (let k = 1; k <= last; k++) for (let c = 0; c < arms[k].length; c += 4) if ([0, 1, 2, 3].reduce((sum, i) => sum + arms[k][c + i] * arms[k - 1][c + i], 0) < 0) for (let i = c; i < c + 4; i++) arms[k][i] *= -1;
  const led = share => { const row = through(arms, share); return { ...along(share), weight: 1, joints: first.joints.map((_, i) => turnAt(row, 4 * i)) }; };
  const share = t => ease(t, contact, laid);
  const tucked = t => ease(t, contact + .12, laid - .05) * (1 - ease(t, loose, loose + 1.2));
  return {
    duration: keep < Infinity ? loose + 1.2 : go.duration, tracks: [{ ...come.tracks[0], release: go.tracks[0].release, end: go.tracks[0].end }], tucked,
    pose(t, entry = under(t)) {
      const bow = bowed(t, entry), met = t < contact ? come.pose(t, bow) : t > laid ? go.pose(t, bow) : bow, hands = { ...met.hands }, hair = tuck.at(tucked(t));
      if (t >= contact && t <= laid) hands[name] = { ...led(share(t)), ...(dent.length && t < contact + .15 && { dent: [{ parts: dent, share: 1 - ease(t, contact, contact + .15) }] }) };
      if (hair) hands['hair_' + side] = hair;
      return met === entry && !hair ? entry : { ...met, hands };
    },
    marks: { contact, laid, release, stations: list, tuck },
  };
}
