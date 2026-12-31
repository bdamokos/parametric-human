// Bake motion into plain keys: joint rotations and positions, expression
// weights, the way worn things ride on their joint, and optionally how the
// clothes settle.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { motionStates } from '../shared/cloth.mjs';
import { wornAs } from '../shared/worn.mjs';
import { gazePitch, lidWeights, placed, readExpressions, readPose, rigSources, worldPose } from './rig.mjs';

/**
 * Sample `motion` on a figure and add what it does to `rig`, which rigFigure
 * made from that figure. A motion is { name, duration, pose(seconds), begin,
 * loop, extras }; `begin` puts the figure where the first `pose` expects it.
 *
 * `fps` defaults to 30. Clothes that settle, such as a jacket under a raised
 * arm, and the skin of deeply bent knees take the exact shape of the figure at up
 * to `cloth` moments, blended in between. The moments go where they help most,
 * until everything is within a millimetre. A figure that stands up in a jacket and
 * trousers, whose folds come and go all the way, needs some fifty for that. These
 * shapes are morph targets of the rig, so bake every clip before writing the file.
 * Shoes bend with the toes and have a few shapes of their own. 0 leaves clothes,
 * shoes and knees to the joints.
 */
export function bakeClip(human, rig, motion, { fps = 30, cloth = 24 } = {}) {
  const { name, duration, loop = false } = motion, { joints } = rig, origin = rigSources(rig);
  if (!origin) throw new TypeError('Expected a rig made by rigFigure in this session');
  if (origin.human !== human) throw new Error('This rig belongs to another figure');
  if (human.disposed) throw new Error('This figure was disposed');
  if (!(duration > 0) || !(fps > 0)) throw new RangeError('Expected a positive duration and frame rate for ' + name);
  if (rig.clips?.includes(name)) throw new RangeError('The rig already has a clip named ' + name);
  const count = Math.max(1, Math.round(duration * fps)) + 1, times = Float32Array.from({ length: count }, (_, i) => i * duration / (count - 1));
  const rotations = new Float32Array(count * joints.length * 4), translations = new Float32Array(count * joints.length * 3), weights = {};
  const loose = rig.parts.map((part, i) => ({ part, mesh: origin.meshes[i] })).filter(({ part }) => part.joint !== undefined), offsets = loose.map(() => []);
  const rest = worldPose(joints, rig.pose), seats = loose.map(({ part, mesh }) => rest[part.joint].clone().invert().multiply(origin.places.get(mesh)));
  const settled = [], legs = rig.parts.map((part, i) => skinToFollow(rig, part, origin.meshes[i]));

  motion.begin?.();
  for (const [f, t] of times.entries()) {
    motion.pose(t);
    const pose = readPose(human, joints), last = f ? (f - 1) * joints.length * 4 : -1;
    for (const [j, { rotation, translation }] of pose.entries()) {
      // Neighbouring keys stay on the same side, or blending takes the long way.
      const at = f * joints.length + j, flip = last >= 0 && rotation.reduce((sum, v, k) => sum + v * rotations[last + 4 * j + k], 0) < 0 ? -1 : 1;
      rotations.set(rotation.map(v => flip * v), 4 * at);
      translations.set(translation, 3 * at);
    }
    const face = readExpressions(human);
    Object.assign(face, lidWeights(origin.lids, face, origin.lids.length && gazePitch(joints, pose)));
    for (const target of [...rig.morphs, ...origin.lids.map(({ name }) => name)]) (weights[target] ??= new Float32Array(count))[f] = face[target] ?? 0;
    const world = worldPose(joints, pose);
    for (const [i, { part, mesh }] of loose.entries()) {
      offsets[i].push(world[part.joint].clone().invert().multiply(mesh.matrixWorld).multiply(seats[i].clone().invert()));
    }
    if (cloth) {
      motionStates.get(human)?.tread();
      settled.push(settle(rig, origin, legs));
    }
  }

  const clip = { name, duration, fps, loop, extras: motion.extras, times, rotations, translations, weights, movers: [] };
  for (const [i, { part }] of loose.entries()) {
    const values = offsets[i].map(m => {
      const p = new Vector3(), q = new Quaternion();
      m.decompose(p, q, new Vector3());
      return { p, q };
    });
    if (values.every(({ p, q }) => p.length() < 1e-4 && Math.abs(q.w) > 1 - 1e-7)) continue;
    clip.movers.push({ part: part.name, rotations: Float32Array.from(values.flatMap(({ q }) => q.toArray())), translations: Float32Array.from(values.flatMap(({ p }) => p.toArray())) });
  }
  for (const { side, part, shapes } of treads(rig, origin, settled)) shapes.forEach(({ position, curve }, i) => {
    const target = `shoe_${name}_${side}${i + 1}`;
    weights[target] = curve;
    part.morphs.push({ name: target, position, normal: null, corrective: true });
    rig.weights[target] = 0;
  });
  const keys = cloth ? keyShapes(settled, { most: cloth, loop }) : [], span = count - 1;
  let shapes = 0;
  keys.forEach((at, i) => {
    if (!settled[at].size) return;
    const target = 'cloth_' + name + '_' + ++shapes, curve = weights[target] = new Float32Array(count);
    const before = i ? keys[i - 1] : loop ? keys.at(-1) - span : at, after = keys[i + 1] ?? (loop ? keys[0] + span : at);
    for (let f = 0; f < count; f++) for (const x of loop ? [f - span, f, f + span] : [f]) {
      if (x === at) curve[f] = 1;
      else if (x > at && x < after) curve[f] = Math.max(curve[f], (after - x) / (after - at));
      else if (x < at && x > before) curve[f] = Math.max(curve[f], (x - before) / (at - before));
    }
    for (const [part, delta] of settled[at]) {
      const light = settled[at].normals.get(part) ?? null;
      part.morphs.push({ name: target, position: Float32Array.from(delta, v => v * step), normal: light && Float32Array.from(light, v => v * fine), corrective: true });
    }
    rig.weights[target] = 0;
  });
  for (const [target, values] of Object.entries(weights)) if (values.every(v => v === values[0]) && values[0] === (rig.weights[target] ?? 0)) delete weights[target];
  (rig.clips ??= []).push(name);
  return clip;
}

