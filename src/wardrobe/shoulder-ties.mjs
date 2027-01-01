// What ties the clothes round a shoulder to the net of shoulder-shell.mjs: for
// each stitch the places it has in the frames of the net near it. As there, all
// of it is one function that a worker can be made of.
import { placeKey } from '../geometry.mjs';
import { crewOf } from '../shared/crew.mjs';
import { shoulderWork } from './shoulder-shell.mjs';

function tieWork({ around, pick, smoothstep }) {
  const { min, max, abs, floor, round, hypot, sqrt } = Math, none = [];

  // Points and faces as three.js has them, with the same rounding.
  class Vector3 {
    constructor() { this.set(0, 0, 0); }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy({ x, y, z }) { return this.set(x, y, z); }
    fromArray(from, k) { return this.set(from[k], from[k + 1], from[k + 2]); }
    toArray(to, k) { to[k] = this.x; to[k + 1] = this.y; to[k + 2] = this.z; return to; }
    sub({ x, y, z }) { return this.set(this.x - x, this.y - y, this.z - z); }
    subVectors(a, b) { return this.set(a.x - b.x, a.y - b.y, a.z - b.z); }
    crossVectors(a, b) { return this.set(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
    addScaledVector({ x, y, z }, s) { return this.set(this.x + x * s, this.y + y * s, this.z + z * s); }
    multiplyScalar(s) { return this.set(this.x * s, this.y * s, this.z * s); }
    dot({ x, y, z }) { return this.x * x + this.y * y + this.z * z; }
    distanceToSquared({ x, y, z }) { const a = this.x - x, b = this.y - y, c = this.z - z; return a * a + b * b + c * c; }
    distanceTo(to) { return sqrt(this.distanceToSquared(to)); }
  }
  const ab = new Vector3(), ac = new Vector3(), bc = new Vector3(), to = new Vector3(), cross = new Vector3();
  class Triangle {
    constructor() { this.a = new Vector3(); this.b = new Vector3(); this.c = new Vector3(); }
    load(from, index, k) { this.a.fromArray(from, 3 * index[k]); this.b.fromArray(from, 3 * index[k + 1]); this.c.fromArray(from, 3 * index[k + 2]); }
    getMidpoint(out) { const { a, b, c } = this; return out.set(a.x + b.x + c.x, a.y + b.y + c.y, a.z + b.z + c.z).multiplyScalar(1 / 3); }
    getArea() { return sqrt(cross.crossVectors(ab.subVectors(this.c, this.b), ac.subVectors(this.a, this.b)).dot(cross)) * .5; }
    getNormal(out) {
      out.crossVectors(ab.subVectors(this.c, this.b), ac.subVectors(this.a, this.b));
      const square = out.dot(out);
      return square > 0 ? out.multiplyScalar(1 / sqrt(square)) : out.set(0, 0, 0);
    }
    getBarycoord(p, out) {
      ac.subVectors(this.c, this.a); ab.subVectors(this.b, this.a); to.subVectors(p, this.a);
      const cc = ac.dot(ac), cb = ac.dot(ab), cp = ac.dot(to), bb = ab.dot(ab), bp = ab.dot(to), whole = cc * bb - cb * cb;
      if (whole === 0) return out.set(0, 0, 0);
      const u = (bb * cp - cb * bp) * (1 / whole), v = (cc * bp - cb * cp) * (1 / whole);
      return out.set(1 - u - v, v, u);
    }
    // Ericson, Real-Time Collision Detection, 5.1.5.
    closestPointToPoint(p, out) {
      const { a, b, c } = this;
      ab.subVectors(b, a); ac.subVectors(c, a);
      const d1 = ab.dot(to.subVectors(p, a)), d2 = ac.dot(to);
      if (d1 <= 0 && d2 <= 0) return out.copy(a);
      const d3 = ab.dot(to.subVectors(p, b)), d4 = ac.dot(to);
      if (d3 >= 0 && d4 <= d3) return out.copy(b);
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0 && d1 - d3 > 0) return out.copy(a).addScaledVector(ab, d1 / (d1 - d3));
      const d5 = ab.dot(to.subVectors(p, c)), d6 = ac.dot(to);
      if (d6 >= 0 && d5 <= d6) return out.copy(c);
      const vb = d5 * d2 - d1 * d6;
      if (vb <= 0 && d2 >= 0 && d6 <= 0) return out.copy(a).addScaledVector(ac, d2 / (d2 - d6));
      const va = d3 * d6 - d5 * d4;
      if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return out.copy(b).addScaledVector(bc.subVectors(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6)));
      const whole = 1 / (va + vb + vc);
      return out.copy(a).addScaledVector(ab, vb * whole).addScaledVector(ac, vc * whole);
    }
  }

  // The stitches beside each one of a net, and those in each cell of space.
  function lattice({ points, index }) {
    const beside = around(index, points.length / 3), cells = new Map(), cell = v => floor(v / .05) + 512;
    for (let v = 0; v < beside.length; v++) {
      const key = (cell(points[3 * v]) * 1024 + cell(points[3 * v + 1])) * 1024 + cell(points[3 * v + 2]);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(v);
    }
    return { beside, cells, cell };
  }

  // Tie points of the cut to the net round them, given their normals.
  function* tie(P, lit, { points, index, pit, seam, beside, cells, hold, slip, low, side, deep, tight, slope, normal, first, second }) {
    const size = hold.length, step = new Int32Array(size).fill(-1), reach = .05, cell = v => floor(v / reach) + 512;
    const apart = new Float64Array(size), found = new Int32Array(size), reached = new Int32Array(size), ring = new Int32Array(size);
    const faces = beside.map(() => []), wall = new Triangle(), spot = new Vector3(), foot = new Vector3(), best = new Vector3(), flat = new Vector3(), out = new Vector3(), lean = new Vector3();
    for (let k = 0; k < index.length; k++) faces[index[k]].push(k - k % 3);
    let wide = 0;
    for (let k = 0; k < points.length; k += 3) wide = max(wide, side * points[k]);
    const ids = [], starts = [0], near = [], w = [], place = [], held = [], fade = [], drop = [], band = [], shade = [], inner = [], slips = [], creased = [], flush = [];
    for (let i = 0; i < P.length / 3; i++) {
      if (i % 1000 === 999) yield;
      const x = P[3 * i], y = max(low, P[3 * i + 1]), z = P[3 * i + 2];
      if (side * x <= 0) continue;
      // What hangs below the net follows its hem, less and less. Both sides
      // share the middle, which stays.
      const keep = (1 - smoothstep(low - P[3 * i + 1], 0, .45)) * smoothstep(side * x, 0, .04);
      if (!keep) continue;
      const a = cell(x), b = cell(y), c = cell(z);
      let many = 0, o = -1;
      // A hood stands further off, and the edge of an open front that hangs from the bust further still. Nothing
      // is looked for so far beside the net, where the sleeve goes on without it.
      const rows = side * x > wide ? 3 : 5;
      for (let far = 1; far < rows && !(many > 9); far++) {
        many = 0;
        for (let u = a - far; u <= a + far; u++) for (let v = b - far; v <= b + far; v++) for (let t = c - far; t <= c + far; t++) for (const n of cells.get((u * 1024 + v) * 1024 + t) ?? none) {
          const dx = points[3 * n] - x, dy = points[3 * n + 1] - y, dz = points[3 * n + 2] - z, d = dx * dx + dy * dy + dz * dz;
          if (d >= (far * reach) ** 2) continue;
          found[many++] = n;
          apart[n] = d;
          if (o < 0 || d < apart[o]) o = n;
        }
      }
      // Past the end of the net the nearest stitch is one that never moves. The
      // middle does not move either, but what lies beside it leads up to it.
      if (many < 3 || hold[o] > .999 && abs(points[3 * o]) > .02) continue;
      const origin = o;
      o *= 3;
      const off = (x - points[o]) * normal[o] + (y - points[o + 1]) * normal[o + 1] + (z - points[o + 2]) * normal[o + 2];
      // Only stitches a short way along the cloth, not the sleeve beside it.
      const drawn = tight[origin], most = 10 + round(30 * max(drawn, smoothstep(abs(off), .015, .04)));
      let last = 1;
      step[reached[0] = origin] = i;
      for (let hop = 0, from = 0; hop < (most > 10 ? 8 : 4); hop++) for (const end = last; from < end; from++) {
        for (const m of beside[reached[from]]) if (step[m] !== i) { step[m] = i; reached[last++] = m; }
      }
      // The nearest of them. The edge of a neckline is turned in and faces the
      // other way.
      const edge = deep[origin] < .09;
      let rings = 0;
      for (let k = 0; k < many; k++) {
        const n = found[k];
        if (step[n] !== i || !(edge && deep[n] < .09) && normal[3 * n] * normal[o] + normal[3 * n + 1] * normal[o + 1] + normal[3 * n + 2] * normal[o + 2] <= .2) continue;
        if (rings === most && apart[n] >= apart[ring[rings - 1]]) continue;
        let at = rings < most ? rings++ : rings - 1;
        for (; at && apart[ring[at - 1]] > apart[n]; at--) ring[at] = ring[at - 1];
        ring[at] = n;
      }
      const far = max(0, apart[ring[rings - 1]] - off * off) * 1.001 + 1e-9, begin = w.length;
      let total = 0, h = 0, inside = 0, loose = 0, free = 0;
      for (let k = 0; k < rings; k++) { const n = ring[k], e = (1 - max(0, apart[n] - off * off) / far) ** 2; near.push(3 * n); w.push(e); total += e; h += e * hold[n]; }
      if (h / total > .999) { near.length = w.length = begin; continue; }
      // A stitch in a crease leans both ways, and what is told by its frame
      // would stick out where the arm opens the crease. Go by the nearest face
      // in the armpit. The seams of a quilt stay as they are.
      let bent = 0;
      for (let k = 0; k < rings; k++) { const n = 3 * ring[k]; bent += w[begin + k] / total * (1 - normal[n] * normal[o] - normal[n + 1] * normal[o + 1] - normal[n + 2] * normal[o + 2]); }
      const crease = edge ? 0 : smoothstep(bent, .02, .08) * (1 - smoothstep(hypot(x - pit.x, y - pit.y), .06, .10));
      // A raised arm draws the cloth round the armpit smooth. What gathers it in
      // the pattern, such as the groove of the seam, goes flat on the net.
      let even = edge ? 0 : 1 - smoothstep(hypot(x - pit.x, y - pit.y), .09, .15);
      if (even) even *= 1 - smoothstep(seam.reduce((d, n) => min(d, hypot(points[3 * n] - x, points[3 * n + 1] - y, points[3 * n + 2] - z)), 1), .03, .06);
      let least = Infinity, on = -1;
      if (crease) {
        spot.set(x, y, z);
        out.fromArray(lit, 3 * i);
        for (let k = 0; k < rings; k++) for (const f of faces[ring[k]]) {
          wall.load(points, index, f);
          if (wall.getNormal(flat).dot(out) < 0) continue;
          const d = wall.closestPointToPoint(spot, foot).distanceToSquared(spot);
          if (d < least) { least = d; on = f; best.copy(foot); }
        }
      }
      const faced = on < 0 ? 0 : crease;
      let lx = 0, ly = 0, lz = 0;
      for (let e = begin; e < w.length; e++) {
        const k = near[e];
        w[e] /= total;
        loose += w[e] * tight[k / 3];
        free += w[e] * slip[k / 3];
        const dx = x - points[k], dy = y - points[k + 1], dz = z - points[k + 2];
        const p = dx * first[k] + dy * first[k + 1] + dz * first[k + 2], q = dx * second[k] + dy * second[k + 1] + dz * second[k + 2];
        place.push(p, q, dx * normal[k] + dy * normal[k + 1] + dz * normal[k + 2]);
        inside += w[e] * (deep[k / 3] + slope[2 * k / 3] * p + slope[2 * k / 3 + 1] * q);
        const a = lit[3 * i], b = lit[3 * i + 1], c = lit[3 * i + 2];
        w[e] *= 1 - faced;
        lx += w[e] * (a * first[k] + b * first[k + 1] + c * first[k + 2]); ly += w[e] * (a * second[k] + b * second[k + 1] + c * second[k + 2]); lz += w[e] * (a * normal[k] + b * normal[k + 1] + c * normal[k + 2]);
      }
      if (faced) {
        wall.load(points, index, on);
        wall.getBarycoord(best, foot);
        // The normal of the cut leans as the crease did, so take that of the net.
        const away = spot.sub(best).dot(wall.getNormal(flat)), plain = faced * smoothstep(out.dot(flat), .1, .5);
        lean.copy(out).multiplyScalar(1 - plain);
        lz += plain;
        [foot.x, foot.y, foot.z].forEach((share, j) => {
          const k = 3 * index[on + j], s = faced * share, a = lean.x, b = lean.y, c = lean.z;
          near.push(k); w.push(s); place.push(0, 0, away);
          lx += s * (a * first[k] + b * first[k + 1] + c * first[k + 2]); ly += s * (a * second[k] + b * second[k + 1] + c * second[k + 2]); lz += s * (a * normal[k] + b * normal[k + 1] + c * normal[k + 2]);
        });
      }
      const long = 1 / (hypot(lx, ly, lz) || 1);
      // What lies thick on the back, as a hood does, moves along but does not
      // tilt. The neckline and a collar on it go with the skin.
      // An open front stands off as well, and its edge runs on down to the waist without a step.
      const top = smoothstep(y, low + .06, low + .26), mix = share => 1 - top * (1 - share);
      const within = mix(smoothstep(inside, -.01, .04)), lies = mix((1 - smoothstep(abs(off), .02, .045)) * (1 - smoothstep(loose, 0, .3))), worn = within * lies;
      ids.push(i); starts.push(w.length); held.push(h / total); fade.push(P[3 * i + 1] < low ? -keep : keep * worn); drop.push(smoothstep(low - P[3 * i + 1], 0, .03));
      band.push(within * (1 - lies) * smoothstep(side * x, 0, .04));
      shade.push(lx * long, ly * long, lz * long); inner.push(lz < 0 && inside < .09); slips.push(P[3 * i + 1] < low ? 0 : keep * worn * free); creased.push(crease); flush.push(even);
    }
    return { ids: Uint32Array.from(ids), starts: Uint32Array.from(starts), near: Uint32Array.from(near), w: Float64Array.from(w), place: Float64Array.from(place),
      held: Float64Array.from(held), fade: Float64Array.from(fade), drop: Float64Array.from(drop), band: Float64Array.from(band), shade: Float64Array.from(shade), inner: Uint8Array.from(inner), creased: Float32Array.from(creased), flush: Float32Array.from(flush), slips: Float64Array.from(slips), points: pick(P, ids), light: pick(lit, ids) };
  }
  // Two sides of the cloth meet in the crease of the armpit, and a stitch there
  // may hold on to the wrong one. These are the stitches with those around each,
  // the nearest counting most, so that they can keep their order.
  function knots({ ids, points, creased }, { index }) {
    const first = new Map(), slot = new Map(), near = new Map(), twins = new Map(), at = (n, m) => hypot(points[3 * n] - points[3 * m], points[3 * n + 1] - points[3 * m + 1], points[3 * n + 2] - points[3 * m + 2]);
    ids.forEach((i, n) => {
      const key = placeKey(points, n);
      if (!first.has(key)) { first.set(key, n); twins.set(n, []); }
      slot.set(i, first.get(key));
      twins.get(first.get(key)).push(n);
    });
    const faces = [];
    for (let k = 0; k < index.length; k += 3) {
      const face = [0, 1, 2].map(j => slot.get(index[k + j]));
      if (!face.includes(undefined) && new Set(face).size === 3) faces.push(...face);
    }
    for (let k = 0; k < index.length; k++) {
      const a = slot.get(index[k]), b = slot.get(index[k - k % 3 + (k + 1) % 3]);
      if (a === undefined || b === undefined || a === b) continue;
      for (const [n, m] of [[a, b], [b, a]]) if (creased[n]) near.set(n, (near.get(n) ?? new Map()).set(m, 1 / max(.001, at(n, m))));
    }
    return { faces, beside: around(faces, ids.length), twins, loose: [...near].map(([n, around]) => {
      const sum = [...around.values()].reduce((a, b) => a + b);
      return { all: twins.get(n), near: [...around.keys()], w: [...around.values()].map(w => w / sum), share: .7 * min(1, 3 * creased[n]) };
    }) };
  }
  function* feet(part, top, { cut: P, index }, work) {
    const { inner, ids } = top, slot = new Int32Array(P.length / 3).fill(-1);
    ids.forEach((i, n) => { slot[i] = n; });
    // A face over the middle has corners that stay where they are.
    const still = [], corner = i => slot[i] < 0 ? slot[i] = ids.length + still.push(i) - 1 : slot[i];
    const size = .02, near = .015, cell = v => floor(v / size) + 512, cells = new Map(), face = new Triangle(), p = new Vector3(), q = new Vector3(), best = new Vector3();
    const middle = new Float32Array(4 * index.length / 3);
    for (let k = 0; k < index.length; k += 3) {
      if (slot[index[k]] < 0 && slot[index[k + 1]] < 0 && slot[index[k + 2]] < 0) continue;
      if ([0, 1, 2].some(j => inner[slot[index[k + j]]])) continue;
      face.load(P, index, k);
      if (face.getArea() < 1e-9) continue;
      face.getMidpoint(q).toArray(middle, 4 * k / 3);
      middle[4 * k / 3 + 3] = max(q.distanceTo(face.a), q.distanceTo(face.b), q.distanceTo(face.c)) + 1e-6;
      const [low, high] = [min, max].map(f => ['x', 'y', 'z'].map(a => cell(f(face.a[a], face.b[a], face.c[a]) + (f === min ? -near : near))));
      for (let x = low[0]; x <= high[0]; x++) for (let y = low[1]; y <= high[1]; y++) for (let z = low[2]; z <= high[2]; z++) {
        const key = (x * 1024 + y) * 1024 + z;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(k);
      }
    }
    const on = [], corners = [], shares = [], much = [], off = [];
    yield;
    for (let n = 0; n < part.ids.length; n++) {
      if (n % 1000 === 999) yield;
      p.fromArray(part.points, 3 * n);
      let least = near, found = -1;
      if (part !== top || inner[n]) for (const k of cells.get((cell(p.x) * 1024 + cell(p.y)) * 1024 + cell(p.z)) ?? none) {
        const m = 4 * k / 3;
        if ((middle[m] - p.x) ** 2 + (middle[m + 1] - p.y) ** 2 + (middle[m + 2] - p.z) ** 2 > (least + middle[m + 3]) ** 2) continue;
        face.load(P, index, k);
        const d = face.closestPointToPoint(p, q).distanceTo(p);
        if (d < least) { least = d; found = k; best.copy(q); }
      }
      if (found < 0) { on.push(9, 9, 9); corners.push(0, 0, 0); shares.push(0, 0, 0); much.push(0); off.push(0); continue; }
      face.load(P, index, found);
      face.getBarycoord(best, q);
      on.push(best.x, best.y, best.z); corners.push(...[0, 1, 2].map(j => corner(index[found + j]))); shares.push(q.x, q.y, q.z); much.push(1 - smoothstep(least, .4 * near, near)); off.push(p.sub(best).dot(face.getNormal(q)));
    }
    return { ...yield* tie(on, new Float64Array(on.length), work), corners, shares, much, off, still: pick(P, still), stays: Uint32Array.from(still) };
  }
  // Every mesh of a level, as it was cut, tied to the net. The faces of the
  // shell, which is the first, cut across its curves, so what is sewn to the
  // shell follows those faces.
  function* ties({ net, meshes }) {
    const work = { ...net, ...lattice(net) }, parts = [];
    for (const { cut, lit } of meshes) parts.push(yield* tie(cut, lit, work));
    const [top] = parts;
    top.knots = knots(top, meshes[0]);
    // An edge that is turned in is sewn to the outside of the shell.
    if (top.ids.length) for (const part of parts) part.foot = yield* feet(part, top, meshes[0], work);
    return parts;
  }
  function solve(level) {
    const work = ties(level);
    let step;
    do step = work.next(); while (!step.done);
    return step.value;
  }
  return { lattice, ties, solve };
}
export const { lattice, ties } = tieWork(shoulderWork());
export const tieCrew = crewOf(tieWork, shoulderWork);
