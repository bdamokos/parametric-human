// The cloth from the neck to the middle of the upper arm and down the side of
// the body, solved as one sheet while the arm is raised. It keeps its length:
// the side panel is drawn up, the armpit stretches into a web, and what is
// spare above the shoulder stands up in rolls beside the neck.
import { MathUtils } from 'three';

const { smoothstep, clamp } = MathUtils;
const { sqrt, hypot, floor, min, max, abs, exp } = Math;

// How a cloth takes a raised arm. Lengths are in metres.
//
// give    how much longer it gets under tension
// spring  how firmly it goes back to its length before that
// squash  how firmly it keeps its length when pushed together
// fold    how near two stitches either side of a third may come, as a share
//         of their distance in the cut, and firm how strongly it insists
// thick   what is sewn behind its outer face
// gap     how near two folds may lie
// puff    how much the filling pushes it out while the arm goes up
const cloth = values => ({ give: .02, spring: 0, squash: .5, fold: .9, firm: .2, thick: .006, gap: .014, puff: 1, ...values });
const shirting = cloth({ give: .015, squash: .5, fold: .8, firm: .08, thick: .003, gap: .011 });
const knit = cloth({ give: .16, spring: .15, squash: .22, fold: .93, firm: .3, thick: .005, gap: .013 });
const suiting = cloth({ fold: .9, firm: .2, thick: .008 });
const melton = cloth({ give: .015, fold: .95, firm: .45, thick: .011, gap: .018 });
const quilt = cloth({ give: .015, squash: .4, fold: .92, firm: .3, thick: .014, gap: .020, puff: 3 });
const denim = cloth({ give: .01, fold: .88, firm: .2, thick: .005 });
const cloths = { oxford: shirting, crepe: shirting, satin: shirting, linen: shirting, cotton: knit, pique: knit, knit, rib: knit, wool: knit,
  cashmere: knit, fleece: knit, hopsack: suiting, tweed: suiting, twill: suiting, canvas: denim, melton, denim, leather: denim, nylon: shirting };
export const shoulderCloth = ({ weave, slot }) => slot === 'outerwear' && weave === 'nylon' ? quilt : cloths[weave] ?? cloth();

const raise = 40, falls = 50, rate = 300;

// Skin a list of points or directions with a set of joint transforms. Joints
// without one stay with the chest.
export function skinned({ skinIndex, skinWeight }, ids) {
  const starts = new Uint32Array(ids.length + 1), joints = [], shares = [];
  ids.forEach((i, n) => {
    for (let j = 4 * i; j < 4 * i + 4; j++) if (skinWeight.array[j]) { joints.push(skinIndex.array[j]); shares.push(skinWeight.array[j]); }
    starts[n + 1] = joints.length;
  });
  const link = Uint16Array.from(joints), share = Float64Array.from(shares);
  return (frames, from, out, turn = false) => {
    for (let n = 0, k = 0; n < ids.length; n++, k += 3) {
      const x = from[k], y = from[k + 1], z = from[k + 2];
      let a = 0, b = 0, c = 0;
      for (let j = starts[n]; j < starts[n + 1]; j++) {
        const e = frames.get(link[j]), w = share[j];
        if (!e) { a += w * x; b += w * y; c += w * z; continue; }
        a += w * (e[0] * x + e[3] * y + e[6] * z); b += w * (e[1] * x + e[4] * y + e[7] * z); c += w * (e[2] * x + e[5] * y + e[8] * z);
        if (!turn) { a += w * e[9]; b += w * e[10]; c += w * e[11]; }
      }
      out[k] = a; out[k + 1] = b; out[k + 2] = c;
    }
    return out;
  };
}

export const pick = (from, ids) => Float64Array.from({ length: 3 * ids.length }, (_, k) => from[3 * ids[floor(k / 3)] + k % 3]);

// Neighbours of each vertex, by the edges of the faces.
export function around(index, count) {
  const near = Array.from({ length: count }, () => new Set());
  for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
    const a = index[k + j], b = index[k + (j + 1) % 3];
    if (a !== b) { near[a].add(b); near[b].add(a); }
  }
  return near.map(set => [...set]);
}

