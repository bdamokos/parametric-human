// Coats on the floor. A coat follows the hips, so a thigh that opens, folds
// under or rises beside the chest comes through it. Here its tails are laid over
// the legs: cloth inside a leg moves out the way it hangs, and takes the cloth
// round it along.
import { Matrix3, Vector3 } from 'three';
import { asCut } from '../shared/cloth.mjs';
import { limbs } from './floor-skirt.mjs';

// Metres between trousers and coat, how far cloth is moved at most, and how near
// its neighbours are on the hanger. How often it is evened out in each round.
const ROOM = .007, FAR = .13, NEAR = .016, PASSES = [10, 4, 2, 1];
const ease = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The stitches round each stitch on the hanger, through both sides of the cloth.
function neighbours(rest) {
  const cells = new Map(), count = rest.length / 3, key = (x, y, z) => x + ',' + y + ',' + z, cell = n => [0, 1, 2].map(a => Math.floor(rest[3 * n + a] / NEAR));
  for (let n = 0; n < count; n++) { const k = key(...cell(n)); cells.get(k)?.push(n) ?? cells.set(k, [n]); }
  const start = new Uint32Array(count + 1), found = [];
  for (let n = 0; n < count; n++) {
    const [x, y, z] = cell(n);
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) for (const m of cells.get(key(x + i, y + j, z + k)) ?? [])
      if ((rest[3 * m] - rest[3 * n]) ** 2 + (rest[3 * m + 1] - rest[3 * n + 1]) ** 2 + (rest[3 * m + 2] - rest[3 * n + 2]) ** 2 < NEAR * NEAR) found.push(m);
    start[n + 1] = found.length;
  }
  return { start, found: Uint32Array.from(found) };
}

export function createFloorCoat(human, panels, skinOf) {
  const legs = limbs(human, /^(Human_skin|Garment_bottom|Garment_feet)$/), p = new Vector3(), way = new Vector3(), near = new Vector3(), axis = new Vector3(), dir = new Vector3(), turn = new Matrix3();
  const coats = panels.map(({ mesh, data: { belt, centre } }) => {
    const rest = Float32Array.from(asCut(mesh) ?? mesh.geometry.attributes.position.array), count = rest.length / 3;
    return { mesh, count, rest, round: neighbours(rest), out: Float32Array.from(rest, (v, i) => i % 3 === 1 ? 0 : i % 3 ? v - centre : v),
      loose: Float32Array.from({ length: count }, (_, n) => ease(belt - rest[3 * n + 1], .02, .10)), ids: Array.from({ length: count }, (_, n) => n), now: new Float32Array(3 * count), add: new Float32Array(3 * count), move: new Float32Array(3 * count), next: new Float32Array(3 * count) };
  });
  // How a point gets out of this leg: across it, the way the cloth hangs, or
  // straight out where that is along the leg.
  function through({ is, now }, out) {
    const t = Math.min(is[3], Math.max(0, (p.x - is[0]) * is[4] + (p.y - is[1]) * is[5] + (p.z - is[2]) * is[6]));
    near.set(p.x - is[0] - t * is[4], p.y - is[1] - t * is[5], p.z - is[2] - t * is[6]);
    const radius = legs.skin(is, now, p) + ROOM, inside = radius * radius - near.lengthSq();
    if (inside <= 0) return 0;
    axis.set(is[4], is[5], is[6]);
    dir.copy(way).addScaledVector(axis, -way.dot(axis)).addScaledVector(near, out / radius).normalize();
    const along = dir.dot(near);
    return Math.sqrt(along * along + inside) - along;
  }
  return {
    // Calls `put` with every stitch of a coat of this level that has to move, and how.
    lay(level, put) {
      const worn = coats.filter(({ mesh }) => human.lod[level].includes(mesh));
      if (!worn.length) return;
      legs.begin();
      // On straight legs a coat hangs as it does in any other pose.
      const bent = 1 - ease(Math.min(...legs.rods.filter(rod => rod.leg).map(({ is }) => -is[5])), .92, .985);
      if (!bent) return;
      for (const { mesh, count, round, out, loose, now, move, add, next, ids } of worn) {
        for (const n of ids) {
          mesh.getVertexPosition(n, p).applyMatrix4(mesh.matrixWorld).toArray(now, 3 * n);
          way.fromArray(out, 3 * n).applyMatrix3(turn.copy(skinOf(mesh, n))).normalize().toArray(next, 3 * n);
        }
        const ways = next.slice();
        move.fill(0);
        // First in broad folds, then what of a leg still shows.
        PASSES.forEach((passes, stage) => {
          add.fill(0);
          for (const n of ids) {
            p.set(now[3 * n] + move[3 * n], now[3 * n + 1] + move[3 * n + 1], now[3 * n + 2] + move[3 * n + 2]);
            way.fromArray(ways, 3 * n);
            let most = 0;
            for (const rod of legs.rods) {
              const far = rod.leg ? through(rod, 3 * stage + .5) : 0;
              if (far > most) dir.multiplyScalar(Math.min(most = far, FAR) * loose[n]).toArray(add, 3 * n);
            }
          }
          for (let pass = stage ? 1 : 0; pass <= passes; pass++) spread(!pass);
          for (let k = 0; k < 3 * count; k++) move[k] += add[k];
        });
        for (let k = 0; k < 3 * count; k++) move[k] *= bent;
        // Cloth goes with the cloth beside it, at first with what has to move most.
        function spread(widest) {
          const { start, found } = round;
          for (let n = 0; n < count; n++) {
            const from = start[n], end = start[n + 1];
            let x = 0, y = 0, z = 0, scale = loose[n];
            if (scale) {
              for (let k = from; k < end; k++) { const m = 3 * found[k]; x += add[m]; y += add[m + 1]; z += add[m + 2]; }
              if (widest) {
                let most = 0, sum = 0;
                for (let k = from; k < end; k++) { const m = 3 * found[k], own = add[m] * add[m] + add[m + 1] * add[m + 1] + add[m + 2] * add[m + 2]; sum += Math.sqrt(own); most = Math.max(most, own); }
                scale *= most ? Math.sqrt(most) / Math.max(Math.sqrt(x * x + y * y + z * z), .3 * sum) : 0;
              } else scale /= end - from;
            }
            next[3 * n] = x * scale; next[3 * n + 1] = y * scale; next[3 * n + 2] = z * scale;
          }
          add.set(next);
        }
        put(mesh, ids.filter(n => Math.abs(move[3 * n]) + Math.abs(move[3 * n + 1]) + Math.abs(move[3 * n + 2]) > 1e-5), move);
      }
    },
  };
}
