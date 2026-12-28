// How people use the fixtures of a bathroom, for the drawings of an architect:
// seated on a toilet, washing hands at a basin, standing before a wall bowl.
// Clothed ergonomic postures with the feet, the free space round the body and
// where the fixture stands. Metres, angles in degrees, positive left and down.
// Sources: docs/fixtures.md.
import { Vector3 } from 'three';
import { adultsOnly } from '../shared/grown.mjs';
import { createBodyEnvelope } from '../shared/body-envelope.mjs';
import { holdLap } from '../shared/lap-hands.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { measureLegs } from './footstep-pose.mjs';
import { solveHandChain, solveTwoHandTargets } from './hand-ik.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { createArmReader } from './standing-hands.mjs';
import { bendLeg, solveStanding, strideOf } from './standing.mjs';

const clamp = (x, low, high) => Math.min(high, Math.max(low, x)), degrees = 180 / Math.PI;
const sides = [['left', 'l', 1], ['right', 'r', -1]];

// Usual sizes. `seat`, `rim` and `stool` are heights above the floor, `depth`
// runs from the front edge to the wall. `ring` is the seat of a toilet, whose
// back edge lies `behind` the middle between the hips.
export const FIXTURES = Object.freeze({
  toilet: Object.freeze({ ways: Object.freeze(['upright', 'squat']), seat: .42, stool: Object.freeze({ upright: 0, squat: .15 }), ring: Object.freeze({ width: .37, depth: .44, behind: .16 }) }),
  basin: Object.freeze({ ways: Object.freeze(['wash']), rim: .85, depth: .5, width: .6 }),
  wall_bowl: Object.freeze({ ways: Object.freeze(['stand']), rim: .62, depth: .34, width: .36 }),
});
const OPTIONS = { toilet: ['seat', 'stool'], basin: ['rim', 'depth', 'wall'], wall_bowl: ['rim', 'depth', 'wall'] };
const LIMITS = { seat: [.3, .6], stool: [0, .25], rim: [.4, 1.1], depth: [.15, .8], wall: [.2, 1.5] };

const point = (human, name) => human.bones[name].getWorldPosition(new Vector3());
const middle = (human, name) => point(human, name + '_l').lerp(point(human, name + '_r'), .5);
const show = (human, pose) => { human.setPose(pose); human.root.updateMatrixWorld(true); };

// How the trunk, the legs and the arms go on a toilet. `lean` is the line from
// the hips to the shoulders, `roll` how far the pelvis tips back against it.
const SEATED = {
  upright: { lean: 5, roll: 15, open: 9, ahead: .1 },
  squat: { lean: 29, roll: 22, open: 13, ahead: .06 },
};

function sitOn(human, way, { seat, stool }, vary) {
  show(human, { surfaceY: 0 });
  const ankle = point(human, 'foot_l').y, measured = measureLegs(human.skeleton), { thigh, shank } = measured, scale = (thigh + shank) / .86, plan = SEATED[way], legs = {};
  for (const [side, , sign] of sides) legs[side] = { open: plan.open + vary(sign > 0 ? 1 : 2, -2, 2), ahead: plan.ahead + vary(sign > 0 ? 3 : 4, -.05, .05), turn: vary(sign > 0 ? 5 : 6, 1, 6) };
  const lean = plan.lean + vary(7, -2, 2.5), joints = { pelvis: { lean: lean - plan.roll }, spine: { lean, twist: vary(8, -2, 2) }, head: { pitch: 0, yaw: vary(9, -3, 3), tilt: vary(10, -2, 2) } }, pose = { seat: true, surfaceY: seat, root: {}, joints };
  let high = seat + .09 * scale - ankle, heels = 0;
  for (let pass = 0; pass < 5; pass++) {
    for (const [side, name, sign] of sides) {
      // On a seat too high for these legs the heels come up.
      const { open, ahead, turn: out } = legs[side], up = high - stool, heel = clamp(up - shank - .3 * thigh, 0, .06 * scale), tall = up - heel, drop = clamp((tall - shank) / thigh, -.7, .8), knee = Math.sqrt(1 - drop * drop) * thigh;
      const foot = clamp(knee + ahead * shank, .1, Math.sqrt(Math.max(.01, (.995 * (thigh + shank)) ** 2 - tall * tall))), turn = sign * (open + out) / degrees, x = -sign * foot * Math.sin(open / degrees), z = -foot * Math.cos(open / degrees), s = Math.sin(turn), c = Math.cos(turn);
      heels = heel;
      Object.assign(joints, bendLeg({ name, sign, thigh, shank, dx: x * c - z * s, dz: x * s + z * c, turn }, tall));
      joints['ankle_' + name].flex += Math.asin(clamp(heel / (.15 * scale), 0, 1)) * degrees;
    }
    show(human, pose);
    high = middle(human, 'thigh').y - ankle;
    const line = middle(human, 'upperarm').sub(middle(human, 'thigh'));
    joints.spine.lean += .9 * (lean - Math.atan2(line.z, line.y) * degrees);
  }
  // The look goes ahead and down, so the neck takes back part of the lean.
  joints.head.pitch = 4 - .5 * joints.spine.lean;
  if (way === 'squat') {
    show(human, pose);
    Object.assign(joints, leanOnThighs(human, scale, vary));
    const hang = side => ({ index: { mcp: 24 + side, pip: 26, dip: 11 }, middle: { mcp: 28 + side, pip: 30, dip: 13 }, ring: { mcp: 31 + side, pip: 32, dip: 14 }, pinky: { mcp: 33 + side, pip: 32, dip: 14 } });
    return { pose: { ...pose, fingers: { left: hang(vary(18, -4, 4)), right: hang(vary(19, -4, 4)) } }, heels };
  }
  const handRest = { left: { along: vary(12, .56, .66), inward: vary(13, 0, .02), turn: vary(14, 12, 30) }, right: { along: vary(15, .56, .66), inward: vary(16, 0, .02), turn: vary(17, 12, 30) } };
  show(human, { ...pose, handRest });
  pose.handRest = holdLap(human.skeleton, handRest);
  return { pose, heels };
}

