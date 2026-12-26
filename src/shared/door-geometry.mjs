// Sizes of a hinged door and where its leaf and handle are, for the prop that
// draws it and the solver that opens it. Metres and degrees. Everything is told
// from the side of the person who starts: they walk along `yaw` (0 is +Z,
// positive turns left), `hingeSide` is on their left or right, and the leaf goes
// away from them ('push') or comes towards them ('pull'). See docs/doors.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { expectOptions } from './options.mjs';

const degree = Math.PI / 180, Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const FIELDS = ['width', 'height', 'thickness', 'hinge', 'position', 'yaw', 'hingeSide', 'opens', 'maxAngle', 'handle', 'wall'];
const HANDLE = ['type', 'height', 'backset', 'turn'];

// The hardware, from the middle of the leaf's face outwards.
export const LEVER = { radius: .0095, length: .12, out: .055, bend: .019, grip: .0715 };
export const KNOB = { radius: .027, out: .048 };
export const PULL_BAR = { radius: .0125, length: .36, out: .06 };
export const PUSH_PLATE = { width: .1, height: .4, up: .12, thick: .002 };
// How far each turns until the latch is free, in degrees.
const TURN = { lever: 38, knob: 55, pull_bar: 0 };

export const within = (value, low, high, what) => {
  if (!(Number.isFinite(value) && value >= low && value <= high)) throw new RangeError(`Expected ${what} from ${low} to ${high}`);
  return value;
};
const one = (value, list, what) => {
  if (!list.includes(value)) throw new RangeError(`Expected ${what} ${list.map(x => `'${x}'`).join(' or ')}`);
  return value;
};
export const finite = (value, what) => {
  if (!Number.isFinite(value)) throw new TypeError('Expected a finite ' + what);
  return value;
};

// Check a description and fill in what it leaves out. `position` is the middle
// of the opening on the floor, halfway through the wall. `hinge` gives the
// hinged edge of the opening instead.
export function readDoor(spec = {}) {
  if (spec?.read === readDoor) return spec;
  expectOptions(spec, FIELDS, 'door field');
  const width = within(spec.width ?? .9, .6, 1.4, 'a door width'), height = within(spec.height ?? 2.05, 1.7, 3, 'a door height');
  const thickness = within(spec.thickness ?? .04, .02, .08, 'a door thickness'), wall = within(spec.wall ?? .1, thickness, .5, 'a wall thickness');
  const hingeSide = one(spec.hingeSide ?? 'left', ['left', 'right'], 'hingeSide'), opens = one(spec.opens ?? 'push', ['push', 'pull'], 'opens');
  const maxAngle = within(spec.maxAngle ?? 90, 60, 180, 'maxAngle');
  if (spec.hinge && (spec.position || spec.yaw !== undefined)) throw new TypeError('Use either hinge or position and yaw');
  const h = hingeSide === 'left' ? 1 : -1;
  let yaw, position;
  if (spec.hinge) {
    expectOptions(spec.hinge, ['x', 'z', 'yaw'], 'hinge field');
    yaw = finite(spec.hinge.yaw ?? 0, 'hinge.yaw');
    position = { x: finite(spec.hinge.x, 'hinge.x') - h * width / 2 * Math.cos(yaw * degree), z: finite(spec.hinge.z, 'hinge.z') + h * width / 2 * Math.sin(yaw * degree) };
  } else {
    yaw = finite(spec.yaw ?? 0, 'yaw');
    const { x = 0, z = 0 } = spec.position ?? {};
    position = { x: finite(x, 'position.x'), z: finite(z, 'position.z') };
  }
  const given = spec.handle ?? {};
  expectOptions(given, HANDLE, 'handle field');
  const type = one(given.type ?? 'lever', Object.keys(TURN), 'handle.type');
  const handle = { type, height: within(given.height ?? (type === 'pull_bar' ? 1.1 : 1), .7, 1.4, 'handle.height'), backset: within(given.backset ?? .06, .04, .15, 'handle.backset'),
    turn: type === 'pull_bar' ? 0 : within(given.turn ?? TURN[type], 15, 80, 'handle.turn') };
  return Object.freeze({ read: readDoor, width, height, thickness, wall, position: Object.freeze(position), yaw, hingeSide, opens, maxAngle, handle: Object.freeze(handle) });
}

// Signs that the rest is written with: h is +1 for hinges on the left (+X while
// the person faces +Z), s is +1 if the leaf goes away from the person.
export const signsOf = door => ({ h: door.hingeSide === 'left' ? 1 : -1, s: door.opens === 'push' ? 1 : -1 });
export const frameOf = door => new Matrix4().makeRotationAxis(Y, door.yaw * degree).setPosition(door.position.x, 0, door.position.z);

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
