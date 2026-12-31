// MIT code · CC0 1.0 procedural geometry.
import {
  CatmullRomCurve3, CircleGeometry, CylinderGeometry, Group, Matrix4, SphereGeometry, TorusGeometry,
  Quaternion, TubeGeometry, Vector3,
} from 'three';

const { PI, sin, cos } = Math;
const X = new Vector3(1, 0, 0), turn = new Quaternion();

// A rigid finding rides a soft panel. Resolve the local tangent every
// frame so the fitting follows the strap as it slides free.
function fitting({ root, built }, panel, name) {
  const part = new Group();
  part.name = name;
  root.add(part);
  const x = new Vector3(), y = new Vector3(), n = new Vector3(), tmp = new Vector3(), basis = new Matrix4();
  const bent = bend => part.quaternion.premultiply(turn.setFromAxisAngle(X, -bend.on(part.position)));
  function place(u, v, lift) {
    built.add(bent);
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

// The rear roller is sewn to the end of the short tab. The tongue comes
// under the raised front rail, over this roller and back through the keeper.
export function buckle(kit, panel, width) {
  const { part, place } = fitting(kit, panel, 'Sliding buckle');
  const { mount, materials: m } = kit;
  const x = width * .54, y = width / 2 + .0021;
  const frame = wire(kit, part, 'Rolled frame', x, y, .00115);
  frame.position.x = x;
  const hinge = new Group();
  part.add(hinge);
  const shaft = mount('Buckle pin', new CylinderGeometry(.00061, .00086, x * 2.08, 9), m.metal, hinge);
  shaft.rotation.z = -PI / 2;
  shaft.position.set(x * 1.04, 0, .0015);
  const vertices = shaft.geometry.attributes.position;
  let tip = 0;
  for (let i = 0; i < vertices.count; i++) {
    if (vertices.getY(i) > 0 && !vertices.getX(i) && !vertices.getZ(i)) {
      tip = i; // centre vertex on the exposed cap
      break;
    }
  }
  const keeper = fitting(kit, panel, 'Keeper loop');
  // The keeper is stitched to the selvedges of the outer tab. Its
  // bridge clears the threaded tongue without wrapping into the skin.
  const bridge = new CatmullRomCurve3([
    new Vector3(0, -y, 0), new Vector3(0, -y, .0034), new Vector3(0, -.81 * y, .0058),
    new Vector3(0, .81 * y, .0058), new Vector3(0, y, .0034), new Vector3(0, y, 0),
  ]);
  mount('Leather keeper', new TubeGeometry(bridge, 24, .00105, 8), m.edge, keeper.part);
  function update({ pin, hold }, keeperU) {
    place(1, .5, .00025);
    part.rotateY(-.215);
    hinge.rotation.y = -(.26 + .85 * hold) * (1 - pin);
    keeper.place(keeperU, .5, .0019);
  }
  function contact() {
    const local = new Matrix4();
    for (const mesh of [part, hinge, shaft]) {
      mesh.updateMatrix();
      local.multiply(mesh.matrix);
    }
    return {
      point: new Vector3().fromBufferAttribute(vertices, tip).applyMatrix4(local),
      along: new Vector3(0, 1, 0).transformDirection(local),
      normal: new Vector3(0, 0, 1).transformDirection(local),
      width: 2 * shaft.geometry.parameters.radiusTop,
    };
  }
  return { update, contact };
}

export function punctures(kit, panel) {
  const holes = Array.from({ length: 4 }, () => {
    const { part, place } = fitting(kit, panel, 'Strap hole');
    kit.mount('Punched recess', new CircleGeometry(.0011, 10), kit.materials.dark, part);
    kit.mount('Rolled rim', new TorusGeometry(.0011, .00021, 5, 10), kit.materials.edge, part);
    return place;
  });
  return stations => holes.forEach((place, i) => place(stations[i], .5, .00023));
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
