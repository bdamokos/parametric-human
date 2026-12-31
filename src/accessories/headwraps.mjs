// Wrapped cloth, measured in millimetres in the head socket.
import { Color, DoubleSide, Float32BufferAttribute, MathUtils, MeshPhysicalMaterial } from 'three';
import { registerCover } from '../hair/cover.mjs';
import { generatedHair, measureScalp } from '../hair/kit.mjs';
import { generator } from '../strands.mjs';
import { catalog as eyewear } from './eyewear.mjs';
import { dressedSurfaces, part, point, tau } from './kit.mjs';
import { turbanStyles, woundTurban } from './turbans.mjs';
import { relief, sheet, softParts, tile } from './wraps.mjs';

const { abs, cos, exp, max, min, PI, sin } = Math, { lerp, smoothstep } = MathUtils;
const bell = x => exp(-x * x);
const run = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const direction = (angle, latitude) => point(cos(latitude) * sin(angle), sin(latitude), cos(latitude) * cos(angle));

// A plain weave. Each thread goes over and under its neighbours in turn.
function cotton(fine) {
  if (!fine) return {};
  const random = generator(239), map = tile('Cotton', 128, (u, v) => {
    const x = cos(16 * tau * u), y = cos(16 * tau * v);
    return 222 + 12 * (x + y) + 10 * sin(8 * tau * u) * sin(8 * tau * v) + 15 * random();
  });
  return { map, bumpMap: map, bumpScale: .00012 };
}

// Shade the turned edge of each fold where the next layer cuts off the light.
function shade(shape, at) {
  const values = run(shape.attributes.position.count, at);
  return shape.setAttribute('color', new Float32BufferAttribute(values.flatMap(x => [x, x, x]), 3));
}

// The first turn dips to a point at the brow. The cloth goes over the tops
// of the ears, then down around the hair gathered at the back.
const rim = a => {
  const c = cos(a);
  const temple = smoothstep(c, -.15, .42) * (1 - smoothstep(c, .5, .89));
  return -.172 + .318 * c - .08 * temple;
};
const room = 4;

// Keep a short taper below the rim. The fine ends farther down the nape
// would stand away from the neck as it turns under the head.
function trimNape(figure, { centre, radii }) {
  const d = point();
  for (const mesh of generatedHair(figure)) {
    const { geometry } = mesh, { position, uv } = geometry.attributes;
    if (mesh.isSkinnedMesh || !uv) continue;
    const cut = new Uint8Array(position.count);
    for (let i = 0; i < position.count; i++) {
      if (position.getZ(i) > -.024 || position.getY(i) * 1000 > centre.y - 20) continue;
      d.fromBufferAttribute(position, i).multiplyScalar(1000).sub(centre).divide(radii).normalize();
      const a = Math.atan2(d.x, d.z);
      const taper = .038 + .025 * smoothstep(abs(d.x), .13, .45);
      if (d.y < rim(a) + taper - .012 * sin(21 * a)) cut[i] = 1;
    }
    const faces = geometry.index.array, kept = [];
    for (let k = 0; k < faces.length; k += 3) {
      const a = faces[k], b = faces[k + 1], c = faces[k + 2];
      if (!cut[a] && !cut[b] && !cut[c]) kept.push(a, b, c);
    }
    if (kept.length < faces.length) geometry.setIndex(kept);
  }
}

