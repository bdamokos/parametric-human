// Bags. The straps cross joints that move against each other, so these parts
// are skinned meshes that are fitted to the posed clothes again after each pose.
// Bag shapes are in millimetres: x across the back panel, y up from its top
// edge and z away from the wearer. Everything on the body is in metres.
import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter,
  MathUtils, Matrix4, MeshStandardMaterial, Quaternion, RepeatWrapping, Uint16BufferAttribute, Vector3,
} from 'three';
import { bindGarment, fittedPositions } from '../garment.mjs';
import { DEG, Y, worldPoint } from '../math.mjs';
import { motionStates, wornLevels } from '../shared/cloth.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { CARRIED, isDressed, isSkin, isWorkwear, settles, wear } from '../shared/worn.mjs';
import { generator } from '../strands.mjs';
import { hangCharm } from './charm.mjs';
import { bags } from '../shared/worn-handles.mjs';
import { gold, point, tau } from './kit.mjs';

// ---- Materials --------------------------------------------------------------

const texels = 256, swatches = {};
// Grey swatches that tint with the colour of the part. The same heights drive
// the bump map. `tile` is the width of one repeat in millimetres.
const weaves = {
  // Pebbled grain, and the finer, flatter one of box calf.
  leather: { tile: 42, bump: .0006, roughness: .5, finish: 'leather', paint: random => grain(random, 27, .2) },
  calf: { tile: 34, bump: .0004, roughness: .38, finish: 'leather', paint: random => grain(random, 44, .09) },
  // Fine straight scratches from a brushing wheel.
  brushed: { tile: 24, bump: .00008, roughness: .34, paint(random) {
    const lines = Array.from({ length: texels }, random);
    return (x, y) => .84 + .1 * lines[y] + .06 * lines[(y * 7 + (x >> 5)) % texels];
  } },
  // Plain weave of slightly uneven yarns.
  canvas: { tile: 30, bump: .0009, roughness: .92, finish: 'fabric', paint(random) {
    const yarns = 24, warp = Array.from({ length: yarns }, random), weft = Array.from({ length: yarns }, random);
    return (x, y) => {
      const u = x / texels * yarns, v = y / texels * yarns, i = Math.floor(u), j = Math.floor(v);
      const over = (i + j) % 2, s = Math.sin(Math.PI * (u - i)), t = Math.sin(Math.PI * (v - j));
      return .56 + .3 * (over ? s ** .6 * (.55 + .45 * t) : t ** .6 * (.55 + .45 * s)) + .12 * (over ? warp[i] : weft[j]) + .04 * random();
    };
  } },
  // Herringbone ribs across a woven strap.
  webbing: { tile: 24, bump: .0005, roughness: .8, finish: 'fabric', paint(random) {
    return (x, y) => {
      const fold = Math.abs((x / texels * 4) % 2 - 1), rib = Math.sin(tau * (y / texels * 12 + .9 * fold));
      return .74 + .17 * rib + .07 * random();
    };
  } },
};

// Rounded cells between creases of a given depth.
function grain(random, cells, deep) {
  const seeds = Array.from({ length: cells * cells }, () => [random(), random(), random()]);
  return (x, y) => {
    const u = x / texels * cells, v = y / texels * cells, i = Math.floor(u), j = Math.floor(v);
    let first = 9, second = 9, tone = 0;
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) {
      const [s, t, shade] = seeds[(a + cells) % cells + (b + cells) % cells * cells];
      const d = Math.hypot(a + .1 + .8 * s - u, b + .1 + .8 * t - v);
      if (d < first) [first, second, tone] = [d, first, shade];
      else if (d < second) second = d;
    }
    const crease = Math.min(1, (second - first) / .3);
    return .94 - deep * (1 - crease) ** 2 + .05 * tone;
  };
}

function swatch(name) {
  if (!swatches[name]) {
    const pixels = swatches[name] = new Uint8Array(texels * texels * 4), random = generator(name), shade = weaves[name].paint(random);
    for (let y = 0; y < texels; y++) for (let x = 0; x < texels; x++) {
      pixels.fill(Math.round(255 * Math.min(1, shade(x, y))), 4 * (x + y * texels), 4 * (x + y * texels) + 3);
      pixels[4 * (x + y * texels) + 3] = 255;
    }
  }
  const map = new DataTexture(swatches[name], texels, texels);
  map.name = name[0].toUpperCase() + name.slice(1);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.generateMipmaps = map.needsUpdate = true;
  return map;
}

const brass = { color: gold, metalness: .9, roughness: .27 }, nickel = { color: '#8f9193', metalness: .95, roughness: .32 };
const paint = color => ({ color: dark(color, .4), roughness: .42, kind: 'leather' });
const thread = color => ({ color, roughness: .8, kind: 'fabric' });
// Waxed thread a little lighter than the leather, and closer to it on dark hides.
const matched = color => thread(new Color(color).lerp(new Color('#f0dcc0'), .1 + Math.min(.32, 1.2 * new Color(color).getHSL({}).l)));

// ---- Shapes -----------------------------------------------------------------

// A surface through rows of points. Repeat a row or a column for a crease. A
// row may shrink to one point. `uv(p, row, column)` is in millimetres. An open
// sheet says which way it is `facing`. A solid finds out by itself.
function surface(rows, { closed = true, facing, uv = p => [p.x + p.z, p.y + .35 * p.z] } = {}) {
  const geometry = new BufferGeometry(), columns = rows[0].length + closed, index = [];
  const positions = new Float32Array(rows.length * columns * 3);
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(positions.length), 3));
  geometry.setAttribute('uv', new BufferAttribute(Float32Array.from(rows.flatMap((row, i) =>
    Array.from({ length: columns }, (_, j) => uv(row[j % row.length], i, j)).flat())), 2));
  const corner = k => rows[Math.floor(k / columns)][k % columns % rows[0].length];
  const [a, b, c] = [point(), point(), point()], heart = rows.flat().reduce((sum, p) => sum.add(p), point(0, 0, 0)).divideScalar(rows.flat().length);
  let volume = 0;
  function face(i, j, k) {
    const [p, q, r] = [corner(i), corner(j), corner(k)];
    // Creases and tips have no area.
    if (p.equals(q) || q.equals(r) || r.equals(p)) return;
    index.push(i, j, k);
    volume += facing ? a.subVectors(q, p).cross(b.subVectors(r, p)).dot(facing)
      : a.subVectors(p, heart).dot(b.subVectors(q, heart).cross(c.subVectors(r, heart)));
  }
  for (let i = 1; i < rows.length; i++) for (let j = 1; j < columns; j++) {
    const d = i * columns + j;
    face(d - columns - 1, d - columns, d - 1);
    face(d - columns, d, d - 1);
  }
  const flip = geometry.userData.flip = volume < 0;
  if (flip) for (let k = 0; k < index.length; k += 3) [index[k], index[k + 1]] = [index[k + 1], index[k]];
  geometry.setIndex(index);
  shade(geometry, rows, closed);
  return geometry;
}

// Write the points and their normals, also when a strap has moved.
function shade(geometry, rows, closed = true) {
  const { position, normal } = geometry.attributes, m = rows[0].length, columns = m + closed;
  const along = point(), across = point(), normals = rows.map((row, i) => row.map((p, j) => {
    const before = closed ? (j + m - 1) % m : Math.max(0, j - 1), after = closed ? (j + 1) % m : Math.min(m - 1, j + 1);
    across.subVectors(row[after], row[before]);
    along.subVectors(rows[Math.min(rows.length - 1, i + 1)][j], rows[Math.max(0, i - 1)][j]);
    return across.clone().cross(along).multiplyScalar(geometry.userData.flip ? -1 : 1);
  }));
  // The tip of a cap takes the mean direction of the ring around it.
  for (const [i, j] of [[0, 1], [rows.length - 1, rows.length - 2]]) {
    const mean = normals[j].reduce((sum, n) => sum.add(n), point(0, 0, 0));
    for (const n of normals[i]) if (n.lengthSq() < 1e-24) n.copy(mean);
  }
  rows.forEach((row, i) => {
    for (let j = 0; j < columns; j++) {
      const p = row[j % m], n = normals[i][j % m].normalize();
      position.setXYZ(i * columns + j, p.x, p.y, p.z);
      normal.setXYZ(i * columns + j, n.x, n.y, n.z);
    }
  });
}

// A rectangle with rounded corners, w by h, hanging from y = 0. Radii are
// for the top and bottom corners. `cut` moves the whole outline inwards. `tall`
// and `wide` divide the straight edges, which bend with a soft bag.
function outline(w, h, top, bottom = top, cut = 0, n = 6, tall = 5, wide = tall) {
  const points = [], corners = [[1, -1, bottom, -90], [1, 1, top, 0], [-1, 1, top, 90], [-1, -1, bottom, 180]];
  const at = ([x, y, r], angle) => point(x * (w / 2 - r) + (r - cut) * Math.cos(angle * DEG), -h / 2 + y * (h / 2 - r) + (r - cut) * Math.sin(angle * DEG), 0);
  corners.forEach((corner, c) => {
    const from = corner[3];
    for (let i = 0; i <= n; i++) points.push(at(corner, from + 90 * i / n));
    const last = points.at(-1), end = at(corners[(c + 1) % 4], from + 90), spans = c % 2 ? wide : tall;
    for (let i = 1; i < spans; i++) points.push(last.clone().lerp(end, i / spans));
  });
  return points;
}

// One geometry from several.
function join(shapes) {
  const geometry = new BufferGeometry(), index = [];
  let count = 0;
  for (const { index: { array }, attributes } of shapes) {
    for (const i of array) index.push(count + i);
    count += attributes.position.count;
  }
  for (const [name, width] of [['position', 3], ['normal', 3], ['uv', 2]]) {
    geometry.setAttribute(name, new BufferAttribute(Float32Array.from(shapes.flatMap(({ attributes }) => [...attributes[name].array])), width));
  }
  return geometry.setIndex(index);
}

// How far the front panel of a sewn box swells at a share across and up.
const swell = (u, v, bulge) => bulge * (1 - Math.min(1, Math.abs(u)) ** 2.6) * (1 - Math.min(1, Math.abs(v)) ** 2.6);

// A sewn box: back panel, rounded edges, gusset and front panel. The front swells
// by `bulge` millimetres. The back stays flat against the wearer.
function pouch([w, h, d], { top = 10, bottom = 20, edge = 5, bulge = 2, z = 0, tall = 5, wide = tall } = {}) {
  const corner = 5, ring = (cut, depth) => outline(w, h, top, bottom, cut, corner, tall, wide).map(p => p.setZ(z + depth));
  const arc = [0, 30, 60, 90].map(a => [edge * (1 - Math.sin(a * DEG)), edge * (1 - Math.cos(a * DEG))]);
  const rows = [...arc.map(([cut, depth]) => ring(cut, depth)), ...[.25, .5, .75].map(k => ring(0, edge + (d - 2 * edge) * k)),
    ...arc.toReversed().map(([cut, depth]) => ring(cut, d - depth))];
  // A panel runs from side to side, between opposite points of the outline.
  const panel = (depth, bulge, normal, spans) => {
    const right = ring(edge, depth).slice(0, 2 * corner + tall + 1);
    return surface(right.map(p => Array.from({ length: spans + 1 }, (_, j) => {
      const u = 2 * j / spans - 1, v = (p.y + h / 2) / (h / 2 - edge);
      return point(u * p.x, p.y, p.z + swell(u, v, bulge));
    })), { closed: false, facing: point(0, 0, normal) });
  };
  return join([surface(rows), panel(0, 0, -1, 1), panel(d, bulge, 1, wide)]);
}

// A leather base, `thick` millimetres over the lowest `tall` of a pouch with the
// same settings. Its cut edge turns in to the cloth.
function boot([w, h, d], tall, { bottom, edge, bulge, z = 0, wide = 12, thick = 1.6 }) {
  const steps = [0, 1, 2, 3, 4, 5, 6], inner = -.5;
  const half = cut => [...steps.map(i => point(w / 2 - bottom + (bottom - cut) * Math.sin(i * 15 * DEG), bottom - h - (bottom - cut) * Math.cos(i * 15 * DEG), 0)),
    ...[1, 2, 3, 4].map(i => point(w / 2 - cut, bottom - h + (tall - bottom) * i / 4, 0))];
  const line = (angle, over, depth) => {
    const right = half(edge - (edge + over) * Math.sin(angle * DEG)), left = right.map(p => point(-p.x, p.y, 0)).reverse();
    const floor = Array.from({ length: wide - 1 }, (_, i) => left.at(-1).clone().lerp(right[0], (i + 1) / wide));
    return [...left, ...floor, ...right].map(p => p.setZ(depth(edge - (edge + over) * Math.cos(angle * DEG))));
  };
  const row = (angle, depth) => {
    const list = line(angle, thick, depth), under = line(angle, inner, depth);
    return [under[0], list[0].clone(), ...list, list.at(-1).clone(), under.at(-1)];
  };
  const arc = [0, 30, 60, 90], back = e => z + e, front = e => z + d - e;
  const panel = over => half(edge).map(p => Array.from({ length: wide + 1 }, (_, j) => {
    const u = 2 * j / wide - 1;
    return point(u * p.x, p.y, z + d + over + swell(u, (p.y + h / 2) / (h / 2 - edge), bulge));
  }));
  const face = panel(thick);
  return join([surface([...arc.map(a => row(a, back)), ...[.25, .5, .75].map(k => row(90, () => z + edge + (d - 2 * edge) * k)), ...arc.toReversed().map(a => row(a, front))]),
    surface([...face, face.at(-1).map(p => p.clone()), panel(inner).at(-1)], { closed: false, facing: point(0, 0, 1) })]);
}
// Points across the front of that base at the height y, for its stitches.
const hem = ([w, h, d], y, { edge, bulge, z = 0, thick = 1.6 }, inset = 4) => Array.from({ length: 25 }, (_, i) => {
  const u = (i / 12 - 1) * (1 - inset / (w / 2 - edge));
  return point(u * (w / 2 - edge), y, z + d + thick + swell(u, (y + h / 2) / (h / 2 - edge), bulge) + .2);
});

