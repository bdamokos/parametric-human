// Walking aids as plain numbers. No Three.js. Metres and kilograms. An aid
// that one hand holds has its origin at the tip on the floor, +Y up through the
// middle of its grip and +Z forwards. A walker has it on the floor below the
// middle of its grips.
//
//   hands    1 for an aid per hand, 2 for a frame between both
//   grip     radius of the handle, and its length
//   elbow    bend of the elbow that its height is set to, in degrees
//   beside   where the tip rests: outwards from below the shoulder, and ahead
//            of the ankles
//   cuff     { angle, below }: how far the forearm tips back from the shaft, in
//            degrees, and the distance of the top of the cuff below the elbow
//   pad      { below }: gap between the pad and the armpit
//   legs     { x, front, rear, splay } of a frame, from its origin
//   patterns gaits that it is used for, the usual one first
const freeze = o => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') freeze(v);
  return Object.freeze(o);
};

export const walkingAids = freeze({
  stick: { label: 'Walking stick', mass: .35, hands: 1, elbow: 27, grip: { radius: .0125, length: .10 }, tip: .0135, shaft: .0095, beside: { out: .075, ahead: .13 },
    patterns: ['with-weaker-leg'] },
  'forearm-crutch': { label: 'Forearm crutch', mass: .6, hands: 1, elbow: 28, grip: { radius: .015, length: .115 }, tip: .019, shaft: .011, cuff: { angle: 17, below: .038 }, beside: { out: .12, ahead: .13 },
    patterns: ['two-point', 'four-point', 'three-point', 'swing-to', 'swing-through'] },
  'axillary-crutch': { label: 'Axillary crutch', mass: .9, hands: 1, elbow: 28, grip: { radius: .016, length: .105 }, tip: .020, shaft: .0125, pad: { below: .045 }, beside: { out: .15, ahead: .13 },
    patterns: ['three-point', 'swing-to', 'swing-through', 'two-point', 'four-point'] },
  walker: { label: 'Pickup walker', mass: 2.6, hands: 2, elbow: 28, grip: { radius: .0165, length: .13 }, tip: .016, shaft: .0127, x: .245, beside: { out: 0, ahead: .12 },
    legs: { x: .285, front: .33, rear: -.10 }, patterns: ['step-to'] },
});

// The word for the usual kind.
const usual = { crutches: 'forearm-crutch' };

export function readAid(name) {
  const aid = usual[name] ?? name;
  const base = typeof aid === 'string' ? walkingAids[aid] && { type: aid, ...walkingAids[aid] } : aid;
  if (!base) throw RangeError('Unknown walking aid ' + aid);
  if (!(base.grip?.radius > 0) || !base.beside || ![1, 2].includes(base.hands)) throw TypeError('Expected a walking aid with grip, beside and hands');
  return base;
}
