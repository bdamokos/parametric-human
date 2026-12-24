// How a standing body keeps its balance on a floor that speeds up, brakes and
// sways. No Three.js. Metres, newtons, seconds, radians, in the frame of the
// body: +X left, +Z forward, the origin between the feet at the start.
// Method and sources: docs/passengers.md.
import { gravity } from './push-force.mjs';
import { table } from './rolling.mjs';

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const smooth = x => { const u = clamp(x); return u * u * (3 - 2 * u); };
const soft = (x, most) => most * Math.tanh(x / most);

const HZ = 60, SUB = 4;
// Ankles answer a push after this many seconds, and feel it build up over FELT.
const DELAY = .1, FELT = .16;
// How firmly the ankles bring the body back: cycles per second and damping.
const ANKLE = { rate: 2 * Math.PI * .5, damping: .75 };
// The trunk swings about the hips when the feet can't do any more. Head, arms
// and trunk: share of the body mass, height of its centre over the hips as a
// share of the height of the body's centre, and its inertia about it as a share
// of its mass times that height squared.
const TRUNK = { mass: .678, height: .36, spread: .55, rate: 2 * Math.PI * .75, damping: .7, most: .5, pull: 2.2 };
// Newtons per metre in a straight arm, newton seconds per metre, and the most
// that a hand holds on to.
const ROPE = { stiffness: 5000, damping: 300 }, GRIP = 300;
// Knees and ankles under a shaking floor.
const KNEES = { rate: 2 * Math.PI * 2.2, damping: .45 };
// The pressure under a shoe stays this far inside its edge, and people lean into
// a push by so much at most.
// Who has a hold leans less. Who has none leans further into a push that lasts,
// by the share FULL of what it takes, in about SETTLE seconds, and stops at once
// when it ends.
const EDGE = .035, LEAN = .07, HELD = .4, FULL = .7, SETTLE = 1.5;
// The most of a push that the hands take together.
const MOST = .7;
// A step comes when the body would come to rest `late` metres beyond the shoes,
// or without a hold as soon as the trunk is `bent`. Seconds from the decision to
// lift-off, and in the air, with so much more for each metre.
const STEP = { ready: .28, air: .2, long: .08, rest: 1.6, late: .02, bent: .15, most: .6, wide: .36 };
// Hardly anyone without a hold stands through a push beyond this, in m/s².
const WILD = 2.7;
// Seconds by which a step can come later, and metres by which it can go further.
const CHANGES = [[-.06, 0], [-.12, 0], [.06, 0], [0, .12], [-.08, .12]];

// An arm that is nearly straight pulls like a rope, and one that is folded up
// pushes back. False when the hand would be torn off.
function taut({ x, z, reach, near, slack }, moved, speed, force) {
  const dx = x - moved[0], dz = z - moved[1], far = Math.hypot(dx, dz) || 1e-6, off = far > reach ? far - reach : Math.min(0, far - near);
  // Positive when the hold gets nearer.
  const closing = (speed[0] * dx + speed[1] * dz) / far, pull = GRIP * Math.tanh((ROPE.stiffness * off - ROPE.damping * closing * Math.min(1, Math.abs(off) / .01)) / GRIP);
  force[0] += pull * dx / far;
  force[1] += pull * dz / far;
  return off < slack;
}

// Corners of the ground that a set of shoes covers, counterclockwise.
function hull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = list => {
    const out = [];
    for (const c of list) {
      while (out.length > 1 && (out.at(-1)[0] - out.at(-2)[0]) * (c[1] - out.at(-2)[1]) <= (out.at(-1)[1] - out.at(-2)[1]) * (c[0] - out.at(-2)[0])) out.pop();
      out.push(c);
    }
    return out.slice(0, -1);
  };
  return [...half(p), ...half(p.reverse())];
}

const corners = ({ x, z, yaw }, { heel, toe, half }) => [[-half, heel], [half, heel], [half, toe], [-half, toe]].map(([a, b]) =>
  [x + a * Math.cos(yaw) - b * Math.sin(yaw), z + a * Math.sin(yaw) + b * Math.cos(yaw)]);

// How far a point lies outside a hull (negative inside), and the nearest place
// on or in it.
function against(outline, x, z) {
  let gap = -Infinity, best = Infinity, near = [x, z];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
    gap = Math.max(gap, ((x - a[0]) * dz - (z - a[1]) * dx) / l);
    const u = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (l * l)), q = [a[0] + u * dx, a[1] + u * dz], d = Math.hypot(x - q[0], z - q[1]);
    if (d < best) { best = d; near = q; }
  });
  return gap <= 0 ? { gap, x, z } : { gap: best, x: near[0], z: near[1] };
}

