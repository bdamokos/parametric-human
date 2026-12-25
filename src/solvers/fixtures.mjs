// How people use the fixtures of a bathroom, for the drawings of an architect:
// seated on a toilet, washing hands at a basin, standing before a wall bowl.
// Clothed ergonomic postures with the feet, the free space round the body and
// where the fixture stands. Metres, angles in degrees, positive left and down.
// Sources: docs/fixtures.md.
import { Vector3 } from 'three';
import { createBodyEnvelope } from '../shared/body-envelope.mjs';
import { holdLap } from '../shared/lap-hands.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { measureLegs } from './footstep-pose.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { createArmReader, planHandUse } from './standing-hands.mjs';
import { bendLeg, joinBody, sampleHandUse, solveStanding } from './standing.mjs';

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
// between them. Raised knees leave little room under the shoulders, so the
// elbows go to the outside, as low as the thighs let them, and over high knees
// the hands hang down in front.
function leanOnThighs(human, scale, vary) {
  const body = createBodyEnvelope(human.skeleton), outline = body.read(), n = new Vector3(), knees = middle(human, 'calf'), high = clamp((knees.y - middle(human, 'thigh').y) / .22, 0, 1), read = createArmReader(human.skeleton), first = vary(11, -1, 1) < 0 ? 1 : -1, goals = [];
  for (const [side, s, sign] of sides) {
    const shoulder = point(human, 'upperarm_' + s), upper = shoulder.distanceTo(point(human, 'lowerarm_' + s)), fore = point(human, 'lowerarm_' + s).distanceTo(point(human, 'hand_' + s));
    const wish = new Vector3(sign * .075 * scale, knees.y + (.03 - .06 * high) * scale, knees.z + ((sign === first ? .05 : .0) + .13 * high) * scale);
    const line = ([a, b, c, d]) => {
      const elbow = shoulder.clone().add(new Vector3(sign * Math.sin(a), -Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b)).multiplyScalar(upper));
      return { elbow, wrist: elbow.clone().add(new Vector3(-sign * Math.cos(d) * Math.cos(c), Math.sin(d), Math.cos(d) * Math.sin(c)).multiplyScalar(fore)) };
    };
    const cost = x => {
      const { elbow, wrist } = line(x), p = new Vector3();
      let least = Infinity, bad = 0;
      for (let k = 0; k <= 8; k++) least = Math.min(least, body.distance(outline, p.copy(elbow).lerp(wrist, k / 8), n) - (.045 - .012 * k / 8) * scale);
      for (let k = 3; k <= 6; k++) bad += 3e3 * Math.min(0, body.distance(outline, p.copy(shoulder).lerp(elbow, k / 6), n) - .035 * scale) ** 2;
      return bad + (least < 0 ? 2e4 : 1500) * least * least + 40 * wrist.distanceToSquared(wish) + 1.5 * elbow.y + (.15 + .5 * high) * x[0] * x[0];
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
function standing(human, legs, scale, { apart, open, back, lean, pelvis, head, vary }) {
  const gap = legs.hips.l[0] - legs.hips.r[0], feet = Object.fromEntries(sides.map(([side, , sign]) => [side, { x: sign * (apart * scale - gap) / 2, z: sign * vary(20, -.012, .012), turn: sign * (open + vary(sign > 0 ? 21 : 22, -2, 2)) }]));
  const { y, joints } = solveStanding(legs, { z: -back, pelvis: { lean: pelvis }, ease: .004, feet });
  return { surfaceY: 0, root: { x: 0, y, z: -back }, joints: { ...joints, pelvis: { lean: pelvis }, spine: { lean, twist: vary(23, -1.5, 1.5) }, ...head && { head } } };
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

// One hand turned up under the other, over the middle of the front half of the
// bowl. The hips bend as far as the arms need to get there with bent elbows.
const CUPPED = { index: { mcp: 6, pip: 9, dip: 5 }, middle: { mcp: 7, pip: 10, dip: 5 }, ring: { mcp: 9, pip: 12, dip: 6 }, pinky: { mcp: 11, pip: 14, dip: 7 } };
const OVER = { index: { mcp: 10, pip: 16, dip: 9 }, middle: { mcp: 11, pip: 17, dip: 9 }, ring: { mcp: 12, pip: 18, dip: 10 }, pinky: { mcp: 14, pip: 20, dip: 10 } };
function washAt(human, { rim, depth, wall }, vary) {
  show(human, { surfaceY: 0 });
  const legs = measureLegs(human.skeleton), scale = (legs.thigh + legs.shank) / .86, read = createArmReader(human.skeleton), arm = point(human, 'upperarm_l').distanceTo(point(human, 'lowerarm_l')) + point(human, 'lowerarm_l').distanceTo(point(human, 'hand_l'));
  const stand = lean => standing(human, legs, scale, { apart: .22, open: 7, back: .0026 * lean * scale, lean, pelvis: .55 * lean, vary }), air = .05;
  let lean = 8, front, pose, spot;
  for (; ; lean += 2) {
    show(human, pose = stand(lean));
    const belly = frontOf(human, rim - .24, rim + .02);
    front = wall === undefined ? belly + air : wall - depth;
    if (front - belly < .015) throw new RangeError(`This figure touches the basin with the wall at ${wall} m. It needs ${(belly + air + depth).toFixed(2)} m`);
    spot = new Vector3(.01, rim + .055 * scale, front + clamp(.41 * depth, .12, .22));
    const far = middle(human, 'upperarm').distanceTo(spot.clone().setZ(spot.z - .06));
    // A low rim takes a deeper bend.
    if (far < .93 * arm || lean > 44) break;
  }
  const under = vary(30, 0, 1) < .5 ? 'left' : 'right', k = scale, tilt = vary(31, -.08, .08);
  for (const [side, s, sign] of sides) {
    const below = side === under, finger = new Vector3(-sign * (below ? .72 : .5), below ? -.16 : -.1, .78).normalize(), palm = new Vector3(-sign * (below ? .1 : .12), below ? 1 : -1, tilt).projectOnPlane(finger).normalize();
    const at = spot.clone().addScaledVector(finger, -.095 * k).add(new Vector3(below ? 0 : sign * .006, below ? 0 : .054 * k, 0));
    solveHandChain(human.skeleton, side, { position: at, palmNormal: palm, fingerDir: finger, elbowPole: point(human, 'upperarm_' + s).add(new Vector3(sign * .16, -.3, .02)) }, { spine: false });
  }
  human.root.updateMatrixWorld(true);
  Object.assign(pose.joints, read('l'), read('r'));
  pose.fingers = { left: under === 'left' ? CUPPED : OVER, right: under === 'right' ? CUPPED : OVER };
  return { pose, front, look: { target: spot, headWeight: .62 } };
}

function standBefore(human, { depth, wall }, vary) {
  show(human, { surfaceY: 0 });
  const legs = measureLegs(human.skeleton), scale = (legs.thigh + legs.shank) / .86, pose = standing(human, legs, scale, { apart: .32, open: 9, back: -.025 * scale, lean: 1, pelvis: -4, head: { pitch: vary(40, 9, 15), yaw: vary(41, -2, 2), tilt: vary(42, -1.5, 1.5) }, vary });
  show(human, pose);
  const toes = Math.max(...sides.map(([, s]) => point(human, 'ball_' + s).z)) + .085 * scale, front = wall === undefined ? toes + .05 : wall - depth;
  if (front - toes < .01) throw new RangeError(`The toes are under the bowl with the wall at ${wall} m. This figure needs ${(toes + .05 + depth).toFixed(2)} m`);
  const use = sampleHandUse(planHandUse(human, 'clasp', { side: vary(43, 0, 1) < .3 ? 'left' : 'right', height: vary(44, .7, .9), scale, pose: (_, body) => human.setPose({ ...pose, joints: joinBody(pose.joints, body, 1) }) }), 1);
  return { pose: { ...pose, joints: { ...joinBody(pose.joints, use.body, use.bent), ...use.joints }, fingers: use.fingers }, front };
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
