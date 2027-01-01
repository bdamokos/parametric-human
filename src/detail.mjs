import { BackSide, BufferAttribute, BufferGeometry, MathUtils, MeshPhysicalMaterial, Uint16BufferAttribute, Uint32BufferAttribute, Vector3 } from 'three';
import { posedWriter, skinBlender } from './garment.mjs';
import { plan, reaches } from './ladder.mjs';
import { passCover } from './shared/own-geometry.mjs';
import { upload } from './shared/upload.mjs';

export function detailSettings(recipe, meta) {
  const bare = !meta.appearance || meta.appearance.quality === 'low';
  const level = plan(recipe.level, { recipe, ceiling: bare ? { skin: { step: 'plain', reason: 'the base has no skin maps' } } : {} });
  return { level, detail: Object.freeze({ ...level.parts }) };
}

// Retain the imported maps but give the close-up skin its own response at
// grazing angles. The normal and roughness maps contain the fine pore field.
// glTF skin is double-sided. Cast shadows from the far side only, otherwise
// every lit cheek shadows itself in rings at the texel size of the shadow map.
export function skinMaterial(source, detail) {
  if (!reaches(detail, 'skin', 'layered') || !source.normalMap) {
    const plain = source.clone();
    plain.shadowSide = BackSide;
    return plain;
  }
  const material = new MeshPhysicalMaterial({ shadowSide: BackSide });
  for (const name of ['name', 'map', 'roughnessMap', 'normalMap', 'roughness', 'metalness', 'side']) {
    material[name] = source[name];
  }
  material.color.copy(source.color);
  // Pores come from the skin shader. The map adds only the broad relief.
  material.normalScale.copy(source.normalScale).multiplyScalar(.45);
  material.specularIntensity = .62;
  return material;
}

// Surfaces under a film of saliva. The roughness is that of the tissue, the
// clear coat is the liquid on it. Saliva bends light almost like tissue (1.336
// against 1.4 for the lining of the mouth and 1.62 for enamel), so nearly all of
// the shine comes from its own surface. With the reflection that tissue has in
// air, a grey veil lies over gums and tongue.
const F0 = (a, b) => ((a - b) / (a + b)) ** 2, SALIVA = 1.336;
// Three.js gives every clear coat an index of 1.5.
const under = ior => ({ ior, specularIntensity: F0(ior, SALIVA) / F0(ior, 1), clearcoat: F0(SALIVA, 1) / F0(1.5, 1) });
const wet = {
  Human_teeth: { ...under(1.62), roughness: .3, clearcoatRoughness: .08 },
  Human_gums: { ...under(1.4), roughness: .42, clearcoatRoughness: .14 },
  Human_tongue: { ...under(1.4), roughness: .5, clearcoatRoughness: .3 },
  Human_throat: { ...under(1.4), roughness: .45, clearcoatRoughness: .2 },
};

export function faceMaterial(source, detail) {
  if (!reaches(detail, 'skin', 'mapped') || !Object.hasOwn(wet, source.name)) return source.clone();
  const material = new MeshPhysicalMaterial(wet[source.name]);
  for (const name of ['name', 'map', 'normalMap', 'vertexColors', 'side']) material[name] = source[name];
  material.color.copy(source.color);
  material.normalScale.copy(source.normalScale);
  return material;
}

// Edges of the head and neck that still bend by more than `least` metres. Their
// corners show in the outline of every portrait.
function bentHead({ skeleton }, eyes, least) {
  const above = skeleton.bones.map(bone => {
    for (let up = bone; up; up = up.parent) if (/^(neck|head)/.test(up.name)) return 1;
    return 0;
  });
  const p = new Vector3(), q = new Vector3(), a = new Vector3(), b = new Vector3();
  return ({ position, normal, skinIndex, skinWeight }) => {
    const share = new Float64Array(position.count);
    for (let v = 0; v < share.length; v++) for (let k = 0; k < 4; k++) share[v] += above[skinIndex.getComponent(v, k)] * skinWeight.getComponent(v, k);
    return (i, j) => {
      if (share[i] <= .3 && share[j] <= .3) return false;
      p.fromBufferAttribute(position, i);
      q.fromBufferAttribute(position, j);
      if (eyes && a.set(...(p.x > 0 ? eyes.l : eyes.r)).distanceTo(b.lerpVectors(p, q, .5)) < .043) return false;
      const sag = q.sub(p).dot(b.fromBufferAttribute(normal, j).sub(a.fromBufferAttribute(normal, i))) / 8;
      return Math.abs(sag) > least;
    };
  };
}

