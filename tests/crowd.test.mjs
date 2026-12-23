// People baked from finished figures, and the crowd that draws them.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { AdditiveBlending, Box3, BoxGeometry, Color, CylinderGeometry, DataTexture, DoubleSide, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Vector3 } from 'three';
import { assembleHuman, definePlugin } from 'parametric-human';
import { bakePerson, createCrowd, followTrack, packPeople, standClip, unpackPeople, walkClip } from 'parametric-human/crowd';
import { loadHuman } from 'parametric-human/node';
import { describeWalker, planPassing, trackAt } from 'parametric-human/solvers';
import { compress, decodeBlocks } from '../src/crowd/atlas.mjs';
import { openPose } from '../src/crowd/bake.mjs';
import { shareAnew } from '../src/crowd/motion.mjs';
import { createRays } from '../src/crowd/rays.mjs';
import { shell } from '../src/crowd/shell.mjs';
import { simplify } from '../src/crowd/simplify.mjs';
import { passersby } from './support/passersby.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const small = [{ triangles: 1200, texels: 256, reach: .03, samples: 1 }, { triangles: 300, texels: 64, reach: .06, samples: 1 }];
const nod = { duration: 1, frames: 4, pose: (human, t) => human.setPose({ surfaceY: 0, joints: { neck: { nod: 20 * Math.sin(2 * Math.PI * t) }, elbow_l: { flex: 60 * t } } }) };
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
  const [again] = unpackPeople(packPeople([b])), { read, ...stored } = b;
  assert.equal(typeof read, 'function');
  assert.deepEqual(again, stored);
  assert.throws(() => unpackPeople(new Uint8Array(40)), /packPeople/);
  plain.dispose();
  hatted.dispose();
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

test('dark colours keep their tone in the atlas', () => {
  const size = 16, count = size * size, linear = v => (v / 255 <= .04045 ? v / 255 / 12.92 : ((v / 255 + .055) / 1.055) ** 2.4);
  for (const tone of [[35, 39, 46], [22, 26, 24], [58, 40, 36], [124, 138, 74]]) {
    const color = Float32Array.from({ length: 3 * count }, (_, i) => linear(tone[i % 3])), rgba = decodeBlocks(compress({ color, bump: new Float32Array(2 * count), hit: new Uint8Array(count).fill(2) }, size).color[0], size, 3);
    tone.forEach((v, k) => assert.ok(Math.abs(rgba[k] - v) <= 2, `${tone} became ${rgba.slice(0, 3)}`));
  }
});

test('what lies behind shows through soft things as much as they are clear', () => {
  const pane = opacity => definePlugin({
    id: 'pane_' + 100 * opacity,
    install({ addMesh, own }) {
      const box = own(new BoxGeometry(.4, .4, .4));
      addMesh(new Mesh(box, own(new MeshStandardMaterial({ name: 'Crate', color: '#ff2000' }))), { bone: 'head', space: 'template' });
      addMesh(new Mesh(own(new BoxGeometry(.404, .404, .404)), own(new MeshStandardMaterial({ name: 'Pane', color: '#000000', opacity, transparent: true }))), { bone: 'head', space: 'template' });
    },
  });
  const mean = opacity => {
    const human = assembleHuman(syntheticHuman(), {}, { plugins: [pane(opacity)] }), { levels: [level] } = bakePerson(human, { levels: small });
    human.dispose();
    const rgba = texels(level), reds = [];
    for (let i = 0; i < rgba.length; i += 4) if (rgba[i] > 60 && rgba[i + 1] < .5 * rgba[i]) reds.push((rgba[i] / 255) ** 2.2);
    return reds.reduce((sum, v) => sum + v, 0) / reds.length;
  };
  // As on a page, which mixes display values.
  for (const opacity of [.5, .25]) assert.ok(Math.abs(mean(opacity) - (1 - opacity) ** 2.2) < .1, `${opacity}: ${mean(opacity)}`);
});

