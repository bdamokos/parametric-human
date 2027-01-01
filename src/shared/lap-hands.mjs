// Hands that rest on the lap or a rail, over the clothes as they lie. A seated
// figure and a chair transfer share them.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { DEG } from '../math.mjs';
import { hang } from './arm-clearance.mjs';
import { restingHand } from './hand-contact.mjs';
import { DIGITS, handModel, pointDigits, syncHelpers } from './hand-model.mjs';
import { X, Y, Z, sides, rotation, rigFor, setWorld, carryArm } from './limb-rig.mjs';
import { armOutline, clothedBody, patchGap } from './seat-contact.mjs';
import { shoulderGirdle } from './shoulder-girdle.mjs';

const { clamp } = MathUtils, smooth = t => MathUtils.smoothstep(t, 0, 1);
const at = b => b.getWorldPosition(new Vector3());
const down = new Vector3(0, -1, 0);
const sign = side => side === 'left' ? 1 : -1;
// Where a hand rests between the hip and the knee.
export const lapReach = .62;
// How far back a wrist bends under load before the heel of the hand comes up.
const wristBack = 72 * DEG;
// How far a flat hand tips forward on a rail, so that the heel and the ball of
// the hand both touch.
const flatTip = 5 * DEG;
// How far its fingers turn to the inside, in degrees.
const lapTurn = 11.46;

function palmFrame(link, direction, normal) {
  const basis = (a, b) => new Quaternion().setFromRotationMatrix(
    new Matrix4().makeBasis(a, b, a.clone().cross(b)));
  return basis(direction, normal).multiply(basis(down, link.normal).invert());
}

const turned = (frame, from, to) => new Quaternion().setFromUnitVectors(
  down.clone().applyQuaternion(frame), to.clone().sub(from).normalize()).multiply(frame);

// Where elbow and wrist go for a hand at `target`. The elbow points back and
// out to its side.
function bendTo({ shoulder, across, dir, a, b, free, swing }, target, release) {
  const axis = target.clone().sub(shoulder);
  const d = clamp(axis.length(), Math.abs(a - b) + 1e-6, a + b - 1e-6);
  axis.normalize();
  const along = (a * a + d * d - b * b) / (2 * d);
  // Interpolate the elbow hinge, not the projected elbow. The latter
  // vanishes when the hand passes directly under the shoulder.
  const hinge = across.clone().multiplyScalar(dir).lerp(X.clone().applyQuaternion(free), release);
  const back = hinge.cross(axis).normalize();
  const out = Math.atan(.55 * (1 - release)) + swing;
  const outward = back.clone().multiplyScalar(Math.cos(out)).addScaledVector(axis.clone().cross(back), dir * Math.sin(out));
  const elbow = shoulder.clone().addScaledVector(axis, along)
    .addScaledVector(outward, Math.sqrt(Math.max(0, a * a - along * along)));
  return { elbow, wrist: shoulder.clone().addScaledVector(axis, d) };
}

// Collarbone and blade follow the arm to about where its hand goes, or to its
// free swing as far as it has let go.
export function carryShoulder(chain, target, release = 0) {
  const { skeleton, side, arm: { arm }, free } = chain;
  for (let pass = 0; pass < (target && release < 1 ? 2 : 1); pass++) {
    const lap = target && release < 1 && turned(free, chain.shoulder, bendTo(chain, target, 0).elbow);
    carryArm(skeleton, side, arm, lap ? lap.slerp(free, release) : free);
    chain.shoulder = at(arm.b);
  }
}

// Aim each segment from its free-swing rotation. The forearm shares
// pronation with the hand instead of putting the full twist at the wrist.
export function reach(chain, target, palm, release) {
  const { skeleton, side, arm, shoulder, free, forearm } = chain, { elbow, wrist } = bendTo(chain, target, release);
  setWorld(arm.arm, turned(free, shoulder, elbow));
  shoulderGirdle(skeleton).drive(side);
  const lower = turned(forearm, elbow, wrist);
  setWorld(arm.forearm, lower.slerp(turned(palm, elbow, wrist), .72 * (1 - release)));
  setWorld(arm.hand, palm);
  // The bones that share the twist of an arm branch off above the hand.
  arm.arm.b.updateWorldMatrix(true, true);
  return wrist;
}

