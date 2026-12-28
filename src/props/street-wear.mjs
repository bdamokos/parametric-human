// MIT code · CC0 1.0 procedural geometry. Fit camera and mat independently
// at assembly time in millimetres of the chest socket.
import { BoxGeometry, CatmullRomCurve3, CylinderGeometry, DoubleSide, LatheGeometry, TubeGeometry, PlaneGeometry, Vector2 } from 'three';
import { dressedSurfaces, part, point, sorted, tau } from '../accessories/kit.mjs';
import { closedSurface, fall } from '../accessories/neck-fall.mjs';
import { trunkContact } from '../accessories/trunk.mjs';

// Round the eight corners of a box. Keep indexed faces so the socket
// builder can combine the plates with the turned metalwork.
export function block(w, h, d, x, y, z, radius = 1.4) {
  const r = Math.min(radius, w / 2, h / 2, d / 2), g = new BoxGeometry(1, 1, 1, 5, 5, 5);
  const { position, normal } = g.attributes;
  const direction = a => Math.sign(a) * Math.max(0, Math.abs(a) - .10001);
  const n = point(0, 0, 0);
  for (let i = 0; i < position.count; i++) {
    const a = position.getX(i), b = position.getY(i), c = position.getZ(i);
    n.set(direction(a), direction(b), direction(c)).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
    position.setXYZ(i, x + Math.sign(a) * (w / 2 - r) + r * n.x,
      y + Math.sign(b) * (h / 2 - r) + r * n.y, z + Math.sign(c) * (d / 2 - r) + r * n.z);
  }
  return g;
}

// Keep the woven tape flat against the surface, then twist it into the lugs.
function tape(points, width, normal) {
  const g = new PlaneGeometry(1, 1, 1, points.length - 1), p = g.attributes.position;
  let previous;
  points.forEach((q, i) => {
    const dir = points[Math.min(i + 1, points.length - 1)].clone().sub(points[Math.max(0, i - 1)]).normalize();
    const across = dir.cross(normal(q, i)).normalize();
    if (previous && previous.dot(across) < 0) across.negate();
    if (previous) across.lerp(previous, .32).normalize();
    previous = across;
    for (let j = 0; j < 2; j++) {
      const v = q.clone().addScaledVector(across, (j - .5) * width);
      p.setXYZ(2 * i + j, v.x, v.y, v.z);
    }
  });
  g.computeVertexNormals();
  return g;
}

function* camera({ finish, frame, local, figure, color, surfaces }) {
  const field = closedSurface(trunkContact(figure)[0], frame);
  // Hold the nape of the strap at the collar while the loaded front settles.
  const neck = local('neck_01');
  const loop = fall(p => {
    const d = field(p), height = p.y - neck.y;
    return p.z < neck.z - 36 && height < d.distance ? { distance: height, way: point(0, 1, 0) } : d;
  }, neck.clone().add(point(0, 10, 14)),
    { length: 960, radius: () => 7, load: 18, bar: 65 });
  const mid = (loop.length - 1) / 2, y = loop[mid].y - 19;
  const ahead = yield* sorted(surfaces, ['x', 'y', 'z'], p => Math.abs(p.x) < 112 && Math.abs(p.y - y) < 95);
  let z = loop[mid].z;
  for (let x = -66; x <= 66; x += 3) for (let v = -42; v <= 50; v += 4) z = Math.max(z, ...ahead(x, y + v));
  const shell = [block(126, 74, 39, 0, 0, 0, 6), block(23, 71, 23, -52, -2, 21, 7),
    block(34, 17, 36, 6, 40, -1, 4)];
  const metal = [block(126, 10, 40, 0, 31, 0, 3), block(124, 5, 39, 0, -35, 0, 2)];
  const front = (pairs, n = figure.level.name === 'crowd' ? 20 : 48) =>
    new LatheGeometry(pairs.map(([d, r]) => new Vector2(r, d)), n).rotateX(Math.PI / 2).translate(6, -2, 0);
  shell.push(front([[17, 30], [29, 30], [31, 28], [39, 28], [40, 29], [60, 29], [61, 28],
    [70, 28], [71, 27], [71, 22], [69, 21], [65, 20], [65, 0]]));
  metal.push(front([[31, 28], [31, 29], [33, 29], [33, 28]]));
  if (figure.level.name !== 'crowd') for (let i = 0; i < 80; i++) {
    const a = i * tau / 80;
    shell.push(new CylinderGeometry(.56, .56, 17, 5).rotateX(Math.PI / 2)
      .translate(6 + 29 * Math.sin(a), -2 + 29 * Math.cos(a), 50));
  }
  for (const x of [-43, 42]) {
    shell.push(new CylinderGeometry(10, 10, 6, 24).translate(x, 38, 0));
    metal.push(new CylinderGeometry(9, 9, 1.8, 24).translate(x, 41, 0));
  }
  metal.push(new CylinderGeometry(5, 6, 5, 24).translate(-50, 34, 21));
  // A recessed front element, stepped filter thread and framing window.
  shell.push(front([[65, 20], [68, 19], [68, 17], [67, 16], [67, 14], [66, 14]]));
  metal.push(front([[69.8, 24], [71.2, 24], [71.2, 23.4], [69.8, 23.4]]));
  shell.push(block(16, 5, 3, 43, 31, 20));
  const straps = [];
  for (const s of [1, -1]) {
    metal.push(new CylinderGeometry(4, 4, 6, 16).rotateZ(Math.PI / 2).translate(s * 64, 19, 0));
    const path = loop.slice(0, mid - 18).map(p => point(s * p.x, p.y, p.z));
    const lug = point(s * 67, y + 19, z + 25);
    for (let i = 0; i < 28; i++) {
      const p = path.at(-1 - i), t = 1 - i / 28;
      p.lerp(lug, t * t);
    }
    straps.push(tape(path, 13, (p, i) => i > path.length - 26 ? point(0, 0, 1) : field(p).way.clone()));
  }
  const place = shapes => shapes.map(g => g.translate(0, y, z + 25));
  finish('body', color ?? '#202128', place(shell), .12, .43);
  finish('alloy', '#bab9ad', place(metal), .7, .3);
  finish('optic', '#0b1525', place([front([[65, 16], [66, 14], [67.4, 8], [67.7, 0]]),
    block(11, 5, 2, 42, 31, 21), block(20, 7, 3, 6, 42, 17)]), .31, .12);
  finish('webbing', '#60392a', straps, 0, .91, { side: DoubleSide, kind: 'fabric' });
}

