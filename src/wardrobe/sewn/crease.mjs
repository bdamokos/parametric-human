// Someone seated who leans forward brings the front of the trunk down on the lap.
// The joints then take the cloth between the two through the thighs, and pushed
// out of them one spot at a time it would come up in the wrong order, with its
// inside to the light. Here each strip of the front goes down with the trunk until
// it meets the cloth that lies on the lap, and from there out over the thighs. The
// slack between the two stays in the crease, out of sight.
import { MathUtils } from 'three';

const { smoothstep, clamp, lerp, DEG2RAD } = MathUtils;
// Strips by their turn about the trunk, in radians, and places along them, in metres.
const wide = 5 * DEG2RAD, most = 85 * DEG2RAD, pitch = .008, near = 4;
// How far the slack sinks in, and how far apart two places of a strip on the lap are at least.
const sunk = .005, least = .002;
// How far cloth has to run forward again to count as turned, and how far above the lap the
// trunk ends. The crease lies at the mean of what each pair of these gives, so that it
// moves in small steps when a fold grows past one of them.
const turned = [.006, .009, .012, .015, .018], above = [-.002, 0, .002, .004, .006];
const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

// `sides` are the two legs, and `sleeve` tells the stitches of an arm. `blended` gives the joints
// of a stitch, and `shift` takes a way in the pose back into the cloth as it was cut.
export function creased({ mesh, rest, cloth }, bones, { top, middle, sides, sleeve, blended, shift }) {
  const cols = 2 * Math.round(most / wide) + 1, ids = [], strips = [], shares = [];
  const turnOf = i => Math.atan2(rest[3 * i], rest[3 * i + 2] - middle);
  let low = top;
  for (let i = 0; i < rest.length / 3; i++) {
    const y = rest[3 * i + 1], share = y < top && !sleeve(i) ? smoothstep(rest[3 * i + 2] - middle, 0, .04) * (1 - smoothstep(Math.abs(turnOf(i)), .8 * most, most)) : 0;
    if (!share) continue;
    ids.push(i);
    strips.push(turnOf(i));
    shares.push(share);
    if (i < cloth) low = Math.min(low, y);
  }
  const rows = Math.ceil((top - low) / pitch) + 1, size = cols * rows;
  // Each place takes the stitches of the cloth next to it. A strip ends at its hem.
  const from = new Int32Array(near * size).fill(-1), part = new Float64Array(near * size), ends = new Int32Array(cols), bins = Array.from({ length: size }, () => []);
  const column = turn => clamp(turn / wide + (cols - 1) / 2, 0, cols - 1), row = y => clamp((top - y) / pitch, 0, rows - 1);
  ids.forEach((i, k) => { if (i < cloth) bins[Math.round(row(rest[3 * i + 1])) * cols + Math.round(column(strips[k]))].push(k); });
  for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
    const found = [];
    for (let u = Math.max(0, r - 2); u <= Math.min(rows - 1, r + 2); u++) for (let v = Math.max(0, c - 1); v <= Math.min(cols - 1, c + 1); v++) for (const k of bins[u * cols + v]) {
      found.push([(row(rest[3 * ids[k] + 1]) - r) ** 2 + (column(strips[k]) - c) ** 2, k]);
    }
    if (!found.length) continue;
    found.sort((a, b) => a[0] - b[0]).length = Math.min(near, found.length);
    const sum = found.reduce((all, [d]) => all + 1 / (d + .05), 0);
    found.forEach(([d, k], n) => { from[near * (r * cols + c) + n] = k; part[near * (r * cols + c) + n] = 1 / (d + .05) / sum; });
    if (ends[c] === r - 1 || !r) ends[c] = r;
  }
  const { skinIndex: { array: joints }, skinWeight: { array: weights } } = mesh.geometry.attributes, spots = [0, 1].map(() => new Float64Array(3 * ids.length));
  const hung = new Float64Array(3 * size), laid = new Float64Array(3 * size), aims = new Float64Array(3 * size), turnsIn = new Float64Array(cols), comesOut = new Float64Array(cols), old = new Float64Array(cols), start = [0, 0, 0], stop = [0, 0, 0], way = [0, 0, 0];
  function read(out, spots) {
    const p = mesh.geometry.attributes.position.array;
    for (let k = 0; k < ids.length; k++) {
      const i = ids[k], m = blended(bones, joints, weights, i), x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
      for (let a = 0; a < 3; a++) spots[3 * k + a] = m[a] * x + m[3 + a] * y + m[6 + a] * z + m[9 + a];
    }
    out.fill(0);
    for (let n = 0; n < from.length; n++) if (from[n] >= 0) for (let a = 0; a < 3; a++) out[3 * Math.floor(n / near) + a] += part[n] * spots[3 * from[n] + a];
  }
  const along = (list, c, s, way) => {
    const r = Math.min(Math.floor(s), rows - 2), f = s - r, j = 3 * (r * cols + c), k = j + 3 * cols;
    let sum = 0;
    for (let a = 0; a < 3; a++) sum += way[a] * lerp(list[j + a], list[k + a], f);
    return sum;
  };
  // Even over the strips beside each other, which keeps the crease in one line. It takes
  // in the fold of each strip and of those beside it, or some of that would show.
  function ease(list, pick) {
    old.set(list);
    for (let c = 0; c < cols; c++) list[c] = pick(...old.subarray(Math.max(0, c - 2), c + 3));
    for (let pass = 0; pass < 3; pass++) {
      old.set(list);
      for (let c = 0; c < cols; c++) list[c] = .25 * old[Math.max(0, c - 1)] + .5 * old[c] + .25 * old[Math.min(cols - 1, c + 1)];
    }
  }
  // Which way the thighs run, and straight up from them in the frame of the pelvis.
  const { pelvis } = sides[0], ahead = [0, 0, 0], up = [0, 0, 0];
  function unit(list) { const long = Math.hypot(...list) || 1; list.forEach((v, a) => { list[a] = v / long; }); }
  function turn() {
    ahead.forEach((_, a) => { ahead[a] = sides.reduce((sum, { thigh, down: [x, y, z] }) => sum + bones[thigh + a] * x + bones[thigh + 3 + a] * y + bones[thigh + 6 + a] * z, 0); });
    unit(ahead);
    const rise = ahead.reduce((sum, v, a) => sum + v * bones[pelvis + 3 + a], 0);
    ahead.forEach((v, a) => { up[a] = bones[pelvis + 3 + a] - rise * v; });
    unit(up);
  }
  return {
    // The cloth as the joints and the folds of the trunk leave it.
    before() { read(hung, spots[0]); },
    // Once it lies on the lap.
    after(much) {
      turn();
      read(laid, spots[1]);
      aims.set(laid);
      turnsIn.fill(0);
      comesOut.fill(0);
      for (let c = 0; c < cols; c++) for (const enough of turned) {
        const end = ends[c];
        // On the lap the cloth runs back from the hem to where it turns, small folds aside.
        let back = end, rear = Infinity;
        for (let r = end; r > 0; r--) {
          const at = along(laid, c, r, ahead);
          if (at < rear) { rear = at; back = r; }
          else if (at > rear + enough) break;
        }
        // How high the lap is at a place, and level behind the last of it.
        const height = z => {
          if (z <= rear) return along(laid, c, back, up);
          for (let r = back; r < end; r++) {
            const a = along(laid, c, r, ahead), b = along(laid, c, r + 1, ahead);
            if (z <= b) return lerp(along(laid, c, r, up), along(laid, c, r + 1, up), (z - a) / Math.max(1e-6, b - a));
          }
          return -Infinity;
        };
        const over = s => along(hung, c, s, up) - height(along(hung, c, s, ahead));
        for (const high of above) {
          let first = 0;
          while (first < back && over(first + 1) > high) first++;
          if (first < back) { const a = over(first) - high, b = over(first + 1) - high; first += a > 0 ? a / Math.max(1e-6, a - b) : 0; }
          first = Math.min(first, back);
          const z = along(hung, c, first, ahead);
          let last = back;
          while (last < end - 1 && along(laid, c, last + 1, ahead) < z) last++;
          if (last < end) { const a = along(laid, c, last, ahead), b = along(laid, c, last + 1, ahead); if (z > a) last += clamp((z - a) / Math.max(1e-6, b - a), 0, 1); }
          turnsIn[c] += first / turned.length / above.length;
          comesOut[c] += last / turned.length / above.length;
        }
      }
      ease(turnsIn, Math.min);
      ease(comesOut, Math.max);
      for (let c = 0; c < cols; c++) {
        const a = turnsIn[c], b = Math.max(a, comesOut[c]);
        // Above the lap nothing holds it off the trunk.
        for (let k = 3 * c; k < 3 * (Math.ceil(a) * cols + c); k += 3 * cols) for (let d = 0; d < 3; d++) aims[k + d] = hung[k + d];
        // On the lap no place lies behind the one before it.
        for (let r = Math.ceil(b) + 1, last = along(laid, c, b, ahead); r <= ends[c]; r++) {
          const at = along(laid, c, r, ahead), short = Math.max(0, last + least - at), j = 3 * (r * cols + c);
          for (let d = 0; d < 3; d++) aims[j + d] += short * ahead[d];
          last = at + short;
        }
        if (b - a < .01) continue;
        // Down to the lap at its own length. What is left stays there.
        axes.forEach((axis, d) => { start[d] = along(hung, c, a, axis); stop[d] = along(laid, c, b, axis); });
        const far = Math.hypot(stop[0] - start[0], stop[1] - start[1], stop[2] - start[2]), free = Math.max((b - a) * pitch, far), deep = sunk * smoothstep(free - far, 0, .03);
        for (let r = Math.ceil(a); r <= b; r++) {
          const down = (r - a) / (b - a) * free, j = 3 * (r * cols + c), t = Math.min(1, down / Math.max(1e-6, far)), low = down > far ? deep * Math.sin(Math.PI * (down - far) / Math.max(1e-6, free - far)) : 0;
          for (let d = 0; d < 3; d++) aims[j + d] = lerp(start[d], stop[d], t) - low * up[d];
        }
      }
      // Down to the crease each stitch goes on from where the trunk had it, and beyond
      // it from where it lay on the lap. So neither side shows the way of the other.
      const p = mesh.geometry.attributes.position.array, [own, lain] = spots;
      for (let k = 0; k < ids.length; k++) {
        const i = ids[k], u = column(strips[k]), v = row(rest[3 * i + 1]), c = Math.min(cols - 2, Math.floor(u)), r = Math.min(rows - 2, Math.floor(v)), f = u - c, g = v - r, j = 3 * (r * cols + c), w = much * shares[k];
        const out = lerp(comesOut[c], comesOut[c + 1], f), over = smoothstep(v, out - 2, out);
        for (let d = 0; d < 3; d++) {
          let aim = 0, was = 0, lies = 0;
          for (const [n, s] of [[j, (1 - f) * (1 - g)], [j + 3, f * (1 - g)], [j + 3 * cols, (1 - f) * g], [j + 3 * cols + 3, f * g]]) { aim += s * aims[n + d]; was += s * hung[n + d]; lies += s * laid[n + d]; }
          way[d] = w * (aim + lerp(own[3 * k + d] - was, lain[3 * k + d] - lies, over) - lain[3 * k + d]);
        }
        if (way[0] || way[1] || way[2]) shift(p, 3 * i, blended(bones, joints, weights, i), ...way);
      }
    },
  };
}
