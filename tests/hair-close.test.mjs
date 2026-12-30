// What the hair of a live figure shows from a step away: partings, temples,
// roots and the nape.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { MathUtils, Mesh, Raycaster, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { cardsOf } from '../src/hair/thin.mjs';
import { hairView } from './support/hair-view.mjs';

const folder = process.env.HUMAN_BASES, files = (folder ? await readdir(folder) : []).filter(file => file.endsWith('_base.glb'));
const still = mesh => Object.assign(new Mesh(mesh.geometry), { matrixWorld: mesh.matrixWorld });
const hairOf = human => human.lod[0].filter(m => m.userData.groom);
const mean = points => points.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(points.length);
// The middle and the points of each row of a card, in metres.
const rowsOf = (mesh, { start, across, rows }) => Array.from({ length: rows }, (_, k) => {
  const points = Array.from({ length: across }, (_, j) => new Vector3().fromBufferAttribute(mesh.geometry.attributes.position, start + k * across + j));
  return { points, middle: mean(points) };
});

for (const file of files) {
  const base = await loadHuman(join(folder, file));
  const wear = (hair, use) => {
    const human = assembleHuman(base, { hair, level: 'live' });
    human.root.updateMatrixWorld(true);
    use(human, file + ' ' + (hair.id ?? hair));
    human.dispose();
  };

  // Both the centreline and the edges matter. A smooth spiral with a
  // sudden twist in its cross section still shows a hard corner.
  test(file + ' hanging ringlets bend and roll gradually', () => {
    for (const id of ['curly_bob', 'long_curls']) wear(id, (human, name) => {
      const mesh = hairOf(human).find(m => m.isSkinnedMesh && m.geometry.attributes.uv);
      let total = 0, tight = 0, twists = 0, turn = 0;
      for (const card of cardsOf(mesh.geometry.attributes.uv.array)) {
        const rows = rowsOf(mesh, card);
        if (rows.length < 12) continue;
        const span = ({ points }) => points.at(-1).clone().sub(points[0]);
        for (let i = 1; i < rows.length - 1; i++) {
          const a = rows[i - 1], b = rows[i], c = rows[i + 1];
          const bend = b.middle.clone().sub(a.middle).angleTo(c.middle.clone().sub(b.middle));
          if (bend > 30 * MathUtils.DEG2RAD) tight++;
          if (span(a).angleTo(span(b)) > 35 * MathUtils.DEG2RAD) twists++;
          turn += bend;
          total++;
        }
      }
      assert.ok(turn > total * 7 * MathUtils.DEG2RAD, name + ' lost its curls');
      assert.ok(tight < .09 * total, name + ' has sharp corners in ' + tight + ' of ' + total + ' bends');
      assert.ok(twists < .06 * total, name + ' folds across itself at ' + twists + ' of ' + total + ' rows');
    });
  });

  // Chance places the other locks, so a stripe could miss them all.
  test(file + ' a stripe runs down a curl on each side of the face', () => {
    for (const id of ['curly_bob', 'long_curls']) wear({ id, color: '#3a241b', dye: { kind: 'stripes', color: '#2040d0' } }, (human, name) => {
      for (const [lod, meshes] of human.lod.entries()) {
        const { position, color } = meshes.find(m => m.isSkinnedMesh && m.userData.groom && m.geometry.attributes.uv).geometry.attributes;
        for (const side of [-1, 1]) {
          const heights = [];
          for (let i = 0; i < color.count; i++) if (side * position.getX(i) > 0 && color.getZ(i) > 2 * color.getX(i)) heights.push(position.getY(i));
          assert.ok(Math.max(...heights) - Math.min(...heights) > .1, name + ' has no stripe down its ' + (side < 0 ? 'right' : 'left') + ' side at level ' + lod);
        }
      }
    });
  });

  test(file + ' loose partings open down to the scalp', () => {
    for (const hair of ['side_part', 'short', 'long', 'bob']) wear(hair, (human, name) => {
      const crown = human.lod[0].find(m => m.userData.parting), solid = still(crown), ray = new Raycaster(), { centre } = crown.userData.groom;
      const head = human.bones.head, middle = centre.clone().applyMatrix4(human.skeleton.boneInverses[human.skeleton.bones.indexOf(head)]).applyMatrix4(head.matrixWorld);
      const line = crown.userData.parting.map(p => new Vector3(...p).applyMatrix4(crown.matrixWorld));
      let open = 0;
      const stations = line.slice(6, 16);
      for (const p of stations) if ([-3, -1.5, 0, 1.5, 3].some(aside => {
        const at = p.clone().setX(p.x + aside / 1000), out = at.clone().sub(middle).normalize();
        ray.set(at.addScaledVector(out, .08), out.negate());
        ray.far = .1;
        return !ray.intersectObject(solid).length;
      })) open++;
      assert.ok(open >= .9 * stations.length, name + ' shows its backing along ' + (stations.length - open) + ' of ' + stations.length + ' places of the parting');
      assert.ok(human.lod[0].some(m => m.material.userData.follicles), name + ' has no follicles there');
    });
  });

  // Two locks can touch at the part and still split over the forehead.
  // Sample the diagonal sweep from the front, through the strand texture.
  test(file + ' the swept fringe of the wavy bob covers the forehead between locks', () => wear('wavy_bob', (human, name) => {
    const crown = hairOf(human).find(m => m.userData.parting);
    const root = new Vector3(...crown.userData.parting[0]).applyMatrix4(crown.matrixWorld);
    const pixel = .001, view = hairView(human, 0, { pixel });
    let gaps = 0, seen = 0;
    for (let dx = 20; dx <= 55; dx++) for (let rise = 18; rise <= 30; rise++) {
      const x = Math.round(root.x / pixel - dx), y = Math.round(root.y / pixel + rise - .48 * dx);
      const hit = view.get(x * 4096 + y);
      if (!hit || hit.z < root.z - .05) gaps++;
      seen++;
    }
    assert.ok(gaps < .06 * seen, name + ' shows forehead at ' + gaps + ' of ' + seen + ' points in the fringe');
  }));

  // The scalp can show along the part itself. Patches of skin a few
  // millimetres to either side make a row of dark notches in pale hair.
  test(file + ' long layers have continuous roots on both sides of the part', () => wear('long_layers', (human, name) => {
    const crown = hairOf(human).find(m => m.userData.parting);
    const roots = hairOf(human).find(m => !m.isSkinnedMesh && m.geometry.attributes.uv);
    const { width, height, data } = roots.material.map.image;
    const head = human.bones.head, { centre } = crown.userData.groom;
    const middle = centre.clone().applyMatrix4(human.skeleton.boneInverses[human.skeleton.bones.indexOf(head)]).applyMatrix4(head.matrixWorld);
    const ray = new Raycaster();
    ray.far = .04;
    let bare = 0, samples = 0;
    for (const point of crown.userData.parting.slice(2, 20)) {
      const p = new Vector3(...point).applyMatrix4(crown.matrixWorld), out = p.clone().sub(middle).normalize();
      const side = new Vector3(1, 0, 0).addScaledVector(out, -out.x).normalize();
      for (const offset of [-.006, -.004, .004, .006]) {
        ray.set(p.clone().addScaledVector(side, offset).addScaledVector(out, .03), out.clone().negate());
        const held = ray.intersectObject(roots, false).some(({ uv }) => {
          const x = Math.min(width - 1, Math.floor(uv.x * width)), y = Math.min(height - 1, Math.floor(uv.y * height));
          return data[4 * (y * width + x) + 3] >= 100;
        });
        if (!held) bare++;
        samples++;
      }
    }
    assert.ok(bare < .1 * samples, name + ' exposes ' + bare + ' of ' + samples + ' points beside the part');
  }));

  test(file + ' wisps at the temples are thin and bend without corners', () => {
    for (const hair of ['bob', 'lob', 'long']) wear(hair, (human, name) => {
      const mesh = human.lod[0].find(m => m.userData.temples), { uv } = mesh.geometry.attributes;
      const wisps = cardsOf(uv.array).filter(({ start }) => mesh.userData.temples.some(([from, to]) => start >= from && start < to));
      assert.ok(wisps.length > 20, name + ' has ' + wisps.length);
      let sharp = 0, broad = 0, bends = 0;
      for (const card of wisps) {
        const rows = rowsOf(mesh, card);
        for (let k = 1; k < rows.length - 1; k++) {
          // Between short pieces an angle is part of a curl.
          const a = rows[k].middle.clone().sub(rows[k - 1].middle), b = rows[k + 1].middle.clone().sub(rows[k].middle);
          if (Math.min(a.length(), b.length()) < .004) continue;
          bends++;
          if (a.angleTo(b) > 25 * MathUtils.DEG2RAD) sharp++;
        }
        if (Math.max(...rows.map(({ points }) => points[0].distanceTo(points.at(-1)))) > .0021) broad++;
      }
      assert.ok(sharp <= .03 * bends, name + ' has corners in ' + sharp + ' of ' + bends + ' bends');
      assert.ok(broad <= .1 * wisps.length, name + ' has ' + broad + ' of ' + wisps.length + ' wisps as broad as cords');
    });
  });

  test(file + ' locs grow out of the scalp', () => wear('locs', (human, name) => {
    const mesh = hairOf(human).find(m => m.isSkinnedMesh && m.geometry.attributes.uv), skin = still(human.lod[0].find(m => m.material.name === contract.asset.materials.skin));
    const { centre } = mesh.userData.groom, ray = new Raycaster(), ropes = cardsOf(mesh.geometry.attributes.uv.array).filter(card => card.across > 3);
    assert.ok(ropes.length > 80, name + ' has ' + ropes.length);
    const heights = [], shares = [];
    for (const card of ropes) {
      assert.ok(card.across > 7, 'a loc has ' + (card.across - 1) + ' sides');
      const rows = rowsOf(mesh, card), girth = ({ points, middle }) => points.reduce((sum, p) => sum + p.distanceTo(middle), 0) / points.length;
      const root = rows[2].middle.clone().applyMatrix4(mesh.bindMatrix), out = root.clone().sub(centre).normalize();
      ray.set(centre.clone().addScaledVector(out, .3), out.clone().negate());
      skin.matrixWorld.identity();
      const hit = ray.intersectObject(skin)[0];
      if (!hit) continue;
      heights.push(root.distanceTo(centre) - hit.point.distanceTo(centre));
      shares.push(girth(rows[2]) / girth(rows[rows.length >> 1]));
    }
    heights.sort((a, b) => a - b); shares.sort((a, b) => a - b);
    const middle = list => list[list.length >> 1];
    assert.ok(middle(heights) < .0095 && heights.at(-8) < .014, name + ' start ' + (1000 * middle(heights)).toFixed(1) + ' mm over the scalp, some ' + (1000 * heights.at(-8)).toFixed(1));
    assert.ok(middle(shares) < .65 && shares.at(-8) < .75, name + ' are as thick at the root as further down: ' + middle(shares).toFixed(2));
  }));

  test(file + ' a pale nape thins out into fuzz, without scales', () => {
    for (const id of ['short', 'side_part']) wear({ id, color: '#a8a39c' }, (human, name) => {
      const view = [...hairView(human, Math.PI, { pixel: .001 }).values()].filter(({ x }) => Math.abs(x) < .035), low = Math.min(...view.map(p => p.y));
      const rows = Array.from({ length: 90 }, (_, k) => view.filter(p => Math.round((p.y - low) * 1000) === k)), cover = rows.map(row => row.length / 70);
      const half = cover.findIndex(share => share > .5), dense = cover.slice(half + 6, half + 30).reduce((sum, share) => sum + share, 0) / 24;
      // How much darker short hairs are at their roots than at their tips.
      const mesh = hairOf(human).find(m => m.geometry.attributes.uv), { uv, color, position } = mesh.geometry.attributes, shades = [];
      const p = new Vector3(), q = new Vector3(), lit = i => color.getY(i) * (.3 + .7 * MathUtils.smoothstep(uv.getY(i), 0, .14));
      for (const { start, across, rows } of cardsOf(uv.array)) {
        const end = start + across * (rows - 1);
        if (p.fromBufferAttribute(position, start).distanceTo(q.fromBufferAttribute(position, end)) < .008) shades.push(lit(start) / lit(end));
      }
      shades.sort((a, b) => a - b);
      assert.ok(half >= 12, name + ' ends in a line: it covers half of the skin ' + half + ' mm above its lowest hairs');
      assert.ok(dense > .85, name + ' leaves ' + (100 - 100 * dense).toFixed(0) + '% of the skin above that bare');
      assert.ok(shades.length > 500 && shades[shades.length >> 1] > .6, name + ' has scales: short hairs keep ' + shades[shades.length >> 1].toFixed(2) + ' of their light at the roots');
    });
  });
}
