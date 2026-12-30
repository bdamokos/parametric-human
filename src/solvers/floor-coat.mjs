// Coats on the floor. A coat follows the hips, so a thigh that opens, folds
// under or rises beside the chest comes through it. Here its tails are laid over
// the legs: cloth inside a leg moves out the way it hangs, and takes the cloth
// round it along. Nothing carries the front between thighs that are up and apart,
// as in a deep squat. There it comes out below the fold of the belly and hangs.
import { MathUtils, Matrix3, Matrix4, Vector3 } from 'three';
import { asCut } from '../shared/cloth.mjs';
import { limbs } from './floor-skirt.mjs';

// Metres between trousers and coat, how far cloth is moved at most, and how near
// its neighbours are on the hanger. How often it is evened out in each round.
const ROOM = .007, FAR = .13, NEAR = .016, PASSES = [10, 4, 2, 1];
// How far the thighs are up and apart when the front falls between them, in degrees.
// How far below the belt it comes out of the fold and how far from the middle it
// still falls, in metres.
const UP = [91, 117], APART = [4, 20], OUT = [.10, .19], WIDE = [.05, .21];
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
    return { mesh, belt, centre, count, rest, round: neighbours(rest), out: Float32Array.from(rest, (v, i) => i % 3 === 1 ? 0 : i % 3 ? v - centre : v),
      loose: Float32Array.from({ length: count }, (_, n) => ease(belt - rest[3 * n + 1], .02, .10)), ids: Array.from({ length: count }, (_, n) => n), now: new Float32Array(3 * count), add: new Float32Array(3 * count), move: new Float32Array(3 * count), next: new Float32Array(3 * count) };
  });
  // The cloth over the belly in front, of each level.
  const chest = human.lod.map(level => level.filter(mesh => mesh.isSkinnedMesh && mesh.material.name === 'Garment_outerwear').map(mesh => {
    const at = asCut(mesh) ?? mesh.geometry.attributes.position.array, { belt, centre } = panels[0].data, ids = [];
    for (let n = 0; n < at.length / 3; n++) if (Math.abs(at[3 * n]) < .06 && at[3 * n + 1] > belt && at[3 * n + 1] < belt + .16 && at[3 * n + 2] > centre + .05) ids.push(n);
    return { mesh, ids };
  }));
  const { skeleton } = human, joint = skeleton.bones.indexOf(human.bones.pelvis), frame = new Matrix4(), side = new Vector3(), ahead = new Vector3(), middle = new Vector3();
  const hips = ['l', 'r'].map(s => ({ s, at: new Vector3(), knee: new Vector3(), way: new Vector3() }));
  // Hang the front between the legs, by how far they are up and apart.
  // Out of a leg it then goes the shortest way, over the inside of it.
  function hangFront(level, { belt, centre, rest, now }, ways) {
    frame.multiplyMatrices(skeleton.bones[joint].matrixWorld, skeleton.boneInverses[joint]).invert();
    let share = 1;
    for (const [i, { s, at, knee, way }] of hips.entries()) {
      at.setFromMatrixPosition(human.bones['thigh_' + s].matrixWorld); knee.setFromMatrixPosition(human.bones['calf_' + s].matrixWorld);
      way.copy(knee).applyMatrix4(frame).sub(p.copy(at).applyMatrix4(frame)).normalize();
      share *= ease(Math.atan2(way.z, -way.y) * MathUtils.RAD2DEG, ...UP) * ease(Math.asin(i ? -way.x : way.x) * MathUtils.RAD2DEG, ...APART);
    }
    if (!share) return;
    side.subVectors(hips[0].at, hips[1].at).setY(0).normalize(); ahead.set(-side.z, 0, side.x);
    middle.addVectors(hips[0].at, hips[1].at).multiplyScalar(.5);
    // The fold is the lowest cloth of the chest, and as far out as that.
    let low = Infinity, out = -Infinity, front = -Infinity;
    const seen = chest[level].flatMap(({ mesh, ids }) => ids.map(n => {
      mesh.getVertexPosition(n, p).applyMatrix4(mesh.matrixWorld);
      low = Math.min(low, p.y);
      return [p.y, p.sub(middle).dot(ahead)];
    }));
    for (const [y, z] of seen) out = Math.max(out, z - 2 * Math.max(0, y - low - .02));
    for (let n = 0; n < rest.length; n += 3) if (Math.abs(rest[n]) < .03) front = Math.max(front, rest[n + 2]);
    for (let n = 0; n < rest.length; n += 3) {
      const d = belt - rest[n + 1], w = share * ease(d, ...OUT) * (1 - ease(Math.abs(rest[n]), ...WIDE)) * ease(rest[n + 2] - centre, .04, .10);
      if (!w) continue;
      p.copy(middle).addScaledVector(side, rest[n]).addScaledVector(ahead, out + rest[n + 2] - front).setY(low + OUT[1] - d);
      for (let a = 0; a < 3; a++) now[n + a] += w * (p.getComponent(a) - now[n + a]);
      way.fromArray(ways, n).multiplyScalar(1 - ease(w, 0, .4)).addScaledVector(side, -.3 * w * Math.sign(rest[n])).setY(way.y + .3 * w).toArray(ways, n);
    }
  }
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
      for (const coat of worn) {
        const { mesh, count, round, out, loose, now, move, add, next, ids } = coat;
        for (const n of ids) {
          mesh.getVertexPosition(n, p).applyMatrix4(mesh.matrixWorld).toArray(now, 3 * n);
          way.fromArray(out, 3 * n).applyMatrix3(turn.copy(skinOf(mesh, n))).normalize().toArray(next, 3 * n);
        }
        const ways = next.slice(), hung = now.slice();
        hangFront(level, coat, ways);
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
        for (let k = 0; k < 3 * count; k++) move[k] = bent * (move[k] + now[k] - hung[k]);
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
