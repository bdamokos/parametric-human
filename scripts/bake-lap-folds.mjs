// Buckle the cloth of seated chinos over their smooth shape and store the folds
// for src/wardrobe/lap-folds.mjs:
//   HUMAN_BASES=<folder> node scripts/bake-lap-folds.mjs [family] [--lap]
// With --lap it leaves the stored folds behind the knee, which a walk shows too, as they are.
// A stitch line that the pose shortens would pile up into folds. The solver
// gives part of that surplus back to the cloth and keeps every point within a
// hand's thickness of the smooth shape, as wrinkle meshes do (Müller and
// Chentanez, "Wrinkle Meshes", SCA 2010).
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MathUtils, Vector3 } from 'three';
import { assembleHuman } from '../src/index.mjs';
import { loadHuman } from '../src/node/index.mjs';
import { drafts } from '../src/wardrobe/pants-fit.mjs';
import { calledUp, carry, courseAt, courses, guess, net, turnOf, unit, unpacked, zero } from '../src/wardrobe/lap-folds.mjs';
import { enableSeatedFolds } from '../src/wardrobe/seated-folds.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
const lapOnly = process.argv.includes('--lap'), family = process.argv.slice(2).find(a => a !== '--lap') ?? 'male', seen = new Map();
const TUNE = { surplus: .8, out: .024, into: .011, bend: .01, hold: .001, gain: 1, belt: .075, bag: .20, rounds: 2400, seed: 3, ...JSON.parse(process.env.TUNE ?? '{}') };
enableSeatedFolds();
drafts.see = (mesh, stitches, fit) => seen.set(mesh, { stitches, fit });
const figure = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb')), { level: 'live', wardrobe: ['basic_top', 'chinos', 'derby'] });
const mesh = figure.lod[0].find(m => m.material.name === 'Garment_bottom'), { stitches, fit } = seen.get(mesh), bent = 88;
figure.setPose({});
const n = mesh.geometry.attributes.position.count, cut = Float64Array.from(mesh.geometry.attributes.position.array);
const at = new Map(stitches.map(s => [s.id, s]));
figure.setPose({ seat: true, joints: Object.fromEntries(['l', 'r'].flatMap(s => [['hip_' + s, { raise: bent, abduct: 4 }], ['knee_' + s, { flex: bent }]])) });
figure.root.updateMatrixWorld(true);
const p = new Vector3(), q = new Vector3(), toPelvis = mesh.skeleton.bones.find(b => b.name === 'pelvis').matrixWorld.clone().multiply(mesh.skeleton.boneInverses[mesh.skeleton.bones.findIndex(b => b.name === 'pelvis')]).invert();
const base = new Float64Array(3 * n);
for (let i = 0; i < n; i++) mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyMatrix4(toPelvis).toArray(base, 3 * i);

// The shell alone: the largest piece that hangs together.
const index = mesh.geometry.index.array, root = Int32Array.from({ length: n }, (_, i) => i), find = i => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
for (let k = 0; k < index.length; k += 3) { root[find(index[k])] = find(index[k + 1]); root[find(index[k + 1])] = find(index[k + 2]); }
const sizes = new Map(); for (let i = 0; i < n; i++) sizes.set(find(i), (sizes.get(find(i)) ?? 0) + 1);
const shell = [...sizes].sort((a, b) => b[1] - a[1])[0][0], faces = [];
for (let k = 0; k < index.length; k += 3) if (find(index[k]) === shell) faces.push([index[k], index[k + 1], index[k + 2]]);

const normals = new Float64Array(3 * n), sub = (a, b, arr) => [0, 1, 2].map(c => arr[3 * a + c] - arr[3 * b + c]);
for (const [a, b, c] of faces) { const e = sub(b, a, base), f = sub(c, a, base), m = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]; for (const v of [a, b, c]) for (let k = 0; k < 3; k++) normals[3 * v + k] += m[k]; }
for (let i = 0; i < n; i++) { const l = Math.hypot(...normals.subarray(3 * i, 3 * i + 3)) || 1; for (let k = 0; k < 3; k++) normals[3 * i + k] /= l; }

