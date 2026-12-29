import { BoxGeometry, CylinderGeometry, Group, MathUtils, Mesh, MeshStandardMaterial, RingGeometry, TorusGeometry, Vector3 } from 'three';

import { createAid } from './aids-adult.mjs';
import { createPhone } from './phones.mjs';

// Bend the outer rows of a unit box around a smaller box with flat faces.
// The rounded part is a radius away from the core, including at the corners.
function roundedBox(width, height, depth, requestedRadius) {
  const box = new BoxGeometry(2, 2, 2, 8, 8, 8);
  const radius = Math.min(requestedRadius, .499 * Math.min(width, height, depth));
  const half = [width / 2, height / 2, depth / 2];
  const point = new Vector3(), core = new Vector3(), normal = new Vector3();
  const { position, normal: normals } = box.attributes;
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    for (let axis = 0; axis < 3; axis++) {
      const t = point.getComponent(axis);
      const inner = MathUtils.clamp(t, -.5, .5);
      core.setComponent(axis, inner * 2 * (half[axis] - radius));
      normal.setComponent(axis, t - inner);
    }
    normal.normalize();
    core.addScaledVector(normal, radius);
    position.setXYZ(i, core.x, core.y, core.z);
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }
  return box;
}

function parts(name) {
  const root = new Group();
  root.name = name;
  const materials = new Map();
  function add(name, geometry, color, x = 0, y = 0, z = 0) {
    if (!materials.has(color)) materials.set(color, new MeshStandardMaterial({ color, roughness: .48 }));
    const mesh = new Mesh(geometry, materials.get(color));
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  }
  function box(name, w, h, d, radius, color, x, y, z) {
    return add(name, radius > 0 ? roundedBox(w, h, d, radius) : new BoxGeometry(w, h, d), color, x, y, z);
  }
  function dispose() {
    root.removeFromParent();
    root.traverse(o => o.geometry?.dispose());
    for (const material of materials.values()) material.dispose();
  }
  return { root, add, box, dispose };
}

const CARD_SIZE = Object.freeze({ width: .05398, length: .0856, depth: .00076 });

// Front faces the person along −Z. At full travel the button face is at z=0.
function createKiosk({ mode, mounting }) {
  const { root, add, box, dispose } = parts('kiosk');
  const button = mode === 'button';
  const pedestal = mounting === 'pedestal';
  const foot = pedestal && box('base', .31, .035, .25, .011, '#27343b', 0, 0, .156);
  const post = pedestal && box('post', .12, 1, .10, .016, '#687a84', 0, 0, .14);
  function setHeight(height) {
    if (!pedestal) return;
    foot.position.y = -height + .0175;
    post.position.y = -height / 2;
    post.scale.y = height;
  }
  box(mounting === 'wall' ? 'wall plate' : 'terminal', button ? .155 : .182, button ? .165 : .234, .076, .015, '#243942', 0, 0, .051);
  let cap, indicator;
  const stroke = button ? .004 : 0;
  const radius = button ? .026 : .062;
  if (button) {
    const disc = depth => new CylinderGeometry(radius, radius, depth, 48).rotateX(Math.PI / 2);
    add('button surround', new TorusGeometry(.032, .004, 10, 48), '#a5b4b8', 0, 0, .008);
    cap = add('button', disc(.018), '#db983b', 0, 0, .009 - stroke);
  } else {
    box('reader face', .142, .142, .021, .009, '#1b2931', 0, 0, .0105);
    box('indicator inset', .098, .036, .01, .006, '#16232a', 0, .091, .009);
    indicator = box('status light', .034, .005, .006, .002, '#b8c5c8', 0, .091, .003);
    for (const r of [.010, .020, .030]) {
      const arc = add('contactless mark', new RingGeometry(r - .001, r + .001, 22, 1, 0, 1.65).rotateY(Math.PI), '#bcd5dc', .010, 0, -.00003);
      arc.castShadow = false;
      arc.rotation.z = -.825;
    }
  }
  function update(travel, active) {
    if (cap) {
      cap.position.z = .009 - stroke * (1 - travel);
      cap.material.emissive.set(active ? '#69440d' : '#000000');
    }
    indicator?.material.emissive.set(active ? '#32e7a5' : '#000000');
  }
  return { root, radius, stroke, update, setHeight, dispose };
}

function createTapCard() {
  const { root, box, dispose } = parts('contactless card');
  const { width, length, depth } = CARD_SIZE;
  box('card', width, length, depth, depth / 2, '#247ca2');
  box('stripe', width - .001, .009, .00004, 0, '#183845', 0, -.021, -depth / 2);
  box('chip', .012, .010, .00005, 0, '#d8b56e', .009, .023, depth / 2);
  for (const x of [.006, .012]) box('chip contact', .00045, .009, .000012, 0, '#907446', x, .023, depth / 2 + .000031);
  return { root, dispose, ...CARD_SIZE };
}

// X is across the strap, Y follows the forearm, +Z is the watch glass.
function createTapWatch(width, depth) {
  const { root, add, box, dispose } = parts('smartwatch');
  const strap = new TorusGeometry(1, .10, 10, 32);
  strap.rotateX(Math.PI / 2).scale(width, .062, depth);
  add('silicone band', strap, '#344052', 0, 0, -depth - .004);
  box('alloy case', .038, .044, .010, .004, '#9ba6ab', 0, 0, .001);
  box('watch glass', .033, .039, .0013, .00065, '#11171e', 0, 0, .0062);
  box('watch face', .021, .0015, .00015, 0, '#93d3cb', 0, -.006, .0069);
  return { root, dispose };
}

// A controller places these parts and owns them until it is disposed.
export function createKioskProps({ mode = 'button', stance = 'standing', mounting = 'pedestal' } = {}) {
  if (!['button', 'card', 'phone', 'watch'].includes(mode)) throw RangeError('Unknown kiosk action ' + mode);
  if (!['standing', 'wheelchair'].includes(stance)) throw RangeError('Expected standing or wheelchair');
  if (!['pedestal', 'wall'].includes(mounting)) throw RangeError('Expected pedestal or wall mounting');
  const kiosk = createKiosk({ mode, mounting });
  const chair = stance === 'wheelchair' ? createAid('wheelchair') : null;
  let device = mode === 'card' ? createTapCard() : mode === 'phone' ? createPhone('smartphone') : null;
  let disposed = false;
  return { mode, stance, kiosk, chair, get device() { return device; }, get disposed() { return disposed; },
    fitWatch: mode === 'watch' ? (width, depth) => (device = createTapWatch(width, depth)) : undefined,
    dispose() {
      if (disposed) return;
      disposed = true;
      kiosk.dispose();
      device?.root.removeFromParent();
      device?.dispose();
      if (chair) {
        chair.removeFromParent();
        chair.userData.dispose();
      }
    },
  };
}
