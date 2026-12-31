import { Color, MathUtils, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';
import { has, namePattern, selected } from '../shared/pattern-selection.mjs';

export { has, selected, selectPatterns } from '../shared/pattern-selection.mjs';

export const waist = figure => worldPoint(figure.bones.spine_01).y + .012;

// So far the skin runs on under a neckline, in metres, `z` in front of the neck.
// One can look into the opening from the side, and must not see where the skin
// ends. At the back the cloth lies close.
export const underNeck = z => MathUtils.lerp(.02, .045, MathUtils.smoothstep(z, -.02, .01));

// Cloth cut on a breast that hangs over the skin below is folded in there as well.
// Spread it up and down until it is one layer. `strength` tells how free each point is.
function unfold(points, index, strength, axis, top) {
  const mean = new Vector3(), part = new Float32Array(points.length), rings = new Map(), flat = [], turn = points.map(p => Math.atan2(p.x, p.z - axis));
  let found = false;
  for (let f = 0; f < index.length; f += 3) {
    const ids = [index[f], index[f + 1], index[f + 2]];
    if (ids.some(i => strength[i] < .02)) continue;
    flat.push(ids);
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[2] === ids[0]) continue;
    const [a, b, c] = ids.map(i => points[i]);
    // Not at the armpits, where the cloth folds at any chest.
    if (ids.some(i => strength[i] < .1 || Math.abs(turn[i]) > 1.15 || points[i].y > top)) continue;
    // Seen from the axis of the trunk, it faces the wrong way.
    const px = turn[ids[1]] - turn[ids[0]], qx = turn[ids[2]] - turn[ids[0]];
    if (px * (c.y - a.y) - (b.y - a.y) * qx > 0) continue;
    for (const i of ids) part[i] = 1;
    found = true;
  }
  if (!found) return false;
  for (const ids of flat) ids.forEach((i, j) => {
    if (!rings.has(i)) rings.set(i, new Map());
    // Close neighbours pull harder, or a fine patch of the mesh would shrink to a dot.
    for (const k of [ids[(j + 1) % 3], ids[(j + 2) % 3]]) rings.get(i).set(k, 1 / Math.max(1e-4, points[i].distanceTo(points[k])));
  });
  // The cloth within six centimetres of the fold gives way too, less and less.
  const fold = [...rings.keys()].filter(i => part[i]).map(i => points[i].clone());
  for (const i of rings.keys()) for (const p of fold) part[i] = Math.max(part[i], 1 - points[i].distanceTo(p) / .06);
  for (let pass = 0; pass < 300; pass++) for (const [i, near] of rings) {
    if (!part[i]) continue;
    mean.setScalar(0);
    let all = 0;
    for (const [j, pull] of near) mean.addScaledVector(points[j], pull), all += pull;
    const step = Math.min(1, 2 * part[i]) * MathUtils.smoothstep(strength[i], .02, .4);
    points[i].lerp(mean.divideScalar(all), step);
  }
  return true;
}

