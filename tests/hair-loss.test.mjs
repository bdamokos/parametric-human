import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Triangle, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { hairAfter, hairLosses, readHairLoss, scalpLoss } from '../src/hair/loss.mjs';
import { lostAt } from '../src/hair/ageing.mjs';
import { pieces } from './support/loose.mjs';

const hairline = () => .1;
// Directions spread evenly over the scalp above that hairline.
const scalp = Array.from({ length: 4000 }, (_, i) => {
  const y = 1 - .9 * (i + .5) / 4000, r = Math.sqrt(1 - y * y), a = i * 2.39996;
  return new Vector3(r * Math.sin(a), y, r * Math.cos(a));
});
const field = given => scalpLoss(readHairLoss(given), hairline) ?? (() => 0);
const share = (given, at = scalp) => {
  const lost = field(given);
  return at.reduce((sum, d) => sum + lost(d), 0) / at.length;
};

test('a loss takes its share of the scalp', () => {
  for (const id of ['alopecia_totalis', 'alopecia_universalis', 'chemotherapy']) assert.equal(share(id), 1);
  const patches = [.1, .5, 1].map(strength => share({ id: 'alopecia_areata', strength }));
  assert.ok(patches[0] > .005 && patches[0] < patches[1] && patches[1] < patches[2] && patches[2] < .6, patches.join());
  assert.notEqual(share({ id: 'alopecia_areata', seed: 2 }), patches[1]);
  // Treatment thins the hair at first, and it all grows back.
  const grown = [0, 1, 2, 4].map(months => share({ id: 'chemotherapy', months }));
  assert.deepEqual([...grown].sort((a, b) => b - a), grown);
  assert.equal(grown.at(-1), 0);
  assert.ok(Math.abs(share({ id: 'chemotherapy', strength: .5 }) - .5) < .05);
});

test('areata patches grow in place as more patches appear', () => {
  for (const seed of [1, 7, 29]) {
    let before = field({ id: 'alopecia_areata', strength: 0 });
    for (let step = 1; step <= 80; step++) {
      const strength = step / 80, after = field({ id: 'alopecia_areata', seed, strength });
      let grew = false;
      for (const d of scalp) {
        const change = after(d) - before(d);
        assert.ok(change >= -1e-12 && change < .3, `seed ${seed} at strength ${strength}: ${change}`);
        grew ||= change > .001;
      }
      assert.ok(grew, `seed ${seed} at strength ${strength}`);
      before = after;
    }
    const repeated = field({ id: 'alopecia_areata', seed, strength: 1 });
    assert.deepEqual(scalp.map(repeated), scalp.map(before));
  }
});

test('chemotherapy regrowth crosses both scalp loss edges smoothly', () => {
  const id = 'chemotherapy', sample = scalp.filter((_, i) => i % 23 === 0);
  for (const [first, last] of [[.9, 1], [2.82, 3.01]]) {
    let before = field({ id, months: first });
    for (let months = first + .002; months <= last; months += .002) {
      const after = field({ id, months });
      for (const d of sample) {
        const recovered = before(d) - after(d);
        assert.ok(recovered >= -1e-12 && recovered < .004, `at ${months.toFixed(3)} months: ${recovered}`);
      }
      before = after;
    }
  }
  const atThree = readHairLoss({ id, months: 3 }), atFour = readHairLoss({ id, months: 4 });
  assert.equal(scalpLoss(atThree, hairline), null);
  assert.equal(atThree.lost.beard + atThree.lost.down, 0);
  assert.ok(atThree.lost.brows > 0 && atThree.lost.lashes > 0);
  assert.ok(Object.values(atFour.lost).every(lost => lost === 0));
});

test('receding hair ends gradually towards the ears', () => {
  // Below the front of the hairline, where sideburns grow.
  const y = -.2, r = Math.sqrt(1 - y * y), lost = (angle, thinning) => lostAt(new Vector3(r * Math.sin(angle), y, r * Math.cos(angle)), thinning, true, () => .3);
  for (const thinning of [.2, .4, .6, .8]) for (let angle = .7; angle < 1.7; angle += .01) {
    const step = Math.abs(lost(angle, thinning) - lost(angle + .01, thinning));
    assert.ok(step < .15, thinning + ' changes by ' + step.toFixed(2) + ' within a millimetre at ' + angle.toFixed(2));
  }
});

