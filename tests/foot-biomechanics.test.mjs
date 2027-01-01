// Bare feet that give way: as modelled in stance, never through the ground, an arch
// that follows the weight and the toes, pads that keep their volume, and toes that
// bend one by one with their nails on.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Float32BufferAttribute, Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, groundCobbles, planFootsteps, planSitting } from 'parametric-human/solvers';
import { createFootBiomechanics, raiseHeels, sampleToes } from 'parametric-human/solvers/foot-biomechanics';
import { attachTargets } from '../src/geometry.mjs';
import { readBareFeet } from '../src/shared/bare-feet.mjs';
import { poseLeg, rigFor } from '../src/solvers/locomotion-rig.mjs';

const { max, min, abs, hypot, atan2, PI } = Math, folder = process.env.HUMAN_BASES;
const skip = folder ? false : 'set HUMAN_BASES to a folder with female_base.glb and male_base.glb';
const bases = {}, load = sex => bases[sex] ??= loadHuman(join(folder, sex + '_base.glb'));
const skinOf = (figure, level = 0) => figure.lod[level].find(mesh => mesh.material.name === 'Human_skin');
const standing = async (sex, feet = {}, more) => assembleHuman(await load(sex), { level: 'crowd', feet, ...more, pose: { surfaceY: 0 } });
const both = async run => { for (const sex of ['female', 'male']) await run(sex); };

// The skin of the left foot in millimetres over the world, `x` to the outside, with what is known of each point.
function reader(figure) {
  const { sides: { l } } = readBareFeet(figure), at = new Vector3();
  const read = ({ mesh, ids }) => {
    figure.root.updateMatrixWorld(true);
    return Array.from(ids, i => mesh.getVertexPosition(i, at).applyMatrix4(mesh.matrixWorld).toArray().map((v, k) => 1e3 * v * (k ? 1 : l.sign)));
  };
  const [skin] = l.tables, corner = new Map([...skin.ids].map((i, n) => [i, n])), { index } = skin.mesh.geometry, faces = [];
  for (let f = 0; f < index.count; f += 3) { const own = [0, 1, 2].map(k => corner.get(index.getX(f + k))); if (own.every(n => n !== undefined)) faces.push(own); }
  return { foot: l, skin, faces, points: (n = 0) => read(l.tables[n]) };
}

function inwardCorners({ mesh, ids }) {
  const { geometry, morphTargetInfluences: weights } = mesh;
  const { index, attributes: { normal }, morphAttributes } = geometry;
  const base = geometry.morphTargetsRelative ? 1 : 1 - weights.reduce((sum, weight) => sum + weight, 0);
  const positions = new Map(), normals = new Map(), scratch = new Vector3(), origin = new Vector3(), face = new Vector3();
  for (const i of ids) {
    positions.set(i, mesh.getVertexPosition(i, new Vector3()));
    const n = new Vector3().fromBufferAttribute(normal, i).multiplyScalar(base);
    morphAttributes.normal?.forEach((target, m) => n.addScaledVector(scratch.fromBufferAttribute(target, i), weights[m] ?? 0));
    // Skin the direction with the same bone blend as the vertex, with no translation.
    normals.set(i, mesh.applyBoneTransform(i, n).sub(mesh.applyBoneTransform(i, origin.setScalar(0))));
  }
  let inward = 0, total = 0;
  for (let f = 0; f < index.count; f += 3) {
    const corners = [index.getX(f), index.getX(f + 1), index.getX(f + 2)];
    const [a, b, c] = corners.map(i => positions.get(i));
    if (!a || !b || !c) continue;
    Triangle.getNormal(a, b, c, face);
    for (const i of corners) if (face.dot(normals.get(i)) < 0) inward++;
    total += 3;
  }
  return { inward, total, share: inward / total };
}
const lowest = points => min(...points.map(p => p[1]));
const furthest = (a, b) => max(...a.map((p, i) => hypot(...p.map((v, k) => v - b[i][k]))));
// The free height under the inner edge, and the back of the foot at half its length.
const arch = ({ skin: { t, across, count } }, points) => min(...points.filter((_, n) => n < count && abs(t[n] - .42) < .06 && across[n] > .04 && across[n] < .3).map(p => p[1]));
const back = ({ skin: { t } }, points) => max(...points.filter((_, n) => abs(t[n] - .5) < .035).map(p => p[1]));
const breadth = ({ skin: { t, rest } }, points, from, to) => {
  const x = points.filter((_, n) => t[n] > from && t[n] < to && rest[3 * n + 1] < 25).map(p => p[0]);
  return max(...x) - min(...x);
};
// What lies on the floor, in square centimetres: of each face the part no higher than the skin is pressed flat.
const printed = ({ faces }, points, high = .3) => faces.reduce((sum, f) => {
  const own = f.map(n => points[n]), down = own.flatMap((p, i) => {
    const q = own[(i + 1) % 3], part = (high - p[1]) / (q[1] - p[1]);
    return [...(p[1] <= high ? [p] : []), ...(p[1] <= high !== q[1] <= high ? [p.map((v, k) => v + part * (q[k] - v))] : [])];
  });
  return sum + abs(down.reduce((all, p, i) => { const q = down[(i + 1) % down.length]; return all + p[0] * q[2] - q[0] * p[2]; }, 0)) / 200;
}, 0);

