// Lay pattern pieces against the *finished* shell. Use a small 2D index
// to trace through its panels, keeping seams and fasteners above wrinkles.
import { BufferGeometry, Float32BufferAttribute, Triangle, Vector3 } from 'three';
import { bindGarment, transferring } from '../garment.mjs';
import { motionPanel } from '../shared/cloth.mjs';
import { made } from '../shared/pose-grid.mjs';
import { stayed, stayMaker } from '../shared/stays.mjs';
import { panelGrain } from './textiles.mjs';

function projection(geometry) {
  const cells = new Map(), { position } = geometry.attributes, index = geometry.index.array;
  const cell = x => Math.floor(x * 40);
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  const read = i => {
    a.fromBufferAttribute(position, index[i]);
    b.fromBufferAttribute(position, index[i + 1]);
    c.fromBufferAttribute(position, index[i + 2]);
    // The two edges of a slit front still meet while its pieces are sewn on.
    if (geometry.userData?.slit) for (const p of [a, b, c]) if (Math.abs(p.x) < 2e-6) p.x = 0;
  };
  for (let i = 0; i < index.length; i += 3) {
    read(i);
    for (let x = cell(Math.min(a.x, b.x, c.x)); x <= cell(Math.max(a.x, b.x, c.x)); x++) {
      for (let y = cell(Math.min(a.y, b.y, c.y)); y <= cell(Math.max(a.y, b.y, c.y)); y++) {
        const key = x * 1024 + y;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(i);
      }
    }
  }
  // Whether a triangle lies to one side of `v` along axis `k`. The margin is that of the slit above.
  const beside = (i, k, v) => {
    const { array } = position, p = array[3 * index[i] + k], q = array[3 * index[i + 1] + k], r = array[3 * index[i + 2] + k];
    return v < Math.min(p, q, r) - 3e-6 || v > Math.max(p, q, r) + 3e-6;
  };
  const weights = new Vector3(), query = new Vector3();
  return sign => (x, y, lift = .002, exact = false) => {
    let z = -Infinity;
    query.set(x, y, 0);
    for (const i of cells.get(cell(x) * 1024 + cell(y)) ?? []) {
      if (beside(i, 0, x) || beside(i, 1, y)) continue;
      read(i);
      const az = a.z, bz = b.z, cz = c.z;
      a.z = b.z = c.z = 0;
      if (!Triangle.getBarycoord(query, a, b, c, weights)) continue;
      if (Math.min(weights.x, weights.y, weights.z) >= -1e-6) {
        z = Math.max(z, sign * (weights.x * az + weights.y * bz + weights.z * cz));
      }
    }
    if (exact && !Number.isFinite(z)) return;
    // Outside a cut edge, continue from the nearest lip of that opening.
    if (!Number.isFinite(z)) {
      let best = Infinity;
      for (let i = 0; i < position.count; i++) {
        const d = (position.getX(i) - x) ** 2 + (position.getY(i) - y) ** 2;
        const depth = position.getZ(i) * sign;
        if (d < best && depth > 0) { best = d; z = depth; }
      }
      if (!Number.isFinite(z)) z = 0;
    }
    return new Vector3(x, y, sign * (z + lift));
  };
}

// Height of the shell under a point, looking straight down. A collar crosses
// the top of the shoulder, where a view from the front is edge on.
export function crown(geometry) {
  const { position } = geometry.attributes, turned = new Float32Array(3 * position.count);
  for (let i = 0; i < position.count; i++) turned.set([position.getX(i), position.getZ(i), position.getY(i)], 3 * i);
  const point = projection({ attributes: { position: new Float32BufferAttribute(turned, 3) }, index: geometry.index })(1);
  return (x, z) => point(x, z, 0, true)?.z;
}

