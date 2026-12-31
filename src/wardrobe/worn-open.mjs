// A coat worn open. The closed shell is cut along its fastening, and the two
// fronts hang from the collar over whatever is worn beneath. One net of cloth
// sets the fall of both levels and of everything sewn to them.
import { BufferAttribute, Color, MathUtils, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { fittedPositions, hideCovered, skinBlender } from '../garment.mjs';
import { clothSystem } from '../shared/cloth.mjs';
import { hangingOf } from '../shared/pocket-aside.mjs';
import { pocketsOf } from '../shared/pocket-cloth.mjs';
import { staysOf } from '../shared/stays.mjs';
import { details, knitBand, overlapSide, shade } from './coat-details.mjs';
import { buttonBand } from './button-band.mjs';
import { armTest } from './patterns.mjs';
import { fronts } from '../shared/worn-handles.mjs';

const { smoothstep, clamp, lerp } = MathUtils;
const { PI, abs, atan2, cos, floor, hypot, max, min, round, sin, sqrt } = Math;
const cols = 72;
const isArm = ({ name }) => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(name);

function sleeves({ skeleton }, { attributes: { position, skinIndex, skinWeight } }) {
  const arm = skeleton.bones.map(isArm);
  return Float32Array.from({ length: position.count }, (_, i) => [0, 1, 2, 3].reduce((sum, j) => sum + (arm[skinIndex.getComponent(i, j)] ? skinWeight.getComponent(i, j) : 0), 0));
}

// Give every vertex a side, the wearer's left as 1 and right as -1. Triangles
// that cross the front line are cut there, with both lips as new vertices.
// `inner` tells how much of each front is cut away beside that line.
function part(geometry, line, inner, axis, tags) {
  const { position, skinIndex } = geometry.attributes, { count } = position;
  const away = i => position.getX(i) - (position.getZ(i) > axis ? line(position.getY(i)) : 0);
  const side = Array.from({ length: count }, (_, i) => tags?.[i] || (away(i) < 0 ? -1 : 1));
  const cuts = [], made = new Map(), index = [];
  // How far a vertex lies inside the front of one side.
  const lies = (i, s) => s * away(i) - (position.getZ(i) > axis ? inner(position.getY(i)) : 0);
  function lip(a, b, s) {
    const [low, high] = a < b ? [a, b] : [b, a], key = `${low}_${high}_${s}`;
    if (!made.has(key)) {
      const from = lies(low, s), to = lies(high, s);
      made.set(key, count + cuts.length);
      cuts.push([low, high, clamp(from / (from - to), 0, 1)]);
      side.push(s);
    }
    return made.get(key);
  }
  const { array } = geometry.index, grown = [0];
  for (let k = 0; k < array.length; k += 3) {
    if (k) grown.push(index.length);
    const ids = [array[k], array[k + 1], array[k + 2]];
    if (ids.some(i => position.getZ(i) < axis) || ids.every(i => tags?.[i])) { index.push(...ids); continue; }
    for (const s of [1, -1]) {
      const kept = i => side[i] === s && lies(i, s) >= 0, cut = ids.flatMap((a, j) => {
        const b = ids[(j + 1) % 3];
        return [...kept(a) ? [a] : [], ...kept(a) !== kept(b) ? [lip(a, b, s)] : []];
      });
      for (let j = 2; j < cut.length; j++) index.push(cut[0], cut[j - 1], cut[j]);
    }
  }
  const blend = skinBlender(geometry.attributes);
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    if (name.startsWith('skin')) continue;
    const { itemSize } = attribute, out = new attribute.array.constructor((count + cuts.length) * itemSize);
    out.set(attribute.array.subarray(0, count * itemSize));
    cuts.forEach(([a, b, t], n) => {
      for (let j = 0; j < itemSize; j++) out[(count + n) * itemSize + j] = lerp(attribute.array[a * itemSize + j], attribute.array[b * itemSize + j], t);
    });
    geometry.setAttribute(name, new BufferAttribute(out, itemSize, attribute.normalized));
  }
  const joints = new skinIndex.array.constructor(4 * (count + cuts.length)), weights = new Float32Array(4 * (count + cuts.length));
  for (let i = 0; i < count; i++) for (let j = 0; j < 4; j++) {
    joints[4 * i + j] = skinIndex.getComponent(i, j);
    weights[4 * i + j] = geometry.attributes.skinWeight.getComponent(i, j);
  }
  cuts.forEach(([a, b, t], n) => blend([[a, 1 - t], [b, t]]).forEach(([joint, w], j) => {
    joints[4 * (count + n) + j] = joint;
    weights[4 * (count + n) + j] = w;
  }));
  geometry.setAttribute('skinIndex', new BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(weights, 4));
  geometry.setIndex(index);
  grown.push(index.length);
  return { side, cuts, grow: faces => grown[faces / 3] };
}

// How far a layer reaches at each turn about the axis and height. Turns run
// from the front over the wearer's left and back to the front.
function reach(parts, { top, rows, pitch, axis, pick }) {
  const grid = Array.from({ length: rows + 1 }, () => new Float64Array(cols));
  for (const { points, arms } of parts) for (let i = 0; i < points.length / 3; i++) {
    if (arms[i] > .3) continue;
    const r = round((top - points[3 * i + 1]) / pitch);
    if (r < 0 || r > rows) continue;
    const x = points[3 * i], z = points[3 * i + 2] - axis, c = (round(atan2(x, z) / (2 * PI) * cols) + cols) % cols;
    grid[r][c] = max(grid[r][c], hypot(x, z));
  }
  const full = grid.map((row, r) => row.filter(Boolean).length > 8 ? r : -1).filter(r => r >= 0);
  for (const r of full) {
    const row = grid[r].slice();
    for (let c = 0; c < cols; c++) if (!row[c]) {
      let a = 1, b = 1;
      while (!row[(c - a + cols) % cols]) a++;
      while (!row[(c + b) % cols]) b++;
      grid[r][c] = lerp(row[(c - a + cols) % cols], row[(c + b) % cols], a / (a + b));
    }
  }
  for (let r = 0; r <= rows; r++) if (!full.includes(r)) grid[r].set(grid[full.reduce((m, f) => abs(f - r) < abs(m - r) ? f : m, full[0])]);
  for (let pass = 0; pass < pick; pass++) {
    const old = grid.map(row => row.slice());
    for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) grid[r][c] = .5 * old[r][c]
      + .125 * (old[max(0, r - 1)][c] + old[min(rows, r + 1)][c] + old[r][(c + 1) % cols] + old[r][(c + cols - 1) % cols]);
  }
  return (turn, y) => {
    const u = (turn / (2 * PI) * cols % cols + cols) % cols, v = clamp((top - y) / pitch, 0, rows);
    const c = floor(u), r = min(rows - 1, floor(v)), s = u - c, t = v - r, d = (c + 1) % cols;
    return lerp(lerp(grid[r][c], grid[r][d], s), lerp(grid[r + 1][c], grid[r + 1][d], s), t);
  };
}