// How far to go along some stops until what is in the clothes has come out. It
// goes on for as long as more of it can come out, and that counts gradually. So
// the way changes smoothly with the pose, where the first free stop would jump,
// and it ends where going on would only push the arm in elsewhere. A hand that
// has `settled`, from 0 to 1, goes on whatever else stays in.
const counts = depth => MathUtils.smoothstep(depth, .0005, .0075), parts = 8;
function wayOut(stops, depthAt, gain, settled = 0) {
  // The first half millimetre does not count, here or as the place to stop.
  const depths = [];
  for (const stop of stops) if (depths.push(Math.max(0, depthAt(stop) - .0005)) && !depths.at(-1)) break;
  const least = depths.map(d => (1 - settled) * d);
  for (let k = least.length - 1; k > 0; k--) least[k - 1] = Math.min(least[k - 1], least[k]);
  let held = counts(depths[0] - least[0]), way = 0;
  for (let k = 1; k < depths.length && held > .001; k++) {
    const step = (stops[k] - stops[k - 1]) / parts;
    for (let n = 1; n <= parts; n++) {
      const depth = depths[k - 1] + (depths[k] - depths[k - 1]) * n / parts;
      const still = Math.min(held, counts(depth - Math.min(depth, least[k])));
      way += .5 * step * (held + still);
      held = still;
    }
  }
  return Math.min(way, gain * depths[0]);
}

// Turn the elbow out about the line from shoulder to wrist until the forearm
// and its sleeve clear the trunk and the lap. What lies too near the wrist for
// that raises it instead, as does the hand itself as far as it is on its way.
const bends = [0, .12, .26, .42, .62, .86, 1.12, 1.35], heights = [0, .008, .018, .032, .05, .075, .11];
// `way` takes down how much further the elbow turned and the hand rose, or says
// so if it is known.
export function clearArm(skeleton, chain, clothes, side, away, place, moving, share, { most = Infinity, settled = 0, way = {} } = {}) {
  if (way.known) {
    chain.swing += way.turn;
    return place(way.height);
  }
  way.height = way.turn = 0;
  if (!share) return place(0);
  const { across, shoulder, dir, forward, swing: start } = chain;
  const { depth, firm } = clothes.depth(across.clone().multiplyScalar(dir), forward);
  let posed = { swing: start, height: 0, position: place(0) }, seen = null;
  const outline = armOutline(skeleton, side[0]), line = new Vector3(), out = new Vector3(), q = new Vector3();
  // The three deepest points, of those that a turn moves and of those it does
  // not. A single one can catch on the edge of a fold and counts from 4 mm on.
  const deepest = found => Math.max((found[1] + found[2]) / 2, found[0] - .004);
  const note = (found, value) => {
    for (let k = 0; k < 3; k++) if (value > found[k]) [found[k], value] = [value, found[k]];
  };
  // The depth of a point is looked up once, and only if an answer needs it.
  function look(position) {
    const length = line.subVectors(position, shoulder).length();
    line.divideScalar(length);
    out.subVectors(at(chain.arm.forearm.b), shoulder);
    out.addScaledVector(line, -out.dot(line)).normalize();
    const marks = outline(), known = new Float64Array(marks.length).fill(-1);
    const deep = n => known[n] < 0 ? known[n] = depth(marks[n].p, dir) : known[n];
    // How much a turn moves a point: more, the further off the line it lies.
    const turned = ({ p, hand }) => hand ? 0 : MathUtils.smoothstep(q.subVectors(p, shoulder).dot(out), .04, .09);
    return {
      turn() {
        const found = [0, 0, 0];
        marks.forEach((mark, n) => {
          const share = turned(mark);
          if (share && deep(n)) note(found, share * (firm ? firm(mark.p, dir) : deep(n)));
        });
        return deepest(found);
      },
      lift() {
        const found = [0, 0, 0];
        marks.forEach((mark, n) => {
          const share = turned(mark), low = mark.hand ? moving : MathUtils.smoothstep(q.dot(line) / length, .4, .7);
          if (low && share < 1) note(found, (1 - share) * deep(n) * low);
        });
        return deepest(found);
      },
    };
  }
  // Where the arm is already needs no second look.
  const go = height => {
    if (posed.swing !== chain.swing || posed.height !== height) {
      posed = { swing: chain.swing, height, position: place(height) };
      seen = null;
    }
    return posed.position;
  };
  const from = height => {
    const position = go(height);
    return seen ??= look(position);
  };
  const swing = wayOut(bends, bend => {
    chain.swing = Math.min(bends.at(-1), start + bend);
    return from(0).turn();
  }, 40);
  chain.swing = Math.min(bends.at(-1), start + share * swing);
  const stops = heights.filter(h => h < most);
  if (most < Infinity) stops.push(most);
  way.height = share * wayOut(stops, height => from(height).lift(), 3, settled);
  way.turn = chain.swing - start;
  return go(way.height);
}

