// Gaits in which arms carry in turn with the legs: four-point, three-point,
// swing-to, swing-through and the pickup walker. A list of moves says when each
// foot and each tip leaves the floor and where it lands. The body follows the
// supports that carry it. Solved once, then read at any time. Metres, seconds,
// radians. Method and sources: docs/walking-aids.md.
import { Vector3 } from 'three';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { X, Z, face, rotation, sides } from './locomotion-rig.mjs';
import { above, beneath, blur, shouldersAt, tuck } from './push-plan.mjs';
import { shortOf } from './aid-fit.mjs';
import { hipsOf, outOf, settleTip, shoeOf } from './aid-room.mjs';
import { table } from './rolling.mjs';
import { toesUnder } from '../shared/sole-profile.mjs';

const HZ = 60;
const sign = side => side === 'left' ? 1 : -1;
const other = side => side === 'left' ? 'right' : 'left';
const mix = (a, b, t) => a + (b - a) * t;

// One cycle: `stride` in leg lengths, `beat` its duration in seconds, and the
// moves of W the weaker foot, S the stronger foot, w and s the tip on their
// sides, F the frame. `from` and `for` are in seconds, `to` is where it lands
// as a share of the stride, `on` metres more. `steady` is the share of the weight
// that the arms take for balance while the stronger leg stands. `carry` is how much
// a tip draws the hips along, against a foot.
const PATTERNS = {
  'four-point': { stride: .66, beat: 1.84, steady: .12, carry: .45, lean: 5, moves: [['s', 0, .4, .5, .17], ['W', .42, .46, .5, 0], ['w', .92, .4, 1, .17], ['S', 1.34, .46, 1, 0]] },
  'three-point': { stride: .84, beat: 1.42, steady: .03, carry: 1.1, lean: 6, moves: [['s', 0, .5, .5, .13], ['w', 0, .5, .5, .13], ['W', .03, .5, .5, .02], ['S', .72, .5, 1, 0]] },
  'swing-to': { stride: .54, beat: 1.26, carry: 1, lean: 7, held: true, moves: [['s', 0, .44, 1, .12], ['w', 0, .44, 1, .12], ['S', .64, .42, 1, 0]] },
  'swing-through': { stride: 1.14, beat: 1.2, carry: 1, lean: 7, held: true, moves: [['s', 0, .46, .6, 0], ['w', 0, .46, .6, 0], ['S', .6, .46, 1, 0]] },
  'step-to': { stride: .38, beat: 1.76, steady: .1, carry: .6, lean: 9, moves: [['F', 0, .52, 1, 0], ['W', .62, .44, 1, 0], ['S', 1.14, .44, 1, 0]] },
};

// Hands on the floor hold the trunk. The hips turn by up to this many radians,
// and the shoulders back by a share of that.
const HIPS = 4.1 * degree;
export const COUNTER = .3;

export const supportPatterns = Object.freeze(Object.keys(PATTERNS));

function lay(moves, who) {
  const own = moves.filter(m => m.who === who);
  // Where it is at time t, how far it is through its swing, and the moves
  // before and after.
  return t => {
    let i = own.length - 1;
    while (i > 0 && own[i].start > t) i--;
    const now = own[i] && own[i].start <= t ? own[i] : null, next = now ? own[i + 1] : own[0];
    if (!now) return { s: next ? next.from : 0, swing: null, last: null, next };
    const u = clamp((t - now.start) / (now.end - now.start));
    return { s: mix(now.from, now.to, u * u * (3 - 2 * u)), swing: u < 1 ? u : null, last: now, next };
  };
}

