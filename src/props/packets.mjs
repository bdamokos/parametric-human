// Printed foil in material coordinates. The slit has two rows of vertices,
// so it can close again on a backwards seek without changing topology.
import {
  BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, Group,
  LatheGeometry, Mesh, MeshStandardMaterial, Vector2,
} from 'three';
import { cut, lid, packets, wrapper } from '../shared/packet.mjs';

const inks = {
  chips_bag: [0xb3321e, 0xf19c24, 0xffd26a],
  snack_pouch: [0x115e61, 0x4ab79d, 0xffac31],
  sauce_sachet: [0x921e31, 0xdb4431, 0xf9b047],
  tray_lid: [0x243b80, 0x5076bb, 0xf6a442],
};

// Offset bands, a slice of citrus and the fine lines of the crimp.
function print(type, x, y) {
  const [ground, band, fruit] = inks[type], cream = 0xffefcb;
  const u = x - .04, v = (y - .54) * 2.45;
  const r = Math.hypot(u, v), a = Math.atan2(v, u);
  const line = y + .09 * x + .036 * Math.sin(3 * x + 1);
  let ink = ground;
  if (line > .45 && line < .84) ink = band;
  if (Math.abs(line - .885) < .013) ink = cream;
  if (r < .46) ink = r > .395 || Math.cos(9 * a) > .89 || r < .065 ? cream : fruit;
  if (type !== 'tray_lid' && (y < .054 || y > .948)) {
    return new Color(ground).multiplyScalar(1 + .28 * Math.cos(x * 118));
  }
  return new Color(ink);
}

function sheet(root, name, columns, rows, material, sample) {
  const geo = new BufferGeometry(), coords = [], colors = [], indices = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= columns; i++) {
    const { ink, at } = sample(i / columns, j / rows);
    coords.push(at);
    colors.push(ink.r, ink.g, ink.b);
    if (i && j) {
      const d = coords.length - 1, a = d - columns - 2;
      indices.push(a, a + 1, d, a, d, d - 1);
    }
  }
  const position = new Float32BufferAttribute(new Float32Array(3 * coords.length), 3).setUsage(DynamicDrawUsage);
  geo.setAttribute('position', position);
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  const mesh = new Mesh(geo, material);
  mesh.name = name;
  mesh.castShadow = mesh.receiveShadow = true;
  root.add(mesh);
  return map => {
    for (let i = 0; i < coords.length; i++) map(...coords[i]).toArray(position.array, 3 * i);
    position.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
  };
}

function pouch(root, type, material) {
  const { half, height } = packets[type], panels = [];
  for (const face of [1, -1]) for (const strip of [true, false]) {
    const name = (face > 0 ? 'front' : 'back') + (strip ? '_strip' : '_panel');
    panels.push(sheet(root, name, 80, strip ? 14 : 76, material, (u, v) => {
      const x = half * (2 * u - 1), slit = cut(x, half);
      const d = strip ? slit * v : slit + (height - slit) * v;
      return { ink: print(type, x / half, d / height), at: [x, d, face, strip] };
    }));
  }
  return state => {
    const map = wrapper(state);
    for (const write of panels) write(map);
  };
}

function cup(root, material) {
  const { half: r, height } = packets.tray_lid, h = height / 2;
  const profile = [[0, -h], [r - .004, -h], [r, -h + .004], [r, h - .002],
    [r + .001, h], [r - .002, h], [r - .002, h - .008], [0, h - .008]];
  const body = new Mesh(new LatheGeometry(profile.map(p => new Vector2(...p)), 64),
    new MeshStandardMaterial({ color: 0xfff3d9, roughness: .48, side: DoubleSide }));
  body.name = 'cup';
  body.castShadow = body.receiveShadow = true;
  root.add(body);
  const write = sheet(root, 'foil', 88, 52, material, (u, v) => {
    const x = u * (2 * r + .033) - r;
    const width = Math.max(Math.sqrt(Math.max(0, r * r - x * x)),
      x > 0 ? .010 * Math.sqrt(Math.max(0, Math.min(1, (r + .033 - x) / .006))) : 0);
    const z = (2 * v - 1) * width;
    const ink = x > r ? new Color(0xe4cc94) : print('tray_lid', x / r, .5 + z / (2 * r));
    return { ink, at: [x, z] };
  });
  return state => write(lid(state));
}

export function createPacketProp(type = 'chips_bag') {
  if (!Object.hasOwn(packets, type)) throw RangeError('Unknown packet ' + type);
  const root = new Group();
  root.name = type;
  const foil = new MeshStandardMaterial({ vertexColors: true, metalness: .23, roughness: .36, side: DoubleSide });
  const update = type === 'tray_lid' ? cup(root, foil) : pouch(root, type, foil);
  return {
    root,
    apply({ packet }) {
      if (packet.type !== type) throw RangeError('Expected a ' + type + ' frame');
      root.position.fromArray(packet.position);
      root.quaternion.fromArray(packet.rotation);
      update(packet);
    },
    dispose() {
      root.removeFromParent();
      for (const mesh of root.children) mesh.geometry.dispose();
      for (const material of new Set(root.children.map(mesh => mesh.material))) material.dispose();
    },
  };
}
