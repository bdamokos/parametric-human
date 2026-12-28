// A tool belt over the clothes: heavy webbing with a buckle, a tool pouch, a
// nail bag and a hammer in its loop. The bags hang clear of the thighs and lie
// on the lap of a seated wearer.
import { Color, Matrix4, MeshStandardMaterial, Vector3 } from 'three';
import { textileInSteps } from '../wardrobe/textiles.mjs';
import { clothOn, columns, hang, smooth, vec } from './form.mjs';
import { at, frame, plate, rings, rounded, turned } from './notions.mjs';

const { abs, atan2, max, min } = Math;

// An open sewn bag: w across, h down from its mouth, d deep, back on z = 0.
function bag(w, h, d, { r = 12, taper = .9, bulge = 5, thick = 2.6 } = {}) {
  const ring = (y, cut, grow = 0) => {
    const t = -y / h, s = 1 - (1 - taper) * t, swell = grow * bulge * Math.sin(Math.PI * min(1, .12 + .88 * t));
    return rounded(w * s - 2 * cut, d - 2 * cut + swell, max(1, r - cut), 0, 4).map(p => at(p.x, y, p.y + d / 2 + swell / 2));
  };
  const rows = [ring(-.55 * h, thick), ring(-.2 * h, thick, 1), ring(-1.2, thick, 1), ring(0, thick - .8, 1), ring(0, .8, 1), ring(-1.2, 0, 1)];
  for (let i = 1; i <= 8; i++) rows.push(ring(-h * (.02 + .9 * i / 8), 0, 1));
  rows.push(ring(-h * .97, 3), ring(-h, 9));
  return rings(rows, { uv: p => [p.x * .001, p.y * .001 + p.z * .0007] });
}
// Lines of thread round a bag, as small bars.
const stitches = (points, pitch = 4.2) => {
  const shapes = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], n = max(1, Math.round(a.distanceTo(b) / pitch));
    for (let k = 0; k < n; k++) {
      const p = a.clone().lerp(b, (k + .5) / n), t = b.clone().sub(a).normalize();
      shapes.push(plate(a.distanceTo(b) / n * .66, .9, .5, { r: .4, n: 1 }).applyMatrix4(new Matrix4().makeRotationZ(atan2(t.y, t.x)).setPosition(p.x, p.y, p.z)));
    }
  }
  return shapes;
};

