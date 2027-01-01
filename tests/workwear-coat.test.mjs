import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createIdleLife, createLean, planStanding } from 'parametric-human/solvers';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';

const folder = process.env.HUMAN_BASES;
const bases = folder ? (await readdir(folder)).filter(file => file.endsWith('_base.glb')) : [], bodies = new Map();
registerWorkwear(library);
const worn = async (file, t) => {
  if (!bodies.has(file)) bodies.set(file, loadHuman(join(folder, file)));
  const human = assembleHuman(await bodies.get(file), { level: 'live', wardrobe: ['oxford_shirt', 'chinos', { id: 'lab_coat', closed: false }] });
  t.after(() => human.dispose());
  return human;
};

// The collar was cut to both sides of the middle of the chest, also when a trunk
// that leans over one hip has its neck beside it, and a shoulder that rolls
// forward took the front edge along. The coat then slid off the shoulder and
// left the shirt beside it bare.
for (const file of bases) test(file + ' an open coat stays on both shoulders with the weight on one leg and the arms crossed or the hands clasped', async t => {
  const human = await worn(file, t);
  const at = name => human.bones[name].getWorldPosition(new Vector3()), bare = [];
  for (let seed = 0; seed < 7; seed++) {
    const standing = planStanding(human, { seed, uses: ['crossed', 'clasp'] }), ways = standing.ways.filter(way => way?.use);
    assert.deepEqual(ways.map(way => way.use).sort(), ['clasp', 'crossed']);
    for (const way of ways) {
      human.setPose(createIdleLife({ seed, standing: { ...standing, first: 1, ways: [way, way] }, restlessness: 0 }).sample(0, { pose: { surfaceY: 0 } }).pose);
      human.root.updateMatrixWorld(true);
      // The coat as seen from in front of the chest.
      const neck = at('neck_01'), left = at('upperarm_l').sub(at('upperarm_r')).normalize(), front = left.clone().cross(neck.clone().sub(at('spine_01'))).normalize(), up = front.clone().cross(left);
      const mesh = human.lod[0].find(m => m.material.name === 'Accessory_lab_coat_cloth'), { index, attributes: { position } } = mesh.geometry;
      const flat = Array.from({ length: position.count }, (_, i) => { const p = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).sub(neck); return [p.dot(left), p.dot(up), p.dot(front)]; });
      const places = ['l', 'r'].flatMap(side => [.74, .8, .86].flatMap(share => [.06, .08, .1].map(down => ({ name: `${way.use} ${seed}${side} ${share}/${down}`, x: share * at('upperarm_' + side).sub(neck).dot(left), y: -down }))));
      for (let k = 0; k < index.count; k += 3) {
        const corners = [0, 1, 2].map(i => flat[index.getX(k + i)]);
        if (corners.every(c => c[2] < .06)) continue;
        for (const place of places) {
          const turns = corners.map((a, i) => { const b = corners[(i + 1) % 3]; return (b[0] - a[0]) * (place.y - a[1]) - (b[1] - a[1]) * (place.x - a[0]); });
          if (turns.every(turn => turn >= 0) || turns.every(turn => turn <= 0)) place.covered = true;
        }
      }
      bare.push(...places.filter(place => !place.covered).map(place => place.name));
    }
  }
  assert.deepEqual(bare, []);
});

