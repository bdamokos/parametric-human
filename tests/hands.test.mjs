// Joints and skin of the hand, on the synthetic figure and on built bases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { gripTarget, planHandTransition, planHandshape, solveFingerGrasp, solveGrip, solveHandChain } from 'parametric-human/solvers';
import { FINGERS, anglesOf, dragNeighbours, handModel, namedAngles } from '../src/shared/hand-model.mjs';
import { HANDSHAPES, LETTERS, preparedHandshape } from '../src/shared/hand-library.mjs';
import { claspHands } from '../src/solvers/hand-holding.mjs';
import { handAnatomy } from '../src/solvers/grip-hand.mjs';
import { contacts, handSkin, overlap } from '../src/shared/hand-contact.mjs';
import { handFlesh } from '../src/shared/hand-flesh.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const near = (a, b, tolerance, message) => assert.ok(Math.abs(a - b) <= tolerance, `${message}: ${a} against ${b}`);
const fist = Object.fromEntries(FINGERS.map(digit => [digit, { mcp: 85, pip: 95, dip: 55 }]));
// How far digits run into each other, on the skin as it is drawn: a clenched
// hand is squeezed flat where it presses on itself.
const depths = (skeleton, side) => {
  const flesh = handFlesh(skeleton, side), { model } = flesh.skin;
  return values => {
    model.apply(values);
    flesh.update();
    return overlap(flesh.skin);
  };
};
const bend = ({ mcp, pip, dip }) => mcp + pip + dip;

test('angles survive the trip through the joints', () => {
  const { skeleton } = assembleHuman(syntheticHuman());
  for (const side of ['left', 'right']) {
    const model = handModel(skeleton, side);
    const asked = anglesOf(model, { ...fist, index: { mcp: 70, spread: 12, pip: 40, dip: 9 }, pinky: { cup: 20, mcp: 80, spread: -9 },
      thumb: { abduct: -21, flex: 17, roll: 22, mcp: 25, ip: 41 } });
    model.apply(asked);
    model.measure().forEach((value, i) => near(value, asked[i], 1e-9, `${side} ${model.angles[i].digit} ${model.angles[i].control}`));
    assert.throws(() => anglesOf(model, { index: { cup: 5 } }), RangeError);
    const opposed = anglesOf(model, { thumb: { abduct: 18, flex: 26, roll: 75, mcp: 20, ip: 10 } });
    model.apply(opposed);
    model.measure().forEach((value, i) => near(value, opposed[i], 1e-9, `${side} opposed ${model.angles[i].digit} ${model.angles[i].control}`));
  }
});

test('loose fingers curl as the wrist bends back and open as it drops', () => {
  const human = assembleHuman(syntheticHuman()), { skeleton } = human, models = ['left', 'right'].map(side => handModel(skeleton, side));
  const curls = pose => (human.setPose(pose), models.map(model => namedAngles(model, model.measure())));
  const hang = wrist => curls({ armOffset: Object.fromEntries(['left', 'right'].map(side => [side, { ['wrist_' + side[0]]: wrist }])) });
  const locals = () => models.flatMap(model => model.hinges.map(({ bone }) => bone.quaternion.toArray()));
  human.setPose({});
  const still = locals(), rest = curls({});
  // A straight or merely turned wrist leaves the hand as it was, to the last bit.
  hang({ flex: 0, abduct: 0, twist: 25 });
  assert.deepEqual(locals(), still);
  // Beside the thigh the hand bends back as it swings out.
  for (const [out, k] of [[30, 1], [-30, -1]]) for (const [i, hand] of hang({ abduct: out }).entries()) for (const digit of FINGERS) {
    for (const [name, share] of [['mcp', .3], ['pip', .425], ['dip', .158]]) near(hand[digit][name] - rest[i][digit][name], Math.max(-rest[i][digit][name] - (name === 'dip' ? 8 : name === 'mcp' ? 25 : 0), k * 30 * share), .4, `${digit} ${name} at ${out}`);
  }
  // Fingers that the caller poses stay.
  const own = { left: { index: { mcp: 10, pip: 20, dip: 5 } } }, bent = curls({ fingers: own, armOffset: { left: { wrist_l: { abduct: 30 } } } })[0];
  for (const digit of FINGERS) for (const name of ['mcp', 'pip', 'dip']) near(bent[digit][name], own.left[digit]?.[name] ?? rest[0][digit][name], 1e-6, digit + ' ' + name);
  human.dispose();
});