export function planSupports({ rig, arms, aid, pattern, weaker, bearing, weight, route, pace, height, sloping }) {
  const type = PATTERNS[pattern], L = rig.legLength, tempo = Math.sqrt(L / .82) / pace, D = route.length;
  const weak = weaker.side, strong = other(weak), names = { W: weak + 'Foot', S: strong + 'Foot', w: weak + 'Tip', s: strong + 'Tip', F: 'frame' };
  const held = type.held || bearing === 0, frame = aid.support.hands === 2, ahead = aid.support.beside.ahead;
  // Shorter steps on a slope: a fifth less on one of 1 in 12.
  const heights = sloping ? Array.from({ length: Math.ceil(D / .25) + 1 }, (_, i) => { const p = route.at(Math.min(i * .25, D)); return height(p.x, p.z); }) : [0];
  const steep = Math.max(...heights.slice(1).map((y, i) => Math.abs(y - heights[i]) / .25), 0), short = 1 - Math.min(2.4 * steep, .35);
  const usual = type.stride * short * L * Math.sqrt(pace), count = Math.max(1, Math.round(D / usual), Math.ceil(D / (1.2 * usual))), stride = D / count;
  const rest = { frame: ahead, leftTip: ahead, rightTip: ahead, leftFoot: 0, rightFoot: 0 }, at = { ...rest }, moves = [];
  const begin = .5;
  let time = begin;
  const go = (who, start, duration, to) => {
    if (held && who === names.W) return;
    if (Math.abs(to - at[who]) < .012) return;
    // Short moves are quick, and nobody rushes a long one.
    const long = duration * tempo * clamp(.62 + .38 * Math.abs(to - at[who]) / (.8 * stride), .62, 1.04);
    moves.push({ who, start, end: start + long, from: at[who], to });
    at[who] = to;
  };
  for (let c = 0; c < count; c++) {
    for (const [key, from, duration, to, on] of type.moves) {
      const who = names[key], tip = /Tip|frame/.test(who);
      go(who, time + from * tempo, duration, Math.min((c + to) * stride + (tip ? pattern === 'swing-through' ? on : key === 'F' ? ahead : on * L / .82 : on), D + rest[who]));
    }
    time += type.beat * tempo;
  }
  // Everything comes to rest beside the last foot.
  time = Math.max(time - .25 * type.beat * tempo, ...moves.map(m => m.end + .12));
  for (const who of [...(frame ? ['frame'] : ['leftTip', 'rightTip']), names.W, names.S]) if (Math.abs(rest[who] + D - at[who]) > .012) {
    go(who, time, /Tip/.test(who) ? .45 : .5, D + rest[who]);
    if (pattern === 'four-point') time = moves.at(-1).end + .02;
  }
  const duration = Math.max(...moves.map(m => m.end)) + .9;
  const movers = Object.fromEntries((frame ? ['frame', 'leftFoot', 'rightFoot'] : ['leftTip', 'rightTip', 'leftFoot', 'rightFoot']).map(who => [who, lay(moves, who)]));
  const plan = { pattern, moves, movers, duration, count, stride, rest, held, weak, strong, frame, route, height, sloping, aid, arms, tempo, begin, beat: type.beat * tempo };
  plan.out = held ? { [strong]: .45, [weak]: 1 } : { left: 1, right: 1 };
  plan.half = clamp(.105 * L, .075, .1);
  bodyOf(plan, rig, type, bearing, weight);
  return plan;
}

// A place beside the route.
export function placeAt(plan, s, lateral) {
  const p = plan.route.at(s), x = p.x + Math.cos(p.yaw) * lateral, z = p.z + Math.sin(p.yaw) * lateral;
  return { x, z, yaw: p.yaw, floor: plan.height(x, z) };
}

// How the floor tilts below a foot, as a turn of a sole that points along +Z.
function layOf({ sloping, height }, { x, z, yaw }) {
  if (!sloping) return null;
  const e = .07, along = [-Math.sin(yaw), Math.cos(yaw)], across = [Math.cos(yaw), Math.sin(yaw)];
  const rise = ([a, b]) => Math.atan2(height(x + e * a, z + e * b) - height(x - e * a, z - e * b), 2 * e);
  return rotation(X, -rise(along)).multiply(rotation(Z, rise(across)));
}

