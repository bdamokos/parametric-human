// The skin round a raised arm. Joints alone bend the shoulder like a tube: the
// front folds into a notch and a bag hangs out behind. The base holds one target for
// each side that puts the skin back over the muscles of a raised shoulder
// (blender/shoulder/raised.mjs). Here it follows the arm, and clothes follow the skin.
import { Float32BufferAttribute, MathUtils, Quaternion, Vector3 } from 'three';
import { attachTargets, plain, turnedNormals } from '../geometry.mjs';
import { fittedPositions, guests, triangleGrid } from '../garment.mjs';
import { guestGeometry } from './guest-geometry.mjs';
import { finish } from './pose-grid.mjs';
import { shoulderGirdle } from './shoulder-girdle.mjs';

const { smoothstep } = MathUtils, { floor, hypot, min, max } = Math;
export const RAISED = { l: 'raised_l', r: 'raised_r' };

/** Share of the target for an upper arm whose direction against the chest has this height: 0 up to level, 1 straight up. */
export const raisedShare = up => smoothstep(up, -.05, 1.02);

const follows = ({ morphTargetDictionary: names }) => names?.[RAISED.l] !== undefined;

/** Drive the targets of a figure whose base has them, and of what `later` finds on it since. Null for any other. */
export function raiseArms({ skeleton }, meshes, later = () => []) {
  const all = meshes.filter(follows);
  if (!all.length) return null;
  return shoulderGirdle(skeleton).fitShaft((side, _, up) => {
    const share = raisedShare(up);
    for (const { morphTargetDictionary: names, morphTargetInfluences: now } of [...all, ...later(share)]) now[names[RAISED[side]]] = share;
  });
}

/** Garments that a page binds to the finished figure follow the skin of their level too, from the first raised arm on. */
export function raisedGuests(figure, skins) {
  const fitted = new WeakMap();
  function fit(mesh, skin) {
    const geometry = guestGeometry(mesh), flat = !geometry.attributes.normal;
    if (flat) geometry.computeVertexNormals();
    // The arms may be up already. The targets belong to the resting pose.
    const { morphTargetDictionary: names, morphTargetInfluences: now } = skin, held = now.slice();
    for (const name of Object.values(RAISED)) now[names[name]] = 0;
    try { finish(raiseClothes(skin, [mesh])); } finally { held.forEach((share, m) => { now[m] = share; }); }
    if (flat) {
      geometry.deleteAttribute('normal');
      delete geometry.morphAttributes.normal;
    }
    fitted.set(mesh, mesh.geometry);
  }
  return share => {
    const found = new Set();
    figure.lod.forEach((meshes, level) => {
      for (const mesh of meshes) if (guests.has(mesh) && mesh.skeleton === figure.skeleton && !found.has(mesh)) {
        if (share && fitted.get(mesh) !== mesh.geometry) fit(mesh, skins[level]);
        if (fitted.has(mesh) && follows(mesh)) found.add(mesh);
      }
    });
    return found;
  };
}

// Close cloth moves as the very skin under it does, and stays on the same side of it
// where it turns. Loose cloth takes the mean move of the skin round it, over a wider
// patch the farther it hangs.
const REACH = .06, CELL = .03, SPREAD = .03, LOOSE = [.006, .02];
// Sleeves span the hollows round a raised shoulder and go only part of the way with the
// skin, or they bunch up against the neck. The farther the bare skin of the arm moves
// beside them, the more they go along: a gap would open at a sleeve that ends there.
const HANG = .45, BARE = [.015, .045];
// So far down the arm, in metres from its joint, a sleeve lets go of the shoulder. With both arms
// overhead its hem lies against the head, where the wide mean would push it in.
const DOWN = [.10, .15];

