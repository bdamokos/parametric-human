// A hinged door in its frame, from numbers alone: a building says where the
// opening is and which way the leaf turns, and gets the leaf and the handle as
// transforms (doorAt) or as a light group to look at (createDoor). Metres and
// degrees. Everything is told from the side of the person who starts: they
// walk along `yaw` (0 is +Z, positive turns left), `hingeSide` is on their left
// or right, and the leaf goes away from them ('push') or comes towards them
// ('pull'). Sizes of the hardware are common ones and a choice. See docs/doors.md.
import { BoxGeometry, CurvePath, CylinderGeometry, Group, LineCurve3, Matrix4, Mesh, MeshStandardMaterial, QuadraticBezierCurve3, SphereGeometry, TubeGeometry, Vector3 } from 'three';
import { KNOB, LEVER, PULL_BAR, PUSH_PLATE, doorAt, finite, frameOf, leafIn, readDoor, signsOf, within } from '../shared/door-geometry.mjs';
import { expectOptions } from '../shared/options.mjs';

export { doorAt, readDoor };

const degree = Math.PI / 180, Z = new Vector3(0, 0, 1);
const COLORS = { leaf: '#b98d5f', frame: '#e9e6df', metal: '#a9adb1' };
const sphere = (material, r, p) => { const m = new Mesh(new SphereGeometry(r, 20, 14), material); m.position.set(...p); return m; };
const rod = (material, r, length, p, axis = 'y') => {
  const m = new Mesh(new CylinderGeometry(r, r, length, 24), material);
  if (axis === 'z') m.rotation.x = Math.PI / 2;
  m.position.set(...p);
  return m;
};
const block = (material, size, p) => { const m = new Mesh(new BoxGeometry(...size), material); m.position.set(...p); return m; };

// The handle on one face. `f` is +1 for the face towards +Z.
function furniture(door, f, metal) {
  const { h, s } = signsOf(door), { type } = door.handle, face = f * door.thickness / 2, turning = [], fixed = [];
  if (type === 'lever') {
    const { radius, length, out, bend } = LEVER;
    const start = new Vector3(0, 0, face), neck = new Vector3(0, 0, face + f * (out - bend));
    const elbow = new Vector3(h * bend, 0, face + f * out), end = new Vector3(h * (length - radius), 0, elbow.z);
    const line = new CurvePath();
    line.add(new LineCurve3(start, neck));
    line.add(new QuadraticBezierCurve3(neck, new Vector3(0, 0, elbow.z), elbow));
    line.add(new LineCurve3(elbow, end));
    turning.push(new Mesh(new TubeGeometry(line, 40, radius, 20), metal), sphere(metal, radius, end.toArray()));
    fixed.push(rod(metal, .026, .008, [0, 0, face + f * .004], 'z'));
  } else if (type === 'knob') {
    const { radius, out } = KNOB;
    turning.push(sphere(metal, radius, [0, 0, face + f * out]),
      rod(metal, .011, out, [0, 0, face + f * out / 2], 'z'),
      block(metal, [.01, .0015, .001], [0, 0, face + f * (out + radius)]));
    fixed.push(rod(metal, .031, .007, [0, 0, face + f * .0035], 'z'));
  } else if (f === s) {
    const { radius, length, out } = PULL_BAR;
    fixed.push(rod(metal, radius, length, [0, 0, face + f * out]), ...[-1, 1].flatMap(e => [sphere(metal, radius, [0, e * length / 2, face + f * out]), rod(metal, .8 * radius, out, [0, e * (length / 2 - .03), face + f * out / 2], 'z')]));
  } else {
    fixed.push(block(metal, [PUSH_PLATE.width, PUSH_PLATE.height, PUSH_PLATE.thick], [0, PUSH_PLATE.up, face + f * PUSH_PLATE.thick / 2]));
  }
  return { turning, fixed };
}

// A frame, a leaf on hinges and the handle on both faces. `set({ angle, handle })`
// takes what the solver gives. Colours: leaf, frame, metal.
export function createDoor(spec, { colors = {} } = {}) {
  const door = readDoor(spec), { h, s } = signsOf(door), { width: w, height, thickness: T, wall } = door;
  expectOptions(colors, Object.keys(COLORS), 'colour of a door');
  const color = { ...COLORS, ...colors }, wood = new MeshStandardMaterial({ color: color.leaf, roughness: .6 }), paint = new MeshStandardMaterial({ color: color.frame, roughness: .75 }), metal = new MeshStandardMaterial({ color: color.metal, roughness: .32, metalness: .85 });
  const root = new Group(), leaf = new Group(), handle = new Group(), gap = .003, rim = .055;
  root.name = 'door'; leaf.name = 'door_leaf'; handle.name = 'door_handle';
  frameOf(door).decompose(root.position, root.quaternion, root.scale);
  for (const k of [-1, 1]) root.add(block(paint, [rim, height + gap + rim, wall + .024], [k * (w / 2 + gap + rim / 2), (height + gap + rim) / 2, 0]));
  root.add(block(paint, [w + 2 * gap, rim, wall + .024], [0, height + gap + rim / 2, 0]));
  // The stop that the closed leaf rests against, on the side it does not go to.
  if (wall > T + .01) {
    const deep = Math.min(.02, wall - T), z = s * (wall / 2 - T - deep / 2);
    root.add(block(paint, [.012, height, deep], [h * (w / 2 - .003), height / 2, z]), block(paint, [.012, height, deep], [-h * (w / 2 - .003), height / 2, z]), block(paint, [w, .012, deep], [0, height - .003, z]));
  }
  leaf.add(block(wood, [w - .004, height - .008, T], [-h * w / 2, .008 + (height - .008) / 2, -s * T / 2]));
  for (const y of [.22, height / 2, height - .22]) leaf.add(rod(metal, .007, .09, [h * .001, y, s * .006]));
  handle.position.set(-h * (w - door.handle.backset), door.handle.height, -s * T / 2);
  leaf.add(handle);
  for (const f of [-1, 1]) {
    const { turning, fixed } = furniture(door, f, metal);
    if (turning.length) handle.add(...turning);
    for (const m of fixed) { m.position.add(handle.position); leaf.add(m); }
  }
  root.add(leaf);
  root.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  const place = new Matrix4();
  return {
    door, root, leaf, handle,
    set({ angle = 0, handle: turn = 0 } = {}) {
      within(angle, 0, door.maxAngle + 1e-6, 'an opening angle');
      place.copy(leafIn(door, angle)).decompose(leaf.position, leaf.quaternion, leaf.scale);
      handle.quaternion.setFromAxisAngle(Z, door.handle.type === 'pull_bar' ? 0 : -h * finite(turn, 'handle angle') * degree);
      root.updateMatrixWorld(true);
    },
    dispose() {
      root.removeFromParent();
      root.traverse(o => o.isMesh && o.geometry.dispose());
      for (const m of [wood, paint, metal]) m.dispose();
    },
  };
}