// Sample the actual turned wool at the stitch rows. A rolled collar can
// stand a centimetre off the coat front, and the exposed roll edge can
// be much higher than the surface farther out on the shoulder.
export function facedPanel(cut, side, cols, rows, at) {
  const pos = [], index = [], rim = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const p = at(i / cols, j / rows);
    if (!i) rim.push(p);
    pos.push(p.x, p.y, p.z);
    const k = j * (cols + 1) + i, a = k - cols - 2;
    if (i && j) index.push(a, a + 1, k, a, k, k - 1);
  }
  const point = projection({
    attributes: { position: new Float32BufferAttribute(pos, 3) }, index: { array: index },
  })(1);
  const surface = (x, y) => point(x, y, 0, true)?.z;
  cut.rolls.set(side, (p, h) => {
    const i = rim.findIndex(q => q.y > p.y);
    const edge = i < 0 ? rim.at(-1) : !i ? rim[0] :
      rim[i - 1].clone().lerp(rim[i], (p.y - rim[i - 1].y) / (rim[i].y - rim[i - 1].y));
    const dx = (p.x - edge.x) * side;
    const rise = (p.y - rim.at(-1).y) / .019;
    if (dx <= -.016 || rise >= 1) return;
    const wool = surface(p.x, p.y) ?? edge.z - .53 * Math.max(dx, 0);
    const seat = Math.min(wool, edge.z - .28 * Math.max(dx, 0)) - .0055 + h;
    const t = Math.min(1, (dx + .016) / .014);
    const ease = Math.max(0, rise);
    p.z += Math.min(0, seat - p.z) * t * t * (3 - 2 * t) * (1 - ease * ease * (3 - 2 * ease));
  });
  return (u, v) => new Vector3().fromArray(pos, 3 * (Math.round(v * rows) * (cols + 1) + Math.round(u * cols)));
}

// The outer side of every piece faces away from the garment it is sewn to, or
// from its own middle where it closes like a button or a cord. The lining of
// a turned piece is laid with `under` and faces the other way. A piece folded
// over itself goes by what one sees of it, the faces from `shown` on.
export function faceOut(positions, indices, pieces, outward) {
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), centre = new Vector3(), n = new Vector3(), away = new Vector3();
  const corner = (v, k) => v.fromArray(positions, 3 * indices[k]);
  for (const { from, to, under = false, shown = from } of pieces) {
    centre.set(0, 0, 0);
    for (let k = shown; k < to; k++) centre.add(corner(a, k));
    centre.divideScalar(to - shown);
    let facing = 0, area = 0, bulge = 0, reach = 0;
    for (let k = shown; k < to; k += 3) {
      corner(a, k);
      n.crossVectors(corner(b, k + 1).sub(a), corner(c, k + 2).sub(a));
      const size = n.length();
      facing += n.dot(away.fromArray(outward, 3 * indices[k]));
      area += size;
      bulge += n.dot(a.sub(centre));
      reach += size * a.length();
    }
    if (facing / (area || 1) + bulge / (reach || 1) < 0 === under) continue;
    for (let k = from; k < to; k += 3) [indices[k + 1], indices[k + 2]] = [indices[k + 2], indices[k + 1]];
  }
}

