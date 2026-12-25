// Freeze the actual indexed Three.js surfaces after fitting, posing and skinning.
// No GLB round trip, subdivision, remeshing or changes to the poses in Blender.
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BoxGeometry, Color, CylinderGeometry, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { assembleHuman, contract, createHelperDriver } from 'parametric-human';
import { describeFigure } from 'parametric-human/export';
import { loadHuman, writeFigure } from 'parametric-human/node';
import { tattoo } from 'parametric-human/examples/tattoo';
import { jewellery } from 'parametric-human/examples/jewellery';
import dgs from 'parametric-human/signs/dgs';
import { createSigner, solveFingerGrasp, planFootsteps, evaluateLocomotionPose, planSitting, planFacialExpression, sampleFacialExpression } from 'parametric-human/solvers';
import { drawnMaterial, eachSurface, splitMetal } from './surfaces.mjs';

// With `film` as the last argument the frames become figure folders for film.py,
// each with the name and camera of its picture in views.txt.
const [, , out, pattern = '.', kind] = process.argv, film = kind === 'film';
mkdirSync(out, { recursive: true });
const select = new RegExp(pattern);
const bases = {};
for (const family of ['female', 'male']) bases[family] = await loadHuman(join(process.env.HUMAN_BASES ?? 'build', family + '_base.glb'));

// Store each packed or procedural texture once, even across a contact sheet.
const stored = new WeakMap();
function save(texture) {
  if (!texture) return;
  if (stored.has(texture)) return stored.get(texture);
  const { data, width, height } = texture.image;
  const id = createHash('sha256').update(data).digest('hex') + '.png';
  mkdirSync(join(out, 'maps'), { recursive: true });
  const path = join(out, 'maps', id);
  if (!existsSync(path)) writeFileSync(path, PNG.sync.write({ width, height, data: Buffer.from(data) }));
  stored.set(texture, id);
  return id;
}
const at = (h, name) => h.bones[name].getWorldPosition(new Vector3());
const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });
const relaxed = { ...both('shoulder', { abduct: 12 }), ...both('elbow', { flex: 7 }) };
const standing = { surfaceY: 0, joints: relaxed };
const clay = '#b2c4cb', ivory = '#e5ddd0', teal = '#157e80', ink = '#233554', orange = '#e05f38';
const look = (id, color, trim) => ({ id, color, trim });

const prop = (shape, color) => new Mesh(shape, new MeshStandardMaterial({ color, roughness: .45 }));