// Curved edge subdivision: once over the whole body or the vertices that
// `hands(i)` picks, then wherever the head still bends within an edge or
// `also(attributes)(i, j)` asks for it. `often(attributes)(i, j)` asks in every
// round, the first one too, and in one more. Keep the original vertices
// (including the attachment samples) and the existing pose basis. Project new
// midpoints using the two tangent planes, avoiding changes to the eyelid
// clearance. `common` has the attributes that all people of a base share: they
// alone are what the rounds see, so that all are divided alike.
export function* refineSkin(mesh, eyes, { all = true, hands, also, often, more = [], feet, common, least = 5e-5, passes = 2 } = {}) {
  const source = mesh.geometry, n = source.attributes.position.count, bent = bentHead(mesh, eyes, least), rounds = [];
  if (all) rounds.push(null);
  else if (hands) rounds.push(now => {
    const asked = often?.(now);
    return (a, b) => hands(a) && hands(b) || !!asked?.(a, b);
  });
  // The head comes out the same whatever is worn, and after two passes only `also` counts.
  for (let pass = 0; pass < passes; pass++) rounds.push(now => {
    const bends = pass < 2 && bent(now), asked = also?.(now, pass), low = feet?.edges(now), always = pass < 2 && often?.(now);
    return (a, b) => bends && bends(a, b) || !!asked?.(a, b) || !!low?.(a, b) || always && !!always(a, b);
  });
  if (often) rounds.push(often);
  // Last rounds for forms that are finer still.
  rounds.push(...more);
  const { geometry, edges } = yield* divide(source, eyes, rounds, feet, common);
  geometry.userData.sourceVertexCount = n;
  geometry.userData.sourceEdges = edges;
  geometry.userData.sourceIndex = source.index;
  // With the skin that clothes cover.
  geometry.userData.sourceFull = source.userData.fullIndex;
  mesh.geometry = geometry;
  let restore;
  return {
    refine() {
      if (!restore && eyes) restore = polishPose(mesh, edges, n, eyes);
    },
    update() {
      restore?.();
      restore = undefined;
    },
    dispose() {
      mesh.geometry = source;
      geometry.dispose();
    },
  };
}

// Longer by one item per edge: the mean of its two ends, or nothing for joints.
// Items are filled in order, since a later edge can end on an earlier midpoint.
function lengthen({ array, itemSize, normalized }, edges, joint = false) {
  const start = array.length, values = new array.constructor(start + edges.length / 2 * itemSize);
  values.set(array);
  if (!joint) for (let k = 0, o = start; k < edges.length; k += 2) {
    let a = edges[k] * itemSize, b = edges[k + 1] * itemSize;
    for (const end = o + itemSize; o < end; o++) values[o] = .5 * (values[a++] + values[b++]);
  }
  return new BufferAttribute(values, itemSize, normalized);
}

// Most targets of a body are only read for the table that the graphics card gets, or
// not at all. So `array` of a longer one is made when somebody asks for it, and
// `glance` gives the same without keeping it.
function lengthenLater(target, ends) {
  const { itemSize, normalized } = target, attribute = new BufferAttribute(new Float32Array(0), itemSize, normalized);
  let known = false;
  const keep = value => { known = true; Object.defineProperty(attribute, 'array', { value, writable: true, enumerable: true, configurable: true }); return value; };
  attribute.count = target.count + ends.length / 2;
  Object.defineProperty(attribute, 'array', { enumerable: true, configurable: true, get: () => keep(lengthen(target, ends).array), set: keep });
  return Object.assign(attribute, { glance: () => known ? attribute : lengthen(target, ends) });
}

// Figures of one base ask for the same midpoints. While one of them is there, the
// next takes its edges and the targets lengthened by them, up to 80 MB, as they are.
const common = [], targets = new WeakMap();
function midpoints(ends) {
  let edges;
  for (let k = common.length - 1; k >= 0; k--) {
    const known = common[k].deref();
    if (!known) common.splice(k, 1);
    else if (known.length === ends.length / 2 && known.every(([a, b], i) => a === ends[2 * i] && b === ends[2 * i + 1])) edges = known;
  }
  if (!edges) {
    edges = Array.from({ length: ends.length / 2 }, (_, k) => [ends[2 * k], ends[2 * k + 1]]);
    common.push(new WeakRef(edges));
    targets.set(edges, new WeakMap());
  }
  const made = targets.get(edges);
  return { edges, longer(target) {
    if (!made.has(target)) made.set(target, target.array instanceof Float32Array ? lengthenLater(target, ends) : lengthen(target, ends));
    return made.get(target);
  } };
}