function* turban(context) {
  const { figure, options: { color = '#365675', volume = .55, style = 'crossed' }, finish } = context;
  if (!Number.isFinite(volume) || volume < 0 || volume > 1) throw new RangeError('Expected turban volume from 0 to 1');
  if (!turbanStyles.includes(style)) throw new RangeError('Expected a turban style: ' + turbanStyles.join(', '));
  const fit = yield* measureScalp(figure), fine = figure.atLeast('trim', 'fitted');
  trimNape(figure, fit);
  if (style !== 'crossed') return yield* woundTurban(context, style, fit, { rim, cotton, shade });
  const around = fine ? 96 : 56, rows = fine ? 29 : 19, edge = a => Math.asin(rim(a));
  const place = (a, h, out) => {
    const d = direction(a, h), side = abs(d.x), lift = smoothstep(d.y, -.2, .95);
    const height = h - edge(a);
    const depth = room + 4 + (3 + 6 * smoothstep(height, 0, .38)) * side ** 6 +
      (8 + volume * 14) * smoothstep(height, -.04, .76);
    const p = fit.offset(d, depth + out);
    p.y += (4 + 16 * volume) * lift + (5 + 6 * volume) * smoothstep(h, .89, 1.53);
    return p;
  };
  // Cloth stretched over the crown, drawn together in long creases. Turn
  // the lower edge back in towards the head above the ears.
  const inside = [[-.01, -.4], [-.014, -1.18], [-.012, -1.9], [0, -2.15]];
  const cap = sheet(rows + 1 + inside.length, around, (i, j) => {
    const a = tau * j / around, start = edge(a);
    if (i > rows) {
      const [dh, out] = inside[i - rows - 1];
      return place(a, start + dh, out);
    }
    const h = lerp(PI / 2, start, (i / rows) ** 1.15), d = direction(a, h);
    // The last end passes over the crown and tucks under the high turn at
    // the back. Its pleats narrow as they run into the tuck.
    const x = d.x - .27 * d.z - .065 * sin(d.z * 5 + d.x);
    const across = (x + .046) / (.35 + .11 * d.z);
    const crease = 2.35 * cos(7.5 * across + .85 * sin(d.z * 7)) + .66 * sin(13 * across - 3 * d.z);
    const tuck = smoothstep(d.z + .09 * x, -.79, -.58) * (1 - smoothstep(d.z, .14, .44));
    const flap = (1 - smoothstep(abs(across), .72, 1.08)) * (5.2 + crease) + 3.2 * bell((across - .76) / .18);
    const pulls = (1.5 * cos(15 * x) + .72 * sin(28 * x + 1.4) + tuck * flap) * smoothstep(h, .65, 1.04);
    const brow = bell((h - start - .13) / .16) * smoothstep(d.z, .16, .66);
    return place(a, h, pulls + brow * (.8 * sin(34 * h + 4 * x) + .5 * cos(58 * h - 7 * x)));
  }, (i, j) => [j * 40 / around, i * 12 / rows], { closeColumns: true });
  const shapes = [shade(cap, k => lerp(.95, .71, smoothstep(k / (around + 1) - rows, 0, 3)))];
  yield;
  // The crossing walks up the brow in a zigzag. As one edge rises,
  // the other slides under it. The two sides meet again behind the ear.
  const heights = [0, .225, .41, .70, .947], slope = .51;
  const steps = fine ? 72 : 42;
  const profile = fine ? [0, .007, .021, .049, .1, .17, .24, .32, .41, .49, .58, .69, .79, .89, .97, 1.03, 1.09] :
    [0, .033, .096, .23, .4, .58, .78, .95, 1.08];
  for (let k = 0; k < 8; k++) {
    const side = k % 2 ? -1 : 1, pair = k >> 1;
    const low = heights[pair], high = heights[pair + 1], span = (high - low) / (2 * slope);
    const strip = sheet(profile.length, steps + 1, (i, j) => {
      const u = profile[i], t = j / steps, start = (side > 0 ? -u : 1 - u) * span;
      const back = PI + side * (.61 - .35 * u - .27 * pair);
      const turn = lerp(start - .078, back + .091, t), a = side * turn;
      const temple = smoothstep(turn, .29, 1.67), fall = smoothstep(turn, .41, 2.19);
      const rise = slope * turn * (1 - fall) * (1 - .34 * smoothstep(turn, .31, .87));
      const drift = (.067 * sin(a * 2 + pair) + .038 * sin(3 * a + k)) * temple * (1 - smoothstep(turn, 1.68, 2.4));
      const band = lerp(low, high, u);
      const dip = smoothstep(turn, .15, .81) * (1 - smoothstep(band, 0, .47));
      const h = edge(a) + band * (1 + .33 * temple) + (rise + drift) * (1 - .92 * dip);
      const tuck = smoothstep(turn - start, -.078, .019) * (1 - smoothstep(turn - back, 0, .091));
      const lip = smoothstep(u, 0, .049), under = smoothstep(u, .72, 1.09);
      const crease = .97 * sin(12 * u + 2.4 * sin(3 * a + k)) + .85 * cos(24 * u + 3.2 * sin(2 * a + k));
      const pull = bell((u - .38 - .29 * cos(2 * a + k)) / .095);
      const slack = (1.68 + .86 * cos(a * 2 + k) + crease - 1.48 * pull) * sin(PI * min(1, u));
      const out = lerp(-1.3, -.8 + (4.8 + .7 * cos(a + k)) * lip - 5.6 * under + slack, tuck);
      return place(a, max(edge(a), h), out);
    }, (i, j) => [j / steps * 24, profile[i] * 2.5], { flip: side > 0 });
    shapes.push(shade(strip, k => {
      const u = profile[Math.floor(k / (steps + 1))], t = (k % (steps + 1)) / steps;
      return .43 + .64 * smoothstep(u, 0, .061) - .55 * smoothstep(u, .54, .99) - .19 * bell(t / .056);
    }));
    if (k % 2) yield;
  }
  finish('cotton', color, shapes, 0, .9, { kind: 'fabric', uv: true, colors: true, side: DoubleSide, ...cotton(fine) });
}

