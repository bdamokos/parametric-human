// MIT code · CC0 1.0 procedural geometry. The box origin is its dispensing slot.
import { BoxGeometry, BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Group, Mesh, MeshStandardMaterial, Shape, ShapeGeometry, Path } from 'three';
import { addGrain, GRAIN } from './aid-grain.mjs';
import { ACROSS, DOWN, count, sheets } from '../shared/napkin.mjs';

function carton(root, color) {
  const board = new MeshStandardMaterial({ color: color ?? 0x528584, roughness: .8, side: DoubleSide });
  const trim = new MeshStandardMaterial({ color: 0xe7d9bb, roughness: .88 });
  const piece = (x, y, z, w, h, d, material = board) => {
    const part = new Mesh(new BoxGeometry(w, h, d), material);
    part.position.set(x, y, z);
    root.add(part);
  };
  piece(0, -.084, 0, .224, .002, .114);
  for (const s of [-1, 1]) {
    piece(0, -.042, s * .056, .224, .084, .002);
    piece(s * .111, -.042, 0, .002, .084, .111);
    for (const y of [-.064, -.071]) {
      piece(0, y, s * .057, .224, .0025, .0005, trim);
      piece(s * .112, y, 0, .0005, .0025, .114, trim);
    }
  }
  const lid = new Shape();
  lid.moveTo(-.112, -.057);
  lid.lineTo(.112, -.057);
  lid.lineTo(.112, .057);
  lid.lineTo(-.112, .057);
  const slot = new Path();
  slot.absellipse(0, 0, .077, .018, 0, 2 * Math.PI, true);
  lid.holes.push(slot);
  root.add(new Mesh(new ShapeGeometry(lid, 36).rotateX(-Math.PI / 2), board));
}

function sheet(kind, color) {
  const geometry = new BufferGeometry(), indices = [], colours = [], uv = [];
  const woven = kind === 'cloth_napkin', base = new Color(color ?? (woven ? 0x94c4d2 : kind === 'tissue' ? 0xfffcf6 : 0xf3e7d2));
  for (let j = 0; j <= DOWN; j++) for (let i = 0; i <= ACROSS; i++) {
    const a = i + j * (ACROSS + 1);
    if (i && j) indices.push(a - ACROSS - 2, a - 1, a, a, a - ACROSS - 1, a - ACROSS - 2);
    uv.push(i / ACROSS, j / DOWN);
    const hem = Math.min(i, ACROSS - i, j, DOWN - j);
    const shade = woven ? (hem === 2 ? .54 : hem === 0 ? .8 : 1) : 1 - .04 * (hem === 1 && kind === 'paper_napkin');
    colours.push(base.r * shade, base.g * shade, base.b * shade);
  }
  geometry.setIndex(indices);
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colours), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: woven ? .96 : .88, side: DoubleSide });
  if (woven) {
    material.name = 'Thing_fabric';
    addGrain([material]);
    material.normalMap.repeat.set(.42 / GRAIN, .25 / GRAIN);
  }
  return new Mesh(geometry, material);
}

export function createNapkin(kind = 'cloth_napkin', { color } = {}) {
  const root = new Group();
  root.name = kind;
  let mesh;
  if (kind === 'tissue_box') carton(root, color);
  else {
    if (!sheets.includes(kind)) throw RangeError('Unknown napkin ' + kind);
    root.add(mesh = sheet(kind, color));
    mesh.visible = false;
  }
  const materials = new Set(root.children.map(m => m.material));
  for (const part of root.children) part.castShadow = part.receiveShadow = true;
  return { kind, root, mesh, dispose() {
    root.removeFromParent();
    for (const part of root.children) part.geometry.dispose();
    for (const material of materials) {
      material.normalMap?.dispose();
      material.dispose();
    }
  } };
}

export function updateNapkin(prop, state) {
  if (prop.kind === 'tissue_box') {
    prop.root.visible = Boolean(state.box);
    if (state.box) {
      prop.root.position.copy(state.box.position);
      prop.root.quaternion.copy(state.box.quaternion);
    }
    return;
  }
  if (prop.kind !== state.kind) throw RangeError('Expected a ' + state.kind);
  const { geometry } = prop.mesh;
  geometry.attributes.position.array.set(state.positions);
  geometry.attributes.position.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  prop.mesh.visible = true;
}