/** Divide a triangle at the middles of its sides, those that have one. */
export function split(a, b, c, ab, bc, ca, add) {
  const parts = !!ab + !!bc + !!ca;
  if (!parts) return add(a, b, c);
  // Turn the triangle so that its divided sides come first.
  while (!ab || parts === 2 && !bc) [a, b, c, ab, bc, ca] = [b, c, a, bc, ca, ab];
  add(a, ab, parts === 3 ? ca : c);
  if (parts === 1) add(ab, b, c);
  else if (parts === 2) { add(ab, bc, c); add(ab, b, bc); }
  else { add(ab, b, bc); add(ca, bc, c); add(ab, bc, ca); }
}

// Number the midpoints of the edges in the triangles `list` from n on, all of
// them or those that `keep(a, b)` picks. Returns their ends and `cut`, which
// divides any triangles between the same n vertices to match.
function* halve(list, n, keep) {
  // The edges from each vertex to a higher one form a chain; 0 ends it.
  const first = new Int32Array(n), next = new Int32Array(list.length + 1), high = new Int32Array(list.length + 1), middle = new Int32Array(list.length + 1);
  const edges = new Uint32Array(2 * list.length);
  let known = 0, count = 0;
  function find(a, b) {
    const top = Math.max(a, b);
    let e = first[Math.min(a, b)];
    while (e && high[e] !== top) e = next[e];
    return e;
  }
  for (let k = 0; k < list.length; k++) {
    if (!(k % 32768)) yield;
    const a = list[k], b = list[k % 3 === 2 ? k - 2 : k + 1], low = Math.min(a, b);
    if (find(a, b)) continue;
    high[++known] = Math.max(a, b);
    next[known] = first[low];
    first[low] = known;
    if (keep && !keep(a, b)) continue;
    edges[2 * count] = a;
    edges[2 * count + 1] = b;
    middle[known] = n + count++;
  }
  function cut(ids) {
    const index = new Uint32Array(4 * ids.length);
    let o = 0;
    const add = (a, b, c) => { index[o++] = a; index[o++] = b; index[o++] = c; };
    for (let k = 0; k < ids.length; k += 3) {
      const a = ids[k], b = ids[k + 1], c = ids[k + 2];
      split(a, b, c, middle[find(a, b)], middle[find(b, c)], middle[find(c, a)], add);
    }
    return index.slice(0, o);
  }
  return { edges: edges.slice(0, 2 * count), cut };
}

