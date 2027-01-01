// How the weights of a light mesh change along its surface. Where cloth hangs
// between two joints, the way it leans comes from that change more than from how
// either joint turns. Worked out when a person is loaded, so bakes stay small.

// The steepest change that is kept, as a share per metre.
export const steepest = 128;

// For each vertex the change of its four weights along two directions on the
// surface, the same that the vertex shader makes from the normal.
export function slopes({ position: P, normal: N, index: I, joints: J, weights: W }) {
  const n = P.length / 3, same = weld(P, J, W), sums = new Float32Array(12 * n), area = new Float32Array(n), x = new Int16Array(4 * n), y = new Int16Array(4 * n), g = new Float64Array(9);
  for (let k = 0; k < I.length; k += 3) {
    const a = 3 * I[k], b = 3 * I[k + 1], c = 3 * I[k + 2], ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const size = Math.hypot(nx, ny, nz);
    if (size < 1e-10) continue;
    nx /= size; ny /= size; nz /= size;
    // Each corner pulls away from the edge that lies opposite.
    for (let i = 0; i < 3; i++) {
      const from = 3 * I[k + (i + 1) % 3], to = 3 * I[k + (i + 2) % 3], ex = P[to] - P[from], ey = P[to + 1] - P[from + 1], ez = P[to + 2] - P[from + 2];
      g[3 * i] = ny * ez - nz * ey; g[3 * i + 1] = nz * ex - nx * ez; g[3 * i + 2] = nx * ey - ny * ex;
    }
    for (let i = 0; i < 3; i++) {
      const v = same[I[k + i]];
      area[v] += size;
      for (let j = 4 * v; j < 4 * v + 4 && W[j]; j++) for (let o = 0; o < 3; o++) {
        const u = 4 * I[k + o];
        for (let q = u; q < u + 4; q++) if (J[q] === J[j] && W[q]) {
          const w = W[q] / 255, to = 3 * j, by = 3 * o;
          sums[to] += w * g[by]; sums[to + 1] += w * g[by + 1]; sums[to + 2] += w * g[by + 2];
          break;
        }
      }
    }
  }
  const way = new Float64Array(6), along = new Float64Array(4), most = 32767 / steepest;
  for (let v = 0; v < n; v++) {
    const s = same[v], share = 1 / (area[s] || 1);
    across(N[3 * v], N[3 * v + 1], N[3 * v + 2], way);
    for (let k = 0; k < 2; k++) {
      const out = k ? y : x;
      let sum = 0;
      for (let j = 0, o = 12 * s; j < 4; j++, o += 3) sum += along[j] = share * (way[k] * sums[o] + way[k + 2] * sums[o + 1] + way[k + 4] * sums[o + 2]);
      // What neighbours give to joints that this point doesn't follow is shared
      // out over its own, or it would lean when the whole person moves.
      for (let j = 4 * v; j < 4 * v + 4; j++) out[j] = Math.max(-32767, Math.min(32767, Math.round(most * (along[j & 3] - sum * W[j] / 255))));
    }
  }
  return { x, y };
}

// Two directions square to a normal and to each other, as x, x, y, y, z, z.
function across(nx, ny, nz, out) {
  const l = Math.hypot(nx, ny, nz) || 1, x = nx / l, y = ny / l, z = nz / l, s = z < 0 ? -1 : 1, a = -1 / (s + z), b = x * y * a;
  out[0] = 1 + s * x * x * a; out[1] = b; out[2] = s * b; out[3] = s + y * y * a; out[4] = -s * x; out[5] = -y;
}

// For each vertex the first one in the same place that moves the same way. The
// seams of the texture cut the surface, and insides lie on their outsides.
function weld(P, J, W) {
  const n = P.length / 3, size = 2 ** Math.ceil(Math.log2(2 * n + 1)), first = new Int32Array(size).fill(-1), same = new Int32Array(n);
  const place = new Int32Array(Float32Array.from(P).buffer), alike = (u, v) => {
    for (let r = 0; r < 3; r++) if (place[3 * u + r] !== place[3 * v + r]) return false;
    for (let r = 0; r < 4; r++) if (J[4 * u + r] !== J[4 * v + r] || W[4 * u + r] !== W[4 * v + r]) return false;
    return true;
  };
  for (let v = 0; v < n; v++) {
    let at = Math.imul(Math.imul(place[3 * v], 73856093) ^ Math.imul(place[3 * v + 1], 19349663) ^ Math.imul(place[3 * v + 2], 83492791), 0x9e3779b1) >>> 8 & size - 1;
    while (first[at] >= 0 && !alike(first[at], v)) at = at + 1 & size - 1;
    if (first[at] < 0) first[at] = v;
    same[v] = first[at];
  }
  return same;
}

export const slopeHead = /* glsl */`
attribute vec4 crowdSlopeX, crowdSlopeY;
vec3 crowdLeanX, crowdLeanY;
`;

// A normal turned with the surface around it: two directions along the cloth,
// taken where the joints and the change of their weights carry them.
export const slopeNormal = /* glsl */`
{
  vec3 n = normalize(objectNormal);
  float s = n.z < 0. ? -1. : 1., a = -1. / (s + n.z), b = n.x * n.y * a;
  mat3 turn = mat3(crowdSkin);
  vec3 u = turn * vec3(1. + s * n.x * n.x * a, s * b, -s * n.x), v = turn * vec3(b, s + n.y * n.y * a, -n.y);
  vec3 bent = cross(u + ${steepest}. * crowdLeanX, v + ${steepest}. * crowdLeanY);
  if (dot(bent, bent) < 1e-9) bent = cross(u, v);
  objectNormal = normalize(bent);
}
`;
