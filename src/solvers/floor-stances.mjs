// The stances between the floor and standing, each fitted to the wearer: skin,
// clothes and shoes decide how high hips, knees and ankles lie. Leg lengths
// and degrees. Sources of the angles: docs/floor-postures.md.
import { Quaternion, Vector3 } from 'three';
import { X, Y, Z, rotation } from './locomotion-rig.mjs';
import { V, mix } from './floor-body.mjs';
import { smoothstep } from './vectors.mjs';

const DEG = Math.PI / 180, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const TRUNK = { x: 0, y: 0, z: 0, turn: 0, roll: 0, lean: 0, twist: 0, side: 0, bend: 0, look: 0, tilt: 0, nod: 0 };
const angles = ['turn', 'roll', 'lean', 'twist', 'side', 'bend', 'look', 'tilt', 'nod'];
export const trunk = given => Object.fromEntries(Object.entries({ ...TRUNK, ...given }).map(([key, v]) => [key, angles.includes(key) ? v * DEG : v]));

// Move the hips as little as possible until every knee that stays down is one
// thigh away from its hip, give or take the `slack` of its pin, and no planted
// foot is out of reach.
export function holdKnees(body, at, pins) {
  const moved = { ...at };
  for (let pass = 0; pass < 12; pass++) {
    const hips = body.hipsOf(moved);
    let worst = 0;
    for (const { leg, to, length, most, slack = 0 } of pins) {
      const away = hips[leg].clone().sub(to), far = away.length(), off = far - length, miss = Math.max(0, off - slack) + (most ? 0 : Math.min(0, off + slack));
      worst = Math.max(worst, Math.abs(miss));
      away.multiplyScalar(-miss / far);
      for (const axis of ['x', 'y', 'z']) { moved[axis] += away[axis]; for (const hip of Object.values(hips)) hip[axis] += away[axis]; }
    }
    if (worst < 1e-7) break;
  }
  return moved;
}

// A leg that lies on the floor: its ankle on the ground, its knee turned out
// (or in) until it is at the height `up`.
function kneeAt(body, leg, hip, ankle, up, aside) {
  let best = null;
  for (let pass = 0, from = -90, step = 6; pass < 3; pass++, step /= 8) {
    const start = pass ? best.angle - 8 * step : from, count = pass ? 16 : 30;
    for (let n = 0; n <= count; n++) {
      const angle = start + n * step, knee = body.kneeOf(body.legs[leg], hip, ankle, V(aside * Math.cos(angle * DEG), Math.sin(angle * DEG), .35)), miss = Math.abs(knee.y - up);
      if (!best || miss < best.miss - 1e-9) best = { angle, knee, miss };
    }
  }
  return best.knee;
}

const calfTurn = (hip, knee, ankle) => {
  const y = knee.clone().sub(ankle).normalize(), x = V().crossVectors(knee.clone().sub(hip), ankle.clone().sub(knee)).projectOnPlane(y).normalize();
  return { x, y, z: V().crossVectors(x, y) };
};

