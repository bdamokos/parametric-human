// Members of a crowd who walk the plans of queues and corridors, at the same
// places and in the same step as full figures would.
import { createHelperDriver } from '../shared/helpers.mjs';
import { createRiderActor } from '../solvers/meeting-aids.mjs';
import { createMeetingActor } from '../solvers/meeting-pose.mjs';
import { append, createTrack, planOnward, sampleAt, timeInto, trackAt, walkAt } from '../solvers/track.mjs';
import { DEG } from '../solvers/vectors.mjs';
import { peekAt } from '../solvers/waiting.mjs';

const { cos, floor, hypot, max, min, sin } = Math;
const TICK = .05, HIPS = .09;

// Every walk once, in a table: place, way faced, strides since the first
// landing of `lead`, metres walked, and length of the strides.
const courses = new WeakMap();
function courseOf(plan, lead, stride) {
  const kept = courses.get(plan);
  if (kept) return kept;
  const count = Math.ceil(plan.duration / TICK) + 1, table = new Float32Array(6 * count);
  // Landings are the beat: the leading foot on the full stride, the other one
  // halfway. Without feet the distance is.
  const beats = [];
  for (const { side, start, land } of plan.steps ?? []) {
    const half = side === lead ? 0 : .5;
    if (!beats.length) beats.push([start, half - .5]);
    const last = beats.at(-1)[1];
    beats.push([land, floor(last - half + 1e-6) + 1 + half]);
  }
  let gone = 0, b = 0;
  for (let k = 0; k < count; k++) {
    const { x, z, yaw } = sampleAt(plan, k * TICK), o = 6 * k;
    if (k) gone += hypot(x - table[o - 6], z - table[o - 5]);
    while (b < beats.length - 2 && beats[b + 1][0] < k * TICK) b++;
    const [from, to] = [beats[b], beats[b + 1]];
    table.set([x, z, yaw, from ? from[1] + (to[1] - from[1]) * (k * TICK - from[0]) / max(.05, to[0] - from[0]) : gone / stride, gone], o);
  }
  // How long the strides are against those of the clip, over half a second.
  for (let k = 0; k < count; k++) {
    const a = max(0, k - 5), c = min(count - 1, k + 5);
    table[6 * k + 5] = (table[6 * c + 4] - table[6 * a + 4]) / stride / max(1e-3, table[6 * c + 3] - table[6 * a + 3]);
  }
  const course = { table, count };
  courses.set(plan, course);
  return course;
}

// How far each joint goes along when the shoulders turn: the feet and the face
// stay on the way. Loose hair and skirts go by their height.
const SHARES = [[/^(root|head|eye|jaw|tongue|calf|foot|ball|thing)/i, 0], [/^thigh/, .15], [/^pelvis/, .3], [/^spine_01/, .5], [/^spine_02/, .75], [/^neck/, .4]];
// The same when somebody looks to the side: how far it follows the shoulders,
// and how far the head.
const LOOKS = [[/^(root|calf|foot|ball|thing|pelvis|thigh)/i, 0, 0], [/^(head|eye|jaw|tongue)/i, 0, 1], [/^neck/, .55, .45], [/^spine_01/, .33, 0], [/^spine_02/, .67, 0]];
const parts = new WeakMap();
function partsOf(person) {
  if (parts.has(person)) return parts.get(person);
  const { position, joints, weights } = person.levels.at(-1), at = person.joints.map(() => [0, 0]);
  for (let i = 0; i < joints.length; i++) {
    const own = at[joints[i]];
    own[0] += weights[i];
    own[1] += weights[i] * position[3 * floor(i / 4) + 1] / person.height;
  }
  const out = person.joints.map((name, j) => {
    const height = at[j][0] ? at[j][1] / at[j][0] : 0;
    const look = LOOKS.find(([names]) => names.test(name));
    if (name.startsWith('free')) return height > .82 ? [0, 0, 1] : height > .62 ? [1, 1, 0] : [.3, 0, 0];
    return [SHARES.find(([names]) => names.test(name))?.[1] ?? 1, look ? look[1] : 1, look ? look[2] : 0];
  });
  parts.set(person, out);
  return out;
}

/**
 * The clips of a `person` of a plan for `bakePerson`: { walk, stand }, with what
 * they push, pull, lean on or ride. `move` gets the state that an actor returns,
 * for `moveAid`. With `sits`, the figure is the one in what the person pushes.
 */
