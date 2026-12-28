import test from 'node:test';
import { checkGripTransitions } from './support/arm-speed.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Quaternion, Raycaster, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { planDining } from 'parametric-human/solvers';
import { diningObject } from 'parametric-human/props/dining';
import { createObjectProp } from 'parametric-human/props/objects';
import { handSkin, patch } from '../src/shared/hand-contact.mjs';
import { lipReader } from '../src/solvers/rim.mjs';
import { eating } from '../src/solvers/meal-motion.mjs';
import { readObject } from '../src/solvers/object-motion.mjs';
import { partDistance } from '../src/solvers/part-distance.mjs';
import { coarseThumbGap, objectContact } from './support/object-contact.mjs';
import { cover } from './support/cover.mjs';

test('fingers follow the rounded edges of the mug and cutlery handles', t => {
  for (const [name, id] of [['mug', 'loop'], ['cut', 'pin_shaft'], ['cut', 'shaft']]) {
    const object = diningObject(name), prop = createObjectProp(object);
    t.after(() => prop.dispose());
    const part = object.parts.find(p => p.id === id), mesh = prop.root.getObjectByName(id);
    // Both the vertices and the contact surface in the handle's local frame.
    const outside = partDistance([{ ...part, center: [0, 0, 0], yaw: 0 }]), v = new Vector3();
    assert.ok(outside(part.half).gap > .001, id + ' has an invisible square corner');
    const { position } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i);
      assert.ok(Math.abs(outside(v.toArray()).gap) < .0001, id + ' grip surface differs from the mesh');
    }
  }
});

const folder = process.env.HUMAN_BASES;

test('a misspelled height cannot place the drink on a default table', () => {
  assert.throws(() => planDining(null, diningObject('glass'), { tableHeight: .7 }), /tableHeight.*seatY.*tableY/);
});

test('a meal empties its dish and a backwards seek restores the cut and soup level', t => {
  for (const name of ['cut', 'fork', 'spoon']) {
    const object = diningObject(name), path = readObject(object);
    const prop = createObjectProp(object, { segments: 12 });
    t.after(() => prop.dispose());
    const rest = prop.root.getObjectByName('remaining'), bite = prop.root.getObjectByName('bite');
    const pose = ({ offset, rotation }) => ({ position: offset.toArray(), rotation: rotation.toArray() });
    const sample = seconds => {
      const move = path.at(seconds);
      prop.apply({ moving: pose(move), fixed: pose(move.support ?? move), meal: { ...move.meal, table: [0, 0, 0] }, eaten: move.eaten });
      return { rest: rest.visible, bite: bite.visible, height: rest.position.y, pieces: rest.children.filter(p => p.visible).length,
        x: bite.position.x, remaining: move.meal.remaining };
    };
    const full = sample(0);
    const [first, second] = path.bites;
    const next = sample(second);
    assert.ok(next.bite && next.rest && next.remaining < full.remaining);
    assert.ok(name === 'spoon' ? next.height < full.height : next.pieces < full.pieces);
    const empty = sample(path.duration);
    assert.ok(!empty.rest && !empty.bite && empty.remaining === 0);
    assert.deepEqual(sample(0), full);
    // From the moment the fork rises the piece keeps its place and pose on
    // the tines, in every round.
    if (name !== 'spoon') {
      const tool = name === 'cut' ? prop.fixed : prop.moving;
      for (const arrival of path.bites) {
        sample(arrival - .75);
        const turn = tool.quaternion.clone().invert().multiply(bite.quaternion), place = tool.worldToLocal(bite.getWorldPosition(new Vector3()));
        for (const t of [arrival - .4, arrival, arrival + .12]) {
          sample(t);
          assert.ok(tool.quaternion.clone().multiply(turn).angleTo(bite.quaternion) < .001, name + ' turns the portion on the tines');
          assert.ok(tool.localToWorld(place.clone()).distanceTo(bite.getWorldPosition(new Vector3())) < 1e-4, name + ' moves the portion on the tines');
          assert.deepEqual(bite.scale.toArray(), [1, 1, 1]);
        }
      }
    }
    if (name === 'cut') {
      // Loading the blade compresses the steak. A gap should only
      // appear when the final stroke frees the fork's portion.
      const underKnife = sample(.53 * object.motion.seconds);
      assert.equal(underKnife.x, full.x);
      assert.ok(bite.scale.y < 1 && bite.position.y < .016);
      const cut = sample(object.motion.seconds + .34);
      assert.ok(cut.bite && cut.x > full.x && cut.remaining === full.remaining);
      // The points curve down into the portion, clear of the plate.
      const tine = prop.fixed.getObjectByName('pin_tine1');
      const tip = new Vector3().fromBufferAttribute(tine.geometry.attributes.position, 0);
      const height = tine.localToWorld(tip).y;
      assert.ok(height < prop.fixed.position.y, 'tines curl away from the food');
      assert.ok(height > .007, 'fork pierces the plate');
      const depth = bite.position.y + .009 - height;
      assert.ok(depth > .005 && depth < .008, 'tines should enter the top of the portion');
      // Cutting leaves the grill marks flat. From the moment the fork
      // rises they keep the same orientation relative to its handle.
      const relative = () => prop.fixed.quaternion.clone().invert().multiply(bite.quaternion);
      const pierced = relative();
      const centre = prop.fixed.worldToLocal(bite.getWorldPosition(new Vector3()));
      sample(object.motion.seconds + .55);
      assert.ok(bite.quaternion.angleTo(new Quaternion()) < .01, 'portion turns on the plate');
      sample(first);
      assert.ok(relative().angleTo(pierced) < .01, 'portion turns on the tines');
      assert.ok(prop.fixed.localToWorld(centre).distanceTo(bite.getWorldPosition(new Vector3())) < .001,
        'portion slides on the tines');
    }
    assert.ok(sample(first).bite);
    assert.deepEqual(sample(second), next);
  }
});

