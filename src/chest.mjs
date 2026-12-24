// The shape of an adult's chest: breasts of any size, height and form, and a
// man's flat, muscular or soft chest. The skin over the ribs is read as a wall
// and the depth of the soft tissue on it. Traits change that depth, and droop
// lets each point sink by an amount that depends on its depth alone. Such a map
// never puts two points in one place, so the fold under a breast can't cut into
// the skin below. The result acts as one more identity target.
import { Float32BufferAttribute, MathUtils, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { addIdentity, plain } from './geometry.mjs';
import { fittedPositions } from './garment.mjs';
import { finite, worldPoint } from './math.mjs';
import { finish } from './shared/pose-grid.mjs';

export const CHEST = 'chest';
const { traits, range } = contract.chest, { smoothstep, clamp, lerp } = MathUtils;
const { abs, atan2, cos, exp, hypot, max, min, sign, sin, sqrt, PI } = Math;
const sides = { l: 1, r: -1 };

/** `{ size: .5 }` checked, or null for the chest of the base. */
export function readChest(value = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected chest as an object of traits');
  for (const [name, v] of Object.entries(value)) {
    if (!traits.includes(name)) throw new RangeError('Unknown chest trait ' + name + ', not one of ' + traits.join(', '));
    if (finite(v, 'chest.' + name) < range[0] || v > range[1]) throw new RangeError('Expected chest.' + name + ' from ' + range[0] + ' to ' + range[1]);
  }
  return Object.values(value).some(Boolean) ? value : null;
}

// The trunk in cylinder coordinates about an upright axis inside it: the way
// round from the breastbone in radians, the height and the distance.
const TURN = 1.35, COLUMNS = 109, ROWS = 91;
const armed = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/;

function armShares({ geometry: { attributes: { skinIndex, skinWeight } }, skeleton }) {
  const arm = skeleton.bones.map(bone => armed.test(bone.name)), joints = plain(skinIndex), weights = plain(skinWeight);
  return i => {
    let sum = 0;
    for (let k = 4 * i; k < 4 * i + 4; k++) if (arm[joints[k]]) sum += weights[k];
    return sum;
  };
}

// The skin of the base, also when it is refined or partly cut away under clothes.
const wholeSkin = ({ userData, index }) => userData.sourceFull ?? userData.fullIndex ?? userData.sourceIndex ?? index;

// The front of the trunk as a grid of distances from the axis.
function* frontOf(mesh, points, frame) {
  const index = wholeSkin(mesh.geometry), { axis, low, high } = frame, share = armShares(mesh), front = new Float64Array(COLUMNS * ROWS).fill(NaN);
  const du = 2 * TURN / (COLUMNS - 1), dv = (high - low) / (ROWS - 1), place = [0, 1, 2].map(() => [0, 0, 0]);
  for (let f = 0; f < index.count; f += 3) {
    if (f % 24576 === 0) yield;
    let out = false;
    for (let k = 0; k < 3; k++) {
      const i = index.getX(f + k), x = points[3 * i], y = points[3 * i + 1], z = points[3 * i + 2] - axis, turn = atan2(x, z);
      if (y < low - .02 || y > high + .02 || abs(turn) > TURN + .1 || share(i) > .5) { out = true; break; }
      place[k][0] = (turn + TURN) / du;
      place[k][1] = (y - low) / dv;
      place[k][2] = hypot(x, z);
    }
    if (out) continue;
    const [a, b, c] = place, det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (abs(det) < 1e-9) continue;
    for (let j = max(0, Math.ceil(min(a[1], b[1], c[1]))); j <= min(ROWS - 1, max(a[1], b[1], c[1])); j++) for (let i = max(0, Math.ceil(min(a[0], b[0], c[0]))); i <= min(COLUMNS - 1, max(a[0], b[0], c[0])); i++) {
      const s = ((i - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (j - a[1])) / det, t = ((b[0] - a[0]) * (j - a[1]) - (i - a[0]) * (b[1] - a[1])) / det;
      if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
      const at = j * COLUMNS + i, r = a[2] + s * (b[2] - a[2]) + t * (c[2] - a[2]);
      if (!(front[at] >= r)) front[at] = r;
    }
  }
  return front;
}

// The grid at any place, on a straight line between its points.
const sampler = (grid, { low, high }) => (turn, y) => {
  const u = clamp((turn + TURN) / (2 * TURN) * (COLUMNS - 1), 0, COLUMNS - 1.001), v = clamp((y - low) / (high - low) * (ROWS - 1), 0, ROWS - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, at = j * COLUMNS + i;
  return (1 - b) * ((1 - a) * grid[at] + a * grid[at + 1]) + b * ((1 - a) * grid[at + COLUMNS] + a * grid[at + COLUMNS + 1]);
};

// The reach of the soft tissue round its middle, in metres on a trunk with `size`
// one: towards the breastbone, the arm, up and down. The upper end thins out
// slowly, the lower one ends in the fold, which lies at the edge of the muscle in men.
const REACH = { female: { in: .078, out: .078, up: .108, down: .064 }, male: { in: .080, out: .078, up: .098, down: .082 } };
const roundOf = (u, v, reach) => {
  const across = u * lerp(1 / reach.in, 1 / reach.out, smoothstep(u, -.03, .03)), along = v * lerp(1 / reach.down, 1 / reach.up, smoothstep(v, -.03, .03));
  return hypot(across, along);
};

// The ribs under the tissue: what lies round it, drawn on like a skin over a drum.
function wallOf(front, frame, middles) {
  const { low, high, size, radius, soft } = frame, wall = Float64Array.from(front), inside = [];
  // Where no skin of the trunk lies, it goes on as its neighbours do.
  for (let j = 0; j < ROWS; j++) for (let i = (COLUMNS >> 1) + 1; i < COLUMNS; i++) for (const [at, from] of [[i, i - 1], [COLUMNS - 1 - i, COLUMNS - i]]) if (Number.isNaN(wall[j * COLUMNS + at])) wall[j * COLUMNS + at] = wall[j * COLUMNS + from];
  const filled = Float64Array.from(wall), reach = Object.fromEntries(Object.entries(soft).map(([k, v]) => [k, 1.06 * size * v]));
  for (let j = 1; j < ROWS - 1; j++) for (let i = 1; i < COLUMNS - 1; i++) {
    const turn = -TURN + 2 * TURN * i / (COLUMNS - 1), y = low + (high - low) * j / (ROWS - 1), middle = middles[turn < 0 ? 'r' : 'l'];
    if (roundOf((abs(turn) - abs(middle.turn)) * radius, y - middle.y, reach) < 1) inside.push(j * COLUMNS + i);
  }
  const du = 2 * TURN * radius / (COLUMNS - 1), dv = (high - low) / (ROWS - 1), a = 1 / du ** 2, b = 1 / dv ** 2;
  for (let pass = 0; pass < 260; pass++) for (const at of inside) {
    const mean = (a * (wall[at - 1] + wall[at + 1]) + b * (wall[at - COLUMNS] + wall[at + COLUMNS])) / (2 * (a + b));
    wall[at] += 1.85 * (mean - wall[at]);
  }
  return { wall: sampler(wall, frame), front: sampler(filled, frame) };
}

const placeOf = (points, { ids, share }) => ids.reduce((p, i, k) => p.add(new Vector3().fromArray(points, 3 * i).multiplyScalar(share[k])), new Vector3());

// Where the frame of the trunk lies: from the lowest rib to the neck.
function frameOf(place, family) {
  const ribs = place('spine_03'), neck = place('neck_01'), arm = place('upperarm_l');
  const size = (neck.y - ribs.y) / .33;
  // Below the breast lies some belly, which a drooping one comes to rest on.
  return { size, low: ribs.y - .21 * size, high: neck.y - .03 * size, axis: arm.z - .07 * size, radius: .2 * size, ribs: ribs.y, soft: REACH[family] ?? REACH.female };
}

/**
 * The two points of a base on which the chest stands out furthest, as a triangle
 * of the finest skin and a share of each corner. They stay with their skin on
 * every figure made from the base. Null for a body without a chest.
 */
const apexes = new WeakMap();
export function* chestApex(mesh, place, family) {
  const key = mesh.geometry.attributes.uv ?? mesh.geometry.attributes.skinIndex;
  if (apexes.has(key)) return apexes.get(key);
  apexes.set(key, null);
  if (!mesh.geometry.index || !mesh.geometry.attributes.uv) return null;
  const points = plain(mesh.geometry.userData.fullPosition ?? mesh.geometry.attributes.position), frame = frameOf(place, family), { size, radius, low, high } = frame;
  const front = yield* frontOf(mesh, points, frame), found = {};
  // First guess: a third of the way from the ribs to the neck. Men have it a little higher and further out.
  const guess = family === 'male' ? { turn: .105 * size / radius, y: frame.ribs + .150 * size } : { turn: .092 * size / radius, y: frame.ribs + .108 * size };
  let middle = guess;
  for (let round = 0; round < 3; round++) {
    const { wall, front: skin } = wallOf(front, frame, { l: middle, r: middle });
    let sum = 0, turn = 0, y = 0, most = 0;
    const list = [];
    for (let a = -.045; a <= .045; a += .003) for (let b = -.045; b <= .045; b += .003) {
      const t = middle.turn + a * size / radius, h = middle.y + b * size, deep = .5 * (skin(t, h) + skin(-t, h) - wall(t, h) - wall(-t, h));
      if (hypot(a, b) < .045) list.push([t, h, deep]), most = max(most, deep);
    }
    if (!(most > .004)) return null;
    for (const [t, h, deep] of list) {
      const w = max(0, deep / most - .75) ** 2;
      sum += w;
      turn += w * t;
      y += w * h;
    }
    middle = { turn: turn / sum, y: y / sum };
  }
  if (family === 'male') middle = { turn: lerp(middle.turn, guess.turn, .6), y: lerp(middle.y, guess.y, .3) };
  else middle.turn = lerp(middle.turn, guess.turn, .6);
  const index = wholeSkin(mesh.geometry), share = armShares(mesh);
  for (const [side, way] of Object.entries(sides)) {
    let best = -Infinity;
    for (let f = 0; f < index.count; f += 3) {
      const ids = [0, 1, 2].map(k => index.getX(f + k));
      if (points[3 * ids[0] + 1] < low || points[3 * ids[0] + 1] > high) continue;
      const [a, b, c] = ids.map(i => [atan2(points[3 * i], points[3 * i + 2] - frame.axis), points[3 * i + 1], hypot(points[3 * i], points[3 * i + 2] - frame.axis)]);
      const p = [way * middle.turn, middle.y], det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (abs(a[0] - p[0]) > .3 || abs(det) < 1e-12) continue;
      const s = ((p[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[1] - a[1])) / det, t = ((b[0] - a[0]) * (p[1] - a[1]) - (p[0] - a[0]) * (b[1] - a[1])) / det;
      if (s < -1e-9 || t < -1e-9 || s + t > 1 + 1e-9 || a[2] < best || share(ids[0]) > .5) continue;
      best = a[2];
      found[side] = { ids, share: [1 - s - t, s, t] };
    }
    if (!found[side]) return null;
  }
  apexes.set(key, found);
  return found;
}

// How far the tissue of one side stands out, in shares of its height, on a dome with
// a round lower half and a slope above. `fullness` fills that slope or empties it.
function dome(reach, { up, down }) {
  return (u, v) => {
    const r = roundOf(u, v, reach);
    if (r >= 1) return 0;
    // Below an exponent of one the edge would stand upright, so it starts with a slope.
    const w = 1 - r * r, by = lerp(down, up, smoothstep(v / reach.up, -.35, .55));
    return by < 1 ? w * ((w + .07) / 1.07) ** (by - 1) : w ** by;
  };
}
// The chest muscle: a broad plate with a firm lower edge.
const plate = size => (u, v) => {
  const x = u / (u < 0 ? .088 : .072) / size, y = v / (v < 0 ? .050 : .098) / size, r = (abs(x) ** 2.6 + abs(y) ** 2.6) ** (1 / 2.6);
  return r < 1 ? (1 - r * r) ** (v < 0 ? 1.4 : 1.7) : 0;
};
// Tissue that sinks bends down like a loaded beam and keeps its thickness: a layer
// at the share `p` of the full height turns by `turn * p`. It can't turn so far that
// the lower side meets the ribs, and what is missing then slides down along them.
function bendOf(sunk, top, reach, size) {
  const turn = min(.9 * sunk, .6 * top / reach.down, 1.1), low = abs(turn) < 1e-3 ? 0 : (1 - cos(turn)) / turn;
  // Skin gives only so much.
  const slide = max(0, min(1.05 * sunk, .125 * size / max(top, 1e-4)) - low);
  return { turn, slide };
}
const integrate = (field, size) => {
  const step = .004 * size;
  let sum = 0;
  for (let u = -.18 * size; u < .18 * size; u += step) for (let v = -.16 * size; v < .2 * size; v += step) sum += field(u, v);
  return sum * step * step;
};

// The ribs, the tissue on them and its volume on each side in cubic metres.
const usualReach = ({ size, soft }, far) => ({ in: min(soft.in * size, .97 * far), out: soft.out * size, up: soft.up * size, down: soft.down * size });
function* measureTrunk(mesh, points, place, apex, family) {
  const frame = frameOf(place, family), { axis, size, radius } = frame, middles = {}, held = {};
  for (const side in sides) {
    const p = placeOf(points, apex[side]);
    middles[side] = { turn: atan2(p.x, p.z - axis), y: p.y };
  }
  const { wall, front } = wallOf(yield* frontOf(mesh, points, frame), frame, middles);
  for (const [side, way] of Object.entries(sides)) {
    const { turn, y } = middles[side], far = abs(turn) * radius, reach = usualReach(frame, far);
    held[side] = integrate((u, v) => roundOf(u, v, reach) < 1 ? max(0, front(way * (far + u) / radius, y + v) - wall(way * (far + u) / radius, y + v)) : 0, size);
  }
  return { frame, middles, wall, front, held };
}

/**
 * The volume of one side in cubic metres over the range of `size`, from what the
 * base has. Both bases reach a flat chest at one end and full breasts at the other,
 * so that either can stand for anybody.
 */
export const chestVolume = {
  // The base has .36 l on each side, and 97 women of 26 years had .37 (Coltman et al. 2022).
  female: (own, size) => own * (size < 0 ? (1 + size) ** 1.4 : exp(1.25 * size)),
  // Some of what the base has is soft, the rest is muscle. A third of a litre more lies on it halfway.
  male: (own, size) => .3 * own * min(1, 1 + size) + 9.5e-4 * max(0, size) ** 1.5,
};

/**
 * Shape the chest of a figure that is still in its bind pose and hasn't been
 * rebound. `droop` is what age adds, `uneven` how much larger the left side is.
 * Returns the metadata with one more identity target, whose weight is one, and
 * the volume of each side in cubic metres, or null for the chest of the base.
 */
export function* applyChest({ root, bones, meshes }, meta, identity, value, { droop = 0, uneven = 0 } = {}, own) {
  const wanted = value && readChest(value);
  if (!wanted && droop < .02 && !uneven) return null;
  root.updateMatrixWorld(true);
  const t = { ...Object.fromEntries(traits.map(name => [name, 0])), ...wanted }, soft = meta.family !== 'male';
  const bodies = meshes.filter(mesh => mesh.material.name === contract.asset.materials.skin), finest = bodies.find(mesh => /^LOD0_/.test(mesh.name) || /^LOD0_/.test(mesh.parent?.name ?? ''));
  const bound = name => new Vector3().setFromMatrixPosition(bones[name].matrixWorld);
  const place = name => Object.entries(meta.jointOffsets).reduce((p, [target, offsets]) => identity[target] && offsets[name] ? p.addScaledVector(new Vector3().fromArray(offsets[name]), identity[target]) : p, bound(name));
  const apex = finest && (yield* chestApex(finest, bound, meta.family));
  if (!apex) {
    if (wanted || uneven) throw new Error('This base has no chest to shape');
    return null;
  }
  const now = mesh => {
    const { position } = mesh.geometry.attributes, out = Float64Array.from(plain(position));
    for (const [name, k] of Object.entries(mesh.morphTargetDictionary ?? {})) if (identity[name]) plain(mesh.geometry.morphAttributes.position[k]).forEach((v, i) => { out[i] += identity[name] * v; });
    return out;
  };
  const points = now(finest);
  yield;
  const { frame, middles, wall, front, held: volumes } = yield* measureTrunk(finest, points, place, apex, meta.family), { axis, size, radius } = frame;
  yield;

  const shape = {}, volume = {};
  for (const [side, way] of Object.entries(sides)) {
    const middle = middles[side], far = abs(middle.turn) * radius, reach = by => ({ in: min(by.in, .97 * far), out: by.out, up: by.up, down: by.down });
    const depth = (u, v) => front(way * (far + u) / radius, middle.y + v) - wall(way * (far + u) / radius, middle.y + v);
    const usual = usualReach(frame, far), first = dome(usual, { up: soft ? 2 : 1.6, down: 1.4 }), mine = (soft ? 1 : .3) * volumes[side];
    const inside = (u, v) => roundOf(u, v, usual) < 1 ? max(0, depth(u, v)) : 0, held = volumes[side];
    const before = mine / integrate(first, size);
    // Both sides together keep their volume. The larger one hangs a little lower.
    const goal = chestVolume[soft ? 'female' : 'male'](held, t.size) * (1 + .17 * way * uneven), grow = (max(goal, 1e-6) / (soft ? held : max(mine, 3e-4 * size ** 3))) ** .235;
    const narrow = exp(-.11 * t.projection), wide = clamp(grow, soft ? .84 : 1, 1.45) * narrow;
    const next = reach({ in: usual.in * wide * (1 - .1 * t.spacing), out: usual.out * wide, up: usual.up * wide ** .7 * (1 + .1 * t.fullness), down: usual.down * wide ** .8 });
    // Weight alone lowers a large breast.
    const sunk = clamp(1.1 * t.droop + droop + .3 * max(0, t.size), -.2, 1.6), empty = max(0, sunk);
    const form = dome(next, { up: clamp((soft ? 2 : lerp(1.6, 2, smoothstep(t.size, .2, .8))) - (t.fullness > 0 ? .75 : .45) * t.fullness + .3 * empty, 1.15, 3), down: 1.4 - .12 * t.fullness - .75 * min(1, 1.4 * empty) });
    const sum = integrate(form, size), bend = bendOf(sunk, goal / sum, next, size), lean = (u, v) => bend.turn * v * form(u, v), high = goal ? (goal - integrate(lean, size)) / sum : 0, keep = soft ? clamp(1.6 * high / before, 0, 1) : (1 + .35 * min(0, t.size) + .35 * min(0, t.pectoral)) * (1 + .17 * way * uneven);
    const muscle = plate(size), firm = size * (soft ? t.pectoral < 0 ? .006 : .012 : t.pectoral < 0 ? 0 : .015) * t.pectoral;
    // Shift the whole along the ribs. Skin within its reach goes along and evens out beyond.
    const aside = .013 * size * t.spacing, lower = -.004 * size * way * uneven;
    shape[side] = { middle, way, far, first, form, muscle, before, high, keep, firm, bend, aside, lower, splay: .55 * t.splay - .3 * max(0, t.size) };
    volume[side] = max(0, integrate((u, v) => roundOf(u, v, usual) < 1.3 ? max(0, high * form(u, v) + lean(u, v) + firm * muscle(u, v) + (soft ? keep * (inside(u, v) - before * first(u, v)) : keep * inside(u, v) - before * first(u, v))) : 0, size));
  }

  // Where a point of the skin goes: along the ribs, off them, and down.
  const move = (x, y, z, out) => {
    const turn = atan2(x, z - axis), { middle, way, far, first, form, muscle, before, high, keep, firm, bend, aside, lower, splay } = shape[turn < 0 ? 'r' : 'l'];
    const u = way * turn * radius - far, v = y - middle.y, r = hypot(x, z - axis), near = 1 - smoothstep(roundOf(u, v, { in: 1.05 * far, out: .15 * size, up: .16 * size, down: .13 * size }), .2, 1);
    if (!near) return out.set(0, 0, 0);
    const base = wall(turn, y), had = r - base, a = first(u, v), b = form(u, v), deep = had + high * b - before * a + firm * muscle(u, v) + (keep - 1) * (soft ? (had - before * a) * near * smoothstep(near, 0, .4) : max(0, had) * smoothstep(near, .1, .6));
    // The tissue sinks by how far it stands off the ribs, and turns with it.
    const off = max(0, max(high * b, soft ? 0 : .5 * deep * muscle(u, v))), top = max(high, 1e-4);
    const angle = bend.turn * min(1, off / top), long = abs(bend.turn) < 1e-3 ? off : top * sin(angle) / bend.turn + max(0, off - top), arc = abs(bend.turn) < 1e-3 ? 0 : top * (1 - cos(angle)) / bend.turn;
    const stands = long + v * sin(angle), fall = arc + v * (1 - cos(angle)) + bend.slide * max(0, stands), out_ = splay * off - .2 * max(0, fall) + aside * near;
    const to = way * max(0, far + u + out_ * smoothstep(far + u, 0, .03)) / radius, down = y - fall + lower * near;
    const s = wall(to, down) + deep + stands - off;
    return out.set(s * sin(to) - x, down - y, s * cos(to) + axis - z);
  };

  const d = new Vector3();
  for (const mesh of bodies) {
    const P = mesh === finest ? points : now(mesh), count = P.length / 3, moved = new Float32Array(3 * count), share = armShares(mesh);
    for (let i = 0; i < count; i++) {
      if (i % 4000 === 3999) yield;
      const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
      if (y < frame.low || y > frame.high || abs(atan2(x, z - axis)) > TURN) continue;
      const arm = share(i);
      if (arm > .5) continue;
      move(x, y, z, d).multiplyScalar(1 - smoothstep(arm, .05, .5)).toArray(moved, 3 * i);
    }
    yield;
    const turned = turnedNormals(mesh, P, moved, identity);
    addIdentity(mesh, CHEST, new Float32BufferAttribute(moved, 3), new Float32BufferAttribute(turned, 3), own);
    yield;
  }
  return { volume, meta: {
    ...meta,
    targets: { ...meta.targets, identity: [...meta.targets.identity, CHEST] },
    jointOffsets: { ...meta.jointOffsets, [CHEST]: {} },
    statureOffsets: { ...meta.statureOffsets, [CHEST]: 0 },
  } };
}

/**
 * The chest of a finished figure. `volume` is the soft tissue of each side in
 * litres. `apex(side)` is the point of the skin that stands out furthest on the
 * figure at rest, as the figure is posed now: `position`, the unit vectors
 * `normal`, `right` and `up` along the skin as an onlooker sees it, all in world
 * space, and its `uv`. A base without a chest has null for both.
 */
export function createChest(figure, template, volume) {
  const skin = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin), { family } = figure.meta;
  const bound = name => template.getObjectByName(name).getWorldPosition(new Vector3());
  let found;
  const anchor = () => found === undefined ? found = skin ? finish(chestApex(skin, bound, family)) : null : found;
  const middle = side => {
    if (!Object.hasOwn(sides, side)) throw new RangeError("Expected a side as 'l' or 'r'");
    return anchor() && placeOf(fittedPositions(skin), anchor()[side]);
  };
  // The triangles within two centimetres carry the normal.
  const near = {}, around = side => near[side] ??= (() => {
    const all = wholeSkin(skin.geometry).array, points = fittedPositions(skin), at = middle(side), out = [];
    for (let f = 0; f < all.length; f += 3) if ([0, 1, 2].some(k => hypot(points[3 * all[f + k]] - at.x, points[3 * all[f + k] + 1] - at.y, points[3 * all[f + k] + 2] - at.z) < .02)) out.push([all[f], all[f + 1], all[f + 2]]);
    return out;
  })();
  const rest = figure.bones, held = new Map(), centre = {};
  for (const name of ['spine_03', 'neck_01', 'upperarm_l']) centre[name] = worldPoint(rest[name]);
  let own;
  return {
    get volume() {
      if (own !== undefined) return own;
      if (!anchor()) return own = null;
      const { proportions: { chest = 1 } = {} } = figure.recipe, by = axis => typeof chest === 'number' ? chest : chest[axis] ?? 1;
      const scale = 1000 * figure.root.scale.x ** 3;
      if (volume) return own = Object.fromEntries(Object.entries(volume).map(([side, v]) => [side, scale * v * by('height') * by('width') * by('depth')]));
      return own = Object.fromEntries(Object.entries(finish(measureTrunk(skin, fittedPositions(skin), name => centre[name].clone(), anchor(), family)).held).map(([side, v]) => [side, scale * v]));
    },
    /** Where the apex lies on the fitted skin before it is posed. */
    middle,
    apex(side) {
      if (!middle(side)) return null;
      const { geometry, morphTargetInfluences } = skin, { attributes: { uv, position }, userData, morphAttributes } = geometry, base = userData.fullPosition ?? position;
      held.clear();
      const point = i => held.get(i) ?? held.set(i, (() => {
        const p = new Vector3().fromBufferAttribute(base, i);
        morphAttributes.position?.forEach((target, k) => { if (morphTargetInfluences[k]) p.addScaledVector(new Vector3().fromBufferAttribute(target, i), morphTargetInfluences[k]); });
        return skin.applyBoneTransform(i, p).applyMatrix4(skin.matrixWorld);
      })()).get(i);
      figure.root.updateMatrixWorld(true);
      const { ids, share } = anchor()[side], position_ = ids.reduce((p, i, k) => p.addScaledVector(point(i), share[k]), new Vector3()), normal = new Vector3(), a = new Vector3(), b = new Vector3();
      for (const [i, j, k] of around(side)) normal.add(a.subVectors(point(j), point(i)).cross(b.subVectors(point(k), point(i))));
      normal.normalize();
      // Up along the trunk, also when the figure lies down.
      const up = a.subVectors(worldPoint(rest.neck_01), worldPoint(rest.spine_03)).addScaledVector(normal, -a.dot(normal)).normalize().clone();
      return { position: position_, normal, up, right: up.clone().cross(normal), uv: ids.reduce((sum, i, k) => [sum[0] + share[k] * uv.getX(i), sum[1] + share[k] * uv.getY(i)], [0, 0]) };
    },
  };
}

// How the normals of a mesh turn when its points move, read from its triangles.
function turnedNormals({ geometry, morphTargetDictionary }, points, moved, identity) {
  const { index, attributes: { normal } } = geometry, count = points.length / 3, own = new Int32Array(count), known = new Map(), touched = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const key = Math.round(1e6 * points[3 * i]) + ',' + Math.round(1e6 * points[3 * i + 1]) + ',' + Math.round(1e6 * points[3 * i + 2]);
    if (!known.has(key)) known.set(key, i);
    own[i] = known.get(key);
  }
  const before = new Float64Array(3 * count), after = new Float64Array(3 * count), out = new Float32Array(3 * count);
  for (let f = 0; f < index.count; f += 3) {
    const t = [index.getX(f), index.getX(f + 1), index.getX(f + 2)];
    if (!t.some(i => moved[3 * i] || moved[3 * i + 1] || moved[3 * i + 2])) continue;
    for (const [sum, by] of [[before, 0], [after, 1]]) {
      const [a, b, c] = t.map(i => [0, 1, 2].map(k => points[3 * i + k] + by * moved[3 * i + k]));
      const p = [0, 1, 2].map(k => b[k] - a[k]), q = [0, 1, 2].map(k => c[k] - a[k]), n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
      for (const i of t) for (let k = 0; k < 3; k++) sum[3 * own[i] + k] += n[k];
    }
    for (const i of t) touched[own[i]] = 1;
  }
  const targets = Object.entries(morphTargetDictionary ?? {}).filter(([name]) => identity[name]).map(([name, k]) => [geometry.morphAttributes.normal?.[k], identity[name]]);
  for (let i = 0; i < count; i++) {
    const o = 3 * own[i];
    if (!touched[own[i]]) continue;
    const a = hypot(before[o], before[o + 1], before[o + 2]), b = hypot(after[o], after[o + 1], after[o + 2]);
    if (!a || !b) continue;
    const had = [0, 1, 2].map(k => targets.reduce((sum, [t, w]) => sum + (t ? w * t.getComponent(i, k) : 0), normal.getComponent(i, k))), long = hypot(...had), to = had.map((v, k) => v + long * (after[o + k] / b - before[o + k] / a)), size = hypot(...to) || 1;
    for (let k = 0; k < 3; k++) out[3 * i + k] = to[k] * long / size - had[k];
  }
  return out;
}
