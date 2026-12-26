// How a chain falls on an adult: a taut string of a given length on the closed
// surface of the trunk, where the gap under a collar is filled and the edge of a
// neckline is a slope. Loose layers would catch the string at every hem.
// Everything is in millimetres of the socket.
import { MathUtils, Matrix4, Vector3 } from 'three';
import { point } from './kit.mjs';

const { lerp, smoothstep } = MathUtils;
const mirror = p => point(-p.x, p.y, p.z);

// The surface, as the distance of a point and the way out of there. `frame` takes
// the world to the socket, and the figure stands as it was built.
export function closedSurface(contact, frame) {
  const into = frame.clone().invert().multiply(new Matrix4().makeScale(.001, .001, .001)), p = new Vector3(), way = new Vector3();
  return at => {
    const distance = 1e3 * contact.rest(p.copy(at).applyMatrix4(into), way);
    return { distance, way: way.transformDirection(frame) };
  };
}

// The left half of the loop, from nape to sternum, and its mirror image. `radius(t)`
// is the room along that half, `load` the weight of a pendant in nodes, `bar` half
// of a straight piece at the front and `others` the paths that lie there already.
export function fall(surface, neck, { length, radius, load = 0, bar = 0, others = [] }) {
  const nodes = Math.round(length / 7), step = length / 2 / nodes, flat = Math.round(bar / step), p = new Vector3(), move = new Vector3();
  const rooms = Array.from({ length: nodes + 1 }, (_, i) => radius(i / nodes)), weight = rooms.map((_, i) => i === nodes ? 1 / (1 + load) : 1);
  // Both sides of the body count, so that the loop stays even.
  // `over` lifts it over a wall, such as the edge of a V neck, that would push it aside.
  function clear(q, room, over = 0) {
    for (const side of [1, -1]) {
      p.set(side * q.x, q.y, q.z);
      const { distance, way } = surface(p);
      if (distance >= room) continue;
      const aside = 1 - over * way.x * way.x;
      q.add(way.setX(side * way.x * (1 - over)).multiplyScalar((room - distance) / Math.max(aside, .3)));
    }
    return q;
  }
  const points = rooms.map((room, i) => {
    const a = Math.PI * i / nodes, d = point(Math.sin(a), .42 * Math.cos(a), -Math.cos(a)).normalize(), q = new Vector3();
    let r = 150;
    for (; r > 25; r -= 3) if (Math.abs(q.copy(neck).addScaledVector(d, r).x) < 95 && surface(q).distance < 5) break;
    return q.copy(neck).addScaledVector(d, r + 2);
  });
  const before = points.map(q => q.clone()), last = points.map(q => q.clone());
  // A bar is level. The body and the chain settle how far out it lies.
  function straighten() {
    const row = points.slice(nodes - flat), mean = axis => row.reduce((sum, q) => sum + q[axis], 0) / row.length, y = mean('y'), z = mean('z');
    row.forEach((q, k) => q.set(step * (flat - k), y, z));
  }
  // The pull of a pendant keeps both sides straight. They don't sink together into
  // the hollow of a chest or the point of a V neck.
  function spreads() {
    for (let i = nodes - spread + 1; i < nodes; i++) {
      let widest = points[i].x;
      for (let k = nodes - spread; k < i; k++) widest = Math.max(widest, points[k].x * (nodes - i) / (nodes - k));
      points[i].x = widest;
    }
  }
  const steps = 900, spread = Math.min(Math.round(105 / step), nodes);
  for (let pass = 0; pass < steps; pass++) {
    if (pass % 30 === 29) {
      if (points.every((q, i) => q.distanceToSquared(last[i]) < 1e-4)) break;
      points.forEach((q, i) => last[i].copy(q));
    }
    const keep = lerp(.95, .6, smoothstep(pass, steps * .5, steps));
    points.forEach((q, i) => {
      move.subVectors(q, before[i]).multiplyScalar(keep).clampLength(0, 1.6);
      before[i].copy(q);
      q.add(move);
      q.y -= .09;
    });
    for (let i = 1; i < nodes; i++) points[i].lerp(move.addVectors(points[i - 1], points[i + 1]).multiplyScalar(.5), .1);
    // The neighbours of an end are a node and its mirror image.
    for (const [end, next] of load ? [[0, 1]] : [[0, 1], [nodes, nodes - 1]]) points[end].lerp(move.copy(points[next]).setX(0), .1);
    for (let sweep = 0; sweep < 10; sweep++) {
      if (load) spreads();
      for (let k = 0; k < nodes; k++) {
        const i = sweep % 2 ? nodes - 1 - k : k, a = points[i], b = points[i + 1], size = move.subVectors(b, a).length();
        const pull = (size - step) / size / (weight[i] + weight[i + 1]);
        a.addScaledVector(move, pull * weight[i]);
        b.addScaledVector(move, -pull * weight[i + 1]);
        points[0].x = points[nodes].x = 0;
      }
    }
    points.forEach((q, i) => {
      for (const other of others) for (const o of other.nodes) {
        const gap = rooms[i] + other.radius + 2.6 * (1 - smoothstep(i / nodes, .04, .12)), distance = o.distanceTo(q);
        if (distance < gap) q.addScaledVector(move.subVectors(q, o), .5 * (gap / Math.max(distance, 1e-6) - 1));
      }
      clear(q, rooms[i], load ? smoothstep(i, nodes - spread, nodes - spread + 8) : 0);
      // Each half stays on its own side.
      q.x = Math.max(0, q.x);
    });
    if (flat) straighten();
    points[0].x = points[nodes].x = 0;
  }
  if (flat) straighten();
  return [...points, ...points.slice(0, -1).reverse().map(mirror)];
}

