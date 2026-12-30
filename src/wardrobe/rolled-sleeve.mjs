// Long sleeves worn up. A shirt is cut shorter and gets the cuff back as a
// roll of three turns. A knit is pushed up: its rib grips the forearm, and the
// cloth lies in soft folds above it. Both are laid round the fitted arm and
// sewn to the end of the sleeve, so they move with the forearm.
//
// How far a sleeve comes up and how wide it is turned are choices, in shares of
// the forearm and in metres.
import { Color, MathUtils, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { made } from '../shared/pose-grid.mjs';
import { armTest } from './patterns.mjs';
import { sleeveData } from './sleeve-pattern.mjs';

const { abs, sin, cos, atan2, ceil, floor, hypot, max, min, PI, round } = Math;
const { clamp, lerp, smoothstep } = MathUtils;
const tau = 2 * PI;
export const heights = { forearm: .55, elbow: .30 };

// The arm in the sleeve as a tube: the skin furthest out in each direction, t
// from the elbow and q round the forearm, a quarter turn inside the crook.
const step = .006, sectors = 24;
function forearm({ figure, body }, { elbow, axis, frame }, from, to) {
  const { geometry } = body, points = fittedPositions(body), onArm = armTest(figure, body);
  const along = new Vector3(), across = new Vector3(), front = new Vector3(), p = new Vector3();
  frame(1, along, across, front);
  const rows = ceil((to - from) / step) + 1, reach = Array.from({ length: rows }, () => new Float64Array(sectors));
  const local = new Map(), place = i => {
    if (!local.has(i)) {
      p.fromArray(points, 3 * i).sub(elbow);
      const t = p.dot(axis), x = p.dot(across), z = p.dot(front);
      local.set(i, onArm(i) && t > from - .02 && t < to + .02 && hypot(x, z) < .09 ? [t, x, z] : null);
    }
    return local.get(i);
  };
  const { array } = geometry.userData.fullIndex ?? geometry.index;
  for (let k = 0; k < array.length; k += 3) {
    const a = place(array[k]), b = a && place(array[k + 1]), c = b && place(array[k + 2]);
    if (!c) continue;
    // The faces of the coarse body are wider than a sector.
    const n = ceil(max(...[[a, b], [b, c], [c, a]].map(([u, v]) => hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]))) / .004);
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
      const [t, x, z] = [0, 1, 2].map(m => (i * a[m] + j * b[m] + (n - i - j) * c[m]) / n);
      const r = round((t - from) / step), s = (round(atan2(z, x) / tau * sectors) + sectors) % sectors;
      if (reach[r]) reach[r][s] = max(reach[r][s], hypot(x, z));
    }
  }
  const smooth = reach.map((row, r) => row.map((v, s) => max(...[-1, 0, 1].map(d => row[(s + d + sectors) % sectors]), reach[max(0, r - 1)][s], reach[min(rows - 1, r + 1)][s])))
    .map(row => row.map((v, s) => .5 * v + .25 * (row[(s + 1) % sectors] + row[(s + sectors - 1) % sectors])));
  return {
    radius(t, q) {
      const f = clamp((t - from) / step, 0, rows - 1.001), g = (q / tau + 2) * sectors, i = floor(f), j = floor(g), u = f - i, w = g - j;
      const at = r => lerp(smooth[r][j % sectors], smooth[r][(j + 1) % sectors], w);
      return lerp(at(i), at(i + 1), u);
    },
    at: (t, q, r) => elbow.clone().addScaledVector(axis, t).addScaledVector(across, r * cos(q)).addScaledVector(front, r * sin(q)),
    place(v) {
      p.copy(v).sub(elbow);
      const x = p.dot(across), z = p.dot(front);
      return { t: p.dot(axis), q: atan2(z, x), r: hypot(x, z) };
    },
  };
}

// The slack of a sleeve does not lie the same on both arms.
const uneven = sign => ({ tilt: sign > 0 ? .9 : 2.3, phase: sign > 0 ? 0 : 1.9 });
const under = level => level ? .0052 : .004;

// The end of the sleeve lies on the arm under what is sewn on, and the cloth
// above comes out over it.
function drawIn(ctx, arm, tube, width) {
  const { position } = ctx.geometry.attributes, { sign, cuff } = arm, { tilt, phase } = uneven(sign), p = new Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    if (p.x * sign <= 0) continue;
    const { t, q, r } = tube.place(p), d = cuff - t;
    if (d > width + .06 || r > .11) continue;
    const close = tube.radius(t, q) + under(ctx.level) - max(0, .0023 * (1 - d / .0006));
    const free = smoothstep(d, width - .004, width + .016), over = d - width - .020 - .005 * sin(q + tilt);
    const heap = .0045 * Math.exp(-((over / .013) ** 2)) * (1 + .5 * sin(2 * q + phase));
    position.setXYZ(i, ...tube.at(t, q, lerp(close, lerp(max(r, close) + heap, r, smoothstep(d, width + .025, width + .06)), free)).toArray());
  }
}