// Point each phalanx along a direction in the frame of a straight hand: across
// the palm, out of its back and towards the fingers.
function pointFingers(skeleton, side, directions) {
  const { hand } = rigFor(skeleton)[side], own = hand.q.clone().invert();
  pointDigits(handModel(skeleton, side), { dir: down.clone().applyQuaternion(own), normal: hand.normal.clone().applyQuaternion(own) }, directions);
  hand.b.updateWorldMatrix(false, true);
}

// The fingers of a hand that hangs at rest.
export function relaxFingers(skeleton, side) {
  const model = handModel(skeleton, side);
  model.apply(restingHand(model));
  model.hand.updateWorldMatrix(false, true);
}

// How far the fingers fan out on a rail and on a lap, in radians towards the
// little finger, so that each lies beside the next.
const railFan = [0, -.058, -.018, .09, .155], lapFan = [0, -.038, -.016, .055, .098];

// How much further than its root each outer joint of a thumb closes on a lap, in radians.
const hook = .4;

// The palm and distal pads do not lie in a plane. Start with a relaxed
// arch, then close each ray independently until the first skin contact.
// The middle segment acts as a stop on a convex thigh. Where the root of a
// digit lands first, it stays there and the outer two joints close on.
// Where the rail ends in `front`, the gap to its end face, the fingers close
// round the edge from the middle joint on.
function drapeFingers(skeleton, side, surface, rail, correct, length, tip, front) {
  const angles = (rail ? [17, 3, 1, 3, 6] : [37, 18, 8, 11, 16]).map(v => v * DEG - (rail ? tip : 0));
  // A thumb that reaches over a dip in the clothes stays lower: its root gives way to a fold there.
  const lowest = DIGITS.map((_, i) => (rail || i ? -.18 : .1) - tip), top = DIGITS.map((_, i) => i ? 1.05 : 1.26), rests = DIGITS.map(() => Infinity), tips = DIGITS.map(() => 0);
  const keys = DIGITS.map(d => [1, 2, 3].map(j => d + '_0' + j + '_' + side[0])), dir = sign(side), fan = rail ? railFan : lapFan;
  // Closing a finger also moves the skin around its knuckle, so every pose seats the palm again.
  let palmGap, curl = null;
  const point = () => {
    pointFingers(skeleton, side, angles.flatMap((angle, i) => [0, 1, 2].map(j => {
      const flex = i && j && curl ? curl[i] + (j === 2 ? .5 : 0) - tip : (j ? angle : Math.min(angle, rests[i])) + (i ? [0, 16, 24][j] : [-4, 8, 18][j]) * DEG + (j === 2 ? tips[i] : 0);
      const spread = dir * (i ? fan[i] : -[.56, .28, .08][j]);
      return [Math.sin(spread) * Math.cos(flex), -Math.sin(flex), Math.cos(spread) * Math.cos(flex)];
    })));
    palmGap = correct();
  };
  const FAR = .045, start = [...angles], gapTo = key => Math.min(FAR, patchGap(skeleton, key, surface));
  const padGap = i => Math.min(FAR, patchGap(skeleton, keys[i][1], surface, patchGap(skeleton, keys[i][2], surface)));
  // The further above what lies there a finger past the edge of the lap is, from 2.6 to 3.6 cm, the less it closes on it.
  point();
  const loose = DIGITS.map((_, i) => MathUtils.smoothstep(Math.min(gapTo(keys[i][0]), padGap(i)), .026, .036));
  // First how far each digit bends until its root lands. A gap divided by a lever
  // estimates the turn that closes it. The digits move the palm and so each other:
  // no bounds here, and the result stays a smooth function of the pose.
  for (let k = 0; k < 9; k++) {
    if (k) point();
    const turns = DIGITS.map((_, i) => {
      const from = angles[i];
      angles[i] = clamp(from + gapTo(keys[i][0]) / (.05 * length), lowest[i], top[i]);
      return Math.abs(angles[i] - from);
    });
    if (Math.max(...turns) < 1e-4) break;
  }
  angles.forEach((angle, i) => { rests[i] = angle; });
  // Then the outer joints close on, between bounds. A bound that stays twice in a
  // row counts half, so that both close in.
  // A thumb past the round of the thigh stays out there. It does not hook on to it.
  const ends = DIGITS.map((_, i) => [lowest[i], i ? top[i] : Math.min(top[i], rests[i] + hook)]), gaps = DIGITS.map(() => [0, 0]), last = [];
  for (let k = 0, done; k < 9 && !done; k++) {
    point();
    done = true;
    DIGITS.forEach((_, i) => {
      const gap = padGap(i), end = gap > 0 ? 0 : 1;
      if (Math.abs(gap) < .00002) return;
      done = false;
      if (last[i] === end) gaps[i][1 - end] /= 2;
      last[i] = end;
      ends[i][end] = angles[i];
      gaps[i][end] = gap;
      const [lo, hi] = ends[i], [over, under] = gaps[i];
      angles[i] = clamp(over && under ? lo + (hi - lo) * over / (over - under) : angles[i] + gap / (.095 * length), lo, hi);
    });
  }
  loose.forEach((share, i) => {
    angles[i] = MathUtils.lerp(angles[i], start[i], share);
    rests[i] = MathUtils.lerp(rests[i], start[i], share);
  });
  point();
  // Past the round of the thigh, where the middle joint lies, the last one curls
  // on to it. Over an edge, such as the hem of a shirt, a pad is either clear or deep.
  // There it goes half as far as it is clear.
  const clear = DIGITS.map(() => 0), below = DIGITS.map(() => 0);
  const deep = keys.map(([, middle], i) => (i ? .8 : hook) * (1 - MathUtils.smoothstep(patchGap(skeleton, middle, surface), .001, .004)));
  for (let k = 0; k <= 6; k++) {
    let done = true;
    DIGITS.forEach((_, i) => {
      if (clear[i] === deep[i]) return;
      const gap = patchGap(skeleton, keys[i][2], surface), next = tips[i] + gap / (.03 * length);
      if (!Number.isFinite(gap) || Math.abs(gap) < .0003 || !k && (gap < 0 || gap > .04)) { deep[i] = clear[i] = tips[i]; return; }
      if (gap > 0) clear[i] = tips[i]; else { deep[i] = tips[i]; below[i] = gap; }
      if (k === 6) tips[i] = below[i] < -.002 ? clear[i] / 2 : clear[i];
      else tips[i] = clear[i] < next && next < deep[i] ? next : k ? (clear[i] + deep[i]) / 2 : deep[i];
      done = false;
    });
    if (done) break;
    point();
  }
  if (front) {
    const low = DIGITS.map(() => .5), high = DIGITS.map(() => 1.9);
    curl = DIGITS.map(() => 1.5);
    for (let k = 0; k < 9; k++) {
      point();
      curl = curl.map((turn, i) => {
        const gap = i ? patchGap(skeleton, keys[i][2], front) : 0;
        if (gap > 0) low[i] = turn; else high[i] = turn;
        const next = turn + gap / (.055 * length);
        return low[i] < next && next < high[i] ? next : (low[i] + high[i]) / 2;
      });
    }
    point();
  }
  return palmGap;
}

