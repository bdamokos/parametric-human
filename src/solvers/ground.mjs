// What a walk needs to know about the ground, and how a sole comes to rest on
// it. No Three.js. Lengths in metres. Y up, positive yaw turns right.
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const smooth = x => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};
const read = (from, key, x, z) => typeof from?.[key] === 'function' ? from[key](x, z) : from?.[key];

// `ground` is a height callback (x, z) => metres, or { height, normal, sink,
// friction } with a callback or a constant for each. `height` may also return
// all four in one object. Feet rest on the heights. A `normal` of your own says
// how steep the surface is for the grip, where the heights are too coarse.
export function readGround(ground) {
  if (ground === undefined || ground === null) return null;
  if (ground.isGround) return ground;
  const source = typeof ground === 'function' ? { height: ground } : ground;
  if (typeof source.height !== 'function') throw TypeError('Expected ground.height(x, z)');
  const height = (x, z) => {
    const h = source.height(x, z), y = typeof h === 'object' && h ? h.height : h;
    if (!Number.isFinite(y)) throw TypeError('Expected a finite ground height at ' + x + ', ' + z);
    return y;
  };
  return { isGround: true, height, at(x, z) {
    const h = source.height(x, z), of = key => read(typeof h === 'object' ? h : null, key, x, z) ?? read(source, key, x, z);
    const sink = of('sink') ?? 0, friction = of('friction') ?? .8;
    if (!(sink >= 0 && sink <= .2) || !(friction > 0)) throw RangeError('Expected sink from 0 to 0.2 m and positive friction');
    let n = of('normal');
    const given = !!n;
    if (n) n = Array.isArray(n) ? n : [n.x, n.y, n.z];
    else {
      const e = .02;
      n = [(height(x - e, z) - height(x + e, z)) / (2 * e), 1, (height(x, z - e) - height(x, z + e)) / (2 * e)];
    }
    const length = Math.hypot(...n);
    if (!(n[1] > 0 && Number.isFinite(length))) throw RangeError('Expected a ground normal that points up');
    return { height: height(x, z), normal: n.map(v => v / length), steep: given ? Math.hypot(n[0], n[2]) / n[1] : null, sink, friction };
  } };
}

// Ready-made shapes. A walk along +Z meets them at `start`.
// Steps up, or down with a negative rise. `count: 1` is a kerb.
export function groundStairs({ rise = .17, run = .29, count = 5, start = 1 } = {}) {
  if (!(run > 0 && count >= 1 && Number.isFinite(rise))) throw RangeError('Expected a positive run and count');
  return (x, z) => rise * clamp(Math.floor((z - start) / run + 1 + 1e-9), 0, count);
}

// `pitch` rises along the walk and `roll` rises to the left, in degrees.
export function groundSlope({ pitch = 0, roll = 0, start = 1, length = Infinity, ease = .3 } = {}) {
  const up = Math.tan(pitch * Math.PI / 180), across = Math.tan(roll * Math.PI / 180);
  // Rounded where it begins and ends.
  const bend = d => d <= -ease ? 0 : d >= ease ? d : (d + ease) ** 2 / (4 * ease);
  return (x, z) => up * (bend(z - start) - (length < Infinity ? bend(z - start - length) : 0)) + across * x * smooth((z - start) / .8 + .5);
}

function hash(i, j, seed) {
  let a = Math.imul(i, 0x9e3779b1) ^ Math.imul(j, 0x85ebca77) ^ Math.imul(seed + 1, 0xc2b2ae35);
  a = Math.imul(a ^ a >>> 16, 0x7feb352d);
  a = Math.imul(a ^ a >>> 15, 0x846ca68b);
  return ((a ^ a >>> 16) >>> 0) / 4294967296;
}
// Rounded setts in offset rows, each a little higher, lower or tilted.
export function groundCobbles({ size = .11, height = .014, uneven = .012, seed = 0, start = 1, length = Infinity } = {}) {
  return (x, z) => {
    if (z < start || z > start + length) return 0;
    const row = Math.floor(z / size), u = x / size + (row & 1) * .5, column = Math.floor(u);
    const a = 2 * (u - column) - 1, b = 2 * (z / size - row) - 1, h = k => hash(column, row, seed + k) - .5;
    const dome = (1 - a ** 4) * (1 - b ** 4);
    const edge = smooth((z - start) / .1) * (length < Infinity ? smooth((start + length - z) / .1) : 1);
    return edge * (height * (Math.sqrt(dome) - 1) + dome * uneven * (h(0) + .35 * a * h(1) + .35 * b * h(2)));
  };
}

