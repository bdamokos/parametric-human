import { BufferGeometry, Float32BufferAttribute, MathUtils, Uint16BufferAttribute } from 'three';
import { skinBlender, transferring } from '../garment.mjs';
import { around } from './last.mjs';
import { footwearResponse } from './response-hooks.mjs';

const { cos, sin, PI } = Math;
const { lerp, euclideanModulo, clamp, smoothstep } = MathUtils;
const tau = 2 * PI;

/** A point of an upper, the way along its row and the way out. */
export function tangents(surface, theta, row) {
  const p = surface(theta, row), u = surface(theta + .01, row).sub(surface(theta - .01, row)).normalize();
  return { p, u, n: u.clone().cross(surface(theta, row + .12).sub(surface(theta, row - .12))).normalize() };
}

// A compressed furrow and the lifted leather on either side. The break
// fans out towards the outside of the ball. A second, much broader fold
// forms where the ankle flexes at the bottom of a boot shaft.
function crease(x) {
  const d = x * x;
  return (1.7 * d - 1) * Math.exp(-d);
}

function wrinkles(last, u, v, row) {
  if (row < 1 || v < -.6) return 0;
  const x = last.sign * u, front = smoothstep(v, .22, .89);
  const flex = row - (last.court ? 4.52 : 5.34) + 1.4 * x * x + .24 * x + .06 * sin(7 * x + last.sign);
  const vamp = last.sign < 0
    ? .86 * crease((flex + .11 - .21 * x) / .173) + .54 * crease((flex - .38 + .28 * x) / .13)
    : crease(flex / .145) + .58 * crease((flex - .47 - .17 * x) / .12) + .33 * crease((flex + .38 + .18 * x) / .107);
  const across = row - 4.1 + 1.5 * v + .35 * x + .15 * sin(9 * v + last.sign);
  const quarter = smoothstep(Math.abs(x), .62, .99) * (1 - smoothstep(Math.abs(v), .19, .58));
  let shape = front * vamp + quarter * (.68 * crease(across / .25) + .41 * crease((across - .83) / .23));
  if (last.rows > 10) {
    const ankle = row - 9.31 - (.44 + .24 * last.sign) * x + .21 * cos(4 * x - .55 * last.sign);
    shape += front * (1.38 * crease(ankle / .33) + .86 * crease((ankle + 1.18 + .29 * x) / .28)
      + .72 * crease((ankle - 1.32 + .26 * x) / .35));
  }
  return shape * (last.court ? .0006 : .00091);
}