// Frame of the net at each node: along a course, outwards and down a wale.
function frames(points, rows) {
  const at = (r, c) => points[clamp(r, 0, rows) * (cols + 1) + clamp(c, 0, cols)];
  return points.map((_, n) => {
    const r = floor(n / (cols + 1)), c = n % (cols + 1);
    const along = at(r, c + 1).clone().sub(at(r, c - 1)).normalize(), down = at(r + 1, c).clone().sub(at(r - 1, c));
    const out = down.clone().cross(along).normalize();
    return new Matrix4().makeBasis(along, out, new Vector3().crossVectors(along, out));
  });
}

// Half the width of the gap at a share of the way from the hem to the throat.
const spread = t => lerp(.080, .020, t ** .8);
// The same this far above the foot of a front that is undone from the throat to there.
const notch = d => .042 * (1 - Math.exp(-max(0, d) / .11));

// `edge` tells where the cloth of a front begins, out from that line. Where it
// begins on the other side of it, that lap has to be sewn on.
export function hangOpen(figure, levels, { foot = null, line = () => 0, edge = null, top, belt, shoulder, beneath, stiff = 1, settleBand = false, upright = false }) {
  const [fine] = levels, scale = shoulder.x / .18;
  let depth = 0, inside = 0, hem = top;
  const shell = [fine.mesh, fine.tail?.mesh].filter(Boolean).map(({ geometry }) => ({ points: geometry.attributes.position.array.slice(), arms: sleeves(figure, geometry) }));
  shell.forEach(({ points, arms }, piece) => arms.forEach((arm, i) => {
    const y = points[3 * i + 1];
    if (arm > .3 || y > top) return;
    hem = min(hem, y);
    // The upright axis goes through the middle of the chest.
    if (!piece) {
      depth += points[3 * i + 2];
      inside++;
    }
  }));
  const axis = depth / inside, rows = round((top - hem) / .015), pitch = (top - hem) / rows, place = { top, rows, pitch, axis };
  const cloth = reach(shell, { ...place, pick: 2 });
  const wall = reach(beneath.map(mesh => ({ points: fittedPositions(mesh), arms: sleeves(figure, mesh.geometry) })), { ...place, pick: 1 });

  const height = r => top - r * pitch, share = y => clamp((y - hem) / (top - hem), 0, 1);
  const rest = [], index = [];
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
    const turn = 2 * PI * c / cols, y = height(r), d = cloth(turn, y), x = d * sin(turn), z = axis + d * cos(turn);
    rest.push(new Vector3(x, y, z));
    if (!r || !c) continue;
    const n = rest.length - 1, a = n - cols - 2;
    if (r + c & 1) index.push(a, n - 1, n, a, n, a + 1); else index.push(a, n - 1, a + 1, a + 1, n - 1, n);
  }
  // The fall of the fronts when they are undone from the throat down to `foot`, or all
  // the way without one. It comes to rest sooner from the `last` one that is much the same.
  function fall(foot, last) {
    const held = rest.map(({ x, y, z }) => {
      // Sewn to the sleeves and the yoke. Below the armhole it hangs freely.
      const chest = smoothstep(y, shoulder.y - .20, shoulder.y - .12), front = smoothstep(z, axis - .01, axis + .03);
      // The collar rests on the shoulders beside the neck.
      const yoke = smoothstep(y, top - .07, top - .01) * smoothstep(abs(x) / shoulder.x, .34, .66);
      // Below the foot of a short opening everything stays as it is fastened.
      const shut = foot === null ? 0 : 1 - smoothstep(y, foot - .05, foot + .03);
      return max(chest * (1 - front * (1 - smoothstep(abs(x) / shoulder.x, .54, .92))), yoke, shut);
    });
    const points = rest.map(p => p.clone());
    // Both fronts reach as far past the middle, one with its edge and the other
    // with its button stand.
    const goal = (r, s) => {
      const y = height(r), apart = foot === null ? 1 : smoothstep(y, foot, foot + .04);
      const gap = scale * (foot === null ? spread(share(y)) : notch(y - foot)) + apart * abs(line(y));
      // Two rows of buttons make for fronts that close further of themselves.
      return s * (edge ? apart * max(.004, .6 * gap - edge(y)) : gap);
    };
    // Each front swings aside like a door, all of it bending a little, until its
    // edge is where it belongs. From there the cloth falls.
    function swing(r, s) {
      const at = c => r * (cols + 1) + (s > 0 ? c : cols - c);
      let last = 1;
      while (last < cols / 4 && held[at(last)] < .5) last++;
      const lay = turn => {
        let { x, z } = rest[at(last)];
        for (let c = last - 1; c >= 0; c--) {
          const a = turn * (1 - smoothstep(c, 0, last)), u = rest[at(c)].x - rest[at(c + 1)].x, v = rest[at(c)].z - rest[at(c + 1)].z;
          x += u * cos(a) + s * v * sin(a);
          z += v * cos(a) - s * u * sin(a);
          points[at(c)].x = x;
          points[at(c)].z = z;
        }
        return s * (goal(r, s) - x);
      };
      let low = 0, high = PI / 2;
      for (let k = 0; k < 24; k++) if (lay((low + high) / 2) > 0) low = (low + high) / 2; else high = (low + high) / 2;
    }
    const steps = last ? 45 : 90, bend = 4000 / stiff, rim = 40;
    const system = clothSystem(points, index, { pins: held.flatMap((h, n) => h > .98 ? [n] : []), density: .35, gravity: [0, -3, 0], stretchCompliance: 2e-5, bendCompliance: bend,
      creaseMemory: .8, drag: 14, dt: 1 / 120, iterations: 6 }, ({ p, n }) => {
      p.lerp(rest[n], .35 * held[n]);
      const c = n % (cols + 1);
      if (!c || c === cols) {
        p.x += .5 * (goal(floor(n / (cols + 1)), c ? -1 : 1) - p.x);
      }
      // Nor does it fold back over itself.
      if (c < 9 || c > cols - 9) {
        const s = c < 9 ? 1 : -1, q = system.particles[n + s].p, short = .35 * abs(rest[n + s].x - rest[n].x) - s * (q.x - p.x);
        if (short > 0) {
          p.x -= .5 * s * short;
          q.x += .5 * s * short;
        }
      }
      const z = p.z - axis, d = hypot(p.x, z), turn = atan2(p.x, z);
      // What was close already on the chest only gets a little more room.
      const least = min(wall(turn, p.y) + .006, cloth(turn, p.y) + lerp(.035, .012, smoothstep(p.y, shoulder.y - .32, shoulder.y - .24)) * (1 - held[n]));
      if (d < least) { p.x *= least / d; p.z = axis + z * least / d; }
    });
    system.particles.forEach((q, n) => { q.n = n; });
    // Folds between points that are all sewn on stay as they are.
    const { hinges } = system;
    hinges.splice(0, Infinity, ...hinges.filter(({ edge: { a, b, c, d } }) => a.w + b.w + c.w + d.w));
    // The turned edge and the seam of the collar don't roll up.
    const firm = ({ n }) => max(1 - smoothstep(min(n % (cols + 1), cols - n % (cols + 1)), 2, 5), 1 - smoothstep(n / (cols + 1), 2, 6));
    const folds = hinges.map(({ edge }) => bend / (1 + rim * max(firm(edge.a), firm(edge.b))) * 120 ** 2);
    for (let r = 0; r <= rows; r++) for (const s of [1, -1]) swing(r, s);
    const start = points.map(p => p.clone());
    if (last) points.forEach((p, n) => p.lerp(last.points[n], 1 - smoothstep(p.distanceTo(last.start[n]), .002, .012)));
    // Stiff cloth would spring out of the folds that the swing leaves in it, and tear.
    // It hangs limp at first, and stiffens as it comes to rest.
    const limp = last ? 18 : 30;
    for (let now = 0; now < steps; now++) {
      const soft = 1000 ** max(0, 1 - now / limp);
      hinges.forEach((h, k) => { h.alpha = folds[k] * soft; });
      system.step(now);
    }

    const after = frames(points, rows), turned = before.map((m, n) => {
      const turn = new Matrix4().copy(m).transpose();
      return new Quaternion().setFromRotationMatrix(turn.premultiply(after[n]));
    });
    return { points, turned, start };
  }
  const before = frames(rest, rows), now = fall(foot), { points } = now;
  const shells = [...pocketsOf(figure).flatMap(p => p.shells), ...hangingOf(figure)];
  const spline = t => [.5 * (.5 - t) ** 2, .75 - t * t, .5 * (.5 + t) ** 2];
  const from = new Vector3(), to = new Vector3(), p = new Vector3(), q = new Vector3(), n = new Vector3(), turn = new Quaternion(), still = new Quaternion();
  const rims = Array.from({ length: rows + 1 }, (_, r) => [points[r * (cols + 1)], points[r * (cols + 1) + cols]]), gaps = rims.map(pair => pair.map(p => p.x));
  const pieces = [];
  function hang(geometry, tags) {
    const { side, cuts, grow } = part(geometry, line, y => edge ? max(0, edge(y) - .004) : 0, axis, tags), { position, normal } = geometry.attributes, arms = sleeves(figure, geometry);
    pieces.push({ geometry, side, arms, closed: [position.array.slice(), normal.array.slice()] });
    lay(pieces.at(-1), now, position, normal);
    for (const shell of shells) if (shell.mesh.geometry === geometry) shell.faces = grow(shell.faces);
    return cuts;
  }
  // A piece in its place for a fall of the fronts.
  function lay({ side, arms, closed }, { points, turned }, position, normal) {
    position.array.set(closed[0]); normal.array.set(closed[1]);
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      const high = smoothstep(p.y, top, top + .075), w = (1 - smoothstep(arms[i], 0, .3)) * (1 - high);
      if (!w) continue;
      let angle = atan2(p.x - (p.z > axis ? line(p.y) : 0), p.z - axis);
      if (side[i] < 0) angle = angle > PI / 2 ? angle : min(0, angle);
      else angle = angle < -PI / 2 ? angle : max(0, angle);
      const u = side[i] < 0 && angle <= 0 ? cols + angle / (2 * PI) * cols : (angle < 0 ? angle + 2 * PI : angle) / (2 * PI) * cols;
      const v = clamp((top - p.y) / pitch, 0, rows), c = round(u), r = round(v), a = spline(u - c), b = spline(v - r);
      from.setScalar(0); to.setScalar(0); turn.set(0, 0, 0, 0);
      for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
        const j = clamp(r + y - 1, 0, rows) * (cols + 1) + clamp(c + x - 1, 0, cols), w = a[x] * b[y], t = turned[j], s = t.w < 0 ? -w : w;
        from.addScaledVector(rest[j], w); to.addScaledVector(points[j], w);
        turn.set(turn.x + s * t.x, turn.y + s * t.y, turn.z + s * t.z, turn.w + s * t.w);
      }
      turn.normalize();
      // A raised collar stands far above the net. Small turns of its upper edge would
      // crumple the collar, so that only moves along with it.
      const follow = upright ? w * (1 - smoothstep(p.y, top - .004, top + .016)) : w;
      if (follow < 1) turn.slerp(still, 1 - follow);
      q.copy(to).sub(from).multiplyScalar(w);
      p.sub(from).applyQuaternion(turn).add(from).add(q);
      position.setXYZ(i, p.x, p.y, p.z);
      n.fromBufferAttribute(normal, i).applyQuaternion(turn);
      normal.setXYZ(i, n.x, n.y, n.z);
    }
  }
  // Where the front edge of a piece is on one side, by height. Past the cut some
  // points are left without a face.
  function edgeOf({ index, attributes: { position } }, s, high, low, pitch = .015) {
    const rows = max(1, round((high - low) / pitch)), at = new Float64Array(rows + 1).fill(Infinity);
    for (const i of index.array) {
      const r = round((high - position.getY(i)) / pitch), x = s * position.getX(i);
      if (r >= 0 && r <= rows && position.getZ(i) > axis && x > 0) at[r] = min(at[r], x);
    }
    // A front that dips at the top of its piece leaves only the side of it up there.
    // The edge goes on from below.
    for (let r = rows; r--;) if (abs(at[r] - at[r + 1]) > .03 || !isFinite(at[r])) at[r] = at[r + 1];
    return y => {
      const v = clamp((high - y) / pitch, 0, rows), a = floor(v), b = min(rows, a + 1);
      return isFinite(at[a]) && isFinite(at[b]) ? lerp(at[a], at[b], v - a) : NaN;
    };
  }
  // A band that is sewn on reaches past the cloth of the front. The skirt of the
  // coat begins where that band ends and runs out into its own line from there.
  let onward = null;
  function join({ mesh, details, tail }) {
    if (!line(belt) || !details || !tail) return;
    const long = .11 * scale;
    onward ??= [1, -1].map(s => {
      const band = edgeOf(details.geometry, s, belt + .05, belt, .05)(belt), own = edgeOf(tail.mesh.geometry, s, belt, belt - long), end = own(belt - long);
      return y => [lerp(end, band, smoothstep(y, belt - long, belt)), own(y)];
    });
    // Carry the cut across the waist on both pieces of the shell.
    function blendEdge({ geometry: { attributes: { position } } }, share) {
      for (let i = 0; i < position.count; i++) {
        const x = position.getX(i), y = position.getY(i), side = x < 0 ? -1 : 1;
        if (y < belt - long) continue;
        const weight = share(y) * smoothstep(position.getZ(i), axis, axis + .035);
        if (!weight) continue;
        const [to, from] = onward[side < 0 ? 1 : 0](y);
        if (!isFinite(to - from)) continue;
        const shifted = side * max(to, side * x + (to - from) * (1 - smoothstep(side * x - from, .03, .10)));
        position.setX(i, lerp(x, shifted, weight));
      }
    }
    blendEdge(tail.mesh, () => 1);
    blendEdge(mesh, y => 1 - smoothstep(y, belt, belt + .06));
  }
  // The ribbed band settles against the cloth where it ends at the waist.
  function layBand({ geometry: { attributes: { position } } }, { mesh: { geometry: tail } }) {
    const rim = tail.attributes.position, depth = [-Infinity, -Infinity];
    for (const i of tail.index.array) {
      if (abs(rim.getY(i) - belt) > .016) continue;
      const side = Number(rim.getX(i) < 0);
      depth[side] = max(depth[side], rim.getZ(i));
    }
    for (let i = 0; i < position.count; i++) {
      const z = position.getZ(i), side = Number(position.getX(i) < 0), stop = depth[side] + .002;
      if (!isFinite(stop) || z <= stop) continue;
      const settle = 1 - smoothstep(position.getY(i), belt + .002, belt + .026);
      position.setZ(i, z - settle * min(z - stop, .025));
    }
  }
  // The band that ends at the waist on one side of a piece, and the last stitches there.
  function bandAt(mesh, s) {
    const { attributes: { position }, index } = mesh.geometry, off = i => abs(position.getY(i) - belt);
    const found = staysOf(mesh).flatMap(({ first, end, rigid }) => {
      if (rigid) return [];
      const own = [...new Set(index.array)].filter(i => i >= first && i < end && s * position.getX(i) > 0), near = min(...own.map(off));
      return own.length && near < .02 && max(...own.map(off)) > .1 ? [{ first, own, last: own.filter(i => off(i) < near + .004) }] : [];
    });
    // The facing of the chest is a piece of its own beside the band.
    return found.length ? { ...found[0], last: found.flatMap(({ last }) => last) } : null;
  }
  // Puts a stitch on the outside of some cloth in front: so far past the edge of that or,
  // along the cloth, in from there, and at a height above it. Past the edge the cloth
  // goes on as it ends there.
  function onFront({ position, normal }, faces) {
    const a = new Vector3(), b = new Vector3(), c = new Vector3(), up = new Vector3(), near = [];
    for (let k = 0; k < faces.length; k += 3) {
      const face = [...faces.subarray(k, k + 3)], xs = face.map(i => position.getX(i)), ys = face.map(i => position.getY(i));
      if (face.every(i => position.getZ(i) > axis)) near.push([face, min(...xs), max(...xs), min(...ys), max(...ys)]);
    }
    function find(x, y) {
      let best = null;
      for (const [face, left, right, low, high] of near) {
        if (x < left || x > right || y < low || y > high) continue;
        [a, b, c].forEach((v, k) => v.fromBufferAttribute(position, face[k]));
        const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y), v = ((x - a.x) * (c.y - a.y) - (c.x - a.x) * (y - a.y)) / area, w = ((b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y)) / area;
        if (!(v >= -1e-6 && w >= -1e-6 && v + w <= 1 + 1e-6)) continue;
        const z = a.z + v * (b.z - a.z) + w * (c.z - a.z);
        if (z > (best?.z ?? -Infinity)) best = { z, face, shares: [1 - v - w, v, w] };
      }
      return best;
    }
    const step = .002;
    return (i, s, edge, inwards, lift) => {
      const y = position.getY(i);
      let hit = null, x = edge, left = inwards;
      const at = to => [0, .004, -.004, -.008, -.012].reduce((found, up) => found ?? find(s * to, y + up), null);
      for (let n = 0; n < 6 && !hit; n++) hit = at(x = edge + step * n);
      while (hit && left > 0) {
        const next = at(x + step);
        if (!next) break;
        const long = hypot(step, next.z - hit.z);
        if (long > left) {
          x += step * left / long;
          hit = at(x) ?? hit;
          break;
        }
        left -= long;
        x += step;
        hit = next;
      }
      if (!hit) return;
      up.setScalar(0);
      hit.face.forEach((j, k) => up.addScaledVector(a.fromBufferAttribute(normal, j), hit.shares[k]));
      up.normalize();
      position.setXYZ(i, s * (inwards < 0 ? edge + inwards : x) + lift * up.x, y, hit.z + lift * up.z);
      normal.setXYZ(i, up.x, up.y, up.z);
    };
  }
  // The band of the chest goes on in that of the skirt. In the closed pattern, from
  // which the band takes its shape, the one below comes over to it. As the coat hangs it
  // runs along the edge of the cloth, and at the waist it reaches as far past that as the
  // band of the chest.
  function meetBands({ details, tail }) {
    const { attributes, index } = tail.mesh.geometry, { position, draftPlace } = attributes, chest = details.geometry.attributes;
    const faces = index.array.subarray(0, shells.find(({ mesh }) => mesh === tail.mesh)?.faces ?? index.count), lay = onFront(attributes, faces);
    for (const s of [1, -1]) {
      const above = bandAt(details, s), below = bandAt(tail.mesh, s);
      if (!above || !below) continue;
      const { own, first, last } = below, over = i => smoothstep(position.getY(i), belt - .13 * scale, belt), free = (at, list) => min(...list.map(i => s * at.getX(i)));
      if (draftPlace) {
        const far = free(chest.draftPlace, above.last) - free(draftPlace, last);
        for (const i of own) draftPlace.setX(i, draftPlace.getX(i) + s * over(i) * far);
      }
      const low = min(...own.map(i => position.getY(i))), edge = edgeOf({ index: { array: faces }, attributes }, s, belt, low);
      const even = y => [-1, -.5, 0, .5, 1].reduce((sum, d) => sum + edge(y + d * clamp(min(belt - y, y - low), 0, .03)) / 5, 0), past = even(belt) - free(chest.position, above.last);
      for (const i of own) {
        const u = (i - first) % (knitBand + 1) / knitBand, from = even(position.getY(i));
        if (isFinite(from)) lay(i, s, from, .037 * u - lerp(.0015, past, over(i)), .0035 + .0015 * sin(PI * u));
      }
      // It is too stiff for the small turns of the edge.
      const row = knitBand + 1;
      for (let pass = 0; pass < 8; pass++) for (const at of [position, attributes.normal]) {
        const was = at.array.slice(3 * first, 3 * (first + own.length));
        for (let k = 3 * row; k < was.length - 3 * row; k++) at.array[3 * first + k] = (was[k - 3 * row] + 2 * was[k] + was[k + 3 * row]) / 4;
      }
    }
  }
  for (const { mesh, details, tail } of levels) {
    hang(mesh.geometry);
    if (details) hang(details.geometry, details.userData.sides);
    if (foot !== null) continue;
    if (tail) {
      const cuts = hang(tail.mesh.geometry, tail.sides);
      join({ mesh, details, tail });
      if (settleBand && details) {
        layBand(details, tail);
        meetBands({ details, tail });
      }
      tail.parted(cuts);
    }
    mesh.userData.open = true;
  }
  // The coat as it hangs now, for whatever is worn beneath.
  const face = points.flatMap((p, n) => n % (cols + 1) === cols ? [] : [0, .25, .5, .75].flatMap(t => p.clone().lerp(points[n + 1], t).toArray()));
  const shape = reach([{ points: face, arms: new Uint8Array(face.length / 3) }], { ...place, pick: 0 });
  const profile = (meshes, pick) => reach(meshes.map(mesh => ({ points: fittedPositions(mesh), arms: sleeves(figure, mesh.geometry) })), { ...place, pick });
  // Around the armhole and on the shoulder the coat has no one distance from the axis.
  const hole = [], { position: sewn, normal: facing } = fine.mesh.geometry.attributes;
  sleeves(figure, fine.mesh.geometry).forEach((arm, i) => {
    if (arm > .01 && arm < .95 || sewn.getY(i) > shoulder.y - .06 && abs(sewn.getX(i)) > .05 && arm < .95) hole.push([sewn.getX(i), sewn.getY(i), sewn.getZ(i), facing.getX(i), facing.getY(i), facing.getZ(i)]);
  });
  let laid = wall, shown = null;
  // Where the closed front is at a height.
  const seam = y => { const v = clamp((top - y) / pitch, 0, rows), r = min(rows - 1, floor(v)); return rest[r * (cols + 1)].clone().lerp(rest[(r + 1) * (cols + 1)], v - r).setX(line(y)); };
  // The edge of one front in a net, the wearer's left as 1 and right as -1.
  const rimOf = ({ points }, side, y) => { const v = clamp((top - y) / pitch, 0, rows), r = min(rows - 1, floor(v)), c = side > 0 ? 0 : cols; return points[r * (cols + 1) + c].clone().lerp(points[(r + 1) * (cols + 1) + c], v - r); };
  // For hands that do them up: `open` is the net of cloth as it hangs, `fall(foot)` that fastened below a height, and `lay` puts a piece there.
  if (foot === null) fronts.set(figure, { pieces, open: now, fall, lay, seam, edge: rimOf, top, hem });
  return {
    hem,
    // Once what is beneath has been pressed: how far round one can look at it through
    // the gap, by height and side, from up to 68° to either side, or could with the
    // fronts standing off 5 cm further. The wearer hides what lies behind the plane
    // that touches there.
    settle(meshes) {
      laid = profile(meshes, 2);
      const reached = rims.map((pair, r) => pair.map((rim, k) => {
        const y = height(r), s = k ? -1 : 1, from = rim.x + s * (edge ? edge(y) : 0);
        let turn = 0;
        for (; turn < PI / 2; turn += .04) {
          const d = laid(s * turn, y), x = d * sin(turn), z = axis + d * cos(turn), bend = (laid(s * (turn + .15), y) - laid(s * (turn - .15), y)) / .3;
          const across = x - s * from, out = rim.z + .05 - z;
          if (across > 0 && (across > 2.5 * out || out * (d * cos(turn) + bend * sin(turn)) < across * (d * sin(turn) - bend * cos(turn)))) break;
        }
        return turn;
      }));
      // The arms move the coat up and down.
      shown = reached.map((_, r) => [0, 1].map(k => .06 + max(...reached.slice(max(0, r - 3), r + 4).map(pair => pair[k]))));
    },
    seen({ x, y, z }) {
      const turn = atan2(x, z - axis), v = clamp((top - y) / pitch, 0, rows), r = min(rows - 1, floor(v)), k = Number(x < 0);
      return abs(turn) < lerp(shown[r][k], shown[r + 1][k], v - r);
    },
    profile,
    // How far a point lies inside the coat from the edges of the gap.
    inside({ x, y, z }) {
      if (z < axis) return .2;
      const [left, right] = gaps[clamp(round((top - y) / pitch), 0, rows)];
      return (x > 0 ? x - left : right - x) - (edge ? edge(y) : 0);
    },
    // Draw a point in to within this distance of the coat over it. What is sewn to a
    // `base` goes along with that and keeps its relief as far as there is room.
    press(p, room, share, base) {
      const z = p.z - axis, d = hypot(p.x, z), turn = atan2(p.x, z), coat = shape(turn, p.y), under = base ? min(d, base(turn, p.y)) : d;
      const to = lerp(d, within(d - under + within(under, coat - room), coat - room + (base ? .007 : 0), base ? .004 : .012), share) / d;
      p.set(p.x * to, p.y, axis + z * to);
    },
    // Take a point there in under the cloth nearest to it.
    tuck(p, room) {
      let near = Infinity, sum = 0, off = 0;
      const away = ([x, y, z]) => (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2;
      for (const at of hole) near = min(near, away(at));
      n.setScalar(0);
      for (const at of hole) {
        const w = Math.exp((near - away(at)) / .012 ** 2);
        if (w < .01) continue;
        const [x, y, z, a, b, c] = at;
        sum += w;
        off += w * ((p.x - x) * a + (p.y - y) * b + (p.z - z) * c);
        n.x += w * a; n.y += w * b; n.z += w * c;
      }
      return sum ? p.addScaledVector(n.normalize(), min(0, -room - off / sum)) : p;
    },
  };
}