// The profile of a flat ribbon with rounded edges, lying on z = 0.
function profile(half, thick, spans = 2) {
  const r = Math.min(thick * .48, half * .5), list = [], turns = spans > 1 ? [45, 0, -45] : [20, -35];
  for (let i = 0; i <= spans; i++) list.push([(half - r) * (2 * i / spans - 1), thick]);
  for (const a of turns) list.push([half - r + r * Math.cos(a * DEG), thick - r + r * Math.sin(a * DEG) * (a < 0 ? (thick - r) / r : 1)]);
  list.push([half - r, 0], [r - half, 0]);
  for (const a of turns.toReversed()) list.push([r - half - r * Math.cos(a * DEG), thick - r + r * Math.sin(a * DEG) * (a < 0 ? (thick - r) / r : 1)]);
  return list;
}

// Sweep it along frames { p, across, out, half, thick }, with closed ends.
function ribbonRows(frames, spans) {
  const rows = frames.map(({ p, across, out, half, thick }) =>
    profile(half, thick, spans).map(([x, z]) => p.clone().addScaledVector(across, x).addScaledVector(out, z)));
  const cap = ({ p, out, thick }, row) => [row.map(() => p.clone().addScaledVector(out, thick / 2)), row.map(q => q.clone())];
  return [...cap(frames[0], rows[0]), ...rows, ...cap(frames.at(-1), rows.at(-1)).toReversed()];
}
const ribbon = (frames, spans = 2) => {
  const along = [0];
  for (let i = 1; i < frames.length; i++) along.push(along[i - 1] + frames[i].p.distanceTo(frames[i - 1].p));
  const line = [0, 0, ...along, along.at(-1), along.at(-1)], columns = profile(1, 1, spans).length;
  // The top carries the swatch. The narrow edges and the back repeat it.
  return surface(ribbonRows(frames, spans), { uv: (p, i, j) => {
    const { half } = frames[Math.min(frames.length - 1, Math.max(0, i - 2))];
    return [j <= spans ? half * (2 * j / spans - 1) : half * (1 - 2 * (j - spans) / (columns - spans)), line[i]];
  } });
};

// A leather or canvas sheet that follows a line in the y-z plane, `half(s)` wide
// at the share s of its length.
function sheet(line, half, thick, { steps = 34, spans = 8, x = 0 } = {}) {
  // Closer steps at the end draw the rounded corners.
  const ease = s => 1 - (1 - s) ** 1.5, stops = resample(line.map(([y, z]) => point(x, y, z)), steps, [0, 0], ease);
  const frames = stops.map((p, i) => {
    const t = stops[Math.min(steps - 1, i + 1)].clone().sub(stops[Math.max(0, i - 1)]).normalize();
    return { p, across: point(1, 0, 0), out: point(0, -t.z, t.y).multiplyScalar(-1), half: half(ease(i / (steps - 1))), thick };
  });
  return { geometry: ribbon(frames, spans), frames };
}

// Evenly spaced points on a polyline.
function resample(points, count, trim = [0, 0], ease = x => x) {
  const reach = [0];
  for (let i = 1; i < points.length; i++) reach.push(reach[i - 1] + points[i].distanceTo(points[i - 1]));
  const length = reach.at(-1) - trim[0] - trim[1];
  let k = 1;
  return Array.from({ length: count }, (_, i) => {
    const s = trim[0] + length * ease(i / (count - 1));
    while (k < points.length - 1 && reach[k] < s) k++;
    return points[k - 1].clone().lerp(points[k], Math.min(1, (s - reach[k - 1]) / Math.max(1e-9, reach[k] - reach[k - 1])));
  });
}

// Frames along a line that faces `out`, a vector or a function of the point.
const track = (points, out, half, thick) => points.map((p, i) => {
  const along = points[Math.min(points.length - 1, i + 1)].clone().sub(points[Math.max(0, i - 1)]).normalize();
  const n = (out.isVector3 ? out : out(p)).clone();
  n.addScaledVector(along, -n.dot(along)).normalize();
  return { p, along, out: n, across: along.clone().cross(n), half, thick };
});

// Bend finished shapes. `warp` moves one point, so that trims stay on their panel.
function bend(shapes, warp) {
  const [p, n, a, b, q] = [point(), point(), point(), point(), point()];
  for (const { attributes: { position, normal } } of shapes) for (let i = 0; i < position.count; i++) {
    n.fromBufferAttribute(normal, i);
    p.fromBufferAttribute(position, i);
    a.crossVectors(n, Math.abs(n.y) < .8 ? Y : point(1, 0, 0)).normalize();
    b.crossVectors(n, a).add(p);
    a.add(p);
    warp(q.copy(p));
    normal.setXYZ(i, ...warp(a).sub(q).cross(warp(b).sub(q)).normalize().toArray());
    position.setXYZ(i, q.x, q.y, q.z);
  }
}

// The part of a closed outline that passes a test, in one piece.
function stretch(points, keep) {
  const from = points.findIndex((p, i) => keep(p) && !keep(points.at(i - 1)));
  return [...points.slice(from), ...points.slice(0, from)].filter(keep);
}

const lengthOf = points => points.reduce((sum, p, i) => sum + (i ? p.distanceTo(points[i - 1]) : 0), 0);

// A round cord: piping, rings, buckle frames.
function cord(points, radius, { closed = false, sides = 7 } = {}) {
  const n = points.length, side = point(), up = point();
  const rows = points.map((p, i) => {
    const t = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)].clone().sub(points[closed ? (i + n - 1) % n : Math.max(0, i - 1)]).normalize();
    side.crossVectors(t, Math.abs(t.z) > .9 ? Y : point(0, 0, 1)).normalize();
    up.crossVectors(side, t);
    return Array.from({ length: sides }, (_, j) => p.clone()
      .addScaledVector(side, radius * Math.cos(tau * j / sides)).addScaledVector(up, radius * Math.sin(tau * j / sides)));
  });
  if (closed) rows.push(rows[0].map(p => p.clone()));
  else {
    rows.unshift(rows[0].map(() => points[0].clone()), rows[0].map(p => p.clone()));
    rows.push(rows.at(-1).map(p => p.clone()), rows.at(-1).map(() => points.at(-1).clone()));
  }
  return surface(rows);
}

// A box without its hidden underside.
function bar(width, height, length) {
  const shape = new BoxGeometry(width, height, length), index = [...shape.index.array];
  index.splice(18, 6);
  return shape.setIndex(index);
}

// Small solids laid along a line, such as stitches or zip teeth. `out` is the
// outward direction, one vector or a function of the point.
function beads(points, pitch, [length, width, height], { out = point(0, 0, 1), closed = false, zigzag = 0 } = {}) {
  const line = closed ? [...points, points[0]] : points, count = Math.max(2, Math.round(lengthOf(line) / pitch));
  const stops = resample(line, count + 1), matrix = new Matrix4();
  return stops.slice(1).map((p, i) => {
    const t = p.clone().sub(stops[i]).normalize(), n = (out.isVector3 ? out : out(p)).clone();
    const side = n.clone().cross(t).normalize();
    n.crossVectors(t, side);
    return bar(width, height, length)
      .applyMatrix4(matrix.makeBasis(side, n, t).setPosition(p.clone().lerp(stops[i], .5).addScaledVector(side, i % 2 ? zigzag : -zigzag)));
  });
}

// Cut stock for hardware and tabs: flat faces that keep their own vertices, so
// that the chamfers catch the light as crisp lines. Centred on x and y.
const crease = rows => rows.flatMap((row, i) => (i && i < rows.length - 1 ? [row, row.map(p => p.clone())] : [row]));
function plate(w, h, d, { radius = Math.min(w, h) * .18, chamfer = Math.min(.5, d * .3), x = 0, y = 0, z = 0, steps = 4 } = {}) {
  const ring = (cut, depth) => outline(w, h, radius, radius, cut, steps, 1).map(p => p.set(p.x + x, p.y + y + h / 2, z + depth));
  const tip = depth => ring(0, depth).map(() => point(x, y, z + depth));
  return surface(crease([tip(0), ring(chamfer, 0), ring(0, chamfer), ring(0, d - chamfer), ring(chamfer, d), tip(d)]));
}
// A flat frame, `wide` across its bars and `d` deep, with an opening w by h.
function frame(w, h, wide, d, { radius = 2, chamfer = .4, x = 0, y = 0, z = 0 } = {}) {
  const ring = (out, depth) => outline(w + 2 * out, h + 2 * out, radius + out, radius + out, 0, 5, 1).map(p => p.set(p.x + x, p.y + y + h / 2 + out, z + depth));
  const rows = [[0, chamfer], [chamfer, 0], [wide - chamfer, 0], [wide, chamfer], [wide, d - chamfer], [wide - chamfer, d], [chamfer, d], [0, d - chamfer], [0, chamfer]];
  return surface(crease(rows.map(([out, depth]) => ring(out, depth))));
}
const loop = (w, h, r, wire, x = 0, y = 0, z = 0) => cord(outline(w, h, r, r, 0, 5, 1).map(p => p.add(point(x, y + h / 2, z))), wire, { closed: true, sides: 8 });

// ---- The posed wearer -------------------------------------------------------

const limbs = [/^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/, /^(thigh|calf)/, /^(head|eye|foot|ball)/];
const [TRUNK, ARM, LEG, REST] = [0, 1, 2, 3];
const step = .006, columns = 180, depth = 78, rise = 40, rows = depth + rise, dome = .17;

// The points of a limb that stand out furthest from any side, for each joint and every 2.5 cm.
const around = [-1, 0, 1].flatMap(x => [-1, 0, 1].flatMap(y => [-1, 0, 1].map(z => [x, y, z]))).filter(way => way.some(Boolean));
function outermost(ids, points, skinIndex, skinWeight) {
  const patches = new Map(), found = new Set();
  for (const i of ids) {
    let most = 0;
    for (let j = 1; j < 4; j++) if (skinWeight.getComponent(i, j) > skinWeight.getComponent(i, most)) most = j;
    const key = [skinIndex.getComponent(i, most), ...[0, 1, 2].map(j => Math.floor(points[3 * i + j] / .025))].join();
    if (!patches.has(key)) patches.set(key, []);
    patches.get(key).push(i);
  }
  for (const patch of patches.values()) for (const [x, y, z] of around) {
    let far = -Infinity, best;
    for (const i of patch) {
      const out = x * points[3 * i] + y * points[3 * i + 1] + z * points[3 * i + 2];
      if (out > far) far = out, best = i;
    }
    found.add(best);
  }
  return found;
}

