// Settle just the loose panels. The cut, raised sleeves, trim and surface
// contacts stay under the control of the pattern and the pose bridge.
import { MathUtils, Triangle, Vector3 } from 'three';
import { posedWriter } from './garment.mjs';
import { worldPoint } from './math.mjs';
import { clothSystem } from './shared/cloth.mjs';
import { resolveGravity } from './shared/gravity.mjs';

export function panelFit(figure, mesh, depth, slot) {
  const { geometry } = mesh, { position, normal } = geometry.attributes;
  const { bones } = figure, { smoothstep } = MathUtils;
  const { vector: gravity, magnitude, earth } = resolveGravity(figure.gravity);
  const belt = worldPoint(bones.spine_01).y + .012, shoulder = worldPoint(bones.upperarm_l);
  const legs = slot === 'bottom', index = geometry.index.array;
  const knee = worldPoint(bones.calf_l);
  const rest = position.array.slice(), normals = normal.array.slice(), travel = .006;

  // Taper into the waistband, side seams and cuffs. Leave the seat, pockets,
  // inner legs, and the whole shoulder relaxation patch pinned.
  const room = depth.map((d, i) => {
    const x = Math.abs(position.getX(i)), y = position.getY(i), z = position.getZ(i);
    if (legs && x > .14 && Math.abs(z - .03) < .009) return 0;
    const panel = legs
      ? smoothstep(belt - y, .29, .39) * smoothstep(x, .042, .085)
      : (1 - smoothstep(x / shoulder.x, .58, .92)) * smoothstep(shoulder.y - y, .07, .16)
        * smoothstep(Math.hypot(x - shoulder.x, y - shoulder.y, z - shoulder.z), .205, .255);
    return travel * panel * smoothstep(d, .042, .085) * (1 - smoothstep(Math.abs(normal.getX(i)), .5, .85));
  });

  // Colour boundaries can cut off very thin triangles. Pin their corners
  // so a small shift cannot turn a tiny strip of stitching inside out.
  const face = new Triangle();
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    if (!room[a] && !room[b] && !room[c]) continue;
    face.setFromAttributeAndIndices(position, a, b, c);
    const longest = Math.max(face.a.distanceTo(face.b), face.b.distanceTo(face.c), face.c.distanceTo(face.a));
    if (face.getArea() * 2 <= .002 * longest) room[a] = room[b] = room[c] = 0;
  }
  const lookup = new Map(), ids = [], triangles = [], pins = [];
  for (let t = 0; t < index.length; t += 3) {
    if (!room[index[t]] && !room[index[t + 1]] && !room[index[t + 2]]) continue;
    for (let k = t; k < t + 3; k++) {
      const i = index[k];
      if (!lookup.has(i)) {
        if (!room[i]) pins.push(ids.length);
        lookup.set(i, ids.length);
        ids.push(i);
      }
      triangles.push(lookup.get(i));
    }
  }
  if (!triangles.length) return { update() {}, afterPose() {} };

  // The compressed side of a bent knee and the front hip crease can
  // double back on themselves. Keep that part of the cut with the skin.
  const clearance = ids.map(i => {
    const y = position.getY(i), z = position.getZ(i);
    if (!legs) return smoothstep(z, .02, .08) * (1 - smoothstep(depth[i], .105, .15));
    const thigh = 1 - smoothstep(belt - y, .38, .44);
    const hollow = (1 - smoothstep(Math.abs(y - knee.y), .17, .22))
      * (1 - smoothstep(z - knee.z, .018, .06));
    return Math.max(thigh, hollow);
  });

  // Measure rest lengths and signed creases once on the tailored cut.
  const points = ids.map(i => new Vector3().fromBufferAttribute(position, i));
  const delta = new Vector3();
  function tether({ p, start, radius }) {
    delta.subVectors(p, start).clampLength(0, radius);
    p.addVectors(start, delta);
  }
  const sim = clothSystem(points, triangles, {
    pins, gravity, iterations: 5, drag: 30, creaseMemory: .56, bendCompliance: legs ? 2600 : 5200,
  }, tether);
  for (const item of sim.particles) {
    item.start = new Vector3();
    item.next = new Vector3();
    item.neighbours = [];
  }
  for (const { a, b } of sim.edges) {
    a.neighbours.push(b);
    b.neighbours.push(a);
  }

  // Filter the correction over a few stitches. The final pass also rounds
  // sharp kinks on compressed panels without erasing the pressed folds.
  function smooth(round) {
    for (const item of sim.particles) {
      const { p, start, radius, neighbours, next } = item;
      if (!radius) continue;
      next.setScalar(0);
      for (const q of neighbours) {
        next.add(q.p);
        if (!round) next.sub(q.start);
      }
      next.divideScalar(neighbours.length);
      if (!round) next.add(start);
      next.lerp(p, round ? 1 - .32 * radius / travel : .4);
    }
    for (const item of sim.particles) if (item.radius) {
      item.p.copy(item.next);
      tether(item);
    }
  }

  return {
    update() {
      position.array.set(rest);
      normal.array.set(normals);
      position.needsUpdate = normal.needsUpdate = true;
    },
    afterPose({ pose }) {
      // Reset all state each time. Seeking or changing LOD must give the
      // same pose as a fresh assembly with these joint angles.
      const floor = pose.seat ? null : pose.surfaceY;
      const bend = ['l', 'r'].map(side => {
        const hip = pose.joints?.['hip_' + side]?.raise ?? 0;
        const flex = pose.joints?.['knee_' + side]?.flex ?? 0;
        return smoothstep(legs ? Math.max(flex, hip) : hip, 30, 80);
      });
      if (earth) sim.gravity.set(0, -1, 0);
      else sim.gravity.copy(gravity);
      sim.gravity.transformDirection(mesh.bindMatrixInverse).multiplyScalar(magnitude);
      sim.particles.forEach((item, k) => {
        const i = ids[k];
        mesh.getVertexPosition(i, item.p);
        item.start.copy(item.p);
        item.v.setScalar(0);
        const flex = legs ? bend[Number(position.getX(i) < 0)] : Math.max(...bend);
        item.radius = room[i] * (1 - clearance[k] * flex);
        if (floor != null) {
          const y = delta.copy(item.p).applyMatrix4(mesh.matrixWorld).y;
          item.radius *= smoothstep(y - floor, .012, .04);
        }
      });
      for (let frame = 0; frame < 5; frame++) sim.step(frame);
      for (let pass = 0; pass < 3; pass++) smooth(false);
      smooth(true);
      const write = posedWriter(mesh);
      sim.particles.forEach(({ p, radius }, k) => {
        if (radius) write(ids[k], p, radius);
      });
      position.needsUpdate = true;
      // Preserve the tailored normals at trims and any sleeve correction.
      const previous = normal.array.slice();
      geometry.computeVertexNormals();
      sim.particles.forEach(({ radius }, k) => {
        if (!radius) return;
        const i = ids[k], blend = smoothstep(radius, 0, .002);
        delta.fromArray(previous, 3 * i).lerp(face.a.fromBufferAttribute(normal, i), blend).normalize();
        delta.toArray(previous, 3 * i);
      });
      normal.array.set(previous);
    },
  };
}
