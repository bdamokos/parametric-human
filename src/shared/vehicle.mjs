// The measures of a car's driver's place and of a standing e-scooter, as plain
// records. No Three.js. +Z is ahead, +X to the left, y up from the road. Metres,
// degrees. Sources: docs/vehicles.md.
import { expectNumbers, expectOptions } from './options.mjs';

const freeze = o => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') freeze(v);
  return Object.freeze(o);
};

// The origin is on the road below the middle of the seat, with the seat in the
// middle of its rail. A car is described as driven from the left.
export const CAR = freeze({
  drive: 'left',
  // The floor under the heels, inside. `half` is from the middle of the seat to
  // the inner face of the door, `middle` to the centre line of the car.
  floor: .285, half: .365, middle: -.37, roof: 1.455,
  // `hip` is where the hip joints of a middle-sized person come to lie. `back`
  // leans back from the upright and `cushion` rises to the front.
  seat: { hip: [0, .555, 0], slide: [-.15, .12], lift: [-.03, .05], back: 23, cushion: 12, width: .5, length: .5, height: .62 },
  // `at` is the middle of the rim, `rake` the lean of its plane from the upright,
  // `reach` how far the column comes out and `rise` how far it tips up.
  wheel: { at: [0, .925, .385], rake: 24, radius: .185, grip: .0155, reach: [-.02, .05], rise: [-.03, .035], turn: 470 },
  // The middle of each pad at rest. `tilt` is the angle of the pad to the floor,
  // `travel` how far it goes down, `pivot` the height and depth of its hinge.
  pedals: {
    gas: { at: [-.135, .425, .905], size: [.05, .15], tilt: 52, travel: .045, pivot: [.3, .84] },
    brake: { at: [-.03, .46, .87], size: [.085, .06], tilt: 50, travel: .05, pivot: [.8, .95] },
    clutch: { at: [.085, .46, .87], size: [.065, .06], tilt: 50, travel: .13, pivot: [.8, .95] },
    rest: { at: [.2, .42, .9], size: [.07, .2], tilt: 50 },
  },
  // The knob in neutral. Gates are `across` apart and `along` from the neutral line.
  gear: { at: [-.345, .7, .3], foot: [-.345, .5, .33], radius: .0235, across: .042, along: .05 },
  console: { x: [-.45, -.28], y: .5, z: [-.2, .62] },
  screen: { at: [-.37, .95, .6], size: [.23, .14], tilt: 12 },
  // The way in: corners as [z, y], from the foot of the rear pillar over the roof
  // rail to the hinges. The sill is `sill` deep outwards from `half`.
  opening: [[-.36, .4], [-.4, .92], [-.27, 1.345], [.25, 1.35], [.63, .965], [.68, .72], [.68, .4]],
  sill: { top: .4, deep: .115 },
  // The hinge as [x, z]. The leaf has the outline of the opening and swings by up to `open`.
  door: { hinge: [.475, .69], thick: .11, open: 64, waist: .955, pull: [.33, .74], frame: .03 },
  mirrors: { left: [.63, 1, .64], right: [-1.37, 1, .64], inside: [-.37, 1.29, .4] },
  // The guide on the rear pillar, the lower end beside the seat, and the buckle.
  belt: { guide: [.3, 1.17, -.345], rise: [-.04, .04], anchor: [.282, .38, -.14], buckle: [-.262, .5, -.05], width: .047, thick: .0014 },
});

// The origin is on the road below the middle of the deck.
export const E_SCOOTER = freeze({
  deck: { top: .155, thick: .05, width: .165, from: -.29, to: .25 },
  wheels: { front: .47, rear: -.41, radius: .11, width: .052 },
  // The stem turns about a line that leans back by `rake`, through `at` on it.
  stem: { at: [0, .19, .41], rake: 10, turn: 60 },
  bar: { height: 1.13, half: .235, grip: .0165, length: .12, lever: 'left' },
  mass: 15,
});

const fill = (base, given, what) => {
  expectOptions(given, Object.keys(base), what);
  return Object.fromEntries(Object.entries(base).map(([key, value]) => {
    const own = given[key];
    if (own === undefined) return [key, value];
    if (value && typeof value === 'object' && !Array.isArray(value)) return [key, fill(value, own, `${what} of ${key}`)];
    return [key, own];
  }));
};
const known = new WeakSet();
const settle = record => { known.add(record); return freeze(record); };

// The car for these options, whole. `drive: 'right'` mirrors all but the pedals.
export function readCar(options = {}) {
  if (known.has(options)) return options;
  const car = fill(CAR, options, 'measure of the car');
  if (!['left', 'right'].includes(car.drive)) throw RangeError('Expected drive left or right');
  expectNumbers({ floor: car.floor, half: car.half, middle: car.middle, roof: car.roof, radius: car.wheel.radius, sill: car.sill.top }, 'the car');
  const top = Math.max(...car.opening.map(([, y]) => y));
  if (car.sill.top < car.floor || top - car.seat.hip[1] < .62) throw RangeError('Nobody gets through this door: the sill is below the floor or the roof rail too low');
  return settle(car);
}