function capture(name, family, recipe, settings = {}) {
  if (!select.test(name)) return;
  const { lod, pose = standing, target, action, eyesOnly, plugins, ...camera } = settings;
  const study = camera.wire || eyesOnly;
  const h = assembleHuman(bases[family], { level: study ? { name: 'live', skin: 'plain', eyes: 'painted' } : film ? 'film' : 'preview', skinHex: clay, irisHex: study ? '#395644' : '#70958a',
    ...recipe, pose }, { plugins });
  const level = lod ?? (h.detail.body === 'coarse' ? 1 : 0);
  h.setLOD(level);
  if (action) {
    action(h);
    createHelperDriver(h)();
  }
  h.refinePaused();
  h.root.updateMatrixWorld(true);
  if (pose.gaze) {
    for (const side of ['l', 'r']) {
      const bone = h.bones['eye_' + side];
      const axis = new Vector3(0, 1, 0).transformDirection(bone.matrixWorld);
      const error = axis.angleTo(new Vector3(...pose.gaze).sub(at(h, bone.name))) * 180 / Math.PI - contract.pose.kappa;
      console.log(name, side, 'aim error (degrees)', error);
      if (Math.abs(error) >= .005) throw new Error('Missed gaze target');
    }
  }
  // Plan contact uses the bare skeleton. Translate the whole subject to
  // put the lowest outsole on the floor, and size the stool to the seat.
  if (camera.seat || action === stroll) {
    const p = new Vector3();
    let floor = Infinity;
    for (const shoe of h.lod[level].filter(m => m.material.name === 'Garment_feet')) for (const i of shoe.geometry.index.array) {
      floor = Math.min(floor, shoe.getVertexPosition(i, p).applyMatrix4(shoe.matrixWorld).y);
    }
    h.root.position.y -= floor;
    h.root.updateMatrixWorld(true);
    if (camera.seat) camera.seat -= floor;
  }
  const centre = typeof target === 'function' ? target(h).toArray() : target ?? [0, .89, 0];
  const frame = { centre, orthographic: Boolean(study) || name.startsWith('stature-'), az: 0, el: 3, height: 2, width: 650, pixels: 1440, ...camera };
  if (film) {
    if (camera.seat) {
      const stool = prop(new BoxGeometry(.45, camera.seat, .46), '#5f7f8c');
      stool.position.set(0, camera.seat / 2 - h.root.position.y, -.04);
      h.root.add(stool);
      h.root.updateMatrixWorld(true);
    }
    writeFigure(join(out, name), describeFigure(h));
    const { az, el, height, width, pixels } = frame;
    writeFileSync(join(out, name, 'views.txt'), `${name} --view detail --target=${centre.map(v => v.toFixed(4))} --height ${height} --az=${az} --el=${el} --size ${width}x${pixels}\n`);
    h.dispose();
    return;
  }
  const meshes = [];
  eachSurface(h, mesh => {
    const { geometry: g } = mesh, { material: m, film } = drawnMaterial(mesh);
    if (eyesOnly && m.name !== 'Human_eyes') return;
    const v = new Vector3(), positions = [], colors = [], color = new Color();
    for (let i = 0; i < g.attributes.position.count; i++) {
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
      positions.push(v.x, -v.z, v.y);
      if (m.vertexColors && g.attributes.color) {
        color.fromBufferAttribute(g.attributes.color, i).multiply(m.color);
        colors.push(color.r, color.g, color.b, m.transparent && g.attributes.color.itemSize > 3 ? g.attributes.color.getW(i) : 1);
      }
    }
    const indices = g.index ? Array.from(g.index.array) : Array.from({ length: positions.length / 3 }, (_, i) => i);
    const surface = { positions, indices, colors, material: m.name, rgb: m.color.toArray(), rough: m.roughness, metal: m.metalness,
      film };
    if (m.map) {
      surface.maps = { color: save(m.map), normal: save(m.normalMap), rough: save(m.roughnessMap),
        srgb: m.map.colorSpace === 'srgb', alpha: m.transparent, opacity: m.transparent ? m.opacity : 1, cutoff: m.alphaTest,
        bump: m.bumpScale, fabric: m.map.name === 'Cotton', uv: [...g.attributes.uv.array] };
    }
    meshes.push(...splitMetal(surface, mesh));
  });
  writeFileSync(join(out, name + '.json'), JSON.stringify({ ...frame, meshes }));
  h.dispose();
}

const eyes = h => at(h, 'eye_l').lerp(at(h, 'eye_r'), .5);
const jointHead = h => eyes(h).add(new Vector3(0, -.024, -.063));
const portrait = { target: h => eyes(h).add(new Vector3(0, -.024, 0)), height: .314, width: 434, pixels: 530, el: 0 };
const sitter = { skinHex: '#c79071', hair: look('bun', '#492f23') };
for (const pupilSize of [.22, .45, .72]) {
  capture('iris-' + Math.round(100 * pupilSize), 'female', sitter,
    { pose: { ...standing, pupilSize }, az: 8, el: 0, target: h => at(h, 'eye_l').add(new Vector3(0, -.0048, .009)),
      height: .0232, width: 1150, pixels: 646 });
}
for (const key of ['neutral', ...contract.targets.expression, 'gaze']) {
  const pose = { ...standing };
  if (key === 'gaze') pose.gaze = [.42, 1.77, .92];
  else if (key !== 'neutral') pose.morphs = { [key]: 1 };
  const drop = { jaw_open: .031, expr_jaw_drop: .019, expr_neck_strain: .029 }[key] ?? .006;
  capture('face-' + key, 'female', sitter,
    { ...portrait, pose, height: .259, target: h => eyes(h).add(new Vector3(0, -drop, 0)),
      el: key === 'jaw_open' ? -8 : key === 'expr_jaw_drop' ? -4 : 0,
      ...(key === 'gaze' ? { reduceGlare: true } : {}) });
}
const mask = planFacialExpression({ emotion: 'quiet_melancholy', masking: 1, politeness: .94,
  discomfort: .79, cause: 'worry', stiffness: .8 }, 18);