test('a full glass lifts more slowly and returns on a lower arc', () => {
  const glass = diningObject('glass');
  const path = readObject(glass, 'left');
  const less = diningObject('glass');
  less.parts[0].liquid.fill = .5;
  less.motion.after = .42;
  less.massKg -= .1;
  assert.ok(glass.parts[0].liquid.fill > less.parts[0].liquid.fill, 'another glass drained with this one');
  const light = readObject(less, 'left');
  // Compare the two paths at the same progress between table and lips,
  // independent of the duration of a sip.
  function half(p, back) {
    let a = 0, b = p.duration / 2;
    for (let i = 0; i < 16; i++) {
      const t = (a + b) / 2;
      if (p.at(back ? p.duration - t : t).approach < .5) a = t;
      else b = t;
    }
    return { elapsed: b, offset: p.at(back ? p.duration - b : b).offset };
  }
  const up = half(path, false), down = half(path, true);
  assert.ok(up.elapsed > half(light, false).elapsed, 'lift ignores load');
  assert.ok(up.offset.y - down.offset.y > .01, 'set-down retraces the lift');
});

test('the glass keeps tipping as the level falls and the sip ends in a swallow', () => {
  const glass = diningObject('glass');
  const path = readObject(glass, 'left');
  const [, , arrival, , leave] = path.checkpoints;
  const sip = u => path.at(arrival + u * (leave - arrival));
  const a = sip(.44), b = sip(.62);
  assert.ok(a.fill > b.fill && Math.abs(b.rotation.x) > Math.abs(a.rotation.x), 'glass frozen while draining');
  assert.ok(sip(.74).swallow > .5 && !sip(0).swallow && !sip(1).swallow);
  // The head and glass can reach their end poses smoothly and still
  // look like a single fast nod if they straighten together.
  const halfway = part => {
    let a = .7, b = 1.3;
    for (let i = 0; i < 16; i++) {
      const t = (a + b) / 2;
      if (sip(t)[part] > .5) a = t;
      else b = t;
    }
    return b * (leave - arrival);
  };
  const delay = halfway('headTip') - halfway('tip');
  assert.ok(delay > .15 && delay < .25, 'chin comes down with the glass');
  glass.motion.after += .015;
  const smaller = readObject(glass, 'left');
  const [, , start, , end] = smaller.checkpoints;
  assert.ok(end - start < leave - arrival, 'a smaller sip takes just as long');
  // An authored sip length should extend the hold alone, leaving both
  // the weighted lift and the return to the table unchanged.
  glass.motion.seconds = 2;
  const timed = readObject(glass, 'left');
  assert.equal(timed.at(start + 1.99).approach, 1);
  assert.ok(timed.at(start + 2.1).approach < 1);
  assert.ok(Math.abs(timed.duration - smaller.duration - 2 + end - start) < 1e-8);
});