// How often faces wind round a point.
const winding = (points, faces, p) => faces.reduce((sum, f) => {
  const [a, b, c] = f.map(n => points[n].map((v, k) => v - p[k])), [x, y, z] = [a, b, c].map(v => hypot(...v)), dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  return sum + Math.atan2(a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]), x * y * z + dot(a, b) * z + dot(b, c) * x + dot(a, c) * y);
}, 0) / (2 * Math.PI);

const triangle = new Triangle(), hit = new Vector3(), here = new Vector3();
const depth = (points, faces, p) => min(...faces.map(f => {
  triangle.set(...f.map((n, k) => [triangle.a, triangle.b, triangle.c][k].set(...points[n])));
  return triangle.closestPointToPoint(here.set(...p), hit).distanceTo(here);
}));

// How many points of the toes have other skin of the foot within a millimetre of them, or are inside it.
function crowded({ faces, skin: { toe, along } }, points) {
  const ways = points.map(() => [0, 0, 0]);
  for (const f of faces) {
    const [a, b, c] = f.map(n => points[n]), u = b.map((v, k) => v - a[k]), v = c.map((w, k) => w - a[k]), way = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const n of f) for (let k = 0; k < 3; k++) ways[n][k] += way[k];
  }
  // The left foot is read with x to the outside, which may turn faces inside out.
  const inside = Math.sign(winding(points, faces, [0, 1, 2].map(k => points.reduce((sum, p) => sum + p[k], 0) / points.length)));
  return points.filter((p, n) => [0, 1, 2, 3, 4].some(k => toe[5 * n + k] > .97 && along[5 * n + k] > 12) && abs(winding(points, faces, p.map((v, k) => v + inside * ways[n][k] / hypot(...ways[n])))) > .5).length;
}

// Hips go down by `drop` metres with both soles where they were.
function squat(figure, drop) {
  figure.root.updateMatrixWorld(true);
  const rig = rigFor(figure.skeleton), at = ({ b }) => b.getWorldPosition(new Vector3()), legs = [rig.left, rig.right].map(leg => [leg, at(leg.foot)]);
  figure.root.position.y -= drop;
  figure.root.position.z -= drop / 3;
  figure.root.updateMatrixWorld(true);
  for (const [leg, ankle] of legs) poseLeg(leg, { hip: at(leg.hip), ankle, pitch: 0, toeBend: 0, yaw: 0 }, 0);
  figure.root.updateMatrixWorld(true);
}
const states = {
  'both feet': [{}], 'one leg': [{ l: { load: 1 }, r: { load: 0 } }], 'a landing': [{ l: { load: 2.5 }, r: { load: 2.5 } }], 'no weight': [{ l: { load: 0 }, r: { load: 0 } }],
  'gripping': [{ l: { grip: 1 }, r: { grip: 1 } }], 'fanned out': [{ l: { spread: 1 }, r: { spread: 1 } }], 'big toe up': [{ l: { lift: [30, 0, 0, 0, 0] } }], 'toes up': [{ l: { lift: 25 } }],
  'heels 12': [{}, h => raiseHeels(h, { l: 12, r: 12 })], 'heels 30': [{}, h => raiseHeels(h, { l: 30, r: 30 })], 'heels 55': [{}, h => raiseHeels(h, { l: 55, r: 55 })],
  'push-off': [{ l: { load: 1 }, r: { load: 0 } }, h => raiseHeels(h, { l: 40 })], 'squat': [{}, h => squat(h, .4)], 'squat on the toes': [{}, h => { squat(h, .4); raiseHeels(h, { l: 30, r: 30 }); }],
};
const traits = [{}, { arch: -1, bunion: 1, swelling: 1 }, { arch: 1, toes: 'greek' }, { toes: 'roman', bunion: .5 }];