// Whatever would reach past a limit is squeezed into the last bit of cloth
// before it, and keeps its order.
export const within = (d, limit, soft = .012) => d < limit - soft ? d : limit - soft * Math.exp((limit - soft - d) / soft);

// How far the skin that is drawn around the neck reaches from its axis at a turn
// and height, and 0 where none is.
function shownNeck(figure, neck) {
  const far = new Map(), turns = 48, row = .008, key = (c, r) => (c + turns) % turns + turns * r;
  for (const mesh of figure.lod[0]) if (mesh.material.name === 'Human_skin') {
    const points = fittedPositions(mesh), arm = armTest(figure, mesh);
    for (const i of new Set(mesh.geometry.index.array)) {
      const x = points[3 * i], y = points[3 * i + 1], z = points[3 * i + 2] - neck.z;
      if (abs(y - neck.y) > .16 || arm(i)) continue;
      const c = round(atan2(x, z) / (2 * PI) * turns), r = round((y - neck.y) / row) + 100;
      for (const [a, b, own] of [[c, r, 1], [c - 1, r], [c + 1, r], [c, r - 1], [c, r + 1]]) {
        const cell = far.get(key(a, b));
        // A cell without skin of its own takes that of its neighbours.
        if (own ? !cell?.own || cell.d < hypot(x, z) : !cell?.own && !(cell?.d >= hypot(x, z))) far.set(key(a, b), { d: hypot(x, z), own });
      }
    }
  }
  return (turn, y) => {
    const u = turn / (2 * PI) * turns, v = (y - neck.y) / row + 100, c = floor(u), r = floor(v);
    let sum = 0, total = 0;
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const cell = far.get(key(c + a, r + b)), w = (a ? u - c : 1 - u + c) * (b ? v - r : 1 - v + r);
      if (cell) { sum += w * cell.d; total += w; }
    }
    return total ? sum / total : 0;
  };
}

