// Contact queries on the posed LOD0 triangles. Cache topology only, so a
// new pose, identity or trouser fit cannot leave stale world coordinates.
import { MathUtils, Vector3 } from 'three';
import { drapes, wornLevels } from './cloth.mjs';
import { palmShare } from './hand-model.mjs';
import { groupsOf, reliefOf, treeOf } from './cloth-relief.mjs';
import { coverOf } from './own-geometry.mjs';
import { finish } from './pose-grid.mjs';
import { skinner, skinning } from './posed-points.mjs';

const cache = new WeakMap();
const lapBone = /^(pelvis|thigh(_half)?_[lr])$/, digitBone = /^(thumb|index|middle|ring|pinky)_0([123]|2_half|1_pad)_[lr]$/;
const armBone = /^(clavicle|scapula|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/, bladeBone = /^(clavicle|scapula)_/;

// Sort the visible faces once: the clothed trunk and legs with the lap among
// them, each segment of the hands, what the wearer sits on and what leans on a
// backrest.
function regions(skeleton, level = 0) {
  if (!cache.has(skeleton)) cache.set(skeleton, []);
  if (cache.get(skeleton)[level]) return cache.get(skeleton)[level];
  const worn = wornLevels.get(skeleton);
  return cache.get(skeleton)[level] = worn ? worn.quietly(() => sort(skeleton, worn.lod[level], worn.cut)) : sort(skeleton, []);
}

const listed = new WeakMap();
const regionOf = (skeleton, meshes) => listed.get(meshes) ?? listed.set(meshes, sort(skeleton, meshes)).get(meshes);

// So many vertices are looked at in one short step.
const MANY = 2048;
// The joints or weights of all vertices as plain numbers.
function* numbers(attribute) {
  if (attribute.array && !attribute.isInterleavedBufferAttribute && !attribute.normalized) return attribute.array;
  const all = new Float64Array(4 * attribute.count);
  for (let i = 0; i < attribute.count; i++) {
    if (i && i % (4 * MANY) === 0) yield;
    for (let k = 0; k < 4; k++) all[4 * i + k] = attribute.getComponent(i, k);
  }
  yield;
  return all;
}

const sort = (...given) => finish(sorting(...given));
// One mesh after the other.
function* sorting(skeleton, meshes, cut) {
  const { bones } = skeleton, result = { body: [], seat: [], back: [], patches: new Map(), edges: new Map(), sleeves: { l: [], r: [] }, hands: { l: [], r: [] } };
  const label = bones.map(({ name }) => lapBone.test(name) ? 'lap' : /^hand_(half_)?[lr]$/.test(name) ? name.at(-1)
    : digitBone.test(name) ? name.replace(/_(half|pad)_/, '_') : null);
  // In the middle of the wrist the hand begins where it has more than half of the skin.
  const palm = bones.map(({ name }) => palmShare(name, name.at(-1)));
  const arm = bones.map(b => armBone.test(b.name)), free = bones.map((b, i) => arm[i] && !bladeBone.test(b.name));
  const fore = ['l', 'r'].map(s => bones.map(b => /^(lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(b.name) && b.name.at(-1) === s));
  let skin;
  for (const mesh of meshes) {
    const name = mesh.material.name, tails = mesh.userData.contact === false;
    if (mesh.skeleton !== skeleton || (tails && !name?.startsWith('Garment_'))) continue;
    yield;
    const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry, J = yield* numbers(skinIndex), W = yield* numbers(skinWeight);
    const cover = coverOf(mesh.geometry), same = cover.skinWeight === skinWeight, led = same ? J : yield* numbers(cover.skinIndex), by = same ? W : yield* numbers(cover.skinWeight);
    const major = id => {
      let most = 4 * id;
      for (let k = most + 1; k < 4 * id + 4; k++) if (by[k] > by[most]) most = k;
      if (palm[led[most]] !== .5) return label[led[most]];
      let own = 0;
      for (let k = 4 * id; k < 4 * id + 4; k++) own += palm[led[k]] * by[k];
      return own < .5 ? null : label[led[most]];
    };
    const share = (id, on) => {
      let sum = 0;
      for (let k = 4 * id; k < 4 * id + 4; k++) if (on[J[k]]) sum += W[k];
      return sum;
    };
    const corners = index?.array ?? Uint32Array.from({ length: position.count }, (_, i) => i);
    const kind = new Map(), pieces = [false, true].map(gives => ({ gives, ids: [], place: new Int32Array(position.count).fill(-1), faces: [] })), own = new Map(), sleeves = { l: [], r: [] };
    // Knuckles and pads round out with each picture. A hand that feels for the lap is
    // measured as it was cut, or its place would depend on the picture before.
    const skinned = name === 'Human_skin' && cut?.get(mesh), still = skinned?.length === 3 * position.count
      ? ids => { const rest = new Float64Array(3 * ids.length); for (let k = 0; k < rest.length; k++) rest[k] = skinned[3 * ids[Math.floor(k / 3)] + k % 3]; return skinning(mesh, ids, rest); } : ids => skinning(mesh, ids);
    const { yields = [] } = mesh.userData, pieceOf = id => pieces[+yields.some(([from, to]) => id >= from && id < to)];
    yield;
    const all = new Set(corners);
    let many = 0;
    yield;
    for (const id of all) {
      if (++many % MANY === 0) yield;
      const part = major(id);
      kind.set(id, part);
      if (share(id, arm) < .2) { const { ids, place } = pieceOf(id); place[id] = ids.push(id) - 1; }
      else for (const [k, s] of ['l', 'r'].entries()) if (share(id, fore[k]) > .85) sleeves[s].push(id);
      if (!part || part === 'lap' || tails) continue;
      if (!own.has(part)) own.set(part, []);
      own.get(part).push(id);
    }
    yield;
    for (let i = 0; i < corners.length; i += 3) {
      if (i && i % (6 * MANY) === 0) yield;
      const { place, faces } = pieceOf(corners[i]), a = place[corners[i]], b = place[corners[i + 1]], c = place[corners[i + 2]];
      if (a >= 0 && b >= 0 && c >= 0) faces.push(a, b, c);
    }
    for (const { gives, ids, faces } of pieces) if (faces.length) {
      const array = cut?.get(mesh) ?? position.array, pattern = new Float32Array(3 * ids.length);
      for (let k = 0; k < pattern.length; k++) pattern[k] = array[3 * ids[Math.floor(k / 3)] + k % 3];
      yield;
      result.body.push({ ...yield* skinning(mesh, ids), faces: Uint32Array.from(faces), pattern, gives });
    }
    if (own.size || sleeves.l.length || sleeves.r.length) yield;
    for (const s of ['l', 'r']) if (sleeves[s].length) {
      const place = new Int32Array(position.count).fill(-1), faces = [];
      sleeves[s].forEach((id, i) => { place[id] = i; });
      for (let i = 0; i < corners.length; i += 3) { const a = place[corners[i]], b = place[corners[i + 1]], c = place[corners[i + 2]]; if (a >= 0 && b >= 0 && c >= 0) faces.push(a, b, c); }
      yield;
      result.hands[s].push({ ...yield* still(sleeves[s]), ids: Uint32Array.from(sleeves[s].keys()), flat: new Float64Array(3 * sleeves[s].length), faces: Uint32Array.from(faces) });
    }
    for (const s of ['l', 'r']) if (sleeves[s].length) result.sleeves[s].push({ ...yield* (yield* still(sleeves[s])).grouping(1, .008), cloth: name?.startsWith('Garment_') });
    // The edges of each part too, on to the next segment. Those of a coarse hand are
    // long enough to cut through the edge of a fold.
    const ends = new Map([...own.keys()].map(key => [key, []]));
    if (own.size) for (let i = 0; i < corners.length; i++) {
      if (i % (12 * MANY) === 0) yield;
      const a = corners[i], b = corners[i % 3 === 2 ? i - 2 : i + 1], next = kind.get(b);
      if (next && next !== 'lap') ends.get(kind.get(a))?.push(a, b);
    }
    for (const [key, ids] of own) {
      yield;
      if (!result.patches.has(key)) result.patches.set(key, []);
      result.patches.get(key).push(yield* (yield* still(ids)).grouping(1, .006));
      if (!result.edges.has(key)) result.edges.set(key, []);
      result.edges.get(key).push(yield* (yield* still(ends.get(key))).grouping(2, .01));
    }
    // The shoulder blades belong to the back, and the arms do not.
    result.back.push(() => skinner(mesh, [...kind.keys()].filter(id => share(id, free) < .5)).group(1, .03));
    // Loose cloth hangs past the edge of a seat, so the legs inside bear
    // the weight. Trousers follow them all the way round.
    if (tails || mesh.userData.sewn) continue;
    const seated = full => {
      const source = full && mesh.geometry.userData.fullIndex?.array || corners, triangles = [];
      const onLap = id => (full ? major(id) : kind.get(id)) === 'lap';
      for (let i = 0; i < source.length; i += 3) {
        const a = source[i], b = source[i + 1], c = source[i + 2];
        if (onLap(a) || onLap(b) || onLap(c)) triangles.push(a, b, c);
      }
      return skinner(mesh, triangles).group(3, .03);
    };
    if (mesh.userData.hangs) continue;
    if (name?.startsWith('Garment_')) result.seat.push(() => seated(false));
    else if ([...kind.values()].includes('lap') || !skin) {
      skin = seated;
    }
  }
  // Skin that is cut away below trousers still bears the weight.
  if (skin) result.seat.unshift(() => skin(true));
  return result;
}

// What the first search has to sort, ahead of it and in short steps.
export function* sortedAhead(skeleton, level, others) {
  const worn = wornLevels.get(skeleton), known = () => others ? listed.get(others) : cache.get(skeleton)?.[level], quietly = others || !worn ? run => run() : worn.quietly;
  if (!known()) {
    const work = sorting(skeleton, others ?? worn?.lod[level] ?? [], others ? undefined : worn?.cut);
    let step;
    while (!(step = quietly(() => work.next())).done) yield;
    if (!cache.has(skeleton)) cache.set(skeleton, []);
    if (others) listed.set(others, step.value);
    else cache.get(skeleton)[level] ??= step.value;
  }
  yield;
  yield* plant(known());
}
function* plant(region) {
  if (region.tree) return;
  region.groups = yield* groupsOf(region.body);
  yield;
  region.tree = treeOf(region.groups.flat());
  region.flats = region.body.map(({ points }) => new Float64Array(points.length));
}

const up = new Vector3(0, 1, 0), span = new Float64Array(2);
const triangle = new Float64Array(24), clipped = new Float64Array(24);
// Clip the posed triangle to a vertical plane at the edge of the chair.
// The clipped polygon includes new vertices right on the edge of the seat.
function clipSeat(input, size, output, axis, edge, sign) {
  let count = 0;
  for (let b = 0, a = size - 3; b < size; a = b, b += 3) {
    const from = input[a + axis] - edge, to = input[b + axis] - edge;
    if (from * to < 0) {
      const at = from / (from - to);
      for (let j = 0; j < 3; j++) output[count++] = input[a + j] + at * (input[b + j] - input[a + j]);
    }
    if (to * sign <= 0) for (let j = 0; j < 3; j++) output[count++] = input[b + j];
  }
  return count;
}

// Cloth takes this much room under a sitter. Slack that hangs lower is pressed flat and lifts nobody.
const CLOTH = .006;
// The sitting bones carry the weight. Away from them flesh gives way, as far as this share of
// what lies under the bones. Under the sitting bones themselves about half went in an MRI scanner.
const GIVE = .6;
// The lowest point of the posed contact surface within the flat seat. On a mattress,
// `soft`, flesh and cloth rest as they hang.
export function seatBottom(skeleton, seat, forward, length, soft = false) {
  const region = regions(skeleton);
  const parts = region.seatParts ??= region.seat.map(part => part());
  const across = new Vector3(forward.z, 0, -forward.x), ways = [up, forward, across];
  const along = seat.dot(forward), side = seat.dot(across), depth = .24 * length, width = .28 * length;
  // Where hips and knees are: along the seat, across it and upwards.
  const bones = region.bones ??= [/^thigh_[lr]$/, /^calf_[lr]$/].map(name => skeleton.bones.filter(bone => name.test(bone.name)));
  const [hips, knees] = bones.map(pair => pair.map(({ matrixWorld: { elements: e } }) => new Vector3(e[12] * across.x + e[14] * across.z - side, e[13], e[12] * forward.x + e[14] * forward.z - along)));
  const given = (x, y, z) => {
    let most = Infinity;
    hips.forEach((hip, k) => {
      const beside = Math.max(0, Math.abs(x - hips[0].x / 2 - hips[1].x / 2) - .4 * Math.abs(hips[0].x - hips[1].x)), ahead = Math.max(0, z - hip.z, hip.z - .08 * length - z);
      const bone = MathUtils.lerp(hip.y, knees[k].y, MathUtils.clamp((z - hip.z) / Math.max(.01, knees[k].z - hip.z), 0, 1));
      most = Math.min(most, Math.max(0, bone - y) * MathUtils.smoothstep(Math.hypot(beside, ahead), 0, .1 * length));
    });
    return GIVE * most;
  };
  let low = Infinity, skin = Infinity;
  for (const part of parts) {
    low = part.lowest(low, ways, reach => g => {
      reach(g, 1, span);
      if (span[0] > along + depth || span[1] < along - depth) return Infinity;
      reach(g, 2, span);
      if (span[0] > side + width || span[1] < side - width) return Infinity;
      reach(g, 0, span);
      return span[0];
    }, (p, i) => {
      const minimum = Math.min(p[i + 1], p[i + 4], p[i + 7]);
      if (minimum >= low) return minimum;
      let inside = true;
      for (let k = 0; k < 9; k += 3) {
        const x = p[i + k], z = p[i + k + 2];
        triangle[k] = x * across.x + z * across.z - side;
        triangle[k + 1] = p[i + k + 1];
        triangle[k + 2] = x * forward.x + z * forward.z - along;
        if (Math.abs(triangle[k]) > width || Math.abs(triangle[k + 2]) > depth) inside = false;
      }
      if (inside && part !== parts[0]) return minimum;
      let count = clipSeat(triangle, 9, clipped, 2, depth, 1);
      count = clipSeat(clipped, count, triangle, 2, -depth, -1);
      count = clipSeat(triangle, count, clipped, 0, width, 1);
      count = clipSeat(clipped, count, triangle, 0, -width, -1);
      let height = Infinity;
      for (let j = 0; j < count; j += 3) height = Math.min(height, triangle[j + 1] + (part === parts[0] && !soft && given(triangle[j], triangle[j + 1], triangle[j + 2])));
      return height;
    });
    if (part === parts[0]) skin = low;
  }
  return skin < Infinity && !soft ? Math.max(low, skin - CLOTH) : low;
}

// How far the clothed back of a sitter is in front of a backrest, negative in it.
// The backrest starts `behind` the point `seat` and leans back by `slope`. Its front
// is flat, so the points of the cloth tell without its faces.
export function backRoom(skeleton, seat, forward, behind, slope, top = .6) {
  const region = regions(skeleton), way = forward.clone().setY(slope), start = seat.dot(way) - behind;
  let least = Infinity;
  for (const part of region.backs ??= region.back.map(make => make())) {
    least = part.lowest(least, [way], reach => g => {
      reach(g, 0, span);
      return span[0] - start;
    }, (p, i) => {
      const x = p[i] - seat.x, up = p[i + 1] - seat.y, z = p[i + 2] - seat.z;
      return up > .06 && up < top && Math.abs(x * forward.z - z * forward.x) < .2 ? p[i] * way.x + p[i + 1] * slope + p[i + 2] * way.z - start : Infinity;
    });
  }
  return least;
}

// The ways out as shares of across, up and forward.
const outs = [[0, 1, 0], [0, .8, .6], [0, .2, 1], ...[1, -1].flatMap(s => [[s, 0, 0], [.7 * s, .7, 0], [.7 * s, 0, .7], [.7 * s, 0, -.7]])], deepest = .06, far = .3, tile = 8, tiles = 11;
let turn = 0;
// The clothed trunk and legs at one level of detail as they are posed now, or
// `others`, a list of meshes to feel for in their place.
export function clothedBody(skeleton, level, others) {
  const region = others ? regionOf(skeleton, others) : regions(skeleton, level), mark = ++turn;
  finish(plant(region));
  const { tree, flats } = region, parts = region.body, soft = parts.some(({ gives }) => gives);
  parts.forEach((part, i) => part.bounds(region.groups[i], tree.boxes));
  tree.fit(mark, (group, boxes) => parts[group.part].take(group, boxes));
  let reliefs, lap;
  return {
    // Orthographically project the nearby triangles into a grid in the
    // thigh plane. Each fingertip query needs only a 2D barycentric lookup.
    // Whatever faces up from the thigh counts, up to where the trunk begins,
    // and so does the hand that lies there, 'left' or 'right'.
    // The grid is made in tiles, each once somebody comes over it.
    thigh(middle, way, length, hand) {
      // The caller moves the middle on before every tile is made.
      const center = middle.clone(), normal = way.clone();
      const pitch = .007 * length, wide = (.285 * length) ** 2, reach = .34 * length, high = (hand ? .24 : .17) * length;
      const x = new Vector3(0, 0, 1).cross(normal);
      if (x.lengthSq() < .01) x.set(1, 0, 0).projectOnPlane(normal);
      x.normalize();
      const y = x.clone().cross(normal), p = new Vector3();
      const cells = 1 / pitch, cell = u => Math.floor(u * cells) + half;
      const cx = center.dot(x), cy = center.dot(y), cz = center.dot(normal);
      // Cells, their triangles one after the other, and the height of each cell.
      const half = 44, side = 2 * half, first = new Int32Array(side * side).fill(-1), top = new Float64Array(side * side).fill(-Infinity), next = [], which = [], tris = [];
      const made = new Uint8Array(tiles * tiles), relief = ++turn, ways = [normal, x, y, up];
      function draw(points, flat, ids, faces, both = false, most = high) {
        for (let k = 0; k < ids.length; k++) {
          const i = 3 * ids[k];
          flat[i + 2] = -1;
          if (Math.abs(points[i + 1] - center.y) > reach) continue;
          p.fromArray(points, i);
          const h = p.dot(normal) - cz;
          if (h < 0 || h > most || p.distanceToSquared(center) > wide) continue;
          flat[i] = p.dot(x) - cx; flat[i + 1] = p.dot(y) - cy; flat[i + 2] = h;
        }
        for (let t = 0; t < faces.length; t += 3) {
          const a = 3 * faces[t], b = 3 * faces[t + 1], c = 3 * faces[t + 2], ah = flat[a + 2], bh = flat[b + 2], ch = flat[c + 2];
          if (ah < 0 || bh < 0 || ch < 0) continue;
          const au = flat[a], av = flat[a + 1], bu = flat[b], bv = flat[b + 1], cu = flat[c], cv = flat[c + 1];
          const du = bu - au, dv = bv - av, eu = cu - au, ev = cv - av;
          const det = du * ev - dv * eu;
          if (both ? Math.abs(det) < 1e-14 : det > -1e-14) continue;
          const own = tris.length, crest = Math.max(ah, bh, ch) + 1e-6;
          tris.push(au, av, ah, du / det, dv / det, eu / det, ev / det, bh - ah, ch - ah);
          // How much it rises over a cell each way, and from the middle to a corner.
          const riseU = (ev * (bh - ah) - dv * (ch - ah)) / det, riseV = (du * (ch - ah) - eu * (bh - ah)) / det, corner = (Math.abs(riseU) + Math.abs(riseV)) * pitch / 2 + 1e-6;
          const lastU = cell(Math.max(au, bu, cu)), lastV = cell(Math.max(av, bv, cv));
          for (let i = cell(Math.min(au, bu, cu)); i <= lastU; i++) for (let j = cell(Math.min(av, bv, cv)); j <= lastV; j++) {
            const over = ah + ((i - half + .5) * pitch - au) * riseU + ((j - half + .5) * pitch - av) * riseV + corner, most = over < crest ? over : crest;
            const key = i + side * j;
            which.push(own);
            next.push(first[key]);
            first[key] = which.length - 1;
            if (most > top[key]) top[key] = most;
          }
        }
      }
      // Every group of cloth that reaches into some cells has to be drawn.
      function need(i0, i1, j0, j1) {
        for (let b = Math.floor(j0 / tile); b <= j1 / tile; b++) for (let a = Math.floor(i0 / tile); a <= i1 / tile; a++) {
          if (made[a + tiles * b]) continue;
          made[a + tiles * b] = 1;
          const u = cx + (tile * a - half) * pitch, v = cy + (tile * b - half) * pitch;
          for (const group of tree.within(ways, [cz, cz + high, u, u + tile * pitch, v, v + tile * pitch, center.y - reach, center.y + reach])) if (group.relief !== relief) {
            group.relief = relief;
            draw(parts[group.part].points, flats[group.part], group.ids, group.faces);
          }
        }
      }
      const worn = !others && wornLevels.get(skeleton);
      if (worn?.lap) {
        // These outer panels are fitted once for both hands. Mirrored
        // pattern pieces have opposite winding before they become meshes.
        lap ??= worn.quietly(worn.lap);
        for (const part of lap) draw(part.points, part.flat, part.ids, part.faces, true, part.climbs ? .24 * length : high);
      }
      if (hand) for (const part of region.hands[hand[0]]) draw(part.pose(), part.flat, part.ids, part.faces);
      const over = (px, py, pz) => {
        const u = px * x.x + py * x.y + pz * x.z - cx, v = px * y.x + py * y.y + pz * y.z - cy, i = cell(u), j = cell(v);
        if (!(i >= 0 && j >= 0 && i < side && j < side)) return Infinity;
        need(i, i, j, j);
        let height = -Infinity;
        for (let n = first[i + side * j]; n >= 0; n = next[n]) {
          const o = which[n], s = u - tris[o], t = v - tris[o + 1];
          const b = s * tris[o + 6] - t * tris[o + 5], c = t * tris[o + 3] - s * tris[o + 4];
          if (b >= 0 && c >= 0 && b + c <= 1) height = Math.max(height, tris[o + 2] + b * tris[o + 7] + c * tris[o + 8]);
        }
        return px * normal.x + py * normal.y + pz * normal.z - cz - height;
      };
      const axes = [normal, x, y], range = new Int32Array(4);
      // The highest cloth below a group of points.
      function crest(reach, g) {
        for (let w = 1; w < 3; w++) {
          const middle = w === 1 ? cx : cy;
          reach(g, w, span);
          range[2 * w - 2] = Math.max(0, cell(span[0] - middle));
          range[2 * w - 1] = Math.min(side - 1, cell(span[1] - middle));
        }
        const [i0, i1, j0, j1] = range;
        let most = -Infinity;
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (top[i + side * j] > most) most = top[i + side * j];
        return most;
      }
      return Object.assign(point => over(point.x, point.y, point.z), { level, over,
        // What a group of points can't come below, or as much of it as `enough`.
        // `all` is the group of all points that are asked about.
        axes, near(reach, all) {
          crest(reach, all);
          const [i0, i1, j0, j1] = range;
          if (i0 <= i1 && j0 <= j1) need(i0, i1, j0, j1);
          const highest = crest(reach, all);
          return (g, enough) => {
            reach(g, 0, span);
            const low = span[0] - cz;
            return low - highest >= enough ? enough : g === all ? low - highest : low - crest(reach, g);
          };
        } });
    },
    // How far points have to go one way to leave the cloth they are in.
    leave(from, way) {
      const u = new Vector3(0, 0, 1).cross(way);
      if (u.lengthSq() < .01) u.set(1, 0, 0).projectOnPlane(way);
      const v = way.clone().cross(u.normalize()), spots = from.map(p => ({ x: u.dot(p), y: v.dot(p), z: way.dot(p), enter: far, leave: [] }));
      const [x0, x1, y0, y1, low] = [Math.min(...spots.map(s => s.x)), Math.max(...spots.map(s => s.x)), Math.min(...spots.map(s => s.y)), Math.max(...spots.map(s => s.y)), Math.min(...spots.map(s => s.z))];
      for (const { part, ids, faces } of tree.within([u, v, way], [x0, x1, y0, y1, low, Infinity])) {
        const { points: p } = parts[part], flat = flats[part];
        for (let n = 0; n < ids.length; n++) {
          const i = 3 * ids[n];
          flat[i] = p[i] * u.x + p[i + 1] * u.y + p[i + 2] * u.z;
          flat[i + 1] = p[i] * v.x + p[i + 1] * v.y + p[i + 2] * v.z;
          flat[i + 2] = p[i] * way.x + p[i + 1] * way.y + p[i + 2] * way.z;
        }
        for (let t = 0; t < faces.length; t += 3) {
          const i = 3 * faces[t], j = 3 * faces[t + 1], k = 3 * faces[t + 2], ax = flat[i], bx = flat[j], cx = flat[k];
          if (ax < x0 && bx < x0 && cx < x0 || ax > x1 && bx > x1 && cx > x1) continue;
          const ay = flat[i + 1], by = flat[j + 1], cy = flat[k + 1];
          if (ay < y0 && by < y0 && cy < y0 || ay > y1 && by > y1 && cy > y1) continue;
          if (flat[i + 2] < low && flat[j + 2] < low && flat[k + 2] < low) continue;
          for (const spot of spots) {
            const px = ax - spot.x, py = ay - spot.y, qx = bx - spot.x, qy = by - spot.y, rx = cx - spot.x, ry = cy - spot.y;
            const a = qx * ry - qy * rx, b = rx * py - ry * px, c = px * qy - py * qx;
            if ((a > 0) !== (b > 0) || (a > 0) !== (c > 0) || !(a + b + c)) continue;
            const h = (a * flat[i + 2] + b * flat[j + 2] + c * flat[k + 2]) / (a + b + c) - spot.z;
            if (h <= 0 || h >= spot.enter) continue;
            if (a > 0) spot.leave.push(h); else spot.enter = h;
          }
        }
      }
      return spots.map(({ enter, leave }) => leave.reduce((most, h) => h < enter ? Math.max(most, h) : most, 0));
    },
    // How deep a point near the arms lies in the clothes, by the shortest of
    // some ways out: to either side, up and to the front, and between them. It
    // changes as smoothly as the clothes move, which a search along rays does not.
    // What is `firm` leaves out the loose ends that give way to an elbow.
    depth(across, forward) {
      if (!reliefs) {
        const middle = new Vector3(), up = new Vector3().crossVectors(forward, across).normalize();
        for (const bone of ['upperarm', 'calf']) for (const s of ['l', 'r']) middle.add(new Vector3().setFromMatrixPosition(skeleton.getBoneByName(bone + '_' + s).matrixWorld));
        middle.multiplyScalar(.25);
        reliefs = outs.map(([x, y, z], k) => {
          const way = new Vector3().addScaledVector(across, x).addScaledVector(up, y).addScaledVector(forward, z).normalize();
          const u = new Vector3().crossVectors(z > .9 ? up : forward, way).normalize();
          return { x, depth: reliefOf({ parts, tree, soft }, middle, [way, u, new Vector3().crossVectors(way, u)], k, mark) };
        });
      }
      const within = firm => {
        // Where one point got out, the next one mostly does too.
        let last = 0;
        return (p, sign) => {
          let least = deepest;
          for (let k = -1; k < reliefs.length; k++) {
            const n = k < 0 ? last : k, { x, depth } = reliefs[n];
            // The far side of the body is no way out for this arm.
            if (k === last || !(sign * x > -.6)) continue;
            least = Math.min(least, depth(p, firm));
            if (!least) { last = n; return 0; }
          }
          return least;
        };
      };
      return { depth: within(false), firm: soft ? within(true) : null };
    },
  };
}

// The points of the lower arm and the hand that stand out furthest, sleeves
// included, as they are posed now: ring by ring to each side, and within each
// sector for the hollows of a fold. The choice holds while the arm turns. Returns
// a function that finds them again wherever the arm has gone. Without `hand` the skin
// past the end of the sleeve is left out.
const eight = Float64Array.from({ length: 16 }, (_, i) => Math[i % 2 ? 'sin' : 'cos']((i >> 1) * Math.PI / 4)), ring = .008, sectors = 20;
const sectorOf = angle => Math.floor((angle / (2 * Math.PI) + .5) * sectors * .9999), fine = 64;
// The sector by the slope, in fine steps round the circle: -1 where one ends.
const steps = Int8Array.from({ length: 4 * fine }, (_, i) => {
  const [from, to] = [i % fine, i % fine + 1].map((k, end) => sectorOf(Math.atan2(k, fine - k) + (Math.floor(i / fine) + 2) % 4 * Math.PI / 2 - Math.PI + (end ? 1e-9 : -1e-9)));
  return from === to ? from : -1;
});
function sector(a, b) {
  const slope = b >= 0 ? a >= 0 ? b / (a + b) : 1 - a / (b - a) : a < 0 ? 2 + b / (a + b) : 3 + a / (a - b), k = steps[slope * fine | 0];
  return k >= 0 && slope < 4 ? k : sectorOf(Math.atan2(b, a));
}
export function armOutline(skeleton, side, hand = true) {
  const at = name => new Vector3().setFromMatrixPosition(skeleton.getBoneByName(name + '_' + side).matrixWorld);
  const [shoulder, elbow, wrist, finger] = ['upperarm', 'lowerarm', 'hand', 'middle_01'].map(at);
  const links = [[elbow, shoulder.sub(elbow).negate()], [elbow, wrist.clone().sub(elbow)], [wrist, finger.sub(wrist)]].map(([from, y]) => {
    const x = new Vector3(0, 0, 1).cross(y).normalize();
    return { from, y: y.normalize(), x, z: x.clone().cross(y), rings: new Map() };
  });
  const parts = regions(skeleton).sleeves[side], fore = links[1].y, count = 8 + sectors;
  const past = (o, X, Y, Z) => (X - o.x) * fore.x + (Y - o.y) * fore.y + (Z - o.z) * fore.z;
  // Whether all that a ball holds is left out or lies well within what was found
  // already.
  let skipHand;
  const inside = (X, Y, Z, r) => {
    const atWrist = past(wrist, X, Y, Z), atElbow = past(elbow, X, Y, Z);
    if (Math.abs(atWrist) <= r || atWrist < 0 && Math.abs(atElbow) <= r) return false;
    const { from, x, y, z, rings } = links[atWrist > 0 ? 2 : atElbow > 0 ? 1 : 0], qx = X - from.x, qy = Y - from.y, qz = Z - from.z;
    const along = qx * y.x + qy * y.y + qz * y.z, a = qx * x.x + qy * x.y + qz * x.z, b = qx * z.x + qy * z.y + qz * z.z, off = Math.sqrt(a * a + b * b), most = (off + r) ** 2;
    const angle = Math.atan2(b, a), half = off > r ? Math.asin(r / off) + 1e-6 : Math.PI, share = angle => (angle / (2 * Math.PI) + 1.5) * sectors;
    const out = skipHand && atWrist > 0;
    for (let row = Math.floor((along - r) / ring), last = Math.floor((along + r) / ring); row <= last; row++) {
      const best = rings.get(row);
      if (!best && out) continue;
      if (!best || most >= best.near) return false;
      for (let k = Math.floor(share(angle - half)), end = share(angle + half); k <= end; k++) {
        const far = best.out[8 + k % sectors];
        if (!(far > 0 && most < far * far * (1 - 1e-9))) return false;
      }
    }
    return true;
  };
  // What is worn on top comes first. All that lies within it is soon passed over.
  for (let n = parts.length - 1; n >= 0; n--) {
    skipHand = !hand && !parts[n].cloth;
    parts[n].visit(inside, (i, X, Y, Z) => {
      const link = past(wrist, X, Y, Z) > 0 ? 2 : past(elbow, X, Y, Z) > 0 ? 1 : 0;
      const { from, x, y, z, rings } = links[link], qx = X - from.x, qy = Y - from.y, qz = Z - from.z;
      const row = Math.floor((qx * y.x + qy * y.y + qz * y.z) / ring), a = qx * x.x + qy * x.y + qz * x.z, b = qx * z.x + qy * z.y + qz * z.z, square = a * a + b * b;
      let best = rings.get(row);
      if (!best && skipHand && link === 2) return;
      if (!best) rings.set(row, best = { out: new Float64Array(count).fill(-Infinity), part: new Int32Array(count).fill(-1), i: new Int32Array(count), near: 0 });
      const { out, part, i: ids } = best;
      // Of two that reach as far, the first one of the mesh counts.
      if (square >= best.near) {
        let least = Infinity;
        for (let k = 0; k < 8; k++) {
          const far = a * eight[2 * k] + b * eight[2 * k + 1];
          if (far > out[k] || far === out[k] && part[k] === n && i < ids[k]) { out[k] = far; part[k] = n; ids[k] = i; }
          if (out[k] < least) least = out[k];
        }
        best.near = least > 0 ? least * least * (1 - 1e-9) : 0;
      }
      const k = 8 + sector(a, b), most = out[k];
      if (most > 0 && square < most * most * (1 - 1e-9)) return;
      const far = Math.hypot(a, b);
      if (far > most || far === most && part[k] === n && i < ids[k]) { out[k] = far; part[k] = n; ids[k] = i; }
    });
  }
  const marks = [], places = parts.map(() => new Map());
  for (const [k, { rings }] of links.entries()) for (const { part, i } of rings.values()) for (let n = 0; n < count; n++) {
    if (part[n] >= 0) places[part[n]].set(i[n], k === 2 && !parts[part[n]].cloth);
  }
  const picked = parts.map((part, n) => ({ list: [...places[n]], few: part.some([...places[n].keys()]) }));
  for (const { list, few } of picked) list.forEach(([, hand], n) => marks.push({ hand, few, n, p: new Vector3() }));
  return () => {
    for (const { few } of picked) few.pose();
    for (const { few, n, p } of marks) p.fromArray(few.points, 3 * n);
    return marks;
  };
}

// How far the skin of a part of the hand is from a surface at least, or `gap` if
// it comes no nearer than that.
export function patchGap(skeleton, key, surface, gap = Infinity) {
  const p = new Vector3(), { axes = [], near = () => () => -Infinity, over = (x, y, z) => surface(p.set(x, y, z)), level } = surface;
  for (const part of regions(skeleton).patches.get(key) ?? []) gap = part.lowest(gap, axes, near, (points, i) => over(points[i], points[i + 1], points[i + 2]), level === undefined ? null : surface);
  if (level) for (const part of regions(skeleton, level).edges.get(key) ?? []) gap = part.lowest(gap, axes, near, (points, i) =>
    over(...[0, 1, 2].map(a => points[i + a] + (points[i + 3 + a] - points[i + a]) * .5)), surface);
  return gap;
}

// Read the actual draped lap in each stance. Cells find the triangles beneath
// a point, including the panels that bridge the gap between the legs.
const lapGarment = mesh => /^Garment_(top|bottom|outerwear)/.test(mesh.material.name);
export function drawnLap(human, arms) {
  if (!human.lod[0].some(lapGarment)) return null;
  const { skeleton, lod } = human, p = new Vector3(), cell = .025, key = (x, y) => x + ':' + y, bin = x => Math.floor(x / cell);
  const arm = skeleton.bones.map(b => armBone.test(b.name));
  const fore = arms ? skeleton.bones.map(b => /^lowerarm_/.test(b.name) ? b.name.at(-1) : null) : [];
  const layouts = new WeakMap();
  return () => {
    const level = drapes.get(skeleton).level(), bins = new Map(), sleeves = { l: [], r: [] };
    const hip = human.bones.pelvis.getWorldPosition(new Vector3()), shoulder = Math.max(human.bones.upperarm_l.getWorldPosition(new Vector3()).y, human.bones.upperarm_r.getWorldPosition(new Vector3()).y);
    for (const mesh of lod[level]) {
      const cloth = lapGarment(mesh);
      if (mesh.skeleton !== skeleton || !(cloth || arms && mesh.material.name === 'Human_skin')) continue;
      const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry;
      if (!index) continue;
      if (!layouts.has(mesh)) {
        layouts.set(mesh, Array.from({ length: position.count }, (_, i) => {
          let limb = 0, l = 0, r = 0;
          for (let j = 0; j < 4; j++) {
            const b = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
            if (arm[b]) limb += w;
            if (fore[b] === 'l') l += w;
            if (fore[b] === 'r') r += w;
          }
          return limb < .2 ? 'lap' : l > .85 ? 'l' : r > .85 ? 'r' : null;
        }));
      }
      const parts = layouts.get(mesh), points = [], forearm = { l: new Set(), r: new Set() };
      const sample = j => points[j] ??= mesh.getVertexPosition(j, p).applyMatrix4(mesh.matrixWorld).toArray();
      for (let i = 0; i < index.count; i += 3) {
        const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
        if (parts[a] !== 'lap' || parts[b] !== 'lap' || parts[c] !== 'lap') {
          for (const j of [a, b, c]) if (parts[j] === 'l' || parts[j] === 'r') forearm[parts[j]].add(j);
          continue;
        }
        const [x, y, z] = sample(a), [bx, by, bz] = sample(b), [cx, cy, cz] = sample(c);
        if (Math.max(y, by, cy) < hip.y - .38 || Math.min(y, by, cy) > shoulder - .06) continue;
        const dx = bx - x, dy = by - y, ex = cx - x, ey = cy - y, area = dx * ey - dy * ex;
        if (Math.abs(area) < 1e-10) continue;
        const face = { x, y, z, db: bz - z, dc: cz - z, dx, dy, ex, ey, area };
        for (let u = bin(Math.min(x, bx, cx)); u <= bin(Math.max(x, bx, cx)); u++)
          for (let w = bin(Math.min(y, by, cy)); w <= bin(Math.max(y, by, cy)); w++) {
            const k = key(u, w);
            if (!bins.has(k)) bins.set(k, []);
            bins.get(k).push(face);
          }
      }
      for (const side of ['l', 'r']) if (forearm[side].size) {
        const step = Math.ceil(forearm[side].size / 240);
        sleeves[side].push(skinner(mesh, [...forearm[side]].filter((_, i) => i % step === 0)));
      }
    }
    return {
      gap({ x, y, z }) {
        let front = -Infinity;
        for (const f of bins.get(key(bin(x), bin(y))) ?? []) {
          const b = ((x - f.x) * f.ey - (y - f.y) * f.ex) / f.area, c = (f.dx * (y - f.y) - f.dy * (x - f.x)) / f.area;
          if (b >= 0 && c >= 0 && b + c <= 1) front = Math.max(front, f.z + b * f.db + c * f.dc);
        }
        return z - front;
      },
      sleeves,
    };
  };
}
