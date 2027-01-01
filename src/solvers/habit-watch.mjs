// A look at the wristwatch: the forearm comes up across the lower chest, its
// elbow out, until the dial faces the eyes and twelve is up. The watch itself
// says where its dial is, so any watch of the library reads the right way.
import { Quaternion, Vector3 } from 'three';
import { restingAngles } from '../shared/hand-library.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { poseInSteps } from '../shared/pose-grid.mjs';
import { angles, at, clamp, DEG, ease, eyesOf, facing, handIn, lookAt, turnOf, vec } from './habit-body.mjs';
import { solveHandChain } from './hand-ik.mjs';

// The things on a wrist that tell the time.
const dialsOn = (human, side) => human.lod[0].filter(mesh => mesh.userData.setTime && mesh.parent?.name === 'socket_wrist_' + side);
export function watchHand(human, hand) {
  const worn = ['left', 'right'].filter(side => dialsOn(human, side[0]).length);
  if (hand && !worn.includes(hand)) throw new RangeError(`No watch on the ${hand} wrist`);
  if (!worn.length) throw new RangeError('The figure wears no wristwatch');
  return hand ?? worn[0];
}

// The dial as it is worn now: its middle, the way it faces, and its way to three o'clock.
export function readDial(human, side) {
  const middle = vec(), p = vec();
  let count = 0;
  for (const mesh of dialsOn(human, side)) {
    const { position } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++, count++) middle.add(p.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld));
  }
  const turn = turnOf(dialsOn(human, side)[0].parent), sign = side === 'l' ? 1 : -1;
  return { middle: middle.divideScalar(count), normal: vec(-sign, 0, 0).applyQuaternion(turn), three: vec(0, sign, 0).applyQuaternion(turn) };
}