// Fit a stance. Legs are `sole` on the floor, `shin` with the knee down, or
// `lie` beside a seat. The seat bears weight if `sits`. In short steps.
export function* fitStance(body, spec) {
  const at = trunk(spec.trunk), up = { near: { knee: .06, ankle: .09 }, far: { knee: .06, ankle: .09 }, ...structuredClone(spec.up ?? {}) };
  let stance, place = at;
  for (let pass = 0; pass < 9; pass++) {
    const pins = [], fixed = {};
    for (const leg of ['near', 'far']) {
      const want = spec[leg], { a, b } = body.legs[leg];
      if (want.kind === 'sole') {
        fixed[leg] = body.sole(leg, { ...want, turn: want.turn * DEG, lift: (want.lift ?? 0) * DEG });
        pins.push({ leg, to: fixed[leg].ankle, length: (a + b) * .9985, most: true });
      } else if (want.kind === 'shin') {
        const h = up[leg], [x, z] = want.knee, to = want.to * DEG, run = Math.sqrt(b * b - (h.ankle - h.knee) ** 2);
        fixed[leg] = { knee: V(x, h.knee, z), ankle: V(x + Math.sin(to) * run, h.ankle, z + Math.cos(to) * run) };
        pins.push({ leg, to: fixed[leg].knee, length: a });
      }
    }
    place = holdKnees(body, at, pins);
    const hips = body.hipsOf(place);
    stance = { trunk: place };
    for (const leg of ['near', 'far']) {
      const want = spec[leg], sign = body.legs[leg].sign, h = up[leg];
      if (want.kind === 'sole') {
        const { ankle, foot, toe } = fixed[leg], out = (want.out ?? want.turn) * DEG;
        const knee = body.kneeOf(body.legs[leg], hips[leg], ankle, V(Math.sin(out), want.raise ?? .2, Math.cos(out))), axis = ankle.clone().sub(hips[leg]).normalize(), aside = knee.clone().sub(hips[leg]).projectOnPlane(axis).normalize();
        knee.sub(hips[leg]).applyAxisAngle(axis, body.overSole(body.legs[leg], hips[leg], ankle, aside, want.turn * DEG)).add(hips[leg]);
        stance[leg] = { ankle, foot, toe, on: { x: want.x, z: want.z, turn: want.turn * DEG, lift: (want.lift ?? 0) * DEG }, knee };
        continue;
      }
      let ankle, knee;
      if (want.kind === 'shin') ({ ankle, knee } = fixed[leg]);
      else {
        ankle = V(want.ankle[0], h.ankle, want.ankle[1]);
        knee = kneeAt(body, leg, hips[leg], ankle, Math.max(want.up ?? 0, h.knee), sign * (want.aside ?? 1));
      }
      if (want.kind === 'shin' && want.toes === 'under') {
        const turn = (want.to + 180 + (want.heel ?? 0)) * DEG, lift = (want.lift ?? 76) * DEG, { ankle: high, foot, toe } = body.sole(leg, { x: 0, z: 0, turn, lift });
        up[leg].ankle = high.y;
        stance[leg] = { ankle, knee, foot, toe, down: true, on: { x: ankle.x - high.x, z: ankle.z - high.z, turn, lift } };
        continue;
      }
      const shin = calfTurn(hips[leg], knee, ankle), calf = body.frameOf(shin);
      const foot = calf.multiply(rotation(X, (want.point ?? 45) * DEG)).multiply(rotation(Z, -body.k * sign * (want.invert ?? 0) * DEG));
      stance[leg] = { ankle, knee, foot, toe: (want.toe ?? 0) * DEG, down: want.kind === 'shin' || Boolean(want.rests) };
    }
    body.pose(stance);
    let worst = 0;
    const give = (gap, set) => { if (Number.isFinite(gap)) { worst = Math.max(worst, Math.abs(gap)); set(clamp(gap, -.15, .15)); } };
    if (spec.sits) give(body.low('seat'), gap => { at.y -= gap; });
    for (const leg of ['near', 'far']) {
      const want = spec[leg];
      if (want.kind === 'sole') continue;
      if (!(want.kind === 'shin' && want.toes === 'under')) give(body.low('foot', leg), gap => { up[leg].ankle -= gap; });
      const gap = body.low('leg', leg, { at: stance[leg].knee, within: .24 });
      if (want.kind === 'shin' || want.rests) give(gap, gap => { up[leg].knee -= gap; });
      else if (gap < 0) give(gap, gap => { up[leg].knee = Math.max(want.up ?? 0, up[leg].knee) - gap; });
    }
    yield;
    if (worst < 2e-5) break;
  }
  // What tells later which way a knee points: its hip, and a foot's heading.
  const hips = body.hipsOf(stance.trunk);
  for (const leg of ['near', 'far']) {
    const { on, foot } = stance[leg], ahead = V(0, 0, 1).applyQuaternion(foot);
    Object.assign(stance[leg], { hip: hips[leg], ahead: on ? V(Math.sin(on.turn), 0, Math.cos(on.turn)) : V(body.k * ahead.x, ahead.y, ahead.z) });
  }
  return { ...stance, name: spec.name, sits: Boolean(spec.sits) };
}

// ---- The stances. `ease` is how supple somebody is, from 0 to 1.

// What makes room for a `belly` at term, as in floor-stance.mjs: feet further
// apart and turned out, knees over them, and a trunk that comes less far down.
const ROOM = { squat: { wide: .12, turn: 28, out: 28, lean: .83 }, kneel: { across: .17, reach: -.14, turn: 30, out: 30, lean: .78 }, roll: .7 };
const upright = (at, share, belly) => ({ ...at, lean: at.lean * mix(1, share, belly), bend: at.bend * mix(1, share, belly) });

