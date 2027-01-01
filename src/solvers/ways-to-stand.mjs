// The ordinary ways in which people stand. Every seed gives one person: where
// the feet are, which leg likes to carry, how the arms hang and where the head
// goes. The numbers are for one figure and stay the same for its whole life.
// Degrees, positive to the left and down. Metres. Sources: docs/life.md.
import { Vector3 } from 'three';
import { pregnancyAmounts, pregnancyOf } from '../shared/pregnancy.mjs';
import { sampleMotorNoise, sampleStance } from './motor-variability.mjs';
import { measureLegs } from './footstep-pose.mjs';
import { plainSole, readGround, restSole, tilt } from './ground.mjs';
import { habits } from './personal-choices.mjs';
import { createIdleLife } from './idle-life.mjs';
import { rigFor } from './locomotion-rig.mjs';
import { createPocketHands } from './pocket-hands.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { HAND_USES, planHandUse, strapSide } from './standing-hands.mjs';
import { joinBody, settled, strideOf } from './standing.mjs';

const clamp = (x, low, high) => Math.min(high, Math.max(low, x));

const trousers = /jeans|chinos|trousers|joggers|cargo_pants|bermuda_shorts/;

// How likely each use of the hands is on what this figure wears and carries.
// `behind` waits to be asked for: arms need room to come back from there. A bag
// is in the way of hands before the lap, and from mid-pregnancy the belly is in
// the way of hands folded or clasped in front. Both folded arms and a hand on the hip fling
// a cape open. On the hip, the elbow crumples the sleeve of an abaya and comes out of that
// of a man's kimono, and the wide sleeve of a woman's kimono can open in the crook of a
// folded arm. These wait to be asked for there.
function choices(human) {
  const { recipe, skeleton } = human, big = pregnancyOf(skeleton) >= 20;
  const ids = [...recipe.wardrobe ?? [], ...recipe.accessories ?? []].map(item => item.id ?? item), has = test => ids.some(id => test.test(id));
  const coat = has(/coat|jacket|blazer/), pack = has(/^backpack$/), bag = pack || has(/_bag$/), front = has(/^crossbody_bag$/), cape = has(/^wheelchair_cape$/), { pockets } = createPocketHands(human);
  const kimono = recipe.wardrobe?.find(item => (item.id ?? item) === 'kimono'), cut = kimono && (kimono.style ?? (human.meta?.family === 'male' ? 'men' : 'women'));
  return { crossed: big || cape || cut === 'women' ? 0 : 3, clasp: front || big ? 0 : 1.5, wrist: front ? 0 : 1, hip: cape || cut === 'men' || has(/^abaya$/) ? 0 : .4, pocket: !pockets('left').length || !pockets('right').length ? 0 : has(trousers) && !coat ? 3.5 : 2, strap: bag ? 4 : 0 };
}

// One of the ways to do it. Two thirds of all people take the first.
function mannerOf(use, chance) {
  const manners = Object.keys(HAND_USES[use]?.manners ?? {});
  return manners[chance < 2 / 3 ? 0 : 1 + Math.floor((3 * chance - 2) * (manners.length - 1))] ?? manners[0];
}

// Any number from 0 to 1 is as likely: a bell curve made level.
const chances = seed => channel => .5 + .5 * Math.tanh(.83 * sampleMotorNoise(0, { seed: 'hands ' + seed, channel }).value);

// The hand that does it, or lies on top. With folded arms and clasped hands that is
// about as often the left one. What one hand does alone is mostly for the right.
export const leadingHand = (seed, use, k = 0) => chances(seed)(10 + k) < ({ crossed: .55, clasp: .5 }[use] ?? .3) ? 'left' : 'right';

