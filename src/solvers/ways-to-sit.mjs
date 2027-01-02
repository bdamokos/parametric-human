// The ordinary ways in which people sit on a chair or a bench. Every seed gives
// one person: where the feet are, how far the knees are apart, how upright the
// trunk is and what the hands do. Degrees, positive to the left and down.
// Metres. Sources: docs/life.md.
import { Quaternion, Vector3 } from 'three';
import { pregnancyAmounts, pregnancyOf } from '../shared/pregnancy.mjs';
import { createBodyEnvelope } from '../shared/body-envelope.mjs';
import { contactSurfaces, drapes, wornLevels } from '../shared/cloth.mjs';
import { liftOf, raiseThigh } from '../shared/limb-rig.mjs';
import { clothOnLap, wearsSkirt } from '../shared/lap-cloth.mjs';
import { findLap, holdLap } from '../shared/lap-hands.mjs';
import { visitLowest } from '../shared/lowest.mjs';
import { backRoom, clothedBody } from '../shared/seat-contact.mjs';
import { seatedExtras } from '../shared/seated.mjs';
import { measureLegs } from './footstep-pose.mjs';
import { layHands, spotsOn } from './knee-hands.mjs';
import { CROSSED, crossLegs } from './leg-cross.mjs';
import { sampleMotorNoise } from './motor-variability.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { planHandUse } from './standing-hands.mjs';
import { bendLeg, joinBody } from './standing.mjs';

const clamp = (x, low, high) => Math.min(high, Math.max(low, x)), degrees = 180 / Math.PI;
const sides = [['left', 'l', 1], ['right', 'r', -1]];
const warned = new WeakSet(), clothes = /^Garment_(top|bottom|outerwear)/;

// How the legs are placed: how far each foot is ahead of its knee, as a share
// of the shank, and how far the thighs are open.
const LEGS = {
  even: { likely: 1.5, ahead: [.04, .06], open: 7 },
  forward: { likely: 2, ahead: [.5, -.05], open: 7 },
  split: { likely: 1.5, ahead: [.28, -.32], open: 6 },
  tucked: { likely: 1.5, ahead: [-.34, -.26], open: 6 },
  wide: { likely: 1.5, ahead: [.02, .12], open: 16 },
  together: { likely: 1, ahead: [.05, .02], open: 1.5 },
  // One ankle in front of the other.
  ankles: { likely: 2.5, ahead: [.56, .1], open: 7, cross: true },
};
// What the hands do. `lean` is how much further the trunk comes forward for it,
// and `open` how far the thighs are open, against the usual.
const HANDS = {
  thighs: { likely: 3 },
  lap: { likely: 3, open: .4, legs: ['even', 'forward', 'split', 'tucked', 'together', 'ankles'] },
  between: { likely: 1.5, lean: 22, legs: ['wide', 'even'] },
  // Folded on the belly.
  clasp: { likely: 1.5, back: true },
  crossed: { likely: .7 },
  armrests: { likely: 0 },
};

// Move the hips along the seat until the clothed back touches the backrest, or
// if somebody does not lean on it, until it is free of it.
export function settleBack(human, pose, { lean, behind, top = .6 }, rests) {
  const { x = 0, z = 0, yaw = 0 } = pose.root, s = Math.sin(yaw), c = Math.cos(yaw), slope = Math.tan(lean / degrees), n = new Vector3(), p = new Vector3();
  const worn = drapes.has(human.skeleton), seat = new Vector3(x, pose.surfaceY, z), forward = new Vector3(s, 0, c);
  for (let pass = 0, moved = 0; pass < (worn ? 6 : 4); pass++) {
    human.setPose(pose);
    human.root.updateMatrixWorld(true);
    const on = (up, aside) => { const back = -behind - up * slope; return p.set(x + aside * c + back * s, pose.surfaceY + up, z - aside * s + back * c); };
    let gap = Infinity;
    // The smooth outline first, then the clothes as they lie. Broad backs reach
    // further out at the shoulders and over a waistband.
    if (pass < 3 || !worn) {
      const body = createBodyEnvelope(human.skeleton), outline = body.read([], 1, { legs: false });
      for (let up = .06; up < Math.min(.5, top); up += .04) for (const aside of [-.1, 0, .1]) gap = Math.min(gap, body.distance(outline, on(up, aside), n));
    } else {
      gap = backRoom(human.skeleton, seat, forward, behind, slope, top);
      if (!Number.isFinite(gap)) break;
    }
    moved -= rests ? gap : Math.min(0, gap - .04);
    Object.assign(pose.root, { x: x + moved * s, z: z + moved * c });
  }
}