/** Hand the targets of the skin on to the clothes over it, in the resting pose. */
export function* raiseClothes(skin, clothes, own) {
  const { geometry, morphTargetDictionary: names } = skin, points = fittedPositions(skin);
  const targets = Object.values(RAISED).map(name => plain(geometry.morphAttributes.position[names[name]]));
  const normal = plain(geometry.attributes.normal), tilts = Object.values(RAISED).map(name => plain(geometry.morphAttributes.normal[names[name]]));
  const nearest = triangleGrid(geometry, points, plain(geometry.userData.fullIndex ?? geometry.index), .025);
  // The skin that moves, and what lies a hand's breadth round it.
  const low = [9, 9, 9], high = [-9, -9, -9], cells = new Map(), key = (x, y, z) => (x * 1024 + y) * 1024 + z;
  const within = (p, k) => [0, 1, 2].every(c => p[k + c] > low[c] - .08 && p[k + c] < high[c] + .08);
  for (let k = 0; k < points.length; k += 3) if (targets.some(by => by[k] || by[k + 1] || by[k + 2])) for (let c = 0; c < 3; c++) {
    low[c] = min(low[c], points[k + c]);
    high[c] = max(high[c], points[k + c]);
  }
  for (let k = 0; k < points.length; k += 3) if (within(points, k)) {
    const cell = key(floor(points[k] / CELL), floor(points[k + 1] / CELL), floor(points[k + 2] / CELL));
    if (!cells.has(cell)) cells.set(cell, []);
    cells.get(cell).push(k);
  }
  const here = new Vector3(), part = new Vector3(), off = new Vector3(), before = new Vector3(), after = new Vector3(), turn = new Quaternion();
  const { bones, boneInverses } = skin.skeleton, limb = bones.map(bone => /^(upperarm|lowerarm|hand)/.test(bone.name));
  const [joint, arm] = ['upperarm_l', 'lowerarm_l'].map(name => new Vector3().setFromMatrixPosition(boneInverses[bones.findIndex(bone => bone.name === name)].clone().invert()));
  arm.sub(joint).normalize();
  const { beneath } = geometry.userData;
  // The points of the skin that move a stitch, and how much.
  const mix = new Uint32Array(points.length / 3 + 3), by = new Float64Array(mix.length);
  let bare = 0;
  for (const i of new Set(plain(geometry.index))) if (points[3 * i] > joint.x && !beneath?.[i]) bare = max(bare, hypot(...targets[0].subarray(3 * i, 3 * i + 3)));
  const open = smoothstep(bare, ...BARE), along = MathUtils.lerp(HANG, 1, open);
  for (const mesh of clothes) {
    const { skinIndex, skinWeight } = mesh.geometry.attributes, at = fittedPositions(mesh), moved = targets.map(() => new Float32Array(at.length)), shares = new Float32Array(at.length / 3).fill(along);
    let any = false;
    for (let k = 0; k < at.length; k += 3) {
      if (k % 6000 === 5997) yield;
      if (!within(at, k)) continue;
      const hit = nearest(here.fromArray(at, k), REACH);
      if (!hit) continue;
      const least = hit.point.distanceTo(here), loose = smoothstep(least, ...LOOSE), reach = 1.5 * (least + SPREAD);
      const down = smoothstep(off.set(Math.abs(at[k]), at[k + 1], at[k + 2]).sub(joint).dot(arm), ...DOWN);
      if (down) shares[k / 3] *= 1 - (1 - open) * down * [0, 1, 2, 3].reduce((sum, j) => sum + (limb[skinIndex.getComponent(k / 3, j)] ? skinWeight.getComponent(k / 3, j) : 0), 0);
      // What is worn on the skin itself stays on it.
      if (mesh.userData.soft) shares[k / 3] = MathUtils.lerp(1, along, loose);
      hit.triangle.getBarycoord(hit.point, part);
      let sum = 0, count = 3;
      hit.ids.forEach((i, c) => { mix[c] = 3 * i; by[c] = (1 - loose) * part.getComponent(c); });
      if (loose) {
        const X = at[k], Y = at[k + 1], Z = at[k + 2], x = floor(X / CELL), y = floor(Y / CELL), z = floor(Z / CELL), wide = Math.ceil(reach / CELL), far = reach * reach * 1.000001;
        for (let u = x - wide; u <= x + wide; u++) for (let v = y - wide; v <= y + wide; v++) for (let w = z - wide; w <= z + wide; w++) {
          const cell = cells.get(key(u, v, w));
          if (cell) for (let n = 0; n < cell.length; n++) {
            const j = cell[n], a = points[j] - X, b = points[j + 1] - Y, c = points[j + 2] - Z;
            // Most are too far off. Only the others need their distance.
            if (a * a + b * b + c * c > far) continue;
            const share = max(0, 1 - hypot(a, b, c) / reach) ** 2;
            if (share) { mix[count] = j; by[count++] = share; sum += share; }
          }
        }
        for (let n = 3; n < count; n++) by[n] = loose * by[n] / sum;
      }
      targets.forEach((target, t) => {
        const move = moved[t];
        for (let n = 0; n < count; n++) for (let j = mix[n], c = 0; c < 3; c++) if (target[j + c]) { move[k + c] += by[n] * target[j + c]; any = true; }
        if (loose === 1 || !hit.ids.some(i => tilts[t][3 * i] || tilts[t][3 * i + 1] || tilts[t][3 * i + 2])) return;
        before.set(0, 0, 0);
        after.set(0, 0, 0);
        hit.ids.forEach((i, c) => {
          before.addScaledVector(off.fromArray(normal, 3 * i), part.getComponent(c));
          after.addScaledVector(off.fromArray(tilts[t], 3 * i), part.getComponent(c));
        });
        turn.setFromUnitVectors(before.normalize(), after.add(before).normalize());
        before.copy(off.subVectors(here, hit.point)).applyQuaternion(turn).sub(off);
        for (let c = 0; c < 3; c++) moved[t][k + c] += (1 - loose) * before.getComponent(c);
      });
    }
    if (!any) continue;
    yield;
    if (along < 1) for (const move of moved) for (let i = 0; i < move.length; i++) move[i] *= shares[floor(i / 3)];
    const turned = turnedNormals(mesh, at, moved, {}, true);
    attachTargets(mesh, Object.values(RAISED).map((name, t) => ({ name, move: new Float32BufferAttribute(moved[t], 3), tilt: new Float32BufferAttribute(turned[t], 3) })), undefined, own);
    yield;
  }
}