// Whether what is beneath ends under the edge of the coat beside and behind the
// neck: `sunk` is 1 there then. A collar that rises too little to show whole, or from
// too far down, is turned in. `turnedIn` tells which points belong to it.
function sunken(meshes, neck, rim) {
  const turns = 24, at = new Vector3(), over = [0, 1].map(() => new Float64Array(turns).fill(-Infinity));
  // The collar begins in front, at the foot of the neckline.
  let foot = -Infinity;
  for (const { geometry: { index, attributes: { position } }, userData: { coatInsert } } of meshes) for (const i of new Set(index.array)) {
    at.fromBufferAttribute(position, i);
    const x = at.x, z = at.z - neck.z, c = (round(atan2(x, z) / (2 * PI) * turns) + turns) % turns;
    if (hypot(x, z) < .14) for (const high of coatInsert ? [over[1]] : over) high[c] = max(high[c], at.y - rim(c / turns * 2 * PI, 0, 0).y);
    if (!coatInsert && z > 0 && abs(x) < .006) foot = max(foot, at.y);
  }
  const [neckline, all] = over.map(high => high.slice(4, -3).sort());
  if (neckline[8] > -.006 && all[4] > .0005) return { sunk: () => 0, turnedIn: () => false };
  return {
    sunk: turn => smoothstep(abs(turn), .6, .8),
    turnedIn: ({ x, y, z }) => y > foot - .005 && hypot(x, z - neck.z) < .20,
  };
}

