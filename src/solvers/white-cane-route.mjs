import { Vector3 } from 'three';
import { clamp, left, sign, smooth } from './footstep-plan.mjs';
import { planBalanceRecovery, sampleBalanceRecovery } from './recovery.mjs';

// Distances are in metres. Only a sharp change in the height field counts as
// a kerb: a comfortable slope or the texture of the paving is walked through.
// Somebody who will stop slows down `lead` seconds before the last heel lands.
const ledge = .045, searchInterval = 1 / 120, settle = .14, check = .72, lead = .35, fastest = 1.6;
// How soon somebody who meets a thing with the cane begins to stop, and how long the figure then stands.
const reaction = .1, rest = .6;
const lerp = (a, b, t) => a + (b - a) * t;

function crossing(a, b, changed) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (changed(a.clone().lerp(b, mid))) hi = mid;
    else lo = mid;
  }
  return a.clone().lerp(b, (lo + hi) / 2);
}

function shoeRoom(plan, pose, radius) {
  function box(plant, sole) {
    const { points, front, back } = sole;
    return { p: plant.position, yaw: plant.yaw, front, back,
      left: Math.max(...points.map(p => p.x)), right: Math.min(...points.map(p => p.x)) };
  }
  const other = pose.side === 'left' ? 'right' : 'left';
  const shoes = [box(pose.from, plan.soles[pose.side]), box(pose.support, plan.soles[other])];
  return p => shoes.every(({ p: centre, yaw, front, back, left, right }) => {
    const x = p.x - centre.x, z = p.z - centre.z, c = Math.cos(yaw), s = Math.sin(yaw);
    const across = x * c + z * s, along = z * c - x * s;
    return Math.hypot(across - clamp(across, right, left), along - clamp(along, back, front)) >= radius + .024;
  });
}

function findChecks(plan, at, floor, tactile, radius, hand, gathers) {
  const events = [];
  if (!plan.steps.length) return events;
  // Double support starts at contact and ends at the next toe-off.
  const windows = plan.steps.map((s, j) => ({ land: s.land, lift: plan.steps[j + 1]?.lift ?? plan.duration,
    side: s.side, from: s.to, support: s.support, walks: s.kind === 'walk' && plan.steps[j + 2] }));
  const opening = plan.steps[0];
  windows.unshift({ land: 0, lift: opening.lift, side: opening.side, from: opening.from, support: opening.support });
  const first = opening.from.position.clone().lerp(opening.support.position, .5).setY(0);
  const firstTip = at(0);
  const initial = Math.ceil(first.distanceTo(firstTip.clone().setY(0)) / .012);
  let previous = first;
  const count = Math.ceil(plan.duration / searchInterval);
  for (let i = 1 - initial; i <= count; i++) {
    const time = Math.max(0, i / count * plan.duration);
    const point = i <= 0 ? first.clone().lerp(firstTip, (i + initial) / initial) : at(time);
    const lo = floor(previous.x, previous.z), hi = floor(point.x, point.z);
    const dy = hi - lo;
    const step = Math.abs(dy) >= ledge;
    const texture = tactile && !tactile(previous.x, previous.z) && tactile(point.x, point.z);
    const a = previous;
    previous = point;
    if (!step && !texture) continue;
    const old = events.at(-1);
    if (old && (time < old.stop + .55 || point.distanceTo(old.edge) < .27)) continue;

    // The feet get as far as double support on the near side of a kerb.
    const onFarSide = p => step && Math.abs(floor(p.x, p.z) - hi) < Math.abs(floor(p.x, p.z) - lo);
    const firstFar = windows.findIndex(w => w.land >= time && (onFarSide(w.from.position) || onFarSide(w.support.position)));
    const windowsNear = windows.slice(0, firstFar < 0 ? windows.length : firstFar)
      .filter(w => !onFarSide(w.from.position) && !onFarSide(w.support.position));
    let support = windowsNear.find(w => w.lift > time) ?? windowsNear.at(-1);
    // Let the last near-side step come in before sounding a drop. The
    // traveller reaches down with the cane from a stance closer to the lip.
    if (step && dy < 0 && firstFar > 0) support = windowsNear.at(-1);
    if (!support || time > support.lift + .28) continue;
    const stop = clamp(time + .06, support.land + (step && dy < 0 ? .50 : .12) * (support.lift - support.land),
      support.lift - .22 * (support.lift - support.land));
    if (old && stop - old.stop < 2 * settle + .15) continue;

    // The foot behind comes beside the other one, unless that would take it over the edge.
    const gathered = gathers && support.walks && beside(plan, support);
    const stance = gathered && !onFarSide(gathered.support.position) ? gathered : support;

    const edge = crossing(a, point, onFarSide);
    // Estimate the face normal from the local height or texture boundary.
    const epsilon = .016;
    const field = step ? (x, z) => (floor(x, z) - lo) / dy : (x, z) => +Boolean(tactile(x, z));
    const towards = new Vector3(field(edge.x + epsilon, edge.z) - field(edge.x - epsilon, edge.z), 0,
      field(edge.x, edge.z + epsilon) - field(edge.x, edge.z - epsilon));
    if (towards.lengthSq() < .01) towards.copy(point).sub(a).setY(0);
    if (towards.lengthSq() < 1e-8) continue;
    towards.normalize();
    edge.y = lo;
    const sensed = edge.clone().addScaledVector(towards, -(step ? radius + .001 : .008));
    let near = sensed.clone();
    if (step && dy < 0 && plan.soles) {
      // As the trailing foot comes in, sound the same lip just beside
      // the shoe. Stay on that boundary when it curves or meets a ramp.
      const clear = shoeRoom(plan, stance, radius);
      const along = new Vector3(towards.z, 0, -towards.x);
      const outward = left(stance.from.yaw).multiplyScalar(sign(hand));
      const middle = stance.from.position.clone().lerp(stance.support.position, .5);
      const direction = along.dot(outward) < 0 ? -1 : 1;
      const aside = p => p.clone().sub(middle).dot(outward) > (stance === support ? .13 : .38) * plan.legLength;
      for (let i = 1; i <= 38 && !(clear(near) && aside(near)); i++) {
        const candidate = sensed.clone().addScaledVector(along, direction * i * .02);
        if (!onFarSide(candidate) && onFarSide(candidate.clone().addScaledVector(towards, 2 * radius + .025)) && clear(candidate)) {
          near = candidate;
        }
      }
    }
    near.y = floor(near.x, near.z);
    const reach = step ? .065 + .36 * Math.abs(dy) : .064;
    const far = near.clone().addScaledVector(towards, reach + (step ? radius + .001 : .008));
    far.y = floor(far.x, far.z);
    const kind = step ? dy > 0 ? 'kerb-up' : 'kerb-down' : 'tactile';
    events.push({ kind, edge, towards, sensed, near, far, stop, found: Math.min(time, stop), ...stance !== support && { land: support.land, lift: support.lift } });
  }
  return events;
}

