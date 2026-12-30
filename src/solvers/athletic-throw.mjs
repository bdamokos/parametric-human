// A throw as a chain from the ground up. The hips turn first, the trunk
// follows, then the upper arm, the elbow and the wrist, each a few hundredths of
// a second after the one below it. Sources: docs/terrain-athletic.md.
import { Quaternion, Vector3 } from 'three';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { REST, armKeys, ballAt, createBody, holdBall, mirrorFrame, track } from './athletic-body.mjs';
import { finite, handSide, known, positive } from './vectors.mjs';

// Both hands round the ball in front of the breastbone.
const READY = { upper: [.22, -1, .22], fore: [-.42, .22, 1] };

// Every curve is for the right hand, in seconds at an easy pace.
const STYLES = {
  overhand: {
    speed: 14, release: [.90, 1.06], end: 2.15, turns: [.74, .9, 1.16, 1.6],
    step: { from: { x: .13, z: .1, out: 12 }, to: { x: .09, z: .66, out: 4 }, lift: [.30, .72], high: .075 },
    follow: { from: { x: -.13, z: -.12, out: 48 }, to: { x: -.14, z: .5, out: 14 }, lift: [1.22, 1.72], high: .05 },
    heel: [[.7, 0], [.98, 46], [1.22, 66], [1.48, 20], [1.72, 0]],
    mass: [[0, [0, .04]], [.36, [-.075, -.06]], [.72, [0, .19]], [.98, [.035, .40]], [1.3, [.06, .60]], [1.8, [0, .645]], [2.15, [-.01, .64]]],
    dip: [[0, .006], [.36, .03], [.72, .035], [.98, .05], [1.3, .05], [2.05, .004]],
    pelvis: [[0, [22, 2, 0]], [.38, [70, 2, -3]], [.68, [56, 4, -4]], [.84, [2, 8, 2]], [.98, [-16, 12, 6]], [1.25, [-24, 20, 4]], [1.9, [0, 2, 0]]],
    chest: [[0, [24, 3, 0]], [.38, [78, -1, -7]], [.69, [84, -2, -11]], [.8, [46, 0, -3]], [.92, [-10, 13, 11]], [1.1, [-38, 33, 13]], [1.36, [-46, 38, 6]], [2.05, [0, 3, 0]]],
    head: [[0, [2, 2, 0]], [.4, [14, 0, -2]], [.74, [13, 0, -2]], [.98, [-1, 6, 7]], [1.25, [-7, 9, 4]], [1.95, [0, 2, 0]]],
    arm: [[0, READY], [.24, { upper: [.45, -1, .05], fore: [.1, -.7, .8] }], [.44, { upper: [.75, -.8, -.25], fore: [.5, -.95, -.05], roll: -20, wrist: -5 }],
      [.62, { upper: [1, -.18, -.24], fore: [.75, .1, -.45], roll: -20, wrist: -15 }], [.75, { upper: [1, .04, -.2], fore: [.2, 1, -.12], wrist: -25 }],
      [.88, { upper: [1, .1, .1], fore: [.16, .42, -.92], wrist: -42 }], [.98, { upper: [.86, .22, .5], fore: [.62, .78, .56], wrist: -6 }],
      [1.05, { upper: [.62, .12, .8], fore: [.4, .02, 1], roll: -38, wrist: 32 }], [1.22, { upper: [-.02, -.42, .9], fore: [-.5, -.8, .45], roll: -48, wrist: 22 }],
      [1.42, { upper: [-.06, -.72, .62], fore: [-.52, -.85, .3], roll: -30, wrist: 12 }], [2.1, REST]],
    free: [[0, READY], [.26, { upper: [.5, -.8, .3], fore: [.25, .1, 1] }], [.48, { upper: [1, -.12, .16], fore: [.92, .12, .4], roll: -40 }],
      [.74, { upper: [1, .04, .1], fore: [.97, -.04, .3], roll: -62, wrist: 6 }], [.90, { upper: [.9, -.5, .05], fore: [.3, -.1, .95], roll: -20 }],
      [1.02, { upper: [.62, -.8, -.12], fore: [-.1, .1, 1], roll: 0 }], [1.3, { upper: [.6, -.8, -.45], fore: [.28, -.62, .62] }], [2.0, REST]],
  },
  underhand: {
    speed: 7, release: [.98, 1.22], end: 2.1, turns: [.8, .96, 1.28, 1.7],
    step: { from: { x: .13, z: .02, out: 9 }, to: { x: .11, z: .56, out: 5 }, lift: [.44, .86], high: .06 },
    follow: { from: { x: -.13, z: -.04, out: 14 }, to: { x: -.13, z: .46, out: 9 }, lift: [1.36, 1.8], high: .045 },
    heel: [[.8, 0], [1.08, 34], [1.36, 54], [1.6, 16], [1.8, 0]],
    mass: [[0, [0, .06]], [.46, [-.075, .02]], [.86, [0, .20]], [1.08, [.03, .38]], [1.36, [.05, .53]], [1.8, [0, .575]], [2.1, [0, .575]]],
    dip: [[0, .006], [.46, .035], [.86, .06], [1.08, .06], [1.4, .02], [2.0, .004]],
    pelvis: [[0, [0, 3, 0]], [.6, [16, 8, 0]], [.86, [15, 12, 0]], [1.02, [0, 13, 0]], [1.3, [-10, 6, 0]], [1.9, [0, 2, 0]]],
    chest: [[0, [0, 5, 0]], [.6, [27, 13, 0]], [.88, [30, 24, 0]], [1.08, [4, 22, 2]], [1.34, [-13, 7, 2]], [1.95, [0, 3, 0]]],
    head: [[0, [0, 3, 0]], [.7, [5, 7, 0]], [1.08, [0, 8, 0]], [1.36, [-3, 2, 0]], [1.95, [0, 2, 0]]],
    arm: [[0, { upper: [.2, -1, .18], fore: [-.4, -.12, 1], roll: 20 }], [.34, { upper: [.24, -1, .1], fore: [.12, -.85, .5], roll: 40 }], [.56, { upper: [.24, -.95, -.35], fore: [.2, -1, -.2], roll: 62, wrist: -8 }],
      [.8, { upper: [.24, -.68, -.8], fore: [.2, -.62, -.72], roll: 78, wrist: -28 }], [.97, { upper: [.2, -1, -.18], fore: [.14, -1, .04], roll: 84, wrist: -30 }],
      [1.08, { upper: [.16, -.92, .42], fore: [.08, -.8, .72], roll: 84, wrist: -4 }], [1.2, { upper: [.14, -.5, .9], fore: [.02, -.1, 1], roll: 70, wrist: 24 }],
      [1.36, { upper: [.14, -.12, 1], fore: [-.02, .5, .9], roll: 40, wrist: 20 }], [1.56, { upper: [.16, -.45, .8], fore: [0, .15, .9], roll: 20, wrist: 8 }], [2.05, REST]],
    free: [[0, { upper: [.2, -1, .18], fore: [-.4, -.12, 1], roll: 20 }], [.4, { upper: [.42, -.85, .3], fore: [.2, -.3, 1] }], [.84, { upper: [.62, -.55, .62], fore: [.42, -.12, 1], roll: -10 }],
      [1.12, { upper: [.5, -.85, .05], fore: [.32, -.55, .75] }], [1.4, { upper: [.42, -.95, -.25], fore: [.26, -.85, .35] }], [2.0, REST]],
  },
};

