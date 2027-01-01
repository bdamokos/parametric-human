// VRM 1.0 avatars: a GLB in T-pose with the humanoid map, expressions, gaze and
// the half-rotation joints as constraints. And VRM animations of its clips.
// https://github.com/vrm-c/vrm-specification/tree/master/specification
import { Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { planFacialExpression, sampleFacialExpression } from '../solvers/facial-expression.mjs';
import { checkClips } from './clips.mjs';
import { writeGLB } from './glb.mjs';
import { tPose, worldPose } from './rig.mjs';

const fingers = { index: 'Index', middle: 'Middle', ring: 'Ring', pinky: 'Little' };
const limbs = { clavicle: 'Shoulder', upperarm: 'UpperArm', lowerarm: 'LowerArm', hand: 'Hand', thigh: 'UpperLeg', calf: 'LowerLeg', foot: 'Foot', ball: 'Toes', eye: 'Eye',
  thumb_01: 'ThumbMetacarpal', thumb_02: 'ThumbProximal', thumb_03: 'ThumbDistal',
  ...Object.fromEntries(Object.entries(fingers).flatMap(([ours, theirs]) => ['Proximal', 'Intermediate', 'Distal'].map((part, i) => [ours + '_0' + (i + 1), theirs + part]))) };
export const vrmBones = Object.freeze({ pelvis: 'hips', spine_01: 'spine', spine_02: 'chest', spine_03: 'upperChest', neck_01: 'neck', head: 'head', jaw: 'jaw',
  ...Object.fromEntries(Object.entries(limbs).flatMap(([ours, theirs]) => [[ours + '_l', 'left' + theirs], [ours + '_r', 'right' + theirs]])) });

// The emotions are the peaks of the facial scores. Vowels and lids are single
// targets, listed by the first that the figure has.
const emotions = { happy: 'warm_affection', angry: 'flared_anger', sad: 'quiet_melancholy', relaxed: 'contentment', surprised: 'startled_shock' };
const shapes = { aa: { jaw_open: .75 }, ih: { jaw_open: .2, expr_lip_stretch: .45, expr_lip_part: .4 }, ou: { expr_lip_pucker: .9, jaw_open: .12 },
  ee: { expr_lip_stretch: .8, expr_lip_part: .5, jaw_open: .08 }, oh: { expr_lip_pucker: .55, jaw_open: .42 }, blink: { blink: 1 }, blinkLeft: { blink_l: 1 }, blinkRight: { blink_r: 1 } };

function peak(emotion) {
  const plan = planFacialExpression(emotion, 1);
  let best = {}, most = -1;
  for (let t = 0; t <= 4; t += .1) {
    const { expressions } = sampleFacialExpression(plan, t), sum = Object.values(expressions).reduce((a, b) => a + b, 0);
    if (sum > most) [best, most] = [expressions, sum];
  }
  return Object.fromEntries(Object.entries(best).filter(([, w]) => w > .02).map(([name, w]) => [name, Math.round(100 * w) / 100]));
}

// What the VRM licence form asks for. Whatever stays empty takes its most
// restrictive answer: use by the author alone, unpaid, credited and unchanged.
const words = v => typeof v === 'string' && v.length > 0, list = v => Array.isArray(v) && v.length > 0 && v.every(words), flag = v => typeof v === 'boolean', one = (...options) => Object.assign(v => options.includes(v), { options });
const terms = { name: words, authors: list, version: words, copyrightInformation: words, contactInformation: words, references: list, thirdPartyLicenses: words, otherLicenseUrl: words,
  avatarPermission: one('onlyAuthor', 'onlySeparatelyLicensedPerson', 'everyone'), commercialUsage: one('personalNonProfit', 'personalProfit', 'corporation'),
  creditNotation: one('required', 'unnecessary'), modification: one('prohibited', 'allowModification', 'allowModificationRedistribution'),
  allowRedistribution: flag, allowExcessivelyViolentUsage: flag, allowExcessivelySexualUsage: flag, allowPoliticalOrReligiousUsage: flag, allowAntisocialOrHateUsage: flag };

function checkTerms(meta) {
  for (const key of ['name', 'authors']) if (meta?.[key] === undefined) throw new TypeError('A VRM needs meta.' + key + ', for its licence');
  for (const [key, value] of Object.entries(meta)) {
    if (!Object.hasOwn(terms, key)) throw new RangeError('Unknown VRM meta field ' + key + '. Known: ' + Object.keys(terms).join(', '));
    const check = terms[key];
    if (!check(value)) throw new RangeError('VRM meta.' + key + ' takes ' + (check.options?.join(', ') ?? (check === flag ? 'true or false' : check === list ? 'a list of texts' : 'a text')));
  }
}

const rounded = values => values.map(v => Math.round(1e5 * v) / 1e5);

/**
 * Write a rig as a VRM 1.0 avatar. Takes the options of writeGLB. `meta` needs
 * a `name` and `authors`. Its other fields say who may use the avatar and how,
 * and what they leave out is not allowed. `expressions` adds or replaces
 * expressions as { name: { target: weight } }.
 */
export function writeVRM(rig, { meta, expressions = {}, extend, clips, ...options } = {}) {
  if (clips?.length) throw new TypeError('A VRM holds no clips. Write them with writeVRMA.');
  checkTerms(meta);
  for (const [name, weights] of Object.entries(expressions)) for (const [target, weight] of Object.entries(weights)) {
    if (!rig.morphs.includes(target)) throw new RangeError('This rig has no expression ' + target + ', which ' + name + ' uses');
    if (!(weight >= 0 && weight <= 1)) throw new RangeError('Expected a weight from 0 to 1 for ' + target + ' in ' + name);
  }
  const index = new Map(rig.joints.map(({ name }, i) => [name, i])), pose = tPose(rig);
  const missing = ['pelvis', 'spine_01', 'head'].filter(name => !index.has(name));
  if (missing.length) throw new Error('Missing joint ' + missing.join(', '));
  return writeGLB({ ...rig, pose, weights: {} }, { ...options, extend(gltf, where) {
    const world = worldPose(rig.joints, pose), at = name => new Vector3().setFromMatrixPosition(world[index.get(name)]);
    const humanBones = Object.fromEntries(Object.entries(vrmBones).filter(([ours]) => index.has(ours)).map(([ours, theirs]) => [theirs, { node: index.get(ours) }]));
    // The shoulder cap, hips and knees follow their limb half way. The twist
    // joints of the upper arm hang on the limb itself and turn with it.
    for (const { name, follows } of rig.joints) {
      if (follows && index.has(follows.joint)) (gltf.nodes[index.get(name)].extensions ??= {}).VRMC_node_constraint = { specVersion: '1.0', constraint: { rotation: { source: index.get(follows.joint), weight: follows.share } } };
    }
    // The skin of a forearm takes its shares of the turn that the hand makes about it.
    for (const [name, { follows, turn }] of Object.entries(contract.skeleton.helpers)) {
      const hand = follows.replace('lowerarm', 'hand');
      if (turn && index.has(name) && index.has(hand)) (gltf.nodes[index.get(name)].extensions ??= {}).VRMC_node_constraint = { specVersion: '1.0', constraint: { roll: { source: index.get(hand), rollAxis: 'Y', weight: turn } } };
    }
    // The joint in a wrist takes half of the hand's bend and all of its turn, and a node holds
    // one constraint. So it hangs on a node that takes the other half of the turn.
    for (const name of ['hand_half_l', 'hand_half_r']) {
      const i = index.get(name), hand = index.get(name.replace('_half', ''));
      if (i === undefined || hand === undefined) continue;
      const node = gltf.nodes[i], { children } = gltf.nodes[rig.joints[i].parent], { translation } = node;
      children[children.indexOf(i)] = gltf.nodes.push({ name: name.replace('half', 'half_turn'), translation, children: [i], extensions: { VRMC_node_constraint: { specVersion: '1.0', constraint: { roll: { source: hand, rollAxis: 'Y', weight: .5 } } } } }) - 1;
      delete node.translation;
    }
    const express = (weights, extra) => {
      const morphTargetBinds = where.morphNodes.flatMap(({ node, names }) => names.flatMap((name, k) => (weights[name] ? [{ node, index: k, weight: weights[name] }] : [])));
      return { ...(morphTargetBinds.length && { morphTargetBinds }), isBinary: false, overrideBlink: 'none', overrideLookAt: 'none', overrideMouth: 'none', ...extra };
    };
    const preset = { ...Object.fromEntries(Object.entries(emotions).map(([name, emotion]) => [name, express(peak(emotion))])), ...Object.fromEntries(Object.entries(shapes).map(([name, weights]) => [name, express(weights)])),
      neutral: express({}) };
    const custom = Object.fromEntries(rig.morphs.filter(name => !(name in preset)).map(name => [name, express({ [name]: 1 })]));
    for (const [name, weights] of Object.entries(expressions)) (name in preset ? preset : custom)[name] = express(weights);
    const range = degrees => ({ inputMaxValue: degrees, outputScale: degrees });
    const eyes = index.has('eye_l') && index.has('eye_r'), head = at('head');
    (gltf.extensions ??= {}).VRMC_vrm = { specVersion: '1.0', meta: { ...meta, licenseUrl: 'https://vrm.dev/licenses/1.0/' },
    humanoid: { humanBones }, expressions: { preset, ...(Object.keys(custom).length && { custom }) },
    ...(eyes && { lookAt: { type: 'bone', offsetFromHeadBone: rounded(at('eye_l').add(at('eye_r')).multiplyScalar(.5).sub(head).toArray()), rangeMapHorizontalInner: range(35), rangeMapHorizontalOuter: range(35), rangeMapVerticalDown: range(30), rangeMapVerticalUp: range(25) } }) };
    extend?.(gltf, where);
  } });
}

/**
 * Write one clip as a VRM animation (.vrma), which plays on any VRM avatar.
 */
export function writeVRMA(rig, clip, options = {}) {
  checkClips(rig, [clip]);
  const pose = tPose(rig), used = rig.joints.map(({ name }) => name in vrmBones);
  // Only the mapped joints, each under its nearest mapped parent.
  const above = i => { let p = rig.joints[i].parent; while (p >= 0 && !used[p]) p = rig.joints[p].parent; return p; };
  const order = rig.joints.flatMap((_, i) => (used[i] ? [i] : [])), slot = new Map(order.map((i, k) => [i, k]));
  const joints = order.map(i => ({ ...rig.joints[i], parent: slot.get(above(i)) ?? -1 })), frames = clip.times.length, n = rig.joints.length;
  const reduce = full => {
    const world = worldPose(rig.joints, full), t = new Vector3(), q = new Quaternion(), s = new Vector3();
    return joints.map(({ parent }, k) => {
      (parent < 0 ? world[order[k]].clone() : world[order[parent]].clone().invert().multiply(world[order[k]])).decompose(t, q, s);
      return { translation: t.toArray(), rotation: q.normalize().toArray() };
    });
  };
  const rotations = new Float32Array(frames * order.length * 4), translations = new Float32Array(frames * order.length * 3), rest = reduce(pose);
  for (let f = 0; f < frames; f++) {
    const full = rig.joints.map((_, j) => ({ rotation: [...clip.rotations.subarray(4 * (f * n + j), 4 * (f * n + j) + 4)], translation: [...clip.translations.subarray(3 * (f * n + j), 3 * (f * n + j) + 3)] }));
    reduce(full).forEach(({ rotation, translation }, k) => {
      const at = f * order.length + k, flip = f && rotation.reduce((sum, v, c) => sum + v * rotations[4 * (at - order.length) + c], 0) < 0 ? -1 : 1;
      rotations.set(rotation.map(v => flip * v), 4 * at);
      translations.set(k ? rest[k].translation : translation, 3 * at);
    });
  }
  const bare = { ...rig, joints, pose: rest, parts: [], materials: [], textures: [], morphs: [], weights: {} };
  const faces = Object.entries(clip.weights).filter(([name]) => rig.morphs.includes(name));
  return writeGLB(bare, { ...options, clips: [{ ...clip, rotations, translations, weights: {}, movers: [] }], extend(gltf, where) {
    const humanBones = Object.fromEntries(joints.flatMap(({ name }, node) => (/^eye_/.test(name) ? [] : [[vrmBones[name], { node }]])));
    // An expression is the height of a node of its own.
    const custom = {}, preset = {}, known = { blink: 'blink', blink_l: 'blinkLeft', blink_r: 'blinkRight' };
    for (const [name, values] of faces) {
      const node = gltf.nodes.push({ name }) - 1;
      gltf.scenes[0].nodes.push(node);
      where.animate(0, node, 'translation', clip.times, Float32Array.from([...values].flatMap(w => [w, 0, 0])), 3);
      if (known[name]) preset[known[name]] = { node };
      else custom[name] = { node };
    }
    (gltf.extensions ??= {}).VRMC_vrm_animation = { specVersion: '1.0', humanoid: { humanBones }, ...(faces.length && { expressions: { ...(Object.keys(preset).length && { preset }), ...(Object.keys(custom).length && { custom }) } }) };
    options.extend?.(gltf, where);
  } });
}