function chinOf(skin, eye) {
  let chin = eye.y - 80;
  for (const { vertices } of skin) for (const p of vertices) {
    if (p.y > eye.y - 151 && p.z > .86 * eye.z && abs(p.x) < 20) chin = min(chin, p.y);
  }
  return chin;
}

// Around the temples the cloth hangs vertically. Above them, take the
// measurements along rays that turn up towards the crown.
function hood(skin, fit, chin, glasses, around, top, face) {
  const { centre, radii } = fit, eye = centre.y - 16;
  const latitude = .37, bottom = chin - 3.5;
  const reach = relief(skin, p => {
    if (p.y < bottom - 14) return null;
    const r = Math.hypot(p.x, p.z), y = p.y - centre.y;
    return [90 * Math.atan2(p.x, p.z), y < 0 ? y : 90 * Math.atan2(y, r), Math.hypot(r, max(0, y))];
  }, [-90 * PI, 90 * PI, -185, 145], 3, 90 * tau);
  const stations = run(top + face + 1, i => {
    const t = max(0, i - top) / face, v = .5 - .5 * cos(PI * t);
    const open = sin(PI * t) * (.775 + .33 * cos(PI * t) + (glasses ? .106 : 0));
    return run(around + 1, j => {
      const turn = tau * j / around;
      const away = min(turn, tau - turn), round = smoothstep(away, 0, 1.5);
      const a = turn + (turn > PI ? -1 : 1) * open * max(0, 1 - away / 2.4) ** 1.52;
      const front = cos(a), side = sin(a);
      const rise = .67 * smoothstep(away, .23, 1.48);
      const y = lerp(centre.y + 90 * latitude, bottom + rise * (eye - bottom - 51), lerp(v, t, round));
      const h = i < top ? lerp(PI / 2, latitude, i / top) : max(0, y - centre.y) / 90;
      const high = sin(h), wide = cos(h), depth = wide * front;
      const brow = 101 + (radii.z - 85) * .5;
      const oval = Math.hypot(radii.x * side, (front > 0 ? brow : radii.z) * front);
      const floor = Math.hypot(oval * wide, radii.y * high) - 13 * v * max(0, front);
      const measured = reach(90 * (a > PI ? a - tau : a), i < top ? 90 * h : y - centre.y);
      const held = glasses ? smoothstep(y - eye, -39, -15) * (1 - smoothstep(y - eye, 26, 48)) : 0;
      const temple = held * (radii.x + 1.5) * smoothstep(front, -.62, -.16) / max(.77, abs(side));
      const r = max(floor, lerp(Number.isFinite(measured) ? measured : floor, radii.y, smoothstep(h, 1.15, 1.5)), temple);
      return { a, y, high, wide, depth, r, v };
    });
  });
  // Cloth spans the hollows around the ear and beside the jaw.
  let radiiAt = stations.map(row => row.map(p => p.r));
  for (let pass = 0; pass < 24; pass++) radiiAt = radiiAt.map((row, i) => row.map((r, j) => {
    const l = j ? j - 1 : i > top && i < top + face ? 0 : around - 1;
    const right = j < around ? j + 1 : i > top && i < top + face ? around : 1;
    const near = row[l] + row[right] + radiiAt[max(0, i - 1)][j] + radiiAt[min(top + face, i + 1)][j];
    return max(stations[i][j].r - 1, .2 * (r + near));
  }));
  return stations.map((row, i) => row.map(({ a, y, high, wide, depth, v }, j) => {
    const along = min(j, around - j) / around * 2, cheek = (1 - smoothstep(along, .28, .75)) * sin(PI * v);
    const gather = 1 - smoothstep(along, .01, .17);
    const line = 1 - depth + .25 * v + .07 * sin(a * 2) * wide;
    const fold = (1.3 + 2.8 * cheek) * (.5 + .5 * cos(23 * line + 1.5 * sin(6 * line))) ** 1.4;
    const jaw = 4.2 * bell((along - .08 - .12 * (1 - v)) / .048) * smoothstep(v, .34, .91);
    const puff = (9 + 12 * smoothstep(v, .1, 1)) * smoothstep(-depth, -.48, .8);
    const ear = max(0, radii.x + 10 - radiiAt[i][j]) * sin(a) ** 4 * bell((y - eye + 12) / 66);
    const brow = 3.2 * bell((i - top) / (.21 * face)) * smoothstep(depth, .25, .75);
    const r = radiiAt[i][j] + room + 2 + puff + ear + fold + jaw + brow + 1.6 * gather * sin(PI * v);
    const close = gather * smoothstep(v, .77, 1);
    return point(wide * r * sin(a), min(centre.y, y) + high * r + 1.8 * close, depth * r - close);
  }));
}