// The forearms lie across the thighs near the knees and the hands hang loose
// between them. The elbows stay close to the shoulders and knees, and over
// raised knees the hands hang down in front.
function leanOnThighs(human, scale, vary) {
  const body = createBodyEnvelope(human.skeleton), outline = body.read(), n = new Vector3(), knees = middle(human, 'calf'), high = clamp((knees.y - middle(human, 'thigh').y) / .22, 0, 1), read = createArmReader(human.skeleton), first = vary(11, -1, 1) < 0 ? 1 : -1, goals = [];
  for (const [side, s, sign] of sides) {
    const shoulder = point(human, 'upperarm_' + s), upper = shoulder.distanceTo(point(human, 'lowerarm_' + s)), fore = point(human, 'lowerarm_' + s).distanceTo(point(human, 'hand_' + s));
    const knee = point(human, 'calf_' + s);
    const outer = Math.max(sign * shoulder.x + .028 * scale, sign * knee.x + .045 * scale);
    const wish = new Vector3(sign * (.075 + .025 * high) * scale, knees.y + (.03 - .06 * high) * scale, knees.z + ((sign === first ? .05 : .0) + .13 * high) * scale);
    const line = ([a, b, c, d]) => {
      const elbow = shoulder.clone().add(new Vector3(sign * Math.sin(a), -Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b)).multiplyScalar(upper));
      return { elbow, wrist: elbow.clone().add(new Vector3(-sign * Math.cos(d) * Math.cos(c), Math.sin(d), Math.cos(d) * Math.sin(c)).multiplyScalar(fore)) };
    };
    const cost = x => {
      const { elbow, wrist } = line(x), p = new Vector3();
      let least = Infinity, bad = 0;
      for (let k = 0; k <= 8; k++) least = Math.min(least, body.distance(outline, p.copy(elbow).lerp(wrist, k / 8), n) - (.045 - .012 * k / 8) * scale);
      for (let k = 3; k <= 6; k++) bad += 3e3 * Math.min(0, body.distance(outline, p.copy(shoulder).lerp(elbow, k / 6), n) - .035 * scale) ** 2;
      const flare = Math.max(0, sign * elbow.x - outer);
      return bad + (least < 0 ? 2e4 : 1500) * least * least + 40 * wrist.distanceToSquared(wish) +
        1.5 * elbow.y + (.15 + .5 * high) * x[0] * x[0] + 110 * flare * flare;
    };
    let x = [.5, .5, .6, -.2], best = cost(x);
    for (let step = .3; step > .004; step /= 2) for (let again = true; again;) {
      again = false;
      for (let k = 0; k < 4; k++) for (const way of [-step, step]) {
        const next = x.map((y, i) => i === k ? clamp(y + way, -1.3, 1.5) : y), now = cost(next);
        if (now < best - 1e-7) { [x, best, again] = [next, now, true]; }
      }
    }
    goals.push([side, sign, line(x)]);
  }
  for (const [side, sign, { elbow, wrist }] of goals) {
    const along = wrist.clone().sub(elbow).normalize(), fingerDir = along.clone().add(new Vector3(0, -.75, .25)).normalize();
    solveHandChain(human.skeleton, side, { position: wrist, fingerDir, palmNormal: new Vector3(-sign * .15, -.35, -1).projectOnPlane(fingerDir).normalize(), elbowPole: elbow }, { spine: false });
  }
  human.root.updateMatrixWorld(true);
  return { ...read('l'), ...read('r') };
}

