// Sitting, kneeling and squatting on the floor, and the way between there and
// standing. Metres, seconds, radians, +Y up. See docs/floor-postures.md.
import { Vector3 } from 'three';
import { wornLevels } from '../shared/cloth.mjs';
import { isAdult } from '../shared/grown.mjs';
import { finish as now } from '../shared/pose-grid.mjs';
import { pregnancyAmounts, pregnancyOf } from '../shared/pregnancy.mjs';
import { sortedAhead } from '../shared/seat-contact.mjs';
import { inTurn, lasting } from '../shared/spare-time.mjs';
import { createFloorBody, V, mix } from './floor-body.mjs';
import { laying, makingFloorCloth } from './floor-cloth.mjs';
import { createFloorHands } from './floor-hands.mjs';
import { createStanceMotion, measured } from './floor-motion.mjs';
import { crossLegged, fitStance, frontFoot, halfKneel, holdKnees, opening, pushOff, rollOver, sideSit, squat, standing, trunk } from './floor-stances.mjs';
import { clamp, finite, handSide, known, positive } from './vectors.mjs';

const DEG = 180 / Math.PI, FOLDED = 113, POINTS = 46, EARLY = .2;
export const FLOOR_POSTURES = ['cross_legged', 'side_sit', 'one_knee', 'deep_squat'];
export const FLOOR_SUPPORTS = ['auto', 'none', 'knee', 'floor'];
export const KNEEL_TASKS = ['rest', 'shoelace', 'pick_up', 'speak'];
// How far joints go in these postures, in degrees. Sources: docs/floor-postures.md.
export const FLOOR_LIMITS = { hipFlexion: 125, kneeFlexion: 150, ankleDorsiflexion: 42, anklePlantarflexion: 50, ankleEversion: 20 };

const settings = ['side', 'variant', 'heels', 'task', 'age', 'strength', 'flexibility', 'position', 'yaw'];

function read(human, options, extra) {
  known(options, [...settings, ...extra], 'A floor posture');
  if (!isAdult(human) || human.disposed) throw TypeError('Floor postures take an assembled adult');
  const { side = 'right', variant = 'symmetric', heels = 'auto', task = 'rest', age = 35, strength, flexibility, position = {}, yaw = 0 } = options;
  handSide(side);
  if (!['symmetric', 'relaxed'].includes(variant)) throw RangeError('Expected variant symmetric or relaxed');
  if (!['auto', 'flat', 'raised'].includes(heels)) throw RangeError('Expected heels auto, flat or raised');
  if (!KNEEL_TASKS.includes(task)) throw RangeError('Expected task ' + KNEEL_TASKS.join(', '));
  if (!(finite(age, 'age') >= 18)) throw RangeError('Floor postures take an adult age');
  // Strength of the legs and suppleness both go down with the years.
  const old = clamp((age - 35) / 50, 0, 1), power = strength ?? 1 - .7 * old, ease = flexibility ?? .75 - .55 * old;
  for (const [name, value] of [['strength', power], ['flexibility', ease]]) if (!(finite(value, name) >= 0 && value <= 1)) throw RangeError(`Expected ${name} from 0 to 1`);
  known(position, ['x', 'y', 'z'], 'A floor position');
  const { x = 0, y = 0, z = 0 } = position;
  const skirt = human.lod[0].some(({ userData }) => userData.hangs);
  // The thighs meet a belly long before it is at its largest. A skirt holds them together.
  const belly = skirt ? 0 : Math.sqrt(pregnancyAmounts(pregnancyOf(human.skeleton))?.belly ?? 0);
  return { skirt, belly, side, variant, heels, task, age, power, ease, old, origin: new Vector3(finite(x, 'x'), finite(y, 'y'), finite(z, 'z')), yaw: finite(yaw, 'yaw') };
}

const smooth = x => { const u = clamp(x, 0, 1); return u * u * (3 - 2 * u); };

// Somebody with stiff ankles squats on the balls of the feet.
const heelsOf = ({ heels, ease }) => heels === 'auto' ? ease < .45 ? 'raised' : 'flat' : heels;