// In front, measure out from the chest. Around the sides, turn the same
// ruler up to measure the slope from the neck to the outside of the shoulder.
function mantle(surfaces, neck, seam, tucked, rows, around) {
  const slope = a => .31 + .92 * sin(a) ** 4;
  const support = relief(surfaces, p => {
    const a = Math.atan2(p.x, p.z), r = Math.hypot(p.x, p.z);
    if (p.y < neck.y - 300 || p.y > neck.y + 54 || r > 248) return null;
    const c = cos(slope(a)), s = sin(slope(a));
    return [a * 120, r * s - p.y * c, r * c + p.y * s];
  }, [-120 * PI, 120 * PI, 0, 490], 4, 120 * tau);
  const panels = seam.map((p, j) => {
    const a = tau * j / around, c = cos(slope(a)), s = sin(slope(a)), r = Math.hypot(p.x, p.z);
    const front = cos(a), left = sin(a);
    const drop = max(0, cos(a + .23)) ** 3;
    // At a neckline the ends disappear into a shallow, off-centre scoop.
    const side = smoothstep(front, .06, .52) * (1 - smoothstep(front, .63, .99));
    const scoop = 18 * smoothstep(front, .04, .91) + 6 * side + 5 * sin(4 * a) * max(0, front);
    const shoulder = bell((front + .42) / .35);
    // Over the shoulders it reaches past the wide neck of an open coat, also when they rise.
    const wide = left ** 4;
    const fall = tucked ? 52 - scoop + 20 * shoulder : 56 + 126 * drop + 56 * max(0, -front) ** 3 + 10 * sin(3 * a) + 24 * wide;
    const radius = tucked ? 87 + 9 * side + 31 * shoulder : 148 + 12 * sin(a + .5) + 18 * wide;
    const start = s * r - c * p.y, end = s * radius - c * (neck.y - fall);
    const from = c * r + s * p.y;
    const x = (a > PI ? a - tau : a) * 120, half = 60 * tau / around;
    const line = run(rows + 1, i => {
      const t = i / rows, along = lerp(start, max(start + 36, end), t);
      // A drawstring can run between two columns all the way down the chest.
      let height = support(x, along);
      if (front > .73) {
        height = max(height, support(x - half, along), support(x + half, along));
        if (!tucked) height = max(height, support(x - 2 * half, along), support(x + 2 * half, along));
      }
      const gap = lerp(17, 5.5, smoothstep(t, .35, 1)) + 6 * smoothstep(front, .46, .95) * (1 - t);
      const pull = tucked ? .95 + .86 * smoothstep(t, .5, 1) : .49;
      const slack = lerp(1, pull, smoothstep(front, .4, .94)) + (tucked ? 4.5 : 2.4) * left ** 4;
      const rest = max(height + gap, from - (along - start) * slack);
      return { along, height, rest: i ? rest : from };
    });
    return { a, s, c, line };
  });
  // Bridge the hollow above the chest, then ease the cloth across the slots
  // between the lapels and around the edge of a collar.
  let heights = panels.map(({ line }) => line.map(p => p.rest));
  for (let pass = 0; pass < 36; pass++) heights = heights.map((line, j) => line.map((h, i) => {
    if (!i) return h;
    const above = line[i - 1], below = line[min(rows, i + 1)];
    // Project both neighbours onto this ruler before averaging.
    const { c, s } = panels[j];
    const here = k => {
      const other = panels[k], z = heights[k][i], r = other.line[i].along;
      return z * (c * other.c + s * other.s) + r * (c * other.s - s * other.c);
    };
    const left = here(j ? j - 1 : around - 1), right = here(j === around ? 1 : j + 1);
    return max(panels[j].line[i].rest - 1, .3 * (above + below) + .2 * (left + right));
  }));
  return run(rows, k => panels.map(({ a, s, c, line }, j) => {
    const i = k + 1, { along, height } = line[i], t = i / rows, front = cos(a);
    const waves = 10 * a + 1.7 * sin(4 * a + 2 * t) + 1.6 * t;
    const folds = 5 * (.5 + .5 * sin(waves)) ** 2 + 2.8 * cos(17 * a - 2 * t) + 3 * sin(5 * a + t);
    const sweep = (26 * t + 6 * sin(a - .8) - 5 * cos(a + .3) + 2 * t * sin(a));
    const cross = (4 * sin(sweep) + 1.6 * sin(2 * sweep + .9)) * (tucked ? .55 : 1);
    const loose = heights[j][i] + smoothstep(t, 0, .28) * (1 - .85 * smoothstep(t, .76, 1)) *
      (5 + lerp(folds, cross, smoothstep(front, .28, .9)));
    // Let the last few centimetres settle on the clothes. Keep enough
    // tension across small hollows, then roll the edge back in.
    const tuck = tucked ? smoothstep(front, .38, .67) : 0;
    const chest = tucked ? 0 : smoothstep(front, .34, .68);
    const crease = .88 + .043 * sin(3 * a + .68) - .028 * sin(5 * a);
    const end = (7 + 2.8 * cos(8 * a + .9)) * bell((t - crease) / .066) +
      4.7 * bell((t - crease + .17 - .046 * sin(6 * a)) / .064);
    const curl = tucked ? tuck * end : 1.6 * bell((t - .966) / .031);
    // On a thick collar the back still needs slack when the head turns.
    const collar = smoothstep(-front, .55, .81) * smoothstep(c * loose + s * along, 148, 181);
    const rest = max(height + 5, loose - (7 + 5 * tuck + 10 * chest) * (1 - collar));
    const press = tucked ? 1 : max(chest, smoothstep(-front, .61, .94));
    const roll = tucked ? 0 : 1.8 * (1 - smoothstep(abs(front), .48, .74)) * smoothstep(t, .79, 1);
    const h = lerp(loose, rest, smoothstep(t, .72 - .15 * chest, 1) * press) + curl + roll;
    const r = c * h + s * along;
    return point(r * sin(a), s * h - c * along, r * cos(a));
  }));
}