test('meshes full of holes still come down to size', () => {
  const plane = new PlaneGeometry(1, 1, 60, 60), index = [];
  for (let k = 0; k < plane.index.count; k += 6) if (Math.floor(k / 6) % 2 || Math.floor(k / 360) % 2) index.push(...plane.index.array.slice(k, k + 6));
  const light = simplify({ position: plane.attributes.position.array, index: Uint32Array.from(index) }, 120);
  assert.ok(light.index.length / 3 <= 120 && light.index.length / 3 > 60, light.index.length / 3 + ' triangles');
  assert.ok(light.into.every(v => v < light.position.length / 3));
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

test('a member who comes close becomes the full figure in the same pose', () => {
  const human = assembleHuman(syntheticHuman()), crowd = createCrowd(people, options), member = crowd.add(people[0], { position: [.5, 0, -30], heading: 1 }), away = human.root.parent;
  const casts = human.lod[0].map(mesh => mesh.castShadow), release = crowd.promote(member, human, { clip: nod, at: 420 }), { seat } = member.hero;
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
  mesh.lid.forEach((lid, v) => {
    const [x, y, z] = at(v), above = y - drop(z), r = Math.hypot(x, z);
    if (lid) assert.ok(above > .05, `the lid lies ${above} m above the edge`);
    // Below it nothing is left of the inner layer or of the face between the two.
    else if (above < .05) assert.ok(r < .06 || r > .15 && above > -.012, `cloth inside at ${[x, y, z]}`);
    if (edge.has(v) && above < .05) { hem++; assert.ok(Math.abs(above) < .012, `open at ${[x, y, z]}`); }
  });
  assert.ok(hem > 100 && mesh.lid.includes(1));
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

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' keeps outline, colours and stride when it is baked', async () => {
    const base = await loadHuman(join(folder, file)), human = assembleHuman(base, { hair: 'bob', skinHex: '#8d5b3c', wardrobe: [{ id: 'hoodie', color: '#c02020' }, { id: 'pleated_skirt', color: '#2040c0' }, 'court_sneaker'], accessories: ['backpack'] });
    const person = bakePerson(human, { clips: { walk: walkClip, stand: standClip } }), { levels: [fine, middle, light], clips } = person;
    assert.ok(fine.index.length / 3 < 4600 && middle.index.length / 3 < 1300 && light.index.length / 3 < 550);
    assert.ok(share(fine, (r, g, b) => r > 1.8 * g && r > 1.8 * b && r > 60) > .1, 'red hoodie');
    assert.ok(share(fine, (r, g, b) => b > 1.4 * r && b > 60) > .1, 'blue skirt');
    // Mean distance to the full figure, in metres, worst frame.
    assert.ok(clips.walk.miss[1] < .006 && clips.stand.miss[1] < .003, 'cloth follows the stride: ' + clips.walk.miss.map(v => v.toFixed(4)));
    assert.ok(clips.walk.speed > .8 && clips.walk.speed < 2);
    // Every vertex of the standing person lies on the figure's own surface.
    human.setPose({ surfaceY: 0 });
    human.root.updateMatrixWorld(true);
    const top = Math.max(...human.lod[0].map(mesh => new Box3().setFromObject(mesh, true).max.y));
    assert.ok(Math.abs(person.height - top) < .01, `${person.height} m against ${top} m`);
    const crowd = createCrowd([person]);
    assert.ok(crowd.stats.bytes < 1.5e6);
    crowd.dispose();
    human.dispose();
  });
}

test('a member walks a plan in the step of a full figure and turns the shoulders with it', () => {
  const human = assembleHuman(syntheticHuman()), ada = bakePerson(human, { levels: small, clips: { walk: walkClip, stand: standClip } });
  human.setPose({ surfaceY: 0 });
  const person = describeWalker(human, passersby.woman.outline), plan = planPassing({ people: [{ ...person, seed: 3 }, { ...passersby.man, seed: 4, from: 'end', enter: .3 }], path: [{ x: 0, z: 0 }, { x: 0, z: 8 }], width: 1.1, duration: 14 });
  const [track] = plan.people, crowd = createCrowd([ada], { members: 1 }), member = crowd.add(ada, { clip: 'walk' }), draw = followTrack(member, track), rest = human.bones, point = new Vector3(), up = new Vector3(0, 1, 0);
  human.setPose(openPose);
  human.root.updateMatrixWorld(true);
  // Where a joint of the member is in the world.
  const at = name => {
    const o = 12 * ada.joints.indexOf(name), m = member.pose.subarray(o, o + 12), p = rest[name].getWorldPosition(point).toArray();
    return new Vector3(...[0, 4, 8].map(r => m[r] * p[0] + m[r + 1] * p[1] + m[r + 2] * p[2] + m[r + 3])).applyAxisAngle(up, member.heading).add(member.position);
  };
  const seen = [];
  let apart = 0, turned = 0;
  for (let t = 1; t < 8; t += .1) {
    draw(t);
    seen.push([t, member.pose.slice()]);
    const { feet, chest } = trackAt(track, t), l = at('foot_l'), r = at('foot_r');
    apart = Math.max(apart, Math.abs(l.z - r.z - (feet.left.z - feet.right.z)));
    const a = at('upperarm_l').sub(at('upperarm_r'));
    turned = Math.max(turned, Math.abs(Math.atan2(a.z, a.x)));
    if (process.env.SHOW) console.log(t.toFixed(1), (l.z - r.z).toFixed(2), (feet.left.z - feet.right.z).toFixed(2), Math.atan2(a.z, a.x).toFixed(2), chest.toFixed(2));
  }
  assert.ok(apart < .2, `the feet are ${apart} m off`);
  assert.ok(turned > .6);
  for (const [t, pose] of seen.reverse()) {
    draw(t);
    assert.deepEqual(member.pose, pose, `${t} s depends on what was asked before`);
  }
  human.dispose();
  crowd.dispose?.();
});
