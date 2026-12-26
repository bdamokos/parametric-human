// Loose hair at the side of the head laid behind the ear. The ear and the skull
// are read from the skin, the hair from its drawn points. All of it is found in
// the bind pose, once, as a few steps of offsets that the figure draws like any
// other mark a hand leaves. Metres, `out` to the side of the ear.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { fittedPoints } from '../shared/hand-contact.mjs';
import { clamp, mix } from './habit-body.mjs';

const smooth = (x, a, b) => { const u = clamp((x - a) / (b - a)); return u * u * (3 - 2 * u); };
const CELL = .002;

// The side of the head as seen from there: in every cell the outermost skin and
// the innermost that faces out. Between the two lies the ear.
export function readEar(human, side) {
  const s = side === 'l' ? 1 : -1, body = human.lod[0].find(mesh => mesh.material.name === 'Human_skin'), points = fittedPoints(body), index = (body.geometry.userData.fullIndex ?? body.geometry.index).array;
  const socket = human.skeleton.bones.find(bone => bone.name === 'head'), bind = human.skeleton.boneInverses[human.skeleton.bones.indexOf(socket)].clone().invert();
  const lobe = new Vector3().setFromMatrixPosition(new Matrix4().multiplyMatrices(bind, new Matrix4().copy(human.bones.head.matrixWorld).invert()).multiply(human.socket('ear_' + side).matrixWorld));
  const y0 = lobe.y - .06, z0 = lobe.z - .08, tall = 100, long = 100, outer = new Float64Array(tall * long).fill(-1), inner = new Float64Array(tall * long).fill(1);
  for (let k = 0; k < index.length; k += 3) {
    const [a, b, c] = [3 * index[k], 3 * index[k + 1], 3 * index[k + 2]];
    if (s * points[a] < .03 || Math.abs(points[a + 1] - lobe.y - .04) > .12 || Math.abs(points[a + 2] - lobe.z - .02) > .12) continue;
    const [ya, za, yb, zb, yc, zc] = [a, b, c].flatMap(i => [(points[i + 1] - y0) / CELL, (points[i + 2] - z0) / CELL]), area = (yb - ya) * (zc - za) - (yc - ya) * (zb - za);
    // Counterclockwise from outside.
    if (s * area <= 1e-9) continue;
    for (let y = Math.max(0, Math.ceil(Math.min(ya, yb, yc))); y <= Math.min(tall - 1, Math.max(ya, yb, yc)); y++) for (let z = Math.max(0, Math.ceil(Math.min(za, zb, zc))); z <= Math.min(long - 1, Math.max(za, zb, zc)); z++) {
      const v = ((y - ya) * (zc - za) - (yc - ya) * (z - za)) / area, w = ((yb - ya) * (z - za) - (y - ya) * (zb - za)) / area;
      if (v < -1e-6 || w < -1e-6 || v + w > 1 + 1e-6) continue;
      const x = s * ((1 - v - w) * points[a] + v * points[b] + w * points[c]), i = y * long + z;
      outer[i] = Math.max(outer[i], x);
      inner[i] = Math.min(inner[i], x);
    }
  }
  const read = grid => (y, z) => {
    const u = clamp((y - y0) / CELL, 0, tall - 1.001), w = clamp((z - z0) / CELL, 0, long - 1.001), i = Math.floor(u), j = Math.floor(w), at = (i, j) => { const x = grid[i * long + j]; return x < 0 || x === 1 ? null : x; };
    const around = [[at(i, j), (1 - u + i) * (1 - w + j)], [at(i + 1, j), (u - i) * (1 - w + j)], [at(i, j + 1), (1 - u + i) * (w - j)], [at(i + 1, j + 1), (u - i) * (w - j)]].filter(([x]) => x !== null), sum = around.reduce((sum, [, share]) => sum + share, 0);
    return sum > 1e-6 ? around.reduce((x, [value, share]) => x + value * share, 0) / sum : lobe.x * s;
  };
  let top = -Infinity, back = Infinity;
  for (let i = 0; i < tall; i++) for (let j = 0; j < long; j++) {
    const y = y0 + i * CELL, z = z0 + j * CELL, k = i * long + j;
    if (outer[k] - inner[k] < .003 || y < lobe.y - .002 || y > lobe.y + .075 || Math.abs(z - lobe.z) > .04) continue;
    top = Math.max(top, y);
    back = Math.min(back, z);
  }
  return { s, side, bind, lobe: s * lobe.x < 0 ? null : lobe, top, back, low: lobe.y, outer: read(outer), skull: read(inner) };
}

// How far the front edge of the tucked hair reaches under the rim of the ear, and
// how high above the ear the hair begins to turn back.
const UNDER = .005, OVER = .034, BEHIND = .05;
// The steps between loose and tucked. Between two of them the way is straight.
const KEYS = 10;