for (const [key, plan, seconds] of [
  ['surprise', planFacialExpression('startled_shock', 13), .21],
  ['smirk', planFacialExpression('amused_smirk', 13), .62],
  ['focus', planFacialExpression('steely_focus', 13), 1.2],
  ['leak', mask, .5], ['mask', mask, 1.52],
]) {
  const f = sampleFacialExpression(plan, seconds);
  const pose = { ...standing, morphs: f.expressions,
    eyes: { pitch: -f.gazePitchDeg, yaw: f.gazeYawDeg },
    joints: { ...relaxed, head: { pitch: f.headNodDeg, tilt: f.headTiltDeg } } };
  capture('acting-' + key, 'female', sitter, { ...portrait, pose, height: .259,
    target: h => eyes(h).add(new Vector3(0, -.019, 0)) });
}
for (const lod of [0, 1]) {
  capture('flow-' + lod, 'male', {}, { ...portrait, target: jointHead, lod, height: .29, width: 1380, pixels: 1170, az: 34, wire: 1.55 });
}
const joint = (name, offset = [0, 0, 0]) => h => at(h, name).add(new Vector3(...offset));
const detail = { pixels: 820, width: 900, wire: 1.55 };
capture('knuckles', 'female', {}, { ...detail, target: joint('middle_01_l', [0, -.014, 0]), az: 87, height: .235, el: 5,
  pose: { surfaceY: 0, joints: { ...relaxed, shoulder_l: { abduct: 18, raise: 55 } } } });
capture('patella', 'male', {}, { ...detail, target: joint('calf_l'), az: 30, el: 4, height: .235 });
capture('deltoid', 'female', {}, { ...detail, target: joint('upperarm_l', [.014, -.052, 0]), az: 78, el: 17, height: .257 });
capture('pivot', 'female', {}, { ...detail, eyesOnly: true, target: joint('eye_l'), az: 29, el: 16, height: .032 });

const pair = ['stud', { id: 'stud', socket: 'ear_r' }];
const sneakers = look('shoes', '#eae2d0', ink);
const warm = '#c28e72', honey = '#d7aa83', umber = '#854f39', walnut = '#382321';
const track = [look('jacket', teal, '#133b49'), look('trousers', ink, '#162138'), sneakers];
const sports = [look('basic_top', orange), look('basic_shorts', ink), sneakers];
const layers = [look('long_sleeve', '#dbb776', '#834436'), look('trousers', '#455765', ink), sneakers];
const academy = { hair: look('bun', walnut), skinHex: warm, accessories: ['glasses', ...pair, 'watch'], wardrobe: track };
const athlete = { hair: look('short', '#282129'), skinHex: umber, build: 'athletic', wardrobe: sports };
function stroll(h) {
  const plan = planFootsteps({ skeleton: h.skeleton, targetPos: new Vector3(0, 0, 3) });
  evaluateLocomotionPose(h.skeleton, plan, plan.steps[2].land);
}
const walking = { action: stroll, target: h => at(h, 'pelvis').setY(.88) };
const attitude = { surfaceY: 0, joints: { ...relaxed, spine: { twist: 8 }, head: { yaw: -17, pitch: 2 },
  elbow_l: { flex: 33 }, shoulder_l: { abduct: 13, raise: -9 }, hip_r: { raise: 6, abduct: 5 }, ankle_r: { flex: 6 } },
  morphs: { expr_smile_duchenne: .5 } };
capture('cover', 'female', academy, { pose: attitude, target: h => eyes(h).add(new Vector3(0, -.10, -.028)),
  az: -32, el: 4, height: .57, width: 1370, pixels: 1536 });
