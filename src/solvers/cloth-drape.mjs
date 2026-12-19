// Static collision snapshots and a world-space cloth solver for Three.js.
import { Box3, MathUtils, Matrix3, Ray, Triangle, Vector3 } from 'three';
import { clothSystem, finite, vector as vec } from '../shared/cloth.mjs';

const point = o => o.getWorldPosition(new Vector3());
const up = new Vector3(0, 1, 0);
const { clamp, lerp } = MathUtils;

// Static collision snapshots. contact returns signed distance and writes
// an outward unit normal. hits tests the whole face, including its interior.
function planeCollider(normal, constant) {
  const axis = vec(normal);
  if (!axis.lengthSq() || !Number.isFinite(constant)) throw RangeError('Invalid plane');
  constant /= axis.length();
  axis.normalize();
  return { type: 'plane', contact(p, n) { n.copy(axis); return axis.dot(p) + constant; },
    hits: t => Math.min(axis.dot(t.a), axis.dot(t.b), axis.dot(t.c)) + constant < 0 };
}

function boxCollider(box) {
  const bounds = new Box3(vec(box.min ?? box[0]), vec(box.max ?? box[1]));
  if (bounds.isEmpty()) throw RangeError('Empty support');
  const centre = bounds.getCenter(new Vector3()), half = bounds.getSize(new Vector3()).multiplyScalar(.5);
  return { type: 'box', bounds, hits: t => bounds.intersectsTriangle(t),
    contact(p, n) {
      bounds.clampPoint(p, n).sub(p);
      const d = n.length();
      if (d) { n.divideScalar(-d); return d; }
      let depth = Infinity, side = 0;
      for (let i = 0; i < 3; i++) {
        const offset = p.getComponent(i) - centre.getComponent(i);
        const gap = half.getComponent(i) - Math.abs(offset);
        if (gap < depth) { depth = gap; side = i; }
      }
      n.set(0, 0, 0).setComponent(side, p.getComponent(side) < centre.getComponent(side) ? -1 : 1);
      return -depth;
    } };
}

// Squared distance between a capsule's axis and a triangle edge.
function edgeDistanceSq(a, u, b, c) {
  const v = c.clone().sub(b), w = a.clone().sub(b);
  const uu = u.lengthSq(), uv = u.dot(v), vv = v.lengthSq(), uw = u.dot(w), vw = v.dot(w);
  const det = uu * vv - uv * uv;
  let s = det > 0 ? clamp((uv * vw - vv * uw) / det, 0, 1) : 0;
  const t = vv ? clamp((vw + s * uv) / vv, 0, 1) : 0;
  if (uu) s = clamp((t * uv - uw) / uu, 0, 1);
  return w.addScaledVector(u, s).addScaledVector(v, -t).lengthSq();
}

function crosses(a, b, t, ray, hit) {
  ray.origin.copy(a);
  ray.direction.subVectors(b, a).normalize();
  return ray.intersectTriangle(t.a, t.b, t.c, false, hit) && hit.distanceToSquared(a) <= a.distanceToSquared(b);
}

function capsuleCollider({ a, b = a, radius }) {
  if (!(radius > 0 && Number.isFinite(radius))) throw RangeError('Expected positive capsule radius');
  a = vec(a); b = vec(b);
  const axis = b.clone().sub(a), len = axis.lengthSq(), hit = new Vector3(), ray = new Ray();
  const bounds = new Box3().setFromPoints([a, b]).expandByScalar(radius);
  return { type: 'capsule', bounds,
    contact(p, n) {
      n.subVectors(p, a);
      if (len) n.addScaledVector(axis, -clamp(n.dot(axis) / len, 0, 1));
      const d = n.length();
      if (!d) {
        n.crossVectors(axis, up);
        if (!n.lengthSq()) n.set(1, 0, 0);
      }
      n.normalize();
      return d - radius;
    },
    hits(t) {
      if (!bounds.intersectsTriangle(t)) return false;
      if (crosses(a, b, t, ray, hit)) return true;
      return Math.min(t.closestPointToPoint(a, hit).distanceToSquared(a),
        t.closestPointToPoint(b, hit).distanceToSquared(b),
        edgeDistanceSq(a, axis, t.a, t.b), edgeDistanceSq(a, axis, t.b, t.c),
        edgeDistanceSq(a, axis, t.c, t.a)) < radius * radius;
    } };
}