test('traction is graded and uneven behind a preserved fringe', () => {
  const id = 'traction_alopecia', lost = field({ id, strength: .8 });
  const at = (angle, inside) => {
    const y = hairline(angle) + inside, r = Math.sqrt(1 - y * y);
    return new Vector3(r * Math.sin(angle), y, r * Math.cos(angle));
  };
  for (const angle of [-1.05, 0, 1.05]) assert.equal(lost(at(angle, .005)), 0);
  const [band, fade, crown] = [.08, .2, .8].map(inside => lost(at(1.05, inside)));
  assert.ok(band > .8 && fade < band && fade > 0 && crown === 0);
  assert.equal(lost(at(2.1, .08)), 0);
  assert.ok(lost(at(0, .2)) < fade);
  assert.ok(Math.abs(lost(at(-1.05, .2)) - fade) > .05);
  assert.ok(Math.abs(field({ id, strength: .8, seed: 2 })(at(1.05, .2)) - fade) > .05);
  assert.ok(field({ id, strength: .001 })(at(1.05, .08)) < .001);
});

test('hair is as short as it has grown back, except a wig', () => {
  const hair = { id: 'bob', color: '#4d3025' }, after = months => hairAfter(hair, readHairLoss({ id: 'chemotherapy', months }));
  assert.deepEqual([after(0).id, after(1.2).id, after(3).id, after(6).id], ['shaved', 'shaved', 'buzz', 'bob']);
  // Up to about a half the style stays and thins. Beyond that it is cut to fuzz.
  assert.deepEqual([.4, .7].map(strength => hairAfter(hair, readHairLoss({ id: 'chemotherapy', strength })).id), ['bob', 'shaved']);
  const styleAt = (strength, months) => hairAfter(hair, readHairLoss({ id: 'chemotherapy', strength, months })).id;
  assert.deepEqual([styleAt(.549, 0), styleAt(.55, 0), styleAt(.499, 1.3), styleAt(.5, 1.3)], ['bob', 'shaved', 'bob', 'shaved']);
  assert.equal(after(3).color, hair.color);
  assert.equal(hairAfter('shaved', readHairLoss({ id: 'chemotherapy', months: 3 })), 'shaved');
  assert.equal(hairAfter({ ...hair, wig: true }, readHairLoss({ id: 'chemotherapy', months: 3 })).id, 'bob');
});

test('a wrong loss names the legal ones', () => {
  assert.throws(() => readHairLoss('baldness'), new RegExp(hairLosses.join(', ')));
  assert.throws(() => readHairLoss({ id: 'alopecia_totalis', months: 2 }), /Unknown hairLoss.months for alopecia_totalis, not one of id, strength, seed/);
  assert.throws(() => readHairLoss({ id: 'chemotherapy', strength: 2 }), /from 0 to 1/);
});

