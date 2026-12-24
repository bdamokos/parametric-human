// Clothes, hair, accessories and the other extension points.
import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, Mesh, MeshBasicMaterial, Quaternion, SphereGeometry, Vector3 } from 'three';
import { assembleHuman, contract, createHelperDriver, createLibrary, definePlugin, library } from 'parametric-human';
import { solveHandChain } from 'parametric-human/solvers';
import { syntheticHuman } from './support/synthetic.mjs';

const base = syntheticHuman();
const at = object => object.getWorldPosition(new Vector3());
const close = (a, b, limit = 1e-6) => assert.ok(Math.abs(a - b) < limit, a + ' is not ' + b);
const ball = () => new Mesh(new SphereGeometry(.004), new MeshBasicMaterial());
const trunk = human => human.lod[0].find(mesh => mesh.material.name === 'Human_skin');

const parts = () => createLibrary({
  wardrobe: {
    dress: { slots: ['top', 'bottom'], install() {} },
    shirt: { slots: ['top'], install() {} },
  },
  hair: {
    bun: { options: ['height'], install: ({ addMesh, options }) => { addMesh(new Mesh(new BoxGeometry(.05, .05, .05).translate(0, options.height ?? 1.75, -.05))).name = 'bun'; } },
  },
  accessories: {
    stud: { sockets: ['ear_l', 'ear_r'], install: ({ addMesh, socket }) => { addMesh(ball()).name = 'stud_' + socket; } },
  },
});

test('a recipe names its parts and unknown or clashing ones throw', () => {
  const own = parts(), make = recipe => assembleHuman(base, recipe, { library: own });
  const human = make({ wardrobe: ['dress'], hair: { id: 'bun', height: 1.8 }, accessories: ['stud', { id: 'stud', socket: 'ear_r' }] });
  assert.deepEqual([...human.plugins.keys()], ['wardrobe/dress', 'hair/bun', 'accessories/stud@ear_l', 'accessories/stud@ear_r']);
  assert.throws(() => make({ wardrobe: ['dress', 'shirt'] }), /both use slot top/);
  assert.throws(() => make({ wardrobe: 'shirt' }), TypeError);
  assert.throws(() => make({ hair: 'plait' }), /Unknown hairstyle/);
  assert.throws(() => make({ accessories: [{ id: 'stud', socket: 'neck' }] }), /does not fit/);
  assert.throws(() => make({ accessories: ['stud', 'stud'] }), /Duplicate/);
});

// Left alone, a misspelt colour gives a shirt in the default colour.
test('a part takes only the options that it lists', () => {
  const own = parts(), make = recipe => assembleHuman(base, recipe, { library: own });
  for (const [recipe, message] of [
    [{ hair: { id: 'bun', heigth: 1.8 } }, 'Unknown heigth in bun. Use height'],
    [{ wardrobe: [{ id: 'dress', color: '#aa3344' }] }, 'Unknown color in dress. It takes none'],
    [{ accessories: [{ id: 'stud', sockets: 'ear_r' }] }, 'Unknown sockets in stud. Use socket'],
  ]) assert.throws(() => make(recipe), { name: 'RangeError', message });
  for (const [kind, id, option] of [['wardrobe', 'oxford_shirt', 'buttoned'], ['hair', 'bob', 'mirror'], ['accessories', 'cochlear_implant', 'coilColor']]) {
    assert.ok(library[kind].get(id).options.includes(option), id);
    const given = { id, [option + 's']: 1 };
    assert.throws(() => assembleHuman(base, { [kind]: kind === 'hair' ? given : [given] }), new RegExp('^RangeError: Unknown ' + option + 's in ' + id + '\\. Use '));
  }
  make({ hair: { id: 'bun', color: undefined } });
  assert.throws(() => own.hair.register('plait', { options: 'color', install() {} }), TypeError);
});

test('registries are open, checked and separate', () => {
  const own = parts().wardrobe.register('boots', { slots: ['feet'], install() {} });
  assert.deepEqual(own.ids(), ['dress', 'shirt', 'boots']);
  assert.ok(!library.wardrobe.has('boots') && library.wardrobe.has('basic_top'));
  assert.throws(() => own.register('boots', { slots: ['feet'], install() {} }), /already exists/);
  assert.throws(() => own.register('cape', { slots: ['back'], install() {} }), RangeError);
  assert.throws(() => own.register('cape', { slots: ['top'], instal() {} }), TypeError);
  assert.throws(() => parts().accessories.register('ring', { sockets: ['tail'], install() {} }), RangeError);
});

test('a plugin can dress a figure through the recipe, and parts go on after it', () => {
  const order = [];
  const own = createLibrary({ wardrobe: { shirt: { slots: ['top'], install: () => { order.push('shirt'); } } } });
  const stylist = definePlugin({ id: 'stylist', recipe: r => ({ ...r, wardrobe: ['shirt'] }), install: () => { order.push('stylist'); } });
  assembleHuman(base, {}, { plugins: [stylist], library: own });
  assert.deepEqual(order, ['stylist', 'shirt']);
});