// Split edges in rounds, each on the result of the one before. A round is null
// for all visible edges, or gives `keep(a, b)` for the attributes so far to pick
// from the whole body. Neighbouring triangles are divided to match. Hair and
// accessories fit the whole, untucked body, so that is divided along, and its
// shape decides the curve. Returns the ends of the edges too, one pair per new
// vertex. The points that the rounds see, those of `common`, are divided along.
function* divide(source, eyes, rounds, feet, common) {
  const geometry = new BufferGeometry(), { fullIndex, fullPosition } = source.userData, start = source.attributes.position.count, split = [];
  let { position, normal, skinIndex, skinWeight } = source.attributes, index = source.index.array, full = fullIndex?.array;
  let whole = fullPosition === position ? undefined : fullPosition;
  const p = new Vector3(), q = new Vector3(), aNormal = new Vector3(), bNormal = new Vector3(), centre = new Vector3();
  let seen = common?.position.count === start && (common.position !== (whole ?? position) || common.normal !== normal) ? { position: common.position, normal: common.normal } : null;
  // Puts the middle `id` of an edge where the skin is round, or on the foot.
  function bend(at, normal, id, i, j) {
    centre.fromBufferAttribute(at, id);
    if (eyes && p.set(...(centre.x > 0 ? eyes.l : eyes.r)).distanceTo(centre) < .043) return;
    if (feet?.low(at, i, j)) return void at.setXYZ(id, ...feet.middle(at, normal, i, j));
    const sag = q.fromBufferAttribute(at, j).sub(p.fromBufferAttribute(at, i)).dot(bNormal.fromBufferAttribute(normal, j).sub(aNormal.fromBufferAttribute(normal, i))) / 8;
    centre.addScaledVector(p.fromBufferAttribute(normal, id).normalize(), Math.max(-.001, Math.min(.001, sag)));
    at.setXYZ(id, centre.x, centre.y, centre.z);
  }
  for (const round of rounds) {
    const n = position.count, body = whole ?? position, keep = round?.({ position: body, normal, ...seen, skinIndex, skinWeight });
    const { edges, cut } = yield* halve(keep && full || index, n, keep), blend = skinBlender({ skinIndex, skinWeight });
    index = cut(index);
    full &&= cut(full);
    yield;
    split.push(edges);
    [position, normal] = [position, normal].map(a => lengthen(a, edges));
    [skinIndex, skinWeight] = [skinIndex, skinWeight].map(a => lengthen(a, edges, true));
    whole &&= lengthen(whole, edges);
    seen &&= { position: lengthen(seen.position, edges), normal: lengthen(seen.normal, edges) };
    for (let k = 0; k < edges.length; k += 2) {
      if (!(k % 8192)) yield;
      const i = edges[k], j = edges[k + 1], id = n + k / 2, skin = blend([[i, .5], [j, .5]]);
      for (let b = 0; b < skinIndex.itemSize && b < skin.length; b++) {
        skinIndex.setComponent(id, b, skin[b][0]);
        skinWeight.setComponent(id, b, skin[b][1]);
      }
      if (seen) bend(seen.position, seen.normal, id, i, j);
      centre.fromBufferAttribute(position, id);
      if (eyes && p.set(...(centre.x > 0 ? eyes.l : eyes.r)).distanceTo(centre) < .043) continue;
      if (feet?.low(body, i, j)) {
        const to = feet.middle(body, normal, i, j), way = to.map((v, c) => v - .5 * (body.getComponent(i, c) + body.getComponent(j, c)));
        if (whole) position.setXYZ(id, centre.x + way[0], centre.y + way[1], centre.z + way[2]);
        (whole ?? position).setXYZ(id, ...to);
        continue;
      }
      p.fromBufferAttribute(body, i);
      q.fromBufferAttribute(body, j);
      aNormal.fromBufferAttribute(normal, i);
      bNormal.fromBufferAttribute(normal, j);
      const sag = Math.max(-.001, Math.min(.001, q.sub(p).dot(bNormal.sub(aNormal)) / 8));
      p.fromBufferAttribute(normal, id).normalize();
      centre.addScaledVector(p, sag);
      position.setXYZ(id, centre.x, centre.y, centre.z);
      if (whole) whole.setXYZ(id, whole.getX(id) + sag * p.x, whole.getY(id) + sag * p.y, whole.getZ(id) + sag * p.z);
    }
  }
  // The rest takes no part in the choice, so it is lengthened once.
  const ends = new Uint32Array(split.reduce((sum, edges) => sum + edges.length, 0));
  split.reduce((o, edges) => { ends.set(edges, o); return o + edges.length; }, 0);
  const done = { position, normal, skinIndex, skinWeight };
  for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, done[name] ?? lengthen(attribute, ends, name === 'skinFold'));
  passCover(source.attributes, geometry.attributes, ends);
  geometry.morphTargetsRelative = source.morphTargetsRelative;
  yield;
  const { edges, longer } = midpoints(ends);
  for (const [name, attributes] of Object.entries(source.morphAttributes)) {
    const targets = geometry.morphAttributes[name] = [];
    for (const attribute of attributes) {
      if (!(targets.length % 8)) yield;
      targets.push(longer(attribute));
    }
  }
  geometry.setIndex(new (index.some(i => i >= 65535) ? Uint32BufferAttribute : Uint16BufferAttribute)(index, 1));
  if (full) geometry.userData.fullIndex = new Uint32BufferAttribute(full, 1);
  if (whole) geometry.userData.fullPosition = whole;
  if (geometry.attributes.skinFold) linkFolds(geometry, edges, start);
  return { geometry, edges };
}

