// People baked from finished figures, and the crowd that draws them.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { AdditiveBlending, BackSide, Bone, Box3, BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, DataTexture, DirectionalLight, DoubleSide, Float32BufferAttribute, Fog, FrontSide, Group, InstancedMesh, Line3, Matrix4, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, PointLight, Quaternion, Raycaster, Scene, Skeleton, ShaderLib, SkinnedMesh, SphereGeometry, SpotLight, TorusGeometry, Triangle, Vector3 } from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { assembleHuman, definePlugin } from 'parametric-human';
import { bakePerson, createCrowd, followTrack, glance, packPeople, standClip, towards, unpackPeople, walkClip } from 'parametric-human/crowd';
import { loadHuman } from 'parametric-human/node';
import { createMeetingActor, describeWalker, planPassing } from 'parametric-human/solvers';
import { sendAhead } from '../src/crowd/ahead.mjs';
import { bakeAtlas, compress, decodeBlocks, stopper } from '../src/crowd/atlas.mjs';
import { partClothes } from '../src/crowd/away.mjs';
import { openPose } from '../src/crowd/bake.mjs';
import { unwrap } from '../src/crowd/charts.mjs';
import { liveFace } from '../src/crowd/face.mjs';
import { createFlow } from '../src/crowd/flow.mjs';
import { follow, freeJoints, shareAnew } from '../src/crowd/motion.mjs';
import { createRays } from '../src/crowd/rays.mjs';
import { shell } from '../src/crowd/shell.mjs';
import { simplify } from '../src/crowd/simplify.mjs';
import { gather } from '../src/crowd/soup.mjs';
import { createTapes } from '../src/crowd/tape.mjs';
import { drawn } from './support/drawn.mjs';
import { passersby } from './support/passersby.mjs';
import { createAid, moveAid } from '../src/props/aids.mjs';
import { CARRIED, wear } from '../src/shared/worn.mjs';
import { createDetail } from '../src/crowd/detail.mjs';
import { comb, thin } from '../src/crowd/thin.mjs';
import { hairMaterial, sweep } from '../src/optics/fibres.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const small = [{ triangles: 1200, texels: 256, reach: .03, samples: 1 }, { triangles: 300, texels: 64, reach: .06, samples: 1 }];
const nod = { duration: 1, frames: 4, pose: (human, t) => human.setPose({ surfaceY: 0, joints: { neck: { pitch: 20 * Math.sin(2 * Math.PI * t) }, elbow_l: { flex: 60 * t } } }) };
// A hat that no list knows about.
const crate = definePlugin({
  id: 'crate_hat',
  install({ addMesh, own }) {
    addMesh(new Mesh(own(new BoxGeometry(.3, .3, .3)), own(new MeshStandardMaterial({ name: 'Crate', color: '#ff2000' }))), { bone: 'head', space: 'template' });
  },
});
const texels = level => decodeBlocks(level.color[0], level.texels, 3);
const share = (level, wanted) => {
  const rgba = texels(level);
  let hits = 0;
  for (let i = 0; i < rgba.length; i += 4) if (wanted(rgba[i], rgba[i + 1], rgba[i + 2])) hits++;
  return hits / (rgba.length / 4);
};
const red = (r, g, b) => r > 200 && g < 90 && b < 60;

test('a small detail keeps its texel density beside a larger chart', () => {
  const mesh = {
    position: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 2, 0, 0, 2, 1, 0),
    index: Uint32Array.of(0, 1, 2, 1, 3, 2, 1, 4, 3, 4, 5, 3),
  };
  const { uv, index, charts } = unwrap(mesh, 128, t => t < 2 ? 2.5 : 1, Uint8Array.of(1, 1, 0, 0));
  const edge = (a, b) => Math.hypot(uv[2 * a] - uv[2 * b], uv[2 * a + 1] - uv[2 * b + 1]);
  assert.equal(charts, 2);
  assert.ok(Math.abs(edge(index[0], index[1]) / edge(index[6], index[7]) - 2.5) < 1e-5);
  assert.ok(uv.every(x => x >= 0 && x <= 1));
});

test('a bake takes whatever the figure wears and survives packing', () => {
  const plain = assembleHuman(syntheticHuman()), hatted = assembleHuman(syntheticHuman(), {}, { plugins: [crate] });
  const [a, b] = [plain, hatted].map(human => bakePerson(human, { levels: small, clips: { nod } }));
  assert.ok(share(a.levels[0], red) === 0 && share(b.levels[0], red) > .02 && share(b.levels[1], red) > .02, 'the unknown hat is in the atlas');
  assert.notEqual(a.radius + a.height, b.radius + b.height);
  for (const { levels: [fine, light], clips, joints } of [a, b]) {
    assert.ok(fine.index.length > 2 * light.index.length && light.index.length <= 3 * 300 * 1.5);
    assert.ok(clips.nod.miss[1] <= clips.nod.miss[0] + 1e-6 && clips.nod.data.length === 12 * joints.length * 4);
    assert.ok(clips.nod.data.every(Number.isFinite) && Math.max(...fine.joints) < joints.length);
  }
  // Data alone: a function in there would keep the whole figure in memory.
  assert.deepEqual(unpackPeople(packPeople([b])), [b]);
  assert.throws(() => unpackPeople(new Uint8Array(40)), /packPeople/);
  plain.dispose();
  hatted.dispose();
});

// Two unlike steps at the ends of the loop would make every round hitch.
test('the last pose of a stride is its first', () => {
  const human = assembleHuman(syntheticHuman()), { bones } = human, clip = walkClip(human, { walker: { age: 70 } });
  const ends = [0, clip.duration].map(t => {
    clip.pose(human, t);
    human.root.updateMatrixWorld(true);
    const hips = bones.pelvis.getWorldPosition(new Vector3());
    return ['head', 'hand_l', 'hand_r', 'calf_l', 'foot_l', 'foot_r'].map(name => bones[name].getWorldPosition(new Vector3()).sub(hips));
  });
  ends[0].forEach((p, i) => assert.ok(p.distanceTo(ends[1][i]) < 1e-3, 'point ' + i + ' is off by ' + p.distanceTo(ends[1][i])));
  clip.dispose?.();
  human.dispose();
});

// Catches a crowd that walks like one person, and a manner that moves the feet
// off the ground or makes the round hitch.
test('people walk in manners of their own on the same steps', () => {
  const human = assembleHuman(syntheticHuman()), { bones } = human, names = ['foot_l', 'foot_r', 'hand_l', 'hand_r', 'head'];
  const places = manner => {
    const clip = walkClip(human, { manner });
    return Array.from({ length: 13 }, (_, i) => {
      clip.pose(human, clip.duration * i / 12);
      human.root.updateMatrixWorld(true);
      const hips = bones.pelvis.getWorldPosition(new Vector3());
      return names.map(name => bones[name].getWorldPosition(new Vector3()).sub(hips));
    });
  };
  const swing = (rows, k) => Math.max(...rows.map(row => row[k].z)) - Math.min(...rows.map(row => row[k].z)), plain = places(), drawn = [1, 2, 3, 'ada'].map(places);
  for (const rows of [...drawn, places({ left: 0, chest: 2, lean: 10 })]) {
    rows.forEach((row, i) => [0, 1].forEach(k => assert.ok(row[k].distanceTo(plain[i][k]) < 1e-6, 'the steps stay')));
    rows[0].forEach((p, k) => assert.ok(p.distanceTo(rows[12][k]) < 1e-3, names[k] + ' hitches'));
  }
  const reach = drawn.flatMap(rows => [swing(rows, 2), swing(rows, 3)]);
  assert.ok(Math.max(...reach) > 1.25 * Math.min(...reach), reach.map(v => v.toFixed(2)).join(' '));
  assert.ok(swing(places({ left: .2, right: 1.4 }), 2) < .6 * swing(plain, 2));
  assert.deepEqual(places('ada'), drawn[3], 'the same name walks the same way');
  assert.throws(() => walkClip(human, { manner: { arms: 1 } }), /no "arms".*left, right, chest/);
  assert.throws(() => walkClip(human, { manner: { lean: 40 } }), /lean from -5 to 10/);
  human.dispose();
});

test('things that move on their own keep up with the clip and come away unharmed', () => {
  const human = assembleHuman(syntheticHuman()), scene = new Group(), paint = new MeshStandardMaterial({ name: 'Cart', color: '#ff2000' });
  // One stands in a scene, the other hangs from the hand.
  const cart = new Group().add(new Mesh(new BoxGeometry(.5, .6, .4).translate(0, .3, 0), paint)), bag = new Group().add(new Mesh(new BoxGeometry(.2, .2, .1), paint));
  scene.position.x = .3;
  scene.add(cart);
  human.bones.hand_l.add(bag);
  cart.position.set(0, 0, 2);
  const children = human.root.children.length, roll = {
    duration: 1, frames: 6,
    pose(h, t) {
      nod.pose(h, t);
      cart.position.set(-.3 + .3 * Math.sin(2 * Math.PI * t), 0, .9);
      cart.rotation.y = .5 * Math.sin(2 * Math.PI * t);
      bag.rotation.z = 1.2 * Math.sin(2 * Math.PI * t);
    },
  };
  const baked = bakePerson(human, { levels: small, clips: { roll }, things: [cart, bag] });
  assert.deepEqual(baked.joints.filter(name => /^thing/.test(name)), ['thing_0', 'thing_1']);
  assert.ok(share(baked.levels[0], red) > .05, 'their surface comes along');
  assert.ok(baked.clips.roll.miss[0] < .006, 'the farthest point is ' + baked.clips.roll.miss[0] + ' m off');
  assert.ok(cart.parent === scene && bag.parent === human.bones.hand_l && human.root.children.length === children);
  // The full figure brings them along to where the member is.
  const crowd = createCrowd([baked], options), member = crowd.add(baked, { position: [2, 0, -1.5], heading: 1 }), release = crowd.promote(member, human, { clips: { roll }, things: [cart, bag] });
  roll.pose(human, .2);
  const { origin, drift, turn } = baked.clips.roll.place, apart = cart.position.clone().add(scene.position), up = new Vector3(0, 1, 0);
  apart.set(apart.x - origin[0] - .2 * drift[0], apart.y, apart.z - origin[1] - .2 * drift[1]).applyAxisAngle(up, member.heading + turn).add(member.position);
  camera.lookAt(member.position);
  crowd.update(camera, .2, { height: 1080, wait: true });
  camera.rotation.set(0, 0, 0);
  assert.ok(member.hero.seat.visible && cart.getWorldPosition(new Vector3()).distanceTo(apart) < 1e-5);
  release();
  assert.ok(cart.parent === scene && bag.parent === human.bones.hand_l);
  crowd.dispose();
  human.dispose();
});

// A cane is a crumb beside the volume of a heavy person, and the pad of an
// armrest beside that of somebody in a chair. Both would come out of nowhere
// where the full figure takes over.
test('a stout person keeps the thin cane and the loose pad that they were baked with', () => {
  const bulk = definePlugin({
    id: 'bulk',
    install({ addMesh, own }) { addMesh(new Mesh(own(new BoxGeometry(.7, .8, .6)), own(new MeshStandardMaterial({ name: 'Crate' }))), { bone: 'spine_01', space: 'template' }); },
  });
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [bulk] }), paint = new MeshStandardMaterial({ name: 'Aid' });
  const cane = new Group().add(new Mesh(new CylinderGeometry(.011, .011, .9).translate(0, .45, 0), paint)), chair = new Group().add(new Mesh(new BoxGeometry(.4, .3, .4).translate(0, .15, 0), paint), new Mesh(new BoxGeometry(.05, .03, .25).translate(.17, .6, 0), paint));
  const held = { duration: 1, frames: 4, pose(h, t) { nod.pose(h, t); cane.position.set(.5, 0, .3); chair.position.set(0, 0, -.7); } };
  const { joints, levels } = bakePerson(human, { levels: [{ triangles: 3500, texels: 256, reach: .03, samples: 1 }, { triangles: 900, texels: 128, reach: .04, samples: 1 }], clips: { held }, things: [cane, chair] });
  for (const [l, { position, joints: on }] of levels.entries()) for (const [thing, wanted, low] of [['thing_0', .85, 0], ['thing_1', .6, .5]]) {
    const heights = [];
    for (let v = 0; v < position.length / 3; v++) if (joints[on[4 * v]] === thing && position[3 * v + 1] > low) heights.push(position[3 * v + 1]);
    assert.ok(heights.length > 5 && Math.max(...heights) > wanted, `${thing} has ${heights.length} points above ${low} m on level ${l}, up to ${Math.max(...heights)} m`);
  }
  human.dispose();
});

test('what somebody leans against or wears on a crutch is not sunk into the clothes under it', () => {
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [definePlugin({
    id: 'bulk',
    install({ addMesh, own }) { addMesh(new Mesh(own(new BoxGeometry(.7, .8, .6).translate(0, 1, 0)), own(new MeshStandardMaterial({ name: 'Crate' }))), { bone: 'spine_01', space: 'template' }); },
  })] });
  const crate = human.root.getObjectsByProperty('isMesh', true).find(({ material }) => material.name === 'Crate'), band = new Group().add(new Mesh(new BoxGeometry(.2, .2, .004), new MeshStandardMaterial({ name: 'Aid' }))), box = new Box3();
  // How much farther away the clothes on each face are drawn: the last byte of
  // the surface.
  const [on, off] = [.003, .2].map(gap => {
    const worn = { duration: 1, frames: 4, pose(h, t) { nod.pose(h, t); h.root.updateMatrixWorld(true); box.setFromObject(crate, true); band.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.max.z + gap); } };
    const { joints, levels: [{ position, normal, surface, joints: led }] } = bakePerson(human, { levels: [{ triangles: 6000, texels: 256, reach: .03, samples: 1 }], clips: { worn }, things: [band] });
    const own = Array.from({ length: position.length / 3 }, (_, v) => v).filter(v => joints[led[4 * v]] !== 'thing_0');
    return [1, -1].map(way => {
      const edge = Math.max(...own.map(v => way * position[3 * v + 2])), face = own.filter(v => way * position[3 * v + 2] > edge - .01 && normal[3 * v + 2] * way > 120);
      return face.reduce((sum, v) => sum + surface[4 * v + 3], 0) / face.length;
    });
  });
  assert.ok(on[0] > off[0] + 2, `the front under the band is drawn ${on[0]} of 255 farther away, and ${off[0]} without it`);
  assert.ok(Math.abs(on[1] - off[1]) < 1, `the back goes from ${off[1]} to ${on[1]}`);
  human.dispose();
});

test('the cuff of a crutch is drawn where it is, in front of the sleeve inside it', () => {
  // The inside of a cuff faces the back of its other side, like a thigh under a
  // coat. The bake drew the whole cuff 6 cm farther away, and the sleeve hid it.
  const human = assembleHuman(syntheticHuman()), wing = (x, z, w, d) => new Mesh(new BoxGeometry(w, .05, d).translate(x, 0, z), new MeshStandardMaterial({ name: 'Aid' })), cuff = new Group().add(wing(0, 0, .074, .004), wing(-.035, .035, .004, .07), wing(.035, .035, .004, .07));
  const worn = { duration: 1, frames: 4, pose(h, t) { nod.pose(h, t); cuff.position.set(.5, 1, 0); } };
  const { joints, levels: [{ surface, joints: led }] } = bakePerson(human, { levels: [{ triangles: 6000, texels: 256, reach: .03, samples: 1 }], clips: { worn }, things: [cuff] });
  human.dispose();
  const back = Array.from({ length: led.length / 4 }, (_, v) => v).filter(v => joints[led[4 * v]] === 'thing_0').map(v => surface[4 * v + 3]);
  assert.ok(back.length > 20 && Math.max(...back) === 0, `${back.length} points of the cuff, up to ${Math.max(...back)} of 255 farther away`);
});

test('a full figure goes through a baked clip again with its things, without solving a pose', () => {
  const human = assembleHuman(syntheticHuman()), scene = new Group(), solid = () => new Mesh(new BoxGeometry(.2, .3, .2), new MeshStandardMaterial()), cart = new Group().add(solid()), bag = new Group().add(solid());
  scene.position.x = .3;
  scene.add(cart);
  human.bones.hand_l.add(bag);
  let solved = 0;
  // Somebody who walks off to one side and pulls a cart along.
  const pull = {
    duration: 1, frames: 12, settle: .1,
    pose(h, t) {
      solved++;
      const s = Math.sin(2 * Math.PI * t);
      h.setPose({ surfaceY: 0, root: { x: .9 * t, z: 1.2 * t, yaw: 37 }, joints: { elbow_l: { flex: 40 + 30 * s }, shoulder_r: { raise: 20 * s } } });
      cart.position.set(.9 * t - .8, .05 * s, 1.2 * t - .4);
      bag.rotation.z = .6 * s;
    },
  };
  const [baked] = unpackPeople(packPeople([bakePerson(human, { levels: small, clips: { pull }, things: [cart, bag] })])), crowd = createCrowd([baked], options), member = crowd.add(baked, { position: [.4, 0, -2.5], heading: .8 });
  assert.throws(() => crowd.promote(member, human), /baked with 2 `things`/);
  const stranger = { ...baked, bones: [...baked.bones.slice(1), 'tail'] }, zoo = createCrowd([stranger], options);
  assert.throws(() => zoo.promote(zoo.add(stranger), human, { things: [cart, bag] }), /no joint tail/);
  zoo.dispose();
  const { origin, drift, turn } = baked.clips.pull.place, spots = [human.bones.hand_r, human.bones.foot_l, cart, bag], from = new Matrix4(), to = new Matrix4();
  const wanted = [0, .25, .5, 11 / 12].map(t => {
    pull.pose(human, t);
    human.root.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    from.makeTranslation(-origin[0] - drift[0] * t, 0, -origin[1] - drift[1] * t);
    to.makeRotationY(member.heading + turn).setPosition(member.position).multiply(from);
    return [t, spots.map(o => o.getWorldPosition(new Vector3()).applyMatrix4(to))];
  });
  const release = crowd.promote(member, human, { things: [cart, bag] });
  solved = 0;
  for (const [t, places] of wanted) {
    look(crowd, 1 + t);
    assert.ok(member.hero.seat.visible);
    spots.forEach((o, i) => { const off = o.getWorldPosition(new Vector3()).distanceTo(places[i]); assert.ok(off < .001, `${o.name || 'thing'} is ${off} m off at ${t} s`); });
  }
  assert.equal(solved, 0);
  release();
  assert.ok(cart.parent === scene && bag.parent === human.bones.hand_l);
  crowd.dispose();
  human.dispose();
});

