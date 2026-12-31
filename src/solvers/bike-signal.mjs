// A cyclist looks over the shoulder and holds an arm out before a bend. The fingers
// come off the grip above the brake lever, the arm swings out level with the
// shoulder and finds the grip again before the bicycle leans.
import { Vector3 } from 'three';
import { anglesOf, handModel } from '../shared/hand-model.mjs';
import { handTurn } from './control-grip.mjs';
import { clamp, degree, sign } from './footstep-plan.mjs';

const ease = u => { const x = clamp(u); return x * x * x * (10 + x * (6 * x - 15)); }, bump = u => Math.sin(Math.PI * clamp(u)) ** 2, part = (t, a, b) => ease((t - a) / (b - a)), mix = (a, b, t) => a + (b - a) * t;
// Seconds before the bend: a look back, the arm out, and the hand on the grip again.
const LOOK = [3.7, 3.15, 2.75, 2.2], ARM = [2.9, 1.8, 1.25, .15];
export const SIGNAL = LOOK[0];
const FLAT = { index: { mcp: 4, pip: 5, dip: 3, spread: 1 }, middle: { mcp: 3, pip: 5, dip: 3 }, ring: { mcp: 4, pip: 6, dip: 3 }, pinky: { mcp: 5, pip: 7, dip: 4, spread: -2 }, thumb: { abduct: 14, flex: 4, roll: 7, mcp: 6, ip: 6 } };

// The thumb swings wide from under the bar before the hand lifts.
const WIDE = { ...FLAT, thumb: { abduct: 44, flex: -18, roll: 0, mcp: 0, ip: 0 } };

export const lookBack = (t, { time, side }) => -sign(side) * 58 * degree * part(t, time - LOOK[0], time - LOOK[1]) * (1 - part(t, time - LOOK[2], time - LOOK[3]));
export const armOut = (t, { time }) => { const [a, b, c, d] = ARM; return t < time - (b + c) / 2 ? clamp((t - time + a) / (a - b)) : clamp((time - d - t) / (c - d)); };

export function fitSignal(rig, side, fit) {
  const model = handModel(rig.pelvis.skeleton, side), [flat, wide] = [FLAT, WIDE].map(shape => anglesOf(model, shape, model.rest.map(() => 0))), s = sign(side), back = fit.turn.clone().invert();
  const out = handTurn(model, new Vector3(s, -.04, .1), new Vector3(0, -1, .3));
  // The hand as `hold` takes it: `share` of the way from its place on the grip, with
  // `center` and `turn` of that grip, to the arm held out from `shoulder`.
  const length = (rig[side].forearm.b.position.length() + rig[side].hand.b.position.length()) * rig.scale;
  return (share, { center, turn, pole }, shoulder, facing) => {
    const knuckles = ease(share / .2), tips = ease((share - .08) / .26);
    const into = facing.clone().invert(), home = fit.position.clone().applyQuaternion(turn).add(center), from = home.clone().sub(shoulder).applyQuaternion(into);
    // The fingers open round the bar, the hand lifts off it and comes nearer to the
    // body, then goes round to the side.
    const swing = ease((share - .24) / .76), lift = bump((share - .07) / .57), r = from.length(), reach = mix(r, .91 * length, swing) - .13 * length * bump((share - .18) / .82);
    const across = mix(Math.atan2(from.x, from.z), s * 84 * degree, swing), rise = mix(Math.asin(from.y / r), -3 * degree, swing);
    const wrist = new Vector3(Math.sin(across) * Math.cos(rise), Math.sin(rise), Math.cos(across) * Math.cos(rise)).multiplyScalar(reach).add(new Vector3(0, .05 * lift, 0));
    // Fingers point out along the arm, the palm to the road and a little ahead.
    const orientation = turn.clone().multiply(fit.turn).slerp(facing.clone().multiply(out), swing), bar = orientation.clone().multiply(back);
    const elbow = pole.clone().lerp(new Vector3(s * .25, -.45, -.35).applyQuaternion(facing).add(shoulder), swing);
    return { values: fit.values.map((v, i) => { const { digit, control } = model.angles[i]; return mix(v, mix(wide[i], flat[i], swing), digit !== 'thumb' && /pip|dip/.test(control) ? tips : knuckles); }), turn: bar, center: wrist.applyQuaternion(facing).add(shoulder).sub(fit.position.clone().applyQuaternion(bar)), pole: elbow };
  };
}