// Everyday cloth isn't cut to the breasts. It spans from one to the other, falls
// from where they stand out most and comes back in towards the hem. Read the front
// and the sides as distances from an upright axis, and fill in what lies below a crest.
// `cling` from 0 to 1 is jersey over a belly, which goes in below the bust instead.
function hang(figure, geometry, points, inset, index, crests, rib, cling) {
  const { smoothstep, clamp } = MathUtils, { min, max, abs, hypot, atan2 } = Math;
  const shoulder = worldPoint(figure.bones.upperarm_l), axis = shoulder.z - .02, low = waist(figure) - .02, foot = low + (rib ? .04 : .02), high = shoulder.y + .02;
  const columns = 61, rows = 56, reach = 1.75, dy = (high - low) / (rows - 1), arm = armTest(figure, { geometry });
  const at = p => [(atan2(p.x, p.z - axis) + reach) / (2 * reach) * (columns - 1), (p.y - low) / dy];
  const grid = new Float64Array(columns * rows), tops = crests.map(at), places = points.map(at);
  const far = p => hypot(p.x, p.z - axis), radii = points.map(far), stand = crests.map(far), sleeve = points.map((_, i) => arm(i));
  for (let f = 0; f < index.length; f += 3) {
    const ids = [index[f], index[f + 1], index[f + 2]], [a, b, c] = ids.map(i => tops[i]), det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (abs(det) < 1e-9 || ids.some(i => sleeve[i]) || max(a[0], b[0], c[0]) - min(a[0], b[0], c[0]) > columns / 2) continue;
    for (let j = max(0, Math.ceil(min(a[1], b[1], c[1]))); j <= min(rows - 1, max(a[1], b[1], c[1])); j++) for (let i = max(0, Math.ceil(min(a[0], b[0], c[0]))); i <= min(columns - 1, max(a[0], b[0], c[0])); i++) {
      const s = ((i - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (j - a[1])) / det, t = ((b[0] - a[0]) * (j - a[1]) - (i - a[0]) * (b[1] - a[1])) / det;
      if (s >= -1e-6 && t >= -1e-6 && s + t <= 1 + 1e-6) grid[j * columns + i] = max(grid[j * columns + i], stand[ids[0]] + s * (stand[ids[1]] - stand[ids[0]]) + t * (stand[ids[2]] - stand[ids[0]]));
    }
  }
  // Across: a straight pull from one crest to the next. Down: straight from the crest to the hem.
  const spread = new Float64Array(grid), clear = new Float64Array(columns);
  for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) for (let k = 1; k <= 14; k++) {
    const l = grid[j * columns + i - k], r = grid[j * columns + i + k], turn = 2 * reach / (columns - 1) * k;
    if (i - k >= 0 && i + k < columns && l && r) spread[j * columns + i] = max(spread[j * columns + i], 2 * l * r * Math.cos(turn) / (l + r));
  }
  for (let i = 0; i < columns; i++) {
    const line = [];
    for (let j = 0; j < rows; j++) if (spread[j * columns + i]) line.push([j, spread[j * columns + i]]);
    let from = 0;
    const crest = line.reduce((best, [, r], k) => r > line[best][1] ? k : best, 0);
    while (from < crest) {
      let to = from + 1, steepest = -Infinity;
      for (let k = from + 1; k <= crest; k++) {
        const slope = (line[k][1] - line[from][1]) / (line[k][0] - line[from][0]);
        if (slope >= steepest) [to, steepest] = [k, slope];
      }
      for (let k = from + 1; k < to; k++) {
        const o = line[k][0] * columns + i;
        spread[o] = MathUtils.lerp(line[from][1] + steepest * (line[k][0] - line[from][0]), spread[o], cling);
      }
      from = to;
    }
    // From a full chest it drops more steeply than that. A plain hem stands clear
    // of the waist there, and over a rib the cloth turns in.
    if (!crest) continue;
    const [first, hem] = line[0], [top, out] = line[crest], over = out - hem, full = (1 - cling) * smoothstep(over, .025, .07) * smoothstep((top - first) * dy, .08, .15);
    if (!rib) clear[i] = full;
    for (let k = 0; full && k < crest; k++) {
      const [row] = line[k], o = row * columns + i, t = (row - first) / (top - first);
      const drop = hem + over * (rib ? (.5 + .5 * t) * Math.sin(Math.PI / 2 * min(1, (row - first) * dy / .07)) : .5 + .5 * t);
      spread[o] += full * max(0, drop - spread[o]);
    }
  }
  // Round the crests: a blurred surface, moved out wherever it would cut one off by
  // as much as it lacks there, and that evenly over the whole neighbourhood.
  const filter = (field, passes, mix) => {
    for (let pass = 0; pass < passes; pass++) field = field.map((v, o) => {
      if (!grid[o]) return v;
      const i = o % columns;
      return mix(v, [i ? o - 1 : o, i < columns - 1 ? o + 1 : o, o >= columns ? o - columns : o, o < columns * (rows - 1) ? o + columns : o].map(k => grid[k] ? field[k] : v));
    });
    return field;
  };
  const blur = (v, near) => .4 * v + .15 * (near[0] + near[1] + near[2] + near[3]), round = filter(spread, 26, blur);
  const lack = filter(filter(spread.map((v, o) => max(0, v - round[o])), 7, (v, near) => max(v, ...near)), 18, blur);
  const smooth = round.map((v, o) => v && v + lack[o]);
  for (let pass = 0; pass < 40; pass++) clear.set(clear.map((v, i) => .5 * v + .25 * ((clear[i - 1] ?? v) + (clear[i + 1] ?? v))));
  // The hem goes with the lowest row that the cloth reaches.
  for (let o = columns * (rows / 4 | 0); o--;) smooth[o] ||= smooth[o + columns];
  points.forEach((p, n) => {
    const u = places[n][0], v = max(0, places[n][1]);
    if (sleeve[n] || u < 0 || u > columns - 1 || v > rows - 1) return;
    const i = min(u | 0, columns - 2), j = min(v | 0, rows - 2), a = u - i, b = v - j, o = j * columns + i;
    if (!smooth[o] || !smooth[o + 1] || !smooth[o + columns] || !smooth[o + columns + 1]) return;
    const to = (1 - b) * ((1 - a) * smooth[o] + a * smooth[o + 1]) + b * ((1 - a) * smooth[o + columns] + a * smooth[o + columns + 1]);
    // The hem, the neckline and the armholes stay where they are cut, and a rib
    // lies close before the cloth above it bulges.
    const way = abs(u / (columns - 1) * 2 - 1) * reach, edge = smoothstep(inset[n], .004, .05) * smoothstep(p.y, foot, foot + .035);
    const open = ((1 - a) * clear[i] + a * clear[i + 1]) * (1 - smoothstep(p.y, low + .1, low + .16));
    const share = max(edge, open) * (1 - smoothstep(way, .8, 1.45)) * (1 - smoothstep(p.y, shoulder.y - .07, shoulder.y));
    // Relaxing draws a fine mesh further in than a coarse one. At the flank, where
    // the cloth lies close again, it goes no deeper than it was cut.
    const flank = smoothstep(way, .8, 1.1) * (1 - smoothstep(p.y, shoulder.y - .07, shoulder.y));
    const from = max(radii[n], MathUtils.lerp(radii[n], min(stand[n], to), flank));
    const k = (from + share * clamp(to - from, -.012, .2)) / radii[n];
    p.x *= k;
    p.z = axis + (p.z - axis) * k;
    p.y -= .02 * open * (1 - smoothstep(way, .6, 1.45));
  });
}

