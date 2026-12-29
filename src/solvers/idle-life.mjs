import { floorGravity, resolveGravity } from './gravity.mjs';
import { sampleBreathing } from './breathing.mjs';
import { channelMask, composeChannels } from './channel-mixer.mjs';
import { cos, sin } from './exact-math.mjs';
import { sampleMotorNoise, samplePosturalSway, sampleStance } from './motor-variability.mjs';
import { createPortraitAttention, sampleEyeLife } from './portrait-attention.mjs';
import { throughHead } from './sightline.mjs';
import { REST, joinBody, restlessnessOf, sampleAbout, sampleKept, sampleWays, settled, solveStanding, stepAtRest, strideOf } from './standing.mjs';

const degrees = 180 / Math.PI;
function finite(x) {
  if (!Number.isFinite(x)) throw TypeError('Expected a finite number');
  return x;
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
function ease(x) {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
}

const swayed = ['hip_l', 'hip_r', 'knee_l', 'knee_r', 'ankle_l', 'ankle_r', 'pelvis'];
const upright = ({ root = {}, joints = {}, seat, base }) => !(seat || base === 'kneel' || base === 'floor_sit'
  || root.pitch || root.roll || swayed.some(name => joints[name]));

// What hands may be about only while nobody else needs an arm or the feet.
const limbs = ['arm_l', 'arm_r', 'hand_l', 'hand_r'], taken = ['root', ...swayed, ...limbs];
// Seconds that hands take to let go. They begin that much before a claim that
// is known in time, and are looked up every `beat` seconds.
const beat = .05;
// How much of each arm the pose itself asks for. Controls take an arm as far
// as `armShare` says and a wrist target as far as its weight.
const askedOf = ({ joints = {}, hands, armShare }, side) => {
  const name = side === 'l' ? 'left' : 'right', target = hands?.['hand_' + side] ?? hands?.[name];
  return { controls: ['shoulder_', 'elbow_', 'wrist_'].some(joint => joints[joint + side]) ? armShare?.[name] ?? 1 : 0, reach: target ? target.weight ?? 1 : 0 };
};

// How far hands have let go for what a mixer has claimed, from 0 to 1. A live
// mixer does not know its claims ahead. They stay away until a claim is over.
function released(t, mixer, channels, letGo) {
  if (!mixer) return 0;
  const early = mixer.live ? 0 : letGo, to = (t + early) / beat, from = to - letGo / beat, first = Math.floor(from), last = Math.floor(to), stay = Math.round(early / beat);
  const claimed = at => Math.max(...channels.map(name => mixer.owned(name, at * beat))), claims = [];
  for (let i = first - stay; i <= last; i++) claims.push(claimed(i));
  claims.push(claimed(mixer.live ? to : last + 1));
  if (!claims.some(Boolean)) return 0;
  // The mean over that time, straight from one look to the next.
  const most = claims.slice(stay).map((_, i) => Math.max(...claims.slice(i, i + stay + 1)));
  const at = x => { const i = Math.min(most.length - 2, Math.floor(x - first)), end = mixer.live && i === most.length - 2 ? to : first + i + 1; return end > first + i ? most[i] + (x - first - i) / (end - first - i) * (most[i + 1] - most[i]) : most[i]; };
  let sum = 0;
  for (let i = first; i <= last; i++) {
    const a = Math.max(from, i), b = Math.min(to, i + 1);
    if (b > a) sum += (b - a) * at((a + b) / 2);
  }
  return Math.min(1, sum * beat / letGo);
}

// How far a pocket has each hand: all of it once the hand is over the mouth.
const inPockets = pockets => Object.fromEntries(Object.entries(pockets).map(([side, { depth }]) => [side, Math.min(1, 5 * depth)]));

// A pose with what the hands are about, below what the pose itself wants of an arm.
function held(given, { joints, fingers, body, bent, armShare, leaves, pockets }, asked) {
  const base = { ...given, joints: { ...joinBody(given.joints, body, bent), ...joints }, fingers: { ...fingers, ...given.fingers }, ...pockets ? { pockets: { ...pockets, ...given.pockets } } : { armShare } };
  const sides = Object.keys(asked).filter(side => asked[side].controls > 0);
  if (given.hands) base.hands = Object.fromEntries(Object.entries(given.hands).map(([name, target]) => {
    const share = leaves[name === 'hand_l' ? 'left' : name === 'hand_r' ? 'right' : name] ?? 1;
    return [name, target && share < 1 ? { ...target, weight: share * (target.weight ?? 1) } : target];
  }));
  return sides.length ? composeChannels(base, [{ frame: { joints: given.joints }, weight: name => /^(shoulder|elbow|wrist)_/.test(name) ? asked[name.at(-1)].controls : 0 }]) : base;
}

// Where a wrist target is from the middle of the figure, to its left (x) and
// forward (z), in metres. One on a joint is taken where that joint is at rest,
// which only a measured figure tells.
function placeOf({ position, frame }, { x = 0, z = 0, yaw = 0 } = {}, places) {
  const on = frame && places?.[frame];
  if (!position || frame && !on) return null;
  const [px, py, pz] = Array.isArray(position) ? position : [position.x, position.y, position.z], dx = px - x, dz = pz - z;
  return on ? { x: on[0] * px + on[4] * py + on[8] * pz + on[12], z: on[2] * px + on[6] * py + on[10] * pz + on[14] }
    : { x: dx * cos(yaw) - dz * sin(yaw), z: dx * sin(yaw) + dz * cos(yaw) };
}

// How far the arms carry the body's centre of mass forward (z) and to the left
// (x), in metres, how far they reach round to one side (turn, −1 to 1), and
// how high each of them is raised (up, 0 to 1).
// Segment masses and centres as shares of body mass and stature: Winter 2009.
function armLoad({ joints = {}, armShare = {}, hands }, reference, root, places) {
  const load = { x: 0, z: 0, turn: 0, up: { l: 0, r: 0 } };
  for (const [side, name, sign] of [['l', 'left', 1], ['r', 'right', -1]]) {
    const shoulder = joints['shoulder_' + side], elbow = joints['elbow_' + side];
    if (!shoulder && !elbow) continue;
    const share = (armShare[name] ?? 1) * reference;
    const raise = (shoulder?.raise ?? 0) / degrees, open = (shoulder?.abduct ?? 0) / degrees;
    const bent = raise + (elbow?.flex ?? 0) / degrees, out = sin(open);
    load.z += share * (.0127 * sin(raise) + .0046 * sin(bent));
    load.x += share * sign * out * (.0127 * cos(raise) + .0046 * cos(bent));
    load.turn -= share * sign * sin(raise);
    load.up[side] = share * ease((Math.max(raise, open) - .3) / 1.2);
  }
  // A wrist target says where the hand will be. One mixed across frames counts
  // each of its targets by its share.
  function wristLoad({ over, share = 1, ...target }, sign, weight) {
    if (over) wristLoad(over, sign, weight * (1 - share));
    const place = placeOf(target, root, places), much = over ? weight * share : weight;
    if (!place || !much) return;
    const ahead = clamp(place.z / .6, -.5, 1), out = clamp((sign * place.x - .2) / .6, -.6, 1);
    load.z += much * .0173 * ahead;
    load.x += much * sign * .0173 * Math.max(0, out);
    load.turn -= much * sign * ahead;
  }
  for (const [side, name, sign] of [['l', 'left', 1], ['r', 'right', -1]]) {
    const goal = hands?.['hand_' + side] ?? hands?.[name];
    if (goal) wristLoad(goal, sign, (goal.weight ?? 1) * reference);
  }
  return load;
}

// Convert the intended body-space sight line back through the bridge's
// spine, neck and head rotations.
function eyeAim({ eyes, head, weight }, joints) {
  if (!weight) return eyes;
  const local = throughHead(joints, { yaw: eyes.yaw + head.yaw, pitch: eyes.pitch + head.pitch });
  return { yaw: eyes.yaw + weight * (local.yaw - eyes.yaw), pitch: eyes.pitch + weight * (local.pitch - eyes.pitch) };
}

// Seconds in which a movement of the user hushes the figure, how long the hush
// lasts and how long the motion takes to come back. A glance stops at once.
// Hips over one leg need the time of an ordinary step back to the middle.
const HUSH = { glance: { out: .45, rest: .95, back: 1.1 }, stance: { out: 1.9, rest: 2.1, back: 2 } };
// Hips, chest and head answer a moving arm in this order. The hips start
// before the arm does. Seconds.
const EARLY = { hips: .14, chest: .06 };
// How far the hip over the free leg drops, in degrees. Up to `relaxed` it goes
// with the weight. Even somebody who sinks right into one hip stays below `most`.
const relaxed = 6, most = 8;
const dropped = side => {
  const over = Math.max(0, Math.abs(side) - relaxed), room = most - relaxed;
  return over ? Math.sign(side) * (relaxed + room * Math.tanh(over / room)) : side;
};
// The chest follows the hips onto the other leg after this many seconds, and
// the head follows the chest after as many again. Both travel a share of the
// way. `bend` moves them by a share of the leg's length for each degree, and
// `side` moves the head past the chest.
const LATE = .16, CHEST = .34, HEAD = .4, BEND = .0022, SIDE = .009;

// A free arm never hangs still. It wanders by a centimetre at the hand, swings
// against the start and stop of a shift (`push`, in g to the left) and is
// carried outwards by the ribs. It leans on the body a little more than one
// at attention. Arms that have just let go `swing` on past the hang. Degrees on
// top of the hang.
const SWING = 14;
function looseArms(vary, share, push, breath, own, usual = {}, swing = {}) {
  const arms = {};
  for (const [side, name, sign, channel] of [['l', 'left', 1, 100], ['r', 'right', -1, 110]]) {
    const drift = (k, size, slowest, quickest) => share * size * vary(channel + k, slowest, quickest);
    const { raise = 0, abduct = 0, twist = 0, elbow = 0, wrist = 0 } = usual[name] ?? {};
    arms[name] = {
      ['shoulder_' + side]: { raise: own * raise - SWING * share * (swing[name] ?? 0) + drift(0, .9, .04, .7) + drift(1, .25, .7, 1.4), abduct: own * abduct + drift(2, .45, .05, .8)
        - 1.5 * share - share * sign * 110 * push + share * 220 * breath.chest, twist: own * twist + drift(3, 1.6, .04, .4) },
      ['elbow_' + side]: { flex: own * elbow + SWING * share * (swing[name] ?? 0) ** 2 + drift(4, 1.8, .04, .8) },
      ['wrist_' + side]: { flex: own * wrist + drift(5, 2.2, .05, .8), twist: drift(6, 1.6, .04, .4) },
    };
  }
  return arms;
}

const placed = (foot, share) => Object.fromEntries(Object.entries(foot).map(([key, value]) => [key, share * value]));

// Nobody holds an arm up like a statue. The higher it is raised, the more it
// wanders: just under a centimetre at the hand. Degrees on top of the pose.
function heldArm(joints, side, vary, share) {
  const shoulder = joints['shoulder_' + side];
  const up = share * ease((Math.max(shoulder?.raise ?? 0, (shoulder?.abduct ?? 0) - 20) - 25) / 35);
  if (!up) return;
  const add = (joint, change) => {
    const below = joints[joint + side] ?? {}, sum = joints[joint + side] = { ...below };
    for (const key in change) sum[key] = (below[key] ?? 0) + up * change[key];
  };
  const drift = (k, size, slowest, quickest) => size * vary((side === 'l' ? 120 : 130) + k, slowest, quickest);
  add('shoulder_', { raise: drift(0, .6, .16, 1.5), abduct: drift(1, .6, .16, 1.5), twist: drift(2, .6, .12, 1) });
  add('elbow_', { flex: drift(3, .9, .16, 1.5) });
  add('wrist_', { flex: drift(4, 1.4, .2, 2), abduct: drift(5, .8, .2, 2) });
}

export function createIdleLife({ seed = 0, standing, legLength = .82, legs = standing?.legs ?? legLength, restlessness = restlessnessOf(standing), habit = standing?.habit ?? 0, unsteadiness = 1, fastest = Infinity, lean: asked, way, seekable = false, gravity } = {}) {
  const down = floorGravity(resolveGravity(gravity).vector);
  const length = typeof legs === 'object' ? legs.thigh + legs.shank : legs;
  if (finite(length) <= 0) throw RangeError('Expected positive leg length in metres');
  if (!(finite(unsteadiness) >= 0)) throw RangeError('Expected unsteadiness of 0 or more');
  // Weight moves with the feet's distance. A bare length gets a small shift.
  // With feet of its own a figure stands over the middle between them.
  const gap = typeof legs === 'object' ? legs.hips.l[0] - legs.hips.r[0] : 0;
  const { x: usualStride, z: usualAlong } = standing ? strideOf(standing) : { x: gap ? .25 * gap : .031 * length, z: 0 };
  if (way != null && standing?.ways && !(Number.isInteger(way) && way >= 0 && way < standing.ways.length)) throw new RangeError('Expected way as a whole number from 0 to ' + (standing.ways.length - 1));
  if (standing && !standing.feet) throw new TypeError('Expected standing from planStanding');
  if (asked != null && typeof asked !== 'function') throw new TypeError('Expected lean as a function of seconds');
  // The weight at a moment, from one leg (-1) to the other, with what the caller
  // adds. Hips go little further than over one foot.
  function stanceAt(t, step) {
    const stance = sampleStance(t, { seed, restlessness, habit });
    if (standing) {
      const loadAt = t => settled(sampleStance(t, { seed, restlessness, habit }).load);
      stance.load = settled(stance.load);
      for (const { since, share } of sampleKept(standing, t, way)) { stance.load += share * (loadAt(since) - stance.load); stance.moving *= 1 - share; }
      // Whoever settles down to something leans over towards the other leg.
      for (const { shift, since } of sampleAbout(standing, t, way)?.shifts ?? []) stance.load -= .3 * shift * (stance.load + .85 * Math.sign(loadAt(since)));
    }
    if (step) {
      stance.load += step.over * (step.support * 1.13 - stance.load);
      stance.moving *= 1 - step.over;
    }
    if (!asked) return { ...stance, ahead: 0 };
    const { x = 0, z = 0, load: more = 0 } = asked(t) ?? {}, load = stance.load + finite(more) + finite(x) / usualStride, over = Math.max(0, Math.abs(load) - 1);
    return { ...stance, load: load - Math.sign(load) * (over - .3 * Math.tanh(over / .3)), ahead: .05 * Math.tanh(finite(z) / .05) };
  }
  const attention = createPortraitAttention({ seed, seekable });
  const calm = { interaction: -Infinity };
  let past = [calm];

  function reset() {
    past = [calm];
    attention.reset();
  }

  function motion(t, part) {
    let i = past.length - 1;
    while (i && t < past[i].interaction) i--;
    const { interaction, [part]: fading } = past[i], { out, rest, back } = HUSH[part];
    if (t < interaction) throw RangeError('Replay interactions before sampling earlier times');
    if (fading && t < fading.start + out) return fading.from * (1 - ease((t - fading.start) / out));
    return ease((t - interaction - rest) / back);
  }

  function noteInteraction(t) {
    const before = past.at(-1), state = { interaction: finite(t) };
    for (const part in HUSH) {
      const from = motion(t, part), fading = before[part];
      state[part] = !fading || t >= fading.start + HUSH[part].out ? { start: t, from } : fading;
    }
    attention.setViewer(t, null);
    if (seekable) past.push(state);
    else past = [state];
  }

  function sample(t, state = {}) {
    const { pose: given = {}, face = {}, stance = true, apart = 0, mixer, layers } = state;
    const mask = state.owned && channelMask(state.owned);
    const owned = (name, at = t) => Math.max(mask?.(name) ?? 0, mixer?.owned(name, at) ?? 0);
    const gain = motion(finite(t), 'glance'), still = motion(t, 'stance'), view = attention.sample(t);
    const able = standing?.ways && stance && upright(given), asked = able && { l: askedOf(given, 'l'), r: askedOf(given, 'r') };
    // Whoever carries the hands along moves the feet under them and has the look.
    const channels = state.carry ? limbs : taken;
    // A hand behind the body has further to go to clear the hip. With
    // notice, let it start sooner, without delaying a live request.
    const behind = able && standing.ways.some(w => w?.use === 'behind');
    const free = able ? 1 - Math.max(released(t, mixer, channels, behind && !mixer?.live ? 1.35 : .9), ...channels.map(name => mask?.(name) ?? 0), ...Object.values(asked).flatMap(Object.values)) : 1;
    const step = able && standing.change && restlessness > 0 && !state.carry && !standing.plants && standing.feet.left.y == null
      ? stepAtRest(standing, t) : null;
    const busy = able && free > 0 ? sampleWays(standing, t, { way, free, load: free * still * stanceAt(t, step).load, stir: still * ease(.5 + .5 * sampleMotorNoise(t, { seed, channel: 98, slowest: .04, fastest: Math.max(.04, Math.min(.5, fastest)) }).value) }) : null;
    const mood = able && sampleAbout(standing, t, way), minds = mood ? free * still : 0, strays = state.carry ? 0 : minds;
    // Folded arms ride on the chest, which lifts them with each breath.
    const rides = 1 + (busy?.body ? 1.8 * busy.bent * Math.min(...Object.values(busy.armShare)) : 0);
    const base = busy ? held(given, busy, asked) : given;
    // Who wants a hand gets it once it has left what it was about.
    const wait = busy && Object.fromEntries(Object.entries(busy.leaves).flatMap(([side, share]) => [['arm_' + side[0], share], ['hand_' + side[0], share]]));
    const vary = (channel, slowest, quickest) => sampleMotorNoise(t, { seed, channel, slowest,
      fastest: Math.max(slowest, Math.min(fastest, quickest)) }).value;
    const breath = state.breath ?? sampleBreathing(t, { ...state, breathCue: face.breathCue ?? state.breathCue,
      breathOffset: (state.breathOffset ?? 0) + .3 * vary(90, .02, .08),
      breathDepth: (state.breathDepth ?? 1) * (1 + .13 * clamp(vary(91, .03, .12), -2.5, 2.5)) });
    const joints = { ...base.joints }, morphs = { ...base.morphs, ...face.expressions };
    const pose = { ...base, joints, morphs };

    // Raising an arm shifts the whole body, a moment before the arm gets there.
    // Hands at rest on the body were planned with it as it stands.
    const arms = ahead => armLoad(mixer ? mixer.mix(t, { joints: given.joints, armShare: given.armShare, hands: given.hands }, layers, { ahead, wait }) : given, still, given.root, legs.joints);
    const hips = arms(EARLY.hips), chest = arms(EARLY.chest);
    const sway = gain * (.34 * vary(92, .05, 1.6) - 60 * chest.x);
    const turn = 7 * chest.turn, away = 2.2 * (chest.up.r - chest.up.l);
    const lean = { x: 0, z: 0 }, trunk = { side: 0, twist: 0, bend: 0, shrug: 0 };
    // What the legs and hips do goes on after the mixer. It already gives way
    // to whoever owns them, all parts together, which keeps the feet in place.
    let shift = 0, stand = null, hipped, usual = 0, centre = 0;
    if (stance && upright(pose)) {
      // The hips only move over legs that nobody else is using.
      const own = 1 - Math.max(...['root', ...swayed].map(name => owned(name))), free = still * own;
      const { left, right } = step?.feet ?? standing?.feet ?? {};
      const { x: stride, z: along } = step ? strideOf({ legs: standing.legs, feet: step.feet }) : { x: usualStride, z: usualAlong };
      const rest = own * REST * length;
      centre = rest;
      if (standing) { usual = own; centre += own * (left.z + right.z) / 2; }
      const { load, moving, ahead } = stanceAt(t, step), drift = samplePosturalSway(t, { seed, fastest });
      const weight = free * load;
      // The hips go less far out as well, but come right over a leg that carries
      // alone while the other foot steps.
      const deep = standing ? 1.6 : 1, sunk = x => dropped(5.5 * deep * x) / (5.5 * deep), sink = sunk(weight), over = sink + (step?.over ?? 0) * (weight - sink);
      lean.x = stride * over + (standing ? own * (left.x + right.x) / 2 : 0) + free * (drift.x - .9 * hips.x + .15 * stride * (hips.up.l - hips.up.r));
      lean.z = along * over + centre + free * (ahead + drift.z - .9 * hips.z - .006 * moving) + .4 * apart * weight;
      if (own && typeof legs === 'object') {
        // The hips lead. The one over the free leg drops and comes forward.
        // The spine curves back the other way, so the head stays over the
        // feet and the shoulders slope against the hips.
        const list = dropped(-5.5 * deep * weight - free * 40 * hips.x), round = 2.6 * sink + free * 2 * hips.turn;
        hipped = { lean: free * (.3 * vary(93, .05, .8) + .5 * moving), side: list, twist: round + own * (standing?.hips ?? 0) };
        const earlier = k => stanceAt(t - k * LATE, step && stepAtRest(standing, t - k * LATE)).load;
        const after = sunk(free * earlier(1)), push = down < 1e-5 ? 0 : free * stride * (load - 2 * earlier(1) + earlier(2)) / (LATE * LATE * down);
        const chestLags = CHEST * (load - earlier(1)), headLags = HEAD * (load - earlier(2)), way = free * stride / length;
        const aside = way * (chestLags - headLags) / SIDE;
        trunk.side = .4 * sink + aside;
        trunk.bend = -9 * deep * sink - (way * chestLags + .0015 * aside) / BEND;
        trunk.shrug = -4 * deep * after;
        trunk.twist = -1.6 * after + own * (standing?.chest ?? 0);
        if (!given.armShare) pose.armOffset = looseArms(vary, free, push, breath, own, standing?.arms, mood?.swing);
      } else trunk.side = -38 * stride * weight;
      const { y, joints: limbs } = solveStanding(legs, { ...lean, pelvis: hipped, ease: (.0008 + .003 * moving) * free * free + (standing ? .0008 * own * own : 0), apart: free * apart,
        ...standing && { feet: { left: placed(left, own), right: placed(right, own) } } });
      if (own) {
        stand = { y, low: own * (standing?.low ?? 0), joints: { ...limbs, ...hipped && { pelvis: hipped } } };
        const z = lean.z - rest;
        shift = (lean.x < 0 ? -1 : 1) * Math.sqrt(lean.x * lean.x + z * z);
      }
    }
    // Every burst of a laugh tosses the shoulders and bends the trunk forward.
    const jolt = finite(breath.jolt ?? 0), slump = finite(breath.slump ?? 0);
    for (const [side, sign] of [['l', 1], ['r', -1]]) {
      const collar = joints['clavicle_' + side];
      joints['clavicle_' + side] = { ...collar, lift: (collar?.lift ?? 0) + 380 * (rides * finite(breath.lift) + jolt) + sign * trunk.shrug + 5 * chest.up[side] + (mood ? minds * mood.lift : 0),
        ...(mood || slump) && { protract: (collar?.protract ?? 0) + (mood ? minds * mood.protract : 0) + 9 * slump } };
    }
    const spine = joints.spine ?? {};
    joints.spine = { ...spine, side: (spine.side ?? 0) + sway + trunk.side + away,
      lean: (spine.lean ?? 0) + (mood ? minds * mood.lean : 0) + usual * (standing?.spine ?? 0) + .3 * gain * vary(94, .05, 1.6) + 60 * (lean.z - centre) - 120 * chest.z
        - 120 * rides * finite(breath.lift) - 35 * finite(breath.abdomen) + 250 * jolt + 11 * slump,
      ...trunk.bend && { bend: (spine.bend ?? 0) + trunk.bend }, twist: (spine.twist ?? 0) + .5 * gain * vary(95, .05, .8) + trunk.twist + turn };
    // An explicit world target must retain automatic head aim. Even an
    // empty head entry would disable it in the pose bridge.
    const manual = base.gaze != null || base.eyes != null;
    const spontaneous = gain * (1 - finite(face.headMicroFreeze ?? 0));
    const attending = manual ? 0 : spontaneous;
    const scan = .7 * spontaneous * (1 - view.weight) * vary(96, .05, .4);
    // Whoever waits looks round between glances, unless a score has the eyes.
    const roam = standing && face.gazeYawDeg == null ? attending * (1 - view.weight) : 0;
    const eye = sampleEyeLife(t, { seed, blinkRateScale: face.blinkRateScale ?? state.blinkRateScale, roam });
    if (base.gaze == null) {
      const head = joints.head ?? {};
      joints.head = { ...head, yaw: (head.yaw ?? 0) + usual * (standing?.head.yaw ?? 0) + 1.7 * scan - .8 * (trunk.twist + turn) + attending * (view.head.yaw + (mood ? strays * mood.yaw : 0)),
        pitch: (head.pitch ?? 0) + usual * (standing?.head.pitch ?? 0) + (face.headNodDeg ?? 0) + .25 * spontaneous * vary(97, .1, 1.6) - 3 * slump + attending * (view.head.pitch + (mood ? strays * mood.pitch : 0)),
        tilt: (head.tilt ?? 0) + usual * (standing?.head.tilt ?? 0) + (face.headTiltDeg ?? 0) - .55 * (sway + trunk.side + away) + attending * view.head.tilt };
    }
    if (!manual) {
      const aim = eyeAim(view, joints);
      pose.eyes = {
        // The look stays on a place while the head moves on.
        yaw: (face.gazeYawDeg ?? 0) - 1.7 * scan + gain * eye.eyes.yaw + attending * (aim.yaw + (mood ? strays * mood.eyes.yaw : 0)),
        pitch: -(face.gazePitchDeg ?? 0) + gain * eye.eyes.pitch + attending * (aim.pitch + (mood ? strays * mood.eyes.pitch : 0)),
      };
      if (!face.expressions && view.smile) morphs.smile = Math.max(morphs.smile ?? 0, attending * view.smile);
    }
    morphs.blink = Math.max(morphs.blink ?? 0, (1 - (mixer?.owned('idle_blink', t) ?? 0)) * eye.blink, attending * view.blink);
    // Whatever the caller owns goes on last, so nothing above can touch it.
    const own = mask ? composeChannels(pose, [{ frame: base, weight: mask }]) : pose;
    const out = mixer ? mixer.mix(t, own, layers, { wait }) : own;
    if (stance && unsteadiness && upright(pose)) {
      out.joints = { ...out.joints };
      for (const side of ['l', 'r']) {
        const reaching = out.hands?.['hand_' + side]?.weight ?? +!!out.hands?.['hand_' + side];
        if (!busy?.joints['shoulder_' + side]) heldArm(out.joints, side, vary, unsteadiness * still * (1 - reaching) * (1 - (mask?.('shoulder_' + side) ?? 0)) * (mixer?.wander?.('shoulder_' + side, t) ?? 1));
      }
    }
    if (stand) {
      const { x = 0, y = 0, z = 0, yaw = 0, ...root } = out.root ?? {};
      out.root = { ...root, yaw, x: x + lean.x * cos(yaw) + lean.z * sin(yaw), y: y + stand.y,
        z: z - lean.x * sin(yaw) + lean.z * cos(yaw) };
      if (stand.low && out.surfaceY != null) out.surfaceY += stand.low;
      for (const [name, turn] of Object.entries(stand.joints)) {
        const below = out.joints[name] ?? {}, sum = out.joints[name] = { ...below };
        for (const key in turn) sum[key] = (below[key] ?? 0) + turn[key];
      }
    }
    return { pose: out, breath, shift, sway, attention: view, ...busy && { handUse: { use: busy.use, share: busy.pockets ? inPockets(busy.pockets) : busy.armShare } } };
  }
  return { sample, setViewer: attention.setViewer, noteInteraction, reset };
}