// Stand with the feet `apart`, the hips `back` and the trunk and pelvis bent
// over them. The soles stay flat.
function standing(legs, scale, { apart, open, back, lean, pelvis, head, vary, load = 0, ease = .004 }) {
  const gap = legs.hips.l[0] - legs.hips.r[0], stride = load * .1 * scale;
  const feet = Object.fromEntries(sides.map(([side, , sign]) => [side, {
    x: sign * (apart * scale - gap) / 2, z: sign * (stride + vary(20, -.012, .012)),
    turn: sign * (open + vary(sign > 0 ? 21 : 22, -2, 2)),
  }]));
  const shift = strideOf({ legs, feet }), x = shift.x * load, z = -back + shift.z * load;
  const pelvisPose = { lean: pelvis, side: 3 * load };
  const { y, joints } = solveStanding(legs, { x, z, pelvis: pelvisPose, ease, feet });
  return { surfaceY: 0, root: { x, y, z }, joints: { ...joints, pelvis: pelvisPose, spine: { lean, side: -3 * load, twist: vary(23, -1.5, 1.5) }, ...head && { head } } };
}
// How far the clothed trunk and thighs reach ahead between two heights.
function frontOf(human, low, high) {
  const body = createBodyEnvelope(human.skeleton), outline = body.read(), n = new Vector3(), p = new Vector3();
  let most = -Infinity;
  for (let y = low; y <= high + 1e-6; y += .04) for (const x of [-.12, -.06, 0, .06, .12]) {
    let near = -.1, far = .5;
    for (let k = 0; k < 12; k++) { const z = (near + far) / 2; if (body.distance(outline, p.set(x, y, z), n) > 0) far = z; else near = z; }
    most = Math.max(most, far);
  }
  return most;
}

// One palm rubs across the other below the spout. The knees give and the hips
// bend as far as the arms need to get there with bent elbows.
// `more` is how much more each finger bends than the one before it.
const hand = (thumb, fingers, more = 1) => ({ thumb, ...Object.fromEntries(['index', 'middle', 'ring', 'pinky'].map((name, i) => [name, { mcp: fingers[0] + 2 * i * more, pip: fingers[1] + 3 * i * more, dip: fingers[2] + i * more, spread: 3 * i - 4.5 }])) });
const CUPPED = hand({ abduct: 4, flex: -14, roll: 0, mcp: 0, ip: 6 }, [8, 40, 24], 0), OVER = hand({ abduct: 6, flex: -16, roll: 0, mcp: 0, ip: 8 }, [10, 40, 24], 0);
// The bend of somebody whose basin has the right height, in degrees.
const LEAST = 12;
// Where the water falls, as a share of the depth from the front edge.
const SPOUT = .45;
function washAt(human, { rim, depth, wall }, vary) {
  show(human, { surfaceY: 0 });
  const legs = measureLegs(human.skeleton), scale = (legs.thigh + legs.shank) / .86, read = createArmReader(human.skeleton), arm = point(human, 'upperarm_l').distanceTo(point(human, 'lowerarm_l')) + point(human, 'lowerarm_l').distanceTo(point(human, 'hand_l'));
  const stand = bend => { const lean = Math.min(bend, 33); return standing(legs, scale, { apart: .22, open: 7, back: .0018 * lean * scale, lean, pelvis: .55 * lean, ease: (.004 + .0013 * (bend - LEAST)) * scale, vary }); }, air = .025;
  let front, pose, spot;
  for (let bend = LEAST; ; bend += 2) {
    show(human, pose = stand(bend));
    const belly = frontOf(human, rim - .12, rim + .02);
    front = wall === undefined ? belly + air : wall - depth;
    if (front - belly < .015) throw new RangeError(`This figure touches the basin with the wall at ${wall} m. It needs ${(belly + air + depth).toFixed(2)} m`);
    spot = new Vector3(.01, rim + .012 * scale, front + SPOUT * depth);
    const far = point(human, 'upperarm_l').distanceTo(spot.clone().add(new Vector3(.05, 0, -.078 * scale)));
    // A low rim takes a deeper bend, and at last more from the knees.
    if (far < .97 * arm || bend > 58) break;
  }
  const under = vary(30, 0, 1) < .5 ? 'left' : 'right', k = scale, tilt = vary(31, -.08, .08);
  for (const [side, s, sign] of sides) {
    const below = side === under, finger = new Vector3(-sign * (below ? .56 : .62), below ? -.06 : -.19, .82).normalize(), palm = new Vector3(-sign * (below ? .2 : .4), below ? 1 : -1, tilt).projectOnPlane(finger).normalize();
    const at = spot.clone().addScaledVector(finger, (below ? -.085 : -.07) * k).add(new Vector3(below ? 0 : sign * .006, below ? 0 : .06 * k, 0));
    solveHandChain(human.skeleton, side, { position: at, palmNormal: palm, fingerDir: finger, elbowPole: point(human, 'upperarm_' + s).add(new Vector3(sign * .13, -.32, -.04)) }, { spine: false });
  }
  human.root.updateMatrixWorld(true);
  Object.assign(pose.joints, read('l'), read('r'));
  pose.fingers = { left: under === 'left' ? CUPPED : OVER, right: under === 'right' ? CUPPED : OVER };
  return { pose, front, look: { target: spot, headWeight: .62 } };
}

