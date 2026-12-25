// How the chest of an adult gives way to its own weight, in any posture, and to
// the jolts of a movement. Under a load of one g from each direction the same tissue
// has another shape, and the ways from one to the other add up to any load. Clothes
// go along with the skin below them. The ways are targets for the graphics card.
// They are made when a figure first leans or lies down, and one that only stands or
// sits upright has none.
import { Float32BufferAttribute, MathUtils, Quaternion, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { attachTargets, plain, turnedNormals } from './geometry.mjs';
import { finite } from './math.mjs';
import { asCut } from './shared/cloth.mjs';
import { finish } from './shared/pose-grid.mjs';

const { clamp } = MathUtils, { abs, exp, max, min, sqrt } = Math;
const names = ['forward', 'back', 'left', 'right', 'lighter', 'pressed'].map(name => 'chest_' + name);
const X = 0, Y = 1, Z = 2;
// The turn of the trunk in g below which nothing moves: a lean of six degrees.
const CALM = .1;
// A chest with less loose tissue than this, in cubic metres, stays as it is.
const LEAST = 7e-5;

/** Gravity less the acceleration of the body, in g and in the axes of the upright trunk. */
export function trunkLoad(skeleton, name, acceleration = [0, 0, 0]) {
  const at = skeleton.bones.findIndex(bone => bone.name === name), rest = new Quaternion();
  if (at < 0) throw new RangeError('Missing tissue joint ' + name);
  skeleton.boneInverses[at].clone().invert().decompose(new Vector3(), rest, new Vector3());
  const [x, y, z] = acceleration, now = skeleton.bones[at].getWorldQuaternion(new Quaternion());
  return new Vector3(-finite(x), -9.81 - finite(y), -finite(z)).applyQuaternion(rest.normalize().multiply(now.invert())).divideScalar(9.81);
}

// The shares of the targets that make up a load. Upright, the figure has the shape
// that its recipe gives it.
function sharesOf({ x, y, z }, on) {
  const past = v => max(0, v - CALM) / (1 - CALM), side = v => min(1.6, past(v));
  const out = { forward: side(z), back: side(-z), left: side(x), right: side(-x), lighter: clamp(y + 1, -2.2, 2.2), pressed: 0 };
  if (abs(out.lighter) < .02) out.lighter = 0;
  if (on === 'front') [out.pressed, out.forward] = [1, 0];
  return out;
}

// Cloth moves with the skin below it. The nearest skin counts most, and further away
// the mean of more of it, so that cloth across a hollow stays smooth.
function follower(points, moves, cell = .03) {
  const bins = new Map(), key = (i, j, k) => (i + 64) * 16384 + (j + 64) * 128 + k + 64, at = v => Math.floor(v / cell);
  for (let i = 0; i < points.length; i += 3) {
    const id = key(at(points[i]), at(points[i + 1]), at(points[i + 2]));
    if (!bins.has(id)) bins.set(id, []);
    bins.get(id).push(i);
  }
  return (x, y, z, out) => {
    const a = at(x), b = at(y), c = at(z), near = [];
    let least = Infinity;
    for (let ring = 1; ring < 5 && !near.length; ring++) for (let i = a - ring; i <= a + ring; i++) for (let j = b - ring; j <= b + ring; j++) for (let k = c - ring; k <= c + ring; k++) for (const p of bins.get(key(i, j, k)) ?? []) {
      const d = (points[p] - x) ** 2 + (points[p + 1] - y) ** 2 + (points[p + 2] - z) ** 2;
      if (d > (ring * cell) ** 2) continue;
      near.push(p, d);
      least = min(least, d);
    }
    if (!near.length) return false;
    const soft = 2 * (.008 + .3 * sqrt(least)) ** 2;
    let sum = 0;
    const total = moves.map(() => [0, 0, 0]);
    for (let n = 0; n < near.length; n += 2) {
      const w = exp((least - near[n + 1]) / soft), p = near[n];
      if (w < 1e-3) continue;
      sum += w;
      moves.forEach((move, m) => { for (let k = 0; k < 3; k++) total[m][k] += w * move[p + k]; });
    }
    total.forEach((v, m) => v.forEach((d, k) => { out[m][k] = d / sum; }));
    return true;
  };
}

/**
 * The loads on the chest of a figure. `shapes` makes the shape of its skin under each
 * of them, from the same description that shapes it upright, and `sourceOf` tells which
 * geometry of the base a mesh came with.
 */
export function createChestLoads(figure, { shapes, sourceOf, release }) {
  const { skeleton } = figure, made = new Map(), isSkin = mesh => mesh.material.name === contract.asset.materials.skin;
  let form, follow, state = null;
  const meshes = () => [...new Set(figure.lod.flat())].filter(mesh => mesh.isSkinnedMesh && (isSkin(mesh) || mesh.material.name?.startsWith('Garment_')) && mesh.geometry.attributes.skinIndex);
  // The most that one g moves the tissue, before anything is made.
  function prepare() {
    if (form !== undefined) return form;
    const read = finish(shapes());
    return form = read && read.gives > LEAST ? read : null;
  }
  // The points of a mesh as the figure stands upright.
  const restOf = mesh => {
    const out = Float32Array.from(isSkin(mesh) ? plain(mesh.geometry.userData.fullPosition ?? mesh.geometry.attributes.position) : asCut(mesh) ?? plain(mesh.geometry.attributes.position));
    for (const [name, k] of Object.entries(mesh.morphTargetDictionary ?? {})) if (mesh.morphTargetInfluences[k] && !names.includes(name)) plain(mesh.geometry.morphAttributes.position[k]).forEach((v, i) => { out[i] += mesh.morphTargetInfluences[k] * v; });
    return out;
  };
  const targets = (mesh, points, moves) => {
    const now = Object.fromEntries(Object.entries(mesh.morphTargetDictionary ?? {}).map(([name, k]) => [name, mesh.morphTargetInfluences[k]]));
    return names.map((name, n) => ({ name, move: new Float32BufferAttribute(moves[n], 3), tilt: new Float32BufferAttribute(turnedNormals(mesh, points, moves[n], now), 3) }));
  };
  // Without its weight the tissue rises, and every other load comes on top of that.
  function skinMoves(mesh) {
    const [stands, light] = [undefined, 'none'].map(load => finish(form.moves(mesh, load)));
    return names.map(name => {
      const kind = name.slice(6), [to, from] = kind === 'lighter' ? [light, stands] : [finish(form.moves(mesh, kind)), light];
      return to.map((v, i) => v - from[i]);
    });
  }
  function build() {
    const all = meshes().filter(mesh => !made.has(mesh));
    if (!all.length) return;
    for (const mesh of all.filter(isSkin)) {
      const points = restOf(mesh), moves = skinMoves(mesh);
      made.set(mesh, targets(mesh, points, moves));
      if (follow || !figure.lod[0].includes(mesh)) continue;
      // The part of the skin that cloth can follow, with a rim that stays in place and without the arms.
      const { low, high } = form.frame, arm = form.arms(mesh), some = [];
      for (let i = 0; i < points.length; i += 3) if (points[i + 1] > low - .08 && points[i + 1] < high + .05 && points[i + 2] > -.12 && arm(i / 3) < .5) some.push(i);
      const cut = array => Float32Array.from({ length: 3 * some.length }, (_, k) => array[some[k / 3 | 0] + k % 3]);
      follow = Object.assign(follower(cut(points), moves.map(cut)), { low, high });
    }
    if (follow) for (const mesh of all.filter(mesh => !isSkin(mesh))) {
      const points = restOf(mesh), moves = names.map(() => new Float32Array(points.length)), out = names.map(() => [0, 0, 0]), { low, high } = follow;
      let any = false;
      for (let i = 0; i < points.length; i += 3) {
        const x = points[i], y = points[i + 1], z = points[i + 2];
        if (y < low - .12 || y > high + .03 || z < -.06 || !follow(x, y, z, out)) continue;
        out.forEach((v, n) => { moves[n].set(v, i); });
        any ||= out.some(v => v.some(d => abs(d) > 1e-4));
      }
      made.set(mesh, any ? targets(mesh, points, moves) : null);
    }
  }
  function show(shares) {
    const some = Object.values(shares).some(Boolean);
    if (some) build();
    for (const [mesh, targets] of made) {
      if (!targets) continue;
      if (some) attachTargets(mesh, targets, sourceOf(mesh), release);
      for (const name of names) if (name in mesh.morphTargetDictionary) mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]] = shares[name.slice(6)];
    }
  }
  const none = Object.fromEntries(names.map(name => [name.slice(6), 0]));
  return {
    /** The shape of the recipe, as if the figure stood upright. */
    clear() {
      if (state) show(none);
      state = null;
    },
    /** What is loaded now, in g along the axes of the trunk, or null upright and at rest. */
    get load() { return state?.load ?? null; },
    settle({ on = null, motion = null } = {}) {
      if (on !== null && on !== 'front') throw new RangeError("Expected on as 'front' or null");
      if (figure.level?.name === 'crowd') return null;
      const { x, y, z } = motion?.load ?? trunkLoad(skeleton, 'spine_03'), load = [x, y, z].map(v => finite(v, 'chest load')), shares = sharesOf({ x: load[X], y: load[Y], z: load[Z] }, on);
      if (!Object.values(shares).some(Boolean) || prepare() === null) {
        this.clear();
        return null;
      }
      show(shares);
      state = { load, shares };
      return shares;
    },
    get names() { return names; },
  };
}