test('a finger draws its neighbours along, more in old age, but none that holds something', () => {
  const human = assembleHuman(syntheticHuman()), model = handModel(human.skeleton, 'left'), from = anglesOf(model, Object.fromEntries(FINGERS.map(digit => [digit, { mcp: 20, pip: 20, dip: 10 }])));
  const to = anglesOf(model, { index: { mcp: 50 } }, from), follow = options => { const angles = namedAngles(model, dragNeighbours(model, from, to, 'index', options)); return FINGERS.map(digit => angles[digit].mcp - 20); };
  const [index, middle, ring, pinky] = follow({ age: 25 });
  assert.ok(Math.abs(index - 30) < 1e-9 && middle > ring && ring > pinky && pinky >= 0);
  assert.ok(follow({ age: 78 })[1] > 1.5 * middle);
  near(follow({ held: ['middle'] })[1], 0, 1e-9, 'a finger that holds');
  human.dispose();
});

test('half-rotation joints follow fingers posed by hand', () => {
  const { root, bones } = assembleHuman(syntheticHuman());
  root.updateMatrixWorld(true);
  const [limb, helper] = [bones.index_02_l, bones.index_02_half_l], rest = helper.quaternion.clone(), start = limb.quaternion.clone();
  limb.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 1.4));
  root.updateMatrixWorld(true);
  near(rest.angleTo(helper.quaternion), .7, 1e-6, 'half the turn');
  limb.quaternion.copy(start);
  root.updateMatrixWorld(true);
  near(rest.angleTo(helper.quaternion), 0, 1e-6, 'back at rest');
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  test(file + ' bends at the anatomical joints', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => h.dispose());
    const length = contract.families[h.recipe.family].variants.standard.proportions.hand;
    for (const side of ['left', 'right']) {
      const skin = handSkin(h.skeleton, side), { model } = skin, { bind, palm } = model, p = new Vector3();
      const local = v => [v.dot(palm.radial), v.dot(palm.normal), v.dot(palm.along)];
      let low = 0, high = 0;
      for (let i = 0; i < skin.count; i++) {
        const [x, , z] = local(p.fromArray(skin.rest, 3 * i));
        if (Math.abs(z - .43 * length) > .03 * length || x > .2 * length) continue;
        [low, high] = [Math.min(low, x), Math.max(high, x)];
      }
      const { fingers, thumb } = handAnatomy('right', length, high - low);
      for (const { name, mcp } of fingers) {
        const [x, , z] = local(bind[name + '_01'].p), off = Math.hypot(x - mcp[0], z - mcp[2]);
        assert.ok(off < .003, `${side} ${name} knuckle is ${off} m from the reference`);
      }
      const [x, y, z] = local(bind.thumb_01.p), [a, b, c] = thumb.basePos, off = Math.hypot(x - a, y + b, z - c);
      assert.ok(off < .003, `${side} thumb base is ${off} m from the reference`);

      // Skin on the back of each knuckle stays out as the finger folds.
      const over = FINGERS.map(name => {
        const at = bind[name + '_01'].p, back = [];
        for (let i = 0; i < skin.count; i++) {
          const d = p.fromArray(skin.rest, 3 * i).sub(at), out = -d.dot(palm.normal);
          if (out > 0 && out < .016) back.push([Math.hypot(d.dot(palm.radial), d.dot(palm.along)), i]);
        }
        return back.sort((a, b) => a[0] - b[0]).slice(0, 3).map(([, i]) => i);
      });
      const heights = () => FINGERS.map((name, k) => {
        const hinge = model.hinges.find(j => j.name === name + '_01');
        return Math.max(...over[k].map(i => p.fromArray(skin.posed, 3 * i).distanceTo(hinge.p)));
      });
      assert.equal(overlap(skin, model.rest).digits, 0);
      const flat = heights();
      overlap(skin, anglesOf(model, fist));
      heights().forEach((height, k) => assert.ok(height > .88 * flat[k], `${side} ${FINGERS[k]} knuckle sinks from ${flat[k]} to ${height}`));

      // The outer metacarpals close the palm round an object.
      const knuckle = () => model.hinges.find(j => j.name === 'pinky_01').p.dot(palm.normal);
      model.solve(anglesOf(model, { ring: { cup: 0 }, pinky: { cup: 0 } }));
      const open = knuckle();
      model.solve(anglesOf(model, { ring: { cup: 10 }, pinky: { cup: 25 } }));
      assert.ok(knuckle() - open > .015, 'cupping lifts the little knuckle by ' + (knuckle() - open));
    }
  });

  test(file + ' hangs its hands in a cascade', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => h.dispose());
    for (const side of ['left', 'right']) {
      const model = handModel(h.skeleton, side), skin = handSkin(h.skeleton, side);
      h.setPose({});
      const angles = namedAngles(model, model.measure()), curl = FINGERS.map(name => bend(angles[name]));
      curl.slice(1).forEach((value, i) => assert.ok(value > curl[i] + 1, side + ' curl ' + curl));
      assert.ok(overlap(skin, model.measure()).digits < .0005);
      solveFingerGrasp(h.skeleton, side, 'pinch');
      assert.ok(overlap(skin, model.measure()).digits < .0005, 'pinch');
      solveFingerGrasp(h.skeleton, side, 'relaxed');
      const again = namedAngles(model, model.measure());
      for (const name of FINGERS) near(bend(again[name]), bend(angles[name]), .01, side + ' ' + name);
      assert.ok(again.thumb.roll >= HANDSHAPES.relaxed.angles.thumb.roll - .01);
    }
  });

  // The index finger pointed ahead while the little one curled up, so that a hand
  // seen from the side in a walk looked like a claw. People curl all four about
  // as far: 12 degrees apart in Lee and Jung (2014).
  test(file + ' hangs its fingers together, none pointing ahead of the others', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => h.dispose());
    h.setPose({});
    h.root.updateMatrixWorld(true);
    const at = name => h.bones[name].getWorldPosition(new Vector3());
    for (const [s, side] of [['l', 'left'], ['r', 'right']]) {
      const { normal, along: distal } = handModel(h.skeleton, side).palm, ahead = v => v.clone().transformDirection(h.bones['hand_' + s].matrixWorld);
      const [front, along] = [normal, distal].map(ahead), points = FINGERS.map(name => {
        const end = at(name + '_03_' + s).sub(at(name + '_02_' + s));
        return Math.atan2(end.dot(front), end.dot(along)) * 180 / Math.PI;
      });
      assert.ok(Math.max(...points) - Math.min(...points) < 20, `${side} fingers point ${points.map(Math.round)} degrees off the palm`);
    }
  });

  test(file + ' keeps the thumb beside a flat or open palm', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => h.dispose());
    for (const side of ['left', 'right']) {
      const skin = handSkin(h.skeleton, side), { model } = skin, p = new Vector3();
      const front = regions => Math.max(...regions.flatMap(r => skin.members[r]).map(i => p.fromArray(skin.posed, 3 * i).dot(model.palm.normal)));
      for (const grasp of ['flat_palm', 'open_support']) {
        solveFingerGrasp(h.skeleton, side, grasp);
        assert.ok(overlap(skin, model.measure()).digits < .0005, side + ' ' + grasp);
        const beyond = front([0]) - front([1, 2, 3, 4, 5]);
        assert.ok(beyond < .001, `${side} ${grasp} thumb stands ${beyond} m in front of the palm`);
      }
    }
  });

  test(file + ' finds its handshapes prepared', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => h.dispose());
    // The stored angles are those of the left hand.
    for (const side of ['left', 'right']) {
      const model = handModel(h.skeleton, side);
      for (const [name, { contacts, settle }] of Object.entries({ ...HANDSHAPES, ...LETTERS })) if (contacts || settle)
        assert.ok(preparedHandshape(model, name)?.difference < .001, `Run npm run handshapes: ${side} ${name}`);
      if (side === 'right') continue;
      const { values } = planHandshape(h.skeleton, side, { ...HANDSHAPES.pad_pinch }, { tries: 12 }), stored = preparedHandshape(model, 'pad_pinch').values;
      values.forEach((value, i) => near(value, stored[i], .01, `Run npm run handshapes: ${side} ${model.angles[i].digit} ${model.angles[i].control}`));
    }
  });

  test(file + ' closes every handshape on its own skin', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => h.dispose());
    for (const side of ['left', 'right']) {
      const skin = handSkin(h.skeleton, side), { angles } = skin.model, drawn = depths(h.skeleton, side);
      for (const name of [...Object.keys(HANDSHAPES), ...Object.keys(LETTERS)]) {
        const { values, contacts } = planHandshape(h.skeleton, side, name), { press } = { ...HANDSHAPES, ...LETTERS }[name], { digits, palm, pair } = press ? drawn(values) : overlap(skin, values);
        assert.ok(digits < .0005 && palm < .0012, `${side} ${name} overlaps ${pair} by ${digits}, palm ${palm}`);
        values.forEach((value, i) => assert.ok(value >= angles[i].low - 1e-4 && value <= angles[i].high + 1e-4, `${side} ${name} ${angles[i].digit} ${angles[i].control}`));
        const wanted = { ...HANDSHAPES, ...LETTERS }[name].contacts;
        for (const [i, { a, b, gap }] of contacts.entries()) assert.ok(Math.abs(gap - (wanted[i].gap ?? 0)) < .001, `${side} ${name} leaves ${gap} between ${a} and ${b}`);
        // Pad to pad, not on the side of the thumb.
        if (['pad_pinch', 'tip_pinch', 'tripod', 'F', 'O'].includes(name)) for (const { a, b, facing } of contacts) assert.ok(facing < 18, `${side} ${name}: ${a} meets ${b} ${facing} degrees askew`);
      }
      for (let radius = .006; radius < .043; radius += .0035) {
        solveFingerGrasp(h.skeleton, side, { type: 'cylinder', radius });
        const { digits, pair } = overlap(skin, skin.model.measure());
        assert.ok(digits < .0005, `${side} bar of ${radius} presses ${pair} together by ${digits}`);
      }
    }
  });

  // Catches two pads that only graze each other in one point, as hard balls do.
  test(file + ' flattens the pads that hold each other', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => h.dispose());
    for (const side of ['left', 'right']) {
      const flesh = handFlesh(h.skeleton, side), { model, link, faces, posed } = flesh.skin;
      for (const name of ['pad_pinch', 'tip_pinch', 'F']) {
        model.apply(planHandshape(h.skeleton, side, name).values);
        flesh.update();
        // What lies within a tenth of a millimetre of the other digits.
        const touching = new Set(), area = { thumb_03: 0, index_03: 0 }, [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
        contacts(flesh.skin, 1e-4, i => void touching.add(i), { palm: false });
        for (const face of faces) {
          const end = model.hinges[link[face[0]]]?.name;
          if (!(end in area) || !face.every(i => touching.has(i))) continue;
          [a, b, c].forEach((p, k) => p.fromArray(posed, 3 * face[k]));
          area[end] += 5e5 * b.sub(a).cross(c.sub(a)).length();
        }
        for (const [end, size] of Object.entries(area)) assert.ok(size > 8, `${side} ${name}: ${end} touches with ${size.toFixed(1)} mm²`);
        assert.ok(overlap(flesh.skin).digits < .0004, `${side} ${name}: the pads run into each other`);
      }
    }
  });

  // Solved from nothing, the thumb of a slim hand came out beside the index finger.
  test(file + ' keeps thumb and fingers in their order on other builds', async t => {
    const base = await loadHuman(join(folder, file));
    for (const build of ['lean', 'broad']) {
      const h = assembleHuman(base, { build });
      t.after(() => h.dispose());
      for (const name of ['T', 'F', 'O']) for (const { a, b, gap, distance } of planHandshape(h.skeleton, 'left', name).contacts)
        assert.ok(Math.abs(gap) < .001 && distance < .012, `${build} ${name}: ${a} is ${distance} from ${b}`);
      // The end of the thumb of a T shows between index and middle finger. It lay
      // across the middle finger, with a sharp bend.
      const { model, values } = planHandshape(h.skeleton, 'left', 'T');
      model.solve(values);
      const [tip, middle] = ['thumb_03', 'middle_02'].map(joint => model.hinges.find(({ name }) => name === joint)), past = new Vector3(0, .025, 0).applyQuaternion(tip.q).add(tip.p).sub(middle.p).dot(model.palm.radial);
      assert.ok(past > .004, `${build} T: the thumb ends ${past} before the middle finger`);
    }
  });

  // Skin of the folded web that only lies behind the ring finger must not hold
  // the little finger back.
  test(file + ' brings the thumb to the little finger', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)), { level: 'live' });
    t.after(() => h.dispose());
    const shape = { angles: { index: { mcp: 12, pip: 20, dip: 10, spread: 5 }, middle: { mcp: 18, pip: 24, dip: 12 }, ring: { cup: 8, mcp: 38, pip: 34, dip: 16, spread: -2 },
      pinky: { cup: 22, mcp: 62, pip: 38, dip: 14, spread: -2 }, thumb: { abduct: 30, flex: 38, roll: 44, mcp: 34, ip: 14 } }, contacts: [{ a: 'thumb.pad', b: 'pinky.pad', face: .8 }] };
    const { contacts: [{ gap }], overlap: { digits } } = planHandshape(h.skeleton, 'left', shape);
    assert.ok(Math.abs(gap) < .001 && digits < .0005, `leaves ${gap}, overlaps by ${digits}`);
  });

  // Catches a shelf over the wrist, a pit beside it and a web that folds where the thumb leaves the palm.
  test(file + ' turns the skin round the root of the thumb without a fold', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)), { level: 'live' }), skin = h.lod[0].find(mesh => mesh.material.name === 'Human_skin');
    t.after(() => h.dispose());
    const { index, attributes: { position } } = skin.geometry, model = handModel(h.skeleton, 'left'), joint = name => new Vector3().setFromMatrixPosition(h.bones[name].matrixWorld);
    const drawn = () => { h.root.updateMatrixWorld(true); const known = []; return i => known[i] ??= skin.getVertexPosition(i, new Vector3()).applyMatrix4(skin.matrixWorld); };
    const cross = (at, [a, b, c]) => at(b).clone().sub(at(a)).cross(at(c).clone().sub(at(a)));
    model.apply(model.rest);
    const rest = drawn(), root = joint('thumb_01_l'), knuckle = joint('thumb_02_l'), length = root.distanceTo(knuckle), faces = [], edges = new Map(), middle = new Vector3();
    for (let k = 0; k < index.count; k += 3) {
      const face = [0, 1, 2].map(j => index.getX(k + j));
      if (rest(face[0]).distanceTo(root) > 2 * length) continue;
      middle.set(0, 0, 0);
      for (const i of face) middle.addScaledVector(rest(i), 1 / 3);
      if (middle.distanceTo(root) > 1.05 * length || middle.distanceTo(knuckle) < .45 * length) continue;
      const id = faces.push({ face, area: cross(rest, face).length() }) - 1, ends = face.map(i => [0, 1, 2].map(j => Math.round(1e6 * position.getComponent(i, j))).join());
      ends.forEach((a, j) => { const edge = [a, ends[(j + 1) % 3]].sort().join('|'); (edges.get(edge) ?? edges.set(edge, []).get(edge)).push(id); });
    }
    for (const [name, thumb] of Object.entries({ out: { abduct: 42, flex: 0, roll: 20, mcp: 5, ip: 5 }, opposed: { abduct: 37, flex: 12, roll: 48, mcp: 14, ip: 10 } })) {
      model.apply(anglesOf(model, { thumb }));
      const at = drawn(), normals = faces.map(({ face }) => cross(at, face)), corners = [...edges.values()].flatMap(([a, b]) => b === undefined ? [] : 180 / Math.PI * normals[a].angleTo(normals[b]));
      assert.ok(Math.max(...corners) < 60, `${name}: the skin folds by ${Math.max(...corners).toFixed(0)}°`);
      const sizes = normals.map((n, k) => n.length() / faces[k].area).sort((a, b) => a - b), most = sizes[Math.floor(.99 * sizes.length)];
      assert.ok(most < 1.7, `${name}: the skin stretches to ${most.toFixed(2)} of its size`);
    }
  });

  test(file + ' hangs the hands of each person in their own way, with every finger clear', async t => {
    const base = await loadHuman(join(folder, file)), make = options => {
      const h = assembleHuman(base, options);
      t.after(() => h.dispose());
      return ['left', 'right'].map(side => {
        const skin = handSkin(h.skeleton, side), values = skin.model.measure();
        assert.ok(overlap(skin, values).digits < .0005, `${JSON.stringify(options)} ${side}`);
        return ['index', 'middle', 'ring', 'pinky'].map(digit => values[skin.model.find[digit + '.pip'].index]);
      });
    };
    // Seeds of a hand that is nearly open, one that is curled and one whose fingers lie close.
    const [open, curled] = [0, 31, 33].map(seed => make({ restingHands: seed }));
    assert.ok(Math.abs(open[0][1] - curled[0][1]) > .05, 'two people have the same hands');
    for (const hand of [...open, ...curled]) hand.forEach((bend, i) => assert.ok(!i || bend > hand[i - 1] - .04, 'the curl falls from finger to finger'));
    make({ restingHands: 31, level: 'crowd' }).flat().forEach((bend, i) => near(bend, curled.flat()[i], 1e-3, 'another hand in the distance'));
  });

  test(file + ' moves between handshapes with every digit clear', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => h.dispose());
    const skin = handSkin(h.skeleton, 'left'), thumb = skin.model.find['thumb.flex'].index, drawn = depths(h.skeleton, 'left');
    for (const [from, to] of [['relaxed', 'fist'], ['fist', 'pad_pinch'], ['fist', 'T'], ['M', 'A'], ['O', 'F']]) {
      const move = planHandTransition(h.skeleton, 'left', from, to), frames = 60;
      let last;
      for (let i = 0; i <= frames; i++) {
        const values = move.at(i / frames), { digits, palm, pair } = drawn(values);
        assert.ok(digits < .0005 && palm < .0015, `${from} to ${to} at ${i / frames}: ${pair} ${digits}, palm ${palm}`);
        if (last) values.forEach((value, k) => assert.ok(Math.abs(value - last[k]) < .13, `${from} to ${to} jumps at ${i / frames}`));
        last = values;
      }
      for (const [u, shape] of [[0, from], [1, to]]) {
        planHandshape(h.skeleton, 'left', shape).values.forEach((value, k) => near(move.at(u)[k], value, 1e-4, shape));
      }
      assert.deepEqual(move.at(.4), planHandTransition(h.skeleton, 'left', from, to).at(.4));
    }
    // The thumb leaves a fist before the fingers open.
    const open = planHandTransition(h.skeleton, 'left', 'fist', 'relaxed'), curl = skin.model.find['index.pip'].index;
    const share = (k, u) => Math.abs(open.at(u)[k] - open.at(0)[k]) / Math.abs(open.at(1)[k] - open.at(0)[k]);
    let u = 0;
    while (share(curl, u) < .3) u += .01;
    assert.ok(share(thumb, u) > .6, `the thumb is ${share(thumb, u)} away as the index finger opens`);
  });

  test(file + ' rests its skin on the bar it holds', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => h.dispose());
    for (const side of ['left', 'right']) for (const radius of [.006, .0125, .02]) {
      const skin = handSkin(h.skeleton, side), { model } = skin, p = new Vector3();
      const grip = solveGrip({ type: 'cylinder', radius, height: .6, horizontal: true }, { point: [0, 0, -radius], normal: [0, 0, -1], side });
      const wrist = h.bones['hand_' + side[0]].getWorldPosition(new Vector3());
      const position = [wrist.x - grip.wrist[0], 1.05 - grip.wrist[1], .35 - grip.wrist[2]];
      solveHandChain(h.skeleton, side, gripTarget(grip, { position, rotation: [0, 0, 0, 1] }));
      h.root.updateMatrixWorld(true);
      const { digits, pair } = overlap(skin, model.measure());
      assert.ok(digits < .0005, `${side} ${pair} ${digits}`);
      skin.members.slice(0, 5).forEach((list, digit) => {
        const gap = Math.min(...list.map(i => {
          model.hand.localToWorld(p.fromArray(skin.posed, 3 * i));
          return Math.hypot(p.y - position[1], p.z - position[2]) - radius;
        }));
        assert.ok(gap > -.0008 && gap < .001, `${side} digit ${digit} is ${gap} from a bar of ${radius}`);
      });
    }
  });
}