// Every visible vertex of the skin at both levels of detail and of the clothes
// and the workwear over them at the detailed one, in the space of the figure's
// root (metres). A bag keeps its place when the level changes, and only one
// level of the clothes has to fold for it. Call pose() after the clothes have
// settled. The parts below are fitted to these points again for each pose.
function* wearer(figure, { pressing = false, light = false } = {}) {
  const { bones, skeleton, root } = figure;
  const names = skeleton.bones.map(({ name }) => name), group = names.map(name => {
    const i = limbs.findIndex(pattern => pattern.test(name));
    return i < 0 ? TRUNK : [ARM, LEG, REST][i];
  });
  const shin = names.map(name => /^calf/.test(name)), knees = ['calf_l', 'calf_r'].map(name => bones[name]);
  const layerOf = function* (mesh) {
    const { geometry } = mesh, { index, attributes: { skinIndex, skinWeight } } = geometry, used = new Map(), upper = [], lower = [], bare = new Set();
    const part = i => {
      const share = [0, 0, 0, 0];
      for (let j = 0; j < 4; j++) share[group[skinIndex.getComponent(i, j)]] += skinWeight.getComponent(i, j);
      return share.indexOf(Math.max(...share));
    };
    const low = i => [0, 1, 2, 3].every(j => !skinWeight.getComponent(i, j) || shin[skinIndex.getComponent(i, j)]);
    for (let k = 0; k < index.count; k += 3) {
      if (!(k % 24576)) yield;
      const ids = [0, 1, 2].map(j => index.getX(k + j)), parts = ids.map(part);
      if (parts.includes(REST)) continue;
      if (mesh === fine && parts.every(part => part === ARM)) {
        ids.forEach(i => bare.add(i));
        continue;
      }
      (ids.every(low) ? lower : upper).push(...ids);
    }
    yield;
    // The shins come last, so that they can be left out.
    const number = i => used.get(i) ?? used.set(i, used.size).get(i);
    const triangles = Uint32Array.from(upper, number);
    if (bare.size) outermost(bare, fittedPositions(mesh), skinIndex, skinWeight).forEach(number);
    const high = used.size, all = Uint32Array.from([...triangles, ...lower.map(number)]), ids = Uint32Array.from(used.keys());
    // The identity of the skin is fixed. Clothes settle in place, so read
    // their positions afresh.
    const still = settles(mesh) ? null : fittedPositions(mesh);
    yield;
    return {
      ids, source: () => still ?? geometry.attributes.position.array, counts: { points: [high, ids.length], corners: [triangles.length, all.length] }, triangles: all, parts: Uint8Array.from(ids, part),
      points: new Float32Array(ids.length * 3), spots: new Float32Array(ids.length * 3),
      joints: Uint16Array.from([...ids].flatMap(i => [0, 1, 2, 3].map(j => skinIndex.getComponent(i, j)))),
      weights: Float32Array.from([...ids].flatMap(i => [0, 1, 2, 3].map(j => skinWeight.getComponent(i, j)))),
    };
  };
  // The skin of the trunk, also where clothes cover it.
  const skinOf = mesh => {
    const { skinIndex, skinWeight, position: { count } } = mesh.geometry.attributes, still = fittedPositions(mesh);
    const ids = Uint32Array.from({ length: count }, (_, i) => i).filter(i => {
      let share = 0;
      for (let j = 0; j < 4; j++) if (group[skinIndex.getComponent(i, j)] === TRUNK) share += skinWeight.getComponent(i, j);
      return share > .5;
    });
    const four = read => [...ids].flatMap(i => [0, 1, 2, 3].map(j => read.getComponent(i, j)));
    return { ids, source: () => still, counts: { points: [ids.length, ids.length], corners: [0, 0] }, points: new Float32Array(ids.length * 3), joints: Uint16Array.from(four(skinIndex)), weights: Float32Array.from(four(skinWeight)) };
  };
  const [near, far] = figure.lod.map(level => level.filter(mesh => mesh.isSkinnedMesh && isDressed(mesh)));
  // The fine skin has most of its faces on arms and hands. A `light` body takes those of the coarse one,
  // and the outermost points of the fine one, which say how near an arm comes to the bag.
  const fine = light && near.find(isSkin) !== far.find(isSkin) ? near.find(isSkin) : null;
  const folds = mesh => settles(mesh) && !isWorkwear(mesh) && !near.includes(mesh);
  const layers = [];
  for (const mesh of new Set([...near, ...far.filter(mesh => !folds(mesh))])) layers.push(yield* layerOf(mesh));
  const palette = skeleton.bones.map(() => new Matrix4()), turns = new Float64Array(16 * palette.length), inverse = new Matrix4();
  const body = {
    layers, palette, striding: 0,
    // A bag in front of the hip makes way for a belly, from 0 to 1.
    beside: MathUtils.smoothstep(figure.pregnancy ?? 0, 14, 30),
    joint: name => worldPoint(bones[name]).applyMatrix4(inverse),
    pose() {
      root.updateMatrixWorld(true);
      inverse.copy(root.matrixWorld).invert();
      skeleton.bones.forEach((bone, i) => palette[i].multiplyMatrices(inverse, bone.matrixWorld).multiply(skeleton.boneInverses[i]));
      const neck = body.joint('neck_01'), hips = body.joint('pelvis');
      body.centre = body.joint('spine_03').lerp(neck, .25);
      body.up = body.centre.clone().sub(hips).normalize();
      body.front = new Vector3(0, 0, 1).transformDirection(palette[skeleton.bones.indexOf(bones.pelvis)]);
      body.front.addScaledVector(body.up, -body.front.dot(body.up)).normalize();
      body.left = body.up.clone().cross(body.front);
      body.raised = Object.fromEntries(['l', 'r'].map(s => [s, body.joint('lowerarm_' + s).sub(body.joint('upperarm_' + s)).dot(body.up) > 0]));
      // Shins only matter when a knee is drawn up near the bag.
      const deep = +knees.some(knee => worldPoint(knee).applyMatrix4(inverse).sub(body.centre).dot(body.up) > -.7);
      palette.forEach(({ elements }, i) => turns.set(elements, 16 * i));
      for (const layer of [...body.layers, ...body.skin ?? []]) {
        const { ids, joints, weights, points, source, counts } = layer, from = source();
        layer.count = counts.points[deep];
        layer.corners = counts.corners[deep];
        for (let k = 0; k < layer.count; k++) {
          const i = 3 * ids[k], x = from[i], y = from[i + 1], z = from[i + 2];
          let a = 0, b = 0, c = 0;
          for (let j = 4 * k; j < 4 * k + 4; j++) {
            const w = weights[j], m = 16 * joints[j];
            if (!w) continue;
            a += w * (turns[m] * x + turns[m + 4] * y + turns[m + 8] * z + turns[m + 12]);
            b += w * (turns[m + 1] * x + turns[m + 5] * y + turns[m + 9] * z + turns[m + 13]);
            c += w * (turns[m + 2] * x + turns[m + 6] * y + turns[m + 10] * z + turns[m + 14]);
          }
          points[3 * k] = a;
          points[3 * k + 1] = b;
          points[3 * k + 2] = c;
        }
      }
      return body;
    },
  };
  // The coarse clothes stand out further in places. Find out where, while all
  // of them lie as they were cut, and leave room for either level from then on.
  if (pressing) body.skin = [skinOf(far.find(isSkin))];
  body.pose();
  yield;
  const own = contour(body).map;
  const loose = [];
  for (const mesh of far.filter(folds)) loose.push(yield* layerOf(mesh));
  body.layers = [...layers, ...loose];
  body.pose();
  yield;
  const both = contour(body).map;
  yield;
  body.layers = layers;
  const out = both.map((r, cell) => Math.min(.006, Math.max(0, r - own[cell])));
  // Joints carry such a place a little way over the map.
  body.spare = out.map((_, cell) => {
    let most = 0;
    for (let v = Math.max(0, Math.floor(cell / columns) - 2); v <= Math.min(rows - 1, Math.floor(cell / columns) + 2); v++) {
      for (let u = -2; u <= 2; u++) most = Math.max(most, out[v * columns + (cell % columns + u + columns) % columns]);
    }
    return most;
  });
  return body;
}

// Math.atan2 as a turn from 0 to tau, to half a millionth of a radian and
// several times as fast.
function bearing(y, x) {
  const a = Math.abs(x), b = Math.abs(y), swap = b > a, t = swap ? a / b : b / a || 0, s = t * t;
  let r = t * (.9999993278 + s * (-.3332637452 + s * (.1987987216 + s * (-.1348040561 + s * (.08374155656 + s * (-.03689862926 + s * .00782548295))))));
  if (swap) r = tau / 4 - r;
  if (x < 0) r = tau / 2 - r;
  return y < 0 ? tau - r : r;
}

// The distance to the surface of the trunk, around an axis from the pelvis to
// the chest and from there over the shoulders. Arms and head are left out.
// Hands that handle a bag are over its straps, not under them. So is any arm in
// front of somebody with a pack: the loose end of a strap would climb over the cuff at the
// hand that holds it.
function contour(body, handled) {
  const { centre, up, front, left, striding } = body, d = new Vector3();
  const map = new Float32Array(columns * rows), roof = new Float32Array(columns * rows).fill(9);
  // [column, row, distance] of a point.
  function locate(p, out = [0, 0, 0]) {
    d.subVectors(p, centre);
    const x = d.dot(left), y = d.dot(up), z = d.dot(front), ring = Math.sqrt(x * x + z * z);
    out[0] = bearing(x, z) / tau % 1 * columns;
    out[1] = depth + (y < 0 ? y : bearing(y, ring) * dome) / step;
    out[2] = y < 0 ? ring : Math.sqrt(ring * ring + y * y);
    return out;
  }
  // Whether a face with these three parts has a corner on an arm (1) or a leg (2).
  const kinds = Array.from({ length: 64 }, (_, k) => [k & 3, k >> 2 & 3, k >> 4].reduce((kind, part) => kind | [0, 1, 2, 0][part], 0));
  const caps = { l: body.raised.l ? .262 : .31, r: body.raised.r ? .262 : .31 };
  const half = columns / 2, [cx, cy, cz] = centre, [lx, ly, lz] = left, [ux, uy, uz] = up, [fx, fy, fz] = front;
  for (const { points, triangles, parts, spots, count, corners } of body.layers) {
    for (let k = 0; k < 3 * count; k += 3) {
      const dx = points[k] - cx, dy = points[k + 1] - cy, dz = points[k + 2] - cz;
      const x = dx * lx + dy * ly + dz * lz, y = dx * ux + dy * uy + dz * uz, z = dx * fx + dy * fy + dz * fz, ring = Math.sqrt(x * x + z * z);
      spots[k] = bearing(x, z) / tau * columns;
      spots[k + 1] = depth + (y < 0 ? y : bearing(y, ring) * dome) / step;
      spots[k + 2] = y < 0 ? ring : Math.sqrt(ring * ring + y * y);
    }
    for (let k = 0; k < corners; k += 3) {
      const i = triangles[k], j = triangles[k + 1], l = triangles[k + 2], av = spots[3 * i + 1], bv = spots[3 * j + 1], cv = spots[3 * l + 1];
      const low = av < bv ? av < cv ? av : cv : bv < cv ? bv : cv, high = av > bv ? av > cv ? av : cv : bv > cv ? bv : cv;
      const bottom = low > 0 ? Math.ceil(low) : 0, top = high < rows - 1 ? Math.floor(high) : rows - 1;
      if (bottom > top) continue;
      const au = spots[3 * i];
      let bu = spots[3 * j], cu = spots[3 * l];
      if (bu - au > half) bu -= columns; else if (au - bu > half) bu += columns;
      if (cu - au > half) cu -= columns; else if (au - cu > half) cu += columns;
      const start = Math.ceil(au < bu ? au < cu ? au : cu : bu < cu ? bu : cu), end = Math.floor(au > bu ? au > cu ? au : cu : bu > cu ? bu : cu);
      const area = (bu - au) * (cv - av) - (bv - av) * (cu - au);
      if (start > end || !area) continue;
      const kind = parts[i] | parts[j] << 2 | parts[l] << 4, arm = kinds[kind] & 1, leg = kinds[kind] & 2;
      const ar = spots[3 * i + 2], br = spots[3 * j + 2], cr = spots[3 * l + 2], reach = ar > br ? ar > cr ? ar : cr : br > cr ? br : cr;
      // The shoulder cap lies next to the straps, unless it is raised. The rest
      // of the arm covers them from outside. Thighs of a seated figure reach
      // beyond the hips.
      const cover = arm && low < depth + 10;
      if (!cover && arm && reach > (au < half ? caps.l : caps.r)) continue;
      if (leg && reach > .27) continue;
      if ((handled || body.skin) && arm && !cover && Math.min(au, columns - au) < .18 * columns) continue;
      const pu = (cv - av) / area, pv = (au - cu) / area, qu = (av - bv) / area, qv = (bu - au) / area;
      for (let v = bottom; v <= top; v++) for (let u = start; u <= end; u++) {
        const s = (u - au) * pu + (v - av) * pv, t = (u - au) * qu + (v - av) * qv;
        if (s < -1e-6 || t < -1e-6 || s + t > 1.000001) continue;
        const cell = v * columns + (u < 0 ? u + columns : u < columns ? u : u - columns), r = ar + s * (br - ar) + t * (cr - ar);
        if (!cover) {
          if (r > map[cell]) map[cell] = r;
        } else if (r + .1 * striding < roof[cell]) roof[cell] = r + .1 * striding;
      }
    }
  }
  // Bridge the armholes, from their rims inwards: a cell takes the mean of what lies next to it.
  const beside = (cell, k) => (k > 1 ? cell + (k > 2 ? columns : -columns) : k ? (cell % columns ? cell - 1 : cell + columns - 1) : (cell + 1) % columns ? cell + 1 : cell + 1 - columns);
  let rim = [];
  for (let cell = 0; cell < map.length; cell++) if (!map[cell] && (map[beside(cell, 0)] || map[beside(cell, 1)] || map[beside(cell, 2)] || map[beside(cell, 3)])) rim.push(cell);
  for (let pass = 0; pass < 40 && rim.length; pass++) {
    const fills = [], next = new Set();
    for (const cell of rim) {
      let sum = 0, n = 0;
      for (let k = 0; k < 4; k++) {
        const r = map[beside(cell, k)];
        if (r) sum += r, n++;
      }
      fills.push(sum / n);
    }
    for (let i = 0; i < rim.length; i++) map[rim[i]] = fills[i];
    for (const cell of rim) for (let k = 0; k < 4; k++) if (map[beside(cell, k)] === 0) next.add(beside(cell, k));
    rim = [...next];
  }
  body.spare?.forEach((r, cell) => { map[cell] += r; });
  const read = (u, v) => {
    const i = Math.floor(u), j = Math.min(rows - 2, Math.max(0, Math.floor(v))), s = u - i, t = Math.min(1, Math.max(0, v - j));
    const a = j * columns + i % columns, b = j * columns + (i + 1) % columns;
    return (map[a] * (1 - s) + map[b] * s) * (1 - t) + (map[a + columns] * (1 - s) + map[b + columns] * s) * t;
  };
  // The foot of the ray through a point, and its outward direction.
  function ray(u, v, out) {
    const s = (v - depth) * step, a = u / columns * tau, e = Math.max(0, s) / dome;
    return out.set(0, 0, 0).addScaledVector(left, Math.sin(a) * Math.cos(e)).addScaledVector(front, Math.cos(a) * Math.cos(e)).addScaledVector(up, Math.sin(e));
  }
  return {
    map, locate, read, ray,
    point(u, v, r = read(u, v)) {
      return ray(u, v, point()).multiplyScalar(r).add(centre).addScaledVector(up, Math.min(0, v - depth) * step);
    },
    // The inside of the arm above a point on the surface.
    ceiling(u, v) {
      const i = Math.floor(u), j = Math.min(rows - 2, Math.max(0, Math.floor(v))), a = j * columns + i % columns, b = j * columns + (i + 1) % columns;
      return Math.min(roof[a], roof[b], roof[a + columns], roof[b + columns]);
    },
  };
}