// How far a place is from the nearest of some points, up to 12 cm.
function nearTo(position, chosen) {
  const cell = .02, cells = new Map(), key = (x, y, z) => round(x / cell) + 64 * (round(y / cell) + 256 * round(z / cell));
  for (let i = 0; i < position.count; i++) if (chosen(i)) cells.set(key(position.getX(i), position.getY(i), position.getZ(i)), [position.getX(i), position.getY(i), position.getZ(i)]);
  const points = [...cells.values()];
  return p => {
    let far = .0144;
    for (const [x, y, z] of points) far = min(far, (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2);
    return sqrt(far);
  };
}

// Part the fronts over the top beneath, press that flat under them and leave
// out what they keep covered.
export function wearOpen(figure, levels, { options, open, spec, belt, neck, shoulder, top, rim }) {
  const { line, edge, settleBand } = spec.fastening, sy = (neck.y - belt) / .47, sx = shoulder.x / .18;
  const beneath = level => figure.lod[level].filter(m => m.material.name === 'Garment_top');
  const { inside, seen, settle, profile, press, tuck, hem } = hangOpen(figure, levels, { foot: open < 1 ? top - open * (top - belt) : null, top, belt, shoulder, settleBand, upright: options.collar === 'up', line: y => sx * line((y - belt) / sy, overlapSide({ figure, options })), edge: edge && (y => sx * edge((y - belt) / sy)),
    beneath: [...figure.lod[0].filter(m => ['Human_skin', 'Garment_bottom'].includes(m.material.name)), ...beneath(0)] });
  const p = new Vector3(), q = new Vector3(), r = new Vector3(), undo = [], bare = shownNeck(figure, neck);
  const shells = beneath(0).filter(mesh => !mesh.userData.coatInsert), base = profile(shells, 0), { sunk, turnedIn } = sunken(beneath(0), neck, rim);
  // Raised arms draw a long coat up over the hips. Under the hem of a short one the top
  // comes out as it is, over the trousers.
  const low = max(belt - .05, min(belt + .02, hem + .05));
  for (const level of [0, 1]) for (const mesh of beneath(level)) {
    // The shell lies further in than the collar and the pockets that are sewn to it.
    const arm = sleeves(figure, mesh.geometry), { position } = mesh.geometry.attributes, layer = mesh.userData.coatInsert ? 0 : .003, besideHole = nearTo(position, i => arm[i] > .13 && arm[i] < .6);
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      // It begins in the gap: arms held out in front draw the edge of the coat over that.
      const share = MathUtils.smoothstep(inside(p), edge ? -.035 : -.030, edge ? -.012 : -.010) * MathUtils.smoothstep(p.y, low, low + .06);
      if (!share || arm[i] > .9) continue;
      const far = hypot(p.x, p.z - neck.z);
      const above = MathUtils.smoothstep(p.y, top - .02, top + .01);
      // Deeper in it lies further back, so that it stays under a coat that moves. Someone
      // beside the wearer looks a hand's breadth in past the edge of a front: most of the way
      // back begins there, or they would look past the top at the lining. Near the shoulder a
      // raised arm draws the layers together, and it goes back at once.
      const quick = MathUtils.smoothstep(inside(p), -.002, MathUtils.lerp(.055, .035, MathUtils.smoothstep(p.y, shoulder.y - .18, shoulder.y - .08)));
      const deep = .036 * lerp(MathUtils.smoothstep(inside(p), .07, .13), quick, lerp(.25, 1, MathUtils.smoothstep(p.y, shoulder.y - .20, shoulder.y - .12)));
      // A raised arm draws the inner layer forward near the shoulder.
      const shoulderRoom = .026 * MathUtils.smoothstep(p.y, shoulder.y - .28, shoulder.y - .16);
      // At the armhole it stays right under the coat, or the top would tear open there; so deep
      // because a raised arm drapes the two layers differently.
      const hole = smoothstep(arm[i], .02, .25);
      // From there it goes back over a hand's breadth. A ledge below the armhole would
      // show in the gap, with the lining of the coat under it.
      const room = lerp((edge ? .019 : .017) + deep + shoulderRoom, .034, 1 - smoothstep(besideHole(p), 0, .10));
      if (hole) tuck(q.copy(p), .034 + layer);
      if (above < 1) press(p, room + layer, share * (1 - above), layer ? null : base);
      if (above) {
        // Around the neck it goes in under the edge of the coat, and a collar rises
        // out of that. Where the neckline is wider than that of the coat, it goes down
        // under the coat, or it would crumple beside the neck.
        for (let pass = sunk(atan2(p.x, p.z - neck.z)) ? 3 : 0; pass >= 0; pass--) {
          const z = p.z - neck.z, d = hypot(p.x, z), turn = atan2(p.x, z), seam = rim(turn, 0, 0), under = seam.y - p.y;
          // How far out the coat lies there. It passes its edge upright, for a wide face
          // would cut across a bend, and runs down the chest or out to the shoulder.
          const fall = lerp(.3, 1.6, smoothstep(abs(turn), .4, 1.2)), edgeAt = hypot(seam.x, seam.z - neck.z) + (under < 0 ? -.8 : fall) * (under - clamp(under, -.008, .008));
          // It keeps between that and the skin, which an open collar shows far down in front.
          const low = .070 * smoothstep(cos(turn), .5, .85), least = bare(turn, p.y) * (1 - smoothstep(under, .008 + low, .018 + low)) + .002;
          // Raised arms draw the coat in beside the neck, and it takes a collar along unless that lies close there.
          const near = lerp(.008, .001, smoothstep(under, -.004, .006) * (1 - smoothstep(cos(turn), .45, .7)));
          const limit = max(min(edgeAt - .002, least + near), edgeAt - .006 - deep * smoothstep(under, -.002, .014) - 1.5 * shoulderRoom * smoothstep(under, .015, .040)) - .7 * layer;
          const over = (pass ? max(0, d - limit) * sunk(turn) : d - within(d, limit, clamp(limit - least, .002, .012))) * share * above * smoothstep(under, -.045, -.022);
          const down = pass && fall, to = 1 - over / (1 + down * down) / d;
          p.set(p.x * to, p.y - down * over / (1 + down * down), neck.z + z * to);
        }
      }
      // The chest that an open neck leaves bare stays beneath the cloth around it.
      const slope = smoothstep(p.y, shoulder.y - .04, shoulder.y) * smoothstep(abs(p.x), .05, .08) * (1 - above) * (1 - hole);
      if (slope) p.lerp(tuck(r.copy(p), .024 + layer), slope * share);
      const z = p.z - neck.z, d = hypot(p.x, z), turn = atan2(p.x, z), least = min(far, bare(turn, p.y) + .004), front = smoothstep(cos(turn), .4, .65);
      if (layer && d < least && front) p.set(p.x * lerp(1, least / d, front), p.y, neck.z + z * lerp(1, least / d, front));
      if (hole) p.lerp(q, hole * share);
      position.setXYZ(i, p.x, p.y, p.z);
    }
  }
  settle(beneath(0));
  for (const level of [0, 1]) for (const mesh of beneath(level)) {
    const arm = sleeves(figure, mesh.geometry), { position } = mesh.geometry.attributes;
    undo.push(hideCovered(mesh, i => {
      p.fromBufferAttribute(position, i);
      // A sleeve would come through that of the coat.
      if (arm[i] > .35) return true;
      if (mesh.userData.coatInsert && turnedIn(p)) return true;
      // The arms move the coat, and the top must not end in the gap then either.
      return p.y > Math.min(belt, hem) + .06 && p.y < rim(Math.atan2(p.x, p.z - neck.z), 0, 0).y - .015 && !seen(p);
    }));
  }
  return undo;
}

