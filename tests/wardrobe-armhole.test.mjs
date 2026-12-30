// The cloth of tops, dresses and jackets round a raised arm, on the built bases.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Line3, Triangle, Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';

const folder = process.env.HUMAN_BASES, skip = !folder && 'needs built bases';
const bases = folder ? (await readdir(folder)).filter(file => /^(fe)?male_base\.glb$/.test(file)) : [];
const sewn = library.wardrobe.ids().filter(id => library.wardrobe.get(id).slots.some(slot => slot !== 'feet' && slot !== 'bottom'));
const lengths = [.25, .4, .55, .74, 1].map(sleeve => ({ id: 'basic_top', sleeve })), garments = [...lengths, ...sewn.filter(id => id !== 'basic_top')];
const lowered = { abduct: 12 }, raised = [{ abduct: 90 }, { raise: 120 }, { raise: 160, abduct: -8 }];

// The cloth itself, without the pieces sewn on it.
function dress(base, garment, level = 0) {
  const figure = assembleHuman(base, { level: 'still', wardrobe: [garment] });
  // The one with the armholes: the fronts of a coat can have more stitches.
  const arms = figure.skeleton.bones.map(b => /^upperarm/.test(b.name));
  const reach = ({ geometry: { attributes: { skinIndex, skinWeight } } }) => skinIndex.array.reduce((n, b, k) => n + (arms[b] && skinWeight.array[k] > 0), 0);
  const [mesh] = figure.lod[level].filter(m => m.isSkinnedMesh && /^Garment/.test(m.material.name)).sort((a, b) => reach(b) - reach(a));
  const cut = mesh.geometry.attributes.position.array.slice(), joint = figure.bones.upperarm_l.getWorldPosition(new Vector3());
  return {
    trims: figure.lod[level].filter(m => m !== mesh && m.isSkinnedMesh && /^Garment/.test(m.material.name)),
    figure, mesh, joint, index: mesh.geometry.index.array, cut: i => new Vector3().fromArray(cut, 3 * i), count: cut.length / 3,
    pose(shoulder) {
      figure.setPose({ joints: { shoulder_l: shoulder, shoulder_r: shoulder } });
      figure.root.updateMatrixWorld(true);
      return i => mesh.localToWorld(mesh.getVertexPosition(i, new Vector3()));
    },
  };
}

// The seam runs along the fold of the armpit, which opens several times its
// width. A thread colour on the cloth beside the seam then spreads into spikes.
function colourSeam({ mesh, joint, index, cut, pose }) {
  const { color } = mesh.geometry.attributes, mixed = [];
  const dye = i => [color.getX(i), color.getY(i), color.getZ(i)].map(c => c.toFixed(2)).join();
  for (let k = 0; color && k < index.length; k += 3) {
    const corners = [...index.subarray(k, k + 3)], p = cut(corners[0]);
    if (p.x > .35 * joint.x && p.distanceTo(joint) < .17 && new Set(corners.map(dye)).size > 1) mixed.push(corners);
  }
  const blurred = at => mixed.reduce((sum, corners) => {
    const [a, b, c] = corners.map(at);
    return sum + b.sub(a).cross(c.sub(a)).length() / 2;
  }, 0);
  // The front of the armpit unfolds as the side goes up with the arm, by 1.56 on a
  // polo, whose thread stays a line. The spikes of a raglan seam came to 1.64.
  const rest = blurred(pose(lowered));
  for (const arm of [{ abduct: 90 }, { raise: 120 }]) {
    const now = blurred(pose(arm));
    assert.ok(now <= 1.6 * rest, `the seam colour covers ${(now / rest).toFixed(2)} times its area at ${JSON.stringify(arm)}`);
  }
}

