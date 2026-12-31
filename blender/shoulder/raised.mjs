// The targets `raised_l` and `raised_r` of finished bases, written in place. build_base.py calls it for each base:
//
//   node blender/shoulder/raised.mjs build/female_base.glb build/male_base.glb
//
// Joints bend the shoulder like a tube. Over an arm raised to the head the skin
// folds into a notch in front of the joint, and a bag hangs out behind. This works
// out where the skin lies over bones and muscles in eight raised poses and finds
// the one shape per side, in the bind pose, that brings the joints closest to all.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MathUtils, Matrix3, Vector3 } from 'three';
import { assembleHuman, fittedPositions } from '../../src/index.mjs';
import { loadHuman } from '../../src/node/index.mjs';
import { RAISED, raisedShare } from '../../src/shared/raised-arm.mjs';
import { shoulderGirdle } from '../../src/shared/shoulder-girdle.mjs';
import { anatomy, moves, REST, settle, strangers, union } from './flesh.mjs';

const { smoothstep } = MathUtils, { floor, hypot, max, min } = Math, AXES = [0, 1, 2];
const LEVEL = { name: 'live', body: 'full', skin: 'plain', hair: 'solid', eyes: 'painted' };
// Raise, abduct and twist of the shoulder, bend of the elbow, and how much the pose counts.
const POSES = [[168, 8, 0, 8, 1], [150, 10, 0, 8, 1], [128, -8, 10, 62, 1], [122, 34, 0, 22, .5], [155, 12, -80, 20, .7], [155, 6, 60, 20, .7], [130, 5, 0, 5, .7], [0, 130, 0, 5, .7]];
const HANGING = 12, STEPS = 14, SOFTEN = .06, CREASES = 4;
const posed = ([raise, abduct, twist, flex], s) => ({ joints: { shoulder_l: { raise: raise * s, abduct: HANGING + (abduct - HANGING) * s, twist: twist * s }, elbow_l: { flex: flex * s }, shoulder_r: { abduct: HANGING } } });