test('wrong options, shoes, socks and children are refused, and heels go no higher than they can', { skip }, async () => {
  const figure = await standing('female'), feet = createFootBiomechanics(figure);
  for (const [bad, says] of [[{ left: {} }, /l and r/], [{ l: { weight: 1 } }, /weight of foot l/], [{ l: { load: -1 } }, /l\.load/], [{ r: { grip: 2 } }, /r\.grip/], [{ l: { lift: [1, 2] } }, /five/], [{ l: { lift: NaN } }, /l\.lift/]]) assert.throws(() => feet.update(bad), says);
  assert.throws(() => raiseHeels(figure, { l: 80 }), RangeError);
  assert.throws(() => sampleToes(NaN), TypeError);
  assert.throws(() => createFootBiomechanics(figure, { floor: 0 }), /floor/);
  feet.dispose();
  assert.throws(() => feet.update(), /disposed/);
  figure.dispose();
  const shod = await standing('male', {}, { wardrobe: ['derby'] });
  assert.throws(() => createFootBiomechanics(shod), /bare feet/);
  shod.dispose();
  if (!existsSync(join(folder, 'child_07.glb'))) return;
  const child = assembleChild(await loadChild(join(folder, 'child_07.glb')), {});
  assert.throws(() => createFootBiomechanics(child), /adult/);
  child.dispose();
});

test('someone who stands on both feet has them as modelled, and gets them back as they were', { skip }, () => both(async sex => {
  for (const feet of traits) {
    const figure = await standing(sex, feet), before = figure.lod.map((_, level) => skinOf(figure, level).geometry), foot = reader(figure), was = foot.points(), solver = createFootBiomechanics(figure);
    const { l, r } = solver.update();
    assert.ok(abs(l.load - .5) < .02 && abs(r.load - .5) < .02, 'the weight is ' + l.load + ' and ' + r.load);
    assert.ok(furthest(foot.points(), was) < .2, 'stance moves the foot by ' + furthest(foot.points(), was).toFixed(2) + ' mm');
    // A new pose is set down as if the last one had never been.
    raiseHeels(figure, { l: 45, r: 45 });
    solver.update({ l: { grip: .5 } });
    figure.setPose({ surfaceY: 0 });
    solver.update({ l: { load: .5 }, r: { load: .5 } });
    assert.ok(furthest(foot.points(), was) < .2, 'after a raised heel the foot is off by ' + furthest(foot.points(), was).toFixed(2) + ' mm');
    solver.update({ l: { load: 1, grip: 1 } });
    solver.dispose();
    solver.dispose();
    assert.deepEqual(figure.lod.map((_, level) => skinOf(figure, level).geometry), before);
    assert.ok(furthest(foot.points(), was) < 1e-6);
    figure.dispose();
  }
}));

test('skin normals face outward on both feet at rest, lifted and gripping', { skip }, t => both(async sex => {
  await t.test(sex, async t => {
    const figure = await standing(sex, {}, { level: 'live' });
    const { sides: { l, r } } = readBareFeet(figure);
    const check = name => {
      const [left, right] = [l, r].map(foot => inwardCorners(foot.tables[0]));
      const label = `${name}: left ${left.inward}/${left.total}, right ${right.inward}/${right.total} inward`;
      t.diagnostic(label);
      // Allow for sharply folded triangles and authored normal splits on both feet.
      assert.ok(left.share < .05 && right.share < .05 && abs(left.share - right.share) < .02, label);
    };
    const feet = createFootBiomechanics(figure);
    try {
      check('before update');
      feet.update({});
      check('standing');
      for (const [name, state] of [['lifted', { lift: 25 }], ['gripping', { grip: .8 }]]) {
        feet.update({ l: state, r: state });
        check(name);
      }
    } finally {
      feet.dispose();
      figure.dispose();
    }
  });
}));