// Catches a plate that stays behind on the figure's root, and wheels that drag
// the frame round with them.
test('a chair, a rollator and a pram stay in one piece while their wheels turn', () => {
  const human = assembleHuman(syntheticHuman()), v = new Vector3(), w = new Vector3(), matrix = new Matrix4(), inThing = new Matrix4();
  for (const kind of ['wheelchair', 'rollator', 'pram']) {
    const thing = createAid(kind), position = new Vector3(0, 0, .9), quaternion = new Quaternion(), names = [], turning = [];
    thing.traverse(part => {
      if (/^(fixed|caster)_/.test(part.name)) turning.push(part);
      if (/^(fixed|caster)_(left|right)$/.test(part.name)) names.push(part.name);
    });
    assert.ok(names.length > 2);
    const roll = {
      duration: 1, frames: 8,
      pose(h, t) {
        nod.pose(h, t);
        moveAid(thing, { position, quaternion: quaternion.setFromAxisAngle(w.set(0, 1, 0), .3 * Math.sin(2 * Math.PI * t)), wheels: Object.fromEntries(names.map(name => [name, { spin: 9.4 * t, steer: .4 * Math.sin(2 * Math.PI * t) }])) });
      },
    };
    const { joints, levels: [level], clips: { roll: { data, frames, miss } } } = bakePerson(human, { levels: [{ triangles: 3500, texels: 256, reach: .03, samples: 1 }], clips: { roll }, things: [thing] });
    const own = joints.indexOf('thing_0'), at = (j, f) => matrix.set(...data.subarray(12 * (joints.length * f + j), 12 * (joints.length * f + j) + 12), 0, 0, 0, 1);
    // From the bake into the thing, whose frame has nothing that turns above the wheels.
    roll.pose(human, 0);
    thing.updateMatrixWorld(true);
    inThing.copy(thing.matrixWorld).invert().multiply(at(own, 0));
    const top = Math.max(...turning.map(part => new Box3().setFromObject(part).max.y)), box = new Box3();
    thing.position.set(0, 0, 0);
    thing.quaternion.identity();
    box.setFromObject(thing).expandByScalar(.01);
    // Both tyres must survive the cut to crowd size. A rotating hub alone
    // passes the joint checks below but leaves the chair floating on its forks.
    if (kind === 'wheelchair') {
      const { x, z, trail, r } = thing.userData.aid.wheels.casters;
      for (const side of [-1, 1]) {
        let low = Infinity;
        for (let i = 0; i < level.position.length; i += 3) {
          w.fromArray(level.position, i).applyMatrix4(inThing);
          if (Math.abs(w.x - side * x) < r / 2 && Math.abs(w.z - (z - trail)) < r / 2) low = Math.min(low, w.y);
        }
        assert.ok(Math.abs(low) < r / 3, `caster at x=${side * x} ends ${low} m above ground`);
      }
    }
    // A turn that the clip doesn't finish must not flatten a wheel where the round closes.
    for (let f = 0; f < frames; f++) joints.forEach((name, j) => { if (/^(thing|part)_/.test(name)) assert.ok(at(j, f).determinant() > .8, `${kind}: ${name} shrinks to ${matrix.determinant()} in frame ${f}`); });
    let above = 0, off = 0;
    for (let i = 0; i < level.position.length / 3; i++) {
      v.fromArray(level.position, 3 * i);
      if (!box.containsPoint(w.copy(v).applyMatrix4(inThing))) continue;
      const shares = [0, 1, 2, 3].map(k => [joints[level.joints[4 * i + k]], level.weights[4 * i + k]]).filter(([, share]) => share);
      for (const [name] of shares) assert.match(name, /^(thing|part|free)_/, kind + ' hangs on ' + name);
      if (w.y < top + .03) continue;
      above++;
      for (let f = 0; f < frames; f++) {
        const moved = new Vector3();
        for (let k = 0; k < 4; k++) if (level.weights[4 * i + k]) moved.addScaledVector(w.copy(v).applyMatrix4(at(level.joints[4 * i + k], f)), level.weights[4 * i + k] / 255);
        off = Math.max(off, moved.distanceTo(w.copy(v).applyMatrix4(at(own, f))));
      }
    }
    assert.ok(above > 50 && off < .003, `${kind}: ${above} points, up to ${off} m off`);
    assert.ok(miss[1] < .005, `${kind} is ${miss[1]} m off`);
    thing.userData.dispose();
  }
  human.dispose();
});

test('a clip that throws leaves the figure and its things where they were', () => {
  const human = assembleHuman(syntheticHuman()), cart = new Group().add(new Mesh(new BoxGeometry(.5, .6, .4), new MeshStandardMaterial()));
  cart.position.set(.5, .1, .4);
  human.setPose({ surfaceY: 0, joints: { elbow_l: { flex: 40 } } });
  human.root.updateMatrixWorld(true);
  const hand = human.bones.hand_l.getWorldPosition(new Vector3());
  let over = 0;
  const falls = { duration: 1, frames: 4, dispose: () => over++, pose(h, t) { nod.pose(h, t); cart.position.x = t; if (t > .4) throw new Error('fell over'); } };
  assert.throws(() => bakePerson(human, { levels: small, clips: { falls }, things: [cart] }), /fell over/);
  human.root.updateMatrixWorld(true);
  assert.deepEqual([...cart.position.toArray(), over], [.5, .1, .4, 1]);
  assert.ok(human.bones.hand_l.getWorldPosition(new Vector3()).distanceTo(hand) < 1e-6);
  human.dispose();
});

test('a figure that is moved by hand stands where its member does, and the member copies its pose', () => {
  const human = assembleHuman(syntheticHuman());
  human.setPose(openPose);
  const rest = human.bones.lowerarm_l.getWorldPosition(new Vector3()), baked = bakePerson(human, { levels: small, live: true }), crowd = createCrowd([baked], options), member = crowd.add(baked, { position: [1, 0, -3], heading: .7 });
  let flex = 0;
  // Whoever moves it has it somewhere else.
  crowd.promote(member, human, { read: () => { human.setPose({ surfaceY: 0, root: { x: 4, z: 2, yaw: 80 }, joints: { elbow_l: { flex } } }); return baked.read(); } });
  const arm = baked.joints.indexOf('lowerarm_l'), place = new Matrix4().makeRotationY(member.heading).setPosition(member.position), copies = [0, 90].map(angle => {
    flex = angle;
    look(crowd);
    const elbow = human.bones.lowerarm_l.getWorldPosition(new Vector3()), [a, b, c, x, d, e, f, y, g, h, i, z] = member.pose.slice(12 * arm);
    // The same joint of the double, from where it was in the bake.
    const double = rest.clone().applyMatrix4(new Matrix4().set(a, b, c, x, d, e, f, y, g, h, i, z, 0, 0, 0, 1)).applyMatrix4(place);
    assert.ok(member.hero.seat.visible && double.distanceTo(elbow) < .02, `${double.distanceTo(elbow)} m apart`);
    return [a, b, c, d, e, f, g, h, i];
  });
  assert.ok(Math.hypot(...copies[0].map((v, i) => v - copies[1][i])) > .8, 'the forearm turned');
  // Posed in its place in the crowd it finds the ground elsewhere every time.
  member.hero.release();
  member.hero = null;
  crowd.root.position.y = .3;
  crowd.root.scale.setScalar(1.2);
  crowd.promote(member, human, { read: baked.read });
  for (let f = 0; f < 30; f++) {
    human.setPose({ surfaceY: 0 });
    crowd.update(camera, f / 60, { height: 1080, wait: true });
  }
  assert.ok(Math.abs(human.root.position.y) < 1, `the figure drifted to ${human.root.position.y} m`);
  crowd.dispose();
  human.dispose();
});

test('every copy of a mesh and every one of its materials counts, wherever the copies go', () => {
  const human = assembleHuman(syntheticHuman()), paint = color => new MeshStandardMaterial({ color }), tray = new Group(), place = (x, y) => new Matrix4().makeTranslation(x, y, 0);
  // Two cups, one of them tinted, on a box with a red top and glass in one side.
  const cups = new InstancedMesh(new BoxGeometry(.1, .1, .1), paint('#808080'), 2), box = new Mesh(new BoxGeometry(.4, .1, .4), [paint('#0000ff'), new MeshStandardMaterial({ opacity: .1, transparent: true }), ...Array(4).fill(paint('#ff0000'))]);
  tray.position.set(3, 1, 0);
  [place(-.1, .1), place(.1, .1)].forEach((matrix, i) => { cups.setMatrixAt(i, matrix); cups.setColorAt(i, new Color(1, 1 - i, 1)); });
  tray.add(cups, box);
  tray.updateMatrixWorld(true);
  const soup = gather(human, [cups, box], [tray]), centre = id => {
    const at = new Vector3(), corners = [...soup.index].filter((_, k) => soup.part[Math.floor(k / 3)] === id);
    for (const v of corners) at.add(new Vector3().fromArray(soup.position, 3 * v));
    return at.divideScalar(corners.length).toArray().map(v => +v.toFixed(3));
  };
  assert.deepEqual([centre(0), centre(1)], [[2.9, 1.1, 0], [3.1, 1.1, 0]]);
  assert.ok(soup.parts[0].color[1] > .2 && soup.parts[1].color[1] === 0 && soup.parts[1].color[0] > .2, 'each copy keeps its tint');
  assert.equal(soup.parts.length, 2 + 5, 'the glass side is left out');
  assert.equal(soup.index.length, 3 * (12 + 12 + 10));
  assert.deepEqual(soup.parts[2].color, [0, 0, 1]);
  // A point on top of the second cup goes where that cup goes.
  const track = follow(soup, { position: new Float32Array([3.1, 1.15, 0]) }, new Float32Array([0, 1, 0]), createRays(soup));
  cups.setMatrixAt(1, place(.1, .3));
  assert.deepEqual([...track()].map(v => +v.toFixed(3)), [3.1, 1.35, 0]);
  human.dispose();
});

test('a surface painted by its shader brings its own colours, and glints hide nothing', () => {
  const painted = definePlugin({
    id: 'painted_hat',
    install({ addMesh, own }) {
      const box = new Mesh(own(new BoxGeometry(.3, .3, .3)), own(new MeshStandardMaterial({ name: 'Painted', color: '#ffffff' })));
      box.userData.colorAt = () => new Color('#ff2000');
      addMesh(box, { bone: 'head', space: 'template' });
      addMesh(new Mesh(own(new BoxGeometry(.302, .302, .302)), own(new MeshStandardMaterial({ name: 'Wet', color: '#000000', transparent: true, blending: AdditiveBlending }))), { bone: 'head', space: 'template' });
    },
  });
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [painted] }), { levels: [level] } = bakePerson(human, { levels: small });
  assert.ok(share(level, red) > .02);
  human.dispose();
});

test('a picture laid out by a second set of coordinates is read by that set', () => {
  // Red and white bands across the panel. The first set of coordinates sees one white texel.
  const map = Object.assign(new DataTexture(new Uint8Array([255, 0, 0, 255, 255, 255, 255, 255]), 1, 2), { channel: 1, needsUpdate: true });
  const banded = definePlugin({
    id: 'banded_hat',
    install({ addMesh, own }) {
      const geometry = own(new BoxGeometry(.3, .3, .3)), { uv } = geometry.attributes;
      geometry.setAttribute('uv1', uv.clone());
      uv.array.fill(.9);
      addMesh(new Mesh(geometry, own(new MeshStandardMaterial({ name: 'Banded', map }))), { bone: 'head', space: 'template' });
    },
  });
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [banded] }), person = bakePerson(human, { levels: small.slice(0, 1), clips: { nod } });
  const found = share(person.levels[0], red);
  assert.ok(found > .01, String(found));
  human.dispose();
});

// Catches the finish of a thin wire, such as the arm of a pair of glasses, that
// spreads over the hair and skin around it and blinks there like a mirror.
test('a wire of metal leaves the cloth around it dull', () => {
  const hat = (...metalness) => definePlugin({
    id: 'hat_with_a_wire',
    install({ addMesh, own }) {
      metalness.forEach((metalness, i) => addMesh(new Mesh(own(i ? new TorusGeometry(.16, .003, 6, 60).rotateX(1.2) : new SphereGeometry(.16, 40, 30)), own(new MeshStandardMaterial({ name: 'Hat_' + i, metalness, roughness: 1 - .8 * metalness }))), { bone: 'head', space: 'template' }));
    },
  });
  const [wired, tin] = [hat(0, 1), hat(1)].map(plugin => {
    const human = assembleHuman(syntheticHuman(), {}, { plugins: [plugin] }), { levels: [{ surface }] } = bakePerson(human, { levels: small.slice(0, 1) });
    human.dispose();
    return { metal: surface.filter((_, i) => i % 4 === 1) };
  });
  assert.ok(Math.max(...wired.metal) < 10, `metal up to ${Math.max(...wired.metal)} of 255`);
  assert.ok(tin.metal.filter(m => m > 250).length > 20, 'a hat of metal stays one');
});

// Catches hair in the colour of the ear or the cheek that it hangs behind.
test('a double shows what lies at its surface, and not what faces that from a few millimetres away', () => {
  const root = new Group(), bones = [root.add(new Bone()).children[0]], sheet = (color, z, turn, side = FrontSide) => root.add(new Mesh(new PlaneGeometry(.1, .1).rotateY(turn).translate(0, 0, z), new MeshStandardMaterial({ color, side }))).children.at(-1);
  const hair = sheet('#ff0000', 0, 0, DoubleSide), ear = sheet('#00ff00', .012, Math.PI), sleeve = sheet('#0000ff', .012, 0), { attributes: { position, normal, uv }, index } = new PlaneGeometry(.08, .08).translate(0, 0, .003);
  const seen = (...meshes) => {
    const soup = gather({ root, skeleton: { bones } }, meshes), { color } = bakeAtlas({ position: position.array, uv: uv.array, index: index.array, metres: .02 }, normal.array, soup, createRays(soup), stopper(soup), 4);
    return Array.from(color.subarray(0, 3), Math.round).join();
  };
  assert.equal(seen(hair, ear), '1,0,0', 'the ear is painted on the hair behind it');
  assert.equal(seen(hair, sleeve), '0,0,1', 'a sleeve that lies a little farther out than the double is lost');
});

test('hair finer than a texel comes out as its average, so it never glitters', () => {
  // Light and dark strands a millimetre wide, side by side, with gaps that hold another colour.
  const wide = 256, tone = [[255, 0, 0, 255], [20, 0, 0, 255], [0, 255, 0, 0]], map = Object.assign(new DataTexture(Uint8Array.from({ length: 4 * wide * wide }, (_, i) => tone[(i >> 2) % wide % 3][i & 3]), wide, wide), { needsUpdate: true });
  const wig = definePlugin({
    id: 'wig',
    install({ addMesh, own }) {
      for (const size of [.3, .298, .296]) addMesh(new Mesh(own(new BoxGeometry(size, size, size)), own(new MeshStandardMaterial({ name: 'Wig', map, alphaTest: .5, side: DoubleSide }))), { bone: 'head', space: 'template' });
    },
  });
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [wig] }), rgba = texels(bakePerson(human, { levels: small }).levels[0]), reds = [];
  human.dispose();
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i] > 30 && rgba[i + 1] < 12 && rgba[i + 2] < 12) reds.push(rgba[i]);
  // The darkest and lightest tenth hold the undersides and the edges.
  const [dark, light] = [.1, .9].map(at => reds.sort((a, b) => a - b)[Math.floor(at * reds.length)]);
  assert.ok(reds.length > 1000 && light - dark < 40, `${reds.length} texels from ${dark} to ${light}`);
});

test('hair that lies on the back comes away from it when the head bows', () => {
  // A curtain of hair a few millimetres behind the back.
  const curtain = definePlugin({
    id: 'curtain',
    install({ addMesh, own }) {
      addMesh(new Mesh(own(new BoxGeometry(.12, .4, .01, 6, 20, 1).translate(0, 1.48, -.138)), own(new MeshStandardMaterial({ name: 'Hair_curtain', color: '#ff2000' }))), { bone: 'head', space: 'template' });
    },
  });
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [curtain] }), bow = { duration: 1, frames: 2, pose: (figure, t) => figure.setPose({ surfaceY: 0, joints: { head: { pitch: t ? 40 : 0 } } }) };
  const { levels: [{ position, index, joints, weights }], clips } = bakePerson(human, { levels: small, clips: { bow } }), size = clips.bow.data.length / 2;
  const at = (frame, v) => [0, 1, 2].map(row => [0, 1, 2, 3].reduce((sum, k) => sum + weights[4 * v + k] / 255 * [0, 1, 2, 3].reduce((all, c) => all + clips.bow.data[frame * size + 12 * joints[4 * v + k] + 4 * row + c] * (c < 3 ? position[3 * v + c] : 1), 0), 0));
  const long = (frame, a, b) => Math.hypot(...at(frame, a).map((x, k) => x - at(frame, b)[k]));
  let most = 0, swung = 0;
  for (let k = 0; k < index.length; k++) {
    const [a, b] = [index[k], index[k % 3 === 2 ? k - 2 : k + 1]];
    // The neck does stretch.
    if (Math.max(position[3 * a + 1], position[3 * b + 1]) < 1.42) most = Math.max(most, long(1, a, b) - long(0, a, b));
  }
  for (let v = 0; v < position.length / 3; v++) if (position[3 * v + 2] < -.13) swung = Math.max(swung, Math.hypot(...at(1, v).map((x, k) => x - at(0, v)[k])));
  assert.ok(swung > .1, `the hair swings ${swung} m`);
  assert.ok(most < .01, `and stretches what it lay on by ${most} m`);
  human.dispose();
});

