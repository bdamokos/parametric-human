import { Vector3 } from 'three';
import { clamp, smooth } from './footstep-plan.mjs';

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

function findChecks(plan, at, floor, tactile, radius) {
  const events = [];
  if (!plan.steps.length) return events;
  // Double support starts at contact and ends at the next toe-off.
  const windows = plan.steps.map((s, j) => ({ land: s.land, lift: plan.steps[j + 1]?.lift ?? plan.duration,
    from: s.to.position, support: s.support.position }));
  windows.unshift({ land: 0, lift: plan.steps[0].lift, from: plan.feet.left.position, support: plan.feet.right.position });
  let previous = at(0);
  const count = Math.ceil(plan.duration / searchInterval);
  for (let i = 1; i <= count; i++) {
    const time = i / count * plan.duration;
    const point = at(time);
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
    const windowsNear = windows.filter(w => !onFarSide(w.from) && !onFarSide(w.support));
    const support = windowsNear.find(w => w.lift > time) ?? windowsNear.at(-1);
    if (!support || time > support.lift + .28) continue;
    const stop = clamp(time + .06, support.land + .12 * (support.lift - support.land),
      support.lift - .22 * (support.lift - support.land));
    if (old && stop - old.stop < 2 * settle + .15) continue;

    const edge = crossing(a, point, step ? onFarSide : p => tactile(p.x, p.z));
    // Estimate the face normal from the local height or texture boundary.
    const epsilon = .016;
    const field = step ? (x, z) => (floor(x, z) - lo) / dy : (x, z) => +Boolean(tactile(x, z));
    const towards = new Vector3(field(edge.x + epsilon, edge.z) - field(edge.x - epsilon, edge.z), 0,
      field(edge.x, edge.z + epsilon) - field(edge.x, edge.z - epsilon));
    if (towards.lengthSq() < .01) towards.copy(point).sub(a).setY(0);
    if (towards.lengthSq() < 1e-8) continue;
    towards.normalize();
    edge.y = lo;
    const near = edge.clone().addScaledVector(towards, -(step ? radius + .001 : .008));
    near.y = floor(near.x, near.z);
    const far = edge.clone().addScaledVector(towards, step ? .085 + .48 * Math.abs(dy) : .064);
    far.y = floor(far.x, far.z);
    const kind = step ? dy > 0 ? 'kerb-up' : 'kerb-down' : 'tactile';
    events.push({ kind, edge, towards, near, far, stop, found: Math.min(time, stop) });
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

export function planCaneRoute(plan, nominal, floor, tactile, radius, detect) {
  const events = detect ? findChecks(plan, t => nominal(t).point, floor, tactile, radius) : [];
  const timing = clock(plan, events);
  function tip(time, raw = nominal(timing.at(time))) {
    const point = raw.point;
    const e = events.find(e => time >= e.hit - .10 && time <= e.departure + .42);
    if (!e) return raw;
    if (time < e.arrival) {
      point.lerp(e.near, smooth((time - e.hit + .10) / .10));
      point.y = floor(point.x, point.z);
    } else if (time <= e.departure) {
      return { ...raw, point: probe(e, (time - e.arrival) / check, floor), event: e, checking: true };
    } else {
      const along = point.clone().sub(e.edge).dot(e.towards);
      const resume = smooth((time - e.departure) / .42);
      if (e.kind !== 'tactile' && along < radius + .006)
        point.addScaledVector(e.towards, radius + .006 - along);
      point.lerp(e.far, 1 - resume);
      point.y = floor(point.x, point.z);
    }
    return { ...raw, point, event: e, checking: false };
  }
  return { ...timing, events, tip };
}

export function rollCaneRoute(route, radius) {
  const count = Math.max(1, Math.ceil(route.duration / searchInterval));
  const increment = route.duration / count;
  const points = [], distance = new Float64Array(count + 1);
  for (let i = 0; i <= count; i++) {
    const now = route.tip(i * increment), point = now.point;
    const before = points.at(-1);
    if (before) distance[i] = distance[i - 1] + (now.checking && now.event.kind !== 'tactile' ? 0 : point.distanceTo(before));
    points.push(point);
  }
  return time => {
    const x = increment ? Math.min(count, time / increment) : 0, i = Math.min(count - 1, Math.floor(x));
    const tangent = points[Math.min(i + 2, count)].clone().sub(points[Math.max(0, i - 1)]);
    return { angle: lerp(distance[i], distance[i + 1], x - i) / radius, tangent };
  };
}
