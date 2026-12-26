// Tuck the hair at one side behind the ear. The tips of index and middle finger
// take its front edge at the temple, lead it back over the top of the ear and
// lay it down behind, as far as the lobe. The hair goes with them and stays.
import { Matrix4, Quaternion } from 'three';
import { patch, patchNormal, patchPoint, poseSkin, handSkin } from '../shared/hand-contact.mjs';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { clamp, DEG, ease, facing, mix, vec } from './habit-body.mjs';
import { basis, freeOf, reachFor } from './habit-carry.mjs';
import { planHandshape } from './handshapes.mjs';
import { meetHand } from './touch-nod.mjs';
import { tuckHair } from './tucked-hair.mjs';

// Two fingers side by side and nearly straight, so that the palm stays off the
// cheek while the tips touch. The others are lifted a little further.
const { relaxed, flat } = HANDSHAPES;
const lead = { ...relaxed.angles, index: { mcp: 2, pip: 16, dip: 8, spread: 0 }, middle: { mcp: 4, pip: 18, dip: 9, spread: 1 }, ring: { mcp: -4, pip: 24, dip: 10, spread: 1 }, pinky: { mcp: -8, pip: 26, dip: 10, spread: 4 }, thumb: { ...flat.angles.thumb, abduct: -20 } };
// The head turns its ear to the hand. Degrees.
const NOD = { pitch: 4, tilt: 6, eyes: 5 };
const SWEEP = 1.1;

// Everything two hands have in numbers, part of the way from one to the other.
const blend = (a, b, t) => typeof a === 'number' && typeof b === 'number' ? mix(a, b, t) : Array.isArray(a) && a.length === b?.length ? a.map((x, i) => blend(x, b[i], t))
  : a && b && typeof a === 'object' && !Array.isArray(a) ? Object.fromEntries(Object.keys(a).map(key => [key, blend(a[key], b[key], t)])) : t < 1 ? a : b;

function fingersOf(human, side) {
  const name = side === 'l' ? 'left' : 'right', skin = handSkin(human.skeleton, name), { values } = planHandshape(human.skeleton, name, { angles: lead });
  poseSkin(skin, values);
  const mean = read => ['index.pad', 'middle.pad'].map(place => read(skin, patch(skin, place), vec())).reduce((a, b) => a.add(b)).multiplyScalar(.5);
  const middle = mean(patchPoint), normal = mean(patchNormal), knuckle = skin.model.digits.index.at(-3).p.clone().lerp(skin.model.digits.middle.at(-3).p, .5);
  return { skin, values, middle, frame: basis(normal, middle.clone().sub(knuckle)) };
}

