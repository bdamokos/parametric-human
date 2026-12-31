// Smooths jagged vertex normals beside the mouth during a smile or laugh by
// blending them towards the mean of their 1-ring neighbours, leaving the edges
// of the lips and nostrils untouched and keeping resting faces bit-for-bit identical.
import { glance } from '../geometry.mjs';
import { smooth } from './chart.mjs';
import { broadLaugh } from './smile.mjs';
import { upload } from '../shared/upload.mjs';
import { skinFields } from '../skin/fields.mjs';

const { abs, hypot, max, min } = Math;
const BLEND = .62;
const SMILE = ['smile', 'expr_smile_duchenne', 'expr_laugh'];

/**
 * Prepare a fast per-frame cheek normal smoother for one body mesh.
 * `positions` are the fitted bind-space coordinates (including identity morphs),
 * `eyeL`/`eyeR` are the fitted eye centres in bind space, and `mouthOrigin` is
 * the bind-space mouth frame origin.
 */
export function prepareCheekNormals(mesh, positions, expressionNames, eyeL, eyeR, mouthOrigin, shade) {
  const { geometry } = mesh, { normal } = geometry.attributes, { lips } = skinFields(geometry);
  const morphNormals = geometry.morphAttributes.normal, index = geometry.index?.array;
  if (!normal || !lips || !morphNormals?.length || !index || !eyeL || !eyeR) return null;

  const count = normal.count;
  const ox = .5 * (eyeL.x + eyeR.x), oy = .5 * (eyeL.y + eyeR.y), oz = .5 * (eyeL.z + eyeR.z);
  const halfEye = .5 * eyeL.distanceTo(eyeR) * 1000;
  const xScale = max(.55, halfEye / 31.2);
  const yScale = max(.55, (oy - mouthOrigin.y) / .064);

  // Select vertices beside the mouth on both cheeks, excluding lip and nostril edges.
  const active = [], masks = [], sides = [], activeSlot = new Int32Array(count).fill(-1);
  for (let i = 0; i < count; i++) {
    const hx = (positions[3 * i] - ox) * 1000;
    const hy = (positions[3 * i + 1] - oy) * 1000;
    const hz = (positions[3 * i + 2] - oz) * 1000;
    const w = abs(hx), d = lips.get(i);
    if (hz < -38 * yScale || w < 12 * xScale || w > 62 * xScale || hy < -96 * yScale || hy > -18 * yScale) continue;
    const notLip = smooth(8.5, 13, d);
    const inNostrilY = smooth(-49 * yScale, -41 * yScale, hy) * (1 - smooth(-24 * yScale, -18 * yScale, hy));
    const notNostril = 1 - inNostrilY * (1 - smooth(19 * xScale, 25 * xScale, w));
    const region = smooth(13 * xScale, 21 * xScale, w) * (1 - smooth(50 * xScale, 60 * xScale, w))
      * smooth(-92 * yScale, -80 * yScale, hy) * (1 - smooth(-36 * yScale, -22 * yScale, hy))
      * smooth(-36 * yScale, -16 * yScale, hz);
    const m = BLEND * region * notLip * notNostril;
    if (m <= .005) continue;
    activeSlot[i] = active.length;
    active.push(i);
    masks.push(m);
    sides.push(hx >= 0 ? 1 : -1);
  }
  if (!active.length) return null;

  // Build 1-ring neighbours strictly for the active vertices.
  const ring = Array.from({ length: active.length }, () => new Set());
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    const sa = activeSlot[a], sb = activeSlot[b], sc = activeSlot[c];
    if (sa >= 0) { ring[sa].add(b); ring[sa].add(c); }
    if (sb >= 0) { ring[sb].add(a); ring[sb].add(c); }
    if (sc >= 0) { ring[sc].add(a); ring[sc].add(b); }
  }

  // Compact list of all vertices whose posed normal is needed (active + their 1-ring boundary).
  const all = [], slotOf = new Int32Array(count).fill(-1);
  const take = v => {
    if (slotOf[v] < 0) { slotOf[v] = all.length; all.push(v); }
    return slotOf[v];
  };
  for (let a = 0; a < active.length; a++) take(active[a]);
  const offsets = new Int32Array(active.length + 1), flat = [];
  for (let a = 0; a < active.length; a++) {
    offsets[a] = flat.length;
    for (const u of ring[a]) flat.push(take(u));
  }
  offsets[active.length] = flat.length;
  const nbrs = Int32Array.from(flat);

  // Cache exact rest normals and fixed identity-posed normals on the compact patch.
  const restN = new Float32Array(3 * all.length), idN = new Float32Array(3 * all.length);
  const nArr = normal.array, influences = mesh.morphTargetInfluences ?? [], names = mesh.morphTargetDictionary ?? {};
  for (let k = 0; k < all.length; k++) {
    const i = 3 * all[k];
    restN[3 * k] = idN[3 * k] = nArr[i];
    restN[3 * k + 1] = idN[3 * k + 1] = nArr[i + 1];
    restN[3 * k + 2] = idN[3 * k + 2] = nArr[i + 2];
  }
  // Identity morph weights (everything outside `expressionNames`, including runtime
  // FACE/AGED/STANCE/PROPORTIONS targets) are fixed on `mesh.morphTargetInfluences`
  // at assembly time; expression morphs are summed dynamically per frame.
  const exprSet = new Set(expressionNames), exprNormals = new Map(), picked = target => {
    const { array } = glance(target);
    return Float32Array.from({ length: 3 * all.length }, (_, c) => array[3 * all[Math.floor(c / 3)] + c % 3]);
  };
  for (const [name, idx] of Object.entries(names)) {
    const attr = morphNormals[idx];
    if (!attr) continue;
    if (exprSet.has(name)) {
      exprNormals.set(name, picked(attr));
    } else {
      const w = influences[idx];
      if (!w) continue;
      const d = attr.array;
      for (let k = 0; k < all.length; k++) {
        const i = 3 * all[k];
        idN[3 * k] += w * d[i];
        idN[3 * k + 1] += w * d[i + 1];
        idN[3 * k + 2] += w * d[i + 2];
      }
    }
  }

  const raw = new Float32Array(3 * all.length), unit = new Float32Array(3 * all.length), lens = new Float32Array(all.length);
  const activeArr = Int32Array.from(active), maskArr = Float32Array.from(masks), sideArr = Int8Array.from(sides);
  const cheek = shade && all.map(i => shade.get(i));
  // Buffers without a smile. A layer may give the mesh a copy that has one.
  const calm = new WeakSet();
  let smiled = false;

  return {
    update(weights) {
      let base = 0;
      for (const name of SMILE) base += weights[name] ?? 0;
      const sL = min(1, base + (weights.expr_smile_social_l ?? 0));
      const sR = min(1, base + (weights.expr_smile_social_r ?? 0));
      const out = mesh.geometry.attributes.normal, arr = out.array;

      if (sL <= 0 && sR <= 0) {
        if (!smiled || calm.has(out)) return;
        let first = Infinity, last = -1;
        for (let a = 0; a < activeArr.length; a++) {
          const i = 3 * activeArr[a], k = 3 * a;
          for (let c = 0; c < 3; c++) {
            const val = restN[k + c];
            if (arr[i + c] === val) continue;
            arr[i + c] = val;
            first = min(first, i);
            last = max(last, i + 3);
          }
        }
        if (last >= 0) upload(out, [[first, last - first]]);
        calm.add(out);
        return;
      }

      const moved = [];
      for (const name in weights) {
        const w = weights[name];
        if (!w) continue;
        const d = exprNormals.get(name);
        if (d) moved.push([w, d]);
      }

      const laugh = cheek && broadLaugh(weights);
      for (let k = 0; k < all.length; k++) {
        let x = idN[3 * k], y = idN[3 * k + 1], z = idN[3 * k + 2];
        for (let m = 0; m < moved.length; m++) {
          const w = moved[m][0], d = moved[m][1];
          x += w * d[3 * k]; y += w * d[3 * k + 1]; z += w * d[3 * k + 2];
        }
        let len = hypot(x, y, z) || 1;
        raw[3 * k] = x; raw[3 * k + 1] = y; raw[3 * k + 2] = z;
        lens[k] = len;
        // The shader adds the raw morph normals. Subtract those below,
        // but smooth the normal of the fitted cheek here.
        if (laugh && cheek[k]) {
          const target = cheek[k], blend = laugh * target.mask;
          x += blend * (len * target.normal.x - x);
          y += blend * (len * target.normal.y - y);
          z += blend * (len * target.normal.z - z);
          len = hypot(x, y, z) || 1;
        }
        unit[3 * k] = x / len; unit[3 * k + 1] = y / len; unit[3 * k + 2] = z / len;
      }

      let first = Infinity, last = -1;
      for (let a = 0; a < activeArr.length; a++) {
        const s = sideArr[a] > 0 ? sL : sR, blend = s * maskArr[a];
        const i = 3 * activeArr[a], k = 3 * a;
        let nx = restN[k], ny = restN[k + 1], nz = restN[k + 2];
        if (blend > 0) {
          let mx = 0, my = 0, mz = 0;
          for (let e = offsets[a]; e < offsets[a + 1]; e++) {
            const j = 3 * nbrs[e];
            mx += unit[j]; my += unit[j + 1]; mz += unit[j + 2];
          }
          const ml = hypot(mx, my, mz) || 1;
          let wx = (1 - blend) * unit[k] + blend * (mx / ml);
          let wy = (1 - blend) * unit[k + 1] + blend * (my / ml);
          let wz = (1 - blend) * unit[k + 2] + blend * (mz / ml);
          const wl = hypot(wx, wy, wz) || 1, L = lens[a];
          nx = Math.fround(restN[k] + L * (wx / wl) - raw[k]);
          ny = Math.fround(restN[k + 1] + L * (wy / wl) - raw[k + 1]);
          nz = Math.fround(restN[k + 2] + L * (wz / wl) - raw[k + 2]);
        }
        if (arr[i] !== nx || arr[i + 1] !== ny || arr[i + 2] !== nz) {
          arr[i] = nx; arr[i + 1] = ny; arr[i + 2] = nz;
          first = min(first, i);
          last = max(last, i + 3);
        }
      }
      if (last >= 0) upload(out, [[first, last - first]]);
      calm.delete(out);
      smiled = true;
    },
  };
}
