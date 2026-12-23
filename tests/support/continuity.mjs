// One check for everything that is a function of time: the same second gives
// the same answer in any order, nothing jumps, and nothing moves faster than a
// body can.
//
//   smooth('walking', t => ({ hand: at(bones.hand_l) }), { to: plan.duration, fastest: 5 });
//
// `read` returns numbers, arrays or vectors by name. Frames alone cannot tell a
// jump from a quick movement, so each frame is halved for as long as one half
// keeps more than its share of the change. A quick movement evens out after a
// few halvings, a jump is still there after a ten millionth of a second.
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';

const flat = value => typeof value === 'number' ? [value] : Array.isArray(value) ? value : value.toArray();
const apart = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));

// `fastest` is in units a second, for every name or by name. `jump` is the
// largest step that may remain, `memory` how far two visits to the same second may differ.
export function smooth(label, read, { from = 0, to = 10, step = 1 / 60, fastest = Infinity, jump = 1e-4, memory = 1e-7 } = {}) {
  const at = t => Object.fromEntries(Object.entries(read(t)).map(([name, value]) => [name, flat(value)]));
  const count = Math.ceil((to - from) / step), time = i => from + (to - from) * i / count;
  const frames = Array.from({ length: count + 1 }, (_, i) => at(time(i))), names = Object.keys(frames[0]);
  const say = (name, t, text) => [label + ':', name, text, 'at', t.toFixed(4), 's'].join(' ');
  // Any order: stride through the frames with a step that shares no factor with their number.
  let stride = Math.floor(count * .382) + 1;
  while (gcd(stride, count + 1) > 1) stride++;
  for (let i = 0, k = 0; i <= count; i++, k = (k + stride) % (count + 1)) {
    const again = at(time(k));
    for (const name of names) {
      assert.ok(again[name].every(Number.isFinite), say(name, time(k), 'is not a number'));
      assert.ok(apart(again[name], frames[k][name]) < memory, say(name, time(k), 'depends on what was shown before'));
    }
  }
  for (let i = 0; i < count; i++) {
    let [a, b, start, end] = [frames[i], frames[i + 1], time(i), time(i + 1)];
    for (const name of names) {
      const speed = apart(a[name], b[name]) / (end - start), most = fastest[name] ?? (typeof fastest === 'number' ? fastest : Infinity);
      assert.ok(speed <= most, say(name, start, 'moves at ' + speed.toPrecision(3) + ' a second, more than ' + most));
    }
    while (true) {
      const middle = (start + end) / 2, m = at(middle);
      const halves = names.map(name => [apart(a[name], m[name]), apart(m[name], b[name]), apart(a[name], b[name]), name]);
      const [first, second, , name] = halves.reduce((p, q) => excess(q) > excess(p) ? q : p);
      if (excess([first, second, apart(a[name], b[name])]) < jump / 2) break;
      if (end - start < 1e-7) assert.fail(say(name, middle, 'jumps by ' + Math.max(first, second).toPrecision(3)));
      if (first > second) [b, end] = [m, middle]; else [a, start] = [m, middle];
    }
  }
}

// How much more than half of the change falls into one half of the time.
const excess = ([first, second, whole]) => Math.max(first, second) - whole / 2;
const gcd = (a, b) => b ? gcd(b, a % b) : a;

// What to measure on a figure: the place of every joint, and which way it is
// turned as two points 10 cm off it. An elbow can jump while the hand stays put.
export const joints = ['pelvis', 'head', ...['l', 'r'].flatMap(s => ['upperarm_', 'lowerarm_', 'hand_', 'middle_01_', 'index_03_', 'thumb_03_', 'thigh_', 'calf_', 'foot_', 'ball_'].map(name => name + s))];
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0);
export const places = ({ bones }) => Object.fromEntries(joints.flatMap(name => {
  const turn = bones[name].getWorldQuaternion(new Quaternion());
  return [[name, bones[name].getWorldPosition(new Vector3())], [name + ' turn', [X, Y].flatMap(axis => axis.clone().multiplyScalar(.1).applyQuaternion(turn).toArray())]];
}));
// How far limbs bend against each other, in degrees. A wrist that carries weight goes the furthest.
const bends = [['upperarm_', 'lowerarm_', 'hand_', 150], ['lowerarm_', 'hand_', 'middle_01_', 95], ['thigh_', 'calf_', 'foot_', 155], ['calf_', 'foot_', 'ball_', 100]];
function bendable(places) {
  for (const side of ['l', 'r']) for (const [from, joint, to, most] of bends) {
    const [p, q, r] = [from, joint, to].map(name => places[name + side]);
    const angle = q.clone().sub(p).angleTo(r.clone().sub(q)) * 180 / Math.PI;
    assert.ok(angle <= most, joint + side + ' bends ' + angle.toFixed(0) + ' degrees');
  }
  return places;
}
// `posing(human)(t => ...)` turns what poses the figure into something `smooth` can read.
export const posing = human => place => t => (place(t), human.root.updateMatrixWorld(true), bendable(places(human)));

// Metres a second. A foot swings at 4 to 5, a hand in daily life stays below 3.
// A hand on a thigh, a rail or a phone feels its way to the surface in a few
// rounds, which leaves steps of up to two millimetres, less than it moves in a frame.
export const walking = { fastest: 6 }, daily = { fastest: 3 }, touching = { ...daily, jump: 2e-3 };