// Split on the longest axis, in place. Indices into the triangles are local
// to this snapshot. No acceleration structure is attached to the source mesh.
function tree(faces, start = 0, end = faces.length) {
  const bounds = new Box3();
  for (let i = start; i < end; i++) {
    const { a, b, c } = faces[i];
    bounds.expandByPoint(a).expandByPoint(b).expandByPoint(c);
  }
  if (end - start <= 8) return { bounds, start, end };
  const extent = bounds.getSize(new Vector3()), centre = bounds.getCenter(new Vector3());
  const axis = extent.x > extent.y ? (extent.x > extent.z ? 'x' : 'z') : (extent.y > extent.z ? 'y' : 'z');
  let mid = start;
  for (let i = start; i < end; i++) {
    const t = faces[i];
    if (t.a[axis] + t.b[axis] + t.c[axis] < 3 * centre[axis]) {
      faces[i] = faces[mid]; faces[mid++] = t;
    }
  }
  if (mid === start || mid === end) mid = (start + end) >> 1;
  return { bounds, left: tree(faces, start, mid), right: tree(faces, mid, end) };
}

function boxDistanceSq({ min, max }, p) {
  const dx = Math.max(0, min.x - p.x, p.x - max.x);
  const dy = Math.max(0, min.y - p.y, p.y - max.y);
  const dz = Math.max(0, min.z - p.z, p.z - max.z);
  return dx * dx + dy * dy + dz * dz;
}

function surfaceCollider(meshes) {
  const faces = [];
  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
    const { attributes, index, drawRange } = mesh.geometry;
    const points = [], flip = mesh.matrixWorld.determinant() < 0;
    function corner(k) {
      const i = index ? index.getX(k) : k;
      if (!points[i]) {
        points[i] = finite(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
      }
      return points[i];
    }
    const end = Math.min((index ?? attributes.position).count, drawRange.start + drawRange.count);
    for (let k = drawRange.start; k + 2 < end; k += 3) {
      const t = new Triangle(corner(k), corner(k + (flip ? 2 : 1)), corner(k + (flip ? 1 : 2)));
      if (t.getArea() > 1e-14) faces.push(t);
    }
  }
  if (!faces.length) throw Error('Empty collider surface');
  const root = tree(faces), q = new Vector3(), closest = new Vector3(), ray = new Ray();
  let best, face;
  function search(node, p) {
    if (node.left) {
      const l = boxDistanceSq(node.left.bounds, p), r = boxDistanceSq(node.right.bounds, p);
      if (Math.min(l, r) < best) search(l < r ? node.left : node.right, p);
      if (Math.max(l, r) < best) search(l < r ? node.right : node.left, p);
      return;
    }
    for (let i = node.start; i < node.end; i++) {
      const t = faces[i], d = t.closestPointToPoint(p, q).distanceToSquared(p);
      if (d < best) { best = d; closest.copy(q); face = t; }
    }
  }
  function intersects(node, t, box) {
    if (!node.bounds.intersectsBox(box)) return false;
    if (node.left) return intersects(node.left, t, box) || intersects(node.right, t, box);
    for (let i = node.start; i < node.end; i++) {
      const f = faces[i];
      if (crosses(t.a, t.b, f, ray, q) || crosses(t.b, t.c, f, ray, q) || crosses(t.c, t.a, f, ray, q)
        || crosses(f.a, f.b, t, ray, q) || crosses(f.b, f.c, t, ray, q) || crosses(f.c, f.a, t, ray, q)) return true;
    }
    return false;
  }
  return { type: 'surface', bounds: root.bounds, triangles: faces.length,
    contact(p, n, limit = Infinity) {
      best = limit * limit; face = null;
      search(root, p);
      if (!face) return Infinity;
      face.getNormal(n);
      q.subVectors(p, closest);
      const sign = q.dot(n) < -1e-10 ? -1 : 1;
      if (best > 1e-18) n.copy(q).normalize().multiplyScalar(sign);
      return Math.sqrt(best) * sign;
    },
    hits: t => intersects(root, t, new Box3().setFromPoints([t.a, t.b, t.c])) };
}

// A Three.Skeleton has no back-pointer to its skins. Look for bound meshes
// under its common scene root, or accept explicit surfaces for detached rigs.
function rigParts(rig, { boneMap = {}, surfaces } = {}) {
  const source = rig?.skeleton ?? rig;
  const bones = Array.isArray(source?.bones) ? Object.fromEntries(source.bones.map(b => [b.name, b]))
    : source?.bones ?? source ?? {};
  const joints = {};
  for (const [k, bone] of Object.entries({ ...bones, ...boneMap })) {
    const obj = typeof bone === 'string' ? bones[bone] : bone;
    if (obj?.isBone) joints[k] = point(obj);
  }
  if (!surfaces) {
    let list = rig?.lod?.[0];
    if (!list) {
      list = [];
      let root = source?.bones?.[0];
      while (root?.parent) root = root.parent;
      root?.traverse(o => { if (o.isSkinnedMesh && o.skeleton === source && o.visible) list.push(o); });
      if (!list.length && rig?.isMesh) list.push(rig);
    }
    const skin = list.filter(m => m.material?.userData?.surface === 'skin' || /_skin(_lod1)?$/.test(m.material?.name));
    surfaces = skin.length ? skin : list.filter(m => m.isSkinnedMesh);
  }
  return { joints, surfaces };
}