// Fold the hands of somebody who sits in `pose`, `way` as in planHandUse. Clasped
// hands lie `raised` tenths of a metre above where they rest in the lap.
export function foldHands(human, pose, way, { over, raised = 0, scale, length, crossed = false }) {
  const { joints } = pose, at = name => human.bones[name].getWorldPosition(new Vector3());
  // How high folded hands lie in the lap, against the belly: their lower edge
  // rests on whatever clothes are there.
  function folded(entry) {
    human.setPose(entry);
    human.root.updateMatrixWorld(true);
    const hip = at('thigh_l').lerp(at('thigh_r'), .5), body = createBodyEnvelope(human.skeleton), outline = body.read([], 1, { legs: false }), p = new Vector3(0, hip.y + .1 * scale, hip.z + .17 * scale), n = new Vector3();
    for (let pass = 0; pass < 4; pass++) p.z += clamp(.035 * scale - body.distance(outline, p, n), -.05, .05);
    // The lap slopes over crossed legs, up to where one feel for it does not reach. The hands
    // lie where it is high, and the upper knee comes up beside them, under a forearm.
    const clothes = clothedBody(human.skeleton), laps = (crossed ? [0, .12] : [0]).map(up => clothes.thigh(p.clone().setY(hip.y + up * scale), new Vector3(0, 1, 0), length));
    const lap = x => Math.min(...laps.map(({ over }) => over(p.x + x * scale, p.y, p.z)));
    const gaps = [-.07, -.035, 0, .035, .07].map(lap).filter(Number.isFinite).sort((a, b) => a - b);
    const gap = crossed ? Math.min(gaps[0] + .012 * scale, lap(-.14) + .025 * scale, lap(.14) + .025 * scale) : gaps[gaps.length >> 1];
    return clamp(gaps.length ? (p.y - gap - hip.y) / scale + .045 : .1, 0, crossed ? .3 : .25) * 10 - .1;
  }
  // The arms go with the trunk, so they are planned where it faces ahead.
  const { joints: arms, fingers, body, strain } = planHandUse(human, way, { side: over, height: way === 'clasp' ? folded({ ...pose, root: {} }) + raised : 0, pose: (_, body) => human.setPose({ ...pose, root: {}, joints: joinBody(joints, body, 1) }), scale, seated: true });
  return { strain, pose: { ...pose, joints: { ...joinBody(joints, body, 1), ...arms }, fingers } };
}

// Height of the lowest point of each foot, with its shoe.
function solesOf({ skeleton }) {
  const p = new Vector3(), quietly = wornLevels.get(skeleton)?.reading ?? (work => work());
  return quietly(() => sides.map(([, name]) => {
    const mine = skeleton.bones.map(bone => bone.name === 'foot_' + name || bone.name === 'ball_' + name);
    let low = Infinity;
    for (const mesh of contactSurfaces.get(skeleton) ?? []) {
      if (mesh.skeleton !== skeleton || mesh.userData.contact === false) continue;
      const { skinIndex, skinWeight } = mesh.geometry.attributes;
      visitLowest(mesh, () => low, i => {
        let share = 0;
        for (let k = 0; k < 4; k++) if (mine[skinIndex.getComponent(i, k)]) share += skinWeight.getComponent(i, k);
        if (share > .5) low = Math.min(low, mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).y);
      }, mine);
    }
    return low;
  }));
}

