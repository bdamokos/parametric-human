// Generated bases through the real runtime. Set HUMAN_BASES to their folder.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { BufferGeometry, Float32BufferAttribute, MeshBasicMaterial, Ray, Vector3 } from 'three';
import { assembleHuman, bindGarment, createHelperDriver, fittedPositions, transferSkin } from 'parametric-human';
import { parseGLB, verifyAsset } from 'parametric-human/node';
import { measureHuman } from 'parametric-human/population/bodies';
import { evaluateLocomotionPose, evaluateSitToStandPose, planFootsteps, planSitToStand, solveHandChain } from 'parametric-human/solvers';
import { eyeShape } from '../src/optics/anatomy.mjs';
import { sight } from './support/sight.mjs';

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : [];
const at = bone => bone.getWorldPosition(new Vector3());
const bodies = (human, level = 0) => human.lod[level].filter(mesh => mesh.material.name === 'Human_skin');

function skinned(mesh) {
  const p = new Vector3(), out = new Float32Array(mesh.geometry.attributes.position.count * 3);
  for (let i = 0; i < out.length / 3; i++) mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).toArray(out, 3 * i);
  return out;
}

// Triangle edges as a share of their length in the bind pose.
function stretches(mesh) {
  const rest = fittedPositions(mesh), posed = skinned(mesh), { array } = mesh.geometry.index;
  const length = (p, a, b) => Math.hypot(p[3 * a] - p[3 * b], p[3 * a + 1] - p[3 * b + 1], p[3 * a + 2] - p[3 * b + 2]);
  const ratios = [];
  for (let k = 0; k < array.length; k += 3) for (let j = 0; j < 3; j++) {
    const a = array[k + j], b = array[k + (j + 1) % 3], l = length(rest, a, b);
    if (l > .004) ratios.push(length(posed, a, b) / l);
  }
  return ratios.sort((a, b) => a - b);
}

// The worst after the top 0.1%.
function worstStretch(mesh) {
  const ratios = stretches(mesh);
  return ratios.at(-Math.ceil(ratios.length / 1000));
}

// Number of closed loops along the open edges of a mesh.
function openings({ geometry: { index: { array } } }) {
  const edges = new Map(), next = new Map();
  for (let k = 0; k < array.length; k += 3) for (let j = 0; j < 3; j++) {
    const a = array[k + j], b = array[k + (j + 1) % 3];
    if (!edges.delete(b + '_' + a)) edges.set(a + '_' + b, [a, b]);
  }
  for (const [a, b] of edges.values()) next.set(a, b);
  let loops = 0;
  while (next.size) {
    loops++;
    for (let [v] = next.keys(); next.has(v);) {
      const to = next.get(v);
      next.delete(v);
      v = to;
    }
  }
  return loops;
}

// Shares of the stature in the ANSUR II survey, as mean and standard deviation.
// docs/anthropometry.md explains the sample and the conversion to joint centres.
const survey = {
  female: { eyeHeight: [.9332, .0045], shoulderHeight: [.7992, .0086], upperarm: [.1604, .0064], lowerarm: [.1555, .0051], hand: [.1081, .0038],
    thigh: [.2329, .0101], calf: [.2437, .0095], fingertipHeight: [.3752, .0117], span: [1.0066, .0232] },
  male: { eyeHeight: [.9350, .0049], shoulderHeight: [.8007, .0096], upperarm: [.1622, .0061], lowerarm: [.1609, .0051], hand: [.1081, .0038],
    thigh: [.2334, .0115], calf: [.2372, .0076], fingertipHeight: [.3695, .0122], span: [1.0262, .0235] },
};

// Distance between the pupils in the same survey, in metres.
const pupils = { female: [.0602, .0032], male: [.0633, .0031] };

// Length and breadth of the head in the same survey, in metres.
const heads = { female: { headLength: [.1888, .0066], headBreadth: [.1471, .0047] }, male: { headLength: [.1999, .0067], headBreadth: [.154, .0053] } };