test('no state goes through the floor, and what bears weight lies on it, on every level of detail', { skip }, () => both(async sex => {
  for (const feet of traits) {
    const figure = await standing(sex, feet), foot = reader(figure), solver = createFootBiomechanics(figure);
    for (const [name, [state, pose]] of Object.entries(states)) {
      const label = [sex, JSON.stringify(feet), name].join(' ');
      figure.setPose({ surfaceY: 0 });
      pose?.(figure);
      const { l } = solver.update(state);
      foot.foot.tables.forEach((table, level) => {
        const points = foot.points(level), low = lowest(points);
        assert.ok(points.flat().every(Number.isFinite), label + ' has numbers that are none');
        assert.ok(low > -.02 && low < .3, `${label}: the lowest skin of level ${level} is at ${low.toFixed(2)} mm`);
        const ball = min(...points.filter((_, n) => table.t[n] > .6 && table.t[n] < .8).map(p => p[1])), toe = min(...points.filter((_, n) => table.toe[5 * n] > .9 && table.along[5 * n] > 20).map(p => p[1]));
        assert.ok(ball < .5, `${label}: the ball hovers at ${ball.toFixed(1)} mm on level ${level}`);
        if (!/up/.test(name) && l.load) assert.ok(toe < 1.5, `${label}: the big toe hovers at ${toe.toFixed(1)} mm on level ${level}`);
      });
    }
    solver.dispose();
    figure.dispose();
  }
}));

test('feet follow cobbles, stand on a platform and hang free above the ground', { skip }, async () => {
  const figure = await standing('female'), foot = reader(figure), stones = groundCobbles({ seed: 5 }), solver = createFootBiomechanics(figure, { ground: stones });
  const plan = planFootsteps({ skeleton: figure.skeleton, targetPos: { x: 0, z: 1.6 }, ground: stones }), over = stones;
  for (let i = 0; i <= 12; i++) {
    evaluateLocomotionPose(figure.skeleton, plan, plan.duration * i / 12);
    solver.update();
    const deep = min(...foot.points().map(([x, y, z]) => y - 1e3 * over(foot.foot.sign * x / 1e3, z / 1e3)));
    assert.ok(deep > -.05, 'step ' + i + ' goes ' + (-deep).toFixed(2) + ' mm into the stones');
  }
  solver.dispose();
  figure.setPose({ surfaceY: .4 });
  const high = createFootBiomechanics(figure, { ground: .4 });
  high.update({ l: { load: 1 } });
  assert.ok(abs(lowest(foot.points()) - 400) < .05);
  high.dispose();
  const free = createFootBiomechanics(figure), { l } = free.update();
  assert.equal(l.load, 0);
  assert.ok(l.arch > 8 && l.pressed.heel < 0 && printed(foot, foot.points()) === 0);
  free.dispose();
  figure.dispose();
});

test('the arch sinks with every bit of weight, a loose flat foot further than a stiff high one', { skip }, () => both(async sex => {
  const drops = [];
  for (const at of [-1, 0, 1]) {
    const figure = await standing(sex, { arch: at }), foot = reader(figure), solver = createFootBiomechanics(figure);
    const heights = [0, .1, .25, .5, .75, 1, 1.5].map(load => { solver.update({ l: { load } }); return back(foot, foot.points()); });
    heights.slice(1).forEach((height, i) => assert.ok(height < heights[i], sex + ' arch ' + at + ' rises from ' + heights[i].toFixed(1) + ' to ' + height.toFixed(1)));
    drops.push(heights[0] - heights[3]);
    solver.dispose();
    figure.dispose();
  }
  assert.ok(drops[0] > drops[1] && drops[1] > drops[2], sex + ' drops by ' + drops.map(v => v.toFixed(1)));
  // Measured: 12 mm between a foot that hangs free and one that bears half the weight.
  assert.ok(abs(drops[1] - 12) < 3, sex + ' drops by ' + drops[1].toFixed(1) + ' mm');
}));

