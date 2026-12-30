// A person at the wheel of a car: turns of any size with hands that pass each
// other or feed the rim, pedals, gears, buttons and looks. Everything is a
// function of time. Metres, seconds; radians, but degrees in options and pose
// entries. Method and sources: docs/vehicles.md.
import { Quaternion, Vector3 } from 'three';
import { adultsOnly } from '../shared/grown.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { hand, gearAt, onRim } from '../shared/vehicle.mjs';
import { at, clamp, degree, dressUp, feetFor, mix, placeFeet, seated, sides, sign, sitIn, smooth, takeAlong, vec } from './car-seat.mjs';
import { elbowAt, fitHands, gripKnob, pointing } from './car-hands.mjs';
import { handTurn } from './control-grip.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { patch, patchPoint, poseSkin } from '../shared/hand-contact.mjs';

export { evaluateCarEntry, planCarEntry } from './car-entry.mjs';
export { checkSeatbelt, fitSeatbelt } from './seatbelt.mjs';

const ramp = (t, a, b) => b > a ? smooth((t - a) / (b - a)) : Number(t >= b);
// Hours of the rim for each way to turn, clockwise from the top for a turn to the
// right. The outer hand pushes up and the inner one pulls down. `every` is how far
// the wheel goes until a hand has the same place again.
const OVER = { push: [-90, 46], pull: [-40, 104], first: 26, every: 240, cross: 132 };
const FEED = { push: [-150, -20], pull: [20, 150], every: 260, lead: .5 };
// How far round two hands that keep their places can go: past the top, past the foot.
const KEEP = { up: 88, down: 90 };
const HOME = 90;
// The rim at most, in degrees per second, and the shortest time to take a new hold.
const QUICK = 230, TAKE = .32;

// Seats the driver and fits both hands to the rim and the gear lever. `seat` sets
// any of slide, lift, back, reach and rise by hand. Only adults drive.
export function fitCarDriver(human, car = {}, { seat = {} } = {}) {
  expectOptions(seat, ['slide', 'lift', 'back', 'reach', 'rise'], 'setting of the seat');
  adultsOnly(human, 'Driving a car');
  const driver = fitHands(sitIn(human, car, seat)), inner = driver.k > 0 ? 'right' : 'left';
  driver.inner = inner;
  driver.knob = gripKnob(driver.hands[inner], driver.car.gear.radius);
  human.setPose(seated(driver));
  const head = at(human.bones.head);
  driver.eye = head.clone().add(new Vector3(0, .09, .09).multiplyScalar(driver.scale));
  driver.shoulders = Object.fromEntries(sides.map(s => [s, at(human.bones['upperarm_' + s[0]])]));
  driver.cross = crossingOf(driver);
  human.setPose(seated(driver));
  return driver;
}

// How far the trunk leans in where the arms cross: until both hands get there.
function crossingOf(driver) {
  const { human } = driver, { push: [, low], pull: [high] } = OVER;
  for (let lean = CROSS.lean; ; lean += 1.5) {
    let miss = 0;
    for (const d of [1, -1]) {
      human.setPose(seated(driver, { lean }));
      for (const [side, hour, { tip, swing }] of [[d > 0 ? 'left' : 'right', d * low, CROSS.under], [d > 0 ? 'right' : 'left', d * high, CROSS.over]]) {
        const goal = driver.hands[side].at(hour * degree, { tip });
        miss = Math.max(miss, solveHandChain(human.skeleton, side, { ...goal, elbowPole: elbowAt(at(human.bones['upperarm_' + side[0]]), goal.position, swing, sign(side)), elbowFixed: true }, { spine: false }).positionError);
      }
    }
    if (miss < .001 || lean >= CROSS.most) return lean;
  }
}

