// The cloth of a round, worked out in the bake. A full figure that shows it has
// nothing to solve before it takes over from its double, and both wear the same
// folds. All that a mesh does in a clip is a mean shape and a few movements that
// come and go, found as the main components of its frames.
import { CARRIED, isWorkwear, settles, wornAs } from '../shared/worn.mjs';

// How far off a corner may lie, but for one in a hundred: so many metres, and
// this share of how far the garment swings.
const enough = .001, swung = .01;

// What is laid on the clothes in each pose, such as a lab coat, and what is laid
// on that: a bag. Without such a coat a bag needs no help.
export const laidOver = meshes => (meshes.some(isWorkwear) ? meshes.filter(mesh => isWorkwear(mesh) || wornAs(mesh).layer === CARRIED) : []);
// The knit and the fringe of a scarf whose ends hang down.
const isScarf = mesh => mesh.userData.swings;
// What comes along in the bake. Shoes bend with the toes of the full figure in every picture.
export function worn(meshes) {
  const over = new Set(laidOver(meshes));
  return meshes.filter(mesh => mesh.isMesh && (over.has(mesh) || isScarf(mesh) || settles(mesh) && wornAs(mesh).slot !== 'feet'));
}
// The garments among some meshes in groups, by their numbers. A coat, its seams
// and its buttons share their movements, or a seam would sink into the cloth.
// So do the parts of a bag, and those of a scarf.
export function togetherIn(meshes) {
  const garments = worn(meshes), those = which => garments.flatMap((mesh, i) => (which(mesh) ? [i] : [])), bag = mesh => wornAs(mesh).layer === CARRIED;
  return [...those(mesh => !isWorkwear(mesh) && !bag(mesh) && !isScarf(mesh)).map(i => [i]), ...[those(isWorkwear), those(bag), those(isScarf)].filter(list => list.length)];
}

// Vectors that a symmetric matrix only stretches, by falling stretch.
function components(rows) {
  const n = rows.length, a = rows.map(row => Float64Array.from(row)), v = rows.map((_, i) => Float64Array.from(rows, (_, j) => +(i === j)));
  const least = 1e-12 * a.reduce((sum, row, i) => sum + row[i], 0);
  for (let pass = 0; pass < 50; pass++) {
    let most = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      most = Math.max(most, Math.abs(a[p][q]));
      if (Math.abs(a[p][q]) <= least) continue;
      const lean = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = (lean < 0 ? -1 : 1) / (Math.abs(lean) + Math.hypot(lean, 1)), c = 1 / Math.hypot(t, 1), s = t * c;
      const turn = (x, y) => { for (let k = 0; k < n; k++) [x[k], y[k]] = [c * x[k] - s * y[k], s * x[k] + c * y[k]]; };
      for (const row of a) [row[p], row[q]] = [c * row[p] - s * row[q], s * row[p] + c * row[q]];
      turn(a[p], a[q]);
      turn(v[p], v[q]);
    }
    if (most <= least) break;
  }
  return v.map((vector, i) => ({ vector, size: a[i][i] })).sort((x, y) => y.size - x.size).filter(({ size }) => size > least);
}

const whole = Kind => ({ Int8Array: 127, Int16Array: 32767 })[Kind.name];
function squeeze(values, Kind) {
  let most = 1e-9;
  for (const v of values) most = Math.max(most, Math.abs(v));
  const scale = most / whole(Kind);
  return { scale, data: Kind.from(values, v => Math.round(v / scale)) };
}

// The cloth as it lies in the meshes now, and one such shape in fewer bytes.
export const lies = meshes => worn(meshes).map(({ geometry: { attributes: { position, normal } } }) => [position.array.slice(), normal.array.slice()]);
export const packRest = shape => shape.map(([places, normals]) => ({ places: squeeze(places, Int16Array), normals: squeeze(normals, Int8Array) }));
export const unpackRest = rest => rest.map(({ places, normals }) => [places, normals].map(({ scale, data }) => Float32Array.from(data, v => v * scale)));

// A round from the frames of a clip, for every garment: which corners move away
// from `rest`, their mean and their movements, places in metres before normals.
// Garments of a group have the same movements at the same times.
export function packCloth(frames, rest, groups = rest.map((_, mesh) => [mesh])) {
  const packed = [];
  for (const group of groups) packTogether(frames, rest, group).forEach((garment, i) => { packed[group[i]] = garment; });
  return packed;
}

function packTogether(frames, rest, group) {
  const garments = group.map(mesh => {
    const [still] = rest[mesh], shapes = frames.map(frame => frame[mesh]), at = [];
    for (let v = 0; v < still.length; v += 3) if (shapes.some(([p]) => Math.abs(p[v] - still[v]) + Math.abs(p[v + 1] - still[v + 1]) + Math.abs(p[v + 2] - still[v + 2]) > 5e-5)) at.push(v / 3);
    const [places, normals] = [0, 1].map(kind => {
      const rows = shapes.map(shape => Float32Array.from({ length: 3 * at.length }, (_, i) => shape[kind][3 * at[Math.floor(i / 3)] + i % 3])), mean = new Float32Array(3 * at.length);
      for (const row of rows) for (let i = 0; i < mean.length; i++) mean[i] += row[i] / rows.length;
      for (const row of rows) for (let i = 0; i < mean.length; i++) row[i] -= mean[i];
      return { rows, mean };
    });
    return { at, places, normals, left: places.rows.map(row => row.slice()), moves: [] };
  });
  const found = components(frames.map((_, f) => frames.map((_, g) => {
    let sum = 0;
    for (const { places: { rows: { [f]: a, [g]: b } } } of garments) for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
    return sum;
  })));
  const off = () => missed(garments.flatMap(({ left }) => left)), least = enough + swung * off(), times = [];
  for (const { vector } of found) {
    if (off() < least) break;
    for (const { at, normals, left, moves } of garments) {
      const [place, normal] = [left, normals.rows].map(rows => {
        const move = new Float32Array(3 * at.length);
        rows.forEach((row, f) => { for (let i = 0; i < move.length; i++) move[i] += vector[f] * row[i]; });
        return squeeze(move, Int8Array);
      });
      left.forEach((row, f) => { for (let i = 0; i < row.length; i++) row[i] -= vector[f] * place.scale * place.data[i]; });
      moves.push(place, normal);
    }
    times.push(...vector);
  }
  return garments.map(({ at, places, normals, moves }) => {
    const means = [squeeze(places.mean, Int16Array), squeeze(normals.mean, Int8Array)];
    return { at: Uint32Array.from(at), places: means[0].data, normals: means[1].data, times: Float32Array.from(times), scales: Float32Array.from([...means, ...moves], ({ scale }) => scale), moves: Int8Array.from(moves.flatMap(({ data }) => Array.from(data))) };
  });
}

// How far off the worst corners are, but for one in a hundred.
function missed(rows) {
  const far = [];
  for (const row of rows) for (let i = 0; i < row.length; i += 3) far.push(Math.hypot(row[i], row[i + 1], row[i + 2]));
  return Float32Array.from(far).sort()[Math.floor(.99 * far.length)] ?? 0;
}
