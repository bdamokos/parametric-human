// A hinged door in its frame, from numbers alone: a building says where the
// opening is and which way the leaf turns, and gets the leaf and the handle as
// transforms (doorAt) or as a light group to look at (createDoor). Metres and
// degrees. Everything is told from the side of the person who starts: they
// walk along `yaw` (0 is +Z, positive turns left), `hingeSide` is on their left
// or right, and the leaf goes away from them ('push') or comes towards them
// ('pull'). Sizes of the hardware are common ones and a choice. See docs/doors.md.
import { BoxGeometry, CatmullRomCurve3, CylinderGeometry, Group, LatheGeometry, Matrix4, Mesh, MeshStandardMaterial, Quaternion, SphereGeometry, TubeGeometry, Vector2, Vector3 } from 'three';
import { checkObjectOptions } from '../solvers/object-options.mjs';

const degree = Math.PI / 180, Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const FIELDS = ['width', 'height', 'thickness', 'hinge', 'position', 'yaw', 'hingeSide', 'opens', 'maxAngle', 'handle', 'wall'];
const HANDLE = ['type', 'height', 'backset', 'turn'];

// The hardware, from the middle of the leaf's face outwards.
export const LEVER = { radius: .0095, length: .12, out: .055 };
export const KNOB = { radius: .027, out: .048 };
export const PULL_BAR = { radius: .0125, length: .36, out: .06 };
export const PUSH_PLATE = { width: .1, height: .4, up: .12, thick: .002 };
// How far each turns until the latch is free, in degrees.
const TURN = { lever: 38, knob: 55, pull_bar: 0 };

const within = (value, low, high, what) => {
  if (!(Number.isFinite(value) && value >= low && value <= high)) throw new RangeError(`Expected ${what} from ${low} to ${high}`);
  return value;
};
const one = (value, list, what) => {
  if (!list.includes(value)) throw new RangeError(`Expected ${what} ${list.map(x => `'${x}'`).join(' or ')}`);
  return value;
};
const finite = (value, what) => {
  if (!Number.isFinite(value)) throw new TypeError('Expected a finite ' + what);
  return value;
};

// Check a description and fill in what it leaves out. `position` is the middle
// of the opening on the floor, halfway through the wall. `hinge` gives the
// hinged edge of the opening instead.
export function readDoor(spec = {}) {
  if (spec?.read === readDoor) return spec;
  checkObjectOptions(spec, FIELDS);
  const width = within(spec.width ?? .9, .6, 1.4, 'a door width'), height = within(spec.height ?? 2.05, 1.7, 3, 'a door height');
  const thickness = within(spec.thickness ?? .04, .02, .08, 'a door thickness'), wall = within(spec.wall ?? .1, thickness, .5, 'a wall thickness');
  const hingeSide = one(spec.hingeSide ?? 'left', ['left', 'right'], 'hingeSide'), opens = one(spec.opens ?? 'push', ['push', 'pull'], 'opens');
  const maxAngle = within(spec.maxAngle ?? 90, 60, 180, 'maxAngle');
  if (spec.hinge && (spec.position || spec.yaw !== undefined)) throw new TypeError('Use either hinge or position and yaw');
  const h = hingeSide === 'left' ? 1 : -1;
  let yaw, position;
  if (spec.hinge) {
    checkObjectOptions(spec.hinge, ['x', 'z', 'yaw']);
    yaw = finite(spec.hinge.yaw ?? 0, 'hinge.yaw');
    position = { x: finite(spec.hinge.x, 'hinge.x') - h * width / 2 * Math.cos(yaw * degree), z: finite(spec.hinge.z, 'hinge.z') + h * width / 2 * Math.sin(yaw * degree) };
  } else {
    yaw = finite(spec.yaw ?? 0, 'yaw');
    const { x = 0, z = 0 } = spec.position ?? {};
    position = { x: finite(x, 'position.x'), z: finite(z, 'position.z') };
  }
  const given = spec.handle ?? {};
  checkObjectOptions(given, HANDLE);
  const type = one(given.type ?? 'lever', Object.keys(TURN), 'handle.type');
  const handle = { type, height: within(given.height ?? (type === 'pull_bar' ? 1.1 : 1), .7, 1.4, 'handle.height'), backset: within(given.backset ?? .06, .04, .15, 'handle.backset'),
    turn: type === 'pull_bar' ? 0 : within(given.turn ?? TURN[type], 15, 80, 'handle.turn') };
  return Object.freeze({ read: readDoor, width, height, thickness, wall, position: Object.freeze(position), yaw, hingeSide, opens, maxAngle, handle: Object.freeze(handle) });
}