// Clothes settle by moving their vertices in the bind pose. The difference to
// the rig is what the joints alone leave out, in steps small enough to forget.
const step = 2e-5;
// Which points of a skin count, null for clothes. A skin with a face changes for its
// expressions too, so there only what lies near a knee does.
function skinToFollow({ joints, scale }, part, mesh) {
  if (mesh.material.name !== 'Human_skin') return null;
  const all = part.morphs.every(m => m.corrective), p = new Vector3();
  const knees = joints.filter(({ name }) => /^calf_[lr]$/.test(name)).map(({ bind }) => new Vector3().setFromMatrixPosition(new Matrix4().fromArray(bind)));
  return Uint8Array.from({ length: part.position.length / 3 }, (_, i) => +(all || knees.some(knee => p.fromArray(part.position, 3 * i).distanceTo(knee) < .3 * scale)));
}
// The light of folded skin goes along in `normals`. That of clothes stays as it was cut.
const fine = 6.2e-5;
function settle(rig, { meshes, toBind }, skins) {
  const out = new Map();
  out.normals = new Map();
  for (const [i, part] of rig.parts.entries()) {
    const skin = skins[i];
    if (!skin && part.morphs.some(m => !m.corrective)) continue;
    const change = (key, from) => {
      const now = placed(meshes[i], key, toBind[i]);
      return now.length === from.length ? now.map((v, k) => !skin || skin[Math.floor(k / 3)] ? v - from[k] : 0) : null;
    };
    const moved = change('position', part.position);
    if (!moved?.some(v => Math.abs(v) > 5e-4)) continue;
    out.set(part, Int16Array.from(moved, v => Math.round(Math.max(-.65, Math.min(.65, v)) / step)));
    if (skin) out.normals.set(part, Int16Array.from(change('normal', part.normal), v => Math.round(Math.max(-2, Math.min(2, v)) / fine)));
  }
  return out;
}