// The steering wheel over time: from one angle to the next, clockwise positive.
function wheelOf(turns) {
  const list = [];
  let angle = 0, free = 0;
  for (const { time, angle: to, seconds, technique } of [...turns].sort((a, b) => a.time - b.time)) {
    const far = Math.abs(to - angle), take = seconds ?? Math.max(.5, 1.5 * far / (technique === 'pull_push' ? .72 * QUICK : QUICK) + .15);
    if (time < free - 1e-9) throw RangeError(`The turn at ${time} s begins before the last one has ended, at ${free.toFixed(2)} s`);
    if (1.5 * far / take > 1.35 * QUICK) throw RangeError(`Nobody turns a wheel by ${Math.round(far)}° in ${take} s`);
    list.push({ from: time, to: time + take, a: angle, b: to, technique });
    angle = to; free = time + take;
  }
  const steer = t => list.reduce((now, s) => t <= s.from ? now : s.a + (s.b - s.a) * smooth((t - s.from) / (s.to - s.from)), 0);
  return { list, steer };
}
// When a turn has gone round by so many degrees.
function timeAt({ from, to, a, b }, part) {
  let low = 0, high = 1;
  const share = clamp(part / Math.abs(b - a), 0, 1);
  for (let i = 0; i < 30; i++) { const m = (low + high) / 2; if (smooth(m) < share) low = m; else high = m; }
  return from + (to - from) * high;
}

// What each hand holds, and when. A hold on the rim is an angle of the rim itself,
// so it goes round with it. `way` is how the hand gets there: it slides along the
// rim, or lifts off over or under the other arm.
function holdsOf({ list }, technique, duration) {
  const holds = { left: [{ from: -1, rim: -HOME }], right: [{ from: -1, rim: HOME }] }, last = side => holds[side].at(-1), hour = (side, angle) => last(side).rim + angle;
  const take = (side, off, on, rim, way) => { last(side).to = off; holds[side].push({ from: on, rim, way }); };
  // One hand after the other goes back to its own side while the wheel stands.
  const home = (t, angle, way, limit) => {
    const order = sides.map(side => ({ side, off: Math.abs(hour(side, angle) + sign(side) * HOME) })).sort((a, b) => b.off - a.off);
    for (const { side, off } of order) if (off > 12) {
      const on = t + Math.max(TAKE, .25 + off / 420);
      if (on > limit) break;
      take(side, t, on, -sign(side) * HOME - angle, way);
      t = on + .06;
    }
    return t;
  };
  list.forEach((turn, i) => {
    const { from, a, b } = turn, far = Math.abs(b - a), d = Math.sign(b - a), next = list[i + 1]?.from ?? Infinity;
    if (!far) return;
    // Clockwise turns are pushed by the left hand. The other way is the mirror image.
    const push = d > 0 ? 'left' : 'right', pull = d > 0 ? 'right' : 'left', now = side => d * hour(side, a);
    const kept = sides.every(side => { const end = -sign(side) * hour(side, b); return end > HOME - KEEP.up && end < HOME + KEEP.down; });
    const way = turn.technique ?? (kept ? 'fixed' : technique);
    if (way === 'fixed') {
      if (!kept) throw RangeError(`Hands that keep their places cannot turn the wheel to ${b}°. Take 'hand_over_hand' or 'pull_push'`);
      return;
    }
    // A hold at `hour` for a hand that takes it when the wheel has gone round by `part`.
    const grab = (side, off, part, hour, manner) => take(side, timeAt(turn, off), timeAt(turn, part), d * hour - (a + d * part), manner);
    if (way === 'hand_over_hand') {
      const { push: [low, high], pull: [top, down], first, every, cross } = OVER;
      // First how far each hand can go on from where it is.
      let pushed = Math.max(0, high - now(push)), pulled = Math.max(8, HOME + first - now(pull));
      for (let k = 0; ; k++) {
        const on = Math.max(k * every + cross, pulled + 45);
        if (pulled > far - 18) break;
        if (on > far - 10) { const t = timeAt(turn, pulled); take(pull, t, Math.max(turn.to, t + TAKE), d * HOME - b, 'over'); pulled = far; break; }
        grab(pull, pulled, on, top, 'over');
        pulled = on + down - top;
        const off = Math.max(pushed, on + 3), again = Math.max((k + 1) * every, off + 75);
        if (off > far - 18) { pushed = far; continue; }
        if (again > far - 10) { const t = timeAt(turn, off); take(push, t, Math.max(turn.to, t + TAKE), -d * HOME - b, 'under'); pushed = far; continue; }
        grab(push, off, again, low, 'under');
        pushed = again + high - low;
      }
      home(turn.to + .05, b, 'over', next - .02);
    } else if (way === 'pull_push') {
      const { push: [low, high], pull: [top, down], every, lead } = FEED, half = every / 2;
      if (from - lead < (list[i - 1]?.to ?? 0) - 1e-9 && Math.abs(now(pull) - top) > 5) throw RangeError(`Feeding the wheel needs ${lead} s before the turn at ${from} s, to take the rim at the top`);
      if (Math.abs(now(pull) - top) > 5) take(pull, from - lead, from - .04, d * top - a, 'slide');
      for (let p = 0, k = 0; p < far; p += half, k++) {
        // The hand that does not hold slides along at the same height and is there first.
        const free = k % 2 ? pull : push, spot = k % 2 ? top : low, on = p + half - 6;
        if (far - p < 24) break;
        if (on >= far - 8) { const t = timeAt(turn, p + 4); take(free, t, turn.to, (free === pull ? d : -d) * HOME - b, 'slide'); break; }
        grab(free, p + 4, on, spot - 6, 'slide');
        if (far - p - half < 24) break;
      }
      home(turn.to + .05, b, 'slide', next - .02);
    } else throw RangeError(`Unknown technique ${way}. Expected fixed, hand_over_hand or pull_push`);
  });
  return holds;
}

