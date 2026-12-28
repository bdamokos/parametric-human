// Nominal dimensions of the example props, in metres. The same parts
// describe the visible solids and the surfaces the fingers encounter.
import { BoxGeometry, SphereGeometry, CircleGeometry, CylinderGeometry, LatheGeometry, RingGeometry, Vector2, Vector3, CatmullRomCurve3, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial } from 'three';
import { checkObjectFields } from '../shared/object-fields.mjs';
import { vesselLiquid } from './liquid.mjs';
import { loft } from './flatware.mjs';
import { placeSetting } from './place-setting.mjs';
import { roll } from './roll.mjs';

// Seconds for each piece of a pen stroke that takes `total` seconds in all. A
// hand slows in the bends, with the cube root of the curvature (Lacquaniti et
// al. 1983, Acta Psychologica 54:115), and an even speed looks uneven.
// Lines straighter than `gentle` (1/m) go no faster, and the pen gets up to
// speed over the first `run` metres and slows down over the last.
function penTimes(line, total, { gentle = 35, run = .004, slowest = .35 } = {}) {
  const last = line.length - 1, along = [0], a = new Vector3(), b = new Vector3();
  for (let i = 1; i <= last; i++) along.push(along[i - 1] + line[i].distanceTo(line[i - 1]));
  let bend = line.map((p, i) => i && i < last ? 2 * a.subVectors(p, line[i - 1]).angleTo(b.subVectors(line[i + 1], p)) / (along[i + 1] - along[i - 1]) : 0);
  // A spline through points a few millimetres apart kinks a little at each.
  bend = bend.map((x, i) => (bend[Math.max(0, i - 1)] + 2 * x + bend[Math.min(last, i + 1)]) / 4);
  const slow = bend.map((x, i) => (gentle ** 4 + x ** 4) ** (1 / 12) / (slowest + (1 - slowest) * Math.sqrt(Math.min(1, along[i] / run, (along[last] - along[i]) / run))));
  const times = slow.slice(1).map((x, i) => (along[i + 1] - along[i]) * (x + slow[i]) / 2), sum = times.reduce((a, b) => a + b);
  return times.map(x => x * total / sum);
}

