// Hands that rest on a high table while people stand round it. Which hand lies
// there and when is planned from the seed, the arm follows wherever they sway.
import { Quaternion, Vector3 } from 'three';
import { anglesOf, handModel } from '../shared/hand-model.mjs';
import { randomOf } from './conversation-timing.mjs';
import { outOf } from './group-shape.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { pads } from './hand-pads.mjs';
import { placeAt } from './track.mjs';
import { clamp, smoothstep } from './vectors.mjs';

const { abs, cos, hypot, max, min, sin } = Math, SIDES = ['left', 'right'];
// The table comes between elbow and chest: its height as a share of the eyes'.
const LOW = .56, HIGH = .8;
// Furthest from the edge that somebody still puts a hand there, in metres from
// their hips, and the seconds that a hand takes to get there.
const REACH = .46, TAKES = 1.5;

/**
 * When person `i` has which hands on a table, `[{ at, until, side, table }]`,
 * never while they step. Tables need a `height` for it.
 */
export function planRests(track, i, tables, { from = 0, duration, seed }) {
  const { person: { outline, support }, moves } = track, random = randomOf(seed, 'table', i), eyes = .935 * outline.head.high, list = [];
  if (outline.rides || outline.grips) return list;
  const still = [], ends = [...moves.map(({ at, until }) => [at - 1.3, until + .6]), [track.left ?? duration + 9, Infinity]].sort((a, b) => a[0] - b[0]);
  let t = from;
  for (const [at, until] of ends) {
    if (at - t > 3) still.push([t, at]);
    t = max(t, until);
  }
  for (const [begin, end] of still) for (let at = begin === from && from <= 0 ? -9 : begin + 2 * random(); at < end - 3;) {
    const until = min(end, at + 9 + 22 * random()), u = random(), place = placeAt(track, max(0, at));
    const table = tables.find(({ height, ...thing }) => height > LOW * eyes && height < HIGH * eyes && outOf(thing, place, REACH));
    if (table) for (const side of SIDES) if ((u < .4 || u < .7 && (u < .55) === (side === 'left')) && side !== support?.hand) list.push({ at: at + .5 * random(), until: until - .5 * random(), side, table, place, in: .02 + .06 * random(), aside: .13 + .07 * random(), turned: 18 + 24 * random() });
    at = until + 1 + 6 * random();
  }
  return list;
}

// A relaxed hand on a flat top: heel and fingertips touch, the knuckles are up.
const FLAT = {
  thumb: { abduct: -10, flex: -6, roll: 6, mcp: 8, ip: 10 },
  index: { mcp: 20, pip: 24, dip: 8, spread: 3 }, middle: { mcp: 22, pip: 26, dip: 9 },
  ring: { mcp: 22, pip: 28, dip: 10, spread: -2 }, pinky: { mcp: 20, pip: 28, dip: 10, spread: -6 },
};
const DEG = Math.PI / 180, up = new Vector3(0, 1, 0), down = new Vector3(0, -1, 0);
const share = ({ at, until }, t) => min(smoothstep((t - at) / TAKES), smoothstep((until - t) / TAKES));

/**
 * Put the hands of a posed figure on the table for as long as `rests` say.
 * `others(side)` is how far a hand is taken by something else, from 0 to 1.
 */
export function createTableHands(human, rests) {
  const { skeleton, bones } = human, model = Object.fromEntries(SIDES.map(side => [side, handModel(skeleton, side)]));
  const sits = {}, goal = new Vector3(), wrist = new Vector3(), dir = new Vector3(), palm = new Vector3(), was = new Quaternion(), is = new Quaternion(), back = new Quaternion();
  function aim(side, { place, table, ...rest }, { height, pitch }) {
    // Into the table from the nearest point of its edge.
    const { height: top, ...thing } = table, [ox, oz] = outOf(thing, place, 5), far = hypot(ox, oz), nx = -ox / far, nz = -oz / far, edge = 5 - far, sign = side === 'left' ? 1 : -1;
    // To the left of somebody who looks along (nx, nz).
    const lx = nz, lz = -nx, turned = sign * rest.turned * DEG, deep = edge + rest.in;
    goal.set(place.x + nx * deep + lx * sign * rest.aside, top + height, place.z + nz * deep + lz * sign * rest.aside);
    dir.set(nx * cos(turned) - lx * sin(turned), 0, nz * cos(turned) - lz * sin(turned)).multiplyScalar(cos(pitch));
    dir.y = -sin(pitch);
    palm.copy(down).addScaledVector(dir, -down.dot(dir)).normalize();
    return { position: goal, fingerDir: dir, palmNormal: palm };
  }
  // How high and how steep the hand lies, once for each side.
  function settle(side, rest) {
    const sit = { height: .05, pitch: .1, abduct: FLAT.thumb.abduct }, touch = pads(human), s = side[0];
    for (let k = 0; k < 7; k++) {
      solveHandChain(skeleton, side, aim(side, rest, sit), { spine: false });
      model[side].apply(sit.fingers = anglesOf(model[side], { ...FLAT, thumb: { ...FLAT.thumb, abduct: sit.abduct } }));
      human.root.updateMatrixWorld(true);
      const above = name => touch(name + s, up).y - rest.table.height, tip = min(...['index_03_', 'middle_03_', 'ring_03_', 'pinky_03_'].map(above)), heel = above('root_');
      if (k > 2) sit.abduct = clamp(sit.abduct + (above('thumb_03_') - .001) / .0014, -28, 20);
      sit.pitch += (tip - heel) / .13;
      sit.height -= heel;
    }
    return sit;
  }
  return function lay(t, others) {
    for (const side of SIDES) {
      const rest = rests.find(r => r.side === side && t > r.at && t < r.until), part = rest ? share(rest, t) * (1 - others(side)) : 0;
      if (part <= 0) continue;
      const s = side[0], own = [], list = [];
      bones['clavicle_' + s].traverse(bone => bone.isBone && (list.push(bone), own.push(bone.quaternion.clone())));
      const sit = sits[side] ??= settle(side, rest);
      list.forEach((bone, k) => bone.quaternion.copy(own[k]));
      bones['clavicle_' + s].updateWorldMatrix(false, true);
      // The hand rises first, then comes in over the edge and opens.
      const hand = bones['hand_' + s], rises = smoothstep(part / .6), nears = smoothstep((part - .38) / .62);
      hand.getWorldPosition(wrist);
      hand.getWorldQuaternion(was);
      aim(side, rest, sit);
      goal.set(wrist.x + (goal.x - wrist.x) * nears, wrist.y + (goal.y + .07 * sin(Math.PI * part) - wrist.y) * rises, wrist.z + (goal.z - wrist.z) * nears);
      solveHandChain(skeleton, side, { position: goal, fingerDir: dir, palmNormal: palm }, { spine: false });
      model[side].apply(sit.fingers);
      if (part < 1) {
        const blend = smoothstep(4 * part), opens = smoothstep((part - .2) / .6);
        hand.getWorldQuaternion(is);
        list.forEach((bone, k) => bone !== hand && bone.quaternion.copy(own[k].slerp(bone.quaternion, blend)));
        bones['clavicle_' + s].updateWorldMatrix(false, true);
        hand.quaternion.copy(hand.parent.getWorldQuaternion(back).invert()).multiply(was.slerp(is, opens));
      }
      bones['clavicle_' + s].updateWorldMatrix(false, true);
    }
  };
}