// An arm on its way down from the shoulder, with its hanging frames. It can
// swing back for balance.
export function armChain(skeleton, side, { forward, facing }, sweep = 0, excursion = 0) {
  const rig = rigFor(skeleton), arm = rig[side], dir = sign(side), shoulder = at(arm.arm.b);
  const a = rig.scale * arm.forearm.b.position.length(), b = rig.scale * arm.hand.b.position.length();
  const across = X.clone().applyQuaternion(facing).multiplyScalar(dir);
  const free = facing.clone().multiply(rotation(Z, dir * (hang.abduct + .1 * sweep)))
    .multiply(rotation(X, hang.back - excursion * sweep)).multiply(rotation(Y, -dir * hang.roll));
  const forearm = free.clone().multiply(rotation(X, -hang.flex - .21 * sweep)).multiply(rotation(Y, dir * hang.supinate));
  return { skeleton, side, arm, shoulder, across, dir, a, b, free, forearm, forward, swing: 0 };
}

// The middle of the palm on a thigh or a rail, and about where the wrist is then.
const onThigh = ({ across }, { hip, knee }, along, L) => hip.clone().lerp(knee, along).addScaledVector(across, .003 * L);
const onRail = ({ forward }, rail, L) => rail.clone().addScaledVector(forward, -.055 * L);
export const nearThigh = (chain, thigh, L, along = lapReach) => onThigh(chain, thigh, along, L)
  .addScaledVector(Y.clone().projectOnPlane(thigh.knee.clone().sub(thigh.hip).normalize()).normalize(), .132 * L);
export const nearRail = (chain, rail, L) => onRail(chain, rail, L).addScaledVector(Y, .027 * L);