const folder = process.env.HUMAN_BASES;
if (folder) test('hair thins by the hormone and an illness takes the same with either, on both bases', async () => {
  for (const family of ['female', 'male']) {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    // The share of each region of the scalp that its cards leave out.
    const hairs = (hormone, recipe) => {
      const human = assembleHuman(base, { level: 'preview', hair: 'short', ageing: { hormone }, ...recipe }), all = [], sums = { corner: [0, 0], crown: [0, 0] };
      const centre = human.socket('head').getWorldPosition(new Vector3());
      for (const mesh of human.lod[0].filter(({ name }) => /_hair_/.test(name))) {
        const { position, aged } = mesh.geometry.attributes;
        all.push(Array.from(position.array), Array.from(mesh.geometry.index.array));
        if (aged && recipe.age > 40) for (let i = 0; i < position.count; i++) {
          const p = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).sub(centre).normalize(), side = Math.abs(Math.atan2(p.x, p.z));
          const region = p.y > .8 && p.z < 0 ? 'crown' : p.y > .3 && p.y < .8 && side > .5 && side < .95 ? 'corner' : null;
          if (region) sums[region] = [sums[region][0] + aged.getY(i), sums[region][1] + 1];
        }
      }
      human.dispose();
      return { all, ...Object.fromEntries(Object.entries(sums).map(([name, [sum, n]]) => [name, sum / n])) };
    };
    const [parting, receding] = ['estrogen', 'testosterone'].map(hormone => hairs(hormone, { age: 65 }));
    assert.ok(receding.corner > .8 && receding.crown > .35, `${family} with testosterone: ${receding.corner} at the corners, ${receding.crown} on the crown`);
    assert.ok(parting.corner < .2 && parting.crown < .25, `${family} with estrogen: ${parting.corner} at the corners, ${parting.crown} on the crown`);
    for (const hairLoss of ['alopecia_areata', { id: 'chemotherapy', strength: .4 }]) {
      const [a, b] = ['estrogen', 'testosterone'].map(hormone => hairs(hormone, { age: 24, hairLoss }).all);
      assert.ok(a.length && a[0].length);
      assert.deepEqual(a, b, family + ' with ' + (hairLoss.id ?? hairLoss));
    }
  }
});

if (folder) test('all hair goes at every level, and a wig hides it', async () => {
  for (const [family, level] of [['female', 'crowd'], ['male', 'live'], ['female', 'preview']]) {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    const hairs = recipe => {
      const human = assembleHuman(base, { level, hair: 'short', ...recipe }), names = [];
      let drawn = 0;
      human.root.traverse(o => {
        if (/brow|lash/i.test(o.name + (o.material?.name ?? ''))) names.push(o.name);
        if (/_hair_/.test(o.name)) drawn += o.geometry.index.count;
      });
      human.dispose();
      return { names, drawn };
    };
    const full = hairs({}), none = hairs({ hairLoss: 'alopecia_universalis' });
    assert.ok(full.drawn > 0);
    assert.deepEqual(none, { names: [], drawn: 0 }, family + ' at ' + level);
    assert.deepEqual(hairs({ hairLoss: 'alopecia_totalis' }), { names: full.names, drawn: 0 }, family + ' at ' + level);
    // Some of it goes at first, never all at once.
    const some = [.2, .4].map(strength => hairs({ hairLoss: { id: 'chemotherapy', strength } }).drawn);
    assert.ok(some.every(drawn => drawn > .4 * full.drawn), family + ' at ' + level + ' ' + some);
    // From far away a hole in the solid hair would look like broken geometry.
    if (level === 'crowd') for (const id of ['alopecia_areata', 'traction_alopecia']) assert.equal(hairs({ hairLoss: { id, strength: 1 } }).drawn, full.drawn, id);
    assert.equal(hairs({ hairLoss: 'alopecia_totalis', hair: { id: 'short', wig: true } }).drawn, full.drawn);
  }
});

function follicles(human) {
  const layer = human.lod[0].find(mesh => mesh.name === 'LOD0_scalp');
  return layer?.material.map.image.data;
}

if (folder) test('areata expands the bare areas of an adult scalp without moving them', async () => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  const coverage = strength => {
    const human = assembleHuman(base, { level: 'live', hair: 'shaved', hairLoss: { id: 'alopecia_areata', seed: 12, strength } });
    const data = follicles(human);
    human.dispose();
    return data;
  };
  const [mild, advanced] = [.35, .8].map(coverage);
  assert.equal(advanced.length, mild.length);
  let spread = 0, filled = 0;
  for (let i = 3; i < mild.length; i += 4) {
    spread += advanced[i] < mild[i] - 8;
    filled += advanced[i] > mild[i] + 1;
  }
  assert.equal(filled, 0);
  assert.ok(spread > .01 * mild.length / 4, `only ${spread} texels thinned`);
});

