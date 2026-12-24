// The cloth of a round, worked out in the bake. A full figure that shows it has
// nothing to solve before it takes over from its double, and both wear the same
// folds. All that a mesh does in a clip is a mean shape and a few movements that
// come and go, found as the main components of its frames.

// How far off a corner may lie, but for one in a hundred: so many metres, and
// this share of how far the garment swings.
const enough = .001, swung = .01;

export const worn = mesh => mesh.isMesh && /^Garment_(?!feet)/.test(mesh.material.name);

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
export const lies = meshes => meshes.filter(worn).map(({ geometry: { attributes: { position, normal } } }) => [position.array.slice(), normal.array.slice()]);
export const packRest = shape => shape.map(([places, normals]) => ({ places: squeeze(places, Int16Array), normals: squeeze(normals, Int8Array) }));
export const unpackRest = rest => rest.map(({ places, normals }) => [places, normals].map(({ scale, data }) => Float32Array.from(data, v => v * scale)));

// A round from the frames of a clip, for every garment: which corners move away
// from `rest`, their mean and their movements, places in metres before normals.
export function packCloth(frames, rest) {
  return rest.map(([still], mesh) => {
    const shapes = frames.map(frame => frame[mesh]), at = [];
    for (let v = 0; v < still.length; v += 3) if (shapes.some(([p]) => Math.abs(p[v] - still[v]) + Math.abs(p[v + 1] - still[v + 1]) + Math.abs(p[v + 2] - still[v + 2]) > 5e-5)) at.push(v / 3);
    const [places, normals] = [0, 1].map(kind => {
      const rows = shapes.map(shape => Float32Array.from({ length: 3 * at.length }, (_, i) => shape[kind][3 * at[Math.floor(i / 3)] + i % 3])), mean = new Float32Array(3 * at.length);
      for (const row of rows) for (let i = 0; i < mean.length; i++) mean[i] += row[i] / rows.length;
      for (const row of rows) for (let i = 0; i < mean.length; i++) row[i] -= mean[i];
      return { rows, mean };
    });
    const found = components(places.rows.map(a => places.rows.map(b => { let sum = 0; for (let i = 0; i < a.length; i++) sum += a[i] * b[i]; return sum; })));
    const left = places.rows.map(row => row.slice()), least = enough + swung * missed(left), times = [], moves = [];
    for (const { vector } of found) {
      if (missed(left) < least) break;
      const [place, normal] = [left, normals.rows].map(rows => {
        const move = new Float32Array(3 * at.length);
        rows.forEach((row, f) => { for (let i = 0; i < move.length; i++) move[i] += vector[f] * row[i]; });
        return squeeze(move, Int8Array);
      });
      left.forEach((row, f) => { for (let i = 0; i < row.length; i++) row[i] -= vector[f] * place.scale * place.data[i]; });
      times.push(...vector);
      moves.push(place, normal);
    }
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

// The shape of one garment in a frame, into arrays of its places and normals.
// `to` says where each number goes.
export function unpackCloth({ places, normals, times, scales, moves }, f, frames, to, out) {
  const n = to.length, count = times.length / frames, row = new Float32Array(n);
  [places, normals].forEach((mean, kind) => {
    const scale = scales[kind], values = out[kind];
    for (let i = 0; i < n; i++) row[i] = scale * mean[i];
    for (let m = 0; m < count; m++) {
      const share = times[m * frames + f] * scales[2 + 2 * m + kind], from = (2 * m + kind) * n;
      if (Math.abs(share) > 1e-9) for (let i = 0; i < n; i++) row[i] += share * moves[from + i];
    }
    for (let i = 0; i < n; i++) values[to[i]] = row[i];
  });
}