test('toes that bend back wind the arch up and shorten the foot, also when nothing else moves', { skip }, () => both(async sex => {
  const figure = await standing(sex), foot = reader(figure), solver = createFootBiomechanics(figure), long = points => {
    const at = (from, to) => { const own = points.filter((_, n) => foot.skin.t[n] > from && foot.skin.t[n] < to && foot.skin.rest[3 * n + 1] < 40); return own.reduce((sum, p) => sum + p[2], 0) / own.length; };
    return at(.62, .72) - at(-.1, .1);
  };
  const [flat, up] = [0, 30].map(lift => { const report = solver.update({ l: { load: .5, lift } }).l, points = foot.points(); return { report, arch: arch(foot, points), long: long(points) }; });
  assert.ok(up.report.arch > 2 && up.arch > flat.arch + 1.5, sex + ' the arch goes from ' + flat.arch.toFixed(1) + ' to ' + up.arch.toFixed(1));
  assert.ok(up.long < flat.long - 1 && up.long > .95 * flat.long, sex + ' the length goes from ' + flat.long.toFixed(1) + ' to ' + up.long.toFixed(1));
  const wound = [0, 15, 30, 45].map(angle => { figure.setPose({ surfaceY: 0 }); raiseHeels(figure, { l: angle, r: angle }); return solver.update({ l: { load: .5 } }).l; });
  wound.forEach(({ toes }, i) => assert.ok(abs(toes - 15 * i) < 1, 'the toes bend by ' + toes));
  for (let i = 1; i < 4; i++) assert.ok(wound[i].arch > wound[i - 1].arch + .8);
  solver.dispose();
  figure.dispose();
}));

test('a raised heel bends the foot at the ball without a neck behind it', { skip }, () => both(async sex => {
  const nearest = (p, a, b) => { const y = b[0] - a[0], z = b[1] - a[1], u = max(0, min(1, ((p[0] - a[0]) * y + (p[1] - a[1]) * z) / (y * y + z * z || 1))); return hypot(p[0] - a[0] - u * y, p[1] - a[1] - u * z); };
  for (const feet of [{}, { arch: -1 }, { arch: 1 }]) {
    const figure = await standing(sex, feet), foot = reader(figure), { skin: { t, across, high, rest } } = foot, solver = createFootBiomechanics(figure);
    // From the back of the foot to the nearest sole, along the inner, middle and outer third.
    const thick = points => [[.12, .4], [.35, .65], [.6, .88]].flatMap(([from, to]) => {
      const line = pick => Array.from({ length: 14 }, (_, i) => .44 + .03 * i).flatMap(at => {
        const own = points.map((p, n) => [Math.exp(-.5 * ((t[n] - at) / .018) ** 2), p, n]).filter(([, , n]) => across[n] > from && across[n] < to && abs(t[n] - at) < .05 && pick(n)), all = own.reduce((sum, [w]) => sum + w, 0);
        return all ? [[1, 2].map(k => own.reduce((sum, [w, p]) => sum + w * p[k], 0) / all)] : [];
      });
      const back = line(n => high[n] > .72).slice(4, 11), sole = line(n => rest[3 * n + 1] < 9 || high[n] < .22);
      return back.map(p => min(...sole.slice(1).map((b, i) => nearest(p, sole[i], b))));
    });
    solver.update();
    const flat = thick(foot.points());
    for (const angle of [15, 30, 45]) {
      figure.setPose({ surfaceY: 0 });
      raiseHeels(figure, { l: angle, r: angle });
      solver.update({ l: { load: .5 }, r: { load: .5 } });
      const least = min(...thick(foot.points()).map((v, i) => v / flat[i]));
      assert.ok(least > .85, `${sex} ${JSON.stringify(feet)} ${angle} degrees up: ${(100 * least).toFixed(0)}% of the thickness is left`);
    }
    solver.dispose();
    figure.dispose();
  }
}));

// Skin weights of its own for the tendon once gave the back of a raised heel two corners with a flat piece between them.
test('the skin above a raised heel bends in one place', { skip }, () => both(async sex => {
  const figure = await standing(sex), solver = createFootBiomechanics(figure), skin = skinOf(figure), { index } = skin.geometry;
  for (const raise of [40, 50]) {
    figure.setPose({ surfaceY: 0 });
    raiseHeels(figure, { l: raise, r: raise });
    solver.update();
    figure.root.updateMatrixWorld(true);
    // The outline of the back of the leg from the side, every 4 mm from just below the ankle to 9 cm above it.
    const ankle = figure.bones.foot_l.getWorldPosition(new Vector3()), points = [], behind = Array(28).fill(-Infinity);
    const at = i => points[i] ??= skin.getVertexPosition(i, new Vector3()).applyMatrix4(skin.matrixWorld).sub(ankle).multiplyScalar(1e3);
    for (let f = 0; f < index.count; f += 3) {
      const own = [0, 1, 2].map(k => at(index.getX(f + k)));
      if (own.some(p => abs(p.x) > 60 || p.y < -60 || p.y > 130)) continue;
      for (let k = 0; k < 3; k++) for (let n = 0; n < behind.length; n++) {
        const a = own[k], b = own[(k + 1) % 3], part = (4 * n - 20 - a.y) / (b.y - a.y);
        if (part >= 0 && part <= 1) behind[n] = max(behind[n], -a.z - part * (b.z - a.z));
      }
    }
    // How far it turns from one 12 mm to the next. Past the sharpest place it may only straighten.
    const way = n => atan2(behind[n + 3] - behind[n], 12) * 180 / PI, turns = behind.slice(6).map((_, n) => way(n + 3) - way(n));
    let least = Infinity, again = 0;
    for (const turn of turns.slice(turns.indexOf(max(...turns)))) { least = min(least, turn); again = max(again, turn - least); }
    assert.ok(again < 8, `${sex}, heels up ${raise} degrees: a second bend of ${again.toFixed(1)} degrees above the first`);
  }
  solver.dispose();
}));

