import { MathUtils, Matrix4, Vector3 } from 'three';
import { posedWriter } from '../garment.mjs';
import { shapeChanged } from '../shared/own-geometry.mjs';
import { shader } from '../shared/shade-again.mjs';
import { runs, upload } from '../shared/upload.mjs';

const { clamp, smoothstep } = MathUtils;

// The two skin folds in a deeply bent knee can lap over one another. Keep the
// covered part just inside the knit's eased contour. Only intact stitches
// have a matching skin vertex, including both copies on a texture seam.
function fitSkin(cloth, { mesh: body, stitches }, patches) {
  // A hand may put a layer on the skin later. This writes below it.
  const { geometry } = body, mesh = Object.create(body, { geometry: { value: geometry } });
  const paired = new Map(patches.flatMap(({ points }) => points.map(({ i }) => [i, []])));
  const ids = new Set();
  stitches.forEach((stitch, i) => {
    if (!paired.has(stitch)) return;
    paired.get(stitch).push(i);
    ids.add(i);
  });
  const faces = [], index = cloth.geometry.index.array;
  for (let k = 0; k < index.length; k += 3) {
    const face = [index[k], index[k + 1], index[k + 2]];
    if (face.some(i => paired.has(i))) faces.push(face);
  }
  const { index: { array: corners }, attributes: { position, normal } } = geometry, shaded = new Set();
  for (let k = 0; k < corners.length; k += 3) {
    const a = corners[k], b = corners[k + 1], c = corners[k + 2];
    if (ids.has(a) || ids.has(b) || ids.has(c)) shaded.add(a).add(b).add(c);
  }
  const shade = shader(geometry, ids), spans = runs(new Set([...ids, ...shaded]), 64);
  const normals = Array.from(shaded, i => [i, new Vector3()]), saved = new Map(Array.from(ids, i => [i, new Vector3()]));
  const p = new Vector3(), q = new Vector3(), work = new Vector3(), out = new Vector3(), into = new Matrix4();
  let active = false;
  function changed() {
    upload(position, spans);
    upload(normal, spans);
    shapeChanged(geometry, spans);
  }
  return {
    reset() {
      if (!active) return;
      for (const [i, before] of saved) position.setXYZ(i, before.x, before.y, before.z);
      for (const [i, before] of normals) normal.setXYZ(i, before.x, before.y, before.z);
      changed();
      active = false;
    },
    apply(moved) {
      if (!moved.length || !ids.size) return;
      const sums = new Map(moved.map(({ i }) => [i, new Vector3()])), cache = new Map();
      const world = i => {
        if (!cache.has(i)) cache.set(i, cloth.getVertexPosition(i, new Vector3()).applyMatrix4(cloth.matrixWorld));
        return cache.get(i);
      };
      for (const face of faces) {
        if (!face.some(i => sums.has(i))) continue;
        const [a, b, c] = face.map(world);
        out.subVectors(b, a).cross(work.subVectors(c, a)).normalize();
        for (const i of face) sums.get(i)?.add(out);
      }
      const write = posedWriter(mesh);
      into.copy(mesh.matrixWorld).invert();
      for (const [i, before] of saved) before.fromBufferAttribute(position, i);
      for (const [i, before] of normals) before.fromBufferAttribute(normal, i);
      for (const { i, limit, clearance } of moved) {
        const normal = sums.get(i);
        p.copy(world(i)).addScaledVector(normal.normalize(), -clearance).applyMatrix4(into);
        for (const id of paired.get(i)) {
          mesh.getVertexPosition(id, q);
          mesh.applyBoneTransform(id, work.fromBufferAttribute(position, id)).add(p).sub(q);
          write(id, work, limit);
        }
      }
      shade();
      changed();
      active = true;
    },
  };
}

