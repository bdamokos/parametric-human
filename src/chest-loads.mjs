// How the chest of an adult gives way to its own weight, in any posture, and to
// the jolts of a movement. Under a load of one g from each direction the same tissue
// has another shape, and the ways from one to the other add up to any load. Clothes
// follow the outline of the body below them. The ways are targets for the graphics card.
// They are made when a figure first leans or lies down, and one that only stands or
// sits upright has none.
import { Float32BufferAttribute, MathUtils, Quaternion, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { attachTargets, plain, turnedNormals } from './geometry.mjs';
import { finite } from './math.mjs';
import { asCut } from './shared/cloth.mjs';
import { finish } from './shared/pose-grid.mjs';

const { clamp, lerp, smoothstep } = MathUtils, { abs, atan2, hypot, max, min, tanh } = Math;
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

// Skin that already carries the tissue gives less and less to a jolt.
const stretch = v => v < 0 ? .7 * tanh(v / .7) : v < 1 ? v : 1 + .3 * tanh((v - 1) / .3);

// The shares of the targets that make up a load. Upright, the figure has the shape
// that its recipe gives it.
function sharesOf({ x, y, z }, on) {
  const past = v => max(0, v - CALM) / (1 - CALM), side = v => min(1.6, past(v));
  const out = { forward: side(z), back: side(-z), left: side(x), right: side(-x), lighter: stretch(y + 1), pressed: 0 };
  if (abs(out.lighter) < .02) out.lighter = 0;
  if (on === 'front') [out.pressed, out.forward] = [1, 0];
  return out;
}

// Cloth bridges the hollow between the breasts. On someone who lies on a side it sinks into it:
// across so many columns of the grid it still spans. Below the ribs it hangs as ever.
const SINKS = { left: 4, right: 4 };

// Cloth doesn't slide along with the skin. It moves out or in as the outline of the
// body does at its place, with the hollows filled: it spans the one between the breasts
// and hangs from where they stand out furthest. Cloth that lies in a hollow or is
// held in at the waist goes less far, and none goes further in than the skin.
function drape(stands, loaded, frame, { columns, rows, turn: most }) {
  const { low, high, axis, ribs } = frame, tall = (high - low) / (rows - 1);
  // The most (`way` 1) or the least (-1) within `by` steps, less a bow.
  const spread = (from, way, by, step, bow = 0) => {
    const out = new Float64Array(from.length), count = step === 1 ? columns : rows;
    for (let i = 0; i < from.length; i++) {
      const at = step === 1 ? i % columns : i / columns | 0, last = min(by, count - 1 - at);
      let v = way * from[i];
      for (let k = max(-by, -at); k <= last; k++) v = max(v, way * from[i + k * step] - bow * k * k);
      out[i] = way * v;
    }
    return out;
  };
  // Straight across from side to side, in a wide bow over the hollow below, and falling from what stands out furthest.
  const down = .11 / tall | 0, bow = tall * tall / .6;
  const fill = (grid, across = 12) => {
    const out = spread(spread(spread(spread(grid, 1, across, 1), -1, across, 1), 1, down, columns, bow), -1, down, columns, bow);
    for (let i = out.length - columns - 1; i >= 0; i--) out[i] = max(out[i], out[i + columns] - .2 * tall);
    return out;
  };
  const soften = (grid, times = 3) => {
    for (let k = 0; k < 2 * times; k++) {
      const step = k % 2 ? columns : 1;
      const from = grid, count = step === 1 ? columns : rows;
      grid = from.map((v, i) => {
        const at = step === 1 ? i % columns : i / columns | 0;
        return .5 * v + .25 * (from[at ? i - step : i] + from[at < count - 1 ? i + step : i]);
      });
    }
    return grid;
  };
  // All as smooth as each other, or the sharp fold below the chest would show in the cloth.
  const spans = fill(stands), was = soften(stands), room = soften(spans.map((v, i) => v - stands[i]));
  const skin = loaded.map(grid => soften(grid.map((v, i) => v - stands[i]))), wide = loaded.map((grid, k) => {
    const all = fill(grid), sinks = SINKS[names[k].slice(6)], close = sinks && fill(grid, sinks);
    return soften(all.map((v, i) => (close ? lerp(v, close[i], smoothstep(low + tall * (i / columns | 0), ribs - .1, ribs - .02)) : v) - spans[i]), 14);
  });
  // The change under each load at a point of the cloth, and the way out from the trunk there.
  return (x, y, z, out) => {
    const turn = atan2(x, z - axis), share = smoothstep(y, low - .05, low + .02), hangs = smoothstep(y, low - .15, low + .1) * (1 - smoothstep(y, high - .09, high - .02)), top = (1 - smoothstep(y, high - .01, high + .03)) * (1 - smoothstep(abs(turn), most - .25, most));
    if (!top || y < low - .15) return 0;
    const u = clamp((turn + most) / (2 * most) * (columns - 1), 0, columns - 1.001), v = clamp((y - low) / (high - low) * (rows - 1), 0, rows - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, at = j * columns + i;
    const of = grid => (1 - b) * ((1 - a) * grid[at] + a * grid[at + 1]) + b * ((1 - a) * grid[at + columns] + a * grid[at + columns + 1]);
    const far = hypot(x, z - axis), off = far - of(was), deep = of(room), t = 1 - smoothstep(deep, .004, .02) * (1 - clamp(off / (deep + .001), 0, 1));
    skin.forEach((grid, k) => {
      const by = hangs * of(wide[k]), goes = by > 0 ? t * by : by, gives = of(grid), least = share * (gives + .12 * abs(gives)) - .88 * max(0, off - .004);
      // The larger of the two, round where one takes over from the other. Layers that land keep a little of their distance.
      out[k] = top * .5 * (goes + least + hypot(goes - least, .004) - .004);
    });
    return far;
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
  const meshes = () => [...new Set(figure.lod.flat())].filter(mesh => mesh.isSkinnedMesh && (isSkin(mesh) || /^Garment_(top|outerwear)/.test(mesh.material.name)) && mesh.geometry.attributes.skinIndex);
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
    const now = Object.fromEntries(Object.entries(mesh.morphTargetDictionary ?? {}).map(([name, k]) => [name, mesh.morphTargetInfluences[k]])), tilts = turnedNormals(mesh, points, moves, now);
    return names.map((name, n) => ({ name, move: new Float32BufferAttribute(moves[n], 3), tilt: new Float32BufferAttribute(tilts[n], 3) }));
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
      const outline = move => finish(form.outline(mesh, move ? points.map((v, i) => v + move[i]) : points)), light = moves[names.indexOf('chest_lighter')];
      follow = drape(outline(), names.map((name, n) => outline(name === 'chest_lighter' ? light : light.map((v, i) => v + moves[n][i]))), form.frame, form.grid);
    }
    const lighter = names.indexOf('chest_lighter');
    if (follow) for (const mesh of all.filter(mesh => !isSkin(mesh))) {
      const points = restOf(mesh), moves = names.map(() => new Float32Array(points.length)), out = names.map(() => 0), arm = form.arms(mesh), { axis } = form.frame;
      let any = false;
      for (let i = 0; i < points.length; i += 3) {
        const x = points[i], z = points[i + 2] - axis, own = 1 - smoothstep(arm(i / 3), .05, .5), far = own && follow(x, points[i + 1], points[i + 2], out);
        if (!far) continue;
        moves.forEach((move, n) => {
          const by = own * (out[n] - (n === lighter ? 0 : out[lighter])) / far;
          move[i] = by * x;
          move[i + 2] = by * z;
          any ||= abs(by * far) > 5e-4;
        });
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