if (folder) test('an adult scalp shows stubble returning before the brows', async () => {
  const base = await loadHuman(join(folder, 'male_base.glb'));
  const growing = months => {
    const human = assembleHuman(base, { level: 'live', hair: 'bob', hairLoss: { id: 'chemotherapy', months } });
    const data = follicles(human), brows = human.lod[0].find(mesh => mesh.name === 'LOD0_brows').material.opacity;
    let alpha = 0;
    if (data) for (let i = 3; i < data.length; i += 4) alpha += data[i];
    human.dispose();
    return { cover: data ? 4 * alpha / data.length : 0, brows };
  };
  const [bare, first, stubble, later] = [.92, .99, 1.2, 2.7].map(growing);
  assert.equal(bare.cover, 0);
  assert.ok(first.cover > 0 && first.cover < .1 * stubble.cover && stubble.cover < later.cover,
    [bare, first, stubble, later].map(({ cover }) => cover).join(', '));
  assert.equal(stubble.brows, bare.brows);
  assert.ok(later.brows > stubble.brows);
});

// A sparse crop can show a continuous strip of daylight between the skin
// and the roots, even when the colour on the scalp is correct.
if (folder) test('the first short hairs sit on the crown as they grow back', async () => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  const human = assembleHuman(base, { level: 'preview', age: 38, hair: 'pixie', hairLoss: { id: 'chemotherapy', months: 1.9 } });
  human.root.updateMatrixWorld(true);
  const hair = human.lod[0].find(mesh => mesh.material.name.startsWith('Hair_') && mesh.geometry.attributes.uv);
  const skin = human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const y = hair.userData.groom.centre.y, nearest = new Vector3();
  const crown = pieces(skin).flat().filter(face => face.some(p => p.y > y + .06)).map(face => new Triangle(...face));
  const gaps = [];
  for (const [i, faces] of pieces(hair).entries()) {
    if (i % 31) continue;
    const points = new Set(faces.flat());
    if (faces.some(face => face.some(p => p.y < y + .065))) continue;
    let gap = Infinity;
    for (const p of points) for (const triangle of crown) gap = Math.min(gap, triangle.closestPointToPoint(p, nearest).distanceTo(p));
    gaps.push(gap);
  }
  gaps.sort((a, b) => a - b);
  assert.ok(gaps.length > 30, 'too few hairs at the crown');
  const median = gaps[Math.floor(gaps.length / 2)];
  assert.ok(median < .0006, 'median gap of ' + (median * 1000).toFixed(2) + ' mm under the stubble');
  human.dispose();
});

if (folder) test('long hair thins out and stays long', async () => {
  const base = await loadHuman(join(folder, 'female_base.glb')), point = new Vector3();
  const tips = recipe => {
    const human = assembleHuman(base, { level: 'live', hair: 'bob', ...recipe });
    let low = Infinity;
    for (const mesh of human.lod[0]) if (/_hair_.*_lengths/.test(mesh.name)) {
      const { index, attributes: { position } } = mesh.geometry;
      for (let k = 0; k < index.count; k++) low = Math.min(low, point.fromBufferAttribute(position, index.getX(k)).y);
    }
    human.dispose();
    return low;
  };
  assert.ok(Math.abs(tips({ hairLoss: { id: 'chemotherapy', strength: .4 } }) - tips({})) < .03);
});