const PLACES = ['left_mirror', 'right_mirror', 'inside_mirror', 'left_shoulder', 'right_shoulder', 'gear', 'screen', 'dials'];
// Yaw to the left and pitch down in degrees, from the eyes at rest.
function toward(driver, place) {
  const { car, eye, k } = driver;
  if (place === 'left_shoulder' || place === 'right_shoulder') return { yaw: place[0] === 'l' ? 118 : -118, pitch: 6 };
  const { left, right, inside } = car.mirrors, flip = p => vec(p).multiply(new Vector3(k, 1, 1));
  const point = { left_mirror: k > 0 ? left : right, right_mirror: k > 0 ? right : left, inside_mirror: inside, gear: car.gear.at, screen: car.screen.at, dials: [0, car.wheel.at[1] + .06, .62] }[place];
  const d = (point ? flip(point) : vec(place)).sub(eye);
  return { yaw: Math.atan2(d.x, d.z) / degree, pitch: -Math.atan2(d.y, Math.hypot(d.x, d.z)) / degree };
}

// Plans what the driver does. `turns` are { time, angle, seconds, technique } with
// the angle of the wheel in degrees, clockwise positive. `gears` are { time, gear },
// `reaches` { time, seconds, to }, `looks` { time, seconds, at } and `pedals`
// { time, seconds, gas, brake, clutch } with shares of their travel.
export function planDriving(driver, options = {}) {
  expectOptions(options, ['duration', 'technique', 'turns', 'gears', 'reaches', 'looks', 'pedals', 'gear', 'cruise'], 'option for a drive');
  const { duration = 6, technique = 'hand_over_hand', turns = [], gears = [], reaches = [], looks = [], pedals = [], gear = 3, cruise = .3 } = options, { inner, car } = driver;
  expectNumbers({ duration, gear, cruise }, 'the drive');
  if (!(duration > 0)) throw RangeError('Expected a duration in seconds');
  for (const turn of turns) { expectOptions(turn, ['time', 'angle', 'seconds', 'technique'], 'part of a turn'); if (Math.abs(turn.angle) > car.wheel.turn) throw RangeError(`This wheel stops at ${car.wheel.turn}°`); }
  const wheel = wheelOf(turns), holds = holdsOf(wheel, technique, duration), shifts = [];
  // The hand on the side of the console leaves the rim for a gear or a button.
  const leave = (off, on, till, back, spot) => {
    const list = holds[inner], held = list.at(-1), from = list.findLast(h => h.from <= off) ?? held;
    if (off < 0 || wheel.list.some(s => s.from < back && s.to > off) || (from.to ?? Infinity) < back) throw RangeError(`The ${inner} hand is busy with the wheel at ${off.toFixed(2)} s, or not yet back from the last thing`);
    const i = list.indexOf(from), rest = { from: back, rim: from.rim, way: 'free', to: from.to };
    from.to = off;
    list.splice(i + 1, 0, { from: on, to: till, spot, way: 'free' }, rest);
  };
  let now = gear;
  const jobs = [...gears.map(g => ({ ...g, kind: 'gear' })), ...reaches.map(r => ({ ...r, kind: 'reach' }))].sort((a, b) => a.time - b.time);
  for (const { kind, time, gear: to, seconds = .5, to: button = 'screen' } of jobs) {
    if (kind === 'gear') {
      if (!Number.isInteger(to) || to < -1 || to > 6) throw RangeError('Expected a gear from -1 to 6');
      shifts.push({ time, from: now, gear: to, seconds: .42 });
      leave(time - .72, time - .14, time + .56, time + 1.1, 'gear');
      now = to;
    } else leave(time - .7, time, time + seconds, time + seconds + .65, { button: vec(button === 'screen' ? car.screen.at : button).multiply(new Vector3(button === 'screen' ? hand(car) : 1, 1, 1)) });
  }
  const plan = { driver, duration, wheel, holds, shifts, looks: looks.map(l => ({ seconds: .7, ...l, ...toward(driver, l.at) })).sort((a, b) => a.time - b.time), pedals: [...pedals].sort((a, b) => a.time - b.time), gear, cruise };
  for (const l of looks) if (typeof l.at === 'string' && !PLACES.includes(l.at)) throw RangeError(`Unknown place to look at ${l.at}. Expected ${PLACES.join(', ')} or a point`);
  // How far the trunk bends for the things that an arm alone does not reach.
  for (const hold of holds[inner]) if (hold.spot) hold.bend = bendFor(driver, hold.spot === 'gear' ? vec(gearAt(car, 1)).add(new Vector3(0, .02, -.05)) : hold.spot.button.clone().add(new Vector3(0, -.02, -.16 * driver.scale)));
  return plan;
}

