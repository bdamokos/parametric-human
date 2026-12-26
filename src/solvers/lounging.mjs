// Slouching on a sofa: the hips have slid forward, the back is long and round,
// the shoulders rest on the backrest and the legs are out in front. The seat gives
// under the hips and the thighs. Metres, degrees. Sources: docs/sitting.md.
import { Quaternion, Vector3 } from 'three';
import { holdLap } from '../shared/lap-hands.mjs';
import { armOutline } from '../shared/seat-contact.mjs';
import { measureLegs } from './footstep-pose.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { GIVE, crossLegs, joint, legControls, legsOf } from './leg-cross.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { createArmReader } from './standing-hands.mjs';
import { foldHands, settleBack } from './ways-to-sit.mjs';

const { max, min, sqrt, sin, cos, tan, asin, acos } = Math, degrees = 180 / Math.PI;
const clamp = (x, low, high) => min(high, max(low, x)), v = (...a) => new Vector3(...a);
const sides = [['left', 'l', 1], ['right', 'r', -1]], other = side => side === 'left' ? 'right' : 'left';
const LEGS = ['stretched', 'ankles', 'ankle_over_knee', 'bent'], ARMS = ['backrest', 'armrest', 'belly', 'thighs'];
// The fingers of a hand that lies on a cushion.
const LOOSE = { index: { mcp: 12, pip: 20, dip: 9, spread: 3 }, middle: { mcp: 15, pip: 23, dip: 10, spread: 0 }, ring: { mcp: 18, pip: 25, dip: 11, spread: -3 }, pinky: { mcp: 20, pip: 26, dip: 12, spread: -7 }, thumb: { abduct: 16, flex: 8, roll: 4, mcp: 8, ip: 10 } };