/** Shape for the left arm of a loaded base: one row [vertex, move, turn of the normal] for each point of LOD0 that moves. */
export function raisedShape(source, family) {
  const human = assembleHuman(source, { family, level: LEVEL }), { skeleton, bones } = human, mesh = human.lod[0].find(m => m.material.name === 'Human_skin');
  const { geometry } = mesh, points = Float64Array.from(fittedPositions(mesh)), count = points.length / 3, { skinIndex, skinWeight, normal } = geometry.attributes;
  const joint = name => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.findIndex(b => b.name === name)].clone().invert());
  const S = joint('upperarm_l'), axis = joint('lowerarm_l').sub(S).normalize(), from = i => [points[3 * i] - S.x, points[3 * i + 1] - S.y, points[3 * i + 2] - S.z];

  // The skin round the left shoulder. Points in one place are one point.
  const places = new Map(), first = Array.from({ length: count }, (_, i) => { const key = AXES.map(c => Math.round(points[3 * i + c] * 1e5)).join(); if (!places.has(key)) places.set(key, i); return places.get(key); });
  const ids = [], slot = new Int32Array(count).fill(-1);
  for (let i = 0; i < count; i++) if (first[i] === i && points[3 * i] > .01 && hypot(...from(i)) < .26) slot[i] = ids.push(i) - 1;
  const N = ids.length, own = Float64Array.from({ length: 3 * N }, (_, k) => points[3 * ids[floor(k / 3)] + k % 3]), index = (geometry.userData.fullIndex ?? geometry.index).array, faces = [];
  for (let k = 0; k < index.length; k += 3) { const f = AXES.map(c => slot[first[index[k + c]]]); if (f.every(v => v >= 0)) faces.push(f); }

  // Neighbours with cotangent weights. The rim of the part stays where it is.
  const weights = new Map(), sides = new Map(), at = i => new Vector3().fromArray(own, 3 * i);
  for (const f of faces) for (const c of AXES) {
    const [o, a, b] = [f[c], f[(c + 1) % 3], f[(c + 2) % 3]], u = at(a).sub(at(o)), v = at(b).sub(at(o)), key = min(a, b) * N + max(a, b);
    weights.set(key, (weights.get(key) ?? 0) + max(.05, .5 * u.dot(v) / (u.clone().cross(v).length() + 1e-12)));
    sides.set(key, (sides.get(key) ?? 0) + 1);
  }
  const near = ids.map(() => []), rim = new Uint8Array(N);
  for (const [key, w] of weights) { const a = floor(key / N), b = key % N; near[a].push([b, w]); near[b].push([a, w]); if (sides.get(key) === 1) rim[a] = rim[b] = 1; }
  near.forEach((list, i) => { if (!list.length) rim[i] = 1; const sum = list.reduce((s, [, w]) => s + w, 0); for (const entry of list) entry[1] /= sum; });
  const mean = (x, i, size, c) => near[i].reduce((s, [j, w]) => s + w * x[size * j + c], 0);
  const even = (x, rate) => x.map((v, k) => { const i = floor(k / 3); return rim[i] ? v : v + rate(i) * (mean(x, i, 3, k % 3) - v); });
  const normals = x => {
    const out = new Float64Array(3 * N);
    for (const f of faces) {
      const [a, b, c] = f.map(i => 3 * i), ux = x[b] - x[a], uy = x[b + 1] - x[a + 1], uz = x[b + 2] - x[a + 2], vx = x[c] - x[a], vy = x[c + 1] - x[a + 1], vz = x[c + 2] - x[a + 2];
      for (const i of [a, b, c]) { out[i] += uy * vz - uz * vy; out[i + 1] += uz * vx - ux * vz; out[i + 2] += ux * vy - uy * vx; }
    }
    for (let k = 0; k < 3 * N; k += 3) { const l = hypot(out[k], out[k + 1], out[k + 2]) || 1; for (const c of AXES) out[k + c] /= l; }
    return out;
  };

  // The blend of joints at each point in the present pose, as 3 columns and a shift, seen from the chest.
  const names = skeleton.bones.map(b => b.name), chest = names.indexOf('spine_03');
  const blend = () => {
    human.root.updateMatrixWorld(true);
    const back = skeleton.bones[chest].matrixWorld.clone().multiply(skeleton.boneInverses[chest]).invert();
    const by = skeleton.bones.map((b, i) => back.clone().multiply(b.matrixWorld).multiply(skeleton.boneInverses[i]).elements), out = new Float64Array(12 * N);
    ids.forEach((id, i) => { for (let j = 0; j < 4; j++) { const w = skinWeight.getComponent(id, j), e = by[skinIndex.getComponent(id, j)]; if (w) for (let c = 0; c < 4; c++) for (const r of AXES) out[12 * i + 3 * c + r] += w * e[4 * c + r]; } });
    return out;
  };
  const turned = (B, i, r, x, k) => B[12 * i + r] * x[k] + B[12 * i + 3 + r] * x[k + 1] + B[12 * i + 6 + r] * x[k + 2];
  const apply = (B, x) => Float64Array.from({ length: 3 * N }, (_, k) => { const i = floor(k / 3), r = k % 3; return turned(B, i, r, x, 3 * i) + B[12 * i + 9 + r]; });
  const share = () => raisedShare(-new Vector3(0, 1, 0).applyQuaternion(shoulderGirdle(skeleton).read('l')).y);

  // The depth of flesh at rest. Where bones and muscles say little about the skin, as on the breast, over the blade and at the neck, it stays with the joints.
  const armOnly = [];
  for (let i = 0; i < count; i++) { let w = 0; for (let j = 0; j < 4; j++) if (/^(upperarm|lowerarm).*_l$/.test(names[skinIndex.getComponent(i, j)])) w += skinWeight.getComponent(i, j); if (w > .95) armOnly.push(i); }
  const body = anatomy(joint, points, armOnly), resting = union(body, REST), slope = [0, 0, 0];
  const raw = ids.map((_, i) => resting(own[3 * i], own[3 * i + 1], own[3 * i + 2], slope)), depth = raw.map(d => max(-.003, d));
  let act = ids.map((id, i) => {
    if (rim[i]) return 0;
    const d = from(id), [x, y, z] = d, down = (1 - smoothstep(new Vector3(...d).dot(axis), .12, .21));
    const blade = (1 - smoothstep(z, -.055, -.025)) * (1 - smoothstep(x, -.05, -.005)), neck = (1 - smoothstep(x, -.075, -.035)) * smoothstep(y, -.02, .02);
    return (1 - .75 * blade) * (1 - .8 * neck) * (1 - smoothstep(hypot(...d), .11, .19 + .05 * (1 - smoothstep(z, -.05, 0)))) * down
      * smoothstep(points[3 * id], .035, .085) * (1 - smoothstep(raw[i], .014, .026)) * (1 - smoothstep(y + .5 * max(0, -x - .06), .055, .085));
  });
  for (let pass = 0; pass < 8; pass++) act = act.map((v, i) => rim[i] ? 0 : .5 * v + .5 * mean(act, i, 1, 0));

  const facing = strangers(own, act);
  // Each arm goes up in small steps, so that no skin slips to the wrong side of a fold.
  const seen = POSES.map(pose => {
    let x = own.slice(), last = own, B;
    for (let q = 1; q <= STEPS; q++) {
      human.setPose(posed(pose, q / STEPS));
      const joints = apply(B = blend(), own);
      x = x.map((v, k) => joints[k] + (act[floor(k / 3)] > 0 ? v - last[k] : 0));
      last = joints;
      x = settle(x, { joints, flesh: union(body, moves(human), resting.lengths), depth, share: act, near, normals, facing, passes: q < STEPS ? 12 : 40 });
    }
    return { B, w: share(), count: pose[4], move: x.map((v, k) => v - last[k]) };
  });

  // The one change in the bind pose that comes closest to a move in every pose.
  const G = new Matrix3(), v = new Vector3();
  const closest = moved => {
    const out = new Float64Array(3 * N);
    for (let i = 0; i < N; i++) {
      const M = new Float64Array(9), R = [0, 0, 0];
      seen.forEach(({ B, w, count: much }, s) => { for (const c of AXES) for (const r of AXES) {
        const a = w * B[12 * i + 3 * c + r];
        R[c] += much * a * moved[s][3 * i + r];
        for (const e of AXES) M[3 * c + e] += much * a * w * B[12 * i + 3 * e + r];
      } });
      for (const c of AXES) M[4 * c] += SOFTEN;
      v.fromArray(R).applyMatrix3(G.set(...M).invert()).toArray(out, 3 * i);
    }
    return out;
  };
  let shape = closest(seen.map(({ move }) => move));
  for (let pass = 0; pass < 3; pass++) shape = even(shape, () => .5);
  // The skin bunched between neck and arm lies in no folds of its own.
  const crest = [[-.055, .040, .020], [-.010, .044, .010], [.030, .030, .004], [.058, .000, .014], [.072, -.030, .026]].map(p => new Vector3(...p)), crown = ids.map(id => {
    const d = new Vector3(...from(id));
    return 1 - smoothstep(min(...crest.slice(1).map((b, k) => { const u = b.clone().sub(crest[k]), t = MathUtils.clamp(d.clone().sub(crest[k]).dot(u) / u.lengthSq(), 0, 1); return d.distanceTo(crest[k].clone().addScaledVector(u, t)); })), .022, .06);
  });
  for (let pass = 0; pass < 2; pass++) shape = even(shape, i => .5 * crown[i]);
  // What still bends sharply on top of the raised shoulder, beside the neck, is drawn smooth where it is seen.
  const sharp = x => {
    const n = normals(x), out = new Float64Array(N);
    for (const f of faces) {
      const [a, b, c] = f.map(i => at(i).fromArray(x, 3 * i)), m = b.sub(a).cross(c.sub(a)).normalize();
      for (const i of f) out[i] = max(out[i], 1 - n[3 * i] * m.x - n[3 * i + 1] * m.y - n[3 * i + 2] * m.z);
    }
    return out;
  };
  // The outline behind the deltoid stays as it is.
  const over = lift => ids.map((id, i) => { const [x, y, z] = from(id); return rim[i] ? 0 : smoothstep(y + lift * smoothstep(z, .03, .06), -.03, 0) * (lift ? (1 - smoothstep(hypot(x, y, z), .09, .16)) * smoothstep(z, -.045, -.015) : 1 - smoothstep(hypot(x, y, z), .10, .17)); });
  const top = over(.03), room = over(0), hung = sharp(own), long = near.map((list, i) => list.map(([j]) => at(i).distanceTo(at(j))));
  // Skin that would be squeezed to nothing there pushes its neighbours away instead.
  const eased = y => {
    const by = new Float64Array(3 * N);
    room.forEach((much, i) => { if (much) near[i].forEach(([j], e) => {
      const d = AXES.map(c => y[3 * i + c] - y[3 * j + c]), now = hypot(...d) + 1e-9, push = .08 * much * max(0, .6 * long[i][e] / now - 1);
      for (const c of AXES) by[3 * i + c] += push * d[c];
    }); });
    return y.map((q, k) => q + by[k]);
  };
  for (let round = 0; round < CREASES; round++) {
    const moved = seen.map(({ B, w }) => {
      const x = apply(B, own.map((p, k) => p + w * shape[k])), bent = sharp(x);
      let loose = top.map((t, i) => t * smoothstep(bent[i] - .6 * hung[i], .03, .2)), y = x;
      for (let ring = 0; ring < 3; ring++) loose = loose.map((l, i) => near[i].reduce((most, [j]) => max(most, .8 * loose[j] * top[i]), l));
      // Every other step goes back by nearly as much, so that nothing shrinks.
      for (let pass = 0; pass < 120; pass++) y = eased(y.map((q, k) => { const i = floor(k / 3); return loose[i] ? q + (pass % 2 ? -.5 : .6) * loose[i] * (near[i].reduce((s, [j]) => s + y[3 * j + k % 3], 0) / near[i].length - q) : q; }));
      return y.map((q, k) => q - x[k]);
    });
    const more = closest(moved);
    shape = shape.map((s, k) => s + more[k]);
  }
  shape = shape.map((s, k) => s * (1 - smoothstep(hypot(...from(ids[floor(k / 3)])), .20, .25)));

  // Its normals in the bind pose. The renderer turns normals by the blend of joints itself.
  let turn = new Float64Array(3 * N);
  const sum = new Float64Array(N), rest = new Vector3();
  for (const { B, w, count: much } of seen) {
    const n = normals(apply(B, own.map((p, k) => p + w * shape[k])));
    for (let i = 0; i < N; i++) {
      const [a, b, c, d, e, f, g, h, l] = B.subarray(12 * i, 12 * i + 9);
      G.set(a, d, g, b, e, h, c, f, l);
      if (G.determinant() < .08) continue;
      v.fromArray(n, 3 * i).applyMatrix3(G.invert()).normalize();
      rest.fromBufferAttribute(normal, ids[i]);
      if (v.dot(rest) < .2) continue;
      v.sub(rest);
      for (const c1 of AXES) turn[3 * i + c1] += much * w * v.getComponent(c1);
      sum[i] += much * w * w;
    }
  }
  turn = even(turn.map((t, k) => t / (sum[floor(k / 3)] || 1)), () => .4);
  let felt = ids.map((_, i) => min(1, hypot(...shape.subarray(3 * i, 3 * i + 3)) / .0015));
  for (let pass = 0; pass < 3; pass++) felt = felt.map((f, i) => max(f, .5 * f + .5 * mean(felt, i, 1, 0)));
  const rows = [];
  for (let i = 0; i < count; i++) {
    const k = slot[first[i]];
    if (k < 0 || hypot(...shape.subarray(3 * k, 3 * k + 3)) <= 1e-4 && felt[k] <= .03) continue;
    rows.push([i, [...shape.subarray(3 * k, 3 * k + 3)].map(s => +s.toFixed(5)), [...turn.subarray(3 * k, 3 * k + 3)].map(t => +(felt[k] * t).toFixed(4))]);
  }
  human.dispose();
  return rows;
}