test('pads under weight go flat and wide, those without hang down round and narrow, with the same volume', { skip }, () => both(async sex => {
  const figure = await standing(sex), foot = reader(figure), solver = createFootBiomechanics(figure), { skin: { t, rest }, faces } = foot;
  const of = load => { solver.update({ l: { load } }); const points = foot.points(); return { points, area: printed(foot, points), heel: breadth(foot, points, 0, .22), ball: breadth(foot, points, .58, .78) }; };
  const [free, stance, full] = [0, .5, 1].map(of);
  assert.ok(full.area > 1.08 * stance.area && stance.area > free.area, [free, stance, full].map(({ area }) => area.toFixed(0)) + ' cm² on the floor');
  assert.ok(full.heel > stance.heel + .8 && full.heel < stance.heel + 8 && free.heel < stance.heel - .8, 'the heel is ' + [free, stance, full].map(({ heel }) => heel.toFixed(1)) + ' mm wide');
  assert.ok(full.ball > stance.ball + 1.5 && full.ball < stance.ball + 12 && free.ball < stance.ball, 'the ball is ' + [free, stance, full].map(({ ball }) => ball.toFixed(1)) + ' mm wide');
  // The heel up to its bone, closed by a cone to one point in it. In the air nothing else holds it.
  figure.setPose({ surfaceY: .2 });
  const middle = foot.foot.pads.heel, heel = faces.filter(f => f.every(n => t[n] < .22 && rest[3 * n + 1] < 45)), volume = points => {
    const top = [0, 1, 2].map(k => heel.flat().reduce((sum, n) => sum + points[n][k], 0) / heel.length / 3), from = [top[0], top[1] + 20 - middle[1], top[2]];
    return abs(heel.reduce((sum, f) => { const [a, b, c] = f.map(n => points[n].map((v, k) => v - from[k])); return sum + a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]); }, 0)) / 6000;
  };
  const [round, own] = [0, .5].map(load => { solver.update({ l: { load }, r: { load } }); return volume(foot.points()); });
  assert.ok(abs(round / own - 1) < .06, sex + ' the heel has ' + own.toFixed(1) + ' and ' + round.toFixed(1) + ' cm³');
  solver.dispose();
  figure.dispose();
}));

