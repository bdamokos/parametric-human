// The lobes of the bases end in a flat edge with a corner, seen from the front. This
// rounds them, on points that all figures of one base share.
import { BufferAttribute, MathUtils } from 'three';
import { ofBase, shareGeometry } from './geometry.mjs';

const { smoothstep } = MathUtils, { abs, exp } = Math;
const bell = (d, size) => exp(-.5 * (d / size) ** 2);

// How far a point goes, out from the head and up, in millimetres from the landmark at the front of the lobe's lower edge.
function round(x, y, z) {
  const own = smoothstep(y, -6, -2.5) * (1 - smoothstep(y, 2, 9)) * bell(Math.max(0, abs(z + 2) - 7), 3) * (1 - smoothstep(-x, 6, 10));
  return own && [.8 * own * bell(y - 1.5, 2.5) * smoothstep(x, 0, 3), own * (1.2 * bell(x + 6.5, 2) - 1.2 * bell(x - .3, 2.3))];
}

function rounded({ position, normal }, lobe) {
  const [points, normals] = [position, normal].map(from => new BufferAttribute(Float32Array.from({ length: 3 * from.count }, (_, k) => from.getComponent(k / 3 | 0, k % 3)), 3));
  const step = .1;
  for (let i = 0; i < position.count; i++) {
    const side = Math.sign(position.getX(i)), at = [abs(position.getX(i)), position.getY(i), position.getZ(i)].map((c, k) => 1000 * (c - (k ? lobe[k] : abs(lobe[0]))));
    if (at[0] < -10 || abs(at[1]) > 9 || abs(at[2]) > 20) continue;
    const move = round(...at);
    if (!move) continue;
    points.setX(i, position.getX(i) + side * move[0] / 1000);
    points.setY(i, position.getY(i) + move[1] / 1000);
    // A normal turns against the slopes of the field.
    const n = [side * normal.getX(i), normal.getY(i), normal.getZ(i)], slope = at.map((_, k) => (round(...at.map((c, j) => c + (j === k ? step : 0))) || [0, 0]).map((v, j) => (v - move[j]) / step));
    const [[a, c], [b, d], [e, f]] = slope, det = (1 + a) * (1 + d) - b * c;
    const x = ((1 + d) * n[0] - c * n[1]) / det, y = ((1 + a) * n[1] - b * n[0]) / det, z = n[2] - e * x - f * y, long = Math.hypot(x, y, z);
    normals.setXYZ(i, side * x / long, y / long, z / long);
  }
  return { position: points, normal: normals };
}

const known = new WeakMap();

/** Gives the skin of one figure the round lobes of its base until it goes. All of them share one geometry, which goes with that of the base. */
export function roundLobes(mesh, { landmarks }, own) {
  const source = mesh.geometry, { position } = source.attributes, lobe = landmarks?.ear_l?.position;
  if (!lobe) return;
  if (!known.has(source)) {
    const geometry = shareGeometry(source), shared = rounded(source.attributes, lobe);
    Object.assign(geometry.attributes, shared);
    if (source.userData.fullPosition === position) geometry.userData.fullPosition = shared.position;
    ofBase.add(geometry);
    source.addEventListener('dispose', () => geometry.dispose());
    known.set(source, geometry);
  }
  mesh.geometry = known.get(source);
  own(() => { mesh.geometry = source; });
}