test('drink tilt pauses at the lip and a heavy mug takes longer to lift and set down', () => {
  const glass = readObject(diningObject('glass'));
  const mug = readObject(diningObject('mug'));
  const down = path => path.duration - path.checkpoints[4];
  assert.ok(mug.checkpoints[2] - glass.checkpoints[2] > .1);
  assert.ok(down(mug) - down(glass) > .08);
  for (const path of [glass, mug, readObject(diningObject('takeaway'))]) {
    const [, , arrival, , leave] = path.checkpoints;
    const samples = Array.from({ length: 1 + Math.floor((leave - arrival) * 120) }, (_, i) => path.at(arrival + i / 120));
    const held = samples.filter(f => f.tip > 1 - 1e-9);
    assert.ok(held.length >= 22 && held.length <= 27, 'keep the base up for about 200 ms');
    assert.ok(held.every(f => f.approach === 1 && f.rotation.angleTo(held[0].rotation) < 1e-6));
    assert.ok(held.at(-1).larynx - held[0].larynx > .2, 'throat stays still while the base hangs');
  }
});

test('a fork or spoon eases the hand back beside the dish after the return', () => {
  for (const name of ['fork', 'spoon']) {
    const path = readObject(diningObject(name));
    for (const bite of path.bites) {
      const down = path.at(bite + 1.95), settled = path.at(bite + 2.55);
      assert.equal(down.approach, 0);
      assert.equal(settled.approach, 0);
      assert.ok(down.offset.z - settled.offset.z > .010, name + ' stops over the dish after the bite');
    }
  }
});

test('the slice comes free and the knife settles as the fork rises', t => {
  const dish = diningObject('cut'), path = readObject(dish, 'right');
  const first = path.bites[0], cut = path.at(dish.motion.seconds), bite = path.at(first);
  const piece = path.at(dish.motion.seconds + .39);
  assert.ok(Math.abs(piece.support.offset.z) > .01, 'the slice still lines up with the rest of the food');
  assert.ok(bite.offset.y + .012 < cut.offset.y, 'knife stays suspended above the plate');
  assert.ok(Math.abs(bite.offset.x) > Math.abs(cut.offset.x), 'knife stays in the path of the fork');
  // The cut travels across the dish. Its resting place stays on the
  // same side of the rim, with the handle settling under the hand.
  const last = path.at(path.bites.at(-1)), leaving = path.at(first + .61);
  assert.ok(last.offset.distanceTo(bite.offset) < .005, 'blade drifts across the rim between bites');
  const handle = frame => new Vector3(0, .15, 0).applyQuaternion(frame.rotation).add(frame.offset);
  assert.ok(handle(leaving).y < handle(bite).y - .002, 'knife hand goes rigid as the fork leaves');
  // A falling handle alone can leave the blade floating above the rim.
  const prop = createObjectProp(dish);
  t.after(() => prop.dispose());
  const plate = prop.root.getObjectByName('remaining').parent.children.find(n => n.geometry?.type === 'LatheGeometry');
  const blade = prop.moving.getObjectByName('blade'), edge = blade.geometry.attributes.position;
  const down = new Raycaster(new Vector3(), new Vector3(0, -1, 0));
  prop.root.updateMatrixWorld(true);
  for (const { offset, rotation } of [path.at(first - .4), bite, leaving, last]) {
    let gap = Infinity;
    for (let i = 0; i < edge.count; i++) {
      const p = down.ray.origin.fromBufferAttribute(edge, i).add(blade.position).applyQuaternion(rotation).add(offset);
      if (p.y > .023) continue;
      p.y += .02;
      const [hit] = down.intersectObject(plate);
      if (hit) gap = Math.min(gap, hit.distance - .02);
    }
    assert.ok(Math.abs(gap) < .001, `resting blade is ${1000 * gap} mm from plate`);
  }
  const strip = path.at(first + .47);
  assert.ok(strip.meal.withdrawal > .02 && strip.seal === 1 && strip.eaten === 1, 'fork leaves an open mouth');
});

