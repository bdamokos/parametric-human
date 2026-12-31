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
// The lap ends where the cloth turns and runs forward again. Small folds do that too, so a
// place further back counts less the higher the fold on the way there is, up to `fold`, and
// it takes over bit by bit until it lies `deeper` than the one before. The trunk ends over
// a stretch above the lap, and the cloth comes out again over a stretch about that place.
// With a limit in any of these the crease would jump as a fold passes it.
const fold = .04, deeper = .006, above = .03, about = .006;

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
  // How far forward and how high each place is, on the trunk and on the lap. `edge` is the
  // way out over the lap without its folds, and `high` its height there.
  const [hungOut, hungUp, laidOut, laidUp] = Array.from({ length: 4 }, () => new Float64Array(size)), edge = new Float64Array(rows), high = new Float64Array(rows);
  function read(out, spots) {
    const p = mesh.geometry.attributes.position.array;
    for (let k = 0; k < ids.length; k++) {
      const i = ids[k], m = blended(bones, joints, weights, i), x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
      for (let a = 0; a < 3; a++) spots[3 * k + a] = m[a] * x + m[3 + a] * y + m[6 + a] * z + m[9 + a];
    }
    out.fill(0);
    for (let n = 0; n < from.length; n++) if (from[n] >= 0) for (let a = 0; a < 3; a++) out[3 * Math.floor(n / near) + a] += part[n] * spots[3 * from[n] + a];
  }
  const along = (list, c, s, step = 1, a = 0) => {
    const r = Math.min(Math.floor(s), rows - 2), j = step * (r * cols + c) + a;
    return lerp(list[j], list[j + step * cols], s - r);
  };
  function measure(list, way, out) { for (let n = 0; n < size; n++) out[n] = way[0] * list[3 * n] + way[1] * list[3 * n + 1] + way[2] * list[3 * n + 2]; }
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
  // Where the trunk of a strip meets the lap, and where the cloth comes out from under it, when
  // the lap ends at the row `back`. Adds its `part` of both.
  function crossing(c, end, back, rear, part) {
    for (let r = end, least = Infinity, rise = 0; r >= back; r--) {
      if (laidOut[r * cols + c] < least) { least = laidOut[r * cols + c]; rise = laidUp[r * cols + c]; }
      edge[r] = least;
      high[r] = rise;
    }
    let turns = end;
    for (let r = end - 1; r >= back; r--) turns -= (clamp((edge[r] - rear) / deeper, 0, 1) + clamp((edge[r + 1] - rear) / deeper, 0, 1)) / 2;
    // The lap goes on level behind the last of it, and beyond the hem.
    const level = lerp(high[Math.floor(turns)], high[Math.ceil(turns)], turns % 1);
    const height = z => {
      if (z <= rear) return level;
      if (z >= edge[end]) return high[end];
      let r = back;
      while (edge[r + 1] < z) r++;
      return lerp(high[r], high[r + 1], (z - edge[r]) / (edge[r + 1] - edge[r]));
    };
    let first = 0, last = end;
    for (let r = 0, least = Infinity, before = 0; r <= back; r++) {
      least = Math.min(least, hungUp[r * cols + c] - height(hungOut[r * cols + c]));
      const free = clamp(least / above, 0, 1);
      if (r) first += (before + free) / 2;
      if (!free) break;
      before = free;
    }
    first = Math.min(first, turns);
    const z = along(hungOut, c, first);
    for (let r = end, before = 0; r >= back; r--) {
      const out = clamp((edge[r] - z) / (2 * about) + .5, 0, 1);
      if (r < end) last -= (before + out) / 2;
      if (!out) break;
      before = out;
    }
    turnsIn[c] += part * first;
    comesOut[c] += part * Math.max(last, turns);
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
      measure(hung, ahead, hungOut);
      measure(hung, up, hungUp);
      measure(laid, ahead, laidOut);
      measure(laid, up, laidUp);
      for (let c = 0; c < cols; c++) {
        const end = ends[c];
        let back = end, rear = laidOut[end * cols + c], highest = 0;
        for (let r = end - 1; r >= 0 && highest < fold; r--) {
          const at = r ? laidOut[r * cols + c] : Infinity, passed = Math.min(fold, Math.max(highest, at - rear));
          if (at >= rear) {
            // How much the place found so far counts: by the folds that would end the search there.
            if (passed > highest) crossing(c, end, back, rear, (passed - highest) / fold);
            highest = passed;
          } else { rear = at; back = r; }
        }
      }
      ease(turnsIn, Math.min);
      ease(comesOut, Math.max);
      for (let c = 0; c < cols; c++) {
        // The strips beside it may go on past the hem of this one.
        const a = Math.min(turnsIn[c], ends[c]), b = clamp(comesOut[c], a, ends[c]);
        // A trunk that reaches further out takes the rest of the strip along.
        const lies = along(laidOut, c, b), out = Math.max(lies, along(hungOut, c, a));
        // Above the lap nothing holds it off the trunk.
        for (let k = 3 * c; k < 3 * (Math.ceil(a) * cols + c); k += 3 * cols) for (let d = 0; d < 3; d++) aims[k + d] = hung[k + d];
        // On the lap no place lies behind the one before it.
        for (let next = Math.floor(b) + 1, r = next, last = out - least * (next - b); r <= ends[c]; r++) {
          const at = laidOut[r * cols + c], short = Math.max(out - lies, last + least - at), j = 3 * (r * cols + c);
          for (let d = 0; d < 3; d++) aims[j + d] += short * ahead[d];
          last = at + short;
        }
        if (b - a < .01) continue;
        // Down to the lap at its own length. What is left stays there.
        for (let d = 0; d < 3; d++) { start[d] = along(hung, c, a, 3, d); stop[d] = along(laid, c, b, 3, d) + (out - lies) * ahead[d]; }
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
          const at = list => lerp(lerp(list[j + d], list[j + 3 + d], f), lerp(list[j + 3 * cols + d], list[j + 3 * cols + 3 + d], f), g);
          way[d] = w * (at(aims) + lerp(own[3 * k + d] - at(hung), lain[3 * k + d] - at(laid), over) - lain[3 * k + d]);
        }
        if (way[0] || way[1] || way[2]) shift(p, 3 * i, blended(bones, joints, weights, i), ...way);
      }
    },
  };
}