// Rest a hand on the thigh, or on a rail at the point given. The clothes
// under it carry the palm and the finger pads. It lies `inward` metres towards
// the other leg and turns its fingers that way by `turn` degrees. `on` is a
// hand at rest: this one lies on its back. `out` turns the elbow outwards, in
// radians, before it looks for the clothes. `front` is how far ahead of the point
// the rail ends, for a hand that holds on to it. An arm that is too short for the
// place, from the shoulder at `short`, draws its hand back along the thigh.
export function restHand(skeleton, side, chain, clothes, { feet, length: L, along = lapReach, rail, front, inward = 0, turn = lapTurn, out = 0, on, short, settled = 1, lift = .05 }) {
  const { arm, across, dir, forward } = chain, { hip, knee } = feet[side];
  chain.swing = out;
  const tangent = rail ? forward : knee.clone().sub(hip).normalize();
  const normal = Y.clone().projectOnPlane(tangent).normalize();
  const target = rail ? onRail(chain, rail, L) : onThigh(chain, feet[side], along, L).addScaledVector(across, -inward);
  const inwards = rotation(normal, -dir * turn * DEG);
  if (on) {
    // The middle of the palm goes over the back of the other hand.
    const { hand, knuckle } = rigFor(skeleton)[on], back = at(hand.b).lerp(at(knuckle), .8);
    back.addScaledVector(tangent.clone().applyQuaternion(inwards), -.09 * L);
    target.addScaledVector(tangent, back.sub(target).dot(tangent)).addScaledVector(across, back.dot(across));
  }
  // Keep the intended support on the rail as the rising shoulder
  // moves beyond it. The arm is clamped only in the final reach.
  let position;
  let surface = rail ? p => p.y - rail.y - (position ? position.y - target.y : 0)
    : clothes.thigh(target, normal, L, on);
  const spot = new Vector3(), around = [[0, 0], [.025, 0], [-.025, 0], [0, .025], [0, -.025]];
  const settle = () => {
    // Take the mean over a palm's breadth. A hem on the lap is a step.
    const depths = around.map(([u, v]) => surface(spot.copy(target).addScaledVector(tangent, u).addScaledVector(across, v))).filter(Number.isFinite);
    const depth = depths.reduce((sum, d) => sum + d, 0) / depths.length;
    target.addScaledVector(normal, .027 * L - (Number.isFinite(depth) ? depth : -.105 * L));
  };
  settle();
  if (!rail && !on) {
    // A belly on the lap sends the hands on towards the knees. Look at how far it
    // comes out where the cuff will be, and at two places further back where the
    // sleeve rises. Up to the last distance it may stay there.
    const inner = [0, -.0125, -.025, -.0375, -.05], rises = [0, .006, .012, .018, .024], places = [[.06, .018, 0], [.09, .048, .03], [.15, .085, .04]];
    const ways = clothes.leave(places.flatMap(([back, up]) => inner.flatMap(inward => rises.map(rise =>
      target.clone().addScaledVector(normal, (up + rise) * L).addScaledVector(tangent, -back * L).addScaledVector(across, inward * L)))), tangent);
    const depths = places.map(([, , stays], k) => inner.map((_, i) => rises.reduce((sum, _, j) => sum + Math.max(0, ways[rises.length * (inner.length * k + i) + j] - stays * L), 0) / rises.length));
    const deep = inner.map((_, i) => Math.max(...depths.map(d => d[i])));
    target.addScaledVector(tangent, Math.min(.12 * L, Math.max(...deep.slice(1).map((d, i) => .5 * (d + deep[i])))));
    settle();
  }
  const palm = palmFrame(arm.hand, tangent, normal.clone().negate());
  // Along the thigh a hand lies a little across, so the fingers close over the
  // inner side, and rolls to the outside.
  if (!rail) palm.premultiply(inwards).premultiply(rotation(across, dir * .177)).premultiply(rotation(tangent, -dir * .1));
  position = reach(chain, target, palm, 0);
  // The hand goes back until the elbow is a little bent, and that sets in gradually. On a
  // stretched arm the smallest lean would throw the elbow about.
  for (let pass = 0; short && pass < 3; pass++) {
    const way = target.clone().sub(short), length = way.length(), whole = chain.a + chain.b, soft = .02 * whole;
    const far = length - .96 * whole, back = far > soft ? far : Math.max(0, far + soft) ** 2 / (4 * soft);
    if (!back) break;
    target.addScaledVector(tangent, -back / Math.max(.5, way.dot(tangent) / length));
    surface = clothes.thigh(target.clone().addScaledVector(normal, -.1 * L), normal, L);
    settle();
    position = reach(chain, target, palm, 0);
  }
  const span = at(arm.hand.b).distanceTo(at(arm.knuckle));
  // A wrist bends back only so far. As the body goes on over the rail the heel
  // of the hand comes up, and the knuckles take the weight where they are.
  let tip = 0;
  if (rail) {
    const flat = palm.clone(), heel = target.clone(), fore = new Vector3();
    for (let pass = 0; pass < 4; pass++) {
      const past = fore.subVectors(position, at(arm.forearm.b)).angleTo(tangent) - wristBack;
      tip = Math.min(.8, flatTip + (past + Math.hypot(past, .12)) / 2);
      palm.copy(flat).premultiply(rotation(across, dir * tip));
      target.copy(heel).addScaledVector(tangent, span * (1 - Math.cos(tip))).addScaledVector(normal, span * Math.sin(tip));
      position = reach(chain, target, palm, 0);
    }
  }
  let lifted = false, over = 0;
  const correct = () => {
    let gap = patchGap(skeleton, side[0], surface);
    if (lifted && rail) return gap;
    for (let i = 0; i < 4 && Number.isFinite(gap) && Math.abs(gap) > .00001; i++) {
      // A lifted hand may stand off the cloth but not sink into it.
      const step = lifted ? Math.max(-over, -gap) : -gap;
      if (!step) break;
      if (lifted) over += step;
      target.addScaledVector(normal, step);
      position = reach(chain, target, palm, 0);
      gap = patchGap(skeleton, side[0], surface);
    }
    return gap;
  };
  // The palm lands first. A thick cuff then holds the wrist off the lap by up to
  // `lift` leg lengths, and the hand tips forward on to its knuckles there.
  relaxFingers(skeleton, side);
  correct();
  const landed = target.clone(), flat = palm.clone();
  // On a rail the hand moves out along with a wide coat. On the other hand it
  // stays down.
  position = clearArm(skeleton, chain, clothes, side, rail ? across : normal, raise => {
    if (!rail) palm.copy(flat).premultiply(rotation(across, dir * raise / span));
    return reach(chain, target.copy(landed).addScaledVector(rail ? across : normal, raise), palm, 0);
  }, rail ? 1 : 0, 1, { most: (on ? 0 : rail ? .03 : lift) * L, settled });
  lifted = !target.equals(landed);
  // Its fingers bend back as far as that tips them.
  if (!rail) tip = target.distanceTo(landed) / span;
  const gap = drapeFingers(skeleton, side, surface, rail, correct, L, tip,
    front !== undefined && (p => p.x * forward.x + p.z * forward.z - (rail.x * forward.x + rail.z * forward.z) - front));
  const supported = Math.abs(gap) < (lifted ? .02 : .001) && position.distanceTo(target) < .001;
  const contact = supported ? (rail ? 'armrest' : 'thigh') : null;
  const measured = rail ? gap + position.y - target.y : gap;
  return { position, target, palm, contact, normal, swing: chain.swing, gap: Number.isFinite(measured) ? measured : null };
}