// The doubled edge draws the cloth together under the chin. In side view
// the creases fan up from there, over the head and down the other side.
function pleats(grid, fit, chin, top, join, around) {
  const centre = fit.centre.y;
  return grid.flatMap((row, i) => row.map((p, j) => {
    const turn = tau * j / around;
    const fan = Math.atan2(106 - p.z, p.y - chin + 12) + .043 * sin(p.x / 47) + .024 * sin(p.y / 31 + p.x / 50);
    const edge = smoothstep(min(j, around - j) / around, 0, .06);
    const open = lerp(1, edge, smoothstep(i / top, .82, 1.15));
    const full = smoothstep(p.y - chin, 0, 66) * smoothstep(p.z, -98, -45);
    // Over the crown the cloth is drawn taut and the folds run out.
    const taut = smoothstep(p.y - centre, 42, 92);
    const lift = open * full * (1 - .78 * taut);
    const narrow = bell((fan - .19) / .046), wide = bell((fan - .41) / .088);
    const sweep = bell((fan - .72) / .084) + .68 * bell((fan - .9) / .055);
    const crease = bell((fan - .278) / .037) + .67 * bell((fan - .6) / .055) + .82 * bell((fan - .825) / .038);
    const rise = lift * (3.8 * narrow + 4.7 * wide + 4.1 * sweep - 1.6 * crease);
    // The folds draw together at the nape, then spread over the shoulders.
    // Each has a narrow shadow on the side where the cloth doubles back.
    const fall = (i - join) / (grid.length - 1 - join);
    const gather = smoothstep(-p.z, 40, 90) * smoothstep(centre - p.y, -52, 104) * (1 - smoothstep(fall, .65, 1));
    const spread = 1 + .5 * smoothstep(fall, 0, .9) + .36 * smoothstep(-fall, 0, .85);
    const a = (turn - PI + .09 * sin(4.6 * fall + .6) + .04 * sin(3 * turn + 7 * fall)) / spread;
    const fold = 7 * bell((a + .48) / .094) + 10 * bell((a + .13) / .082) +
      6 * bell((a - .12) / .074) + 8.5 * bell((a - .42) / .087);
    const pinch = bell((a + .37) / .064) + bell((a + .035) / .058) + bell((a - .31) / .071);
    const n = point(p.x, max(0, p.y - centre), p.z).normalize();
    p.addScaledVector(n, rise + gather * fold);
    return 1 - .16 * crease * lift - .22 * gather * pinch - .1 * bell((i - join) / 6);
  }));
}