capture('turn-a', 'female', academy, { pose: attitude, az: 24, width: 704, pixels: 1536 });
capture('turn-b', 'female', academy, { pose: attitude, az: 147, width: 704, pixels: 1536 });
capture('turn-c', 'male', athlete, { ...walking, az: -58, width: 825, pixels: 1536 });
const outfits = [
  ['short', walnut, layers, ['glasses', 'ring'], 18],
  ['bob', '#9c4c30', [look('basic_top', '#327992'), look('trousers', '#ece1c7'), sneakers], ['collar', 'watch'], -24],
  ['ponytail', '#392528', sports, pair, 61],
  ['braid', '#7b4828', track, pair, -147],
  ['bun', '#241e23', [look('long_sleeve', '#994653'), look('basic_shorts', ink), sneakers], ['glasses', ...pair], -35],
  ['long', '#69362d', [look('jacket', '#d66939', ink), look('trousers', ink), sneakers], ['ring'], 36],
];
for (const [id, color, wardrobe, accessories, az] of outfits) {
  const recipe = { skinHex: honey, wardrobe, hair: look(id, color), accessories };
  capture('wear-' + id, 'female', recipe, { az, width: 532, pixels: 1200 });
  capture('hair-' + id, 'female', recipe, { az: { bun: 117, long: 138, ponytail: 119, braid: 164 }[id] ?? az,
    target: h => eyes(h).add(new Vector3(0, id === 'bun' ? -.050 : id === 'long' ? -.086 : -.074,
      id === 'ponytail' ? -.128 : -.078)), height: id === 'long' ? .54 : .49, el: 5, width: 532, pixels: 595 });
}
for (const build of Object.keys(contract.presets.build)) {
  capture('build-' + build, 'male', { build, wardrobe: [look('athletic_jersey', teal, ink), look('basic_shorts', ink), sneakers],
    skinHex: warm, hair: 'short' }, { az: 14, width: 536, pixels: 1210, height: 1.94 });
}
for (const [i, stature] of Object.keys(contract.presets.stature).entries()) {
  capture('stature-' + stature, 'female', { age: [25, 50, 75][i], stature, skinHex: honey, hair: look('lob', ['#763d2d', '#452e25', '#5b3a29'][i]),
    wardrobe: [look('breton', '#efe9dc', '#24324d'), look('jeans', '#2f4566'), look('court_sneaker', '#eae2d0')] },
  { az: -17, reduceGlare: true, target: [0, .985, 0], width: 558, pixels: 1210, height: 2.155 });
}
const ornament = { skinHex: honey, hair: 'bun', wardrobe: [look('contrast_v_neck', '#ece5d8', '#157e80'), look('jeans', '#2f4566'), sneakers], accessories: ['glasses', ...pair, 'collar', 'watch', 'ring'] };
const inset = { width: 886, pixels: 806 };
capture('frames', 'female', ornament, { ...inset, height: .221, az: 46, target: joint('eye_l', [-.006, -.024, -.036]) });
capture('pendant', 'female', ornament, { ...inset, height: .17, az: 12, target: joint('neck_01', [0, .001, .045]) });
capture('time', 'female', ornament, { ...inset, height: .132, az: 80, target: joint('hand_l', [0, .021, 0]) });
capture('band', 'female', ornament, { ...inset, height: .116, az: 74, target: joint('ring_01_l', [0, -.014, 0]) });
capture('cuff', 'female', { ...ornament, accessories: [] },
  { ...inset, plugins: [jewellery()], height: .135, az: 58, target: joint('hand_l', [0, .012, 0]) });
capture('seat', 'female', { skinHex: honey, hair: look('ponytail', '#392528'),
  wardrobe: [look('cable_sweater', '#e6dcc6'), look('jeans', '#2f4566'), look('court_sneaker', '#eae2d0')] }, { seat: .45, az: 48, el: 6,
  target: [0, .66, .2], height: 1.54, width: 980, pixels: 1280, action: h => h.setPose(planSitting(h, { seed: 12, seat: .45, hands: 'lap' }).pose) });
capture('reach', 'male', { skinHex: umber, build: 'athletic', hair: look('fade', '#17110f'),
  wardrobe: [look('pique_polo', teal, '#0f5f62'), look('chinos', '#a68a5f'), look('court_sneaker', '#eae2d0')] }, { az: -21, target: [0, 1.115, 0], height: 2.44, width: 720, pixels: 1280,
  pose: { surfaceY: 0, joints: { ...relaxed, shoulder_l: { raise: 170 } } } });
capture('step', 'male', { skinHex: warm, hair: look('side_part', walnut),
  wardrobe: [look('field_jacket', '#5c6044'), look('basic_top', '#ece5d8'), look('chinos', '#a68a5f'), look('derby', '#5a3522')] }, { ...walking, az: 66, width: 808, pixels: 1280 });