// On the way from one hold to another the fingers open a little further, in
// degrees, because they bend at different rates.
const parting = [0, 1.5, 1.5, -3, -4.5];
export function heldFingers(skeleton, side) {
  const model = handModel(skeleton, side), joints = [];
  // The pads never turn. A turn from a pose to itself would still move them by a rounding.
  model.hand.traverse(b => { if (b.isBone && b !== model.hand && !b.name.includes('_pad_')) joints.push(b); });
  const held = joints.map(b => b.quaternion.clone());
  // Go from the fingers as they are now back to those, for a share from 1 to 0.
  return share => {
    joints.forEach((b, i) => b.quaternion.slerp(held[i], 1 - share));
    const open = 4 * share * (1 - share) * DEG;
    DIGITS.forEach((digit, i) => {
      const spread = parting[i] && model.find[digit + '.spread'];
      if (!spread) return;
      const { bone, post } = model.hinges[spread.hinge];
      bone.quaternion.multiply(post.clone().invert()).multiply(rotation(Z, spread.sense * open * parting[i])).multiply(post);
    });
    syncHelpers(model.hinges);
    model.hand.updateWorldMatrix(false, true);
  };
}

// The way of a hand between its rest and the pose of a hanging arm, for a
// release from 0 to 1: up, round what is in the way and down at the side. Turn
// the palm by `turned` and open the fingers early when unhooking a grip.
// `under` is how far the hand has moved if it began before the release.
export function letGo(skeleton, side, chain, clothes, start, { release, turned = release, fingers = turned, under = release, target, palm, away, lift, way }) {
  const blend = heldFingers(skeleton, side);
  relaxFingers(skeleton, side);
  blend(fingers);
  target = start.position.clone().lerp(target ?? freeWrist(chain), release).add(lift);
  const hand = start.palm.clone().slerp(freeHand(chain), turned);
  if (palm) hand.premultiply(palm);
  // The rest of the way the free arm clears the clothes by itself.
  chain.swing = start.swing * (1 - release);
  // At the moment it leaves, the arm lies as it did.
  const ease = smooth(release / .14), begun = smooth(under / .1);
  return clearArm(skeleton, chain, clothes, side, away,
    raise => reach(chain, target.clone().addScaledVector(away, ease * raise), hand, release), ease, begun * (1 - smooth((release - .85) / .15)), { way });
}
// Leaving the thigh, a hand goes round it to hang at the side.
export const roundThigh = ({ normal }, { across }) => normal.clone().addScaledVector(across, .8).normalize();
export const freeWrist = ({ shoulder, a, b, free, forearm }) =>
  shoulder.clone().addScaledVector(down.clone().applyQuaternion(free), a).addScaledVector(down.clone().applyQuaternion(forearm), b);
