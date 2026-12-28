// Treats are centred on the scoop or candy. The handle runs down local Y.
// Dimensions in metres. Only the handle and the smooth tasting surface are
// needed for contact, independently of the material or decoration.
import { Color, CylinderGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, SphereGeometry, TorusGeometry, Vector3 } from 'three';

function length(value, low, high, name) {
  if (!Number.isFinite(value) || value < low || value > high) throw RangeError(`Expected ${name} between ${low} and ${high} metres`);
  return value;
}

function treat(kind, radius, depth, handle) {
  const root = new Group();
  root.name = kind;
  function add(name, geometry, material) {
    const mesh = new Mesh(geometry, new MeshStandardMaterial(material));
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
  }
  // Support of an ellipsoid in a given direction, including a flat sweet.
  function surface(normal) {
    const p = normal.clone().multiply(new Vector3(radius, radius, depth));
    if (!(p.lengthSq() > 0) || !Number.isFinite(p.lengthSq())) throw RangeError('Expected a surface normal');
    return p.normalize().multiply(new Vector3(radius, radius, depth));
  }
  function dispose() {
    root.removeFromParent();
    for (const mesh of root.children) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
  return { add, item: { kind, root, handle, radius, depth, surface, dispose } };
}

function tint(geometry, colour) {
  const { position } = geometry.attributes, rgb = [], p = new Vector3();
  for (let i = 0; i < position.count; i++) colour(p.fromBufferAttribute(position, i)).toArray(rgb, 3 * i);
  geometry.setAttribute('color', new Float32BufferAttribute(rgb, 3));
}

// The stripe winds round the candy and meets at the pole of each face.
export function createLollipop({ flat = false, radius = flat ? .024 : .016, stickLength = .105, stickRadius = .0026, color = '#d51240' } = {}) {
  length(radius, .011, .03, 'radius');
  length(stickLength, .08, .15, 'stickLength');
  length(stickRadius, .0018, .004, 'stickRadius');
  const handle = { id: 'stick', type: 'cylinder', radius: stickRadius, height: stickLength, center: [0, -radius - stickLength / 2 + .002, 0] };
  const { item, add } = treat('lollipop', radius, flat ? radius * .32 : radius, handle);
  const ball = new SphereGeometry(1, 160, 112), syrup = new Color(color), cream = new Color('#fff0bc');
  tint(ball, p => {
    const r = Math.hypot(p.x, p.y), line = Math.cos(3 * Math.atan2(p.y, p.x) + 10 * r);
    return syrup.clone().lerp(cream, Math.min(1, Math.max(0, 4 * (line - .55))) * Math.min(1, r * 9));
  });
  add('Candy', ball.scale(radius, radius, item.depth), { vertexColors: true, roughness: .21 });
  add('Paper stick', new CylinderGeometry(stickRadius, stickRadius, stickLength, 24).translate(0, handle.center[1], 0), { color: '#fff7ed' });
  return item;
}

export function createIceCream({ radius = .034, coneHeight = .122, color = '#ffbba4' } = {}) {
  length(radius, .028, .04, 'radius');
  length(coneHeight, .11, .15, 'coneHeight');
  const top = .8 * radius, bottom = .002, rim = -.51 * radius;
  const handle = { id: 'wafer', type: 'cylinder', height: coneHeight, radius: (top + bottom) / 2, center: [0, rim - coneHeight / 2, 0], taper: (top - bottom) / coneHeight };
  const { item, add } = treat('ice-cream', radius, radius, handle);
  const cone = new CylinderGeometry(top, bottom, coneHeight, 144, 120), { position } = cone.attributes;
  const crust = new Color('#ce7c38'), edge = new Color('#ffce80');
  tint(cone, ({ x, y, z }) => {
    const u = Math.atan2(z, x) * 18, v = 2 * Math.PI * y / .012;
    return crust.clone().lerp(edge, Math.max(0, Math.cos(u + v), Math.cos(u - v)) ** 2);
  });
  // Recesses between the crossed ribs leave the measured outer taper intact.
  for (let i = 0; i < position.count; i++) {
    const r = cone.attributes.color.getX(i) - crust.r;
    const k = 1 - .038 * (1 - r / (edge.r - crust.r));
    position.setX(i, position.getX(i) * k);
    position.setZ(i, position.getZ(i) * k);
  }
  cone.computeVertexNormals();
  add('Waffle', cone.translate(0, handle.center[1], 0), { vertexColors: true });
  // The wafer extends into the scoop. Its rolled edge sits just below their
  // intersection, covering the ends of the ribs.
  add('Rolled rim', new TorusGeometry(top, .0023, 12, 72).rotateX(Math.PI / 2).translate(0, -.62 * radius, 0), { color: '#d58a45' });
  const scoop = new SphereGeometry(1, 96, 64), ice = new Color(color);
  tint(scoop, ({ x, y, z }) => ice.clone().multiplyScalar(1 + .065 * Math.sin(28 * y + 6 * Math.sin(8 * x + 5 * z)) + .07 * Math.cos(x * 91 + z * 72)));
  add('Scoop', scoop.scale(radius, radius, radius), { vertexColors: true, roughness: .86 });
  return item;
}