// The rod that the fingers close on: the circle through their joints, seen along the knuckles.
function hold(h, radius) {
  solveFingerGrasp(h.skeleton, 'left', { type: 'cylinder', radius });
  createHelperDriver(h)();
  h.root.updateMatrixWorld(true);
  const along = at(h, 'index_01_l').sub(at(h, 'pinky_01_l')).normalize();
  const flat = [1, 2, 3].map(i => at(h, 'middle_0' + i + '_l')), [a, b, c] = flat.map(p => p.addScaledVector(along, -p.dot(along)));
  const ab = b.clone().sub(a), ac = c.clone().sub(a), n = ab.clone().cross(ac);
  const middle = n.clone().cross(ab).multiplyScalar(ac.lengthSq()).add(ac.clone().cross(n).multiplyScalar(ab.lengthSq())).divideScalar(2 * n.lengthSq()).add(a);
  middle.addScaledVector(along, at(h, 'middle_02_l').dot(along));
  const rod = prop(new CylinderGeometry(radius, radius, .5, 96), '#b9bdbf');
  rod.material.metalness = 1; rod.material.roughness = .3;
  rod.position.copy(middle);
  rod.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), along));
  if (film) h.root.add(rod);
}
capture('grasp', 'male', { skinHex: warm, wardrobe: [look('rib_turtleneck', '#7d2f3d'), 'chinos', sneakers] }, { az: -34, el: 11,
  pose: { joints: { ...relaxed, shoulder_l: { raise: 25, abduct: 23 }, elbow_l: { flex: 60 } } },
  target: joint('middle_01_l', [-.018, 0, 0]), height: .254, width: 1040, pixels: 1280,
  action: h => hold(h, .026) });

// Surface detail on exposed limbs in the athletic outfit.
const study = { ...athlete, level: { name: 'live', skin: 'plain', eyes: 'painted' }, skinHex: clay, build: 'muscular',
  wardrobe: [{ id: 'basic_top', sleeve: .54, color: teal }, 'basic_shorts', sneakers] };
capture('elbow', 'male', study, { ...inset, rake: true, height: .355, az: 66, el: 12, target: joint('lowerarm_l', [0, .015, .062]),
  pose: { joints: { ...relaxed, shoulder_l: { abduct: 27, raise: 8 }, elbow_l: { flex: 77 } } } });
capture('knee', 'male', study, { ...inset, rake: true, height: .286, az: 70, el: 13, target: joint('calf_l', [0, 0, .027]),
  pose: { surfaceY: 0, joints: { ...relaxed, hip_l: { raise: 27 }, knee_l: { flex: 45 } } } });
capture('heel', 'male', { ...study, wardrobe: study.wardrobe.slice(0, 2) },
  { ...inset, rake: true, height: .325, az: 204, el: 11, target: joint('foot_l', [0, .074, 0]) });

const example = { skinHex: warm, hair: look('short', walnut), wardrobe: [look('pique_polo', teal, '#0f5f62'), look('chinos', '#a68a5f'), sneakers] };
const pluginPose = { ...standing, joints: { ...relaxed, head: { yaw: -6, pitch: 2 },
  shoulder_l: { abduct: 23 }, elbow_l: { flex: 35 } }, morphs: { expr_smile_duchenne: .46 } };
const pluginHead = { width: 1030, pixels: 1060, target: h => eyes(h).add(new Vector3(0, -.014, -.038)),
  height: .36, pose: pluginPose, az: 24, el: 0 };
capture('clean', 'male', example, pluginHead);
capture('trim', 'male', { ...example, facialHair: { id: 'trim', color: '#482f25' } }, pluginHead);
capture('ink', 'male', { ...example, facialHair: { id: 'trim', color: '#482f25' }, accessories: ['watch'] }, { plugins: [tattoo()], pose: pluginPose,
  az: 57, el: 23, height: .258, width: 824, pixels: 1060,
  target: h => at(h, 'lowerarm_l').lerp(at(h, 'hand_l'), .52) });

// One word of the German manual alphabet, each letter in the middle of its beat.
const spelled = 'hand';
const signer = { skinHex: warm, hair: look('lob', '#2b1c17'), wardrobe: [look('rib_turtleneck', '#7d2f3d'), 'chinos', sneakers], accessories: ['stud', { id: 'stud', socket: 'ear_r' }] };
for (const [i, letter] of [...spelled].entries()) {
  capture('sign-' + letter, 'female', signer, { az: -8, el: 1, target: h => eyes(h).add(new Vector3(-.07, -.17, 0)), height: .62, width: 800, pixels: 1000,
    action: h => {
      const word = createSigner(h, dgs).spell(spelled, { mouth: false }), { start, end } = word.stations[i];
      h.setPose(word.pose((start + end) / 2, standing));
    } });
}