// Where the finest patches of the mesh have drawn together, many faces would crowd
// on a millimetre or two and shade as a pit. Draw short edges together to one of
// their ends, unless a face beside them would turn over.
function thin(points, faces, index, strength) {
  const live = new Map(), around = new Map(), a = new Vector3(), b = new Vector3(), way = new Vector3();
  for (let k = 0; k < index.length; k += 3) {
    const ids = [index[k], index[k + 1], index[k + 2]];
    if (ids.every(i => strength[i] < .1)) continue;
    live.set(k, ids);
    for (const i of ids) around.set(i, (around.get(i) ?? new Set()).add(k));
  }
  const cross = ([p, q, r], out) => out.crossVectors(a.subVectors(points[q], points[p]), b.subVectors(points[r], points[p]));
  const near = i => new Set([...around.get(i)].flatMap(k => live.get(k)).filter(j => j !== i)), now = new Vector3(), then = new Vector3();
  function join(from, to) {
    const ring = near(to), all = [...around.get(from)];
    if ([...near(from)].filter(j => ring.has(j)).length !== 2) return false;
    way.setScalar(0);
    for (const k of new Set([...all, ...around.get(to)])) way.add(cross(live.get(k), now));
    way.normalize();
    const kept = all.filter(k => !live.get(k).includes(to)), moved = kept.map(k => live.get(k).map(i => i === from ? to : i));
    if (moved.some((ids, n) => {
      const size = cross(ids, now).length(), old = cross(live.get(kept[n]), then).length();
      return now.dot(way) < .4 * size || old > 1e-6 && now.dot(then) < .7 * size * old;
    })) return false;
    for (const k of all) {
      for (const i of live.get(k)) if (i !== from) around.get(i).delete(k);
      live.set(k, null);
    }
    kept.forEach((k, n) => {
      live.set(k, moved[n]);
      for (const i of moved[n]) around.get(i).add(k);
    });
    around.delete(from);
    return true;
  }
  for (let pass = 0, again = true; again && pass < 8; pass++) {
    const edges = [];
    again = false;
    for (const ids of live.values()) ids?.forEach((p, n) => {
      const q = ids[(n + 1) % 3], length = points[p].distanceTo(points[q]);
      if (length < .004 && strength[p] > .1 && strength[q] > .1) edges.push([length, p, q]);
    });
    for (const [, p, q] of edges.sort((x, y) => x[0] - y[0])) {
      if (around.has(p) && around.has(q) && near(p).has(q) && (join(p, q) || join(q, p))) again = true;
    }
  }
  const out = [];
  for (let k = 0; k < index.length; k += 3) {
    const ids = live.get(k);
    if (ids !== null) for (let j = 0; j < 3; j++) out.push(!ids || ids[j] === index[k + j] ? faces[k + j] : ids[j]);
  }
  return out;
}