test('a back stays whole behind the hair that covers it', () => {
  // From the side one sees in between once the hair swings.
  const back = new BoxGeometry(.3, .5, .1).translate(0, .5, 0), curtain = new BoxGeometry(.24, .4, .01).translate(0, .5, -.06), position = [], index = [];
  for (const g of [back, curtain]) { const from = position.length / 3; position.push(...g.attributes.position.array); index.push(...Array.from(g.index.array, v => v + from)); }
  const soup = { position: Float32Array.from(position), index: Uint32Array.from(index), part: Uint8Array.from({ length: index.length / 3 }, (_, t) => +(t >= back.index.count / 3)), get layer() { return this.part; }, parts: [{}, {}] };
  const mesh = shell(soup, createRays(soup), () => true, { size: .006 }), { position: p, layer } = mesh;
  let area = 0;
  for (let k = 0; k < mesh.index.length; k += 3) {
    const [a, b, c] = mesh.index.subarray(k, k + 3);
    if (!layer[a] && p[3 * a + 2] < -.04) area += Math.abs((p[3 * b] - p[3 * a]) * (p[3 * c + 1] - p[3 * a + 1]) - (p[3 * c] - p[3 * a]) * (p[3 * b + 1] - p[3 * a + 1])) / 2;
  }
  assert.ok(area > .95 * .3 * .5, `${area} of .15 square metres`);
});

test('the ends of locks close over the hood that they lie on', () => {
  // Two locks 2 cm apart, 1 cm from a hood. A wedge of hood between them is
  // larger than any that the strands leave open.
  const hood = new BoxGeometry(.3, .5, .1).translate(0, .5, 0), locks = [-1, 1].map(side => new BoxGeometry(.1, .4, .01).translate(.06 * side, .5, -.065)), position = [], index = [];
  for (const g of [hood, ...locks]) { const from = position.length / 3; position.push(...g.attributes.position.array); index.push(...Array.from(g.index.array, v => v + from)); }
  const soup = { position: Float32Array.from(position), index: Uint32Array.from(index), part: Uint8Array.from({ length: index.length / 3 }, (_, t) => +(t >= hood.index.count / 3)), get layer() { return this.part; }, parts: [{}, {}] };
  const mesh = shell(soup, createRays(soup), () => true, { size: .008 }), hair = { position: mesh.position, index: mesh.index.filter((_, k) => mesh.layer[mesh.index[k - k % 3]]), part: new Uint8Array(mesh.index.length / 3), parts: [{}] }, rays = createRays(hair);
  for (let y = .34; y < .66; y += .02) for (const x of [-.005, .005]) assert.ok(rays.cast(x, y, -.2, 0, 0, 1, .2, () => true), `hood at ${[x, y]}`);
  assert.ok(!rays.cast(.13, .5, -.2, 0, 0, 1, .2, () => true), 'and beside them it shows');
});

test('dark colours keep their tone in the atlas', () => {
  const size = 16, count = size * size, linear = v => (v / 255 <= .04045 ? v / 255 / 12.92 : ((v / 255 + .055) / 1.055) ** 2.4);
  for (const tone of [[35, 39, 46], [22, 26, 24], [58, 40, 36], [124, 138, 74]]) {
    const color = Float32Array.from({ length: 3 * count }, (_, i) => linear(tone[i % 3])), rgba = decodeBlocks(compress({ color, bump: new Float32Array(2 * count), hit: new Uint8Array(count).fill(2) }, size).color[0], size, 3);
    tone.forEach((v, k) => assert.ok(Math.abs(rgba[k] - v) <= 2, `${tone} became ${rgba.slice(0, 3)}`));
  }
});

test('what lies behind shows through soft things as much as they are clear', () => {
  // The same clearness for all of it, or from vertex to vertex as in the roots
  // of hair, with a blend of both for tools that can't mix.
  const pane = (opacity, thins) => definePlugin({
    id: 'pane_' + 100 * opacity,
    install({ addMesh, own }) {
      const box = own(new BoxGeometry(.4, .4, .4));
      addMesh(new Mesh(box, own(new MeshStandardMaterial({ name: 'Crate', color: '#ff2000' }))), { bone: 'head', space: 'template' });
      const cover = own(new BoxGeometry(.404, .404, .404)), layer = new Mesh(cover, own(new MeshStandardMaterial({ name: 'Pane', color: '#000000', opacity: thins ? 1 : opacity, transparent: true, vertexColors: thins })));
      if (thins) {
        cover.setAttribute('color', new Float32BufferAttribute(Array.from({ length: cover.attributes.position.count }, () => [1, 1, 1, opacity]).flat(), 4));
        layer.userData.colorAt = () => new Color('#ff2000').multiplyScalar(1 - opacity);
      }
      addMesh(layer, { bone: 'head', space: 'template' });
    },
  });
  const mean = (opacity, thins) => {
    const human = assembleHuman(syntheticHuman(), {}, { plugins: [pane(opacity, thins)] }), { levels: [level] } = bakePerson(human, { levels: small });
    human.dispose();
    const rgba = texels(level), reds = [];
    for (let i = 0; i < rgba.length; i += 4) if (rgba[i] > 60 && rgba[i + 1] < .5 * rgba[i]) reds.push((rgba[i] / 255) ** 2.2);
    return reds.reduce((sum, v) => sum + v, 0) / reds.length;
  };
  // As on a page, which mixes display values.
  for (const [opacity, thins] of [[.5, false], [.25, false], [.5, true], [.25, true]]) {
    const seen = mean(opacity, thins);
    assert.ok(Math.abs(seen - (1 - opacity) ** 2.2) < .1, `${opacity} ${thins}: ${seen}`);
  }
});

test('meshes full of holes still come down to size', () => {
  const plane = new PlaneGeometry(1, 1, 60, 60), index = [];
  for (let k = 0; k < plane.index.count; k += 6) if (Math.floor(k / 6) % 2 || Math.floor(k / 360) % 2) index.push(...plane.index.array.slice(k, k + 6));
  const light = simplify({ position: plane.attributes.position.array, index: Uint32Array.from(index) }, 120);
  assert.ok(light.index.length / 3 <= 120 && light.index.length / 3 > 60, light.index.length / 3 + ' triangles');
  assert.ok(light.into.every(v => v < light.position.length / 3));
});

test('a strap that is straight now keeps the points with which it bends round a belly later', () => {
  // The strap of a bag had three points between shoulder and hip, as it hangs
  // straight in the first pose, and went through the dress in every other.
  const position = [], index = [], bent = [], grid = (wide, high, at, later) => {
    const from = position.length / 3;
    for (let j = 0; j <= high; j++) for (let i = 0; i <= wide; i++) { position.push(...at(i / wide, j / high)); bent.push(...later(i / wide, j / high)); }
    for (let j = 0; j < high; j++) for (let i = 0; i < wide; i++) { const a = from + j * (wide + 1) + i, b = a + 1, c = a + wide + 1; index.push(a, b, c, b, c + 1, c); }
  }, belly = y => .1 * Math.sin(Math.PI * y);
  grid(2, 60, (x, y) => [.02 * x, y, 0], (x, y) => [.02 * x, y, belly(y)]);
  const strap = position.length / 3, dress = (x, y) => [x, y, .02 * Math.sin(20 * x) * Math.sin(20 * y) - .1];
  grid(40, 40, dress, () => [NaN, NaN, NaN]);
  const most = poses => {
    const light = simplify({ position: Float32Array.from(position), index: Uint32Array.from(index), poses }, 500), heights = [...new Set(light.into.slice(0, strap))].map(v => light.position[3 * v + 1]).sort((a, b) => a - b);
    return Math.max(...heights.slice(1).map((y, k) => Math.abs(belly((y + heights[k]) / 2) - (belly(y) + belly(heights[k])) / 2)));
  }, off = most([Float32Array.from(bent)]);
  assert.ok(off < .006, `the strap goes ${off} m into the belly, or ${most([])} m without the other pose`);
});