function specOf(posture, set) {
  if (posture === 'cross_legged') return crossLegged({ ease: set.ease, relaxed: set.variant === 'relaxed' });
  if (posture === 'side_sit') return sideSit({ ease: set.ease });
  if (posture === 'one_knee') return halfKneel({ task: set.task, belly: set.belly });
  if (posture === 'deep_squat') return squat({ heels: heelsOf(set), depth: .7 + .3 * set.ease, closed: set.skirt, belly: set.belly });
  throw RangeError('Expected posture ' + FLOOR_POSTURES.join(', '));
}

// Every stance is fitted once, and the hands find their places in it.
function* stage(human, set) {
  human.setPose({ surfaceY: set.origin.y });
  yield;
  const body = createFloorBody(human, set);
  yield;
  const cloth = yield* makingFloorCloth(human, set.origin.y);
  yield;
  const hands = createFloorHands(body, cloth.lap);
  function* fit(spec) {
    for (let pass = 0; ; pass++) {
      let stance = yield* fitStance(body, spec), frames = body.pose(stance);
      if (body.worn) yield* laying(body.worn.lay);
      if (!pass && body.press(stance) > .001) {
        frames = body.pose(stance = yield* fitStance(body, spec));
        if (body.worn) yield* laying(body.worn.lay);
      }
      stance.holds = {};
      if (Object.values(spec.hands ?? {}).some(want => want?.kind === 'thigh')) {
        yield;
        yield* sortedAhead(human.skeleton, 0);
        if (cloth.lap) yield* cloth.lap.ready();
      }
      for (const hand of ['near', 'far']) {
        yield;
        stance.holds[hand] = hands.find(hand, spec.hands?.[hand], stance, frames);
      }
      // Where an arm is too short for the floor, the trunk comes down to it.
      const miss = Math.max(...Object.values(stance.holds).map(hold => hold.miss ?? 0));
      if (miss < .0006 || pass > 5) return stance;
      const { to } = spec, more = Math.min(12, 2 + miss / .35 * DEG);
      spec = { ...spec, trunk: { ...spec.trunk, [to]: spec.trunk[to] + more } };
    }
  }
  return { body, cloth, hands, fit };
}

// Radians, as FLOOR_LIMITS counts them.
function flexOf(body, stance) {
  const hips = body.hipsOf(stance.trunk), angles = {}, down = V(0, -1, 0).applyQuaternion(body.frame(stance.trunk)).applyQuaternion(body.facing.clone().invert());
  for (const leg of ['near', 'far']) {
    const { knee, ankle, foot } = stance[leg], shin = knee.clone().sub(ankle), up = V(0, 1, 0).applyQuaternion(foot), room = V(body.k * shin.x, shin.y, shin.z);
    const toes = V(0, 0, 1).applyQuaternion(foot);
    const thigh = knee.clone().sub(hips[leg]);
    thigh.x *= body.k;
    angles[body.names[leg]] = { hip: thigh.angleTo(down), knee: knee.clone().sub(hips[leg]).angleTo(ankle.clone().sub(knee)), ankle: Math.atan2(room.dot(toes), room.dot(up)),
      out: Math.asin(clamp(room.normalize().dot(V(1, 0, 0).applyQuaternion(foot)), -1, 1)) * (body.names[leg] === 'left' ? 1 : -1) };
  }
  return angles;
}

// Draw one moment: legs and trunk, the clothes over them, the arms, the sleeves
// and at last whatever reaches the floor.
function show({ human, body, hands, cloth, motion, at = t => t / motion.duration }, t) {
  cloth.undo();
  const { stance, legs, feet } = motion.pose(t);
  body.worn?.lay();
  const arms = motion.reach(hands, t);
  human.root.updateMatrixWorld(true);
  body.worn?.sleeves();
  cloth.lay(at(t));
  wornLevels.get(human.skeleton)?.afterWalk?.(0, true);
  const out = { time: t, seated: motion.seated(t), hips: body.point(V(stance.trunk.x, stance.trunk.y, stance.trunk.z)), feet: {}, hands: {} }, flex = flexOf(body, stance);
  for (const leg of ['near', 'far']) {
    const { move, from, to, rolls, knee } = legs[leg], name = body.names[leg];
    out.feet[name] = { ...feet[name], hipFlexion: flex[name].hip, kneeFlexion: flex[name].knee, ankleDorsiflexion: flex[name].ankle, anklePlantarflexion: -flex[name].ankle, ankleEversion: flex[name].out, kneeDown: Boolean(knee), planted: rolls || !move || Boolean(move.stays && from.on && to.on) };
    const arm = arms[leg];
    out.hands[name] = { position: arm.position, contact: arm.on };
  }
  return out;
}

