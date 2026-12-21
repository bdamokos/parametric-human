import { MathUtils, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';

const { smoothstep } = MathUtils;
const { sqrt, min, max, abs, floor, sign } = Math;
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
// under the web keeps it off the ribs and the arm.
//
// The coarse shell carries the solve. The fine shell follows it and then
// relaxes over its own threads. Trims ride on the shell they are sewn to.
export function shoulderFit(figure, { mesh, surface, skin, trim, fine }) {
  const { bones, skeleton } = figure;
  // Patches are cut out when an arm is first raised. Measure the pattern
  // now, before any pose has moved it.
  const cuts = new Map([mesh, fine.mesh, fine.trim?.mesh, trim?.mesh].filter(Boolean)
    .map(({ geometry }) => [geometry, geometry.attributes.position.array.slice()]));
  const frames = ['l', 'r'].map(side => {
    const joint = worldPoint(bones['upperarm_' + side]);
    return { joint, along: worldPoint(bones['lowerarm_' + side]).sub(joint).normalize() };
  });
  const up = new Vector3(), axis = new Vector3(), origin = new Vector3();
  const at = (out, name) => out.setFromMatrixPosition(bones[name].matrixWorld);
  const weight = ({ skinIndex, skinWeight }, i, name) => {
    let sum = 0;
    for (let j = 0; j < 4; j++) if (skeleton.bones[skinIndex.getComponent(i, j)].name.startsWith(name)) sum += skinWeight.getComponent(i, j);
    return sum;
  };

  // A patch of cloth round one armhole. free fades to nothing at its edge,
  // and before the first section that turns with the forearm.
  function patch(mesh, surface, { joint, pit, along }) {
    const { attributes, index: { array: index } } = mesh.geometry, cut = cuts.get(mesh.geometry);
    const line = joint.clone().sub(pit), p = new Vector3(), q = new Vector3(), ids = [], free = [], slot = new Map(), turning = new Set();
    for (let i = 0; i < cut.length / 3; i++) {
      p.fromArray(cut, 3 * i);
      const down = q.subVectors(p, joint).dot(along);
      p.sub(pit);
      const s = MathUtils.clamp(p.dot(line) / line.lengthSq(), 0, 1);
      const w = (1 - smoothstep(p.addScaledVector(line, -s).length(), .08, .18)) * (1 - smoothstep(down, .09, .15));
      if (weight(attributes, i, 'lowerarm_')) turning.add(i);
      if (!w || turning.has(i)) continue;
      slot.set(i, ids.push(i) - 1);
      free.push(w);
    }
    const inner = ids.length, edges = new Map();
    for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
      const a = index[k + j], b = index[k + (j + 1) % 3];
      // The far side of the elbow must not tug on this patch.
      if (!(slot.get(a) < inner || slot.get(b) < inner) || turning.has(a) || turning.has(b)) continue;
      for (const i of [a, b]) if (!slot.has(i)) { slot.set(i, ids.push(i) - 1); free.push(0); }
      edges.set(min(a, b) * cut.length + max(a, b), [slot.get(a), slot.get(b)]);
    }
    const n = ids.length, pairs = [...edges.values()], count = new Float64Array(n);
    for (const [a, b] of pairs) { count[a]++; count[b]++; }
    return { mesh, surface, cut, ids: Uint32Array.from(ids), inner, free: Float64Array.from(free, w => smoothstep(w, 0, .6)), fade: free,
      count: count.map(c => 1 / c), shaded: surface.around(ids.slice(0, inner), free.map(w => smoothstep(w, 0, .5))), saved: new Float32Array(3 * inner),
      rest: Float64Array.from(pairs, ([a, b]) => p.fromArray(cut, 3 * ids[a]).distanceTo(q.fromArray(cut, 3 * ids[b]))),
      A: Uint32Array.from(pairs, e => 3 * e[0]), B: Uint32Array.from(pairs, e => 3 * e[1]),
      way: new Float64Array(3 * pairs.length), P: new Float64Array(3 * n), S: new Float64Array(3 * n), F: new Float64Array(3 * n), G: new Float64Array(3 * n) };
  }

  // Tie each vertex of another layer to the cloth it lies nearest to.
  function follow(mesh, surface, cage, reach, only) {
    const cut = cuts.get(mesh.geometry), on = [], to = [], w = [], starts = [0], cells = new Map();
    const cell = v => floor(v / reach), key = (x, y, z) => (x * 4096 + y) * 4096 + z;
    for (let m = 0; m < cage.inner; m++) {
      const at = key(...cage.cut.subarray(3 * cage.ids[m], 3 * cage.ids[m] + 3).map(cell));
      if (!cells.has(at)) cells.set(at, []);
      cells.get(at).push(m);
    }
    for (let n = 0; n < (only?.length ?? cut.length / 3); n++) {
      const i = only ? only[n] : n, [x, y, z] = cut.subarray(3 * i, 3 * i + 3), near = [];
      for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) {
        for (const m of cells.get(key(cell(x) + a, cell(y) + b, cell(z) + c)) ?? []) {
          const k = 3 * cage.ids[m], d = ((cage.cut[k] - x) ** 2 + (cage.cut[k + 1] - y) ** 2 + (cage.cut[k + 2] - z) ** 2) / reach ** 2;
          if (d < 1) near.push([m, (1 - d) ** 3]);
        }
      }
      if (!near.length && !only) continue;
      near.sort((a, b) => b[1] - a[1]).splice(8);
      const total = near.reduce((sum, v) => sum + v[1], 0);
      for (const [m, v] of near) { to.push(3 * m); w.push(v / total); }
      on.push(i);
      starts.push(to.length);
    }
    return { mesh, surface, cage, on: Uint32Array.from(on), starts: Uint32Array.from(starts), saved: new Float32Array(3 * on.length),
      shift: new Float64Array(3 * on.length), to: Uint32Array.from(to), w: Float64Array.from(w) };
  }

  function prepare({ joint, along }) {
    const { attributes } = mesh.geometry, down = cuts.get(mesh.geometry), pit = new Vector3(0, Infinity, 0);
    // The bottom of the armhole is the lowest cloth shared by both.
    for (let i = 0; i < down.length / 3; i++) {
      if (sign(joint.x) * down[3 * i] < .4 * abs(joint.x) || down[3 * i + 1] > pit.y) continue;
      const p = new Vector3().fromArray(down, 3 * i), arm = weight(attributes, i, 'upperarm_');
      if (arm > .2 && arm < .8 && p.clone().sub(joint).dot(along) < .09) pit.copy(p);
    }
    const frame = { joint, along, pit }, cage = patch(mesh, surface, frame), { ids, inner, cut } = cage;
    // Pair the cloth with the skin it was cut over.
    const body = [];
    for (let i = 0; i < skin.points.length / 3; i++) if (!weight(skin.attributes, i, 'lowerarm_')) body.push(i);
    const { points, normals } = skin, find = nearest(points, body, .05);
    const under = Int32Array.from({ length: inner }, (_, n) => find(...cut.subarray(3 * ids[n], 3 * ids[n] + 3)));
    const clear = Float64Array.from(under, (b, n) => {
      if (b < 0) return 0;
      let d = 0;
      for (let c = 0; c < 3; c++) d += (cut[3 * ids[n] + c] - points[3 * b + c]) * normals[3 * b + c];
      return MathUtils.clamp(.8 * d, .002, .03);
    });
    // Skin in the hollow of the armpit folds over itself. The web spans it.
    const trust = Float64Array.from(under, (_, n) => smoothstep(pit.distanceTo(new Vector3().fromArray(cut, 3 * ids[n])), .08, .14));
    const shell = patch(fine.mesh, fine.surface, frame), riders = [follow(fine.mesh, fine.surface, cage, .032, shell.ids.subarray(0, shell.inner))];
    riders[0].cloth = shell;
    if (fine.trim) riders.push(follow(fine.trim.mesh, fine.trim.surface, shell, .016));
    if (trim) riders.push(follow(trim.mesh, trim.surface, cage, .032));
    return { cage, under, clear, trust, H: new Float64Array(6 * inner), riders };
  }

  // The mean of the neighbours less the point itself.
  function curve({ A, B, count }, V, out) {
    out.fill(0);
    for (let c = 0; c < A.length; c++) {
      const a = A[c], b = B[c];
      out[a] += V[b]; out[a + 1] += V[b + 1]; out[a + 2] += V[b + 2];
      out[b] += V[a]; out[b + 1] += V[a + 1]; out[b + 2] += V[a + 2];
    }
    for (let n = 0, k = 0; n < count.length; n++, k += 3) {
      const w = count[n];
      out[k] = out[k] * w - V[k]; out[k + 1] = out[k + 1] * w - V[k + 1]; out[k + 2] = out[k + 2] * w - V[k + 2];
    }
  }
  function add({ inner, free, P }, V, amount) {
    for (let n = 0, k = 0; n < inner; n++, k += 3) {
      const w = amount * free[n];
      P[k] += w * V[k]; P[k + 1] += w * V[k + 1]; P[k + 2] += w * V[k + 2];
    }
  }
  function film(cloth, passes, contact) {
    for (let pass = 0; pass < passes; pass++) {
      curve(cloth, cloth.P, cloth.F);
      add(cloth, cloth.F, .7);
      if (pass % 2) contact?.();
    }
  }
  function threads(cloth, passes, contact) {
    const { A, B, rest, free, way, P, F, G } = cloth;
    // Scaled so that a thread as the film laid it measures 1.
    for (let c = 0; c < A.length; c++) {
      const i = A[c], j = B[c], x = P[j] - P[i], y = P[j + 1] - P[i + 1], z = P[j + 2] - P[i + 2], l = 1 / (x * x + y * y + z * z + 1e-12);
      way[3 * c] = x * l; way[3 * c + 1] = y * l; way[3 * c + 2] = z * l;
    }
    for (let pass = 0; pass < passes; pass++) {
      for (let c = 0; c < A.length; c++) {
        const i = A[c], j = B[c], u = free[i / 3], v = free[j / 3];
        if (!(u + v)) continue;
        const x = P[i] - P[j], y = P[i + 1] - P[j + 1], z = P[i + 2] - P[j + 2], L = rest[c];
        const d = sqrt(x * x + y * y + z * z) + 1e-9, m = (d > L ? .8 : .12) * max(u, v) * (L - d) / (d * (u + v));
        const p = m * u, q = m * v;
        P[i] += p * x; P[i + 1] += p * y; P[i + 2] += p * z;
        P[j] -= q * x; P[j + 1] -= q * y; P[j + 2] -= q * z;
      }
      if (contact && pass < passes - 4) contact();
      // Bending spreads the slack over folds wider than one thread.
      curve(cloth, P, F);
      curve(cloth, F, G);
      add(cloth, G, -.3);
      // Slack may ripple but not double over.
      for (let c = 0; c < A.length; c++) {
        const i = A[c], j = B[c], u = free[i / 3], v = free[j / 3], x = way[3 * c], y = way[3 * c + 1], z = way[3 * c + 2];
        const d = (P[j] - P[i]) * x + (P[j + 1] - P[i + 1]) * y + (P[j + 2] - P[i + 2]) * z - .5;
        if (d >= 0 || !(u + v)) continue;
        const s = d / ((x * x + y * y + z * z) * (u + v)), p = s * u, q = s * v;
        P[i] += p * x; P[i + 1] += p * y; P[i + 2] += p * z;
        P[j] -= q * x; P[j + 1] -= q * y; P[j + 2] -= q * z;
      }
    }
  }
  function drape({ cage, under, clear, trust, H }) {
    const { P, S, F, G: C, ids, inner, fade } = cage;
    for (let n = 0; n < ids.length; n++) surface.read(ids[n], P, 3 * n);
    S.set(P);
    const { points, normals } = skin;
    for (let n = 0; n < inner; n++) {
      const b = 3 * under[n], h = 6 * n;
      if (b < 0) continue;
      skin.surface.carry(under[n], points[b], points[b + 1], points[b + 2], H, h);
      skin.surface.rotate(under[n], normals[b], normals[b + 1], normals[b + 2], H, h + 3);
      const l = 1 / (sqrt(H[h + 3] ** 2 + H[h + 4] ** 2 + H[h + 5] ** 2) || 1);
      H[h + 3] *= l; H[h + 4] *= l; H[h + 5] *= l;
    }
    // Spread each push over its neighbours, so that the cloth lies on the
    // body as a sheet and does not print single points of the skin.
    function contact() {
      C.fill(0);
      for (let n = 0; n < inner; n++) {
        if (under[n] < 0) continue;
        const k = 3 * n, h = 6 * n;
        const d = clear[n] - (P[k] - H[h]) * H[h + 3] - (P[k + 1] - H[h + 1]) * H[h + 4] - (P[k + 2] - H[h + 2]) * H[h + 5];
        // The nearest skin only speaks for the cloth lying over it.
        if (d <= 0 || d >= .04) continue;
        const f = trust[n] * d * (1 - smoothstep(d, .012, .04));
        C[k] = f * H[h + 3]; C[k + 1] = f * H[h + 4]; C[k + 2] = f * H[h + 5];
      }
      for (let turn = 0; turn < 2; turn++) {
        curve(cage, C, F);
        for (let k = 0; k < C.length; k++) C[k] += .8 * F[k];
      }
      add(cage, C, .9);
    }
    film(cage, 14, contact);
    threads(cage, 16, contact);
    for (let k = 0; k < 3 * inner; k++) S[k] = (P[k] - S[k]) * fade[floor(k / 3)];
  }
  function store({ surface, mesh }, ids, saved, shift) {
    const { position } = mesh.geometry.attributes, p = new Float64Array(3);
    for (let n = 0; n < saved.length / 3; n++) {
      const i = ids[n], k = 3 * n;
      saved[k] = position.array[3 * i]; saved[k + 1] = position.array[3 * i + 1]; saved[k + 2] = position.array[3 * i + 2];
      surface.read(i, p, 0);
      surface.write(i, p[0] + shift[k], p[1] + shift[k + 1], p[2] + shift[k + 2]);
    }
    position.needsUpdate = true;
  }
  function restore({ mesh }, ids, saved) {
    const { position } = mesh.geometry.attributes;
    for (let n = 0; n < saved.length; n++) position.array[3 * ids[floor(n / 3)] + n % 3] = saved[n];
    position.needsUpdate = true;
  }

  const arms = [];
  let active = [];
  return {
    // The parts of a mesh moved by the last pose, for shading.
    moved: mesh => active.flatMap(({ cage, riders }) => [cage, ...riders.map(r => r.cloth)]
      .filter(cloth => cloth?.mesh === mesh).map(cloth => cloth.shaded)),
    release() {
      for (const { cage, riders } of active) {
        restore(cage, cage.ids, cage.saved);
        for (const rider of riders) restore(rider, rider.on, rider.saved);
      }
      active = [];
    },
    hang() {
      surface.refresh();
      skin.surface.refresh();
      for (const part of [fine, fine.trim, trim]) part?.surface.refresh();
      at(up, 'neck_01').sub(at(origin, 'spine_01')).normalize();
      for (const [i, side] of ['l', 'r'].entries()) {
        const lift = smoothstep(up.dot(at(axis, 'lowerarm_' + side).sub(at(origin, 'upperarm_' + side)).normalize()), -.86, -.42);
        if (!lift) continue;
        const arm = arms[i] ??= prepare(frames[i]), { cage, riders } = arm;
        drape(arm);
        for (let k = 0; k < cage.S.length; k++) cage.S[k] *= lift;
        for (const rider of riders) {
          const { cage: { S: moved }, cloth, on, starts, to, w, surface, shift } = rider;
          shift.fill(0);
          for (let n = 0; n < on.length; n++) for (let e = starts[n]; e < starts[n + 1]; e++) {
            for (let c = 0; c < 3; c++) shift[3 * n + c] += w[e] * moved[to[e] + c];
          }
          if (cloth) {
            const { P, S, ids, inner, fade } = cloth;
            for (let n = 0; n < ids.length; n++) surface.read(ids[n], P, 3 * n);
            S.set(P);
            for (let k = 0; k < 3 * inner; k++) P[k] += shift[k];
            film(cloth, 6);
            threads(cloth, 3);
            for (let k = 0; k < 3 * inner; k++) S[k] = shift[k] += lift * fade[floor(k / 3)] * (P[k] - S[k] - shift[k]);
          }
          store(rider, on, rider.saved, shift);
        }
        store(cage, cage.ids, cage.saved, cage.S);
        active.push(arm);
      }
    },
  };
}