test('chewing is uneven, stays behind closed lips and ends in a swallow before the next bite', () => {
  for (const name of ['fork', 'cut', 'spoon', 'snack', 'breadstick']) {
    const path = readObject(diningObject(name)), rounds = [];
    for (const [i, arrival] of path.bites.entries()) {
      const next = path.bites[i + 1] ?? path.duration, chews = [], sides = [];
      let high = false, swallowed = 0;
      for (let t = arrival + .62; t < next - .55; t += 1 / 60) {
        const { jaw, swallow, seal, sway, wide } = path.at(t);
        if (jaw > .1 && !high) chews.push(t);
        if (jaw > .1) assert.ok(seal === 1 && !swallow && !(wide > .01), name + ' chews with an open mouth at ' + t);
        high = jaw > .1;
        sides.push(sway);
        swallowed = Math.max(swallowed, swallow);
      }
      assert.ok(swallowed > .95, name + ' never swallows');
      assert.ok(chews.length >= 5 && chews.length <= 8, name + ' chews ' + chews.length + ' times');
      const gaps = chews.slice(1).map((t, i) => t - chews[i]);
      assert.ok(Math.max(...gaps) - Math.min(...gaps) > .04, 'jaw ticks at a fixed rate');
      // The food stays on one side.
      assert.ok(Math.min(...sides) === 0 || Math.max(...sides) === 0);
      rounds.push([chews.length, ...gaps].map(v => v.toFixed(2)).join());
    }
    assert.equal(new Set(rounds).size, rounds.length, name + ' repeats a round');
  }
});

test('the head tips back with every stroke of the jaw and stays back over a mouthful', () => {
  const path = readObject(diningObject('fork')), [arrival] = path.bites;
  const at = t => {
    const move = path.at(t), entry = { gaze: { weight: 1, headWeight: 1 }, joints: { spine: { lean: 0, twist: 0 } } };
    eating(entry, { ...move, bow: 0, glance: 0, brace: 0 });
    return { jaw: move.jaw, full: move.full, swallow: move.swallow, open: entry.morphs.jaw_open, pitch: entry.joints.head.pitch };
  };
  const chews = Array.from({ length: 180 }, (_, i) => at(arrival + .9 + i / 60)).filter(f => f.full === 1 && !f.swallow);
  assert.ok(chews.length > 100);
  const wide = chews.reduce((a, b) => b.jaw > a.jaw ? b : a), shut = chews.reduce((a, b) => b.open < a.open ? b : a);
  assert.ok(wide.pitch < shut.pitch - .5, `pitch ${wide.pitch} with the jaw down, ${shut.pitch} with it up`);
  assert.ok(shut.pitch < -1.5, 'the head comes down on a full mouth');
});

const cases = [
  ...cover({ name: ['spoon', 'fork', 'cut', 'snack', 'glass', 'mug', 'bottle', 'takeaway'],
    family: ['male', 'female'], hand: ['left', 'right'], mode: ['standing', 'seated'] }, {
    fixed: [
      { name: 'cut', mode: 'seated', family: 'female', hand: 'left' },
      { name: 'mug', mode: 'seated', family: 'male', hand: 'right' },
      { name: 'spoon', mode: 'seated', family: 'male', hand: 'right' },
      { name: 'fork', mode: 'standing', family: 'female', hand: 'left' },
      { name: 'takeaway', mode: 'walking' }, { name: 'bottle', mode: 'walking' },
      { name: 'cut', mode: 'seated', family: 'male', hand: 'right' },
    ],
  }),
  { name: 'snack', mode: 'seated', family: 'female', hand: 'right' },
  { name: 'breadstick', mode: 'seated', family: 'male', hand: 'right' },
  { name: 'breadstick', mode: 'standing', family: 'female', hand: 'left' },
];

