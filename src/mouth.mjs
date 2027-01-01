// The jaw, tongue and lips of one figure. Weights and postures ask for a shape.
// This driver measures the lips, teeth and palate of the fitted face and closes
// the contacts the shape stands for, whatever else moves the face. It keeps no
// history: equal input gives equal output.
import { BufferAttribute, Matrix4, Quaternion, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { releaseShared, shareGeometry } from './geometry.mjs';
import { prepareCheekNormals } from './mouth/cheek-normals.mjs';
import { fitCheek } from './mouth/cheek.mjs';
import { prepareLips, SEAL, solveLips, writeLips } from './mouth/lips.mjs';
import { filmMouth } from './mouth/film.mjs';
import { evenRow, fitted } from './mouth/fitted.mjs';
import { heightMap, overWorn } from './mouth/maps.mjs';
import { lightMouth } from './mouth/light.mjs';
import { createThroat } from './mouth/throat.mjs';
import { createTongue } from './mouth/tongue.mjs';

const { asset, targets } = contract;
const JAW = 'jaw', SIDEWAYS = 6;
const ONE = new Vector3(1, 1, 1);
const LIFTS = ['expr_lower_lip_depress', 'expr_upper_lip_raise_l', 'expr_upper_lip_raise_r'];
const clamp = x => Math.min(1, Math.max(0, x));

// What the young do otherwise with the weights that adults speak with.
function young(weights) {
  const { expr_lip_pucker: pucker = 0, expr_lip_funnel: funnel = 0, expr_lip_tuck: tuck = 0, expr_lip_seal: seal = 0 } = weights, out = { ...weights };
  // An sh draws its funnel of lips apart. In a small mouth that leaves the two big front teeth alone
  // in a dark hole. An oo makes less of a funnel, and an s beside it needs the gap.
  const hiss = clamp((funnel - .18) / .12) * (1 - clamp(tuck)), less = 1 - .65 * hiss;
  for (const name of LIFTS) if (weights[name]) out[name] *= less;
  // Their lips are full for a small jaw, and would all but close an oo or an s beside it. So the light
  // closing that goes with rounding falls away, and the jaw opens a little more unless it is shut.
  if (seal) out.expr_lip_seal = seal * clamp((seal - .15) / .25);
  const jaw = weights.jaw_open ?? 0, round = clamp(2 * pucker) * clamp(jaw / .05) * clamp((.3 - jaw) / .14) * (1 - clamp(tuck)) * (1 - clamp(2 * seal - .3));
  // The funnel drops the jaw a little. In the narrow opening of their sh the gap between the rows of
  // teeth would show as a black band, so the jaw takes that back.
  if (round || hiss) out.jaw_open = jaw + .025 * round - .075 * funnel * hiss;
  return out;
}

export function* createMouth(figure) {
  const { bones, skeleton, meta, lod } = figure, info = meta.mouth;
  if (!info || !bones.jaw || !bones.head) return null;
  const identity = meta.targets.identity;
  const at = ({ position, offsets }) => {
    const p = new Vector3().fromArray(position);
    const { morphTargetDictionary: names, morphTargetInfluences: weights } = lod[0].find(m => m.material.name === asset.materials.skin);
    for (const [name, offset] of Object.entries(offsets)) p.addScaledVector(new Vector3().fromArray(offset), weights[names[name]] ?? 0);
    return p;
  };
  // Millimetres in the mouth (left, back, up) to bind space.
  const origin = at(info.origin), edge = at(info.edge), k = info.scale;
  const c = Math.cos(info.tilt), s = Math.sin(info.tilt);
  const frame = new Matrix4().makeBasis(new Vector3(k, 0, 0), new Vector3(0, s * k, -c * k), new Vector3(0, c * k, s * k)).setPosition(origin);
  const toMouth = frame.clone().invert();

  // Rest matrices in bind space and their use to pose a chain.
  const rest = name => skeleton.boneInverses[skeleton.bones.indexOf(bones[name])].clone().invert();
  const chain = Object.keys(contract.skeleton.articulators), rests = Object.fromEntries(['head', ...chain].map(name => [name, rest(name)]));
  const posed = Object.fromEntries(['head', ...chain].map(name => [name, new Matrix4()]));
  const local = new Matrix4(), parentInverse = new Matrix4();
  function place(name) {
    const { parent } = contract.skeleton.articulators[name], bone = bones[name];
    parentInverse.multiplyMatrices(posed[parent], rests[parent]).invert();
    local.multiplyMatrices(posed[name], rests[name]).premultiply(parentInverse).decompose(bone.position, bone.quaternion, bone.scale);
  }

  // Teeth and gums of both jaws as height maps. The upper row is fixed to the
  // head, the lower one is measured at rest and moves with the jaw.
  const hard = lod[0].filter(m => ['Human_teeth', 'Human_gums', 'Human_throat'].includes(m.material.name));
  if (!hard.length) hard.push(...lod[1].filter(m => m.material.name === asset.materials.mouth));
  const headIndex = skeleton.bones.indexOf(bones.head);
  const tongueJoints = skeleton.bones.flatMap((bone, i) => bone.name.startsWith('tongue_') ? [i] : []);
  yield;
  const measure = of => heightMap(hard.map(mesh => ({ mesh, positions: of(mesh) })), toMouth, headIndex, tongueJoints, { spaced: figure.form.teethSpaced });
  const maps = measure(mesh => fitted(mesh, identity));
  const even = hard.some(mesh => evenRow.has(mesh)) ? measure(mesh => evenRow.get(mesh) ?? fitted(mesh, identity)) : maps;
  // Lips also lie over what is worn on the teeth (`userData.underLips`). The tongue doesn't meet it.
  const worn = lod[0].filter(mesh => mesh.userData.underLips);
  const covered = worn.length ? overWorn(maps, worn.map(mesh => ({ mesh, positions: fitted(mesh, identity) })), toMouth, headIndex) : maps;

  yield;
  const cleanup = [], levels = [], throats = [], cheekNormals = [];
  const joints = { neck: new Vector3().setFromMatrixPosition(rest('neck_01')), head: new Vector3().setFromMatrixPosition(rests.head) };
  const eyeL = bones.eye_l && new Vector3().setFromMatrixPosition(rest('eye_l'));
  const eyeR = bones.eye_r && new Vector3().setFromMatrixPosition(rest('eye_r'));
  for (const [level, meshes] of lod.entries()) for (const mesh of meshes) {
    if (mesh.material.name !== asset.materials.skin || !mesh.geometry.attributes.uv1) continue;
    const source = mesh.geometry, geometry = mesh.geometry = shareGeometry(source), positions = fitted(mesh, identity);
    geometry.setAttribute('position', new BufferAttribute(source.attributes.position.array.slice(), 3));
    if (source.attributes.normal) geometry.setAttribute('normal', new BufferAttribute(source.attributes.normal.array.slice(), 3));
    cleanup.push(() => {
      mesh.geometry = source;
      releaseShared(geometry, source);
    });
    yield;
    const lips = yield* prepareLips(mesh, positions, targets.expression, toMouth, level, covered, info.rounded);
    levels.push(lips);
    throats.push(createThroat(mesh, positions, joints, meta.family, k));
    const cheek = figure.form.laughFolds ? yield* fitCheek(lips, frame, eyeL, eyeR) : null;
    lips.cheek = cheek?.patch;
    const smoother = prepareCheekNormals(mesh, positions, targets.expression, eyeL, eyeR, origin, cheek?.shade);
    if (smoother) cheekNormals.push(smoother);
  }
  yield;
  filmMouth(lod[0]);
  const light = lightMouth(figure, toMouth, levels, figure.form.skin.flatLips);
  yield;
  const tongue = createTongue({
    figure, rests, posed, toMouth, frame, maps: even, fitted: mesh => fitted(mesh, identity),
    info: { tip: at(info.tongue.tip), above: info.tongue.above },
  });
  cleanup.push(tongue.dispose);
  const turn = new Quaternion(), pivot = new Matrix4(), X = new Vector3(1, 0, 0);

  function jaw(weights, side) {
    let angle = 0, up = 0, forward = 0;
    for (const [name, [a, dy, dz]] of Object.entries(info.jaw)) {
      const w = weights[name] ?? 0;
      angle += w * a;
      up += w * dy;
      forward += w * dz;
    }
    // The incisors keep to the straight path of the skin around them.
    posed[JAW].compose(edge.clone().add(new Vector3(side * k, up, forward)), turn.setFromAxisAngle(X, angle), ONE)
      .multiply(pivot.makeTranslation(-edge.x, -edge.y, -edge.z));
    place(JAW);
    return angle;
  }

  // Shapes the mouth for one frame of weights. Returns the weights to draw with.
  // `side` moves the lower jaw sideways in mm, `swallow` lifts the larynx.
  // With `again` a mouth that is asked for the shape it has keeps it.
  let asked, given;
  function pose(weights, posture = {}, { side = 0, swallow = 0 } = {}, again = false) {
    const ask = JSON.stringify([weights, posture, side, swallow]);
    if (again && ask === asked) return { ...given };
    if (!(Math.abs(side) <= SIDEWAYS)) throw new RangeError('Expected mouth.side from -' + SIDEWAYS + ' to ' + SIDEWAYS);
    if (!(swallow >= 0 && swallow <= 1)) throw new RangeError('Expected mouth.swallow from 0 to 1');
    asked = ask;
    if (figure.form.teethSpaced) weights = young(weights);
    const angle = jaw(weights, side), hinge = new Matrix4().multiplyMatrices(toMouth, posed[JAW]).multiply(frame);
    let result;
    for (const level of levels) {
      const own = solveLips(level, weights, hinge, covered, side);
      writeLips(level, frame);
      result ??= own;
    }
    for (const smoother of cheekNormals) smoother.update(weights);
    Object.assign(state, { jaw: angle, seal: result.seal, bite: result.bite, opening: Math.max(...result.open) }, tongue.solve(posture, hinge));
    light(result);
    for (const throat of throats) throat(swallow);
    for (const name of chain.slice(1)) place(name);
    bones[JAW].updateMatrixWorld(true);
    given = SEAL in weights ? { ...weights, [SEAL]: result.seal } : { ...weights };
    return { ...given };
  }
  const state = {};
  return { pose, state, frame, toMouth, maps, levels, tongue, dispose: () => cleanup.reverse().forEach(f => f()) };
}