// The same seam as lines of points: where the dye of the body meets the thread.
function seamLines({ mesh, joint, index, cut, count }) {
  const { color } = mesh.geometry.attributes, same = welded(cut, count), links = new Map();
  if (!color) return [];
  const dye = i => [color.getX(i), color.getY(i), color.getZ(i)].map(c => c.toFixed(2)).join();
  const chest = Map.groupBy(Array.from({ length: count }, (_, i) => i).filter(i => cut(i).x > 0 && cut(i).x < .6 * joint.x), dye);
  const [[body]] = [...chest].sort(([, a], [, b]) => b.length - a.length);
  for (let k = 0; k < index.length; k += 3) {
    const corners = [...index.subarray(k, k + 3)], p = cut(corners[0]);
    if (p.x < .35 * joint.x || p.distanceTo(joint) > .17) continue;
    const crossed = corners.map((a, j) => [a, corners[(j + 1) % 3]]).filter(([a, b]) => (dye(a) === body) !== (dye(b) === body));
    if (crossed.length !== 2) continue;
    const [a, b] = crossed.map(edge => edge.map(i => same[i]).sort((a, b) => a - b).join());
    links.set(a, [...links.get(a) ?? [], b]);
    links.set(b, [...links.get(b) ?? [], a]);
  }
  const left = new Set([...links.keys()].sort((a, b) => links.get(a).length - links.get(b).length)), lines = [];
  for (const start of left) {
    const line = [];
    for (let at = start; at; at = links.get(at).find(edge => left.has(edge))) {
      left.delete(at);
      line.push(at.split(',').map(Number));
    }
    if (line.length > 12) lines.push(line);
  }
  return lines;
}

// Where such a line may bend it does so in the cut already. A raglan seam in
// teeth of 16 mm strays 6 mm more.
function evenSeam(cloth) {
  const lines = seamLines(cloth), worst = arm => {
    const at = cloth.pose(arm);
    return lines.map(line => ragged(line.map(([a, b]) => at(a).lerp(at(b), .5)), { closed: false }));
  };
  const rest = worst(lowered);
  for (const arm of [...raised, { abduct: 150 }]) worst(arm).forEach((now, n) => {
    assert.ok(now < rest[n] + 2.5, `the seam strays ${now.toFixed(1)} mm at ${JSON.stringify(arm)}, ${rest[n].toFixed(1)} with the arm down`);
  });
}

// Vertices in the same place count as one.
function welded(cut, count) {
  const first = new Map();
  return Array.from({ length: count }, (_, i) => {
    const key = cut(i).toArray().map(v => Math.round(v * 1e6)).join();
    return first.get(key) ?? (first.set(key, i), i);
  });
}

// The open edge of the left sleeve as a closed line of vertices.
function hemLine({ index, cut, count, joint }) {
  const same = welded(cut, count), open = new Map();
  for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
    const a = same[index[k + j]], b = same[index[k + (j + 1) % 3]];
    if (!open.delete(b + '_' + a)) open.set(a + '_' + b, [a, b]);
  }
  const next = new Map([...open.values()].filter(([a]) => cut(a).x > joint.x && cut(a).distanceTo(joint) > .03));
  let longest = [];
  while (next.size) {
    const line = [];
    for (let at = next.keys().next().value; next.has(at);) {
      const to = next.get(at);
      line.push(at);
      next.delete(at);
      at = to;
    }
    if (line.length > longest.length) longest = line;
  }
  return longest;
}

// Millimetres that a line strays from itself averaged over a reach to either side.
function ragged(points, { closed = true, reach = .012 } = {}) {
  const ends = closed ? points : points.slice(0, -1), steps = ends.map((p, i) => p.distanceTo(points[(i + 1) % points.length]));
  const length = steps.reduce((a, b) => a + b), n = Math.ceil(length / .002), wide = Math.round(reach / .002), even = [];
  for (let k = 0, i = 0, from = 0; k < n; k++) {
    const s = length * k / n;
    while (i < steps.length - 1 && from + steps[i] < s) from += steps[i++];
    even.push(points[i].clone().lerp(points[(i + 1) % points.length], (s - from) / (steps[i] || 1)));
  }
  let worst = 0;
  for (let k = closed ? 0 : wide; k < (closed ? n : n - wide); k++) {
    const mean = new Vector3();
    for (let j = -wide; j <= wide; j++) mean.add(even[(k + j + n) % n]);
    worst = Math.max(worst, mean.divideScalar(2 * wide + 1).distanceTo(even[k]));
  }
  return 1000 * worst;
}