// A continuous cursive "hello", measured in millimetres on the sheet.
// Seen from the writer's side, the line advances towards negative X.
function greeting() {
  const points = [
    [0, 3], [4, 8], [8, 17], [7, 19], [4, 16], [2, 7], [1, 0],
    [4, 6], [8, 9], [10, 7], [9, 1], [11, 0], [15, 3],
    [20, 7], [19, 9], [16, 8], [14, 4], [15, 1], [18, 0], [23, 3],
    [29, 13], [30, 18], [28, 19], [25, 14], [23, 5], [24, 1], [27, 0],
    [32, 4], [38, 14], [39, 18], [37, 19], [34, 14], [32, 5], [33, 1], [36, 0],
    [40, 4], [43, 8], [48, 9], [50, 6], [48, 1], [44, 0], [41, 3],
    [42, 7], [46, 9], [50, 7], [54, 6], [59, 9],
  ].map(([x, y]) => new Vector3(-x / 1000, 0, y / 1000));
  const ink = new CatmullRomCurve3(points).getPoints(140), times = penTimes(ink, 3.07);
  return ink.map((p, i) => ({ offset: p.toArray(), seconds: i ? times[i - 1] : .28 }))
    .concat({ offset: [-.064, .009, .011], seconds: .24 });
}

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
    motion: { type: 'turn', axis: [0, 1, 0], angleDeg: 68, strokeDeg: 34, torqueNm: 1.36, pitch: .014, rise: .089, carry: [0, .02, -.02] },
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
      { id: 'nib', type: 'cylinder', radius: .0018, height: .008, center: [0, .004, 0], color: '#b19149', metalness: .8,
        roundness: 1, sections: [[-.004, .00015, .00015], [-.003, .0005, .0005], [.003, .0018, .0018], [.004, .0018, .0018]] },
    ],
    handles: [{ part: 'barrel', offset: -.036, style: 'tripod' }],
    motion: { type: 'path', held: true, ink: '#173c6b', paperDeg: { right: 12, left: -28 }, start: [0, .009, .003], poses: greeting() },
  },
  glass: {
    massKg: .41,
    parts: [
      { id: 'glass', type: 'cylinder', radius: .033, height: .124, thickness: .002,
        color: '#b3deda', opacity: .31, liquid: { color: '#e78421', fill: .76 } },
    ],
    handles: [{ part: 'glass', style: 'wrap' }],
    motion: { type: 'path', mirror: true, poses: [
      { offset: [.02, .086, .01], seconds: .58 },
      { offset: [.06, .081, .018], rotation: [0, 0, -.54, .84167], seconds: 1.12, pour: true, fill: .45 },
      { offset: [.024, .084, .008], seconds: .73 },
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
    massKg: .41,
    parts: [
      { id: 'lid', type: 'cylinder', radius: .036, height: .016, color: '#82352c', flutes: true, marker: '#fff2bd', metalness: .38 },
      { id: 'neck', type: 'cylinder', radius: .028, height: .022, center: [0, -.006, 0], fixed: true,
        color: '#a69768', thickness: .003, bands: [[-.005, .002, '#c2b98d']] },
      { id: 'body', type: 'cylinder', radius: .0335, height: .115, center: [0, -.073, 0], fixed: true,
        color: '#ac6031', bands: [[0, .048, '#e8dabe'], [.026, .004, '#973c30'], [-.026, .004, '#973c30']] },
    ],
    handles: [{ part: 'lid', style: 'cap' }, { part: 'body', style: 'wrap', offset: .002 }],
    motion: { type: 'turn', axis: [0, 1, 0], angleDeg: 135, strokeDeg: 34, torqueNm: 1.24, pitch: .012, rise: .068, carry: [0, .02, -.01] },
  },
  waterBottle: {
    massKg: .49,
    parts: [
      { id: 'cap', type: 'cylinder', radius: .014, height: .015, color: '#12658c', marker: '#f7edc9', flutes: true },
      { id: 'neck', type: 'cylinder', radius: .012, height: .039, center: [0, -.016, 0], fixed: true,
        color: '#92b2c3', thickness: .0018, bands: [[.006, .003, '#27688a']] },
      { id: 'shoulder', type: 'cylinder', radius: .031, height: .018, center: [0, -.044, 0], color: '#a1c6d3', fixed: true,
        roundness: 1, sections: [[-.009, .031, .031], [-.005, .030, .030], [0, .026, .026], [.006, .015, .015], [.009, .012, .012]] },
      { id: 'body', type: 'cylinder', radius: .031, height: .147, center: [0, -.1265, 0], fixed: true,
        color: '#a1c6d3', bands: [[.0085, .046, '#f4f4ec'], [-.023, .017, '#176989']] },
    ],
    handles: [{ part: 'cap', style: 'cap' }, { part: 'body', style: 'wrap' }],
    motion: { type: 'turn', axis: [0, 1, 0], angleDeg: 360, strokeDeg: 48, seed: 7, torqueNm: .48, pitch: .011, rise: .053, carry: [0, .02, 0] },
  },
  canister: {
    massKg: .58,
    parts: [
      { id: 'lid', type: 'cylinder', radius: .038, height: .075, color: '#933e2d', flutes: true, marker: '#f5cb80', bands: [[-.034, .002, '#edbb71']] },
      { id: 'neck', type: 'cylinder', radius: .030, height: .012, center: [0, -.032, 0], fixed: true, color: '#866449', thickness: .003 },
      { id: 'body', type: 'cylinder', radius: .036, height: .134, center: [0, -.105, 0], fixed: true, color: '#d5a25e', bands: [[-.055, .004, '#703123'], [.057, .001, '#703123']] },
    ],
    handles: [{ part: 'lid', style: 'wrap', offset: .009 }, { part: 'body', style: 'wrap' }],
    motion: { type: 'turn', axis: [0, 1, 0], angleDeg: 135, strokeDeg: 45, torqueNm: 1.24, pitch: .012, rise: .079, carry: [0, .032, -.047] },
  },
};

export function createObjectProp(object, options = {}) {
  const unknown = Object.keys(options).find(key => key !== 'segments');
  if (unknown !== undefined) throw RangeError('Unknown option ' + unknown + '. Expected segments');
  checkObjectFields(object, { meshOnly: true });
  const { segments = 48 } = options;
  const root = new Group(), moving = new Group(), fixed = new Group();
  root.add(moving, fixed);
  const liquids = [], morsels = [], rolls = [];
  const draw = object.motion?.ink && trace(object.motion, fixed);
  for (const part of object.parts) {
    const { center = [0, 0, 0], color = '#b1bac1' } = part;
    if (part.bite) {
      const food = roll({ ...part, color }, segments);
      for (const mesh of [food.group, food.mouthful]) mesh.position.fromArray(center);
      food.group.name = part.id;
      moving.add(food.group);
      const apart = new Group();
      apart.add(food.mouthful);
      root.add(apart);
      rolls.push({ ...food, apart });
      continue;
    }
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
    mesh.rotation.y = (part.yaw ?? 0) * Math.PI / 180;
    mesh.castShadow = mesh.receiveShadow = true;
    (part.fixed ? fixed : moving).add(mesh);
  }
  const course = object.motion?.course;
  const setting = course && placeSetting(course, morsels.shift(), segments);
  if (setting) root.add(setting.table);
  return {
    root, moving, fixed,
    apply(frame) {
      for (const [group, pose] of [[fixed, frame.fixed], [moving, frame.moving]]) {
        group.position.fromArray(pose.position);
        group.quaternion.fromArray(pose.rotation);
      }
      for (const liquid of liquids) liquid.update(moving.quaternion, frame.fill);
      if (draw) draw(frame);
      setting?.apply(frame);
      for (const { whole, body, mouthful, apart } of rolls) {
        const { squeeze = 0, torn, position, rotation } = frame.mouthful ?? {}, hold = torn && !frame.eaten ? { position, rotation } : frame.moving;
        whole.visible = !torn;
        body.visible = !!torn;
        for (const piece of [whole, body, mouthful]) piece.userData.squeeze(squeeze);
        apart.position.fromArray(hold.position);
        apart.quaternion.fromArray(hold.rotation);
        mouthful.visible = !!torn && !frame.eaten;
      }
    },
    dispose() {
      root.removeFromParent();
      root.traverse(o => { if (o.isInstancedMesh) o.dispose(); o.geometry?.dispose(); o.material?.dispose(); });
    },
  };
}
// Round the edges of a smaller box while retaining its outer dimensions.
// The central cell of each face spans the flat area between the fillets.
function roundedBox(half, radius) {
  const steps = 7, geometry = new BoxGeometry(2, 2, 2, steps, steps, steps);
  const { position, normal } = geometry.attributes;
  const p = new Vector3(), n = new Vector3();
  for (let i = 0; i < position.count; i++) {
    for (let k = 0; k < 3; k++) {
      const u = position.getComponent(i, k), side = Math.sign(u);
      p.setComponent(k, side * (half[k] - radius));
      n.setComponent(k, side * Math.max(0, Math.abs(u) - 1 / steps));
    }
    p.addScaledVector(n.normalize(), radius);
    position.setXYZ(i, p.x, p.y, p.z);
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  return geometry;
}

function shell(part, segments) {
  if (part.sections) return loft(part, segments);
  const { radius: r, height, thickness } = part;
  if (part.morsel) return new SphereGeometry(1, segments, Math.ceil(segments / 2)).scale(...part.half);
  if (part.cornerRadius) return roundedBox(part.half, part.cornerRadius);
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
    // Continue the index mark onto the skirt so it remains visible under
    // the palm. Its position on the lid is fixed throughout each regrip.
    accent(new RingGeometry(.70 * radius, .73 * radius, segments).rotateX(-Math.PI / 2), marker, 0, height / 2 + .00006, 0);
    accent(new CircleGeometry(.16 * radius, 24).rotateX(-Math.PI / 2), marker, 0, height / 2 + .00006, radius * .42);
    const arc = .28;
    accent(new RingGeometry(.4 * radius, .98 * radius, 8, 1, -Math.PI / 2 - arc / 2, arc).rotateX(-Math.PI / 2),
      marker, 0, height / 2 + .00008, 0);
    accent(new CylinderGeometry(radius + .0001, radius + .0001, .95 * height, 8, 1, true, -arc / 2, arc), marker, 0, 0, 0);
  }
}

// A tool can leave a line only while both ends of a stroke are on the
// plane. A seek rebuilds the visible length from the same path keys.
function trace({ poses, start, ink }, fixed) {
  const segments = [];
  const trail = new InstancedMesh(new BoxGeometry(1, .0002, .00094).translate(.5, .0001, 0),
    new MeshStandardMaterial({ color: ink, roughness: 1 }), poses.length);
  trail.name = 'ink';
  for (const [i, key] of poses.entries()) {
    const a = i ? poses[i - 1].offset : start, b = key.offset;
    if (a[1] || b[1]) continue;
    const dx = b[0] - a[0], dz = b[2] - a[2], length = Math.hypot(dx, dz);
    if (!length) continue;
    const matrix = new Matrix4().makeRotationY(-Math.atan2(dz, dx));
    matrix.setPosition(...a).scale(new Vector3(length + .00019, 1, 1));
    trail.setMatrixAt(segments.length, matrix);
    segments.push({ matrix, i });
  }
  trail.count = segments.length;
  trail.computeBoundingSphere();
  fixed.add(trail);
  const tip = new Matrix4(), scale = new Vector3(1, 1, 1);
  let partial = -1;
  return frame => {
    // All complete strokes share a draw. Restore the last partial segment
    // before clipping the next one, even if the caller seeks backwards.
    if (partial !== -1) trail.setMatrixAt(partial, segments[partial].matrix);
    partial = segments.findIndex(s => s.i >= frame.segment);
    trail.count = partial === -1 ? segments.length : partial;
    if (partial !== -1 && segments[partial].i === frame.segment && frame.progress > 0) {
      scale.x = frame.progress;
      trail.setMatrixAt(partial, tip.copy(segments[partial].matrix).scale(scale));
      trail.count++;
    }
    trail.instanceMatrix.needsUpdate = true;
  };
}