// Two hips are seldom equally high, and flesh and clothes give by different
// amounts under each thigh. So the soles end a few millimetres off the floor.
// Each thigh turns about the axis of its knee until its sole is down, while
// shin and foot keep their angle. On a seat too high for the legs the feet hang.
function settleFeet(human, pose) {
  const { joints } = pose, start = { ...joints }, turned = { l: 0, r: 0 };
  for (let pass = 0; pass < 3; pass++) {
    human.setPose(pose);
    human.root.updateMatrixWorld(true);
    const soles = solesOf(human), upright = human.root.getWorldQuaternion(new Quaternion()).invert();
    if (soles.every(low => Math.abs(low) < 2e-4)) return;
    sides.forEach(([, name, sign], i) => {
      if (!Number.isFinite(soles[i])) return;
      const hip = 'hip_' + name, knee = 'knee_' + name, [top, end] = ['thigh_', 'calf_'].map(bone => human.bones[bone + name].getWorldPosition(new Vector3()));
      turned[name] = clamp(turned[name] - soles[i] / Math.max(.15, liftOf(joints[hip], sign, end.sub(top).applyQuaternion(upright))) * degrees, -5, 5);
      joints[hip] = raiseThigh(start[hip], sign, turned[name]);
      joints[knee] = { ...start[knee], flex: start[knee].flex + turned[name] };
    });
  }
}

// `seat` is the height of the seat above the floor. `backrest` is a
// { lean, behind }: how far it leans back, in degrees, and how far behind `root`
// its front is at the height of the seat. Most people rest against it, their
// hips moved back as far as that takes; without one nobody leans back. `armrests`
// gives the front of the top of each, as { left: [x, y, z], right } in the
// world. `hands` and `legs` pick one of the ways instead of the seed.
// Returns `pose`, the entry for setPose or for an idle life. A pregnant figure
// opens its knees further and leans less, and from week 20 keeps its feet apart
// and its arms from round the belly unless `hands` or `legs` ask otherwise.
export const planSitting = (human, options) => sitDown(human, options);