// ---- Fitting ----------------------------------------------------------------

const clear = .0026;

// A tight path over the trunk through `stops`. Those listed in `guides` only
// tell which way round to go. The others stay in place. `fence` moves a point
// out of places where an arm would be in the way.
// Shorten it like a pulled thread for `pull` rounds and keep it on the surface.
function trace(map, stops, { count = 72, pull = 60, lift = clear, guides = [], fence } = {}) {
  if (map.led) return map.led.path(map, stops, { count, pull, lift, guides, fence });
  const spots = stops.map(p => map.locate(p)), legs = spots.slice(1).map((b, i) => {
    const a = spots[i];
    let turn = b[0] - a[0];
    if (turn > columns / 2) turn -= columns;
    if (turn < -columns / 2) turn += columns;
    return { a, turn, climb: b[1] - a[1], grow: b[2] - a[2], length: stops[i].distanceTo(stops[i + 1]) };
  });
  const total = legs.reduce((sum, leg) => sum + leg.length, 0), path = [], pinned = [];
  legs.forEach(({ a, turn, climb, grow, length }, k) => {
    // Straight ahead, or round the trunk where it would be in the way.
    const n = Math.max(3, Math.round(count * length / total)), round = MathUtils.smoothstep(Math.abs(turn) / columns, .2, .36);
    for (let i = k ? 1 : 0; i <= n; i++) {
      const end = i === 0 || i === n;
      path.push(end ? stops[k + (i === n)].clone() : stops[k].clone().lerp(stops[k + 1], i / n)
        .lerp(map.point((a[0] + turn * i / n + columns) % columns, a[1] + climb * i / n, a[2] + grow * i / n), round));
      pinned.push(end && !guides.includes(k + (i === n)));
    }
  });
  const d = point(), at = [0, 0, 0];
  const rest = i => {
    fence?.(path[i]);
    map.locate(path[i], at);
    const sink = map.read(at[0], at[1]) + lift - at[2];
    if (sink > 0) path[i].addScaledVector(map.ray(at[0], at[1], d), sink);
  };
  for (let i = 1; i < path.length - 1; i++) rest(i);
  for (let round = 0; round < pull; round++) for (let i = 1; i < path.length - 1; i++) {
    if (pinned[i]) continue;
    path[i].addScaledVector(d.addVectors(path[i - 1], path[i + 1]).multiplyScalar(.5).sub(path[i]), 1.5);
    rest(i);
  }
  // Round off the corners at the stops.
  for (let round = 0; round < 6; round++) {
    const old = path.map(p => p.clone());
    for (let i = 1; i < path.length - 1; i++) {
      path[i].copy(old[i]).multiplyScalar(2).add(old[i - 1]).add(old[i + 1]).multiplyScalar(.25);
      rest(i);
    }
  }
  return path;
}

const blur = (list, passes, mix) => {
  for (let pass = 0; pass < passes; pass++) {
    const old = list.map(v => v.clone());
    list.forEach((v, i) => v.lerp(old[Math.max(0, i - 1)].clone().add(old[Math.min(list.length - 1, i + 1)]).multiplyScalar(.5), mix));
  }
};

// Lay a flat ribbon on that path. It turns with the surface and no part of its
// width goes below it. Returns the frames for ribbonRows.
function lay(map, path, { count, half, thick, trim = [0, 0], lift = clear, taper = () => 1, thin = () => 1, start, end }) {
  if (map.led) return map.led.lay(map, path, { count, half, thick, trim, lift, taper, thin, start, end });
  const p = resample(path, count, trim), at = [0, 0, 0], ray = point(), q = [point(), point()];
  const along = p.map((_, i) => p[Math.min(count - 1, i + 1)].clone().sub(p[Math.max(0, i - 1)]).normalize());
  blur(along, 2, .5);
  const out = p.map((centre, i) => {
    map.locate(centre, at);
    const across = along[i].clone().cross(map.ray(at[0], at[1], ray)).normalize();
    q.forEach((side, k) => {
      map.locate(side.copy(centre).addScaledVector(across, (k ? half : -half)), at);
      side.addScaledVector(map.ray(at[0], at[1], ray), map.read(at[0], at[1]) - at[2]);
    });
    return q[1].clone().sub(q[0]).cross(along[i]).normalize();
  });
  blur(out, 6, .6);
  // Turn the ends to suit the rings that hold them.
  for (const [hold, from] of [[start, 0], [end, count - 1]]) if (hold) out.forEach((n, i) => {
    n.lerp(hold, Math.max(0, 1 - Math.abs(i - from) / 7) ** 1.5);
  });
  const frames = p.map((centre, i) => {
    out[i].addScaledVector(along[i], -out[i].dot(along[i])).normalize();
    return { p: centre, out: out[i], across: along[i].clone().cross(out[i]), along: along[i], half: half * taper(i / (count - 1)), thick: thick * thin(i / (count - 1)) };
  });
  const emerge = lift => {
    const raise = frames.map(({ p: centre, across, out: n, half: w }) => {
      let most = 0;
      for (const k of [-1, -.5, 0, .5, 1]) {
        map.locate(q[0].copy(centre).addScaledVector(across, k * w), at);
        const sink = map.read(at[0], at[1]) + lift - at[2];
        if (sink > 0) most = Math.max(most, sink * Math.max(.3, map.ray(at[0], at[1], ray).dot(n)));
      }
      return Math.min(most, .02);
    });
    const high = raise.map((_, i) => Math.max(...raise.slice(Math.max(0, i - 2), i + 3)));
    frames.forEach((f, i) => {
      const near = high.slice(Math.max(0, i - 2), i + 3);
      f.p.addScaledVector(f.out, Math.max(raise[i], near.reduce((a, b) => a + b, 0) / near.length));
    });
  };
  emerge(lift);
  // An arm at the side presses a strap that spans a hollow back onto the body.
  const press = frames.map(({ p: centre, across, out: n, half: w, thick: t }) => {
    let drop = 0, room = .05;
    for (const k of [-1, -.5, 0, .5, 1]) {
      map.locate(q[0].copy(centre).addScaledVector(across, k * w), at);
      drop = Math.max(drop, at[2] + t + .003 - map.ceiling(at[0], at[1]));
      room = Math.min(room, at[2] - map.read(at[0], at[1]) - .0024);
    }
    return [drop, Math.max(0, room)];
  });
  const firm = press.map((_, i) => Math.max(...press.slice(Math.max(0, i - 4), i + 5).map(([drop]) => drop)));
  frames.forEach((f, i) => {
    const near = firm.slice(Math.max(0, i - 4), i + 5), drop = near.reduce((a, b) => a + b, 0) / near.length;
    f.p.addScaledVector(f.out, -Math.min(press[i][1], Math.max(drop, press[i][0])));
  });
  // A strap pressed in from far off also slides along the body, and lands where that is fuller.
  emerge(.0024);
  return frames;
}

// A loose end that hangs from a frame of a strap, close to the body. On a round
// flank its two edges would go in where its middle just clears.
function dangle(map, from, length, { count = 14, half, thick }) {
  const p = from.p.clone(), at = [0, 0, 0], ray = point(), side = point(), fall = from.along.clone(), across = from.across;
  const points = Array.from({ length: count }, (_, i) => {
    if (i) p.addScaledVector(fall.lerp(point(0, -1, 0), .35).normalize(), length / (count - 1));
    let sink = 0;
    for (const [k, room] of [[-1, .003], [0, .01], [1, .003]]) {
      map.locate(side.copy(p).addScaledVector(across, k * half), at);
      sink = Math.max(sink, (map.read(at[0], at[1]) + room - at[2]) / (k ? Math.max(.3, map.ray(at[0], at[1], ray).dot(from.out)) : 1));
    }
    map.locate(p, at);
    if (sink > 0) p.addScaledVector(map.ray(at[0], at[1], ray), sink);
    return p.clone();
  });
  return track(points, from.out, half, thick);
}

// A second layer on top of part of a strap.
const layer = (frames, from, to, count, shape = {}) => Array.from({ length: count }, (_, i) => {
  const f = frameAt(frames, from + (to - from) * i / (count - 1));
  return { ...f, ...shape, p: f.p.addScaledVector(f.out, f.thick - .0001) };
});

// Between two frames of a strap, at a share s of its length.
function frameAt(frames, s) {
  const x = Math.min(frames.length - 1.001, Math.max(0, s * (frames.length - 1))), i = Math.floor(x), [a, b] = [frames[i], frames[i + 1]];
  const mix = key => a[key].clone().lerp(b[key], x - i);
  return { ...a, p: mix('p'), out: mix('out').normalize(), across: mix('across').normalize(), along: mix('along').normalize() };
}
// A matrix for hardware in millimetres on a strap: x across, y along, z out.
const seat = ({ p, across, along, out }) => new Matrix4().makeBasis(across.clone(), along.clone(), out.clone()).setPosition(p).scale(point(.001, .001, .001));