// Skin of the arm, the chest and the blade meets under a short sleeve. Each
// takes its own way when the arm goes up, which tears the hem to pieces.
function evenHem(cloth) {
  const hem = hemLine(cloth);
  if (!hem.length) return;
  // Spikes, and flaps as wide as three fingers.
  const reaches = [[.012, 2], [.03, 6]], strays = arm => {
    const line = hem.map(cloth.pose(arm));
    return reaches.map(([reach]) => ragged(line, { reach }));
  };
  const rest = strays(lowered);
  for (const arm of raised) strays(arm).forEach((now, n) => {
    assert.ok(now < rest[n] + reaches[n][1], `the hem strays ${now.toFixed(1)} mm at ${JSON.stringify(arm)}, ${rest[n].toFixed(1)} with the arm down`);
  });
}

// The rib of a short sleeve ends in a line of darker stitches, 14 mm from the
// opening. Where the cut runs along the skin of the armpit they spread into a tab.
function stitchedHem({ mesh, joint, index, cut, count }) {
  const { color } = mesh.geometry.attributes, light = i => color.getX(i) + color.getY(i) + color.getZ(i), q = new Vector3();
  const same = welded(cut, count), open = new Map();
  for (let k = 0; k < index.length; k++) {
    const a = same[index[k]], b = same[index[k - k % 3 + (k + 1) % 3]];
    if (!open.delete(b + '_' + a)) open.set(a + '_' + b, new Line3(cut(a), cut(b)));
  }
  const onSleeve = p => p.x > .8 * joint.x && p.y > joint.y - .3, edge = [...open.values()].filter(({ start }) => onSleeve(start));
  const all = Array.from({ length: count }, (_, i) => i), dark = all.reduce((least, i) => Math.min(least, light(i)), 3) + .01;
  const far = Math.max(...all.filter(i => light(i) < dark && onSleeve(cut(i))).map(i => Math.min(...edge.map(line => line.closestPointToPoint(cut(i), true, q).distanceTo(cut(i))))));
  assert.ok(far < .018, `stitches of the hem lie ${(1000 * far).toFixed(1)} mm from the opening`);
}

// Collars, lapels, yokes and pockets lie on the cloth. A fold of the shoulder
// that grows through them swallows them in part.
function sewnPieces({ trims, joint, index, cut, pose }) {
  const size = .03, cells = new Map();
  const cell = p => p.toArray().map(v => Math.floor(v / size));
  for (let k = 0; k < index.length; k += 3) {
    const corners = [...index.subarray(k, k + 3)], [a, b, c] = corners.map(cut), key = cell(a.add(b).add(c).divideScalar(3)).join();
    if (a.x > 0 && a.distanceTo(joint) < .26) cells.set(key, [...cells.get(key) ?? [], corners]);
  }
  const pieces = trims.map(mesh => {
    const points = [], { position } = mesh.geometry.attributes, p = new Vector3();
    for (let i = 0; i < position.count; i++) {
      if (p.fromBufferAttribute(position, i).x < 0 || p.distanceTo(joint) > .24) continue;
      const [x, y, z] = cell(p), near = [];
      for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) for (const k of [-1, 0, 1]) near.push(...cells.get([x + i, y + j, z + k].join()) ?? []);
      if (near.length) points.push({ i, near });
    }
    return { mesh, points };
  });
  const face = new Triangle(), foot = new Vector3(), normal = new Vector3();
  // Metres to the nearest cloth, and above it: negative below.
  function heights(at) {
    const seen = new Map(), corner = i => seen.get(i) ?? (seen.set(i, at(i)), seen.get(i));
    return pieces.map(({ mesh, points }) => points.map(({ i, near }) => {
      const p = mesh.localToWorld(mesh.getVertexPosition(i, new Vector3()));
      let nearest = Infinity, height = 0;
      for (const corners of near) {
        const distance = face.set(...corners.map(corner)).closestPointToPoint(p, foot).distanceTo(p);
        if (distance > nearest + 1e-7) continue;
        const above = p.clone().sub(foot).dot(face.getNormal(normal));
        if (distance < nearest - 1e-7 || Math.abs(above) > Math.abs(height)) height = above;
        nearest = Math.min(nearest, distance);
      }
      return { nearest, height };
    }));
  }
  const rest = heights(pose(lowered)), up = raised.map(arm => heights(pose(arm)));
  return (what, kind) => up.forEach((state, n) => state.forEach((list, piece) => {
    const over = rest[piece].filter(kind).length, sunk = list.filter(({ height }, k) => kind(rest[piece][k]) && height < -.002).length;
    assert.ok(sunk <= .03 * over, `${sunk} of ${over} points of ${what} lie inside the cloth at ${JSON.stringify(raised[n])}`);
  }));
}
const flat = ['what is sewn flat', ({ nearest, height }) => nearest < .005 && height > .0003];
const lapels = ['collars and lapels', ({ height }) => height >= .005];
// Each of these has a collar or lapel with folds of the front coming through.
const swallowed = ['camp_shirt', 'track_top', 'blazer', 'peacoat', 'denim_jacket', 'dinner_jacket'];