// A foot without a mesh turns round its heel or its ball.
function rocker({ height, heel, ball }, pitch) {
  const pivot = pitch < 0 ? ball : heel, turned = pivot.clone().applyQuaternion(rotation(X, -pitch));
  return { height: height + pivot.y - turned.y, forward: pivot.z - turned.z };
}

export function footOf(plan, rig, side, t) {
  const m = plan.movers[side + 'Foot'](t), leg = rig[side], { s, swing, last, next } = m;
  const p = placeAt(plan, s, sign(side) * plan.half * plan.out[side]);
  // The heel comes up before the foot leaves, more for a long step, and it
  // touches down first.
  const roll = move => move ? clamp(Math.abs(move.to - move.from) / .6) : 0, off = move => -(8 + 22 * roll(move)) * degree, on = move => 13 * roll(move) * degree;
  let pitch = 0, lift = 0;
  if (swing !== null) {
    pitch = swing < .3 ? mix(off(last), off(last) * .75 - 3 * degree, smooth(swing / .3)) : mix(off(last) * .75 - 3 * degree, on(last), smooth((swing - .3) / .62));
    lift = (.018 + .034 * roll(last)) * rig.legLength / .82 * Math.sin(Math.PI * swing) ** 2 * (1 + .5 * Math.cos(Math.PI * swing));
  } else {
    const down = last ? 1 - smooth((t - last.end) / .13) : 0, up = next ? smooth((t - next.start + .34 * plan.tempo) / (.34 * plan.tempo)) : 0;
    // The heel also comes up when the hips are far ahead of the foot.
    const ahead = next ? smooth(((plan.hips?.(t) ?? s) - s - .2 * rig.legLength) / (.3 * rig.legLength)) : 0;
    pitch = on(last) * down + off(next) * Math.max(up * up, ahead);
  }
  const toeBend = pitch < 0 ? toesUnder(-pitch) * (swing === null ? 1 : 1 - smooth(swing / .5)) : 0;
  const { height, forward } = leg.sole?.(pitch, toeBend) ?? rocker(leg, pitch);
  let lay = null, floor = p.floor;
  if (plan.sloping) {
    // In the air the sole turns from the floor it left to the floor it meets,
    // and stays clear of what lies between.
    const lateral = sign(side) * plan.half * plan.out[side], on = x => placeAt(plan, x, lateral);
    lay = layOf(plan, swing === null ? p : on(last.from));
    if (swing !== null) {
      const u = smooth(swing), a = on(last.from), b = on(last.to);
      lay.slerp(layOf(plan, b), u);
      floor = Math.max(mix(a.floor, b.floor, u), p.floor);
    }
  }
  const ankle = new Vector3(0, height + lift, forward);
  if (lay) ankle.applyQuaternion(lay);
  ankle.applyQuaternion(face(p.yaw)).add(new Vector3(p.x, floor, p.z));
  return { side, lay, s, yaw: p.yaw - sign(side) * 5 * degree, pitch, toeBend, ankle, planted: swing === null, swing };
}

// The tip of an aid. It swings a little outwards, past the foot.
export function tipOf(plan, side, t) {
  const who = side + 'Tip', { s, swing, last, next } = plan.movers[who](t), { arms, aid } = plan, far = swing === null ? 0 : Math.sin(Math.PI * swing) ** 2, p = placeAt(plan, s, sign(side) * (arms.half + aid.support.beside.out));
  const to = last?.aside ?? next?.before ?? plan.aside?.[who], u = swing === null ? 1 : smooth(swing), from = last?.before ?? to, way = last ? clamp(Math.abs(last.to - last.from) / .5) : 0, out = sign(side) * far * Math.max(.02 * way, last?.round ?? 0);
  if (to) { p.x += mix(from.x, to.x, u); p.z += mix(from.z, to.z, u); }
  p.x += Math.cos(p.yaw) * out; p.z += Math.sin(p.yaw) * out;
  const tip = new Vector3(p.x, plan.height(p.x, p.z) + (.012 + .038 * far * way) * (swing === null ? 0 : Math.sin(Math.PI * swing)), p.z);
  return { side, s, yaw: p.yaw, tip, planted: swing === null, swing, last, next };
}