function standBefore(human, { rim, depth, wall }, vary) {
  show(human, { surfaceY: 0 });
  const legs = measureLegs(human.skeleton), scale = (legs.thigh + legs.shank) / .86;
  const load = (vary(43, 0, 1) < .5 ? 1 : -1) * vary(44, .54, .7);
  const pose = standing(legs, scale, { apart: .25, open: 9, back: .006 * scale, lean: 8, pelvis: 2, load,
    head: { pitch: vary(40, 18, 24), yaw: vary(41, -3, 3), tilt: vary(42, -2, 2) }, vary });
  show(human, pose);
  // The bowl hangs well above the toes. Leave some room before the trousers.
  const legsReach = frontOf(human, rim - .2, rim + .02), room = .035;
  const front = wall === undefined ? legsReach + room : wall - depth;
  if (front - legsReach < .015) throw new RangeError(`The legs touch the bowl with the wall at ${wall} m. This figure needs ${(legsReach + room + depth).toFixed(2)} m`);

  const read = createArmReader(human.skeleton), hips = middle(human, 'thigh');
  const ahead = frontOf(human, hips.y - .1, hips.y + .14);
  const first = vary(45, 0, 1) < .5 ? 1 : -1;
  // As low as hands hang from slightly bent elbows.
  const shoulders = middle(human, 'upperarm'), elbows = middle(human, 'lowerarm'), upper = shoulders.distanceTo(elbows), arm = upper + elbows.distanceTo(middle(human, 'hand'));
  const low = clamp(shoulders.y - .86 * arm, hips.y - .04 * scale, hips.y + .06 * scale);
  const targets = sides.map(([, s, sign]) => {
    const outer = sign === first, shoulder = point(human, 'upperarm_' + s);
    const position = new Vector3(hips.x + sign * (outer ? .028 : .032) * scale, low + (outer ? .026 * scale : 0), ahead + (outer ? .078 : .046) * scale);
    // The hand goes on where the forearm points, and hangs a little.
    const fingerDir = position.clone().setZ(ahead + .06 * scale).sub(shoulder).add(new Vector3(0, upper, 0)).normalize().multiply(new Vector3(.25, 1, 1)).add(new Vector3(0, -.4, 0)).normalize();
    const palmNormal = new Vector3(0, 0, -1).projectOnPlane(fingerDir).normalize();
    const elbowPole = shoulder.clone().add(new Vector3(sign * .1, -.3, -.07));
    return { position, fingerDir, palmNormal, elbowPole, elbowFixed: true };
  });
  solveTwoHandTargets(human.skeleton, ...targets, { spine: false });
  human.root.updateMatrixWorld(true);
  Object.assign(pose.joints, read('l'), read('r'));
  // Bent alike, the fingers of one hand lie along those of the other.
  pose.fingers = Object.fromEntries(sides.map(([side, , sign]) => [side, hand({ abduct: sign === first ? -26 : -15, flex: 0, roll: 5, mcp: 2, ip: 12 }, [9, 17, 8], .3)]));
  return { pose, front };
}

