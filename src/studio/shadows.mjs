// Shadows of a close picture. The map of a lamp covers a whole person, a millimetre
// and a half to a texel. When only a face or a hand is in the picture, the same map can
// cover that alone.
import { Raycaster, Vector2, Vector3 } from 'three';

const MARGIN = .06;

/** Points on the drawn surfaces of `things`, as they are posed now. */
export function* posedPoints(things, apart = 600) {
  const at = new Vector3();
  for (const mesh of things) {
    const { position } = mesh.geometry.attributes, step = Math.max(1, Math.floor(position.count / apart));
    for (let i = 0; i < position.count; i += step) yield mesh.getVertexPosition(i, at).applyMatrix4(mesh.matrixWorld);
  }
}

/** Whether the camera sees the floor at height `level` within `radius` of `centre`. */
export function seesFloor(camera, centre, level, radius) {
  const ray = new Raycaster(), at = new Vector2(), hit = new Vector3();
  for (const x of [-1, 0, 1]) for (const y of [-1, -.5, 0, .5]) {
    ray.setFromCamera(at.set(x, y), camera);
    const { origin, direction } = ray.ray, far = (level - origin.y) / direction.y;
    if (!(far > 0)) continue;
    hit.copy(origin).addScaledVector(direction, far).sub(centre);
    if (Math.hypot(hit.x, hit.z) < radius) return true;
  }
  return false;
}

/**
 * The part of the map of a directional light that a close picture needs: the
 * edges for `light.shadow.camera` and its width `span` in metres, or null if
 * the whole map is needed. Whatever stands between lamp and picture still
 * throws its shadow, also from outside the frame.
 */
export function closeShadow(light, camera, things, { floor = null, most = 1.3 } = {}) {
  const { shadow } = light, now = shadow.camera;
  if (floor && seesFloor(camera, floor.centre, floor.level, floor.radius)) return null;
  const to = new Vector3().setFromMatrixPosition(light.matrixWorld).sub(new Vector3().setFromMatrixPosition(light.target.matrixWorld)).normalize();
  const side = new Vector3().crossVectors(now.up, to).normalize(), up = new Vector3().crossVectors(to, side), eye = new Vector3().setFromMatrixPosition(light.matrixWorld);
  const seen = new Vector3(), low = [Infinity, Infinity], high = [-Infinity, -Infinity];
  for (const p of posedPoints(things)) {
    seen.copy(p).project(camera);
    if (Math.abs(seen.x) > 1.15 || Math.abs(seen.y) > 1.15 || Math.abs(seen.z) > 1) continue;
    p.sub(eye);
    [p.dot(side), p.dot(up)].forEach((v, k) => {
      low[k] = Math.min(low[k], v);
      high[k] = Math.max(high[k], v);
    });
  }
  const span = Math.max(high[0] - low[0], high[1] - low[1]) + 2 * MARGIN;
  if (!(span > 0) || span > most || span >= now.right - now.left) return null;
  const [x, y] = [0, 1].map(k => (low[k] + high[k]) / 2);
  return { span, left: x - span / 2, right: x + span / 2, bottom: y - span / 2, top: y + span / 2 };
}