// Each tip is planted where the arm reaches it for as long as it stands there,
// beside the own shoes and not on them, and swings round them. In a corner and
// on a slope that is not the usual place.
function placeTips(plan, rig, shoulderAt, hipsAt) {
  const { aid, arms, movers, duration, held, weak } = plan, step = 1 / 24;
  plan.aside = {};
  for (const side of sides) {
    const who = side + 'Tip', own = plan.moves.filter(m => m.who === who).sort((a, b) => a.start - b.start), k = sign(side), stands = [];
    const shoesAt = t => [hipsAt(t), ...(held && side === weak ? [] : [shoeOf(rig, side, aid, footOf(plan, rig, side, t))])];
    for (let i = 0; i <= own.length; i++) {
      const from = i ? own[i - 1].end : 0, to = own[i]?.start ?? duration, usual = placeAt(plan, i ? own[i - 1].to : own[0]?.from ?? movers[who](0).s, k * (arms.half + aid.support.beside.out)), reach = [], shoes = [];
      for (let t = from; t <= to + step; t += step) { const at = Math.min(t, to); reach.push(shoulderAt(at, side)); shoes.push(...shoesAt(at)); }
      const { x, z } = settleTip(usual, k, { reach, shoes, height: plan.height, short: (shoulder, tip) => shortOf(aid, side, arms, shoulder.at, tip, shoulder.yaw) });
      stands.push({ x: x - usual.x, z: z - usual.z });
    }
    plan.aside[who] = stands[0];
    own.forEach((move, i) => {
      Object.assign(move, { before: stands[i], aside: stands[i + 1] });
      let round = 0;
      for (let u = .1; u < .95; u += .1) {
        const t = mix(move.start, move.end, u), { tip } = tipOf(plan, side, t);
        for (const shoe of shoesAt(t)) round = Math.max(round, outOf(shoe, k, tip.x, tip.z).by / Math.sin(Math.PI * u) ** 2 + .02 * clamp(Math.abs(move.to - move.from) / .5));
      }
      move.round = Math.min(round, .22);
    });
  }
}

// The frame is lifted clear, tilts back a little and comes down on all four.
export function frameOf(plan, t) {
  const { s, swing } = plan.movers.frame(t), up = swing === null ? 0 : Math.sin(Math.PI * swing) ** 1.5;
  // It stands on the floor below its legs. On a cross slope that is a little
  // uphill, so that its grips stay on both sides of the body.
  let p = placeAt(plan, s, 0), tilt = 0, roll = 0, floor = p.floor;
  if (plan.sloping) {
    const { feet, support } = plan.aid, z = feet.at.map(p => p[2]), front = Math.max(...z), rear = Math.min(...z), wide = Math.max(...feet.at.map(p => p[0]));
    roll = Math.atan2(placeAt(plan, s, wide).floor - placeAt(plan, s, -wide).floor, 2 * wide);
    const over = support.length * Math.sin(roll), a = placeAt(plan, s + rear, over).floor, b = placeAt(plan, s + front, over).floor;
    p = placeAt(plan, s, over);
    tilt = Math.atan2(b - a, front - rear);
    floor = a - rear * Math.tan(tilt);
  }
  return { s, yaw: p.yaw, planted: swing === null, swing, position: new Vector3(p.x, floor + .045 * up, p.z), quaternion: face(p.yaw).multiply(rotation(Z, roll)).multiply(rotation(X, -.05 * up - tilt)) };
}

// How much of its load a support carries at time t, from 0 to 1. It is taken off
// before the support leaves the floor and comes on when it has landed. The body
// is on its way there `early` seconds before.
function loadOf({ last, next }, t, ramp, early = 0) {
  return Math.min(last ? smooth((t + early - last.end) / ramp) : 1, next ? smooth((next.start + .5 * early - t) / ramp) : 1);
}

// How far the trunk bows to the left for a left hand that lacks so much more than
// the right one, in radians.
export const sideways = (more, arms) => 5 * degree * Math.tanh(1.1 * more / arms.half / (5 * degree));