// Signs that the rest is written with: h is +1 for hinges on the left (+X while
// the person faces +Z), s is +1 if the leaf goes away from the person.
export const signsOf = door => ({ h: door.hingeSide === 'left' ? 1 : -1, s: door.opens === 'push' ? 1 : -1 });
const frameOf = door => new Matrix4().makeRotationAxis(Y, door.yaw * degree).setPosition(door.position.x, 0, door.position.z);

// The same in the frame of the opening, as matrices.
export function leafIn(door, angle) {
  const { h, s } = signsOf(door);
  return new Matrix4().makeRotationAxis(Y, h * s * angle * degree).setPosition(h * door.width / 2, 0, s * door.wall / 2);
}
export function handleIn(door, angle, turn = 0) {
  const { h, s } = signsOf(door), { type, height, backset } = door.handle;
  return leafIn(door, angle).multiply(new Matrix4().makeRotationAxis(Z, type === 'pull_bar' ? 0 : -h * turn * degree).setPosition(-h * (door.width - backset), height, -s * door.thickness / 2));
}
const asLists = matrix => {
  const p = new Vector3(), q = new Quaternion();
  matrix.decompose(p, q, new Vector3());
  return { position: p.toArray(), quaternion: q.toArray() };
};

// Where the leaf and the handle are in the world. The origin of the leaf is the
// hinge line on the floor, that of the handle is the spindle in the middle of
// the leaf. `angle` opens the leaf, `handle` turns the lever down.
export function doorAt(spec, { angle = 0, handle = 0 } = {}) {
  const door = readDoor(spec);
  within(angle, 0, door.maxAngle + 1e-6, 'an opening angle');
  finite(handle, 'handle angle');
  const place = frameOf(door);
  return { leaf: asLists(place.clone().multiply(leafIn(door, angle))), handle: asLists(place.clone().multiply(handleIn(door, angle, handle))) };
}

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
    const { radius, length, out } = LEVER, points = [[0, 0, face], [0, 0, face + f * (out - .016)], [h * .005, 0, face + f * (out - .005)], [h * .016, 0, face + f * out], [h * (length - radius), 0, face + f * out]];
    const line = new CatmullRomCurve3(points.map(p => new Vector3(...p)), false, 'catmullrom', .15);
    turning.push(new Mesh(new TubeGeometry(line, 36, radius, 16), metal), sphere(metal, radius, points.at(-1)));
    fixed.push(rod(metal, .026, .008, [0, 0, face + f * .004], 'z'));
  } else if (type === 'knob') {
    const { radius: r, out } = KNOB, end = out + .62 * r;
    const profile = [[.0001, end], [.35 * r, end - .002], [.72 * r, end - .008], [.95 * r, out + .22 * r], [r, out], [.92 * r, out - .3 * r], [.62 * r, out - .62 * r], [.42 * r, out - .85 * r], [.4 * r, 0]].reverse();
    const m = new Mesh(new LatheGeometry(new CatmullRomCurve3(profile.map(([x, y]) => new Vector3(x, y, 0))).getPoints(36).map(p => new Vector2(Math.max(0, p.x), p.y)), 32), metal);
    m.rotation.x = f * Math.PI / 2;
    m.position.z = face;
    // A small slot shows how far it is turned.
    turning.push(m, block(metal, [.012, .002, .003], [0, 0, face + f * end]));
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
  checkObjectOptions(colors, Object.keys(COLORS));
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
