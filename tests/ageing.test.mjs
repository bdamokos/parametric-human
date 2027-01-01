// Figures of a given age: what changes, by how much, and that a changed face
// still closes, speaks and carries glasses.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { ageAmounts, ageingTraits, assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { besideLine, lineOn } from '../src/ageing/face.mjs';
import { handSurface } from '../src/hands/landmarks.mjs';
import { WINDOW, chartAt, onHead, uvAt } from '../src/skin/chart.mjs';
import { CORNER, SMILE } from '../src/skin/creases.mjs';
import { carries, lids, lips } from './support/face.mjs';
import { frontView } from './support/front.mjs';
import { band, body } from './support/mouth.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const { max, min, abs } = Math, leaves = (value, path = '') => typeof value === 'number' ? [[path, value]] : Object.entries(value).flatMap(([name, v]) => leaves(v, path + '.' + name));

test('a wrong age or trait is refused by name', () => {
  const base = syntheticHuman(), make = recipe => () => assembleHuman(base, recipe).dispose();
  assert.throws(make({ age: 12 }), /age from 18/);
  assert.throws(make({ age: 120 }), /to 95/);
  assert.throws(make({ age: 70, ageing: { wrinkles: 1 } }), /wrinkles/);
  assert.throws(make({ age: 70, ageing: { sag: 2 } }), /ageing\.sag/);
  assert.throws(make({ ageing: { wrinkles: 1 } }), /wrinkles/);
  assert.throws(make({ ageing: { sag: .5 } }), /age from 18 to 95 with ageing/);
});

test('people change steadily with the years, and each trait changes only its own part', () => {
  for (const sex of ['female', 'male']) {
    // The young differ in nothing but their size.
    for (const [path, v] of leaves(ageAmounts({ age: 24, sex }))) assert.ok(abs(v) < 1e-9, path + ' at 24');
    for (let age = 25, last = leaves(ageAmounts({ age, sex })); age < 95; age += 1) {
      const next = leaves(ageAmounts({ age: age + 1, sex }));
      next.forEach(([path, v], i) => {
        const step = abs(v) - abs(last[i][1]), whole = abs(leaves(ageAmounts({ age: 95, sex }))[i][1]);
        assert.ok(step >= -1e-9 && step < .09 * whole + 1e-9, `${sex} ${path} jumps by ${step} at ${age}`);
      });
      last = next;
    }
    const plain = new Map(leaves(ageAmounts({ age: 72, sex }))), changed = ageingTraits.map(name =>
      leaves(ageAmounts({ age: 72, sex, ageing: { [name]: .7 } })).filter(([path, v]) => abs(v - plain.get(path)) > 1e-9).map(([path]) => path));
    assert.ok(changed.every(list => list.length));
    assert.equal(new Set(changed.flat()).size, changed.flat().length, 'two traits move one amount');
  }
});

test('a man can have lost most of his hair at 28, and one of 75 less than his peers', () => {
  const lost = (age, thinning) => ageAmounts({ age, sex: 'male', ageing: { thinning } }).thinning;
  assert.ok(lost(28, 1) > .55 && lost(28, .5) < .15 && lost(28, 0) < .02);
  assert.ok(lost(75, 1) > .7 && lost(75, -1) < .75 * lost(75, 0));
});

test('the hormone sets the course of face, lines and hair, and leaves what the body sets', () => {
  const body = ['chest', 'noseLength', 'earLength', 'eyeShorter', 'lowerLid', 'upperLid', 'eyes', 'shorter', 'stoop', 'grey', 'spots', 'hands', 'skin'];
  for (const age of [40, 55, 70, 90]) {
    const of = (sex, hormone) => ageAmounts({ age, sex, ageing: { lines: .3, ...hormone && { hormone } } }), usual = { female: of('female'), male: of('male') };
    for (const [sex, other, hormone, own] of [['female', 'male', 'testosterone', 'estrogen'], ['male', 'female', 'estrogen', 'testosterone']]) {
      const crossed = of(sex, hormone);
      assert.deepEqual(of(sex, own), usual[sex]);
      for (const [name, value] of Object.entries(crossed)) assert.deepEqual(value, usual[body.includes(name) ? sex : other][name], `${name} at ${age} on a ${sex} body with ${hormone}`);
    }
  }
  assert.throws(() => ageAmounts({ age: 50, ageing: { hormone: 'other' } }), /ageing\.hormone as estrogen or testosterone/);
});