// `motion(t)` gives the acceleration of the floor { x, y, z } in m/s². `feet` is
// { left, right } as { x, z, yaw } under the ankles. `holds` are what the hands
// have, each { height, above, share, stiffness, damping, most, arm }: its height
// over the floor and over the body's centre, the share of a push that it takes,
// the stiffness and the greatest force as { x, z }, and { height, x, z, reach, near,
// slack } of the shoulder: the way from there to the hold, how far off it can be
// along the floor at most and at least, and how much further tears the hand off. Feet go ahead as far as `room`. The
// result can be read at any time in any order.
export function planBalance(options) {
  const { motion, duration, holds } = options, times = Array.from({ length: Math.ceil(duration * 10) }, (_, i) => motion(i / 10));
  const attempt = changes => { try { return { plan: balance(options, changes) }; } catch (error) { if (!error.fall) throw error; return { error, changes, ...error.fall }; } };
  let best = attempt([]);
  // Who would fall changes one of the last steps, up to a push that throws most
  // people, and goes on from the change that helps longest.
  const wild = holds?.length || times.some(({ x = 0, z = 0 }) => Math.hypot(x, z) > WILD);
  for (let round = 0; !best.plan && !wild && round < 3; round++) {
    const { changes, steps } = best;
    for (let k = steps - 1; k >= Math.max(0, steps - 5); k--) for (const change of CHANGES) {
      const next = attempt(Object.assign(changes.slice(0, k), { [k]: change }));
      if (next.plan) return next.plan;
      if (next.t > best.t) best = next;
    }
  }
  if (best.error) throw best.error;
  return best.plan;
}

