// CC0 procedural footwear patterns fitted to the adult skin.
import { MathUtils, Matrix4, Mesh, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { legSkin, readFoot } from '../feet/anatomy.mjs';
import { baseGeometry, copyShape, mountGeometry, releaseShared, shapeChanged, shareGeometry } from '../shared/own-geometry.mjs';
import { runs, upload } from '../shared/upload.mjs';
import { bends, skinBend } from './open-bend.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
export const skinMesh = list => list.find(mesh => mesh.material.name === contract.asset.materials.skin);
export const unit = x => clamp(x, 0, 1);

function envelope(points) {
  const sorted = points.sort((a, b) => a.x - b.x || a.y - b.y);
  const half = order => {
    const out = [];
    for (const p of order) {
      while (out.length > 1) {
        const a = out[out.length - 2], b = out[out.length - 1];
        if ((b.x - a.x) * (p.y - a.y) > (b.y - a.y) * (p.x - a.x)) break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  };
  return half(sorted).concat(half(sorted.reverse()));
}

// Intersect a ray with a convex cross section. Offset its edges before
// intersecting, so the trim has clearance even across a sharp ankle bone.
function outside(hull, x, y, dx, dy, pad) {
  let radius = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const nx = b.y - a.y, ny = a.x - b.x, along = nx * dx + ny * dy;
    if (along > 1e-10) radius = Math.min(radius, (nx * (a.x - x) + ny * (a.y - y) + pad * Math.hypot(nx, ny)) / along);
  }
  return Number.isFinite(radius) ? Math.max(0, radius) : pad;
}

const p = new Vector3(), q = new Vector3(), X = new Vector3(1, 0, 0);
function bindPoint(mesh, i, into) {
  return Mesh.prototype.getVertexPosition.call(mesh, i, into).applyMatrix4(mesh.bindMatrix);
}

function outlineOf(points, length) {
  const rim = [[], []];
  for (let i = 0; i <= 36; i++) {
    const z = i * length / 36, window = .003 + length / 50;
    const near = points.filter(p => p.y < .056 && Math.abs(p.z - z) < window);
    const lo = Math.min(...near.map(p => p.x)), hi = Math.max(...near.map(p => p.x));
    if (near.length) {
      rim[0].push({ x: lo, z });
      rim[1].push({ x: hi, z });
    }
  }
  return rim[0].concat(rim[1].reverse());
}

const boneBind = (skeleton, bone) => new Vector3().setFromMatrixPosition(
  new Matrix4().copy(skeleton.boneInverses[skeleton.bones.indexOf(bone)]).invert(),
);

export function measureLast(figure, side, scale) {
  const mesh = skinMesh(figure.lod[0]), s = side === 'left' ? 1 : -1;
  if (!mesh?.geometry.index) throw new RangeError('Footwear requires a fitted adult foot');
  const ankle = boneBind(figure.skeleton, figure.bones['foot_' + side[0]]).multiplyScalar(scale);
  const ball = boneBind(figure.skeleton, figure.bones['ball_' + side[0]]).multiplyScalar(scale);
  const count = mesh.geometry.attributes.position.count, ids = [], points = [];
  const used = new Uint8Array(count);
  for (const i of mesh.geometry.index.array) used[i] = 1;
  for (let i = 0; i < count; i++) {
    if (!used[i]) continue;
    bindPoint(mesh, i, p).multiplyScalar(scale);
    if (p.x * s <= 0 || p.y > ankle.y + .16 || Math.abs(p.x - ankle.x) > .15) continue;
    ids.push(i);
    points.push(p.clone());
  }
  const low = points.filter(q => q.y < ankle.y - .017);
  if (!low.length) throw new RangeError('Footwear requires a fitted adult foot');
  const heel = Math.min(...low.map(q => q.z)), end = Math.max(...low.map(q => q.z));
  const floor = Math.min(...low.map(q => q.y)), length = end - heel;
  if (length < .1 * scale) throw new RangeError('Footwear requires a fitted adult foot');
  const rear = low.filter(q => q.z < heel + .16 * length), middle = (Math.min(...rear.map(q => q.x)) + Math.max(...rear.map(q => q.x))) / 2;
  const origin = new Vector3(middle, floor, heel);
  points.forEach(q => q.sub(origin));
  ankle.sub(origin);
  ball.sub(origin);
  const toePost = { x: ball.x - .024 * s * scale, z: length * .82 };
  // Get the first web between the toes, including changes in toe order.
  const places = new Float32Array(count * 3);
  places.fill(Infinity);
  for (let i = 0; i < ids.length; i++) points[i].toArray(places, 3 * ids[i]);
  // legSkin expects a finite positive signed x over the entire selected leg.
  for (let i = 0; i < ids.length; i++) places[3 * ids[i]] += middle;
  try {
    const web = readFoot(legSkin(places, mesh.geometry.index, s, 0)).webs[0];
    toePost.x = s * .001 * web[0] - middle;
    toePost.z = .001 * web[2] + .003 * scale;
  } catch {
    // At coarse detail the webs may already touch on the fitted skin.
  }
  let webIndex = 0, nearest = Infinity;
  for (const [i, p] of points.entries()) {
    const d = Math.hypot(p.x - toePost.x, p.y - .014 * scale, p.z - toePost.z);
    if (d < nearest) {
      nearest = d;
      webIndex = i;
    }
  }
  const outline = outlineOf(points, length);
  const toeTip = points.reduce((a, b) => a.z > b.z ? a : b).clone();
  const heelContact = Math.min(...low.filter(q => q.z < .25 * length && q.y < .004 * scale).map(q => q.z));
  const ordinal = new Map(ids.map((id, i) => [id, i])), triangles = [];
  const index = mesh.geometry.index.array;
  for (let i = 0; i < index.length; i += 3) {
    const a = ordinal.get(index[i]), b = ordinal.get(index[i + 1]), c = ordinal.get(index[i + 2]);
    if (a != null && b != null && c != null) triangles.push([a, b, c]);
  }
  const knit = figure.lod[0].find(m => m.material.name?.startsWith('Garment_legwear_'));
  const cover = knit && footCover(knit, s, scale, origin.y + ankle.y, origin.z + ball.z);
  // Skin and knit that toes can carry along when they bend.
  const fore = points.map(({ z }) => z > ball.z - .045 * scale);
  return { mesh, cover, fore, side, scale, ids, points, outline, length, origin, ankle, ball: ball.z, joint: ball, heelX: 0,
    heelContact: Number.isFinite(heelContact) ? heelContact : .09 * length, toePost, toeTip, webIndex, triangles };
}

// Clothing supports the upper. Keep it separate from the bare last, whose
// pads stand on the sole and whose toe web locates the flip-flop post.
function footCover(mesh, sign, scale, height, ball) {
  const { attributes: { position }, index } = mesh.geometry;
  const ids = [], triangles = [], order = new Int32Array(position.count).fill(-1);
  let foot = false;
  for (let i = 0; i < position.count; i++) {
    if (sign * position.getX(i) <= 0 || position.getY(i) * scale > height + .14) continue;
    if (position.getY(i) * scale < height - .02) foot = true;
    order[i] = ids.push(i) - 1;
  }
  if (!foot) return;
  for (let i = 0; i < index.count; i += 3) {
    const a = order[index.getX(i)], b = order[index.getX(i + 1)], c = order[index.getX(i + 2)];
    if (a >= 0 && b >= 0 && c >= 0) triangles.push([a, b, c]);
  }
  return { mesh, ids, triangles, fore: ids.map(i => position.getZ(i) * scale > ball - .045 * scale) };
}

// Intersect the live skin triangles with the strip's cutting plane.
// Merely taking the tallest nearby vertex leaves visible gaps at toes
// and heels, where the outline changes quickly across a narrow strap.
function cutsOf(points, faces, axis, step) {
  const bins = new Map();
  for (const [i, j, k] of faces) {
    const a = points[i], b = points[j], c = points[k];
    const min = Math.floor(Math.min(a[axis], b[axis], c[axis]) / step);
    const max = Math.floor(Math.max(a[axis], b[axis], c[axis]) / step);
    for (let n = min; n <= max; n++) {
      if (!bins.has(n)) bins.set(n, []);
      bins.get(n).push([a, b, c]);
    }
  }
  return value => {
    const vertices = [];
    for (const face of bins.get(Math.floor(value / step)) ?? []) {
      let a = face[2], x = a[axis] - value;
      for (const b of face) {
        const y = b[axis] - value;
        if ((x >= 0) !== (y >= 0)) vertices.push(a.clone().lerp(b, x / (x - y)));
        a = b;
        x = y;
      }
    }
    return vertices;
  };
}

// Bounds across each width of a strap. Build the rear and transverse cuts
// from the entire swept skin band, including the space between skin samples.
export function contours(points, last, seat, ankleTop, cover) {
  const step = .004 * last.scale, across = new Map(), behind = new Map(), sections = new Map(), backs = new Map(), ankles = new Map();
  let acrossSurface, behindSurface, acrossKnit, behindKnit;
  function add(map, value, point) {
    const k = Math.round(value / step);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(point);
  }
  for (const p of cover ? points.concat(cover) : points) {
    add(across, p.z, p);
    add(behind, p.y, p);
  }
  function band(by, at, width) {
    const list = [];
    for (let i = Math.round((at - width) / step) - 1; i <= Math.round((at + width) / step) + 1; i++) {
      for (const p of by.get(i) ?? []) list.push(p);
    }
    return list;
  }
  const skinAt = y => (behindSurface ??= cutsOf(points, last.triangles, 'y', step))(y);
  function horizontal(y, width) {
    if (width) return band(behind, y, width);
    const slice = skinAt(y);
    if (cover) slice.push(...(behindKnit ??= cutsOf(cover, last.cover.triangles, 'y', step))(y));
    return slice;
  }
  const acrossAt = z => (acrossSurface ??= cutsOf(points, last.triangles, 'z', step))(z);
  function section(z, width = .005, headroom = 0) {
    const key = Math.round(z * 2000) + '/' + Math.round(width * 2000) + '/' + Math.round(headroom * 2000);
    if (sections.has(key)) return sections.get(key);
    const samples = width ? band(across, z, width) : acrossAt(z);
    if (cover && !width) samples.push(...(acrossKnit ??= cutsOf(cover, last.cover.triangles, 'z', step))(z));
    const list = samples.filter(p => p.y < ankleTop + headroom), floor = seat(z);
    const fallback = last.outline.reduce((a, b) => Math.abs(a.z - z) < Math.abs(b.z - z) ? a : b);
    const minX = list.length ? Math.min(...list.map(p => p.x)) : fallback.x - .002;
    const maxX = list.length ? Math.max(...list.map(p => p.x)) : fallback.x + .002;
    const maxY = Math.max(floor + .002, ...list.map(p => p.y));
    const x = (minX + maxX) / 2;
    const hull = envelope([{ x: minX, y: floor }, { x: maxX, y: floor }, { x, y: maxY - .001 },
      ...list.map(({ x, y }) => ({ x, y: Math.max(floor, y) }))]);
    const contour = u => {
      const dx = -Math.cos(Math.PI * u), dy = Math.sin(Math.PI * u);
      const r = outside(hull, x, floor, dx, dy, .0022);
      return new Vector3(x + r * dx, floor + r * dy, z);
    };
    const radial = (at, dx, dy, pad = .0034) => outside(hull, at, floor, dx, dy, pad);
    const value = { minX, maxX, maxY, contour, radial };
    sections.set(key, value);
    return value;
  }
  function rear(y, width = .005) {
    const key = Math.round(y * 2000) + '/' + Math.round(width * 2000);
    if (backs.has(key)) return backs.get(key);
    const list = horizontal(y, width).filter(p => p.z < last.ball * .80);
    const near = list.length ? list : last.outline.filter(p => p.z < last.length * .23);
    const minX = Math.min(...near.map(p => p.x)), maxX = Math.max(...near.map(p => p.x)), z = Math.max(...near.map(p => p.z));
    const x = (minX + maxX) / 2;
    const hull = envelope([{ x: minX, y: z }, { x: maxX, y: z }, ...near.map(({ x, z }) => ({ x, y: z }))]);
    const contour = u => {
      const dx = -Math.cos(Math.PI * u), dz = -Math.sin(Math.PI * u);
      const r = outside(hull, x, z, dx, dz, .0032);
      return new Vector3(x + r * dx, y, z + r * dz);
    };
    const value = { contour, minX, maxX, x, z, radius: (dx, dz, pad) => outside(hull, x, z, dx, dz, pad) };
    backs.set(key, value);
    return value;
  }
  function ankle(y, width = .005) {
    const key = Math.round(y * 2000) + '/' + Math.round(width * 2000);
    if (ankles.has(key)) return ankles.get(key);
    const list = horizontal(y, width), near = list.length ? list : last.outline.filter(p => p.z < last.length * .4);
    const x = (Math.min(...near.map(p => p.x)) + Math.max(...near.map(p => p.x))) / 2;
    const z = (Math.min(...near.map(p => p.z)) + Math.max(...near.map(p => p.z))) / 2;
    const hull = envelope(near.map(({ x, z }) => ({ x, y: z })));
    const value = { x, z, radius: (dx, dz, pad) => outside(hull, x, z, dx, dz, pad), contour(u) {
      const dx = -Math.cos(2 * Math.PI * u), dz = -Math.sin(2 * Math.PI * u);
      const r = outside(hull, x, z, dx, dz, .0032);
      return new Vector3(x + r * dx, y, z + r * dz);
    } };
    ankles.set(key, value);
    return value;
  }
  // The web is concave, so use the actual toe walls instead of a hull.
  // The fork sits in the dip between the first two toes. Measure the
  // roof under that narrow patch, including slopes between mesh vertices.
  function webHeight(x, z) {
    let high = -Infinity;
    for (const cut of [z - .0025, z, z + .0025]) {
      const strip = acrossAt(cut);
      if (cover) strip.push(...(acrossKnit ??= cutsOf(cover, last.cover.triangles, 'z', step))(cut));
      for (let i = 0; i < strip.length; i += 2) {
        const a = strip[i], b = strip[i + 1], lo = a.x < b.x ? a : b, hi = lo === a ? b : a;
        if (hi.x < x - .004 || lo.x > x + .004) continue;
        const edge = hi.y > lo.y ? x + .004 : x - .004;
        const t = hi.x === lo.x ? +(hi.y > lo.y) : unit((edge - lo.x) / (hi.x - lo.x));
        high = Math.max(high, lerp(lo.y, hi.y, t));
      }
    }
    return high;
  }
  const normalSteps = [0, .0015, -.0015, .003, -.003, .005, -.005, .008];
  function toeWalls(x, station, floor, ceiling, reach, pad) {
    const spans = [];
    for (const cut of [station - pad, station, station + pad]) {
      const crosses = acrossAt(cut);
      for (let i = 0; i < crosses.length; i += 2) {
        const a = crosses[i], b = crosses[i + 1];
        const lo = a.y < b.y ? a : b, hi = lo === a ? b : a;
        if (hi.y < floor || lo.y > ceiling || Math.min(a.x, b.x) > x + reach + .0025 ||
            Math.max(a.x, b.x) < x - reach - .0025) continue;
        const span = Math.max(.000001, hi.y - lo.y);
        const start = lerp(lo.x, hi.x, unit((floor - lo.y) / span));
        const end = lerp(lo.x, hi.x, unit((ceiling - lo.y) / span));
        spans.push([Math.min(start, end) - pad, Math.max(start, end) + pad]);
      }
    }
    return spans.sort((a, b) => a[0] - b[0]);
  }
  function toeSlot(x, z, floor, ceiling) {
    let best, nearest = Infinity;
    const reach = .0055;
    for (const advance of normalSteps) {
      const station = z + advance, spans = toeWalls(x, station, floor, ceiling, reach, .0007);
      let low = Infinity, high = -Infinity, next = x;
      for (const [left, right] of spans) {
        if (left > high) {
          if (low <= x && x <= high) break;
          low = left;
        }
        high = Math.max(right, high);
      }
      if (x >= low && x <= high) next = Math.abs(x - low) < Math.abs(x - high) ? low : high;
      const score = Math.hypot((next - x) * 1.25, advance);
      if (Math.abs(next - x) > reach || score >= nearest) continue;
      best = { x: next, z: station };
      nearest = score;
      if (score === 0) break;
    }
    return best ?? { x, z };
  }
  // Fit a flat post in the gaps between actual cross-section walls. Its
  // endpoint belongs to the strap junction, so only the shaft can bow forward.
  function toePath(x, z, base, fork, rings, radius) {
    const slices = new Map(), widths = new Map(), reach = .009;
    const cuts = [-1, -.87, -.5, 0, .5, .87, 1]
      .map(t => [radius.z * t, .00018 + radius.x * Math.sqrt(1 - t * t)]);
    function walls(y, station) {
      const key = Math.round(y * 1e6);
      if (!slices.has(key)) {
        const edges = skinAt(y), nearby = [];
        for (let i = 0; i < edges.length; i += 2) {
          const a = edges[i], b = edges[i + 1];
          if (Math.max(a.z, b.z) >= z - .007 && Math.min(a.z, b.z) <= z + .021) nearby.push(a, b);
        }
        slices.set(key, nearby);
      }
      const edges = slices.get(key), hits = [];
      for (let i = 0; i < edges.length; i += 2) {
        const a = edges[i], b = edges[i + 1];
        if ((a.z >= station) !== (b.z >= station)) hits.push(lerp(a.x, b.x, (station - a.z) / (b.z - a.z)));
      }
      return hits.sort((a, b) => a - b).filter((value, i, sorted) => !i || value - sorted[i - 1] > 1e-7);
    }
    function blocked(y, station) {
      const key = Math.round(y * 1e6) + '/' + Math.round(station * 1e6);
      if (widths.has(key)) return widths.get(key);
      const spans = [];
      for (const [advance, pad] of cuts) {
        const hits = walls(y, station + advance);
        for (let i = 0; i + 1 < hits.length; i += 2) spans.push([hits[i] - pad, hits[i + 1] + pad]);
      }
      spans.sort((a, b) => a[0] - b[0]);
      widths.set(key, spans);
      return spans;
    }
    const clear = (x, y, z) => !blocked(y, z).some(([a, b]) => x > a && x < b);
    const straight = Array.from({ length: rings + 1 }, (_, j) => ({ x, y: lerp(base, fork, j / rings), z }));
    const between = (from, x, y, z) => [.25, .5, .75].every(t => clear(lerp(from.x, x, t),
      lerp(from.y, y, t), lerp(from.z, z, t)));
    if (straight.every(({ x, y, z }, i) => clear(x, y, z) &&
      (!i || between(straight[i - 1], x, y, z)))) return straight;
    const root = { x, y: base, z, cost: 0 };
    let row = [root];
    for (let j = 1; j <= rings; j++) {
      const y = lerp(base, fork, j / rings), next = [];
      function join(here, station) {
        const cost = .2 * ((here - x) ** 2 + (station - z) ** 2);
        let best;
        if (!clear(here, y, station)) return;
        for (const previous of row) {
          const turn = (here - previous.x) ** 2 + (station - previous.z) ** 2;
          if (turn > .005 ** 2) continue;
          const total = previous.cost + cost + 3 * turn;
          if (best && total >= best.cost) continue;
          if (!between(previous, here, y, station)) continue;
          best = { x: here, y, z: station, cost: total, previous };
        }
        if (best) next.push(best);
      }
      if (j === rings) join(x, z);
      else for (let mm = -4; mm <= 18; mm++) {
        const station = z + .001 * mm;
        let low = x - reach;
        const spans = blocked(y, station);
        for (const [left, right] of [...spans, [Infinity, Infinity]]) {
          const high = Math.min(x + reach, left);
          if (low < high) {
            const here = clamp(x, low, high), middle = (low + high) / 2;
            join(here, station);
            if (high - low < .003 && Math.abs(here - middle) > .0001) join(middle, station);
          }
          low = Math.max(low, right);
          if (low >= x + reach) break;
        }
      }
      if (!next.length) return;
      row = next;
    }
    const path = [];
    for (let ring = row[0]; ring; ring = ring.previous) path.push(ring);
    return path.reverse();
  }
  return { section, rear, ankle, webHeight, toeSlot, toePath };
}

export function sampleSkin(last) {
  return last.ids.map(i => last.mesh.getVertexPosition(i, new Vector3()).applyMatrix4(last.mesh.matrixWorld));
}

// Round the transition from the loaded sole to the heel pad. Follow welded
// neighbours so the skin and its UV seams deform together.
function heelRelief(source, vertices, lasts) {
  const { position, normal } = source.attributes;
  const ids = [], cells = new Map(), nodes = [];
  for (const { i, side, x, y, z } of vertices) {
    const last = lasts[side];
    if (z > .43 * last.length || y > .080 * last.scale) continue;
    const key = [side, x, y, z].map(n => Math.round(n * 1e5)).join('/');
    let node = cells.get(key);
    if (!node) {
      const base = new Vector3().fromBufferAttribute(position, i);
      const axis = new Vector3().fromBufferAttribute(normal, i);
      const deflection = 1 - smoothstep(y / last.scale, .026, .068);
      const weight = (1 - smoothstep(z, .18 * last.length, .36 * last.length)) * deflection;
      node = { base, axis, weight, adjacent: new Set(), scale: last.scale };
      cells.set(key, node);
      nodes.push(node);
    }
    ids[i] = node;
  }
  const index = source.index.array;
  for (let k = 0; k < index.length; k += 3) {
    const a = ids[index[k]], b = ids[index[k + 1]], c = ids[index[k + 2]];
    if (a && b && a !== b) {
      a.adjacent.add(b);
      b.adjacent.add(a);
    }
    if (a && c && a !== c) {
      a.adjacent.add(c);
      c.adjacent.add(a);
    }
    if (b && c && b !== c) {
      b.adjacent.add(c);
      c.adjacent.add(b);
    }
  }
  for (const node of nodes) {
    node.position = node.base.clone();
    node.normal = node.axis.clone();
    node.delta = new Vector3();
    node.nextNormal = node.axis.clone();
  }
  const average = new Vector3(), direction = new Vector3();
  for (let pass = 0; pass < 3; pass++) {
    for (const node of nodes) {
      const { base, weight, adjacent, scale, axis, delta, nextNormal } = node;
      if (!weight || !adjacent.size) continue;
      average.setScalar(0);
      direction.setScalar(0);
      for (const other of adjacent) {
        average.add(other.position);
        direction.add(other.normal);
      }
      const amount = weight / adjacent.size;
      delta.copy(average).divideScalar(adjacent.size).sub(node.position)
        .multiplyScalar(.70 * weight).add(node.position).sub(base).clampLength(0, .0057 / scale);
      nextNormal.copy(direction).multiplyScalar(.62 * amount).addScaledVector(axis, 1 - .62 * weight).normalize();
    }
    for (const node of nodes) {
      node.position.copy(node.base).add(node.delta);
      node.normal.copy(node.nextNormal);
    }
  }
  return ids;
}

// Own only the mutable position/normal buffers. Keep indices, morph targets,
// skin weights and nail meshes intact, even while the shoe is detached.
export function skinFit(figure, lasts) {
  const left = lasts.left, right = lasts.right, copies = new Map();
  const meshList = new Set(figure.lod.flat().filter(mesh => mesh === skinMesh([mesh]) || mesh.name.endsWith('_toenails')));
  let past = [];
  function follow(mesh) {
    const { geometry } = mesh, base = baseGeometry(geometry);
    for (const worn of figure.plugins.values()) {
      worn.followFootFit?.(mesh, base.attributes.position, geometry === base ? undefined : geometry.attributes.position);
    }
  }
  function own(mesh) {
    const source = mesh.geometry, geometry = shareGeometry(source);
    geometry.groups = source.groups.map(group => ({ ...group }));
    geometry.setDrawRange(source.drawRange.start, source.drawRange.count);
    geometry.boundingBox = source.boundingBox?.clone() ?? null;
    geometry.boundingSphere = source.boundingSphere?.clone() ?? null;
    const position = source.attributes.position.clone(), normal = source.attributes.normal.clone();
    geometry.setAttribute('position', position);
    geometry.setAttribute('normal', normal);
    const vertices = [];
    const vertex = new Vector3();
    for (let i = 0; i < position.count; i++) {
      bindPoint(mesh, i, vertex).multiplyScalar(left.scale);
      const side = vertex.x > 0 ? 0 : 1, last = side ? right : left;
      const { x, y, z } = vertex.clone().sub(last.origin);
      if (y > last.ankle.y + .15 || Math.abs(x) > .12) continue;
      vertices.push({ i, side, x, y, z });
    }
    const round = mesh === skinMesh([mesh]) ? heelRelief(source, vertices, [left, right]) : [];
    const changes = [], { skinIndex, skinWeight } = source.attributes, toes = mesh.skeleton.bones.map(({ name }) => name.startsWith('ball_'));
    for (const { i, side, x, y, z } of vertices) {
      const last = side ? right : left;
      let toe = 0;
      for (let k = 0; k < skinIndex.itemSize; k++) if (toes[skinIndex.getComponent(i, k)]) toe += skinWeight.getComponent(i, k);
      const bent = bends(last, z, toe > .995 ? 1 : toe) ? { y, z, toe } : null;
      const t = z / last.length, forward = smoothstep(t, .44, .91) * (1 - smoothstep(y, .038, .09));
      const calf = smoothstep(y - last.ankle.y, .015, .118) * (1 - smoothstep(y - last.ankle.y, .118, .15));
      const tendon = (1 - smoothstep(Math.abs(x - last.ankle.x), .005, .020))
        * (1 - smoothstep(z - last.ankle.z, -.04, -.019))
        * smoothstep(y - last.ankle.y, -.012, .037) * (1 - smoothstep(y - last.ankle.y, .045, .12));
      const centre = lerp(last.ankle.x, last.joint.x, smoothstep(t, .45, .8));
      const heel = round[i]?.weight ? round[i] : null;
      if (forward || calf || tendon || heel || bent) changes.push({ i, side, dx: (centre - x) * .075 * forward / last.scale,
        dy: -Math.max(0, y) * .055 * forward / last.scale, calf: .036 * x * calf / last.scale,
        tendon: (-.0016 * tendon - .0010 * calf) / last.scale, forward, heel, bent });
    }
    const copy = { geometry, changes, ranges: runs(changes.map(({ i }) => i), 200) };
    copy.layer = mountGeometry(mesh, geometry, source, (active, below) => {
      drawShape(copy, active, below);
      if (mesh.geometry === geometry) follow(mesh);
      return [...copy.ranges, ...below];
    });
    copies.set(mesh, copy);
    return copy;
  }

  function versions({ layer: { source: { attributes: { position, normal } } } }) {
    return [position.data?.version ?? position.version, normal.data?.version ?? normal.version];
  }

  function drawShape(copy, active, below = []) {
    const { layer: { source }, geometry, changes } = copy, { position, normal } = geometry.attributes, ranges = [...copy.ranges, ...below];
    copyShape(geometry, source, ranges);
    const lasts = [left, right], folds = lasts.map((last, side) => skinBend(last, past[side + 4] ?? 0));
    if (active) for (const { i, side, dx, dy, calf, tendon, forward, heel, bent } of changes) {
      const f = past[side], t = past[side + 2];
      position.setXYZ(i, position.getX(i) + f * dx + t * calf + (heel?.delta.x ?? 0),
        position.getY(i) + f * dy + (heel?.delta.y ?? 0), position.getZ(i) + t * tendon + (heel?.delta.z ?? 0));
      p.fromBufferAttribute(normal, i);
      if (heel) p.add(heel.normal).sub(heel.axis);
      p.set(p.x / (1 - .075 * f * forward), p.y / (1 - .055 * f * forward), p.z).normalize();
      if (bent && folds[side]) {
        const { scale } = lasts[side], turn = folds[side](q.set(0, bent.y, bent.z), bent.toe);
        position.setY(i, position.getY(i) + (q.y - bent.y) / scale);
        position.setZ(i, position.getZ(i) + (q.z - bent.z) / scale);
        p.applyAxisAngle(X, -turn);
      }
      normal.setXYZ(i, p.x, p.y, p.z);
    }
    upload(position, ranges);
    upload(normal, ranges);
    copy.versions = versions(copy);
  }

  function apply(fit, tension, bend) {
    const next = [fit.left, fit.right, tension.left, tension.right, bend.left, bend.right];
    const sameFit = next.every((v, i) => v === past[i]);
    past = next;
    for (const mesh of meshList) {
      const copy = copies.get(mesh) ?? own(mesh);
      if (sameFit && copy.versions && versions(copy).every((v, i) => v === copy.versions[i])) continue;
      drawShape(copy, true);
      shapeChanged(copy.geometry, copy.ranges);
      follow(mesh);
    }
  }

  function dispose() {
    for (const [mesh, { layer: { source }, geometry }] of copies) {
      releaseShared(geometry, source);
      follow(mesh);
    }
    copies.clear();
  }
  return { apply, dispose };
}