// The facing behind an open edge: how far in from it, and how deep below the cloth. It
// lies deepest in its middle, where the hollow over a full chest would bring it out.
const facing = [[.010, -.0040], [.018, -.0058], [.026, -.0064], [.034, -.0058], [.041, -.0036]];

// Each open front keeps its tape and its teeth. The slider rests at the foot.
export function openZip({ grid, face, band, on, trim, main, steps, open, fine, figure, options }, [x, y], [X, Y], metal, pull) {
  if (open < 1) [x, y] = [lerp(X, x, open), lerp(Y, y, open)];
  const dx = X - x, dy = Y - y, length = Math.hypot(dx, dy), rows = Math.ceil(length / (fine ? .00225 : .007));
  const at = (across, up, lift) => face(x + (dx * up + dy * across) / length, y + (dy * up - dx * across) / length, lift);
  for (const side of [-1, 1]) on(side, () => {
    const inner = side === overlapSide({ figure, options });
    const phase = v => (Math.round(v * rows) % 2 ? 1 : -1) * side;
    const width = [-.0004, .0028, .0033, .0040, .0100];
    grid(4, rows, (u, v) => {
      const k = Math.round(4 * u), tooth = phase(v) > 0;
      return at(side * (k ? width[k] : tooth ? -.0007 : .0011), length * v, k < 2 ? tooth ? .0071 : .0057 : .004);
    }, (u, v) => u < .3 ? shade(metal, phase(v) > 0 ? 1.06 : .6) : trim, { metalness: u => u < .3 ? .78 : 0 });
    // The edge turns in to a facing.
    const back = [[.0006, .0052], [.0004, .001], [.001, -.0030], ...facing], last = back.length - 1;
    grid(last, steps(length), (u, v) => at(side * back[Math.round(last * u)][0], length * v, back[Math.round(last * u)][1]),
      u => u * last < 2.5 ? trim : shade(main, .7), { under: true });
    if (!inner || open < 1) return;
    grid(6, 5, (u, v) => {
      const span = .0105 + .0035 * MathUtils.smoothstep(v, .4, .94);
      return at(side * .001 + (u - .5) * span, .002 + .015 * v, .007 + .0038 * Math.sin(Math.PI * u) ** .42);
    }, metal, { metalness: .8 });
    if (!band) return;
    const loop = [[-.003, .006], [-.004, -.008], [-.004, -.014], [.004, -.014], [.004, -.008], [.003, .006]];
    band(loop.map(([a, d]) => at(side * .001 + a, .006 + d, .0125)), .0016, pull, { metalness: metal === pull ? .77 : .24 });
  });
}