function balance({ motion, duration, feet, shoe, height, mass, holds = [], steps: stepping = true, room = Infinity }, changes) {
  const n = Math.ceil(duration * HZ) + 1, dt = 1 / (HZ * SUB), w2 = gravity / height, names = ['x', 'z', 'turnX', 'turnZ', 'dip', 'px', 'pz', 'gap'];
  const lists = Object.fromEntries(names.map(k => [k, []])), pulls = holds.map(() => [[], []]), steps = [], lag = Math.round(DELAY / dt), past = [];
  // Two hands share the work.
  const total = holds.reduce((sum, h) => sum + h.share, 0), taken = Math.min(MOST, total), part = holds.map(h => h.share * taken / total);
  const inertia = TRUNK.mass * TRUNK.height ** 2 * height * TRUNK.spread;
  const inside = { heel: shoe.heel + EDGE, toe: shoe.toe - EDGE, half: shoe.half - EDGE / 2 }, middle = f => [(f.left.x + f.right.x) / 2, (f.left.z + f.right.z) / 2 + (shoe.heel + shoe.toe) / 2];
  let now = { left: { ...feet.left }, right: { ...feet.right } }, stand = hull([...corners(now.left, inside), ...corners(now.right, inside)]), home = middle(now), move = null, calm = Infinity, made = 0;
  const c = [...home], v = [0, 0], turn = [0, 0], spin = [0, 0], felt = [0, 0], settled = [0, 0], dip = [0, 0], start = [...home];
  // How far the feet have gone from their first places, in the middle of both.
  // The body leans from there.
  const gone = t => { const [l, r] = ['left', 'right'].map(side => footAt(steps, side, feet[side], t)); return ['x', 'z'].map(key => (l[key] + r[key] - feet.left[key] - feet.right[key]) / 2); };
  for (let i = 0; i < n * SUB; i++) {
    const t = i * dt, floor = motion(t), a = [floor.x ?? 0, floor.z ?? 0];
    past.push(a);
    const known = past[Math.max(0, i - lag)], wish = [0, 0], lean = [0, 0];
    for (const k of [0, 1]) {
      felt[k] += (known[k] - felt[k]) * dt / FELT;
      // Lean into what the hands leave to do, and pull towards that place.
      lean[k] = clamp((holds.length ? HELD * (1 - taken) : 1) * felt[k] / w2, -LEAN, LEAN);
      const more = FULL * felt[k] / w2 - lean[k] - settled[k];
      if (!holds.length) lean[k] += settled[k] += more * dt / (more * settled[k] < 0 ? FELT : SETTLE);
    }
    const base = holds.length ? gone(t) : null;
    let holding = true;
    const forces = holds.map((h, j) => {
      const force = ['x', 'z'].map((key, k) => soft(part[j] * felt[k] * mass * height / h.height - h.stiffness[key] * (base[k] + (c[k] - start[k] - lean[k] - base[k]) * h.height / height + turn[k] * h.above) - h.damping * v[k], h.most[key]));
      const shoulder = (from, turned, foot = [0, 0]) => [0, 1].map(k => foot[k] + (from[k] - foot[k]) * h.arm.height / height + turned[k] * (h.arm.height - height));
      if (!taut(h.arm, shoulder([c[0] - start[0], c[1] - start[1]], turn, base), shoulder(v, spin), force)) holding = false;
      return force;
    });
    // What the hands do to the body's centre.
    const pushed = [0, 1].map(k => forces.reduce((sum, f, j) => sum + f[k] * holds[j].height, 0) / (mass * height));
    for (const k of [0, 1]) wish[k] = -(ANKLE.rate ** 2) * (c[k] - home[k] - lean[k]) - 2 * ANKLE.damping * ANKLE.rate * v[k] + felt[k] - pushed[k];
    // The ankles do what the shoes allow, the hips a part of the rest.
    const p = against(stand, ...[0, 1].map(k => c[k] - wish[k] / w2));
    [0, 1].forEach(k => {
      const under = [p.x, p.z][k], ankles = w2 * (c[k] - under), short = wish[k] - ankles;
      const swing = soft(short, TRUNK.pull) * (1 - smooth(Math.abs(turn[k]) / TRUNK.most) * (short * -turn[k] > 0 ? 1 : 0));
      const back = TRUNK.rate ** 2 * turn[k] + 2 * TRUNK.damping * TRUNK.rate * spin[k];
      // Turning the trunk one way takes the body the other way.
      const hips = swing + back * inertia;
      spin[k] -= dt * hips / inertia;
      turn[k] += dt * spin[k];
      v[k] += dt * (ankles - a[k] + hips + pushed[k]);
      c[k] += dt * v[k];
    });
    dip[1] += dt * (-(KNEES.rate ** 2) * dip[0] - 2 * KNEES.damping * KNEES.rate * dip[1] - (floor.y ?? 0));
    dip[0] += dt * dip[1];

    // Where the body would come to rest: beyond the shoes it takes a step.
    const rate = Math.sqrt(w2), aim = [0, 1].map(k => c[k] + v[k] / rate - (a[k] - pushed[k]) / w2), out = against(stand, ...aim);
    if (move) {
      if (t >= move.land) {
        now = { ...now, [move.side]: move.to };
        stand = hull([...corners(now.left, inside), ...corners(now.right, inside)]);
        home = middle(now); move = null; calm = t;
      }
      // A new push puts off the way back.
      else if (move.back && t < move.lift && out.gap > -.03) { steps.pop(); move = null; home = middle(now); calm = t; }
      // Who has caught the balance meanwhile stays put.
      else if (t >= move.lift && !move.to && out.gap < -STEP.late) { steps.pop(); move = null; }
      else if (t >= move.lift && !move.to) {
        // The foot goes where the body will be caught when it lands.
        const other = now[move.side === 'left' ? 'right' : 'left'];
        stand = hull(corners(other, inside));
        // A longer step takes longer, and the body falls on meanwhile.
        const from = against(stand, ...aim);
        for (let pass = 0, air = STEP.air; pass < 3; pass++) {
          const grow = Math.exp(rate * air) + move.further / (from.gap || 1);
          move.to = place(move, other, from.x + (aim[0] - from.x) * grow, from.z + (aim[1] - from.z) * grow, shoe, room);
          air = STEP.air + STEP.long * Math.hypot(move.to.x - move.from.x, move.to.z - move.from.z);
          move.land = move.lift + air;
        }
      } else if (move.back && t >= move.lift) stand = hull(corners(now[move.side === 'left' ? 'right' : 'left'], inside));
    } else if (stepping && t < duration - STEP.ready - STEP.air) {
      const away = !['left', 'right'].every(s => Math.hypot(now[s].x - feet[s].x, now[s].z - feet[s].z) < .02);
      if (out.gap > (!holds.length && Math.hypot(...turn) > STEP.bent ? 0 : STEP.late)) {
        const [later, further] = changes[made++] ?? [0, 0], lift = t + STEP.ready + later;
        move = { side: catcher(now, aim, out), lift, land: lift + STEP.air, further };
      }
      else if (away && t - calm > STEP.rest && out.gap < -.03 && Math.hypot(...v) < .05 && Math.hypot(...felt) < .5) {
        move = giveBack(now, feet, t);
        const other = now[move.side === 'left' ? 'right' : 'left'];
        home = [other.x, other.z + (shoe.heel + shoe.toe) / 2];
      }
      if (move) { move.from = now[move.side]; steps.push(move); }
    }
    if (!holding || against(stand, ...c).gap > .45 || Math.hypot(...v) > 2.2) throw Object.assign(RangeError(`This ${!holds.length ? 'throws a person over without a hold' : holding ? 'throws a person over even with a hold' : 'tears the hand off its hold'}, after ${t.toFixed(1)} s: ask less of the floor${holds.length ? '' : ', or give a `hold`'}`), { fall: { t, steps: made } });
    if (i % SUB === 0) [c[0], c[1], turn[0], turn[1], dip[0], p.x, p.z, out.gap].forEach((value, k) => lists[names[k]].push(value)), forces.forEach((f, j) => f.forEach((value, k) => pulls[j][k].push(value)));
  }
  const read = Object.fromEntries(names.map(k => [k, table(lists[k], 1 / HZ)])), pull = pulls.map(list => list.map(l => table(l, 1 / HZ)));
  return { duration, height, mass, start, steps, read,
    feet: t => Object.fromEntries(['left', 'right'].map(side => [side, footAt(steps, side, feet[side], t)])),
    sample: t => { const u = clamp(t, 0, duration), x = read.x(u) - start[0], z = read.z(u) - start[1], turn = { x: read.turnX(u), z: read.turnZ(u) }, [dx, dz] = gone(u); return { x, z, base: { x: dx, z: dz }, turn, lean: { x: (x - dx) / height + turn.x, z: (z - dz) / height + turn.z }, dip: read.dip(u), pressure: { x: read.px(u), z: read.pz(u) }, forces: pull.map(([x, z]) => ({ x: x(u), z: z(u) })), margin: -read.gap(u) }; } };
}

