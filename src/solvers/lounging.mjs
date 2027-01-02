// Slouching on a sofa: the hips have slid forward, the back is long and round,
// the shoulders rest on the backrest and the legs are out in front. The seat gives
// under the hips and the thighs. Metres, degrees. Sources: docs/sitting.md.
import { Quaternion, Vector3 } from 'three';
import { adultsOnly } from '../shared/grown.mjs';
import { wearsSkirt } from '../shared/lap-cloth.mjs';
import { holdLap } from '../shared/lap-hands.mjs';
import { seatedExtras } from '../shared/seated.mjs';
import { armOutline } from '../shared/seat-contact.mjs';
import { measureLegs } from './footstep-pose.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { CROSSED, crossLegs, legControls, legsOf } from './leg-cross.mjs';
import { propHead } from './head-prop.mjs';
import { layHands, spotsOn } from './knee-hands.mjs';
import { createPocketHands } from './pocket-hands.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { createArmReader } from './standing-hands.mjs';
import { foldHands, settleBack } from './ways-to-sit.mjs';

const { max, min, sqrt, sin, cos, tan, asin, acos } = Math, degrees = 180 / Math.PI;
const clamp = (x, low, high) => min(high, max(low, x)), v = (...a) => new Vector3(...a);
const sides = [['left', 'l', 1], ['right', 'r', -1]];
const LEGS = ['stretched', 'ankles', 'ankle_over_knee', 'bent', 'knee_over_knee'], ARMS = ['backrest', 'armrest', 'belly', 'thighs', 'pockets', 'hooked', 'behind_head', 'propped'];
// The rest waits to be asked for.
const USUAL = { legs: LEGS.slice(0, 4), arms: ARMS.slice(0, 4) };
// The fingers of a hand that lies on a cushion.
const LOOSE = { index: { mcp: 12, pip: 20, dip: 9, spread: 3 }, middle: { mcp: 15, pip: 23, dip: 10, spread: 0 }, ring: { mcp: 18, pip: 25, dip: 11, spread: -3 }, pinky: { mcp: 20, pip: 26, dip: 12, spread: -7 }, thumb: { abduct: 16, flex: 8, roll: 4, mcp: 8, ip: 10 } };