// A grid of heights, row by row from -Z to +Z, sampled bilinearly.
export function groundHeightfield({ heights, columns, rows, width, depth, x: cx = 0, z: cz = 0 }) {
  if (heights?.length !== columns * rows || columns < 2 || rows < 2 || !(width > 0 && depth > 0)) throw RangeError('Expected columns × rows heights over a positive area');
  return (x, z) => {
    const u = clamp(((x - cx) / width + .5) * (columns - 1), 0, columns - 1), v = clamp(((z - cz) / depth + .5) * (rows - 1), 0, rows - 1);
    const i = Math.min(columns - 2, Math.floor(u)), j = Math.min(rows - 2, Math.floor(v)), a = u - i, b = v - j, k = j * columns + i;
    return (heights[k] * (1 - a) + heights[k + 1] * a) * (1 - b) + (heights[k + columns] * (1 - a) + heights[k + columns + 1] * a) * b;
  };
}

// Without a mesh: a plain sole for this leg length. The ankle is `height`
// above it and the toes bend at `ball`.
export function plainSole(legLength, { height = .085 * legLength, ball = .15 * legLength } = {}) {
  const points = [], k = legLength / .82;
  for (let i = 0; i <= 14; i++) for (const x of [-1, -.4, .4, 1]) {
    const z = k * (-.06 + .245 * i / 14), waist = 1 - .25 * Math.sin(Math.PI * i / 9) * (i < 9);
    const toe = z > ball ? 1 : 0;
    points.push({ x: k * .042 * x * waist, z, r: 0, y: toe ? 0 : -height, along: toe ? ball : z, toeY: toe ? -height : 0, toeZ: toe ? z - ball : 0 });
  }
  return { points, back: -.06 * k, front: .185 * k, ball };
}

// The same sole with a point every two centimetres, for searches that lay it
// down thousands of times.
const drafts = new WeakMap();
export function draftSole(sole) {
  if (!drafts.has(sole)) {
    const cells = new Map();
    for (const p of sole.points) {
      const key = Math.round(p.x / .022) + ',' + Math.round(p.z / .022), old = cells.get(key);
      if (!old || p.r < old.r) cells.set(key, p);
    }
    // An edge must not slip in behind the heel or before the toes.
    for (const p of sole.points) for (const end of [-1, 1]) {
      const key = Math.round(p.x / .022) + (end < 0 ? 'heel' : 'toe'), old = cells.get(key);
      if (!old || end * p.z > end * old.z) cells.set(key, p);
    }
    const points = [...new Set(cells.values())].map(p => ({ ...p, behind: undefined })), rows = new Map();
    for (const i of [...points.keys()].sort((a, b) => points[a].z - points[b].z)) {
      const q = points[i], across = Math.round(q.x / .022), last = rows.get(across);
      if (q.z - points[last]?.z < .045) q.behind = last;
      rows.set(across, i);
    }
    const { back, front, ball } = sole;
    drafts.set(sole, { points, back, front, ball });
  }
  return drafts.get(sole);
}

// Smallest rotation from level to the plane y = a x + b z.
export function tilt(a, b, [x, y, z]) {
  const n = Math.sqrt(1 + a * a + b * b), nx = -a / n, ny = 1 / n, nz = -b / n;
  // Rodrigues about (nz, 0, -nx), written without the axis.
  const d = nx * x + nz * z, k = 1 / (1 + ny);
  return [x + nx * y - k * nx * d, ny * y - d, z + nz * y - k * nz * d];
}