// How far the dressed figure reaches from the middle between its hips.
function extent(human, z0) {
  const p = new Vector3(), box = { front: -Infinity, back: -Infinity, left: -Infinity, right: -Infinity, top: -Infinity };
  for (const mesh of human.lod[0]) if (mesh.visible && mesh.isSkinnedMesh) for (let i = 0; i < mesh.geometry.attributes.position.count; i += 5) {
    mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
    box.front = Math.max(box.front, p.z - z0); box.back = Math.max(box.back, z0 - p.z);
    box.left = Math.max(box.left, p.x); box.right = Math.max(box.right, -p.x); box.top = Math.max(box.top, p.y);
  }
  return box;
}

// `way` is one of FIXTURES[fixture].ways. A toilet takes `seat` and `stool`,
// the height of a footstool. The basin and the wall bowl take `rim`, the height of
// their edge, `depth`, and `wall`, how far the wall is ahead of `root`; without
// it the fixture stands where this figure wants it. `root` is the middle
// between the hips on the seat, or between the feet of somebody who stands.
// Returns `pose`, the entry for setPose, `feet` with the ankle and heading of each,
// `clearance`, how far the body reaches from `root` to each side and `top` above the
// floor, and `place`, the middle of the front edge of the fixture.
export function planFixture(human, options = {}) {
  const { fixture, seed = 0, root = {} } = options, sizes = FIXTURES[fixture];
  if (!Object.hasOwn(FIXTURES, fixture ?? '')) throw new RangeError(`Unknown fixture ${fixture}. Expected ${Object.keys(FIXTURES).join(', ')}`);
  checkObjectOptions(options, ['fixture', 'way', 'seed', 'root', ...OPTIONS[fixture]]);
  checkObjectOptions(root, ['x', 'z', 'yaw']);
  const { way = sizes.ways[0] } = options, { x = 0, z = 0, yaw = 0 } = root;
  if (!sizes.ways.includes(way)) throw new RangeError(`Unknown way ${way}. Expected ${sizes.ways.join(', ')}`);
  if (![x, z, yaw].every(Number.isFinite)) throw new TypeError('Expected root as { x, z, yaw } in metres and radians');
  const size = Object.fromEntries(OPTIONS[fixture].map(name => [name, options[name] ?? (name === 'stool' ? sizes.stool[way] : sizes[name])]));
  for (const [name, value] of Object.entries(size)) if (value !== undefined && !(value >= LIMITS[name][0] && value <= LIMITS[name][1])) throw new RangeError(`Expected ${name} from ${LIMITS[name].join(' to ')} m`);
  adultsOnly(human, 'Fixture poses');
  const key = keyOf('fixture ' + seed), vary = (channel, from, to) => from + (to - from) * draw(key, channel), saved = human.state?.pose;
  // Planned at the origin and carried to `root` as a whole.
  const { pose, front = sizes.ring && sizes.ring.depth - sizes.ring.behind, look, heels = 0 } = { toilet: () => sitOn(human, way, size, vary), basin: () => washAt(human, size, vary), wall_bowl: () => standBefore(human, size, vary) }[fixture]();
  const s = Math.sin(yaw), c = Math.cos(yaw), world = p => new Vector3(x + p.x * c + p.z * s, p.y, z - p.x * s + p.z * c);
  const { x: aside = 0, y = 0, z: ahead = 0 } = pose.root, moved = world(new Vector3(aside, 0, ahead));
  if (look) pose.gaze = { target: look.target.toArray(), headWeight: look.headWeight };
  show(human, pose);
  const feet = Object.fromEntries(sides.map(([side, name]) => { const at = point(human, 'foot_' + name), toe = point(human, 'ball_' + name).sub(at), to = world(at); return [side, { x: to.x, y: to.y, z: to.z, yaw: yaw + Math.atan2(toe.x, toe.z) }]; }));
  const clearance = extent(human, 0), edge = world(new Vector3(0, 0, front));
  pose.root = { x: moved.x, y, z: moved.z, yaw };
  if (look) pose.gaze.target = world(look.target).toArray();
  if (saved) human.setPose(saved);
  return { pose, feet, clearance, heels, size: { ...size, ...sizes.ring && { ring: sizes.ring }, ...sizes.width && { width: sizes.width } }, place: { x: edge.x, z: edge.z, yaw, front } };
}