// Rest a bag of `box` millimetres against the body with its back panel down.
// It hangs from the height `rise` (metres) above a joint at an angle round the
// trunk, and turns by up to `swing` degrees (negative to the front) to free the arm.
// Of all the slopes that touch without sinking in, take the one that keeps the
// bag closest to where it would hang, so it ends up on the lap of a seated figure.
// `tuck` lets the lower end lean in, and `ends` is the room for the rings on
// either side. A `roll` in degrees lowers one end. A bag that is `worn` on the
// back leans with the trunk instead of hanging straight down, and so does every bag
// on a trunk that lies or leans far over: it rests there, and its strap would slip off
// the shoulder. The body holds it off as far as `below` metres past its lower end.
//
// Everything here changes gradually with the pose. A point that comes near
// counts little by little, and choices are weighed, never switched. A sway or a
// loose arm would otherwise make the bag jump.
const softness = .0015; // slopes that cost up to about this much more (m) share the decision
const yielding = .011; // the bag turns in full for an arm this deep in its way (m)
const spares = [0, .015, .03, .045, .06, .075, .09]; // how much larger the bags are that a side bag follows (m)
// A bag on the back lies on clothes that fit. Cloth that stands off the skin by more
// than 40 to 80 mm, such as a hood or a wide shirt, it presses flat, to 15 mm.
const pressed = off => off + (Math.min(off, .015) - off) * MathUtils.smoothstep(off, .04, .08);
const away = .02; // an arm farther off than this (m) no longer matters
// From the first of these leans of the trunk on (degrees) a bag goes along with it, from the second in full.
// One behind the hip already does so on a back that bows, and slides from the hip to the middle of it.
const lies = [35, 65], bows = [15, 40], slides = [25, 60], middle = 172;
const ahead = .8; // how far in front of the middle of the chest a strap may cross the shoulder, as a share of how far beside it
const outside = (x, low, high) => (x < low ? low - x : x > high ? x - high : 0);
function rest(body, { joint, rise, angle, side = 1, box: [w, h, d], ends = 20, swing = 0, tuck = 0, roll = 0, worn = false, below = .022 }) {
  if (body.led) return body.led.matrix(settings => rest({ ...body, led: null }, settings), { joint, rise, angle, side, box: [w, h, d], ends, swing, tuck, roll, worn, below });
  const bow = -Math.asin(body.front.y) / DEG, share = (x, range) => MathUtils.smoothstep(x, ...range);
  const follows = worn ? 1 : Math.max(share(body.up.angleTo(Y) / DEG, lies), angle > 90 ? share(bow, bows) : 0), turned = follows > 0;
  if (!worn && angle > 90) {
    const slid = share(bow, slides);
    angle += slid * (middle - angle);
    swing *= 1 - slid;
  }
  const upright = new Quaternion().slerp(new Quaternion().setFromUnitVectors(body.up, Y), follows);
  const flat = v => v.clone().applyQuaternion(upright).setY(0).normalize(), front = flat(body.front), left = flat(body.left);
  const axis = body.centre.clone().addScaledVector(body.up, body.joint(joint).sub(body.centre).dot(body.up) + rise);
  const half = w / 2000 + .018, beside = (w / 2 + ends) / 1000, [tall, deep] = [h / 1000, d / 1000];
  // The points around the height of the bag, relative to the axis.
  const near = [], p = point();
  for (const { points, parts, count } of body.layers) for (let i = 0; i < count; i++) {
    const y = points[3 * i + 1] - axis.y;
    if (!turned && (y <= -tall - .05 || y >= .2)) continue;
    p.set(points[3 * i] - axis.x, y, points[3 * i + 2] - axis.z);
    if (turned) p.applyQuaternion(upright);
    if (p.y > -tall - .05 && p.y < .2) near.push(p.x, p.y, p.z, parts[i]);
  }
  const flesh = [];
  if (worn) for (const { points } of body.skin) for (let i = 0; i < points.length; i += 3) {
    p.set(points[i] - axis.x, points[i + 1] - axis.y, points[i + 2] - axis.z).applyQuaternion(upright);
    if (p.y > -tall - .08 && p.y < .23) flesh.push(p.x, p.y, p.z);
  }
  // The body seen from the side, `turn` degrees round from the first angle.
  function view(turn) {
    const a = side * (angle + Math.sign(swing) * turn) * DEG;
    const out = front.clone().multiplyScalar(Math.cos(a)).addScaledVector(left, Math.sin(a)), across = Y.clone().cross(out);
    const { x: ax, z: az } = across, { x: ox, z: oz } = out, wide = Math.max(half, beside) + away;
    // It hangs from the trunk itself, not from a raised thigh.
    let girth = 0;
    const arms = [], high = new Float64Array(256).fill(-9), level = new Float64Array(256), far = new Float64Array(256).fill(-9), depth = new Float64Array(256);
    for (let i = 0; i < near.length; i += 4) {
      const x = near[i] * ax + near[i + 2] * az;
      if (x > wide || x < -wide) continue;
      const y = near[i + 1], part = near[i + 3];
      let z = near[i] * ox + near[i + 2] * oz;
      if (z < -.05) continue;
      if (part === TRUNK && z > girth) girth = Math.max(girth, z - 2 * outside(y, -.03, .03) - 2 * outside(x, -.035, .035));
      if (part === ARM) {
        arms.push(beside + .003 - Math.abs(x), y, z);
        continue;
      }
      z -= 3 * outside(x, -half, half);
      // Only the outermost point at each height and the highest at each
      // distance can hold the bag off.
      const row = Math.min(255, Math.floor((y + tall + .05) * 400)), column = Math.floor((z + .15) * 400);
      if (z > far[row]) [far[row], level[row]] = [z, y];
      if (column >= 0 && column < 256 && y > high[column]) [high[column], depth[column]] = [y, z];
    }
    const solid = [];
    if (worn) {
      const hard = new Float64Array(256).fill(-9);
      for (let i = 0; i < flesh.length; i += 3) {
        const x = flesh[i] * ax + flesh[i + 2] * az, z = flesh[i] * ox + flesh[i + 2] * oz - 3 * outside(x, -half, half), row = Math.floor((flesh[i + 1] + tall + .05) * 400);
        for (let k = Math.max(0, row - 4); k <= Math.min(255, row + 4); k++) if (z > hard[k]) hard[k] = z;
      }
      for (let i = 0; i < 256; i++) if (far[i] > -9) solid.push(level[i], hard[i] + pressed(far[i] - hard[i]) - girth);
    } else for (let i = 0; i < 256; i++) {
      if (far[i] > -9) solid.push(level[i], far[i] - girth);
      if (high[i] > -9) solid.push(high[i], depth[i] - girth);
    }
    return { out, across, girth, arms, solid };
  }
  // How far the body holds off a bag that leans by an angle.
  function prop(solid, c, s, slip) {
    let support = worn ? -.2 : -.05;
    for (let i = 0; i < solid.length; i += 2) {
      const y = solid[i], z = solid[i + 1], reach = z * c + y * s;
      if (reach > support) support = Math.max(support, reach - 3 * outside(z * s - y * c - slip, -.015, tall + below));
    }
    return support + clear;
  }
  const leans = [];
  function lean({ solid }) {
    let least = Infinity;
    leans.length = 0;
    for (let tilt = -tuck; tilt <= 84; tilt += 3) for (let slip = 0; slip < (tilt > 30 ? .11 : .01); slip += .02) {
      const c = Math.cos(tilt * DEG), s = Math.sin(tilt * DEG), effort = .0006 * Math.abs(tilt);
      // However far the body holds it off, the bag stays on one line, which may
      // pass too far from where it would hang.
      if (!worn && Math.abs(deep / 2 * s + tall / 2 * c - slip - tall / 2) + effort > least + 6 * softness) continue;
      const support = prop(solid, c, s, slip);
      // The centre of the bag, outwards and upwards.
      const z = (support + deep / 2) * c + (slip + tall / 2) * s, y = (support + deep / 2) * s - (slip + tall / 2) * c;
      const cost = (worn ? support * c + tall / 2 * s : Math.hypot(z - deep / 2, y + tall / 2)) + effort;
      least = Math.min(least, cost);
      leans.push(cost, tilt, slip);
    }
    let sum = 0, tilt = 0, slip = 0;
    for (let i = 0; i < leans.length; i += 3) {
      const share = Math.exp((least - leans[i]) / softness);
      sum += share;
      tilt += share * leans[i + 1];
      slip += share * leans[i + 2];
    }
    slip /= sum;
    const c = Math.cos(tilt / sum * DEG), s = Math.sin(tilt / sum * DEG);
    return { c, s, slip, support: prop(solid, c, s, slip) };
  }
  // How deep an arm reaches into the space of the bag, or of one that is larger
  // to the top and the outside. Negative when it stays clear.
  function blocked({ arms, girth }, { c, s, support, slip }, spare) {
    let most = -away;
    for (let i = 0; i < arms.length; i += 3) {
      if (arms[i] <= most) continue;
      const y = arms[i + 1], z = arms[i + 2] - girth, down = z * s - y * c - slip, high = z * c + y * s - support;
      most = Math.max(most, Math.min(arms[i], down + .02 + spare, tall + .013 - down, high + .013, deep + .013 + spare - high));
    }
    return most;
  }
  // Turn until the arm is free, or until turning further stops helping. A
  // forearm can lift off the bag within a few hundredths of a second, so the bag
  // takes the mean of what larger bags would do, which let go one by one.
  // In the middle of a walk it is turned in full.
  const free = body.striding < 1, ways = free ? [[view(0)]] : [];
  if (free) ways[0].push(lean(ways[0][0]));
  let [seen, fit] = ways[0] ?? [], turn = 0;
  for (const spare of free ? spares : []) {
    const room = [blocked(seen, fit, spare)];
    for (let k = 1; 5 * k <= Math.abs(swing) && room.at(-1) > 0; k++) {
      if (!ways[k]) ways[k] = [view(5 * k)], ways[k].push(lean(ways[k][0]));
      room.push(Math.min(room.at(-1), blocked(...ways[k], spare)));
    }
    const least = Math.max(0, room.at(-1));
    for (let k = 0; k < 5 * (room.length - 1); k++) {
      const i = Math.floor(k / 5), t = (k + .5) / 5 - i;
      turn += Math.min(1, Math.max(0, room[i] + (room[i + 1] - room[i]) * t - least) / yielding) / spares.length;
    }
  }
  turn += body.striding * (Math.abs(swing) - turn);
  if (turn || !free) {
    seen = view(turn);
    fit = lean(seen);
  }
  const { out, across, girth } = seen, { c, s, support, slip } = fit;
  const normal = out.clone().multiplyScalar(c).addScaledVector(Y, s), climb = out.clone().multiplyScalar(-s).addScaledVector(Y, c);
  const at = out.clone().multiplyScalar(girth).addScaledVector(normal, support).addScaledVector(climb, -slip);
  if (turned) {
    upright.conjugate();
    for (const v of [across, climb, normal, at]) v.applyQuaternion(upright);
  }
  return new Matrix4().makeBasis(across, climb, normal).setPosition(at.add(axis)).scale(point(.001, .001, .001))
    .multiply(new Matrix4().makeRotationZ(roll * DEG));
}

// ---- Parts ------------------------------------------------------------------

// The bags that take a charm at the ring of their strap.
const hung = ['crossbody_bag', 'messenger_bag'];
const spine = ['pelvis', 'spine_01', 'spine_02', 'spine_03'];

// The side names the hip. The strap crosses to the other shoulder.
function hipSide(id, side) {
  if (side === 'l' || side === 1 || hung.includes(id) && side === 'left') return 1;
  if (side === 'r' || side === -1 || hung.includes(id) && side === 'right') return -1;
  throw new RangeError(hung.includes(id) ? 'Expected side left (l) or right (r)' : 'Expected side l or r');
}

// A bag for the library. `design(kit)` adds solid groups and straps in short steps
// and returns fit(body, map), which places them on the wearer in the current pose.
function bag(id, sockets, design) {
  return {
    // Loose hair falls over the straps.
    beneathHair: 2, sockets, options: ['color', ...id === 'backpack' ? [] : ['side'], ...hung.includes(id) ? ['charm'] : []],
    * install({ figure, socket, options, own }) {
      const side = hipSide(id, options.side ?? (socket.endsWith('_r') ? 'r' : 'l'));
      const { skeleton } = figure, body = yield* wearer(figure, { pressing: id === 'backpack', light: id !== 'backpack' }), finishes = new Map(), groups = [], straps = [];
      const joints = Object.fromEntries([...spine, 'clavicle_l', 'clavicle_r'].map(name => [name, skeleton.bones.indexOf(figure.bones[name])]));
      const add = (finish, item) => finishes.get(finish).items.push(item);
      let charm = null;
      const kit = {
        side, color: options.color,
        finish(name, { swatch: weave, kind, ...settings }) {
          const look = weaves[weave], map = look && figure.atLeast('trim', 'fitted') ? own(swatch(weave)) : null;
          const material = own(new MeshStandardMaterial({
            name: 'Accessory_' + id + '_' + name, metalness: .02, roughness: look?.roughness ?? .6, map, bumpMap: map, bumpScale: look?.bump ?? 1, ...settings,
          }));
          if (kind ?? look?.finish) material.userData.finish = kind ?? look.finish;
          finishes.set(name, { material, items: [], tile: look?.tile ?? 40 });
          return name;
        },
        // Solid pieces that move as one with a joint, bent by `warp`. Without a
        // joint they bend with the spine, as straps do. Set `matrix` from fit().
        solid(joint, shapes, warp) {
          if (warp) bend(Object.values(shapes).flat(), warp);
          const group = { matrix: new Matrix4(), joint: joints[joint] };
          groups.push(group);
          for (const [finish, list] of Object.entries(shapes)) for (const geometry of list) add(finish, { geometry, group });
          return group;
        },
        // A strap. Set `frames` from fit(), always with the same count. `lowest`
        // is the last joint of the spine that it follows.
        strap(finish, spans = 2, lowest = 'pelvis') {
          const strap = { frames: null, spans, lowest };
          straps.push(strap);
          add(finish, { strap });
          return strap;
        },
        // Where a charm hangs, if one is asked for: a solid bag, the rings of
        // its strap, the point of a ring and the size of the bag.
        charm(bag, rings, at, box) {
          if (options.charm !== undefined && options.charm !== null) charm = { bag, rings, at, box };
        },
      };
      const fit = yield* design(kit), normal = new Matrix4(), blend = new Matrix4(), v = point();
      yield;
      body.pose();
      fit(body, contour(body));
      yield;
      // What bends with the spine follows the two joints around its height, from
      // `lowest` up. Few different shares keep a new fit quick.
      const heights = spine.map(name => body.joint(name).y), shares = new Map();
      function along(y, lowest) {
        const from = spine.indexOf(lowest), last = spine.length - 1;
        let k = from;
        while (k < last - 1 && y > heights[k + 1]) k++;
        const t = Math.round(64 * Math.min(1, Math.max(0, (y - heights[k]) / (heights[k + 1] - heights[k])))) / 64;
        if (!shares.has(k + t)) shares.set(k + t, [joints[spine[k]], joints[spine[k + 1]], t, new Matrix4()]);
        return shares.get(k + t);
      }

      const meshes = [...finishes.values()].map(({ material, items, tile }) => {
        const positions = [], normals = [], uvs = [], index = [], skin = [], weights = [];
        for (const item of items) {
          const rows = item.strap && ribbonRows(item.strap.frames, item.strap.spans);
          if (rows) item.geometry = ribbon(item.strap.frames, item.strap.spans);
          const { geometry } = item, { attributes } = geometry, { count } = attributes.position;
          item.start = positions.length / 3;
          item.rest = { position: attributes.position.array.slice(), normal: attributes.normal.array.slice() };
          for (const i of geometry.index.array) index.push(item.start + i);
          positions.push(...attributes.position.array);
          normals.push(...attributes.normal.array);
          for (const x of attributes.uv.array) uvs.push(x / tile * (rows ? 1000 : 1));
          if (rows) {
            item.width = count / rows.length;
            item.skin = rows.map(row => along(row[0].y, item.strap.lowest));
          } else if (item.group.joint === undefined) {
            item.width = 1;
            item.skin = Array.from({ length: count }, (_, i) => along(v.fromBufferAttribute(attributes.position, i).applyMatrix4(item.group.matrix).y, 'spine_01'));
          }
          for (let i = 0; i < count; i++) {
            const [a, b, t] = item.skin ? item.skin[Math.floor(i / item.width)] : [item.group.joint, 0, 0];
            skin.push(a, t ? b : 0, 0, 0);
            weights.push(1 - t, t, 0, 0);
          }
        }
        const geometry = own(new BufferGeometry());
        geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
        geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3));
        geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
        geometry.setAttribute('skinIndex', new Uint16BufferAttribute(skin, 4));
        geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array(weights), 4));
        geometry.setIndex(index);
        const mesh = bindGarment(figure, geometry, material);
        mesh.name = material.name + '_' + socket;
        mesh.userData.contact = false;
        wear(mesh, { layer: CARRIED, slot: id, ...material.name.endsWith('strap') && { kind: 'strap' } });
        return { geometry, items };
      });

      if (charm) {
        const { bag, rings, at, box } = charm, { material: leather, tile } = finishes.get('leather');
        // The ring that is further forward shows.
        const ring = rings.reduce((a, b) => (b.matrix.elements[14] > a.matrix.elements[14] ? b : a)), bone = skeleton.bones[bag.joint];
        const made = hangCharm(figure, { kind: options.charm, box, id, socket, own, tile, at, shapes: { plate, cord, outline, beads },
          finishes: { leather, thread: finishes.get('thread').material, metal: finishes.get('metal').material } });
        charm = { dispose: made.dispose, place: () => made.place(ring.matrix, bag.matrix, bone) };
      }
      // Take the fitted shapes back through the skinning of the current pose.
      function write() {
        for (const [a, b, t, back] of shares.values()) {
          const [m, n] = [body.palette[a].elements, body.palette[b].elements];
          for (let k = 0; k < 16; k++) back.elements[k] = m[k] * (1 - t) + n[k] * t;
          back.invert();
        }
        for (const { geometry, items } of meshes) {
          const { position, normal: normals } = geometry.attributes;
          const put = (matrix, source, from, to, start) => {
            normal.copy(matrix).setPosition(0, 0, 0);
            for (let i = from; i < to; i++) {
              v.fromArray(source.position, 3 * i).applyMatrix4(matrix);
              position.setXYZ(start + i, v.x, v.y, v.z);
              v.fromArray(source.normal, 3 * i).applyMatrix4(normal).normalize();
              normals.setXYZ(start + i, v.x, v.y, v.z);
            }
          };
          for (const { strap, group, geometry: shape, rest: still, start, width, skin } of items) {
            if (!strap) {
              if (skin) skin.forEach(([, , , back], i) => put(blend.multiplyMatrices(back, group.matrix), still, i, i + 1, start));
              else put(blend.copy(body.palette[group.joint]).invert().multiply(group.matrix), still, 0, still.position.length / 3, start);
              continue;
            }
            shade(shape, ribbonRows(strap.frames, strap.spans));
            const now = { position: shape.attributes.position.array, normal: shape.attributes.normal.array };
            skin.forEach(([, , , back], row) => put(back, now, row * width, (row + 1) * width, start));
          }
          position.needsUpdate = normals.needsUpdate = true;
        }
        charm?.place();
      }
      yield;
      write();
      // The workwear beneath it. In a crowd both are laid later.
      const over = motionStates.get(figure)?.over;
      const worn = wornLevels.get(skeleton);
      function* afterPose() {
        // Before a walk moves the legs a fit would be for nothing.
        if (over?.held || led.walk && !led.by && worn.waits && figure.level.parts.motion !== 'joints') return;
        yield* refit();
      }
      // On somebody who is `striding` a bag stays turned out of the way of both arms.
      // Otherwise it turns as far as an arm needs. Between 0 and 1 a walk begins or ends.
      function* refit(striding = 0) {
        body.striding = +striding;
        body.pose();
        yield;
        led.map = null;
        if (led.by) return;
        const map = led.around();
        yield;
        fit(body, map);
        yield;
        write();
      }
      // Hands that take the bag off or put it on lead it. They place it once it and
      // its straps have a course for the pose.
      const led = {
        id, side, body, groups, straps, by: null, map: null, handled: false, frameAt, lay, trace,
        around: () => led.map ??= contour(body, led.handled),
        place() {
          const map = led.around();
          body.led = led.by;
          fit(body, led.by ? { ...map, led: led.by } : map);
          body.led = null;
          write();
        },
      };
      bags.set(skeleton, new Map(bags.get(skeleton)).set(id, led));
      // Walking moves the thighs after setPose. Rest a bag at the hip on the new
      // surface of the clothes and carry the ends of its strap along with it.
      if (!body.skin) led.walk = share => {
        if (figure.level.parts.motion === 'joints') return;
        if (over?.held) return;
        motionStates.get(figure).follow(0);
        finish(refit(share));
      };
      // Where a movement has laid the clothes itself, or leaves them as they are.
      led.hang = share => { if (figure.level.parts.motion !== 'joints' && !over?.held) finish(refit(share)); };
      worn.afterWalk = share => { for (const { walk } of bags.get(skeleton).values()) walk?.(share); };
      worn.hangBags = share => { for (const { hang } of bags.get(skeleton).values()) hang(share); };
      // A bag that hands lead is placed again, too, once the coat lies.
      over?.above.push(function* (striding) { yield* refit(striding); led.by?.again?.(); });
      return { contact: true, dispose: () => { bags.get(skeleton).delete(id); charm?.dispose(); }, afterPose };
    },
  };
}