// `habit` from -1 (right) to 1 (left) is the leg that likes to carry. Pass
// `recipe.asymmetry.stance` if the figure has one. `uses` says what the hands
// do now and then: how many things, or their names. Planning takes a few
// seconds for each. Without any the arms hang. `ground`, `leftFoot` and `rightFoot`
// are those of planFootsteps, in the world, and `mark` is the pose entry that
// says where the figure stands: { root: { x, z, yaw }, surfaceY }.
export function planStanding(human, { seed = 0, habit, uses = 2, ...place } = {}) {
  const stance = planStance(human.skeleton, { seed, habit, ...place });
  const count = Array.isArray(uses) ? uses.length : uses;
  if (!(count >= 0 && count <= 6)) throw new RangeError('Expected uses as names or a number from 0 to 6');
  const chance = chances(seed);
  // `surfaceY` is where the lowest point of the figure goes.
  if (stance.feet.left.y != null) {
    const { left } = stance.feet, ankle = pose => (human.setPose({ surfaceY: 0, ...pose }), human.bones.foot_l.getWorldPosition(new Vector3()).y);
    stance.low = ankle() + left.y - ankle(createIdleLife({ seed, standing: stance }).sample(0, { pose: { surfaceY: 0 } }).pose);
  }
  const { legs } = stance, scale = (legs.thigh + legs.shank) / .86, stride = strideOf(stance), usual = settled(sampleStance(0, { seed, restlessness: 0, habit: stance.habit }).load);
  // Quite still, with the weight where it is wanted.
  const pose = (load, body) => human.setPose(createIdleLife({ seed, standing: stance, restlessness: 0, lean: () => ({ x: (load - usual) * stride.x }) }).sample(0, { pose: { surfaceY: 0, joints: joinBody({}, body, 1) } }).pose);
  // A thigh that is raised by a step is in the way of a hand on the same hip.
  const step = (stance.feet.left.y ?? 0) - (stance.feet.right.y ?? 0), straight = Math.abs(step) > .1 ? step > 0 ? 'right' : 'left' : null;
  const plan = (use, k) => planHandUse(human, use, { side: { strap: () => strapSide(human), hip: () => straight, pocket: () => straight }[use]?.() ?? leadingHand(seed, use, k),
    manner: mannerOf(use, chance(30 + k)), height: chance(50 + k), pace: .8 + .5 * chance(40 + k), pose, scale });
  // Where the head goes meanwhile: to one side, then to the other.
  const look = k => { const to = chance(60 + k) < .5 ? -1 : 1; return { rest: chance(70 + k), look: [[to * (9 + 9 * chance(80 + k)), 1 + 5 * chance(90 + k)], [-to * (4 + 9 * chance(100 + k)), 5 * chance(110 + k) - 2]] }; };
  const ways = Array.isArray(uses) ? uses.map(plan) : [], left = choices(human);
  while (ways.length < count) {
    const k = ways.length, total = Object.values(left).reduce((a, b) => a + b, 0);
    let pick = chance(k) * total;
    const use = Object.keys(left).find(name => (pick -= left[name]) < 0);
    if (!use) break;
    left[use] = 0;
    const way = plan(use, k);
    // Arms that do not reach round the chest, press into it or get into each
    // other's way do something else.
    if (way.strain < (use === 'crossed' ? .045 : .1) && way.clearance.body > -.03 * scale) ways.push(way);
  }
  // A free foot sometimes finds a more comfortable spot. The other one
  // carries through the step. Never move a foot put on a mark or on terrain.
  const every = 24 + 14 * chance(21), random = habits(seed, 'foot'), side = stance.habit > 0 ? 'right' : 'left';
  const foot = stance.feet[side], sign = side === 'left' ? 1 : -1;
  const change = { side, at: 3 * every + 4 * (random() - .5), period: 3 * every, duration: .46 + .15 * random(),
    x: sign * scale * (.014 + .018 * random()), z: (foot.z > .06 * scale ? -1 : 1) * scale * (.046 + .04 * random()),
    lift: scale * (.021 + .012 * random()) };
  return { ...stance, ...!stance.plants && { change }, ways: [null, ...ways.map((way, k) => ({ ...way, ...look(k) }))], first: Math.floor(chance(20) * (ways.length + 1)), every };
}

