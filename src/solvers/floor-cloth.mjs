// Clothes that reach the floor lie on it. What of a trouser hem or a coat would
// hang below comes up on to the floor, pressed as thin as cloth is, in the order
// in which it hung. Coat tails are laid over the legs. A skirt is moved over them
// from standing on, and worn as it was then. The cut comes back before the next
// pose.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { drapes, motionPanels, motionStates, wornLevels } from '../shared/cloth.mjs';
import { visitLowest } from '../shared/lowest.mjs';
import { createFloorCoat } from './floor-coat.mjs';
import { createFloorSkirt } from './floor-skirt.mjs';

// The height within which cloth lies on the floor, in metres, and how often a
// skirt is looked at, in a second. The seconds in which it comes back to its cut.
const THICK = .006, RATE = 20, BACK = .4;
const p = new Vector3(), blend = new Matrix4(), joint = new Matrix4(), turn = new Matrix3();

// The skin matrix of a vertex, without its place.
function skinOf(mesh, id) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes, { bones, boneInverses } = mesh.skeleton, sum = blend.elements.fill(0);
  for (let j = 0; j < 4; j++) {
    const w = skinWeight.getComponent(id, j), i = skinIndex.getComponent(id, j);
    if (!w) continue;
    joint.multiplyMatrices(bones[i].matrixWorld, boneInverses[i]);
    for (let e = 0; e < 16; e++) sum[e] += w * joint.elements[e];
  }
  return turn.setFromMatrix4(blend.multiply(mesh.bindMatrix));
}

export function createFloorCloth(human, floorY) {
  const state = motionStates.get(human), worn = wornLevels.get(human.skeleton), skirt = createFloorSkirt(human, floorY);
  const tails = worn ? motionPanels(human).filter(({ kind, mesh }) => kind === 'tails' && mesh.isSkinnedMesh) : [], coat = tails.length ? worn.quietly(() => createFloorCoat(human, tails, skinOf)) : null;
  let kept = [], shots = [];
  function undo() {
    skirt?.undo();
    if (!kept.length) return;
    worn.quietly(() => {
      for (const { position, ids, from } of kept.reverse()) {
        ids.forEach((id, n) => { for (let a = 0; a < 3; a++) position.array[3 * id + a] = from[3 * n + a]; });
        position.needsUpdate = true;
      }
    });
    kept = [];
  }
  // Move the skirt along with the legs. `pose` puts them where they are at a
  // moment of a movement which ends on both feet. On the `down` way it begins
  // there and may `rest` some seconds at last. Otherwise the skirt first comes
  // down to the floor and settles.
  function follow(pose, duration, down, rest = 0) {
    if (!skirt) return;
    const count = Math.ceil(duration * RATE), step = duration / count, go = (t, seconds) => { pose(t); skirt.follow(seconds); };
    state?.floor?.undo();
    pose(duration);
    drapes.get(human.skeleton)?.lay();
    skirt.begin();
    const stood = skirt.take();
    shots = Array(count + 1);
    if (down) for (let n = 0; n < .5 * RATE; n++) go(duration, 1 / RATE);
    if (!down) {
      for (let n = count; n > 0; n -= 2) go(Math.max(0, n - 2) * step, step);
      for (let n = 0; n < .7 * RATE; n++) go(0, step);
    }
    for (let n = 0; n <= count; n++) {
      const i = down ? count - n : n;
      if (n) go(i * step, step);
      shots[i] = skirt.take();
    }
    for (let n = 0; n < rest * RATE; n++) go(0, 1 / RATE);
    if (rest) shots[0] = skirt.take();
    // Who stands has the skirt as it hangs in any other pose, and gets it back smoothly.
    for (let i = count; i > 0 && (count - i) * step < BACK; i--) shots[i] = skirt.mix(stood, shots[i], (count - i) * step / BACK);
  }
  const between = at => { const now = at * (shots.length - 1), i = Math.min(shots.length - 2, Math.floor(now)); return [shots[i], shots[i + 1], now - i]; };
  // How a hand among the cloth gets out of it, `at` some way along. The legs are
  // posed for that moment.
  const wayOut = skirt && (at => { skirt.spread(...between(at)); return skirt.wayOut; });
  // The sleeves are up, the arms in place: now what is left goes to the floor.
  // `at` is how far along the movement is, from 0 to 1.
  function lay(at, level = state?.level() ?? 0) {
    undo();
    if (human.level?.parts.motion === 'joints') return;
    if (state) state.floor = own;
    if (skirt && shots.length) {
      skirt.wear(...between(at), level);
    }
    worn.quietly(() => {
      coat?.lay(level, (mesh, ids, move) => {
        const { position } = mesh.geometry.attributes, from = [];
        for (const id of ids) {
          for (let a = 0; a < 3; a++) from.push(position.array[3 * id + a]);
          p.fromArray(move, 3 * id).applyMatrix3(skinOf(mesh, id).invert());
          for (let a = 0; a < 3; a++) position.array[3 * id + a] += p.getComponent(a);
        }
        position.needsUpdate = true;
        kept.push({ position, ids, from });
      });
      for (const mesh of human.lod[level]) {
        if (!mesh.isSkinnedMesh || mesh.bindMode !== 'attached' || !/^Garment_(?!feet)/.test(mesh.material.name) || skirt?.meshes.has(mesh)) continue;
        const { position } = mesh.geometry.attributes, low = [];
        visitLowest(mesh, () => floorY + THICK, id => {
          mesh.getVertexPosition(id, p).applyMatrix4(mesh.matrixWorld);
          if (p.y < floorY + THICK) low.push(id, p.y);
        });
        if (!low.length) continue;
        const ids = [], from = [];
        for (let n = 0; n < low.length; n += 2) {
          const id = low[n], deep = floorY + THICK - low[n + 1];
          ids.push(id);
          for (let a = 0; a < 3; a++) from.push(position.array[3 * id + a]);
          // Never quite on it, and nothing changes its order.
          const up = deep - THICK * deep / (deep + THICK);
          p.set(0, up, 0).applyMatrix3(skinOf(mesh, id).invert());
          for (let a = 0; a < 3; a++) position.array[3 * id + a] += p.getComponent(a);
        }
        position.needsUpdate = true;
        kept.push({ position, ids, from });
      }
    });
  }
  const own = { skirt: Boolean(skirt), follow, wayOut, lay, undo, dispose() { undo(); if (state?.floor === own) state.floor = null; } };
  return own;
}