// A single skinned pair. Sample the body only on a regular grid on the
// last. The outsole, panels and trims all interpolate the same weights,
// including at the seam behind the heel and between the two lace stays.
export function pair(body, simple) {
  const anchors = [], bindings = [], positions = [], colors = [], uv = [], indices = [];
  const cords = [], metalness = [], parts = [], places = [];
  const face = (a, b, c) => indices.push(a, b, c);
  function strip(a, b, close = false) {
    for (let i = 0; i < a.length - (close ? 0 : 1); i++) {
      const j = (i + 1) % a.length;
      face(a[i], a[j], b[j]);
      face(a[i], b[j], b[i]);
    }
  }

  function shoe(last, { sole, rubber, steel, brass }) {
    const { rows, ring } = last, start = anchors.length / 3, columns = 32;
    const leather = last.dress || last.court;
    for (let j = 0; j <= rows; j++) for (let i = 0; i < columns; i++) {
      anchors.push(...ring(i * tau / columns, j).toArray());
    }
    function vertex(p, color, [theta, row], grain = false, base = false) {
      const col = euclideanModulo(theta * columns / tau, columns);
      const j = clamp(Math.floor(row), 0, rows - 1), i = Math.floor(col);
      const k = start + columns * j, a = k + i, b = k + (i + 1) % columns;
      const x = col - i, y = clamp(row - j, 0, 1);
      bindings.push([[a, (1 - x) * (1 - y)], [b, x * (1 - y)], [a + columns, (1 - x) * y], [b + columns, x * y]]);
      parts.push(row > 0 ? +base : 2);
      places.push({ last, theta, row });
      let dye = 1;
      if (leather && row > 0) {
        const u = sin(theta), v = cos(theta);
        const fold = simple ? 0 : wrinkles(last, u, v, row);
        // Move every layer at these coordinates, including its stitches.
        const up = smoothstep(v, .15, .95) * smoothstep(row, 2, 4) * (1 - smoothstep(row, 6, 10));
        positions.push(p.x + u * fold, p.y + up * fold, p.z + v * (1 - .86 * up) * fold);
        if (grain) {
          // Hand-burnished toes and counters darken towards the welt.
          const toe = smoothstep(v, .5, 1) * (1 - smoothstep(row, 2.8, 6.1));
          const heel = smoothstep(-v, .4, 1) * (1 - smoothstep(row, 3, 8));
          const edge = 1 - smoothstep(row, 0, 2.3);
          dye = 1 + 133 * fold - (last.dress ? 1 : .22) * (.35 * toe + .25 * heel + .2 * edge);
        }
      } else positions.push(p.x, p.y, p.z);
      colors.push(color.r * dye, color.g * dye, color.b * dye);
      metalness.push(color === steel || color === brass ? .82 : 0);
      if (grain && color !== sole && color !== rubber) uv.push((p.x + .86 * p.z) / .064, (p.y - .54 * p.z) / .064);
      else uv.push(.5, .5);
      return bindings.length - 1;
    }
    function surface(theta, row) {
      const i = clamp(Math.floor(row), 0, rows - 1), t = row - i, [a, b, c, d] = [-1, 0, 1, 2].map(k => ring(theta, clamp(i + k, 0, rows)));
      // Round from row to row where the shell has steps between them, or the toe has a bevelled edge.
      const bow = simple || !i || i > 6 ? 0 : t * (1 - t) / 2, before = b.clone().multiplyScalar(2).sub(a).sub(c), after = c.clone().multiplyScalar(2).sub(b).sub(d);
      return b.lerp(c, t).addScaledVector(before, bow * (1 - t)).addScaledVector(after, bow * t);
    }
    // Local tangent frame for details measured in metres on the upper.
    function frame([theta, row], lift) {
      const at = tangents(surface, theta, row);
      at.p.addScaledVector(at.n, lift);
      return at;
    }
    function panel(sample, across, up, color, lift, flip = false) {
      // Turn the cut edge back to the upper. This also closes the ends
      // of the raised saddle and the sides of the slit in the loafer.
      const underside = new Map(), edge = color.clone().multiplyScalar(.46);
      const rim = color.clone().multiplyScalar(last.dress ? .8 : .92);
      let previous;
      for (let j = 0; j <= up; j++) {
        const line = Array.from({ length: across + 1 }, (_, i) => {
          const u = i / across, v = j / up, point = sample(u, v);
          const height = typeof lift === 'function' ? lift(u, v) : lift;
          const border = !i || !j || i === across || j === up;
          const { p, n } = frame(point, border ? height * .78 : height);
          const id = vertex(p, border && color !== sole && color !== rubber ? rim : color, point, true);
          if (border) underside.set(id, vertex(p.addScaledVector(n, -height * .78), edge, point));
          return id;
        });
        if (flip) line.reverse();
        if (previous) {
          strip(previous, line);
          const left = [previous[0], line[0]], right = [previous[across], line[across]];
          strip(left, left.map(id => underside.get(id)));
          strip(right.map(id => underside.get(id)), right);
        } else strip(line.map(id => underside.get(id)), line);
        if (j === up) strip(line, line.map(id => underside.get(id)));
        previous = line;
      }
    }
    // Narrow at the punctures, slightly proud and rounded in the middle.
    function stitch(a, b, color, width) {
      const axis = b.p.clone().sub(a.p).cross(a.n).setLength(width);
      const dark = color.clone().multiplyScalar(.59);
      const end = ({ p, point }, side) => [-1, 1].map(s =>
        vertex(p.clone().addScaledVector(axis, .6 * s + .29 * side), dark, point));
      const middle = a.p.clone().lerp(b.p, .5).addScaledVector(a.n, .63 * width);
      const point = a.point.map((x, i) => (x + b.point[i]) / 2);
      const centre = [-1, 1].map(s => vertex(middle.clone().addScaledVector(axis, s), color, point));
      strip(end(a, -1), centre);
      strip(centre, end(b, 1));
    }
    function stitches(curve, count, color, lift, width = .00042) {
      if (simple) return;
      for (let i = 0; i < count; i++) {
        const a = curve((i + .12) / count), b = curve((i + .88) / count);
        stitch({ point: a, ...frame(a, lift) }, { point: b, ...frame(b, lift) }, color, width);
      }
    }
    // Round piping or a flat woven lace. Lift can vary to carry the
    // upper diagonal over the lower one, or to turn out a pull loop.
    function cord(curve, steps, color, lift, width, thickness = width) {
      const path = Array.from({ length: steps + 1 }, (_, i) => {
        const t = i / steps, point = curve(t);
        return { point, ...frame(point, typeof lift === 'function' ? lift(t) : lift) };
      });
      tube(path, color, width, thickness);
    }
    function tube(path, color, width, thickness, tip) {
      const steps = path.length - 1, sides = simple ? 4 : 8;
      const start = bindings.length;
      let last;
      path.forEach(({ point, p, n }, i) => {
        const tangent = path[Math.min(i + 1, steps)].p.clone().sub(path[Math.max(i - 1, 0)].p);
        const across = tangent.clone().cross(n).normalize();
        const normal = across.clone().cross(tangent).normalize();
        const capped = tip && i >= tip.from;
        const w = capped ? tip.radius : width, h = capped ? tip.radius : thickness;
        const loop = Array.from({ length: sides }, (_, j) => {
          const a = -tau * j / sides;
          return vertex(p.clone().addScaledVector(normal, h * sin(a)).addScaledVector(across, w * cos(a)),
            capped ? tip.color : color, point);
        });
        if (last) strip(last, loop, true);
        last = loop;
      });
      if (tip) for (let j = 2; j < sides; j++) face(last[0], last[j - 1], last[j]);
      return { start, sides };
    }
    // A rolled metal eyelet or the bevel of a punched hole. Dark inner
    // faces close the recess so even a close view cannot see through it.
    function eyelet(point, radius, lift, rim, inner, depth = .00085) {
      const { p, n, u } = frame(point, lift), v = n.clone().cross(u);
      const rolled = !simple && radius >= .0025, count = simple ? 6 : rolled ? 16 : 8;
      let last;
      const profile = rolled ? [[1.05, 0, inner], [1, .61 * depth, rim], [.84, depth, rim],
        [.68, .84 * depth, rim], [.59, .0001, inner]] : [[1, 0, rim], [.79, depth, rim], [.60, .0001, inner]];
      for (const [r, h, color] of profile) {
        const loop = Array.from({ length: count }, (_, i) => {
          const a = tau * i / count;
          return vertex(p.clone().addScaledVector(n, h).addScaledVector(u, r * radius * cos(a))
            .addScaledVector(v, r * radius * sin(a)), color, point);
        });
        if (last) strip(last, loop, true);
        last = loop;
      }
      const centre = vertex(p.clone().addScaledVector(n, .0001), inner, point);
      last.forEach((v, i) => face(centre, v, last[(i + 1) % count]));
    }
    return { last, simple, vertex, strip, face, panel, stitch, stitches, cord, eyelet, frame, surface, tube, cords };
  }

  function* finish() {
    const samples = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(anchors, 3));
    const { attributes } = yield* transferring(samples, body);
    // Both adult bases have traces of the opposite ball joint on some
    // toes. Remove them here, before skinBlender normalises the mixture.
    const { skinWeight, skinIndex, position } = attributes;
    // The heel of a foot gives a little with the shin. A sole is stiff and does not.
    let ground = Infinity;
    for (let i = 0; i < position.count; i++) ground = Math.min(ground, position.getY(i));
    for (let i = 0; i < position.count; i++) {
      const opposite = position.getX(i) > 0 ? '_r' : '_l', shin = smoothstep(position.getY(i) - ground, .015, .045);
      for (let j = 0; j < 4; j++) {
        const joint = body.skeleton.bones[skinIndex.getComponent(i, j)];
        if (joint.name.endsWith(opposite)) skinWeight.setComponent(i, j, 0);
        else if (shin < 1 && joint.name.startsWith('calf')) skinWeight.setComponent(i, j, shin * skinWeight.getComponent(i, j));
      }
    }
    footwearResponse.stiffen?.(attributes, body.skeleton);
    yield;
    const blend = skinBlender(attributes);
    const joints = new Uint16Array(bindings.length * 4), weights = new Float32Array(bindings.length * 4);
    bindings.forEach((at, i) => blend(at).forEach(([joint, weight], j) => {
      joints[4 * i + j] = joint;
      weights[4 * i + j] = weight;
    }));
    const mesh = new BufferGeometry();
    mesh.setAttribute('position', new Float32BufferAttribute(positions, 3));
    mesh.setAttribute('color', new Float32BufferAttribute(colors, 3));
    mesh.setAttribute('metalness', new Float32BufferAttribute(metalness, 1));
    mesh.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    mesh.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
    mesh.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
    mesh.setIndex(indices);
    mesh.computeVertexNormals();
    return mesh;
  }
  // Share of the creases that each vertex keeps. A pattern lists the pieces that
  // hardly crease in `last.firm`, as functions of the place on the upper.
  // The free ends of the laces move by themselves.
  function pliable() {
    const share = Float32Array.from(places, ({ last, theta, row }) =>
      (last.firm ?? []).reduce((left, firm) => left * (1 - firm(theta > PI ? theta - 2 * PI : theta, row)), 1));
    for (const { start, sides, rings } of cords) share.fill(0, start, start + sides * rings);
    return share;
  }
  function loose() {
    const marks = new Uint8Array(places.length);
    for (const { start, sides, rings } of cords) marks.fill(1, start, start + sides * rings);
    return marks;
  }
  return { shoe, finish, cords, parts, pliable, loose };
}