function controller(scene, duration) {
  let disposed = false;
  return {
    sample(seconds) {
      if (disposed || scene.human.disposed) throw Error('This floor motion is disposed');
      return show(scene, clamp(finite(seconds, 'seconds'), 0, duration));
    },
    dispose() { disposed = true; scene.cloth.dispose(); } };
}

// A posture on the floor. `pose()` puts the figure in it.
export const createFloorPosture = (human, options) => now(resting(human, options));
function* resting(human, options = {}) {
  const { posture = 'cross_legged', ...given } = options, set = read(human, given, []);
  const built = yield* stage(human, set), { body, cloth, hands, fit } = built, stance = yield* fit(specOf(posture, set));
  const still = at => ({ at, trunk: stance.trunk }), keep = part => ({ first: part, moves: [] });
  const motion = yield* measured(body, { stops: [still(0), still(.1)], near: keep(stance.near), far: keep(stance.far), sits: stance.sits ? [[0, .1]] : [], duration: .1,
    hands: { near: keep(stance.holds.near), far: keep(stance.holds.far) } });
  if (cloth.nets.length) {
    // Down from standing, by way of a squat to the seat.
    const way = [stance, ...posture === 'one_knee' || posture === 'deep_squat' ? [] : [yield* fit({ ...squat({ depth: .8, closed: true }), hands: {} })], yield* fit({ ...standing(), hands: {} })];
    const track = leg => ({ first: way[0][leg], moves: way.slice(1).map((to, i) => ({ to: to[leg], start: 1.2 * i, end: 1.2 * (i + 1) })) }), duration = 1.2 * (way.length - 1);
    const down = createStanceMotion(body, { stops: way.map(({ trunk }, i) => ({ at: 1.2 * i, trunk })), near: track('near'), far: track('far'), duration, rough: true });
    yield* cloth.followed(t => down.pose(t), duration, true, 1);
    yield* motion.lieOn(hands, cloth.bed);
  }
  const { sample, dispose } = controller({ human, body, hands, motion, cloth, at: () => 0 }, .1);
  return { posture, pose: () => sample(0), dispose };
}

// A foot goes from beside the seat to its place in front, as far out on the way
// as it takes for the thigh not to be folded against the belly. Flat on the floor
// there it `points` down by so many degrees.
function* stepOut(body, seat, to, trunk, leant, seconds) {
  // Who leans back sits on another part of the seat, lower or higher.
  const still = createStanceMotion(body, { stops: [0, .1].map(at => ({ at, trunk })), near: { first: to, moves: [] }, far: { first: seat.far, moves: [] }, sits: [[0, .1]], duration: .1 }).pose(0).stance, points = -flexOf(body, still)[body.names.near].ankle * DEG;
  let best = null;
  for (let ahead = .1; ahead < .3; ahead += .06) {
    const how = { lift: .045, ahead, lands: true }, way = createStanceMotion(body, { stops: [{ at: 0, trunk: seat.trunk }, { at: leant, trunk }, { at: seconds, trunk }], near: { first: seat.near, moves: [{ to, start: 0, end: seconds, ...how }] }, far: { first: seat.far, moves: [] }, duration: seconds, rough: true });
    let most = 0;
    for (let n = 1; n < 24; n++) most = Math.max(most, flexOf(body, way.pose(n / 24 * seconds).stance)[body.names.near].hip * DEG);
    yield;
    if (!best || most < best.most - .5) best = { how, most };
    if (most < FOLDED) break;
  }
  return { how: best.how, points };
}