const raised = { surfaceY: 0, joints: { shoulder_l: { raise: 175 }, shoulder_r: { raise: 175 } } };
const stood = (human, seed, use) => {
  const standing = planStanding(human, { seed, uses: [use] }), way = standing.ways[1];
  return createIdleLife({ seed, standing: { ...standing, first: 1, ways: [way, way] }, restlessness: 0 }).sample(0, { pose: { surfaceY: 0 } }).pose;
};
// The cloth of the coat in the present pose, with the parts its faces hang
// together in: { points, faces, uv, part, joints }.
function cloth(human) {
  human.root.updateMatrixWorld(true);
  const mesh = human.lod[0].find(m => m.material.name === 'Accessory_lab_coat_cloth'), { index, attributes: { position, uv, skinIndex, skinWeight } } = mesh.geometry;
  const all = Array.from({ length: position.count }, (_, i) => i), from = all.slice(), root = i => { while (from[i] !== i) i = from[i] = from[from[i]]; return i; };
  const faces = Array.from({ length: index.count / 3 }, (_, k) => [0, 1, 2].map(i => index.getX(3 * k + i)));
  for (const [a, b, c] of faces) for (const [i, j] of [[a, b], [b, c]]) { const x = root(i), y = root(j); from[Math.max(x, y)] = Math.min(x, y); }
  return {
    faces, part: all.map(root), uv: all.map(i => [uv.getX(i), uv.getY(i)]),
    points: all.map(i => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld)),
    joints: all.map(i => [0, 1, 2, 3].filter(k => skinWeight.getComponent(i, k) > 0).map(k => skinIndex.getComponent(i, k) + ':' + skinWeight.getComponent(i, k)).sort().join()),
  };
}

// How far each of the places comes out of the cloth over it, for somebody who
// looks at them from there. Endless where there is none.
function bared(places, points, faces, from, up) {
  const across = up.clone().cross(from), look = p => [p.dot(across), p.dot(up), p.dot(from)], coat = points.map(look), seen = places.map(look), over = seen.map(() => -Infinity);
  for (const face of faces) {
    const c = face.map(i => coat[i]), [low, high] = [0, 1].map(k => c.map(p => p[k])).reduce(([a, b], list) => [[...a, Math.min(...list)], [...b, Math.max(...list)]], [[], []]);
    seen.forEach((p, n) => {
      if (p[0] < low[0] || p[0] > high[0] || p[1] < low[1] || p[1] > high[1]) return;
      const turns = c.map((a, i) => { const b = c[(i + 1) % 3]; return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]); }), all = turns[0] + turns[1] + turns[2];
      if (all && !turns.some(x => x * all < 0)) over[n] = Math.max(over[n], (turns[1] * c[0][2] + turns[2] * c[1][2] + turns[0] * c[2][2]) / all);
    });
  }
  return seen.map((p, n) => p[2] - over[n]);
}

// The sleeve and the body each cut their own corners of the armhole, and the
// shirt showed through the gap. Now they share its points, also in the joints
// that carry them until the coat is fitted again.
for (const file of bases) test(file + ' the sleeves of a coat share the points of the armhole with its body', async t => {
  const human = await worn(file, t);
  for (const [name, pose] of [['rest', { surfaceY: 0 }], ['raised', raised], ['clasp', stood(human, 3, 'clasp')]]) {
    human.setPose(pose);
    const { points, faces, part, joints } = cloth(human), at = name => human.bones[name].getWorldPosition(new Vector3());
    for (const side of ['l', 'r']) {
      // The part that lies round both the elbow and the armhole.
      const near = (p, joint, far) => p.distanceTo(joint) < far, size = new Map(), elbow = at('lowerarm_' + side);
      points.forEach((p, i) => { if (near(p, elbow, .09)) size.set(part[i], (size.get(part[i]) ?? 0) + 1); });
      const sleeve = [...size].sort((a, b) => b[1] - a[1])[0][0];
      // Its first ring runs until it comes back to where it began.
      let end = sleeve + 1;
      while (points[end].distanceTo(points[sleeve]) > 1e-6) end++;
      assert.ok(end - sleeve > 20 && end - sleeve < 80, `${name} ${side}: ${end - sleeve} points round the armhole`);
      const body = points.map((_, i) => i).filter(i => part[i] !== sleeve && near(points[i], at('upperarm_' + side), .3)), edges = new Set(faces.flatMap(f => f.flatMap((a, k) => [`${a},${f[(k + 1) % 3]}`, `${f[(k + 1) % 3]},${a}`])));
      const shared = Array.from({ length: end - sleeve + 1 }, (_, i) => body.filter(j => points[j].distanceTo(points[sleeve + i]) < 1e-4 && joints[j] === joints[sleeve + i]));
      const open = shared.slice(1).filter((list, i) => !list.some(a => shared[i].some(b => edges.has(`${a},${b}`)))).length;
      assert.equal(open, 0, `${name} ${side}: ${open} of ${end - sleeve} stretches of the armhole are open`);
    }
  }
});

