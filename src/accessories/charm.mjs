// A charm on a short chain at a strap ring of a bag: a luggage tag or a leather
// ball. The bag is placed again for every pose, so the charm hangs from a mount
// that goes along with it, and rests against its side.
import { BufferGeometry, CylinderGeometry, Float32BufferAttribute, Matrix4, Mesh, Object3D, SphereGeometry, TorusGeometry, Vector3 } from 'three';
import { hangs } from './hang.mjs';
import { tau } from './kit.mjs';

export const charms = ['tag', 'ball'];
const nodes = 6, step = 8, v = new Vector3();

// Everything in millimetres below the ring, in the upright frame of the bag.
function merge(shapes, tile) {
  const position = [], normal = [], uv = [], index = [];
  for (const shape of shapes) {
    const base = position.length / 3, { attributes } = shape;
    for (const x of attributes.position.array) position.push(x * .001);
    normal.push(...attributes.normal.array);
    for (const x of attributes.uv?.array ?? new Float32Array(2 * attributes.position.count)) uv.push(x / tile);
    for (const i of shape.index.array) index.push(base + i);
  }
  const g = new BufferGeometry().setIndex(index);
  g.setAttribute('position', new Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  return g;
}

// The bag as a box with rounded sides, w by h by d, that hangs from its top edge.
function boxContact(mount, bag, [w, h, d]) {
  const now = new Matrix4(), back = new Matrix4(), p = new Vector3(), half = new Vector3(w / 2000, h / 2000, d / 2000), q = new Vector3();
  const contact = { gap: 0, follows: true, update() { back.copy(now.multiplyMatrices(mount.matrixWorld, bag)).invert(); },
    push(point, radius, out) {
      p.copy(point).applyMatrix4(back);
      p.y += half.y; p.z -= half.z;
      q.set(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)).sub(half);
      out.set(Math.max(q.x, 0), Math.max(q.y, 0), Math.max(q.z, 0));
      const beside = out.length(), inside = Math.min(0, Math.max(q.x, q.y, q.z));
      contact.gap = beside + inside - radius;
      if (contact.gap >= 0) return false;
      if (beside > 0) out.divideScalar(beside);
      else out.set(+(q.x === inside), +(q.y === inside && q.x !== inside), +(q.z === inside && q.x !== inside && q.y !== inside));
      out.set(out.x * Math.sign(p.x), out.y * Math.sign(p.y), out.z * Math.sign(p.z)).transformDirection(now).multiplyScalar(-contact.gap);
      return true;
    } };
  return contact;
}

// `finishes` gives { leather, thread, metal } materials, and `shapes` the tools of
// the bags. `place(ring, bag, bone)` puts the mount where they are now, both in
// the space of the figure's root and in millimetres.
export function hangCharm(figure, { kind, box, id, socket, own, finishes, tile, shapes: { plate, cord, outline, beads }, at: [x, y, z] }) {
  if (figure.meta.stage !== 'adult') throw new RangeError('Charms are for the bags of adult figures');
  if (!charms.includes(kind)) throw new RangeError('Expected a charm: ' + charms.join(' or '));
  const mount = new Object3D(), bag = new Matrix4();
  mount.name = 'socket_charm';
  mount.matrixAutoUpdate = false;
  const looks = Object.fromEntries(Object.entries(finishes).map(([name, material]) => [name, own(material.clone())]));
  const add = (material, list) => {
    const mesh = new Mesh(own(merge(list, tile)), looks[material]);
    mesh.name = looks[material].name + '_charm_' + socket;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.contact = false;
    mount.add(mesh);
    for (const level of figure.lod) level.push(mesh);
    return mesh;
  };
  // Cable links of 4 mm, two for each step, and a ring round the ring of the strap.
  const link = (at, i) => new TorusGeometry(1.35, .42, 6, 14).scale(1, 1.75, 1).rotateY(tau / 8 + i * tau / 4).translate(0, -at, 0);
  const links = Array.from({ length: nodes }, (_, k) => add('metal', [
    ...[0, 1].filter(j => k < nodes - 1 || !j).map(j => link(k * step + j * step / 2 + 2, 2 * k + j)),
    ...k ? [] : [new TorusGeometry(3.4, .6, 8, 24).rotateY(tau / 4).translate(0, 1.6, 0)],
  ]));
  const foot = (nodes - 1) * step + 4, loose = [];
  if (kind === 'tag') {
    // It lies flat against the side of the bag.
    const [w, h] = [31, 50], low = foot + 7, side = list => list.map(shape => shape.rotateY(tau / 4));
    const edge = inset => outline(w, h, 7, 5, inset).map(p => p.setY(p.y - low + 5));
    loose.push(add('leather', side([plate(w, h, 3, { radius: 5.5, chamfer: .7, y: -low - h / 2 + 5, z: -1.5 }), cord(edge(.3), 1, { closed: true })])),
      add('thread', side([-1, 1].flatMap(face => beads(edge(3.4).map(p => p.setZ(1.6 * face)), 3.4, [2.3, .6, .5], { closed: true, out: new Vector3(0, 0, face) })))),
      add('metal', side([new TorusGeometry(2.7, .75, 8, 28).translate(0, -low, 1.5), new TorusGeometry(2.7, .75, 8, 28).translate(0, -low, -1.5),
        new TorusGeometry(4.6, .6, 8, 28).rotateY(tau / 4).translate(0, -low + 4.1, 0)])));
  } else {
    const r = 13, low = foot + 4 + r;
    loose.push(add('leather', [new SphereGeometry(r, 40, 28).translate(0, -low, 0)]),
      add('thread', beads(Array.from({ length: 60 }, (_, i) => new Vector3((r + .1) * Math.sin(tau * i / 60), (r + .1) * Math.cos(tau * i / 60) - low, 0)), 3.2, [2.2, .7, .6], { closed: true, zigzag: 1 })),
      add('metal', [new CylinderGeometry(3.2, 4.6, 2.4, 24).translate(0, r - low - .4, 0), new TorusGeometry(2.4, .6, 8, 24).rotateY(tau / 4).translate(0, r - low + 2.6, 0)]));
  }
  const contacts = [boxContact(mount, bag, box)];
  const rest = Array.from({ length: nodes }, (_, k) => [0, -k * step * .001, 0]);
  const chain = hangs(figure, { kind: 'chain', anchor: mount, rest, held: [{ node: 0 }], radius: .002, load: [{ node: nodes - 1, mass: 12 }], contacts, meshes: links, stiffness: 0 });
  const points = kind === 'ball' ? [{ at: [0, -(foot + 17) * .001, 0], radius: .013 }] :
    [-1, 1].flatMap(i => [0, 1].map(j => ({ at: [0, -(foot + 4 + j * 44) * .001, i * .0145], radius: .002 })));
  const drop = hangs(figure, { anchor: mount, parent: chain, node: nodes - 1, meshes: loose, pivot: [0, -foot * .001, 0], length: kind === 'ball' ? .017 : .03, radius: .013, points, contacts, damping: .1 });
  return {
    mount, chain, drop,
    place(ring, matrix, bone) {
      if (mount.parent !== bone) bone.add(mount);
      const world = v.set(x, y, z).applyMatrix4(ring).clone(), turn = new Matrix4().extractRotation(matrix).setPosition(world);
      bag.copy(turn).invert().multiply(matrix).scale(new Vector3(1000, 1000, 1000));
      mount.matrix.copy(bone.matrixWorld).invert().multiply(figure.root.matrixWorld).multiply(turn);
      mount.updateMatrixWorld(true);
    },
    dispose() { drop.remove(); chain.remove(); mount.removeFromParent(); },
  };
}