export function readEScooter(options = {}) {
  if (known.has(options)) return options;
  const scooter = fill(E_SCOOTER, options, 'measure of the scooter');
  expectNumbers({ top: scooter.deck.top, height: scooter.bar.height, half: scooter.bar.half, mass: scooter.mass }, 'the scooter');
  if (scooter.bar.height - scooter.deck.top < .7 || scooter.deck.to - scooter.deck.from < .35) throw RangeError('This scooter is too small for an adult to stand on');
  return settle(scooter);
}

const degree = Math.PI / 180;
// 1 for a car driven from the left and -1 for the right: times every x but those
// of the pedals.
export const hand = car => car.drive === 'left' ? 1 : -1;

// Where the seat and the column stand: `slide`, `lift`, `reach` and `rise` in metres.
export const plain = Object.freeze({ slide: 0, lift: 0, back: 0, reach: 0, rise: 0 });
export const hipOf = (car, { slide, lift } = plain) => [car.seat.hip[0], car.seat.hip[1] + lift, car.seat.hip[2] + slide];

// The frame of the rim: its middle, the line of the column towards the driver
// and the way up in its plane.
export function rimOf(car, { reach, rise } = plain) {
  const { at, rake } = car.wheel, a = rake * degree, out = [0, Math.sin(a), -Math.cos(a)], up = [0, Math.cos(a), Math.sin(a)];
  return { at: at.map((v, i) => v + reach * out[i] + rise * up[i]), out, up };
}
// A point of the rim at `angle` radians clockwise from the top, as the driver sees it.
export function onRim(car, setting, angle, radius = car.wheel.radius) {
  const { at, up } = rimOf(car, setting), c = radius * Math.cos(angle), s = radius * Math.sin(angle);
  return [at[0] - s, at[1] + c * up[1], at[2] + c * up[2]];
}

// A pedal pressed by a share of its travel: the middle of the pad and its tilt.
export function pedalAt(car, name, press = 0) {
  const { at, tilt, travel = 0, pivot } = car.pedals[name];
  if (!pivot || !travel) return { at, tilt, turn: 0 };
  const y = at[1] - pivot[0], z = at[2] - pivot[1], arm = Math.hypot(y, z), turn = press * travel / arm, way = y < 0 ? -1 : 1, c = Math.cos(turn), s = way * Math.sin(turn);
  // A pedal that hangs swings ahead and up, one that stands on the floor ahead and down.
  return { at: [at[0], pivot[0] + y * c - z * s, pivot[1] + z * c + y * s], tilt: tilt - way * turn / degree, turn: way * turn };
}

// The knob in a gear: 0 is neutral, -1 reverse.
export function gearAt(car, gear = 0) {
  const { at, across, along } = car.gear, k = hand(car);
  if (!gear) return [k * at[0], at[1], at[2]];
  const slot = gear < 0 ? 3 : Math.floor((gear - 1) / 2), ahead = gear < 0 ? -1 : gear % 2 ? 1 : -1;
  // First is always on the driver's far left, whichever side the driver sits on.
  return [k * at[0] + across * (1 - slot), at[1], at[2] + ahead * along];
}

// A point of the driver's door: from the hinge along the leaf, above the road,
// and in from its outer skin. The leaf turns about the upright through the hinge.
export function onDoor(car, open, [along, y, inward = 0]) {
  const { hinge: [x, z] } = car.door, a = open * degree, k = hand(car);
  return [k * (x + along * Math.sin(a) - inward * Math.cos(a)), y, z - along * Math.cos(a) - inward * Math.sin(a)];
}

// The opening as rods [from, to] that a head has to clear: the roof rail, the
// slanting windscreen pillar and the rear pillar, on the inner face of the sill
// and on the outer one.
export function frameOf(car) {
  const k = hand(car), corners = car.opening, rods = [];
  for (const x of [car.half, car.half + car.sill.deep]) for (let i = 1; i < corners.length; i++) {
    const [a, b] = [corners[i - 1], corners[i]];
    rods.push([[k * x, a[1], a[0]], [k * x, b[1], b[0]]]);
  }
  return rods;
}

// The scooter's steering: the axis, and a point of the turned part at an angle.
export function barFrame(scooter) {
  const { at, rake } = scooter.stem, a = rake * degree, axis = [0, Math.cos(a), -Math.sin(a)], t = (scooter.bar.height - at[1]) / axis[1];
  return { at, axis, bar: [0, scooter.bar.height, at[2] + t * axis[2]] };
}

// The blade of the brake lever as a rod, from the bar's middle in the axes of the
// unturned scooter. `pull` 0 is at rest and 1 pulled, the tip .03 closer to the
// grip. The lever turns by `turn` about the upright through `pivot`.
export function leverAt(scooter, pull = 0) {
  const { half, length, lever } = scooter.bar, k = lever === 'left' ? 1 : -1, inner = half - length, pivot = [inner - .025, -.009, .034];
  const from = inner + .004, to = half - .015, turn = pull * Math.asin(.03 / (to - pivot[0])), c = Math.cos(turn), s = Math.sin(turn);
  const point = x => { const along = x - pivot[0], out = .055 - pivot[2]; return [k * (pivot[0] + along * c + out * s), -.012, pivot[2] + out * c - along * s]; };
  return { a: point(from), b: point(to), radius: .006, pivot: [k * pivot[0], pivot[1], pivot[2]], turn: k * turn };
}