// `sofa` is { seat, depth, lean, give, height, armrests }: how high the seat is
// with nobody on it, how far it reaches forward from the backrest, how far that leans
// back in degrees, how deep the seat gives, how high the backrest is above it, and the
// front of the top of each armrest as in planSitting. `root` is the middle of the line
// where the seat meets the backrest. `legs` and `arms` pick one of the ways instead of
// the seed, `side` the arm on the backrest or the armrest, or on which side the
// upper leg is. `look` is 'ahead', or 'down' at something in the hands.
// Returns `pose`, the entry for setPose, with what was picked.
export function planLounging(human, { sofa = {}, seed = 0, legs, arms, side, look = 'ahead', root = {}, ...unknown } = {}) {
  checkObjectOptions(unknown, ['sofa', 'seed', 'legs', 'arms', 'side', 'look', 'root']);
  const { seat = .43, depth = .56, lean = 14, give = .06, height = .42, armrests = {}, ...rest } = sofa;
  checkObjectOptions(rest, ['seat', 'depth', 'lean', 'give', 'height', 'armrests']);
  if (!(seat > .25 && seat < .6 && depth > .4 && depth < .9 && lean >= 0 && lean < 45 && give >= 0 && give < .2 && height > .25 && height < 1)) throw new RangeError('Expected sofa with seat from 0.25 to 0.6 m, depth from 0.4 to 0.9 m, lean from 0 to 45 degrees, give from 0 to 0.2 m and height from 0.25 to 1 m');
  for (const [given, known, what] of [[legs, LEGS, 'legs'], [arms, ARMS, 'arms'], [side, ['left', 'right'], 'side'], [look, ['ahead', 'down'], 'look']]) if (given != null && !known.includes(given)) throw new RangeError(`Unknown ${what} ${given}. Expected ${known.join(', ')}`);
  const noise = channel => sampleMotorNoise(0, { seed: 'lounge ' + seed, channel }).value, chance = channel => .5 + .5 * Math.tanh(.83 * noise(channel));
  const vary = (channel, mean, spread, low, high) => clamp(mean + spread * noise(channel), low, high), pick = (list, x) => list[min(list.length - 1, Math.floor(x * list.length))];
  const skirt = [...human.recipe.wardrobe ?? []].some(item => /skirt|dress/.test(item.id ?? item)), rails = Object.keys(armrests).filter(name => armrests[name]);
  if (skirt && legs === 'ankle_over_knee') throw new RangeError('An ankle on the other knee opens a skirt or a dress. Use ankles, or dress the figure in trousers');
  if (arms === 'armrest' && !(side ? armrests[side] : rails.length)) throw new RangeError('Expected sofa.armrests as { left: [x, y, z], right }');
  const manner = legs ?? pick(skirt ? ['ankles', 'bent'] : LEGS, chance(0)), use = arms ?? pick(ARMS.filter(name => name !== 'armrest' || rails.length), chance(1));
  const dear = side ?? (use === 'armrest' ? pick(rails, chance(2)) : chance(2) < .5 ? 'left' : 'right');

  const at = name => human.bones[name].getWorldPosition(v());
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  const ankle = at('foot_l').y, measured = measureLegs(human.skeleton), { thigh, shank } = measured, scale = (thigh + shank) / .86, yaw = root.yaw ?? 0;
  const facing = new Quaternion().setFromAxisAngle(v(0, 1, 0), yaw), back = facing.clone().invert(), origin = v(root.x ?? 0, 0, root.z ?? 0);
  const inRoom = p => p.applyQuaternion(facing).add(origin), inSofa = p => p.sub(origin).applyQuaternion(back);
  // From the hips to the shoulders the trunk lies this much flatter than the backrest.
  const incline = -lean - vary(3, 17, 3, 10, 24), joints = {
    pelvis: { lean: -vary(4, 52, 4, 44, 60), twist: vary(5, 0, 2, -4, 4) }, spine: { lean: incline, twist: vary(6, 0, 2.5, -5, 5), side: vary(7, 0, 1.5, -3, 3), bend: vary(8, 0, 1.5, -3, 3) },
    head: { yaw: vary(9, 0, 5, -10, 10), pitch: 0, tilt: vary(10, 0, 3, -7, 7) } };
  const pose = { seat: true, surfaceY: seat - give, root: { x: origin.x, z: origin.z, yaw }, joints };
  Object.assign(pose.root, (({ x, z }) => ({ x, z }))(inRoom(v(0, 0, .2 * scale))));
  const show = () => { human.setPose(pose); human.root.updateMatrixWorld(true); };

  const crossed = manner === 'ankle_over_knee' && crossLegs(human, { way: manner, over: dear, measured, scale, vary });
  const point = Object.fromEntries(sides.map(([name], i) => [name, vary(11 + i, 20, 5, 10, 32)])), wide = vary(13, .07, .03, .02, .14) * scale;
  // How high the ankle joints are above where they stand, and one ankle above the other.
  const lift = { left: .01, right: .01 }, state = { rise: .09 * scale };
  // The angles of the legs for the hips as they are. The feet are found from the floor.
  function putLegs() {
    const hips = Object.fromEntries(sides.map(([, name]) => [name, inSofa(at('thigh_' + name))]));
    for (const p of Object.values(hips)) p.y -= ankle;
    if (crossed) return Object.assign(joints, crossed.legs(hips));
    // The front of the seat holds the thighs up, so they fall only a little towards the knees.
    const edge = max(.12, depth - (hips.l.z + hips.r.z) / 2), most = manner === 'bent' ? 0 : clamp(.045 * scale / edge, .05, .24), feet = {};
    const unit = (a, b) => b.clone().sub(a).normalize();
    const one = ([side, name, sign], x, fall = most, out = .5 * (x - hips[name].x) / thigh + .05 * sign) => {
      const hip = hips[name], knee = hip.clone().add(v(out, -sin(fall), sqrt(max(.1, 1 - out * out - sin(fall) ** 2))).multiplyScalar(thigh));
      const drop = clamp(knee.y - (manner === 'bent' ? 0 : lift[side]), .2 * shank, .995 * shank), dx = x - knee.x, foot = v(x, knee.y - drop, knee.z + sqrt(max(0, shank * shank - drop * drop - dx * dx)));
      const angle = manner === 'bent' ? 0 : max(0, acos(drop / shank) - point[side] / degrees);
      feet[side] = { foot, knee };
      Object.assign(joints, legControls(name, sign, unit(hip, knee), unit(knee, foot), v(0, cos(angle), -sin(angle))));
    };
    if (manner === 'ankles') {
      const [lower] = sides.filter(([name]) => name !== dear), [upper] = sides.filter(([name]) => name === dear);
      one(lower, -.1 * lower[2] * scale, .2 * most, .07 * lower[2]);
      // The upper ankle lies on the shin just above the lower one.
      const { foot, knee } = feet[lower[0]], hip = hips[upper[1]], shin = unit(foot, knee), front = v(0, 0, 1).addScaledVector(shin, -shin.z).normalize();
      // The heel lies past the other shin, and the knee comes up as far as that takes.
      const heel = foot.clone().lerp(knee, .14).add(v(lower[2] * .085 * scale, 0, 0)).addScaledVector(front, state.rise), bend = joint(hip, heel, thigh, shank, v(1.1 * upper[2], 1, 0));
      const slope = asin(clamp((bend.y - heel.y) / shank, -1, 1)), angle = max(0, Math.PI / 2 - slope - (point[dear] + 6) / degrees);
      Object.assign(joints, legControls(upper[1], upper[2], unit(hip, bend), unit(bend, heel), v(0, cos(angle), -sin(angle))));
    }
    // One leg is drawn up a little further than the other.
    else for (const s of sides) one(s, hips[s[1]].x + s[2] * wide * (s[0] === dear ? 1.3 : .8), (s[0] === dear ? .3 : 1) * most, manner === 'bent' ? .16 * s[2] : undefined);
  }
  const trunk = () => {
    const up = at('upperarm_l').add(at('upperarm_r')).sub(at('thigh_l')).sub(at('thigh_r')).applyQuaternion(back);
    joints.spine.lean += .9 * (incline - Math.atan2(up.z, up.y) * degrees);
  };
  show();
  for (let pass = 0; pass < 3; pass++) { putLegs(); trunk(); show(); }
  // The upper back sinks into the cushion a little.
  settleBack(human, pose, { lean, behind: .2 * scale - give * tan(lean / degrees) + .4 * give, top: height + .02 }, true);
  show();
  const drawn = legsOf(human);
  for (let pass = 0; pass < 3; pass++) {
    putLegs();
    show();
    if (crossed || manner === 'bent') break;
    for (const [side, name] of sides) if (manner !== 'ankles' || side !== dear) lift[side] -= drawn.low('foot_' + name);
  }
  if (crossed) crossed.settle(() => { putLegs(); show(); });
  if (manner === 'ankles') for (let pass = 0; pass < 6; pass++) {
    const gap = min(...drawn.gaps(['calf', 'foot'], other(dear)[0]).map(found => found.gap)) + GIVE;
    if (Math.abs(gap) < .0015) break;
    state.rise -= clamp(gap, -.04, .04);
    putLegs();
    show();
  }
  // The head comes forward, to look at what is ahead or in the hands.
  joints.head.pitch = (look === 'down' ? vary(15, 20, 4, 12, 28) : vary(15, 1, 3, -4, 6)) - .92 * joints.spine.lean;
  show();

  const done = pose => ({ pose, legs: manner, arms: use, side: dear });
  if (use === 'belly') return done(foldHands(human, pose, 'clasp', { over: dear, raised: vary(16, .5, .15, .2, .8), scale, length: thigh + shank }).pose);
  const onThigh = channel => ({ along: vary(channel, .5, .05, .4, .6), inward: vary(channel + 1, .01, .015, -.01, .04) * scale, turn: vary(channel + 2, 22, 8, 6, 40) });
  const handRest = { left: onThigh(20), right: onThigh(24) };
  if (use === 'armrest') handRest[dear] = { rail: armrests[dear] };
  if (use === 'backrest') {
    delete handRest[dear];
    Object.assign(joints, alongBack());
    pose.fingers = { [dear]: LOOSE };
  }
  human.setPose({ ...pose, handRest });
  pose.handRest = holdLap(human.skeleton, handRest);
  show();
  return done(pose);

  // The elbow and the wrist on top of the backrest, the arm out to the side.
  function alongBack() {
    const [, name, sign] = sides.find(([side]) => side === dear), { skeleton } = human, read = createArmReader(skeleton), upper = at('upperarm_' + name).distanceTo(at('lowerarm_' + name)), fore = at('lowerarm_' + name).distanceTo(at('hand_' + name)), slope = tan(lean / degrees), top = seat + height;
    let high = .045 * scale, outline;
    for (let pass = 0; pass < 4; pass++) {
      const shoulder = inSofa(at('upperarm_' + name)), y = top + high, z = -height * slope - .045, far = sqrt(max(.04, upper * upper - (y - shoulder.y) ** 2 - (z - shoulder.z) ** 2)), elbow = v(shoulder.x + sign * far, y, z), way = v(sign * .97, 0, .24).normalize();
      const wrist = elbow.clone().addScaledVector(way, fore);
      solveHandChain(skeleton, dear, { position: inRoom(wrist), palmNormal: v(0, -1, 0), fingerDir: way.clone().applyQuaternion(facing), elbowPole: inRoom(elbow), elbowFixed: true }, { spine: false });
      human.root.updateMatrixWorld(true);
      outline ??= armOutline(skeleton, name);
      // The cushion on top gives a little as well.
      let low = Infinity;
      for (const { p, hand } of outline()) if (hand || sign * (inSofa(p.clone()).x - elbow.x) > 0) low = min(low, p.y);
      const off = low - top + .2 * give;
      if (Math.abs(off) < .001) break;
      high = clamp(high - off, 0, .14);
    }
    return read(name);
  }
}