// A foot that stands at `from`, swings and stands at `to`.
function stepping({ from, to, lift: [off, on], high }) {
  return t => {
    const s = clamp((t - off) / (on - off));
    return { from, to, s: s * s * s * (10 + s * (6 * s - 15)), lift: high * Math.sin(Math.PI * s ** .85) ** 2, load: s && s < 1 ? 0 : on <= t ? smooth((t - on) / .16) : 1 };
  };
}

// Seconds on the clock for a place in the curves. Around the release everything
// runs at `tempo`, wind-up and recovery only go halfway there.
function pacing(tempo, middle) {
  const w = .3, more = tempo - 1, raw = u => u + more * (.45 * u + .55 * w * Math.atan((u - middle) / w)), zero = raw(0), at = u => raw(u) - zero;
  return { at, back(t) {
    let u = t / tempo;
    for (let i = 0; i < 30; i++) {
      const miss = at(u) - t;
      if (Math.abs(miss) < 1e-12) break;
      u -= miss / (1 + more * (.45 + .55 / (1 + ((u - middle) / w) ** 2)));
    }
    return u;
  } };
}

// The launch that reaches `way` (metres, from the hand) at `speed` under the
// gravity `g`: the flat arc, and a straight line without weight.
export function launch(way, speed, g) {
  const far = Math.hypot(way.x, way.z), s2 = speed * speed, root = s2 * s2 - g * (g * far * far + 2 * way.y * s2);
  if (root < 0) return null;
  const angle = g ? Math.atan2(s2 - Math.sqrt(root), g * far) : Math.atan2(way.y, far), heading = Math.atan2(way.x, way.z);
  return { angle, velocity: new Vector3(Math.sin(heading) * Math.cos(angle), Math.sin(angle), Math.cos(heading) * Math.cos(angle)).multiplyScalar(speed), flight: far / (speed * Math.cos(angle)) };
}
// The least speed that gets there at all.
const least = (way, g) => Math.sqrt(g * (way.y + way.length()));

