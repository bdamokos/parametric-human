import assert from 'node:assert/strict';
import test from 'node:test';
import { assembleHuman, hairStrands } from 'parametric-human';
import { syntheticHuman } from './support/synthetic.mjs';

const base = syntheticHuman(), natural = '#3a241b', blue = '#2040d0';
const wear = (id, dye, more = {}, level = 'live') => assembleHuman(base, { level, hair: { id, color: natural, ...dye && { dye }, ...more } });
const hairOf = (human, lod) => human.lod[lod].filter(mesh => mesh.userData.groom);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// How blue a colour is against how red: below 1 for brown hair, far above it for the dye.
const blueness = ([r, , b]) => b / (r + 1e-4);
// Mean colour of the hair of one level by area, so that both levels can be compared.
function mean(human, lod) {
  const sum = [0, 0, 0];
  let all = 0;
  for (const { geometry: { index, attributes: { position, color } }, material } of hairOf(human, lod)) for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map(k => index.getX(i + k)), [p, q, r] = [a, b, c].map(k => [position.getX(k), position.getY(k), position.getZ(k)]);
    const u = q.map((x, k) => x - p[k]), w = r.map((x, k) => x - p[k]), area = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]);
    const tone = material.color.toArray();
    for (const k of [a, b, c]) sum.forEach((_, j) => sum[j] += area * color.getComponent(k, j) * tone[j] / 3);
    all += area;
  }
  return sum.map(x => x / all);
}

test('hair without a dye is the same whether the option is left out or empty', () => {
  for (const id of ['long_waves', 'ponytail', 'afro']) {
    const plain = wear(id), empty = wear(id, []);
    for (const lod of [0, 1]) hairOf(plain, lod).forEach((mesh, i) => {
      for (const name of ['position', 'color']) assert.ok(same(hairOf(empty, lod)[i].geometry.attributes[name].array, mesh.geometry.attributes[name].array), id + ' ' + name);
    });
    plain.dispose();
    empty.dispose();
  }
});

// The colour would stay in place while the hair under it moves, or run round the head in a ring.
test('a dipped tip lies at the tip of each strand and stays there as the head turns', () => {
  const human = wear('long_waves', { kind: 'ombre', color: blue, start: .55, soft: 0 }), ends = strands => {
    let roots = 0, tips = 0, many = 0;
    for (let s = 0, at = 0; s < strands.counts.length; at += strands.counts[s++]) {
      const n = strands.counts[s], long = [0, 1, 2].reduce((sum, k) => sum + (strands.points[3 * (at + n - 1) + k] - strands.points[3 * at + k]) ** 2, 0) ** .5;
      if (long < .25) continue;
      many++;
      roots += blueness(strands.colors.slice(3 * at, 3 * at + 3)) < 1;
      tips += blueness(strands.colors.slice(3 * (at + n - 1), 3 * (at + n))) > 3;
    }
    return [many, roots / many, tips / many];
  };
  for (const joints of [{}, { head: { yaw: 45, pitch: 10 } }]) {
    human.setPose({ joints });
    const [many, roots, tips] = ends(hairStrands(human));
    assert.ok(many > 1000 && roots > .97 && tips > .97, [many, roots, tips].join());
  }
  human.dispose();
});

test('each look has the same colour on both levels of detail and on solid hair', () => {
  const looks = [{ kind: 'full' }, { kind: 'full', roots: 40 }, { kind: 'highlights', share: .5 }, { kind: 'balayage' }, { kind: 'ombre' }, { kind: 'stripes', width: 60 }, { kind: 'split' }, { kind: 'under' }];
  // Two looks for each style, so that every look and every style has its turn.
  for (const [i, look] of looks.entries()) for (const id of i % 2 ? ['ponytail', 'locs'] : ['long_waves', 'short_curls']) {
    const human = wear(id, { color: blue, ...look }), solid = wear(id, { color: blue, ...look }, {}, 'preview'), of = [mean(human, 0), mean(human, 1), mean(solid, 0)].map(([r, g, b]) => b);
    assert.ok(Math.max(...of) - Math.min(...of) < .12, id + ' ' + JSON.stringify(look) + ' ' + of.map(x => x.toFixed(3)));
    human.dispose();
    solid.dispose();
  }
});

test('stripes and halves keep to their side of the head', () => {
  for (const [id, dye] of [['pigtails', { kind: 'split', side: 'left' }], ['long_waves', { kind: 'split', side: 'left' }], ['short', { kind: 'stripes', at: 60, width: 30 }]]) {
    const human = wear(id, { color: blue, ...dye });
    const seen = { left: [0, 0], right: [0, 0] };
    for (const mesh of hairOf(human, 0)) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      const x = mesh.geometry.attributes.position.getX(i), side = x > .03 ? 'left' : x < -.03 ? 'right' : null;
      if (!side) continue;
      seen[side][0]++;
      seen[side][1] += blueness([0, 1, 2].map(k => mesh.geometry.attributes.color.getComponent(i, k) * mesh.material.color.toArray()[k])) > 2;
    }
    const [left, right] = [seen.left, seen.right].map(([all, dyed]) => dyed / all);
    assert.ok(right < .02 && left > (dye.kind === 'split' ? .95 : .02), id + ' ' + left.toFixed(3) + ' ' + right.toFixed(3));
    human.dispose();
  }
});