export function planTuck({ human, touch, under }, { hand, start, reach = .8, hold = 0, leave = .8, keep = Infinity }) {
  const side = hand[0], s = side === 'l' ? 1 : -1, name = 'hand_' + side, { bones } = human, contact = start + reach, laid = contact + SWEEP, release = laid + (hold === true ? Infinity : +hold);
  const loose = release + leave + keep;
  // Head and eyes go with the hand and come back with it.
  const bowed = (t, entry) => {
    const share = ease(t, start + .1, contact) * (1 - ease(t, release, release + leave));
    return share ? meetHand(entry, NOD, side, { head: share, trunk: 0, rest: 0, eyes: share }) : entry;
  };
  const stands = t => bowed(t, under(t));
  human.setPose(under(start));
  const tuck = tuckHair(human, side), { ear } = tuck, inHead = p => p.applyMatrix4(ear.bind.clone().invert());
  human.setPose(stands(contact));

  // Where the fingertips go, up from the ear and back from the front edge.
  const { top, back, low, lobe } = ear, front = Math.min(tuck.front, lobe.z + .05), ways = [[top + .002, front], [top + .014, lobe.z + .012], [top + .004, back + .004], [top - .02, back - .01], [low + .012, back - .006]];
  const fingers = fingersOf(human, side), { parts } = touch.resolve(touch.anchor('ear', side), side);
  const own = facing(human, 'head').invert(), out = vec(s, 0, 0);
  // The space of the joint against the figure's directions.
  const turnIn = bones.head.getWorldQuaternion(new Quaternion()).invert().multiply(own.invert());
  const stations = ways.map(([y, z], k) => {
    const x = k < 2 ? ear.outer(y, z) + .002 : ear.skull(y, z) + .005, point = inHead(vec(s * x, y, z)), tries = [];
    for (const up of [15, 40, 65, 90]) for (const inward of [8, 24, 40, 56]) for (const roll of [-30, 0, 30]) {
      const ahead = vec(-s * Math.sin(inward * DEG), Math.cos(inward * DEG) * Math.sin(up * DEG), -Math.cos(inward * DEG) * Math.cos(up * DEG)), pad = vec(-s, 0, 0).applyAxisAngle(ahead, s * roll * DEG);
      const q = turnIn.clone().multiply(basis(pad, ahead)).multiply(fingers.frame.clone().invert()), p = point.clone().sub(fingers.middle.clone().applyQuaternion(q));
      tries.push({ p, q, up, inward, roll, ...reachFor(human, side, 'head', p, q, ((up - 30) / 40) ** 2 + ((inward - 20) / 30) ** 2 + (roll / 40) ** 2) });
    }
    return tries.sort((a, b) => a.cost - b.cost).slice(0, 8).map(one => {
      const lift = freeOf(fingers, parts, one, out.clone().applyQuaternion(turnIn));
      return { ...one, ...lift, cost: one.cost + (lift.off / .008) ** 2 };
    });
  });
  // The hand turns as little as it can on the way.
  let routes = stations[0].map(one => ({ cost: one.cost, list: [one] }));
  for (const next of stations.slice(1)) routes = next.map(one => routes.map(({ cost, list }) => ({ cost: cost + one.cost + (list.at(-1).q.angleTo(one.q) / .35) ** 2, list: [...list, one] })).reduce((a, b) => b.cost < a.cost ? b : a));
  const { list } = routes.reduce((a, b) => b.cost < a.cost ? b : a);
  for (let k = 1; k < list.length; k++) if (list[k].q.dot(list[k - 1].q) < 0) list[k].q.set(...list[k].q.toArray().map(x => -x));
  const rows = list.map(({ p, q, arm }) => [...p.toArray(), ...q.toArray(), ...bones.spine_03.worldToLocal(arm.elbow.clone()).toArray()]), marks = [0];
  for (let k = 1; k < list.length; k++) marks.push(marks[k - 1] + list[k].p.distanceTo(list[k - 1].p) + .04 * list[k].q.angleTo(list[k - 1].q));
  const digits = Array.from(fingers.values), last = rows.length - 1;
  const along = share => {
    const x = clamp(share) * marks[last], i = Math.min(last - 1, marks.findLastIndex(at => at <= x)), span = marks[i + 1] - marks[i], t = (x - marks[i]) / span;
    const slope = (k, c) => k === 0 || k === last ? 0 : (rows[k + 1][c] - rows[k - 1][c]) / (marks[k + 1] - marks[k - 1]) * span;
    const row = rows[i].map((a, c) => { const b = rows[i + 1][c], m = slope(i, c), n = slope(i + 1, c); return a + t * (m + t * (3 * (b - a) - 2 * m - n + t * (m + n - 2 * (b - a)))); });
    return { frame: 'head', position: row.slice(0, 3), quaternion: new Quaternion(...row.slice(3, 7)).normalize().toArray(), digits, elbow: row.slice(7) };
  };
  const way = out.clone().multiplyScalar(.8).add(vec(0, -.2, .5)).applyQuaternion(turnIn).toArray(), using = { patch: 'index.pad', approach: .03 };
  const come = touch.plan({ hand, place: { ...along(0), way, hair: false }, using, start, reach, hold: .1, leave, nod: false }, { pose: stands });
  const go = touch.plan({ hand, place: { ...along(1), way, hair: false }, using, start: laid - reach, reach, hold: release - laid, leave, nod: false }, { pose: stands });
  const [{ dent, ...first }, { dent: _, ...then }] = [come, go].map(plan => plan.tracks[0].keys[0]);
  // Where the chest sees the hand while the body stands as it does at a contact.
  const seen = t => { human.setPose(stands(t)); return bones.spine_03.matrixWorld.clone().invert().multiply(bones.head.matrixWorld); }, views = [contact, laid].map(seen);
  const still = ({ position, quaternion }, share) => blend(...views.map(view => { const p = vec(), q = new Quaternion(); new Matrix4().compose(vec(position), new Quaternion(...quaternion), vec(1, 1, 1)).premultiply(view).decompose(p, q, vec()); return { position: p.toArray(), quaternion: q.toArray() }; }), share);
  const share = t => ease(t, contact, laid);
  const tucked = t => ease(t, contact + .12, laid - .05) * (1 - ease(t, loose, loose + 1.2));
  return {
    duration: keep < Infinity ? loose + 1.2 : go.duration, tracks: [{ ...come.tracks[0], release: go.tracks[0].release, end: go.tracks[0].end }], tucked,
    pose(t, entry = under(t)) {
      const bow = bowed(t, entry), met = t < contact ? come.pose(t, bow) : t > laid ? go.pose(t, bow) : bow, hands = { ...met.hands }, hair = tuck.at(tucked(t));
      if (t >= contact && t <= laid) {
        const spot = along(share(t));
        hands[name] = { ...blend(first, then, share(t)), ...spot, still: still(spot, share(t)), weight: 1, ...(dent.length && t < contact + .15 && { dent: [{ parts: dent, share: 1 - ease(t, contact, contact + .15) }] }) };
      }
      if (hair) hands['hair_' + side] = hair;
      return met === entry && !hair ? entry : { ...met, hands };
    },
    marks: { contact, laid, release, stations: list, tuck },
  };
}
