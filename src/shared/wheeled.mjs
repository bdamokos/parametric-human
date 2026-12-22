// Things on wheels that a person pushes, as plain numbers. No Three.js.
// Metres and kilograms. The origin is on the floor, +Z is the way it rolls and
// +X its left. `x` values are half distances from the middle plane.
//
//   model    its light model in props/wheeled.mjs
//   fixed    the pair of wheels that cannot swivel: { x, z, r }
//   rims     handrims on the fixed wheels: { x, r, tube }, tube is its radius
//   casters  the swivelling pair: { x, z, r, trail }, z at the kingpin
//   handles  { type: 'grips' | 'bar', x, y, z, radius, pitch }. Grips point
//            along Z, a bar runs along X. y and z are at the middle of the grip.
//            `half` is half the length of a bar, x is where a hand holds it.
//            `range` marks an adjustable height and `fit` what it is set to:
//            'wrist' of a hanging arm, or 'elbow'.
//   elbow    comfortable elbow bend when it rolls along, in degrees
//   rolling  resistance on a smooth hard floor, as a share of the weight
//   pace     usual speed behind it, as a share of a free walk
//   inside   true where people walk between the wheels
//   brake    'hand' for levers under the grips
//   solid    boxes that feet and shins keep out of: [[x, y, z], [x, y, z]]
//   seat     { position, back, facing } for a person, `facing` in radians.
//            `arms` { x, y, z } is the front end of the top of an armrest
//   lever    where a foot tips it: the top of the frame tube behind the axle, or
//            the axle bar of a pram
//   lean     share of the pusher's weight that rests on the handles
const both = (a, b) => [[a, b], [[-b[0], a[1], a[2]], [-a[0], b[1], b[2]]]];
const freeze = o => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') freeze(v);
  return Object.freeze(o);
};

export const wheeledThings = freeze({
  // A self-propelled chair with 610 mm wheels, sized after a CC0 model.
  wheelchair: {
    label: 'Manual wheelchair', mass: 17, com: [0, .45, -.03], size: [.63, .96, 1.02],
    fixed: { x: .269, z: -.175, r: .305 }, rims: { x: .3045, r: .2595, tube: .0105 }, casters: { x: .229, z: .182, r: .075, trail: .04 },
    handles: { type: 'grips', x: .206, y: .941, z: -.344, radius: .0165 }, elbow: 40, pace: .9, rolling: .015,
    solid: [...both([.235, 0, -.48], [.315, .61, .13]), ...both([.185, .04, -.461], [.227, .29, -.23]), [[-.2, .1, -.1], [.2, .47, .2]]],
    seat: { position: [0, .49, 0], back: [0, .64, -.22], feet: [.089, .09, .424], width: .44, depth: .42, arms: { x: .254, y: .72, z: .08 } },
    lever: { x: .206, y: .252, z: -.295 },
  },
  // A carrycot on a folding chassis.
  pram: {
    label: 'Pram', model: 'pram', mass: 13, payload: 8, com: [0, .62, .02], size: [.6, 1.1, 1.0],
    fixed: { x: .27, z: -.24, r: .15 }, casters: { x: .2, z: .34, r: .1, trail: .045 },
    handles: { type: 'bar', x: .165, half: .24, y: 1.03, z: -.52, radius: .016, range: [.94, 1.1], fit: 'elbow' }, rolling: .013,
    solid: [...both([.235, 0, -.39], [.305, .3, -.09]), [[-.27, .12, -.27], [.27, .19, -.21]]],
    lever: { x: .1, y: .162, z: -.245 },
  },
  // The same chassis with a forward-facing seat.
  pushchair: {
    label: 'Pushchair', model: 'pushchair', mass: 12, payload: 0, com: [0, .52, 0], size: [.6, 1.08, .95],
    fixed: { x: .27, z: -.24, r: .15 }, casters: { x: .2, z: .34, r: .1, trail: .045 },
    handles: { type: 'bar', x: .165, half: .24, y: 1.03, z: -.52, radius: .016, range: [.94, 1.1], fit: 'elbow' }, rolling: .013,
    solid: [...both([.235, 0, -.39], [.305, .3, -.09]), [[-.27, .12, -.27], [.27, .19, -.21]]],
    seat: { position: [0, .5, .02], back: [0, .72, -.13], feet: [.07, .2, .3], width: .32, depth: .22 },
    lever: { x: .1, y: .162, z: -.245 },
  },
  // Four wheels, a seat to rest on and brake levers under the grips.
  rollator: {
    label: 'Rollator', model: 'rollator', mass: 7, com: [0, .45, .02], size: [.6, .9, .73],
    fixed: { x: .26, z: -.27, r: .1 }, casters: { x: .25, z: .24, r: .1, trail: .04 },
    handles: { type: 'grips', x: .235, y: .88, z: -.2, radius: .0165, range: [.76, 1.0], fit: 'wrist' }, elbow: 27, brake: 'hand', inside: true, pace: .72, rolling: .014, lean: .15,
    solid: [...both([.22, 0, -.37], [.3, .5, .3]), [[-.2, .5, -.02], [.2, .62, .26]], [[-.24, .1, .16], [.24, .5, .3]]],
    seat: { position: [0, .55, .1], back: [0, .8, .3], width: .4, depth: .22, facing: Math.PI },
  },
});

const positive = (v, name) => {
  if (!(Number.isFinite(v) && v > 0)) throw RangeError('Expected a positive ' + name);
  return v;
};

// A record by name, or your own, checked and with its defaults filled in.
export function readThing(thing) {
  const base = typeof thing === 'string' ? wheeledThings[thing] : thing;
  if (!base) throw RangeError('Unknown wheeled thing ' + thing);
  if (base.ready) return base;
  const { fixed, casters, handles } = base;
  if (!fixed || !handles || !['grips', 'bar'].includes(handles.type)) throw TypeError('Expected fixed wheels and handles of type grips or bar');
  positive(base.mass, 'mass');
  for (const key of ['x', 'r']) positive(fixed[key], 'fixed.' + key);
  for (const key of ['x', 'y', 'radius']) positive(handles[key], 'handles.' + key);
  if (casters) for (const key of ['x', 'r', 'trail']) positive(casters[key], 'casters.' + key);
  if (![fixed.z, handles.z, casters?.z ?? 0].every(Number.isFinite)) throw TypeError('Expected finite wheel and handle positions');
  return { com: [0, .5, 0], solid: [], payload: 0, rolling: .015, lean: 0, elbow: 50, pace: 1, ...base, ready: true };
}