// The least that the trunk leans and turns until a wrist gets to a point.
function bendFor({ human, shoulders, inner, arm, hip }, point) {
  for (let lean = 0; lean <= 34; lean += 1) {
    const twist = sign(inner) * -.55 * lean, q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), twist * degree).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), .8 * lean * degree));
    if (shoulders[inner].clone().sub(hip).applyQuaternion(q).add(hip).distanceTo(point) < .93 * arm) return { lean, twist };
  }
  throw Object.assign(RangeError('This driver cannot reach that from the seat'), { reason: 'reach' });
}

// --- One moment --------------------------------------------------------------
// The knob goes along its slot, across and along the next one.
function knobAt({ driver: { car }, shifts, gear }, t) {
  const point = vec(gearAt(car, gear)), y = car.gear.at[1], middle = car.gear.at[2];
  for (const { time, from, gear: to, seconds } of shifts) {
    if (t <= time) break;
    const u = clamp((t - time) / seconds, 0, 1), a = vec(gearAt(car, from)), b = vec(gearAt(car, to)), same = Math.abs(a.x - b.x) < 1e-6;
    point.set(mix(a.x, b.x, ramp(u, .32, .68)), y, same ? mix(a.z, b.z, smooth(u)) : u < .5 ? mix(a.z, middle, ramp(u, 0, .42)) : mix(middle, b.z, ramp(u, .58, 1)));
  }
  return point;
}

