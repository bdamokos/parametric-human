// Relax a raised sleeve in its posed shape. Work only on the cloth around
// the shoulder. Keep the two sewn edges and the opposite arm fixed.
import { MathUtils, Vector3 } from 'three';
import { posedWriter } from './garment.mjs';
import { worldPoint } from './math.mjs';
import { posedPatch } from './wardrobe/posed-patch.mjs';

export function sleeveFit(figure, mesh, depth, passes = 24) {
  const { bones } = figure, { geometry } = mesh;
  const { position } = geometry.attributes;
  const anchors = ['l', 'r'].map(s => worldPoint(bones['upperarm_' + s]));
  const original = position.array.slice(), normals = geometry.attributes.normal.array.slice();
  const surface = posedPatch(mesh);
  let active = false, patch;
  // The cloth around each shoulder is lit in its posed shape: the blend of
  // chest and raised arm there turns the normals of the pattern astray.
  function shading(side) {
    const ids = [], share = [];
    for (let i = 0; i < position.count; i++) {
      if (original[3 * i] > 0 !== !side) continue;
      const k = 3 * i, { x, y, z } = anchors[side];
      const near = 1 - MathUtils.smoothstep(Math.hypot(original[k] - x, original[k + 1] - y, original[k + 2] - z), .2, .26);
      if (near) { ids.push(i); share.push(near); }
    }
    return surface.around(ids, share);
  }
  function prepare() {
    const p = new Vector3(), points = new Map(), index = geometry.index.array;
    for (let i = 0; i < position.count; i++) {
      p.fromArray(original, 3 * i);
      const side = p.x > 0 ? 0 : 1, distance = p.distanceTo(anchors[side]);
      const strength = MathUtils.smoothstep(depth[i], .011, .055) *
        (1 - MathUtils.smoothstep(distance, .088, .202)) * MathUtils.smoothstep(Math.abs(p.x), .037, .106);
      if (strength) points.set(i, { i, side, strength, neighbours: new Set(), p: new Vector3(), next: new Vector3() });
    }
    const border = new Map();
    for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
      const current = points.get(index[k + j]);
      if (!current) continue;
      for (let a = 1; a < 3; a++) {
        const id = index[k + (j + a) % 3];
        if (!points.has(id) && !border.has(id)) border.set(id, new Vector3());
        current.neighbours.add(points.get(id)?.p ?? border.get(id));
      }
    }
    return { points: [...points.values()], border, light: [0, 1].map(shading) };
  }
  const axis = new Vector3();
  return {
    update() {
      if (!active) return;
      position.array.set(original);
      geometry.attributes.normal.array.set(normals);
      position.needsUpdate = geometry.attributes.normal.needsUpdate = true;
      active = false;
    },
    afterPose() {
      const up = worldPoint(bones.neck_01).sub(worldPoint(bones.spine_01)).normalize();
      const lift = ['l', 'r'].map(s => {
        axis.copy(worldPoint(bones['lowerarm_' + s])).sub(worldPoint(bones['upperarm_' + s])).normalize();
        return MathUtils.smoothstep(up.dot(axis), .32, .94);
      });
      if (!lift[0] && !lift[1]) return;
      active = true;
      patch ??= prepare();
      const { points, border, light } = patch;
      for (const [i, p] of border) mesh.getVertexPosition(i, p);
      for (const { i, p } of points) mesh.getVertexPosition(i, p);
      // A stretched panel bridges the crease between the deltoid and
      // chest. The relaxation distance decays at the edges of the patch.
      for (let pass = 0; pass < passes; pass++) {
        for (const { p, next, neighbours, strength, side } of points) {
          if (!lift[side]) continue;
          next.setScalar(0);
          for (const q of neighbours) next.add(q);
          next.divideScalar(neighbours.size).lerp(p, 1 - .5 * strength * lift[side]);
        }
        for (const { p, next, side } of points) if (lift[side]) p.copy(next);
      }
      const write = posedWriter(mesh);
      for (const { i, p, side } of points) if (lift[side]) write(i, p, .04);
      position.needsUpdate = true;
      surface.refresh();
      for (const side of [0, 1]) if (lift[side]) surface.shade(light[side], lift[side]);
    },
  };
}