// Threads along the edges, and spans over them that resist a sharp fold.
function weave(points, index, free, { give, squash, fold, firm, spring }) {
  const count = free.length, edges = new Map(), ends = [], limits = [];
  const span = (a, b) => hypot(points[3 * a] - points[3 * b], points[3 * a + 1] - points[3 * b + 1], points[3 * a + 2] - points[3 * b + 2]);
  for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
    const a = index[k + j], b = index[k + (j + 1) % 3], c = index[k + (j + 2) % 3], key = min(a, b) * count + max(a, b);
    if (!edges.has(key)) edges.set(key, [a, b]);
    edges.get(key).push(c);
  }
  const link = (a, b, least, most, press, pull) => {
    const w = free[a] + free[b], length = span(a, b);
    if (!w || !length) return;
    ends.push(3 * a, 3 * b);
    limits.push(length * least, length * most, press, pull, free[a] / w, free[b] / w, most < 2 ? spring : 0);
  };
  const seen = new Set();
  for (const [a, b, c, d] of edges.values()) {
    // The longest side of both faces runs across the grain.
    const length = span(a, b), bias = d !== undefined && length > max(span(a, c), span(b, c), span(a, d), span(b, d)) - 1e-6;
    if (bias) link(a, b, .85, 1.16 + give, .5 * squash, .35);
    else link(a, b, 1, 1 + give, squash, .9);
    if (d !== undefined) link(c, d, bias ? fold - .12 : fold, 9, firm, 0);
  }
  const near = around(index, count);
  for (let v = 0; v < count; v++) for (const a of near[v]) for (const b of near[v]) {
    if (a >= b || seen.has(a * count + b)) continue;
    const across = span(a, b);
    if (across < .985 * (span(a, v) + span(v, b))) continue;
    seen.add(a * count + b);
    link(a, b, fold, 9, firm, 0);
  }
  return { ends: Uint32Array.from(ends), limits: Float64Array.from(limits) };
}