// One button front turns in to a facing, the other carries on under it.
export function openButtons({ grid, face, on, steps, sy, figure, options }, edge, reach, [low, top], dye) {
  const hand = overlapSide({ figure, options });
  const run = (outline, dyes) => grid(outline.length - 1, steps((top - low) * sy), (u, v) => {
    const [x, h] = outline[Math.round(u * (outline.length - 1))];
    return face(hand * (x - edge), lerp(low, top, v), h);
  }, u => dyes[Math.round(u * (outline.length - 1))]);
  const inside = shade(dye, .7), rim = shade(dye, .85);
  on(hand, () => run([[0, .0048], [-.0006, .001], [.0006, -.003], ...facing], [dye, rim, ...Array(1 + facing.length).fill(inside)]));
  on(-hand, () => run([[-.0015, .0012], [.010, .0024], [.5 * reach + .004, .0024], [reach - .001, .0024], [reach, .0006], [reach - .001, -.0014], [.5 * reach, -.0015], [-.0015, -.0016]], [dye, dye, dye, dye, rim, inside, inside, inside]));
}

// An unfastened cardigan keeps both bands, with the buttons on one side.
export function openCardigan(ctx, rib, count, { top, low, foot }) {
  const { open, belt, neck } = ctx;
  const { undone } = details(ctx), hand = overlapSide(ctx), sy = (neck.y - belt) / .47, above = clamp(Math.round(count * open), 1, count);
  if (open < 1) buttonBand(ctx, { ...rib, top: foot, bottom: low, count: Math.max(2, count - above) });
  undone(rib.width / 2, rib.width, [(foot - belt) / sy, (top - belt) / sy], ctx.trim);
  ctx.on(hand, () => buttonBand(ctx, { ...rib, top, bottom: foot, count: Math.max(2, above), buttons: false }));
  ctx.on(-hand, () => buttonBand(ctx, { ...rib, top, bottom: foot, count: Math.max(2, above), slits: false }));
}

// The zip of a front that comes undone, on the chest and on through the hem.
const steel = new Color('#adbcc3');
export function frontZip(ctx, top) {
  const { belt, neck } = ctx, sy = (neck.y - belt) / .47;
  details({ ...ctx, trim: ctx.main.clone().multiplyScalar(.45) }).closure([0, .007], [0, (top - belt) / sy], steel);
}
export function hemZip(ctx) {
  const { belt, neck, length } = ctx, sy = (neck.y - belt) / .47;
  details({ ...ctx, trim: ctx.main.clone().multiplyScalar(.45), open: Math.floor(ctx.open) }).closure([0, (.003 - length) / sy], [0, .007], steel);
}