// The same shares, measured on a figure. The hand ends at the skin of the fingertip.
function proportions(human) {
  const { bones } = human, [body] = bodies(human), gap = (a, b) => at(bones[a]).distanceTo(at(bones[b]));
  human.setPose({ surfaceY: 0, joints: { shoulder_l: { abduct: 90 }, shoulder_r: { abduct: 90 } } });
  const skin = skinned(body), tip = new Vector3(-Infinity, 0, 0);
  let right = Infinity;
  for (let i = 0; i < skin.length; i += 3) {
    right = Math.min(right, skin[i]);
    if (skin[i] > tip.x) tip.fromArray(skin, i);
  }
  const hand = gap('hand_l', 'middle_01_l') + gap('middle_01_l', 'middle_02_l') + gap('middle_02_l', 'middle_03_l') + at(bones.middle_03_l).distanceTo(tip);
  const upperarm = gap('upperarm_l', 'lowerarm_l'), lowerarm = gap('lowerarm_l', 'hand_l'), span = tip.x - right;
  human.setPose({ surfaceY: 0 });
  const shoulderHeight = at(bones.upperarm_l).y;
  const metres = { eyeHeight: at(bones.eye_l).y, shoulderHeight, upperarm, lowerarm, hand, thigh: gap('thigh_l', 'calf_l'), calf: gap('calf_l', 'foot_l'),
    fingertipHeight: shoulderHeight - upperarm - lowerarm - hand, span };
  return Object.fromEntries(Object.entries(metres).map(([name, value]) => [name, value / human.meta.nativeHeight]));
}

// Is the pupil the first thing a ray from straight ahead meets?
function pupilVisible(human, s) {
  human.root.updateMatrixWorld(true);
  const eye = at(human.bones['eye_' + s]);
  for (const mesh of bodies(human)) {
    const v = skinned(mesh), { array } = mesh.geometry.index;
    for (let k = 0; k < array.length; k += 3) {
      const [a, b, c] = [0, 1, 2].map(j => 3 * array[k + j]);
      if (Math.max(v[a + 2], v[b + 2], v[c + 2]) < eye.z + human.meta.eyes.radius * .8) continue;
      const side = (i, j) => (v[j] - v[i]) * (eye.y - v[i + 1]) - (v[j + 1] - v[i + 1]) * (eye.x - v[i]);
      const signs = [side(a, b), side(b, c), side(c, a)].map(Math.sign);
      if (signs.every(q => q > 0) || signs.every(q => q < 0)) return false;
    }
  }
  return true;
}

if (!files.length) test('generated bases', { skip: 'set HUMAN_BASES to a folder with generated bases' }, () => {});