// Roll the lip inwards and turn the lining down inside the opening.
export function shell({ last, simple, surface, vertex, strip }, base, { main, lining, shade }, roll) {
  const { rows, dress, court } = last;
  let previous = base;
  function course(row, color, inset = 0, up = 0, moves = () => row) {
    const loop = previous.map((_, i) => {
      const a = around(i, previous.length), p = surface(a, row);
      p.x -= inset * sin(a);
      p.z -= inset * cos(a);
      p.y += up;
      return vertex(p, color, [a, moves(a)], true, true);
    });
    strip(previous, loop, true);
    previous = loop;
  }
  for (let j = 0; j <= rows; j++) {
    course(j, main);
    if (simple) continue;
    const steps = j && j < 7 ? 8 : (dress || court) && rows > 10 && j >= 7 && j < 12 ? 4 : 1;
    for (let i = 1; i < steps; i++) course(j + i / steps, main);
  }
  course(rows, main, roll * .36, .0014);
  course(rows, lining, roll, .0008);
  course(rows, lining, roll + .0005, -.002);
  // In a shaft the lining's lower edge moves with the leather around it, 9 mm below that row.
  course(rows - 1, shade, roll, -.009, rows > 10 ? a => rows - 1 - clamp(.009 / (surface(a, rows - 1).y - surface(a, rows - 2).y), 0, 2) : undefined);
}