// ---- Shared construction ----------------------------------------------------

const dark = (color, share = .6) => new Color(color).multiplyScalar(share);

// The rim of a flap, `inset` millimetres in from its cut edge. `from` leaves out
// the part behind the bag.
function rim(frames, inset, from = 0) {
  const start = Math.round(from * (frames.length - 1)), list = frames.slice(start), last = list.at(-1);
  const line = sign => list.map(({ p, across, out, half, thick }) => p.clone()
    .addScaledVector(across, sign * (half - inset)).addScaledVector(out, thick));
  const left = line(-1), right = line(1).reverse(), along = last.p.clone().sub(list.at(-2).p).normalize();
  for (const p of [left.at(-1), right[0]]) p.addScaledVector(along, -inset);
  // The inner line may not pass the end of the flap either.
  const cut = q => q.clone().sub(last.p).dot(along) <= -inset + .01;
  const down = left.filter(cut), up = right.filter(cut);
  // The straight end bends with the flap, so it needs points of its own.
  const across = Array.from({ length: 11 }, (_, i) => down.at(-1).clone().lerp(up[0], (i + 1) / 12));
  return [...down, ...across, ...up];
}
const facing = frames => p => frames.reduce((a, b) => (a.p.distanceToSquared(p) < b.p.distanceToSquared(p) ? a : b)).out;

// Soft bags do not hang as mirrored boxes. The load settles into one lower
// corner, the top edge dips and the sides and the front buckle by about
// `amount` millimetres. The back stays against the wearer.
function slouch(id, [w, h, d], amount) {
  const random = generator(id), [a, b, c] = [tau * random(), tau * random(), tau * random()], lean = random() < .5 ? -1 : 1;
  const share = x => Math.min(1, Math.max(0, x));
  return p => {
    const x = 2 * p.x / w, low = share(-p.y / h), out = share(p.z / d), sag = amount * out, middle = 1 - Math.min(1, x * x);
    p.y -= sag * (low * (1 + .9 * lean * x + .35 * Math.sin(2.2 * x + a)) + .45 * (1 - low) * middle);
    p.x += sag * low * (.5 * lean + .5 * x * Math.sin(5 * low + b));
    p.z += sag * .7 * Math.sin(2.6 * x + 3.4 * low + c) * Math.sin(Math.PI * low);
    return p;
  };
}

// The end of a strap folded round a bar that runs along x.
const fold = (width, radius, y, z) => new CylinderGeometry(radius, radius, width, 14).rotateZ(tau / 4).translate(0, y, z);

// Trim both edges of a strap: `half` the width of the trim and `over` how far
// it stands above the strap.
const bind = (edges, frames, half, over) => edges.forEach((edge, i) => {
  edge.frames = frames.map(f => ({ ...f, p: f.p.clone().addScaledVector(f.across, (i ? 1 : -1) * (f.half - .3 * half)).addScaledVector(f.out, -.5 * over), half, thick: f.thick + over }));
});

const spanOf = frames => lengthOf(frames.map(f => f.p));
const reachOf = line => lengthOf(line.map(([y, z]) => point(0, y, z)));
// The width of a flap of length `length`, with rounded corners at its end.
const rounded = (half, radius, length) => s => {
  const left = length * (1 - s);
  return left >= radius ? half : half - radius + Math.sqrt(Math.max(0, radius ** 2 - (radius - left) ** 2));
};

// A point inside the shoulder below its crest, `share` of the way from the neck
// to the arm. The collarbone starts at the front of the chest, so step back.
// Arms that reach ahead and a rounded back take the shoulder along to the front.
// There a strap would slide off it, so the point stays behind.
const crestOf = (body, side, share) => {
  const p = body.joint('clavicle_' + side).addScaledVector(body.front, -.055).lerp(body.joint('upperarm_' + side), share), d = p.clone().sub(body.centre);
  const wide = Math.abs(d.dot(body.left)), over = d.dot(body.front) - ahead * wide;
  return over > 0 ? p.addScaledVector(body.front, .1 * wide * Math.tanh(over / (.1 * wide)) - over) : p;
};

// A strap worn across the body, from the ring at the front end of the bag over
// the opposite shoulder and down the back to the other ring.
function sling(body, map, { side, matrix, ring: [x, y, z], strap, ...shape }) {
  const other = side > 0 ? 'r' : 'l', top = crestOf(body, other, .34);
  const ends = [-side, side].map(k => point(k * x, y, z).applyMatrix4(matrix));
  const shoulder = map.locate(top), crest = map.point(shoulder[0], shoulder[1]);
  // Half-way round, in front and behind.
  const guides = [0, columns / 2].map((angle, k) => {
    const [turn, row] = map.locate(ends[k]), far = (a, b) => Math.abs((a - b + 1.5 * columns) % columns - columns / 2);
    const share = far(turn, angle) / (far(turn, angle) + far(shoulder[0], angle));
    return map.point(angle, row + (shoulder[1] - row) * share);
  });
  // Keep clear of the arms: inside the shoulder that carries the strap, and
  // below the armpit on the side of the bag.
  const p = point(), [over, under] = [other, side > 0 ? 'l' : 'r'].map(s => body.joint('upperarm_' + s).sub(body.centre));
  const width = Math.abs(under.dot(body.left)), inner = Math.abs(over.dot(body.left)) - .06 - .5 * shape.half, fence = q => {
    const out = side * p.subVectors(q, body.centre).dot(body.left), high = p.dot(body.up);
    if (high > over.dot(body.up) - .2) q.addScaledVector(body.left, side * Math.max(0, -out - inner));
    const limit = under.dot(body.up) - .2 + 1.6 * Math.max(0, width - .03 - out);
    if (out > 0 && high > limit) q.addScaledVector(body.up, limit - high);
  };
  const path = trace(map, [ends[0], guides[0], crest, guides[1], ends[1]], { count: 96, guides: [1, 3], fence });
  // The rings stand across the sides of the bag, so the strap turns to them.
  const [sideways, outward] = [point(), point()];
  matrix.extractBasis(sideways, point(), outward);
  const hold = k => outward.clone().normalize().multiplyScalar(.75).addScaledVector(sideways.clone().normalize(), k * .65).normalize();
  strap.frames = lay(map, path, { count: 92, start: hold(-side), end: hold(side), ...shape });
  return strap.frames;
}

// Where a ring holds an end of a strap, with y into the strap.
function ringSeat(frames, end) {
  const frame = frameAt(frames, end);
  return seat(end ? { ...frame, across: frame.across.negate(), along: frame.along.negate() } : frame);
}

// ---- Crossbody bag ----------------------------------------------------------

function* crossbody({ side, color = '#5c2f1a', finish, solid, strap, charm }) {
  const [w, h, d] = [212, 150, 56];
  finish('leather', { swatch: 'leather', color });
  finish('strap', { swatch: 'leather', color });
  finish('edge', paint(color));
  finish('edge_strap', paint(color));
  finish('thread', matched(color));
  finish('metal', brass);
  // A soft fold where the flap turns over the top, and a little belly.
  const line = [[-18, .4], [-6, .2], [.5, 1.6], [3.4, 6], [4.4, 14], [4.4, d - 12], [3.2, d - 3], [-1.5, d + 2.4], [-9, d + 4.2], [-45, d + 6.2], [-98, d + 4.6]];
  // Supple leather: the flap dips a little between its corners.
  const settle = slouch('crossbody_bag', [w, h, d], 3.2), supple = p => settle(p).setZ(p.z + Math.min(1, Math.max(0, p.z / d)) * (1.1 * Math.sin(p.x * .034 + 1) * Math.sin(p.y * .04) - .9 * (p.x / w * 2) ** 4));
  const flap = sheet(line, rounded(w / 2 + 2, 36, reachOf(line)), 2.2, { steps: 44, spans: 14 });
  yield;
  const skin = facing(flap.frames), border = rim(flap.frames, 5.5, .3), hang = -76;
  const bagShapes = solid('spine_01', {
    leather: [pouch([w, h, d - 1], { top: 9, bottom: 24, edge: 3, bulge: 3, z: 1 }), flap.geometry,
      ...[-1, 1].map(k => plate(5, 24, 18, { radius: 1, chamfer: .9, x: k * (w / 2 + 1), y: -14, z: d / 2 - 9 }))],
    edge: [cord(outline(w, h, 9, 24, -.4).map(p => p.setZ(d - 1.5)), 1.7, { closed: true }),
      cord(outline(w, h, 9, 24, -.4).map(p => p.setZ(2.6)), 1.7, { closed: true }),
      cord(rim(flap.frames, -.3, .12).map(p => p.addScaledVector(skin(p), -1.1)), 1.25)],
    thread: [...beads(border, 4.2, [2.9, .8, .7], { out: skin }),
      ...beads(stretch(outline(w, h, 9, 24, 6.5), p => p.y < -84).map(p => p.setZ(d + .5)), 4.2, [2.9, .8, .7])],
    metal: [
      // A plain turn lock: a flat bar on a short post, over a bare plate.
      plate(34, 19, 2.2, { radius: 2.2, chamfer: .7, y: hang, z: d + 7.2 }),
      new CylinderGeometry(3.1, 3.4, 3.4, 20).rotateX(tau / 4).translate(0, hang, d + 10.8),
      plate(23, 7, 3, { radius: 1.6, chamfer: .8, y: hang, z: d + 12 }),
    ],
  }, supple);
  yield;
  const belt = strap('strap'), edges = [strap('edge_strap', 1), strap('edge_strap', 1)], tip = strap('strap'), rings = [-1, 1].map(() => solid('spine_01', {
    metal: [loop(21, 15, 6.5, 1.5, 0, -2.5, 1.2)],
    leather: [fold(15, 2.7, 5, 1.2), plate(15.4, 25, 5.4, { radius: 1, chamfer: .7, y: 18, z: -1.4 })],
    thread: [-5.6, 5.6].flatMap(x => beads([point(x, 8, 4.2), point(x, 29, 4.2)], 4, [2.7, .7, .6])),
  }));
  const buckle = solid('spine_03', {
    metal: [frame(16.4, 15, 3, 2.6, { radius: 1.6, chamfer: .6, z: 1.4 }), cord([point(0, -9.6, 3.2), point(0, 0, 4.9), point(0, 10, 4.3)], 1.05)],
    leather: [plate(18.6, 7, 6, { radius: .8, chamfer: .7, y: 22, z: -.3 })],
  });
  charm(bagShapes, rings, [0, -9.5, 3], [w + 8, h, d + 6]);
  return (body, map) => {
    // A knee rising past the other one nudges the pouch round the hip
    // before it can tip the bottom out over the thigh.
    const lift = side * (body.joint('calf_l').y - body.joint('calf_r').y);
    const angle = 46 + 30 * Math.max(body.beside, MathUtils.smoothstep(lift, .04, .22));
    const matrix = bagShapes.matrix = rest(body, { joint: 'spine_01', rise: .03, angle, side, box: [w, h, d + 8], ends: 34, swing: -45, roll: 1.8 * side });
    const frames = sling(body, map, { side, matrix, ring: [w / 2 + 9, -15, d / 2], strap: belt, half: .0072, thick: .0024, lift: .004, trim: [.007, .007] });
    bind(edges, frames, .0007, .0002);
    rings.forEach((ring, k) => { ring.matrix = ringSeat(frames, k); });
    const at = .24, reach = .062 / spanOf(frames);
    buckle.matrix = seat(frameAt(frames, at));
    tip.frames = layer(frames, at - .002 / spanOf(frames), at + reach, 12);
    tip.frames.at(-1).half *= .55;
  };
}