/** The bytes of a base with the shape of the left arm, and its mirror image, as targets of both body meshes. */
export function withRaisedArms(bytes, rows) {
  const length = bytes.readUInt32LE(12), json = JSON.parse(bytes.subarray(20, 20 + length)), bin = bytes.subarray(28 + length), added = [];
  const read = id => { const a = json.accessors[id], view = json.bufferViews[a.bufferView], start = bin.byteOffset + (view.byteOffset ?? 0) + (a.byteOffset ?? 0); return new Float32Array(bin.buffer.slice(start, start + 12 * a.count)); };
  let end = json.buffers[0].byteLength;
  const pad = n => { if (n % 4) { added.push(Buffer.alloc(4 - n % 4)); end += 4 - n % 4; } };
  const view = data => { const raw = Buffer.from(data.buffer, data.byteOffset, data.byteLength); json.bufferViews.push({ buffer: 0, byteOffset: end, byteLength: raw.length }); added.push(raw); end += raw.length; pad(raw.length); return json.bufferViews.length - 1; };
  pad(end);
  const bodies = json.meshes.filter(m => /^LOD[01]_body$/.test(m.name)), fine = read(bodies[0].primitives[0].attributes.POSITION);
  // Points in one place count once, or the coarse body would copy single points instead of blending four.
  const known = [...new Map(rows.map(row => [AXES.map(c => Math.round(fine[3 * row[0] + c] * 1e5)).join(), row])).values()].map(([i, move, turn]) => [fine[3 * i], fine[3 * i + 1], fine[3 * i + 2], ...move, ...turn]);
  for (const mesh of bodies) {
    const [primitive] = mesh.primitives, P = read(primitive.attributes.POSITION), { targetNames } = mesh.extras;
    if (targetNames.includes(RAISED.l)) throw new Error('This base has the targets of a raised arm already. Build it again first.');
    for (const [side, sign] of [['l', 1], ['r', -1]]) {
      const points = [], moved = { POSITION: [], NORMAL: [] };
      for (let i = 0; 3 * i < P.length; i++) {
        const x = sign * P[3 * i], near = known.map(k => [hypot(k[0] - x, k[1] - P[3 * i + 1], k[2] - P[3 * i + 2]), k]).filter(([d]) => d < .02).sort((a, b) => a[0] - b[0]);
        if (!near.length || mesh === bodies[0] && near[0][0] > 3e-4) continue;
        const pick = near.slice(0, near[0][0] < 3e-4 ? 1 : 4), total = pick.reduce((s, [d]) => s + (d + 1e-5) ** -2, 0), mix = c => pick.reduce((s, [d, k]) => s + k[c] * (d + 1e-5) ** -2, 0) / total;
        points.push(i);
        moved.POSITION.push(sign * mix(3), mix(4), mix(5));
        moved.NORMAL.push(sign * mix(6), mix(7), mix(8));
      }
      const indices = view(Uint16Array.from(points)), target = {};
      for (const [kind, list] of Object.entries(moved)) {
        const data = Float32Array.from(list), of = (pick, c) => pick(0, ...data.filter((_, k) => k % 3 === c));
        target[kind] = json.accessors.push({ componentType: 5126, count: P.length / 3, type: 'VEC3', min: AXES.map(c => of(min, c)), max: AXES.map(c => of(max, c)),
          sparse: { count: points.length, indices: { bufferView: indices, componentType: 5123 }, values: { bufferView: view(data) } } }) - 1;
      }
      primitive.targets.push(target);
      targetNames.push(RAISED[side]);
      mesh.weights?.push(0);
    }
  }
  const data = Buffer.concat([bin.subarray(0, json.buffers[0].byteLength), ...added]), binary = Buffer.alloc(8);
  binary.writeUInt32LE(data.length, 0);
  binary.write('BIN\0', 4);
  for (const { extras = {} } of json.scenes) for (const meta of Object.values(extras)) if (meta?.dataHash) {
    meta.dataHash = createHash('sha256').update(binary).update(data).digest('hex');
    meta.targets.pose = Object.values(RAISED);
  }
  json.buffers[0].byteLength = end;
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, ' ')]);
  const head = Buffer.alloc(20);
  head.write('glTF', 0);
  [2, 28 + text.length + data.length, text.length].forEach((v, k) => head.writeUInt32LE(v, 4 + 4 * k));
  head.write('JSON', 16);
  return Buffer.concat([head, text, binary, data]);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) for (const file of process.argv.slice(2)) {
  const bytes = readFileSync(file), rows = raisedShape(await loadHuman(file, { extensions: true }), basename(file).replace(/_base.*/, '')), out = withRaisedArms(bytes, rows);
  writeFileSync(file, out);
  console.log(basename(file), rows.length, 'points move, the farthest', (1e3 * max(...rows.map(([, move]) => hypot(...move)))).toFixed(0), 'mm, file grows by', out.length - bytes.length, 'bytes');
}