function boneCapsules(j, skin) {
  const result = [];
  const scale = j.thigh_l && j.calf_l ? j.thigh_l.distanceTo(j.calf_l) / .41 : 1;
  const link = (a, b, radius) => {
    if (!j[a] || !j[b]) return;
    let r = radius * scale;
    if (skin) {
      // Keep the coarse guards inside the posed envelope. Spinal joints
      // can be much closer to the back than the front of a narrow torso.
      const p = new Vector3(), n = new Vector3();
      for (let k = 0; k <= 8; k++) {
        p.copy(j[a]).lerp(j[b], k / 8);
        r = Math.min(r, -skin.contact(p, n) * .85);
      }
    }
    if (r > .002) result.push(capsuleCollider({ a: j[a], b: j[b], radius: r }));
  };
  link('thigh_l', 'thigh_r', .095);
  link('pelvis', 'spine_03', .095);
  link('spine_03', 'neck_01', .09);
  link('upperarm_l', 'upperarm_r', .064);
  link('neck_01', 'head', .055);
  link('head', 'head', .095);
  for (const s of ['_l', '_r']) {
    link('thigh' + s, 'calf' + s, .071);
    link('calf' + s, 'foot' + s, .044);
    link('upperarm' + s, 'lowerarm' + s, .045);
    link('lowerarm' + s, 'hand' + s, .036);
    link('hand' + s, 'middle_01' + s, .029);
    link('foot' + s, 'ball' + s, .04);
  }
  return result;
}

export function extractClothColliders(rig, options = {}) {
  const { floorY, boxes = [], planes = [], capsules = [], furniture = [] } = options;
  const { joints, surfaces } = rigParts(rig, options);
  const result = [];
  if (surfaces.length) result.push({ ...surfaceCollider(surfaces), body: true });
  if (options.bones !== false) result.push(...boneCapsules(joints, result[0]));
  if (floorY != null) result.push(planeCollider(up, -floorY));
  for (const p of planes) result.push(planeCollider(p.normal, p.constant ?? 0));
  for (const b of boxes) result.push(boxCollider(b));
  for (const c of capsules) result.push(capsuleCollider(c));
  for (const m of furniture) result.push(surfaceCollider([m]));
  return result;
}

// Cache local separating planes for the inner XPBD sweeps. The free-space
// radius follows the distance bound. Refresh near the boundary after 1 mm.
function contactKernel(colliders, margin, friction) {
  const n = new Vector3(), slip = new Vector3();
  const near = margin + .04;
  return function project(particle, initial = false) {
    const { p, old } = particle;
    if (!particle.region || p.distanceToSquared(particle.region) > .03 ** 2) {
      particle.region = p.clone();
      particle.nearby = [];
      for (let i = 0; i < colliders.length; i++) {
        const { bounds } = colliders[i];
        if (!bounds || boxDistanceSq(bounds, p) < (near + .03) ** 2) particle.nearby.push(i);
      }
    }
    for (const i of particle.nearby) {
      const shape = colliders[i];
      if (shape.bounds && boxDistanceSq(shape.bounds, p) > near * near) continue;
      let d;
      if (shape.type === 'surface') {
        const cache = (particle.contacts ??= [])[i] ??= { origin: new Vector3(), normal: new Vector3(), radiusSq: -1 };
        if (p.distanceToSquared(cache.origin) > cache.radiusSq) {
          const dist = shape.contact(p, cache.normal, initial && shape.bounds.containsPoint(p) ? Infinity : near);
          cache.origin.copy(p);
          cache.gap = Math.min(dist, near);
          cache.radiusSq = Math.max(.001, cache.gap - margin) ** 2;
        }
        n.copy(cache.normal);
        d = cache.gap + slip.subVectors(p, cache.origin).dot(n);
      } else d = shape.contact(p, n);
      if (d >= margin) continue;
      p.addScaledVector(n, margin - d);
      if (!friction) continue;
      slip.subVectors(p, old);
      slip.addScaledVector(n, -slip.dot(n));
      p.addScaledVector(slip, -Math.min(1, friction * (margin - d) / (slip.length() + 1e-12)));
    }
  };
}