// Lowest plane over a cloud of points at (0, load), as if someone pressed a
// rigid sole down there. Walk from one supporting triangle to the next.
function restingPlane(points, load) {
  const far = 4, deep = -1e3;
  const p = [...points, [-far, deep, -far], [far, deep, -far], [0, deep, 2 * far]], n = points.length;
  let t = [n, n + 1, n + 2], plane = [0, 0, deep];
  const cross = (i, j, k) => (p[j][0] - p[i][0]) * (p[k][2] - p[i][2]) - (p[k][0] - p[i][0]) * (p[j][2] - p[i][2]);
  const inside = ([i, j, k]) => {
    const [x, z] = [0, load], w = cross(i, j, k);
    if (Math.abs(w) < 1e-9) return -1;
    const e = (u, v) => (p[u][0] - x) * (p[v][2] - z) - (p[v][0] - x) * (p[u][2] - z);
    return Math.min(e(i, j) / w, e(j, k) / w, e(k, i) / w);
  };
  const fit = ([i, j, k]) => {
    const [u, v] = [p[j], p[k]].map(q => q.map((c, m) => c - p[i][m])), w = u[0] * v[2] - v[0] * u[2];
    const a = (u[1] * v[2] - v[1] * u[2]) / w, b = (u[0] * v[1] - v[0] * u[1]) / w;
    return [a, b, p[i][1] - a * p[i][0] - b * p[i][2]];
  };
  for (let step = 0; step < 40; step++) {
    let worst = -1, above = 1e-7;
    for (let i = 0; i < n; i++) {
      const d = p[i][1] - plane[0] * p[i][0] - plane[1] * p[i][2] - plane[2];
      if (d > above) { above = d; worst = i; }
    }
    if (worst < 0) break;
    const options = [[worst, t[1], t[2]], [t[0], worst, t[2]], [t[0], t[1], worst]].map(o => [inside(o), o]).sort((a, b) => b[0] - a[0]);
    if (options[0][0] < -1e-9) break;
    t = options[0][1];
    plane = fit(t);
  }
  return { plane, held: t.every(i => i < n) };
}

const LIMIT = { up: .42, down: .5, side: .27 };

// Put a sole down at (x, z): a rigid shoe presses on the highest points under
// it. `height` is the resting plane under the ankle, `across` and `along` its
// slopes to the left and to the front, `support` the share of the sole that
// has ground within a centimetre. `grow` lengthens the sole for planning.
export function restSole(sole, ground, x, z, yaw, options) {
  const flat = press(sole, ground, x, z, yaw, .42 * sole.ball, options);
  // Where the heel finds nothing to stand on, people stand on the ball.
  if (Math.abs(flat.along) < .15) return flat;
  const poised = press(sole, ground, x, z, yaw, .85 * sole.ball, options);
  return Math.abs(poised.along) < .4 * Math.abs(flat.along) ? poised : flat;
}

function press(sole, ground, x, z, yaw, load, { grow = 0, limit = LIMIT } = {}) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const world = (u, v) => ground.height(x + u * c - v * s, z + u * s + v * c);
  let a = 0, b = 0, held = true, height = 0, samples;
  for (let round = 0; round < 3; round++) {
    samples = sole.points.map(p => {
      const long = grow && (p.z > load ? grow : -grow) * Math.min(1, Math.abs(p.z - load) / .08);
      const [u, y, v] = tilt(a, b, [p.x, p.r, p.z + long]);
      return { u, v, y, r: p.r, h: world(u, v) };
    });
    // Under a level floor this settles at once.
    const level = samples.every(q => Math.abs(q.h - samples[0].h) < 1e-9);
    if (level && !round) { height = Math.max(...samples.map(q => q.h - q.y)); break; }
    const rest = restingPlane(samples.map(q => [q.u, q.h - (q.y - a * q.u - b * q.v), q.v]), load);
    a = clamp(rest.plane[0], -limit.side, limit.side);
    b = clamp(rest.plane[1], -limit.down, limit.up);
    held = rest.held;
    height = Infinity;
  }
  if (height === Infinity) {
    height = -Infinity;
    samples = sole.points.map(p => {
      const [u, y, v] = tilt(a, b, [p.x, p.r, p.z]), h = world(u, v);
      height = Math.max(height, h - y);
      return { u, v, y, r: p.r, h };
    });
  }
  let near = 0, count = 0, back = Infinity, front = -Infinity;
  for (const q of samples) if (q.r < .012) {
    count++;
    if (height + q.y - q.h > .010 + q.r) continue;
    near++;
    back = Math.min(back, q.v);
    front = Math.max(front, q.v);
  }
  const under = ground.at(x - load * s, z + load * c);
  return { height, across: a, along: b, support: count ? near / count : 0, held, back, front, sink: under.sink, friction: under.friction, steep: under.steep ?? Math.hypot(a, b), normal: under.steep === null ? null : under.normal };
}
