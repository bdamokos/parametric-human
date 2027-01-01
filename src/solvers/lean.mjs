// A person already resting against a support. Metres and seconds, with +Z
// ahead in the support's frame. The floor is flat and both feet stay put.
import { MathUtils, Vector3 } from 'three';
import { motionStates } from '../shared/cloth.mjs';
import { isAdult } from '../shared/grown.mjs';
import { leanSurfaces } from './lean-surfaces.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { Y, rotation, rigFor, poseLeg, sides } from './locomotion-rig.mjs';
import { createPocketHands } from './pocket-hands.mjs';
import { planHandUse } from './standing-hands.mjs';
import { solveStanding } from './standing.mjs';

const { clamp, DEG2RAD: DEG } = MathUtils;
const point = bone => bone.getWorldPosition(new Vector3());
const lowY = p => p.y;
const pad = .00055;
// Between the two legs of crossed ankles, in metres.
const ROOM = .012;
// How far the heel of the crossed foot is up, in degrees.
const TIPTOE = 52;
const sign = side => side === 'left' ? 1 : -1;
const uses = { wall: ['relaxed', 'pockets', 'folded'], counter: ['forearms', 'palms'], railing: ['palms'] };

export function createLean(human, { kind = 'wall', stance = 'staggered', hands,
  height = kind === 'railing' ? 1.05 : 1, duration = 6, position = {}, yaw = 0 } = {}) {
  if (!isAdult(human) || human.disposed) throw new TypeError('Expected an assembled adult');
  if (!Object.hasOwn(uses, kind)) throw new RangeError('Expected wall, counter or railing');
  hands ??= uses[kind][0];
  if (!uses[kind].includes(hands)) throw new RangeError(`Expected ${uses[kind].join(', ')} for ${kind}`);
  if (!['staggered', 'crossed'].includes(stance)) throw new RangeError('Expected staggered or crossed stance');
  const { x = 0, y = 0, z = 0 } = position;
  if (![x, y, z, yaw, duration, height].every(Number.isFinite) || duration <= 0 || height < .85 || height > 1.15) throw new RangeError('Expected a positive duration and a height of 0.85–1.15 m');

  const { root, bones, skeleton } = human, motion = motionStates.get(human);
  const origin = new Vector3(x, y, z), facing = rotation(Y, yaw), inverse = facing.clone().invert();
  const world = (u, v, w) => new Vector3(u, v, w).applyQuaternion(facing).add(origin);
  const local = p => p.sub(origin).applyQuaternion(inverse);
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const wallZ = p => (p.x - x) * sin + (p.z - z) * cos;
  const top = y + height;
  human.setPose({ root: { x, y, z }, surfaceY: y });
  const rig = rigFor(skeleton), { legLength, scale } = rig, size = legLength / .84;
  const floorOffset = human.state.offset;
  const surfaces = leanSurfaces(human);
  let level = motion.level();
  const measured = (projection, names) => Math.min(surfaces.lowest(0, projection, names), level ? surfaces.lowest(level, projection, names) : Infinity);
  const rest = Object.fromEntries(sides.map(side => {
    const s = side[0], ankle = point(bones['foot_' + s]).sub(origin);
    const sole = measured(lowY, ['sole_' + s]);
    return [side, { ankle, height: ankle.y + y - sole }];
  }));
  const shoulders = () => sides.map(side => local(point(bones['upperarm_' + side[0]])));
  const lengths = side => ['lowerarm_', 'hand_'].map(name => bones[name + side[0]].position.length() * scale);
  const [upper, lower] = lengths('left');
  const upright = .5 * sides.reduce((sum, side) => sum + point(bones['upperarm_' + side[0]]).y - y, 0);
  const legs = { thigh: .5 * (rig.left.a + rig.right.a), shank: .5 * (rig.left.b + rig.right.b), hips: { l: rig.left.offset.toArray(), r: rig.right.offset.toArray() } };
  const wall = kind === 'wall', forearms = hands === 'forearms';
  const shoulderY = Math.min(upright - .028 * size, height + (forearms ? .77 * upper : .37 * (upper + lower)));
  let lean = wall ? -16 : clamp(17 + 125 * (upright - shoulderY), 16, 65);
  const pelvis = wall ? { lean: -5, side: -3, twist: stance === 'crossed' ? 9 : 2 } : { lean: .55 * lean, side: -1.5, twist: stance === 'crossed' ? -9 : -2 };
  // The left leg carries, and the right foot rests on its toes: in front of it at
  // a wall, behind it over a counter.
  const crossed = stance === 'crossed', tucked = crossed && !wall;
  const base = { x: (wall ? .034 : tucked ? .028 : -.015) * size, z: (wall ? .24 : -.47) * size, ease: wall ? .004 * size : .017 * size };
  const wristZ = (kind === 'railing' ? -.018 : .032) * size;
  const shoulderZ = forearms ? .046 * size - upper * .70 : wristZ - Math.sqrt((.92 * (upper + lower)) ** 2 - (shoulderY - height) ** 2);
  const feet = Object.fromEntries(sides.map(side => {
    const left = side === 'left', toes = crossed && !left && rig[side].sole.resting(TIPTOE * DEG);
    const u = crossed ? (left ? .05 : wall ? .12 : .14) * size : sign(side) * Math.max(.095 * size, Math.abs(rest[side].ankle.x));
    const w = size * (wall ? left ? crossed ? .23 : .30 : crossed ? .48 : .44 : left ? -.43 : -.61);
    const turn = crossed ? left ? 7 : wall ? 10 : 4 : left ? 10 : -15;
    const up = toes ? toes.height + rest[side].height - rig[side].height : rest[side].height;
    return [side, { x: u - rig[side].offset.x, z: w - rig[side].offset.z, y: up - rest[side].ankle.y, turn, pitch: toes ? -TIPTOE * DEG : 0, toeBend: toes ? toes.bend : 0,
      position: world(u, up, w) }];
  }));

  let folded, pockets, pocketPose, ownsPockets = false, disposed = false;
  const shoulderJoints = wall ? {} : { shoulder_l: { raise: 24, abduct: 10 }, shoulder_r: { raise: 24, abduct: 10 }, elbow_l: { flex: 42 }, elbow_r: { flex: 42 } };

  function coordinates(place) {
    const { y: down, joints } = solveStanding(legs, { ...place, feet, pelvis });
    const at = world(place.x, floorOffset + down, place.z);
    return { at, joints };
  }

  function entry(place, t, body, angle = yaw, chin = 0) {
    const { at, joints } = coordinates(place), breath = Math.sin(t * 1.7), look = Math.sin(t * .93);
    return {
      root: { x: at.x, y: at.y, z: at.z, yaw: angle },
      joints: { ...joints, ...shoulderJoints, ...folded?.joints, pelvis,
        spine: { lean: lean + .32 * breath + (body?.spine?.lean ?? 0), side: wall ? 2 : 1, twist: wall ? crossed ? -pelvis.twist : -2 : tucked ? 7 : 1 },
        head: { yaw: (wall ? -8 : 5) + 10 * look, pitch: (wall ? 13 + chin : -.72 * lean - 4) + 2.8 * breath, tilt: wall ? -3 : 1 } },
      armOffset: wall && hands === 'relaxed' ? { left: { shoulder_l: { raise: 6 } }, right: { shoulder_r: { raise: 6 } } } : undefined,
      fingers: folded?.fingers, pockets: pocketPose,
    };
  }

  function plant() {
    for (const side of sides) {
      const leg = rig[side], foot = feet[side];
      poseLeg(leg, { hip: point(leg.hip.b), ankle: foot.position, yaw: -yaw - foot.turn * DEG, pitch: foot.pitch, toeBend: foot.toeBend }, -yaw);
    }
    root.updateMatrixWorld(true);
  }

  function clothe() {
    motion.follow(0);
    if (level) motion.follow(level);
    root.updateMatrixWorld(true);
  }

  if (wall && hands === 'folded') {
    // The existing folded-arm planner works in the figure's forward frame.
    folded = planHandUse(human, 'crossed', { scale: size, seated: true,
      pose: (_, body) => human.setPose(entry(base, 0, body, 0)) });
  }
  if (wall && hands === 'pockets') {
    ownsPockets = !motion.reach;
    pockets = createPocketHands(human);
    pocketPose = Object.fromEntries(sides.filter(side => pockets.pockets(side).length).map(side => [side, { pocket: 'auto', depth: 1 }]));
    if (!Object.keys(pocketPose).length) {
      if (ownsPockets) pockets.dispose();
      throw new RangeError('These clothes have no reachable pockets');
    }
  }

  let further = 0;
  const stand = (side, w) => {
    const foot = feet[side], p = local(foot.position.clone());
    foot.z = w - rig[side].offset.z;
    foot.position.copy(world(p.x, p.y, w));
  };
  const settle = wall ? () => human.setPose(entry(base, 0)) : () => {
    // Fit the hinge and soft knees to the person's own shoulder height and
    // arm reach. Lower counters bring more of the bend into the hips.
    for (let i = 0; i < (tucked ? 9 : 5); i++) {
      human.setPose(entry(base, 0));
      const [a, b] = shoulders(), middle = a.lerp(b, .5);
      base.z += (shoulderZ - middle.z) * .85;
      // On one leg the knee stays nearly straight, and all of it goes into the hips.
      if (tucked) {
        // The feet go along under the hips, so that neither knee bends into the other.
        const under = Math.min(-.25 * size, .5 * sides.reduce((sum, side) => sum + local(point(rig[side].hip.b)).z, 0));
        for (const side of sides) stand(side, under - (side === 'left' ? 0 : .30 * size + further));
        lean = clamp(lean + (middle.y - shoulderY) / size * 65, 16, 70);
        pelvis.lean = .55 * lean;
      } else base.ease = clamp(base.ease + (middle.y - shoulderY) * .95, .003 * size, .22 * size);
    }
  };
  if (!wall || crossed) settle();

  if (crossed) {
    // Thick calves, wide trousers and boots need the feet further apart, one
    // before the other.
    const knees = y + .6 * size, room = () => {
      plant();
      clothe();
      return Math.min(surfaces.apart(0, knees), level ? surfaces.apart(level, knees) : Infinity);
    };
    // Set the toes of this very shoe down on the floor.
    plant();
    clothe();
    const up = measured(lowY, ['sole_r']) - y - pad;
    feet.right.y -= up;
    feet.right.position.y -= up;
    // At a wall the foot in front cannot go much further without a bent knee
    // behind it. The other heel comes nearer to the wall, and the hips turn more.
    // The hips sway there too.
    const before = local(feet.left.position.clone()).z, turn = pelvis.twist, enough = wall ? ROOM + .01 : ROOM, most = (wall ? .05 : .10) * size;
    let best = room(), kept = 0;
    for (let pass = 0; pass < 6 && best < enough; pass++) {
      further = Math.min(most, further + Math.max(.01, 1.1 * (enough - best)));
      const put = () => {
        if (wall) {
          stand('left', before - further);
          pelvis.twist = turn + 9 * further / most;
        }
        settle();
      };
      put();
      const now = room();
      if (now > best) { best = now; kept = further; }
      else { further = kept; put(); break; }
    }
  }

  const brace = !wall && Object.fromEntries(sides.map(side => {
    const [a, b] = lengths(side), s = side[0];
    return [side, { a, b, hand: ['hand_' + s], forearm: ['forearm_' + s], arm: ['forearm_' + s, 'upperarm_' + s],
      x: shoulders()[side === 'left' ? 0 : 1].x + sign(side) * .014 * size }];
  }));

  function supportArms() {
    for (const side of sides) {
      const hand = brace[side], s = side[0], out = sign(side);
      let wy = height + .029 * size, ey = height + .036 * size;
      for (let pass = 0; pass < 9; pass++) {
        const shoulder = local(point(bones['upperarm_' + s]));
        const ex = forearms ? hand.x + out * .035 * size : hand.x + out * .13 * size;
        const endZ = shoulder.z + Math.sqrt(Math.max(.004, hand.a ** 2 - (shoulder.y - ey) ** 2 - (shoulder.x - ex) ** 2));
        const foreZ = Math.sqrt(Math.max(.004, hand.b ** 2 - (wy - ey) ** 2 - (hand.x - ex) ** 2));
        const fingerDir = new Vector3(-out * (forearms ? .15 : .07), forearms ? -.10 : .015, 1).normalize().applyQuaternion(facing);
        solveHandChain(skeleton, side, {
          position: world(hand.x, wy, forearms ? endZ + foreZ : wristZ),
          elbowPole: forearms ? world(ex, ey, endZ) : world(ex, height + .11 * size, -.27 * size),
          elbowFixed: forearms, palmNormal: new Vector3(0, -1, 0), fingerDir, grasp: 'flat_palm',
        }, { spine: false });
        root.updateMatrixWorld(true);
        clothe();
        const palm = measured(lowY, hand.hand) - top;
        const fore = measured(lowY, hand.forearm) - top;
        const arm = measured(p => wallZ(p) >= 0 ? p.y : Infinity, hand.arm) - top;
        if (Math.abs(palm - pad) < .0003 && (!forearms || Math.abs(fore - pad) < .0006) && arm >= 0) break;
        // If a thick sleeve lies lower than the palm, its clearance takes
        // priority. The two vertical corrections leave the brace in reach.
        wy += clamp((pad - (forearms ? palm : Math.min(palm, arm))) * .85, -.045, .045);
        if (forearms) ey += clamp((pad - Math.min(fore, arm)) * .88, -.045, .045);
      }
    }
  }

  function sample(seconds) {
    if (disposed || human.disposed) throw new Error('Lean is disposed');
    if (!Number.isFinite(seconds)) throw new TypeError('Expected time in seconds');
    level = motion.level();
    const t = clamp(seconds, 0, duration), sway = Math.sin(1.13 * t);
    const place = { ...base, x: base.x + size * (wall ? .009 : .003) * sway, z: base.z + (wall ? 0 : .003 * size * sway) };
    human.setPose(entry(place, t));
    plant();
    clothe();
    if (wall) {
      // A backward torso tilt can bring the skull back before the shoulder
      // blades arrive. Let the neck give just enough to keep the back loaded.
      const head = measured(wallZ, ['head']), back = measured(wallZ, ['upperBack']);
      if (head < back - .003) {
        const chin = clamp((back - head) / (.00185 * size), 0, 20);
        human.setPose(entry(place, t, undefined, yaw, chin));
        plant();
        clothe();
      }
      // Bring the back to the wall, then close the legs over the same ankles.
      // Recheck because changing the knees can change the drape of a long hem.
      for (let pass = 0; pass < 3; pass++) {
        const correction = pad - measured(wallZ);
        if (Math.abs(correction) < .0002) break;
        const before = coordinates(place).at;
        place.z += correction;
        root.position.add(coordinates(place).at.sub(before));
        root.updateMatrixWorld(true);
        plant();
        clothe();
      }
    } else supportArms();
    return { time: t };
  }

  return { duration, sample, dispose() {
    if (disposed) return;
    if (pockets && !human.disposed) {
      if (ownsPockets) pockets.dispose();
      else motion.reach();
    }
    disposed = true;
  } };
}
