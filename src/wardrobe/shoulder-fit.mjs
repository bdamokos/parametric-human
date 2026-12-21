import { MathUtils, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';

const { smoothstep } = MathUtils;
const { sqrt, min, max, abs, floor } = Math;
const EV = globalThis.process?.env ?? {};
const K = { film: 40, cloth: 24, pull: .8, push: .12, bend: .3, bends: 2, near: .07, far: .17, touch: .5, last: 4, ...(EV.SH ? JSON.parse(EV.SH) : {}) };

// Nearest of a set of points, by a grid no finer than the search radius.
function nearest(points, ids, reach) {
  const cells = new Map(), cell = v => floor(v / reach);
  for (const i of ids) {
    const key = cell(points[3 * i]) + ',' + cell(points[3 * i + 1]) + ',' + cell(points[3 * i + 2]);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(i);
  }
  return (x, y, z) => {
    let best = -1, limit = reach * reach;
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) {
      for (const i of cells.get((cell(x) + a) + ',' + (cell(y) + b) + ',' + (cell(z) + c)) ?? []) {
        const d = (points[3 * i] - x) ** 2 + (points[3 * i + 1] - y) ** 2 + (points[3 * i + 2] - z) ** 2;
        if (d < limit) { limit = d; best = i; }
      }
    }
    return best;
  };
}