// How far each point may leave the smooth shape, outwards and inwards.
const { cap, fork } = fit, free = new Float64Array(n), swell = new Float64Array(n);
for (let i = 0; i < n; i++) {
  const s = at.get(i); if (!s) continue;
  const turned = Math.abs(((s.t - 2 + 6) % 4) - 2), back = 1 - smoothstep(turned, .55, 1.0), front = 1 - smoothstep(Math.abs(s.t), .5, 1.0), knee = s.d - cap;
  const sat = back * smoothstep(s.d, fork - .10, fork - .02) * (1 - smoothstep(knee, -.13, -.06));
  const cup = front * (1 - smoothstep(Math.abs(knee + .005), .035, .085));
  // The bag of the side pocket holds the cloth over it flat, so that a hand still goes in.
  const pocket = smoothstep(s.t, -.05, .2) * (1 - smoothstep(s.t, 1.05, 1.35)) * (1 - smoothstep(s.d, TUNE.bag, TUNE.bag + .07));
  free[i] = smoothstep(s.d, TUNE.belt, TUNE.belt + .11) * (1 - .9 * pocket) * (1 - smoothstep(knee, .09, .175)) * (1 - .92 * sat) * (1 - .85 * cup);
  // The fly is double and stiff, and a buttoned coat lies on it: folds only sink in there.
  const fly = (1 - smoothstep(Math.abs(s.t + .48), .1, .3)) * (1 - smoothstep(s.d, .25, .31));
  swell[i] = TUNE.out * free[i] * (1 - fly);
}
const length = (arr, a, b) => Math.hypot(arr[3 * a] - arr[3 * b], arr[3 * a + 1] - arr[3 * b + 1], arr[3 * a + 2] - arr[3 * b + 2]);
const edges = new Map(), links = [];
for (const face of faces) for (let k = 0; k < 3; k++) { const a = face[k], b = face[(k + 1) % 3], c = face[(k + 2) % 3], id = Math.min(a, b) * n + Math.max(a, b); const other = edges.get(id); if (other) links.push([other.c, c, other.a, other.b]); else edges.set(id, { a, b, c }); }
const E = [], share = [];
for (const { a, b } of edges.values()) {
  if (!free[a] && !free[b]) continue;
  const had = length(cut, a, b), has = length(base, a, b), more = had > has ? Math.min(had, has * (1 + TUNE.surplus)) : Math.max(had, .97 * has);
  E.push([a, b, more]); share.push(had / has);
}
share.sort((a, b) => a - b); console.log('edges', E.length, 'cut over seated', [.05, .25, .5, .75, .95].map(k => share[Math.floor(k * share.length)].toFixed(2)).join(' '));
const B = links.filter(([a, b]) => free[a] || free[b]).map(([a, b]) => [a, b, Math.max(length(base, a, b), .97 * length(cut, a, b) * length(base, a, b) / length(cut, a, b))]);
// A little unevenness to start from: long waves, unlike left and right.
const x = base.slice();
let state = TUNE.seed * 7919; const random = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
const waves = Array.from({ length: 14 }, () => { const v = [random() - .5, random() - .5, random() - .5], l = Math.hypot(...v), k = 2 * Math.PI / lerp(.03, .07, random()); return [...v.map(c => c / l * k), 2 * Math.PI * random()]; });
for (let i = 0; i < n; i++) if (free[i]) { const a = waves.reduce((sum, [u, v, w, f]) => sum + Math.sin(u * base[3 * i] + v * base[3 * i + 1] + w * base[3 * i + 2] + f), 0) * .0004 * free[i]; for (let c = 0; c < 3; c++) x[3 * i + c] += a * normals[3 * i + c]; }
function pull(a, b, rest, k) {
  const wa = free[a] > .02 ? 1 : 0, wb = free[b] > .02 ? 1 : 0; if (!wa && !wb) return;
  const l = length(x, a, b) || 1e-9, d = k * (l - rest) / l / (wa + wb);
  for (let c = 0; c < 3; c++) { const v = d * (x[3 * a + c] - x[3 * b + c]); x[3 * a + c] -= wa * v; x[3 * b + c] += wb * v; }
}
for (let round = 0; round < TUNE.rounds; round++) {
  const s = round % 2 ? 1 : -1;
  for (let k = 0; k < E.length; k++) { const [a, b, l] = E[s > 0 ? k : E.length - 1 - k]; pull(a, b, l, .9); }
  for (const [a, b, l] of B) pull(a, b, l, TUNE.bend);
  for (let i = 0; i < n; i++) if (free[i]) {
    const v = [0, 1, 2].map(c => x[3 * i + c] - base[3 * i + c]), m = normals.subarray(3 * i, 3 * i + 3), up = v[0] * m[0] + v[1] * m[1] + v[2] * m[2];
    const side = v.map((e, c) => e - up * m[c]), across = Math.hypot(...side), most = .008 * free[i], high = clamp(up * (1 - TUNE.hold), -TUNE.into * free[i], swell[i]), cutBack = Math.min(1, most / (across || 1));
    for (let c = 0; c < 3; c++) x[3 * i + c] = base[3 * i + c] + high * m[c] + cutBack * side[c];
  }
}
// Take the finest jitter out.
const ring = Array.from({ length: n }, () => []); for (const { a, b } of edges.values()) { ring[a].push(b); ring[b].push(a); }
const move = new Float64Array(3 * n); for (let i = 0; i < 3 * n; i++) move[i] = TUNE.gain * (x[i] - base[i]);
for (let pass = 0; pass < 1; pass++) { const was = move.slice(); for (let i = 0; i < n; i++) if (free[i] && ring[i].length) for (let c = 0; c < 3; c++) move[3 * i + c] = .5 * was[3 * i + c] + .5 * ring[i].reduce((sum, j) => sum + was[3 * j + c], 0) / ring[i].length; }

