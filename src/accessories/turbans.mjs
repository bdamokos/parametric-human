// More ways to tie a turban, built up turn by turn as the cloth is wound.
// Measured in millimetres in the head socket. Sources: docs/world-dress.md.
import { BufferGeometry, DoubleSide, Float32BufferAttribute, MathUtils, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { dressedSurfaces, point, tau } from './kit.mjs';
import { relief, sheet, softParts } from './wraps.mjs';

const { abs, asin, atan2, cos, exp, max, min, PI, sin } = Math, { lerp, smoothstep } = MathUtils;
const bell = x => exp(-x * x), clamp = MathUtils.clamp;
const crown = PI / 2 - .004;

// The outside of the turban: how far it stands off the scalp in the direction
// `d`, `height` over the rim, and how much taller than the head it is.
// Turns lie in planes that lean to one side. `lean` is positive where a turn
// is low at the wearer's right and high at the left, `back` where it rises to
// the front. Each turn covers what was wound before from its lower edge up.
const styles = {
  // A tall dome of many thin, tight layers that cross above the brow. The cloth
  // wound first shows there.
  dumalla: volume => ({
    stand: (d, height) => 9 + (15 + 12 * volume) * smoothstep(height, -.04, .55) * (1 - .35 * smoothstep(d.y, .45, 1)),
    rise: d => (38 + 44 * volume) * smoothstep(d.y, -.02, .97),
    ears: true,
    turns: [
      { lean: 0, back: .28, from: -.2, thick: 0, ply: 1, trim: true, crease: (u, a) => .3 * sin(30 * u + a) },
      ...Array.from({ length: 14 }, (_, k) => [-1, 1].map(side => ({
        lean: side * (.62 - .022 * k), back: .36 - .008 * k, from: -.114 + .068 * k, thick: .8, ply: 1,
        crease: (u, a) => .2 * sin(26 * u + 1.5 * sin(2 * a + k)) + .1 * sin(3 * a + 2 * k),
      }))).flat(),
    ],
  }),
  // Clear, even layers on both sides, wound left and right by turns, so that
  // they meet in points above the brow. The rolled edge of one, half its
  // `ply`, stays below the next.
  patiala: volume => ({
    stand: (d, height) => 8 + (11 + 9 * volume) * smoothstep(height, -.04, .5) + (10 + 12 * volume) * d.x * d.x * smoothstep(height, .16, .9) + 13 * abs(d.x) * bell((d.y - .66) / .26) +
      7 * max(0, d.z) ** 2 * smoothstep(height, .15, .6),
    rise: d => (24 + 36 * volume) * smoothstep(d.y, 0, .92),
    ears: true,
    turns: [
      { lean: 0, back: .28, from: -.2, thick: 0, ply: 1, trim: true, crease: () => 0 },
      ...Array.from({ length: 10 }, (_, k) => [-1, 1].map(side => ({
        lean: side * (.56 - .012 * k), back: .33, from: -.114 + .092 * k, thick: .95, ply: 1.7, crease: (u, a) => .22 * sin(8 * u - side * a),
      }))).flat(),
    ],
  }),
  // Thick twisted coils round the head, with one end left to hang down the back.
  safa: volume => ({
    stand: (d, height) => 7 + (8 + 8 * volume) * smoothstep(height, -.05, .4),
    rise: d => (6 + 14 * volume) * smoothstep(d.y, 0, .95),
    turns: [
      { lean: 0, back: .28, from: -.2, thick: 0, ply: 1, crease: (u, a) => .6 * sin(14 * u + 2 * sin(2 * a)) },
      ...Array.from({ length: 6 }, (_, k) => ({
        lean: (k % 2 ? -1 : 1) * .15, back: .2 - .03 * k, from: -.09 + .135 * k, thick: 1.2, ply: 0, coil: .27, bulge: 11 + 6 * volume,
        crease: (u, a) => 1.2 * sin(24 * a + k), twist: k % 2 ? -1 : 1,
      })),
      { lean: .1, back: 0, from: .72, thick: 1.2, ply: 2, crease: (u, a) => (1.7 * sin(13 * a + 2 * sin(3 * a)) + .9 * sin(23 * a)) * smoothstep(1 - u, 0, .3) },
    ],
    tail: true,
  }),
};
export const turbanStyles = ['crossed', ...Object.keys(styles)];

// How far the ears stand off the scalp, by the way round the head and the height.
function* earsOf({ figure, frame }, fit) {
  const across = 90, up = 24, low = -.75, step = tau / across, reach = new Float64Array(across * up), d = point();
  for (const mesh of figure.lod[0].filter(m => m.isSkinnedMesh && m.material.name === 'Human_skin')) {
    const points = fittedPositions(mesh), v = point();
    for (let k = 0; k < points.length; k += 3) {
      v.fromArray(points, k).applyMatrix4(frame).multiplyScalar(1000).sub(fit.centre);
      if (abs(v.x) < .75 * fit.radii.x || v.length() > 1.6 * fit.radii.x) continue;
      d.copy(v).divide(fit.radii).normalize();
      const i = Math.round((atan2(d.x, d.z) + PI) / step) % across, j = Math.round((d.y - low) / .05);
      if (j < 0 || j >= up) continue;
      reach[i * up + j] = max(reach[i * up + j], v.length() - fit.offset(d, 0).sub(fit.centre).length());
    }
    yield;
  }
  // Cloth drawn over an ear slants off on all sides.
  for (let pass = 0; pass < 8; pass++) for (let i = 0; i < across; i++) for (let j = 0; j < up; j++) {
    const at = (a, b) => reach[(a + across) % across * up + clamp(b, 0, up - 1)];
    reach[i * up + j] = max(at(i, j), at(i - 1, j) - 3.5, at(i + 1, j) - 3.5, at(i, j - 1) - 3, at(i, j + 1) - 3);
  }
  return d => {
    const x = (atan2(d.x, d.z) + PI) / step, y = clamp((d.y - low) / .05, 0, up - 1.001), i = Math.floor(x), j = Math.floor(y);
    const at = (a, b) => reach[a % across * up + b];
    return lerp(lerp(at(i, j), at(i + 1, j), x - i), lerp(at(i, j + 1), at(i + 1, j + 1), x - i), y - j);
  };
}

const axis = ({ lean, back }) => point(-sin(lean), cos(lean) * cos(back), -sin(back)).normalize();

export function* woundTurban(context, style, fit, { rim, cotton, shade }) {
  const { figure, options: { color = '#365675', volume = .55, trim = color } } = context;
  const fine = figure.atLeast('trim', 'fitted');
  const { stand, rise, turns, tail, ears } = styles[style](volume);
  // Over uncut hair it comes down over the ears and the nape.
  const over = ears && (yield* earsOf(context, fit)), lower = a => .16 * (1 - smoothstep(cos(a), .22, .66)) * (1 - .65 * smoothstep(-cos(a), .35, 1));
  const edge = a => asin(rim(a) - (ears ? lower(a) : 0)), around = fine ? 120 : 60;
  function place(d, out) {
    const a = atan2(d.x, d.z), low = edge(a), h = asin(clamp(d.y, -1, 1));
    // Below the rim the cloth turns in under itself, back to the head.
    const under = smoothstep(low - h, 0, .09), q = h < low ? point(cos(low) * sin(a), sin(low), cos(low) * cos(a)) : d;
    const p = fit.offset(q, max(3, lerp(max(stand(q, h - low), over ? over(q) + 2.5 : 0) + out, 6, under)));
    p.y += rise(q) + 2.5 * under;
    return p;
  }
  let thick = 0;
  const wound = turns.map(turn => {
    thick += turn.thick;
    return { ...turn, base: thick, n: axis(turn) };
  });
  // How far a direction lies above the lower edge of the turns that follow.
  // A coil is round and hides nothing for certain.
  const covered = (d, k) => wound.slice(k + 1).reduce((most, { n, from, coil }) => coil ? most : max(most, d.dot(n) - from), -1);
  const shapes = { cloth: [], trim: [] };
  for (const [k, { n, from, base, ply, crease, coil, bulge = 0, twist, trim: other }] of wound.entries()) {
    const e = point(0, 0, 1).addScaledVector(n, -n.z).normalize(), side = n.clone().cross(e);
    const top = coil ? asin(min(.99, from + coil)) : crown, low = asin(from), rows = coil ? (fine ? 13 : 8) : fine ? 26 : 14;
    // Close steps at the folded edge, wider ones where the cloth lies flat.
    const steps = Array.from({ length: rows }, (_, i) => coil ? i / (rows - 1) : (i / (rows - 1)) ** 1.7);
    const spots = [];
    const shape = sheet(rows, around, (i, j) => {
      // The threads of a twisted coil run slantwise, and so do its stripes.
      const u = steps[i], h = lerp(low, top, u), t = tau * j / around, a = t + (twist ?? 0) * .3 * u;
      const d = n.clone().multiplyScalar(sin(h)).addScaledVector(e, cos(h) * cos(a)).addScaledVector(side, cos(h) * sin(a));
      spots.push(d);
      const lip = smoothstep(h - low, 0, .022);
      const out = coil ? base - 12 + (12 + bulge) * sin(PI * u) ** .5 + crease(u, t) * sin(PI * u) :
        base + lerp(-ply, 0, lip) + ply * .5 * bell((h - low - .03) / .03) + crease(u * (top - low) / .5, a) * smoothstep(h - low, .02, .1);
      return place(d, out);
    }, (i, j) => [j * 44 / around, steps[i] * 14 * (top - low)], { closeColumns: true, flip: true });
    const across = around + 1, spot = v => spots[Math.floor(v / across) * around + v % across % around];
    shade(shape, v => {
      const over = covered(spot(v), k), u = steps[Math.floor(v / across)];
      // The next turn throws its shadow on this one, and each edge is folded.
      const near = coil ? 0 : .42 * smoothstep(over, -.045, .004), fold = coil ? .3 * (1 - sin(PI * u) ** .5) : .3 * (1 - smoothstep(u, 0, .012));
      return 1 - max(near, fold);
    });
    // Leave out what lies hidden under later turns or was folded away.
    const faces = { cloth: [], trim: [] }, index = shape.index.array;
    for (let f = 0; f < index.length; f += 3) {
      const three = [index[f], index[f + 1], index[f + 2]], ds = three.map(spot);
      if (ds.every(d => covered(d, k) > (coil ? .22 : .05)) || ds.every(d => edge(atan2(d.x, d.z)) - asin(clamp(d.y, -1, 1)) > .13)) continue;
      const j = Math.floor(f / 6) % around, period = fine ? 10 : 5;
      const striped = twist && j % period < period * .3;
      faces[striped || other ? 'trim' : 'cloth'].push(...three);
    }
    for (const [name, list] of Object.entries(faces)) if (list.length) {
      const piece = new BufferGeometry().setIndex(list);
      for (const [key, value] of Object.entries(shape.attributes)) piece.setAttribute(key, value);
      shapes[name].push(compact(piece));
    }
    yield;
  }
  const look = { kind: 'fabric', side: DoubleSide };
  for (const [name, list] of Object.entries(shapes)) if (list.length) {
    context.finish(name === 'cloth' ? 'cotton' : name, name === 'cloth' ? color : trim, list, 0, .9, { ...look, uv: true, colors: true, ...cotton(fine) });
  }
  if (tail) yield* hanging(context, fit, { color, trim, fine, cotton, shade, look, start: place(point(.05, -.16, -.99).normalize(), 4) });
}

// Keep only the corners that are used.
function compact(shape) {
  const at = new Map(), index = shape.index.array.map(v => at.get(v) ?? (at.set(v, at.size), at.size - 1));
  const used = [...at.keys()], out = new BufferGeometry().setIndex([...index]);
  for (const [key, { array, itemSize }] of Object.entries(shape.attributes)) {
    out.setAttribute(key, new Float32BufferAttribute(used.flatMap(v => [...array.slice(v * itemSize, (v + 1) * itemSize)]), itemSize));
  }
  return out;
}

// The free end leaves the coils at the nape and lies down the back in pleats.
function* hanging(context, fit, { color, trim, fine, cotton, shade, look, start }) {
  const { figure, frame, local } = context, surfaces = [], neck = local('neck_01');
  for (const mesh of figure.lod[0].filter(m => m.isSkinnedMesh && dressedSurfaces('head', m.userData.flesh ? 'Human_skin' : m.material.name))) {
    const points = fittedPositions(mesh);
    surfaces.push({ index: (mesh.geometry.userData.fullIndex ?? mesh.geometry.index).array, vertices:
      Array.from({ length: points.length / 3 }, (_, i) => new Vector3().fromArray(points, 3 * i).applyMatrix4(frame).multiplyScalar(1000)) });
    yield;
  }
  const bottom = neck.y - 390, wall = relief(surfaces, p => p.z < 60 && abs(p.x) < 190 ? [p.x, p.y, -p.z] : null, [-150, 170, bottom - 20, start.y + 20], 5);
  const rows = fine ? 34 : 18, columns = fine ? 25 : 13;
  const width = t => lerp(27, 74, smoothstep(t, 0, .8)), middle = t => start.x + 14 * smoothstep(t, 0, 1);
  // Hang from the coils: the cloth never comes closer than the back it lies on.
  const line = Array.from({ length: rows }, (_, i) => {
    const t = i / (rows - 1), y = lerp(start.y, bottom, t);
    return Array.from({ length: columns }, (_, j) => max(wall(middle(t) + width(t) * (2 * j / (columns - 1) - 1), y) + 6, -400));
  });
  // Straight down from the coils, and then along the back.
  let depth = line.map((row, i) => row.map(z => max(z, -start.z - 6 - 90 * i / (rows - 1))));
  for (let pass = 0; pass < 14; pass++) depth = depth.map((row, i) => row.map((z, j) => i ? max(line[i][j], .4 * z +
    .15 * (row[max(0, j - 1)] + row[min(columns - 1, j + 1)] + depth[i - 1][j] + depth[min(rows - 1, i + 1)][j])) : z));
  const at = (i, j) => {
    const t = i / (rows - 1), u = 2 * j / (columns - 1) - 1;
    const pleat = lerp(5.5, 4, t) * (.5 + .5 * cos(3.5 * PI * u + .5 * sin(3 * t)));
    return point(middle(t) + width(t) * u + 3 * sin(5 * t + u), lerp(start.y, bottom, t) + 5 * u * t, -depth[i][j] - pleat);
  };
  const soft = softParts(context, 'turban');
  const anchors = soft.anchors({ rows: 5, columns: 3, at: (t, u) => t ? at(Math.round(t * (rows - 1)), Math.round(u * (columns - 1))) : point(0, fit.centre.y + fit.radii.y, 0) });
  const main = sheet(rows, columns, at, (i, j) => [j * .5, i * .8], { flip: true });
  shade(main, v => .72 + .28 * cos(3.5 * PI * (2 * (v % columns) / (columns - 1) - 1)) ** 2 - .3 * bell(Math.floor(v / columns) / 1.5));
  const end = { top: neck.y - 20, bottom }, locate = v => [Math.floor(v / columns) / (rows - 1), v % columns / (columns - 1)];
  // A border in the second colour closes the end.
  const index = main.index.array, cut = (rows - (fine ? 4 : 3)) * (columns - 1) * 6;
  for (const [name, list] of [['tail', index.slice(0, cut)], ['border', index.slice(cut)]]) {
    const piece = main.clone().setIndex([...list]);
    soft.add(name, piece, anchors, locate, end, v => 2 * (v % columns) / (columns - 1) - 1);
  }
  const cloth = { ...look, roughness: .9, colors: true, ...cotton(fine) };
  soft.finish({ tail: { color, ...cloth }, border: { color: trim, ...cloth } });
}