export function personClips(human, person, { move = () => {}, sits = false } = {}) {
  const track = createTrack(person, { x: 0, z: 0 }), helpers = createHelperDriver(human), begin = 6;
  append(track, planOnward(track, begin, { targetPos: { x: 0, z: 14 }, variability: 0 }));
  const draw = (sits ? createRiderActor : createMeetingActor)(human, track), { plan } = track.walks[1];
  // One loop from the middle: two steps of the same foot, a stroke, or a while.
  const lands = plan.steps?.filter(({ side }) => side === plan.steps[0].side).map(({ land }) => begin + land) ?? draw.beats ?? [0, 2, 4].map(t => begin + plan.duration / 2 + t), i = Math.floor(lands.length / 2);
  const clip = (duration, frames, start, more) => ({ duration, frames, ...more, pose: (_, t) => { move(draw(start + t)); helpers(); } });
  return { walk: clip(lands[i + 1] - lands[i], 24, lands[i], { settle: 1 }), stand: clip(4, 32, 1, { settle: .5, steps: 10 }) };
}

/**
 * Let a crowd `member` walk the `track` of a plan. Call the returned function
 * with the seconds before `crowd.update`; any second gives the same picture.
 * `walk` and `stand` name the clips of the member, and `lead` is the foot that
 * lands where the walking clip begins. With `sits`, the member is the one in
 * what the person of the track pushes.
 */
export function followTrack(member, track, { walk = 'walk', stand = 'stand', lead = 'right', sits = false } = {}) {
  const { clips, joints } = member.person, go = clips[walk], rest = clips[stand];
  if (!go) throw RangeError(`This member has no clip "${walk}"`);
  const n = 12 * joints.length, pose = new Float32Array(n), turned = partsOf(member.person), offset = (track.person.seed ?? 0) * .37;
  // A member is centred on the hips, which are behind the middle of a seat.
  const { ahead = 0, outline } = track.person, on = (sits ? ahead : 0) - (sits || outline.rides ? HIPS : 0);
  // Two frames of a clip, added with a weight.
  const add = ({ data, frames }, turns, weight) => {
    const f = (turns - floor(turns)) * frames, a = floor(f) % frames, k = f - floor(f);
    for (let i = 0, p = n * a, q = n * ((a + 1) % frames); i < n; i++) pose[i] += weight * (data[p + i] + k * (data[q + i] - data[p + i]));
  };
  // Turn a joint and what hangs on it about the upright axis of the person.
  const turn = (j, angle) => {
    const c = cos(angle), s = sin(angle), o = 12 * j;
    for (let i = 0; i < 4; i++) {
      const x = pose[o + i], z = pose[o + 8 + i];
      pose[o + i] = c * x + s * z;
      pose[o + 8 + i] = c * z - s * x;
    }
  };
  return function draw(seconds) {
    member.visible = seconds >= track.from && seconds <= track.until;
    if (!member.visible) return;
    const walk = walkAt(track, seconds), { start, plan, twist, look } = walk, time = max(0, min(plan.duration, timeInto(walk, seconds)));
    const { table, count } = courseOf(plan, lead, go.speed * go.duration || 1), at = max(0, min(count - 1.001, time / TICK)), i = 6 * floor(at), k = at - floor(at), of = c => table[i + c] + k * ((table[i + 6 + c] ?? table[i + c]) - table[i + c]);
    member.position.x = of(0) - on * sin(of(2));
    member.position.z = of(1) + on * cos(of(2));
    // Short steps are a share of the long ones, down to standing.
    const share = rest ? min(1, of(5)) : 1;
    pose.fill(0);
    if (share > 0) add(go, of(3), share);
    if (share < 1) add(rest, seconds / rest.duration + offset, 1 - share);
    // The hips already face a part of the turn, which the feet don't take.
    const hips = start > -Infinity && look ? look(time) : 0, whole = hips + (start > -Infinity && twist ? twist(time) : 0) + (peekAt(track, seconds)?.turn ?? 0);
    member.heading = hips - of(2);
    // In a group, shoulders and head turn to whoever is looked at.
    const { trunk = 0, head = [0] } = track.turned ? trackAt(track, seconds).turned : {}, round = sits || outline.rides ? 0 : trunk * DEG, face = head[0] * DEG;
    if (whole || round || face) turned.forEach(([share, chest, neck], j) => {
      const angle = chest * round + neck * face - share * whole;
      if (angle) turn(j, angle);
    });
    member.pose = pose;
  };
}
