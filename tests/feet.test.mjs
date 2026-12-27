// The feet: how they stand on the floor, what each trait changes and by how much,
// toes that never pass through each other, and nails that stay on their toes.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { legSkin, readFoot, soleAt, toeSides } from '../src/feet/anatomy.mjs';
import { readFeet } from '../src/feet/index.mjs';
import { readToenails } from '../src/feet/toenails.mjs';

const { max, min, abs, hypot, atan2, PI } = Math, folder = process.env.HUMAN_BASES;
const skip = folder ? false : 'set HUMAN_BASES to a folder with female_base.glb and male_base.glb';
const bases = {}, load = sex => bases[sex] ??= loadHuman(join(folder, sex + '_base.glb'));
const skinOf = (figure, level = 0) => figure.lod[level].find(mesh => mesh.material.name === 'Human_skin');
const nailsOf = figure => figure.lod[0].find(mesh => mesh.name === 'LOD0_toenails');
const world = mesh => {
  const v = new Vector3(), out = new Float64Array(3 * mesh.geometry.attributes.position.count);
  for (let i = 0; i < out.length / 3; i++) mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).toArray(out, 3 * i);
  return out;
};

// The left leg of a standing figure in millimetres over the floor. `like` keeps the
// numbering, the toes and the landmarks of the foot as modelled.
const plainLegs = {};
async function legOf(sex, feet, { level = 0, side = 1 } = {}) {
  const figure = assembleHuman(await load(sex), { level: 'crowd', ...feet && { feet }, pose: { surfaceY: 0 } });
  figure.root.updateMatrixWorld(true);
  const mesh = skinOf(figure, level), points = world(mesh), skin = legSkin(points, mesh.geometry.index, side, 0), hip = 1e3 * figure.bones.pelvis.getWorldPosition(new Vector3()).y;
  figure.dispose();
  return { points, skin, hip, side };
}
async function modelled(sex, side = 1) {
  return plainLegs[sex + side] ??= (async () => {
    const leg = await legOf(sex, null, { side }), foot = readFoot(leg.skin), sides = toeSides(leg.skin, foot), { webs } = foot;
    const toes = foot.toes.map((_, k) => leg.skin.places.flatMap((p, i) => p[2] > max(webs[k - 1]?.[2] ?? 0, webs[k]?.[2] ?? 0) && (!k || sides[k - 1][i] === 1) && (k === 4 || sides[k][i] === 0) ? [i] : []));
    return { ...leg, foot, toes, sides };
  })();
}
async function shaped(sex, feet, side = 1) {
  const before = await modelled(sex, side), leg = await legOf(sex, feet, { side }), places = [];
  before.skin.of.forEach((at, i) => { if (at >= 0) places[at] = [1e3 * side * leg.points[3 * i], 1e3 * leg.points[3 * i + 1], 1e3 * leg.points[3 * i + 2]]; });
  return { ...before, hip: leg.hip, was: before.skin.places, places, skin: { places, faces: before.skin.faces }, own: leg.skin };
}
const both = async run => { for (const sex of ['female', 'male']) await run(sex); };

const triangle = new Triangle(), hit = new Vector3(), at = new Vector3();
const distance = ({ places }, faces, p) => {
  let least = Infinity;
  at.set(...p);
  for (const f of faces) {
    triangle.set(...f.map((i, k) => [triangle.a, triangle.b, triangle.c][k].set(...places[i])));
    least = min(least, triangle.closestPointToPoint(at, hit).distanceTo(at));
  }
  return least;
};
// How often faces wind round a point: past a half it lies inside the toe.
const inside = ({ places }, faces, p) => abs(faces.reduce((sum, f) => {
  const [a, b, c] = f.map(i => new Vector3(...places[i]).sub(at.set(...p))), [x, y, z] = [a.length(), b.length(), c.length()];
  return sum + 2 * atan2(a.dot(hit.crossVectors(b, c)), x * y * z + a.dot(b) * z + b.dot(c) * x + a.dot(c) * y);
}, 0)) / (4 * PI) > .5;