export function crossLegged({ ease = .6, relaxed = false }) {
  const slump = relaxed ? 1 : 0;
  return { name: 'cross_legged', sits: true, to: 'side',
    trunk: { lean: mix(-16, -6, ease) - 8 * slump, bend: 5 - 15 * slump, nod: 4 + 2 * slump, side: 7 * slump, tilt: -4 * slump, look: -10 * slump, twist: 4 * slump },
    near: { kind: 'lie', ankle: [-.10, .27], up: mix(.27, .13, ease) + .03 * slump, point: 32, invert: 14 },
    far: { kind: 'lie', ankle: [.13, .385], up: mix(.29, .15, ease), point: 28, invert: 12 },
    // At ease one arm props the trunk and the other hand lies in the lap.
    hands: relaxed ? { near: { kind: 'floor', at: [.40, -.24], turn: 58 }, far: { kind: 'thigh', along: .6, inward: .03, turn: 40 } }
      : { near: { kind: 'thigh', along: .8 }, far: { kind: 'thigh', along: .8 } } };
}

export function sideSit({ ease = .6 }) {
  return { name: 'side_sit', sits: true, to: 'side',
    trunk: { turn: 14, roll: 9, lean: -4, side: 16, bend: 4, look: -8, tilt: 2, nod: 2 },
    near: { kind: 'lie', ankle: [-.03, .185], up: 0, rests: true, point: 38, invert: 10 },
    far: { kind: 'lie', ankle: [-.66, -.04], up: 0, rests: true, point: 45, invert: -8, aside: .1 },
    hands: { near: { kind: 'floor', at: [.42, .02], turn: 5 }, far: { kind: 'thigh', along: .62 } } };
}

// The front foot of somebody on one knee, from that knee.
export const frontFoot = (belly, { across, reach } = { across: .235, reach: .5 }) => ({ across: across + ROOM.kneel.across * belly, reach: reach + ROOM.kneel.reach * belly });

// How far that foot goes out for a belly. At the shoelaces the arms are beside the knee or
// between the knees: with the foot halfway out, one would go through the knee.
export const opening = ({ task, belly }) => task !== 'shoelace' ? belly : belly ** 2 < .4 ? 0 : 1;

export function halfKneel({ knee = [-.105, 0], turn = 0, lean = 4, bend = 10, toes = 'under', across, reach, forward = 0, nod = 4, task, belly = 0, open = opening({ task, belly }) } = {}) {
  ({ across, reach } = { ...frontFoot(open), ...across && { across, reach } });
  const s = Math.sin(turn * DEG), c = Math.cos(turn * DEG), on = (x, z) => [knee[0] + x * c + z * s, knee[1] - x * s + z * c];
  const [fx, fz] = on(across, reach), [hx, hz] = on(.105, forward);
  const at = (across, up, ahead) => { const [x, z] = on(across, ahead); return [x, up, z]; };
  // Over a large belly the arms are too short for the bow, and the hands stay above it.
  const foot = (7 + ROOM.kneel.turn * open) * DEG, short = smoothstep((belly ** 2 - .2) / .6), bow = s => {
    const out = s * .10, ahead = s > 0 ? .15 : .137;
    return at(across + mix(out * Math.cos(foot) + ahead * Math.sin(foot), out - .06 * open, short), mix(.165, .225, short), reach + mix(ahead * Math.cos(foot) - out * Math.sin(foot), .18, short));
  };
  // What the hands do on one knee, and how far the trunk comes down for it.
  const doing = {
    // Both hands on the bow of the front shoe, the arms between the knees if that foot is turned out.
    shoelace: { trunk: { lean: 24, bend: 86, nod: 68, side: open ? 14 * belly ** 2 - 20 : 9, twist: open ? 0 : 7 }, hands: Object.fromEntries([['near', 1], ['far', -1]].map(([hand, s]) => [hand,
      { kind: 'at', at: bow(s), fingers: [-s * .48, -.86, -.12], palm: [-s * .6, .2, -.75], out: .5, back: .1, grasp: 'pinch' }])) },
    pick_up: { trunk: { lean: 16, bend: 56, nod: 46, side: -12, twist: -4 }, hands: { near: { kind: 'thigh', along: .8, out: .5 }, far: { kind: 'at', at: at(-.08, .20, .46), fingers: [.1, -.93, .36], palm: [.25, -.25, -.9], out: .3, grasp: 'pinch' } } },
    // Upright, the head level with somebody on a chair.
    speak: { trunk: { lean: 5, bend: 13, nod: 1, tilt: 3 }, hands: { near: { kind: 'thigh', along: .82 }, far: { kind: 'thigh', leg: 'near', along: .60, inward: -.02, turn: 35, out: .1 } } },
  }[task];
  return { name: 'half_kneel',
    // Down to a shoe the trunk comes as far as it can, until the belly is really in the way.
    trunk: upright({ x: hx, z: hz, y: .56, turn, lean, bend, nod, ...doing?.trunk }, ROOM.kneel.lean, task === 'shoelace' ? belly ** 2 : belly),
    near: { kind: 'sole', x: fx, z: fz, turn: turn + 7 + ROOM.kneel.turn * open, out: turn + 7 + ROOM.kneel.out * open },
    far: { kind: 'shin', knee, to: turn + 180 + 3, toes },
    hands: doing?.hands ?? { near: { kind: 'thigh', along: .8 }, far: { kind: 'hang' } } };
}