// With the arms up the armhole runs down behind the shoulder. The rows of the
// back crossed there, and a patch behind each shoulder lay inside out.
for (const file of bases) test(file + ' the back of a coat lies right side out behind raised arms', async t => {
  const human = await worn(file, t);
  human.setPose(raised);
  const { points, faces } = cloth(human), mesh = human.lod[0].find(m => m.material.name === 'Accessory_lab_coat_cloth'), { position, normal } = mesh.geometry.attributes;
  // Which way the cloth is meant to look at each point, in this pose.
  const outs = points.map((p, i) => mesh.applyBoneTransform(i, new Vector3().fromBufferAttribute(position, i).addScaledVector(new Vector3().fromBufferAttribute(normal, i), .001)).applyMatrix4(mesh.matrixWorld).sub(p));
  const at = name => human.bones[name].getWorldPosition(new Vector3()), neck = at('neck_01'), left = at('upperarm_l').sub(at('upperarm_r')).normalize(), up = neck.clone().sub(at('spine_01')).normalize(), front = left.clone().cross(up);
  const over = faces.filter(face => {
    const [a, b, c] = face.map(i => points[i]), across = b.clone().sub(a).cross(c.clone().sub(a)), out = face.reduce((sum, i) => sum.add(outs[i]), new Vector3());
    const middle = face.reduce((sum, i) => sum.add(points[i]), new Vector3()).divideScalar(3).sub(neck), high = middle.dot(up);
    return across.dot(out) < 0 && across.length() > 2e-6 && middle.dot(front) < 0 && high < -.05 && high > -.25 && Math.abs(middle.dot(left)) < .16;
  });
  assert.ok(over.length < 20, over.length + ' faces behind the shoulders lie inside out');
});

// The turned-down part was laid in one long step along the columns of the cloth,
// which run together at the neck. Its edge ran back on itself at the nape.
for (const file of bases) test(file + ' the edge of the collar runs on round the nape', async t => {
  const human = await worn(file, t);
  for (const seed of [2, 5]) {
    human.setPose(stood(human, seed, 'crossed'));
    const { points, part, uv } = cloth(human), at = name => human.bones[name].getWorldPosition(new Vector3()), neck = at('neck_01'), left = at('upperarm_l').sub(at('upperarm_r')).normalize(), front = left.clone().cross(neck.clone().sub(at('spine_01'))).normalize();
    // The collar lies close round the neck, on both sides. Its outer face comes first.
    const lists = Map.groupBy(points.keys(), i => part[i]), collar = [...lists.values()].filter(list => [1, -1].every(way => list.some(i => way * points[i].clone().sub(neck).dot(left) > .05)) && list.every(i => points[i].distanceTo(neck) < .25) && list.some(i => points[i].clone().sub(neck).dot(front) < -.05));
    assert.ok(collar.length);
    const low = Math.min(...collar[0].map(i => uv[i][1])), row = [...Map.groupBy(collar[0].filter(i => uv[i][1] < low + 1e-6), i => uv[i][0]).values()].map(([i]) => i).sort((a, b) => uv[a][0] - uv[b][0]).map(i => points[i]);
    const steps = row.slice(1).map((p, i) => p.clone().sub(row[i])).slice(row.length * .32, row.length * .68), turns = steps.slice(1).map((step, i) => step.angleTo(steps[i]) * 180 / Math.PI);
    assert.ok(Math.max(...turns) < 40, `seed ${seed}: the edge turns by ${Math.max(...turns).toFixed()} degrees at one point`);
  }
});