if (folder) for (const { name, family, hand, mode } of cases) {
  test(mode + ' with ' + name + ' keeps the working end and its holder together (' + hand + ')', async t => {
    const broad = name === 'spoon' || (name === 'fork' && mode === 'standing');
    const figure = broad ? { level: 'live', build: 'broad', proportions: { hand: 1.08 } }
      : name === 'cut' && hand === 'right' ? { level: 'live', build: 'athletic', proportions: { hand: 1.08 } }
      : { level: { name: 'crowd', body: 'full' } };
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), {
      ...figure, wardrobe: ['long_sleeve', 'trousers'],
    });
    t.after(() => human.dispose());
    const object = diningObject(name, hand);
    // A mug described handle first still stands on its base.
    if (name === 'mug') object.parts.reverse();
    const plan = planDining(human, object, { hand, mode });
    checkGripTransitions(human, plan);
    const prop = createObjectProp(object);
    t.after(() => prop.dispose());
    const sample = time => {
      const frame = plan.sample(time);
      prop.apply(frame);
      for (const [side, { part, open }] of Object.entries(frame.hands)) {
        const gaps = objectContact(human, side, object.parts, frame);
        for (const [id, digits] of Object.entries(gaps)) {
          for (const [d, gap] of Object.entries(digits)) {
            assert.ok(gap > -.001, `${side} ${d} in ${id} by ${-gap} at ${time}`);
          }
        }
        // Leaning in for the bite must not push the hand off a resting knife.
        if (name === 'cut') {
          const miss = frame.arms[side].positionError;
          assert.ok(miss < .001, `${side} hand ${miss} from its place at ${time}`);
        }
        if (!open && name === 'mug') {
          assert.ok(gaps.handle.thumb < .001, 'thumb misses the upper rail');
          assert.ok(gaps.loop.index < .001 && gaps.loop.middle < .001, 'fingers off the mug handle');
          continue;
        }
        const carrying = part === 'pin_shaft' ? ['thumb', 'index', 'middle', 'ring'] : ['thumb', 'index'];
        if (!open) for (const d of carrying)
          assert.ok(gaps[part][d] < .001, `${side} ${d} off ${part}`);
      }
      return frame;
    };
    const middle = (plan.contact + plan.release) / 2;
    const frame = sample(middle);
    if (name === 'mug') {
      // Contact on the outside alone cannot carry the mug by its handle.
      const { mesh, sources, region } = handSkin(human.skeleton, hand);
      const post = object.parts.find(p => p.id === 'loop');
      const origin = new Vector3().fromArray(frame.moving.position);
      const inverse = new Quaternion().fromArray(frame.moving.rotation).invert();
      const p = new Vector3(), inside = new Set();
      for (const [i, id] of sources.entries()) {
        mesh.getVertexPosition(id, p).applyMatrix4(mesh.matrixWorld).sub(origin).applyQuaternion(inverse);
        if (Math.abs(p.y - post.center[1]) < post.half[1] && Math.abs(p.z) < post.half[2]
          && Math.abs(p.x) < Math.abs(post.center[0]) - post.half[0] - .003) inside.add(region[i]);
      }
      assert.ok(inside.has(1) && inside.has(2), 'index and middle must hook through the handle');
    }
    if (object.motion.type === 'cut') {
      const front = sample(.6).moving.position, back = sample(1).moving.position;
      assert.ok(Math.abs(front[2] - back[2]) > .035);
      const cutting = sample(1.2);
      assert.ok(cutting.fixed.position[1] > plan.tableY && cutting.fixed.position[1] < plan.tableY + .02);
      assert.ok(cutting.fixed.position[0] !== cutting.moving.position[0]);
    }
    if (plan.bites?.length) {
      const piece = prop.root.getObjectByName('bite'), whole = prop.root.getObjectByName('whole');
      // A roll is one piece until the teeth have parted it.
      const food = () => piece.visible || whole?.visible === true;
      const [arrival] = plan.bites;
      const lips = lipReader(human);
      // How far the outermost point of the food stands in front of the lips.
      const ahead = () => {
        const { upper, lower, inward } = lips(), p = new Vector3();
        const edge = Math.max(upper.dot(inward), lower.dot(inward));
        let least = Infinity;
        prop.root.updateMatrixWorld(true);
        piece.traverse(({ geometry, matrixWorld }) => {
          for (let i = 0; geometry && i < geometry.attributes.position.count; i++)
            least = Math.min(least, p.fromBufferAttribute(geometry.attributes.position, i).applyMatrix4(matrixWorld).dot(inward));
        });
        return edge - least;
      };
      const raised = sample(arrival + .01);
      assert.ok(food() && human.mouth.opening > 15, 'mouth too small for the food');
      if (object.motion.handheld) {
        const skin = handSkin(human.skeleton, hand), { mesh, sources } = skin;
        const [part] = object.parts;
        const centre = new Vector3().fromArray(part.center);
        const { position, rotation } = raised.moving;
        const inverse = new Quaternion().fromArray(rotation).invert();
        const origin = new Vector3().fromArray(position), v = new Vector3();
        const pads = ['thumb.pulp.pad', 'index.pulp.pad'].map(name => {
          const { ids, weight } = patch(skin, name), point = new Vector3();
          for (const [i, id] of ids.entries()) point.addScaledVector(mesh.getVertexPosition(sources[id], v), weight[i]);
          mesh.localToWorld(point).sub(origin).applyQuaternion(inverse).sub(centre).setY(0);
          assert.ok(Math.abs(point.length() - part.radius) < .003, name + ' off the food');
          return point.normalize();
        });
        assert.ok(pads[0].dot(pads[1]) < -.7, 'fingertip pads must oppose each other across the food');
        const { palm, pinky } = objectContact(human, hand, object.parts, raised)[part.id];
        assert.ok(palm > .015 && pinky > .003, 'food is braced in the fist');
        const beforeSettle = sample(arrival + 1.77).arms[hand].position;
        const afterSettle = sample(arrival + 2.44).arms[hand].position;
        assert.ok(afterSettle.y < beforeSettle.y - .004, 'wrist does not settle after the bite');
      }
      // Food may only vanish whole, behind lips that have shut.
      let before;
      for (let t = arrival + .02; t < arrival + .8; t += .02) {
        sample(t);
        if (!food()) break;
        if (!piece.visible) continue;
        before = { opening: human.mouth.opening, ahead: name === 'spoon' ? -1 : ahead(), t };
      }
      assert.ok(before && !food() && human.mouth.opening < 1, 'food vanishes in an open mouth');
      assert.ok(before.ahead < 0, `food stands ${1000 * before.ahead} mm out of the mouth as it vanishes`);
      const chewing = sample(arrival + 1);
      assert.ok(chewing.eaten === 1 && human.mouth.opening < 1, 'lips part with the jaw while chewing');
      if (name === 'cut') {
        const side = hand === 'left' ? 'right' : 'left';
        const { position, elbow, quaternion } = raised.arms[side];
        const palm = handSkin(human.skeleton, side).model.palm.along.clone().applyQuaternion(quaternion);
        assert.ok(position.clone().sub(elbow).angleTo(palm) < Math.PI / 3, 'wrist folded back at the mouth');
        // Testing only the centre misses a corner of the slice
        // protruding through the lower lip as the fork comes out.
        for (const t of [.02, .08, .14]) {
          sample(arrival + t);
          const closing = lips();
          assert.ok(piece.visible && ahead() < 0 && closing.upper.distanceTo(piece.getWorldPosition(new Vector3())) < .05,
            'food crosses the closing lips or leaves the mouth');
        }
        // Check the outer tines too, as the fork comes in obliquely.
        const points = prop.fixed.children.filter(p => p.name.startsWith('pin_tine'));
        assert.ok(points.length);
        for (const t of [arrival - .32, arrival + .48, arrival + .61, arrival + .80]) {
          sample(t);
          const { lower } = lips();
          for (const tine of points) {
            const tip = new Vector3().fromBufferAttribute(tine.geometry.attributes.position, 0);
            assert.ok(tine.localToWorld(tip).z > lower.z, 'tines cross the chin at ' + t);
          }
        }
      }
      if (name === 'spoon') {
        const nearest = coarseThumbGap(human, hand, object.parts.find(p => p.id === 'shaft'), sample(arrival + .01).moving);
        assert.ok(Math.abs(nearest) < .001, 'coarse thumb to spoon gap ' + nearest);
      }
      if (name === 'fork' || name === 'spoon') {
        // The wrist can reach its sideways limit on the way down even
        // when the grip is exact at both the mouth and the plate.
        for (let t = arrival; t < plan.release; t += .08) {
          if (sample(t).approach === 0) break;
        }
      }
    } else {
      assert.equal(frame.approach, 1);
      const { shoulder, elbow } = frame.arms[hand];
      assert.ok(shoulder.y - elbow.y > .05, 'elbow at shoulder height while drinking');
      const part = object.parts.find(p => p.id === object.motion.rim);
      const inverse = new Quaternion().fromArray(frame.moving.rotation).invert();
      const centre = new Vector3().fromArray(frame.moving.position);
      const offset = new Vector3().fromArray(part.center);
      const face = human.lod[0].find(m => m.material.name === 'Human_skin');
      const chart = face.geometry.attributes.uv1, p = new Vector3();
      let lip = Infinity, clearance = Infinity;
      for (let i = 0; i < chart.count; i++) {
        const x = 4 * (chart.getX(i) - .5), y = 4 * (chart.getY(i) - .5), r = Math.hypot(x, y);
        if (r < .95 || r > 2.3) continue;
        face.getVertexPosition(i, p).applyMatrix4(face.matrixWorld).sub(centre).applyQuaternion(inverse).sub(offset);
        const radial = Math.hypot(p.x, p.z) - part.radius;
        if (r < 1.15 && y > 0) lip = Math.min(lip, Math.hypot(radial, p.y - part.height / 2));
        if (r > 1.2) clearance = Math.min(clearance, Math.max(radial, Math.abs(p.y) - part.height / 2));
      }
      assert.ok(lip < .001, 'rim misses lower lip');
      assert.ok(clearance > 0, 'vessel meets face beyond the lips');
      if (name === 'mug') {
        sample(plan.contact - .16);
        sample(plan.release + .16);
      }
      const start = sample(plan.contact), finish = sample(plan.release);
      assert.ok(finish.fill < start.fill);
      if (mode === 'walking') {
        assert.ok(finish.walking.pelvis.z - start.walking.pelvis.z > 1);
        assert.ok(finish.moving.position[2] - start.moving.position[2] > 1);
      } else {
        // The grip settles while the glass starts to move, and loosens as
        // it lands. By then it is still within a hair of the table.
        const away = p => Math.hypot(...p.map((v, i) => v - sample(0).moving.position[i]));
        for (const { position } of [start.moving, finish.moving]) assert.ok(away(position) < .003, 'glass off the table while the hand is open');
        assert.ok(away(sample(plan.duration).moving.position) < 1e-9);
        assert.ok(Math.abs(sample(0).moving.position[1] - plan.tableY) < 1e-9);
        const { mesh, sources } = handSkin(human.skeleton, hand), p = new Vector3();
        // A tilted hand can pass through the table as the grip opens.
        for (const time of [plan.release, 0, .4 * plan.contact, .65 * plan.contact, plan.release + .4, plan.duration]) {
          sample(time);
          let height = Infinity;
          for (const i of sources) {
            mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
            height = Math.min(height, p.y - plan.tableY);
          }
          assert.ok(height >= -.001, 'hand through the tabletop');
          if (time === 0 || time === plan.duration) assert.ok(height < .001, 'hand above the table at rest');
        }
      }
    }
    assert.deepEqual(sample(middle).moving, frame.moving);
    if (name === 'glass') {
      // The lower lip comes down to receive the rim. A closed pout
      // throughout the lift can pass the distance check on its own.
      const [, , arrival, , leave] = readObject(object, hand).checkpoints;
      sample(plan.contact + arrival);
      assert.ok(human.mouth.opening > 2, 'lips stay shut as the rim arrives');
      assert.ok(human.mouth.opening < 8, 'mouth opens as wide for the rim as for a bite');
      sample(plan.contact + arrival + .74 * (leave - arrival));
      assert.ok(human.mouth.opening < 2, 'lips stay apart during the swallow');
      // The far rim can hit the nose just as the first edge reaches the
      // mouth, before the head tilts back for the last sip.
      const last = structuredClone(object);
      last.parts[0].liquid.fill = .2;
      last.motion.after = .11;
      last.motion.tiltDeg = 81.1;
      const sip = planDining(human, last, { hand, mode });
      const face = human.lod[0].find(m => m.material.name === 'Human_skin');
      const { uv1, skinIndex } = face.geometry.attributes;
      const head = human.skeleton.bones.indexOf(human.bones.head);
      const outside = partDistance(last.parts), p = new Vector3();
      for (const t of readObject(last, hand).checkpoints.slice(2, 5)) {
        const { moving } = sip.sample(sip.contact + t);
        const inverse = new Quaternion().fromArray(moving.rotation).invert();
        const centre = new Vector3().fromArray(moving.position);
        let clearance = Infinity;
        for (let i = 0; i < skinIndex.count; i++) {
          if (skinIndex.getX(i) !== head || Math.hypot(uv1.getX(i) - .5, uv1.getY(i) - .5) <= .3) continue;
          face.getVertexPosition(i, p).applyMatrix4(face.matrixWorld).sub(centre).applyQuaternion(inverse);
          clearance = Math.min(clearance, outside(p.toArray()).gap);
        }
        assert.ok(clearance > 0 && Number.isFinite(clearance), 'nearly empty glass hits face at ' + t);
      }
    }
  });
}