// Off the seat and over the knee that stays down, on a hand and that knee.
export function rollOver({ knee, turn, belly = 0 }) {
  return upright({ turn: .7 * turn, x: .42 * knee[0], z: .34 * knee[1] + .04, y: .36, lean: 11, bend: 58, side: 36, roll: 2, look: 6, nod: 26 }, ROOM.roll, belly);
}

// On the way up from one knee: the weight goes over the front foot, the hips
// follow, and the back foot pushes off its toes.
export function pushOff({ knee = [-.105, 0], turn = 0, across, reach, belly, open, foot }) {
  const low = halfKneel({ knee, turn, across, reach, belly, open, forward: .30, lean: 26, bend: 40, nod: 16 });
  return { ...low, name: 'push_off', trunk: { ...low.trunk, y: .80 }, far: { kind: 'sole', ...foot, lift: 58, out: turn - 4 } };
}

// In a skirt the knees stay together, with the arms round them. Raised heels bring
// them up, and somebody who holds them there leans on. The weight is over the feet,
// on raised heels over the balls of the feet.
export function squat({ heels = 'flat', depth = 1, closed = false, belly = 0 }) {
  const raised = heels === 'raised', room = ROOM.squat, wide = closed ? .1 : .227 + room.wide * belly, turn = closed ? 4 : 20 + room.turn * belly, out = closed ? 3 : 30 + room.out * belly, [up, ahead] = raised ? [.085, .06] : [0, 0];
  const [lean, bend, nod] = raised ? [4, 35, 10] : [8, 48, 14];
  // The higher knees lift the forearms that lie across them, and push hands that go round them ahead.
  const { at: hold, elbow } = raised ? { at: [.65, .56], elbow: [.5, .8, .3] } : { at: [.55, .5], elbow: [.4, .72, .25] };
  return { name: 'deep_squat',
    trunk: upright({ y: mix(.6, raised ? .395 : .375, depth), z: raised ? closed ? -.065 : -.025 : -.18, lean, bend, nod }, room.lean, belly),
    near: { kind: 'sole', x: wide, z: 0, turn, out, lift: raised ? 34 : 0 }, far: { kind: 'sole', x: -wide, z: 0, turn: -turn, out: -out, lift: raised ? 34 : 0 },
    hands: Object.fromEntries([['near', 1], ['far', -1]].map(([hand, s]) => [hand, closed ? { kind: 'at', at: [s * .11, .47 + up, (s > 0 ? .54 : .57) + ahead], fingers: [-s * .9, -.3, .1], palm: [-s * .1, -.1, -1], elbow: [s * .8, .62 + up, .3] } : { kind: 'at', at: [s * .1, ...hold], fingers: [-s * .45, -.5, .7], palm: [-s * .5, -.8, -.1], elbow: [s * elbow[0], elbow[1], elbow[2]] }])) };
}

export function standing({ x = 0, z = 0, turn = 0, open = 0, feet } = {}) {
  const s = Math.sin(turn * DEG), c = Math.cos(turn * DEG);
  const foot = (side, out) => ({ kind: 'sole', x: x + side * .135 * c, z: z - side * .135 * s, turn: turn + out, out: turn + out });
  return { name: 'standing', trunk: { x, z, y: 1.12, turn, lean: 0, bend: 1, nod: 1 }, near: foot(1, 7 + ROOM.kneel.turn * open), far: foot(-1, -7 - 10 * open), ...feet, hands: { near: { kind: 'stand' }, far: { kind: 'stand' } } };
}