/** Bake a static mesh or a relative morph between two matching cloth meshes. */
export function bakeCloth(mesh, base = null, name = 'Drape') {
  const out = (base ?? mesh).clone();
  out.geometry = out.geometry.clone();
  if (base) {
    const g = out.geometry, target = mesh.geometry;
    if (!g.index || !target.index || g.index.count !== target.index.count
      || g.index.array.some((i, k) => target.index.getX(k) !== i)
      || g.attributes.position.count !== target.attributes.position.count) throw Error('Mismatched cloth topology');
    if (!g.attributes.normal) g.computeVertexNormals();
    // A standalone pattern may only have positions. Compute its normals
    // on a copy so baking never changes either source geometry.
    const shape = target.attributes.normal ? target : target.clone();
    if (!shape.attributes.normal) shape.computeVertexNormals();
    g.morphTargetsRelative = true;
    for (const key of ['position', 'normal']) {
      const attr = shape.attributes[key].clone(), rest = g.attributes[key];
      for (let i = 0; i < attr.count; i++) attr.setXYZ(i,
        attr.getX(i) - rest.getX(i), attr.getY(i) - rest.getY(i), attr.getZ(i) - rest.getZ(i));
      attr.name = name;
      g.morphAttributes[key] = [attr];
    }
    out.updateMorphTargets();
    g.computeBoundingBox(); g.computeBoundingSphere();
  }
  return out;
}

