import { MathUtils, Matrix4, Vector3 } from 'three';

const { smoothstep, clamp, lerp } = MathUtils;

// Pair the roll line with the outermost local layer of the shirt. The
// collar points and button stand are separate meshes on the open cut.
// Work in pattern coordinates so a reach can't swap the two foreparts.
function lining(layers) {
  const cells = new Map();
  for (const layer of layers) {
    const { position } = layer.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i);
      if (Math.abs(x) > .14 || position.getZ(i) < 0) continue;
      const key = Math.floor(y / .008) * 100 + Math.floor(x / .008);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push({ x, y, z: position.getZ(i), layer, i });
    }
  }
  return cells;
}

function contacts(mesh, cells, { first, rows, cols }) {
  const wool = mesh.geometry.attributes.position;
  const pairs = [];
  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col <= 2; col++) {
      const id = first + row * (cols + 1) + col;
      const x = wool.getX(id), y = wool.getY(id);
      let best = -Infinity, match;
      const key = Math.floor(y / .008) * 100 + Math.floor(x / .008);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const nearby = cells.get(key + 100 * a + b);
        if (!nearby) continue;
        for (const point of nearby) {
          const d2 = (x - point.x) ** 2 + (y - point.y) ** 2;
          if (d2 > .007 ** 2) continue;
          const score = point.z - 145 * d2;
          if (score > best) {
            best = score;
            match = { layer: point.layer, i: point.i, id, row, allowance: 145 * d2 };
          }
        }
      }
      if (match) pairs.push(match);
    }
  }
  return pairs;
}

export function lapelMotion({ bones, skeleton }, mesh, data, moving) {
  const { layers, panels, belt, sy, throat, gorge, start, peak } = data;
  const { position } = mesh.geometry.attributes;
  const p = new Vector3(), q = new Vector3(), normal = new Vector3(), up = new Vector3();
  const chest = bones.spine_03, inverse = skeleton.boneInverses[skeleton.bones.indexOf(chest)];
  const frame = new Matrix4();
  const cells = lining(layers);
  const leaves = panels.map(panel => {
    const { first, end, rows, cols, side } = panel;
    const hand = side > 0 ? 'l' : 'r';
    const stitches = [];
    for (let id = first; id < end; id++) {
      const h = (position.getY(id) - belt) / sy;
      const free = smoothstep(h, throat - .023, throat + .031) * (1 - smoothstep(h, gorge, .45));
      if (!free || position.getZ(id) < 0) continue;
      const row = clamp((h - start) / (gorge - start), 0, 1) * rows;
      const edge = first + Math.round(row) * (cols + 1);
      const width = side * (position.getX(id) - position.getX(edge));
      const roll = 1 - smoothstep(width, .008, .076);
      moving[id] = 1;
      stitches.push({ id, row, free, roll });
    }
    return { side, stitches, pairs: contacts(mesh, cells, panel), pressure: new Float32Array(rows + 1),
      arm: bones['upperarm_' + hand], elbow: bones['lowerarm_' + hand], wrist: bones['hand_' + hand],
      hip: bones['thigh_' + hand] };
  });
  const point = (v, bone) => v.setFromMatrixPosition(bone.matrixWorld);
  return state => {
    if (state.hidden) return;
    frame.multiplyMatrices(mesh.bindMatrixInverse, chest.matrixWorld).multiply(inverse);
    normal.set(0, 0, 1).transformDirection(frame);
    point(up, bones.neck_01).sub(point(q, bones.spine_01)).normalize();
    for (const { arm, elbow, wrist, hip, stitches, pairs, pressure, side } of leaves) {
      // The armscye takes up slack on a reach. A hand beside the hip
      // loads the lower end of the roll independently of shoulder lift.
      const reach = smoothstep(point(p, elbow).sub(point(q, arm)).normalize().dot(up), -.96, .22);
      const span = point(p, arm).distanceTo(point(q, elbow));
      const pocket = 1 - smoothstep(point(p, wrist).distanceTo(point(q, hip)) / span, .28, .66);
      pressure.fill(0);
      for (const { layer, i, id, row, allowance } of pairs) {
        const gap = mesh.getVertexPosition(id, p).sub(layer.getVertexPosition(i, q)).dot(normal);
        const load = (peak ? .002 : .004) - gap - allowance;
        pressure[row] = Math.max(pressure[row], Math.min(.012, load));
      }
      // A stiff facing distributes contact over neighbouring rows. Move
      // the pick stitching, underside and buttonhole with the leaf.
      for (let j = 1; j < pressure.length; j++) pressure[j] = Math.max(pressure[j], .79 * pressure[j - 1]);
      for (let j = pressure.length - 2; j >= 0; j--) pressure[j] = Math.max(pressure[j], .79 * pressure[j + 1]);
      for (const { id, row, free, roll } of stitches) {
        const j = Math.min(pressure.length - 2, Math.floor(row));
        const support = lerp(pressure[j], pressure[j + 1], row - j);
        const tension = reach + 1.4 * pocket * (1 - row / (pressure.length - 1));
        const turn = free * roll * tension;
        position.array[id * 3] += side * .0024 * turn;
        position.array[id * 3 + 2] += free * roll * support + .0055 * turn;
      }
    }
  };
}