// Tight bends can bring the two rear panels together even after the initial
// ease. Relax along the bend plane without widening the knee from the side.
// Finer knit takes more passes to even out as far.
function relaxFold(mesh, { points, passes }, across, share, scale, into, write) {
  const posed = new Map();
  const world = i => {
    if (!posed.has(i)) posed.set(i, mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
    return posed.get(i);
  };
  for (const point of points) {
    point.eased.copy(world(point.i));
    for (const i of point.neighbours) world(i);
  }
  const delta = new Vector3();
  for (let pass = 0; pass < passes; pass++) {
    for (const { i, eased, neighbours, next } of points) {
      delta.set(0, 0, 0);
      for (const j of neighbours) delta.add(posed.get(j));
      delta.divideScalar(neighbours.size).sub(posed.get(i));
      delta.addScaledVector(across, -across.dot(delta));
      next.copy(posed.get(i)).addScaledVector(delta, .5 * share);
      next.sub(eased).clampLength(0, .009 * scale).add(eased);
    }
    for (const { i, next } of points) posed.get(i).copy(next);
  }
  for (const { i, next } of points) write(i, next.applyMatrix4(into), .012);
}

/** Ease the cloth across the hollow as a knee closes. Work in the posed limb
 * frame, with the original height controlling the order of the stitches. */
export function kneeFold(mesh, legs, skin) {
  const { position, uv } = mesh.geometry.attributes, { skeleton } = mesh;
  const { array: faces } = mesh.geometry.index, between = new Vector3(), other = new Vector3();
  const patches = legs.map(({ knee, hip, suffix }, side) => {
    const span = hip.distanceTo(knee) * .17;
    const points = [];
    for (let i = 0; i < position.count; i++) {
      const along = knee.y - position.getY(i), depth = -uv.getY(i);
      if ((position.getX(i) >= 0 ? 0 : 1) !== side || Math.abs(along) >= span || depth <= .012) continue;
      const weight = (1 - smoothstep(Math.abs(along), .014, span)) * smoothstep(depth, .012, .044);
      points.push({ i, along, weight, before: new Vector3(), eased: new Vector3(), next: new Vector3(), neighbours: new Set() });
    }
    const near = new Map(points.map(({ i, neighbours }) => [i, neighbours]));
    for (let k = 0; k < faces.length; k += 3) {
      const a = faces[k], b = faces[k + 1], c = faces[k + 2];
      near.get(a)?.add(b).add(c);
      near.get(b)?.add(a).add(c);
      near.get(c)?.add(a).add(b);
    }
    let edges = 0, length = 0;
    for (const { i, neighbours } of points) for (const j of neighbours) {
      edges++;
      length += between.fromBufferAttribute(position, i).distanceToSquared(other.fromBufferAttribute(position, j));
    }
    const passes = clamp(Math.round(4 * edges * (span / 3) ** 2 / length), 4, 24);
    const bones = ['thigh_', 'calf_', 'foot_'].map(prefix => skeleton.bones.find(bone => bone.name === prefix + suffix));
    return { points: points.filter(({ neighbours }) => neighbours.size), bones, passes };
  }).filter(({ points }) => points.length);
  const hip = new Vector3(), joint = new Vector3(), foot = new Vector3();
  const up = new Vector3(), down = new Vector3(), crease = new Vector3(), axis = new Vector3(), across = new Vector3(), target = new Vector3();
  const toMesh = new Matrix4(), lifted = [];
  const covered = skin && fitSkin(mesh, skin, patches);

  return {
    reset() {
      covered?.reset();
      const moved = lifted.length > 0;
      for (const { i, before } of lifted) position.setXYZ(i, before.x, before.y, before.z);
      lifted.length = 0;
      return moved;
    },
    apply() {
      let write;
      const world = mesh.matrixWorld;
      toMesh.copy(world).invert();
      const scale = world.getMaxScaleOnAxis();
      for (const patch of patches) {
        const { bones, points } = patch;
        hip.setFromMatrixPosition(bones[0].matrixWorld);
        joint.setFromMatrixPosition(bones[1].matrixWorld);
        foot.setFromMatrixPosition(bones[2].matrixWorld);
        up.subVectors(hip, joint).normalize();
        down.subVectors(foot, joint).normalize();
        const bend = Math.acos(clamp(-up.dot(down), -1, 1));
        const flex = smoothstep(bend, .65, 1.65);
        if (!flex) continue;
        const relax = smoothstep(bend, 1.4, 1.57);
        crease.addVectors(up, down).normalize();
        axis.subVectors(down, up).normalize();
        const stretch = Math.cos(bend / 2);
        // Keep the cross-knee coordinate on the bend bisector. A bounded
        // longitudinal correction keeps the knit from doubling back on itself.
        write ??= posedWriter(mesh);
        for (const point of points) {
          const { i, along, weight, before } = point, ease = flex * weight;
          before.fromBufferAttribute(position, i);
          mesh.getVertexPosition(i, target).applyMatrix4(world).sub(joint);
          const order = clamp(along * scale * stretch - target.dot(axis), -.018 * scale, .018 * scale);
          target.addScaledVector(axis, ease * .85 * order).addScaledVector(crease, ease * .007 * scale).add(joint);
          write(i, target.applyMatrix4(toMesh), .018);
          point.limit = .018 + .007 * relax;
          point.clearance = scale * (.00038 + .0007 * relax);
          lifted.push(point);
        }
        if (relax) relaxFold(mesh, patch, across.crossVectors(axis, crease), relax, scale, toMesh, write);
      }
      covered?.apply(lifted);
      return lifted.length > 0;
    },
  };
}