export function* belt({ figure, form, work, options, own }) {
  const simple = !figure.atLeast('cloth', 'woven'), hide = new Color(options.color ?? '#8a5a34'), web = new Color(options.trim ?? '#23262a');
  const leather = work.finish('leather', yield* textileInSteps('leather', own, simple, 'leather'), { kind: 'leather' });
  const strap = work.finish('webbing', yield* textileInSteps('webbing', own, simple, 'canvas'), { kind: 'fabric' });
  const steel = work.finish('steel', new MeshStandardMaterial({ roughness: .32, metalness: .9 })), grip = work.finish('grips', new MeshStandardMaterial({ roughness: .5, metalness: 0 }));
  const thread = hide.clone().lerp(new Color('#f3dfbd'), .55), metal = new Color('#a9adb0'), dark = new Color('#1d1f22');
  const ring = work.tape(strap, 121, { color: web, thick: .0032, spans: 3, length: 1, under: true });
  const loose = work.tape(strap, 12, { color: web, thick: .0028, spans: 3, length: .14, under: true });
  const buckle = [work.solid(steel, [frame(30, 44, 4.5, 3.4, { r: 4 }), plate(3, 50, 2.6, { r: 1 }), plate(24, 3.2, 2.4, { r: 1 }).translate(11, 0, 2.2)], 'pelvis', { color: metal })];
  yield;

  // Each hanging piece: where it sits, its half width and depth, and its shapes.
  const things = [];
  const hung = (turn, wide, tall, shapes) => things.push({ turn, wide, tall, pieces: Object.entries(shapes).map(([key, [finish, list, color]]) => work.solid(finish, list, 'pelvis', { color, scale: key === 'hide' || key === 'loops' ? 1 : .064 })) });
  const loops = w => [-1, 1].map(s => plate(26, 58, 3.4, { r: 5 }).translate(s * (w / 2 - 20), 2, 3.4));
  const rivets = (w, y, z = 6.4) => [-1, 1].flatMap(s => [-8, 8].map(x => turned([[3.6, 0], [3.4, .9], [2, 1.5], [.01, 1.6]], 12).translate(s * (w / 2 - 20) + x, y, z)));
  const driver = (x, z, long, tone) => [turned([[7, 0], [8.6, 6], [8.6, long * .45], [7, long * .55], [8.8, long * .7], [8.4, long - 5], [6, long], [.01, long]], 14).rotateX(-Math.PI / 2).translate(x, -8, z), tone];
  // Tool pouch, two pockets deep.
  const w = 128, front = [[-w / 2 + 21, -56], [-w / 2 + 23, -146], [w / 2 - 23, -146], [w / 2 - 21, -56]].map(([x, y]) => at(x, y, 63));
  hung(.155, .07, .2, {
    hide: [leather, [bag(w, 190, 38).translate(0, -12, 0), bag(w - 14, 118, 26, { bulge: 6 }).translate(0, -62, 37), plate(w - 4, 30, 3, { r: 4 }).translate(0, -20, -1)], hide],
    loops: [leather, loops(w), hide.clone().multiplyScalar(.86)],
    rivets: [steel, rivets(w, -20), metal],
    thread: [grip, stitches(front.map(p => p.clone().add(at(0, -14, 5.6)))), thread],
    red: [grip, [driver(-38, 20, 96)[0], driver(-14, 22, 82)[0]], new Color('#c5301f')],
    black: [grip, [driver(12, 20, 74)[0], ...[-1, 1].map(s => plate(10, 92, 11, { r: 5, bevel: 3 }).rotateZ(s * -.1).translate(38 + s * 9, 26, 14))], dark],
    pencil: [grip, [plate(7, 90, 7, { r: 3, bevel: 1 }).translate(-28, -40, 50)], new Color('#e8a21c')],
  });
  // Nail bag.
  const v = 112;
  hung(-.16, .062, .17, {
    hide: [leather, [bag(v, 158, 52, { bulge: 9, r: 18 }).translate(0, -12, 0), plate(v - 4, 30, 3, { r: 4 }).translate(0, -20, -1)], hide],
    loops: [leather, loops(v), hide.clone().multiplyScalar(.86)],
    rivets: [steel, rivets(v, -20), metal],
    thread: [grip, stitches([[-v / 2 + 20, -30], [v / 2 - 20, -30]].map(([x, y]) => at(x, y, 58.5))), thread],
  });
  // Hammer in a steel loop behind the hip.
  hung(-.36, .03, .3, {
    loops: [leather, [plate(48, 92, 3.4, { r: 7 }).translate(0, -2, 3.4)], hide.clone().multiplyScalar(.86)],
    steel: [steel, [frame(38, 26, 4, 4, { r: 10 }).rotateX(-Math.PI / 2).translate(0, -44, 26),
      turned([[11, 0], [13, 2], [13, 14], [9.5, 20], [9.5, 34], [13, 38], [13, 66], [9, 74], [4, 104], [.01, 106]], 18).rotateY(-Math.PI / 2).translate(48, -26, 26)], metal],
    grips: [grip, [bar(26, 30, 12, 15, -40, -190), bar(30, 34, 15, 18, -190, -300)], new Color('#d8a13a')],
  });
  return function* fit() {
    const { body, belt: row } = form;
    const map = yield* hang(body, { ease: .0015, fall: .2, soft: 3, clear: .0012 }), under = yield* clothOn(body, map);
    // Stiff webbing stands straight over the height of the belt. The rows lie
    // close together where a seated wearer bends.
    const low = new Float32Array(columns), high = new Float32Array(columns), band = new Float32Array(columns);
    for (let u = 0; u < columns; u++) {
      low[u] = min(row - 4, under.below(u, row, -.026));
      high[u] = max(row + 4, under.below(u, row, .026));
      for (let v = Math.floor(low[u]); v <= high[u]; v++) band[u] = max(band[u], map[v * columns + u]);
    }
    for (let u = 0; u < columns; u++) for (let v = Math.floor(low[u]) - 2; v <= high[u] + 2; v++) map[v * columns + u] = band[u];
    const cloth = yield* clothOn(body, map), tilt = u => row + 1.2 * Math.cos(u / columns * 2 * Math.PI);
    // Straight across too, leaning no more than the hips do from the plane of
    // the ring, and as far out as what it goes over needs.
    const ringed = Array.from({ length: columns }, (_, u) => cloth.point(u, tilt(u))), up = vec(), q = new Vector3(), r = vec();
    ringed.forEach((p, u) => up.add(r.crossVectors(p, ringed[(u + 1) % columns])));
    up.normalize();
    if (up.dot(body.up) < 0) up.negate();
    const stand = u => {
      const n = cloth.normal(u, tilt(u)), x = cloth.point(u + 2, tilt(u)).sub(cloth.point(u - 2, tilt(u))).normalize(), y = n.clone().cross(x).normalize();
      const lean = y.clone().addScaledVector(up, -y.dot(up));
      lean.setLength(min(.26, lean.length()));
      y.copy(up).multiplyScalar(Math.sqrt(1 - lean.lengthSq())).add(lean);
      return [x, y, n.crossVectors(x, y).normalize(), cloth.point(u, tilt(u))];
    };
    const need = Array.from({ length: columns }, (_, u) => {
      const [, y, n, p] = stand(u);
      let most = 0;
      for (let v = Math.floor(low[u]) - 1; v <= high[u] + 1; v++) if (abs(cloth.point(u, v, q).sub(p).dot(y)) < .027) most = max(most, q.dot(n));
      return most;
    });
    const near = (list, u, f) => f(...Array.from({ length: 7 }, (_, k) => list[(u + k - 3 + columns) % columns]));
    const widest = need.map((_, u) => near(need, u, max)), out = need.map((_, u) => near(widest, u, (...all) => all.reduce((a, b) => a + b) / 7));
    const rise = u => { const k = ((u % columns) + columns) % columns, a = Math.floor(k); return out[a] + (k - a) * (out[(a + 1) % columns] - out[a]); };
    const basis = (u, lift) => {
      const [x, y, n, p] = stand(u);
      return [x, y, n, p.addScaledVector(n, lift + rise(u))];
    };
    const webbing = (piece, count, from, to, half, lift) => piece.lay(Array.from({ length: count }, (_, i) => {
      const way = Math.sign(to - from), [x, y, n, p] = basis(from + (to - from) * i / (count - 1), lift);
      return { p, half, across: y.multiplyScalar(-way), along: x.multiplyScalar(way), out: n };
    }));
    yield;
    webbing(ring, 121, 0, columns, .025, .0008);
    webbing(loose, 12, -.4, -10.85, .0246, .0046);
    const place = (list, u, lift, swing = 0) => {
      const [x, y, n, p] = basis(u, lift), m = new Matrix4().makeBasis(x, y, n);
      if (swing) m.multiply(new Matrix4().makeRotationX(-swing));
      m.setPosition(p);
      for (const piece of list) piece.lay(m);
    };
    place(buckle, 0, .0042);
    // The clothes below the belt, for the bags to rest on.
    const lap = yield* clothOn(body, yield* hang(body, { ease: .001, fall: .6, soft: 2, close: false }));
    for (const { turn, wide, tall, pieces } of things) {
      const u = turn * columns, [x, y, n, p] = basis(u, .004);
      let swing = 0;
      for (let du = -26; du <= 26; du += 2) for (let v = Math.floor(row) + 3; v < lap.rows; v++) {
        lap.point(u + du, v, r);
        q.subVectors(r, p);
        const side = abs(q.dot(x)), down = -q.dot(y), out = q.dot(n);
        if (side > wide || out < -.01) continue;
        const far = Math.hypot(down, out);
        if (far > .02 && far < tall && down > -.02) swing = max(swing, atan2(out + .003, max(.0001, down)));
      }
      place(pieces, u, .004, min(1.45, swing));
      yield;
    }
    form.cover({ map: map.map((r, k) => r + .004 + out[k % columns]) }, (u, v) => v > low[u] && v < high[u], 0);
  };
}
// A tapering oval handle between two heights.
function bar(w0, w1, d0, d1, y0, y1) {
  const rows = Array.from({ length: 9 }, (_, i) => {
    const t = i / 8, end = i === 0 || i === 8 ? .8 : 1, k = smooth(t, 0, 1);
    return Array.from({ length: 16 }, (_, j) => at((w0 + (w1 - w0) * k) / 2 * end * Math.cos(j / 16 * 2 * Math.PI), y0 + (y1 - y0) * t, 26 + (d0 + (d1 - d0) * k) / 2 * end * Math.sin(j / 16 * 2 * Math.PI) * 1.5));
  });
  return rings(rows);
}