// Relax the front of a shirt without moving its seams or sleeves, and let it hang.
export function drapeFront(figure, geometry, inset, rib, cling = 0) {
  const { position } = geometry.attributes, first = new Map(), open = new Set(), faces = geometry.index.array;
  const shoulder = worldPoint(figure.bones.upperarm_l), width = shoulder.x, { smoothstep } = MathUtils;
  const points = inset.map((_, i) => new Vector3().fromBufferAttribute(position, i));
  for (let k = 0; k < faces.length; k++) {
    const a = faces[k], b = faces[k % 3 === 2 ? k - 2 : k + 1];
    if (!open.delete(b * points.length + a)) open.add(a * points.length + b);
  }
  // Points on a seam of the texture come twice, a hair apart. They move as one.
  // Elsewhere two points as close as that are neighbours in a fine patch of the mesh.
  const seam = new Set([...open].map(edge => edge % points.length));
  const cell = v => Math.floor(1000 * v), own = points.map((p, i) => {
    if (!seam.has(i) || inset[i] < .012) return i;
    for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) {
      const twin = first.get([cell(p.x) + x, cell(p.y) + y, cell(p.z) + z].join())
        ?.find(j => points[j].distanceToSquared(p) < 2.5e-7 && !open.has(i * points.length + j) && !open.has(j * points.length + i));
      if (twin !== undefined) return twin;
    }
    const key = [p.x, p.y, p.z].map(cell).join();
    first.set(key, [...first.get(key) ?? [], i]);
    return i;
  }), index = faces.map(i => own[i]);
  const strength = points.map(({ x, z }, i) => smoothstep(inset[i], .012, .075) * smoothstep(z, .024, .093)
    * (1 - smoothstep(Math.abs(x) / width, .69, 1.07)));
  const panel = points.flatMap((_, i) => strength[i] ? [i] : []);
  const sleeve = armTest(figure, { geometry });
  const loose = points.map(({ x, z }, i) => sleeve(i) ? 0 : smoothstep(inset[i], .012, .06) * smoothstep(z, -.02, .03) * (1 - smoothstep(Math.abs(x) / width, .95, 1.15)));
  const crests = points.map(p => p.clone());
  const neighbours = new Map(panel.map(i => [i, []]));
  for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
    neighbours.get(index[k + j])?.push(points[index[k + (j + 1) % 3]]);
  }
  // The finest patches of the mesh can need more than one round.
  const average = new Vector3(), folded = () => unfold(points, index, loose, shoulder.z - .02, shoulder.y - .11);
  for (let round = 0; round < 4 && (folded() || !round); round++) for (let pass = 0; pass < 12; pass++) {
    for (const [i, ring] of neighbours) {
      average.setScalar(0);
      for (const p of ring) average.add(p);
      points[i].lerp(average.divideScalar(ring.length), .4 * strength[i]);
    }
  }
  // The rib at the hem follows the distance from the edge. Keep that level on a
  // stomach whose creases gave way above it.
  const hem = waist(figure);
  points.forEach((p, i) => p.y += (crests[i].y - p.y) * (1 - smoothstep(inset[i], .035, .08)) * (1 - smoothstep(crests[i].y, hem + .1, hem + .16)));
  // Relaxing would draw the cloth into the hollow in front of the shoulder, and a
  // fine mesh further than a coarse one. It lies there as it was cut.
  points.forEach((p, i) => p.lerp(crests[i], smoothstep(crests[i].y, shoulder.y - .1, shoulder.y - .03) * smoothstep(Math.abs(crests[i].x) / width, .45, .75)));
  hang(figure, geometry, points, inset, index, crests, rib, cling);
  own.forEach((from, i) => position.setXYZ(i, ...points[from].toArray()));
  geometry.setIndex(thin(points, faces, index, strength));
  geometry.computeVertexNormals();
}

// Distinguish the arms from the torso by joint influence, regardless of bind angles.
export function armShare(figure, { geometry: { attributes: { skinIndex, skinWeight } } }) {
  const arm = figure.skeleton.bones.map(bone => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(bone.name));
  return i => [0, 1, 2, 3].reduce((sum, j) => sum + (arm[skinIndex.getComponent(i, j)] ? skinWeight.getComponent(i, j) : 0), 0);
}
export function armTest(figure, mesh) {
  const share = armShare(figure, mesh);
  return i => share(i) > .5;
}