for (const file of files) {
  const bytes = await readFile(join(folder, file)), meta = verifyAsset(bytes), base = await parseGLB(bytes);
  const figure = (recipe, options) => assembleHuman(base, recipe, options);

  test(file + ' stands at its native height on the floor', () => {
    const human = figure({ pose: { surfaceY: 0 } });
    const y = bodies(human).flatMap(mesh => [...skinned(mesh)].filter((_, i) => i % 3 === 1));
    const [low, high] = [y.reduce((a, b) => Math.min(a, b)), y.reduce((a, b) => Math.max(a, b))];
    assert.ok(Math.abs(low) < 1e-4);
    assert.ok(Math.abs(high - meta.nativeHeight) < .015, 'height ' + high);
  });

  test(file + ' has the proportions of a measured adult', { skip: !survey[meta.family] && 'no survey for ' + meta.family }, () => {
    for (const [name, share] of Object.entries(proportions(figure()))) {
      const [mean, deviation] = survey[meta.family][name], z = (share - mean) / deviation;
      // 95% of adults lie within two standard deviations.
      assert.ok(Math.abs(z) < 2, `${name} is ${share.toFixed(4)} of the stature, ${z.toFixed(1)} standard deviations from the survey`);
    }
    const { l, r } = meta.eyes, [mean, deviation] = pupils[meta.family], apart = Math.abs(l[0] - r[0]);
    assert.ok(Math.abs(apart - mean) < deviation, `the pupils are ${1e3 * apart} mm apart`);
    // A slim face has a skull behind it that is only half as much narrower.
    for (const [face_narrow, most] of [[0, 1], [.8, 2]]) {
      const human = figure({ morphs: { face_narrow }, level: 'crowd' }), head = measureHuman(human);
      for (const [name, [average, spread]] of Object.entries(heads[meta.family])) {
        assert.ok(Math.abs(head[name] - average) < most * spread, `${name} is ${(1e3 * head[name]).toFixed(1)} mm with face_narrow ${face_narrow}`);
      }
      human.dispose();
    }
  });

  test(file + ' rejects tampering', () => {
    const copy = new Uint8Array(bytes);
    copy[copy.length - 5] ^= 1;
    assert.throws(() => verifyAsset(copy), /hash/);
  });

  test(file + ' may have extra bones, and keeps its own', () => {
    // The same file with another skeleton. The hash is that of the binary data alone.
    const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true);
    const changed = edit => {
      const json = JSON.parse(bytes.toString('utf8', 20, 20 + size)), { nodes, skins: [{ joints }] } = json, id = name => nodes.findIndex(node => node.name === name);
      const add = (name, host) => { (nodes[id(host)].children ??= []).push(joints[joints.push(nodes.push({ name }) - 1) - 1]); };
      const cut = name => { for (const node of nodes) if (node.children) node.children = node.children.filter(i => i !== id(name)); };
      edit({ json, nodes, joints, id, add, cut });
      const text = Buffer.from(JSON.stringify(json)), room = Buffer.alloc(-text.length & 3, ' '), head = Buffer.from(bytes.subarray(0, 20));
      head.writeUInt32LE(text.length + room.length, 12);
      return Buffer.concat([head, text, room, bytes.subarray(20 + size)]);
    };
    const tail = changed(({ add }) => { add('tail_01', 'pelvis'); add('tail_02', 'tail_01'); });
    assert.equal(verifyAsset(tail, { extensions: true }).family, meta.family);
    assert.throws(() => verifyAsset(tail), /Unexpected joints/);
    for (const [edit, error] of [
      [({ joints, id }) => { joints.splice(joints.indexOf(id('head')), 1); }, /Unexpected joints/],
      [({ nodes, joints, id }) => { joints.push(nodes.push({ ...nodes[id('head')], children: [] }) - 1); }, /More than one head/],
      [({ nodes, id, cut }) => { cut('head'); nodes[id('spine_03')].children.push(id('head')); }, /Wrong parent for head/],
      [({ json, id, cut }) => { cut('head'); json.scenes[json.scene ?? 0].nodes.push(id('head')); }, /Wrong parent for head/],
      [({ nodes, id, add, cut }) => { add('collar', 'neck_01'); cut('head'); nodes[id('collar')].children = [id('head')]; }, /Wrong parent for head/],
      [({ nodes, id, add, cut }) => { add('stand', 'pelvis'); cut('Root'); nodes[id('stand')].children = [id('Root')]; }, /Wrong parent for Root/],
    ]) assert.throws(() => verifyAsset(changed(edit), { extensions: true }), error);
  });

  test(file + ' looks at a point with both eyes', () => {
    const human = figure({ morphs: Object.fromEntries(meta.targets.identity.map(name => [name, .5])) });
    for (const point of [[.4, meta.nativeHeight, .9], [-1, .4, 1.5]]) {
      human.setPose({ surfaceY: 0, gaze: point });
      for (const s of ['l', 'r']) {
        const bone = human.bones['eye_' + s];
        assert.ok(sight(human, s).angleTo(new Vector3(...point).sub(at(bone))) < 2e-3, s + ' misses ' + point);
      }
    }
  });

  test(file + ' keeps its eyeballs at the pivots under every identity', () => {
    for (const name of meta.targets.identity) {
      const human = figure({ morphs: { [name]: 1 } });
      const eyes = human.lod[0].find(mesh => mesh.material.name === 'Human_eyes');
      const fitted = fittedPositions(eyes), { skeleton } = human;
      for (const s of ['l', 'r']) {
        const pivot = new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(human.bones['eye_' + s])].clone().invert());
        const shape = eyeShape(meta.eyes);
        let checked = 0;
        for (let i = 0; i < fitted.length; i += 3) {
          if ((fitted[i] > 0) !== (s === 'l')) continue;
          const d = Math.hypot(fitted[i] - pivot.x, fitted[i + 1] - pivot.y, fitted[i + 2] - pivot.z);
          assert.ok(Math.abs(d - shape.reach((fitted[i + 2] - pivot.z) / d)) < 5e-5, name + ' ' + s + ' ' + d);
          checked++;
        }
        assert.ok(checked > 100);
      }
    }
  });

  test(file + ' carries the same face on a taller body', () => {
    const [low, high] = [0, 1].map(height_delta => fittedPositions(bodies(figure({ morphs: { height_delta } }))[0]));
    const top = low.reduce((best, v, i) => i % 3 === 1 && v > low[best] ? i : best, 1), rise = high[top] - low[top];
    for (let i = 0; i < low.length; i += 3) if (low[i + 1] > low[top] - .2) {
      const moved = Math.hypot(high[i] - low[i], high[i + 1] - low[i + 1] - rise, high[i + 2] - low[i + 2]);
      assert.ok(moved < 2e-4, 'vertex ' + i / 3 + ' moves ' + moved);
    }
  });

  // Recorded cloth, baked crowds and shared geometry rely on it.
  test(file + ' has the same vertices and triangles for every recipe', () => {
    const [plain, ...others] = [{}, { morphs: { height_delta: 1 } }, { build: 'broad', nails: { length: 6 } }].map(recipe => bodies(figure(recipe))[0].geometry);
    for (const { index, attributes } of others) {
      assert.equal(attributes.position.count, plain.attributes.position.count);
      assert.ok(index.array.every((v, i) => v === plain.index.array[i]) && index.count === plain.index.count, 'other triangles');
    }
  });

  test(file + ' closes its lids over the pupils', () => {
    const human = figure();
    human.setPose({});
    assert.ok(pupilVisible(human, 'l') && pupilVisible(human, 'r'));
    human.setPose({ morphs: { blink_l: 1 } });
    assert.deepEqual([pupilVisible(human, 'l'), pupilVisible(human, 'r')], [false, true]);
    human.setPose({ morphs: { blink: 1 } });
    assert.ok(!pupilVisible(human, 'l') && !pupilVisible(human, 'r'));
  });

  test(file + ' bends at the hips, knees and elbows without tearing', () => {
    const human = figure({}, { fitSupports: true, floorY: 0 });
    const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });
    const joints = { ...both('hip', { raise: 85, abduct: 8 }), ...both('knee', { flex: 85 }), ...both('elbow', { flex: 80 }) };
    const surfaceY = .25 * meta.nativeHeight;
    human.setPose({ seat: true, surfaceY, joints });
    assert.ok(Math.abs(human.state.gap) < .01, 'heels ' + human.state.gap + ' m from the floor');
    for (const mesh of bodies(human)) assert.ok(worstStretch(mesh) < 2.6, 'stretch ' + worstStretch(mesh));
    human.setPose({ joints: { shoulder_l: { abduct: 120 }, shoulder_r: { raise: 120 } } });
    for (const mesh of bodies(human)) assert.ok(worstStretch(mesh) < 3, 'stretch ' + worstStretch(mesh));
  });

  test(file + ' puts its heels on the floor, or stops at the hip limit', () => {
    const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });
    const settles = (human, entry, label) => {
      human.setPose({ seat: true, ...entry });
      const { gap, pose } = human.state, change = Math.abs(pose.joints.hip_l.raise - entry.joints.hip_l.raise);
      assert.ok(change <= 24 + 1e-9, label + ': hips moved ' + change + ' degrees');
      assert.ok(Math.abs(gap) < 1e-6 || change > 24 - 1e-9, `${label}: ${gap} m left after ${change} degrees`);
    };
    // A small sitter on a short, high seat, where the thighs roll over the front edge.
    const seatBox = [[-.23, .413, -.225], [.23, .413, .225]];
    settles(figure({ heightScale: 1.53 / meta.nativeHeight }, { fitSupports: true, floorY: 0, seatBox }),
      { surfaceY: .413, root: { z: -.0372 }, joints: { spine: { lean: -7.5 }, ...both('hip', { raise: 90 }), ...both('knee', { flex: 90 }) } }, 'short seat');
    const human = figure({ heightScale: .86 }, { fitSupports: true, floorY: 0 });
    for (const surfaceY of [.36, .4, .43, .46]) for (const raise of [75, 85, 95]) {
      settles(human, { surfaceY, joints: { ...both('hip', { raise, abduct: 6 }), ...both('knee', { flex: 90 }) } }, `seat ${surfaceY}, hips ${raise}`);
    }
  });

  test(file + ' carries a fitted garment through a deep bend', () => {
    const human = figure({ morphs: { weight: 1 } }), [body] = bodies(human), { attributes, index } = body.geometry;
    const fitted = fittedPositions(body), shell = fitted.map((v, i) => v + .004 * attributes.normal.array[i]);
    const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(shell, 3)).setIndex(index);
    const mesh = bindGarment(human, transferSkin(geometry, body), new MeshBasicMaterial(), { lod: 0 });
    human.setPose({ joints: { hip_l: { raise: 90 }, knee_l: { flex: 95 }, shoulder_r: { abduct: 80 } } });
    const a = skinned(mesh), b = skinned(body), drift = [];
    for (let i = 0; i < a.length; i += 3) drift.push(Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]));
    drift.sort((x, y) => x - y);
    assert.ok(drift[Math.floor(drift.length * .99)] < .008, '99% within ' + drift[Math.floor(drift.length * .99)]);
  });

  test(file + ' wears the basic clothes through a seat and raised arms', () => {
    const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });
    const allowed = stretches(bodies(figure())[0]).length / 1000;
    for (const morphs of [{}, { weight: 1 }, { weight: -1, muscle: 1 }]) {
      const human = figure({ morphs, wardrobe: ['basic_top', 'basic_shorts'] });
      const clothes = level => human.lod[level].filter(mesh => mesh.material.name.startsWith('Garment_'));
      const poses = [{ surfaceY: .45, seat: true, joints: { ...both('hip', { raise: 85, abduct: 8 }), ...both('knee', { flex: 85 }) } },
        { joints: { shoulder_l: { abduct: 120 }, shoulder_r: { raise: 120 } } }];
      for (const pose of poses) {
        human.setPose(pose);
        // Clothes share the skin's weights and its worst spot, the armpit. The
        // skin may have 0.1% of its edges above 3, so they get the same number.
        const over = clothes(0).flatMap(stretches).filter(ratio => ratio > 3).length;
        assert.ok(over < allowed, over + ' edges stretch more than three times');
      }
      // An open edge belongs to one triangle. Each garment has one loop per opening.
      for (const level of [0, 1]) for (const mesh of clothes(level)) {
        assert.equal(openings(mesh), mesh.material.name === 'Garment_top' ? 4 : 3, 'LOD' + level + ' ' + mesh.material.name);
      }
    }
  });

  test(file + ' has ear sockets on the skin and limb sockets inside the limb', () => {
    for (const morphs of [{}, { face_narrow: 1, height_delta: 1 }]) {
      const human = figure({ morphs }), [body] = bodies(human), skin = skinned(body);
      const nearest = socket => {
        const p = at(human.socket(socket));
        let best = Infinity;
        for (let i = 0; i < skin.length; i += 3) best = Math.min(best, Math.hypot(skin[i] - p.x, skin[i + 1] - p.y, skin[i + 2] - p.z));
        return best;
      };
      for (const s of ['l', 'r']) {
        assert.ok(nearest('ear_' + s) < .004, 'ear ' + nearest('ear_' + s));
        const wrist = nearest('wrist_' + s), finger = nearest('finger_ring_' + s);
        assert.ok(wrist > .01 && wrist < .035, 'wrist ' + wrist);
        assert.ok(finger > .0025 && finger < .013, 'finger ' + finger);
      }
    }
  });

  test(file + ' walks on the actual skin and shoe contact patches', () => {
    const angle = 180 / Math.PI;
    for (const wardrobe of [[], ['derby']]) {
      const human = figure({ wardrobe, pose: { surfaceY: 0 } });
      const { skeleton, bones } = human;
      const mesh = wardrobe.length ? human.lod[0].find(m => m.material.name === 'Garment_feet') : bodies(human)[0];
      const p = new Vector3();
      const position = i => mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      const samples = { left: [], right: [] };
      for (const i of new Set(mesh.geometry.index.array)) {
        position(i);
        if (p.y < .085) samples[p.x > 0 ? 'left' : 'right'].push(i);
      }
      const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 8 } });
      const start = plan.steps[5].land, cycle = plan.steps[7].land - start;
      const prior = {}, height = [Infinity, -Infinity];
      let pelvis;
      for (let frame = 0; frame <= 100; frame++) {
        const pose = evaluateLocomotionPose(skeleton, plan, start + cycle * frame / 100);
        height[0] = Math.min(height[0], pose.pelvis.y);
        height[1] = Math.max(height[1], pose.pelvis.y);
        if (pelvis) {
          const speed = (pose.pelvis.z - pelvis.z) * 100 / cycle;
          assert.ok(speed > .70 * plan.speed && speed < 1.24 * plan.speed, 'pelvis speed ' + speed);
          assert.ok(Math.abs(pose.pelvis.y - pelvis.y) * 100 / cycle < .35, 'vertical jolt');
        }
        pelvis = pose.pelvis;
        human.root.updateMatrixWorld(true);
        const hips = at(bones.thigh_l).sub(at(bones.thigh_r));
        const shoulders = at(bones.upperarm_l).sub(at(bones.upperarm_r));
        const flex = at(bones.calf_l).sub(at(bones.thigh_l)).angleTo(at(bones.foot_l).sub(at(bones.calf_l))) * angle;
        if (!frame) assert.ok(flex < 8 && hips.z * shoulders.z < 0);
        if (frame === 15) assert.ok(flex > 15 && flex < 18);
        // The free side of the pelvis drops furthest just after toe-off.
        if (frame === 15) assert.ok(Math.asin(hips.y / hips.length()) * angle > 3);
        if (frame === 40) assert.ok(flex < 7);
        if (frame === 74) assert.ok(flex > 55 && flex < 65);
        for (const side of ['left', 'right']) {
          const foot = pose.feet[side];
          let low = Infinity, index;
          for (const i of samples[side]) if (position(i).y < low) { low = p.y; index = i; }
          assert.ok(low >= -1e-6, 'sole below ground by ' + -low);
          if (!foot.planted) { prior[side] = null; continue; }
          assert.ok(low < .00015, 'stance gap ' + low);
          const last = prior[side];
          if (last) {
            assert.ok(foot.plant.position.distanceTo(last.anchor) < 1e-8);
            // During roll the lowest vertex changes. Track the same point
            // only while it is still touching the floor.
            position(last.index);
            if (p.y <= .0001) assert.ok(Math.hypot(p.x - last.point.x, p.z - last.point.z) < .00015);
          }
          prior[side] = { index, point: position(index).clone(), anchor: foot.plant.position.clone() };
        }
      }
      // Recorded hips go up and down by 3.9 cm, give or take .8, on legs of .92 m. The heels of shoes take off half a centimetre.
      const rise = height[1] - height[0];
      assert.ok(rise > (wardrobe.length ? .027 : .033) && rise < .047, 'the hips rise by ' + rise);
      human.dispose();
    }
  });

  test(file + ' seats the clothed hips, palm and each distal pad on the visible surface', () => {
    const human = figure({ wardrobe: [file.startsWith('female') ? 'chinos' : 'pleated_trousers', 'derby'] });
    const { skeleton, bones } = human, helpers = createHelperDriver(human);
    const rise = planSitToStand({ skeleton, duration: 1, seatHeight: .455, assistance: 'thigh_push' });
    const sit = planSitToStand({ skeleton, duration: 1, seatHeight: .455, direction: 'sit' });
    const [skin] = bodies(human), cloth = human.lod[0].find(m => m.material.name === 'Garment_bottom');
    const { skinIndex, skinWeight } = skin.geometry.attributes;
    const pads = {};
    for (const i of new Set(skin.geometry.index.array)) {
      let k = 0;
      for (let j = 1; j < 4; j++) if (skinWeight.getComponent(i, j) > skinWeight.getComponent(i, k)) k = j;
      const name = skeleton.bones[skinIndex.getComponent(i, k)].name;
      if (/^(hand|(?:thumb|index|middle|ring|pinky)_03)_[lr]$/.test(name)) (pads[name] ??= []).push(i);
    }
    assert.equal(Object.keys(pads).length, 12);
    for (const [plan, t] of [[rise, 0], [rise, .32], [rise, .44], [sit, 1]]) {
      const pose = evaluateSitToStandPose(skeleton, plan, t);
      helpers();
      human.root.updateMatrixWorld(true);
      const vertices = skinned(cloth), indices = cloth.geometry.index.array;
      const points = Array.from({ length: vertices.length / 3 }, (_, i) => new Vector3().fromArray(vertices, i * 3));
      // A chair is flat under the hips and rounded towards its rim.
      const rim = p => 11 * plan.legLength * Math.max(0, Math.abs(p.z - plan.seat.z) / plan.legLength - .2) ** 2;
      const seat = Math.min(...points.filter(p => p.y > plan.seat.y - .15).map(p => p.y + rim(p)));
      if (plan === sit || t <= .32) assert.ok(Math.abs(seat - plan.seat.y) < .001, 'seat clearance ' + (seat - plan.seat.y));
      else assert.ok(seat > plan.seat.y + .025);
      // Independent vertical rays through the dressed mesh. Checking
      // the palm alone misses an open hand floating above a rounded lap.
      const triangles = [];
      for (let i = 0; i < indices.length; i += 3) {
        const a = points[indices[i]], b = points[indices[i + 1]], c = points[indices[i + 2]];
        if (a.y > .48) triangles.push({ a, b, c, lo: Math.min(a.z, b.z, c.z), hi: Math.max(a.z, b.z, c.z) });
      }
      const ray = new Ray(new Vector3(), new Vector3(0, -1, 0)), hit = new Vector3();
      for (const [name, ids] of Object.entries(pads)) {
        let gap = Infinity;
        for (const id of ids) {
          const p = skin.getVertexPosition(id, new Vector3()).applyMatrix4(skin.matrixWorld);
          ray.origin.copy(p).y += .1;
          for (const { a, b, c, lo, hi } of triangles) {
            if (lo <= p.z && p.z <= hi && ray.intersectTriangle(a, b, c, false, hit)) gap = Math.min(gap, p.y - hit.y);
          }
        }
        // As the man pushes off, his hands press into the pleats of his trousers, which lie higher
        // than the hands feel them: the middle fingers up to 2.6 mm, the heels of the hands 1.5 mm.
        // His right ring finger stays 1 mm above the cloth.
        const pushing = file.startsWith('male') && plan === rise && t > 0;
        const most = pushing && /^middle_03_[lr]$/.test(name) ? .0027 : pushing && /^(hand_[lr]|ring_03_r)$/.test(name) ? .0016 : .001;
        assert.ok(Math.abs(gap) < most, name + ' gap ' + gap + ' at ' + t);
      }
      assert.equal(pose.hands.left.contact, 'thigh');
      // A seated foot stands a little ahead of its place under the body.
      const off = at(bones.foot_l).sub(plan.ankles.left);
      assert.ok(plan === sit || !t ? off.z > .05 && off.z < .12 && Math.hypot(off.x, off.y) < 1e-6 : off.length() < 1e-6, 'the foot is off by ' + off.toArray() + ' at ' + t);
    }
    human.dispose();
  });

  test(file + ' works with the solvers', () => {
    const human = figure({ pose: { surfaceY: 0 } });
    const position = at(human.bones.hand_r).add(new Vector3(0, .2, .25).multiplyScalar(meta.nativeHeight / 1.745));
    assert.ok(solveHandChain(human.skeleton, 'right', { position, palmNormal: new Vector3(0, -1, 0), fingerDir: new Vector3(0, 0, 1) }).reached);
    const plan = planFootsteps({ skeleton: human.skeleton, targetPos: new Vector3(.5, 0, 2) });
    for (const t of [0, .4, .8]) evaluateLocomotionPose(human.skeleton, plan, t * plan.duration);
    assert.ok(Math.hypot(at(human.bones.pelvis).x, at(human.bones.pelvis).z) > .3);
  });
}
