// The buttocks as a hip bends: the crease below them goes, they flatten and grow
// wider, and the lower valley opens. On a level seat they rest on one plane with the thighs. Each side follows its own hip joint.
import { MathUtils, Matrix4 } from 'three';
import { hipBends } from '../shared/hip-bend.mjs';
import { addShape, pointsNow, skinMeshes } from '../shared/body-shape.mjs';
import { landmarksOf } from './landmarks.mjs';
import { RAMP, makeSitter } from './sitting.mjs';
import { X, Z, aside, behind, bell, chain } from './steps.mjs';

const { max } = Math, { clamp, smoothstep } = MathUtils;
export const SIDES = { l: 'seat_l', r: 'seat_r' };

/** For a figure with buttocks of its own, its targets for bent hips, as a hook for `installed`. Null for any other. */
export function* followHips(figure, { fullness, lift, width, fold, cleft }, age, own) {
  if (!fullness && !lift && !width && !fold && !cleft && age.seat <= .2) return null;
  const meshes = figure.lod.flat(), { all, finest } = skinMeshes(meshes), { skeleton } = figure;
  const identity = Object.fromEntries(Object.entries(finest.morphTargetDictionary).map(([name, k]) => [name, finest.morphTargetInfluences[k]]).filter(([, by]) => by));
  const joint = new Matrix4(), place = name => joint.copy(skeleton.boneInverses[skeleton.bones.findIndex(bone => bone.name === name)]).invert().elements.slice(12, 15);
  const marks = landmarksOf(finest, pointsNow(finest, identity), place, figure.meta.family), { apex, crotch } = marks;
  yield;
  const sunk = clamp(max(0, -lift) + .9 * age.seat, 0, 1), soft = clamp(.6 + .4 * fullness, .2, 1), crease = crotch - .008 - .020 * sunk;
  const move = chain([
    [Z, (u, v, w) => .011 * soft * bell(v, apex.v - .02, .11, .12) * bell(u, .08, .13, .12) * behind(w)],
    [Z, (u, v, w) => -(.008 * max(0, fold) + .003 * sunk) * bell(v, crease, .03) * smoothstep(u, .008, .03) * (1 - smoothstep(u, .07, .145)) * behind(w)],
    [X, (u, v) => .008 * soft * bell(v, apex.v - .03, .12, .12) * aside(u, v)],
    [X, (u, v, w) => .005 * bell(u, .03, .03, .06) * bell(v, crotch + .035, .05, .05) * behind(w)],
  ], marks);
  yield;
  // Both together, for each mesh: the change of the free shape first, then the press of the seat on that.
  const whole = new Map(), out = [0, 0, 0];
  let sitter;
  for (const mesh of [finest, ...all.filter(mesh => mesh !== finest)]) {
    const from = pointsNow(mesh, identity), by = new Float64Array(from.length);
    for (let i = 0; i < from.length; i += 3) {
      move(from[i], from[i + 1], from[i + 2], out);
      for (let k = 0; k < 3; k++) from[i + k] += by[i + k] = out[k];
    }
    sitter ??= makeSitter(figure, finest, from, marks.size);
    sitter.press(mesh.geometry.attributes, from).forEach((d, i) => { by[i] += d; });
    whole.set(mesh, by);
    yield;
  }
  for (const [name, way] of [[SIDES.l, 1], [SIDES.r, -1]]) {
    // Both together make a whole along the midline, and neither reaches the other thigh.
    yield* addShape(meshes, figure.meta, identity, name, mesh => (i, x, y, z, out) => {
      const share = smoothstep(way * x / marks.size, -.018, .018), by = whole.get(mesh);
      for (let k = 0; share && k < 3; k++) out[k] = share * by[3 * i + k];
    }, own, { rest: false });
  }
  let shaped = false;
  const bends = hipBends(skeleton), set = weights => {
    for (const mesh of all) for (const side in SIDES) mesh.morphTargetInfluences[mesh.morphTargetDictionary[SIDES[side]]] = weights[side];
  };
  return {
    // Contact with a seat is found on the figure as it stands.
    update() { set({ l: 0, r: 0 }); },
    /** Once the joints have their place, before anything is laid over the skin. True when the skin there is shaped, or was. */
    posed() {
      const { l, r } = bends(), weights = { l: smoothstep(l, ...RAMP), r: smoothstep(r, ...RAMP) }, before = shaped;
      set(weights);
      shaped = weights.l + weights.r > 0;
      return shaped || before;
    },
  };
}