/** Fixed time step. Positions are written back to the supplied mesh in local space. */
export function createClothSim(mesh, config = {}) {
  const { layers = [], colliders = [], margin = .007, friction = .4, frames = 90, polish = 0 } = config;
  if (!mesh?.isMesh || mesh.isSkinnedMesh || mesh.isInstancedMesh || mesh.morphTargetInfluences?.length)
    throw TypeError('Provide a static Three mesh for cloth');
  if (![margin, friction].every(Number.isFinite) || margin <= 0 || friction < 0 ||
      !Number.isInteger(frames) || frames < 1 || !Number.isInteger(polish) || polish < 0) throw RangeError('Invalid cloth settings');
  mesh.updateWorldMatrix(true, false);
  if (!mesh.matrixWorld.determinant()) throw RangeError('Singular cloth transform');
  const { geometry } = mesh, { position } = geometry.attributes;
  const points = Array.from({ length: position.count }, (_, i) =>
    new Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld));
  const project = colliders.length ? contactKernel(colliders, margin, friction) : null;
  const system = clothSystem(points, geometry.index?.array, config, project, layers.length ? separate : null);
  const { particles, edges, hinges, hinge } = system;
  // One-sided contact between nearby layers of a wrap. Each inner vertex
  // supports a curved patch, tapering away in both tangent directions.
  const overlaps = layers.map(({ outer, inner, normal, gap }) => {
    const n = vec(normal);
    if (!Number.isInteger(outer) || !Number.isInteger(inner) || outer === inner ||
        !particles[outer] || !particles[inner] || !n.lengthSq() ||
        !Number.isFinite(gap) || gap <= 0) throw RangeError('Invalid cloth layer');
    return { a: particles[outer], b: particles[inner], n: n.normalize(), gap };
  });
  function separate() {
    for (const { a, b, n, gap } of overlaps) {
      const d2 = temp.subVectors(a.p, b.p).lengthSq();
      if (d2 > .055 ** 2) continue;
      const d = n.dot(temp);
      const error = gap - d - (d2 - d * d) / .088;
      if (error <= 0 || !(a.w + b.w)) continue;
      const impulse = error / (a.w + b.w);
      a.p.addScaledVector(n, a.w * impulse);
      b.p.addScaledVector(n, -b.w * impulse);
    }
  }
  const local = mesh.matrixWorld.clone().invert(), temp = new Vector3();
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  let frame = 0;
  function write() {
    const attr = geometry.attributes.position;
    particles.forEach(({ p }, i) => {
      finite(temp.copy(p).applyMatrix4(local));
      attr.setXYZ(i, temp.x, temp.y, temp.z);
    });
    attr.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  }
  function relax() {
    // Accelerated projected gradient on sum((length - rest)² / rest).
    // Dividing by each node's sum of weights preconditions short edges.
    // Mid-edge probes share contact impulses between both vertices.
    for (const q of particles) {
      q.prev = q.p.clone();
      q.gradient = new Vector3();
      q.sum = 0;
    }
    for (const e of edges) {
      e.weight = 1 / e.length;
      e.a.sum += e.weight;
      e.b.sum += e.weight;
    }
    const probes = colliders.length ? edges.map(({ a, b }) =>
      ({ a, b, p: new Vector3(), old: new Vector3(), contacts: [] })) : [];
    const probe = contactKernel(colliders, margin * .74, 0), correct = contactKernel(colliders, margin, 0);
    const fold = { rest: 0, lambda: 0 };
    for (let k = 0; k < polish; k++) {
      for (const q of particles) {
        const { p, prev, gradient } = q;
        temp.copy(p);
        p.lerp(prev, -Math.min(.97, k / (k + 3)));
        prev.copy(temp);
        gradient.set(0, 0, 0);
      }
      for (const e of edges) {
        temp.subVectors(e.a.p, e.b.p);
        const len = temp.length();
        if (!len) continue;
        const dl = e.weight * (e.length - len) / len;
        e.a.gradient.addScaledVector(temp, dl);
        e.b.gradient.addScaledVector(temp, -dl);
      }
      for (const q of particles) if (q.w) q.p.addScaledVector(q.gradient, .6 / q.sum);
      separate();
      if (k % 4 !== 0 && k !== polish - 1) continue;
      // Keep neighbouring faces on the same side of a fully folded hinge.
      for (const h of hinges) {
        const angle = hinge(h.edge);
        if (Math.abs(angle) > 1.7) {
          fold.rest = lerp(angle, 1.7 * Math.sign(angle), .12);
          hinge(h.edge, fold, 0);
        }
      }
      for (const q of probes) {
        const { a, b, p, old } = q;
        if (!a.w && !b.w) continue;
        old.copy(a.p).lerp(b.p, .5);
        p.copy(old);
        probe(q);
        p.sub(old);
        a.p.addScaledVector(p, 2 * a.w / (a.w + b.w));
        b.p.addScaledVector(p, 2 * b.w / (a.w + b.w));
      }
      for (const item of particles) if (item.w) correct(item);
    }
    for (const q of particles) q.v.set(0, 0, 0);
  }
  function advance(count, finish) {
    if (!Number.isInteger(count) || count < 1) throw RangeError('Expected positive frame count');
    let displacement;
    for (let i = 0; i < count; i++) {
      displacement = system.step(frame);
      frame++;
    }
    if (finish && polish) relax();
    write();
    return { frame, displacement };
  }
  function measure() {
    // Re-read Float32 export positions. No cached normals or contact planes.
    const positions = particles.map((_, i) => finite(new Vector3()
      .fromBufferAttribute(geometry.attributes.position, i).applyMatrix4(mesh.matrixWorld)));
    let maxStretch = 0, maxCompression = 0, maxDepth = 0, penetrations = 0, intersections = 0;
    let minArea = Infinity, inverted = 0;
    const byType = {}, n = new Vector3(), normal = new Vector3();
    const transform = new Matrix3().getNormalMatrix(mesh.matrixWorld);
    if (mesh.matrixWorld.determinant() < 0) transform.multiplyScalar(-1);
    for (const p of positions) {
      let depth = 0;
      for (const c of colliders) {
        if (c.bounds && !c.bounds.containsPoint(p)) continue;
        depth = Math.max(depth, -c.contact(p, n));
      }
      if (depth > .0005) penetrations++;
      maxDepth = Math.max(maxDepth, depth);
    }
    const ids = geometry.index.array;
    const lookup = new Map(particles.map((p, i) => [p, i]));
    for (const { a, b, length } of edges) {
      const strain = positions[lookup.get(a)].distanceTo(positions[lookup.get(b)]) / length - 1;
      maxStretch = Math.max(maxStretch, strain); maxCompression = Math.max(maxCompression, -strain);
    }
    for (let i = 0; i < ids.length; i += 3) {
      const a = ids[i], b = ids[i + 1], c = ids[i + 2];
      const face = new Triangle(positions[a], positions[b], positions[c]);
      minArea = Math.min(minArea, face.getArea());
      face.getNormal(n);
      normal.set(0, 0, 0);
      for (const j of [a, b, c]) normal.add(temp.fromBufferAttribute(geometry.attributes.normal, j));
      if (n.dot(normal.applyNormalMatrix(transform)) <= 0) inverted++;
      for (const shape of colliders) if (shape.hits(face)) {
        intersections++;
        byType[shape.type] = (byType[shape.type] ?? 0) + 1;
      }
    }
    return { maxStretch, maxCompression, maxDepth, penetrations, intersections, byType, minArea, inverted };
  }
  return {
    mesh, colliders, measure,
    step: () => advance(1, false),
    settle: (count = frames) => advance(count, true),
    bake: (base, name) => bakeCloth(mesh, base, name),
  };
}