// How well a raised forearm shows the dial. Lengths count at a scale of one. The
// eyes read best at about 40 cm and a little to the side of the watch.
const READ = { far: .4, below: .33, across: .02 };
export function* planningWatch({ human, touch, under }, { hand, start, reach = .75, hold = 1.6, leave = .85 }) {
  const side = hand[0], s = side === 'l' ? 1 : -1, { skeleton, bones } = human, scale = () => human.root.scale.x, contact = start + reach, release = contact + hold;
  const upper = bones['lowerarm_' + side].position.length(), fore = bones['hand_' + side].position.length(), joints = skeleton.bones.filter(({ name }) => new RegExp(`^(clavicle|scapula|upperarm|lowerarm|hand).*_${side}$`).test(name));
  const head = { pitch: 28, yaw: 0, tilt: 0 };
  let look = { head, point: [0, 0, .3], frame: 'spine_03' }, best, spec;
  const lean = (entry, share) => share ? { ...entry, joints: { ...entry.joints, spine: { ...entry.joints?.spine, lean: (entry.joints?.spine?.lean ?? 0) + 2 * share } } } : entry;

  // The dial is not quite square to the back of the hand. `trim` takes that up.
  let trim = 0;
  function attempt(turns, keep) {
    const [raise, out, rise, across] = turns.map(x => x * DEG), chest = facing(human, 'spine_03'), eyes = eyesOf(human), size = scale();
    const shoulder = at(bones['upperarm_' + side]), elbow = vec(s * Math.cos(raise) * Math.sin(out), Math.sin(raise), Math.cos(raise) * Math.cos(out)).applyQuaternion(chest).multiplyScalar(upper * size).add(shoulder);
    const along = vec(-s * Math.cos(rise) * Math.sin(across), Math.sin(rise), Math.cos(rise) * Math.cos(across)).applyQuaternion(chest), wrist = elbow.clone().addScaledVector(along, fore * size);
    const sight = eyes.clone().sub(wrist.clone().addScaledVector(along, -.06 * fore * size)), normal = sight.clone().addScaledVector(along, -sight.dot(along)).normalize();
    const arm = solveHandChain(skeleton, side, { position: wrist, fingerDir: along, palmNormal: normal.clone().applyAxisAngle(along, trim).negate(), elbowPole: elbow }, { spine: false });
    if (keep) return arm;
    const away = angles(sight.clone().normalize()), right = vec(-1, 0, 0).applyQuaternion(chest), up = vec(0, 1, 0).applyQuaternion(chest), seen = sight.clone().divideScalar(size);
    const reads = along.clone().multiplyScalar(s).addScaledVector(sight, -s * along.dot(sight) / sight.lengthSq()), level = reads.clone().cross(right).length() / reads.length();
    const over = (x, limit, unit) => Math.max(0, x - limit) / unit, off = Math.abs(away.pitch) >= 0 ? normal.angleTo(sight) / DEG : 0;
    return { turns, cost: (off / 12) ** 2 + (level / .3) ** 2 + ((seen.length() - READ.far) / .05) ** 2 + ((seen.dot(up) - READ.below) / .05) ** 2 + ((s * seen.dot(right) - READ.across) / .04) ** 2
      + over(turns[0], -28, 12) ** 2 + over(-turns[0], 62, 12) ** 2 + over(Math.abs(arm.pronation) / DEG, 72, 12) ** 2 + over(arm.shoulderRoll / DEG, 75, 20) ** 2 + (arm.wristFlex / .3) ** 2 + (arm.wristDeviation / .2) ** 2 + (arm.positionError / size / .008) ** 2 };
  }
  function* search() {
    for (let round = 0; round < 3; round++) {
      yield* poseInSteps(human, shown(contact + .2, 1));
      const before = joints.map(bone => bone.quaternion.clone()), rest = () => { joints.forEach((bone, i) => bone.quaternion.copy(before[i])); joints[0].updateMatrixWorld(true); };
      const tried = turns => { const found = attempt(turns); rest(); return found; };
      if (!round) best = [[-48, 42, 2, 74], [-38, 58, 6, 82], [-55, 25, 0, 62]].map(tried).reduce((a, b) => b.cost < a.cost ? b : a);
      else best = tried(best.turns);
      for (const step of round ? [2, 1] : [8, 4, 2]) for (let again = true; again;) {
        again = false;
        for (const k of [0, 1, 2, 3]) for (const way of [-step, step]) {
          yield;
          const next = tried(best.turns.map((x, i) => x + (i === k ? way : 0)));
          if (next.cost < best.cost - 1e-4) [best, again] = [next, true];
        }
      }
      for (let pass = 0; pass < 2; pass++) {
        rest();
        const arm = attempt(best.turns, true);
        human.root.updateMatrixWorld(true);
        const { middle, normal } = readDial(human, side), along = arm.position.clone().sub(arm.elbow).normalize(), sight = eyesOf(human).sub(middle);
        spec = { ...handIn(human, 'spine_03', arm.position, arm.quaternion), elbow: bones.spine_03.worldToLocal(arm.elbow.clone()).toArray() };
        const flat = p => p.addScaledVector(along, -p.dot(along)).normalize(), [from, to] = [flat(normal), flat(sight.clone())];
        trim += clamp(Math.atan2(from.clone().cross(to).dot(along), from.dot(to)), -.4, .4);
        // The head does a good half of the way, and the eyes the rest.
        const down = angles(sight.negate().applyQuaternion(facing(human, 'spine_03').invert()));
        look = { head: { pitch: clamp(.6 * down.pitch, 8, 34), yaw: .55 * down.yaw, tilt: s * 2 }, point: bones.spine_03.worldToLocal(middle.clone()).toArray(), frame: 'spine_03' };
      }
      rest();
    }
  }
  // The eyes jump to the dial once it is on its way up, the head sinks to it, and
  // both come up again as the arm goes down.
  const shown = (t, all) => {
    const headShare = all ?? ease(t, start + .05, contact + .08) - ease(t, release - .05, release + .6), eyeShare = all ?? ease(t, start + .3 * reach, start + .3 * reach + .16) - ease(t, release - .12, release + .06);
    return lookAt(human, lean(under(t), all ?? ease(t, start, contact) - ease(t, release, release + leave)), { ...look, headShare, eyeShare });
  };
  yield* search();
  const digits = Array.from(restingAngles(handModel(skeleton, hand)));
  const plan = yield* touch.planning({ hand, place: { ...spec, digits, way: vec(0, -.6, .8).applyQuaternion(new Quaternion().multiplyQuaternions(turnOf(bones.spine_03).invert(), facing(human, 'spine_03'))).toArray() }, using: { patch: 'palm', approach: .015 }, start, reach, hold, leave, nod: false }, { pose: t => shown(t) });
  return { duration: Math.max(plan.duration, release + .62), tracks: plan.tracks, pose: (t, entry) => entry ? plan.pose(t, entry) : plan.pose(t) };
}
