// Reach, eye level and seated height of a child figure, and a hand that goes
// to a button. World metres, +Y up.
import { Vector3 } from 'three';
import { createHelperDriver } from '../shared/helpers.mjs';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { anglesOf, handModel } from '../shared/hand-model.mjs';
import { solveHandChain } from '../solvers/hand-ik.mjs';
import { solveWholeBodyReach } from '../solvers/whole-body-ik.mjs';

const at = bone => new Vector3().setFromMatrixPosition(bone.matrixWorld);
const letter = { left: 'l', right: 'r' };
const pointing = { ...HANDSHAPES.fist.angles, index: { mcp: 12, pip: 10, dip: 5, spread: 0 } };
const kits = new WeakMap();

function visit(meshes, visitor) {
  const p = new Vector3();
  for (const mesh of meshes) {
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) visitor(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld), i, mesh);
  }
}

// Fingertips in the frame of their last joint, read from the skin once.
function kit(figure) {
  if (kits.has(figure)) return kits.get(figure);
  const { skeleton } = figure, skin = figure.lod[0].filter(mesh => mesh.material.name === 'Human_skin');
  const tips = {};
  for (const side of ['left', 'right']) {
    const bone = skeleton.getBoneByName('index_03_' + letter[side]), k = skeleton.bones.indexOf(bone);
    const inverse = skeleton.boneInverses[k], p = new Vector3();
    let far = 0;
    for (const mesh of skin) {
      const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        let weight = 0;
        for (let j = 0; j < 4; j++) if (skinIndex.getComponent(i, j) === k) weight += skinWeight.getComponent(i, j);
        if (weight < .6) continue;
        p.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix).applyMatrix4(inverse);
        if (p.length() > far) far = p.length(), tips[side] = p.clone();
      }
    }
    if (!far) throw new Error('This base has no fingertip on the ' + side);
  }
  const made = { skin, tips, helpers: createHelperDriver(figure) };
  kits.set(figure, made);
  return made;
}

// Put the index finger of one hand on a point, such as a door bell or a lift
// button. `normal` points out of the wall. The feet stay where the pose puts
// them. With `lean: false` only the arm moves. A target out of reach leaves
// the finger as close as it gets: `gap` is what is missing, in metres.
export function pressButton(figure, { target, normal, side, lean = true, pose = {} }) {
  if (!target?.isVector3) throw new TypeError('Expected target as a Vector3');
  const { tips, helpers } = kit(figure), { skeleton, root } = figure;
  figure.setPose({ surfaceY: 0, gaze: target, ...pose });
  const local = root.worldToLocal(target.clone());
  side ??= local.x > 0 ? 'left' : 'right';
  const s = letter[side], bone = name => skeleton.getBoneByName(name + '_' + s);
  const shoulder = at(bone('upperarm')), out = normal ? normal.clone().normalize() : shoulder.clone().sub(target).setY(0).normalize();
  const line = target.clone().sub(shoulder).normalize();
  const fingerDir = line.clone().multiplyScalar(.55).addScaledVector(out, -.45).normalize();
  const palmNormal = new Vector3(0, -1, 0).addScaledVector(fingerDir, fingerDir.y);
  if (palmNormal.lengthSq() < .04) palmNormal.copy(out).negate();
  const model = handModel(skeleton, side), shape = anglesOf(model, pointing), wanted = target.clone(), tip = new Vector3();
  let gap = Infinity;
  for (let pass = 0; pass < 6 && gap > .0005; pass++) {
    const goal = { position: wanted.clone().sub(offset()), palmNormal, fingerDir };
    if (lean) solveWholeBodyReach(skeleton, { [side]: goal }); else solveHandChain(skeleton, side, goal, { spine: false });
    model.apply(shape);
    helpers();
    root.updateMatrixWorld(true);
    tip.copy(tips[side]).applyMatrix4(bone('index_03').matrixWorld);
    gap = tip.distanceTo(target);
  }
  return { side, reached: gap < .005, gap, fingertip: tip.clone() };

  // From the wrist to the fingertip once the hand points along fingerDir.
  function offset() {
    if (gap === Infinity) return fingerDir.clone().multiplyScalar(model.bind.middle_01.p.length() * 1.75 * root.scale.x);
    return tip.clone().sub(at(bone('hand')));
  }
}

// Where a rod lies along a hand that is closed round it: 8 mm nearer the wrist
// than the knuckle of the middle finger, as planWrap lays it.
function grip(skeleton, s, size) {
  const wrist = at(skeleton.getBoneByName('hand_' + s)), knuckle = at(skeleton.getBoneByName('middle_01_' + s));
  return knuckle.addScaledVector(wrist.sub(knuckle).normalize(), .008 * size);
}

// Stand, sit and reach as in the survey, and compare. The survey's grips are
// read at the far side of a handle 25 mm across, frontal reach from a wall
// that the shoulders touch and lateral reach from a wall beside the other
// shoulder.
export function measureChild(figure) {
  const { skin, helpers } = kit(figure), { skeleton, root, meta } = figure;
  const top = () => {
    let y = -Infinity;
    visit(skin, p => { y = Math.max(y, p.y); });
    return y;
  };
  const eyes = () => at(figure.bones.eye_l).lerp(at(figure.bones.eye_r), .5).y;
  const measured = {}, rod = .0125;

  figure.setPose({ surfaceY: 0 });
  measured.stature = top();
  measured.eyeHeight = eyes();
  const size = root.scale.x, reach = {
    verticalGripReach: [[-.10, 3, .05], [0, 0, 1], [0, 1, 0], p => p.y],
    frontalGripReach: [[-.10, null, 3], [0, -1, 0], [0, 0, 1], (p, slid) => p.z - slid - meta.back * size],
    lateralGripReach: [[-3, null, .02], [0, -1, 0], [-1, 0, 0], p => .5 * meta.survey.shoulderBreadth * size - p.x],
  };
  for (const [name, [to, palm, fingers, read]] of Object.entries(reach)) {
    figure.setPose({ surfaceY: 0 });
    const shoulder = at(figure.bones.upperarm_r), target = new Vector3(to[0], to[1] ?? shoulder.y, to[2]);
    const { shoulder: moved } = solveHandChain(skeleton, 'right', { position: target, palmNormal: new Vector3(...palm), fingerDir: new Vector3(...fingers),
      grasp: { type: 'cylinder', radius: rod } }, { spine: false });
    helpers();
    root.updateMatrixWorld(true);
    measured[name] = read(grip(skeleton, 'r', size), moved.z - shoulder.z) + rod;
  }
  figure.setPose({ seat: true, surfaceY: 0, joints: { hip_l: { raise: 90 }, hip_r: { raise: 90 }, knee_l: { flex: 90 }, knee_r: { flex: 90 } } });
  measured.sittingHeight = top();
  measured.eyeHeightSitting = eyes();
  figure.setPose({ surfaceY: 0 });

  const scale = measured.stature / meta.survey.stature, survey = {}, residual = {};
  for (const name of Object.keys(measured)) {
    const mean = name === 'eyeHeight' ? meta.survey.stature - meta.survey.sittingHeight + meta.survey.eyeHeightSitting : meta.survey[name];
    survey[name] = mean * scale;
    residual[name] = measured[name] - survey[name];
  }
  return { measured, survey, residual };
}
