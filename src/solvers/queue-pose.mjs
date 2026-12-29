// Pose a figure as one of the people of a queue, with the case they roll and
// with what happens when a heel is clipped.
import { Quaternion, Vector3 } from 'three';
import { adultsOnly } from '../shared/grown.mjs';
import { solveArmClearance } from '../shared/arm-clearance.mjs';
import { motionStates } from '../shared/cloth.mjs';
import { clipAt, palmAt } from './clip.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { poseLeg, rigFor, sides } from './locomotion-rig.mjs';
import { holdOn } from './meeting-aids.mjs';
import { createMeetingActor, describeWalker, lookTo, turn } from './meeting-pose.mjs';
import { restShoulders } from './push.mjs';
import { besideHand, caseThing, holdHandle, rollCasters } from './queue-case.mjs';
import { trackAt, walkAt, whileThere } from './track.mjs';
import { peekAt, waitAt } from './waiting.mjs';

const up = new Vector3(0, 1, 0), spine = ['spine_01', 'spine_02', 'spine_03'], sign = side => (side === 'left' ? 1 : -1);
const at = bone => bone.getWorldPosition(new Vector3());

// How far behind the ankle clothes and shoes reach at the height of a toe cap,
// in metres, for somebody who stands upright at the origin.
function hemOf({ bones, lod }) {
  const point = new Vector3(), { z } = at(bones.foot_l);
  let back = 0;
  for (const mesh of lod[0]) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    mesh.localToWorld(mesh.getVertexPosition(i, point));
    if (point.y < .1) back = Math.min(back, point.z - z);
  }
  return back;
}

/**
 * Who somebody is for `planQueue` and `planPassing`: all that `describeWalker`
 * takes, `rolls`, a case that stands beside one `hand`, such as `spinnerCase`,
 * and `leans`, how far they lean out to look past the line, from 0 to 2.
 */
export function describeQueuer(human, outline, { rolls, hand = 'right', leans = 1.6, ...given } = {}) {
  if (!(leans >= 0 && leans <= 2)) throw RangeError('Expected `leans` from 0 to 2');
  if (rolls) {
    if (given.pulls || given.pushes || given.carries || given.uses || given.rider) throw RangeError('`rolls` goes with nothing else in the hands');
    if (!rolls.wheels?.casters || !rolls.pull) throw TypeError('`rolls` is the record of a case on four casters, such as spinnerCase');
  }
  adultsOnly(human, 'Queue actors');
  const person = { hem: hemOf(human), leans, ...given };
  if (!rolls) return describeWalker(human, outline, { ...person, ...(person.pulls || person.carries || person.uses) && { hand } });
  return { ...describeWalker(human, outline, { ...person, ...besideHand(outline, rolls, hand) }), hand };
}

// Hips, trunk and legs of somebody who is taken by surprise, on top of the pose
// they stand in. Feet that stay keep their place to the last bit.
function moveBody(human, move, plan) {
  const { bones, skeleton } = human, rig = rigFor(skeleton), yaw = plan.targetYaw, left = new Vector3(Math.cos(yaw), 0, Math.sin(yaw)), ahead = new Vector3(-Math.sin(yaw), 0, Math.cos(yaw)), feet = {};
  for (const side of sides) {
    const { x, y, z, pitch } = move.feet[side];
    feet[side] = { ankle: at(rig[side].foot.b).addScaledVector(left, x).addScaledVector(ahead, z).addScaledVector(up, y), yaw: plan.feet[side].yaw, pitch, toeBend: 0 };
  }
  const { pelvis } = bones, hips = at(pelvis), stay = at(rig[move.stay].foot.b).sub(hips).dot(left), { x = 0, y, z, turn: angle } = move.hips;
  hips.addScaledVector(left, x + .55 * move.over * stay).addScaledVector(ahead, z).addScaledVector(up, y);
  pelvis.position.copy(pelvis.parent.worldToLocal(hips));
  pelvis.updateWorldMatrix(true, true);
  if (angle) turn(pelvis, angle);
  // Turning back over a long catch step can put the standing ankle out of
  // reach. Let the hips yield before solving either knee.
  if (move.part === 'front') {
    let lower = 0;
    for (const side of sides) {
      const leg = rig[side], span = at(leg.hip.b).sub(feet[side].ankle), reach = .9999 * (leg.a + leg.b);
      lower = Math.max(lower, span.y - Math.sqrt(Math.max(0, reach ** 2 - span.x ** 2 - span.z ** 2)));
    }
    if (lower > 0) {
      pelvis.position.copy(pelvis.parent.worldToLocal(at(pelvis).addScaledVector(up, -lower)));
      pelvis.updateWorldMatrix(true, true);
    }
  }
  // About the left, a trunk that leans forward turns the way `turn` calls negative.
  for (const name of spine) {
    if (move.twist) turn(bones[name], move.twist / spine.length);
    turn(bones[name], -move.lean / spine.length, left);
    if (move.tilt) turn(bones[name], move.tilt / spine.length, ahead);
  }
  // The face stays level while the trunk leans.
  for (const name of ['neck_01', 'head']) turn(bones[name], .4 * move.lean, left);
  for (const side of sides) poseLeg(rig[side], { ...feet[side], hip: at(rig[side].hip.b) }, yaw);
  return { left, ahead, yaw };
}