/** Give the corners that subdivision adds the strain between their parents. It may run once for every pass. */
function linkFolds(geometry, edges, start) {
  const { skinFold } = geometry.attributes, a = skinFold.array;
  edges.forEach(([i, j], k) => {
    const o = 4 * (start + k), first = a[4 * i + 2], last = a[4 * j + 3];
    a[o] = .5 * (a[4 * i] + a[4 * j]);
    a[o + 1] = .5 * (a[4 * i + 1] + a[4 * j + 1]);
    a[o + 2] = first;
    a[o + 3] = last === first ? a[4 * j + 2] : last;
  });
}

// A posed midpoint need not land halfway between the posed endpoints when
// the two have very different weights. Restore the curve once for a still.
// Corrections are capped, leave the original samples alone and unwind on
// the next pose. The face retains its lid and attachment clearances.
function polishPose(mesh, edges, start, eyes) {
  const { position, color } = mesh.geometry.attributes;
  const original = position.array.slice(3 * start);
  // A midpoint can be the end of a later edge. By then it has been moved.
  const points = [], point = i => (points[i] ??= mesh.getVertexPosition(i, new Vector3()));
  const write = posedWriter(mesh), a = new Vector3(), b = new Vector3(), mid = new Vector3();
  const centre = new Vector3(), change = new Vector3(), left = new Vector3(...eyes.l), right = new Vector3(...eyes.r);
  const tint = color?.array.slice();
  for (const [k, [i, j]] of edges.entries()) {
    const id = start + k;
    if (mesh.geometry.userData.rounded?.has(id)) continue;
    mid.fromBufferAttribute(position, id);
    if (mid.distanceTo(mid.x > 0 ? left : right) < .13) continue;
    // Remove the bind-space curvature term before measuring the drift.
    centre.lerpVectors(a.fromBufferAttribute(position, i), b.fromBufferAttribute(position, j), .5);
    const rest = mesh.applyBoneTransform(id, centre);
    change.lerpVectors(point(i), point(j), .5).sub(mesh.getVertexPosition(id, a))
      .add(mesh.applyBoneTransform(id, mid)).sub(rest);
    if (change.lengthSq() > 1e-12) write(id, a.add(change), .00045);
  }
  upload(position);
  if (color) contactShade(mesh, color);
  return () => {
    position.array.set(original, 3 * start);
    upload(position);
    if (tint) {
      color.array.set(tint);
      color.needsUpdate = true;
    }
  };
}

// Near-contact darkening across facing folds, including a bent elbow or
// fingers curled against the palm. Reject coplanar neighbours by testing
// both outward directions. Work in the figure's own metric frame.
function contactShade(mesh, color) {
  const geometry = mesh.geometry, { index } = geometry;
  const points = new Map(), grid = new Map(), size = .016;
  const key = (x, y, z) => (x * 1024 + y) * 1024 + z;
  const dir = new Vector3(), edge = new Vector3();
  function sample(i) {
    if (points.has(i)) return points.get(i);
    const p = mesh.getVertexPosition(i, new Vector3()), n = new Vector3();
    const cell = p.toArray().map(c => Math.floor(c / size)), k = key(...cell);
    const point = { i, p, n, cell };
    points.set(i, point);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(point);
    return point;
  }
  for (let i = 0; i < index.count; i += 3) {
    const a = sample(index.getX(i)), b = sample(index.getX(i + 1)), c = sample(index.getX(i + 2));
    dir.subVectors(b.p, a.p).cross(edge.subVectors(c.p, a.p));
    a.n.add(dir);
    b.n.add(dir);
    c.n.add(dir);
  }
  for (const { n } of points.values()) n.normalize();
  for (const { i, p, n, cell: [x, y, z] } of points.values()) {
    let shade = 0;
    for (let j = x - 1; j <= x + 1; j++) for (let k = y - 1; k <= y + 1; k++) for (let l = z - 1; l <= z + 1; l++) {
      const bucket = grid.get(key(j, k, l));
      if (!bucket) continue;
      for (const q of bucket) {
        const d = dir.subVectors(q.p, p).length();
        if (d >= size || d < .0001 || n.dot(q.n) > -.3) continue;
        const facing = Math.min(dir.dot(n), -dir.dot(q.n)) / d;
        shade = Math.max(shade, (1 - d / size) * MathUtils.smoothstep(facing, .38, 1));
      }
    }
    const gain = 1 - .19 * shade;
    color.setXYZ(i, gain * color.getX(i), gain * color.getY(i), gain * color.getZ(i));
  }
  color.needsUpdate = true;
}
