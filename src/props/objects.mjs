// Nominal dimensions of the example props, in metres. The same parts
// describe the visible solids and the surfaces the fingers encounter.
import { BoxGeometry, SphereGeometry, CircleGeometry, CylinderGeometry, LatheGeometry, RingGeometry, Vector2, Group, Mesh, MeshStandardMaterial } from 'three';
import { vesselLiquid } from './liquid.mjs';

export const OBJECTS = {
  tumbler: {
    massKg: .32,
    parts: [
      { id: 'glass', type: 'cylinder', radius: .033, height: .124, thickness: .002,
        color: '#b3deda', opacity: .31, liquid: { color: '#e78421', fill: .79 } },
    ],
    handles: [{ part: 'glass', style: 'wrap', offset: -.007 }],
    motion: { type: 'sip', rim: 'glass', after: .67 },
  },
  jam: {
    massKg: .43,
    parts: [
      { id: 'lid', type: 'cylinder', radius: .043, height: .023, color: '#b09760', metalness: .6, flutes: true, marker: '#4d3021' },
      { id: 'rim', type: 'cylinder', radius: .035, height: .012, center: [0, -.006, 0], fixed: true, color: '#7f3b2b', thickness: .003 },
      { id: 'body', type: 'cylinder', radius: .0385, height: .128, center: [0, -.076, 0], fixed: true, color: '#922c32',
        bands: [[-.046, .003, '#f5cb80'], [0, .051, '#ede2ca'], [.046, .003, '#f5cb80']] },
    ],
    handles: [{ part: 'lid', style: 'cap' }, { part: 'body', style: 'wrap', offset: -.004 }],
    motion: { type: 'turn', axis: [0, 1, 0], angleDeg: 68, strokeDeg: 34, torqueNm: 1.36, rise: .089, carry: [0, .039, -.056] },
  },
  switch: {
    massKg: .018,
    parts: [
      { id: 'button', half: [.021, .021, .008], color: '#e5e4d8' },
      { id: 'surround', half: [.046, .046, .009], center: [0, 0, .017], fixed: true, color: '#414952' },
    ],
    handles: [{ part: 'button', style: 'press' }],
    motion: { type: 'path', poses: [
      { offset: [0, 0, .006], seconds: .14 }, { offset: [0, 0, .006], seconds: .19 },
      { offset: [0, 0, 0], seconds: .13 },
    ] },
  },
  pen: {
    massKg: .017,
    parts: [
      { id: 'barrel', type: 'cylinder', radius: .0056, height: .136, center: [0, .076, 0],
        color: '#28313c', bands: [[-.044, .003, '#b19149'], [.064, .003, '#b19149']] },
      { id: 'nib', type: 'cylinder', radius: .0018, height: .008, center: [0, .004, 0], color: '#b19149', metalness: .8 },
    ],
    handles: [{ part: 'barrel', offset: -.036, style: 'tripod' }],
    motion: { type: 'path', held: true, ink: '#27456a', start: [0, .024, 0], poses: [
      { offset: [0, 0, 0], seconds: .34 },
      { offset: [.01, 0, .016], seconds: .18 }, { offset: [.007, 0, -.003], seconds: .17 },
      { offset: [.016, 0, .007], seconds: .13 }, { offset: [.023, 0, -.002], seconds: .12 },
      { offset: [.028, 0, .009], seconds: .13 }, { offset: [.026, 0, 0], seconds: .12 },
      { offset: [.047, 0, .006], seconds: .18 }, { offset: [.051, .009, .008], seconds: .16 },
    ] },
  },
  glass: {
    massKg: .41,
    parts: [
      { id: 'glass', type: 'cylinder', radius: .033, height: .124, thickness: .002,
        color: '#b3deda', opacity: .31, liquid: { color: '#e78421', fill: .76 } },
    ],
    handles: [{ part: 'glass', style: 'wrap' }],
    motion: { type: 'path', mirror: true, poses: [
      { offset: [.02, .157, .025], seconds: .64 },
      { offset: [.06, .20, .04], rotation: [0, 0, -.54, .84167], seconds: .93, pour: true, fill: .45 },
      { offset: [.06, .20, .04], rotation: [0, 0, -.54, .84167], seconds: .25 },
      { offset: [.024, .128, .02], seconds: .73 },
      { offset: [0, 0, 0], seconds: .6 },
    ] },
  },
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
    motion: { type: 'turn', axis: [0, 0, 1], angleDeg: -28, torqueNm: .5, returnSeconds: .28 },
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
  const liquids = [], morsels = [];
  const draw = object.motion?.ink && trace(object.motion, fixed);
  for (const part of object.parts) {
    const { center = [0, 0, 0], color = '#b1bac1' } = part;
    const geometry = shell(part, segments);
    const mesh = new Mesh(geometry, new MeshStandardMaterial({ color, roughness: .36, metalness: part.metalness ?? 0 }));
    mesh.name = part.id;
    if (part.morsel) morsels.push(mesh);
    if (part.opacity !== undefined) {
      mesh.material.transparent = true;
      mesh.material.opacity = part.opacity;
      mesh.material.depthWrite = false;
    }
    if (part.liquid) {
      const liquid = vesselLiquid(part, segments);
      liquids.push(liquid);
      mesh.add(liquid.mesh);
    }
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
      for (const liquid of liquids) liquid.update(moving.quaternion, frame.fill);
      if (draw) draw(frame);
      for (const piece of morsels) {
        const left = 1 - (frame.eaten ?? 0);
        piece.visible = left > 0;
        piece.scale.setScalar(left);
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
  if (part.bowl || part.morsel) {
    const [x, y, z] = part.half;
    const geometry = new SphereGeometry(1, segments, Math.ceil(segments / 2));
    if (part.bowl) {
      const p = geometry.attributes.position;
      for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * .3 + (1 - p.getX(i) ** 2 - p.getY(i) ** 2));
      geometry.computeVertexNormals();
    }
    return geometry.scale(x, y, z);
  }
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

// A tool can leave a line only while both ends of a stroke are on the
// plane. A seek rebuilds the visible length from the same path keys.
function trace({ poses, start, ink }, fixed) {
  const segments = [];
  for (const [i, key] of poses.entries()) {
    const a = i ? poses[i - 1].offset : start, b = key.offset;
    if (a[1] || b[1]) continue;
    const dx = b[0] - a[0], dz = b[2] - a[2], length = Math.hypot(dx, dz);
    if (!length) continue;
    const line = new Mesh(new BoxGeometry(length, .0002, .00094).translate(length / 2, 0, 0),
      new MeshStandardMaterial({ color: ink }));
    line.position.fromArray(a);
    line.rotation.y = -Math.atan2(dz, dx);
    fixed.add(line);
    segments.push({ line, i });
  }
  return frame => {
    for (const { line, i } of segments) {
      line.scale.x = i < frame.segment ? 1 : i === frame.segment ? frame.progress : 0;
      line.visible = line.scale.x > 0;
    }
  };
}