// A shoe bends with the toes of its foot and nothing else. A few shapes of each, from slightly bent to as far as it goes,
// do for any number of frames, and leave the moments of the clip to the clothes. How far a shoe has moved says where it is
// between two of them.
function* treads(rig, { meshes }, settled) {
  for (const [i, part] of rig.parts.entries()) if (wornAs(meshes[i]).slot === 'feet') {
    const frames = settled.map(shape => shape.get(part));
    for (const shape of settled) shape.delete(part);
    for (const [side, sign] of [['l', 1], ['r', -1]]) {
      const own = Array.from(part.position.keys()).filter(k => part.position[k - k % 3] * sign > 0);
      const far = frames.map(now => (now ? own.reduce((most, k) => Math.max(most, Math.abs(now[k])), 0) : 0)), nodes = [0, Math.max(...far)];
      const at = d => (d ? frames[far.indexOf(d)] : null);
      const miss = f => {
        const b = nodes.findIndex(d => d >= far[f]), a = Math.max(0, b - 1), u = b ? (far[f] - nodes[a]) / (nodes[b] - nodes[a]) : 0, [p, q] = [at(nodes[a]), at(nodes[b])];
        return own.reduce((most, k) => Math.max(most, Math.abs((frames[f]?.[k] ?? 0) - (1 - u) * (p?.[k] ?? 0) - u * (q?.[k] ?? 0))), 0) * step;
      };
      if (!nodes[1]) continue;
      while (nodes.length < 6) {
        const misses = frames.map((_, f) => miss(f)), worst = Math.max(...misses), next = far[misses.indexOf(worst)];
        if (worst < 1e-3 || nodes.includes(next)) break;
        nodes.push(next);
        nodes.sort((a, b) => a - b);
      }
      yield { side, part, shapes: nodes.slice(1).map((d, n) => {
        const position = new Float32Array(part.position.length), [below, above] = [nodes[n], nodes[n + 2]];
        for (const k of own) position[k] = at(d)[k] * step;
        return { position, curve: Float32Array.from(far, x => (x > d ? above ? Math.max(0, (above - x) / (above - d)) : 1 : Math.max(0, (x - below) / (d - below)))) };
      }) };
    }
  }
}

// Frames whose shapes, blended in between, come closest to all the others.
function keyShapes(settled, { most, loop }) {
  const span = settled.length - 1, keys = loop ? [0] : [0, span], error = new Map();
  const miss = (f, a, b) => {
    const id = f + ' ' + a + ' ' + b, u = b === a ? 0 : (f - a) / (b - a), [now, from, to] = [f, a % span, b === span ? span : b % span].map(k => settled[k]);
    if (!error.has(id)) {
      let far = 0;
      for (const part of new Set([...now.keys(), ...from.keys(), ...to.keys()])) {
        const [x, p, q] = [now, from, to].map(shape => shape.get(part));
        for (let k = 0; k < part.position.length; k++) far = Math.max(far, Math.abs((x ? x[k] : 0) - (1 - u) * (p ? p[k] : 0) - u * (q ? q[k] : 0)));
      }
      error.set(id, far * step);
    }
    return error.get(id);
  };
  while (keys.filter(k => settled[k].size).length < most) {
    let worst = 1e-3, where = -1;
    for (const [i, a] of keys.entries()) {
      const b = keys[i + 1] ?? (loop ? span : a);
      for (let f = a + 1; f < b; f++) {
        const far = miss(f, a, b);
        if (far > worst) [worst, where] = [far, f];
      }
    }
    if (where < 0) break;
    keys.push(where);
    keys.sort((a, b) => a - b);
  }
  return keys;
}

// Clips go into a file with the rig they were baked on.
export function checkClips(rig, clips) {
  for (const { name, times, rotations } of clips) {
    if (rotations?.length !== 4 * times?.length * rig.joints.length) throw new RangeError('The clip ' + name + ' was baked on another rig');
  }
}

// From the difference: near zero the arccosine of a product of 32-bit numbers is off by more than a tolerance.
const angle = (a, i, q) => {
  let less = 0, more = 0;
  for (let k = 0; k < 4; k++) {
    less += (a[i + k] - q[k]) ** 2;
    more += (a[i + k] + q[k]) ** 2;
  }
  return 4 * Math.asin(Math.min(1, Math.sqrt(Math.min(less, more)) / 2));
};

