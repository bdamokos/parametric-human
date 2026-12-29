// A thing on wheels that stands in a vehicle with its brakes on: how it rocks on
// its tyres when the floor moves, and how far it is from sliding or tipping
// over. No Three.js. Metres, kilograms, seconds, radians, in the frame of the
// thing: +X left, +Z ahead. Method: docs/passengers.md.
import { floorGravity, resolveGravity } from './gravity.mjs';
import { centreOfMass } from './push-force.mjs';
import { table } from './rolling.mjs';

const HZ = 60;
// Tyres and frame as a spring: cycles per second and damping. Rubber on the
// floor of a vehicle holds this share of the weight on it.
const TYRES = { rate: 2 * Math.PI * 2.8, damping: .3 }, RUBBER = .6;
// The cot of a pram sways on the chassis, on a softer suspension than the tyres.
const COT = { rate: 2 * Math.PI * 1.2, damping: .45, limit: 2 * Math.PI / 180 };
// Newtons with which hands or feet keep it from sliding.
const HANDS = 120;

// `load` is who or what the thing carries, `lean` the weight of hands on its
// handles in newtons, and `board` a board behind it that holds its back.
export function parkThing(thing, { load = thing.payload, lean = 0, board = false, motion, duration, gravity }) {
  const field = resolveGravity(gravity).vector, down = floorGravity(field);
  if (down < 1e-5) throw new RangeError('Parking on wheels requires gravity into the floor');
  const { fixed, casters, steered, rear } = thing.wheels, front = casters ?? steered, mass = thing.mass + load, weight = mass * down, [, h, z] = centreOfMass(thing, load);
  const wheels = [fixed, front, rear].filter(Boolean), nose = Math.max(...wheels.map(w => w.z)), tail = Math.min(...wheels.map(w => w.z));
  // Half the width of the base where the weight is. Hands on the handles hold it down.
  const [a, b] = z > fixed.z || !rear ? [fixed, front] : [rear, fixed], half = a.x + (b.x - a.x) * Math.min(1, Math.max(0, (z - a.z) / (b.z - a.z)));
  // How much the floor has to speed up, brake or go to a side to tip it over.
  const grip = lean ? thing.handles.z : 0, tips = { speeding: board ? Infinity : Math.max(.1, (weight * (z - tail) + lean * (grip - tail)) / (mass * h)), braking: (weight * (nose - z) + lean * (nose - grip)) / (mass * h), side: (weight + lean) * half / (mass * h) };
  // Only the fixed wheels have brakes, and braking takes weight off them.
  const slides = along => board && along > 0 ? Infinity : RUBBER * (weight + lean) / mass * Math.min(1, Math.max(.05, (front.z - z + along * h / down) / (front.z - fixed.z)));
  const n = Math.ceil(duration * HZ) + 1, lists = [[], []], sub = 4, dt = 1 / (HZ * sub), x = [0, 0], v = [0, 0], worst = { tip: 1, slide: 1 };
  const cot = thing.model === 'pram' ? { x: [0, 0], v: [0, 0], lists: [[], []] } : null;
  for (let i = 0; i < n; i++) {
    lists.forEach((list, k) => list.push(x[k]));
    if (cot) cot.lists.forEach((list, k) => list.push(cot.x[k]));
    for (let j = 0; j < sub; j++) {
      const t = i / HZ + j * dt, floor = motion(t), push = [(floor.x ?? 0) - field.x, (floor.z ?? 0) - field.z];
      for (const k of [0, 1]) {
        v[k] -= dt * (TYRES.rate ** 2 * x[k] + 2 * TYRES.damping * TYRES.rate * v[k] + push[k] / h);
        x[k] += dt * v[k];
        if (cot) {
          cot.v[k] -= dt * (COT.rate ** 2 * cot.x[k] + 2 * COT.damping * COT.rate * cot.v[k] + push[k] / h);
          cot.x[k] += dt * cot.v[k];
        }
      }
      // A board takes what would throw it back.
      if (board && x[1] < 0) { x[1] = 0; v[1] = Math.max(0, v[1]); }
      const tip = 1 - Math.hypot(push[0] / tips.side, push[1] / (push[1] > 0 ? tips.speeding : tips.braking)), limit = slides(push[1]), slide = 1 - Math.abs(push[1]) / limit;
      worst.tip = Math.min(worst.tip, tip); worst.slide = Math.min(worst.slide, slide);
      // The person holds back what the brakes let go.
      const away = tip < 0 ? 'tips over' : mass * (Math.abs(push[1]) - limit) > HANDS && 'slides away';
      if (away) throw RangeError(`The ${thing.label.toLowerCase()} ${away} after ${t.toFixed(1)} s: ask less of the floor, or turn it round and give it a \`board\` behind`);
    }
  }
  const read = lists.map(list => table(list, 1 / HZ));
  const result = { tips, margins: worst, lean: t => ({ x: read[0](t), z: read[1](t) }) };
  if (cot) {
    const [across, along] = cot.lists.map(list => table(list, 1 / HZ));
    result.parts = t => {
      const x = along(t), z = -across(t), angle = Math.hypot(x, z);
      return { cot: { axis: angle > 0 ? [x / angle, 0, z / angle] : [1, 0, 0], angle: COT.limit * Math.tanh(angle / COT.limit) } };
    };
  }
  return result;
}