function bodyOf(plan, rig, type, bearing, weight) {
  const { movers, duration, sloping, aid, arms, weak, frame, held } = plan, n = Math.ceil(duration * HZ) + 1, at = i => i / HZ, L = rig.legLength, ramp = .17 * plan.tempo;
  const list = f => Array.from({ length: n }, (_, i) => f(at(i), i)), width = Math.round(.26 * HZ * plan.tempo);
  // What each support carries of the weight. The weaker leg takes its `bearing`
  // of what it would without an aid, and the arms take the rest, as far as they
  // are on the floor.
  const loads = t => {
    const on = Object.fromEntries(Object.keys(movers).map(who => [who, loadOf(movers[who](t), t, ramp)])), tips = Object.keys(on).filter(who => !/Foot/.test(who)), arm = tips.reduce((sum, who) => sum + on[who], 0) + 1e-4, W = weak + 'Foot', S = plan.strong + 'Foot';
    if (held) {
      const all = on[S] + type.carry * arm;
      return { [S]: on[S] / all, [W]: 0, ...Object.fromEntries(tips.map(who => [who, type.carry * (on[who] + 1e-4 / tips.length) / all])) };
    }
    const weaker = (on[W] + 1e-4) / (on[W] + on[S] + 2e-4), stronger = 1 - weaker, there = Math.min(1, arm), spare = (1 - bearing) * weaker, help = there * (spare + type.steady * stronger), rest = (1 - there) * spare;
    return { [W]: bearing * weaker + rest * weaker, [S]: stronger * (1 - there * type.steady + rest), ...Object.fromEntries(tips.map(who => [who, help * (on[who] + 1e-4 / tips.length) / arm])) };
  };
  const carried = list(loads);
  // The hips travel over the supports that carry them, and are on their way to
  // the next one before it lands.
  const own = who => who === weak + 'Foot' ? held ? 0 : bearing : /Foot/.test(who) ? 1 : type.carry * aid.support.hands;
  const share = Object.fromEntries(Object.keys(movers).map(who => [who, list(t => own(who) * loadOf(movers[who](t), t, ramp, .13 * plan.tempo) + 1e-4)])), total = list((_, i) => Object.values(share).reduce((sum, l) => sum + l[i], 0));
  const lateral = who => who === 'frame' ? 0 : sign(/^left/.test(who) ? 'left' : 'right') * (/Tip/.test(who) ? arms.half + aid.support.beside.out : plan.half * plan.out[/^left/.test(who) ? 'left' : 'right']);
  const s = blur(blur(list((t, i) => Object.keys(share).reduce((sum, who) => sum + share[who][i] * (movers[who](t).s - .6 * plan.rest[who]), 0) / total[i]), width), 4);
  const x = blur(list((_, i) => .62 * Object.keys(share).reduce((sum, who) => sum + share[who][i] * lateral(who), 0) / total[i]), Math.round(.8 * width));
  plan.hips = table(s, 1 / HZ);
  const facing = list((t, i) => { const d = held ? 0 : movers.leftFoot(t).s - movers.rightFoot(t).s; return HIPS * Math.tanh(d / .5); });
  const hipsAt = (t, i) => { const p = placeAt(plan, s[i], x[i]); return { p, turn: face(p.yaw + facing[i]) }; };
  const hold = (who, side, t) => {
    if (who !== 'frame') return tipOf(plan, side, t).tip;
    // Where the tip below a grip would be if the frame did not tilt.
    const { position, quaternion, yaw } = frameOf(plan, t), up = new Vector3(sign(side) * aid.support.grip.x, aid.support.length, 0);
    return up.clone().applyQuaternion(quaternion).sub(up.applyQuaternion(face(yaw))).add(position);
  };
  const middle = rig.left.offset.clone().lerp(rig.right.offset, .5);
  const grips = Object.keys(movers).filter(w => /Tip|frame/.test(w)), shoulders = (p, y, lean, side, turn, bow = 0) => {
    const up = shouldersAt(arms, lean, 0), over = side === 'left' ? bow : -bow;
    return new Vector3(sign(side) * arms.half + bow * arms.trunk, up.y - middle.y - over * arms.half, up.z - middle.z).applyQuaternion(face(p.yaw - COUNTER * turn)).add(new Vector3(p.x, y, p.z));
  };
  // Heights of the hips that legs and arms ask for.
  const standing = L * .995 + (rig.left.height + rig.right.height) / 2;
  const tall = list((t, i) => {
    const { p, turn } = hipsAt(t, i);
    let y = p.floor + standing;
    for (const side of sides) {
      if (held && side === weak) continue;
      const foot = footOf(plan, rig, side, t), leg = rig[side], hip = leg.offset.clone().sub(rig.left.offset.clone().lerp(rig.right.offset, .5)).applyQuaternion(turn);
      if (!foot.planted && foot.swing > .1 && foot.swing < .9) continue;
      // The knee gives before the foot leaves.
      const { next } = movers[side + 'Foot'](t), flex = (11 + 13 * (next ? smooth(1 - (next.start - t) / (.3 * plan.tempo)) : 0)) * degree;
      const reach = leg.a ** 2 + leg.b ** 2 + 2 * leg.a * leg.b * Math.cos(flex), dx = p.x + hip.x - foot.ankle.x, dz = p.z + hip.z - foot.ankle.z;
      y = Math.min(y, foot.ankle.y + Math.sqrt(Math.max(.01, reach - dx * dx - dz * dz)) - hip.y);
    }
    return y;
  });
  // Uphill the trunk leans into the slope, downhill it stays back.
  const slope = blur(list((t, i) => { const { p } = hipsAt(t, i); return sloping ? Math.atan2(plan.height(p.x - .2 * Math.sin(p.yaw), p.z + .2 * Math.cos(p.yaw)) - plan.height(p.x + .2 * Math.sin(p.yaw), p.z - .2 * Math.cos(p.yaw)), .4) : 0; }), 12);
  const wish = list((t, i) => type.lean * degree + .6 * slope[i] + clamp(.3 * (grips.reduce((sum, who) => sum + movers[who](t).s, 0) / grips.length - s[i] - aid.support.beside.ahead * .6), -9 * degree, 12 * degree));
  let lean = blur(wish, 9), y = beneath(tall, 4);
  const sidesOf = who => who === 'frame' ? sides : [who.slice(0, -3)];
  // The weight on the hands pushes the shoulders up.
  const lift = Object.fromEntries(grips.map(who => [who, blur(carried.map(l => arms.shift(undefined, weight * l[who] / sidesOf(who).length).y), 4)]));
  // Shoulders of a trunk that may lean a little more than it wants to.
  if (!frame) placeTips(plan, rig, (t, side) => { const i = Math.min(n - 1, Math.round(t * HZ)), { p } = hipsAt(t, i), at = shoulders(p, y[i], lean[i] + 3 * degree, side, facing[i]); at.y -= .01; return { at, yaw: p.yaw }; }, t => { const { p } = hipsAt(t, Math.min(n - 1, Math.round(t * HZ))); return hipsOf(arms, aid, p, p.yaw); });
  // Where the arms do not reach, the trunk goes down to the hands, and the hips
  // with it when that is not enough.
  const lacks = (who, side, t, i, y, lean, bow) => { const { p } = hipsAt(t, i), at = shoulders(p, y, lean, side, facing[i], bow); at.y += lift[who][i]; return shortOf(aid, side, arms, at, hold(who, side, t), p.yaw) + .003; };
  // First it bows to the side of the hand that lacks more.
  const bow = blur(list((t, i) => {
    const [left, right] = sides.map(side => { const who = frame ? 'frame' : side + 'Tip'; return movers[who](t).swing === null ? Math.max(0, lacks(who, side, t, i, y[i], lean[i], 0)) : 0; });
    return (frame ? .5 : 1) * sideways(left - right, arms);
  }), 6);
  for (let pass = 0; pass < 3; pass++) {
    const more = list((t, i) => {
      let least = lean[i];
      for (const who of grips) for (const side of sidesOf(who)) {
        // The tip of a crutch in the air may hang above its path.
        const spare = frame || movers[who](t).swing === null ? 0 : .12, short = a => lacks(who, side, t, i, y[i], a, bow[i]) - spare;
        if (short(least) <= 0) continue;
        let a = least, b = Math.max(least, pass < 2 ? wish[i] + 7 * degree : 26 * degree);
        if (short(b) < 0) for (let k = 0; k < 14; k++) { const mid = (a + b) / 2; if (short(mid) > 0) a = mid; else b = mid; }
        least = Math.max(least, b);
      }
      return least - lean[i];
    });
    const extra = above(more, 5);
    lean = lean.map((v, i) => v + extra[i]);
    const low = above(list((t, i) => {
      let drop = 0;
      for (const who of grips) for (const side of sidesOf(who)) if (frame || movers[who](t).swing === null) drop = Math.max(drop, lacks(who, side, t, i, y[i], lean[i], bow[i]));
      return Math.min(.04, 1.1 * drop);
    }), 4);
    y = y.map((v, i) => v - low[i]);
  }
  const read = values => table(values, 1 / HZ);
  plan.body = { s: read(s), x: read(x), y: read(y), lean: read(lean), bow: read(bow), facing: read(facing) };
  plan.share = Object.fromEntries(Object.keys(movers).map(who => [who, read(blur(carried.map(l => l[who]), 3))]));
}