// ---- Messenger bag ----------------------------------------------------------

function* messenger({ side, color = '#4f533e', finish, solid, strap, charm }) {
  const [w, h, d] = [345, 262, 84], hide = '#4a2b1b';
  finish('canvas', { swatch: 'canvas', color });
  finish('leather', { swatch: 'leather', color: hide });
  finish('strap', { swatch: 'webbing', color: dark(color, .62) });
  finish('thread', thread('#a08a68'));
  finish('metal', brass);
  // Filled canvas swells in front, slumps towards its base and buckles softly.
  const settle = slouch('messenger_bag', [w, h, d], 6), soft = p => {
    const out = Math.min(1, Math.max(0, p.z / d)), low = Math.min(1, Math.max(0, -p.y / h)), middle = Math.cos(Math.PI * Math.max(-.5, Math.min(.5, p.x / w)));
    p.z += out * (7 * Math.sin(Math.PI * low ** 1.4) * middle + 2.2 * Math.sin(p.x * .052 + p.y * .031) * low);
    return settle(p);
  };
  const flapLine = [[-22, .3], [-2, 0], [2.6, 5], [3.8, 16], [3, d * .6], [.5, d - 5], [-5, d + 3], [-18, d + 7], [-70, d + 7.5], [-130, d + 6.5], [-190, d + 5]];
  const flap = sheet(flapLine, rounded(w / 2 + 3, 30, reachOf(flapLine)), 2, { steps: 46, spans: 22 });
  const skin = facing(flap.frames), strapLine = [[5, d * .55], [2.6, d - 4], [-3.6, d + 5], [-17, d + 9.4], [-70, d + 10], [-130, d + 9], [-186, d + 7.6], [-200, d + 6.6], [-250, d + 5]];
  const cloth = { top: 8, bottom: 26, edge: 7, bulge: 2, z: .6, tall: 14, wide: 14 };
  const leather = [cord(rim(flap.frames, -.4, .1).map(p => p.addScaledVector(skin(p), -1)), 1.9),
    boot([w, h, d - 1], 52, cloth)];
  const stitches = [...beads(hem([w, h, d - 1], 47 - h, cloth), 5, [3.4, .9, .8])], metal = [];
  for (const x of [-92, 92]) {
    const tongue = sheet(strapLine, s => (s > .965 ? 12.5 - 260 * (s - .965) : 12.5), 2.2, { steps: 40, x });
    leather.push(tongue.geometry, plate(31, 9, 6.6, { radius: 1, chamfer: .8, x, y: -221, z: d + 3.6 }));
    for (const k of [-9.6, 9.6]) stitches.push(...beads(tongue.frames.slice(2, 30).map(f => f.p.clone().addScaledVector(f.across, k).addScaledVector(f.out, 2.2)), 5, [3.3, .8, .7], { out: facing(tongue.frames) }));
    const z = d + 9.6;
    // The strap covers the middle bar, so only the prong shows.
    metal.push(loop(35, 27, 5, 1.7, x, -200, z), cord([point(x, -199, z - 1.6), point(x, -201.5, z + .9), point(x, -207, z + 2), point(x, -215.4, z + 2.1)], 1.25));
  }
  for (const k of [-1, 1]) leather.push(plate(6, 44, 46, { radius: 1.5, chamfer: 1, x: k * (w / 2 + 1.5), y: -24, z: d / 2 - 23 }));
  yield;
  const body = solid('pelvis', {
    canvas: [pouch([w, h, d - 1], cloth), flap.geometry],
    leather, thread: stitches, metal,
  }, soft);
  yield;
  const belt = strap('strap'), double = strap('strap'), rings = [-1, 1].map(() => solid('spine_01', {
    metal: [loop(51, 21, 4, 2.1, 0, -5, 1.3)],
    leather: [fold(42, 3.3, 5.5, 1.3), plate(43, 44, 6.4, { radius: 1.5, chamfer: .9, y: 27, z: -1.6 })],
    thread: [-18, 18].flatMap(x => beads([point(x, 9, 4.9), point(x, 46, 4.9)], 5, [3.4, .9, .8])),
  }));
  yield;
  const slider = solid('spine_03', {
    metal: [frame(42, 22, 4.2, 2.6, { radius: 1.5, chamfer: .7, z: 4.6 }), plate(44, 4.4, 2.2, { radius: 1, chamfer: .6, z: 5.2 })],
  });
  yield;
  charm(body, rings, [0, -14, 4], [w + 10, h, d + 10]);
  return (wearer, map) => {
    const matrix = body.matrix = rest(wearer, { joint: 'spine_01', rise: .012, angle: 128, side, box: [w, h, d + 10], ends: 60, swing: 50, roll: -1.5 * side });
    const frames = sling(wearer, map, { side, matrix, ring: [w / 2 + 12, -14, d / 2], strap: belt, half: .0205, thick: .0026, trim: [.012, .012] });
    rings.forEach((ring, k) => { ring.matrix = ringSeat(frames, k); });
    slider.matrix = seat(frameAt(frames, .3));
    double.frames = layer(frames, .015, .3, 26);
  };
}

// ---- Document bag -----------------------------------------------------------

// Stiff box calf with painted edges. The strap clips off, and the handle folds
// round two rings on top of the flap.
function* documents({ side, color = '#0e0e10', finish, solid, strap }) {
  const [w, h, d] = [350, 256, 58], top = 6.3;
  finish('leather', { swatch: 'calf', color });
  finish('strap', { swatch: 'calf', color });
  finish('edge', paint(color));
  finish('edge_strap', paint(color));
  finish('thread', matched(color));
  finish('metal', { ...nickel, swatch: 'brushed' });
  const line = [[-20, .4], [-5, .2], [1.5, 2], [3.4, 6], [4, 13], [4, d - 11], [2.8, d - 3], [-2, d + 2], [-9, d + 3.4], [-60, d + 3.8], [-120, d + 3.4]];
  const flap = sheet(line, rounded(w / 2 + 1.5, 16, reachOf(line)), 2.4, { steps: 42, spans: 12 });
  // The tongue is sewn to the flap and slides under a bar on the front.
  const pull = [[-64, d + 6], [-68, d + 6.2], [-119, d + 5.8], [-130, d + 4], [-140, d + 2.4], [-164, d + 2]];
  yield;
  const tongue = sheet(pull, rounded(18, 9, reachOf(pull)), 2.2, { steps: 26, spans: 4 });
  const [over, above] = [flap, tongue].map(({ frames }) => facing(frames)), shell = { top: 6, bottom: 14, edge: 2.2 };
  // All the way round the tongue. Its upper end is cut straight.
  const ring = inset => {
    const line = rim(tongue.frames, inset), along = tongue.frames[1].p.clone().sub(tongue.frames[0].p).normalize(), start = line[0].clone().addScaledVector(along, inset);
    const kept = line.filter(p => p.clone().sub(start).dot(along) > .5), ends = [line[0], line.at(-1)].map(p => p.clone().addScaledVector(along, inset));
    return [ends[0], ...kept, ends[1], ...[.25, .5, .75].map(t => ends[1].clone().lerp(ends[0], t))];
  };
  const panel = cut => outline(w, h, shell.top, shell.bottom, cut);
  // The handle: two layers over a padded core, flat where it wraps the rings.
  const span = 62, middle = d / 2, stops = Array.from({ length: 31 }, (_, i) => Math.PI * i / 30);
  const arch = stops.map(a => point(-span * Math.cos(a), top + 12 + 32 * Math.sin(a) ** .62, middle));
  const grip = track(arch, p => point(p.x * .5, p.y - top + 8, 0), 9, 3.4).map((f, i) => {
    const s = Math.min(1, Math.min(i, 30 - i) / 8), full = s * s * (3 - 2 * s), thick = 3.4 + 5.6 * full;
    return { ...f, half: 9 - 1.4 * full, thick, p: f.p.addScaledVector(f.out, -thick / 2) };
  });
  const seam = grip.map(f => ({ ...f, p: f.p.clone().addScaledVector(f.out, f.thick / 2 - .8), half: f.half + .45, thick: 1.6 }));
  const flat = (x, shapes) => shapes.map(shape => shape.rotateX(-tau / 4).translate(x, top, middle));
  const leather = [pouch([w, h, d - 1], { ...shell, bulge: 1.2, z: 1, tall: 6, wide: 8 }), flap.geometry, tongue.geometry, ribbon(grip, 3)];
  const edge = [...[d - 1.2, 2.2].map(z => cord(panel(-.3).map(p => p.setZ(z)), 1.5, { closed: true })),
    cord(rim(flap.frames, -.2, .1).map(p => p.addScaledVector(over(p), -1.2)), 1.2),
    cord(ring(-.1).map(p => p.addScaledVector(above(p), -1.1)), 1.05, { closed: true }), ribbon(seam, 1)];
  const stitches = [...beads(rim(flap.frames, 4.5, .34), 3.9, [2.8, .65, .5], { out: over }),
    ...beads(ring(3.4), 3.9, [2.8, .65, .5], { out: above, closed: true }),
    ...beads(stretch(panel(5.5), p => p.y < -128).map(p => p.setZ(d + .25)), 3.9, [2.8, .65, .5]),
    ...[-1, 1].flatMap(k => beads(grip.slice(3, -3).map(f => f.p.clone().addScaledVector(f.across, k * (f.half - 2.4)).addScaledVector(f.out, f.thick)), 3.9, [2.8, .65, .5], { out: facing(grip) }))];
  // A slim bar on two posts holds the tongue.
  const metal = [plate(50, 8.5, 2.6, { radius: 1.6, chamfer: .7, y: -143, z: d + 5.6 }),
    ...[-21.8, 21.8].map(x => plate(5, 8.5, 5.4, { radius: 1.2, chamfer: .5, x, y: -143, z: d + .6 }))];
  for (const k of [-1, 1]) {
    // Handle mounts: a ring in a folded tab, sewn and riveted to the flap.
    leather.push(...flat(k * span, [plate(38, 18, 2.2, { radius: 2.4, chamfer: .5 })]),
      ...[[2.9, 1.2], [2.7, 12.2]].map(([radius, y]) => fold(17.4, radius, 0, 0).rotateY(tau / 4).translate(k * span, top + y, middle)));
    stitches.push(...flat(k * span, [-1, 1].flatMap(j => beads([point(j * 5, 6.6, 2.4), point(j * 16.8, 6.6, 2.4), point(j * 16.8, -6.6, 2.4), point(j * 5, -6.6, 2.4)], 3.6, [2.6, .65, .5]))));
    metal.push(loop(20.5, 11, 2.6, 1.4).rotateY(tau / 4).translate(k * span, top + 6.7, middle),
      ...flat(k * span, [-11.4, 11.4].map(x => plate(5, 5, 1, { radius: 2.49, chamfer: .4, x, z: 2.1 }))),
      // Side rings, held by riveted tabs, and feet under the base.
      loop(19, 12, 5, 1.5).rotateY(tau / 4).translate(k * (w / 2 + 3.4), -6, middle),
      plate(5.4, 5.4, 1, { radius: 2.69, chamfer: .4 }).rotateY(k * tau / 4).translate(k * (w / 2 + 3.4), -30, middle),
      ...[13, d - 13].map(z => new CylinderGeometry(5, 4.2, 3, 18).translate(k * (w / 2 - 34), -h - 1.4, z)));
    leather.push(plate(4, 28, 22, { radius: 1, chamfer: .8, x: k * (w / 2 + 1.4), y: -25, z: middle - 11 }),
      fold(19 - 3.4, 2.7, 0, 0).rotateY(tau / 4).translate(k * (w / 2 + 3.4), -12, middle));
  }
  yield;
  const body = solid('pelvis', { leather, edge, thread: stitches, metal }, slouch('document_bag', [w, h, d], 1.4));
  yield;
  const belt = strap('strap'), double = strap('strap'), edges = Array.from({ length: 2 }, () => strap('edge_strap', 1));
  // Swivel clips on the folded ends of the strap.
  yield;
  const clips = [-1, 1].map(() => solid('spine_01', {
    metal: [loop(28, 9, 2.4, 1.4, 0, 2, 1.3), new CylinderGeometry(2.9, 2.9, 6, 16).translate(0, -5.4, 1.3),
      loop(9.5, 17, 4.6, 1.5, 0, -16.6, 1.3), plate(3, 8, 3, { radius: 1, chamfer: .5, x: 5, y: -14, z: -.2 })],
    leather: [fold(23, 2.8, 6.5, 1.3), plate(24, 28, 5.8, { radius: 1, chamfer: .6, y: 21, z: -1.5 })],
    thread: [-9, 9].flatMap(x => beads([point(x, 10, 4.5), point(x, 33, 4.5)], 3.9, [2.8, .65, .5])),
  }));
  yield;
  const slider = solid('spine_03', {
    metal: [frame(25, 16, 3.2, 2.4, { radius: 1.5, chamfer: .6, z: 4.4 }), plate(27, 3.6, 2, { radius: 1, chamfer: .5, z: 5 })],
  });
  yield;
  return (wearer, map) => {
    const matrix = body.matrix = rest(wearer, { joint: 'spine_01', rise: -.012, angle: 128, side, box: [w, h, d + 10], ends: 54, swing: 50, roll: -.9 * side });
    const frames = sling(wearer, map, { side, matrix, ring: [w / 2 + 4, 0, d / 2], strap: belt, half: .0115, thick: .0026, trim: [.026, .026] });
    bind(edges, frames, .0007, .0002);
    clips.forEach((clip, k) => { clip.matrix = ringSeat(frames, k); });
    slider.matrix = seat(frameAt(frames, .3));
    double.frames = layer(frames, .02, .3, 26);
  };
}

