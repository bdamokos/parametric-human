import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshStandardMaterial, Vector3 } from 'three';

// Volume below a horizontal plane in an inclined cylinder. In coordinates
// normalised by radius and height, the local water depth is b - k*x.
// Integrate over the wet segment of the unit disk, clipped at the low rim.
function volume(b, k) {
  if (k < 1e-8) return b;
  const x = Math.min(1, Math.max(-1, b / k)), y = Math.sqrt(1 - x * x);
  return b * (.5 + (Math.asin(x) + x * y) / Math.PI) + k * 2 * y ** 3 / (3 * Math.PI);
}

export function liquidLevel(k, fill) {
  const rim = 1 - k;
  if (volume(rim, k) <= fill) return rim;
  if (k < 1e-8) return fill;
  let low = -k, high = rim;
  for (let i = 0; i < 22; i++) {
    const b = (low + high) / 2;
    if (volume(b, k) > fill) high = b;
    else low = b;
  }
  return (low + high) / 2;
}

// The free surface is a disk or a disk cut by a chord of the bottom.
// Only the wet arc has a side wall. All vertices are reused between seeks.
export function vesselLiquid(part, segments) {
  const { thickness, height, radius, liquid } = part;
  const r = radius - thickness - .0001, h = height - thickness;
  const geometry = new BufferGeometry(), indices = [];
  const position = new Float32BufferAttribute(new Float32Array(6 * (segments + 1)), 3);
  geometry.setAttribute('position', position);
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    if (i) indices.push(1, a + 3, a + 1, 0, a, a + 2);
  }
  geometry.setIndex(indices);
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: liquid.color, roughness: .18, side: DoubleSide, flatShading: true }));
  mesh.name = part.id + '_liquid';
  const up = new Vector3();
  function update(q, fill = liquid.fill) {
    up.set(0, 1, 0).applyQuaternion(q.clone().invert());
    mesh.visible = fill > 0 && up.y > 0;
    if (!mesh.visible) return;
    const k = Math.hypot(up.x, up.z) * r / (up.y * h);
    const b = liquidLevel(k, fill);
    const half = k > b ? Math.acos(-b / k) : Math.PI;
    const centre = Math.atan2(-up.z, -up.x);
    for (let i = 0; i <= segments; i++) {
      const t = half * (2 * i / segments - 1), dx = r * Math.cos(centre + t), dz = r * Math.sin(centre + t);
      const y = height / 2 - h;
      position.setXYZ(2 * i, dx, y, dz);
      position.setXYZ(2 * i + 1, dx, y + h * (b + k * Math.cos(t)), dz);
    }
    position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
  return { mesh, update };
}