// Hips and feet at time t, before the figure is posed.
export function sampleSupports(plan, rig, t) {
  const time = clamp(t, 0, plan.duration), { body, held, weak, strong } = plan, s = body.s(time), p = placeAt(plan, s, body.x(time)), yaw = p.yaw, pelvisYaw = yaw + body.facing(time), lean = body.lean(time), bow = body.bow(time);
  const middle = rig.left.offset.clone().lerp(rig.right.offset, .5), orient = face(pelvisYaw).multiply(rotation(X, tuck(lean, 0).hips)), feet = {};
  const pelvis = new Vector3(p.x, body.y(time), p.z).sub(middle.applyQuaternion(orient));
  for (const side of sides) {
    const leg = rig[side], hip = leg.offset.clone().applyQuaternion(orient).add(pelvis), foot = feet[side] = side === weak && held ? null : footOf(plan, rig, side, time);
    if (!foot) continue;
    foot.hip = hip;
    // A knee never quite locks: a foot in the air follows the hips.
    const flat = (hip.x - foot.ankle.x) ** 2 + (hip.z - foot.ankle.z) ** 2, most = Math.sqrt(Math.max(.01, (leg.a + leg.b) ** 2 * .9984 - flat)), w = foot.planted ? .0015 : mix(.0015, .006, Math.sin(Math.PI * foot.swing) ** 2), over = (hip.y - foot.ankle.y - most) / w;
    foot.ankle.y += w * (over > 30 ? over : Math.log1p(Math.exp(over)));
  }
  if (held) {
    // The spared leg hangs with a bent knee and swings a little behind the body.
    const leg = rig[weak], hip = leg.offset.clone().applyQuaternion(orient).add(pelvis), on = clamp((s - feet[strong].s) / .4, -1, 1), thigh = (20 - 9 * on) * degree, shin = thigh - (72 + 6 * on) * degree;
    const ankle = new Vector3(sign(weak) * .012, -leg.a * Math.cos(thigh) - leg.b * Math.cos(shin), leg.a * Math.sin(thigh) + leg.b * Math.sin(shin)).applyQuaternion(face(yaw)).add(hip);
    feet[weak] = { side: weak, s, yaw: yaw - sign(weak) * 5 * degree, pitch: shin * .8, toeBend: 0, ankle, hip, planted: false, swing: null, held: true };
  }
  return { time, pelvis, orient, yaw, pelvisYaw, lean, bow, feet, s };
}