// Without hands and clothes: from the legs alone, at once.
export function planStance(skeleton, { seed = 0, habit, ground, mark, leftFoot, rightFoot, ...unknown } = {}) {
  checkObjectOptions(unknown, ['seed', 'habit', 'uses', 'ground', 'mark', 'leftFoot', 'rightFoot']);
  for (const [name, foot] of Object.entries({ leftFoot, rightFoot })) if (foot && ![foot.position?.x, foot.position?.z].every(Number.isFinite)) throw new TypeError(`Expected ${name} as { position: { x, z }, yaw } in metres and radians`);
  const legs = measureLegs(skeleton), scale = (legs.thigh + legs.shank) / .86, gap = legs.hips.l[0] - legs.hips.r[0];
  // A bell curve between two limits, one per name.
  const vary = (channel, mean, spread, low, high) => clamp(mean + spread * sampleMotorNoise(0, { seed: 'stand ' + seed, channel }).value, low, high);
  let side = habit ? Math.sign(habit) : vary(0, 0, 1, -1, 1) < 0 ? -1 : 1;
  const carried = pregnancyAmounts(pregnancyOf(skeleton))?.gait.stanceWidthAdd ?? 0;
  const width = scale * (vary(1, .18, .075, .1, .38) + carried), open = vary(2, 9, 8, 0, 36), ahead = scale * vary(3, .12, .085, -.07, .3);
  const free = clamp(.5 * open + vary(4, 16, 13, 2, 36), 0, 46), held = .25 * open;
  // The leg that carries stands under the body, the other one where it likes.
  const foot = (sign, carries) => ({ x: (sign * width - sign * gap) / 2, z: carries ? -.3 * ahead : .7 * ahead, turn: sign * (carries ? held : free) });
  const own = { left: foot(1, side > 0), right: foot(-1, side < 0) };
  const { feet = own, ...placed } = ground || leftFoot || rightFoot ? footholds(skeleton, legs, own, { ground, mark, leftFoot, rightFoot }) : {};
  // A foot on a step rests, and the lower one carries.
  const step = (feet.right.y ?? 0) - (feet.left.y ?? 0);
  if (!habit && Math.abs(step) > .05) side = Math.sign(step);
  const arm = channel => ({ raise: vary(channel, 0, 5, -12, 12), abduct: vary(channel + 1, -3, 1.5, -7, 0), twist: vary(channel + 2, 4, 7, -8, 18),
    elbow: vary(channel + 3, 7, 8, -4, 30), wrist: vary(channel + 4, 3, 6, -8, 16) });
  const hips = clamp(.35 * Math.atan2(feet.right.z - feet.left.z, width) * 57.29577951308232 + vary(5, 0, 2, -4, 4), -11, 11);
  return { ...placed, legs, habit: habit ?? side * vary(6, .3, .2, 0, .8), feet, hips, chest: -.5 * hips + vary(7, 0, 2, -4, 4), spine: vary(8, 1, 1.6, -2, 5),
    arms: { left: arm(20), right: arm(30) }, head: { yaw: vary(9, 0, 6, -13, 13), pitch: vary(10, 1, 3, -5, 8), tilt: vary(11, 0, 2.6, -6, 6) } };
}

// Lay both soles on the ground, near where the stance wants them. An edge under
// a sole sends the foot to the closest place that holds it.
function footholds(skeleton, legs, own, { ground, mark: { root: { x: x0 = 0, z: z0 = 0, yaw = 0 } = {}, surfaceY = 0 } = {}, ...given }) {
  const rig = rigFor(skeleton), land = readGround(ground ?? (() => surfaceY)), c = Math.cos(yaw), s = Math.sin(yaw);
  const plants = {};
  let level = null;
  const feet = Object.fromEntries(['left', 'right'].map(name => {
    // At rest the ankles are under the hips, and those over the root.
    const [hipX] = legs.hips[name[0]], { height: ankle, ball, under } = rig[name], sole = under ?? plainSole(legs.length, { height: ankle, ball: ball.z });
    const { x, z, turn } = own[name], asked = given[name + 'Foot'];
    // Where the ankle stands in the world. Walks count turns to the right.
    const facing = asked ? asked.yaw ?? -yaw : -yaw - turn / 57.29577951308232;
    const u = hipX + x, from = asked?.position ?? { x: x0 + u * c + z * s, z: z0 - u * s + z * c };
    if (asked && Math.hypot(from.x - x0 - hipX * c, from.z - z0 + hipX * s) > .8 * (legs.thigh + legs.shank)) throw new RangeError(`${name}Foot is out of reach of this figure`);
    let best = null;
    for (let ring = 0; ring <= (asked ? 0 : 12) && !(best?.good >= .97 - .012 * ring); ring++) for (let k = 0; k < (ring ? 12 : 1); k++) {
      const angle = facing + k * Math.PI / 6, away = .015 * ring, at = { x: from.x - away * Math.sin(angle), z: from.z + away * Math.cos(angle) };
      const rest = restSole(sole, land, at.x, at.z, facing);
      // Rather both feet on one tread.
      const good = Math.min(.97, rest.support) - .012 * ring - (level === null ? 0 : Math.abs(rest.height - level));
      if (!best || good > best.good + 1e-9) best = { at, rest, good };
    }
    if (!asked && !given.rightFoot) level = best.rest.height;
    plants[name] = { position: best.at, yaw: facing };
    const { at, rest: { height, across, along } } = best, turned = -yaw - facing, up = tilt(across, along, [0, ankle, 0]);
    // The ankle leans over with the foot.
    const dx = at.x - x0, dz = at.z - z0, ct = Math.cos(turned), st = Math.sin(turned);
    return [name, { x: dx * c - dz * s - hipX + up[0] * ct + up[2] * st, y: height - surfaceY + up[1] - ankle, z: dx * s + dz * c + up[2] * ct - up[0] * st,
      turn: turned * 57.29577951308232, across, along }];
  }));
  // Where both soles are in the world, for a walk that ends there.
  return { feet, plants, mark: { x: x0, z: z0, yaw, surfaceY } };
}