// points are the cut in the chest's axes, hold how firmly each stitch stays
// where skinning alone would put it, collar how near it is to the neckline,
// body the skin it was cut over, and lift how much of the rise of the armpit
// each stitch of the side panel shares.
export function shoulderShell({ points, index, skin, hold, collar, lift, body, fabric }) {
  // A stitch that is held yields less to its neighbours.
  const count = points.length, size = count / 3, free = Float64Array.from(hold, h => h > .999 ? 0 : 1 - .96 * h);
  const { ends, limits } = weave(points, index, free, fabric), near = around(body.index, body.points.length / 3), beside = around(index, size);
  // Pair each stitch with the skin under it, and keep the room it was cut
  // with up to the thickness of its layers.
  const under = new Int32Array(size), room = new Float64Array(size);
  for (let n = 0; n < size; n++) {
    let best = Infinity;
    for (let b = 0; b < body.points.length; b += 3) {
      const d = (points[3 * n] - body.points[b]) ** 2 + (points[3 * n + 1] - body.points[b + 1]) ** 2 + (points[3 * n + 2] - body.points[b + 2]) ** 2;
      if (d < best) { best = d; under[n] = b / 3; }
    }
    const b = 3 * under[n];
    let d = 0;
    for (let c = 0; c < 3; c++) d += (points[3 * n + c] - body.points[b + c]) * body.normals[b + c];
    room[n] = clamp(.9 * d, .002, fabric.thick);
  }
  // Skinning bunches the neckline where a collarbone rises. A collar is one
  // band, so let its stitches share their moves with those beside them.
  const ring = [...hold.keys()].filter(n => collar[n] > 0), share = new Float64Array(3 * ring.length);
  function settle(home) {
    for (let pass = 0; pass < 24; pass++) {
      ring.forEach((n, r) => {
        for (let a = 0; a < 3; a++) {
          let sum = 0;
          for (const m of beside[n]) sum += home[3 * m + a] - points[3 * m + a];
          share[3 * r + a] = sum / beside[n].length + points[3 * n + a] - home[3 * n + a];
        }
      });
      ring.forEach((n, r) => { for (let a = 0; a < 3; a++) home[3 * n + a] += collar[n] * share[3 * r + a]; });
    }
  }
  // Taut cloth hangs from the armpit. A pull travels one stitch at a time in
  // the loop below, so raise the side panel as a whole.
  const panel = [...lift.keys()].filter(n => lift[n] > 0), crest = panel.filter(n => lift[n] > .999);
  const { gap } = fabric, apart = (1.5 * gap) ** 2;

  // Gives nothing when the sheet cannot be cleared, unless it is the last try.
  return function* solve(path, last) {
    const now = points.slice(), home = points.slice(), before = points.slice(), old = points.slice(), speed = new Float64Array(count), normal = new Float64Array(count);
    const wall = new Float64Array(body.points.length), out = new Float64Array(body.points.length), at = under.slice();
    const g = 4 / rate ** 2, drag = exp(-8 / rate), most = 1.2 / rate;
    let pairs = [];
    const away = (n, b) => (now[n] - wall[3 * b]) ** 2 + (now[n + 1] - wall[3 * b + 1]) ** 2 + (now[n + 2] - wall[3 * b + 2]) ** 2;
    function clear(seek, rubs) {
      for (let n = 0, i = 0; n < size; n++, i += 3) if (free[n]) {
        if (seek) for (let tries = 4, d = away(i, at[n]); tries--;) {
          let best = at[n];
          for (const b of near[at[n]]) { const e = away(i, b); if (e < d) { d = e; best = b; } }
          if (best === at[n]) break;
          at[n] = best;
        }
        const q = 3 * at[n], depth = room[n] - (now[i] - wall[q]) * out[q] - (now[i + 1] - wall[q + 1]) * out[q + 1] - (now[i + 2] - wall[q + 2]) * out[q + 2];
        if (depth <= 0 || depth > .07) continue;
        now[i] += depth * out[q]; now[i + 1] += depth * out[q + 1]; now[i + 2] += depth * out[q + 2];
        if (!rubs) continue;
        const u = now[i] - old[i], v = now[i + 1] - old[i + 1], w = now[i + 2] - old[i + 2], along = u * out[q] + v * out[q + 1] + w * out[q + 2];
        const x = u - along * out[q], y = v - along * out[q + 1], z = w - along * out[q + 2], grip = min(1, .4 * depth / (hypot(x, y, z) + 1e-9));
        now[i] -= grip * x; now[i + 1] -= grip * y; now[i + 2] -= grip * z;
      }
    }
    // Stitches that lay apart in the cut and have come near each other.
    function meet() {
      const cells = new Map(), reach = 1.6 * gap, cell = v => floor(v / reach) + 512;
      pairs = [];
      for (let n = 0; n < size; n++) {
        const x = cell(now[3 * n]), y = cell(now[3 * n + 1]), z = cell(now[3 * n + 2]);
        for (let a = x - 1; a <= x + 1; a++) for (let b = y - 1; b <= y + 1; b++) for (let c = z - 1; c <= z + 1; c++) {
          for (const m of cells.get((a * 1024 + b) * 1024 + c) ?? []) {
            if (!(free[n] + free[m])) continue;
            const d = (points[3 * n] - points[3 * m]) ** 2 + (points[3 * n + 1] - points[3 * m + 1]) ** 2 + (points[3 * n + 2] - points[3 * m + 2]) ** 2;
            if (d > apart) pairs.push(3 * n, 3 * m);
          }
        }
        const key = (x * 1024 + y) * 1024 + z;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(n);
      }
    }
    function part() {
      for (let e = 0; e < pairs.length; e += 2) {
        const a = pairs[e], b = pairs[e + 1], x = now[b] - now[a], y = now[b + 1] - now[a + 1], z = now[b + 2] - now[a + 2], d = sqrt(x * x + y * y + z * z);
        if (d >= gap || !d) continue;
        const wa = free[a / 3], wb = free[b / 3], w = .8 * (d - gap) / d / (wa + wb);
        now[a] += wa * w * x; now[a + 1] += wa * w * y; now[a + 2] += wa * w * z;
        now[b] -= wb * w * x; now[b + 1] -= wb * w * y; now[b + 2] -= wb * w * z;
      }
    }
    for (let k = 0; k < raise + falls; k++) {
      const falling = k >= raise, passes = falling ? 3 : 5;
      if (!falling) {
        const frames = path((k + 1) / raise);
        before.set(home);
        skin(frames, points, home);
        settle(home);
        body.skin(frames, body.points, wall);
        body.skin(frames, body.normals, out, true);
        for (let q = 0; q < out.length; q += 3) { const l = 1 / (hypot(out[q], out[q + 1], out[q + 2]) || 1); out[q] *= l; out[q + 1] *= l; out[q + 2] *= l; }
        for (let i = 0; i < count; i++) now[i] += home[i] - before[i];
        let rise = 0;
        for (const n of crest) rise += (now[3 * n + 1] - points[3 * n + 1]) / crest.length;
        for (const n of panel) now[3 * n + 1] += .3 * max(0, points[3 * n + 1] + lift[n] * rise - now[3 * n + 1]);
        face(now, index, normal);
      }
      old.set(now);
      const puff = falling ? 0 : 2e-4 * fabric.puff;
      for (let n = 0, i = 0; n < size; n++, i += 3) {
        const pull = free[n] ? .3 * hold[n] ** 2 + .65 * smoothstep(hold[n], .8, .99) : 1;
        for (let a = 0; a < 3; a++) {
          if (free[n] && falling) now[i + a] += clamp(drag * speed[i + a], -most, most) - (a === 1 ? g : 0);
          if (free[n]) now[i + a] += puff * normal[i + a];
          now[i + a] += pull * (home[i + a] - now[i + a]);
        }
      }
      if (k % 3 === 0) meet();
      for (let pass = 0; pass < passes; pass++) {
        // Work through the cloth both ways in turn, or it creeps to one side.
        const total = ends.length / 2, back = k + pass & 1;
        for (let n = 0; n < total; n++) {
          const e = back ? total - 1 - n : n, l = 7 * e, a = ends[2 * e], b = ends[2 * e + 1];
          const x = now[b] - now[a], y = now[b + 1] - now[a + 1], z = now[b + 2] - now[a + 2], length = sqrt(x * x + y * y + z * z);
          const over = length > limits[l + 1] ? limits[l + 3] * (length - limits[l + 1]) : (length < limits[l] ? limits[l + 2] : limits[l + 6]) * (length - limits[l]);
          if (!over) continue;
          const w = over / length, wa = w * limits[l + 4], wb = w * limits[l + 5];
          now[a] += wa * x; now[a + 1] += wa * y; now[a + 2] += wa * z;
          now[b] -= wb * x; now[b + 1] -= wb * y; now[b + 2] -= wb * z;
        }
        part();
        clear(!pass, falling);
      }
      for (let i = 0; i < count; i++) speed[i] = now[i] - old[i];
      if (k % 6 === 5) yield;
    }
    // Where the pose leaves no room the sheet has gone through itself. Let the
    // slack there run out, a little further round each time, until it is clear.
    const loose = new Float64Array(size), mean = new Float64Array(count);
    for (let round = 0; ; round++) {
      const crossed = tangled(now, index);
      if (!crossed.size) return now;
      if (round === 9) return last ? now : null;
      for (const n of crossed) loose[n] = 1;
      const share = min(.95, .75 + .02 * round);
      for (let ring = 0; ring < 2 + round; ring++) for (let n = 0; n < size; n++) for (const m of beside[n]) if (share * loose[m] > loose[n]) loose[n] = share * loose[m];
      for (let pass = 0; pass < 12; pass++) {
        mean.fill(0);
        for (let n = 0; n < size; n++) if (loose[n]) for (const m of beside[n]) for (let a = 0; a < 3; a++) mean[3 * n + a] += now[3 * m + a] / beside[n].length;
        for (let n = 0; n < size; n++) if (loose[n] && free[n]) for (let a = 0; a < 3; a++) now[3 * n + a] += .6 * loose[n] * (1 - .8 * hold[n]) * (mean[3 * n + a] - now[3 * n + a]);
        if (pass % 3 === 2 && round !== 5 && round < 8) clear(true, false);
      }
      yield;
    }
  };
}

