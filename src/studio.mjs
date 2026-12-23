// A small lighting rig for a figure facing +Z. Position and rotate the group
// as one object. No renderer, environment texture or global scene is needed.
import { DirectionalLight, Group, HemisphereLight, MathUtils, Vector3 } from 'three';
import { posedWriter } from './garment.mjs';
import { upload } from './shared/upload.mjs';

export function createStudioLights({ shadows = true } = {}) {
  const rig = new Group();
  rig.name = 'Studio';
  function light(name, tint, power, x, y, z) {
    const lamp = new DirectionalLight(tint, power);
    lamp.name = name;
    lamp.position.set(x, y + 1, z);
    lamp.target.position.y = 1;
    rig.add(lamp, lamp.target);
    return lamp;
  }
  const key = light('Key', 0xffecdf, 2.45, -2.1, 2.4, 1.4);
  key.castShadow = shadows;
  Object.assign(key.shadow.camera, { left: -1.6, right: 1.6, bottom: -1.6, top: 1.6, near: .1, far: 7 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.mapSize.set(2048, 2048);
  // Two texels of the 3.2 m frustum. Cloth is a double-sided sheet and needs it.
  key.shadow.normalBias = .0032;
  // A lamp of some size: the shadow of the nose or the jaw ends in a few
  // millimetres of half light, not in a line across the cheek.
  key.shadow.radius = 3;
  light('Fill', 0xd4eafa, 1.1, 2, .6, 1.6);
  light('Rim', 0xe7f5ff, 2.15, 1.1, 1.35, -1.4);
  rig.add(new HemisphereLight(0xfff9f4, 0x726459, .83));
  rig.dispose = () => {
    rig.removeFromParent();
    for (const child of rig.children) child.shadow?.dispose();
  };
  return rig;
}

// A posed midpoint need not land halfway between the posed endpoints when
// the two have very different weights. Restore the curve once for a still.
// Corrections are capped, leave the original samples alone and unwind on
// the next pose. The face retains its lid and attachment clearances.
export function polishPose(mesh, edges, start, eyes) {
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
    if (change.lengthSq() > 1e-12) write(id, mid.add(change), .00045);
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