// Where the eyes, the head and the trunk have turned to. The eyes jump, the head
// comes after them and the trunk last.
function lookAt({ looks, wheel, driver }, t) {
  const out = { eyes: { yaw: 0, pitch: 3 }, head: { yaw: 0, pitch: 0 }, trunk: 0 }, ahead = -clamp(.1 * wheel.steer(t + .45), -24, 24);
  Object.assign(out, { eyes: { yaw: ahead, pitch: 3 }, head: { yaw: .75 * ahead, pitch: 0 } });
  for (const { time, seconds, yaw, pitch } of looks) {
    const far = Math.abs(yaw), slow = .22 + far / 260, share = (begin, take) => ramp(t, time + begin, time + begin + take) * (1 - ramp(t, time + seconds + begin, time + seconds + begin + take));
    const e = share(0, far > 60 ? slow : .09), h = share(.05, slow), b = share(.02, slow + .1), turn = Math.sign(yaw) * Math.min(32, Math.max(0, far - 36) * .45), head = clamp(.8 * (yaw - turn), -66, 66);
    out.eyes = { yaw: mix(out.eyes.yaw, yaw, e), pitch: mix(out.eyes.pitch, pitch, e) };
    out.head = { yaw: mix(out.head.yaw, head, h), pitch: mix(out.head.pitch, .6 * pitch, h) };
    out.trunk = mix(out.trunk, turn, b);
  }
  return out;
}

function feetAt({ pedals, shifts, cruise, driver }, t) {
  // Off the accelerator while the clutch is in.
  let gas = cruise, brake = 0, right = 0, clutch = 0, left = 0;
  for (const { time, seconds = 1, gas: g, brake: b, clutch: c } of pedals) {
    const on = ramp(t, time, time + .3) * (1 - ramp(t, time + seconds, time + seconds + .35));
    if (g !== undefined) gas = mix(gas, g, on);
    if (b !== undefined) { const over = ramp(t, time - .28, time) * (1 - ramp(t, time + seconds + .3, time + seconds + .62)); right = Math.max(right, over); gas *= 1 - ramp(t, time - .4, time - .26) * (1 - ramp(t, time + seconds + .6, time + seconds + .9)); brake = Math.max(brake, b * on); }
    if (c !== undefined) { left = Math.max(left, ramp(t, time - .32, time) * (1 - ramp(t, time + seconds + .35, time + seconds + .7))); clutch = Math.max(clutch, c * on); }
  }
  for (const { time, seconds } of shifts) {
    left = Math.max(left, ramp(t, time - .62, time - .28) * (1 - ramp(t, time + seconds + .5, time + seconds + .9)));
    const on = ramp(t, time - .28, time - .02) * (1 - ramp(t, time + seconds + .02, time + seconds + .5));
    clutch = Math.max(clutch, on); gas *= 1 - on;
  }
  return { gas, brake, clutch, right, left };
}