// Leave out keys that a straight blend between their neighbours reproduces.
export function thinKeys(times, values, size, tolerance) {
  const count = times.length, kept = [0], turning = size === 4, between = new Float32Array(size);
  const fits = (a, b) => {
    for (let f = a + 1; f < b; f++) {
      const u = (times[f] - times[a]) / (times[b] - times[a]);
      let length = 0;
      for (let k = 0; k < size; k++) length += (between[k] = values[a * size + k] + u * (values[b * size + k] - values[a * size + k])) ** 2;
      if (turning) {
        const l = Math.sqrt(length);
        for (let k = 0; k < 4; k++) between[k] /= l;
        if (angle(values, 4 * f, between) > tolerance) return false;
      } else for (let k = 0; k < size; k++) if (Math.abs(values[f * size + k] - between[k]) > tolerance) return false;
    }
    return true;
  };
  let from = 0;
  while (from < count - 1) {
    let step = 1;
    while (from + 2 * step < count && fits(from, from + 2 * step)) step *= 2;
    let reach = step;
    for (let s = step >> 1; s; s >>= 1) if (from + reach + s < count && fits(from, from + reach + s)) reach += s;
    kept.push(from += reach);
  }
  const still = kept.length === 2 && values.subarray(0, size).every((v, k) => Math.abs(v - values[kept[1] * size + k]) < (turning ? 1e-6 : tolerance / 10));
  const list = still ? [0] : kept;
  return { times: list.map(f => times[f]), values: list.flatMap(f => [...values.subarray(f * size, (f + 1) * size)]) };
}

/**
 * The keys that matter, per joint, worn part and expression. A joint that never
 * leaves its place in `rig.pose` has no track. Tolerances are in radians,
 * metres and shares. Clips that go into one file get the same tracks, so none
 * leaves a joint where another clip put it.
 */
export function fileTracks(rig, clips, tolerances) {
  const all = clips.map(clip => clipTracks(rig, clip, tolerances)), id = ({ joint, part, path }) => (part ?? joint) + ' ' + path, tracks = new Map(), faces = new Set();
  for (const { tracks: own, weights } of all) {
    for (const track of own) tracks.set(id(track), track);
    for (const { name } of weights) faces.add(name);
  }
  return all.map(({ tracks: own, weights }) => {
    const has = new Set(own.map(id)), named = new Set(weights.map(({ name }) => name));
    return {
      tracks: [...own, ...[...tracks].filter(([key]) => !has.has(key)).map(([, { joint, part, path }]) => ({
        joint, part, path, times: [0], values: part ? path === 'rotation' ? [0, 0, 0, 1] : [0, 0, 0] : [...rig.pose[joint][path]],
      }))],
      weights: [...weights, ...[...faces].filter(name => !named.has(name)).map(name => ({ name, times: [0], values: [rig.weights[name] ?? 0] }))],
    };
  });
}

export function clipTracks(rig, clip, { turn = 3e-4, move = 1e-4, weight = 2e-3 } = {}) {
  const { times, rotations, translations } = clip, n = rig.joints.length, tracks = [], weights = [];
  const gather = (values, size, j) => {
    const out = new Float32Array(times.length * size);
    for (let f = 0; f < times.length; f++) out.set(values.subarray((f * n + j) * size, (f * n + j + 1) * size), f * size);
    return out;
  };
  for (let j = 0; j < n; j++) {
    const turned = gather(rotations, 4, j), moved = gather(translations, 3, j), { rotation, translation } = rig.pose[j];
    if (times.some((_, f) => angle(turned, 4 * f, rotation) > turn / 4)) tracks.push({ joint: j, path: 'rotation', ...thinKeys(times, turned, 4, turn) });
    if (moved.some((v, i) => Math.abs(v - translation[i % 3]) > move / 4)) tracks.push({ joint: j, path: 'translation', ...thinKeys(times, moved, 3, move) });
  }
  for (const { part, rotations: turned, translations: moved } of clip.movers) {
    tracks.push({ part, path: 'rotation', ...thinKeys(times, turned, 4, turn) }, { part, path: 'translation', ...thinKeys(times, moved, 3, move) });
  }
  for (const [name, values] of Object.entries(clip.weights)) weights.push({ name, ...thinKeys(times, values, 1, weight) });
  return { tracks, weights };
}