// Unit normals of a sheet.
export function face(points, index, out) {
  out.fill(0);
  for (let k = 0; k < index.length; k += 3) {
    const a = 3 * index[k], b = 3 * index[k + 1], c = 3 * index[k + 2];
    const ax = points[a] - points[b], ay = points[a + 1] - points[b + 1], az = points[a + 2] - points[b + 2], cx = points[c] - points[b], cy = points[c + 1] - points[b + 1], cz = points[c + 2] - points[b + 2];
    const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
    for (const v of [a, b, c]) { out[v] += x; out[v + 1] += y; out[v + 2] += z; }
  }
  for (let k = 0; k < out.length; k += 3) { const l = 1 / (hypot(out[k], out[k + 1], out[k + 2]) || 1); out[k] *= l; out[k + 1] *= l; out[k + 2] *= l; }
  return out;
}

// The stitches of all faces that pass through another.
export function tangled(P, index) {
  const faces = index.length / 3, low = new Float64Array(3 * faces), high = new Float64Array(3 * faces), cells = new Map(), cell = v => floor(v / .02) + 512, out = new Set();
  for (let f = 0; f < faces; f++) for (let c = 0; c < 3; c++) {
    const [x, y, z] = [P[3 * index[3 * f] + c], P[3 * index[3 * f + 1] + c], P[3 * index[3 * f + 2] + c]];
    low[3 * f + c] = min(x, y, z); high[3 * f + c] = max(x, y, z);
  }
  // Whether the line from p to q goes through face f.
  function pierces(p, q, f) {
    const a = 3 * index[3 * f], b = 3 * index[3 * f + 1], c = 3 * index[3 * f + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const dx = P[q] - P[p], dy = P[q + 1] - P[p + 1], dz = P[q + 2] - P[p + 2], hx = dy * vz - dz * vy, hy = dz * vx - dx * vz, hz = dx * vy - dy * vx, det = ux * hx + uy * hy + uz * hz;
    if (abs(det) < 1e-16) return false;
    const sx = P[p] - P[a], sy = P[p + 1] - P[a + 1], sz = P[p + 2] - P[a + 2], u = (sx * hx + sy * hy + sz * hz) / det;
    if (u < 0 || u > 1) return false;
    const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux, v = (dx * qx + dy * qy + dz * qz) / det, w = (vx * qx + vy * qy + vz * qz) / det;
    return v >= 0 && u + v <= 1 && w >= 0 && w <= 1;
  }
  for (let f = 0; f < faces; f++) {
    const seen = new Set();
    for (let x = cell(low[3 * f]); x <= cell(high[3 * f]); x++) for (let y = cell(low[3 * f + 1]); y <= cell(high[3 * f + 1]); y++) for (let z = cell(low[3 * f + 2]); z <= cell(high[3 * f + 2]); z++) {
      const key = (x * 1024 + y) * 1024 + z;
      let ring = cells.get(key);
      if (!ring) cells.set(key, ring = []);
      for (const g of ring) {
        if (seen.has(g)) continue;
        seen.add(g);
        let apart = false;
        for (let c = 0; c < 3; c++) if (low[3 * f + c] > high[3 * g + c] || low[3 * g + c] > high[3 * f + c]) apart = true;
        for (let i = 0; i < 9 && !apart; i++) if (index[3 * f + i % 3] === index[3 * g + floor(i / 3)]) apart = true;
        if (apart) continue;
        for (let e = 0; e < 3; e++) if (pierces(3 * index[3 * f + e], 3 * index[3 * f + (e + 1) % 3], g) || pierces(3 * index[3 * g + e], 3 * index[3 * g + (e + 1) % 3], f)) {
          for (let j = 0; j < 3; j++) { out.add(index[3 * f + j]); out.add(index[3 * g + j]); }
          break;
        }
      }
      ring.push(f);
    }
  }
  return out;
}