// The stance with the trailing foot beside the other one, as at the end of the walk.
function beside(plan, { side, from }) {
  const { to, support } = plan.steps.at(-1), apart = Math.hypot(to.position.x - support.position.x, to.position.z - support.position.z);
  return { side, from, support: { ...from, position: from.position.clone().addScaledVector(left(from.yaw), -sign(side) * apart) } };
}

// Waits with both feet side by side, one after the other, as a plan of its own.
// Null where the walk has no room for that.
function gather(plan, events, skeleton) {
  const waits = [];
  let held = null;
  for (const event of events) if (event.land !== undefined) {
    const at = Math.max(0, held ? timeOf(held, event.land - lead) : event.land - lead);
    waits.push({ type: 'wait', at, seconds: check });
    try { held = planBalanceRecovery({ skeleton, route: plan, events: waits }); } catch (error) { if (error instanceof RangeError) return null; throw error; }
    const [arrival, departure] = held.events.at(-1).stands, { clock } = sampleBalanceRecovery(held, arrival);
    // Somebody who can't stop there in time would stop past the edge.
    if (!(clock > event.land && clock < event.lift)) return null;
    Object.assign(event, { arrival, departure, stop: clock, found: Math.min(event.found, clock) });
  }
  return held;
}

// When the walk of a plan with waits gets to a moment of the route.
function timeOf(held, moment) {
  let from = 0, to = held.duration;
  for (let i = 0; i < 40; i++) {
    const middle = (from + to) / 2;
    if (sampleBalanceRecovery(held, middle).clock < moment) from = middle; else to = middle;
  }
  return to;
}

// All pauses on one clock. Who has no step left to gather the feet holds still.
function pauses(plan, events, skeleton) {
  const held = events.some(event => event.land !== undefined) ? gather(plan, events, skeleton) : null;
  if (!held) return { ...clock(plan, events), gathered: !events.some(event => event.land !== undefined) };
  return { ...onto(plan, held, events), gathered: true };
}