// Crests, letters, badges and pockets on the left of the chest: the parts of
// each mesh whose faces hang together, up to the size of a hand.
function chestPieces({ trims, joint }) {
  return trims.flatMap(mesh => {
    const { index: { array: index }, attributes: { position } } = mesh.geometry, first = new Map(), p = new Vector3();
    const next = Array.from({ length: position.count }, (_, i) => {
      const key = p.fromBufferAttribute(position, i).toArray().map(v => Math.round(1e5 * v)).join();
      return first.get(key) ?? (first.set(key, i), i);
    });
    const top = i => { while (next[i] !== i) i = next[i] = next[next[i]]; return i; };
    for (let k = 0; k < index.length; k += 3) for (const j of [1, 2]) next[top(index[k])] = top(index[k + j]);
    const faces = Map.groupBy(Array.from({ length: index.length / 3 }, (_, f) => 3 * f), k => top(index[k]));
    return [...faces.values()].map(faces => ({ mesh, faces })).filter(({ faces }) => {
      const box = new Box3();
      for (const k of faces) for (const j of [0, 1, 2]) box.expandByPoint(p.fromBufferAttribute(position, index[k + j]));
      return box.min.x > .02 && box.max.x < joint.x && box.min.z > joint.z + .03 && box.max.y < joint.y + .03 && box.min.distanceTo(box.max) < .2;
    });
  });
}

// Square centimetres of each piece that somebody in front of the figure sees.
function inSight({ mesh, trims, joint }, pieces) {
  const size = .002, wide = 150, high = 200, depth = new Float64Array(wide * high).fill(-9), seen = new Int32Array(wide * high).fill(-1);
  for (const cloth of [mesh, ...trims]) {
    const { index: { array: index }, attributes: { position } } = cloth.geometry, faces = new Int32Array(index.length / 3).fill(-1);
    pieces.forEach((piece, n) => { if (piece.mesh === cloth) for (const k of piece.faces) faces[k / 3] = n; });
    const at = Array.from({ length: position.count }, (_, i) => {
      const p = cloth.localToWorld(cloth.getVertexPosition(i, new Vector3()));
      return p.set(p.x / size, (p.y - joint.y) / size + .75 * high, p.z);
    });
    for (let f = 0; f < faces.length; f++) {
      const [a, b, c] = [0, 1, 2].map(j => at[index[3 * f + j]]), area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
      if (!area) continue;
      const ends = axis => [Math.ceil(Math.min(a[axis], b[axis], c[axis])), Math.floor(Math.max(a[axis], b[axis], c[axis]))], [left, right] = ends('x'), [low, up] = ends('y');
      for (let y = Math.max(0, low); y <= Math.min(high - 1, up); y++) for (let x = Math.max(0, left); x <= Math.min(wide - 1, right); x++) {
        const u = ((x - a.x) * (c.y - a.y) - (c.x - a.x) * (y - a.y)) / area, v = ((b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y)) / area;
        const z = a.z + u * (b.z - a.z) + v * (c.z - a.z), cell = y * wide + x;
        if (u < 0 || v < 0 || u + v > 1 || z <= depth[cell]) continue;
        depth[cell] = z;
        seen[cell] = faces[f];
      }
    }
  }
  return pieces.map((_, n) => seen.reduce((sum, piece) => sum + (piece === n), 0) * (100 * size) ** 2);
}