test('toes grip, fan out and lift one by one without passing through each other', { skip }, () => both(async sex => {
  for (const feet of traits) {
    const figure = await standing(sex, feet), foot = reader(figure), { skin: { toe, along } } = foot, solver = createFootBiomechanics(figure);
    const own = (points, k) => points.filter((_, n) => toe[5 * n + k] > .97 && along[5 * n + k] > 12), tip = (points, k) => own(points, k).reduce((a, p) => p[2] > a[2] ? p : a);
    // How deep a toe reaches into its neighbour: faces wind by more than a half round a point inside.
    const skins = [0, 1, 2, 3, 4].map(k => ({ points: [...toe.keys()].filter(i => i % 5 === k && toe[i] > .97 && along[i] > 12).map(i => (i - k) / 5), faces: foot.faces.filter(f => f.every(n => toe[5 * n + k] > .5 && along[5 * n + k] > 0)) }));
    const within = points => [0, 1, 2, 3].map(k => [[k, k + 1], [k + 1, k]].reduce((deep, [a, b]) => max(deep, ...skins[a].points.map(n => abs(winding(points, skins[b].faces, points[n])) > .5 ? depth(points, skins[b].faces, points[n]) : 0)), 0));
    solver.update();
    const was = foot.points(), beside = within(was);
    for (const [name, state] of Object.entries({ grip: { grip: 1 }, fan: { spread: 1 }, both: { grip: .6, spread: .6 }, up: { lift: 30 }, one: { load: 1 }, free: { load: 0 }, wave: { lift: [0, 5, 10, 15, 20] } })) {
      solver.update({ l: { load: .5, ...state } });
      within(foot.points()).forEach((deep, k) => assert.ok(deep < beside[k] + 1, `${sex} ${JSON.stringify(feet)} ${name}: toes ${k + 1} and ${k + 2} are ${deep.toFixed(1)} mm into each other`));
    }
    solver.update({ l: { grip: 1 } });
    const curled = foot.points();
    // The tips come back by a good part of what lies in front of the first bend, which is short at the little toe.
    for (let k = 0; k < 5; k++) assert.ok((!k || tip(curled, k)[2] < tip(was, k)[2] - .18 * (foot.foot.toes[k].reach - foot.foot.toes[k].bends[0])) && lowest(own(curled, k)) < lowest(own(was, k)) + 1, sex + ' toe ' + (k + 1) + ' curls on the floor');
    solver.update({ l: { lift: [25, 0, 0, 0, 0] } });
    const lifted = foot.points();
    assert.ok(tip(lifted, 0)[1] > tip(was, 0)[1] + 10 && abs(tip(lifted, 3)[1] - tip(was, 3)[1]) < 2, 'the big toe lifts alone');
    solver.update({ l: { spread: 1 } });
    const fanned = foot.points();
    assert.ok(tip(fanned, 4)[0] - tip(fanned, 0)[0] > tip(was, 4)[0] - tip(was, 0)[0] + 6, 'the toes fan out');
    // With no floor in the way toes curl furthest, and still reach neither each other nor the ball of the foot.
    figure.setPose({ surfaceY: .2 });
    const [hanging, gripping] = [0, 1].map(grip => { solver.update({ l: { load: 0, grip } }); return foot.points(); });
    within(gripping).forEach((deep, k) => assert.ok(deep < beside[k] + 1, `${sex} ${JSON.stringify(feet)} curled in the air: toes ${k + 1} and ${k + 2} are ${deep.toFixed(1)} mm into each other`));
    const [before, after] = [hanging, gripping].map(points => crowded(foot, points));
    assert.ok(after < before + 20, `${sex} ${JSON.stringify(feet)} curled in the air: ${after} points of the toes are in other skin, ${before} when they hang`);
    solver.dispose();
    figure.dispose();
  }
}));

test('nails stay on their toes, off the floor', { skip }, async () => {
  const figure = assembleHuman(await load('female'), { level: 'live', feet: {}, toenails: {}, pose: { surfaceY: 0 } }), foot = reader(figure), at = foot.foot.tables.findIndex(({ nails }) => nails), nails = foot.foot.tables[at];
  const pick = Array.from({ length: Math.ceil(nails.count / 9) }, (_, i) => 9 * i), solver = createFootBiomechanics(figure);
  const gaps = () => { const skin = foot.points().filter((_, n) => foot.skin.front[n] > .8), own = foot.points(at); return pick.map(i => min(...skin.map(p => hypot(p[0] - own[i][0], p[1] - own[i][1], p[2] - own[i][2])))); };
  solver.update();
  const was = gaps();
  for (const [name, [state, pose]] of Object.entries(states)) {
    figure.setPose({ surfaceY: 0 });
    pose?.(figure);
    solver.update(state);
    const off = max(...gaps().map((gap, i) => abs(gap - was[i])));
    assert.ok(off < 1.2, name + ': a nail is ' + off.toFixed(2) + ' mm off its toe');
    assert.ok(lowest(foot.points(at)) > -.02, name + ': a nail goes into the floor');
  }
  solver.dispose();
  figure.dispose();
});

// Sitting adds targets for the chest to a skin that the solver has laid its own copy
// over. The mesh kept their names when that copy went, and drawing the face again failed.
test('a woman who has sat down keeps every target when the solver of her feet goes', { skip }, async () => {
  const figure = await standing('female', {}, { level: 'live' }), solver = createFootBiomechanics(figure), names = () => Object.keys(skinOf(figure).morphTargetDictionary).length, before = names();
  figure.setPose(planSitting(figure, { seed: 12, seat: .46 }).pose);
  solver.update();
  assert.ok(names() > before, 'sitting no longer adds targets');
  solver.dispose();
  for (const mesh of figure.lod.flat()) for (const [name, k] of Object.entries(mesh.morphTargetDictionary ?? {})) assert.ok(mesh.geometry.morphAttributes.position[k], mesh.name + ' lost ' + name);
  figure.dispose();
});

