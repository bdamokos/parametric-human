// Lets everybody in a crowd turn the head while their clip goes on. The neck
// and the head turn about their own joints in the pose that was baked, before
// the clip carries them, so a double and its full figure look the same way.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { createRandom, mixSeed } from '../population/math.mjs';
import { clamp, smoothstep as smooth } from '../solvers/vectors.mjs';

// Part of the way that the neck goes, and how far heads turn and nod, in radians.
const byNeck = .4, most = [1.2, .6];

// Where neck and head sit and how they are turned, in the pose they are baked in.
export function restOf({ neck_01: neck, head }) {
  if (!neck || !head) return null;
  const [low, high] = [neck, head].map(bone => ({ at: bone.getWorldPosition(new Vector3()).toArray(), turn: bone.getWorldQuaternion(new Quaternion()).toArray() }));
  return { neck: low, head: high };
}

// How far each joint goes along with neck and head, in pairs. `bones` are those
// that the joints grew out of and `heights` how high up they carry something.
// Hair stays behind a little more the lower down the back it hangs.
export function alongOf({ neck }, bones, heights) {
  const share = new Float32Array(2 * bones.length);
  bones.forEach((bone, j) => {
    let up = bone;
    while (up && up.name !== 'head' && up.name !== 'neck_01') up = up.parent;
    if (up) share.fill(clamp(1 + (heights[j] - neck.at[1]) / .25, 0, 1), 2 * j, 2 * j + (up.name === 'head' ? 2 : 1));
  });
  return share;
}

const euler = new Euler(0, 0, 0, 'YXZ'), way = new Matrix4(), step = new Matrix4(), centre = new Vector3();
const within = look => look.map((angle, k) => clamp(angle, -most[k], most[k]));
const about = ({ at }, turn, nod, out) => {
  centre.fromArray(at);
  return out.makeRotationFromEuler(euler.set(nod, turn, 0)).setPosition(centre.clone().sub(centre.applyMatrix4(out)));
};

// Turn the heads in `out`, joint matrices of 3 x 4 by rows from `o` on.
export function turnDouble(looks, look, out, o) {
  if (!looks || !look[0] && !look[1]) return;
  const [turn, nod] = within(look), { neck, head, share } = looks, row = [0, 0, 0, 0];
  for (let j = 0; j < share.length / 2; j++) {
    const a = byNeck * share[2 * j], b = (1 - byNeck) * share[2 * j + 1];
    if (!a && !b) continue;
    const { elements: e } = about(neck, a * turn, a * nod, way).multiply(about(head, b * turn, b * nod, step));
    for (let r = o + 12 * j; r < o + 12 * j + 12; r += 4) {
      for (let c = 0; c < 4; c++) row[c] = out[r] * e[4 * c] + out[r + 1] * e[4 * c + 1] + out[r + 2] * e[4 * c + 2] + (c === 3 ? out[r + 3] : 0);
      for (let c = 0; c < 4; c++) out[r + c] = row[c];
    }
  }
}

const bend = new Quaternion(), swing = new Quaternion(), own = new Quaternion();
// The same for the full figure, after its clip has posed it. A double keeps no
// joint for the neck, so there all of the turn comes before what the clip does
// to the head. On the figure the head makes up for the difference.
export function turnFigure({ neck_01: neck, head }, looks, look) {
  if (!looks || !look[0] && !look[1]) return;
  const [turn, nod] = within(look), at = (rest, part, out) => out.setFromEuler(euler.set(part * nod, part * turn, 0)).multiply(own.fromArray(rest.turn)).premultiply(own.invert());
  // Both parts as seen from the neck, and the neck's again as seen from the head.
  at(looks.neck, byNeck, bend);
  neck.quaternion.multiply(bend);
  head.quaternion.premultiply(bend.invert()).multiply(at(looks.head, byNeck, swing)).multiply(at(looks.head, 1 - byNeck, swing));
}

// What turns a member's eyes to a point in the crowd's own space, as far as a
// neck goes: `member.look = towards(member, point)`. Whoever goes by and on
// behind the back is let go, and the head comes round to the front again.
export function towards({ position, heading, person }, { x, y, z }) {
  const [dx, dy, dz] = [x - position.x, y - position.y - .93 * person.height, z - position.z], turn = Math.atan2(dx, dz) - heading, side = Math.atan2(Math.sin(turn), Math.cos(turn));
  const share = 1 - smooth((Math.abs(side) - 1.7) / 1.1);
  return within([side, -Math.atan2(dy, Math.hypot(dx, dz))]).map(angle => share * angle);
}

// Where somebody on their own way looks at a moment: ahead and a little down,
// with a glance to one side now and then. The same for the same seed and time.
const round = 4.5;
export function glance(seed, seconds) {
  const wander = createRandom(seed), a = 6 * wander(), b = 6 * wander();
  let turn = .05 * Math.sin(.9 * seconds + a), nod = .05 + .03 * Math.sin(.6 * seconds + b);
  // A glance ends in the round it begins in.
  const at = Math.floor(seconds / round + a), random = createRandom(mixSeed(seed, at)), now = seconds - (at - a) * round;
  if (random() < .6) {
    const begin = .3 + 1.2 * random(), hold = .5 + 1.1 * random(), side = random() < .5 ? -1 : 1, far = .35 + .55 * random(), share = smooth((now - begin) / .4) * (1 - smooth((now - begin - .4 - hold) / .6));
    turn += side * far * share;
    nod += (.12 * random() - .08) * share;
  }
  return [turn, nod];
}