function* hijab(context) {
  const { figure, local, surfaces, options: { color = '#527b80', style = 'draped', trim = new Color(color).multiplyScalar(.72) } } = context;
  if (!['draped', 'tucked'].includes(style)) throw new RangeError('Expected a draped or tucked hijab');
  // A cape stands off the chest over the arms and the lap, so no end of the scarf lies there.
  const caped = figure.recipe.wardrobe?.some(p => (p.id ?? p) === 'wheelchair_cape');
  const fit = yield* measureScalp(figure), fine = figure.atLeast('trim', 'fitted'), tucked = caped || style === 'tucked';
  const skin = surfaces.filter(s => s.material === 'Human_skin'), eye = local('eye_l'), neck = local('neck_01');
  const glasses = figure.recipe.accessories.some(p => eyewear.some(e => e.id === (p.id ?? p)));
  const around = fine ? 96 : 60, top = fine ? 22 : 14, face = fine ? 40 : 26, rows = fine ? 36 : 23;
  const join = top + face, end = join + rows, chin = chinOf(skin, eye);
  let grid = hood(skin, fit, chin, glasses, around, top, face);
  yield;
  grid.push(...mantle(surfaces, neck, grid[join], tucked, rows, around));
  yield;
  // Ease the change of direction at the brow and nape. The two sides of
  // the opening are free edges until they meet under the chin.
  for (let pass = 0; pass < 4; pass++) grid = grid.map((row, i) => row.map((p, j) => {
    if (!i) return p;
    const edge = i >= top && i <= join;
    const west = row[j ? j - 1 : edge ? 0 : around - 1];
    const east = row[j < around ? j + 1 : edge ? around : 1];
    if (i === end) return p.clone().multiplyScalar(.76).addScaledVector(west, .12).addScaledVector(east, .12);
    const left = grid[i - 1][j], right = grid[i + 1][j];
    const share = edge && (!j || j === around) ? .035 : .16;
    return p.clone().multiplyScalar(1 - 4 * share).addScaledVector(west, share).addScaledVector(east, share)
      .addScaledVector(left, share).addScaledVector(right, share);
  }));
  const tones = pleats(grid, fit, chin, top, join, around);
  // The cut for the texture runs down the centre of the brow and chest.
  // Join the cloth and its normals there, keeping both texture coordinates.
  for (const [i, row] of grid.entries()) {
    if (i <= top || i >= join) row[around] = row[0].lerp(row[around], .5);
  }
  // Ease the two halves of the opening into one arc across the forehead.
  const width = Math.round(face * .26);
  let brow = run(2 * width + 1, j => grid[top + abs(j - width)][j < width ? around : 0]);
  for (let pass = 0; pass < 3; pass++) brow = brow.map((p, j) => {
    if (!j || j === 2 * width) return p;
    return p.clone().multiplyScalar(.5).addScaledVector(brow[j - 1], .25).addScaledVector(brow[j + 1], .25);
  });
  brow.forEach((p, j) => { grid[top + abs(j - width)][j < width ? around : 0] = p; });
  grid[top][around] = grid[top][0];
  grid[0].fill(grid[0][0]);
  // A low specular response keeps the dark folds the colour of the yarn,
  // including when a turn brings them nearly edge-on to the light.
  const cloth = softParts({ ...context, own(value) {
    if (!fine || !value.isMeshStandardMaterial) return context.own(value);
    const { name, color, side, vertexColors, map, bumpMap, bumpScale } = value;
    return context.own(new MeshPhysicalMaterial({
      name, color, side, vertexColors, map, bumpMap, bumpScale, roughness: .93, specularIntensity: .1,
    }));
  } }, 'hijab');
  const anchors = cloth.anchors({ rows: 3, columns: 16, closeColumns: true, smooth: 0,
    at: (t, u) => t === 0 ? point(0, fit.centre.y + fit.radii.y, 0) : grid[join + Math.round(t * rows)][Math.round(u * around)],
  });
  function locate(i, j) {
    const u = j / around, back = 1 - smoothstep(cos(tau * u), .36, 1);
    const t = (i - join) / rows;
    return [.5 * smoothstep(t, -.09 * back, .34 + .05 * back) + .5 * smoothstep(t, .36, 1), u];
  }
  const main = sheet(grid.length, around + 1, (i, j) => grid[i][j], (i, j) => [j * 40 / around, i * .29]);
  const { normal } = main.attributes;
  for (let j = 0; j <= around; j++) normal.setXYZ(j, 0, 1, 0);
  for (let i = 1; i <= end; i++) if (i <= top || i >= join) {
    const k = i * (around + 1);
    const n = point().fromBufferAttribute(normal, k).add(point().fromBufferAttribute(normal, k + around)).normalize();
    for (const at of [k, k + around]) normal.setXYZ(at, n.x, n.y, n.z);
  }
  cloth.add('cloth', shade(main, k => tones[k]), anchors,
    k => locate(Math.floor(k / (around + 1)), k % (around + 1)));

  // Turn a narrow hem back inside the opening and along the lower edge.
  function hem(count, at, rolled = false) {
    const profile = rolled ? [[0, 0], [-1, -.26], [-1.8, .03], [-2.2, .75], [-2, 1.52], [-1.35, 2.01], [0, 2.16], [3, 1.96]] :
      [[0, 0], [-.65, .38], [-.8, 1.05], [-.2, 1.6], [3, 1.96]];
    const shape = sheet(profile.length, count, (i, j) => {
      const [row, col, dr, dc] = at(j), p = grid[row][col], [along, inset] = profile[i];
      const tangent = grid[row + dr][col + dc].clone().sub(p).normalize();
      const n = point().fromBufferAttribute(main.attributes.normal, row * (around + 1) + col);
      return p.clone().addScaledVector(tangent, along).addScaledVector(n, -inset);
    }, (i, j) => [j * .33, i * .06]);
    cloth.add('cloth', shade(shape, k => 1 - .48 * Math.floor(k / count) / (profile.length - 1)), anchors, k => locate(...at(k % count)));
  }
  hem(around + 1, j => [end, j, -1, 0], !tucked);
  hem(face * 2 + 1, j => [top + abs(j - face), j < face ? around : 0, 0, j < face ? -1 : 1]);

  // Follow the underside of the jaw in cross sections from chin to cheek.
  // The sides of the facing reach back past the chin to hide the collar.
  const axis = chin + 65;
  const jaw = relief(skin, p => p.y < chin - 9 || p.y > axis || p.z < 19 ? null :
    [70 * Math.atan2(p.x, axis - p.y), p.z, Math.hypot(p.x, axis - p.y)], [-130, 130, 20, 116], 2);
  const half = Math.round(face * .44), across = 2 * half + 1, depth = fine ? 12 : 7;
  const facing = sheet(depth, across, (i, j) => {
    const p = grid[join - abs(j - half)][j < half ? around : 0];
    const a = Math.atan2(p.x, axis - p.y);
    const t = i / (depth - 1) * (1 - smoothstep(abs(j - half) / half, .78, 1));
    const z = lerp(p.z, .73 * eye.z - 23 * smoothstep(abs(a), .5, .99), t);
    const radius = Math.hypot(p.x, axis - p.y);
    const r = t ? max(radius - 7 * t, jaw(70 * a, z) + 2.5) : radius;
    return point(r * sin(a), axis - r * cos(a), z);
  }, (i, j) => [j * .33, i * .29], { flip: true });
  cloth.add('cloth', shade(facing, k => .72 - .4 * Math.floor(k / across) / (depth - 1)), anchors, () => [0, 0]);

  // Bring one end over the other. The top edge doubles back under itself.
  // The folds spread over the chest and narrow to a pinch on the shoulder.
  if (!tucked) {
    const span = Math.round(around * .28), count = 2 * span + 1;
    const profile = fine ? [0, 0, .008, .02, .04, .08, .14, .2, .27, .35, .43, .52, .61, .69, .77, .85, .92, .96, .987, 1, 1.004, .995] :
      [0, .015, .055, .15, .26, .4, .55, .7, .85, .97, 1];
    const places = [];
    const end = sheet(profile.length, count, (i, j) => {
      const col = j < span ? around + j - span : j - span, a = tau * (j - span) / around;
      const u = profile[i], width = .11 + .45 * bell((a + .31) / 1.09);
      const t = .27 + .06 * cos(2 * a) - .16 * sin(a) + width * u;
      const row = join + rows * t, k = Math.floor(row);
      places.push(locate(row, col));
      const p = grid[k][col].clone().lerp(grid[k + 1][col], row - k);
      const side = sin(a), up = .33 + .89 * side ** 4;
      const fan = 4 * sin(10 * u + .7 * sin(2 * a)) + 2.4 * cos(19 * u + 2 * a);
      const soft = bell((u - .958) / .04) + 1.8 * bell((u - .058) / .068);
      const lift = 2.8 + (1 - smoothstep(u, .64, .97)) * (2 + width * (7 + fan)) + soft;
      const fold = i === 0 || i === profile.length - 1 ? 2 : fine && i === profile.length - 2 ? .93 : 0;
      const pin = smoothstep(j / span, 0, .26) * smoothstep(2 - j / span, 0, .2);
      return p.addScaledVector(point(side * cos(up), sin(up), cos(a) * cos(up)), lerp(-2, lift - fold, pin));
    }, (i, j) => [j * .43, profile[i] * 6]);
    cloth.add('cloth', shade(end, k => {
      const i = Math.floor(k / count);
      return i && i < profile.length - 1 ? 1 : .53;
    }), anchors, k => places[k]);
  }

  // A soft roll about seven millimetres wide follows the same arc inside.
  const roll = [[-3, 0], [1, .32], [5.8, .25], [7, 0], [7.6, -.42], [7.7, -.94], [7.3, -1.5], [6.4, -1.8]];
  const band = sheet(roll.length, brow.length, (i, j) => {
    const [down, out] = roll[i], u = (j - width) / width;
    const d = down * (1 - smoothstep(abs(u), .56, 1));
    const across = brow[min(j + 1, 2 * width)].clone().sub(brow[max(j - 1, 0)]);
    const length = Math.hypot(across.x, across.y);
    return brow[j].clone().add(point(d * across.y / length, -d * across.x / length, -3.25 + (.36 + .36 * abs(u)) * d + out));
  }, (i, j) => [j * .4, i * .12]);
  cloth.add('cap', band, anchors, () => [0, 0]);
  const look = { kind: 'fabric', roughness: .88, side: DoubleSide };
  cloth.finish({ cloth: { color, ...look, colors: true, ...cotton(fine) }, cap: { ...look, color: trim } });
}

