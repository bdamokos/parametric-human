// MIT code · CC0 1.0 procedural geometry. Dimensions in metres.
import {
  BoxGeometry, BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, Mesh, Quaternion, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { builder, DETAIL, dress, v } from './parts.mjs';

const detail = DETAIL.live;
const up = v(0, 1, 0), forward = v(0, 0, 1);

function prop(group, materials, update) {
  let disposed = false;
  return { group, update, dispose() {
    if (disposed) return;
    disposed = true;
    const geometries = new Set();
    group.traverse(object => { if (object.isMesh) geometries.add(object.geometry); });
    for (const geometry of geometries) geometry.dispose();
    for (const material of Object.values(materials)) material.dispose();
  } };
}

function block(parts, material, size, center, bevel = 0) {
  const geometry = bevel ? new RoundedBoxGeometry(...size, 2, bevel) : new BoxGeometry(...size);
  parts.put(material, geometry.translate(...center));
}

/** The box's local origin is at the centre of its cardboard shell. */
export function createCarryBox(plan) {
  const { x: width, y: height, z: depth } = plan.size;
  const edge = Math.min(width, height, depth) * .009;
  const top = height / 2, front = depth / 2, tape = width * .135;
  const parts = builder(detail);
  block(parts, 'kraft', [width, height - edge * .3, depth], [0, -edge * .15, 0], edge);
  // Two outer flaps meet under the packing tape. The tape folds over both ends.
  for (const side of [-1, 1]) {
    block(parts, side < 0 ? 'flap' : 'kraft', [width / 2 - edge * 1.4, edge * .5, depth - edge * 1.7],
      [side * (width / 4 - edge * .25), top - edge * .26, 0], edge * .23);
    block(parts, 'tape', [tape, height * .22, edge * .37], [0, top - height * .11 - edge * .5, side * (front - edge * .09)], edge * .16);
    block(parts, 'fold', [width * .94, edge * .36, edge * .15], [0, top - edge * 2.45, side * (front + edge * .05)]);
  }
  block(parts, 'tape', [tape, edge * .42, depth - edge * 1.05], [0, top - edge * .16, 0], edge * .2);
  // A small shipping label on one end, clear of the palms on the sides.
  const labelX = width * .265, labelY = height * .095, labelZ = front + edge * .055;
  block(parts, 'label', [width * .25, height * .22, edge * .3], [labelX, labelY, labelZ], edge * .14);
  for (const [i, weight] of [1, 2, 1, 1, 3, 1, 2, 1, 3, 2, 1].entries()) {
    block(parts, 'print', [width * .0046 * weight, height * .079, edge * .13],
      [labelX + (i - 5) * width * .0175, labelY - height * .037, labelZ + edge * .18]);
  }
  block(parts, 'print', [width * .132, height * .012, edge * .13],
    [labelX - width * .022, labelY + height * .06, labelZ + edge * .18]);
  const materials = dress({}, {
    kraft: { color: '#b18759', roughness: .88 }, flap: { color: '#ba9366', roughness: .9 },
    tape: { color: '#d3b382', roughness: .36 }, fold: { color: '#9e744f', roughness: .94 },
    label: { color: '#ece6d8', roughness: .78 }, print: { color: '#3e3934', roughness: .84 },
  });
  const group = parts.group(materials, 'carry-box');
  return prop(group, materials, ({ center, orientation }) => {
    group.position.copy(center);
    group.quaternion.copy(orientation);
  });
}

// The leash solver supplies 25 evenly sampled points, including both ends.
const ropePoints = 25, ropeSides = 8;
function leashRope(material, radius) {
  const positions = new BufferAttribute(new Float32Array(ropePoints * ropeSides * 3), 3).setUsage(DynamicDrawUsage);
  const normals = positions.clone().setUsage(DynamicDrawUsage);
  const indices = [];
  for (let i = 0; i < ropePoints - 1; i++) {
    for (let j = 0; j < ropeSides; j++) {
      const a = i * ropeSides + j, b = i * ropeSides + (j + 1) % ropeSides;
      indices.push(a, b, a + ropeSides, b, b + ropeSides, a + ropeSides);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', positions).setAttribute('normal', normals).setIndex(indices);
  const mesh = new Mesh(geometry, material);
  mesh.name = 'leash-rope';
  mesh.castShadow = true;
  mesh.visible = false;
  const tangent = new Vector3(), lastTangent = new Vector3();
  const normal = new Vector3(), binormal = new Vector3(), radial = new Vector3();
  const turn = new Quaternion();
  const ring = Array.from({ length: ropeSides }, (_, i) => {
    const angle = 2 * Math.PI * i / ropeSides;
    return [Math.cos(angle), Math.sin(angle)];
  });
  return { mesh, update(points) {
    lastTangent.copy(forward);
    normal.copy(up);
    for (const [i, point] of points.entries()) {
      tangent.subVectors(points[Math.min(i + 1, points.length - 1)], points[Math.max(0, i - 1)]);
      if (tangent.lengthSq() < 1e-14) tangent.copy(lastTangent);
      tangent.normalize();
      // Carry the ring orientation along the curve without changing its twist.
      normal.applyQuaternion(turn.setFromUnitVectors(lastTangent, tangent));
      binormal.crossVectors(tangent, normal);
      lastTangent.copy(tangent);
      for (const [j, [cos, sin]] of ring.entries()) {
        radial.copy(normal).multiplyScalar(cos).addScaledVector(binormal, sin);
        const index = i * ropeSides + j;
        normals.setXYZ(index, radial.x, radial.y, radial.z);
        positions.setXYZ(index, point.x + radius * radial.x, point.y + radius * radial.y, point.z + radius * radial.z);
      }
    }
    positions.needsUpdate = normals.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    mesh.visible = true;
  } };
}

/** A D-shaped handle in the hand's local frame, with a rope to the collar. */
export function createDogLeash(plan) {
  const { gripRadius } = plan;
  const materials = dress({}, {
    grip: { color: '#262f31', roughness: .83 }, webbing: { color: '#1a6f6a', roughness: .82 },
    binding: { color: '#2a9990', roughness: .73 }, metal: { color: '#afbdc1', metalness: .74, roughness: .35 },
  });
  const parts = builder(detail);
  parts.rod('grip', [-.060, 0, 0], [.060, 0, 0], gripRadius);
  for (const side of [-1, 1]) {
    parts.rod('grip', [side * .055, 0, 0], [side * .064, 0, 0], gripRadius * 1.07);
    parts.tube('webbing', [[side * .060, 0, .003], [side * .064, 0, .031],
      [side * .050, 0, .077], [side * .025, 0, .097], [0, 0, .105]], .0053, { fillet: .013 });
    parts.rod('binding', [side * .060, 0, .011], [side * .061, 0, .020], .006);
  }
  parts.rod('binding', [0, 0, .090], [0, 0, .109], .0067);
  const group = parts.group(materials, 'dog-leash');
  const clipParts = builder(detail);
  clipParts.rod('metal', [0, 0, -.047], [0, 0, -.030], .0062, .0052);
  clipParts.tube('metal', [[0, 0, -.041], [.012, 0, -.033], [.014, 0, -.008],
    [.008, 0, .002], [-.004, 0, .002], [-.011, 0, -.007], [-.009, 0, -.016]], .0032, { fillet: .007 });
  clipParts.rod('metal', [-.009, 0, -.016], [.003, 0, -.031], .0024);
  const clip = clipParts.group(materials, 'leash-clip');
  const rope = leashRope(materials.webbing, .0043);
  group.add(rope.mesh, clip);
  clip.visible = false;
  const inverse = new Quaternion(), direction = new Vector3();
  const points = Array.from({ length: ropePoints }, () => new Vector3());
  return prop(group, materials, ({ handle, gripTurn, line, anchor }) => {
    group.position.copy(handle);
    group.quaternion.copy(gripTurn);
    inverse.copy(gripTurn).invert();
    points.forEach((point, i) => point.copy(line[i]).sub(handle).applyQuaternion(inverse));
    clip.position.copy(anchor).sub(handle).applyQuaternion(inverse);
    direction.subVectors(clip.position, points.at(-3)).normalize();
    clip.quaternion.setFromUnitVectors(forward, direction);
    clip.visible = true;
    rope.update(points);
  });
}