// `upright` is for somebody who is busy with their hands: they sit up, against
// the backrest if it says 'back', and the arms are left to the caller.
export function sitDown(human, { seed = 0, seat = .45, backrest, armrests = {}, hands, legs, cross, root = {}, ...unknown } = {}, upright = null) {
  checkObjectOptions(unknown, ['seed', 'seat', 'backrest', 'armrests', 'hands', 'legs', 'cross', 'root']);
  if (!(seat > .2 && seat < .9)) throw new RangeError('Expected a seat height from 0.2 to 0.9 m');
  for (const [given, known, what] of [[hands, Object.keys(HANDS), 'hands'], [legs, [...Object.keys(LEGS), ...CROSSED], 'legs']]) if (given != null && !known.includes(given)) throw new RangeError(`Unknown ${what} ${given}. Expected ${known.join(', ')}`);
  const crossed = CROSSED.includes(legs), across = legs === 'ankle_over_knee';
  if (cross != null && !(crossed && ['left', 'right'].includes(cross))) throw new RangeError(`Expected cross as 'left' or 'right', the leg on top, together with legs: '${CROSSED.join("' or '")}'`);
  const noise = channel => sampleMotorNoise(0, { seed: 'sit ' + seed, channel }).value, chance = channel => .5 + .5 * Math.tanh(.83 * noise(channel));
  const vary = (channel, mean, spread, low, high) => clamp(mean + spread * noise(channel), low, high);
  const pick = (weights, x) => { let left = x * Object.values(weights).reduce((a, b) => a + b, 0); return Object.keys(weights).find(name => (left -= weights[name]) < 0); };
  const skirt = wearsSkirt(human.recipe), covered = clothOnLap(human.recipe), rails = Object.keys(armrests).filter(side => armrests[side]);
  if (backrest && !(backrest.lean >= 0 && backrest.lean < 45 && Number.isFinite(backrest.behind))) throw new RangeError('Expected backrest as { lean, behind }: degrees from 0 to 45 and metres');
  if (skirt && legs === 'ankle_over_knee') throw new RangeError('An ankle on the other knee opens a skirt or a dress. Use knee_over_knee, or dress the figure in trousers');
  const weeks = pregnancyOf(human.skeleton), big = weeks >= 20, carried = pregnancyAmounts(weeks)?.sitting;
  const room = carried?.kneeOpenAdd ?? 0, ease = carried?.trunkLeanScale ?? 1;
  // Between crossed knees there is no room for a hand.
  const onLegs = hands === 'between' && crossed, rests = Boolean(backrest) && (hands !== 'between' || onLegs) && (upright ? upright === 'back' : chance(31) < .78);
  const likely = Object.fromEntries(Object.entries(HANDS).map(([name, { likely, back }]) => [name, name === 'armrests' ? 4 * +(rails.length > 0) : name === 'between' && (covered || rests || crossed || big) || name === 'crossed' && big || back && !rests ? 0 : likely]));
  const use = upright || onLegs ? 'thighs' : hands ?? pick(likely, chance(0)), { lean: stoop = 0, open = 1, legs: fit = Object.keys(LEGS) } = HANDS[use];
  if (use === 'armrests' && !rails.length) throw new RangeError('Expected armrests as { left: [x, y, z], right }');
  // Without them every garment lies over two legs side by side. A skirt lets a knee
  // through, and the hem of a top stands open beside the raised thigh.
  if (crossed && !seatedExtras.crossed && !warned.has(human.skeleton) && human.lod.flat().some(m => clothes.test(m.material.name))) {
    warned.add(human.skeleton);
    console.warn('Clothes do not follow crossed legs yet. Call enableSeatedFolds() from parametric-human/wardrobe/seated-folds before assembling the figure');
  }
  const manner = legs ?? pick(Object.fromEntries(fit.filter(name => !(skirt && name === 'wide') && !(covered && name === 'ankles') && !(big && ['together', 'ankles'].includes(name))).map(name => [name, LEGS[name].likely * (skirt && name === 'together' ? 3 : 1)])), chance(1));

  // Standing tells how high the ankles are in these shoes.
  const at = name => human.bones[name].getWorldPosition(new Vector3());
  human.setPose({ surfaceY: 0 });
  const ankle = at('foot_l').y, measured = measureLegs(human.skeleton), { thigh, shank } = measured, scale = (thigh + shank) / .86;
  const flip = chance(2) < .5, plan = LEGS[manner] ?? LEGS.even, [near, far] = flip ? [...plan.ahead].reverse() : plan.ahead;
  const shift = vary(3, 0, .05, -.1, .1), place = { left: near + shift, right: far + (plan.cross ? shift : vary(4, 0, .05, -.1, .1)) }, spread = Object.fromEntries(sides.map(([side], i) => [side, (skirt ? vary(5 + i, 2.5, 1, 1, 4) : Math.max(2, open * (plan.open + vary(5 + i, 0, 3, -4, 6)))) + room]));
  // Some sit right at the back of the seat, others slide forward and slump.
  const slump = !rests ? 0 : upright ? vary(32, 0, 1, -2, 2) : vary(32, 4, 4, 0, 12) * ease, incline = rests ? -backrest.lean - slump : (vary(7, 4, 2.5, 0, 9) + stoop) * ease - 6 * across, roll = -vary(8, 9, 4, 3, 16) * (rests ? 1.3 : 1) - .5 * slump + .5 * stoop;
  const joints = {
    pelvis: { lean: roll, twist: vary(9, 0, 1.5, -3, 3) }, spine: { lean: incline, twist: vary(10, 0, 3, -6, 6), side: vary(11, 0, 1.5, -3, 3), bend: vary(12, 0, 1.5, -3, 3) },
    head: { yaw: vary(13, 0, 6, -13, 13), pitch: vary(14, 2, 3, -4, 8) + .3 * stoop, tilt: vary(15, 0, 2.5, -6, 6) },
  };
  const pose = { seat: true, surfaceY: seat, root: { ...root }, joints };
  const legsOver = crossed && crossLegs(human, { way: legs, over: cross ?? (chance(40) < .5 ? 'left' : 'right'), measured, scale, vary });
  // The upper hip comes forward, so that its knee gets past the other one, and
  // down, so that its buttock stays on the seat.
  if (legsOver) {
    const sign = legsOver.under === 'left' ? 1 : -1;
    joints.pelvis = { lean: joints.pelvis.lean - (across ? 13 : 9), twist: joints.pelvis.twist + 8 * sign, side: -3 * sign };
  }
  let high = seat + .09 * scale - ankle;
  // Both legs, for hips that are `high` above the ankles.
  function putLegs() {
    const facing = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -(root.yaw ?? 0)), { x = 0, z = 0 } = root, hips = sides.map(([, name]) => at('thigh_' + name)), middle = (hips[0].y + hips[1].y) / 2;
    hips.forEach(p => p.sub(new Vector3(x, middle - high, z)).applyQuaternion(facing));
    Object.assign(joints, legsOver.legs({ l: hips[0], r: hips[1] }));
  }
  for (let pass = 0; pass < 3; pass++) {
    if (legsOver) putLegs();
    else for (const [side, name, sign] of sides) {
      // The foot goes where the knee is, or ahead of it. On a seat that is high
      // for these legs the shanks stay upright and the heels come up.
      const heel = clamp(high - shank - .36 * thigh, 0, .04 * scale), tall = high - heel, drop = (tall - shank) / thigh, knee = Math.sqrt(Math.max(.2, 1 - drop * drop)) * thigh, free = plan.cross ? 1 : clamp(1.6 - 4 * drop, 0, 1), out = spread[side] / degrees, inner = plan.cross && Math.abs(measured.hips[name][0]) + .055 * scale;
      const most = Math.sqrt(Math.max(.01, (.995 * (thigh + shank)) ** 2 - tall * tall - (inner ? 2 * inner : 0) ** 2)), behind = plan.cross && place[side] < Math.max(place.left, place.right) ? .42 * shank : 0;
      const ahead = clamp(knee + free * place[side] * shank, .1, most - behind), turn = sign * (spread[side] + vary(sign > 0 ? 16 : 17, 4, 5, -4, 14) + (inner ? 9 : 0)) / degrees;
      const x = inner ? sign * inner : -sign * ahead * Math.sin(out), z = -ahead * Math.cos(out), s = Math.sin(turn), c = Math.cos(turn);
      Object.assign(joints, bendLeg({ name, sign, thigh, shank, dx: x * c - z * s, dz: x * s + z * c, turn }, tall));
      joints['ankle_' + name].flex += Math.asin(heel / (.15 * scale)) * degrees;
    }
    human.setPose(pose);
    human.root.updateMatrixWorld(true);
    high = (at('thigh_l').y + at('thigh_r').y) / 2 - ankle;
    // The line from the hips to the shoulders decides how far somebody leans.
    const up = at('upperarm_l').add(at('upperarm_r')).sub(at('thigh_l')).sub(at('thigh_r')), yaw = root.yaw ?? 0;
    joints.spine.lean += .9 * (incline - Math.atan2(up.x * Math.sin(yaw) + up.z * Math.cos(yaw), up.y) * degrees);
  }
  joints.head.pitch -= .5 * joints.spine.lean;
  if (legsOver) legsOver.settle(() => {
    putLegs();
    human.setPose(pose);
    human.root.updateMatrixWorld(true);
  });
  if (backrest) settleBack(human, pose, backrest, rests);
  // A skirt hangs from the thighs with no seat under it, and lower thighs would
  // take it further in. Crossed legs have settled on each other, one foot in the air.
  const lands = !skirt && !legsOver;
  if (lands) settleFeet(human, pose);
  if (upright) return { pose, legs: manner };

  // One hand lies further along than the other, and on somebody who leans back
  // both lie a little nearer the hips.
  const apart = vary(30, 0, .08, -.13, .13), usual = .64 + .004 * Math.min(0, incline);
  const rest = (channel, sign) => ({ along: clamp(usual + sign * apart + vary(channel, 0, .04, -.08, .08), .46, .8), inward: vary(channel + 1, .004, .018, -.015, .045) * scale, turn: vary(channel + 2, 14, 13, -6, 44) });
  const over = chance(18) < .5 ? 'left' : 'right', under = over === 'left' ? 'right' : 'left';
  const together = way => {
    const { strain, ...folded } = foldHands(human, pose, way, { over, raised: way === 'clasp' ? vary(33, .1, .1, 0, .3) : 0, scale, length: thigh + shank, crossed: Boolean(legsOver) });
    // Not everybody's arms go round the chest.
    if (way === 'crossed' && !hands && strain > .03) return together('clasp');
    // The trunk goes along with the arms, and takes the hips with it.
    if (lands) settleFeet(human, folded.pose);
    return { hands: way, legs: manner, pose: folded.pose };
  };
  if (['between', 'crossed', 'clasp'].includes(use)) return together(use);
  if (legsOver) {
    // One hand lies over the upper knee, the other one on its back, or over the
    // shin that lies across. An arm on an armrest stays there.
    const spots = spotsOn(legsOver, across, vary, skirt);
    if (use === 'armrests') {
      const handRest = Object.fromEntries(rails.map(side => [side, { rail: armrests[side] }]));
      human.setPose({ ...pose, handRest });
      pose.handRest = holdLap(human.skeleton, handRest);
      for (const side of rails) delete spots[side];
      // Nothing is left to lie on.
      if (Object.values(spots)[0] === 'hand') spots[legsOver.over] = spotsOn(legsOver, false, vary, skirt)[legsOver.under];
    }
    const { reached, bare, pose: laid } = layHands(human, pose, spots, { scale, yaw: root.yaw });
    if (bare === false && hands) throw new RangeError(`This figure has no skin under its clothes for hands: '${hands}' on crossed legs. Use 'clasp' or 'crossed', or leave hands out`);
    if (!reached && !hands) { delete pose.handRest; return together('clasp'); }
    human.setPose(laid);
    human.root.updateMatrixWorld(true);
    return { pose: laid, hands: use, legs: manner };
  }
  let handRest;
  if (use === 'lap') {
    const gap = Math.abs(at('thigh_l').x - at('thigh_r').x) / 2 + .4 * thigh * Math.sin(spread[under] / degrees);
    handRest = { [under]: { along: vary(19, .5, .05, .42, .6), inward: gap * vary(20, .5, .15, .2, .8), turn: vary(21, 52, 8, 36, 66) }, [over]: { along: .45, turn: vary(22, 50, 8, 34, 64), on: under } };
  } else {
    handRest = { left: rest(23, 1), right: rest(26, -1) };
    // On a chair with armrests both arms use them, or just one.
    if (use === 'armrests') for (const side of rails) if (rails.length === 1 || side === over || chance(29) < .55) handRest[side] = { rail: armrests[side] };
  }
  const lay = () => {
    human.setPose({ ...pose, handRest });
    pose.handRest = holdLap(human.skeleton, handRest);
    human.setPose(pose);
    human.root.updateMatrixWorld(true);
  };
  lay();
  // The front of a thick jacket holds the wrists off the thighs, and the hands
  // would stand on their fingertips.
  const tipped = ([, name]) => { const along = b => at(b + name), drop = (from, to) => Math.asin(from.sub(to).normalize().y) * degrees; return drop(along('hand_'), along('middle_01_')) - drop(along('thigh_'), along('calf_')); };
  // Such a hand goes to the other armrest as well.
  if (use === 'armrests') {
    const [other] = sides.filter(([side]) => !handRest[side].rail && armrests[side] && tipped([side, side[0]]) > 8);
    if (other) { handRest[other[0]] = { rail: armrests[other[0]] }; lay(); }
  }
  // Who cannot reach the lap, or only through a wide trunk, folds the hands on it.
  if (!hands && use !== 'armrests') {
    const body = createBodyEnvelope(human.skeleton), outline = body.read([], .5, { legs: false }), n = new Vector3(), { share } = findLap(human.skeleton, undefined, handRest);
    if (Math.min(share.left, share.right) < .9 || use === 'thighs' && Math.max(...sides.map(tipped)) > 15 || sides.some(([, name]) => [.7, 1].some(share => body.distance(outline, at('upperarm_' + name).lerp(at('lowerarm_' + name), share), n) < .02))) {
      delete pose.handRest;
      return together('clasp');
    }
  }
  return { pose, hands: use, legs: manner };
}