function* mat({ figure, finish, local, color, surfaces }) {
  // A single broad sling passes over the shoulder and falls outside the
  // arm. Slice the clothed figure in the sloping plane of the sling.
  const neck = local('neck_01'), tilt = .52;
  const x = h => 134 + (neck.y - h) * tilt;
  const y = neck.y - 535, z = neck.z - 10;
  const plane = surfaces.map(s => ({ ...s, vertices: s.vertices.map(p => point(p.x - x(p.y), p.y, p.z)) }));
  const top = yield* sorted(plane, ['x', 'z', 'y'], p => Math.abs(p.x) < 70 && p.y > y && p.y < neck.y + 42);
  const path = [];
  for (let i = -48; i <= 48; i++) {
    const d = z + 4 * i;
    const h = Math.max(y + 59, ...[-15, -8, 0, 8, 15].flatMap(a => top(a, d).map(v => v + 4 + a * .25)));
    const q = point(x(h), h, d);
    while (path.length > 1) {
      const a = path.at(-2), b = path.at(-1);
      if ((b.y - a.y) * (d - b.z) > (q.y - b.y) * (b.z - a.z)) break;
      path.pop();
    }
    path.push(q);
  }
  // Round the transitions over the shoulder, preserving the taut lengths
  // on either side of it and the exact positions of the two buckles.
  for (let i = path.length - 2; i > 0; i--) {
    const p = path[i], a = path[i - 1], b = path[i + 1];
    const start = p.clone().lerp(a, Math.min(.38, 12 / p.distanceTo(a)));
    const end = p.clone().lerp(b, Math.min(.38, 12 / p.distanceTo(b)));
    path.splice(i, 1, start, p.clone().lerp(start.clone().lerp(end, .5), .5), end);
  }
  const lateral = point(1, -.28, 0).normalize();
  const sling = tape(path, 26, (p, i) => lateral.clone().cross(
    path[Math.min(i + 1, path.length - 1)].clone().sub(path[Math.max(0, i - 1)])));
  const cx = x(y + 59), n = figure.level.name === 'crowd' ? 24 : 56;
  const roll = (r, w, d) => new CylinderGeometry(r, r, w, n).rotateX(Math.PI / 2).translate(cx, y, z + d);
  const straps = [sling], edge = [];
  for (const s of [-1, 1]) {
    straps.push(roll(58, 26, s * 192), block(29, 6, 27, cx, y + 57, z + s * 192));
    edge.push(roll(17, 1, s * 300));
    if (n > 24) {
      const spiral = Array.from({ length: 193 }, (_, i) => {
        const a = i * tau / 24, r = 17 + 39 * i / 192;
        return point(cx + r * Math.cos(a), y + r * Math.sin(a), z + s * 300);
      });
      edge.push(new TubeGeometry(new CatmullRomCurve3(spiral), 280, .75, 4));
    }
  }
  finish('foam', color ?? '#298781', [roll(56, 600, 0)], 0, .88);
  finish('edge', '#15504e', edge, 0, .82);
  finish('sling', '#233038', straps, 0, .89, { side: DoubleSide, kind: 'fabric' });
}

const wear = (id, make) => part(id, ['chest'], make, { measure: dressedSurfaces });
export const streetWear = { mirrorless: wear('mirrorless', camera), yoga_mat: wear('yoga_mat', mat) };