test('wrong traits are refused by name, and one number means both feet', () => {
  assert.deepEqual(readFeet({ arch: -.5, bunion: { r: 1 }, toes: 'greek' }), { arch: { l: -.5, r: -.5 }, bunion: { l: 0, r: 1 }, swelling: 0, toes: 'greek' });
  for (const [bad, says] of [[{ arch: 2 }, /feet\.arch/], [{ bunion: { l: -1 } }, /feet\.bunion\.l/], [{ toes: 'square' }, /egyptian/], [{ hammer: 1 }, /hammer/]]) assert.throws(() => readFeet(bad), says);
  const { each } = readToenails({ color: { all: '#aa2233', big: '#112233', little_r: '#445566' }, length: { big_l: 3 } });
  assert.deepEqual([each.big_l.color, each.third_r.color, each.little_l.color, each.little_r.color, each.big_l.length, each.big_r.length], ['#112233', '#aa2233', '#aa2233', '#445566', 3, 0]);
  for (const [bad, says] of [[{ length: 9 }, /toenails\.length/], [{ shape: 'almond' }, /toenails\.shape/], [{ color: { thumb: '#aa2233' } }, /Unknown nail thumb in toenails/], [{ color: 'red' }, /#rrggbb/]]) assert.throws(() => readToenails(bad), says);
});

test('a figure without the fields has neither the target nor the nails', { skip }, () => both(async sex => {
  const figure = assembleHuman(await load(sex), { level: 'live' }), { morphTargetDictionary: names, geometry } = skinOf(figure);
  assert.ok(!('feet' in names) && !nailsOf(figure));
  const count = geometry.attributes.position.count;
  figure.dispose();
  const nailed = assembleHuman(await load(sex), { level: 'live', toenails: {} });
  assert.ok(nailsOf(nailed) && skinOf(nailed).geometry.attributes.position.count > count);
  nailed.dispose();
}));

test('every trait at its ends leaves every point of every level finite', { skip }, () => both(async sex => {
  for (const feet of [{}, { arch: -1 }, { arch: 1 }, { toes: 'egyptian' }, { toes: 'greek' }, { toes: 'roman' }, { bunion: 1 }, { swelling: 1 }, { arch: 1, bunion: 1, swelling: 1, toes: 'greek' }]) {
    const figure = assembleHuman(await load(sex), { level: 'crowd', feet }), v = new Vector3();
    figure.root.updateMatrixWorld(true);
    figure.lod.forEach((_, level) => {
      const mesh = skinOf(figure, level), wrong = [];
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) if (!Number.isFinite(mesh.getVertexPosition(i, v).lengthSq())) wrong.push(i);
      assert.equal(wrong.length, 0, `${sex} ${JSON.stringify(feet)} LOD${level}: ${wrong}`);
    });
    figure.dispose();
  }
}));

// Edges of the left heel, sole and arch in millimetres as a figure in its bind pose shows them, how sharply the
// skin turns at them in degrees, and how far it goes below the floor.
function facets(figure) {
  const mesh = skinOf(figure), { index } = mesh.geometry, v = new Vector3(), points = new Float64Array(3 * mesh.geometry.attributes.position.count);
  const { attributes: { position }, morphAttributes: { position: morph } } = mesh.geometry, by = mesh.morphTargetInfluences;
  for (let i = 0; i < points.length / 3; i++) {
    v.fromBufferAttribute(position, i);
    by.forEach((w, k) => { if (w) for (const c of 'xyz') v[c] += w * morph[k]['get' + c.toUpperCase()](i); });
    v.toArray(points, 3 * i);
  }
  let floor = Infinity;
  for (let i = 0; i < mesh.geometry.userData.sourceVertexCount; i++) floor = min(floor, points[3 * i + 1]);
  const skin = legSkin(points, index, 1, floor), { places, faces } = skin, { heel, length } = readFoot(skin), known = new Map(), long = [], turns = [];
  for (const f of faces) {
    const [a, b, c] = f.map(i => new Vector3(...places[i])), way = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    for (let e = 0; e < 3; e++) {
      const i = f[e], j = f[(e + 1) % 3], key = min(i, j) + ',' + max(i, j), p = places[i], q = places[j];
      if (max(p[1], q[1]) > 40 || max(p[2], q[2]) > heel + .7 * length) continue;
      if (known.has(key)) turns.push(way.angleTo(known.get(key)) * 180 / PI);
      else known.set(key, way), long.push(hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
    }
  }
  const at = (list, share) => list.sort((a, b) => a - b)[Math.floor(share * (list.length - 1))];
  return { middle: at(long, .5), longest: at(long, 1), turn: at(turns, .95), low: min(...places.map(p => p[1])), count: position.count };
}

test('bare heels and soles are round from live on, and stay on the floor', { skip }, () => both(async sex => {
  const read = async recipe => {
    const figure = assembleHuman(await load(sex), recipe), out = facets(figure);
    figure.dispose();
    return out;
  };
  for (const feet of [undefined, {}, { arch: 1 }, { arch: -1 }]) for (const level of ['live', 'still']) {
    const { middle, longest, turn, low } = await read({ level, feet }), says = `${sex} ${level} ${JSON.stringify(feet)}: edges ${middle} to ${longest} mm, turns ${turn} degrees, ${low} mm`;
    assert.ok(middle < 7 && longest < 16 && turn < 30, says);
    assert.ok(low > -.02, says);
  }
}));

test('all bare feet are divided alike, and those in shoes as if nobody saw them', { skip }, () => both(async sex => {
  const read = async recipe => {
    const figure = assembleHuman(await load(sex), { level: 'live', ...recipe }), { geometry } = skinOf(figure), { sourceEdges, sourceVertexCount, sourceIndex } = geometry.userData;
    const out = { edges: sourceEdges, own: sourceVertexCount, start: geometry.attributes.position.array.slice(0, 3 * sourceVertexCount), low: sourceEdges.filter(([a, b]) => geometry.attributes.position.getY(a) < .1 && geometry.attributes.position.getY(b) < .1).length, whole: sourceIndex.count };
    figure.dispose();
    return out;
  };
  const plain = await read({}), other = await read({ feet: { arch: 1, bunion: 1 }, morphs: { weight: 1 }, age: 70 }), shod = await read({ wardrobe: ['shoes'] });
  assert.equal(other.edges, plain.edges, 'two people share what divides them');
  assert.ok(plain.low > 2000 && plain.low < 9000, plain.low + ' new points on bare feet');
  assert.equal(shod.low, 0);
  assert.equal(shod.own, plain.own);
}));

test('children have no fields for feet and toenails', { skip }, async t => {
  const name = (await readdir(folder)).find(file => /^child_\d+\.glb$/.test(file));
  if (!name) return t.skip('no child base');
  const base = await loadChild(join(folder, name));
  for (const field of [{ feet: {} }, { toenails: {} }]) {
    assert.throws(() => assembleChild(base, field));
    assert.throws(() => assembleHuman(base, field));
  }
});

test('a foot stands on heel, ball, outer edge and toe pads, and the hips stay where they were', { skip }, () => both(async sex => {
  for (const side of [1, -1]) for (const feet of [{}, { arch: -1 }, { arch: 1 }, { toes: 'roman' }, { swelling: 1 }]) {
    const { foot: { heel, length, edge, toes: { 0: big, 4: little } }, toes, was, places, hip, ...before } = await shaped(sex, feet, side), says = sex + side + JSON.stringify(feet);
    const low = pick => min(...places.filter((_, i) => pick(was[i], i)).map(p => p[1]));
    assert.ok(abs(hip - (await modelled(sex, side)).hip) < 1, says + ' moves the hips');
    assert.ok(low(() => true) > -.01, says + ' sinks in');
    assert.ok(low(p => p[2] < heel + .2 * length) < 1, says + ' heel');
    assert.ok(low(p => abs(p[2] - big.joint[2]) < 14 && p[0] < edge(false, .72) + 26) < 1, says + ' inner ball');
    assert.ok(low(p => abs(p[2] - little.joint[2]) < 14 && p[0] > little.joint[0] - 9) < 1, says + ' outer ball');
    toes.forEach((own, k) => assert.ok(min(...own.map(i => places[i][1])) < 1, `${says} toe ${k}`));
    const outer = [.32, .4, .48].map(t => min(...[8, 12, 16, 20, 24].map(x => soleAt(before.skin, edge(true, t) - x, heel + t * length) ?? 99)));
    if (feet.arch === 1) assert.ok(min(...outer) > 1 && max(...outer) < 6, `${says} outer edge ${outer}`);
    else assert.ok(max(...outer) < 2, `${says} outer edge ${outer}`);
  }
}));

test('the arch and the back of the foot rise and sink together', { skip }, () => both(async sex => {
  const read = async arch => {
    const { foot: { heel, length, edge }, was, places, skin } = await shaped(sex, { arch }), t = .4;
    const top = places.reduce((most, p, i) => was[i][1] < 130 && abs(was[i][2] - heel - .5 * length) < 5 ? max(most, p[1]) : most, 0);
    return { free: max(...[.36, .4, .44, .48].map(t => soleAt(skin, edge(false, t) + 12, heel + t * length))), top, inner: min(...places.filter((_, i) => was[i][1] < 32 && abs(was[i][2] - heel - t * length) < 12).map(p => p[0])) };
  };
  const [flat, half, normal, high] = await Promise.all([-1, -.5, 0, 1].map(read));
  assert.ok(flat.free < 1.5 && half.free > 3 && half.free < normal.free - 3, `flat ${flat.free} half ${half.free}`);
  assert.ok(normal.free > 11 && normal.free < 16 && high.free > 21 && high.free < 28, `normal ${normal.free} high ${high.free}`);
  const mean = { female: 61.8, male: 68.7 }[sex];
  assert.ok(abs(normal.top - mean) < 5, `back of the foot ${normal.top}`);
  assert.ok(abs(high.top - normal.top - 9) < 2 && abs(normal.top - flat.top - 9) < 2, `${flat.top} ${normal.top} ${high.top}`);
  assert.ok(normal.inner - flat.inner > 3, `inner side comes out ${normal.inner - flat.inner}`);
}));

test('each pattern has its own order of toes', { skip }, () => both(async sex => {
  const ends = async toes => {
    const { toes: own, places } = await shaped(sex, { toes }), tips = own.map(list => max(...list.map(i => places[i][2])));
    return tips.map(z => z - tips[0]);
  };
  const [egyptian, greek, roman] = await Promise.all(['egyptian', 'greek', 'roman'].map(ends));
  egyptian.slice(1).forEach((z, k) => assert.ok(z < egyptian[k] - 5, 'egyptian ' + egyptian));
  assert.ok(abs(greek[1] - 5) < 1 && abs(greek[2]) < 1.5 && greek[3] < -5, 'greek ' + greek);
  assert.ok(abs(roman[1]) < 1 && abs(roman[2]) < 1 && roman[3] < -4 && roman[3] > -10 && roman[4] > -28, 'roman ' + roman);
}));

test('a bunion turns the big toe outwards and brings out the bone behind it', { skip }, () => both(async sex => {
  const turnOf = async bunion => {
    const { toes: [own], was, places, foot: { end, heel, length } } = await shaped(sex, { bunion: { l: bunion } }), far = own.filter(i => was[i][2] > end - 20);
    const mean = list => [0, 2].map(k => far.reduce((sum, i) => sum + list[i][k], 0) / far.length), a = mean(was), b = mean(places);
    const [s, c] = far.reduce(([s, c], i) => { const [x, z] = [was[i][0] - a[0], was[i][2] - a[1]], [u, w] = [places[i][0] - b[0], places[i][2] - b[1]]; return [s + z * u - x * w, c + x * u + z * w]; }, [0, 0]);
    const ball = places.filter((p, i) => was[i][1] < 40 && abs(was[i][2] - heel - .7 * length) < .1 * length).map(p => p[0]);
    return { angle: atan2(s, c) * 180 / PI, head: min(...ball) };
  };
  const [none, half, full] = await Promise.all([0, .5, 1].map(turnOf));
  assert.ok(abs(none.angle) < 3 && half.angle > 9 && half.angle < 16 && full.angle > 21 && full.angle < 29, `${none.angle} ${half.angle} ${full.angle}`);
  assert.ok(none.head - full.head > 7 && none.head - full.head < 12, `stands out ${none.head - full.head}`);
  // The other foot keeps its shape.
  const other = await shaped(sex, { bunion: { l: 1 } }, -1), same = await shaped(sex, {}, -1);
  assert.ok(other.places.every((p, i) => hypot(...p.map((v, k) => v - same.places[i][k])) < 1e-3));
}));

test('no toe passes through its neighbour', { skip }, () => both(async sex => {
  const traits = [{}, { arch: 1 }, { swelling: 1 }, { toes: 'egyptian' }, { toes: 'greek' }, { toes: 'roman' }, { bunion: .5 }, { bunion: 1 }, { bunion: 1, toes: 'egyptian' }, { bunion: 1, toes: 'greek', swelling: 1 }, { bunion: 1, toes: 'roman', arch: 1 }, { bunion: 1, arch: -1, swelling: 1 }];
  for (const feet of traits) {
    const { toes, skin } = await shaped(sex, feet), faces = toes.map(own => { const on = new Set(own); return skin.faces.filter(f => f.every(i => on.has(i))); });
    for (let k = 0; k < 4; k++) for (const [a, b] of [[k, k + 1], [k + 1, k]]) for (const i of toes[a]) {
      const p = skin.places[i], deep = distance(skin, faces[b], p);
      if (deep > .55 && deep < 12) assert.ok(!inside(skin, faces[b], p), `${sex} ${JSON.stringify(feet)}: toe ${a} is ${deep.toFixed(1)} mm inside toe ${b}`);
    }
  }
}));

test('from above five toes show side by side, close to each other as under weight', { skip }, () => both(async sex => {
  for (const feet of [{}, { arch: -1 }, { arch: 1 }, { toes: 'egyptian' }, { toes: 'greek' }, { toes: 'roman' }, { bunion: 1 }, { bunion: 1, toes: 'roman' }, { swelling: 1 }]) {
    const { toes, sides, places, skin } = await shaped(sex, feet), says = sex + JSON.stringify(feet), top = new Map();
    // The highest skin over each half millimetre, and whose it is.
    const whose = new Int8Array(places.length).fill(-1);
    toes.forEach((own, k) => own.forEach(i => { whose[i] = k; }));
    const front = min(...toes.flat().map(i => places[i][2]));
    for (const f of skin.faces) {
      const [a, b, c] = f.map(i => places[i]), area = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (max(a[2], b[2], c[2]) < front || max(a[1], b[1], c[1]) > 60 || abs(area) < 1e-9) continue;
      for (let i = Math.ceil(2 * min(a[0], b[0], c[0])); i <= 2 * max(a[0], b[0], c[0]); i++) for (let j = Math.ceil(2 * min(a[2], b[2], c[2])); j <= 2 * max(a[2], b[2], c[2]); j++) {
        const u = ((b[2] - c[2]) * (i / 2 - c[0]) + (c[0] - b[0]) * (j / 2 - c[2])) / area, v = ((c[2] - a[2]) * (i / 2 - c[0]) + (a[0] - c[0]) * (j / 2 - c[2])) / area;
        if (min(u, v, 1 - u - v) < 0) continue;
        const y = u * a[1] + v * b[1] + (1 - u - v) * c[1], key = i * 1e4 + j;
        if (!(top.get(key)?.y >= y)) top.set(key, { y, k: whose[f[0]] });
      }
    }
    const tips = toes.map(own => max(...own.map(i => places[i][2])));
    // Each pad is seen over at least 70 % of its width, five millimetres behind the tip.
    toes.forEach((own, k) => {
      const j = Math.round(2 * (tips[k] - 5)), near = own.filter(i => abs(places[i][2] - j / 2) < 3).map(i => places[i][0]), [left, right] = [min(...near), max(...near)];
      let seen = 0;
      for (let i = Math.ceil(2 * left); i <= 2 * right; i++) if (top.get(i * 1e4 + j)?.k === k) seen++;
      assert.ok(seen / 2 > .7 * (right - left), `${says} toe ${k} shows ${seen / 2} of ${right - left} mm`);
    });
    if (feet.bunion) continue;
    for (let k = 0; k < 4; k++) {
      const z = min(tips[k], tips[k + 1]) - 8, pad = side => places.filter((p, i) => sides[k][i] === side && p[1] < 45 && abs(p[2] - z) < 5).map(p => p[0]), room = min(...pad(1)) - max(...pad(0));
      assert.ok(room > -2 && room < (k ? 2.5 : 4.5), `${says}: ${room.toFixed(1)} mm between the pads of toes ${k} and ${k + 1}`);
    }
  }
}));

test('the webs reach half way along the lesser toes and the shafts stand close together', { skip }, () => both(async sex => {
  for (const feet of [{}, { toes: 'greek' }, { arch: -1 }]) {
    const { foot, own, toes, sides, places } = await shaped(sex, feet), says = sex + JSON.stringify(feet), now = readFoot(own);
    now.webs.forEach((web, k) => {
      const ahead = web[2] - foot.webs[k][2], tips = [k, k + 1].map(n => max(...toes[n].map(i => places[i][2]))), end = min(...tips) - 4, rooms = [];
      assert.ok(ahead > 4 && ahead < 12, `${says}: web ${k} comes ${ahead.toFixed(1)} mm forward`);
      for (let z = web[2] + (end - web[2]) / 3; z <= end; z++) {
        const near = side => places.filter((p, i) => sides[k][i] === side && p[1] < 45 && abs(p[2] - z) < 3).map(p => p[0]);
        rooms.push(min(...near(1)) - max(...near(0)));
      }
      const mean = rooms.reduce((sum, room) => sum + room, 0) / rooms.length;
      assert.ok(mean > -1 && mean < (k ? 1.5 : 3), `${says}: ${mean.toFixed(1)} mm between the shafts of toes ${k} and ${k + 1}, ${rooms.map(v => v.toFixed(1))}`);
    });
  }
}));

test('swelling rounds the ankle and ends below the calf', { skip }, () => both(async sex => {
  const round = ({ skin: { places, faces } }, y) => faces.reduce((sum, f) => {
    const cut = [[0, 1], [1, 2], [2, 0]].flatMap(([i, j]) => { const a = places[f[i]], b = places[f[j]]; if ((a[1] - y) * (b[1] - y) >= 0) return []; const t = (y - a[1]) / (b[1] - a[1]); return [[a[0] + t * (b[0] - a[0]), a[2] + t * (b[2] - a[2])]]; });
    return cut.length === 2 ? sum + hypot(cut[0][0] - cut[1][0], cut[0][1] - cut[1][1]) : sum;
  }, 0);
  const none = await shaped(sex, {}), half = await shaped(sex, { swelling: .5 }), full = await shaped(sex, { swelling: 1 });
  const more = y => round(full, y) - round(none, y);
  assert.ok(more(100) > 22 && more(100) < 33, `ankle ${more(100)}`);
  assert.ok(abs(round(half, 100) - round(none, 100) - more(100) / 2) < 3);
  assert.ok(abs(more(225)) < 1, `calf ${more(225)}`);
}));

test('both levels of the mesh have the same feet', { skip }, () => both(async sex => {
  for (const feet of [{}, { arch: -1, bunion: 1 }, { arch: 1, toes: 'greek' }, { swelling: 1, toes: 'roman' }]) {
    const fine = await legOf(sex, feet), coarse = await legOf(sex, feet, { level: 1 });
    let far = 0, where;
    coarse.skin.places.forEach((p, i) => { if (p[1] >= 180 || i % 3) return; const d = distance(fine.skin, fine.skin.faces, p); if (d > far) [far, where] = [d, p.map(Math.round)]; });
    assert.ok(far < 1, `${sex} ${JSON.stringify(feet)}: ${far} mm apart at ${where}`);
  }
}));

test('toenails lie on their toes whatever the shape of the foot', { skip }, () => both(async sex => {
  const traits = [{}, { arch: -1, toes: 'egyptian', bunion: 1 }, { arch: 1, toes: 'greek', swelling: 1 }, { arch: 1, toes: 'roman', bunion: 1 }, { arch: -1, toes: 'roman', swelling: 1 }, { arch: 1, toes: 'egyptian', bunion: 1, swelling: 1 }, { arch: -1, toes: 'greek', bunion: 1 }];
  const wide = [];
  for (const [n, feet] of traits.entries()) {
    const figure = assembleHuman(await load(sex), { level: 'live', feet, toenails: { length: n % 2 ? 4 : 0 }, pose: { surfaceY: 0 } }), mesh = nailsOf(figure), points = world(mesh), body = skinOf(figure), skin = world(body), { index } = body.geometry, each = points.length / 30;
    const places = [], faces = [], low = i => skin[3 * i + 1] < .06;
    for (let k = 0; k < index.count; k += 3) {
      const f = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
      if (f.every(low)) faces.push(f);
    }
    for (const i of new Set(faces.flat())) places[i] = [0, 1, 2].map(k => 1e3 * skin[3 * i + k]);
    const plates = Array.from({ length: 10 }, (_, k) => Array.from({ length: each }, (_, i) => [0, 1, 2].map(j => 1e3 * points[3 * (k * each + i) + j])));
    plates.forEach((plate, k) => {
      const [x0, x1, z0, z1] = [min(...plate.map(p => p[0])), max(...plate.map(p => p[0])), min(...plate.map(p => p[2])), max(...plate.map(p => p[2]))], near = faces.filter(f => f.some(i => places[i][0] > x0 - 4 && places[i][0] < x1 + 4 && places[i][2] > z0 - 4 && places[i][2] < z1 + 4));
      // A nail runs on under the skin at its root, so the middle is taken from the part between root and bed's end.
      const [first, across] = middleRow(mesh, k), middle = plate[first + (across - 1) / 2], off = distance({ places }, near, middle);
      assert.ok(off < 1, `${sex} ${JSON.stringify(feet)} nail ${k}: ${off.toFixed(2)} mm from the skin`);
      assert.ok(min(...plate.map(p => p[1])) > 0, `${sex} ${JSON.stringify(feet)} nail ${k} goes into the floor`);
    });
    if (!n) plates.forEach((plate, k) => {
      const [first, across] = middleRow(mesh, k), [a, b] = [plate[first], plate[first + across - 1]];
      wide.push(hypot(...a.map((v, j) => v - b[j])));
    });
    assert.equal(mesh.material.name, 'Human_toenails');
    assert.equal(mesh.userData.contact, false);
    assert.ok(!figure.lod[1].includes(mesh));
    figure.dispose();
  }
  assert.ok(wide[0] > 13 && wide[0] < 16.5 && wide[4] > 4.5 && wide[4] < 7.5, 'widths ' + wide.map(w => w.toFixed(1)));
  function middleRow(mesh, k) {
    // The rows of a plate run from its root to its edge, each from side to side.
    const { index } = mesh.geometry, first = k * mesh.geometry.attributes.position.count / 10, across = index.getX(3 * k * index.count / 30 + 2) - first - 1;
    return [6 * across, across];
  }
}));

test('a shoe takes any foot and hides all of it, with its nails', { skip }, () => both(async sex => {
  const front = figure => {
    const mesh = skinOf(figure), points = world(mesh), { index } = mesh.geometry;
    let most = -Infinity;
    for (let k = 0; k < index.count; k++) { const i = 3 * index.getX(k); if (points[i + 1] < .05) most = max(most, points[i + 2]); }
    return most;
  };
  for (const id of ['shoes', 'derby', 'court_sneaker', 'penny_loafer', 'chelsea_boot', 'block_heel']) for (const feet of [{}, { arch: 1, swelling: 1 }, { arch: -1 }, { bunion: 1, toes: 'greek' }]) {
    const figure = assembleHuman(await load(sex), { level: 'live', wardrobe: [id], feet, toenails: {}, pose: { surfaceY: 0 } }), says = `${sex} ${id} ${JSON.stringify(feet)}`;
    assert.ok(!nailsOf(figure), says + ' keeps toenails');
    assert.ok(front(figure) < .1, says + ' leaves skin in front of the ankle');
    figure.dispose();
  }
}));