// Hang the cloth between the ribs and a raised arm. Skinning alone leaves
// the lowest point of the armhole on the ribs while the sleeve swings away,
// which doubles the cloth into a pocket. Start there, let the slack run out
// as a web, then hold the threads to the lengths they were cut to. Skin
// under the web keeps it off the ribs and the arm. Trims ride along with
// the cloth beneath them.
export function shoulderFit(figure, { skin, mesh, surface, trims }) {
  const { bones, skeleton } = figure, { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const cut = position.array.slice(), index = mesh.geometry.index.array;
  const sleeve = skeleton.bones.map(b => /^(upperarm|lowerarm)_/.test(b.name));
  const up = new Vector3(), axis = new Vector3(), origin = new Vector3();
  const at = (out, name) => out.setFromMatrixPosition(bones[name].matrixWorld);

  function prepare(side) {
    const sign = side === 'l' ? 1 : -1, joint = worldPoint(bones['upperarm_' + side]);
    // The bottom of the armhole is the lowest cloth shared by both.
    const pit = new Vector3(0, Infinity, 0);
    for (let i = 0; i < position.count; i++) {
      if (sign * cut[3 * i] < .4 * abs(joint.x)) continue;
      let arm = 0;
      for (let j = 0; j < 4; j++) if (sleeve[skinIndex.getComponent(i, j)]) arm += skinWeight.getComponent(i, j);
      if (arm > .2 && arm < .8 && cut[3 * i + 1] < pit.y) pit.fromArray(cut, 3 * i);
    }
    const line = joint.clone().sub(pit), p = new Vector3(), ids = [], free = [], slot = new Map();
    for (let i = 0; i < position.count; i++) {
      p.fromArray(cut, 3 * i).sub(pit);
      const s = MathUtils.clamp(p.dot(line) / line.lengthSq(), 0, 1);
      const w = 1 - smoothstep(p.addScaledVector(line, -s).length(), K.near, K.far);
      if (!w) continue;
      slot.set(i, ids.push(i) - 1);
      free.push(w);
    }
    const inner = ids.length, edges = new Map();
    for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
      const a = index[k + j], b = index[k + (j + 1) % 3];
      if (!slot.has(a) && !slot.has(b)) continue;
      for (const i of [a, b]) if (!slot.has(i)) { slot.set(i, ids.push(i) - 1); free.push(0); }
      edges.set(min(a, b) * position.count + max(a, b), [slot.get(a), slot.get(b)]);
    }
    const count = new Float64Array(ids.length), pairs = [...edges.values()];
    for (const [a, b] of pairs) { count[a]++; count[b]++; }
    const point = (n, out) => out.fromArray(cut, 3 * ids[n]), q = new Vector3();
    const rest = Float64Array.from(pairs, ([a, b]) => point(a, p).distanceTo(point(b, q)));
    // Pair the cloth with the skin it was cut over.
    const find = nearest(skin.points, skin.ids, .05), under = Int32Array.from(ids, (i, n) =>
      n < inner ? find(cut[3 * i], cut[3 * i + 1], cut[3 * i + 2]) : -1);
    const clear = Float64Array.from(ids, (i, n) => {
      const b = 3 * under[n];
      if (b < 0) return 0;
      const d = (cut[3 * i] - skin.points[b]) * skin.normals[b] + (cut[3 * i + 1] - skin.points[b + 1]) * skin.normals[b + 1]
        + (cut[3 * i + 2] - skin.points[b + 2]) * skin.normals[b + 2];
      return MathUtils.clamp(.7 * d, .002, .012);
    });
    const beneath = nearest(cut, ids.slice(0, inner), .03);
    const riders = trims.map(trim => {
      const source = trim.mesh.geometry.attributes.position.array, on = [];
      for (let i = 0; i < source.length / 3; i++) {
        const n = beneath(source[3 * i], source[3 * i + 1], source[3 * i + 2]);
        if (n >= 0) on.push([i, slot.get(n)]);
      }
      return { ...trim, on, saved: new Float32Array(3 * on.length) };
    });
    const n = ids.length;
    return { ids: Uint32Array.from(ids), inner, patch: surface.around(ids.slice(0, inner)), saved: new Float32Array(3 * inner), free: Float64Array.from(free), count, rest, under, clear, riders,
      A: Uint32Array.from(pairs, e => e[0]), B: Uint32Array.from(pairs, e => e[1]),
      P: new Float64Array(3 * n), S: new Float64Array(3 * n), F: new Float64Array(3 * n), G: new Float64Array(3 * n), H: new Float64Array(6 * n) };
  }

  function drape({ ids, inner, free, count, rest, under, clear, A, B, P, S, F, G, H }) {
    for (let n = 0; n < ids.length; n++) surface.read(ids[n], P, 3 * n);
    S.set(P);
    for (let n = 0; n < inner; n++) {
      const b = under[n];
      if (b < 0) continue;
      skin.surface.carry(b, skin.points[3 * b], skin.points[3 * b + 1], skin.points[3 * b + 2], H, 6 * n);
      skin.surface.rotate(skin.normals[3 * b], skin.normals[3 * b + 1], skin.normals[3 * b + 2], H, 6 * n + 3);
    }
    function contact() {
      for (let n = 0; n < inner; n++) {
        if (under[n] < 0) continue;
        const k = 3 * n, h = 6 * n;
        const x = P[k] - H[h], y = P[k + 1] - H[h + 1], z = P[k + 2] - H[h + 2];
        const l2 = H[h + 3] ** 2 + H[h + 4] ** 2 + H[h + 5] ** 2 || 1, l = sqrt(l2);
        const d = clear[n] - (x * H[h + 3] + y * H[h + 4] + z * H[h + 5]) / l;
        if (d <= 0) continue;
        // The nearest skin only speaks for the cloth lying over it.
        const f = K.touch * free[n] * d * (1 - smoothstep(d, .012, .035)) / l;
        P[k] += f * H[h + 3]; P[k + 1] += f * H[h + 4]; P[k + 2] += f * H[h + 5];
      }
    }
    // The mean of the neighbours less the point itself.
    function curve(V, out) {
      out.fill(0);
      for (let c = 0; c < A.length; c++) {
        const a = 3 * A[c], b = 3 * B[c];
        for (let k = 0; k < 3; k++) { out[a + k] += V[b + k]; out[b + k] += V[a + k]; }
      }
      for (let k = 0; k < V.length; k++) out[k] = out[k] / count[floor(k / 3)] - V[k];
    }
    for (let pass = 0; pass < K.film; pass++) {
      curve(P, F);
      for (let k = 0; k < 3 * inner; k++) P[k] += .7 * free[floor(k / 3)] * F[k];
      if (pass % 4 === 3) contact();
    }
    for (let pass = 0; pass < K.cloth; pass++) {
      for (let c = 0; c < A.length; c++) {
        const a = A[c], b = B[c], w = free[a] + free[b];
        if (!w) continue;
        const i = 3 * a, j = 3 * b, x = P[i] - P[j], y = P[i + 1] - P[j + 1], z = P[i + 2] - P[j + 2];
        const d = sqrt(x * x + y * y + z * z) + 1e-9, m = (d > rest[c] ? K.pull : K.push) * (rest[c] - d) / (d * w);
        const p = m * free[a], q = m * free[b];
        P[i] += p * x; P[i + 1] += p * y; P[i + 2] += p * z;
        P[j] -= q * x; P[j + 1] -= q * y; P[j + 2] -= q * z;
      }
      if (pass < K.cloth - K.last) contact();
      // Bending spreads the slack over folds wider than one thread.
      for (let turn = 0; turn < K.bends; turn++) {
        curve(P, F);
        curve(F, G);
        for (let k = 0; k < 3 * inner; k++) P[k] -= K.bend * free[floor(k / 3)] * G[k];
      }
    }
  }

  const arms = [], p = new Float64Array(3);
  let active = [];
  return {
    // Vertices moved by the last pose, for shading after every fit is in.
    get moved() { return active.map(arm => arm.patch); },
    release() {
      for (const { ids, inner, saved, riders } of active) {
        for (let n = 0; n < 3 * inner; n++) position.array[3 * ids[floor(n / 3)] + n % 3] = saved[n];
        for (const { mesh: { geometry }, on, saved } of riders) {
          const { position } = geometry.attributes;
          on.forEach(([v], n) => position.setXYZ(v, saved[3 * n], saved[3 * n + 1], saved[3 * n + 2]));
          position.needsUpdate = true;
        }
        position.needsUpdate = true;
      }
      active = [];
    },
    hang() {
      surface.refresh();
      skin.surface.refresh();
      at(up, 'neck_01').sub(at(origin, 'spine_01')).normalize();
      for (const [i, side] of ['l', 'r'].entries()) {
        const lift = smoothstep(up.dot(at(axis, 'lowerarm_' + side).sub(at(origin, 'upperarm_' + side)).normalize()), -.86, -.42);
        if (!lift) continue;
        const arm = arms[i] ??= prepare(side), { ids, inner, saved, P, S, riders } = arm;
        drape(arm);
        for (let n = 0; n < inner; n++) {
          const k = 3 * n;
          for (let c = 0; c < 3; c++) {
            saved[k + c] = position.array[3 * ids[n] + c];
            P[k + c] = S[k + c] + (S[k + c] = lift * (P[k + c] - S[k + c]));
          }
          surface.write(ids[n], P[k], P[k + 1], P[k + 2]);
        }
        for (const { mesh: trim, surface: over, on, saved } of riders) {
          const { position } = trim.geometry.attributes;
          over.refresh();
          on.forEach(([v, n], m) => {
            for (let c = 0; c < 3; c++) saved[3 * m + c] = position.array[3 * v + c];
            over.read(v, p, 0);
            over.write(v, p[0] + S[3 * n], p[1] + S[3 * n + 1], p[2] + S[3 * n + 2]);
          });
          position.needsUpdate = true;
        }
        position.needsUpdate = true;
        active.push(arm);
      }
    },
  };
}