// How far the elbows swing out, the upper and the lower one, where the arms cross.
// The upper hand comes from above with a high wrist, the lower one from below.
const CROSS = { lean: 5, most: 22, over: { swing: 100 * degree, tip: 5 * degree }, under: { swing: 20 * degree, tip: 30 * degree } };
// Where on the rim a hand is, in degrees, or undefined while it is away from it.
function hourOf({ holds, wheel }, side, t, angle) {
  const list = holds[side], i = Math.max(0, list.findLastIndex(h => h.from <= t)), now = list[i], next = list[i + 1];
  if (now.spot) return;
  if (!next || now.to === undefined || t <= now.to) return now.rim + angle;
  if (next.way === 'free') return;
  const w = smooth((t - now.to) / (next.from - now.to));
  if (next.way !== 'slide') return mix(now.rim, next.rim, w) + angle;
  // Along the rim at the pace of the wheel, so that both hands stay at one height.
  const a = wheel.steer(now.to), b = wheel.steer(next.from);
  return mix(now.rim + a, next.rim + b, Math.abs(b - a) > 20 ? clamp((angle - a) / (b - a), 0, 1) : w);
}
// The goal of one hand: { position, quaternion, values, swing }, all in the frame of the car.
function handAt(plan, side, t, angle, knob, shoulder, crossed = 0, cross) {
  const { driver, holds } = plan, own = driver.hands[side], list = holds[side], i = Math.max(0, list.findLastIndex(h => h.from <= t)), now = list[i], next = list[i + 1];
  const tip = hour => mix(own.tip(hour), cross?.tip ?? 0, crossed);
  const spot = (hold, more) => {
    if (hold.spot === 'gear') { const { held } = driver.knob; return { position: held.position.clone().add(knob), quaternion: held.turn, values: held.values, swing: .7 }; }
    if (hold.spot) return press(driver, own, hold.spot.button, shoulder);
    const hour = (hold.rim + angle) * degree;
    return { ...own.at(hour, { tip: tip(hour), ...more }), swing: own.swing(hour) };
  };
  if (!next || now.to === undefined || t <= now.to) return { ...spot(now), held: 1 };
  const u = clamp((t - now.to) / (next.from - now.to), 0, 1), w = smooth(u), bump = Math.sin(Math.PI * u) ** 2, open = Math.min(1, ramp(u, 0, .22), 1 - ramp(u, .74, 1));
  if (next.way === 'free') {
    const a = spot(now, { open }), b = spot(next, { open }), fingers = values => values.map((v, j) => mix(v, driver.opens[side][j], .8 * open));
    return { position: a.position.lerp(b.position, w).add(new Vector3(0, .055 * bump, -.05 * bump).multiplyScalar(driver.scale)), quaternion: a.quaternion.clone().slerp(b.quaternion, ramp(u, .08, .82)),
      values: Float64Array.from(fingers(a.values), (v, j) => mix(v, fingers(b.values)[j], ramp(u, .15, .85))), swing: mix(a.swing, b.swing, w), held: 0 };
  }
  const hour = hourOf(plan, side, t, angle) * degree;
  if (next.way === 'slide') return { ...own.at(hour, { tip: tip(hour), loose: Math.min(ramp(u, 0, .12), 1 - ramp(u, .9, 1)) }), swing: own.swing(hour), held: 0 };
  const over = next.way === 'over', { car, setting } = driver, middle = vec(onRim(car, setting, hour, 0)), radial = vec(onRim(car, setting, hour)).sub(middle), out = new Vector3(0, Math.sin(car.wheel.rake * degree), -Math.cos(car.wheel.rake * degree));
  const high = Math.sin(Math.PI * (w * .9 + .05)) ** 1.2 * ramp(u, 0, .16) * (1 - ramp(u, .84, 1)), off = out.multiplyScalar((over ? .05 : .04) * high).addScaledVector(radial, (over ? 0 : -.5) * high).add(new Vector3(0, over ? .13 * high : 0, 0));
  return { ...own.at(hour, { tip: tip(hour), open, off }), swing: own.swing(hour), held: 0 };
}

// The index finger on a button that faces the driver.
function press(driver, own, point, shoulder) {
  const values = pointing(own), from = point.clone().sub(shoulder).normalize(), turn = handTurn(own.model, new Vector3(.25 * from.x, .3 * from.y - .08, 1), new Vector3(-.35 * own.k, -1, 0));
  poseSkin(own.skin, values);
  return { position: point.clone().sub(patchPoint(own.skin, patch(own.skin, 'index.tip')).multiplyScalar(own.scale).applyQuaternion(turn)), quaternion: turn, values, swing: .5 };
}

// How far each hand is away from the rim for a gear or a button.
const away = (holds, t) => holds.reduce((most, h, i) => h.spot ? Math.max(most, ramp(t, holds[i - 1].to, h.from) * (1 - ramp(t, h.to, holds[i + 1].from)) ) : most, 0);