// The surface is rounder than skin and cloth. Where these stand out of it, raise the
// line in one long swell, which bends it less than a step would, and draw it smooth as the weight of a chain does. Only a pendant, at the
// middle, bends it sharply. `free(p, i)` tells whether a point is clear of skin and cloth, and `gap`
// is the distance between two points.
export function swell(surface, line, gap, free, pendant) {
  if (pendant) return draw(surface, line, gap, free, true, 0);
  // The front of a bare chain is as wide a bend as a narrow neckline needs. A wider
  // one would stand off the chest.
  const over = Math.round(7 / gap), a = new Vector3(), b = new Vector3();
  // Degrees in 7 mm. Drawing the line smooth moves its points together.
  const turn = (list, i) => i < over || i + over >= list.length ? 0 :
    MathUtils.radToDeg(a.subVectors(list[i], list[i - over]).angleTo(b.subVectors(list[i + over], list[i]))) * 14 / (a.length() + b.length());
  let best = line;
  for (const bend of [0, 15, 30, 45, 60]) {
    best = draw(surface, line.map(q => q.clone()), gap, free, false, bend);
    if (best.every((_, i) => turn(best, i) < 14.5)) break;
  }
  line.forEach((q, i) => q.copy(best[i]));
  return line;
}
function draw(surface, line, gap, free, pendant, bend) {
  const n = line.length, middle = (n - 1) / 2, p = new Vector3(), ways = line.map(() => new Vector3());
  function smooth(list, reach, stop) {
    return list.map((_, i) => {
      // As far to one side as to the other, so that an end or a bend stays.
      const most = typeof reach === 'function' ? reach(i) : reach, far = Math.min(most, i, n - 1 - i, stop ? Math.floor(Math.abs(i - middle)) : most);
      let sum = 0, total = 0;
      for (let j = -far; j <= far; j++) {
        const w = 1 + Math.cos(Math.PI * j / (far + 1));
        sum += w * list[i + j];
        total += w;
      }
      return sum / total;
    });
  }
  const axes = [0, 1, 2], spread = (points, reach, stop) => {
    const [x, y, z] = axes.map(axis => smooth(points.map(q => q.getComponent(axis)), reach, stop));
    points.forEach((q, i) => q.set(x[i], y[i], z[i]));
  };
  const wide = Math.round(24 / gap), front = i => wide + Math.round(bend / gap * MathUtils.smoothstep(1 - Math.abs(i - middle) * gap / (40 + bend), 0, 1));
  for (let round = 0; round < 5; round++) {
    spread(line, front, pendant);
    line.forEach((q, i) => ways[i].copy(surface(q).way));
    spread(ways, wide);
    const need = line.map((q, i) => {
      let up = 0;
      ways[i].normalize();
      while (up < 6 && !free(p.copy(q).addScaledVector(ways[i], up), i)) up += .2;
      return up;
    });
    const raised = smooth(need.map((_, i) => Math.max(...need.slice(Math.max(0, i - wide), i + wide + 1))), wide);
    line.forEach((q, i) => q.addScaledVector(ways[i], raised[i]));
  }
  return line;
}