test('parts respect their families and can claim extra targets', () => {
  const source = syntheticHuman({ extraIdentity: ['ear_point'] });
  const own = createLibrary({ hair: { long: { families: ['male'], install() {} }, pinned: { targets: { identity: ['ear_point'] }, install() {} } } });
  assert.throws(() => assembleHuman(source, { hair: 'long' }, { library: own }), /does not support/);
  assembleHuman(source, { hair: 'pinned', morphs: { ear_point: 1 } }, { library: own });
});

test('hair follows the height of the figure and the pose of the head', () => {
  const offset = morphs => {
    const human = assembleHuman(base, { hair: 'bun', morphs }, { library: parts() });
    human.setPose({ joints: { head: { yaw: 40 } } });
    return human.bones.head.worldToLocal(human.lod[0].find(mesh => mesh.name === 'bun').localToWorld(new Vector3(0, 1.75, -.05)));
  };
  close(offset({}).distanceTo(offset({ height_delta: 1 })), 0);
});

test('every socket sits on its joint and follows it', () => {
  const human = assembleHuman(base), tall = assembleHuman(base, { morphs: { height_delta: 1 } });
  for (const [name, { bone }] of Object.entries(contract.sockets)) {
    const socket = human.socket(name), joint = human.bones[bone];
    assert.equal(socket, human.socket(name));
    const local = joint.worldToLocal(at(socket));
    assert.ok(local.length() < .25, name);
    human.setPose({ joints: { spine: { twist: 30 }, shoulder_l: { raise: 70 }, elbow_r: { flex: 80 }, head: { pitch: 20 } } });
    close(joint.worldToLocal(at(socket)).distanceTo(local), 0);
  }
  for (const name of ['ear_l', 'head']) {
    const h = tall.bones.head.worldToLocal(at(tall.socket(name))), b = human.bones.head.worldToLocal(at(human.socket(name)));
    close(h.distanceTo(b), 0);
  }
  assert.ok(at(human.socket('wrist_l')).distanceTo(at(human.bones.hand_l)) < .03);
  const limb = new Vector3(0, 1, 0).applyQuaternion(human.socket('finger_ring_l').getWorldQuaternion(new Quaternion()));
  assert.ok(limb.angleTo(at(human.bones.ring_02_l).sub(at(human.bones.ring_01_l))) < 1e-6);
  assert.throws(() => human.socket('tail'), RangeError);
});

test('the built-in clothes cover the trunk, follow it and come off', () => {
  const level = { name: 'live', body: 'full' }, bare = assembleHuman(base, { level }), full = trunk(bare).geometry.index.count, sizes = [];
  for (const wardrobe of [['basic_top', 'basic_shorts'], ['basic_shorts', 'basic_top']]) {
    const human = assembleHuman(base, { level, wardrobe, morphs: { weight: .5 } }), body = trunk(human);
    assert.ok(body.geometry.index.count < full);
    for (const level of [0, 1]) assert.equal(human.lod[level].filter(mesh => mesh.material.name.startsWith('Garment_')).length, 2);
    for (const mesh of human.lod[0].filter(m => m.material.name.startsWith('Garment_'))) {
      const { position, skinWeight } = mesh.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        close([0, 1, 2, 3].reduce((sum, j) => sum + skinWeight.getComponent(i, j), 0), 1);
        assert.ok(Number.isFinite(position.getX(i)));
      }
    }
    // The order in which they go on makes no difference.
    sizes.push(human.lod[0].filter(m => m.material.name.startsWith('Garment_')).map(m => m.geometry.index.count).sort().join());
    human.dispose();
    assert.equal(body.geometry.index.count, full);
  }
  assert.equal(sizes[0], sizes[1]);
  assert.throws(() => assembleHuman(base, { wardrobe: [{ id: 'basic_top', sleeve: 2 }] }), RangeError);
});

test('a plugin can animate a figure and run a solver after each pose', () => {
  const goal = new Vector3(.3, 1.2, .35);
  const reach = definePlugin({ id: 'reach', install({ figure }) {
    const driveHelpers = createHelperDriver(figure);
    return { afterPose(state, { controls }) {
      if (!controls?.reach) return;
      state.reached = solveHandChain(figure.skeleton, 'left', { position: goal }).reached;
      driveHelpers();
    } };
  } });
  const clip = t => ({ joints: { spine: { twist: 10 * Math.sin(t) } }, controls: { reach: t > 1 } });
  const human = assembleHuman(base, {}, { plugins: [reach] });
  assert.equal(human.setPose(clip(0)).reached, undefined);
  assert.equal(human.setPose(clip(2)).reached, true);
  human.root.updateMatrixWorld(true);
  assert.ok(at(human.bones.hand_l).distanceTo(goal) < 1e-3);
});
