import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial, Raycaster, Triangle, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { coverAt } from '../src/hair/scalp.mjs';
import { catalog } from '../src/hair/short.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { hairSuite } from './support/catalog.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const ids = catalog.map(entry => entry.id).filter(id => id !== 'shaved');
const folder = process.env.HUMAN_BASES;
const hair = meshes => meshes.filter(m => m.material.name.startsWith('Hair_'));
function vertices(mesh) {
  const points = [];
  for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    points.push(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
  }
  return points;
}

hairSuite(ids);

// A clipper cut that fell back to a loose envelope of the head would still
// clear the skin. Measure the stubble against the scalp itself.
for (const family of folder ? ['female', 'male'] : []) {
  test(family + ' buzz cut lies within millimetres of the scalp', async () => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { hair: 'buzz' });
    human.root.updateMatrixWorld(true);
    const skin = human.lod[0].find(m => m.material.name === contract.asset.materials.skin);
    const brow = human.bones.eye_l.getWorldPosition(new Vector3()).y + .02, points = vertices(skin), { array } = skin.geometry.index;
    const scalp = [];
    for (let k = 0; k < array.length; k += 3) {
      const corners = [points[array[k]], points[array[k + 1]], points[array[k + 2]]];
      if (corners.some(p => p.y > brow - .02)) scalp.push(new Triangle(...corners));
    }
    const stubble = hair(human.lod[0]).filter(m => m.material.map).flatMap(vertices).filter((p, i) => p.y > brow && i % 5 === 0);
    assert.ok(stubble.length > 2000, 'stubble covers the crown');
    const closest = new Vector3();
    let highest = 0;
    for (const p of stubble) highest = Math.max(highest, Math.min(...scalp.map(face => face.closestPointToPoint(p, closest).distanceTo(p))));
    assert.ok(highest < .007, 'stubble stands ' + highest.toFixed(4) + ' m off the scalp');
    human.dispose();
  });
}

// Clippers grade by height. In front of the ear the stubble has to end as high
// up as over the ear, or the longer hair stops there at an upright edge.
for (const family of folder ? ['female', 'male'] : []) {
  test(family + ' fade keeps its level from the ear to the temple', async () => {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    for (const age of [30, 52]) {
      const human = assembleHuman(base, { hair: 'fade', level: 'live', age });
      human.root.updateMatrixWorld(true);
      const layer = human.lod[0].find(m => m.material.name === 'Human_scalp'), skin = vertices(layer);
      const cards = hair(human.lod[0]).filter(m => m.material.map).flatMap(vertices);
      for (const side of [1, -1]) {
        const ear = human.socket(side > 0 ? 'ear_l' : 'ear_r').getWorldPosition(new Vector3());
        const beside = cards.filter(p => side * (p.x - ear.x) > -.03), over = beside.filter(p => Math.abs(p.z - ear.z) < .012).map(p => p.y).sort((a, b) => a - b);
        const level = over[Math.floor(.05 * over.length)] + .006;
        const temple = skin.filter((p, i) => side * (p.x - ear.x) > -.03 && p.z > ear.z + .012 && p.y > level && p.y < level + .03 && coverAt(layer, i) > .9);
        const bare = temple.filter(p => !beside.some(q => q.distanceTo(p) < .008)).length / temple.length;
        assert.ok(temple.length > 30 && bare < .1, age + ', side ' + side + ': ' + (100 * bare).toFixed(0) + ' % of ' + temple.length + ' points at the temple have no hair of the length over the ear');
      }
      human.dispose();
    }
  });
}