// Skin of the head. A full chin can hang below the neckline of a short neck,
// and no garment covers it.
export function headTest(figure, { geometry: { attributes: { skinIndex, skinWeight } } }) {
  const head = figure.skeleton.bones.map(bone => /^(head|jaw)$/.test(bone.name));
  return i => [0, 1, 2, 3].reduce((sum, j) => sum + (head[skinIndex.getComponent(i, j)] ? skinWeight.getComponent(i, j) : 0), 0) > .6;
}

// Metres left to the end of a sleeve or leg that reaches a share of the limb.
export function limbLength({ bones }, from, to, share) {
  const limbs = ['l', 'r'].map(s => {
    const start = worldPoint(bones[from + s]), along = worldPoint(bones[to + s]).sub(start), length = along.length();
    return { start, along: along.normalize(), length };
  });
  const p = new Vector3();
  return point => {
    const { start, along, length } = limbs[point.x > 0 ? 0 : 1];
    return share * length - p.subVectors(point, start).dot(along);
  };
}

// How much a point on the skin belongs to the outside of the thigh, from 0 to 1. The opening of a
// short leg stands wide there, and a squat shows the skin nearly a hand's breadth up it.
export const outsideThigh = (x, z, hip) => MathUtils.smoothstep(Math.abs(x) - Math.abs(hip.x), .02, .06) * MathUtils.smoothstep(z - hip.z, -.045, -.015);

// The wrists that carry a watch, which a sleeve leaves free.
const wristsWith = ({ accessories }, worn) => new Set((accessories ?? []).filter(a => worn.test(a.id ?? a)).map(a => a.socket ?? 'wrist_l'));
export const watchedWrists = recipe => wristsWith(recipe, /watch$|^fitness_band$/);
// The wrists with anything on them that a cuff has to go over.
export const adornedWrists = recipe => wristsWith(recipe, /(watch|bracelet)$|^fitness_band$/);

// A belt over the clothes holds the hem of a top in.
export const belted = ({ accessories }) => (accessories ?? []).some(a => (a.id ?? a) === 'belt');

// The wrists in a forearm cast. No cuff goes over one.
export const castWrists = ({ accessories } = {}) => new Set((accessories ?? []).filter(a => (a.id ?? a) === 'cast').map(a => a.socket ?? 'wrist_l'));

// Metres from the middle of the limb.
export function limbRadius({ bones }, from, to) {
  const limbs = ['l', 'r'].map(s => {
    const start = worldPoint(bones[from + s]);
    return { start, along: worldPoint(bones[to + s]).sub(start).normalize() };
  });
  const p = new Vector3();
  return point => {
    const { start, along } = limbs[point.x > 0 ? 0 : 1];
    return p.subVectors(point, start).cross(along).length();
  };
}

// A belt seam or covered sleeve depends on what else is in the outfit,
// including pieces installed later. Classify just the built-in patterns: each
// family includes its own when it loads, whichever others there are.
const tops = [], coats = [], dyes = new Map();
export function includePatterns(parts) {
  for (const [id, { slots, install }] of Object.entries(parts)) {
    namePattern(install, id);
    if (install.dye) dyes.set(id, install.dye);
    if (slots.includes('outerwear')) coats.push(id);
    if (slots.includes('top')) tops.push(id);
  }
  return parts;
}
const openly = (recipe, id) => Number(selected(recipe, id)?.open) > 0;
// A coat hides the whole top unless it is worn open.
export const coversTop = recipe => coats.some(id => has(recipe, id) && !openly(recipe, id));
export const hasSkirt = recipe => has(recipe, 'pencil_skirt', 'a_line_skirt', 'maxi_skirt', 'pleated_skirt');
export const hasTop = recipe => has(recipe, ...coats, ...tops);
// Anything over the top, open or closed.
export const hasCoat = recipe => has(recipe, ...coats) || tops.some(id => openly(recipe, id));

// What one sees of the top under an open coat.
export function coverBeneath(recipe, { slot }) {
  const id = slot === 'outerwear' && tops.find(id => selected(recipe, id) !== undefined), part = id && selected(recipe, id);
  const color = part?.options?.color ?? part?.color ?? dyes.get(id) ?? '#f1ece0', trim = part?.options?.trim ?? part?.trim;
  return { color, trim: new Color(trim ?? color).multiplyScalar(trim ? 1 : .86), shirt: id === 'oxford_shirt' };
}

export function ankleShare(recipe) {
  if (has(recipe, 'chelsea_boot')) return .72;
  if (has(recipe, 'hiking_boot')) return .75;
  if (has(recipe, 'work_boot')) return .75;
  if (has(recipe, 'high_top')) return .80;
  return .895;
}