// Arms go out for balance, as far as nothing holds them.
function balanceArms({ bones }, move, { left }, hands, chest) {
  const front = new Vector3(-Math.sin(chest), 0, Math.cos(chest));
  for (const side of sides) {
    const k = sign(side), s = side[0], share = hands[side] ?? 1;
    turn(bones['clavicle_' + s], -k * move.shrug * share, front);
    if (!share) continue;
    // The arm opposite the catching foot comes forward, the other opens out.
    const across = move.part === 'front' && side === move.stay;
    turn(bones['upperarm_' + s], -k * move.out * share * (across ? .55 : 1), front);
    if (across) turn(bones['upperarm_' + s], .6 * move.out * share, left);
    turn(bones['lowerarm_' + s], move.bend * share * (move.part === 'front' && !across ? .6 : 1), left);
  }
}

const armOf = ({ bones }, side) => {
  const list = [];
  bones['clavicle_' + side[0]].traverse(bone => { if (bone.isBone) list.push(bone); });
  return list;
};

// An open palm beside the ribs, turned up and out a little. Solved once on the
// upright figure and kept as turns of the joints, so it goes along with the trunk.
function openPalm(human, side, outline) {
  human.setPose({ surfaceY: 0, root: { x: 0, z: 0, yaw: 0 } });
  human.root.updateMatrixWorld(true);
  const { bones, skeleton } = human, k = sign(side), size = Math.min(1, outline.head.high / 1.5), { out, ahead } = palmAt(outline), arm = armOf(human, side), hip = at(bones.pelvis), shoulder = at(bones['upperarm_' + side[0]]);
  restShoulders(skeleton);
  const fingerDir = new Vector3(.5 * k, .22, .84).normalize(), palmNormal = new Vector3(-.1 * k, .93, .1);
  palmNormal.addScaledVector(fingerDir, -palmNormal.dot(fingerDir)).normalize();
  solveHandChain(skeleton, side, { position: new Vector3(hip.x + k * out, shoulder.y - .27 * size, hip.z + ahead), palmNormal, fingerDir, grasp: { type: 'open_support', amount: .75 }, elbowPole: shoulder.clone().add(new Vector3(.18 * k, -.4, -.3)) }, { spine: false });
  const turns = arm.map(bone => bone.quaternion.clone());
  return weight => {
    arm.forEach((bone, i) => bone.quaternion.slerp(turns[i], weight));
    bones.spine_03.updateWorldMatrix(false, true);
  };
}

// Hips that go along with a look past the line, over feet that stay.
const still = { x: 0, y: 0, z: 0, pitch: 0 }, shifted = x => ({ feet: { left: still, right: still }, stay: 'left', over: 0, hips: { x, y: -.1 * Math.abs(x), z: 0, turn: 0 }, twist: 0, lean: 0, tilt: 0 });