const folder = process.env.HUMAN_BASES, all = v => Object.fromEntries(ageingTraits.map(name => [name, v]));
const { traits } = contract.face, ends = (k, far) => Object.fromEntries(traits.map((name, i) => [name, (i * (2 * k + 3) + (k >> 1)) % (k + 2) % 2 ? far : -far]));
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  const base = await loadHuman(join(folder, file)), male = file.startsWith('male');

  test(file + ' at 75 differs from 25 by what studies measured', () => {
    const [young, old] = [25, 75].map(age => assembleHuman(base, { age, hair: 'short' }));
    const points = [young, old].map(human => {
      const mesh = body(human), eyes = ['l', 'r'].map(side => human.bones['eye_' + side].getWorldPosition(new Vector3())), eye = eyes[0].add(eyes[1]).multiplyScalar(.5);
      return Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).sub(eye).multiplyScalar(1000));
    });
    const kept = keep => points.map(list => points[0].flatMap((p, i) => keep(p, i) ? [list[i].y] : [])), height = keep => kept(keep).map(at => max(...at) - min(...at));
    const within = (name, change, low, high) => assert.ok(change > low && change < high, `${name}: ${change.toFixed(2)} outside ${low} to ${high}`);
    // Skomina 2022: 8.1 to 5.2 and 9 to 6.2 mm in women, 8.8 to 5.2 and 8.7 to 6.5 in men.
    const seam = band(young, -.7, .7).filter(p => abs(p.x) < .004), y = seam.reduce((sum, p) => sum + p.y, 0) / seam.length;
    // The lining of the lips lies close behind them.
    const { uv1 } = body(young).geometry.attributes, outside = i => Math.hypot(4 * uv1.getX(i) - 2, 2 - 4 * uv1.getY(i)) > .99;
    const eye = young.bones.eye_l.getWorldPosition(new Vector3()).y, mouth = 1000 * (y - eye);
    for (const [name, side, left] of [['upper lip', 1, male ? .59 : .64], ['lower lip', -1, male ? .75 : .69]]) {
      const [a, b] = height((p, i) => abs(p.x) < 1.5 && p.z > 20 && outside(i) && side * (p.y - mouth) > -.5 && side * (p.y - mouth) < 7);
      within(name + ' left', b / a, left - .13, left + .13);
    }
    // Heathcote 1995: .22 mm a year. The whole ear, by its vertices beside the head.
    const [side, , front] = young.meta.landmarks.ear_l.position.map((v, i) => 1000 * (v - (i === 2 ? young.meta.eyes.l[2] : 0)));
    const [a, b] = height(p => p.x > side - 4 && p.z < front + 4 && p.z > front - 47 && p.y > -60 && p.y < 45);
    within('ear', b - a, 5, 12);
    // Zappala 2021: 7 degrees more between the ends of the chest. The rest is posture of the neck.
    const lean = human => {
      const [low, high] = ['spine_02', 'neck_01'].map(name => human.bones[name].getWorldPosition(new Vector3()));
      return Math.atan2(high.z - low.z, high.y - low.y) * 180 / Math.PI;
    };
    within('upper back', lean(old) - lean(young), 2, 9);
    // Sorkin 1999: about 4 cm for men and 5 for women by 75, part of it in the legs.
    within('stature in mm', 1000 * (old.nativeHeight - young.nativeHeight), male ? -45 : -55, male ? -18 : -25);
    // The eyes look ahead and the feet stay below.
    const ahead = human => new Vector3(0, 0, 1).transformDirection(human.socket('head').matrixWorld);
    assert.ok(ahead(old).distanceTo(ahead(young)) < 1e-3, 'the head tips');
    // Park 2020: the eye shows a quarter less, of which half is asked for here.
    const open = human => {
      human.setPose({});
      return frontView(human, 0, 'l').eyeball;
    };
    within('eye that shows', open(old) / open(young), .76, .92);
    [young, old].forEach(human => human.dispose());
  });

  test(file + ' has one smile fold: the cheek stands out right behind the drawn line', () => {
    const human = assembleHuman(base, { age: 80, face: ends(3, .7) }), { geometry, morphTargetDictionary } = body(human), { uv } = geometry.attributes;
    const moved = geometry.morphAttributes.position[morphTargetDictionary.aged], sums = { before: [0, 0], behind: [0, 0] };
    for (let i = 0; i < uv.count; i++) if (onHead(uv.getX(i), uv.getY(i))) {
      const [s, y] = chartAt(uv.getX(i), uv.getY(i)), k = SMILE.findIndex(([, end]) => y < end);
      if (y < .5 || y > .56) continue;
      const [[a, from], [b, to]] = [SMILE[k - 1], SMILE[k]], beside = 333 * (abs(s) - a - (b - a) * (y - from) / (to - from));
      const side = beside > -8 && beside < -3 ? 'before' : beside > 4 && beside < 10 ? 'behind' : null;
      if (side) sums[side] = [sums[side][0] + 1000 * moved.getZ(i), sums[side][1] + 1];
    }
    const [before, behind] = [sums.before, sums.behind].map(([sum, n]) => sum / n);
    assert.ok(behind > 1 && before < .35 * behind, `skin moves ${before.toFixed(2)} mm before the line and ${behind.toFixed(2)} mm behind it`);
    human.dispose();
  });

  // The maps of a film take their time, and the path is the same for everyone.
  if (file.startsWith('male')) test(file + ' carries the smile fold round the corner of the mouth in a film too', () => {
    const human = assembleHuman(base, { age: 74, level: 'preview' });
    human.setPose({ morphs: { smile: 1 } });
    const { map } = [body(human).userData.film.displacement].flat().find(({ map }) => map.name === 'Skin_folds'), { data, width } = map.image;
    const [upper, beside, below] = [[.5, .53], [.57, .6], [.61, .63]].map(([top, end]) => {
      const depths = [];
      for (let y = top; y <= end; y += .002) {
        const k = SMILE.findIndex(([, to]) => y < to), [[a, from], [b, to]] = [SMILE[k - 1], SMILE[k]], s = a + (b - a) * (y - from) / (to - from), heights = [];
        for (let off = -.008; off <= .008; off += .0005) {
          const [u, v] = uvAt(s + off, y);
          heights.push(data[Math.floor((v - WINDOW.v) / WINDOW.size * width) * width + Math.floor((u - WINDOW.u) / WINDOW.size * width)]);
        }
        depths.push(-1000 * min(...heights));
      }
      return depths.reduce((sum, d) => sum + d, 0) / depths.length;
    });
    assert.ok(upper > .9 && beside > .5 * upper && below > .3 * upper, `the fold is ${[upper, beside, below].map(d => d.toFixed(2)).join(', ')} mm deep above, beside and below the corner`);
    human.dispose();
  });

  test(file + ' hangs its cheek over the jaw behind the skin that is held beside the chin', () => {
    const human = assembleHuman(base, { age: 78 }), { geometry, morphTargetDictionary } = body(human), { position } = geometry.attributes, moved = geometry.morphAttributes.position[morphTargetDictionary.aged];
    const [, chin] = [0, 1].map(k => position.getComponent(human.meta.faceVertices.chin, k)), sums = { held: [], jowl: [] };
    for (let i = 0; i < position.count; i++) {
      const w = 1000 * abs(position.getX(i)), y = 1000 * (position.getY(i) - chin), z = 1000 * (position.getZ(i) - human.meta.eyes.l[2]);
      const place = z < -40 || abs(y - 6) > 7 ? null : w > 22 && w < 28 ? 'held' : w > 36 && w < 44 ? 'jowl' : null;
      if (place) sums[place].push(-1000 * moved.getY(i));
    }
    const [held, jowl] = [sums.held, sums.jowl].map(list => list.reduce((sum, v) => sum + v, 0) / list.length);
    assert.ok(jowl > 2.5 && jowl < 8 && held < .65 * jowl, `beside the chin ${held.toFixed(1)} mm, the jowl ${jowl.toFixed(1)} mm`);
    human.dispose();
  });

  // Hung et al. 2022: 1.9 mm less fat on the back of the hand past 60 than in the twenties.
  test(file + ' loses the fat between the bones on the back of the hand, not the palm', () => {
    const [young, old] = [25, 82].map(age => assembleHuman(base, { age }));
    assert.deepEqual(Object.keys(body(old).morphTargetDictionary).filter(name => /aged|hand/.test(name)), ['aged'], 'hands have a target of their own');
    assert.equal(body(old).geometry.attributes.position.count, body(young).geometry.attributes.position.count);
    for (const mesh of old.lod.flat().filter(mesh => mesh.material.name === 'Human_skin')) for (const side of ['left', 'right']) {
      const { points, normals, vertices, model, unit } = handSurface(mesh, side), aged = mesh.geometry.morphAttributes.position[mesh.morphTargetDictionary.aged], { palm, bind } = model;
      const knuckles = ['index', 'middle', 'ring', 'pinky'].map(name => bind[name + '_01'].p.clone().divideScalar(unit)), sunk = { bone: [], gap: [], palm: [] };
      vertices.forEach((id, i) => {
        const [p, n] = [points, normals].map(list => new Vector3().fromArray(list, 3 * i)), way = p.dot(palm.along) / knuckles[1].dot(palm.along), facing = n.dot(palm.normal), by = 1000 * new Vector3().fromBufferAttribute(aged, id).length();
        if (way < .55 || way > .85) return;
        if (facing > .5) sunk.palm.push(by);
        if (facing > -.8) return;
        const at = knuckles.map(k => k.dot(palm.radial) * (.34 + .66 * way)), r = p.dot(palm.radial);
        for (let k = 0; k < 3; k++) {
          const t = (r - at[k]) / (at[k + 1] - at[k]);
          // Beside the index finger the muscle of the thumb goes too.
          if (k && t > .35 && t < .65) sunk.gap.push(by);
          else if (t > -.12 && t < .12) sunk.bone.push(by);
        }
      });
      const most = list => max(0, ...list);
      assert.ok(most(sunk.palm) < .05, `${mesh.name} ${side} changes the palm by ${most(sunk.palm).toFixed(2)} mm`);
      // Far away the hand has too few points to tell bones from gaps.
      if (!old.lod[0].includes(mesh)) continue;
      assert.ok(most(sunk.gap) > 1.6 && most(sunk.gap) < 2.8, `${mesh.name} ${side} sinks ${most(sunk.gap).toFixed(2)} mm between the bones`);
      assert.ok(sunk.bone.length && min(...sunk.bone) < .7 * most(sunk.gap), `${mesh.name} ${side} sinks ${min(...sunk.bone).toFixed(2)} mm over a tendon`);
    }
    [young, old].forEach(human => human.dispose());
  });

  test(file + ' keeps tendons and knuckles in their place on the skin when it stoops', () => {
    const [young, old] = [25, 82].map(age => assembleHuman(base, { age })), [before, after] = [young, old].map(human => body(human).geometry.attributes.skinBack);
    let most = 0, seen = 0;
    for (let i = 0; i < before.count; i++) if (before.getY(i) < 4 && before.getZ(i) > .5) {
      seen++;
      most = max(most, abs(after.getX(i) - before.getX(i)), abs(after.getY(i) - before.getY(i)));
    }
    assert.ok(seen > 500 && most < .02, `${seen} places on the backs of the hands move by up to ${most.toFixed(2)} of the hand`);
    [young, old].forEach(human => human.dispose());
  });

  test(file + ' keeps its fold coordinates continuous on both sides of the smile and corner lines', () => {
    const human = assembleHuman(base, {}), mesh = body(human), pos = mesh.geometry.attributes.position;
    const points = Array.from({ length: pos.count }, (_, i) => [pos.getX(i), pos.getY(i), pos.getZ(i)]);
    const eye = new Vector3(...human.meta.eyes.l), step = .5;
    for (const [name, path] of [['SMILE', SMILE], ['CORNER', CORNER]]) {
      const line = lineOn({ mesh, points }, path, eye);
      for (let w = 10; w <= 65; w += step) for (let y = -115; y <= -20; y += step) {
        const [a0, o0] = besideLine(line, w, y);
        for (const [dw, dy] of [[step, 0], [0, step]]) {
          const [a1, o1] = besideLine(line, w + dw, y + dy);
          assert.ok(abs(a1 - a0) < 2.5 * step, `${file} ${name} along jumps by ${abs(a1 - a0).toFixed(2)} mm at (${w}, ${y})`);
          assert.ok(abs(o1 - o0) < 1.5 * step, `${file} ${name} off jumps by ${abs(o1 - o0).toFixed(2)} mm at (${w}, ${y})`);
        }
      }
    }
    human.dispose();
  });

  // What presses hardest on teeth and lids: thin lips over a receding chin in
  // a woman, and most traits near an end in a man.
  // A step in the ageing at the mouth line once turned single points there upside down: dark knots on closed lips.
  test(file + ' shades the red of closed lips the way they are drawn in old age', () => {
    const old = assembleHuman(base, { age: 75 }), mesh = body(old), { uv, normal } = mesh.geometry.attributes, { array } = mesh.geometry.index;
    old.setPose({}); old.root.updateMatrixWorld(true);
    const eye = old.bones.eye_l.getWorldPosition(new Vector3()), points = Array.from(uv.array.subarray(0, uv.count), (_, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld)), places = points.map(p => p.toArray().map(x => Math.round(1e6 * x)).join());
    const drawn = new Map(places.map(place => [place, new Vector3()])), turned = mesh.geometry.morphAttributes.normal;
    for (let k = 0; k < array.length; k += 3) {
      const corners = [...array.subarray(k, k + 3)], [a, b, c] = corners.map(i => points[i]), across = b.clone().sub(a).cross(c.clone().sub(a));
      for (const i of corners) drawn.get(places[i]).add(across);
    }
    let seen = 0;
    points.forEach((p, i) => {
      if (abs(p.x) > .018 || p.y > eye.y - .06 || p.y < eye.y - .085 || p.z < eye.z + .02) return;
      const shaded = new Vector3().fromBufferAttribute(normal, i);
      turned.forEach((target, k) => shaded.addScaledVector(new Vector3().fromBufferAttribute(target, i), mesh.morphTargetInfluences[k]));
      const angle = shaded.angleTo(drawn.get(places[i])) * 180 / Math.PI;
      seen += 1;
      assert.ok(angle < 75, `a point ${(1000 * p.x).toFixed(1)} mm beside the middle and ${(1000 * (eye.y - p.y)).toFixed(1)} below the eyes is shaded ${angle.toFixed()} degrees off`);
    });
    assert.ok(seen > 40, 'the lips are not where this looks');
    old.dispose();
  });

  test(file + ' closes its lips and lids and carries glasses in old age', () => {
    const recipe = { age: 88, ageing: all(1), face: male ? ends(1, .8) : { lips: -1, mouth_width: 1, chin_projection: -1, chin_width: -1 } };
    const id = male ? 'bold_acetate' : 'aviator', human = assembleHuman(base, { ...recipe, accessories: [id] });
    carries(human, id, recipe);
    lips(human, recipe, { deep: 12, limit: .7 });
    lids(human, recipe);
    human.dispose();
  });

  // Fails when a lock takes its white share from where it hangs: a red bob that
  // greys then keeps red lengths under pale roots.
  test(file + ' greys each lock from its root to its tip alike', () => {
    for (const hair of ['bob', 'long_straight']) {
      const human = assembleHuman(base, { age: 58, hair, level: 'live' });
      const { geometry } = human.lod[0].find(m => m.userData.hair && /_cards$/.test(m.material.name)), { aged } = geometry.attributes, index = geometry.index.array;
      const first = Array.from({ length: aged.count }, (_, i) => i), top = i => first[i] === i ? i : first[i] = top(first[i]);
      for (let k = 0; k < index.length; k += 3) for (const j of [1, 2]) first[top(index[k + j])] = top(index[k]);
      const ends = new Map();
      for (let i = 0; i < aged.count; i++) {
        const w = aged.getX(i), end = ends.get(top(i));
        if (end) { end[0] = min(end[0], w); end[1] = max(end[1], w); } else ends.set(top(i), [w, w]);
      }
      const spans = [...ends.values()].map(([low, high]) => high - low).sort((a, b) => a - b);
      assert.ok(spans.length > 50 && spans[Math.floor(.95 * spans.length)] < .02, hair + ': locks change their white share along the way by ' + spans[Math.floor(.95 * spans.length)]);
      human.dispose();
    }
  });

  test(file + ' turns grey and thins without gaps or bare cards', () => {
    const hairs = human => human.lod.flat().filter(m => m.material.name.startsWith('Hair_')), counts = [], whites = [];
    for (const recipe of [{ age: 25 }, { age: 70 }, { age: 88, ageing: { grey: 1, thinning: 1 } }]) {
      const human = assembleHuman(base, { ...recipe, hair: 'short' }), list = hairs(human);
      for (const { geometry, name } of list) for (const [key, { array }] of Object.entries(geometry.attributes)) assert.ok(array.every(Number.isFinite), name + ' ' + key);
      counts.push(list.reduce((sum, m) => sum + m.geometry.index.count, 0));
      const tint = list.map(m => m.geometry.attributes.aged).filter(Boolean).map(aged => Array.from({ length: aged.count }, (_, i) => aged.getX(i)).reduce((sum, v) => sum + v, 0) / aged.count);
      whites.push(tint.length ? max(...tint) : 0);
      human.dispose();
    }
    assert.ok(whites[0] === 0 && whites[1] > .25 && whites[1] < .9 && whites[2] > .9, 'white share ' + whites);
    assert.ok(counts[2] < counts[0] && counts[1] <= counts[0], 'hair left ' + counts);
  });
}