// Without this a stripe on short hair breaks up into blots over half of the head.
test('a stripe on short hair is one band from front to back', () => {
  for (const id of ['afro', 'textured_crop']) {
    const human = wear(id, { kind: 'stripes', color: blue, at: 45, width: 24 }), found = [];
    for (const { geometry: { attributes: { position, color } }, material } of hairOf(human, 0)) for (let i = 0; i < position.count; i++) {
      if (blueness([0, 1, 2].map(k => color.getComponent(i, k) * material.color.toArray()[k])) > 2) found.push(position.getX(i));
    }
    const middle = found.sort((a, b) => a - b)[found.length >> 1], near = found.filter(x => Math.abs(x - middle) < .024).length / found.length;
    assert.ok(found.length > 100 && near > .9, id + ' ' + found.length + ' ' + near.toFixed(3));
    human.dispose();
  }
});

// Undyed specks would lie scattered over dyed hair, and dyed ones over the roots.
test('grown-out roots end at one distance from the parting', () => {
  for (const id of ['bob', 'long_waves']) {
    const human = wear(id, { kind: 'full', color: blue, roots: 15 }), seen = { near: [0, 0], far: [0, 0] };
    for (const { geometry: { attributes: { position, color } }, material } of hairOf(human, 0)) {
      // The hair on the head counts from the neck, the lengths from the floor.
      if (position.getY(0) > 1) continue;
      for (let i = 0; i < position.count; i++) {
        const off = Math.abs(position.getX(i)), part = position.getY(i) < .17 || position.getZ(i) < .02 ? null : off < .006 ? seen.near : off > .035 ? seen.far : null;
        if (!part) continue;
        part[0]++;
        part[1] += blueness([0, 1, 2].map(k => color.getComponent(i, k) * material.color.toArray()[k])) > 2;
      }
    }
    const [near, far] = [seen.near, seen.far].map(([all, dyed]) => dyed / all);
    assert.ok(near < .15 && far > .95, id + ' ' + near.toFixed(3) + ' ' + far.toFixed(3) + ' of ' + seen.near[0] + ' ' + seen.far[0]);
    human.dispose();
  }
});

// The colour would lie on top of the head, over the hair that should hide it.
test('an under layer stays below the top hair', () => {
  for (const id of ['half_up', 'ponytail', 'long_waves', 'long_curls']) {
    const human = wear(id, { kind: 'under', color: blue }), points = [];
    for (const { geometry: { attributes: { position, color } }, material } of hairOf(human, 0)) {
      // The lengths count from the floor, the hair on the head from the neck.
      if (position.getY(0) > 1) continue;
      for (let i = 0; i < position.count; i++) points.push({ y: position.getY(i), dyed: blueness([0, 1, 2].map(k => color.getComponent(i, k) * material.color.toArray()[k])) > 2 });
    }
    const top = points.filter(({ y }) => y > .16), dyed = top.filter(({ dyed }) => dyed).length / top.length, all = mean(human, 0)[2];
    assert.ok(top.length > 100 && dyed < .06 && all > .06, id + ' ' + dyed.toFixed(3) + ' ' + all.toFixed(3));
    human.dispose();
  }
});

test('a function colours strands by where they grow', () => {
  const seen = [], human = wear('long_waves', given => {
    if (seen.length < 500) seen.push(given);
    return given.distance > 100 ? blue : null;
  });
  assert.ok(seen.every(({ root, side, angle, strand, distance, length }) => Math.hypot(root.x, root.y, root.z) < 1.2 && ['left', 'right'].includes(side) && Math.abs(angle) <= 180 && strand >= 0 && strand < 1 && distance >= 0 && length > 0));
  assert.ok(mean(human, 0)[2] > .1);
  human.dispose();
});

test('a dye that cannot be read is refused by name', () => {
  const c = '#c0a070';
  for (const [dye, message] of [
    [{ kind: 'rainbow', color: c }, /Unknown kind rainbow/], [{ kind: 'full' }, /dye\.color/], [{ kind: 'full', color: 'red' }, /dye\.color as #rrggbb/],
    [{ kind: 'highlights', color: c, share: 2 }, /dye\.share from 0 to 1/], [{ kind: 'full', color: c, width: 5 }, /width/], [[{ kind: 'full', color: c }, { kind: 'stripes', color: c, at: [400] }], /dye\[1\]\.at/],
    [{ kind: 'full', color: c, roots: -5 }, /dye\.roots/], [{ kind: 'full', color: c, seed: .5 }, /dye\.seed/], ['#c0a070', /hair\.dye/], [() => 'red', /return #rrggbb/],
  ]) assert.throws(() => wear('bob', dye).dispose(), message, JSON.stringify(dye));
});