// A blink, a wince that lets go, and a sorry smile, by the keys of facial-expression.mjs.
const faceOf = ({ blink, wince, smile }) => ({
  blink, expr_brow_furrow: .45 * wince * (1 - smile), expr_inner_brow_raise: .5 * smile + .25 * wince, expr_lid_tighten: .35 * wince, expr_lip_stretch: .3 * wince,
  expr_smile_social_l: .42 * smile, expr_smile_social_r: .42 * smile, expr_lip_press: .25 * smile,
});

/**
 * Draw `human` as the person `track` of a queue: everything `createMeetingActor`
 * does, a hand on the case that they roll, and both sides of a clipped heel from
 * `planClip`. `people` are all tracks of the plan. The case comes back as
 * `thing` for `moveAid`, and `clip` says who is taken by surprise, 'front' or
 * 'behind', and how many seconds ago the contact was.
 */
export function createQueueActor(human, track, { people = [], surfaceY = 0, ...options } = {}) {
  adultsOnly(human, 'Queue actors');
  const base = createMeetingActor(human, track, { ...options, people, surfaceY }), { person } = track, { rolls, hand, outline } = person, casters = rolls && rollCasters(track), palms = Object.fromEntries((track.sorry ?? []).filter(({ gesture }) => gesture).map(({ gesture }) => [gesture, openPalm(human, gesture, outline)]));
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  const facing = new Vector3(0, 0, 1).applyQuaternion(human.bones.head.getWorldQuaternion(new Quaternion()).invert());
  const cloth = motionStates.get(human);
  return function draw(seconds, state = {}) {
    const t = whileThere(track, seconds), move = clipAt(track, t), face = move && faceOf(move), given = face ? { ...state, pose: { ...state.pose, morphs: { ...state.pose?.morphs, ...face } } } : state;
    const frame = base(seconds, given), plan = walkAt(track, t).plan, thing = rolls && caseThing(track, t, casters), aside = !move && peekAt(track, t)?.aside, taken = {};
    if (aside) moveBody(human, shifted(aside), plan);
    if (move) {
      const { clip, part } = move, frameOf = moveBody(human, move, plan), wait = waitAt(track, t), reads = options.phone && wait?.kind === 'phone' && wait.side;
      const busy = rolls || person.aid?.pull ? hand : null, chest = trackAt(track, t).chest ?? frameOf.yaw;
      balanceArms(human, move, frameOf, { ...reads && { [reads]: 1 - .6 * wait.weight }, ...busy && { [busy]: 0 } }, chest);
      human.root.updateMatrixWorld(true);
      // The released hand swings around the hip on its way from the back.
      if (part === 'behind' && wait?.kind === 'behind' && wait.weight > 0 && wait.weight < 1) {
        const clearance = 4 * wait.weight * (1 - wait.weight);
        solveArmClearance(human.skeleton, { left: busy === 'left' ? false : clearance, right: busy === 'right' ? false : clearance, posed: true });
      }
      if (move.palm) palms[clip.gesture](move.palm);
      const whom = people[part === 'front' ? clip.behind : clip.front], them = whom && trackAt(whom, t), { weight, face: up_ } = move.look;
      if (them && weight) {
        // The heel that was hit, or the foot or case that hit it, and then the eyes.
        const low = part === 'front' ? them.feet[clip.foot] : them.feet[clip.side], point = new Vector3(low.x, surfaceY + .08, low.z), eyes = new Vector3(them.x, surfaceY + .93 * whom.person.outline.head.high, them.z);
        lookTo(human, facing, frame.pose, point.lerp(eyes, up_), weight, 1, part === 'front' ? sign(clip.side) : 0);
      }
      if (move.nod) turn(human.bones.head, -.16 * move.nod, frameOf.left);
      if (person.aid?.pull) Object.assign(taken, holdOn(human, track, t));
      taken.clip = { part, time: move.time, side: clip.side };
    }
    if (rolls) Object.assign(taken, { thing, hands: { [hand]: holdHandle(human, person, thing, trackAt(track, t).yaw) } });
    human.root.updateMatrixWorld(true);
    // The queue's stance and gestures move the bones after setPose lays the clothes.
    if (cloth && human.level?.parts?.motion === 'settled') cloth.follow(cloth.level());
    return { ...frame, ...taken };
  };
}
