// Holds a small rigid part on the skin that is drawn, through expressions, poses
// and both levels of detail. Everything here is in metres.
import { Matrix4, Object3D, Ray, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { skinAtRest } from '../optics/contact.mjs';

const { skin } = contract.asset.materials;

/**
 * The fitted, unposed skin of a level, with rays against the part near a point.
 * `weight(name, now)` may give a morph target another weight than it has now.
 */
export function skinOf(figure, level, weight = (name, now) => now) {
  const mesh = figure.lod[level].find(object => object.material.name === skin);
  const { geometry, morphTargetInfluences: now = [] } = mesh, own = Array.from(now);
  for (const [name, i] of Object.entries(mesh.morphTargetDictionary ?? {})) own[i] = weight(name, now[i]);
  // What the lids do now, up to the brow, is no part of it.
  const { userData: { fullPosition = skinAtRest(geometry).position }, morphAttributes, morphTargetsRelative } = geometry;
  const points = fittedPositions({ geometry: { userData: { fullPosition }, morphAttributes, morphTargetsRelative }, morphTargetInfluences: own }), index = (geometry.userData.fullIndex ?? geometry.index).array;
  const at = i => new Vector3().fromArray(points, 3 * i);
  // The faces with a corner within `reach` of a point.
  function near(centre, reach) {
    const faces = [], far = reach * reach, { x, y, z } = centre;
    const close = i => (points[3 * i] - x) ** 2 + (points[3 * i + 1] - y) ** 2 + (points[3 * i + 2] - z) ** 2 < far;
    for (let k = 0; k < index.length; k += 3) {
      const ids = [index[k], index[k + 1], index[k + 2]];
      if (!ids.some(close)) continue;
      const corners = ids.map(at), normal = corners[1].clone().sub(corners[0]).cross(corners[2].clone().sub(corners[0]));
      if (normal.lengthSq() > 1e-24) faces.push({ ids, corners, normal: normal.normalize() });
    }
    return faces;
  }
  /** Where a point of a face lies on the flat map of the skin. */
  const flat = ({ ids, corners }, point) => {
    const { uv } = geometry.attributes, share = weights(corners, point);
    return [0, 1].map(k => ids.reduce((sum, id, i) => sum + share[i] * uv.getComponent(id, k), 0));
  };
  /** The place of these faces at a point of the flat map, as { point, normal }, or null. */
  function unfold(faces, [u, v]) {
    const { uv } = geometry.attributes;
    for (const { ids, corners, normal } of faces) {
      const [a, b, c] = ids.map(id => [uv.getX(id) - u, uv.getY(id) - v]), area = (p, q) => p[0] * q[1] - p[1] * q[0], parts = [area(b, c), area(c, a), area(a, b)], all = parts[0] + parts[1] + parts[2];
      if (!all || parts.some(part => part / all < -1e-4)) continue;
      return { point: corners.reduce((sum, corner, i) => sum.addScaledVector(corner, parts[i] / all), new Vector3()), normal };
    }
    return null;
  }
  return { mesh, points, index, at, near, flat, unfold };
}

const ray = new Ray();
/** Where a ray meets faces, nearest first, as { point, distance, face }. */
export function cast(faces, origin, direction, limit = Infinity) {
  ray.origin.copy(origin);
  ray.direction.copy(direction).normalize();
  const hits = [];
  for (const face of faces) {
    const point = ray.intersectTriangle(...face.corners, false, new Vector3());
    if (point) hits.push({ point, face, distance: point.distanceTo(origin) });
  }
  return hits.filter(hit => hit.distance < limit).sort((a, b) => a.distance - b.distance);
}

/** The mean direction of the skin round a point, of the faces on its own side. */
export function slope(faces, point, normal, reach = .003) {
  const sum = new Vector3(), middle = new Vector3();
  for (const { corners, normal: n } of faces) {
    if (n.dot(normal) < .2) continue;
    middle.copy(corners[0]).add(corners[1]).add(corners[2]).divideScalar(3);
    sum.addScaledVector(n, n.dot(normal) * Math.exp(-middle.distanceToSquared(point) / (reach * reach)));
  }
  return sum.lengthSq() ? sum.normalize() : normal.clone();
}

/** The shares of the corners of a triangle in a point on it. */
export function weights([a, b, c], p) {
  const u = b.clone().sub(a), v = c.clone().sub(a), w = p.clone().sub(a);
  const uu = u.dot(u), uv = u.dot(v), vv = v.dot(v), wu = w.dot(u), wv = w.dot(v), d = uu * vv - uv * uv;
  const s = (vv * wu - uv * wv) / d, t = (uu * wv - uv * wu) / d;
  return [1 - s - t, s, t];
}

// The place of an end on one level: its triangle, and up to eight vertices round
// it that give the slope of the skin, so that one facet can't shake the part.
function hold(surface, { point, normal }, level) {
  const { mesh, near } = surface;
  let faces = near(point, .006), best;
  if (faces.length < 24) faces = near(point, .025);
  if (level) {
    // The coarse skin lies elsewhere. Take what is in front or behind, or else the nearest.
    const start = point.clone().addScaledVector(normal, .02), facing = faces.filter(face => face.normal.dot(normal) > .1);
    best = cast(facing, start, normal.clone().negate(), .04).sort((a, b) => Math.abs(a.distance - .02) - Math.abs(b.distance - .02))[0];
  } else best = cast(faces, point.clone().addScaledVector(normal, .001), normal.clone().negate(), .003).filter(hit => hit.face.normal.dot(normal) > -.2)[0];
  if (!best) {
    let least = Infinity;
    for (const face of faces) face.corners.forEach((corner, i) => {
      const d = corner.distanceToSquared(point) + (face.normal.dot(normal) < 0 ? 1 : 0);
      if (d < least) [least, best] = [d, { point: corner.clone(), face, share: [0, 1, 2].map(k => +(k === i)) }];
    });
  }
  const share = best.share ?? weights(best.face.corners, best.point), across = new Vector3(Math.abs(normal.y) < .8 ? 0 : 1, Math.abs(normal.y) < .8 ? 1 : 0, 0).cross(normal).normalize(), up = normal.clone().cross(across);
  const sectors = [], seen = new Set(), wanted = level ? .008 : .003;
  for (const face of faces) if (face.normal.dot(normal) > .3) face.ids.forEach((id, i) => {
    if (seen.has(id)) return;
    seen.add(id);
    const d = face.corners[i].clone().sub(best.point), x = d.dot(across), y = d.dot(up), r = Math.hypot(x, y);
    if (r < wanted / 4 || Math.abs(d.dot(normal)) > r) return;
    const angle = Math.atan2(y, x), sector = Math.floor((angle / Math.PI + 1) * 3.9999), off = Math.abs(r - wanted);
    if (!(sectors[sector]?.off <= off)) sectors[sector] = { id, off, cos: Math.cos(angle), sin: Math.sin(angle) };
  });
  return { mesh, point: best.point, ids: best.face.ids, share, ring: sectors.filter(Boolean) };
}

const p = new Vector3(), centre = new Vector3(), u = new Vector3(), v = new Vector3(), n = new Vector3(), first = new Vector3(), basis = new Matrix4(), other = new Matrix4(), local = new Matrix4();
const read = (mesh, id, to) => mesh.getVertexPosition(id, p).applyMatrix4(to);

// The posed ends as one frame. With two ends the part lies halfway, along both.
function frame(ends, to, out, target) {
  centre.set(0, 0, 0);
  u.set(0, 0, 0);
  v.set(0, 0, 0);
  n.set(0, 0, 0);
  ends.forEach((end, e) => {
    out.set(0, 0, 0);
    end.ids.forEach((id, i) => { if (end.share[i]) out.addScaledVector(read(end.mesh, id, to), end.share[i]); });
    if (!e) first.copy(out);
    centre.addScaledVector(out, 1 / ends.length);
    u.set(0, 0, 0);
    v.set(0, 0, 0);
    for (const { id, cos, sin } of end.ring) {
      read(end.mesh, id, to).sub(out);
      u.addScaledVector(p, cos);
      v.addScaledVector(p, sin);
    }
    n.add(v.copy(p.crossVectors(u, v)).normalize());
  });
  if (ends.length > 1) u.copy(first).sub(centre);
  u.normalize();
  // The line between two ends counts more than the slope at them.
  if (ends.length > 1) n.addScaledVector(u, -n.dot(u)).normalize();
  else u.addScaledVector(n.normalize(), -u.dot(n)).normalize();
  return target.makeBasis(u, v.crossVectors(n, u), n).setPosition(centre);
}

/**
 * An Object3D under `parent` that stays on the skin. `site` has one or two
 * `ends`, each { point, normal } on the detailed skin at rest, and `frame`, the
 * Matrix4 of the part at rest with its origin at the end or halfway between two.
 * `surfaces` are the skins of both levels from skinOf.
 */
export function createAnchor(parent, name, site, surfaces) {
  const object = new Object3D(), identity = new Matrix4(), out = new Vector3();
  object.name = name;
  object.matrixAutoUpdate = false;
  parent.add(object);
  const levels = surfaces.map((surface, level) => {
    const ends = site.ends.map(end => hold(surface, end, level));
    // At rest, the frame of the vertices as they are without a pose.
    const still = ends.map(end => ({ ...end, mesh: { getVertexPosition: (id, target) => target.fromArray(surface.points, 3 * id) } }));
    const turn = frame(still, identity, out, new Matrix4()).setPosition(0, 0, 0).invert();
    return { ends, turn: turn.multiply(site.frame.clone().setPosition(0, 0, 0)) };
  });
  /** Bring the part to where the skin of a level is now. */
  function follow(level) {
    const { ends, turn } = levels[level];
    local.copy(parent.matrixWorld).invert().multiply(ends[0].mesh.matrixWorld);
    object.matrix.copy(frame(ends, local, out, basis)).multiply(other.copy(turn));
    object.matrixWorldNeedsUpdate = true;
    object.updateMatrixWorld(true);
  }
  return { object, levels, follow };
}
