// Gaits in which arms carry in turn with the legs: four-point, three-point,
// swing-to, swing-through and the pickup walker. A list of moves says when each
// foot and each tip leaves the floor and where it lands. The body follows the
// supports that carry it. Solved once, then read at any time. Metres, seconds,
// radians. Method and sources: docs/walking-aids.md.
import { Vector3 } from 'three';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { X, Z, face, rotation, sides } from './locomotion-rig.mjs';
import { blur, shouldersAt, tuck } from './push-plan.mjs';
import { shortOf } from './aid-fit.mjs';
import { table } from './rolling.mjs';
import { toesUnder } from './sole-profile.mjs';

const HZ = 60;
const sign = side => side === 'left' ? 1 : -1;
const other = side => side === 'left' ? 'right' : 'left';
const mix = (a, b, t) => a + (b - a) * t;

// One cycle: `stride` in leg lengths, `beat` its duration in seconds, and the
// moves of W the weaker foot, S the stronger foot, w and s the tip on their
// sides, F the frame. `from` and `for` are in seconds, `to` is where it lands
// as a share of the stride, `on` metres more. `carry` is the share of the
// weight that a tip takes against that of a foot.
const PATTERNS = {
  'four-point': { stride: .66, beat: 1.66, carry: .45, lean: 5, moves: [['s', 0, .4, .5, .17], ['W', .36, .46, .5, 0], ['w', .83, .4, 1, .17], ['S', 1.19, .46, 1, 0]] },
  'three-point': { stride: .84, beat: 1.42, carry: 1.1, lean: 6, moves: [['s', 0, .5, .5, .13], ['w', 0, .5, .5, .13], ['W', .03, .5, .5, .02], ['S', .72, .5, 1, 0]] },
  'swing-to': { stride: .54, beat: 1.26, carry: 1, lean: 7, held: true, moves: [['s', 0, .44, 1, .12], ['w', 0, .44, 1, .12], ['S', .64, .42, 1, 0]] },
  'swing-through': { stride: 1.14, beat: 1.2, carry: 1, lean: 7, held: true, moves: [['s', 0, .46, .6, 0], ['w', 0, .46, .6, 0], ['S', .6, .46, 1, 0]] },
  'step-to': { stride: .38, beat: 1.76, carry: .6, lean: 9, moves: [['F', 0, .52, 1, 0], ['W', .62, .44, 1, 0], ['S', 1.14, .44, 1, 0]] },
};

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