test('targets that come while the feet are in use stay on the skin below them', { skip }, async () => {
  const figure = await standing('female'), skin = skinOf(figure), template = skin.geometry, had = template.morphAttributes.position.length;
  const solver = createFootBiomechanics(figure), late = () => new Float32BufferAttribute(new Float32Array(3 * template.attributes.position.count), 3);
  attachTargets(skin, [{ name: 'late', move: late(), tilt: late() }], template, () => {});
  solver.dispose();
  assert.equal(skin.geometry.morphAttributes.position.length, had + 1, 'the skin below lost the target');
  assert.equal(template.morphAttributes.position.length, had, 'every figure got the target');
  figure.dispose();
});

test('toes still move after the first deep bend of the knees, and the fold shows on the skin', { skip }, () => both(async sex => {
  const bend = figure => {
    squat(figure, .4);
    figure.followJoints();
  };
  const shape = figure => { const mesh = skinOf(figure), at = new Vector3(); return Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, at).toArray().map(v => 1e3 * v)); };
  // A foot that comes before the bend ends up like one that comes after it.
  const early = { first: true }, late = {};
  for (const one of [early, late]) {
    const figure = one.figure = await standing(sex);
    const plain = shape(figure);
    let solver = one.first && createFootBiomechanics(figure);
    bend(figure);
    solver ||= createFootBiomechanics(figure);
    solver.update({ l: { lift: 25 }, r: { lift: 25 } });
    one.up = shape(figure);
    solver.dispose();
    one.off = shape(figure);
    assert.ok(furthest(one.up, one.off) > 10, 'the toes are stuck');
    assert.ok(furthest(one.off, plain) > .5, 'the knees no longer fold');
  }
  assert.ok(furthest(early.up, late.up) < .01, 'the order changes the skin by ' + furthest(early.up, late.up).toFixed(2) + ' mm');
  assert.ok(furthest(early.off, late.off) < .01, 'the feet leave ' + furthest(early.off, late.off).toFixed(2) + ' mm behind');
  for (const { figure } of [early, late]) figure.dispose();
}));

test('raised heels keep the balls of the feet in place and need no solver', { skip }, () => both(async sex => {
  const figure = await standing(sex), foot = reader(figure), at = name => figure.bones[name].getWorldPosition(new Vector3()), was = { ball: at('ball_l'), heel: at('foot_l'), pelvis: at('pelvis') };
  raiseHeels(figure, { l: 35, r: 35 });
  assert.ok(hypot(at('ball_l').x - was.ball.x, at('ball_l').z - was.ball.z) < .004);
  assert.ok(at('foot_l').y > was.heel.y + .05 && at('pelvis').y > was.pelvis.y + .05);
  assert.ok(lowest(foot.points()) > -1.5, 'plain skin goes ' + lowest(foot.points()).toFixed(1) + ' mm into the floor');
  figure.setPose({ surfaceY: 0 });
  raiseHeels(figure, { l: 30 });
  assert.ok(abs(at('pelvis').y - was.pelvis.y) < .002 && at('foot_l').y > was.heel.y + .04, 'one heel lifts on a bent knee');
  figure.dispose();
}));

test('idle toes rest most of the time, never both feet alike, and any second can be asked for', () => {
  const seen = Array.from({ length: 1200 }, (_, i) => sampleToes(i / 5, { seed: 4 })), busy = ({ grip, spread, lift }) => max(grip, spread, max(...lift) / 20) > .02;
  const share = seen.filter(({ l }) => busy(l)).length / seen.length;
  assert.ok(share > .05 && share < .35, 'toes move ' + (100 * share).toFixed(0) + '% of the time');
  assert.notDeepEqual(seen.map(({ l }) => l), seen.map(({ r }) => r));
  assert.deepEqual(sampleToes(80.2, { seed: 4 }), sampleToes(80.2, { seed: 4 }));
  assert.ok(Array.from({ length: 200 }, (_, i) => sampleToes(i, { restlessness: 0 })).every(({ l, r }) => !busy(l) && !busy(r)));
});