const sum = new Float64Array(2 * 3 * courses * net.round), weight = new Float64Array(2 * courses * net.round), angle = bent * MathUtils.DEG2RAD;
const lift = smoothstep(bent, 35, 83), bend = smoothstep(bent, 46, 84);
let most = 0;
for (let i = 0; i < n; i++) {
  const s = at.get(i); if (!s || find(i) !== shell) continue;
  const sides = Math.abs(s.x) < .0005 ? [0, 1] : [s.x < 0 ? 1 : 0], [thigh, shin] = turnOf(s.d, fit), out = calledUp(lift, bend, s.d, fit);
  carry(q, ...move.subarray(3 * i, 3 * i + 3), -(thigh - shin) * angle).divideScalar(out); most = Math.max(most, q.length());
  const y = courseAt(s.d, fit), u = (s.t + 1) * net.round / 4;
  for (const side of sides) for (let j = Math.max(0, Math.ceil(y - 1.5)); j <= Math.min(courses - 1, y + 1.5); j++) for (let k = Math.ceil(u - 1.5); k <= u + 1.5; k++) {
    const w = Math.exp(-5 * ((j - y) ** 2 + (k - u) ** 2)), o = side * courses * net.round + j * net.round + (k + net.round) % net.round;
    weight[o] += w; for (let c = 0; c < 3; c++) sum[3 * o + c] += w * q.getComponent(c);
  }
}
const bytes = Int8Array.from(sum, (v, k) => clamp(Math.round(v / (weight[Math.floor(k / 3)] || 1) / unit), -127, 127));
if (lapOnly) {
  const stored = unpacked((await import('../src/wardrobe/lap-folds-data.mjs')).default);
  // The folds of the hip and of the knee take over from each other below this course.
  const low = net.rise + Math.floor(net.thigh * (cap - .19 - fork) / (cap - fork)) - 1;
  for (let k = 0; k < bytes.length; k++) bytes[k] = Math.round(lerp(bytes[k], stored[k], smoothstep(Math.floor(k / 3 / net.round) % courses, low - 8, low)));
}
console.log(family, 'largest', (1e3 * most).toFixed(1), 'mm, clipped', bytes.filter(v => Math.abs(v) === 127).length);
const letters = String.fromCharCode(...Array.from(bytes, (v, k) => v - guess(bytes, k) + zero)).replace(/[\\'\x00-\x1f\x7f-\x9f]/g, c => '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0'));
await writeFile(new URL('../src/wardrobe/lap-folds-data.mjs', import.meta.url), `// Made by scripts/bake-lap-folds.mjs from the ${family} base. Our own data, CC0.\nexport default '${letters}';\n`);
