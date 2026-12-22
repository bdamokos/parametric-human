// Walking aids as plain numbers. No Three.js. Metres and kilograms. An aid
// that one hand holds has its origin at the tip on the floor, +Y up through the
// middle of its grip and +Z forwards. A walker has it on the floor below the
// middle of its grips.
//
//   schema   number of the format
//   mass, com, size    at the usual height: size is [width, height, depth]
//   feet     { r, at }: radius of the rubber tips and where they stand
//   support  what it takes to lean on it:
//     hands    1 for an aid per hand, 2 for a frame between both
//     grip     radius of the handle, its length, and x of the left one of a frame
//     shaft    radius of the tube
//     elbow    bend of the elbow that its height is set to, in degrees
//     beside   where the tip rests: outwards from below the shoulder, and ahead
//              of the ankles
//     cuff     { angle, below }: how far the forearm tips back from the shaft, in
//              degrees, and the distance of the top of the cuff below the elbow
//     pad      { below }: gap between the pad and the armpit
//     patterns gaits that it is used for, the usual one first
//   extensions    anything of your own, by owner. It stays on every record that
//            is made from this one.
const freeze = o => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') freeze(v);
  return Object.freeze(o);
};

export const walkingAids = freeze({
  stick: {
    schema: 1, id: 'stick', label: 'Walking stick', mass: .35, com: [0, .55, 0], size: [.035, .9, .13], feet: { r: .0135, at: [[0, 0, 0]] },
    support: { hands: 1, grip: { radius: .0125, length: .10 }, shaft: .0095, elbow: 27, beside: { out: .075, ahead: .13 }, patterns: ['with-weaker-leg'] },
  },
  'forearm-crutch': {
    schema: 1, id: 'forearm-crutch', label: 'Forearm crutch', mass: .6, com: [0, .65, -.01], size: [.1, 1.12, .2], feet: { r: .019, at: [[0, 0, 0]] },
    support: { hands: 1, grip: { radius: .015, length: .115 }, shaft: .011, elbow: 28, cuff: { angle: 17, below: .038 }, beside: { out: .12, ahead: .13 },
      patterns: ['two-point', 'four-point', 'three-point', 'swing-to', 'swing-through'] },
  },
  'axillary-crutch': {
    schema: 1, id: 'axillary-crutch', label: 'Axillary crutch', mass: .9, com: [0, .75, 0], size: [.05, 1.35, .2], feet: { r: .020, at: [[0, 0, 0]] },
    support: { hands: 1, grip: { radius: .016, length: .105 }, shaft: .0125, elbow: 28, pad: { below: .045 }, beside: { out: .15, ahead: .13 },
      patterns: ['three-point', 'swing-to', 'swing-through', 'two-point', 'four-point'] },
  },
  walker: {
    schema: 1, id: 'walker', label: 'Pickup walker', mass: 2.6, com: [0, .5, .1], size: [.6, .9, .46],
    feet: { r: .016, at: [[.285, 0, .33], [-.285, 0, .33], [.285, 0, -.10], [-.285, 0, -.10]] },
    support: { hands: 2, grip: { radius: .0165, length: .13, x: .245 }, shaft: .0127, elbow: 28, beside: { out: 0, ahead: .12 }, patterns: ['step-to'] },
  },
});

// The word for the usual kind.
const usual = { crutches: 'forearm-crutch' };

export function readAid(name) {
  const aid = typeof name === 'string' ? walkingAids[usual[name] ?? name] : name;
  if (!aid) throw RangeError('Unknown walking aid ' + name);
  const { schema, support } = aid;
  if (schema !== 1) throw RangeError('Expected a walking aid with schema 1');
  if (!support) throw TypeError((aid.label ?? aid.id ?? 'This aid') + ' has no `support` to lean on');
  if (!(support.grip?.radius > 0) || !support.beside || ![1, 2].includes(support.hands)) throw TypeError('Expected support with grip, beside and hands');
  if (support.hands === 2 && !(support.grip.x > 0 && aid.feet?.at?.length > 2)) throw TypeError('Expected a frame with support.grip.x and feet.at');
  return aid;
}