// The stops on the way up, seconds apart, with what each leg and hand does.
function* routeUp(from, set, { body, hands: solver, fit }, support) {
  const slow = 1 + .75 * set.old + .5 * (1 - set.power) * (1 - set.old), stops = [], near = [], far = [], sits = [], hold = { near: [], far: [] };
  let t = 0;
  const stop = (trunk, after = 0) => { t += after * slow; stops.push({ at: t, trunk }); return t; };
  const move = (list, to, a, b, how = {}) => list.push({ to, start: a, end: b, ...how });
  const first = {};

  if (from === 'deep_squat') {
    const spec = specOf(from, set), low = yield* fit(spec), high = yield* fit(standing({ feet: Object.fromEntries(['near', 'far'].map(leg => [leg, { ...spec[leg], lift: 0 }])) }));
    Object.assign(first, low);
    stop(low.trunk);
    const middle = { ...low.trunk, y: .42 * low.trunk.y + .58 * high.trunk.y, z: .7 * low.trunk.z, lean: low.trunk.lean + .16, bend: low.trunk.bend + .08 };
    stop(middle, .65);
    stop({ ...high.trunk, y: high.trunk.y - .05, z: .2 * low.trunk.z, lean: .4 * low.trunk.lean, bend: .4 * low.trunk.bend, nod: .5 * low.trunk.nod }, .5);
    stop(high.trunk, .4);
    // The hands open in front of the knees before they come down at the sides.
    const open = yield* fit({ ...spec, trunk: { ...spec.trunk, y: .8, z: .7 * spec.trunk.z, lean: spec.trunk.lean + 9, bend: spec.trunk.bend + 5 },
      hands: Object.fromEntries([['near', 1], ['far', -1]].map(([hand, s]) => [hand, { kind: 'at', at: [s * .3, .64, .5], fingers: [-s * .15, -.9, .4], palm: [-s, -.1, -.3], elbow: [s * .6, .8, .1], on: 'chest' }])) });
    // On their way down they go round hips that pregnancy has made wider.
    const begin = .47 * t, until = set.belly ? t : .95 * t;
    const round = leg => now => { const u = (now - begin) / (until - begin); return V(body.k * body.legs[leg].sign * .1 * set.belly * smooth(u / .4) * smooth((1 - u) / .2), 0, 0).applyQuaternion(body.facing); };
    for (const [list, leg] of [[near, 'near'], [far, 'far']]) { move(list, high[leg], 0, .7 * t); move(hold[leg], open.holds[leg], .1 * t, begin, { lift: 0 }); move(hold[leg], high.holds[leg], begin, until, { lift: 0, ...set.belly && { off: round(leg) } }); }
    return finish(high);
  }

  // On one knee: where it is on the floor, and which way it faces.
  // From a seat the front foot lands nearer and further out, under its knee. It points
  // ahead beside a belly as well: turned out, it would pull the hips off the floor.
  let knee = [-.105, 0], turn = 0, kneel;
  const { belly } = set, open = from === 'one_knee' ? opening(set) : 0;
  const front = from === 'one_knee' ? frontFoot(open) : { across: .33 + .18 * belly, reach: .376 - .1 * belly };
  const pushes = support !== 'none', reaches = support === 'floor';
  const hands = { near: pushes ? { kind: 'thigh', along: .8 } : { kind: 'hang' }, far: { kind: 'hang' } };
  if (from !== 'one_knee') {
    const seat = yield* fit(specOf('side_sit', set)), start = from === 'side_sit' ? seat : yield* fit(specOf(from, set));
    Object.assign(first, start);
    const shin = seat.far.ankle.clone().sub(seat.far.knee);
    knee = [seat.far.knee.x, seat.far.knee.z];
    turn = Math.atan2(-shin.x, -shin.z) * DEG;
    stop(start.trunk);
    if (start !== seat) {
      // Leaning back makes room for the knee that swings past.
      stop(Object.fromEntries(Object.entries(start.trunk).map(([key, v]) => [key, mix(v, seat.trunk[key], .5) - (key === 'lean' ? .19 : 0)])), .85);
      stop({ ...seat.trunk, lean: seat.trunk.lean - .12 }, .65);
      move(far, seat.far, .06 * t, .97 * t, { lift: .05, ahead: .72 });
      move(near, seat.near, .25 * t, .85 * t, { lift: .02 });
      move(hold.near, seat.holds.near, 0, .55 * t, { lift: .06, free: true, sure: t });
      move(hold.far, seat.holds.far, .1 * t, .9 * t, { lift: .05 });
    }
    // The front foot is planted from the seat, so that it bears weight before the hand lets go.
    const seated = t, back = { ...seat.trunk, lean: seat.trunk.lean - .4 }, leant = stop(back, .36), sat = stop(back, .34);
    kneel = yield* fit({ ...halfKneel({ knee, turn, belly, open, ...front, lean: 12, bend: 22, nod: 12 }), hands });
    const { how, points } = yield* stepOut(body, seat, kneel.near, back, leant - seated, sat - seated), heel = body.onHeel('near', kneel.near, Math.max(0, points - POINTS) / DEG);
    move(near, heel, seated, sat, how);
    const over = stop(trunk(rollOver({ knee, turn, belly })), .72);
    sits.push([0, sat + .12 * (over - sat)]);
    move(near, kneel.near, sat, sat + .7 * (over - sat), { stays: true });
    const up = stop(kneel.trunk, .8);
    move(far, kneel.far, sat + .1 * (over - sat), up, { stays: true });
    // The hand beside the seat pushes with its palm, then with its fingertips.
    const side = specOf('side_sit', set), tips = solver.tip('near', seat.holds.near, (yield* fit({ ...side, hands: { near: { ...side.hands.near, tips: 64 } } })).holds.near);
    move(hold.near, tips, sat + .1 * (over - sat), sat + .7 * (over - sat), { roll: true, sure: sat + .7 * (over - sat) });
    move(hold.near, kneel.holds.near, over, up + .12, { lift: .04 });
    // The other one leaves the thigh before the cloth there moves, or lands once it lies.
    move(hold.far, kneel.holds.far, sat - .3 * (over - sat), up, { lift: .05 });
  } else {
    kneel = yield* fit(specOf(from, set));
    Object.assign(first, kneel);
    stop(kneel.trunk);
  }
  const low = halfKneel({ knee, turn, belly, open, ...front, forward: .13, lean: reaches ? 24 : pushes ? 18 : 15, bend: reaches ? 52 : pushes ? 38 : 32, nod: reaches ? 30 : 18 });
  // On a hand, the trunk leans over to it.
  const loaded = yield* fit({ ...low, trunk: { ...low.trunk, side: reaches ? -14 : 0 }, hands: { near: hands.near, far: reaches ? { kind: 'floor', at: beside(knee, turn, -.12, .55), turn: -turn, tips: 55 } : hands.far }, to: 'bend' });
  const before = t, load = stop(loaded.trunk, reaches ? .9 : .5);
  move(near, loaded.near, before, load, { stays: true });
  move(far, loaded.far, before, load, { stays: true });
  move(hold.near, loaded.holds.near, before + (from === 'one_knee' ? 0 : .2), load, { lift: .02 });
  move(hold.far, loaded.holds.far, before, load - .1, { lift: .02, sure: load });
  const { x, z, turn: back } = loaded.far.on, push = yield* fit({ ...pushOff({ knee, turn, belly, open, ...front, foot: { x, z, turn: back * DEG } }), hands });
  const pushed = stop(push.trunk, .55);
  move(near, push.near, load, pushed, { stays: true });
  // The back foot leaves a little before its leg is straight, or it would hold the hips back.
  const leaves = pushed - EARLY * (pushed - load);
  move(far, push.far, load, leaves);
  move(hold.near, push.holds.near, load, pushed, { lift: 0 });
  move(hold.far, push.holds.far, load + .15 * (pushed - load), pushed + .1, { lift: .02 });
  const [cx, cz] = beside(knee, turn, front.across - .135, front.reach), high = yield* fit(standing({ x: cx, z: cz, turn, open }));
  // The hips are nearly up before the trunk is.
  const nearly = { ...high.trunk, y: high.trunk.y - .055, x: .8 * high.trunk.x + .2 * push.trunk.x, z: .8 * high.trunk.z + .2 * push.trunk.z, lean: .32 * push.trunk.lean, bend: .4 * push.trunk.bend, nod: .5 * push.trunk.nod };
  stop(holdKnees(body, nearly, [{ leg: 'near', to: high.near.ankle, length: .985 * (body.legs.near.a + body.legs.near.b), most: true }]), .5);
  const end = stop(high.trunk, .45);
  move(near, high.near, pushed, pushed + .75 * (end - pushed), { stays: true });
  move(far, high.far, leaves, pushed + .8 * (end - pushed), { lift: .05, lands: true });
  move(hold.near, high.holds.near, pushed + .1 * (end - pushed), end, { lift: .02 });
  move(hold.far, high.holds.far, pushed + .12, end, { lift: 0 });
  return finish(high);

  function finish(high) {
    return { stops, near: { first: first.near, moves: near }, far: { first: first.far, moves: far }, sits, duration: t, high, first,
      hands: { near: { first: first.holds.near, moves: hold.near }, far: { first: first.holds.far, moves: hold.far } } };
  }
}
// A point beside the knee that is down: across towards the other one, and ahead.
const beside = (knee, turn, across, ahead) => {
  const s = Math.sin(turn / DEG), c = Math.cos(turn / DEG);
  return [knee[0] + across * c + ahead * s, knee[1] - across * s + ahead * c];
};

