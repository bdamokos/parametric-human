// What an object is made of for cloth that lies on it: boxes, rods and discs. An object
// lists them once, in metres and +Y up, next to its own measures. Here they become the
// plain numbers that a net reads.
import { Quaternion, Vector3 } from 'three';
import { expectOptions } from './options.mjs';

const SHAPES = { box: ['at', 'size', 'turn'], rod: ['a', 'b', 'radius'], disc: ['at', 'axis', 'radius', 'thick'] }, UP = new Vector3(0, 1, 0);

const numbers = (value, count, what) => {
  const list = value?.toArray?.() ?? value;
  if (!(Array.isArray(list) && list.length === count && list.every(Number.isFinite))) throw new TypeError(`Expected ${count} numbers for ${what}`);
  return list;
};
const size = (value, what) => { if (!(value > 0 && value < Infinity)) throw new RangeError(`Expected ${what} above 0`); return value; };
// The three ways of something that is turned, one after the other.
const waysOf = turn => [[1, 0, 0], [0, 1, 0], [0, 0, 1]].flatMap(way => new Vector3(...way).applyQuaternion(turn).toArray());

function shapeOf(solid, k) {
  const what = `solids[${k}]`, kind = Object.keys(SHAPES).find(name => solid?.[name]), { [kind]: shape, bears = false, part, comes, ...unknown } = solid ?? {};
  if (!kind) throw new TypeError(`Expected ${what} as a box, a rod or a disc`);
  expectOptions({ ...unknown }, [kind, 'bears', 'part', 'comes'], 'option of a solid');
  expectOptions(shape, SHAPES[kind], `measure of a ${kind}`);
  const own = { kind, bears: !!bears };
  if (kind === 'rod') {
    const a = numbers(shape.a, 3, what + '.rod.a'), way = new Vector3(...numbers(shape.b, 3, what + '.rod.b')).sub(new Vector3(...a)), long = size(way.length(), 'the length of ' + what), [from, to = from] = [shape.radius].flat();
    return { ...own, a, way: way.divideScalar(long).toArray(), long, from: size(from, what + '.rod.radius'), to: size(to, what + '.rod.radius') };
  }
  const at = numbers(shape.at, 3, `${what}.${kind}.at`);
  if (kind === 'disc') return { ...own, at, axes: waysOf(new Quaternion().setFromUnitVectors(UP, new Vector3(...numbers(shape.axis ?? UP, 3, what + '.disc.axis')).normalize())), radius: size(shape.radius, what + '.disc.radius'), half: size(shape.thick, what + '.disc.thick') / 2 };
  return { ...own, at, axes: waysOf(new Quaternion(...numbers(shape.turn ?? [0, 0, 0, 1], 4, what + '.box.turn')).normalize()), half: numbers(shape.size, 3, what + '.box.size').map(v => size(v, what + '.box.size') / 2) };
}

// The solids in plain numbers, and where their parts are at a moment. `where` answers that
// for each `part` with { position, quaternion }. What `comes` is so far from its place
// until `arrived`, a share of the way, says that it is there.
export function solidsIn(solids, where, arrived) {
  if (!Array.isArray(solids)) throw new TypeError('Expected solids as a list');
  const parts = [], list = solids.map((solid, k) => {
    const shape = shapeOf(solid, k), { part, comes } = solid;
    if (part !== undefined && comes) throw new TypeError(`Expected a part or comes for solids[${k}], not both`);
    if (part !== undefined && typeof where !== 'function') throw new TypeError(`Expected where as a function that knows the part ${part}`);
    const from = comes && arrived ? numbers(comes, 3, `solids[${k}].comes`) : undefined, name = from ? 'from ' + from.join() : part;
    if (name === undefined) return shape;
    let own = parts.findIndex(p => p.name === name);
    if (own < 0) own = parts.push({ name, from, part }) - 1;
    return { ...shape, part: own };
  });
  const turn = new Quaternion();
  return { list, parts: parts.length, rides: parts.findIndex(({ from }) => !from), at: parts.length ? seconds => {
    const now = parts.some(({ from }) => !from) ? where(seconds) : null, out = new Float64Array(12 * parts.length);
    parts.forEach(({ from, part }, k) => {
      const far = from && 1 - arrived(seconds), place = from ? null : now?.[part];
      if (!from && !place) throw new TypeError(`Expected where to give { position, quaternion } for the part ${part}`);
      const ways = waysOf(turn.fromArray(from ? [0, 0, 0, 1] : numbers(place.quaternion ?? [0, 0, 0, 1], 4, `the quaternion of ${part}`)).normalize());
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) out[12 * k + 3 * a + b] = ways[3 * b + a];
      out.set(from ? from.map(v => v * far) : numbers(place.position ?? [0, 0, 0], 3, `the position of ${part}`), 12 * k + 9);
    });
    return out;
  } : null };
}

// How high the first thing is that somebody sits on.
export function bearingOf(list) {
  const on = list.find(({ bears }) => bears);
  return on && (on.kind === 'rod' ? Math.max(on.a[1] + on.from, on.a[1] + on.long * on.way[1] + on.to) : on.at[1] + (on.kind === 'disc' ? on.half * Math.abs(on.axes[4]) : on.half[0] * Math.abs(on.axes[1]) + on.half[1] * Math.abs(on.axes[4]) + on.half[2] * Math.abs(on.axes[7])));
}

// A chair: its seat and, with `back`, its backrest. { x, z } is the middle of the seat on the
// floor and `yaw`, in degrees, where its front faces.
export function chairSolids({ x = 0, z = 0, yaw = 0, floorY = 0, height = .45, wide = .46, deep = .44, thick = .05, back } = {}) {
  const turn = new Quaternion().setFromAxisAngle(UP, yaw * Math.PI / 180), place = (...at) => new Vector3(...at).applyQuaternion(turn).add(new Vector3(x, floorY, z)).toArray();
  const solids = [{ box: { at: place(0, height - thick / 2, 0), size: [wide, thick, deep], turn: turn.toArray() }, bears: true }];
  if (back) solids.push(backOf({ x, z, yaw, floorY, height, wide, deep, back }));
  return solids;
}
// A backrest: `from` and `to` above the seat, `thick` and leaning back by `lean` degrees from
// the hind edge of the seat.
export function backOf({ x, z, yaw, floorY, height, wide, deep, back }) {
  const { from = 0, to = .42, thick = .03, lean = 8, wide: own = wide, ...unknown } = back === true ? {} : back;
  expectOptions(unknown, ['from', 'to', 'thick', 'lean', 'wide'], 'measure of a backrest');
  if (!(to > from && thick > 0 && own > 0 && Math.abs(lean) < 60)) throw new RangeError('Expected a backrest that ends above where it begins');
  const turn = new Quaternion().setFromAxisAngle(UP, yaw * Math.PI / 180), tilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -lean * Math.PI / 180);
  const at = new Vector3(0, (from + to) / 2, -thick / 2).applyQuaternion(tilt).add(new Vector3(0, height, -deep / 2)).applyQuaternion(turn).add(new Vector3(x, floorY, z));
  return { box: { at: at.toArray(), size: [own, to - from, thick], turn: turn.multiply(tilt).toArray() } };
}
