// How somebody stands against a heavy door: one foot well ahead of the other, and
// the whole body behind the push or hanging back from the pull. Lies over the
// steps of planDoor(): each foot takes its new place in the air, on the step that
// brings it to the door, and leaves it with the next step. In the frame of the
// door, where +Z goes through it. Method: docs/doors.md.
import { Quaternion, Vector3 } from 'three';
import { frameOf, leafIn, signsOf } from '../shared/door-geometry.mjs';
import { rigFor, sides } from './locomotion-rig.mjs';
import { ease } from './motion-regions.mjs';
import { table } from './rolling.mjs';

const HZ = 60, degree = Math.PI / 180;
// Forces as a share of the weight: nobody braces against less than LIGHT. Then
// the feet come up to APART metres apart, for a leg of 0.82 m.
const LIGHT = .055, GROWS = .055, FULL = .02, APART = .42, REFERENCE = .82;
// Degrees that the trunk leans for a push and hangs back in a pull, at once and for
// each metre by which the weight has to be off the feet.
const LEAN = { push: [10, 60, 24], pull: [1, 45, 10] };
// Shares of the weight in trunk, head and arms, and how far up from the hips to the neck.
const UPPER = .678, HIGH = .6, THIGHS = .6;
// How much of the lean the hips, the back, the neck and the head turn with.
export const BENDS = { hips: .6, spine: 1.1, neck: .5, head: .1 };

const at = bone => bone.getWorldPosition(new Vector3()), mix = (a, b, u) => a + (b - a) * u;
const soft = (x, round) => x / round > 30 ? x : round * Math.log1p(Math.exp(x / round));
const bonesOf = human => ({ left: [human.bones.foot_l, human.bones.ball_l], right: [human.bones.foot_r, human.bones.ball_r] });

// The seconds in which a foot is in the air.
function swingsOf(places, from) {
  const speed = places.map((p, i) => HZ * p.distanceTo(places[Math.max(0, i - 1)])), swings = [];
  for (let i = 0; i < speed.length; i++) if (speed[i] > .25) {
    let a = i, b = i;
    while (a > 0 && speed[a - 1] > .04) a--;
    while (b < speed.length - 1 && speed[b] > .04) b++;
    const last = swings.at(-1);
    if (last && from + a / HZ < last[1] + .06) last[1] = from + b / HZ;
    else swings.push([from + (a - 1) / HZ, from + b / HZ]);
    i = b;
  }
  return swings;
}

/** `share` is the force that frees the door over what the person weighs. Gives null for a light door. */
export function planBrace(human, plan, share, legLength, pose) {
  if (share <= LIGHT) return null;
  const { spec: door, events: e } = plan, { h, s } = signsOf(door), size = legLength / REFERENCE, inward = frameOf(door).invert(), feet = bonesOf(human);
  const from = Math.max(0, e.grasp - 1.4), count = Math.ceil((Math.min(plan.duration, e.release + 1.4) - from) * HZ), track = { left: [], right: [] };
  for (let i = 0; i <= count; i++) {
    pose(from + i / HZ);
    for (const side in feet) track[side].push(feet[side].map(bone => at(bone).applyMatrix4(inward)));
  }
  const legs = Object.entries(track).map(([side, places]) => {
    const swings = swingsOf(places.map(([ankle]) => ankle), from), comes = swings.findLast(([, down]) => down <= e.grasp + .02), goes = swings.find(([up]) => up >= e.grasp - .02);
    return { side, places, swings, comes, goes };
  });
  if (legs.some(({ comes, goes }) => !comes || !goes)) return null;
  // The foot that steps on first is the one that stands behind.
  const [behind, before] = legs.sort((a, b) => a.goes[0] - b.goes[0]), apart = size * APART * (1 - Math.exp((LIGHT - share) / GROWS));
  // A push needs room to lean. In a pull the front foot comes near the door, as far as
  // the wall and the leaf that comes closer leave room for it.
  const fits = by => {
    for (let t = before.comes[1]; t < before.goes[0]; t += 1 / 30) {
      const [ankle, ball] = before.places[Math.min(count, Math.max(0, Math.round((t - from) * HZ)))], tip = ball.clone().add(ball.clone().sub(ankle).setY(0).setLength(.09 * size)), leaf = leafIn(door, plan.door(t).angle).invert(), round = .055 * size;
      for (const p of [ankle, ball, tip]) {
        const q = p.clone().setZ(p.z + by);
        if (q.z + round > -door.wall / 2 - .01) return false;
        q.applyMatrix4(leaf);
        if (-h * q.x > -round && -h * q.x < door.width + round && q.z > -round && q.z < door.thickness + round) return false;
      }
    }
    return true;
  };
  let ahead = (s > 0 ? -.2 : .5) * apart;
  while (s < 0 && ahead > 0 && !fits(ahead)) ahead = Math.max(0, ahead - .01);
  Object.assign(before, { by: ahead });
  Object.assign(behind, { by: ahead - apart });
  const shift = Object.fromEntries(legs.map(({ side, by, comes, goes }) => [side, t => by * ease((t - comes[0]) / (comes[1] - comes[0])) * (1 - ease((t - goes[0]) / (goes[1] - goes[0])))]));
  // What takes the load: the ball of the rear foot in a push, in a pull the heel of the
  // front one and a share on the other, which steps back as the door comes.
  const under = Array.from({ length: count + 1 }, (_, i) => {
    const t = from + i / HZ, stands = legs.map(({ side, places, swings }) => {
      const near = Math.min(...swings.map(([up, down]) => t < up ? up - t : t > down ? t - down : 0));
      return { z: places[i][s > 0 ? 1 : 0].z + shift[side](t), load: ease(near / .14) };
    });
    const best = s * Math.min(...stands.map(({ z }) => s * z)), weights = stands.map(({ z, load }) => (load + 1e-6) * Math.exp(-Math.abs(z - best) / (.07 * size)) + (s > 0 ? 0 : .4));
    return stands.reduce((sum, { z }, k) => sum + z * weights[k], 0) / (weights[0] + weights[1]);
  }), read = table(under, 1 / HZ);
  return { amount: 1 - Math.exp((LIGHT - share) / FULL), apart, shift, before: before.side, under: t => read(t - from), size, rig: rigFor(human.skeleton) };
}