// The beginning of a pinch is kept for the next width. Kept for too long, a hand would
// close on a thing as it did on the one before, and a plan would depend on what went before it.
test('a pinch is the same whatever the hand has pinched before', { skip: !process.env.HUMAN_BASES && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const base = await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')), [contact] = HANDSHAPES.button_pinch.contacts;
  const shapes = [[.004], [.012], [.03], [.012, { slide: .6 }], [.034], [.008]].map(([gap, more]) => ({ ...HANDSHAPES.button_pinch, contacts: [{ ...contact, gap, ...more }] }));
  const pinched = order => {
    const figure = assembleHuman(base, { level: 'crowd' }), all = [];
    for (const i of order) all[i] = [...planHandshape(figure.skeleton, 'left', shapes[i]).values];
    figure.dispose();
    return all;
  };
  const one = pinched([0, 1, 2, 3, 4, 5]);
  for (const order of [[5, 4, 3, 2, 1, 0], [2, 0, 4, 1, 5, 3]]) assert.deepEqual(pinched(order), one);
  assert.equal(new Set(one.map(String)).size, shapes.length, 'six pinches, all different');
});

test('an old man has a whole hand to hold', { skip: !process.env.HUMAN_BASES && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const load = async (sex, age) => assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, sex + '_base.glb')), { age, level: 'crowd' });
  const wife = await load('female', 80), man = await load('male', 80), young = await load('male', 25);
  const [old, before] = [man, young].map(who => claspHands(wife, 'right', who, 'left'));
  // Age is a morph on the skin, and the bones below stay as wide.
  near(old.hands[1].wide, before.hands[1].wide, .012, 'width of the palm');
  assert.ok(old.grip > before.grip - 1, 'grip of ' + old.grip);
  for (const figure of [wife, man, young]) figure.dispose();
});