// A fade needs close roots along the whole arch and a visible increase in
// length above it. A few dark clumps can cover the same area in a side view.
for (const family of folder ? ['female', 'male'] : []) {
  test(family + ' fade graduates in length across both temples', async () => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { hair: 'fade', level: 'preview' });
    human.root.updateMatrixWorld(true);
    const skin = human.lod[0].find(m => m.material.name === contract.asset.materials.skin);
    const cards = hair(human.lod[0]).find(m => m.material.map);
    const points = vertices(cards), { uv } = cards.geometry.attributes, ribbons = [];
    for (let start = 0, end = 1; end <= uv.count; end++) {
      if (end < uv.count && uv.getY(end) >= uv.getY(end - 1)) continue;
      // Studio clipper cards have three vertices across each row.
      let length = 0;
      for (let i = start + 4; i < end; i += 3) length += points[i - 3].distanceTo(points[i]);
      ribbons.push({ root: points[start + 1], length });
      start = end;
    }
    const body = vertices(skin);
    for (const side of [-1, 1]) {
      const ear = human.socket(side > 0 ? 'ear_l' : 'ear_r').getWorldPosition(new Vector3());
      const rim = body.filter(p => side * (p.x - ear.x) > .002 && Math.abs(p.z - ear.z) < .025 &&
        p.y > ear.y && p.y < ear.y + .065).sort((a, b) => b.y - a.y)[0];
      assert.ok(rim, 'helix on side ' + side);
      for (const dz of [-.008, 0, .008]) {
        const temple = ribbons.filter(({ root }) => Math.abs(root.z - rim.z - dz) < .004 && Math.abs(root.x - ear.x) < .03);
        const band = (low, high) => temple.filter(({ root }) => root.y > rim.y + low && root.y < rim.y + high);
        // Closer to the ear, follicles in the skin carry the fade.
        const stubble = band(.029, .039), grown = band(.046, .056);
        const mean = cards => cards.reduce((sum, { length }) => sum + length, 0) / cards.length;
        assert.ok(stubble.length >= 6 && grown.length >= 12, 'continuous cover over ear ' + side + ' at ' + dz);
        assert.ok(mean(stubble) < .009 && mean(grown) > 1.25 * mean(stubble), 'graduated length over ear ' + side + ' at ' + dz);
      }
    }
    human.dispose();
  });
}

// The cut round the ears once set the height of the hairline behind them too, and
// the hair ended level with the middle of the ear, over a wide band of bare skin.
for (const family of folder ? ['female', 'male'] : []) {
  test(family + ' short cuts taper into the nape', async () => {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    for (const id of ['short', 'textured_crop', 'side_part', 'buzz']) {
      const human = assembleHuman(base, { hair: id, level: 'live' });
      human.root.updateMatrixWorld(true);
      const layer = human.lod[0].find(m => m.material.name === 'Human_scalp'), lobe = human.socket('ear_l').getWorldPosition(new Vector3());
      const nape = vertices(layer).map(({ x, y, z }, i) => ({ x, z, down: 1000 * (lobe.y - y), cover: coverAt(layer, i) })).filter(({ x, z }) => Math.abs(x) < .035 && z < lobe.z);
      const share = (from, to) => {
        const band = nape.filter(({ down }) => down >= from && down < to);
        return band.reduce((sum, { cover }) => sum + cover, 0) / band.length;
      };
      const [above, beside, below] = [share(-20, -10), share(-10, 0), share(0, 10)];
      assert.ok(above > .4, id + ' covers ' + (100 * above).toFixed(0) + '% of the skin a centimetre above the lobes');
      assert.ok(above > 1.4 * beside && beside > 1.4 * below && below < .2, id + ' does not thin out: ' + [above, beside, below].map(n => n.toFixed(2)));
      human.dispose();
    }
  });
}