export function createThrow(human, options = {}) {
  known(options, ['style', 'hand', 'target', 'speed', 'radius', 'position', 'yaw', 'terrain'], 'A throw');
  const { style = 'overhand', hand = 'right', radius = .036, position, yaw = 0, terrain } = options, plan = STYLES[style];
  if (!plan) throw new RangeError('Unknown throw ' + style + '. Expected one of: ' + Object.keys(STYLES).join(', '));
  handSide(hand);
  if (!(radius >= .02 && radius <= .06)) throw new RangeError('Expected a ball radius from 0.02 to 0.06 m for one hand');
  const body = createBody(human, { position, yaw, terrain }), { L, g } = body, mirror = hand === 'left', free = mirror ? 'right' : 'left';
  const target = options.target ? new Vector3(finite(options.target.x, 'target.x'), finite(options.target.y, 'target.y'), finite(options.target.z, 'target.z'))
    : body.local(0, style === 'overhand' ? 1.45 : 1.3, style === 'overhand' ? 9 : 5);
  const centre = holdBall(body, hand, radius, { far: style === 'overhand' ? 1.06 : 1 });
  const curves = Object.fromEntries(['heel', 'mass', 'dip', 'pelvis', 'chest', 'head'].map(name => [name, track(plan[name])]));
  const arm = armKeys(plan.arm), other = armKeys(plan.free), step = stepping(plan.step), follow = stepping(plan.follow);
  let tempo = 1, aim = 0, loosed = plan.release[0];
  const [a, b, c, d] = plan.turns, swerve = track([[a, 0], [b, 1], [c, 1], [d, 0]]);

  function frameAt(u) {
    const near = step(u), far = follow(u), side = { left: near, right: far }, turn = aim * swerve(u) * (mirror ? -1 : 1);
    const { pelvis, chest, head } = Object.fromEntries(['pelvis', 'chest', 'head'].map(name => [name, curves[name](u)]));
    const open = smooth((u - loosed) / .035), part = smooth((u - .02) / .2), loose = smooth((u - loosed - .25) / .4);
    const frame = { mass: curves.mass(u), dip: curves.dip(u), pelvis: [pelvis[0] + .4 * turn, pelvis[1], pelvis[2]], chest: [chest[0] + turn, chest[1], chest[2]], head,
      feet: Object.fromEntries(Object.entries(side).map(([name, foot]) => [name, { ...foot, heel: name === 'right' ? curves.heel(u) : -14 * Math.sin(Math.PI * clamp((u - plan.step.lift[0]) / (plan.step.lift[1] + .1 - plan.step.lift[0]))) ** 2 }])),
      arms: { right: arm(u), left: other(u) },
      fingers: { right: { hold: 1 - open, open: open * (1 - loose), rest: open * loose }, left: { rest: .4 + .6 * part, open: .6 * (1 - part) } } };
    const whole = mirror ? mirrorFrame(frame) : frame;
    for (const name of ['left', 'right']) whole.feet[name].place = body.placeOf(name, mirror ? { ...whole.feet[name], from: flipped(whole.feet[name].from), to: flipped(whole.feet[name].to) } : whole.feet[name]);
    return whole;
  }
  const flipped = foot => ({ ...foot, x: -foot.x });
  const ball = u => { body.pose(frameAt(u)); return ballAt(body, hand, centre); };
  const speedAt = u => { const h = .004; return ball(u + h).sub(ball(u - h)).divideScalar(2 * h * tempo); };

  // The ball leaves along the path of the hand. Let go where that path points to
  // the target, then set the pace of the whole throw and its last turn so that
  // hand and ball agree on speed and side.
  let speed = options.speed === undefined ? 0 : positive(options.speed, 'speed'), from, shot;
  for (let round = 0; round < 16; round++) {
    from = ball(loosed);
    const way = target.clone().sub(from);
    if (!speed) speed = Math.max(plan.speed, 1.12 * least(way, g));
    shot = launch(way, speed, g);
    if (!shot) throw new RangeError('A throw at ' + speed + ' m/s does not reach the target. It takes at least ' + least(way, g).toFixed(1) + ' m/s');
    const rise = v => Math.atan2(v.y, Math.hypot(v.x, v.z)) - shot.angle, down = style === 'overhand' ? 1 : -1;
    let [lo, hi] = plan.release;
    // Overhand the hand comes over and down, underhand it swings up.
    for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; if (rise(speedAt(mid)) * down > 0) lo = mid; else hi = mid; }
    loosed = (lo + hi) / 2;
    const now = speedAt(loosed), want = shot.velocity;
    const off = Math.atan2(now.x, now.z) - Math.atan2(want.x, want.z);
    tempo = clamp(tempo * now.length() / speed, .45, 2.4);
    aim = clamp(aim + 1.1 * Math.atan2(Math.sin(off), Math.cos(off)) / degree, -50, 50);
    if (Math.abs(off) < .004 && Math.abs(now.length() / speed - 1) < .01 && round) break;
  }
  from = ball(loosed);
  shot = launch(target.clone().sub(from), speed, g);
  const velocity = shot.velocity, handSpeed = speedAt(loosed), pace = pacing(tempo, loosed), release = pace.at(loosed), duration = pace.at(plan.end);
  const spin = new Vector3(1, 0, 0).applyQuaternion(body.facing).multiplyScalar(style === 'overhand' ? -28 : 9);
  let turnAtRelease = null, disposed = false;
  const turnOf = () => body.hands[hand].bone.getWorldQuaternion(new Quaternion());
  body.pose(frameAt(loosed));
  turnAtRelease = turnOf();

  function sample(seconds) {
    if (disposed || human.disposed) throw new Error('The throw is disposed');
    const t = clamp(finite(seconds, 'seconds'), 0, duration), after = seconds - release, u = pace.back(t);
    const state = body.pose(frameAt(u)), held = after <= 0;
    const at = held ? ballAt(body, hand, centre) : from.clone().addScaledVector(velocity, after).add(new Vector3(0, -.5 * g * after * after, 0));
    const turn = held ? turnOf() : turnAtRelease.clone().premultiply(new Quaternion().setFromAxisAngle(spin.clone().normalize(), spin.length() * after));
    const away = after > shot.flight;
    body.finish({ target: (away ? target : u < loosed - .1 ? target : at).toArray(), weight: 1 });
    return { ...state, time: t, held, ball: { position: at, quaternion: turn, radius } };
  }
  return { sample, duration, release, arrival: release + shot.flight, target, speed, velocity, handVelocity: handSpeed, hand, free, dispose() { disposed = true; } };
}