export function tuckHair(human, side) {
  const ear = readEar(human, side), { s, bind, top, back, low, outer, skull } = ear, meshes = human.lod[0], locks = [];
  const toBind = new Matrix4().multiplyMatrices(bind, new Matrix4().copy(human.bones.head.matrixWorld).invert()), turn = new Quaternion().setFromRotationMatrix(bind).invert(), p = new Vector3(), m = new Matrix4();
  const covered = new Set(), hung = [];
  let front = [], depth = 0, count = 0;
  for (const mesh of meshes) {
    if (!mesh.userData.groom || !mesh.visible) continue;
    const { position } = mesh.geometry.attributes, points = [];
    if (mesh.isSkinnedMesh) m.copy(mesh.bindMatrix); else m.multiplyMatrices(toBind, mesh.matrixWorld);
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(m);
      const x = s * p.x;
      if (x < .035 || p.z < back - BEHIND || p.y > top + OVER || p.y < low - .19) continue;
      points.push(i, x, p.y, p.z);
      if (p.y > low + .01 && p.y < top - .004 && x > .05) {
        front.push(p.z);
        if (p.z > back + .004 && p.z < back + .06 && x > outer(p.y, p.z) - .002) {
          covered.add(Math.floor(p.y / .006) + ' ' + Math.floor(p.z / .006));
          depth += x - outer(p.y, p.z);
          count++;
        }
      }
      if (p.y < low - .01 && p.z > back) hung.push(p.y);
    }
    if (points.length) locks.push({ mesh, points });
  }
  // Is there any beside the ear that hangs loose, and thin enough to lie behind it?
  const share = covered.size / ((top - low - .014) / .006 * (.056 / .006));
  if (share < .2 || !hung.length) throw new RangeError('No loose hair beside this ear to tuck behind it');
  if (depth / count > .035) throw new RangeError('The hair beside this ear stands too far out to lie behind it');
  front = front.sort((a, b) => a - b)[Math.floor(.98 * front.length)];
  const begin = back - BEHIND, edge = back + UNDER;

  // One point on its way. `t` runs from 0 to 1 for the whole side, and what lies
  // higher goes first, as the fingers do.
  function placed(x, y, z, t) {
    const late = .45 * clamp((top + OVER - y) / .2), a = smooth(t * 1.45 - late, 0, 1), aside = smooth(x, .035, .055) * a;
    if (!aside) return null;
    const falls = 1 - smooth(-y, -low + .01, -low + .18), turned = smooth(-y, -top - OVER, -top - .002);
    const way = (z - begin) / (front - begin), kept = way < 1 ? way : 1 + .12 * Math.tanh((way - 1) / .5), last = mix(z, Math.min(z, begin + (edge - begin) * kept), turned * falls);
    const here = mix(z, last, aside), off = clamp(x - outer(y, z), 0, .04), close = (1 - smooth(-y, -low + .005, -low + .06)) * turned;
    // At rest it lies on the skull behind the ear, on the way there over the ear.
    let side = mix(x, mix(x, skull(y, last) + .002 + .4 * off, close), aside);
    if (y > low - .01 && here > edge) side = Math.max(side, outer(y, here) + .0015 + .4 * off);
    return [side - x, 0, here - z];
  }
  const keys = Array.from({ length: KEYS - 1 }, (_, k) => locks.map(({ mesh, points }) => {
    const ids = [], offsets = [];
    for (let i = 0; i < points.length; i += 4) {
      const by = placed(points[i + 1], points[i + 2], points[i + 3], (k + 1) / (KEYS - 1));
      if (!by || Math.abs(by[0]) + Math.abs(by[2]) < 1e-4) continue;
      ids.push(points[i]);
      p.set(s * by[0], by[1], by[2]).applyQuaternion(turn);
      offsets.push(...p.toArray().map(x => Math.round(x * 1e6) / 1e6));
    }
    const { attributes, userData } = mesh.geometry, { count } = attributes.position;
    return { mesh: meshes.indexOf(mesh), count, source: userData.sourceVertexCount ?? count, plain: true, ids, offsets };
  }).filter(({ ids }) => ids.length));
  // The marks at a share of the way, for the `hands` of a pose entry.
  return { ear, share, front, at(t) {
    if (!(t > 0)) return null;
    const x = Math.min(1, t) * (KEYS - 1), i = Math.min(KEYS - 2, Math.floor(x)), u = x - i;
    return { frame: 'head', weight: 1, dent: [[i - 1, 1 - u], [i, u]].filter(([k, share]) => k >= 0 && share > 0).map(([k, share]) => ({ parts: keys[k], share })) };
  } };
}
