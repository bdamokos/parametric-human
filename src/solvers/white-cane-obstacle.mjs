import { Vector3 } from 'three';
import { clamp, left, smooth } from './footstep-plan.mjs';

// The way of the tip is worked out once, `rate` moments a second. The tip rests
// against a thing for `hold` seconds, and meeting the same thing again within
// `again` seconds is the same touch. What the sweep has lost by a touch it makes
// up for with the time constant `ease`.
const rate = 120, hold = .07, again = .2, ease = .07;
// Half the thickness of the shaft, and how far along it a touch still counts as one of the tip.
const shaft = .009, tipShare = .06;
// A body needs this much room beyond the shoulders, and this much ahead of the hips, for the toes.
const beside = .04, toes = .30;
const forwardAt = yaw => new Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
const vector = p => new Vector3(p.x, p.y, p.z);

// `frame(time, turns)` gives { point, sw, checking, position, yaw, clock }: where the tip is meant to be
// and where the hips are. `hand(frame, tip)` gives the grip for a tip, `centre(frame, point)` the middle
// of the tip above a point of the floor. `ahead(clock)` gives the hips on the further route. With `look`
// it goes no further than to the first thing in the way, and begins at the time `from`.
export function meetObstacles({ obstacle, duration, marks, floor, radius, width, shoulders, frame, hand, centre, ahead, stops, look, from = 0 }) {
  const touches = [], turns = [], way = [], count = Math.max(1, Math.ceil(duration * rate)), offset = new Float64Array(2 * count + 2);

  // The first upright thing on a line, with a level normal that faces who asks.
  function ask(from, to, way, reach = way) {
    if (from.distanceToSquared(to) < 1e-10) return null;
    const hit = obstacle(from.clone(), to.clone());
    if (!hit) return null;
    if (![hit.point?.x, hit.point?.y, hit.point?.z].every(Number.isFinite)) throw new TypeError('Expected obstacle(from, to) to return { point, normal } or null');
    const point = vector(hit.point), normal = hit.normal ? vector(hit.normal).normalize() : reach.clone().negate();
    if (normal.dot(point.clone().sub(from)) > 0) normal.negate();
    const level = normal.clone().setY(0);
    if (level.length() < .3) level.copy(way).negate();
    level.setY(0).normalize();
    // The ground and the face of a kerb that `ground` already has.
    const behind = point.clone().addScaledVector(level, -.03);
    if (point.y < Math.max(floor(point.x, point.z), floor(behind.x, behind.z)) + .02 || !level.lengthSq()) return null;
    return { hit, point, normal, level };
  }

  // What the cane meets with the tip at `point`, on its way from `last`.
  function meets(now, point, last) {
    const c = centre(now, point), h = hand(now, c), way = c.clone().sub(last ?? h).setY(0);
    if (way.length() < 1e-6) way.copy(c).sub(h).setY(0);
    way.normalize();
    let found = last && ask(last, c.clone().addScaledVector(way, radius), way, c.clone().sub(h).setY(0).normalize()), share = 0;
    if (!found) {
      found = ask(h, c, way);
      if (found && Math.abs(found.normal.y) > .7) {
        // The shaft comes down through the top of something: its front edge is what holds the shaft.
        const y = found.point.y - .005;
        found = ask(h.clone().setY(y), found.point.clone().setY(y), way) ?? found;
      }
      if (found) share = clamp((found.point.y - c.y) / (h.y - c.y), 0, .75);
    }
    if (!found) return null;
    const tip = share < tipShare, s = tip ? 0 : share;
    const short = found.point.dot(found.level) + (tip ? radius : shaft) + .001 - (1 - s) * c.dot(found.level) - s * h.dot(found.level);
    return { ...found, on: tip ? 'tip' : 'shaft', hand: h, back: found.level.clone().multiplyScalar(clamp(short / (1 - s), .0005, .5)) };
  }

  // Whether the body comes to the place of a touch, or the next sweep would show that it does.
  function blocks(touch, clock) {
    const half = shoulders + beside;
    for (let i = Math.ceil(clock * 20); ; i++) {
      const { position, yaw, done } = way[i] ??= ahead(i / 20), to = touch.point.clone().sub(position).setY(0), aside = to.dot(left(yaw)), on = to.dot(forwardAt(yaw));
      if (on > -.05 && on < toes) {
        if (Math.abs(aside) < half) return true;
        if (Math.abs(aside) < width + .1 && touch.level.dot(forwardAt(yaw)) < -.5) {
          const inside = touch.point.clone().addScaledVector(left(yaw), Math.sign(aside) * .8 * half - aside).addScaledVector(touch.level, -.01);
          if (ask(touch.hand, inside, forwardAt(yaw))) return true;
        }
      }
      if (done) return false;
    }
  }

  // The sweep turns round where it touched and still gets to the other side with the foot.
  function turn(touch, now, until) {
    let i = marks.findIndex(mark => mark.time > now.clock);
    const into = i >= 0 && (marks[i].side - touch.side) * left(now.yaw).dot(touch.level) < 0;
    if (into && marks[i + 1]) i++;
    turns.push({ from: now.clock, time: touch.blocked ? Infinity : until, side: touch.side, lift: now.sw.lift, next: touch.blocked ? undefined : marks[i] ?? { time: until + .6, side: 0 } });
  }

  let pinned = null, latest = -Infinity, last = null, stop = null;
  const lost = new Vector3(), place = new Vector3(), before = new Vector3();
  for (let i = Math.floor(from / duration * count); i <= count; i++) {
    const time = i / count * duration;
    let now = frame(time, turns);
    if (pinned && time > pinned.until) { lost.copy(pinned.at).sub(now.point).setY(0); pinned = null; }
    else if (!pinned) lost.multiplyScalar(Math.exp(-duration / count / ease));
    place.copy(pinned ? pinned.at : now.point.clone().add(lost));
    place.y = now.point.y;
    let met = null;
    if (!now.checking) for (let k = 0, most = last ? 7 : 30; k <= most; k++) {
      if (place.distanceToSquared(now.point) > 1e-12) place.y = floor(place.x, place.z);
      const found = meets(now, place, last);
      if (!found) break;
      met ??= found;
      if (k === most && last) place.copy(before); else place.add(found.back);
    }
    if (met) {
      const fresh = !pinned && time - latest > again, blocked = stops && !stop && blocks(met, now.clock);
      if (fresh || blocked) {
        const at = place.clone(), side = clamp(at.clone().sub(now.position).dot(left(now.yaw)) / width, -1.2, 1.2);
        if (fresh) touches.push({ time, walkTime: now.clock, side, point: met.point, height: met.point.y - floor(at.x, at.z), normal: met.normal, on: met.on, hit: met.hit });
        const touch = touches.at(-1);
        touch.until = blocked ? duration : time + hold;
        pinned = { at, until: blocked ? Infinity : touch.until };
        turn({ side, level: met.level, blocked }, now, frame(time + hold, turns).clock);
        now = frame(time, turns);
        if (blocked) stop = { touch, clock: now.clock, point: met.point, level: met.level };
      }
      latest = time;
    }
    lost.copy(place).sub(now.point).setY(0);
    offset[2 * i] = lost.x; offset[2 * i + 1] = lost.z;
    last = centre(now, place);
    before.copy(place);
    if (look && stop) break;
  }
  function shift(time, target) {
    const x = clamp(time / duration * count, 0, count), i = Math.min(count - 1, Math.floor(x)), u = x - i;
    return target.set(offset[2 * i] * (1 - u) + offset[2 * i + 2] * u, 0, offset[2 * i + 1] * (1 - u) + offset[2 * i + 3] * u);
  }
  return { touches, turns, stop, shift };
}

// The sweep after a touch, or undefined where the usual one goes on.
export function turned(turns, clock, sweep) {
  const turn = turns.findLast(turn => clock >= turn.from && !(turn.next && clock >= turn.next.time));
  if (!turn) return undefined;
  const { from, time, side, lift, next } = turn, down = lift * (1 - smooth((clock - from) / .25));
  if (clock <= time || !next) return { side, lift: down };
  const on = sweep([{ time, side }, next], clock);
  return { ...on, lift: Math.max(on.lift, down) };
}