// Cloth that a raised arm pushes together on the chest folds over a crest, of
// which .2 showed. What is sewn on beside the collarbone tilts with it, and half
// of a tab there still shows.
function wholePieces(cloth) {
  const pieces = chestPieces(cloth);
  cloth.pose(lowered);
  const rest = inSight(cloth, pieces);
  for (const arm of raised) {
    cloth.pose(arm);
    inSight(cloth, pieces).forEach((area, n) => {
      if (rest[n] < 1) return;
      assert.ok(area > .45 * rest[n], `${(area / rest[n]).toFixed(2)} of a piece of ${rest[n].toFixed(0)} cm² shows at ${JSON.stringify(arm)}`);
    });
  }
}

const loaded = {};
for (const file of bases) test(file + ' the peacoat falls straight from the sleeve head to the biceps', async () => {
  const base = await (loaded[file] ??= loadHuman(join(folder, file)));
  const { figure, count, pose } = dress(base, 'peacoat');
  try {
    const at = pose(lowered), shoulder = figure.bones.upperarm_l.getWorldPosition(new Vector3());
    const down = figure.bones.lowerarm_l.getWorldPosition(new Vector3()).sub(shoulder).normalize();
    const out = new Vector3(0, 0, 1).cross(down).normalize();
    // Read the side silhouette on the outer half of the sleeve, clear of the chest.
    const head = new Box3(), arm = new Box3();
    for (let i = 0; i < count; i++) {
      const p = at(i).sub(shoulder), t = p.dot(down);
      if (p.dot(out) < 0) continue;
      if (t >= 0 && t <= .04) head.expandByPoint(p);
      if (t >= .10 && t <= .14) arm.expandByPoint(p);
    }
    const depth = box => box.max.z - box.min.z;
    // Allow the round of the deltoid, without a second shoulder of padding.
    assert.ok(depth(arm) > 0 && depth(head) > 0 && depth(head) < 1.25 * depth(arm),
      `sleeve head ${depth(head).toFixed(3)} m deep over a ${depth(arm).toFixed(3)} m sleeve`);
  } finally {
    figure.dispose();
  }
});

// Her chest and steeper shoulders are the harder case, so he takes turns.
for (const file of bases) for (const garment of garments.filter((garment, i) => garment.sleeve || file.startsWith('female') || i % 4 === 0)) {
  const name = [file.slice(0, -9), garment.id ?? garment, garment.sleeve].filter(Boolean).join(' ');
  test(name + ' keeps its shape round the armhole when the arm goes up', { skip }, async t => {
    const base = await (loaded[file] ??= loadHuman(join(folder, file)));
    let cloth = dress(base, garment);
    await t.test('the colour seam stays a line', () => colourSeam(cloth));
    await t.test('the seam has no teeth', () => evenSeam(cloth));
    await t.test('the hem stays even', () => evenHem(cloth));
    if (garment.id === 'basic_top' && garment.sleeve < 1) await t.test('the stitches of the hem follow the opening', () => stitchedHem(cloth));
    let sunk = sewnPieces(cloth);
    await t.test('nothing sewn on it sinks in', () => sunk(...flat));
    const todo = swallowed.includes(garment) && 'solver: a raised arm pushes the front through the lapel';
    await t.test('collars and lapels stay on top', { todo }, () => sunk(...lapels));
    sunk = null;
    const hidden = ['denim_jacket', 'biker_jacket'].includes(garment) && 'solver: a raised arm folds the cloth over the end of a chest pocket';
    await t.test('crests and pockets stay in sight', { todo: hidden }, () => wholePieces(cloth));
    cloth.figure.dispose();
    cloth = null; // Node keeps the functions of all subtests until the file ends
    if (!garment.sleeve) return;
    let far = dress(base, garment, 1);
    await t.test('the hem stays even at LOD1', () => evenHem(far));
    far.figure.dispose();
    far = null;
  });
}