export function planSupports({ rig, arms, aid, pattern, weaker, bearing, route, pace, height, sloping }) {
  const type = PATTERNS[pattern], L = rig.legLength, tempo = Math.sqrt(L / .82) / pace, D = route.length;
  const weak = weaker.side, strong = other(weak), names = { W: weak + 'Foot', S: strong + 'Foot', w: weak + 'Tip', s: strong + 'Tip', F: 'frame' };
  const held = type.held || bearing === 0, frame = aid.support.hands === 2, ahead = aid.support.beside.ahead;
  // Shorter steps on a slope: a fifth less on one of 1 in 12.
  const heights = sloping ? Array.from({ length: Math.ceil(D / .25) + 1 }, (_, i) => { const p = route.at(Math.min(i * .25, D)); return height(p.x, p.z); }) : [0];
  const steep = Math.max(...heights.slice(1).map((y, i) => Math.abs(y - heights[i]) / .25), 0), short = 1 - Math.min(2.4 * steep, .35);
  const count = Math.max(1, Math.round(D / (type.stride * short * L * Math.sqrt(pace)))), stride = D / count;
  if (stride > 1.25 * type.stride * L) throw RangeError('Expected a longer route or a faster pace');
  const rest = { frame: ahead, leftTip: ahead, rightTip: ahead, leftFoot: 0, rightFoot: 0 }, at = { ...rest }, moves = [];
  const begin = .5;
  let time = begin;
  const go = (who, start, duration, to) => {
    if (held && who === names.W) return;
    if (Math.abs(to - at[who]) < .012) return;
    // Short moves are quick, and nobody rushes a long one.
    const long = duration * tempo * clamp(.62 + .38 * Math.abs(to - at[who]) / (.8 * stride), .62, 1.1);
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
  for (const who of ['leftTip', 'rightTip', 'frame', names.W, names.S]) if (Math.abs(rest[who] + D - at[who]) > .012) go(who, time, /Tip/.test(who) ? .45 : .5, D + rest[who]);
  const duration = Math.max(...moves.map(m => m.end)) + .9;
  const movers = Object.fromEntries((frame ? ['frame', 'leftFoot', 'rightFoot'] : ['leftTip', 'rightTip', 'leftFoot', 'rightFoot']).map(who => [who, lay(moves, who)]));
  const plan = { pattern, moves, movers, duration, count, stride, rest, held, weak, strong, frame, route, height, sloping, aid, arms, tempo, begin, beat: type.beat * tempo };
  plan.out = held ? { [strong]: .45, [weak]: 1 } : { left: 1, right: 1 };
  plan.half = clamp(.105 * L, .075, .1);
  bodyOf(plan, rig, type, bearing);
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
    pitch = on(last) * down + off(next) * up * up;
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
  const { s, swing, last, next } = plan.movers[side + 'Tip'](t), { arms, aid } = plan, far = swing === null ? 0 : Math.sin(Math.PI * swing) ** 2 * clamp(Math.abs(last.to - last.from) / .5);
  const p = placeAt(plan, s, sign(side) * (arms.half + aid.support.beside.out + .02 * far));
  return { side, s, yaw: p.yaw, tip: new Vector3(p.x, p.floor + (.012 + .038 * far) * (swing === null ? 0 : Math.sin(Math.PI * swing)), p.z), planted: swing === null, swing, last, next };
}

// The frame is lifted clear, tilts back a little and comes down on all four.
export function frameOf(plan, t) {
  const { s, swing } = plan.movers.frame(t), up = swing === null ? 0 : Math.sin(Math.PI * swing) ** 1.5, p = placeAt(plan, s, 0);
  // It stands on the floor below its legs.
  let tilt = 0, floor = p.floor;
  if (plan.sloping) {
    const z = plan.aid.feet.at.map(p => p[2]), front = Math.max(...z), rear = Math.min(...z), a = placeAt(plan, s + rear, 0).floor, b = placeAt(plan, s + front, 0).floor;
    tilt = Math.atan2(b - a, front - rear);
    floor = a - rear * Math.tan(tilt);
  }
  return { s, yaw: p.yaw, planted: swing === null, swing, position: new Vector3(p.x, floor + .045 * up, p.z), quaternion: face(p.yaw).multiply(rotation(X, -.05 * up - tilt)) };
}

// How much of its load a support carries at time t, from 0 to 1. It is taken off
// before the support leaves the floor and comes on when it has landed. The body
// is on its way there `early` seconds before.
function loadOf({ last, next }, t, ramp, early = 0) {
  return Math.min(last ? smooth((t + early - last.end) / ramp) : 1, next ? smooth((next.start + .5 * early - t) / ramp) : 1);
}

function bodyOf(plan, rig, type, bearing) {
  const { movers, duration, sloping, aid, arms, weak, frame, held } = plan, n = Math.ceil(duration * HZ) + 1, at = i => i / HZ, L = rig.legLength, ramp = .17 * plan.tempo;
  const list = f => Array.from({ length: n }, (_, i) => f(at(i), i)), width = Math.round(.26 * HZ * plan.tempo);
  const own = { [weak + 'Foot']: held ? 0 : bearing, leftTip: type.carry * (aid.support.hands === 1 ? 1 : 0), rightTip: type.carry, frame: type.carry * 2 };
  const weigh = early => {
    const share = Object.fromEntries(Object.keys(movers).map(who => [who, list(t => (own[who] ?? 1) * loadOf(movers[who](t), t, ramp, early) + 1e-4)]));
    return { share, total: list((_, i) => Object.values(share).reduce((sum, l) => sum + l[i], 0)) };
  };
  const { share, total } = weigh(.13 * plan.tempo), carried = weigh(0);
  // The hips travel over the supports that carry them.
  const lateral = who => who === 'frame' ? 0 : sign(/^left/.test(who) ? 'left' : 'right') * (/Tip/.test(who) ? arms.half + aid.support.beside.out : plan.half * plan.out[/^left/.test(who) ? 'left' : 'right']);
  const s = blur(blur(list((t, i) => Object.keys(share).reduce((sum, who) => sum + share[who][i] * (movers[who](t).s - (plan.rest[who] && .6 * plan.rest[who])), 0) / total[i]), width), 4);
  const x = blur(list((_, i) => .62 * Object.keys(share).reduce((sum, who) => sum + share[who][i] * lateral(who), 0) / total[i]), Math.round(.8 * width));
  const facing = list((t, i) => { const d = held ? 0 : movers.leftFoot(t).s - movers.rightFoot(t).s; return 9 * degree * Math.tanh(d / .5); });
  const hipsAt = (t, i) => { const p = placeAt(plan, s[i], x[i]); return { p, turn: face(p.yaw + facing[i]) }; };
  const hold = who => t => {
    if (who !== 'frame') return tipOf(plan, who.slice(0, -3), t).tip;
    // Below the grips, also where the frame tilts with the floor.
    const { position, quaternion } = frameOf(plan, t), up = new Vector3(0, aid.support.length, 0);
    return up.clone().applyQuaternion(quaternion).sub(up).add(position);
  };
  const middle = rig.left.offset.clone().lerp(rig.right.offset, .5);
  const grips = Object.keys(movers).filter(w => /Tip|frame/.test(w)), shoulders = (p, y, lean, side) => {
    const up = shouldersAt(arms, lean, 0);
    return new Vector3(sign(side) * arms.half, up.y - middle.y, up.z - middle.z).applyQuaternion(face(p.yaw)).add(new Vector3(p.x, y, p.z));
  };
  // Heights of the hips that legs and arms ask for.
  const flex = 7 * degree, standing = L * .995 + (rig.left.height + rig.right.height) / 2;
  const tall = list((t, i) => {
    const { p, turn } = hipsAt(t, i);
    let y = p.floor + standing;
    for (const side of sides) {
      if (held && side === weak) continue;
      const foot = footOf(plan, rig, side, t), leg = rig[side], hip = leg.offset.clone().sub(rig.left.offset.clone().lerp(rig.right.offset, .5)).applyQuaternion(turn);
      if (!foot.planted && foot.swing < .9) continue;
      const reach = leg.a ** 2 + leg.b ** 2 + 2 * leg.a * leg.b * Math.cos(flex), dx = p.x + hip.x - foot.ankle.x, dz = p.z + hip.z - foot.ankle.z;
      y = Math.min(y, foot.ankle.y + Math.sqrt(Math.max(.01, reach - dx * dx - dz * dz)) - hip.y);
    }
    return y;
  });
  // Uphill the trunk leans into the slope, downhill it stays back.
  const slope = blur(list((t, i) => { const { p } = hipsAt(t, i); return sloping ? Math.atan2(plan.height(p.x - .2 * Math.sin(p.yaw), p.z + .2 * Math.cos(p.yaw)) - plan.height(p.x + .2 * Math.sin(p.yaw), p.z - .2 * Math.cos(p.yaw)), .4) : 0; }), 12);
  const wish = list((t, i) => type.lean * degree + .6 * slope[i] + clamp(.3 * (grips.reduce((sum, who) => sum + movers[who](t).s, 0) / grips.length - s[i] - aid.support.beside.ahead * .6), -9 * degree, 12 * degree));
  const ease = values => blur(values, 9);
  let lean = ease(wish), y = ease(tall);
  // Where the arms do not reach, the trunk goes down to the hands, and the hips
  // with it when that is not enough.
  for (let pass = 0; pass < 2; pass++) {
    const need = list((t, i) => {
      const { p } = hipsAt(t, i);
      let least = -.2;
      for (const who of grips) for (const side of who === 'frame' ? sides : [who.slice(0, -3)]) {
        // A tip that falls behind the body asks for nothing.
        const tip = hold(who)(t), spare = .12 * (1 - smooth(((p.x - tip.x) * Math.sin(p.yaw) + (tip.z - p.z) * Math.cos(p.yaw)) / .12));
        const short = a => shortOf(aid, side, arms, shoulders(p, y[i], a, side), tip, p.yaw) - spare;
        if (short(lean[i]) <= 0) continue;
        let a = lean[i], b = 26 * degree;
        if (short(b) < 0) for (let k = 0; k < 14; k++) { const mid = (a + b) / 2; if (short(mid) > 0) a = mid; else b = mid; }
        least = Math.max(least, b);
      }
      return Math.max(lean[i], least);
    });
    lean = blur(need, 7);
    const low = list((t, i) => {
      const { p } = hipsAt(t, i);
      let drop = .9 * Math.max(0, y[i] - tall[i] - .001);
      for (const who of grips) for (const side of who === 'frame' ? sides : [who.slice(0, -3)]) if (movers[who](t).swing === null) drop = Math.max(drop, shortOf(aid, side, arms, shoulders(p, y[i], lean[i], side), hold(who)(t), p.yaw));
      return y[i] - Math.min(.08, 1.1 * drop);
    });
    y = blur(low, 5);
  }
  const read = values => table(values, 1 / HZ);
  plan.body = { s: read(s), x: read(x), y: read(y), lean: read(lean), facing: read(facing) };
  plan.share = Object.fromEntries(Object.entries(carried.share).map(([who, l]) => [who, read(blur(l.map((v, i) => v / carried.total[i]), 3))]));
}

// Hips and feet at time t, before the figure is posed.
export function sampleSupports(plan, rig, t) {
  const time = clamp(t, 0, plan.duration), { body, held, weak, strong } = plan, s = body.s(time), p = placeAt(plan, s, body.x(time)), yaw = p.yaw, pelvisYaw = yaw + body.facing(time), lean = body.lean(time);
  const middle = rig.left.offset.clone().lerp(rig.right.offset, .5), orient = face(pelvisYaw).multiply(rotation(X, tuck(lean, 0).hips)), feet = {};
  const pelvis = new Vector3(p.x, body.y(time), p.z).sub(middle.applyQuaternion(orient));
  for (const side of sides) {
    const leg = rig[side], hip = leg.offset.clone().applyQuaternion(orient).add(pelvis), foot = feet[side] = side === weak && held ? null : footOf(plan, rig, side, time);
    if (!foot) continue;
    foot.hip = hip;
    // A foot in the air follows the hips. One on the floor holds them down.
    const flat = (hip.x - foot.ankle.x) ** 2 + (hip.z - foot.ankle.z) ** 2, most = Math.sqrt(Math.max(.01, (leg.a + leg.b) ** 2 * .9998 - flat)), over = hip.y - foot.ankle.y - most;
    if (over > 0) foot.ankle.y += over;
    foot.over = foot.planted ? Math.max(0, over) : 0;
  }
  if (held) {
    // The spared leg hangs with a bent knee and swings a little behind the body.
    const leg = rig[weak], hip = leg.offset.clone().applyQuaternion(orient).add(pelvis), on = clamp((s - feet[strong].s) / .4, -1, 1), thigh = (20 - 9 * on) * degree, shin = thigh - (72 + 6 * on) * degree;
    const ankle = new Vector3(sign(weak) * .012, -leg.a * Math.cos(thigh) - leg.b * Math.cos(shin), leg.a * Math.sin(thigh) + leg.b * Math.sin(shin)).applyQuaternion(face(yaw)).add(hip);
    feet[weak] = { side: weak, s, yaw: yaw - sign(weak) * 5 * degree, pitch: shin * .8, toeBend: 0, ankle, hip, planted: false, swing: null, held: true };
  }
  return { time, pelvis, orient, yaw, pelvisYaw, lean, feet, s };
}