/**
 * The lean of the trunk and the way of the hips for a pose of the light plan.
 * `press` from 0 to 1 is how much the person is in it, `need` how far the weight has
 * to be ahead of the feet to hold the force, in metres. `arms` lists what the hands
 * hold, `usual` the lean and the hips as they would be without a brace.
 */
export function braced(human, brace, door, { angle, own, under, press, need, arms, usual, way }) {
  const { s } = signsOf(door), frame = frameOf(door), inward = frame.clone().invert(), { pelvis, neck_01: neck, head } = human.bones, through = new Vector3(0, 0, 1).transformDirection(frame);
  const flat = way.clone().lerp(through, press).setY(0).normalize(), across = new Vector3(0, 1, 0).cross(flat).normalize(), feet = bonesOf(human);
  const hips = at(pelvis), back = at(neck).sub(hips), length = back.length(), tilt = Math.atan2(back.dot(flat), back.y), z = p => p.clone().applyMatrix4(inward).z;
  const shift = { left: brace.shift.left(own), right: brace.shift.right(own) }, base = mix(shift.left, shift.right, brace.before === 'left' ? .4 : .6);
  const [first, more, most] = LEAN[door.opens], wish = s * degree * Math.min(most, first + more * Math.max(0, s * need));
  let turn = wish - tilt;
  // Where the weight is now, and what the lean does to it.
  const middle = (z(at(feet.left[0])) + z(at(feet.right[0]))) / 2, low = 1 - UPPER, now = low * mix(middle, z(hips), THIGHS) + UPPER * (z(hips) + HIGH * back.dot(through));
  const gain = UPPER + low * THIGHS, shifted = under + need - now - low * (1 - THIGHS) * base, leaning = angle => UPPER * HIGH * length * (Math.sin(tilt + angle) - Math.sin(tilt));
  const bound = by => Math.min(.05, Math.max(-.3 * brace.size, by));
  let by = mix(base + usual.hips, bound((shifted - leaning(turn)) / gain), press);
  // For a push the trunk leans as the hand comes to the door, for a pull once the hand has it.
  const coming = s > 0 ? 1 - (1 - press) * (1 - .8 * brace.amount * Math.max(0, ...arms.map(({ early }) => early))) : press;
  turn = mix(usual.lean, turn, coming);
  const turned = (p, angle) => p.clone().sub(hips).applyAxisAngle(across, angle).add(hips);
  if (s > 0) {
    // The face stays off the leaf.
    const leaf = frame.clone().multiply(leafIn(door, angle)), out = new Vector3(0, 0, 1).transformDirection(leaf), face = turned(at(head), turn).addScaledVector(flat, by).addScaledVector(out, .15 * brace.size).applyMatrix4(leaf.invert()), { h } = signsOf(door);
    const free = -door.thickness - face.z - .05 + .6 * ease((-h * face.x - door.width - .08) / .15);
    by -= press * soft(-free, .02);
  }
  // How far the hips come down for legs of this length, and to bend the knees.
  const { rig } = brace, bend = BENDS.hips * coming * turn, legs = sides.map(side => ({ top: turned(at(rig[side].hip.b), bend), foot: at(rig[side].foot.b).addScaledVector(through, shift[side]), long: .997 * (rig[side].a + rig[side].b) }));
  const down = by => Math.max((s > 0 ? .035 : .045) * brace.size * press, ...legs.map(({ top, foot, long }) => {
    const { x, y, z } = top.clone().addScaledVector(flat, by).sub(foot);
    return y - Math.sqrt(Math.max(.04, long ** 2 - x * x - z * z));
  }));
  // The shoulders stay within reach of what the hands hold.
  const holds = arms.filter(({ early }) => early > 0).map(({ side, early, shoulder, elbow, position }) => ({ early, from: turned(shoulder, turn).sub(position), reach: (s > 0 ? .985 : .995) * (shoulder.distanceTo(elbow) + elbow.distanceTo(at(human.bones['hand_' + side[0]]))) }));
  let closer = 0;
  for (let i = 0; holds.length && i < 6; i++) {
    const low = down(by + closer);
    closer += (Math.max(...holds.map(({ early, from, reach }) => {
      const now = from.clone().addScaledVector(flat, by).setY(from.y - low), along = now.dot(flat);
      return early * soft(-along - Math.sqrt(Math.max(1e-4, along ** 2 - now.lengthSq() + reach ** 2)), s > 0 ? .015 : .008);
    })) - closer) * .7;
  }
  return { flat, across, turn, bend, coming, hips: by + closer, drop: down(by + closer), shift, through };
}
export const turnAbout = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);