// Nobody needs a hand on the way up from a squat, which goes over no knee.
function supportOf(support, posture, { power, age }) {
  if (!FLOOR_SUPPORTS.includes(support)) throw RangeError('Expected support ' + FLOOR_SUPPORTS.join(', '));
  return posture === 'deep_squat' ? 'none' : support !== 'auto' ? support : power < .45 ? 'floor' : power < .95 || age >= 35 ? 'knee' : 'none';
}

// From the floor to standing. `position` and `yaw` are those of the posture on
// the floor, `end` tells where the figure stands afterwards.
export const floorToStand = (human, options) => now(rising(human, options));
function* rising(human, options = {}) {
  const { from = 'cross_legged', support = 'auto', duration: wished, ...given } = options, set = read(human, given, []);
  return yield* travel(human, set, from, supportOf(support, from, set), wished, false);
}

function* travel(human, set, posture, support, wished, down) {
  if (!FLOOR_POSTURES.includes(posture)) throw RangeError('Expected posture ' + FLOOR_POSTURES.join(', '));
  if (wished !== undefined) positive(wished, 'duration');
  const built = yield* stage(human, set), route = yield* routeUp(posture, set, built, support), { body, cloth, hands } = built;
  const motion = yield* measured(body, route);
  const own = route.duration, duration = wished ?? own * (down ? 1.1 : 1), { x, z, turn } = route.high.trunk;
  // The way down is the way up backwards, moved so that it begins where asked.
  const yaw = set.yaw + (down ? body.k * turn : 0), place = (p, yaw) => { const { x, y, z } = body.point(p); return { position: { x, y, z }, yaw }; };
  if (down) body.move({ yaw, from: V(x, 0, z), to: set.origin });
  const stand = place(V(x, 0, z), yaw - body.k * turn), floor = place(V(), yaw);
  yield* cloth.followed(t => motion.pose(t), own, down);
  yield* motion.settle(hands, cloth);
  const { sample, dispose } = controller({ human, body, hands, motion, cloth }, own);
  return { posture, support, duration, stand, floor, sample: seconds => {
    const t = clamp(finite(seconds, 'seconds') / duration, 0, 1);
    return { ...sample((down ? 1 - t : t) * own), time: t * duration };
  }, dispose };
}

// The way down. The figure starts on its feet at `position`, facing `yaw`.
export const standToFloor = (human, options) => now(lowering(human, options));
function* lowering(human, options = {}) {
  const { to = 'cross_legged', support = 'auto', duration, ...given } = options, set = read(human, given, []);
  return yield* travel(human, set, to, supportOf(support, to, set), duration, true);
}

// The same three with skirts and coats in a worker, so that a page keeps drawing.
const prepared = making => (human, { signal, budget, wait, ...options } = {}) => inTurn(lasting(human, making(human, options)), { signal, budget, wait });
export const prepareFloorPosture = prepared(resting), prepareFloorToStand = prepared(rising), prepareStandToFloor = prepared(lowering);