test('a pocket that sinks into the coat it is sewn to leaves no hole there', () => {
  // A wall of 8 by 8 with a panel 2 cm before it, sewn on at the top and sides.
  const position = [], index = [], id = (i, j) => 9 * j + i, front = new Map();
  for (let j = 0; j < 9; j++) for (let i = 0; i < 9; i++) position.push(i / 8, j / 8, 0);
  const panel = (i, j) => {
    if (i === 3 || i === 5 || j === 5) return id(i, j);
    if (!front.has(id(i, j))) {
      front.set(id(i, j), position.length / 3);
      position.push(i / 8, j / 8, .02);
    }
    return front.get(id(i, j));
  }, square = (at, i, j) => index.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    square(id, i, j);
    if (i > 2 && i < 5 && j > 2 && j < 5) square(panel, i, j);
  }
  const light = simplify({ position: Float32Array.from(position), index: Uint32Array.from(index) }, 6), mesh = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial());
  mesh.geometry.setAttribute('position', new Float32BufferAttribute(light.position, 3)).setIndex([...light.index]).computeBoundingSphere();
  const rays = new Raycaster(), gaps = [];
  for (let y = .05; y < 1; y += .1) for (let x = .06; x < 1; x += .1) {
    rays.set(new Vector3(x, y, 1), new Vector3(0, 0, -1));
    if (!rays.intersectObject(mesh).length) gaps.push(`${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  assert.deepEqual(gaps, [], light.index.length / 3 + ' triangles');
});

test('rings and spokes of a wheel give up their triangles before the person beside them does', () => {
  const position = [], index = [], add = geometry => {
    const { attributes, index: { array } } = mergeVertices(geometry.deleteAttribute('normal').deleteAttribute('uv'), 1e-5), first = position.length / 3;
    position.push(...attributes.position.array);
    index.push(...Array.from(array, v => first + v));
  };
  add(new SphereGeometry(.5, 32, 24));
  const body = position.length / 3;
  for (let k = 0; k < 40; k++) add(new TorusGeometry(.3, .004, 6, 20).translate(1.5, 0, .02 * k));
  const light = simplify({ position: Float32Array.from(position), index: Uint32Array.from(index) }, 300), kept = new Set(light.into.slice(0, body).filter(v => v >= 0));
  let volume = 0;
  for (let k = 0; k < light.index.length; k += 3) if (light.index.slice(k, k + 3).every(v => kept.has(v))) {
    const [a, b, c] = [0, 1, 2].map(j => new Vector3().fromArray(light.position, 3 * light.index[k + j]));
    volume += a.dot(b.cross(c)) / 6;
  }
  assert.ok(light.index.length / 3 <= 300 && volume > .9 * Math.PI / 6, `${light.index.length / 3} triangles, volume ${volume}`);
});

const people = (() => {
  const human = assembleHuman(syntheticHuman()), one = bakePerson(human, { levels: small, clips: { nod }, name: 'a' });
  human.dispose();
  return [one, { ...one, name: 'b' }, { ...one, name: 'c' }];
})();
const camera = new PerspectiveCamera(40, 16 / 9, .1, 200);
camera.position.set(0, 1.5, 0);
camera.lookAt(0, 1, -10);
const options = { switches: [200], slots: [2], members: 8 };
const look = (crowd, seconds = .3) => {
  crowd.update(camera, seconds, { height: 1080, wait: true });
  return crowd.root.children.filter(mesh => mesh.isBatchedMesh).map(mesh => crowd.members.map(({ id }) => (mesh.getVisibleAt(id) ? mesh.getGeometryIdAt(id) >= 0 : null)));
};

test('levels follow the size on screen alone, whatever came before', () => {
  const crowd = createCrowd(people, options), member = crowd.add(people[0]), other = createCrowd(people, options), lone = other.add(people[0]);
  const levels = [];
  for (const z of [-3, -40, -8, -11, -10.4, -60, -9.6, -3]) {
    member.position.set(0, 0, z);
    look(crowd);
  }
  for (let z = -4; z > -20; z -= .25) {
    member.position.set(0, 0, z);
    lone.position.set(0, 0, z);
    assert.deepEqual(look(crowd), look(other), 'at ' + z);
    levels.push(member.level);
  }
  assert.ok(levels.every((level, i) => !i || level >= levels[i - 1]) && levels[0] === 0 && levels.at(-1) === 1);
  assert.ok(levels.filter(level => level % 1).length > 2, 'levels blend over a stretch, they do not jump');
  // Nobody is drawn behind the camera, and shadows still reach into view.
  member.position.set(0, 0, 9);
  crowd.update(camera, 0, { height: 1080, wait: true });
  assert.equal(crowd.stats.shown.reduce((a, b) => a + b), 0);
  crowd.dispose();
  other.dispose();
});

test('when too many people are close, the largest on screen keep the fine level', () => {
  const crowd = createCrowd(people, options);
  people.forEach((person, i) => crowd.add(person, { position: [i - 1, 0, -4 - i] }));
  look(crowd);
  assert.deepEqual(crowd.members.map(({ level }) => level === 0), [true, true, false]);
  assert.equal(crowd.stats.shown[0], 2);
  assert.throws(() => { for (let i = 0; i < 9; i++) crowd.add(people[0]); }, /room for 8/);
  crowd.dispose();
});

test('a different hair silhouette cannot pop in as a member approaches', t => {
  const base = syntheticHuman(), bare = assembleHuman(base), short = assembleHuman(base, { hair: 'short' });
  const people = unpackPeople(packPeople([bakePerson(short, { levels: small, clips: { nod } })]));
  const crowd = createCrowd(people, options), member = crowd.add(people[0]);
  const matching = assembleHuman(base, { hair: { id: 'short' } });
  t.after(() => { crowd.dispose(); bare.dispose(); short.dispose(); matching.dispose(); });
  assert.throws(() => crowd.promote(member, bare, { clips: { nod } }), /hair style.*short/);
  const release = crowd.promote(member, matching, { clips: { nod } });
  release();
});

test('a member who comes close becomes the full figure in the same pose', () => {
  const human = assembleHuman(syntheticHuman()), crowd = createCrowd(people, options), member = crowd.add(people[0], { position: [.5, 0, -30], heading: 1 }), away = human.root.parent;
  const casts = human.lod[0].map(mesh => mesh.castShadow), release = crowd.promote(member, human, { clips: { nod }, at: 420 }), { seat } = member.hero;
  look(crowd);
  assert.ok(!seat.visible && member.level === 1);
  const zoom = camera.projectionMatrix.elements[5] * 540, put = pixels => member.position.set(0, 0, -member.person.height * zoom / pixels);
  put(420);
  look(crowd, .3);
  assert.ok(seat.visible && crowd.stats.shown[0] === 1, 'both are there while one gives way to the other');
  put(700);
  look(crowd, .3);
  assert.ok(seat.visible && crowd.stats.shown[0] === 0);
  // Head and hands of the figure stand where the clip has the member's.
  human.root.updateWorldMatrix(true, true);
  const placed = ['head', 'hand_l'].map(name => human.bones[name].getWorldPosition(new Vector3()));
  const twin = assembleHuman(syntheticHuman());
  nod.pose(twin, .3);
  twin.root.updateMatrixWorld(true);
  const { origin, drift } = member.person.clips.nod.place;
  ['head', 'hand_l'].forEach((name, i) => {
    const p = twin.bones[name].getWorldPosition(new Vector3());
    p.set(p.x - origin[0] - .3 * drift[0], p.y, p.z - origin[1] - .3 * drift[1]).applyAxisAngle(new Vector3(0, 1, 0), member.heading + member.person.clips.nod.place.turn).add(member.position);
    assert.ok(p.distanceTo(placed[i]) < 1e-5, name);
  });
  release();
  assert.ok(human.root.parent === away && member.hero === null);
  assert.deepEqual(human.lod[0].map(mesh => mesh.castShadow), casts);
  for (const thing of [human, twin, crowd]) thing.dispose();
});

// Thirty meshes for one shadow cost more than the figure itself.
test('the double casts the shadow of its full figure until that fills the picture', () => {
  const human = assembleHuman(syntheticHuman()), crowd = createCrowd(people, { ...options, shadows: true }), member = crowd.add(people[0]), shade = crowd.root.children.find(mesh => mesh.name === 'Crowd_shadow');
  crowd.promote(member, human, { clips: { nod }, at: 420 });
  const zoom = camera.projectionMatrix.elements[5] * 540, casts = pixels => {
    member.position.set(0, 0, -member.person.height * zoom / pixels);
    look(crowd, .3);
    const own = human.lod[0].filter(mesh => mesh.castShadow).length;
    assert.ok(!own || !shade.getVisibleAt(member.id), 'two shadows');
    return [own > 0, shade.getVisibleAt(member.id), member.level];
  };
  assert.deepEqual([300, 500, 620, 700].map(casts), [[false, true, 0], [false, true, -1], [false, true, -1], [true, false, -1]]);
  // It stands where the figure does.
  member.position.x = .2;
  casts(500);
  const place = new Matrix4();
  shade.getMatrixAt(member.id, place);
  assert.ok(new Vector3().setFromMatrixPosition(place).distanceTo(member.position) < 1e-5);
  crowd.dispose();
  human.dispose();
});

test('a head turns to what its member looks at, on the double and on the full figure alike', () => {
  const human = assembleHuman(syntheticHuman()), crowd = createCrowd(people, options), [member, near] = [0, 0].map(() => crowd.add(people[0], { position: [0, 0, -2], heading: .4 })), { person } = member, release = crowd.promote(near, human, { clips: { nod }, at: 420 });
  const image = crowd.root.children.find(mesh => mesh.name === 'Crowd_0').material, shader = { ...ShaderLib.physical, uniforms: {} };
  image.onBeforeCompile(shader);
  const { data } = shader.uniforms.crowdJoints.value.image, front = [0, .05, .12], ahead = new Matrix4();
  // The face, 12 cm before the head joint, and the left hand, at a frame of the
  // clip: between two of them a double takes the short way.
  const places = () => {
    look(crowd, .25);
    human.root.updateWorldMatrix(true, true);
    ahead.makeRotationY(member.heading).setPosition(member.position);
    return ['head', 'hand_l'].map((name, i) => {
      const { at, turn } = i ? { at: [.6, 1, 0], turn: null } : person.looks.head, point = new Vector3(...at).add(new Vector3(...i ? [0, 0, 0] : front)), o = 12 * person.joints.indexOf(name), m = data.subarray(o, o + 12);
      const double = new Vector3(...[0, 4, 8].map(r => m[r] * point.x + m[r + 1] * point.y + m[r + 2] * point.z + m[r + 3])).applyMatrix4(ahead);
      return { double, full: turn && human.bones.head.localToWorld(new Vector3(...front).applyQuaternion(new Quaternion(...turn).invert())) };
    });
  };
  const before = places();
  for (const aim of [new Vector3(1.5, 1.2, -.5), new Vector3(-2, 2.2, 0)]) {
    member.look = near.look = towards(member, aim);
    const [head, hand] = places(), eyes = member.position.clone().setY(.93 * person.height), way = head.double.clone().sub(before[0].double);
    assert.ok(head.double.distanceTo(head.full) < .005, `double and full figure ${head.double.distanceTo(head.full)} m apart`);
    assert.ok(way.length() > .03 && way.dot(aim.clone().sub(eyes)) > 0, 'the face comes round to what it looks at');
    assert.ok(hand.double.distanceTo(before[1].double) < 1e-9, 'and the hand stays');
  }
  // Nobody turns the head right round.
  assert.ok(Math.abs(towards(member, member.position.clone().add(new Vector3(-1, 1.5, -3)))[0]) <= 1.2);
  release();
  human.dispose();
  crowd.dispose();
});

test('people on their way glance about without a jerk, each in their own time', () => {
  const people = Array.from({ length: 40 }, (_, i) => Array.from({ length: 1200 }, (_, k) => glance(i, k / 60)[0]));
  // A quick turn of the head reaches some 200 degrees a second.
  const fastest = Math.max(...people.flatMap(turns => turns.slice(1).map((turn, k) => 60 * Math.abs(turn - turns[k]))));
  assert.ok(fastest < 3.6, `${fastest} rad/s`);
  const aside = people.map(turns => turns.filter(turn => Math.abs(turn) > .3).length / turns.length), mean = aside.reduce((sum, v) => sum + v) / 40;
  assert.ok(mean > .08 && mean < .35, `${mean} of the time to one side`);
  const together = Array.from({ length: 1200 }, (_, k) => people.filter(turns => turns[k] > .3).length);
  assert.ok(Math.max(...together) < 14, `${Math.max(...together)} of 40 look left at once`);
});

// How far the left hand moves from one picture to the next, in metres, over
// `seconds`. The hand sits on the last joint that has its name.
const strides = (crowd, member, moments, act = {}) => {
  const image = crowd.root.children.find(mesh => mesh.name === 'Crowd_0').material, places = [];
  const j = member.person.joints.indexOf('hand_l'), row = [0, 1, 2].map(r => 12 * j + 4 * r + 3), shader = { ...ShaderLib.physical, uniforms: {} };
  image.onBeforeCompile(shader);
  const { data } = shader.uniforms.crowdJoints.value.image, from = 3 * Math.max(...crowd.members.map(m => m.person.joints.length)) * 4 * member.id;
  for (const t of moments) {
    act[t]?.();
    crowd.update(camera, t, { height: 1080 });
    places.push(new Vector3(...row.map(k => data[from + k])));
  }
  return places.slice(1).map((p, i) => p.distanceTo(places[i]));
};

test('changing the rate or the clip an hour in does not make anybody jump', () => {
  const human = assembleHuman(syntheticHuman()), still = { ...nod, pose: h => h.setPose({ surfaceY: 0, joints: { elbow_l: { flex: 90 } } }) }, once = { ...nod, loop: false };
  const person = bakePerson(human, { levels: small, clips: { nod: { ...nod, pose: (h, t) => h.setPose({ surfaceY: 0, joints: { elbow_l: { flex: 45 + 45 * Math.sin(2 * Math.PI * t) } } }) }, still, once } });
  const crowd = createCrowd([person], options), member = crowd.add(person, { position: [0, 0, -5] }), moments = Array.from({ length: 120 }, (_, f) => 3600 + f / 60);
  const usual = Math.max(...strides(crowd, member, moments)), at = f => moments[f];
  const changed = strides(crowd, member, moments, { [at(20)]() { member.rate = 1.3; }, [at(50)]() { member.clip = 'still'; }, [at(90)]() { member.clip = 'nod'; } });
  assert.ok(usual > .002 && Math.max(...changed) < 2.5 * usual, `${Math.max(...changed)} m in one picture, ${usual} m as a rule`);
  // Anything that does not repeat starts from its beginning.
  member.clip = 'once';
  assert.ok(Math.max(...strides(crowd, member, [3602, 3602.1, 3602.2, 3602.3, 3602.4])) > .001);
  assert.throws(() => { member.clip = 'run'; }, /has no clip named run.*nod, still, once/);
  assert.throws(() => { member.rate = 'fast'; }, /number/);
  crowd.dispose();
  human.dispose();
});

test('while a figure takes over it is hidden in the part of a pixel that its double keeps, and nowhere else', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] }), crowd = createCrowd(people, { ...options, slots: [3, 3] }), member = crowd.add(people[0], { position: [0, 0, -3], heading: 1 }), groups = [];
  const release = crowd.promote(member, human, { clips: { nod }, at: 420 }), { seat } = member.hero, veil = seat.children.find(({ name }) => name === 'Crowd_veil'), { uniforms, fragmentShader } = veil.material;
  human.root.traverse(o => { if (o.isGroup) groups.push([o, o.renderOrder]); });
  const image = crowd.root.children.find(({ name }) => name === 'Crowd_0_fading').material, shader = { ...ShaderLib.physical, uniforms: {} };
  image.onBeforeCompile(shader);
  const order = /float partOfPixel[^}]*}/, share = () => Math.abs(shader.uniforms.crowdMembers.value.image.data[4 * member.id + 2]);
  assert.equal(shader.fragmentShader.match(order)[0], fragmentShader.match(order)[0], 'both go by the same order of pixels');
  // The GPU makes the same coverage only of the same alpha.
  assert.ok(image.alphaToCoverage && veil.material.alphaToCoverage && /gl_FragColor\.a = crowdPart;/.test(shader.fragmentShader));
  for (const [antialias, samples, target] of [[true, 4, null], [false, 1, null], [true, 1, { samples: 0 }], [false, 8, { samples: 8 }]]) {
    veil.onBeforeRender({ getRenderTarget: () => target, getContextAttributes: () => ({ antialias }) }, null, camera);
    assert.equal(uniforms.samplesOfPixel.value, samples);
  }
  // It stops as soon as the figure is a little larger than it has to be.
  member.position.set(0, 0, -member.person.height * camera.projectionMatrix.elements[5] * 540 / 425);
  const shares = [], point = new Vector3();
  for (let f = 0; f < 90; f++) {
    crowd.update(camera, f / 60, { height: 1080 });
    if (!seat.visible) continue;
    shares.push(crowd.stats.shown[0] ? uniforms.share.value : 0);
    if (!crowd.stats.shown[0]) continue;
    assert.ok(veil.visible && share() === uniforms.share.value || Math.abs(share() - uniforms.share.value) < 1e-6);
    assert.ok(groups.every(([group]) => group.renderOrder > veil.renderOrder && group.renderOrder === seat.renderOrder && group.renderOrder > 0), 'it comes after everything that stands before the veil');
    if (f % 20) continue;
    const { low, high } = uniforms;
    for (const mesh of human.lod[0]) for (let v = 0; v < mesh.geometry.attributes.position.count; v += 97) {
      mesh.getVertexPosition(v, point).applyMatrix4(mesh.matrixWorld);
      assert.ok(point.clone().clamp(low.value, high.value).equals(point), `${mesh.name} reaches out of the veil`);
    }
  }
  assert.ok(shares[0] > .95 && shares.slice(1).every((v, i) => shares[i] - v < .03) && shares.at(-1) === 0, shares.map(v => v.toFixed(2)).join(' '));
  assert.ok(!veil.visible && groups.every(([group, before]) => group.renderOrder === before));
  // A picture on its own may fall in the middle of it.
  crowd.update(camera, 2, { height: 1080, wait: true });
  assert.ok(veil.visible);
  // Nothing of it stays behind for the pictures after one that is too small.
  member.position.z *= 425 / 360;
  crowd.update(camera, 2.1, { height: 1080, wait: true });
  assert.ok(!member.hero.shown && !veil.visible && groups.every(([group, before]) => group.renderOrder === before));
  member.position.z *= 360 / 425;
  crowd.update(camera, 2.2, { height: 1080, wait: true });
  assert.ok(veil.visible);
  release();
  assert.ok(groups.every(([group, before]) => group.renderOrder === before));
  crowd.dispose();
  human.dispose();
});

// Catches people who dissolve while they walk past: because the veil of another
// figure reaches before them, because their double finds no place in the finest
// level or is not loaded yet, or because it walks beside its figure.
test('people who walk past together all keep one whole body while their figures take over', () => {
  const humans = [0, 1].map(() => assembleHuman(syntheticHuman())), nodding = { nod: { ...nod, frames: 20, settle: .2, steps: 10 } }, zoom = camera.projectionMatrix.elements[5] * 540;
  const person = bakePerson(humans[0], { levels: small, clips: nodding, name: 'a' }), two = [person, { ...person, name: 'b' }], rest = assembleHuman(syntheticHuman());
  // Where the joints were when the bake began.
  const [hips, head] = ['pelvis', 'head'].map(name => rest.bones[name].getWorldPosition(new Vector3())), points = [hips.sub(head).add(new Vector3(...person.looks.head.at)), new Vector3(...person.looks.head.at)];
  for (const wait of [false, true]) {
    const crowd = createCrowd(two, { ...options, slots: [1] }), shader = { ...ShaderLib.physical, uniforms: {} }, place = new Matrix4();
    crowd.root.children.find(({ name }) => name === 'Crowd_0').material.onBeforeCompile(shader);
    const { data } = shader.uniforms.crowdJoints.value.image;
    const members = humans.map((human, i) => {
      const member = crowd.add(two[i], { position: [0, 0, -5], heading: Math.PI / 2 });
      crowd.promote(member, human, { clips: nodding, at: 420 });
      return { member, human, veil: member.hero.seat.children.find(({ name }) => name === 'Crowd_veil') };
    });
    let together = 0;
    for (let f = 0; f < 150; f++) {
      // They come nearer as they go, the first one a little ahead.
      members.forEach(({ member }, i) => member.position.set(1.4 * f / 60 - 1.5 + .6 * i, 0, -member.person.height * zoom / (400 + 30 * f / 60 - 6 * i)));
      crowd.update(camera, f / 60, { height: 1080, wait });
      const fading = members.filter(({ member, veil }) => member.hero.seat.visible && veil.visible), share = ({ veil }) => veil.material.uniforms.share.value;
      assert.ok(crowd.stats.shown[0] + crowd.stats.shown[1] >= members.filter(({ member, veil }) => !member.hero.seat.visible || veil.visible).length, `picture ${f}: a double is missing`);
      if (fading.length === 2 && Math.abs(share(fading[0]) - share(fading[1])) > .01) together++;
      for (const one of fading) for (const other of fading) assert.ok(other.member.hero.seat.renderOrder >= one.member.hero.seat.renderOrder || share(other) <= share(one), `picture ${f}: a veil drawn before the figure hides ${share(other).toFixed(2)}, its double shows ${share(one).toFixed(2)}`);
      for (const { member, human } of fading) {
        assert.ok(human.lod[0].every(mesh => mesh.visible), `picture ${f}: part of the figure is missing`);
        human.root.updateWorldMatrix(true, true);
        place.makeRotationY(member.heading).setPosition(member.position);
        ['pelvis', 'head'].forEach((name, k) => {
          const { x, y, z } = points[k], o = 12 * (member.id * person.joints.length + person.joints.indexOf(name)), m = data.subarray(o, o + 12);
          const apart = new Vector3(...[0, 4, 8].map(r => m[r] * x + m[r + 1] * y + m[r + 2] * z + m[r + 3])).applyMatrix4(place).distanceTo(human.bones[name].getWorldPosition(new Vector3()));
          assert.ok(apart < .01, `picture ${f}: ${name} of the figure ${apart} m from that of its double`);
        });
      }
    }
    assert.ok(together > 20, `only ${together} pictures with both of them on their way`);
    crowd.dispose();
  }
  // Somebody nearer is loaded first.
  const crowd = createCrowd(two, { ...options, loads: 1 }), member = crowd.add(person, { position: [0, 0, -3] });
  crowd.add(two[1], { position: [1, 0, -2.5] });
  crowd.promote(member, humans[0], { clips: { nod }, at: 420 });
  const { seat } = member.hero, veil = seat.children.find(({ name }) => name === 'Crowd_veil');
  for (let f = 0; f < 4; f++) {
    const { shown } = crowd.update(camera, f / 60, { height: 1080 });
    if (seat.visible) assert.ok(shown[0] + shown[1] === 2 || !veil.visible, `picture ${f}: neither double nor figure is whole`);
    else assert.equal(f, 0);
  }
  crowd.dispose();
  for (const human of [...humans, rest]) human.dispose();
});

test('a figure gets ready behind its double in a few pictures, and keeps moving when the clip starts over', () => {
  const human = assembleHuman(syntheticHuman()), crowd = createCrowd(people, options), member = crowd.add(people[0], { position: [0, 0, -2.5] });
  // The skin of the hands is most of a step, so it waits until somebody sees it.
  const [hand] = human.lod[0].filter(({ geometry }) => geometry?.userData.rounded), idle = [];
  let steps = 0;
  const release = crowd.promote(member, human, { clips: { nod: { ...nod, settle: 1, pose(h, t) { steps++; idle.push(hand.userData.stillness === Infinity); nod.pose(h, t); } } }, at: 420 }), { seat } = member.hero, seen = [];
  let before = 0;
  for (let f = 0; f < 200; f++) {
    steps = 0;
    crowd.update(camera, f / 60, { height: 1080 });
    if (!seat.visible) before += steps;
    else assert.ok(steps === 1 || seen.at(-1) < 0, `${steps} steps in picture ${f}`);
    assert.ok(seat.visible || crowd.stats.shown[0] === 1, 'nobody is missing');
    seen.push(seat.visible ? 1 - crowd.stats.shown[0] : -1);
  }
  // Not before it has swung for a second as its double does, but sooner than
  // that takes. Then a second of both.
  const first = seen.findIndex(v => v >= 0);
  assert.ok(first < 59 && seen.indexOf(1) - first > 50 && seen.slice(125).every(v => v === 1), seen.join(' '));
  assert.ok(before > 40, `${before} steps before it shows`);
  const looks = idle.indexOf(false);
  assert.ok(looks >= before - 1 && !idle.slice(looks).some(Boolean), idle.map(Number).join(''));
  // Longer steps would throw cloth and hair further, so it takes two of them.
  const count = [1 / 30, 1 / 20, 1 / 12].map(later => { steps = 0; crowd.update(camera, 199 / 60 + later, { height: 1080 }); return steps; });
  assert.deepEqual(count, [2, 1, 2]);
  // Out of view nothing is worked out, and back in view the figure is there.
  member.position.set(0, 0, 3);
  steps = 0;
  for (let f = 205; f < 260; f++) crowd.update(camera, f / 60, { height: 1080 });
  assert.ok(steps === 0 && !seat.visible);
  member.position.set(0, 0, -2.5);
  crowd.update(camera, 5, { height: 1080 });
  assert.ok(steps === 1 && seat.visible && crowd.stats.shown[0] === 0);
  // A film picture is exact at once.
  release();
  crowd.promote(member, human, { clips: { nod: { ...nod, settle: 1 } }, at: 420 });
  crowd.update(camera, 9, { height: 1080, wait: true });
  assert.ok(member.hero.seat.visible && crowd.stats.shown[0] === 0);
  crowd.dispose();
  human.dispose();
});

// All at once, a group that comes near would hold a picture up for as long as
// everybody in it needs.
test('figures that come near together get ready one after the other', () => {
  const crowd = createCrowd(people, options), steps = [0, 0], humans = [0, 1].map(() => assembleHuman(syntheticHuman())), members = humans.map((human, i) => {
    const member = crowd.add(people[0], { position: [i - .5, 0, -2.5 - i / 10] });
    crowd.promote(member, human, { at: 420, clips: { nod: { ...nod, settle: 1, pose(h, t) {
      steps[i]++;
      nod.pose(h, t);
      for (const until = performance.now() + 1; performance.now() < until;);
    } } } });
    return member;
  });
  let both = 0;
  for (let f = 0; members.some(({ hero }) => !hero.shown); f++) {
    assert.ok(f < 200, 'they never get ready');
    steps.fill(0);
    crowd.update(camera, f / 60, { height: 1080 });
    assert.ok(Math.max(...steps) < 8, `${steps} steps in picture ${f}`);
    both += Math.min(...steps) > 1;
  }
  assert.equal(both, 0);
  crowd.dispose();
  for (const human of humans) human.dispose();
});

test('a tape shows between its samples what the solver wrote, late starters included', () => {
  const mesh = new Mesh(new PlaneGeometry(1, 1)), other = new Mesh(new PlaneGeometry(1, 1)), { position } = mesh.geometry.attributes, rest = position.array.slice(), tapes = createTapes([mesh, other]), tape = tapes.tape(8);
  const solve = at => {
    position.array.set(rest);
    position.array[0] += Math.sin(2 * Math.PI * at);
    if (at > .5) position.array[10] -= Math.sin(2 * Math.PI * at);
    position.needsUpdate = true;
  };
  for (let i = 0; !tape.full; i++) {
    assert.ok(i < 30);
    solve(i * .13 % 1);
    tape.record(i * .13 % 1);
  }
  for (const at of [.02, .3, .77, .99]) {
    solve(at);
    const want = position.array.slice(), near = (share, to) => position.array.every((v, i) => Math.abs(v - to(want[i], i)) < .1 * share + 1e-6);
    position.array.fill(9);
    for (let i = 0; i < rest.length; i++) if (i > 2 && (i < 9 || i > 11)) position.array[i] = rest[i];
    const own = position.array.slice();
    tapes.play([{ tape, at, share: 1 }]);
    assert.ok(near(1, v => v), `at ${at}`);
    // Half of it, over cloth that is solved.
    position.array.set(rest);
    tapes.play([{ tape, at, share: .5 }]);
    assert.ok(near(.5, (v, i) => (v + rest[i]) / 2));
    tapes.restore();
    assert.deepEqual(position.array, own, 'the solver finds its own cloth again');
  }
  assert.equal(other.geometry.attributes.position.version, 0, 'what stays still is not sent again');
});

let skirted;
const inSkirt = () => skirted ??= assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] });

test('a full figure that brings its cloth from the bake never solves it, and hangs as if it had', () => {
  const human = inSkirt(), swing = { duration: 1, settle: .4, steps: 20, pose: (h, t) => h.setPose({ surfaceY: 0, joints: { hip_l: { raise: 30 * Math.sin(2 * Math.PI * t) }, hip_r: { raise: -30 * Math.sin(2 * Math.PI * t) } } }) };
  const [person] = unpackPeople(packPeople([bakePerson(human, { levels: small.slice(1), clips: { swing }, cloth: true })])), skirt = human.lod[0].find(mesh => /^Garment_bottom/.test(mesh.material.name));
  const far = (a, b) => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0), hangs = person => {
    const crowd = createCrowd([person], options), member = crowd.add(person, { position: [0, 0, -2.5], clip: 'swing' }), release = crowd.promote(member, human, { at: 420 }), seen = [.31, .33, .62].map(t => {
      crowd.update(camera, t, { height: 1080, wait: true });
      return drawn(skirt);
    }), { version } = skirt.geometry.attributes.position;
    for (let f = 0; person.cloth && f < 60; f++) {
      crowd.update(camera, 2 + f / 60, { height: 1080 });
      assert.ok(!member.hero.waits, `picture ${f} has cloth to solve`);
    }
    if (person.cloth) assert.equal(skirt.geometry.attributes.position.version, version, 'cloth from the bake is sent only once');
    assert.ok(member.hero.shown);
    release();
    crowd.dispose();
    return seen;
  };
  human.setPose({ surfaceY: 0 });
  const before = drawn(skirt), { material } = skirt, [first, second, third] = hangs(person);
  assert.ok(far(drawn(skirt), before) < 1e-6 && skirt.material === material && !skirt.customDepthMaterial, 'the figure gets its own cloth back');
  assert.ok(far(first, second) > .002 && far(first, third) > .02, `${far(first, second)} m in a fiftieth of a second`);
  hangs({ ...person, cloth: undefined }).forEach((solved, i) => assert.ok(far([first, second, third][i], solved) < .008, `${far([first, second, third][i], solved)} m from the solved cloth`));
});

test('the light meshes of a full figure keep swinging once their cloth is shown again', () => {
  const human = inSkirt(), crowd = createCrowd(people, options), member = crowd.add(people[0], { position: [0, 0, -2.5] });
  const stride = { ...nod, settle: .2, pose: (h, t) => h.setPose({ surfaceY: 0, joints: { hip_l: { raise: 30 * Math.sin(2 * Math.PI * t) }, hip_r: { raise: -30 * Math.sin(2 * Math.PI * t) } } }) };
  crowd.promote(member, human, { clips: { nod: stride } });
  const run = (from, to) => { for (let f = from; f < to; f++) crowd.update(camera, f / 60, { height: 1080 }); };
  const moved = level => {
    const { position } = human.lod[level].find(mesh => /^Garment_/.test(mesh.material.name)).geometry.attributes, before = position.array.slice();
    return () => position.array.reduce((most, v, i) => Math.max(most, Math.abs(v - before[i])), 0);
  };
  for (const [level, start] of [[0, 0], [1, 200]]) {
    human.setLOD(level);
    run(start, start + 180);
    assert.ok(!member.hero.waits, 'one round of it is known');
    const far = moved(level);
    run(start + 180, start + 200);
    assert.ok(far() > .01, `level ${level}: the skirt moves ${far()} m in a third of a round`);
  }
  crowd.dispose();
});

test('cloth goes on swinging when the clock is set back, and in a clip of two frames', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] }), crowd = createCrowd(people, options), member = crowd.add(people[0], { position: [0, 0, -2.5] });
  const stride = { ...nod, frames: 2, settle: .2, pose: (h, t) => h.setPose({ surfaceY: 0, joints: { hip_l: { raise: 30 * Math.sin(2 * Math.PI * t) }, hip_r: { raise: -30 * Math.sin(2 * Math.PI * t) } } }) };
  crowd.promote(member, human, { clips: { nod: stride } });
  const { position } = human.lod[0].find(mesh => /^Garment_/.test(mesh.material.name)).geometry.attributes;
  const swing = (from, to) => {
    const before = position.array.slice();
    for (let f = from; f < to; f++) crowd.update(camera, f / 60, { height: 1080 });
    return position.array.reduce((most, v, i) => Math.max(most, Math.abs(v - before[i])), 0);
  };
  // Its cloth has to be known before anybody sees it swing.
  let f = 600;
  while (!member.hero.shown) swing(f, ++f);
  swing(0, 5);
  assert.ok(swing(5, 25) > .01, 'from ten seconds back to none');
  swing(25, 200);
  assert.ok(!member.hero.waits && swing(200, 220) > .01, 'once one round of it is known');
  crowd.dispose();
  human.dispose();
});

test('a figure that joins before the first picture goes to the GPU while it is far away', () => {
  const sent = [], renderer = { shadowMap: {}, getRenderTarget: () => null, setRenderTarget() {}, render() {}, compile: () => [], initTexture: texture => sent.push(texture), properties: { get: () => ({}) } };
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] }), crowd = createCrowd(people, options), member = crowd.add(people[0], { position: [0, 0, -60] });
  let poses = 0;
  crowd.promote(member, human, { clips: { nod: { ...nod, pose(h, t) { poses++; nod.pose(h, t); } } } });
  crowd.update(camera, 0, { height: 1080 });
  assert.equal(sent.length, 0);
  poses = 0;
  // The first picture tells the crowd what it is drawn with.
  const [{ geometry, material, onBeforeRender }] = crowd.root.children;
  onBeforeRender.call(crowd.root.children[0], renderer, null, camera, geometry, material);
  crowd.update(camera, .02, { height: 1080 });
  assert.ok(sent.length && !member.hero.shown && !member.hero.large, sent.length + ' textures');
  const { length } = sent;
  crowd.update(camera, .04, { height: 1080 });
  assert.equal(sent.length, length, 'once is enough');
  // The rest goes a little per picture, out of sight and without a pose.
  const { seat } = member.hero, head = new Vector3();
  let f = 3;
  for (; !member.hero.sent; f++) {
    assert.ok(f < 200);
    crowd.update(camera, f / 60, { height: 1080 });
    if (seat.visible) assert.ok(human.bones.head.getWorldPosition(head).distanceTo({ x: 0, y: people[0].height / 2, z: -60 }) < .003);
  }
  assert.ok(f > 5 && poses === 0 && !seat.visible, `${f} pictures, ${poses} poses`);
  member.position.set(0, 0, -2.5);
  // Its cloth gets ready in slices of time, so a busy machine needs more pictures.
  for (const from = f; f < from + 5 || !member.hero.shown && f < from + 60; f++) crowd.update(camera, f / 60, { height: 1080 });
  assert.ok(poses > 0 && member.hero.shown && sent.length === length, 'close by nothing is left to send');
  crowd.dispose();
  human.dispose();
});

// A page that draws until nothing is `loading` can open its curtain then: no
// picture waits for a shader afterwards, wherever the figures stand.
test('figures out of view go to the GPU, too, and the crowd says how many are left', () => {
  const renderer = { shadowMap: {}, getRenderTarget: () => null, setRenderTarget() {}, render() {}, compile: () => [], initTexture() {}, properties: { get: () => ({}) } };
  const crowd = createCrowd(people, options), humans = [0, 1, 2].map(() => assembleHuman(syntheticHuman()));
  const members = humans.map((human, i) => {
    const member = crowd.add(people[0], { position: [i, 0, [-60, 5, -3][i]] });
    crowd.promote(member, human, { clips: { nod } });
    return member;
  });
  const [{ geometry, material, onBeforeRender }] = crowd.root.children, counts = [crowd.update(camera, 0, { height: 1080 }).loading];
  onBeforeRender.call(crowd.root.children[0], renderer, null, camera, geometry, material);
  // The clock stands still behind a curtain.
  while (crowd.update(camera, 0, { height: 1080 }).loading) {
    assert.ok(counts.push(crowd.stats.loading) < 200, 'it never ends');
    const { hero: { seat, human } } = members[1];
    if (seat.visible) assert.ok(human.lod[0].every(mesh => !mesh.frustumCulled), 'nothing is left out that stands behind the camera');
  }
  assert.deepEqual([...new Set(counts)], [3, 2, 1]);
  assert.ok(members.every(({ hero }) => hero.sent && !hero.shown && !hero.seat.visible));
  crowd.dispose();
  for (const human of humans) human.dispose();
});

test('figures that share a geometry get ready without taking it from each other', () => {
  const renderer = { shadowMap: {}, getRenderTarget: () => null, setRenderTarget() {}, render() {}, compile: () => [], initTexture() {}, properties: { get: () => ({}) } }, drawn = [];
  const shared = new PlaneGeometry(1, 1, 4, 4), stage = { renderer, scene: null, camera: null, target: null }, [a, b] = [1, 2].map(() => new Mesh(shared, new MeshStandardMaterial()));
  // As the renderer goes about it, for the picture and for shadows.
  const draw = mesh => { for (const pass of ['Render', 'Shadow']) if (mesh.layers.mask) {
    mesh['onBefore' + pass]();
    drawn.push(Math.min(shared.index.count, shared.drawRange.count));
    mesh['onAfter' + pass]();
  } };
  const [first, second] = [sendAhead([a]), sendAhead([b])], both = () => { drawn.length = 0; draw(a); draw(b); return drawn.join(' '); };
  assert.equal(both(), '');
  while (!first.next(stage)) if (a.layers.mask) assert.equal(both(), '3 3', 'a triangle each time, so shaders are finished early');
  assert.equal(both(), '96 96', 'the first is whole while the second still waits');
  second.finish();
  assert.equal(both(), '96 96 96 96');
  assert.ok(!Object.hasOwn(a, 'onBeforeRender') && shared.drawRange.count === Infinity);
});

// Three.js asks for the shader of a shadow when it draws the first one, and the
// picture waits for it.
test('a figure asks for the shaders of its shadows ahead of time, too', () => {
  const asked = [], scene = new Scene(), material = new MeshStandardMaterial({ alphaTest: .4 }), mesh = new Mesh(new PlaneGeometry(1, 1), material), quiet = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial()), fog = scene.fog = new Fog('#fff');
  scene.add(...[new DirectionalLight(), new SpotLight(), new PointLight()].map(light => Object.assign(light, { castShadow: true })), new PointLight());
  mesh.castShadow = true;
  const renderer = { shadowMap: { enabled: true }, getRenderTarget: () => null, setRenderTarget(target) { this.target = target; }, render() {}, initTexture() {}, properties: { get: () => ({}) }, compile(object) {
    asked.push({ object, material: object.material, fog: scene.fog, target: this.target });
    return [object.material];
  } }, sender = sendAhead([mesh, quiet]);
  while (!sender.next({ renderer, scene, camera: null, target: null }));
  const shades = asked.filter(({ target }) => target);
  assert.deepEqual(shades.map(({ object, material: { type, side, alphaTest }, fog }) => [object === mesh, type, side, alphaTest, fog]), [[true, 'MeshDepthMaterial', BackSide, .4, null], [true, 'MeshDistanceMaterial', BackSide, .4, null]]);
  assert.ok(asked.filter(({ target }) => !target).every(({ material, fog: seen }) => material.isMeshStandardMaterial && seen === fog) && mesh.material === material && scene.fog === fog);
});

test('a figure keeps its shape, its seams and its rims with fewer triangles', () => {
  // A cup, open at the top, with a seam in its texture down one side.
  const { attributes: { position, normal, uv }, index } = new SphereGeometry(.1, 96, 64, 0, 2 * Math.PI, .8, Math.PI - .8), errors = [.0005, .002], lists = thin({ position: position.array, normal: normal.array, uv: uv.array, index: index.array }, errors);
  assert.ok(lists[0].length < .4 * index.count && lists[1].length < .4 * lists[0].length, lists.map(list => list.length / 3).join(' '));
  const rays = new Raycaster(), way = new Vector3();
  lists.forEach((list, l) => {
    const mesh = new Mesh(new BufferGeometry().setAttribute('position', position).setAttribute('uv', uv).setIndex([...list]), new MeshStandardMaterial({ side: DoubleSide }));
    let far = 0, print = 0, open = 0;
    // All round, down from just under the rim, whose corners have been cut.
    for (let i = 0; i < 2000; i++) {
      const u = i * .618034 % 1, y = .66 - 1.66 * (i + .5) / 2000, r = Math.sqrt(1 - y * y);
      rays.set(new Vector3(), way.set(-r * Math.cos(2 * Math.PI * u), y, r * Math.sin(2 * Math.PI * u)));
      const [hit] = rays.intersectObject(mesh);
      if (!hit) { open++; continue; }
      far = Math.max(far, Math.abs(hit.distance - .1));
      print = Math.max(print, Math.abs(hit.uv.x - u) * r);
    }
    assert.ok(!open && far < 3 * errors[l] && print < 8 * errors[l], `level ${l}: ${open} holes, ${far} m off, texture ${print} off`);
  });
});

test('a waistband painted from vertex to vertex keeps its edge with fewer triangles', () => {
  const { attributes: { position, normal, uv }, index } = new PlaneGeometry(1, 1, 60, 60), color = Float32Array.from({ length: 3 * position.count }, (_, i) => +(position.getX(Math.floor(i / 3)) > .001));
  const [list] = thin({ position: position.array, normal: normal.array, uv: uv.array.map(() => 0), color, index: index.array }, [.002]);
  let mixed = 0;
  for (let k = 0; k < list.length; k += 3) {
    const corners = [...list.subarray(k, k + 3)], x = corners.map(v => position.getX(v)), y = corners.map(v => position.getY(v));
    if (new Set(corners.map(v => color[3 * v])).size > 1) mixed += Math.abs((x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0])) / 2;
  }
  assert.ok(list.length < .1 * index.count && mixed < 1.2 / 60, `${list.length / 3} triangles, ${mixed} of the area between the colours`);
});

test('ripples finer than a pixel go before the shading of broad folds does', () => {
  const error = .0013, [fine, broad] = [.004, .08].map(wave => {
    const { attributes: { position, normal }, index } = new PlaneGeometry(.16, .16, 160, 160), lean = x => .3 * Math.sin(2 * Math.PI * x / wave);
    for (let v = 0; v < position.count; v++) normal.setXYZ(v, lean(position.getX(v)), lean(position.getY(v)), 1);
    const [list] = thin({ position: position.array, normal: normal.array, index: index.array }, [error]), triangle = new Triangle(), middle = new Vector3(), mean = new Vector3(), n = new Vector3();
    let off = 0, area = 0;
    for (let k = 0; k < list.length; k += 3) {
      const [a, b, c] = list.subarray(k, k + 3), size = triangle.setFromAttributeAndIndices(position, a, b, c).getArea();
      triangle.getMidpoint(middle);
      mean.setScalar(0);
      for (const v of [a, b, c]) mean.addScaledVector(n.fromBufferAttribute(normal, v), 1 / 3);
      off += size * ((mean.x - lean(middle.x)) ** 2 + (mean.y - lean(middle.y)) ** 2) / 2;
      area += size;
    }
    return { count: list.length / 3, off: Math.sqrt(off / area) };
  });
  assert.ok(fine.count < 8000 && broad.off < .12, JSON.stringify({ fine, broad }));
});

test('the triangles that are left come in an order that moves few vertices twice', () => {
  const { attributes: { position }, index } = new SphereGeometry(.1, 192, 128), lists = thin({ position: position.array, index: index.array }, [1e-7, .0001]);
  const turned = list => Array.from({ length: list.length / 3 }, (_, k) => { const t = [...list.subarray(3 * k, 3 * k + 3)], first = t.indexOf(Math.min(...t)); return [0, 1, 2].map(i => t[(first + i) % 3]).join(); }).sort();
  const whole = turned(index.array).filter(t => new Set(t.split(',').map(v => new Vector3().fromBufferAttribute(position, v).toArray().map(x => x.toFixed(6)).join())).size === 3);
  assert.deepEqual(turned(lists[0]), whole, 'every triangle once and none turned over');
  for (const list of lists) {
    const kept = [];
    let moves = 0;
    for (const v of list) if (!kept.includes(v)) {
      moves++;
      kept.push(v);
      if (kept.length > 32) kept.shift();
    }
    assert.ok(moves < .85 * list.length / 3, `${moves} vertices moved for ${list.length / 3} triangles`);
  }
});

test('meshes borrow a shorter list of triangles while they are drawn, and shadows a shorter one still', async () => {
  const geometry = new SphereGeometry(.1, 96, 64), { index } = geometry, seen = [], [a, b, eyes] = ['', '', 'Human_eyes'].map(name => new Mesh(geometry, new MeshStandardMaterial({ name })));
  a.onBeforeRender = () => seen.push('own');
  const own = a.onBeforeRender, [first, second, third] = [a, b, eyes].map(mesh => createDetail([mesh])), draw = (mesh, pass) => {
    mesh['onBefore' + pass]();
    const { count } = geometry.index;
    mesh['onAfter' + pass]();
    assert.equal(geometry.index, index);
    return count;
  };
  await Promise.all([first.ready, second.ready, third.ready]);
  first.fit(.0002);
  second.fit(.003);
  third.fit(.003);
  assert.equal(draw(eyes, 'Render'), index.count, 'pupils keep their shape');
  assert.equal(draw(a, 'Render'), index.count, 'close by it has them all');
  const [far, shade] = [draw(b, 'Render'), draw(a, 'Shadow')];
  assert.ok(far < .5 * index.count && shade < far, `${index.count / 3}, ${far / 3} and ${shade / 3} triangles`);
  first.dispose();
  second.dispose();
  assert.ok(a.onBeforeRender === own && seen.length === 1 && !Object.hasOwn(b, 'onBeforeRender') && !Object.hasOwn(a, 'onAfterShadow'));
});

// Otherwise the shirt sleeve comes out through the armpit of a lab coat, and
// stays there.
test('faces that a sleeve covers are drawn neither on a full figure nor on the ones of a crowd', async () => {
  for (const side of [FrontSide, DoubleSide]) {
    const geometry = new SphereGeometry(.1, 96, 64), { index, attributes: { position } } = geometry, shirt = new Mesh(geometry, new MeshStandardMaterial({ side })), kept = 3 * Math.floor(index.count / 6), low = v => position.getY(v) < -.01;
    geometry.setDrawRange(0, kept);
    assert.ok(!gather({ root: shirt, skeleton: { bones: [] } }, [shirt]).index.some(low), 'a covered face is baked');
    const detail = createDetail([shirt]);
    await detail.ready;
    detail.fit(.003);
    for (const pass of ['Render', 'Shadow']) {
      shirt['onBefore' + pass]({}, null, new PerspectiveCamera());
      const { drawRange: { start, count }, index: { array } } = geometry, drawn = Array.from(array.slice(start, start + count));
      shirt['onAfter' + pass]();
      assert.ok(drawn.length && drawn.length < .5 * kept, `${pass}: ${drawn.length / 3} of ${kept / 3} triangles`);
      assert.ok(!drawn.some(low), `${pass}: a covered face is drawn`);
      assert.deepEqual([geometry.index === index, geometry.drawRange.start, geometry.drawRange.count], [true, 0, kept], 'and the covered ones stay out of its own list');
    }
    detail.dispose();
  }
});

// Otherwise the inside of a coat's far side is shaded first and then covered.
test('the near side of clothes is drawn first, whichever way the figure and the camera turn', async () => {
  const geometry = new SphereGeometry(.2, 96, 64).translate(0, 1, 0), { index, attributes: { position } } = geometry, hip = new Bone(), body = new SkinnedMesh(geometry, new MeshStandardMaterial({ side: DoubleSide }));
  geometry.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(4 * position.count), 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array(4 * position.count).map((_, i) => +!(i % 4)), 4));
  hip.name = 'pelvis';
  body.add(hip).bind(new Skeleton([hip]));
  const detail = createDetail([body]), eye = new PerspectiveCamera(), at = new Vector3(), centre = new Vector3(0, 1, 0);
  await detail.ready;
  detail.fit(.0009);
  // The run of triangles that is drawn, each by its corners.
  const run = (pass, ...given) => {
    body['onBefore' + pass](...given);
    const { drawRange: { start, count }, index: { array } } = geometry, list = Array.from(array.slice(start, start + count));
    body['onAfter' + pass]();
    assert.ok(geometry.index === index && !geometry.drawRange.start && geometry.drawRange.count === Infinity, 'and the mesh has its own list back');
    return Array.from({ length: list.length / 3 }, (_, k) => list.slice(3 * k, 3 * k + 3));
  };
  let whole = null;
  for (const [turn, from] of [[0, 0], [0, 2.5], [1.3, 0], [-2, 4]]) {
    hip.rotation.y = turn;
    eye.position.set(3 * Math.sin(from), 1.6, 3 * Math.cos(from));
    for (const each of [body, eye]) each.updateMatrixWorld(true);
    const drawn = run('Render', null, null, eye), nearer = triangle => triangle.reduce((sum, v) => sum + body.getVertexPosition(v, at).sub(centre).dot(eye.position), 0) > 0, half = drawn.length / 2;
    const [first, last] = [drawn.slice(0, half), drawn.slice(half)].map(part => part.filter(nearer).length / part.length);
    assert.ok(first > .75 && last < .25, `figure at ${turn}, camera at ${from}: ${first} of the first half and ${last} of the last lie on the near side`);
    const names = drawn.map(String).sort();
    assert.deepEqual(names, whole ??= names, 'the same triangles from every side');
    assert.equal(new Set(names).size, names.length, 'each of them once');
  }
  const shade = run('Shadow').map(String);
  assert.ok(shade.length < whole.length && new Set(shade).size === shade.length, 'shadows take each triangle once as well');
  detail.dispose();
});

test('lashes lose rings before their curl shows, and each still reaches from its root to its tip', () => {
  let made;
  const curls = [2, 9], paths = curls.map((curl, i) => ({ knots: [new Vector3(i, 0, 0), new Vector3(i, .005, .001 * curl), new Vector3(i, .01, 0)], radius: () => 4e-5, stale: true })), errors = [1e-5, .0006, .0013, .01];
  sweep(geometry => made = new Mesh(geometry), hairMaterial('Human_lash_fibres', '#000'), paths, 6, 3)();
  const { position, normal } = made.geometry.attributes, lists = comb({ position: position.array, ...made.geometry.userData.strands }, errors), at = v => new Vector3().fromBufferAttribute(position, v), all = made.geometry.index;
  const facing = new Triangle();
  lists.forEach((list, l) => {
    const kept = [...new Set(list)];
    for (const [i] of paths.entries()) for (let ring = 0; ring <= 6; ring++) {
      const v = 21 * i + 3 * ring;
      assert.ok(ring % 6 || kept.includes(v), 'a root or a tip is missing');
      const rings = kept.filter(k => k % 3 === 0 && Math.floor(k / 21) === i), next = rings.findIndex(k => k >= v), line = new Line3(at(rings[Math.max(0, next - 1)]), at(rings[Math.max(1, next)]));
      const off = line.closestPointToPoint(at(v), true, new Vector3()).distanceTo(at(v));
      assert.ok(off <= errors[l] + 1e-4, `${off} m off where ${errors[l]} are allowed`);
    }
    for (let k = 0; k < list.length; k += 3) {
      facing.set(at(list[k]), at(list[k + 1]), at(list[k + 2]));
      assert.ok(facing.getNormal(new Vector3()).dot(new Vector3().fromBufferAttribute(normal, list[k])) > 0, 'a side is turned inside out');
    }
  });
  assert.ok(lists[0].length === all.count && lists[1].length < all.count && lists[2].length < lists[1].length && lists[3].length === all.count / 6, lists.map(list => list.length / 3).join());
});

test('teeth are drawn as soon as the lips are far enough apart to show them', () => {
  const teeth = new Mesh(new SphereGeometry(.01, 16, 12), new MeshStandardMaterial({ name: 'Human_teeth' })), { layers } = new PerspectiveCamera(), mouth = {}, detail = createDetail([teeth], mouth);
  const drawn = (opening, metres) => {
    mouth.opening = opening;
    detail.fit(metres);
    return teeth.layers.test(layers);
  };
  assert.deepEqual([drawn(undefined, .003), drawn(0, .003), drawn(1, .003), drawn(1, .001), drawn(9, .003)], [true, false, false, true, true]);
  drawn(0, .003);
  detail.dispose();
  assert.ok(teeth.layers.test(layers), 'the figure on its own has teeth again');
});

test('the nearest become full figures as far as time allows, and make way when somebody else comes nearer', () => {
  const humans = [1, 2, 3].map(() => assembleHuman(syntheticHuman())), { total, motion } = humans[0].level.estimate, crowd = createCrowd(people, { ...options, full: 1.9 * (total - motion) }), members = humans.map((human, i) => crowd.add(people[0], { position: [i - 1, 0, -2.5 - i / 5] }));
  members.forEach((member, i) => crowd.promote(member, humans[i], { clips: { nod }, at: 420 }));
  const covers = [], run = (from, to) => { for (let f = from; f < to; f++) {
    crowd.update(camera, f / 60, { height: 1080 });
    covers.push(members.map(member => member.level));
  } };
  run(0, 80);
  assert.deepEqual(members.map(({ hero }) => hero.shown), [true, false, false]);
  members[2].position.z = -2.45;
  run(80, 100);
  assert.ok(members[0].hero.shown, 'a little nearer is not enough');
  members[2].position.z = -1.8;
  run(100, 240);
  assert.deepEqual(members.map(({ hero }) => hero.shown), [false, false, true]);
  assert.ok(covers.slice(81).every((now, i) => now.every((level, k) => Math.abs(level - covers[80 + i][k]) < .03)), 'both fade');
  // For a picture on its own, everybody who is close enough.
  crowd.update(camera, 4, { height: 1080, wait: true });
  assert.ok(members.every(({ hero }) => hero.shown));
  crowd.dispose();
  for (const human of humans) human.dispose();
});

test('a full figure fades out when its member goes on with a clip it lacks, and `full: 0` keeps it out', () => {
  const human = assembleHuman(syntheticHuman()), both = { ...people[0], clips: { ...people[0].clips, wave: people[0].clips.nod } }, crowd = createCrowd([both], options), member = crowd.add(both, { position: [0, 0, -2.5], clip: 'nod' });
  crowd.promote(member, human, { clips: { nod } });
  const run = (from, to) => Array.from({ length: to - from }, (_, i) => { crowd.update(camera, (from + i) / 60, { height: 1080 }); return member.level; });
  assert.equal(run(0, 80).at(-1), -1);
  member.clip = 'wave';
  const fade = run(80, 110);
  assert.ok(fade[0] > -1 && fade[0] < -.8 && fade.at(-1) === 0 && fade.every((v, i) => !i || v >= fade[i - 1] && v - fade[i - 1] < .1), fade.map(v => v.toFixed(2)).join(' '));
  crowd.dispose();
  const none = createCrowd([both], { ...options, full: 0 }), alone = none.add(both, { position: [0, 0, -2.5], clip: 'nod' });
  none.promote(alone, human, { clips: { nod } });
  for (let f = 0; f < 60; f++) none.update(camera, f / 60, { height: 1080 });
  assert.equal(alone.level, 0);
  none.dispose();
  human.dispose();
});

test('a full figure changes clip along with its member', () => {
  const human = assembleHuman(syntheticHuman()), wave = { ...nod, pose: h => h.setPose({ surfaceY: 0, joints: { shoulder_l: { abduct: 120 } } }) };
  const person = bakePerson(human, { levels: small, clips: { nod, wave } }), crowd = createCrowd([person], options), member = crowd.add(person, { position: [0, 0, -2.5] }), hand = [];
  crowd.promote(member, human, { clips: { nod, wave }, at: 420 });
  for (let f = 0; f < 60; f++) {
    if (f === 30) member.clip = 'wave';
    crowd.update(camera, f / 60, { height: 1080 });
    hand.push(human.bones.hand_l.getWorldPosition(new Vector3()));
  }
  const moves = hand.slice(1).map((p, i) => p.distanceTo(hand[i]));
  assert.ok(hand[59].y - hand[29].y > .3, 'the arm goes up');
  assert.ok(Math.max(...moves) < .35 * hand[59].distanceTo(hand[29]), `${Math.max(...moves)} m in one picture`);
  crowd.dispose();
  human.dispose();
});

test('a crowd can stand anywhere, at any scale, and people can leave it', () => {
  const crowd = createCrowd(people, options), plain = createCrowd(people, options), at = new Vector3(100, 2, 30);
  for (const each of [crowd, plain]) people.forEach((person, i) => each.add(person, { position: [i - 1, 0, -4 - 4 * i] }));
  crowd.root.position.copy(at);
  crowd.root.scale.setScalar(2);
  look(plain);
  const away = camera.clone();
  away.position.multiplyScalar(2).add(at);
  crowd.update(away, .3, { height: 1080, wait: true });
  assert.deepEqual(crowd.stats.shown, plain.stats.shown);
  crowd.members.forEach(({ pixels }, i) => assert.ok(Math.abs(pixels - plain.members[i].pixels) < 1e-3 * pixels));
  const [first] = plain.members;
  plain.remove(first);
  look(plain);
  assert.equal(plain.stats.members, 2);
  for (const mesh of plain.root.children) assert.ok(!mesh.getVisibleAt(first.id), mesh.name);
  assert.equal(plain.add(people[0]).id, first.id);
  crowd.dispose();
  plain.dispose();
});

test('a crowd says what is wrong', () => {
  const human = assembleHuman(syntheticHuman()), crowd = createCrowd(people, options), member = crowd.add(people[0]), [person] = people;
  assert.throws(() => createCrowd([]), /at least one person/);
  assert.throws(() => createCrowd([person, { ...person, name: 'far', levels: person.levels.slice(1) }]), /far was baked with other levels than a/);
  for (const full of [-1, NaN, 'many']) assert.throws(() => createCrowd(people, { ...options, full }), /full/);
  assert.throws(() => crowd.add(person, { clip: 'run' }), /has no clip named run/);
  assert.throws(() => crowd.update(camera, 0), /height/);
  assert.throws(() => crowd.promote(member, human), /No clip of a was baked with `settle`/);
  assert.throws(() => crowd.promote(member, human, { clips: { run: nod } }), /has no clip named run/);
  const release = crowd.promote(member, human, { clips: { nod } });
  assert.throws(() => crowd.promote(member, human, { clips: { nod } }), /Release it first/);
  release();
  // Somebody without clips stands as they were baked.
  const statue = { ...person, clips: {} }, bare = createCrowd([statue], { ...options, shadows: false });
  bare.add(statue, { position: [0, 0, -4] });
  look(bare);
  assert.equal(bare.stats.shown[0], 1);
  bare.dispose();
  crowd.dispose();
  human.dispose();
});

test('a skirt that hangs lower on one side stays open at its edge, with a lid well inside', () => {
  // Two layers of cloth 8 mm apart around a leg, the edge 8 cm lower in front.
  const drop = z => .4 - .25 * z, tube = r => {
    const g = new CylinderGeometry(.75 * r, r, .5, 64, 24, true), { position } = g.attributes;
    for (let v = 0; v < position.count; v++) { const low = drop(position.getZ(v)); position.setY(v, low + (position.getY(v) + .25) * (.9 - low) / .5); }
    return g;
  };
  const parts = [tube(.16), tube(.152), new CylinderGeometry(.05, .05, .9, 32, 1).translate(0, .45, 0), new CylinderGeometry(.12, .12, .01, 32, 1).translate(0, .9, 0)];
  const position = Float32Array.from(parts.flatMap(g => [...g.attributes.position.array]));
  let start = 0;
  const index = Uint32Array.from(parts.flatMap(g => { const from = start; start += g.attributes.position.count; return Array.from(g.index.array, v => v + from); }));
  const soup = { position, index, part: new Uint8Array(index.length / 3), parts: [{}] };
  const mesh = shell(soup, createRays(soup), () => true, { size: .005 }), at = v => mesh.position.subarray(3 * v, 3 * v + 3), sides = new Map();
  for (let k = 0; k < mesh.index.length; k++) {
    const pair = [mesh.index[k], mesh.index[k % 3 === 2 ? k - 2 : k + 1]].sort((a, b) => a - b).join();
    sides.set(pair, (sides.get(pair) ?? 0) + 1);
  }
  const edge = new Set([...sides].flatMap(([pair, count]) => (count === 1 ? pair.split(',').map(Number) : [])));
  let hem = 0;
  mesh.under.forEach((under, v) => {
    const [x, y, z] = at(v), above = y - drop(z), r = Math.hypot(x, z);
    if (under && !edge.has(v)) assert.ok(above > .05, `the lid lies ${above} m above the edge`);
    // Below it nothing is left of the inner layer or of the face between the two.
    else if (above < .05) assert.ok(r < .06 || r > .15 && above > -.012, `cloth inside at ${[x, y, z]}`);
    if (edge.has(v) && above < .05) { hem++; assert.ok(Math.abs(above) < .012, `open at ${[x, y, z]}`); }
  });
  assert.ok(hem > 100 && mesh.under.includes(1));
});

test('the inside of a skirt never comes before its outside, not even below a coat', () => {
  // What a coat hangs over is drawn farther away than it is. An inside right
  // behind it that stayed would show through.
  const skirt = definePlugin({
    id: 'skirt',
    install({ addMesh, own }) {
      const hang = (name, color, r, top, low) => addMesh(new Mesh(own(new CylinderGeometry(.8 * r, r, top - low, 48, 12, true).translate(0, (top + low) / 2, 0)), own(new MeshStandardMaterial({ name, color, side: DoubleSide }))), { bone: 'pelvis', space: 'template' });
      hang('Skirt', '#ff2000', .3, 1, .4);
      hang('Coat', '#2040ff', .34, 1, .7);
    },
  });
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [skirt] }), { levels: [{ position, normal, surface }] } = bakePerson(human, { levels: [{ ...small[0], texels: 64, size: .016 }] }), first = new Map(), seen = [];
  human.dispose();
  // Insides are the same triangles facing the other way, after all the others.
  for (let v = 0; v < position.length / 3; v++) {
    const key = position.subarray(3 * v, 3 * v + 3).join(), other = first.get(key);
    if (other === undefined) first.set(key, v);
    else if ([0, 1, 2].every(k => normal[3 * v + k] === -normal[3 * other + k])) seen.push([surface[4 * v + 3], surface[4 * other + 3]]);
  }
  assert.ok(seen.filter(([, outside]) => outside === 255).length > 20 && seen.some(([, outside]) => outside === 0), `${seen.length} pairs`);
  assert.ok(seen.every(([inside]) => inside === 255), `${seen.filter(([inside]) => inside < 255).length} of ${seen.length} insides stay`);
});

test('a leg counts as covered where a jacket hangs over it, and only there', () => {
  // A jacket down to .5 m around a leg, and an arm 3 cm beside the leg.
  const leg = new CylinderGeometry(.07, .07, .8, 48, 40).translate(0, .4, 0), jacket = new CylinderGeometry(.1, .1, .4, 48, 20, true).translate(0, .7, 0), lid = new CylinderGeometry(.1, .1, .01, 48, 1).translate(0, .9, 0), arm = new CylinderGeometry(.04, .04, .3, 32, 20).translate(.14, .25, 0);
  const position = [], index = [];
  for (const g of [leg, jacket, lid, arm]) { const from = position.length / 3; position.push(...g.attributes.position.array); index.push(...Array.from(g.index.array, v => v + from)); }
  const soup = { position: Float32Array.from(position), index: Uint32Array.from(index), part: new Uint8Array(index.length / 3), parts: [{}] }, mesh = shell(soup, createRays(soup), () => true, { size: .006 }), seen = [0, 0];
  mesh.under.forEach((under, v) => {
    const [x, y, z] = mesh.position.subarray(3 * v, 3 * v + 3);
    if (Math.hypot(x, z) > .085 && x < .09 || Math.abs(y - .5) < .015 || y < .02 || y > .555 || x > .09 && (y < .13 || y > .37)) return;
    seen[y > .5 && Math.hypot(x, z) < .085 ? 1 : 0]++;
    assert.equal(under, y > .5 && Math.hypot(x, z) < .085 ? 1 : 0, `at ${[x, y, z]}`);
  });
  assert.ok(Math.min(...seen) > 200, `${seen}`);
});

test('nothing of the body lies on a loose shirt under an open coat', () => {
  // The dark surface that closes the body under a coat came out over the shirt
  // between them, and showed as black patches beside the lapels.
  const body = new CylinderGeometry(.13, .13, 1, 48, 40).translate(0, .5, 0), shirt = new CylinderGeometry(.15, .15, .6, 48, 24, true).translate(0, .6, 0), coat = new CylinderGeometry(.19, .19, .7, 48, 28, true, .5, 2 * Math.PI - 1).translate(0, .6, 0);
  const position = [], normal = [], index = [], layer = [];
  [[body, 0], [shirt, 3], [coat, 2]].forEach(([g, l]) => { const from = position.length / 3; position.push(...g.attributes.position.array); normal.push(...g.attributes.normal.array); index.push(...Array.from(g.index.array, v => v + from)); layer.push(...Array(g.index.count / 3).fill(l)); });
  const soup = { position: Float32Array.from(position), normal: Float32Array.from(normal), index: Uint32Array.from(index), layer: Uint8Array.from(layer), part: new Uint8Array(index.length / 3), parts: [{}] }, mesh = shell(soup, createRays(soup), stopper(soup), { size: .008 });
  const out = [0, 0, 0, 0];
  mesh.layer.forEach((l, v) => { const [x, y, z] = mesh.position.subarray(3 * v, 3 * v + 3); if (y > .4 && y < .8) out[l] = Math.max(out[l], Math.hypot(x, z)); });
  assert.ok(out[3] > .14 && out[2] > .18, `shirt and coat reach ${out[3]} and ${out[2]} m from the middle`);
  assert.ok(out[0] < .155, `the body reaches ${out[0]} m from the middle, the shirt .15 m`);
});

test('a jacket that rests on the trousers comes away from them at its hem', () => {
  // Shells that made one surface of both drew triangles 15 cm long from the hem
  // to the thigh as soon as the leg swung forward.
  const jacket = definePlugin({
    id: 'jacket',
    install({ addMesh, own }) {
      const tube = (name, bone, r, top, low) => addMesh(new Mesh(own(new CylinderGeometry(r, r, top - low, 48, 24, true).translate(.1, (top + low) / 2, 0)), own(new MeshStandardMaterial({ name, side: DoubleSide }))), { bone, space: 'template' });
      tube('Trousers', 'thigh_l', .09, .9, .55);
      tube('Jacket', 'pelvis', .094, 1, .7);
    },
  });
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [jacket] }), step = { duration: 1, frames: 4, pose: (figure, t) => figure.setPose({ surfaceY: 0, joints: { hip_l: { raise: 60 * t } } }) };
  const { levels: [{ position, index, joints, weights }], clips: { step: { data, frames } } } = bakePerson(human, { levels: [{ ...small[0], texels: 128, size: .025 }], clips: { step } }), size = data.length / frames;
  human.dispose();
  const place = v => [0, 1, 2].map(row => [0, 1, 2, 3].reduce((sum, k) => sum + weights[4 * v + k] / 255 * [0, 1, 2, 3].reduce((all, c) => all + data[(frames - 1) * size + 12 * joints[4 * v + k] + 4 * row + c] * (c < 3 ? position[3 * v + c] : 1), 0), 0));
  const inLeg = v => Math.hypot(position[3 * v] - .1, position[3 * v + 2]) < .12 && Math.abs(position[3 * v + 1] - .7) < .1, long = (a, b, at) => { const [p, q] = [at(a), at(b)]; return Math.hypot(...p.map((x, k) => x - q[k])); }, still = v => position.subarray(3 * v, 3 * v + 3);
  let most = 0, top = 0;
  for (let k = 0; k < index.length; k++) {
    const [a, b] = [index[k], index[k % 3 === 2 ? k - 2 : k + 1]];
    if (inLeg(a) && inLeg(b)) most = Math.max(most, long(a, b, place) - long(a, b, still));
  }
  // The trousers go on under the hem, so nobody looks into the leg.
  for (let v = 0; v < position.length / 3; v++) if (inLeg(v) && Math.hypot(place(v)[1] - position[3 * v + 1], place(v)[2] - position[3 * v + 2]) > .05) top = Math.max(top, position[3 * v + 1]);
  assert.ok(most < .02, `triangles at the hem grow by ${most} m`);
  assert.ok(top > .75, `the leg ends at ${top} m, the jacket at .7 m`);
});

test('a coat buttoned to the hips opens below the last button in a stride', () => {
  // The fronts lie on each other as the coat is baked. Wrapped as one, or with a
  // floor between the hem and the trousers, they were sewn together, and the
  // figure walked out of a closed tube.
  const half = (way, bones) => {
    const g = new PlaneGeometry(1, 1, 60, 48), at = g.attributes.position, joint = new Uint16Array(4 * at.count), weight = new Float32Array(4 * at.count), [pelvis, thigh] = ['pelvis', way > 0 ? 'thigh_l' : 'thigh_r'].map(name => bones.findIndex(bone => bone.name === name));
    for (let i = 0; i < at.count; i++) {
      // From the back around one side and .04 m past the middle of the front,
      // where the left one lies 6 mm above the right one and goes with the leg.
      const s = .5 - way * at.getX(i), turn = way * (Math.PI - s * (Math.PI + .2)), r = .2 + (way > 0 ? .006 * s : 0), y = .775 + .65 * at.getY(i), led = .4 * s * Math.min(1, Math.max(0, (.95 - y) / .2));
      at.setXYZ(i, r * Math.sin(turn), y, r * Math.cos(turn));
      joint.set([pelvis, thigh], 4 * i);
      weight.set([1 - led, led], 4 * i);
    }
    g.computeVertexNormals();
    return g.setAttribute('skinIndex', new BufferAttribute(joint, 4)).setAttribute('skinWeight', new BufferAttribute(weight, 4));
  };
  const coat = definePlugin({
    id: 'coat',
    install({ addMesh, own, figure }) {
      const wool = own(new MeshStandardMaterial({ name: 'Coat', side: DoubleSide }));
      for (const way of [1, -1]) addMesh(new SkinnedMesh(own(half(way, figure.skeleton.bones)), wool));
      const cloth = own(new MeshStandardMaterial({ name: 'Trousers' }));
      for (const x of [-.09, .09]) addMesh(new Mesh(own(new CylinderGeometry(.07, .07, .7, 48, 24).translate(x, .8, 0)), cloth), { bone: 'pelvis', space: 'template' });
    },
  });
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [coat] }), step = { duration: 1, frames: 4, pose: (figure, t) => figure.setPose({ surfaceY: 0, joints: { hip_l: { raise: 80 * t } } }) };
  const { levels: [{ position, index, joints, weights }], clips: { step: { data, frames } } } = bakePerson(human, { levels: [{ ...small[0], triangles: 9000, texels: 128, size: .016 }], clips: { step } }), size = data.length / frames;
  human.dispose();
  const place = v => [0, 1, 2].map(row => [0, 1, 2, 3].reduce((sum, k) => sum + weights[4 * v + k] / 255 * [0, 1, 2, 3].reduce((all, c) => all + data[(frames - 1) * size + 12 * joints[4 * v + k] + 4 * row + c] * (c < 3 ? position[3 * v + c] : 1), 0), 0));
  const front = v => Math.abs(position[3 * v]) < .08 && position[3 * v + 2] > .17 && Math.abs(position[3 * v + 1] - .58) < .1, still = v => position.subarray(3 * v, 3 * v + 3), long = (a, b, at) => { const [p, q] = [at(a), at(b)]; return Math.hypot(...p.map((x, k) => x - q[k])); };
  let most = 0, apart = 0, edges = 0;
  for (let k = 0; k < index.length; k++) {
    const [a, b] = [index[k], index[k % 3 === 2 ? k - 2 : k + 1]];
    if (!front(a) || !front(b)) continue;
    edges++;
    most = Math.max(most, long(a, b, place) - long(a, b, still));
    apart = Math.max(apart, Math.hypot(...place(a).map((x, i) => x - position[3 * a + i])));
  }
  assert.ok(edges > 30 && apart > .06, `${edges} edges in front, the leg moves them ${apart} m`);
  assert.ok(most < .02, `triangles between the fronts grow by ${most} m`);
  // Under a closed coat nobody sees between the legs, and what filled that ended
  // the leg in the slit with a cut.
  const legs = createRays({ position, index }), inner = Array.from({ length: 6 }, (_, i) => .5 + .04 * i).filter(y => ![-1, 1].every(way => legs.cast(0, y, 0, way, 0, 0, .08, () => true)));
  assert.deepEqual(inner, [], 'heights at which the legs have no inner side');
  // What lies behind the slit goes all the way up, or the sky shows through it.
  const at = Float32Array.from({ length: position.length }, (_, i) => place(Math.floor(i / 3))[i % 3]), rays = createRays({ position: at, index }), gaps = [];
  for (const turn of [-.8, -.4, 0, .4, .8]) for (let y = .51; y < .75; y += .02) for (let x = -.1; x <= .1; x += .01) {
    const [dx, dz] = [-Math.sin(turn), -Math.cos(turn)], hit = rays.cast(x - dx, y, .15 - dz, dx, 0, dz, 3, t => {
      const [a, b, c] = [0, 1, 2].map(k => 3 * index[3 * t + k]), [ux, uy, uz, vx, vy, vz] = [b, c].flatMap(v => [0, 1, 2].map(k => at[v + k] - at[a + k]));
      return (uy * vz - uz * vy) * dx + (ux * vy - uy * vx) * dz < 0;
    });
    if (!hit) gaps.push([turn, x, y].map(v => v.toFixed(2)).join(' '));
  }
  assert.deepEqual(gaps, []);
});

test('the buckle on a strap swings with the strap, the buttons of the same metal stay on the dress', () => {
  // Sewn to the dress, the buckle was pulled into a long smear as the strap slid,
  // and so was a button that pokes through the strap when it went along.
  const clothes = definePlugin({
    id: 'clothes',
    install({ addMesh, own }) {
      const metal = own(new MeshStandardMaterial({ name: 'Metal' })), add = (geometry, material, bone) => addMesh(new Mesh(own(geometry), material), { bone, space: 'template' });
      add(new BoxGeometry(.3, .5, .2, 6, 10, 4).translate(0, 1, 0), own(new MeshStandardMaterial({ name: 'Dress' })), 'pelvis');
      add(new BoxGeometry(.03, .3, .004, 4, 20, 1).translate(.1, .95, .106), own(new MeshStandardMaterial({ name: 'Strap' })), 'thigh_l');
      add(new BoxGeometry(.07, .02, .004, 12, 4, 1).translate(.1, .95, .112), metal, 'thigh_l');
      for (const x of [-.1, .1]) add(new BoxGeometry(.02, .02, .012, 4, 4, 1).translate(x, .85, .106), metal, 'pelvis');
    },
  });
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [clothes] });
  human.setPose({ surfaceY: 0 });
  const soup = gather(human), layers = new Map();
  partClothes(soup, createRays(soup), function* () { human.setPose({ surfaceY: 0, joints: { hip_l: { raise: 40 } } }); human.root.updateMatrixWorld(true); yield; }());
  human.dispose();
  soup.layer.forEach((layer, t) => {
    const { name } = soup.parts[soup.part[t]], y = soup.position[3 * soup.index[3 * t] + 1], key = name === 'Metal' ? (y > .9 ? 'buckle' : 'button') : name;
    layers.set(key, new Set([...layers.get(key) ?? [], layer]));
  });
  assert.deepEqual(['Dress', 'Strap', 'buckle', 'button'].map(key => [...layers.get(key)]), [[0], [2], [2], [0]]);
});

test('a bag strap and its edges have one surface even when the strap stays over the coat', () => {
  const clothes = definePlugin({
    id: 'clothes',
    install({ addMesh, own }) {
      const add = (name, geometry) => {
        const mesh = new Mesh(own(geometry), own(new MeshStandardMaterial({ name })));
        if (/_strap$/.test(name)) wear(mesh, { kind: 'strap', layer: CARRIED, slot: 'crossbody_bag' });
        addMesh(mesh, { bone: 'pelvis', space: 'template' });
      };
      add('Coat', new BoxGeometry(.3, .5, .2, 6, 10, 4).translate(0, 1, 0));
      add('Accessory_crossbody_bag_strap', new BoxGeometry(.03, .3, .004, 4, 20, 1).translate(.1, .95, .106));
      add('Accessory_crossbody_bag_edge_strap', new BoxGeometry(.002, .3, .004, 1, 20, 1).translate(.115, .95, .106));
      add('Buckle', new BoxGeometry(.035, .02, .004, 6, 4, 1).translate(.1, .95, .112));
    },
  });
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [clothes] });
  human.setPose({ surfaceY: 0 });
  const soup = gather(human);
  partClothes(soup, createRays(soup), []);
  human.dispose();
  const layers = name => [...new Set(soup.layer.filter((_, t) => soup.parts[soup.part[t]].name === name))];
  assert.deepEqual(layers('Coat'), [0]);
  assert.deepEqual(layers('Accessory_crossbody_bag_strap'), [2]);
  assert.deepEqual(layers('Accessory_crossbody_bag_edge_strap'), [2]);
  assert.deepEqual(layers('Buckle'), [2]);
});

test('the lapel of a coat stays on the coat when that goes with a tunic that comes away', () => {
  // The coat was drawn over its own lapels, its buttons and the shirt in its opening.
  const clothes = definePlugin({
    id: 'clothes',
    install({ addMesh, own }) {
      const add = (name, bone, width, height, y, z) => addMesh(new Mesh(own(new PlaneGeometry(width, height, 12, 20).translate(0, y, z)), own(new MeshStandardMaterial({ name }))), { bone, space: 'template' });
      add('Garment_bottom', 'pelvis', .3, .3, .9, .3);
      add('Garment_top', 'thigh_l', .3, .3, .9, .31);
      add('Garment_outerwear', 'thigh_l', .3, .5, 1, .32);
      add('Garment_outerwear', 'thigh_l', .05, .08, 1.18, .324);
    },
  });
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [clothes] });
  human.setPose({ surfaceY: 0 });
  const soup = gather(human);
  partClothes(soup, createRays(soup), function* () { human.setPose({ surfaceY: 0, joints: { hip_l: { raise: 40 } } }); human.root.updateMatrixWorld(true); yield; }());
  human.dispose();
  const layers = name => [...new Set(soup.layer.filter((_, t) => soup.parts[soup.part[t]].name === name))];
  assert.deepEqual(['Garment_bottom', 'Garment_top', 'Garment_outerwear'].map(layers), [[0], [2], [2]]);
});

test('a strap that slides over a dress stays in front of it and leaves no print behind', () => {
  // The dress stepped back only where the strap lay in the first pose. In others
  // it hid the strap, and a piece of the buckle was painted on the cloth.
  const clothes = definePlugin({
    id: 'clothes',
    install({ addMesh, own }) {
      const add = (geometry, name, color, bone) => addMesh(new Mesh(own(geometry), own(new MeshStandardMaterial({ name, color }))), { bone, space: 'template' });
      // Folds of a few millimetres, so that the dress keeps points between its edges.
      const dress = new BoxGeometry(.4, .5, .3, 40, 50, 10).translate(0, 1, 0), { position } = dress.attributes;
      for (let v = 0; v < position.count; v++) if (position.getZ(v) > .149) position.setZ(v, .148 + .004 * Math.sin(40 * position.getX(v)) * Math.sin(40 * position.getY(v)));
      add(dress, 'Dress', '#008000', 'pelvis');
      add(new BoxGeometry(.03, .25, .004, 3, 20, 1).translate(.06, 1.08, .158), 'Strap', '#ff0000', 'thigh_l');
      add(new SphereGeometry(.13, 24, 16).translate(0, 1.66, 0), 'Hair_ball', '#0000ff', 'head');
    },
  });
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [clothes] }), step = { duration: 1, frames: 2, loop: false, pose: (figure, t) => figure.setPose({ surfaceY: 0, joints: { hip_l: { abduct: 30 * t } } }) };
  const { levels: [level], clips: { step: { data, frames } } } = bakePerson(human, { levels: small.slice(0, 1), clips: { step } }), { position, index, uv, joints, weights, surface } = level, size = data.length / frames, rgba = texels(level);
  human.dispose();
  const last = v => [0, 1].map(row => [0, 1, 2, 3].reduce((sum, k) => sum + weights[4 * v + k] / 255 * [0, 1, 2, 3].reduce((all, c) => all + data[(frames - 1) * size + 12 * joints[4 * v + k] + 4 * row + c] * (c < 3 ? position[3 * v + c] : 1), 0), 0)), moved = v => Math.hypot(...last(v).map((x, k) => x - position[3 * v + k]));
  const front = [], strap = [];
  for (let k = 0; k < index.length; k += 3) {
    const t = [...index.subarray(k, k + 3)], z = t.map(v => position[3 * v + 2]);
    if (Math.min(...z) > .14 && t.every(v => position[3 * v + 1] > .7 && position[3 * v + 1] < 1.3)) (Math.min(...t.map(moved)) > .01 ? strap : front).push(t);
  }
  const middle = (t, of) => [0, 1].map(c => t.reduce((sum, v) => sum + of(v)[c] / 3, 0)), red = t => { const [x, y] = middle(t, v => [uv[2 * v], uv[2 * v + 1]]).map(s => Math.floor(s / 65535 * level.texels)); return rgba[4 * (y * level.texels + x)] > 2 * rgba[4 * (y * level.texels + x) + 1]; };
  assert.ok(strap.length > 1 && strap.every(red) && front.length > 1, `${strap.filter(red).length} of ${strap.length} triangles of the strap are red, the dress has ${front.length}`);
  assert.equal(front.filter(red).length, 0, 'the dress is green all over');
  // How much farther back than the strap the dress steps under each triangle of it.
  const back = (t, shares) => t.reduce((sum, v, i) => sum + shares[i] * surface[4 * v + 3] / 255, 0), least = Math.min(...strap.map(t => {
    const [x, y] = middle(t, last);
    for (const corners of front) {
      const [[ax, ay], [bx, by], [cx, cy]] = corners.map(last), whole = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay), u = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / whole, v = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / whole;
      if (Math.min(u, v, 1 - u - v) >= 0) return back(corners, [1 - u - v, u, v]) - back(t, [1 / 3, 1 / 3, 1 / 3]);
    }
    return 0;
  }));
  assert.ok(least > .7, `the dress steps back by ${least.toFixed(2)} of what it can`);
});

test('no point of a baked person stays behind when clothes on clothes swing', () => {
  // The jacket under a pouch was filled with all that clothes and skin hide,
  // down to the feet, and stood as a stiff second body around whoever walked.
  const clothes = definePlugin({
    id: 'clothes',
    install({ addMesh, own }) {
      const tube = (name, bone, r, top, low) => addMesh(new Mesh(own(new CylinderGeometry(r, r, top - low, 32, 24, true).translate(.1, (top + low) / 2, 0)), own(new MeshStandardMaterial({ name, side: DoubleSide }))), { bone, space: 'template' });
      tube('Trousers', 'thigh_l', .09, .9, .55);
      tube('Jacket', 'pelvis', .094, 1, .7);
      tube('Pouch', 'thigh_l', .1, .84, .74);
    },
  });
  const human = assembleHuman(syntheticHuman(), {}, { plugins: [clothes] }), step = { duration: 1, frames: 2, loop: false, pose: (figure, t) => figure.setPose({ surfaceY: 0, joints: { hip_l: { raise: 60 * t }, hip_r: { raise: -30 * t } } }) };
  const { levels: [{ position, joints, weights }], clips: { step: { data, frames } } } = bakePerson(human, { levels: [{ ...small[0], texels: 128, size: .025 }], clips: { step } }), size = data.length / frames, reach = .05, full = new Map(), at = new Vector3(), cell = (x, y, z) => (Math.floor(x / reach) + 100) * 1e6 + (Math.floor(y / reach) + 100) * 1e3 + Math.floor(z / reach) + 100;
  step.pose(human, 1);
  human.root.updateMatrixWorld(true);
  for (const mesh of human.lod[0]) for (let v = 0; v < mesh.geometry.attributes.position.count; v++) {
    const point = mesh.getVertexPosition(v, new Vector3()).applyMatrix4(mesh.matrixWorld), key = cell(...point);
    full.get(key)?.push(point) ?? full.set(key, [point]);
  }
  human.dispose();
  let behind = 0;
  for (let v = 0; v < position.length / 3; v++) {
    at.set(0, 0, 0);
    for (let k = 0; k < 4; k++) for (let row = 0; row < 3; row++) at.setComponent(row, at.getComponent(row) + weights[4 * v + k] / 255 * [0, 1, 2, 3].reduce((sum, c) => sum + data[(frames - 1) * size + 12 * joints[4 * v + k] + 4 * row + c] * (c < 3 ? position[3 * v + c] : 1), 0));
    const around = [-reach, 0, reach], close = around.some(x => around.some(y => around.some(z => full.get(cell(at.x + x, at.y + y, at.z + z))?.some(point => point.distanceTo(at) < reach))));
    if (!close) behind++;
  }
  assert.equal(behind, 0, `${behind} of ${position.length / 3} points are more than 5 cm from the figure`);
});

test('a clip of a crowd is recorded as if there were no others', () => {
  // All clips are looked at before the first one is recorded. What a clip leaves
  // alone, such as a bag, must not stay where a later one has put it.
  const still = figure => { figure.setPose({ surfaceY: 0 }); return { duration: 1, frames: 2, pose() {} }; }, reach = { duration: 1, frames: 2, pose: figure => figure.setPose({ surfaceY: 0, joints: { shoulder_l: { raise: 90 } } }) };
  const [alone, among] = [{ still }, { still, reach }].map(clips => {
    const human = assembleHuman(syntheticHuman()), baked = bakePerson(human, { levels: [{ ...small[0], texels: 64, size: .03 }], clips });
    human.dispose();
    return baked;
  });
  const arm = ({ joints, clips: { still: { data } } }) => { const at = 12 * joints.indexOf('upperarm_l'); return data.slice(at, at + 12); }, [here, there] = [alone, among].map(arm);
  assert.ok(here.every((v, i) => Math.abs(v - there[i]) < .02), `the arm is at ${there}, not at ${here}`);
});

test('a sheet hung between two joints learns to run evenly from one to the other', () => {
  // Every point starts on one joint or the other, with a tear in the middle.
  const { attributes: { position }, index } = new PlaneGeometry(.4, .4, 16, 16), n = position.count, limit = 3, weights = new Float32Array(n * limit);
  for (let v = 0; v < n; v++) weights[v * limit + (position.getX(v) > 0 ? 1 : 0)] = 1;
  const step = z => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, z], matrices = [-.2, -.1, 0, .1, .2].map(z => Float32Array.from([...step(z), ...step(-z)]));
  const targets = matrices.map(m => Float32Array.from({ length: 3 * n }, (_, i) => position.array[i] + (i % 3 === 2 ? m[11] * -5 * position.array[i - 2] : 0)));
  shareAnew({ position: position.array, index: index.array }, targets, matrices, weights, limit, 2, { sweeps: 6 });
  for (let v = 0; v < n; v++) {
    const [left, right, none] = weights.subarray(v * limit);
    assert.ok(left >= 0 && right >= 0 && none === 0 && Math.abs(left + right - 1) < 1e-5);
    assert.ok(Math.abs(right - left - 5 * position.getX(v)) < .02, `${left} and ${right} at ${position.getX(v)}`);
  }
});

// Skirts hung centimetres beside those of the full figure while they walked,
// once a longer clip with moving arms had used up the free joints.
test('cloth that is off in a short clip gets a joint before what is off less in a long one', () => {
  const wide = 13, position = Float32Array.from({ length: 3 * wide * wide }, (_, i) => [(Math.floor(i / 3) % wide) * .05, Math.floor(i / 3 / wide) * .05, 0][i % 3]), index = [];
  for (let a = 0; a < wide * wide - wide; a++) if (a % wide < wide - 1) index.push(a, a + 1, a + wide, a + 1, a + wide + 1, a + wide);
  const n = wide * wide, moved = (from, by) => position.map((v, i) => (i % 3 === 2 && Math.abs(position[i - 2] - from) < .11 && position[i - 1] < .11 ? by : v)), targets = [...Array(2).fill(moved(.1, .03)), ...Array(40).fill(moved(.5, .015))];
  const weights = new Float32Array(2 * n).map((_, i) => +(i % 2 === 0)), still = count => targets.map(() => new Float32Array(12 * count).map((_, i) => +(i % 12 % 5 === 0)));
  assert.equal(freeJoints({ position, index: Uint32Array.from(index) }, targets, weights, 2, 1, still, [], { clips: [2, 40] }), 1);
  assert.ok(weights[2 * 2 + 1] > .5 && weights[2 * 10 + 1] < .1, `${weights[2 * 2 + 1]} at the hem that walks, ${weights[2 * 10 + 1]} at the other`);
});

test('a face blinks by the clock of the crowd, and its eyes run ahead of the head', () => {
  let shown;
  const face = liveFace({ updateOptics(entry) { shown = entry; } }, 'Ada'), play = (from, to, look = () => [0, 0]) => {
    const list = [];
    for (let f = Math.round(60 * from); f < 60 * to; f++) {
      face(f / 60, look(f / 60), { morphs: { smile: .3 } });
      list.push({ at: f / 60, yaw: shown.eyes.yaw, pitch: shown.eyes.pitch, blink: shown.morphs.blink });
    }
    return list;
  };
  const minute = play(0, 60), closes = minute.filter(({ blink }, i) => i && blink > .5 && minute[i - 1].blink <= .5).map(({ at }) => at);
  assert.ok(closes.length > 8 && closes.length < 30, `${closes.length} blinks a minute`);
  // A stride lasts about a second. Blinks that came round with it would all
  // fall on one point of it.
  assert.ok(new Set(closes.map(at => Math.floor(at % 1.05 * 5))).size > 3, `${closes}`);
  assert.ok(minute.every(({ yaw, pitch }) => Math.abs(yaw) < 10 && pitch > -4 && pitch < 9));
  assert.equal(shown.morphs.smile, .3);
  // The head turns by 57 degrees to the left in half a second.
  const calm = play(100, 102), turn = play(100, 102, t => [Math.min(1, Math.max(0, (t - 100.5) / .5)), 0]), ahead = turn.map(({ yaw }, i) => yaw - calm[i].yaw), during = ahead.slice(36, 59);
  assert.ok(Math.min(...during) > 8 && Math.max(...ahead) < 23, `${during.map(v => v.toFixed(0))}`);
  assert.ok(Math.max(...ahead.slice(80).map(Math.abs)) < .5, 'the eyes come to rest with the head');
  assert.ok(Math.max(...turn.slice(30, 50).map(({ blink }) => blink)) > .9, 'a large turn closes the lids');
  // Seconds later or earlier the head may be elsewhere: that is no turn.
  play(200, 200.1, () => [-1, 0]);
  const [first] = play(250, 250.02, () => [1, 0]), [again] = play(250, 250.02, () => [1, 0]);
  assert.deepEqual(first, again);
  face(250, [0, 0], { gaze: [0, 1.6, 3], morphs: { blink: 1 } });
  assert.deepEqual(shown, { gaze: [0, 1.6, 3], morphs: { blink: 1 } }, 'a pose that moves eyes and lids has its way');
  // Lids take long to shape. While the eyes rest on something they stay as they
  // are, and the eyes go back to where they were: every clip poses them anew.
  const ball = new Group(), aim = new Quaternion();
  let shaped = 0;
  const resting = liveFace({ bones: { eye_l: ball }, updateOptics({ eyes: { yaw } }) { shaped++; ball.quaternion.copy(aim.setFromAxisAngle(new Vector3(0, 1, 0), yaw / 57)); } }, 'Ada');
  for (let f = 0; f < 600; f++) {
    ball.quaternion.identity();
    resting(f / 60, [0, 0], null);
    assert.ok(ball.quaternion.equals(aim), `picture ${f}`);
  }
  assert.ok(shaped > 20 && shaped < 240, `shaped in ${shaped} of 600 pictures`);
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  // Catches a braid that ends up over a shoulder of the full figure and down the
  // back of its double, because the way to a new place blew it there.
  test(file + ' has its hair hang the same wherever it is set down', async () => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { hair: 'braid' }), hair = human.lod[0].filter(mesh => /^Hair/.test(mesh.material.name)), at = new Vector3();
    let place = 0;
    const flow = createFlow(human, () => { human.root.position.x = place; human.root.updateMatrixWorld(true); }, false);
    const hangs = (x, t) => {
      place = x;
      flow.reach(t, .3);
      return hair.flatMap(mesh => Array.from({ length: Math.ceil(mesh.geometry.attributes.position.count / 9) }, (_, i) => mesh.getVertexPosition(9 * i, at).applyMatrix4(mesh.matrixWorld).x - x));
    };
    const [here, there] = [hangs(0, 0), hangs(.5, 9)], apart = here.reduce((most, x, i) => Math.max(most, Math.abs(x - there[i])), 0);
    assert.ok(here.length > 100 && apart < .002, `${apart} m apart`);
    flow.dispose();
    human.dispose();
  });
  test(file + ' keeps outline, colours and stride when it is baked', async () => {
    const base = await loadHuman(join(folder, file)), human = assembleHuman(base, { hair: 'bob', skinHex: '#8d5b3c', wardrobe: [{ id: 'hoodie', color: '#c02020' }, { id: 'pleated_skirt', color: '#2040c0' }, 'court_sneaker'], accessories: ['backpack'] });
    const person = bakePerson(human, { clips: { walk: walkClip, stand: standClip } }), { levels: [fine, middle, light], clips } = person;
    assert.ok(fine.index.length / 3 < 4600 && middle.index.length / 3 < 1300 && light.index.length / 3 < 550);
    assert.ok(share(fine, (r, g, b) => r > 1.8 * g && r > 1.8 * b && r > 60) > .1, 'red hoodie');
    assert.ok(share(fine, (r, g, b) => b > 1.4 * r && b > 60) > .1, 'blue skirt');
    // Mean distance to the full figure, in metres, worst frame.
    assert.ok(clips.walk.miss[1] < .006 && clips.stand.miss[1] < .003, `cloth follows the clips: ${Object.entries(clips).map(([name, { miss }]) => `${name} ${miss.map(v => v.toFixed(4))}`).join(', ')}`);
    assert.ok(clips.walk.speed > .8 && clips.walk.speed < 2);
    // Every vertex of the standing person lies on the figure's own surface.
    human.setPose({ surfaceY: 0 });
    human.root.updateMatrixWorld(true);
    const top = Math.max(...human.lod[0].map(mesh => new Box3().setFromObject(mesh, true).max.y));
    assert.ok(Math.abs(person.height - top) < .01, `${person.height} m against ${top} m`);
    const crowd = createCrowd([person]);
    assert.ok(crowd.stats.bytes < 1.5e6);
    // Cloth is worked out before the figure shows, and then only shown again, as
    // long as nothing jolts it.
    const member = crowd.add(person, { position: [0, 0, -2.5], clip: 'walk' }), skirt = human.lod[0].find(mesh => mesh.material.name === 'Garment_bottom').geometry.attributes.position;
    crowd.promote(member, human);
    let at = 60, late = 0;
    const show = (from, to, wait) => { for (let f = from; f < to; f++) crowd.update(camera, late + f / 60, { height: 1080, wait }); return skirt.array.slice(); };
    show(0, at);
    assert.ok(!member.hero.shown && crowd.stats.preparing === 1);
    while (!member.hero.shown && at < 1200) show(at, ++at);
    // Solved twice, a skirt hangs up to two centimetres apart where it swings
    // widest, so look at the very same moment of the stride however soon it shows.
    const start = at / 60, { duration } = clips.walk, on = 100 / 60 + Math.ceil((start - 100 / 60) / duration) * duration;
    for (; at < Math.floor(60 * on); at++) show(at, at + 1);
    late = on - at / 60;
    const [before, taped] = [show(at, at + 99), show(at + 99, at + 100)], { solved } = member.hero;
    assert.ok(!member.hero.waits && solved < start, `shown after ${start} s and solved until ${solved} s`);
    const far = (a, b) => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0), exact = show(at + 99, at + 100, true);
    assert.ok(far(taped, exact) < .02 && far(before, taped) > .001, `${far(taped, exact)} m from the solved cloth, ${far(before, taped)} m in one picture`);
    show(at + 100, at + 130);
    member.look = [.9, .2];
    show(at + 130, at + 160);
    assert.ok(!member.hero.waits, 'a turn of the head leaves the cloth of the round alone');
    // The lids move while the figure walks, and not with its stride.
    const skin = human.lod[0].find(mesh => mesh.morphTargetDictionary?.blink !== undefined), shut = [];
    for (let f = at + 160; f < at + 460; f++) {
      show(f, f + 1);
      if (skin.morphTargetInfluences[skin.morphTargetDictionary.blink] > .5) shut.push(f);
    }
    assert.ok(shut.length > 1 && shut.length < 150, `${shut.length} of 300 pictures with closed eyes`);
    for (let f = at + 460; f < at + 475; f++) {
      member.heading += .1;
      show(f, f + 1);
    }
    assert.ok(member.hero.waits, 'a turn swings the skirt');
    // Fingers may bend a little before the skin of the hands follows: less than
    // half a pixel, and nothing once the figure is on its own again.
    const hands = human.lod[0].filter(({ geometry }) => geometry.userData.rounded), rests = () => hands.map(({ userData }) => userData.stillness);
    assert.ok(hands.length && rests().every(angle => angle > .02 && angle < .12), `${rests()}`);
    member.hero.release();
    assert.ok(rests().every(angle => angle === undefined));
    member.hero = null;
    crowd.dispose();
    human.dispose();
  });
}

test('a member walks a plan in the step of a full figure and turns the shoulders with it', () => {
  const human = assembleHuman(syntheticHuman()), ada = bakePerson(human, { levels: small, clips: { walk: walkClip, stand: standClip } });
  human.setPose({ surfaceY: 0 });
  const person = describeWalker(human, passersby.woman.outline), plan = planPassing({ people: [{ ...person, seed: 3 }, { ...passersby.man, seed: 4, from: 'end', enter: .3 }], path: [{ x: 0, z: 0 }, { x: 0, z: 8 }], width: 1.1, duration: 14 });
  const [track] = plan.people, crowd = createCrowd([ada], { members: 1 }), member = crowd.add(ada, { clip: 'walk' }), draw = followTrack(member, track), rest = human.bones, point = new Vector3(), up = new Vector3(0, 1, 0);
  const actor = createMeetingActor(human, track, { people: plan.people }), times = Array.from({ length: 70 }, (_, i) => 1 + i / 10), feet = ['foot_l', 'foot_r'];
  const drawn = times.map(t => {
    actor(t);
    human.root.updateMatrixWorld(true);
    return feet.map(name => rest[name].getWorldPosition(new Vector3()));
  });
  human.setPose(openPose);
  human.root.updateMatrixWorld(true);
  // Where a joint of the member is in the world.
  const at = name => {
    const o = 12 * ada.joints.indexOf(name), m = member.pose.subarray(o, o + 12), p = rest[name].getWorldPosition(point).toArray();
    return new Vector3(...[0, 4, 8].map(r => m[r] * p[0] + m[r + 1] * p[1] + m[r + 2] * p[2] + m[r + 3])).applyAxisAngle(up, member.heading).add(member.position);
  };
  const seen = [];
  let apart = 0, turned = 0;
  times.forEach((t, i) => {
    draw(t);
    seen.push([t, member.pose.slice()]);
    const off = feet.map((name, k) => at(name).distanceTo(drawn[i][k])), a = at('upperarm_l').sub(at('upperarm_r'));
    apart = Math.max(apart, ...off);
    turned = Math.max(turned, Math.abs(Math.atan2(a.z, a.x)));
    if (process.env.SHOW) console.log(t.toFixed(1), off.map(v => v.toFixed(2)).join(' '), Math.atan2(a.z, a.x).toFixed(2));
  });
  assert.ok(apart < .15, `a foot is ${apart} m off`);
  assert.ok(turned > .6);
  for (const [t, pose] of seen.reverse()) {
    draw(t);
    assert.deepEqual(member.pose, pose, `${t} s depends on what was asked before`);
  }
  human.dispose();
  crowd.dispose?.();
});