// Those of hands that hold the back of the head, the fingers of one between the other's.
const WOVEN = { index: { mcp: 18, pip: 28, dip: 12, spread: 5 }, middle: { mcp: 20, pip: 30, dip: 12, spread: 1 }, ring: { mcp: 22, pip: 30, dip: 12, spread: -4 }, pinky: { mcp: 24, pip: 30, dip: 12, spread: -9 }, thumb: { abduct: 0, flex: -4, roll: 4, mcp: 4, ip: 8 } };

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
  const rails = Object.keys(armrests).filter(name => armrests[name]);
  if (arms === 'armrest' && !(side ? armrests[side] : rails.length)) throw new RangeError('Expected sofa.armrests as { left: [x, y, z], right }');
  adultsOnly(human, 'Lounging poses');
  const noise = channel => sampleMotorNoise(0, { seed: 'lounge ' + seed, channel }).value, chance = channel => .5 + .5 * Math.tanh(.83 * noise(channel));
  const vary = (channel, mean, spread, low, high) => clamp(mean + spread * noise(channel), low, high), pick = (list, x) => list[min(list.length - 1, Math.floor(x * list.length))];
  const skirt = wearsSkirt(human.recipe);
  if (skirt && legs === 'ankle_over_knee') throw new RangeError('An ankle on the other knee opens a skirt or a dress. Use ankles, or dress the figure in trousers');
  const high = legs === 'knee_over_knee';
  if (high && arms === 'belly') throw new RangeError('A knee over the other leaves no room for folded hands before a round belly. Use thighs');
  if (high && skirt && !seatedExtras.crossed) throw new RangeError('Crossed knees come through a skirt or a dress. Call enableSeatedFolds() from parametric-human/wardrobe/seated-folds before assembling the figure');
  const use = arms ?? pick(USUAL.arms.filter(name => !(name === 'armrest' && !rails.length) && !(name === 'belly' && high)), chance(1));
  const dear = side ?? (use === 'armrest' ? pick(rails, chance(2)) : chance(2) < .5 ? 'left' : 'right');

  const at = name => human.bones[name].getWorldPosition(v());
  human.setPose({ surfaceY: 0 });
  human.root.updateMatrixWorld(true);
  const ankle = at('foot_l').y, measured = measureLegs(human.skeleton), { thigh, shank } = measured, scale = (thigh + shank) / .86, yaw = root.yaw ?? 0;
  // Ankles cross where the shanks can slope. On a high seat short legs hang straight down.
  const steep = (seat - give + .04 * scale - ankle) / shank > .93;
  if (steep && legs === 'ankles') throw new RangeError(`The ankles do not cross on a seat of ${seat} m with legs this short. Use bent or stretched`);
  const manner = legs ?? pick(USUAL.legs.filter(name => !(steep && name === 'ankles') && !(skirt && !['ankles', 'bent'].includes(name))), chance(0));
  const facing = new Quaternion().setFromAxisAngle(v(0, 1, 0), yaw), back = facing.clone().invert(), origin = v(root.x ?? 0, 0, root.z ?? 0);
  const inRoom = p => p.applyQuaternion(facing).add(origin), inSofa = p => p.sub(origin).applyQuaternion(back);
  // With crossed ankles, slide the hips forward by reclining from the
  // shoulders. Allow for the rear heel and the setback of its ankle beyond
  // the depth the thigh alone can span.
  const ankles = manner === 'ankles';
  const slide = ankles ? asin(clamp((depth - thigh + .13 * scale) / (.52 * scale), 0, 1)) * degrees : 0;
  const incline = -lean - max(vary(3, 17, 3, 10, 24), min(55 - lean, slide)), joints = {
    pelvis: { lean: -vary(4, 70, 4, 62, 78), twist: vary(5, 0, 2, -4, 4) }, spine: { lean: incline, twist: vary(6, 0, 2.5, -5, 5), side: vary(7, 0, 1.5, -3, 3), bend: vary(8, 0, 1.5, -3, 3) },
    head: { yaw: vary(9, 0, 5, -10, 10), pitch: 0, tilt: vary(10, 0, 3, -7, 7) } };
  const pose = { seat: true, surfaceY: seat - give, root: { x: origin.x, z: origin.z, yaw }, joints };
  Object.assign(pose.root, (({ x, z }) => ({ x, z }))(inRoom(v(0, 0, .2 * scale))));
  const show = () => { human.setPose(pose); human.root.updateMatrixWorld(true); };

  const crossed = CROSSED.includes(manner) && crossLegs(human, { way: manner, over: dear, measured, scale, vary, front: depth + .03 });
  const point = Object.fromEntries(sides.map(([name], i) => [name, vary(11 + i, 28, 5, 18, 38)])), wide = vary(13, .07, .03, .02, .14) * scale;
  // How high the ankle joints are above where they stand.
  const lift = { left: .01, right: .01 }, state = { apart: .14 };
  // The angles of the legs for the hips as they are. The feet are found from the floor.
  function putLegs() {
    const hips = Object.fromEntries(sides.map(([, name]) => [name, inSofa(at('thigh_' + name))]));
    for (const p of Object.values(hips)) p.y -= ankle;
    if (crossed) return Object.assign(joints, crossed.legs(hips));
    // The front of the seat holds the thighs up, so they fall only a little towards the knees.
    const edge = max(.12, depth - (hips.l.z + hips.r.z) / 2), most = manner === 'bent' ? 0 : clamp(.045 * scale / edge, .05, .24);
    const unit = (a, b) => b.clone().sub(a).normalize();
    // `share` of the shank goes down and the rest ahead, or back with `way` -1. Short
    // legs press the front of the cushion down until their feet are on the floor.
    const reach = (hip, up, least, share) => max(least, min(asin(clamp((hip.y - up - share * shank) / thigh, 0, .9)), Math.atan(max(0, hip.y + ankle - seat + give - .04 * scale) / edge)));
    const one = ([side, name, sign], x, least = most, out = .5 * (x - hips[name].x) / thigh + .05 * sign, share = manner === 'bent' ? .99 : .95, way = 1) => {
      const hip = hips[name], up = manner === 'bent' ? 0 : lift[side], fall = reach(hip, up, least, share), knee = hip.clone().add(v(out, -sin(fall), sqrt(max(.1, 1 - out * out - sin(fall) ** 2))).multiplyScalar(thigh));
      const drop = clamp(knee.y - up, .2 * shank, .995 * shank), dx = x - knee.x, foot = v(x, knee.y - drop, knee.z + way * sqrt(max(0, shank * shank - drop * drop - dx * dx)));
      const angle = manner === 'bent' || way < 0 ? 0 : max(0, acos(drop / shank) - point[side] / degrees);
      Object.assign(joints, legControls(name, sign, unit(hip, knee), unit(knee, foot), v(0, cos(angle), -sin(angle))));
    };
    // Let the back knee open a little. Budget the shank's length for the
    // sideways crossing first, then for the small reach back towards the sofa.
    if (ankles) for (const s of sides) {
      const [side, name, sign] = s;
      if (side === dear) one(s, -.016 * sign * scale, .2 * most, .01 * sign, .66);
      else {
        const x = -.024 * sign * scale, out = .10 * sign, across = (hips[name].x + out * thigh - x) / shank;
        one(s, x, .2 * most, out, sqrt(max(0, 1 - across ** 2 - state.apart ** 2)), -1);
      }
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
  settleBack(human, pose, { lean, behind: .2 * scale - give * tan(lean / degrees) + (ankles ? .3 : .4) * give, top: height + .02 }, true);
  show();
  const drawn = legsOf(human);
  for (let pass = 0; pass < (ankles ? 6 : 3); pass++) {
    putLegs();
    show();
    if (crossed || manner === 'bent') break;
    for (const [side, name] of sides) lift[side] -= drawn.low('foot_' + name);
    // Check both ways: the shins can be clear while the rear toe still
    // reaches into the front heel.
    if (ankles && pass) {
      const gap = min(...sides.flatMap(([, name]) => drawn.gaps(['calf', 'foot'], name).map(hit => hit.gap)));
      state.apart = min(.26, state.apart + clamp((.004 - gap) / shank, 0, .05));
    }
  }
  if (crossed) crossed.settle(() => { putLegs(); show(); });
  // The head comes forward, to look at what is ahead or in the hands.
  joints.head.pitch = (look === 'down' ? vary(15, 20, 4, 12, 28) : vary(15, 1, 3, -4, 6)) - .92 * joints.spine.lean;
  show();

  const done = pose => ({ pose, legs: manner, arms: use, side: dear });
  if (use === 'belly') return done(foldHands(human, pose, 'clasp', { over: dear, raised: vary(16, 0, .15, -.3, .3), crossed: Boolean(crossed), scale, length: thigh + shank }).pose);
  const onThigh = channel => ({ along: vary(channel, .5, .05, .4, .6), inward: vary(channel + 1, .01, .015, -.01, .04) * scale, turn: vary(channel + 2, 22, 8, 6, 40) });
  if (use === 'pockets' || use === 'hooked') {
    const ways = createPocketHands(human), places = side => use === 'hooked' ? ways.hooks(side) : ways.pockets(side);
    if (!sides.every(([side]) => places(side).length)) throw new RangeError(`These clothes have no place for both hands: arms '${use}'`);
    // The pocket of a thigh that is drawn up is shut. That hand lies on the thigh.
    const shut = side => side === dear && crossed && places(side)[0] !== 'waistband';
    pose.pockets = Object.fromEntries(sides.filter(([side]) => !shut(side)).map(([side]) => [side, { pocket: places(side)[0], thumb: use === 'hooked' ? 'hook' : 'in' }]));
    if (shut(dear)) {
      const handRest = { [dear]: onThigh(20) };
      human.setPose({ ...pose, handRest });
      pose.handRest = holdLap(human.skeleton, handRest);
    }
    show();
    return done(pose);
  }
  if (use === 'behind_head') {
    Object.assign(joints, behindHead());
    pose.fingers = { left: WOVEN, right: WOVEN };
    show();
    return done(pose);
  }
  if (use === 'propped') {
    const other = sides.find(([side]) => side !== dear)[0], handRest = { [other]: onThigh(24) }, [, , sign] = sides.find(([side]) => side === dear);
    human.setPose({ ...pose, handRest });
    pose.handRest = holdLap(human.skeleton, handRest);
    const top = inRoom(v(0, seat + height, -height * tan(lean / degrees) - .02)), across = v(sign, 0, 0).applyQuaternion(facing);
    const held = propHead(human, pose, { side: dear, top, across, give, scale });
    if (!held.reached) throw new RangeError(`An elbow on a backrest ${height} m above the seat does not bring the hand to the head. Use backrest`);
    human.setPose(held.pose);
    human.root.updateMatrixWorld(true);
    return done(held.pose);
  }
  const handRest = { left: onThigh(20), right: onThigh(24) };
  // On crossed knees both hands lie on the upper one, as on a chair.
  if (use === 'thighs' && high) {
    const { reached, pose: laid } = layHands(human, pose, spotsOn(crossed, false, vary, skirt), { scale, yaw });
    if (reached) {
      human.setPose(laid);
      human.root.updateMatrixWorld(true);
      return done(laid);
    }
  }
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

  // Both palms on the back of the head, under or on the hair, the elbows out and a little ahead.
  function behindHead() {
    const { skeleton, bones: { head } } = human, read = createArmReader(skeleton), turn = head.getWorldQuaternion(new Quaternion()).multiply(new Quaternion().setFromRotationMatrix(skeleton.boneInverses[skeleton.bones.indexOf(head)])), away = turn.clone().invert(), centre = at('head'), p = v();
    const axis = (x, y, z) => v(x, y, z).applyQuaternion(turn);
    // How far back the head reaches, seen from its joint, where the palms lie.
    const level = .055 * scale, far = [];
    human.root.traverse(mesh => {
      if (!mesh.isMesh || !mesh.visible || !/skin|hair/i.test(mesh.material?.name ?? '')) return;
      for (let i = 0, { count } = mesh.geometry.attributes.position; i < count; i++) {
        mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).sub(centre).applyQuaternion(away);
        if (Math.abs(p.x) < .05 && Math.abs(p.y - level) < .03 && p.z < 0) far.push(-p.z);
      }
    });
    const back = far.length ? far.sort((a, b) => a - b)[Math.floor(.9 * far.length)] : .09;
    for (const [side, name, sign] of sides) {
      const upper = side === dear, fingers = axis(-sign * .9, .32, -.28).normalize(), palm = axis(-sign * .28, -.1, 1).normalize();
      palm.addScaledVector(fingers, -palm.dot(fingers)).normalize();
      const wrist = centre.clone().add(axis(sign * .088 * scale, level - .02 * scale + (upper ? .012 : -.012) * scale, -back - (upper ? .030 : .012) * scale)), shoulder = at('upperarm_' + name);
      solveHandChain(skeleton, side, { position: wrist, palmNormal: palm, fingerDir: fingers, elbowPole: shoulder.add(axis(sign * .34, .16, .12)) }, { spine: false });
      human.root.updateMatrixWorld(true);
    }
    return { ...read('l'), ...read('r') };
  }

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
