// Nominal dimensions of the example props, in metres. The same parts
// describe the visible solids and the surfaces the fingers encounter.
import { BoxGeometry, CircleGeometry, CylinderGeometry, LatheGeometry, RingGeometry, Vector2, Group, Mesh, MeshStandardMaterial } from 'three';

export const OBJECTS = {
  key: {
    massKg: .026,
    parts: [
      { id: 'bow', half: [.012, .0026, .013], color: '#334053' },
      { id: 'blade', half: [.004, .0013, .019], center: [0, 0, .031], color: '#e4c590', metalness: .8 },
      { id: 'lock', half: [.032, .034, .012], center: [0, 0, .048], fixed: true, color: '#beab8e', metalness: .74 },
    ],
    handles: [{ part: 'bow', style: 'lateral' }],
    motion: { type: 'turn', axis: [0, 0, 1], angleDeg: 74, torqueNm: .18 },
  },
  lever: {
    massKg: .32,
    parts: [
      { id: 'rail', type: 'cylinder', radius: .014, height: .155, horizontal: true, center: [.075, 0, 0], color: '#b5a078', metalness: .8 },
      { id: 'stem', half: [.014, .014, .045], center: [0, 0, .045], color: '#b5a078', metalness: .8 },
      { id: 'rose', half: [.033, .045, .007], center: [0, 0, .088], fixed: true, color: '#a18f70', metalness: .8 },
    ],
    handles: [{ part: 'rail', style: 'wrap' }],
    motion: { type: 'turn', axis: [0, 0, 1], angleDeg: -28, torqueNm: .5 },
  },
  jar: {
    massKg: .58,
    parts: [
      { id: 'lid', type: 'cylinder', radius: .038, height: .075, color: '#933e2d', flutes: true, marker: '#f5cb80', bands: [[-.034, .002, '#edbb71']] },
      { id: 'neck', type: 'cylinder', radius: .030, height: .012, center: [0, -.032, 0], fixed: true, color: '#866449', thickness: .003 },
      { id: 'body', type: 'cylinder', radius: .036, height: .134, center: [0, -.105, 0], fixed: true, color: '#d5a25e', bands: [[-.055, .004, '#703123'], [.057, .001, '#703123']] },
    ],
    handles: [{ part: 'lid', style: 'wrap' }, { part: 'body', style: 'wrap' }],
    motion: { type: 'turn', axis: [0, 1, 0], angleDeg: 135, strokeDeg: 45, torqueNm: 1.24, rise: .079, carry: [0, .032, -.047] },
  },
};

export function createObjectProp(object, { segments = 48 } = {}) {
  const root = new Group(), moving = new Group(), fixed = new Group();
  root.add(moving, fixed);
  for (const part of object.parts) {
    const { center = [0, 0, 0], color = '#b1bac1' } = part;
    const geometry = shell(part, segments);
    const mesh = new Mesh(geometry, new MeshStandardMaterial({ color, roughness: .36, metalness: part.metalness ?? 0 }));
    mesh.name = part.id;
    decorate(mesh, part, segments);
    if (part.horizontal) mesh.rotation.z = -Math.PI / 2;
    mesh.position.fromArray(center);
    mesh.rotation.y = part.yaw ?? 0;
    mesh.castShadow = mesh.receiveShadow = true;
    (part.fixed ? fixed : moving).add(mesh);
  }
  return {
    root, moving, fixed,
    apply(frame) {
      for (const [group, pose] of [[fixed, frame.fixed], [moving, frame.moving]]) {
        group.position.fromArray(pose.position);
        group.quaternion.fromArray(pose.rotation);
      }
    },
    dispose() {
      root.removeFromParent();
      root.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
    },
  };
}
function shell(part, segments) {
  const { radius: r, height, thickness } = part;
  if (part.half) return new BoxGeometry(...part.half.map(v => v * 2));
  if (part.type === 'prism') return new CylinderGeometry(r, r, height, part.sides ?? 3).rotateY(Math.PI);
  const h = height / 2, round = Math.min(.001, r / 8, h / 8, (thickness ?? .002) / 2);
  // A rounded lip catches the light along the inside as well as the outside.
  const inside = thickness ? [[r - thickness + round, h], [r - thickness, h - round],
    [r - thickness, -h + thickness], [0, -h + thickness]] : [[0, h]];
  const profile = [[0, -h], [r - round, -h], [r, -h + round], [r, h - round], [r - round, h], ...inside];
  const geometry = new LatheGeometry(profile.map(p => new Vector2(...p)), part.flutes ? segments * 4 : segments);
  if (part.flutes) {
    const p = geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const flute = Math.floor(i / profile.length) % 4;
      if (flute > 1 && [2, 3].includes(i % profile.length)) {
        const k = 1 - .00032 / r;
        p.setXYZ(i, p.getX(i) * k, p.getY(i), p.getZ(i) * k);
      }
    }
    geometry.computeVertexNormals();
  }
  return geometry;
}

function decorate(mesh, part, segments) {
  const { radius, height, bands = [], marker } = part;
  const accent = (geometry, color, x, y, z) => {
    const item = new Mesh(geometry, new MeshStandardMaterial({ color, roughness: .32, metalness: .45 }));
    item.position.set(x, y, z);
    mesh.add(item);
  };
  for (const [at, width, color] of bands)
    accent(new CylinderGeometry(radius + .00008, radius + .00008, width, segments, 1, true), color, 0, at, 0);
  if (marker) {
    // An eccentric inlay makes the rotation legible even from overhead.
    accent(new RingGeometry(.70 * radius, .73 * radius, segments).rotateX(-Math.PI / 2), marker, 0, height / 2 + .00006, 0);
    accent(new CircleGeometry(.13 * radius, 24).rotateX(-Math.PI / 2), marker, 0, height / 2 + .00006, radius * .44);
  }
}