export const freeHand = ({ dir, forearm }) => forearm.clone().multiply(rotation(X, hang.wrist)).multiply(rotation(Y, dir * hang.hand));

// Free hands of a seated figure rest on the thighs as they do at either end of
// a transfer. A steep thigh, or one out of reach, is no lap, and on the way
// there the hand lets go. This looks where each hand goes and how far it is on
// the lap, from 0 to 1.
// `rest` says where on it each hand lies, if not in the usual place.
export function findLap(skeleton, wanted = sides, rest = {}) {
  const rig = rigFor(skeleton), L = rig.legLength, feet = {}, share = {}, along = {};
  rig.pelvis.b.updateWorldMatrix(true, true);
  // Where a joint would be with the trunk upright on this pelvis.
  const inverse = b => skeleton.boneInverses[skeleton.bones.indexOf(b)];
  const upright = b => new Vector3().setFromMatrixPosition(inverse(b).clone().invert()).applyMatrix4(inverse(rig.pelvis.b)).applyMatrix4(rig.pelvis.b.matrixWorld);
  for (const side of sides) feet[side] = { hip: at(rig[side].hip.b), knee: at(rig[side].knee.b) };
  for (const side of sides) {
    share[side] = 0;
    const { hip, knee } = feet[side], { arm, forearm, hand } = rig[side], thigh = knee.clone().sub(hip);
    if (!wanted.includes(side) || !hand.normal) continue;
    const { rail, along: wished = lapReach } = rest[side] ?? {};
    if (rail) { share[side] = 1; continue; }
    const length = rig.scale * (forearm.b.position.length() + hand.b.position.length()), slope = thigh.y / thigh.length();
    // The wrist lies on top of the thigh, as far along as the arm is long. Nearer
    // the hip the belly is in the way and the arm hangs.
    const within = (shoulder, length) => {
      const from = hip.clone().sub(shoulder).setY(hip.y + .11 * L - shoulder.y), a = thigh.lengthSq(), b = from.dot(thigh) / a;
      return Math.sqrt(Math.max(0, b * b - (from.lengthSq() - length ** 2) / a)) - b;
    };
    // A breath or a nod leaves the hand where it is. Only a trunk that takes the
    // shoulder out of reach draws it back. A place that was chosen for this way
    // of sitting counts from the shoulder as it is, with the elbow a little bent.
    const place = Math.min(Math.max(lapReach, wished) + .6 * Math.max(0, slope), rest[side] ? Infinity : within(upright(arm.b), .96 * length), within(at(arm.b), (rest[side] && !rest[side].held ? .95 : .99) * length));
    along[side] = Math.min(place, wished + .6 * Math.max(0, slope));
    // Hands that were given a place in the lap also lie near the hips.
    share[side] = smooth((place - .16) / (rest[side] ? .16 : .26)) * (1 - smooth((Math.abs(slope) - .5) / .47));
  }
  return { share, along, feet, rest };
}