export function* sew(ctx, decorate) {
  const { figure, geometry, mesh, own, level } = ctx;
  const point = projection(geometry), positions = [], uv = [], colors = [], indices = [];
  const cords = [], metals = [], pieces = [];
  // The dinner jacket's inserts and folded hood have their own cutting lines.
  const unrolled = !ctx.simple && !ctx.dinnerInsert;
  function grid(cols, rows, at, dye, { metalness = 0, skip, under = false, shown = 0 } = {}) {
    const start = positions.length / 3, from = indices.length;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const u = i / cols, v = j / rows;
      const p = at(u, v), color = typeof dye === 'function' ? dye(u, v) : dye;
      positions.push(p.x, p.y, p.z);
      uv.push((p.x + .68 * p.z) / .064, (p.y - .37 * p.z) / .064);
      colors.push(color.r, color.g, color.b);
      metals.push(typeof metalness === 'function' ? metalness(u, v) : metalness);
      if (i && j && !skip?.(i, j)) {
        const d = start + j * (cols + 1) + i, a = d - cols - 2;
        indices.push(a, a + 1, d, a, d, d - 1);
      }
    }
    pieces.push({ from, to: indices.length, under, shown: from + 6 * cols * shown });
    if (unrolled && !metalness) panelGrain(positions, uv, start, cols, rows);
  }

  // Parallel transport the section so a cord cannot twist at an inflection.
  function band(points, radius, dye, finish) {
    const tip = finish?.isColor && finish;
    if (points.length < 2) return;
    let across = new Vector3(0, 0, 1);
    const frames = points.map((p, i) => {
      const tangent = (points[i + 1] ?? p).clone().sub(points[i - 1] ?? p).normalize();
      if (Math.abs(tangent.dot(across)) > .999) across = new Vector3(0, 1, 0);
      const up = tangent.clone().cross(across).normalize();
      across = up.clone().cross(tangent);
      return { p, across, up };
    });
    const start = positions.length / 3, sides = level ? 6 : 9;
    // Turn the last segment into a slightly wider, closed ferrule. Share
    // the centre of its lip with the braid so they cannot swing apart.
    if (tip) frames.splice(-1, 0, frames.at(-2));
    const row = v => Math.round(v * (frames.length - 1));
    const metal = v => tip && row(v) >= frames.length - 2;
    grid(sides - 1, frames.length - 1, (u, v) => {
      const { p, across, up } = frames[row(v)], angle = 2 * Math.PI * u;
      const r = metal(v) ? 1.16 * radius : radius;
      return p.clone().addScaledVector(across, r * Math.cos(angle)).addScaledVector(up, r * Math.sin(angle));
    }, tip ? (u, v) => metal(v) ? tip : dye : dye, tip ? { metalness: (u, v) => metal(v) ? .88 : 0 } : finish);
    if (tip) {
      const end = positions.length / 3 - sides;
      for (let j = 2; j < sides - 1; j++) indices.push(end, end + j - 1, end + j);
      pieces.at(-1).to = indices.length;
      cords.push({ start, sides, rings: frames.length });
    }
  }

  const stays = stayMaker(grid, () => positions.length / 3);
  const button = (...given) => stayed(grid, 0, () => horn(...given));
  function horn(centre, radius, dye, metalness = 0) {
    const rings = [[.01, -.23], [.91, -.22], [1, -.10], [1, .14], [.88, .26], [.65, .25], [.53, .10], [.01, .10]];
    grid(level ? 10 : 18, rings.length - 1, (u, v) => {
      const [r, z] = rings[Math.round(v * (rings.length - 1))], a = 2 * Math.PI * u;
      return new Vector3(r * Math.cos(a), r * Math.sin(a), z).multiplyScalar(radius).add(centre);
    }, dye, { metalness });
  }

  // A piece that stays with one of the fronts when they part, 1 for the
  // wearer's left. All others go with the side they lie on.
  const sides = [];
  function on(side, work) {
    const start = positions.length / 3;
    work();
    for (let i = start; i < positions.length / 3; i++) sides[i] = side;
  }

  const panels = [];
  yield* made(decorate({ ...ctx, on, front: point(1), back: point(-1), grid, band, button,
    vertexCount: () => positions.length / 3,
    vertexAt: i => new Vector3().fromArray(positions, 3 * i),
    lower: (i, d) => { positions[3 * i + 2] -= d; },
    panel: (kind, data) => panels.push({ kind, data }),
  }));
  yield;
  if (!indices.length) return;
  const trim = own(new BufferGeometry());
  trim.setAttribute('position', new Float32BufferAttribute(positions, 3));
  trim.setAttribute('color', new Float32BufferAttribute(colors, 3));
  trim.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  if (metals.some(Boolean)) trim.setAttribute('metalness', new Float32BufferAttribute(metals, 1));
  const outward = new Float32Array(positions.length);
  yield* transferring(trim, mesh, { outward, maxDistance: ctx.spec.reach });
  yield;
  faceOut(positions, indices, pieces, outward);
  trim.setIndex(indices);
  trim.computeVertexNormals();
  yield;
  const sewn = bindGarment(figure, trim, mesh.material, { lod: level });
  sewn.userData.coatInsert = mesh.uuid;
  stays.keep(sewn);
  if (ctx.open) sewn.userData.sides = sides;
  for (const { kind, data } of panels) motionPanel(figure, sewn, kind, data);
  if (cords.length) motionPanel(figure, sewn, 'cords', cords);
  return sewn;
}