// Which cells of a grid of 3 mm over the top of the head hair hides more than
// half, seen from above. Cards count by their picture and the hairs they miss.
function hidden(human) {
  const cell = .003, n = 56, skin = new Float32Array(n * n).fill(-1), open = new Float32Array(n * n).fill(1), p = new Vector3();
  human.root.updateMatrixWorld(true);
  const middle = ['l', 'r'].map(side => human.bones['eye_' + side].getWorldPosition(new Vector3())).reduce((a, b) => a.add(b)).multiplyScalar(.5);
  middle.z -= .09;
  const visit = (mesh, hit) => {
    const { index, attributes: { position } } = mesh.geometry, at = new Map(), low = human.meta.eyes.l[1], body = /_body$/.test(mesh.name);
    const corner = i => at.get(i) ?? at.set(i, mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).sub(middle).toArray()).get(i);
    for (let k = 0; k < index.count; k += 3) {
      // The body below the eyes is far from the scalp.
      if (body && position.getY(index.getX(k)) < low) continue;
      const ids = [0, 1, 2].map(j => index.getX(k + j)), [a, b, c] = ids.map(corner), area = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
      if (!area || Math.max(a[1], b[1], c[1]) < 0) continue;
      const [[x0, x1], [z0, z1]] = [0, 2].map(axis => [Math.ceil(Math.min(a[axis], b[axis], c[axis]) / cell + n / 2), Math.floor(Math.max(a[axis], b[axis], c[axis]) / cell + n / 2)]);
      for (let j = Math.max(z0, 0); j <= Math.min(z1, n - 1); j++) for (let i = Math.max(x0, 0); i <= Math.min(x1, n - 1); i++) {
        const x = (i - n / 2) * cell - a[0], z = (j - n / 2) * cell - a[2], s = (x * (c[2] - a[2]) - (c[0] - a[0]) * z) / area, t = ((b[0] - a[0]) * z - x * (b[2] - a[2])) / area;
        if (s >= 0 && t >= 0 && s + t <= 1) hit(j * n + i, a[1] + s * (b[1] - a[1]) + t * (c[1] - a[1]), (values, get) => values[get](ids[0]) * (1 - s - t) + values[get](ids[1]) * s + values[get](ids[2]) * t);
      }
    }
  };
  for (const mesh of human.lod[0]) if (/_body$/.test(mesh.name)) visit(mesh, (k, y) => { skin[k] = Math.max(skin[k], y); });
  for (const mesh of human.lod[0]) if (/_hair_/.test(mesh.name)) {
    const { uv, aged } = mesh.geometry.attributes, picture = uv && mesh.material.map.image;
    visit(mesh, (k, y, mix) => {
      if (y < skin[k]) return;
      const texel = (value, size) => Math.min(size - 1, Math.floor(Math.min(Math.max(value, 0), 1) * size));
      const alpha = uv ? picture.data[4 * (texel(mix(uv, 'getY'), picture.height) * picture.width + texel(mix(uv, 'getX'), picture.width)) + 3] / 255 : 1;
      open[k] *= 1 - alpha * (1 - (aged ? mix(aged, 'getY') : 0));
    });
  }
  // The scalp alone: an oval that ends short of the forehead and the sides.
  return Array.from(open, (share, k) => [Math.hypot((k % n - n / 2) * cell / .062, (Math.floor(k / n) - n / 2) * cell / .082) < 1, share < .5]).filter(([scalp]) => scalp).map(([, hair]) => hair);
}

if (folder) for (const family of ['female', 'male']) test(family + ': an older person has as much hair in a crowd as up close', async () => {
  const base = await loadHuman(join(folder, family + '_base.glb'));
  for (const [hair, age] of [['side_part', family === 'male' ? 55 : 65], ['bob', 80]]) {
    const [near, far] = ['live', 'crowd'].map(level => {
      const human = assembleHuman(base, { age, hair, level }), cells = hidden(human);
      human.dispose();
      return cells.filter(Boolean).length / cells.length;
    });
    assert.ok(Math.abs(near - far) < .1, `${hair} at ${age}: ${near.toFixed(2)} of the scalp covered at live, ${far.toFixed(2)} at crowd`);
  }
});

// Colour of the head hair of the near or only version, by direction from the middle of the
// head: how white it is, and how far it has taken on the tone of the skin.
function hairAt(base, recipe, test) {
  const human = assembleHuman(base, recipe), found = [], centre = human.socket('head').getWorldPosition(new Vector3());
  human.root.updateMatrixWorld(true);
  for (const mesh of human.lod[0]) if (/_hair_/.test(mesh.name)) {
    const { position, aged, color } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) found.push(test(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld), { aged, color, i, centre, uv: !!mesh.geometry.attributes.uv }));
  }
  human.dispose();
  return found.filter(Boolean);
}