// Lay the hands on the lap that was found, over the clothes as they lie. An arm
// that is only part of the way comes from how it hangs now. `after` may move a
// hand from where it rests.
export function restHands(skeleton, { share, along, feet, rest }, level = 0, after) {
  const rig = rigFor(skeleton), L = rig.legLength;
  const forward = feet.left.hip.clone().sub(feet.right.hip).cross(Y).normalize();
  const body = { feet, forward, facing: rotation(Y, Math.atan2(forward.x, forward.z)) };
  let clothes;
  const starts = {};
  // A hand that lies on the other one goes last.
  for (const side of rest.left?.on ? [...sides].reverse() : sides) if (share[side]) {
    const { rail: given, along: _, ...how } = rest[side] ?? {}, rail = given && new Vector3().fromArray(given);
    if (how.on && share[how.on] < .8) how.on = undefined;
    const { arm, forearm, hand } = rig[side], bones = [arm.b.parent.parent, arm.b.parent, arm.b, forearm.b], release = 1 - share[side];
    hand.b.traverse(b => { if (b.isBone) bones.push(b); });
    const hanging = bones.map(b => b.quaternion.clone()), chain = armChain(skeleton, side, body);
    carryShoulder(chain, rail ? nearRail(chain, rail, L) : nearThigh(chain, feet[side], L, along[side]), release);
    const start = starts[side] = how.held ? keepHand(skeleton, side, chain, how) : restHand(skeleton, side, chain, clothes ??= clothedBody(skeleton, level), { ...how, feet, length: L, along: along[side], rail, ...rest[side] && { lift: .015 } });
    if (release) {
      const away = roundThigh(start, chain);
      letGo(skeleton, side, chain, clothes ??= clothedBody(skeleton, level), start, { release, away, lift: away.clone().multiplyScalar(.1 * L * Math.sin(Math.PI * release)) });
    }
    after?.(side);
    if (release) {
      const hung = smooth((release - .4) / .6);
      bones.forEach((b, i) => b.quaternion.slerp(hanging[i], hung));
      bones[0].updateWorldMatrix(false, true);
      shoulderGirdle(skeleton).drive(side);
    }
  }
  return starts;
}

// What a hand found, as plain numbers: wrist, palm, elbow swing and finger
// joints. On a lap they are in the space of the thigh below it, on a rail in
// that of the room.
const thighBelow = (skeleton, side, on = side) => rigFor(skeleton)[on].hip.b;
const fingerBones = (skeleton, side) => {
  const joints = [], { hand } = rigFor(skeleton)[side];
  hand.b.traverse(b => { if (b.isBone && b !== hand.b) joints.push(b); });
  return joints;
};
export function writeHold(skeleton, side, { target, palm, swing }, thigh) {
  const at = thigh ? thigh.worldToLocal(target.clone()) : target, turn = thigh ? thigh.getWorldQuaternion(new Quaternion()).invert().multiply(palm) : palm;
  return [at, turn, swing, ...fingerBones(skeleton, side).map(b => b.quaternion)].flatMap(x => x.toArray?.() ?? x);
}
export function readHold(skeleton, side, chain, held, thigh) {
  const target = new Vector3().fromArray(held), palm = new Quaternion().fromArray(held, 3);
  if (thigh) {
    thigh.localToWorld(target);
    palm.premultiply(thigh.getWorldQuaternion(new Quaternion()));
  }
  fingerBones(skeleton, side).forEach((b, i) => b.quaternion.fromArray(held, 8 + 4 * i));
  chain.swing = held[7];
  return { position: reach(chain, target, palm, 0), target, palm, swing: held[7] };
}

// Feeling for the cloth anew in every frame makes a hand twitch with a breath.
// This is `rest` with what each hand found there now.
export function holdLap(skeleton, rest) {
  const lap = findLap(skeleton, sides, rest), starts = restHands(skeleton, lap);
  return Object.fromEntries(sides.filter(side => rest[side]).map(side => {
    const { rail, on } = rest[side], start = starts[side];
    if (rail || !start || lap.share[side] < .8) return [side, rest[side]];
    return [side, { ...rest[side], held: writeHold(skeleton, side, start, thighBelow(skeleton, side, on)) }];
  }));
}
// Straight up from a thigh.
export function offThigh(skeleton, side) {
  const { hip, knee } = rigFor(skeleton)[side];
  return Y.clone().projectOnPlane(at(knee.b).sub(at(hip.b)).normalize()).normalize();
}
function keepHand(skeleton, side, chain, { on = side, held }) {
  return { ...readHold(skeleton, side, chain, held, thighBelow(skeleton, side, on)), contact: 'thigh', normal: offThigh(skeleton, on) };
}