function onto(plan, held, events) {
  const holds = events.filter(event => event.land === undefined);
  for (const event of holds) for (const key of ['stop', 'found']) event[key + 'ped'] = event[key], event[key] = timeOf(held, event[key]);
  const outer = clock(held, holds);
  for (const event of holds) for (const key of ['stop', 'found']) event[key] = event[key + 'ped'];
  for (const event of events) if (event.land !== undefined) for (const [key, time] of Object.entries({ arrival: event.arrival, departure: event.departure, hit: timeOf(held, event.found) })) event[key] = outer.wallTime(time);
  return { held, wall: outer.wallTime, duration: outer.duration, body: outer.at, at: time => sampleBalanceRecovery(held, outer.at(time)).clock, wallTime: moment => outer.wallTime(timeOf(held, moment)) };
}

// The walk ends in front of a thing that the cane has met at `clock`. Who has just lifted a foot can't always
// stop before the next, at `lift`, so the wait may begin a little before the touch.
function stopShort(plan, events, timing, skeleton, { clock: met, lift }) {
  const { held } = timing, hit = held ? timeOf(held, met) : met, waits = held?.events.map(({ type, at, seconds }) => ({ type, at, seconds })) ?? [];
  let best = null;
  const first = plan.steps[0].lift;
  const early = lift ? [.15, .25, .35].map(before => Math.min(reaction, lift - met - before)).filter(late => late > -.25) : [];
  for (const late of met > first ? [...early, reaction] : []) {
    try {
      const stopped = planBalanceRecovery({ skeleton, route: plan, events: [...waits, { type: 'wait', at: hit + late, seconds: 2 * rest, looks: false }] }), [stand] = stopped.events.at(-1).stands;
      const { clock } = sampleBalanceRecovery(stopped, stand);
      if (clock > met && (clock < lift || late === reaction)) best = { stopped, stand };
    } catch (error) { if (!(error instanceof RangeError)) throw error; }
    if (best) break;
  }
  if (best) {
    const next = onto(plan, best.stopped, events), stand = next.wall(best.stand);
    return { ...next, stand, duration: stand + rest };
  }
  // Without room for that the walker holds still in the next double support, or does not set off.
  const at = met <= first ? met : plan.steps.find(step => step.land >= met)?.land + .02 || plan.duration;
  const end = { stop: Math.min(at, plan.duration), found: met }, all = [...events, end], next = held ? onto(plan, held, all) : clock(plan, all);
  return { ...next, stand: end.arrival, duration: end.arrival + rest };
}

function clock(plan, events) {
  let added = 0;
  for (const event of events) {
    const before = Math.min(settle, event.stop), after = Math.min(settle, plan.duration - event.stop);
    const begin = event.stop - before, length = 2 * before;
    Object.assign(event, { begin, before, after, slow: begin + added, arrival: begin + added + length,
      departure: begin + added + length + check, done: begin + added + length + check + 2 * after });
    event.hit = event.found < begin ? event.found + added
      : event.arrival - 2 * Math.sqrt((event.stop - event.found) * before);
    added += before + check + after;
  }
  return { duration: plan.duration + added, at(time) {
    let extra = 0;
    for (const e of events) {
      if (time < e.slow) break;
      if (time < e.arrival) return e.stop - (e.arrival - time) ** 2 / (4 * e.before);
      if (time <= e.departure) return e.stop;
      if (time < e.done) return e.stop + (time - e.departure) ** 2 / (4 * e.after);
      extra += e.before + check + e.after;
    }
    return time - extra;
  }, wallTime(time) {
    let extra = 0;
    for (const e of events) {
      if (time < e.begin) break;
      if (time <= e.stop) return e.arrival - 2 * Math.sqrt((e.stop - time) * e.before);
      if (time < e.stop + e.after) return e.departure + 2 * Math.sqrt((time - e.stop) * e.after);
      extra += e.before + check + e.after;
    }
    return time + extra;
  } };
}

function probe(e, progress, floor) {
  const u = smooth((progress - .19) / .62), point = e.near.clone().lerp(e.far, u);
  if (e.kind === 'kerb-up') {
    // Lift beside the face, then reach onto the top before settling.
    const rise = smooth(progress / .19);
    point.y = lerp(e.near.y, e.far.y + .012, rise) - .012 * smooth((progress - .78) / .16);
  } else if (e.kind === 'kerb-down') {
    // Reach over the lip and lower the tip to feel the height of the step.
    point.y = lerp(e.near.y, e.far.y, smooth((progress - .44) / .49));
  } else {
    point.addScaledVector(new Vector3(e.towards.z, 0, -e.towards.x), .041 * Math.sin(Math.PI * u) ** 2);
    point.y = floor(point.x, point.z);
  }
  return point;
}