// The foot that is further from where the body falls goes past the other one.
// Sideways the near foot goes out, and if they are apart already the far one
// follows first.
function catcher({ left, right }, aim, out) {
  const dx = aim[0] - out.x, dz = aim[1] - out.z;
  if (Math.abs(dx) > Math.abs(dz)) return dx > 0 === Math.abs(left.x - right.x) < STEP.wide ? 'left' : 'right';
  return dz > 0 === left.z < right.z ? 'left' : 'right';
}

function place({ side, from }, other, x, z, shoe, room) {
  const k = side === 'left' ? 1 : -1, on = z - (shoe.heel + shoe.toe) / 2 - from.z, far = Math.hypot(x - from.x, on), short = Math.min(1, STEP.most / far);
  // Shoes keep clear of each other.
  return { x: k * Math.max(k * (from.x + (x - from.x) * short), k * other.x + 2 * shoe.half + .05), z: Math.min(room, from.z + on * short), yaw: from.yaw };
}

// When it is quiet again the feet go back, one at a time.
function giveBack(now, feet, t) {
  const side = ['left', 'right'].sort((a, b) => Math.hypot(now[b].x - feet[b].x, now[b].z - feet[b].z) - Math.hypot(now[a].x - feet[a].x, now[a].z - feet[a].z))[0];
  return { side, to: { ...feet[side] }, lift: t + .45, land: t + .45 + 1.4 * STEP.air, back: true };
}

function footAt(steps, side, first, t) {
  let at = { ...first, up: 0, planted: true, swing: 0 };
  for (const s of steps) {
    if (s.side !== side || !s.to || t <= s.lift) continue;
    if (t >= s.land) { at = { ...s.to, up: 0, planted: true, swing: 0 }; continue; }
    const u = (t - s.lift) / (s.land - s.lift), w = u * u * u * (10 + u * (6 * u - 15)), mix = key => s.from[key] + (s.to[key] - s.from[key]) * w;
    at = { x: mix('x'), z: mix('z'), yaw: mix('yaw'), up: (.03 + .06 * Math.hypot(s.to.x - s.from.x, s.to.z - s.from.z)) * Math.sin(Math.PI * u) ** 2, planted: false, swing: u };
  }
  return at;
}