// ---- Backpack ---------------------------------------------------------------

// A zip along a line: woven tape, a row of teeth, and a slider at the share
// `open` of its length with a leather pull that hangs down.
function zip(line, out, open, { half = 8.5, pull = 32 } = {}) {
  const frames = track(resample(line, Math.round(lengthOf(line) / 9)), out, half, .9), at = frameAt(frames, open);
  const seated = y => {
    const z = at.out, down = y.clone().addScaledVector(z, -y.dot(z)).normalize();
    return new Matrix4().makeBasis(down.clone().cross(z), down, z).setPosition(at.p);
  };
  const place = (matrix, shapes) => shapes.map(shape => shape.applyMatrix4(matrix)), slide = seated(at.along), hang = seated(point(0, -1, 0));
  return {
    tape: [ribbon(frames, 1)],
    teeth: beads(frames.map(f => f.p.clone().addScaledVector(f.out, .8)), 2.8, [1.7, 3.4, 1.5], { out: facing(frames), zigzag: .7 }),
    metal: [...place(slide, [plate(9.5, 14, 4.2, { radius: 3, chamfer: .9, z: .7 }), plate(3.6, 9, 2.2, { radius: 1, chamfer: .5, z: 4.8 })]),
      ...place(hang, [loop(6.5, 13, 3, .75, 0, 6, 6)])],
    leather: place(hang, [plate(9, pull, 2, { radius: 2.4, chamfer: .5, y: 10 + pull / 2, z: 5 })]),
    thread: place(hang, [-3, 3].flatMap(x => beads([point(x, 15, 7), point(x, 7 + pull, 7)], 3.4, [2.3, .6, .5]))),
  };
}

function* backpack({ color = '#2c2d30', finish, solid, strap }) {
  const [w, h, d] = [282, 420, 138], hide = '#4a2b1b', back = 14;
  const shell = [w, h, d - back], cloth = { top: 98, bottom: 42, edge: 8, bulge: 4, z: back, tall: 24, wide: 12 };
  finish('canvas', { swatch: 'canvas', color });
  finish('trim', { swatch: 'canvas', color: dark(color, .42) });
  finish('pad_strap', { swatch: 'canvas', color });
  finish('edge_strap', { swatch: 'canvas', color: dark(color, .42) });
  finish('strap', { swatch: 'webbing', color: dark(color, .5) });
  finish('leather', { swatch: 'leather', color: hide });
  finish('thread', thread('#9a8468'));
  finish('teeth', { ...nickel, color: '#6e7072', roughness: .36 });
  finish('metal', nickel);
  // Packed contents: deepest low down, with slack cloth that folds above the pocket.
  const settle = slouch('backpack', [w, h, d], 5), crumple = (x, width) => Math.exp(-((x / width) ** 2)) - .55 * Math.exp(-((x / width + 1.6) ** 2));
  const soft = p => {
    const low = Math.min(1, Math.max(0, -p.y / h)), deep = Math.min(d, Math.max(back, p.z)) - back, out = deep / (d - back);
    const middle = Math.cos(Math.PI * Math.max(-.5, Math.min(.5, p.x / w)));
    p.z += out * (middle * 9 * Math.sin(Math.PI * low ** .8) + 1.4 * Math.sin(p.x * .05 - p.y * .032) * Math.sin(Math.PI * low)
      + middle * (2.6 * crumple(p.y + 186 + .22 * p.x, 11) - 2.2 * crumple(p.y + 92 - .34 * p.x, 13) + 1.8 * crumple(p.y + 58 + .12 * p.x, 9))) - deep * .34 * (1 - low) ** 1.6;
    p.x *= 1 + .018 * Math.sin(Math.PI * low) * Math.sin(deep * .045);
    return settle(p);
  };
  // Away from the middle of the arched top.
  const radial = p => point(Math.sign(p.x) * Math.max(0, Math.abs(p.x) - w / 2 + 98), Math.max(0, p.y + 98), 0).normalize();
  const main = zip(stretch(outline(w, h, 98, 42, -.3, 14), p => p.y > -262).map(p => p.setZ(back + 74)), radial, .13);
  const [pw, ph, pd, top] = [w - 66, 184, 34, -214], face = (cut, z) => outline(pw, ph, 28, 34, cut, 8).map(p => p.set(p.x, p.y + top, d + z));
  const pocket = zip(Array.from({ length: 15 }, (_, i) => point((i / 7 - 1) * (pw / 2 - 17), top - 30 - 7 * (i / 7 - 1) ** 2, d + pd + 1.2)), point(0, .05, 1), .2, { half: 7.5, pull: 26 });
  // The haul loop, with a leather grip around its middle.
  const arch = (from, to, n) => Array.from({ length: n }, (_, i) => Math.PI * (from + (to - from) * i / (n - 1)))
    .map(a => point(-44 * Math.cos(a), -12 + 46 * Math.sin(a) ** .7, back + 13)), away = p => point(p.x * .6, p.y + 16, 0);
  yield;
  const pack = solid(null, {
    canvas: [pouch(shell, cloth),
      pouch([pw, ph, pd + 3], { top: 28, bottom: 34, edge: 6, bulge: 3, tall: 8 }).translate(0, top, d - 3)],
    trim: [...main.tape, ...pocket.tape, cord(face(1.6, pd - 1.4), 1.9, { closed: true, sides: 6 }), cord(face(-1, 3), 1.6, { closed: true, sides: 5 }),
      ...[-1, 1].map(k => pouch([104, h - 70, back], { top: 30, bottom: 30, edge: 5, bulge: 0, tall: 12, wide: 1 }).translate(k * 62, -32, 0)),
      ...[-11.5, 11.5].map(k => cord(stretch(outline(w, h, 98, 42, -.4, 14), p => p.y > -h + 66).map(p => p.setZ(back + 74 + k)), 1.5, { sides: 5 }))],
    strap: [ribbon(track(arch(0, 1, 19), away, 11, 2.6), 1)],
    leather: [...main.leather, ...pocket.leather, ribbon(track(arch(.24, .76, 13), away, 13, 6)),
      boot(shell, 68, cloth),
      pouch([58, 36, 2.6], { top: 5, bottom: 5, edge: .7, bulge: 0, z: d + 2.8, tall: 3, wide: 5 }).translate(0, -110, 0)],
    thread: [...main.thread, ...pocket.thread,
      ...beads(outline(50, 28, 2).map(p => p.set(p.x, p.y - 114, d + 5.6)), 3.8, [2.6, .7, .6], { closed: true }),
      ...beads(stretch(face(8, pd + .5), p => p.y < top - 48), 4.6, [3.2, .8, .7]),
      ...beads(hem(shell, 63 - h, cloth), 4.6, [3.2, .8, .7])],
    teeth: [...main.teeth, ...pocket.teeth],
    metal: [...main.metal, ...pocket.metal],
  }, soft);
  const harness = [1, -1].map(k => ({
    k, pad: strap('pad_strap', 2, 'spine_01'), ...Object.fromEntries(['run', 'tail', 'loose', 'hemmed'].map(name => [name, strap('strap', 1, 'spine_01')])),
    edges: [1, 1].map(() => strap('edge_strap', 1, 'spine_01')),
    buckle: solid(null, { metal: [frame(25, 15, 4, 3, { radius: 1.4, chamfer: .7, z: 1.6 }), plate(27, 4, 2.6, { radius: 1, chamfer: .6, z: 3.4 })] }),
  }));
  yield;
  return (body, map) => {
    const matrix = pack.matrix = rest(body, { joint: 'neck_01', rise: -.03, angle: 180, box: [w - 60, h, d + 30], tuck: 15, worn: true, below: -.01 });
    for (const { k, pad, run, tail, loose, hemmed, edges, buckle } of harness) {
      const name = k > 0 ? 'l' : 'r', arm = body.joint('upperarm_' + name), onto = p => { const [u, v] = map.locate(p); return map.point(u, v); };
      const lean = (side, up, ahead) => onto(arm.clone().addScaledVector(body.left, k * side).addScaledVector(body.up, up).addScaledVector(body.front, ahead));
      // Over the shoulder, in front of the armpit and back under the arm. Across
      // the panel, x runs to the wearer's right.
      const path = trace(map, [point(-k * 52, -14, 4).applyMatrix4(matrix), onto(crestOf(body, name, body.raised[name] ? .3 : .44)),
        lean(-.078, -.11, .09), lean(-.02, -.235, .02), point(-k * (w / 2 - 18), -h + 64, back + 4).applyMatrix4(matrix)], { count: 100, pull: 24, guides: [3] });
      const length = lengthOf(path), end = s => Math.max(0, (s - .62) / .38) ** 1.5;
      // A raised shoulder squeezes the padding against the neck.
      pad.frames = lay(map, path, { count: 36, lift: .0036, half: body.raised[name] ? .021 : .027, thick: .0105, trim: [0, length * .53], taper: s => 1 - .5 * end(s), thin: s => 1 - .6 * end(s) });
      run.frames = layer(pad.frames, 0, 1, 36, { half: .0115, thick: .002 });
      bind(edges, pad.frames, .0026, .0009);
      tail.frames = lay(map, path, { count: 42, half: .0115, thick: .002, trim: [length * .472, 0] });
      const last = frameAt(pad.frames, 1);
      buckle.matrix = seat({ ...last, p: last.p.clone().addScaledVector(last.along, .008).addScaledVector(last.out, .0015) });
      loose.frames = dangle(map, { ...last, p: last.p.clone().addScaledVector(last.along, .006).addScaledVector(last.out, .0062) }, k > 0 ? .085 : .1, { half: .0115, thick: .0019 });
      // The loose end is folded back on itself and sewn.
      hemmed.frames = layer(loose.frames, .82, 1, 4);
    }
  };
}

export const parts = {
  crossbody_bag: bag('crossbody_bag', ['chest'], crossbody),
  messenger_bag: bag('messenger_bag', ['chest'], messenger),
  document_bag: bag('document_bag', ['chest'], documents),
  backpack: bag('backpack', ['chest'], backpack),
};
const cropped = { id: 'short', color: '#2a1d18' }, entry = (id, label, family, ...shots) => ({ id, label, group: 'bags', family, shot: shots[0], shots });
export const catalog = [
  entry('crossbody_bag', 'Leather crossbody bag', 'female',
    { at: 'chest', offset: [0, -.17, 0], az: 24, el: 4, height: .74, outfit: 'long' },
    { at: 'chest', offset: [0, -.16, 0], az: 205, el: 6, height: .74, outfit: 'long' },
    { at: 'waist', offset: [.08, -.02, .15], az: 34, el: 8, height: .3, outfit: 'long' },
    { at: 'waist', offset: [.08, -.02, .15], az: 34, el: 8, height: .36, outfit: 'jacket', options: { color: '#0e0e10' } }),
  entry('messenger_bag', 'Canvas messenger bag', 'male',
    { at: 'chest', offset: [0, -.26, 0], az: 142, el: 6, height: .84, outfit: 'long', hair: cropped },
    { at: 'chest', offset: [0, -.16, 0], az: 24, el: 4, height: .8, outfit: 'long', hair: cropped }),
  entry('document_bag', 'Structured document bag', 'male',
    { at: 'chest', offset: [0, -.26, 0], az: 142, el: 6, height: .84, outfit: 'jacket', hair: cropped },
    { at: 'pelvis', offset: [.05, .02, -.1], az: 132, el: 12, height: .42, outfit: 'jacket', hair: cropped },
    { at: 'chest', offset: [0, -.28, 0], az: 92, el: 5, height: .84, outfit: 'long', hair: cropped, options: { color: '#3a1f14' } }),
  entry('backpack', 'Canvas day pack', 'male',
    { at: 'chest', offset: [0, -.12, 0], az: 148, el: 8, height: .78, outfit: 'jacket', hair: cropped },
    { at: 'chest', offset: [0, -.1, 0], az: 28, el: 4, height: .72, outfit: 'jacket', hair: cropped },
    { at: 'chest', offset: [0, -.16, -.2], az: 160, el: 10, height: .42, outfit: 'jacket', hair: cropped }),
];

// The arm sling hangs from the same kind of strap.
export { columns, contour, cord, crestOf, frameAt, layer, lay, outline, ribbon, seat, surface, trace, wearer };