// The sides of `short` once were as thin as clipped ones. Skin showed through over the
// hairline of the nape and in a wide band behind the ears, and the cut read as a fade.
for (const family of folder ? ['female', 'male'] : []) {
  test(family + ' ordinary short hair hides the skin at the nape and close behind the ears', async () => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { hair: 'short', level: 'live' });
    human.root.updateMatrixWorld(true);
    const lobe = human.socket('ear_l').getWorldPosition(new Vector3()), ray = new Raycaster();
    const [skin, cards] = [m => m.material.name === contract.asset.materials.skin, m => m.material.name.startsWith('Hair_')].map(only => human.lod[0].filter(only).map(m => {
      const points = vertices(m), { array } = m.geometry.index, faces = [];
      for (let k = 0; k < array.length; k += 3) {
        const face = [array[k], array[k + 1], array[k + 2]];
        if (face.every(i => points[i].z < lobe.z + .01 && Math.abs(points[i].y - lobe.y) < .06)) faces.push(...face);
      }
      return new Mesh(new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(points.flatMap(p => p.toArray())), 3)).setIndex(faces), new MeshBasicMaterial({ side: 2 }));
    }));
    // The share of the points on the skin that lie under hair, seen along `way`.
    const hidden = (points, way) => {
      const hits = points.map(p => {
        ray.set(p, way);
        const [below, above] = [skin, cards].map(meshes => ray.intersectObjects(meshes)[0]?.distance ?? Infinity);
        return +(above < below);
      });
      return hits.reduce((sum, hit) => sum + hit, 0) / hits.length;
    };
    const grid = (across, up, at) => across.flatMap(a => up.map(b => at(a / 1000, b / 1000)));
    const steps = (from, to, by) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, i) => from + by * i);
    const nape = hidden(grid(steps(-32, 32, 2), steps(4, 20, 2), (x, y) => new Vector3(x, lobe.y + y, lobe.z - .2)), new Vector3(0, 0, 1));
    assert.ok(nape > .97, 'hair covers ' + (100 * nape).toFixed(0) + '% of the nape over the lobes');
    for (const side of [-1, 1]) {
      const near = hidden(grid(steps(29, 35, 1), steps(12, 28, 2), (back, y) => new Vector3(.2 * side, lobe.y + y, lobe.z - back)), new Vector3(-side, 0, 0));
      assert.ok(near > .8, 'hair covers ' + (100 * near).toFixed(0) + '% of the skin behind ear ' + side);
    }
    human.dispose();
  });
}

test('only the pixie fringe hangs free, on a few guide chains', () => {
  const base = syntheticHuman();
  for (const id of ids) {
    const human = assembleHuman(base, { hair: id });
    const free = hair(human.lod[0]).filter(m => m.isSkinnedMesh);
    assert.equal(free.length > 0, id === 'pixie', id);
    for (const mesh of free) {
      const { guides } = mesh.userData.hair, { index } = mesh.geometry.userData.guide;
      assert.ok(guides.length > 0 && guides.length <= 12, id + ' guides');
      assert.ok(index.every(guide => guide < guides.length) && index.some(guide => guide >= 0), id + ' follows its guides');
    }
    human.dispose();
  }
});

// The hairline is fitted to the ears it finds. Lying on an ear would not
// cross it, so check the distance to the rim of each ear instead.
for (const family of folder ? ['female', 'male'] : []) {
  // The denser studio coat reaches between the standard samples. A missed
  // sector at the pole or a short fit at the nape lets the scalp through.
  test(family + ' studio clipper roots clear the whole fitted scalp', async () => {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    for (const id of ['short', ...ids]) {
      const human = assembleHuman(base, { hair: id, level: 'preview' });
      const skin = human.lod[0].filter(m => m.material.name === contract.asset.materials.skin);
      const hit = firstCrossing(skin, hair(human.lod[0]));
      if (hit) assert.fail(id + ' crosses the scalp at ' + hit.point.toArray());
      human.dispose();
    }
  });

  test(family + ' short cuts and tied hair go round the ears on every build', async () => {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    for (const identity of [{}, { build: 'soft', morphs: { face_soft: 1 } }, { build: 'muscular', morphs: { face_narrow: 1 } }]) for (const id of [...ids, 'low_ponytail', 'twin_braids', 'bun']) {
      const human = assembleHuman(base, { hair: id, ...identity });
      human.root.updateMatrixWorld(true);
      const skin = human.lod[0].find(m => m.material.name === contract.asset.materials.skin);
      const neck = human.bones.head.getWorldPosition(new Vector3());
      const head = vertices(skin).filter(p => p.y > neck.y);
      const widest = Math.max(...head.map(p => Math.abs(p.x - neck.x)));
      const rims = head.filter(p => Math.abs(p.x - neck.x) > widest - .004);
      assert.ok(rims.some(p => p.x > neck.x) && rims.some(p => p.x < neck.x), 'both ears stand out');
      let nearest = Infinity;
      for (const p of hair(human.lod[0]).flatMap(vertices)) for (const rim of rims) nearest = Math.min(nearest, p.distanceTo(rim));
      assert.ok(nearest > .002, id + ' comes within ' + nearest.toFixed(4) + ' m of an ear ' + JSON.stringify(identity));
      human.dispose();
    }
  });
}