// Poses the driver at a moment. `vehicle` is where the car stands in the world,
// { position, quaternion }, and `life` an idle life to breathe and blink with.
// Returns the state of the car for `moveCar`, with `hands`, `feet` and `look`.
export function evaluateDriving(driver, plan, seconds, { vehicle, life, belt } = {}) {
  if (!Number.isFinite(seconds)) throw TypeError('Expected time in seconds');
  if (plan.driver !== driver) throw RangeError('This plan was made for another driver');
  adultsOnly(driver.human, 'Driving a car');
  const { human, inner } = driver, { bones, skeleton } = human, t = clamp(seconds, 0, plan.duration), angle = plan.wheel.steer(t), knob = knobAt(plan, t), look = lookAt(plan, t), pedals = feetAt(plan, t);
  driver.opens ??= Object.fromEntries(sides.map(s => [s, driver.hands[s].fits[1].open]));
  // The trunk goes along with the hands a little, and further for what lies far off.
  const reach = plan.holds[inner].find(h => h.bend && Math.abs(t - (h.from + h.to) / 2) < (h.to - h.from) / 2 + 1), gone = reach ? away(plan.holds[inner], t) : 0;
  const spots = sides.map(side => hourOf(plan, side, t, angle));
  const hours = sides.map((side, i) => { const list = plan.holds[side], rim = list.findLast(h => h.from <= t && !h.spot) ?? list[0]; return clamp(((spots[i] ?? rim.rim + angle) + sign(side) * HOME) / 90, -1, 1); }), round = (hours[0] + hours[1]) / 2;
  // Where the arms cross, the elbow of the one that pulls goes up over the other.
  const [l, r] = spots, turn = plan.wheel.list.findLast(s => s.from <= t), pulls = turn && turn.b < turn.a ? 'left' : 'right', crossed = turn && l !== undefined && r !== undefined ? smooth((100 - r + l) / 110) : 0;
  const entry = seated(driver, { lean: gone * (reach?.bend.lean ?? 0) + 2 * Math.abs(round) + driver.cross * crossed, twist: gone * (reach?.bend.twist ?? 0) + look.trunk - 5 * round, side: -1.5 * round,
    head: { yaw: look.head.yaw - .6 * gone * (reach?.bend.twist ?? 0), pitch: look.head.pitch + .5 * driver.cross * crossed } });
  const yaw = look.eyes.yaw * degree, down = look.eyes.pitch * degree;
  entry.gaze = { target: driver.eye.clone().add(new Vector3(Math.sin(yaw) * Math.cos(down), -Math.sin(down), Math.cos(yaw) * Math.cos(down)).multiplyScalar(8)), headWeight: 0 };
  human.setPose(life ? life.sample(t, { pose: entry, stance: false }).pose : entry);
  const feet = placeFeet(driver, pedals), hands = {}, shoulders = sides.map(side => at(bones['upperarm_' + side[0]]));
  for (const [i, side] of sides.entries()) {
    const cross = side === pulls ? CROSS.over : CROSS.under, goal = handAt(plan, side, t, angle, knob, shoulders[i], crossed, cross);
    goal.elbow = elbowAt(shoulders[i], goal.position, mix(goal.swing, cross.swing, crossed), sign(side));
    hands[side] = { ...solveHandChain(skeleton, side, { position: goal.position, quaternion: goal.quaternion, elbowPole: goal.elbow, elbowFixed: true }, { spine: false }), held: goal.held };
    driver.hands[side].model.apply(goal.values);
  }
  human.root.updateMatrixWorld(true);
  dressUp(driver);
  const worn = belt?.lay();
  const place = { position: new Vector3().copy(vehicle?.position ?? { x: 0, y: 0, z: 0 }), quaternion: vehicle?.quaternion ? new Quaternion().copy(vehicle.quaternion) : new Quaternion() };
  takeAlong(human, place);
  return { time: t, ...place, setting: driver.setting, steer: angle * degree, pedals: { gas: pedals.right > 0 ? 0 : pedals.gas, brake: pedals.brake, clutch: pedals.clutch }, gear: knob.toArray(), door: 0, buckled: !!worn, hands, feet, look, belt: worn };
}
