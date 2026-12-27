// MIT code · CC0 1.0 procedural geometry.
import {
  CatmullRomCurve3, CircleGeometry, CylinderGeometry, Group, Matrix4, SphereGeometry, TorusGeometry,
  TubeGeometry, Vector3,
} from 'three';

const { PI, sin, cos } = Math;

// A rigid finding rides a soft panel. Resolve the local tangent every
// frame so the fitting follows the strap as it slides free.
function fitting({ root }, panel, name) {
  const part = new Group();
  part.name = name;
  root.add(part);
  const x = new Vector3(), y = new Vector3(), n = new Vector3(), tmp = new Vector3(), basis = new Matrix4();
  function place(u, v, lift) {
    panel.at(part.position, u, v, lift, n);
    panel.at(x, Math.min(1, u + .008), v);
    x.sub(panel.at(tmp, Math.max(0, u - .008), v)).projectOnPlane(n).normalize();
    y.crossVectors(n, x);
    part.quaternion.setFromRotationMatrix(basis.makeBasis(x, y, n));
  }
  return { part, place };
}

function wire({ mount, materials }, parent, name, x, y, radius, mat = materials.metal) {
  const points = [];
  for (let i = 0; i < 4; i++) {
    const a = i * PI / 2, dx = cos(a) - sin(a), dy = cos(a) + sin(a);
    const bend = .34 * Math.min(x, y);
    for (let j = 0; j <= 3; j++) {
      const t = a + j * PI / 6;
      points.push(new Vector3(dx * (x - bend) + bend * cos(t), dy * (y - bend) + bend * sin(t), 0));
    }
  }
  const curve = new CatmullRomCurve3(points, true);
  return mount(name, new TubeGeometry(curve, 40, radius, 8, true), mat, parent);
}

export function buckle(kit, panel, width, at, travel, overlap = 0, direction = 1) {
  const { part, place } = fitting(kit, panel, 'Sliding buckle');
  const { mount, materials: m } = kit;
  const x = width * .54, y = width * .61;
  wire(kit, part, 'Rolled frame', x, y, .0012);
  const pin = mount('Buckle pin', new CylinderGeometry(.00065, .00086, x * 2.2, 8), m.metal, part);
  pin.rotation.z = PI / 2;
  pin.position.z = .00055;
  const keeper = fitting(kit, panel, 'Keeper loop');
  wire(kit, keeper.part, 'Leather keeper', .0017, y, .00105, m.edge);
  const centre = new Vector3(), sample = new Vector3();
  return ({ fasten }) => {
    const u = at + travel * (1 - fasten);
    place(u, .5, .002 + overlap * fasten + .0013 * (1 - fasten));
    part.rotateX(.4 * (1 - fasten));
    // Measure the spacing on the bent strap. A keeper rigidly extended
    // from the buckle would cut across the bend while the strap opens.
    panel.at(centre, u, .5);
    let near = u, far = direction > 0 ? 0 : 1;
    for (let i = 0; i < 9; i++) {
      const t = (near + far) / 2;
      if (panel.at(sample, t, .5).distanceTo(centre) < x * 1.72) near = t;
      else far = t;
    }
    keeper.place(near, .5, .0011 + overlap * fasten);
  };
}

export function punctures(kit, panel, at, step) {
  const holes = Array.from({ length: 4 }, (_, i) => {
    const { part, place } = fitting(kit, panel, 'Strap hole');
    kit.mount('Punched recess', new CircleGeometry(.0011, 10), kit.materials.dark, part);
    kit.mount('Rolled rim', new TorusGeometry(.0011, .00021, 5, 10), kit.materials.edge, part);
    return () => place(at + step * i, .5, .00023);
  });
  return () => { for (const move of holes) move(); };
}

export function stud(kit, panel, u, v, size) {
  const { part, place } = fitting(kit, panel, 'Dome rivet');
  const rivet = kit.mount('Rivet', new SphereGeometry(size, 12, 8), kit.materials.metal, part);
  rivet.scale.z = .42;
  return () => place(u, v, .0003);
}

export function bit(kit, panel) {
  const { part, place } = fitting(kit, panel, 'Bridle ornament');
  const { mount, materials: m } = kit;
  for (const side of [-1, 1]) {
    const ring = mount('Bit ring', new TorusGeometry(.006, .00145, 8, 24), m.metal, part);
    ring.position.set(.020 * side, 0, -.0008);
    ring.rotation.y = side * .25;
    const link = wire(kit, part, 'Snaffle', .0088, .0022, .00112);
    link.position.x = side * .0084;
    link.rotation.x = side * .72;
  }
  return () => place(.5, .27, .0027);
}