function wrap(id, make, cover, options) {
  registerCover(id, cover);
  return part(id, ['head'], make, { ...options, adult: true });
}

export const parts = {
  hijab: wrap('hijab', hijab, { rim: () => -1, room, gather: 'all' }, { measure: dressedSurfaces, options: ['style', 'trim'] }),
  turban: wrap('turban', turban, { rim: a => rim(a) - .065, room, blend: .05, gather: 'long' }, { measure: () => false, options: ['volume', 'style', 'trim'] }),
};
const portrait = { at: 'eyes', offset: [0, .01, -.04], az: 26, el: 4, height: .42, hair: 'short' };
const shoulders = { at: 'eyes', offset: [0, -.11, -.04], az: 24, el: 4, height: .58, hair: 'long' };
export const catalog = [
  { id: 'hijab', label: 'Hijab', group: 'headwear', family: 'female', shot: shoulders,
    shots: [shoulders, { ...shoulders, az: -42, options: { style: 'tucked' } }] },
  { id: 'turban', label: 'Turban', group: 'headwear', family: 'male', shot: portrait, shots: [portrait, { ...portrait, az: 128, el: 12 },
    ...['dumalla', 'patiala', 'safa'].map(style => ({ ...portrait, offset: [0, .03, -.04], height: .5, options: { style } }))] },
];