// Across the turned cuff, from the lining up over the edges of the three turns:
// how far up the arm, how high above it, and the shade.
function turns(q, width, { tilt, phase }, fine) {
  const wave = (a, b) => sin(q * a + b + phase);
  // Each turn covers a little less of the one before it, and not evenly.
  const low = [0, .0042 + .0016 * wave(1, 1.1) + .0006 * wave(3, .2), .0082 + .0024 * wave(1, 2.4) + .0008 * wave(2, 4)];
  const high = [width, width - .0052 + .0022 * wave(1, .3) + .0007 * wave(3, 2), width - .0102 + .0026 * wave(1, 5) + .0009 * wave(2, 1.3)];
  const height = [.0071, .0093, .0117].map((h, k) => h + .0004 * wave(2 + k, 3 * k)), path = [];
  const add = (...rows) => path.push(...rows);
  add([.016, .0014, .52], [.005, .0016, .60], [.0010, .0026, .70], [0, .0046, .86]);
  low.forEach((s, k) => {
    if (k) add([s - .0001, height[k - 1], .60], [s, lerp(height[k - 1], height[k], .5), .82]);
    if (fine) add([s + .0008, height[k] - .0004, .97]);
    add([s + .0026, height[k], 1.02]);
  });
  const [a, b] = [low[2] + .0026, high[2] - .0026];
  for (const v of fine ? [.18, .36, .54, .72, .86] : [.5]) {
    // The turned cloth stands a little hollow, with a few drag lines across it.
    add([lerp(a, b, v), height[2] + .0011 * sin(PI * v) + .0006 * sin(PI * v) * wave(5, 7 * v), 1]);
  }
  for (const k of [2, 1, 0]) {
    const below = k ? height[k - 1] : .0030;
    add([high[k] - .0026, height[k], 1.02]);
    if (fine) add([high[k] - .0008, height[k] - .0003, 1.05]);
    add([high[k], lerp(below, height[k], .45), .80], [high[k] + .0001, below, .58]);
  }
  const slant = .0038 * cos(q - tilt) + .0009 * wave(2, .7);
  return path.map(([s, h, tone]) => [s + slant - .0065, h, tone]);
}

function* roll(ctx, arm, tube, { width, sew }) {
  const { level, simple, main } = ctx, fine = !level && !simple, cols = fine ? 56 : 28, way = uneven(arm.sign);
  const columns = Array.from({ length: cols + 1 }, (_, i) => turns(tau * i / cols - PI, width, way, fine));
  yield;
  sew(arm, tube, columns, tone => main.clone().multiplyScalar(tone));
}

// A rib that grips the arm and folds of loose cloth heaped above it, in the
// same terms. `depth` is how far the cloth stands out. Neighbouring folds run
// into one another here and there.
function heap(q, { rib, folds, depth }, { tilt, phase }, wale, fine) {
  const wave = (a, b) => sin(q * a + b + phase), path = [], pitch = .55 * depth + .008;
  const add = (...rows) => path.push(...rows);
  const ribbed = .0004 * wale, light = 1 + .07 * wale;
  add([.014, .0014, .55, 1], [.004, .0016, .62, 1], [.0004, .0024, .72, 1], [0, .0040, .9, 1], [.0012, .0054, 1, 1]);
  for (const v of fine ? [.1, .3, .5, .7, .9] : [.5]) add([rib * v, .0060 + ribbed, light, 1]);
  add([rib - .001, .0058, .72, 1]);
  const slant = .0045 * cos(q - tilt) + .0014 * wave(2, .7);
  for (let k = 0; k < folds; k++) {
    // The lowest fold hangs over the rib, and all climb a little round the arm.
    const from = rib + k * pitch + (k ? .0045 * wave(1, 2.1 * k) + .0016 * wave(3, k) : -.004 * smoothstep(wave(1, .4), -1, 1));
    const to = rib + (k + 1) * pitch + .0045 * wave(1, 2.1 * (k + 1)) + .0016 * wave(3, k + 1);
    const crest = .0062 + depth * (1 - .2 * k) * (.74 + .20 * wave(1, 1.3 + 2.4 * k) + .10 * wave(3, .9 * k));
    const last = k === folds - 1, joined = last ? 0 : .72 * smoothstep(wave(2, 1.7 * k), -.1, .9);
    const valley = last ? .0030 : lerp(.0058, .9 * crest, joined), start = k ? path.at(-1)[1] : .0056;
    const steps = fine ? 7 : 3;
    for (let j = 1; j <= steps; j++) {
      const v = j / steps, foot = lerp(start, valley, v);
      const h = foot + (crest - foot) * sin(PI * v) ** .62;
      add([lerp(from, to, .5 - .5 * cos(PI * v) * abs(cos(PI * v)) ** .35), h, lerp(j === steps ? lerp(.66, 1, joined) : .9, 1.03, sin(PI * v)), 0]);
    }
  }
  const above = v => slant * smoothstep(v, 0, rib + .01);
  return path.map(([s, h, tone, band]) => [s + above(s) - .0030, h, tone, band]);
}