// Dark hair used to stand on a white patch, and the patches stopped at the hairline.
if (folder) test('vitiligo reaches the scalp, and the hairs there are white at every level', async () => {
  const base = await loadHuman(join(folder, 'female_base.glb')), middles = [];
  for (const level of ['crowd', 'live']) {
    // Far away the vertex colours hold it, as a factor on the dark tint.
    const found = hairAt(base, { level, hair: { id: 'buzz', color: '#17120f' }, skinHex: '#6f4630', skin: { vitiligo: .8, seed: 9 } }, (p, { aged, color, i, uv }) => uv === (level === 'live') && [p, aged ? aged.getX(i) : color.getY(i) / 10]);
    const pale = found.filter(([, w]) => w > .5);
    assert.ok(pale.length > .01 * found.length && pale.length < .4 * found.length, `${level}: ${pale.length} of ${found.length}`);
    middles.push(pale.reduce((sum, [p]) => sum.add(p), new Vector3()).divideScalar(pale.length));
  }
  assert.ok(middles[0].distanceTo(middles[1]) < .015, 'the white hairs lie ' + (1000 * middles[0].distanceTo(middles[1])).toFixed() + ' mm apart');
});

// Hair tied back covers the round patches further in. A margin without roots stays bare.
if (folder) test('a crowd sees the margin that a tight braid has pulled out, and no patch under it', async () => {
  const base = await loadHuman(join(folder, 'female_base.glb'));
  // How much lighter dark hair is over the temples and on the crown than on somebody who has lost none.
  const light = hairLoss => {
    const found = hairAt(base, { level: 'crowd', hair: { id: 'braid', color: '#17120f' }, skinHex: '#b98a6a', hairLoss }, (p, { color, i, centre }) => {
      const d = p.clone().sub(centre).normalize(), side = Math.abs(Math.atan2(d.x, d.z));
      return [d.y > .75 && d.z < -.1 ? 'crown' : side > .5 && side < 1.2 && d.y > .35 && d.y < .8 ? 'temple' : null, color.getY(i)];
    });
    return ['temple', 'crown'].map(name => Math.max(...found.filter(([at]) => at === name).map(([, x]) => x)));
  };
  const [plain, pulled, round] = [null, { id: 'traction_alopecia', strength: .8 }, { id: 'alopecia_areata', strength: 1, seed: 5 }].map(light);
  assert.ok(pulled[0] > 4 * plain[0] && pulled[1] < 1.1 * plain[1], `temple ${plain[0]} to ${pulled[0]}, crown ${plain[1]} to ${pulled[1]}`);
  assert.ok(round[1] < .3 * pulled[0], `patches under tied hair show on the crown: ${plain[1]} to ${round[1]}`);
});

// Holes used to open in an afro over each patch, down to a flat dark layer. Short curls do show the skin.
if (folder) test('deep coils close over a round patch, and short curls leave it open', async () => {
  const base = await loadHuman(join(folder, 'male_base.glb'));
  // Area of the solid layer under the cards, near and on the simpler version.
  const covered = (id, hairLoss) => {
    const human = assembleHuman(base, { level: 'live', hair: { id }, hairLoss }), triangle = new Triangle();
    const areas = human.lod.map(meshes => meshes.filter(mesh => /_hair_/.test(mesh.name) && !mesh.geometry.attributes.uv).reduce((sum, { geometry: { index, attributes: { position } } }) => {
      for (let i = 0; i < index.count; i += 3) {
        [triangle.a, triangle.b, triangle.c].forEach((corner, k) => corner.fromBufferAttribute(position, index.getX(i + k)));
        sum += triangle.getArea();
      }
      return sum;
    }, 0));
    human.dispose();
    return areas;
  };
  const kept = id => {
    const whole = covered(id, null), left = covered(id, { id: 'alopecia_areata', strength: 1, seed: 5 });
    return left.map((area, k) => area / whole[k]);
  };
  const deep = kept('afro'), short = kept('short_curls');
  assert.ok(deep.every(share => share > .97), 'an afro keeps ' + deep.map(share => share.toFixed(2)) + ' of the layer under it');
  assert.ok(short.every(share => share < .93), 'short curls keep ' + short.map(share => share.toFixed(2)));
});
