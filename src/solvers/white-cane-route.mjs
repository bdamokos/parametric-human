import { Vector3 } from 'three';
import { clamp, left, sign, smooth } from './footstep-plan.mjs';

// Distances are in metres. Only a sharp change in the height field counts as
// a kerb: a comfortable slope or the texture of the paving is walked through.
const ledge = .045, searchInterval = 1 / 120, settle = .14, check = .72;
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

function findChecks(plan, at, floor, tactile, radius, hand) {
  const events = [];
  if (!plan.steps.length) return events;
  // Double support starts at contact and ends at the next toe-off.
  const windows = plan.steps.map((s, j) => ({ land: s.land, lift: plan.steps[j + 1]?.lift ?? plan.duration,
    side: s.side, from: s.to, support: s.support }));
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
      const clear = shoeRoom(plan, support, radius);
      const along = new Vector3(towards.z, 0, -towards.x);
      const outward = left(support.from.yaw).multiplyScalar(sign(hand));
      const stance = support.from.position.clone().lerp(support.support.position, .5);
      const direction = along.dot(outward) < 0 ? -1 : 1;
      const beside = p => p.clone().sub(stance).dot(outward) > .13 * plan.legLength;
      for (let i = 1; i <= 21 && !(clear(near) && beside(near)); i++) {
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
    events.push({ kind, edge, towards, sensed, near, far, stop, found: Math.min(time, stop) });
  }
  return events;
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
  const u = smooth((progress - .17) / .64), point = e.near.clone().lerp(e.far, u);
  if (e.kind === 'kerb-up') {
    // Lift beside the face, then reach onto the top before settling.
    const rise = smooth(progress / .17);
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

export function planCaneRoute(plan, nominal, floor, tactile, radius, detect, hand) {
  const events = detect ? findChecks(plan, t => nominal(t).point, floor, tactile, radius, hand) : [];
  const timing = clock(plan, events);
  for (const [i, event] of events.entries()) {
    // When leaving a kerb, blend back to the walking arc on the far side.
    // The usual arc can be back on the near side at the end of the pause.
    const next = events[i + 1];
    const end = next ? Math.min(timing.duration, next.hit - .11) : timing.duration;
    const recovery = event.kind === 'kerb-down' ? .93 : event.kind === 'tactile' ? .51 : .42;
    event.release = Math.min(end, event.departure + recovery);
    if (event.kind === 'tactile') continue;
    const latest = Math.min(end, event.departure + 1.15);
    while (event.release < latest) {
      if (nominal(timing.at(event.release)).point.sub(event.edge).dot(event.towards) > radius + .006) break;
      event.release = Math.min(latest, event.release + .025);
    }
  }
  function tip(time, raw = nominal(timing.at(time))) {
    const point = raw.point;
    const e = events.find(e => time >= e.hit - .10 && time <= e.release);
    if (!e) return raw;
    if (time < e.arrival) {
      point.lerp(e.sensed, smooth((time - e.hit + .10) / .10));
      if (time > e.hit) point.lerp(e.near, smooth((time - e.hit) / (e.arrival - e.hit)));
      point.y = floor(point.x, point.z);
    } else if (time <= e.departure) {
      return { ...raw, point: probe(e, (time - e.arrival) / check, floor), event: e, checking: true };
    } else {
      const along = point.clone().sub(e.edge).dot(e.towards);
      const resume = smooth((time - e.departure) / (e.release - e.departure));
      if (e.kind !== 'tactile' && along < radius + .006)
        point.addScaledVector(e.towards, radius + .006 - along);
      point.lerp(e.far, 1 - resume);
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