function* push(ctx, arm, tube, { rib, folds, depth, sew }) {
  const { level, simple } = ctx, fine = !level && !simple, cols = fine ? 104 : 32, way = uneven(arm.sign);
  const columns = Array.from({ length: cols + 1 }, (_, i) => heap(tau * i / cols - PI, { rib, folds, depth }, way, fine ? i % 2 * 2 - 1 : 0, fine));
  yield;
  const [band, sleeve] = [.4 * rib, rib + folds * .012 + .05].map(d => painted(ctx, arm, tube, d));
  sew(arm, tube, columns, (tone, ribbed) => (ribbed ? band : sleeve).clone().multiplyScalar(tone));
}

// The colour the pattern gave the sleeve this far from its end.
function painted({ geometry: { attributes: { position, color } } }, { sign, cuff }, tube, d) {
  const p = new Vector3();
  let best = Infinity, found = 0;
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    if (p.x * sign <= 0) continue;
    const { t, r } = tube.place(p), off = abs(cuff - t - d);
    if (r < .11 && off < best) [best, found] = [off, i];
  }
  return new Color().fromBufferAttribute(color, found);
}

// The pattern of a top with its sleeves up. `worn` says how it takes that: as a
// roll, or by the depth of the folds that its cloth makes.
export function wornUp(spec, { sleeves }) {
  if (sleeves === undefined) return spec;
  if (!Object.hasOwn(heights, sleeves)) throw new RangeError('Expected sleeves as ' + Object.keys(heights).join(' or ') + ', or none to wear them as cut');
  const { worn: { turned, depth, finish }, shape, decorate, finishDetails } = spec, high = sleeves === 'elbow';
  const width = turned ? .045 : 0, rib = .030, folds = high ? 2 : 3, whole = turned ? width : rib + folds * (.55 * depth + .008);
  const share = min(spec.sleeve, heights[sleeves]), rings = [];
  const tubes = [], armsOf = ctx => tubes[ctx.level] ??= sleeveData(ctx.figure, { ...spec, sleeve: share })
    .map(arm => ({ arm, tube: forearm(ctx, arm, arm.cuff - whole - .09, arm.cuff + .02) }));
  // `lined` is how far up the skin goes on under the sleeve, where one looks into
  // its end. It has to stop short of the crook.
  return {
    ...spec, sleeve: share, up: { width: whole, height: turned ? .0085 : .5 * depth + .004, lined: high ? .034 : .055 },
    shape(ctx) {
      shape?.(ctx);
      for (const { arm, tube } of armsOf(ctx)) drawIn(ctx, arm, tube, whole);
    },
    * decorate(ctx) {
      yield* made(decorate?.(ctx));
      const extra = under(ctx.level) - under(0);
      function sew({ cuff }, tube, columns, dye) {
        const cols = columns.length - 1, rows = columns[0].length - 1;
        const cell = (u, v) => columns[round(u * cols)][round(v * rows)];
        rings.push({ level: ctx.level, start: ctx.vertexCount(), cols, rows, columns });
        ctx.grid(cols, rows, (u, v) => {
          const [s, h] = cell(u, v), t = cuff - s, q = tau * u - PI;
          return tube.at(t, q, tube.radius(t, q) + h + extra);
        }, (u, v) => dye(...cell(u, v).slice(2)));
      }
      for (const { arm, tube } of armsOf(ctx)) yield* (turned ? roll : push)(ctx, arm, tube, { width, rib, folds, depth, sew });
    },
    * finishDetails(mesh, ctx) {
      yield* made(finishDetails?.(mesh, ctx));
      // Close the ring where its two edges meet.
      const { normal } = mesh.geometry.attributes, n = new Vector3(), m = new Vector3();
      for (const { level, start, cols, rows } of rings) if (level === ctx.level) for (let j = 0; j <= rows; j++) {
        const a = start + j * (cols + 1), b = a + cols;
        n.fromBufferAttribute(normal, a).add(m.fromBufferAttribute(normal, b)).normalize();
        normal.setXYZ(a, n.x, n.y, n.z);
        normal.setXYZ(b, n.x, n.y, n.z);
      }
      if (!finish) return;
      const inset = new Float32Array(normal.count).fill(1);
      for (const { level, start, cols, rows, columns } of rings) if (level === ctx.level) for (let i = 0; i <= cols; i++) for (let j = 1, way = 0; j <= rows; j++) {
        const [[s, h], [t, g]] = [columns[i][j - 1], columns[i][j]];
        inset[start + (j - 1) * (cols + 1) + i] = way;
        inset[start + j * (cols + 1) + i] = way += hypot(t - s, g - h);
      }
      finish(mesh, ctx, inset);
    },
  };
}

// The roll is thicker than the sleeve it is sewn to. The other half of a
// closing arm meets it first.
export function thicken({ from, step, rows }, { cuff }, { width, height }) {
  rows.forEach((row, j) => { row[0] += height * smoothstep(from + j * step, cuff - width - .01, cuff - width + .01); });
}