export function planCaneRoute(plan, nominal, floor, tactile, radius, detect, hand, skeleton, halt, before) {
  const find = gathers => detect ? findChecks(plan, t => nominal(t).point, floor, tactile, radius, hand, gathers).filter(event => !(event.stop >= halt?.clock)) : [];
  // The pauses of the same walk without the `halt` stay as they are, if all come before it.
  const same = halt && before?.events.every(event => event.stop < halt.clock);
  let events = same ? before.events : find(true), timing = same ? before : pauses(plan, events, skeleton);
  if (!same && !timing.gathered) timing = pauses(plan, events = find(false), skeleton);
  if (halt) timing = stopShort(plan, events, timing, skeleton, halt);
  for (const [i, event] of events.entries()) {
    // When leaving a kerb, blend back to the walking arc on the far side.
    // The usual arc can be back on the near side at the end of the pause.
    const next = events[i + 1];
    const end = next ? Math.min(timing.duration, next.hit - .11) : timing.duration;
    // Who sets off with the feet side by side sends the cane ahead of the first step.
    const recovery = event.land !== undefined ? .54 : event.kind === 'kerb-down' ? .93 : event.kind === 'tactile' ? .51 : .42;
    event.release = Math.min(end, event.departure + recovery);
    if (event.kind === 'tactile') continue;
    const latest = Math.min(end, event.departure + 1.15);
    while (event.release < latest) {
      if (nominal(timing.at(event.release)).point.sub(event.edge).dot(event.towards) > radius + .006) break;
      event.release = Math.min(latest, event.release + .025);
    }
  }
  // Out of a standing start the tip has a long way to catch up with, at `fastest` metres a second.
  for (const event of events) if (event.land !== undefined) {
    const latest = event.release + .5, fast = () => {
      let most = 0;
      for (let t = event.departure, last = tip(t).point; t < event.release;) { const now = tip(t += .05).point.clone(); most = Math.max(most, now.distanceTo(last) / .05); last = now; }
      return most;
    };
    while (event.release < latest && fast() > fastest) event.release += .03;
  }
  function tip(time, raw = nominal(timing.at(time))) {
    const point = raw.point;
    const e = events.find(e => time >= e.hit - .10 && time <= e.release);
    if (!e) return raw;
    if (time < e.arrival) {
      point.lerp(e.sensed, smooth((time - e.hit + .10) / .10));
      if (time > e.hit) point.lerp(e.near, smooth((time - e.hit) / (e.arrival - e.hit)));
      // The sweep that finds a kerb ends in front of it.
      const past = e.kind === 'tactile' ? 0 : point.clone().sub(e.sensed).dot(e.towards);
      if (past > 0) point.addScaledVector(e.towards, -past);
      point.y = floor(point.x, point.z);
    } else if (time <= e.departure) {
      return { ...raw, point: probe(e, (time - e.arrival) / check, floor), event: e, checking: true };
    } else {
      const along = point.clone().sub(e.edge).dot(e.towards);
      const resume = smooth((time - e.departure) / (e.release - e.departure));
      if (e.kind !== 'tactile' && along < radius + .006)
        point.addScaledVector(e.towards, radius + .006 - along);
      if (e.land === undefined) point.lerp(e.far, 1 - resume);
      else {
        // Ahead of the first step at once, and back in front of the body once the leg is past.
        const u = (time - e.departure) / (e.release - e.departure), way = point.clone().sub(e.far), on = way.dot(e.towards);
        point.copy(e.far).addScaledVector(e.towards, on * smooth(1.5 * u)).add(way.addScaledVector(e.towards, -on).multiplyScalar(smooth(1.5 * u - .5)));
      }
      point.y = floor(point.x, point.z);
    }
    return { ...raw, point, event: e, checking: false };
  }
  return { ...timing, events, tip };
}

export function rollCaneRoute(route, turn) {
  const count = Math.max(1, Math.ceil(route.duration / searchInterval));
  const increment = route.duration / count;
  const angle = new Float64Array(count + 1);
  let before = route.tip(0).point;
  for (let i = 1; i <= count; i++) {
    const frame = route.tip(i * increment), point = frame.point;
    const inAir = frame.checking && frame.event.kind !== 'tactile';
    angle[i] = angle[i - 1] + (inAir ? 0 : turn(frame, point.clone().sub(before)));
    before = point;
  }
  return time => {
    const x = increment ? clamp(time / increment, 0, count) : 0, i = Math.min(count - 1, Math.floor(x));
    return lerp(angle[i], angle[i + 1], x - i);
  };
}
