// Head, eyes and trunk come to meet a hand by a `nod` in degrees. `now` says how
// far each has come, from 0 to 1.
// Once the hand is there the eyes are back on what they looked at.
const arrived = { head: 1, trunk: 1, rest: 1, eyes: 0 };
export function meetHand(entry, nod, side, now = arrived) {
  if (!nod || !now) return entry;
  const { gaze, eyes, joints = {} } = entry, { pitch = 0, tilt = 0, rest = 0, lean = 0, twist = 0 } = nod, sign = side === 'l' ? 1 : -1;
  const plus = (from = {}, more) => ({ ...from, ...Object.fromEntries(Object.entries(more).map(([key, x]) => [key, (from[key] ?? 0) + x])) });
  const add = from => plus(from, { pitch: now.head * pitch + now.rest * rest, tilt: now.head * sign * tilt });
  const out = { ...entry, joints: { ...joints } };
  if (lean || twist) out.joints.spine = plus(joints.spine, { lean: now.trunk * lean, twist: -now.trunk * sign * twist });
  // Eyes that look at something stay on it.
  if (nod.eyes && now.eyes && !gaze) out.eyes = plus(eyes, { pitch: now.eyes * nod.eyes });
  if (gaze && (gaze.headWeight ?? (joints.head || joints.neck ? 0 : 1)) > 0) {
    const aim = Array.isArray(gaze) || gaze.isVector3 ? { target: gaze } : gaze;
    out.gaze = { ...aim, headOffset: add(aim.headOffset) };
  } else out.joints.head = add(joints.head);
  return out;
}