// Without strands, a level that leaves out the layer would show a bald head.
test('a shaved head keeps a shadow of its hair at every level, darker with its length', () => {
  const tone = (style, level = 'live') => {
    const human = assembleHuman(syntheticHuman(), { hair: style, level });
    const tones = human.lod.map(meshes => {
      assert.equal(hair(meshes).length, 0);
      const layer = meshes.find(m => m.material.name === 'Human_scalp');
      return Math.max(...Array.from(new Set(layer.geometry.index.array), i => coverAt(layer, i)));
    });
    human.dispose();
    return tones;
  };
  for (const level of ['crowd', 'live', 'preview']) for (const share of tone('shaved', level)) assert.ok(share > .3 && share < .6, level + ' covers ' + share);
  const [fresh, days] = [0, 3].map(length => tone({ id: 'shaved', length })[0]);
  assert.ok(fresh > .1 && days > 2 * fresh, fresh + ' and ' + days);
  assert.throws(() => tone({ id: 'shaved', length: 9 }), /0 to 3 mm/);
});

test('sideburns end where the recipe asks, in front of the ears', () => {
  const lowest = sideburn => {
    const human = assembleHuman(syntheticHuman(), { hair: { id: 'short', sideburn } });
    human.root.updateMatrixWorld(true);
    const ear = human.socket('ear_l').getWorldPosition(new Vector3());
    const low = Math.min(...hair(human.lod[0]).flatMap(vertices).filter(p => p.x > 0 && p.z > ear.z + .012).map(p => p.y));
    human.dispose();
    return low;
  };
  const [short, medium, long] = ['short', 'medium', 'long'].map(lowest);
  assert.equal(lowest(undefined), medium);
  assert.ok(short > medium + .005 && medium > long + .005, [short, medium, long].map(y => y.toFixed(3)).join(' '));
  assert.throws(() => lowest('none'), /'short', 'medium' or 'long'/);
});

// A downward-facing strip at the front of a buzz cut loses the highlight
// that gives the crown its grey, even though its pigment is the same.
for (const family of folder ? ['female', 'male'] : []) test(family + ' clipped hair faces out at the forehead and pixie tips are strands', async () => {
  const base = await loadHuman(join(folder, family + '_base.glb'));
  const buzz = assembleHuman(base, { level: 'still', age: 55, hair: 'buzz' });
  for (const lod of buzz.lod) {
    const { geometry } = hair(lod).find(m => m.material.map), { position, normal } = geometry.attributes;
    const front = Array.from(new Set(geometry.index.array)).filter(i => Math.abs(position.getX(i)) < .03 && position.getZ(i) > .05);
    assert.ok(front.length > 50);
    const down = front.filter(i => normal.getY(i) < -.15);
    assert.ok(down.length < .02 * front.length, down.length + ' stubble vertices face the floor out of ' + front.length);
  }
  buzz.dispose();
  const pixie = assembleHuman(base, { level: 'still', hair: 'pixie', age: 60 });
  pixie.root.updateMatrixWorld(true);
  for (const lod of pixie.lod) {
    const locks = hair(lod).filter(m => m.isSkinnedMesh);
    const lowest = mesh => Math.min(...vertices(mesh).map(p => p.y));
    const tips = lowest(locks.find(m => m.material.map)), core = lowest(locks.find(m => !m.material.map));
    assert.ok(core > tips + .012, 'solid fringe reaches within ' + Math.round(1000 * (core - tips)) + ' mm of the tips');
  }
  pixie.dispose();
});
