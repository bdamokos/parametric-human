// The elbow that leaves an arm most at ease when both hand and wrist are
// given, and what that posture costs. solveHandChain looks for the least
// effort and lets the upper arm hang, which suits a cup or a door. A hand on
// top of a lid then ends with its palm fully turned down and the wrist folded.
// People let the elbow come out a little until the forearm is nearly in line.
import { armChain } from './hand-ik.mjs';
import { DEG } from './vectors.mjs';

const { rig, request, bodyAxes, circle, bender } = armChain;
const choices = 36;

// Each part counts one at the edge of what everyday tasks use: the wrist 35
// degrees back but only 10 to 15 towards the palm (Brumfield and Champoux
// 1984), 15 to a side, and the forearm 50 from the middle. A relaxed upper arm
// hangs, so lifting it costs from 20 degrees on. Close to the end of its turn
// the forearm stops being a way out.
const price = ({ w, u, strain }, up) => (w.flex / ((w.flex > 0 ? 15 : 35) * DEG)) ** 2 + (w.deviation / (15 * DEG)) ** 2
  + (w.roll / (50 * DEG)) ** 2 + (Math.max(0, Math.acos(Math.max(-1, Math.min(1, -u.dot(up)))) - 20 * DEG) / (20 * DEG)) ** 2
  + (Math.max(0, Math.abs(w.roll) - 75 * DEG) / (5 * DEG)) ** 2 + 200 * (w.excess + strain);

// `arm` is the answer of solveHandChain for the same target.
export function easyElbow(skeleton, side, target, arm) {
  const r = rig(skeleton), g = request(r[side[0]], target), axes = bodyAxes(r);
  g.shoulder = arm.shoulder;
  g.a = arm.shoulder.distanceTo(arm.elbow);
  g.b = arm.elbow.distanceTo(arm.position);
  const at = bender(g, circle(g, arm.position, axes), axes);
  let cost = Infinity, best = 0;
  for (let i = 0; i < choices; i++) {
    const now = price(at(i * 2 * Math.PI / choices), axes.y);
    if (now < cost) [cost, best] = [now, i];
  }
  // Between the samples, so that the elbow does not step along a slow turn.
  const step = 2 * Math.PI / choices, before = price(at((best - 1) * step), axes.y), after = price(at((best + 1) * step), axes.y);
  const bend = before + after - 2 * cost;
  const { elbow } = at((best + (bend > 0 ? (before - after) / (2 * bend) : 0)) * step);
  return { elbow: elbow.clone(), cost };
}