// In front of an arm that lies against the chest the sleeve sank into the crease
// between them, deeper than the shirt, which showed at the bottom.
for (const file of bases) test(file + ' the shirt stays covered in front of the armhole with the hands clasped', async t => {
  const human = await worn(file, t), bare = [];
  for (const seed of [3, 5]) {
    human.setPose(stood(human, seed, 'clasp'));
    const { points, faces } = cloth(human), at = name => human.bones[name].getWorldPosition(new Vector3()), neck = at('neck_01'), left = at('upperarm_l').sub(at('upperarm_r')).normalize(), up = neck.clone().sub(at('spine_01')).normalize(), front = left.clone().cross(up);
    const shirt = human.lod[0].find(m => m.material.name === 'Garment_top'), under = Array.from({ length: shirt.geometry.attributes.position.count }, (_, i) => shirt.getVertexPosition(i, new Vector3()).applyMatrix4(shirt.matrixWorld));
    for (const [side, way] of [['l', 1], ['r', -1]]) {
      const tip = at('upperarm_' + side), near = under.filter(p => { const d = p.clone().sub(tip); return d.length() < .13 && d.dot(front) > .02 && d.dot(up) < -.03; });
      // Seen from in front and to the side, the coat covers every one of them.
      for (const turn of [30, 50, 70]) {
        const left = bared(near, points, faces, front.clone().applyAxisAngle(up, way * turn * Math.PI / 180), up).filter(d => d >= 0).length;
        if (left) bare.push(`${seed}${side} from ${turn}: ${left} of ${near.length}`);
      }
    }
  }
  assert.deepEqual(bare, []);
});

// Crossed at a counter, the ankles made a long coat follow the calf behind far
// below its hem, which drew a corner of the front out into a point. The chest turns
// on the hips there, and the armhole of the arm ahead tore open over the shirt.
for (const file of bases) test(file + ' a long coat keeps its hem and its shoulder on somebody who leans on a counter with crossed ankles', async t => {
  if (!bodies.has(file)) bodies.set(file, loadHuman(join(folder, file)));
  const human = assembleHuman(await bodies.get(file), { level: 'live', wardrobe: ['oxford_shirt', 'chinos', { id: 'lab_coat', length: 1.25 }] });
  t.after(() => human.dispose());
  createLean(human, { kind: 'counter', stance: 'crossed', height: .95 }).sample(1.4);
  const { points, faces } = cloth(human), at = name => human.bones[name].getWorldPosition(new Vector3());
  const across = at('thigh_l').sub(at('thigh_r')).setY(0).normalize(), hips = at('pelvis'), wide = (low, top) => [1, -1].map(way => Math.max(...points.filter(p => p.y > low && p.y < top).map(p => way * p.clone().sub(hips).dot(across))));
  const hem = Math.min(...points.map(p => p.y)), corner = wide(hem - 1, hem + .06), above = wide(hem + .2, hem + .3), out = corner.map((x, i) => 1000 * (x - above[i]));
  assert.ok(Math.max(...out) < 15, `a corner of the hem stands ${Math.max(...out).toFixed()} mm out beside the coat above it`);
  const shirt = human.lod[0].find(m => m.material.name === 'Garment_top'), under = Array.from({ length: shirt.geometry.attributes.position.count }, (_, i) => shirt.getVertexPosition(i, new Vector3()).applyMatrix4(shirt.matrixWorld));
  const { index, drawRange } = shirt.geometry, drawn = new Set(index.array.slice(drawRange.start, drawRange.start + drawRange.count));
  const left = at('upperarm_l').sub(at('upperarm_r')).normalize(), up = at('neck_01').sub(at('spine_01')).normalize(), back = up.clone().cross(left).normalize();
  for (const side of ['l', 'r']) for (const turn of [30, 60]) {
    const near = under.filter((p, i) => { const d = p.clone().sub(at('upperarm_' + side)); return drawn.has(i) && d.length() < .16 && d.dot(back) > .02; });
    // Seen from behind and above. A place far in front of the cloth has only the other side of the coat beyond it.
    const [to, high] = [back, up].map(way => way.clone().applyAxisAngle(left, turn * Math.PI / 180)), out = bared(near, points, faces, to, high).filter(d => d > .001 && d < .04);
    assert.equal(out.length, 0, `${side} from ${turn}: ${out.length} of ${near.length} places of the shirt come out behind the shoulder`);
  }
});
