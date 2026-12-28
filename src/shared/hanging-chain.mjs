// Chains for the solver of hanging.mjs: a necklace round a neck, a cord between
// two temples, a tag on a few links. Position based dynamics with small steps
// (Müller et al., Position Based Dynamics, 2007; Macklin et al., Small Steps in
// Physics Simulation, 2019).
//
//   { kind: 'chain', anchor, rest, closed, held, length, radius, load, contacts,
//     friction, stiffness, damping, faces, target, shape, mix, awake, snug,
//     hold, beside }
//
// `rest` are the nodes as the part was built, in the space of the `anchor`, best
// about 7 mm apart. `held` lists what holds the chain, { node, object, at }: a
// point of any object, by default that node of the anchor. A closed chain may
// hold itself round what it lies on. `radius` is the room that a node keeps, a
// number or one for each. `load` adds { node, mass } in masses of one node. The
// solver writes one object for each node to `target`, all children of the anchor
// with geometry in its space. `faces` are the sides that lay outwards at rest,
// for flat links. `shape(points, turns)` may write the world places and turns
// of the nodes that a rest starts from, and `mix()` how far the solved chain
// takes over from it, from 0 to 1. At 0 the chain sleeps, and `awake(on)` tells.
//
// A load with `slide: { from, to, friction, damping }` is a bead that runs along
// the chain between two nodes. The part of its weight along the chain pulls it
// against a friction given in radians, and what hangs from its node goes with it.
//
// `snug(i)` is the room of a node close to the place where it was built, when that
// is known better than `radius`: there a fitted chain stays exactly as it was laid.
//
// `beside: [{ chain, gap }]` are chains of the same solver, added before, that it
// keeps clear of: it gives way to them, along what they both lie on.
//
// `hold: { up, rate, drag, loose, swing, calm }` keeps a fitted chain where it was built as long as `up`,
// a way in the space of the anchor, points up. It gives with a jerk, as cloth and
// skin let a chain move a little, and lets go when the anchor leans over or the
// chain has gone far. `loose(i)`, from 0 to 1, lets a node go with `swing` and `calm`
// in place of `rate` and `drag`, in radians and in shares a second, except up and down.
import { Line3, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';

const reach = .012, clampTo = (i, last) => Math.min(last, Math.max(0, i));
const v3 = p => p?.isVector3 ? p.clone() : new Vector3().fromArray(p);
const a = new Vector3(), b = new Vector3(), out = new Vector3(), from = new Vector3(), to = new Vector3(), q = new Quaternion(), turn = new Quaternion(), inverseTurn = new Quaternion(), inverse = new Matrix4();

// Where a point of an object is during a frame, `t` seconds before its end: on
// a parabola through three frames, which has the acceleration of the point.
function track(object, at) {
  const p = [new Vector3(), new Vector3(), new Vector3()], frames = [0, 0];
  const look = place => place.copy(at).applyMatrix4(object.matrixWorld);
  return {
    object, p, frames,
    start() { look(p[0]); p[1].copy(p[0]); p[2].copy(p[0]); frames.fill(0); },
    next(dt) { p[2].copy(p[1]); p[1].copy(p[0]); frames[1] = frames[0]; frames[0] = dt; look(p[0]); },
    cut() { p[1].copy(p[0]); p[2].copy(p[0]); },
    // As if it had always gone the way it goes now.
    straighten() { p[2].copy(p[1]).multiplyScalar(2).sub(p[0]); frames[1] = frames[0]; },
    place(t, place) {
      const [now, last, first] = p, [h, k] = frames;
      if (!h) return place.copy(now);
      place.lerpVectors(last, now, 1 - t / h);
      if (!k) return place;
      a.subVectors(now, last).divideScalar(h).sub(b.subVectors(last, first).divideScalar(k)).divideScalar(h + k);
      return place.addScaledVector(a, (h - t) * -t);
    },
  };
}

export function createChain(spec, { gravity, step }) {
  const { anchor, closed = false, contacts = [], stiffness = .3, damping = 1.2, mix = () => 1, shape, awake, snug, hold, beside = [] } = spec;
  if (!anchor?.isObject3D) throw new TypeError('A chain needs an anchor');
  const rest = (spec.rest ?? []).map(v3), n = rest.length;
  if (n < 3) throw new RangeError('A chain needs at least three nodes');
  const targets = spec.target ? [spec.target].flat() : [];
  if (targets.length && targets.length !== n) throw new RangeError('Expected one target for each of the ' + n + ' nodes');
  const held = (spec.held ?? []).map(({ node, object = anchor, at = rest[node] }) => {
    if (!(node >= 0 && node < n)) throw new RangeError('Expected a held node from 0 to ' + (n - 1));
    return { node, track: track(object, v3(at)) };
  });
  const { still = .45, sliding = .3 } = spec.friction ?? {};
  const links = closed ? n : n - 1, sizes = Float64Array.from({ length: links }, (_, i) => rest[i].distanceTo(rest[(i + 1) % n]));
  const total = sizes.reduce((sum, l) => sum + l, 0), longer = spec.length ? spec.length / total : 1;
  for (let i = 0; i < links; i++) sizes[i] *= longer;
  const radius = Float64Array.from({ length: n }, (_, i) => spec.radius?.[i] ?? (typeof spec.radius === 'number' ? spec.radius : 0));
  // A node weighs as much as the links beside it, half of each.
  const own = i => ((closed || i ? sizes[(i + links - 1) % links] : 0) + (closed || i < links ? sizes[i] : 0)) / 2 * links / total / longer;
  const masses = Float64Array.from({ length: n }, (_, i) => own(i)), light = new Float64Array(n), beads = [];
  for (const { node, mass, slide } of spec.load ?? []) {
    if (!slide) { masses[node] += mass; continue; }
    const { from = 0, to = n - 1, friction = .17, damping = 3 } = slide;
    if (!(from >= 0 && from <= node && node <= to && to < n)) throw new RangeError('Expected a load that slides between two nodes on either side of node ' + node);
    beads.push({ node, mass, from, to, grip: Math.tan(friction), damping, u: node, speed: 0 });
  }
  function weigh() {
    for (let i = 0; i < n; i++) light[i] = masses[i];
    for (const { u, mass } of beads) {
      const i = Math.floor(u);
      light[i] += mass * (1 - u + i);
      if (u > i) light[i + 1] += mass * (u - i);
    }
    for (let i = 0; i < n; i++) light[i] = 1 / light[i];
    for (const { node } of held) light[node] = 0;
  }
  weigh();
  const x = new Float64Array(3 * n), v = new Float64Array(3 * n), old = new Float64Array(3 * n), shown = new Float64Array(3 * n), shaped = new Float64Array(3 * n);
  const turns = rest.map(() => new Quaternion()), shapedTurns = rest.map(() => new Quaternion()), shownTurns = rest.map(() => new Quaternion());
  const before = i => i ? i - 1 : closed ? n - 1 : 0, after = i => i < n - 1 ? i + 1 : closed ? 0 : n - 1;
  const ways = rest.map((_, i) => rest[after(i)].clone().sub(rest[before(i)]).normalize());
  const faces = spec.faces?.map((face, i) => { const f = v3(face); return f.addScaledVector(ways[i], -f.dot(ways[i])).normalize(); });
  // One plane for each node and contact: the way out, how far along it the node
  // has to be at the end of the frame, and how the surface goes there.
  const planes = Array.from({ length: n * contacts.length }, () => ({ hit: false, frame: -1, gap: 0, c: 0, nx: 0, ny: 0, nz: 0, x: 0, y: 0, z: 0, u: 0, v: 0, w: 0, t: 0 }));
  const base = track(anchor, new Vector3()), turned = [new Quaternion(), new Quaternion(), new Quaternion()], nowTurn = new Quaternion(), nowPlace = new Vector3();
  let steady = 0, size = 1, frame = 0, weight = 1, stuck = 0;

  function look() {
    anchor.matrixWorld.decompose(a, turned[0], b);
    size = b.y;
  }
  // The anchor during a frame.
  function basis(t) {
    base.place(t, nowPlace);
    if (base.frames[0]) nowTurn.slerpQuaternions(turned[1], turned[0], 1 - t / base.frames[0]);
    else nowTurn.copy(turned[0]);
  }
  // The room of a node, with its place at the end of the frame.
  function roomOf(i, place) {
    if (!snug) return radius[i] * size;
    a.subVectors(place, base.p[0]).applyQuaternion(q.copy(turned[0]).invert()).divideScalar(size);
    return MathUtils.lerp(snug(i), radius[i], MathUtils.smoothstep(a.distanceTo(rest[i]), .004, .02)) * size;
  }
  // What surface each node may meet from where it is.
  function survey(t) {
    for (let k = 0, o = 0; k < contacts.length; k++) {
      const contact = contacts[k];
      for (let i = 0; i < n; i++, o++) {
        const plane = planes[o], j = 3 * i;
        if (plane.frame === frame) {
          const away = plane.t - t, dx = x[j] - plane.x - plane.u * away, dy = x[j + 1] - plane.y - plane.v * away, dz = x[j + 2] - plane.z - plane.w * away;
          if (dx * dx + dy * dy + dz * dz < plane.gap * plane.gap) continue;
        }
        from.set(x[j], x[j + 1], x[j + 2]);
        // A surface that goes with the anchor is known for the end of the frame.
        to.copy(from);
        if (contact.follows && t > 0) to.sub(nowPlace).applyQuaternion(q.copy(nowTurn).invert()).applyQuaternion(turned[0]).add(base.p[0]);
        plane.frame = frame; plane.t = t;
        plane.x = from.x; plane.y = from.y; plane.z = from.z;
        const rate = t > 0 ? 1 / t : 0;
        plane.u = (to.x - from.x) * rate; plane.v = (to.y - from.y) * rate; plane.w = (to.z - from.z) * rate;
        const room = roomOf(i, to);
        plane.hit = contact.push(to, room + reach, out);
        if (!plane.hit) { plane.gap = Math.max(.003, contact.gap ?? 0); continue; }
        const depth = out.length();
        out.divideScalar(depth || 1);
        plane.nx = out.x; plane.ny = out.y; plane.nz = out.z;
        plane.c = to.dot(out) + depth - reach;
        plane.gap = .003;
      }
    }
  }
  function apart(i, j, length) {
    const wi = light[i], wj = light[j], w = wi + wj;
    if (!w) return;
    const p = 3 * i, r = 3 * j, dx = x[r] - x[p], dy = x[r + 1] - x[p + 1], dz = x[r + 2] - x[p + 2], d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < 1e-9 || d > length) return;
    const k = (d - length) / d / w, m = k * wi, l = k * wj;
    x[p] += m * dx; x[p + 1] += m * dy; x[p + 2] += m * dz;
    x[r] -= l * dx; x[r + 1] -= l * dy; x[r + 2] -= l * dz;
  }
  // All links at once: each pulls on its neighbours only, which is a system in
  // three diagonals (Deul et al., Direct Position-Based Solver for Stiff Rods,
  // 2018). One link of a loop closes the ends of the system. A node that lies on
  // something can only be drawn along it, so `ground` takes the way out of there
  // from what moves it, and `wedge` a second one, square to it, in a crease.
  const ground = new Float64Array(3 * n), wedge = new Float64Array(3 * n);
  let wedged = false;
  const moves = new Float64Array(3 * n);
  const along = (p, normals, r) => way[p] * normals[r] + way[p + 1] * normals[r + 1] + way[p + 2] * normals[r + 2];
  function draw(p, r, by) {
    const one = along(p, ground, r), two = wedged ? along(p, wedge, r) : 0;
    for (let e = 0; e < 3; e++) moves[r + e] += by * (way[p + e] - one * ground[r + e] - two * wedge[r + e]);
  }
  const way = new Float64Array(3 * links), diagonal = new Float64Array(links), side = new Float64Array(links), pulls = new Float64Array(links), loop = new Float64Array(links);
  function pull() {
    for (let k = 0; k < links; k++) {
      const p = 3 * k, r = 3 * after(k), dx = x[r] - x[p], dy = x[r + 1] - x[p + 1], dz = x[r + 2] - x[p + 2], d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
      way[p] = dx / d; way[p + 1] = dy / d; way[p + 2] = dz / d;
      let down = along(p, ground, p) ** 2, up = along(p, ground, r) ** 2;
      if (wedged) { down += along(p, wedge, p) ** 2; up += along(p, wedge, r) ** 2; }
      // A little give, for a chain that is pulled straight between two ends.
      diagonal[k] = light[k] * (1.0002 - .99 * down) + light[after(k)] * (1.0002 - .99 * up) + 1e-9;
      pulls[k] = d - sizes[k] * size;
    }
    // `side[k]` ties link k to the one before.
    for (let k = 0; k < links; k++) {
      if (!k && !closed) { side[k] = 0; continue; }
      const p = 3 * k, o = 3 * before(k);
      side[k] = -light[k] * (way[p] * way[o] + way[p + 1] * way[o + 1] + way[p + 2] * way[o + 2] - along(p, ground, p) * along(o, ground, p) - (wedged ? along(p, wedge, p) * along(o, wedge, p) : 0));
    }
    const corner = side[0], bend = closed ? -diagonal[0] : 0;
    if (closed) {
      loop.fill(0);
      loop[0] = bend; loop[links - 1] = corner;
      diagonal[0] -= bend; diagonal[links - 1] -= corner * corner / bend;
    }
    for (let k = 1; k < links; k++) {
      const share = side[k] / diagonal[k - 1];
      diagonal[k] -= share * side[k];
      pulls[k] -= share * pulls[k - 1];
      if (closed) loop[k] -= share * loop[k - 1];
    }
    for (let k = links - 1; k >= 0; k--) {
      const next = k < links - 1 ? side[k + 1] : 0;
      pulls[k] = (pulls[k] - next * (pulls[k + 1] || 0)) / diagonal[k];
      if (closed) loop[k] = (loop[k] - next * (loop[k + 1] || 0)) / diagonal[k];
    }
    if (closed) {
      const share = (pulls[0] + corner / bend * pulls[links - 1]) / (1 + loop[0] + corner / bend * loop[links - 1]);
      for (let k = 0; k < links; k++) pulls[k] -= share * loop[k];
    }
    moves.fill(0);
    for (let k = 0; k < links; k++) {
      const j = after(k);
      draw(3 * k, 3 * k, light[k] * pulls[k]);
      draw(3 * k, 3 * j, -light[j] * pulls[k]);
    }
    // Links in one line are nearly free across it, so that a small error could
    // throw them far. Take such a step in parts.
    let most = 0;
    for (let j = 0; j < 3 * n; j++) most = Math.max(most, Math.abs(moves[j]));
    const part = most > .02 ? .02 / most : 1;
    for (let j = 0; j < 3 * n; j++) x[j] += part * moves[j];
  }
  function touch(t, rubs) {
    ground.fill(0);
    if (wedged) wedge.fill(0);
    wedged = false;
    for (let o = 0; o < planes.length; o++) {
      const plane = planes[o], i = o % n;
      if (!plane.hit || !light[i]) continue;
      const j = 3 * i, { nx, ny, nz } = plane;
      const deep = plane.c - (plane.u * nx + plane.v * ny + plane.w * nz) * t - x[j] * nx - x[j + 1] * ny - x[j + 2] * nz;
      if (deep <= 0) continue;
      x[j] += deep * nx; x[j + 1] += deep * ny; x[j + 2] += deep * nz;
      const same = nx * ground[j] + ny * ground[j + 1] + nz * ground[j + 2];
      if (o < n || !(ground[j] || ground[j + 1] || ground[j + 2])) { ground[j] = nx; ground[j + 1] = ny; ground[j + 2] = nz; }
      else if (Math.abs(same) < .98) {
        const size = Math.sqrt(1 - same * same);
        wedge[j] = (nx - same * ground[j]) / size; wedge[j + 1] = (ny - same * ground[j + 1]) / size; wedge[j + 2] = (nz - same * ground[j + 2]) / size;
        wedged = true;
      }
      if (!rubs) continue;
      // Coulomb friction against the way that the surface has gone.
      let dx = x[j] - old[j] - plane.u * step, dy = x[j + 1] - old[j + 1] - plane.v * step, dz = x[j + 2] - old[j + 2] - plane.w * step;
      const off = dx * nx + dy * ny + dz * nz;
      dx -= off * nx; dy -= off * ny; dz -= off * nz;
      const slip = Math.sqrt(dx * dx + dy * dy + dz * dz), share = slip <= still * deep ? 1 : Math.min(1, sliding * deep / slip);
      x[j] -= share * dx; x[j + 1] -= share * dy; x[j + 2] -= share * dz;
    }
  }
  // The nearest place on a chain beside it, looked for around the last one.
  const nearest = beside.map(() => new Int32Array(n).fill(-1));
  // Where they were built closer than that, they may stay so.
  const gaps = beside.map(({ chain, gap }) => {
    const { rest: other, closed: loop } = chain.body ?? chain, line = new Line3();
    return rest.map(p => Math.min(gap, ...other.slice(loop ? 0 : 1).map((q, i) => line.set(loop ? q : other[i], loop ? other[(i + 1) % other.length] : q).closestPointToPoint(p, true, a).distanceTo(p))));
  });
  function part() {
    beside.forEach(({ chain }, k) => {
      const { spots: y, count, closed: loop } = chain.body ?? chain, near = nearest[k], parts = loop ? count : count - 1;
      for (let i = 0; i < n; i++) {
        if (!light[i]) continue;
        const j = 3 * i, room = gaps[k][i] * size, all = near[i] < 0, first = all ? 0 : near[i] - 3, many = all ? parts : 7;
        let best = Infinity, dx = 0, dy = 0, dz = 0;
        for (let step = 0; step < many; step++) {
          const o = loop ? (first + step + parts) % parts : clampTo(first + step, parts - 1), s = 3 * o, e = 3 * ((o + 1) % count);
          const ux = y[e] - y[s], uy = y[e + 1] - y[s + 1], uz = y[e + 2] - y[s + 2], px = x[j] - y[s], py = x[j + 1] - y[s + 1], pz = x[j + 2] - y[s + 2];
          const f = Math.min(1, Math.max(0, (px * ux + py * uy + pz * uz) / (ux * ux + uy * uy + uz * uz || 1)));
          const ex = px - f * ux, ey = py - f * uy, ez = pz - f * uz, d = ex * ex + ey * ey + ez * ez;
          if (d < best) { best = d; dx = ex; dy = ey; dz = ez; near[i] = o; }
        }
        if (best >= room * room) continue;
        // On a surface it moves aside and not up.
        const up = dx * ground[j] + dy * ground[j + 1] + dz * ground[j + 2], share = Math.sqrt(best) > .3 * room ? 1 : 0;
        dx -= share * up * ground[j]; dy -= share * up * ground[j + 1]; dz -= share * up * ground[j + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < 1e-7) continue;
        const move = .5 * (room - Math.sqrt(best)) / d;
        x[j] += move * dx; x[j + 1] += move * dy; x[j + 2] += move * dz;
      }
    });
  }
  function longest() {
    let most = 0;
    for (let i = 0; i < links; i++) {
      const p = 3 * i, r = 3 * after(i);
      most = Math.max(most, Math.sqrt((x[r] - x[p]) ** 2 + (x[r + 1] - x[p + 1]) ** 2 + (x[r + 2] - x[p + 2]) ** 2) / (sizes[i] * size) - 1);
    }
    return most;
  }
  // Beads run down the chain, to its lowest point if nothing stops them. Where the
  // chain lies on something, so does the bead, which holds it better.
  function run(keep) {
    for (const bead of beads) {
      const i = Math.min(n - 2, Math.floor(bead.u)), f = bead.u - i;
      lean(to, i, x).multiplyScalar(1 - f).addScaledVector(lean(b, i + 1, x), f).normalize();
      const along = gravity.dot(to), lies = [i, i + 1].some(k => ground[3 * k] || ground[3 * k + 1] || ground[3 * k + 2]);
      const grip = (bead.grip + (lies ? still : 0)) * Math.sqrt(Math.max(0, gravity.lengthSq() - along * along)) * step;
      bead.speed += along * step;
      bead.speed = Math.sign(bead.speed) * Math.max(0, Math.abs(bead.speed) - grip) * keep * Math.exp(-bead.damping * step);
      const u = bead.u + bead.speed * step / (sizes[i] * size);
      bead.u = MathUtils.clamp(u, bead.from, bead.to);
      if (bead.u !== u) bead.speed = 0;
    }
    if (beads.length) weigh();
  }
  // How near the neighbours of a node may come, never more than as it was built.
  const foldsOf = share => rest.map((_, i) => Math.min((.6 + .38 * share) * (sizes[before(i)] + sizes[i % links]), hold ? rest[before(i)].distanceTo(rest[after(i)]) : Infinity));
  // A bead pulls it to a point.
  const folds = foldsOf(stiffness), pointed = foldsOf(Math.min(stiffness, .3));
  // Where the nodes were built, now and a step ago, and how firmly they are held there.
  const seats = new Float64Array(3 * n), seated = new Float64Array(3 * n), upward = hold && v3(hold.up).normalize();
  function sit(t) {
    const whole = base.frames[0], seat = (points, ago) => {
      basis(ago);
      for (let i = 0; i < n; i++) a.copy(rest[i]).multiplyScalar(size).applyQuaternion(nowTurn).add(nowPlace).toArray(points, 3 * i);
    };
    seat(seated, whole ? Math.min(whole, t + step) : 0);
    seat(seats, t);
    const weight = gravity.length();
    // A fitted necklace still meets the neck in free float. A soft nape
    // support carries it with the wearer while the front remains loose.
    return weight ? MathUtils.smoothstep(-a.copy(upward).applyQuaternion(nowTurn).dot(gravity) / weight, .9, .98) : .32;
  }
  // What swings goes along with its neighbours, so that a taut chain doesn't catch
  // with one link on an edge that it crosses.
  function even(firm) {
    for (let pass = 0; pass < 3; pass++) for (let i = 0; i < n; i++) {
      const share = .5 * firm * hold.loose(i);
      if (!share || !light[i]) continue;
      const j = 3 * i, p = 3 * before(i), r = 3 * after(i);
      for (let e = 0; e < 3; e++) x[j + e] += share * (.5 * (x[p + e] - seats[p + e] + x[r + e] - seats[r + e]) - x[j + e] + seats[j + e]);
    }
  }
  function advance(t, keep, sweeps) {
    run(keep);
    const firm = steady = hold ? sit(t) : 0, heavy = gravity.length() || 1;
    if (!hold) basis(t);
    const h2 = step * step;
    for (let i = 0; i < n; i++) {
      const j = 3 * i;
      old[j] = x[j]; old[j + 1] = x[j + 1]; old[j + 2] = x[j + 2];
      if (!light[i]) continue;
      x[j] += keep * v[j] * step + gravity.x * h2; x[j + 1] += keep * v[j + 1] * step + gravity.y * h2; x[j + 2] += keep * v[j + 2] * step + gravity.z * h2;
      if (!firm) continue;
      const far = Math.hypot(seats[j] - x[j], seats[j + 1] - x[j + 1], seats[j + 2] - x[j + 2]), share = firm * (1 - MathUtils.smoothstep(far, .02, .06));
      const { rate = 30, drag = 25, swing = 6, calm = 5 } = hold, loose = hold.loose?.(i) ?? 0, soft = 1 - loose;
      // Along the weight a taut chain can't give, so there it is held as firmly.
      let off = 0, slip = 0;
      for (let e = 0; e < 3; e++) {
        const k = j + e, g = gravity.getComponent(e) / heavy;
        off += g * (seats[k] - old[k]);
        slip += g * ((seats[k] - seated[k]) / step - v[k]);
      }
      const firmly = rate * rate, gently = firmly * soft + swing * swing * loose, stop = drag * soft + calm * loose;
      for (let e = 0; e < 3; e++) {
        const k = j + e, g = gravity.getComponent(e) / heavy;
        const pull = gently * (seats[k] - old[k]) + stop * ((seats[k] - seated[k]) / step - v[k]) + g * ((firmly - gently) * off + (drag - stop) * slip);
        x[k] += share * h2 * (pull - gravity.getComponent(e));
      }
    }
    for (const { node, track } of held) track.place(t, to).toArray(x, 3 * node);
    if (contacts.length) survey(t);
    for (let sweep = 0; sweep < sweeps; sweep++) {
      // Links turn only so far against one another.
      for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {
        const p = before(i);
        apart(p, after(i), (beads.some(({ u }) => Math.abs(u - i) < 1.5) ? pointed : folds)[i] * size);
      }
      if (contacts.length) touch(t, true);
      if (beside.length) part();
      if (firm && hold.loose) even(firm);
      pull();
    }
    if (contacts.length) touch(t, false);
    // A jerk can wedge a chain. Draw it together, and if that is no use, begin
    // again from the shape it was built in.
    for (let more = 0; more < 10 && longest() > .014; more++) {
      pull();
      if (contacts.length) touch(t, false);
    }
    stuck = longest() > .1 ? stuck + 1 : Math.min(stuck, 0);
    if (stuck > 24) {
      stuck = 0;
      form(x, turns);
      old.set(x);
    }
    for (let j = 0; j < 3 * n; j++) v[j] = (x[j] - old[j]) / step;
    // Links rub on one another.
    for (let i = 1; i < n - 1; i++) for (let j = 3 * i; j < 3 * i + 3; j++) v[j] += .04 * (.5 * (v[j - 3] + v[j + 3]) - v[j]);
  }
  function lean(way, i, points) {
    const p = 3 * before(i), r = 3 * after(i);
    return way.set(points[r] - points[p], points[r + 1] - points[p + 1], points[r + 2] - points[p + 2]).normalize();
  }
  function spin({ x, y, z, w }, axis) {
    const angle = 2 * Math.atan2(x * axis.x + y * axis.y + z * axis.z, w);
    return angle > Math.PI ? angle - 2 * Math.PI : angle < -Math.PI ? angle + 2 * Math.PI : angle;
  }
  // Turn each node with its links by the shortest way, and spread what twist is
  // left, so that the links keep their places against one another.
  function twist(passes) {
    for (let i = 0; i < n; i++) turns[i].premultiply(q.setFromUnitVectors(a.copy(ways[i]).applyQuaternion(turns[i]), lean(to, i, x))).normalize();
    for (let pass = 0; pass < passes; pass++) for (let i = 0; i < n; i++) {
      if (!light[i]) continue;
      lean(to, i, x);
      let angle = 0, count = 0;
      for (const k of [before(i), after(i)]) {
        if (k === i) continue;
        turn.copy(turns[k]).premultiply(q.setFromUnitVectors(a.copy(ways[i]).applyQuaternion(turns[k]), to));
        q.copy(turns[i]).multiply(turn.invert());
        angle += spin(q, to); count++;
      }
      angle *= -.5 / count;
      // A flat link lies down on what it touches.
      if (faces) for (let o = i; o < planes.length; o += n) {
        const plane = planes[o];
        if (!plane.hit || plane.c - x[3 * i] * plane.nx - x[3 * i + 1] * plane.ny - x[3 * i + 2] * plane.nz < -.001) continue;
        out.set(plane.nx, plane.ny, plane.nz);
        a.copy(faces[i]).applyQuaternion(turns[i]);
        angle += .15 * Math.atan2(b.crossVectors(a, out).dot(to), a.dot(out) - a.dot(to) * out.dot(to));
      }
      // Held in its place, a link lies as it was built.
      if (steady) {
        turn.copy(nowTurn).premultiply(q.setFromUnitVectors(a.copy(ways[i]).applyQuaternion(nowTurn), to));
        angle = MathUtils.lerp(angle, -spin(q.copy(turns[i]).multiply(turn.invert()), to), steady);
      }
      turns[i].premultiply(q.setFromAxisAngle(to, angle)).normalize();
    }
  }
  const under = (contact, points, i) => contact.push(from.fromArray(points, 3 * i), roomOf(i, from), out) ? out.length() : 0;
  // Part of the way from its shape to the solved chain. The straight way there
  // can lead through what bulges between them, so lift the nodes out of that.
  function blend() {
    for (let j = 0; j < 3 * n; j++) shown[j] = shaped[j] + weight * (shown[j] - shaped[j]);
    for (const contact of contacts) for (let i = 0; i < n; i++) {
      if (!light[i]) continue;
      const before = (1 - weight) * under(contact, shaped, i), deep = under(contact, shown, i);
      if (deep > before) from.addScaledVector(out, 1 - before / deep).toArray(shown, 3 * i);
    }
  }
  function form(points, turnsOut) {
    if (shape) return shape(points, turnsOut);
    for (let i = 0; i < n; i++) {
      a.copy(rest[i]).applyMatrix4(anchor.matrixWorld).toArray(points, 3 * i);
      turnsOut[i].copy(turned[0]);
    }
  }

  // Where something hangs from the chain. On a bead it moves, and there it turns
  // as it would after a run along the chain as it was built.
  const lay = (i, way) => faces ? q.setFromRotationMatrix(inverse.makeBasis(ways[i], faces[i], b.crossVectors(ways[i], faces[i]))) : q.setFromUnitVectors(ways[way], ways[i]);
  function hook(node) {
    const bead = beads.find(one => one.node === node), other = new Quaternion();
    if (!bead) return {
      place: out => out.fromArray(x, 3 * node), turn: out => out.copy(turns[node]),
      seen: out => out.fromArray(shown, 3 * node), seenTurn: out => out.copy(shownTurns[node]),
    };
    const first = lay(node, node).clone().invert(), runs = rest.map((_, i) => i === node ? new Quaternion() : lay(i, node).clone().multiply(first));
    const at = (points, u, out) => {
      const i = Math.floor(u);
      out.fromArray(points, 3 * i);
      return u > i ? out.lerp(a.fromArray(points, 3 * i + 3), u - i) : out;
    };
    const turnAt = (list, u, out) => {
      const i = Math.floor(u);
      out.copy(list[i]).multiply(runs[i]);
      return u > i ? out.slerp(other.copy(list[i + 1]).multiply(runs[i + 1]), u - i) : out;
    };
    const drawn = () => node + weight * (bead.u - node);
    return { place: out => at(x, bead.u, out), turn: out => turnAt(turns, bead.u, out), seen: out => at(shown, drawn(), out), seenTurn: out => turnAt(shownTurns, drawn(), out) };
  }

  const floatUp = new Vector3(0, 1, 0), floatOut = new Vector3();
  const body = {
    chain: true, anchor, objects: [anchor, ...held.map(({ track }) => track.object)], contacts, ready: false, asleep: false, parent: null, targets, length: total * longer, count: n,
    points: shown, radius, spots: x, closed,
    get frameTurn() { return nowTurn; },
    get place() { return nowPlace; },
    get end() { return base.p[0]; },
    get endTurn() { return turned[0]; },
    get mixed() { return weight; },
    // A node, and the turns of the shape from the rest.
    node: (i, place) => place.fromArray(x, 3 * i), shapedTurn: i => shapedTurns[i],
    rest, hook,
    // How far along the chain, in nodes, its beads are.
    get beads() { return beads.map(({ u }) => u); },
    // How much longer the longest link is than it was made.
    get stretch() { return longest(); },
    wake() {
      weight = MathUtils.clamp(mix(), 0, 1);
      const asleep = weight === 0;
      if (asleep !== body.asleep || !body.told) { body.asleep = asleep; body.told = true; awake?.(!asleep); }
      return !asleep;
    },
    settle() {
      frame++;
      look();
      base.start();
      turned[1].copy(turned[0]); turned[2].copy(turned[0]);
      for (const { track } of held) track.start();
      basis(0);
      form(shaped, shapedTurns);
      x.set(shaped);
      if (!gravity.lengthSq() && (held.length || hold)) {
        // Rotate the loose part of the necklace or chain out from its
        // suspension. The length and contact constraints then find its shape.
        const up = a.copy(upward || floatUp).applyQuaternion(nowTurn);
        floatOut.set(0, 0, 1).applyQuaternion(nowTurn).projectOnPlane(up).normalize();
        out.crossVectors(up, floatOut).normalize();
        const length = total * longer, distance = new Float64Array(n);
        for (let i = 1; i < n; i++) distance[i] = distance[i - 1] + sizes[i - 1];
        for (let i = 0; i < n; i++) if (light[i]) {
          let nearest, span = closed ? Math.min(distance[i], length - distance[i]) : distance[i];
          if (held.length) span = Infinity;
          for (const hold of held) {
            const direct = Math.abs(distance[i] - distance[hold.node]);
            const away = closed ? Math.min(direct, length - direct) : direct;
            if (away < span) { span = away; nearest = hold; }
          }
          if (nearest) nearest.track.place(0, from);
          else from.copy(rest[0]).multiplyScalar(size).applyQuaternion(nowTurn).add(nowPlace);
          q.setFromAxisAngle(out, -.43 * MathUtils.smoothstep(span, .04 * length, .40 * length));
          b.fromArray(x, 3 * i).sub(from).applyQuaternion(q).add(from).toArray(x, 3 * i);
        }
      }
      v.fill(0);
      for (const bead of beads) { bead.u = bead.node; bead.speed = 0; }
      for (const near of nearest) near.fill(-1);
      weigh();
      stuck = -900;
      turns.forEach((one, i) => one.copy(shapedTurns[i]));
      body.ready = true;
      // Fall through something thick, which leaves no swing behind.
      let calm = 0;
      for (let i = 0; i < 900 && calm < 4; i++) {
        advance(0, .965 - .3 * MathUtils.smoothstep(i, 500, 900), 3);
        if (i % 6) continue;
        twist(2);
        let most = 0;
        for (let j = 0; j < 3 * n; j++) most = Math.max(most, Math.abs(v[j]));
        for (const { speed } of beads) most = Math.max(most, Math.abs(speed));
        calm = most < .001 ? calm + 1 : 0;
      }
      v.fill(0);
      for (const bead of beads) bead.speed = 0;
      stuck = 0;
      twist(6);
      body.write(0);
    },
    next(dt) {
      frame++;
      turned[2].copy(turned[1]); turned[1].copy(turned[0]);
      look();
      base.next(dt);
      for (const { track } of held) track.next(dt);
      const [now, last, first] = base.p, [h, k] = base.frames;
      q.copy(turned[0]).multiply(turn.copy(turned[1]).invert());
      // A jump to another place is a cut. The chain goes along as it is.
      if (now.distanceTo(last) > Math.max(.3, 12 * dt)) {
        for (let i = 0; i < n; i++) {
          a.fromArray(x, 3 * i).sub(last).applyQuaternion(q).add(now).toArray(x, 3 * i);
          a.fromArray(v, 3 * i).applyQuaternion(q).toArray(v, 3 * i);
          turns[i].premultiply(q);
        }
        base.cut();
        turned[1].copy(turned[0]); turned[2].copy(turned[0]);
        for (const { track } of held) track.cut();
        return;
      }
      // A jolt harder than links can follow in such small steps, as when a figure
      // goes from one pose to the next at once: the chain takes over the new speed.
      turn.copy(turned[2]).multiply(inverseTurn.copy(turned[1]).invert());
      let most = 0;
      for (let i = 0; i < n; i++) {
        from.fromArray(x, 3 * i);
        a.copy(from).sub(last).applyQuaternion(q).add(now).sub(from).divideScalar(h);
        if (k) a.add(b.copy(from).sub(last).applyQuaternion(turn).add(first).sub(from).divideScalar(k));
        most = Math.max(most, a.length());
        a.toArray(moves, 3 * i);
      }
      if (most < 2.5) return;
      for (let j = 0; j < 3 * n; j++) v[j] += moves[j];
      base.straighten();
      turned[2].copy(q.invert()).multiply(turned[1]);
      for (const { track } of held) track.straighten();
    },
    step(t) { advance(t, Math.exp(-damping * step), 2); },
    write(ahead) {
      if (ahead >= 0 && base.frames[0]) twist(1);
      for (let j = 0; j < 3 * n; j++) shown[j] = x[j] + ahead * v[j];
      if (weight < 1) blend();
      inverse.copy(anchor.matrixWorld).invert();
      q.copy(turned[0]).invert();
      for (let i = 0; i < n; i++) {
        const now = shownTurns[i].copy(turns[i]);
        if (weight < 1) now.slerpQuaternions(shapedTurns[i], turns[i], weight);
        const object = targets[i];
        if (!object) continue;
        object.quaternion.copy(q).multiply(now);
        object.position.copy(rest[i]).applyQuaternion(object.quaternion).negate().add(a.fromArray(shown, 3 * i).applyMatrix4(inverse));
        object.updateMatrix();
        object.matrixWorld.multiplyMatrices(anchor.matrixWorld, object.matrix);
      }
    },
    basis,
    save: () => ({ stretch: body.stretch, steady, x: [...x], v: [...v], turns: turns.map(one => one.toArray()), turned: turned.map(one => one.toArray()), beads: beads.map(({ u, speed }) => [u, speed]), nearest: nearest.map(near => [...near]), tracks: [base, ...held.map(h => h.track)].map(({ p, frames }) => ({ p: p.map(one => one.toArray()), frames: [...frames] })) }),
    load(state) {
      frame++;
      x.set(state.x); v.set(state.v);
      steady = state.steady;
      beads.forEach((bead, i) => { [bead.u, bead.speed] = state.beads[i]; });
      nearest.forEach((near, k) => near.set(state.nearest[k]));
      weigh();
      state.turns.forEach((one, i) => turns[i].fromArray(one));
      state.turned.forEach((one, i) => turned[i].fromArray(one));
      [base, ...held.map(h => h.track)].forEach((track, k) => { state.tracks[k].p.forEach((one, i) => track.p[i].fromArray(one)); track.frames.splice(0, 2, ...state.tracks[k].frames); });
      body.ready = true;
    },
  };
  return body;
}
