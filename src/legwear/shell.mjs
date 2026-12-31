import { BufferGeometry, Float32BufferAttribute, MathUtils, Uint16BufferAttribute, Vector3 } from 'three';
import { fittedPositions, skinBlender } from '../garment.mjs';
import { plain } from '../geometry.mjs';
import { armTest } from '../wardrobe/patterns.mjs';
import { leanInFold } from './lean.mjs';

const { lerp, smoothstep } = MathUtils;
const hump = (value, peak, width) => 1 - smoothstep(Math.abs(value - peak), 0, width);
function slope(value, peak, width) {
  const t = Math.min(1, Math.abs(value - peak) / width);
  return -6 * t * (1 - t) * Math.sign(value - peak) / width;
}

// Cross-sections of the outer garment at the welt. A radial segment from the
// leg to the outer cloth tests a loose skirt as well as a close-fitting trouser.
export function bandCover(meshes, height) {
  const slices = meshes.flatMap(({ geometry: { attributes: { position }, index } }) => {
    const lines = [], corner = k => index ? index.getX(k) : k;
    for (let k = 0; k < (index?.count ?? position.count); k += 3) {
      const ends = [];
      for (let j = 0; j < 3; j++) {
        const a = corner(k + j), b = corner(k + (j + 1) % 3);
        const ay = position.getY(a), by = position.getY(b);
        if ((ay < height) === (by < height)) continue;
        const t = (height - ay) / (by - ay);
        ends.push(lerp(position.getX(a), position.getX(b), t), lerp(position.getZ(a), position.getZ(b), t));
      }
      if (ends.length === 4) lines.push(ends);
    }
    return lines;
  });
  return (p, centre) => {
    const x = p.x - centre.x, z = p.z - centre.z, radius = Math.hypot(x, z);
    if (radius < .001) return false;
    return slices.some(([ax, az, bx, bz]) => {
      const u = bx - ax, v = bz - az, det = x * v - z * u;
      if (Math.abs(det) < 1e-8) return false;
      const dx = ax - centre.x, dz = az - centre.z;
      const t = (dx * v - dz * u) / det, s = (dx * z - dz * x) / det;
      return s >= 0 && s <= 1 && t >= 1 - .004 / radius && t <= 1 + .30 / radius;
    });
  };
}

// How far the elastic of a stocking raises the skin above it, and presses it in below its edge.
export const reliefOf = depth => .00155 * hump(depth, .007, .013) - .00165 * hump(depth, -.005, .012);
function reliefAt(p, leg, outer) {
  const depth = leg.level(p) - leg.top;
  return Math.abs(depth) > .027 || outer[leg.side]?.(p, leg.centre) ? 0 : reliefOf(depth);
}

function clothGeometry(points, normals, triangles, body, legs, pattern, outer, shown, tucked, hasNails) {
  const position = [], joints = [], weights = [], colors = [], welt = [], radial = [], rolls = [], faces = [], made = new Map();
  const seat = ['seat_l', 'seat_r'].flatMap(name => {
    const target = body.morphTargetDictionary?.[name];
    return target === undefined ? [] : [{ target, source: body.geometry.morphAttributes.position[target], delta: [] }];
  });
  const skin = skinBlender(body.geometry.attributes);
  const p = new Vector3(), q = new Vector3(), n = new Vector3();
  const shoeStitches = [], cuts = [];
  function vertex(a, b, y, leg) {
    const key = a === b ? a : a + '/' + b + '/' + y;
    if (made.has(key)) return made.get(key);
    const t = a === b ? 0 : (y - leg.level(p.fromArray(points, 3 * a))) / (leg.level(q.fromArray(points, 3 * b)) - leg.level(p));
    p.fromArray(points, 3 * a).lerp(q.fromArray(points, 3 * b), t);
    n.fromArray(normals, 3 * a);
    // A stitch that leans out of a fold stands further off.
    const far = lerp(n.length(), q.fromArray(normals, 3 * b).length(), t);
    n.lerp(q, t).setLength(far);
    const { hip, knee, ankle } = leg, toward = p.y > knee.y ? hip : ankle;
    q.copy(knee).lerp(toward, MathUtils.clamp((p.y - knee.y) / (toward.y - knee.y), 0, 1));
    const trunk = smoothstep(p.y, hip.y - .045, hip.y + .025);
    radial.push(p.x - lerp(q.x, 0, trunk), p.z - q.z);
    const high = leg.level(p), depth = leg.top - high, width = pattern.band;
    const weltWeight = Math.max(width ? 1 - smoothstep(depth, width - .001, width + .002) : 0,
      pattern.footless ? .72 * (1 - smoothstep(high - leg.hem, .007, .019)) : 0);
    // A rolled selvage catches a narrow strip of light along the elastic.
    const roll = width && !outer[leg.side]?.(p, leg.centre)
      ? .00075 * hump(depth, .0015, .004) + .00035 * hump(depth, width - .001, .0025) : 0;
    const foot = 1 - smoothstep(p.y, ankle.y - .025, ankle.y + .015);
    const clearance = lerp(.00038, hasNails ? .0023 : .00055, foot);
    // Large triangles carry the raised skin above the edge down into the band.
    const raised = pattern.compress ? lerp(reliefAt(q.fromArray(points, 3 * a), leg, outer), reliefAt(q.fromArray(points, 3 * b), leg, outer), t) : 0;
    p.addScaledVector(n, Math.max(clearance + roll, raised + .0002));
    if (tucked) p.add(q.fromArray(tucked, 3 * a).multiplyScalar(1 - t)).add(q.fromArray(tucked, 3 * b).multiplyScalar(t));
    position.push(p.x, p.y, p.z);
    rolls.push(roll);
    for (const { source, delta } of seat) {
      p.fromBufferAttribute(source, a).lerp(q.fromBufferAttribute(source, b), t);
      delta.push(p.x, p.y, p.z);
    }
    const binding = hump(depth, .0015, .0025) + hump(depth, width - .001, .0025);
    const shade = 1 - (.13 + .09 * binding) * weltWeight;
    colors.push(shade, shade, shade, 1);
    welt.push(weltWeight);
    const blend = skin(a === b ? [[a, 1]] : [[a, 1 - t], [b, t]]);
    for (let j = 0; j < 4; j++) {
      joints.push(blend[j]?.[0] ?? 0);
      weights.push(blend[j]?.[1] ?? 0);
    }
    const i = made.size;
    if (a !== b) cuts.push({ i, a, b, t });
    if (y < ankle.y + .17) shoeStitches.push({ i, a, b, t });
    made.set(key, i);
    return i;
  }

  const ring = [];
  function panel(ids, heights, low, high, leg) {
    ring.length = 0;
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3, a = ids[i], b = ids[j], ay = heights[i], by = heights[j];
      if (ay >= low && ay <= high) ring.push(vertex(a, a, ay, leg));
      const cross = y => {
        if (y > Math.min(ay, by) && y < Math.max(ay, by)) ring.push(vertex(Math.min(a, b), Math.max(a, b), y, leg));
      };
      if (ay < by) { cross(low); cross(high); }
      else { cross(high); cross(low); }
    }
    for (let i = 2; i < ring.length; i++) faces.push(ring[0], ring[i - 1], ring[i]);
  }

  const onArm = armTest({ skeleton: body.skeleton }, body);
  let covered = false;
  for (let k = 0; k < triangles.length; k += 3) {
    const a = triangles[k], b = triangles[k + 1], c = triangles[k + 2];
    const leg = legs[points[3 * a] + points[3 * b] + points[3 * c] >= 0 ? 0 : 1];
    const heights = [a, b, c].map(i => leg.level(p.fromArray(points, 3 * i)));
    const low = Math.min(...heights), high = Math.max(...heights);
    if (low >= leg.top || high <= leg.hem || onArm(a) || onArm(b) || onArm(c)) continue;
    if (!shown(a, b, c, high < leg.ankle.y + .072, low)) { covered = true; continue; }
    const ids = [a, b, c];
    for (let j = 1; j < leg.rows.length; j++) {
      const from = leg.rows[j - 1], to = leg.rows[j];
      if (high > from && low < to) panel(ids, heights, from, to, leg);
    }
  }
  // Long trousers may cover all of a pair of leggings.
  if (!faces.length && covered) return null;
  if (!faces.length) throw new RangeError('Legwear covers no part of the body');
  const geometry = new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute(position, 3))
    .setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4))
    .setAttribute('skinWeight', new Float32BufferAttribute(weights, 4))
    .setAttribute('color', new Float32BufferAttribute(colors, 4))
    .setAttribute('uv', new Float32BufferAttribute(radial, 2))
    .setAttribute('hosieryRoll', new Float32BufferAttribute(rolls, 1))
    .setIndex(faces);
  geometry.computeVertexNormals();
  const bind = seat.length && geometry.attributes.position.array.slice(), influence = seat.map(() => NaN);
  const fit = [], restored = [], pointsOf = geometry.attributes.position;
  return { geometry, welt, made, cuts, shapeSeat() {
    if (!seat.some(({ target }, j) => influence[j] !== body.morphTargetInfluences[target])) return;
    const { position } = geometry.attributes;
    position.array.set(bind);
    for (const [j, { target, delta }] of seat.entries()) {
      const by = influence[j] = body.morphTargetInfluences[target];
      if (by) for (let k = 0; k < bind.length; k++) position.array[k] += by * delta[k];
    }
    return true;
  }, readFootFit(before, after) {
    fit.length = 0;
    if (!after) return;
    const change = (vertex, c) => after.getComponent(vertex, c) - before.getComponent(vertex, c);
    for (const { i, a, b, t } of shoeStitches) {
      p.set(...[0, 1, 2].map(c => lerp(change(a, c), change(b, c), t)));
      if (p.lengthSq()) fit.push({ i, offset: p.clone() });
    }
  }, deformFeet() {
    for (const { i, offset } of fit) {
      p.fromBufferAttribute(pointsOf, i);
      restored.push({ i, point: p.clone() });
      p.add(offset);
      pointsOf.setXYZ(i, p.x, p.y, p.z);
    }
    return restored.length > 0;
  }, restoreFeet() {
    const moved = restored.length > 0;
    for (const { i, point } of restored) pointsOf.setXYZ(i, point.x, point.y, point.z);
    restored.length = 0;
    return moved;
  } };
}

// How far down from the waist a skirt is sewn to the hips.
const YOKE = .12;

// How far the skin at the edge of what clothes cover is drawn in under them.
function tuckOf({ attributes: { position }, userData: { fullPosition } }, ids) {
  if (!fullPosition || fullPosition === position) return null;
  const out = new Float32Array(3 * ids.length), way = new Vector3(), was = new Vector3();
  ids.forEach((at, i) => {
    way.fromBufferAttribute(position, i).sub(was.fromBufferAttribute(fullPosition, i));
    // Only one of the copies on a seam of the texture may be at the edge.
    if (way.lengthSq() > was.fromArray(out, 3 * at).lengthSq()) way.toArray(out, 3 * at);
  });
  return out;
}

// The hem of a top can end a little above the last face left out behind it. The knit goes on behind
// that hem, drawn in as far as the skin beside it is.
const behindHem = .012;
function drawIn(tucked, fitted, normals, hem) {
  for (let i = 0; i < tucked.length; i += 3) {
    const above = fitted[i + 1] - hem;
    if (above > 0 && above < .1 && !tucked[i] && !tucked[i + 1] && !tucked[i + 2]) for (let j = 0; j < 3; j++) tucked[i + j] = -.5 * above * normals[i + j];
  }
}

export function fittedShell(body, pattern, legs, bottoms, { shod, hasNails, bent, balls, under }) {
  const { geometry } = body, fitted = fittedPositions(body);
  // Skirts stand off the legs, and show more of them on a seat and on the floor. Only their yoke lies on the hips,
  // where nobody ever looks in.
  const clad = under !== undefined || bottoms.some(({ userData }) => !userData.hangs), yoke = bottoms.length && !clad ? legs[0].waist - YOKE : Infinity;
  const triangles = (geometry.userData.fullIndex ?? geometry.index).array;
  const { normal } = geometry.attributes;
  const weld = new Map(), ids = new Uint32Array(fitted.length / 3), normals = new Float32Array(fitted.length);
  for (let i = 0; i < ids.length; i++) {
    const key = [0, 1, 2].map(j => Math.round(fitted[3 * i + j] * 1e6)).join('/');
    if (!weld.has(key)) weld.set(key, i);
    const at = ids[i] = weld.get(key);
    for (let j = 0; j < 3; j++) normals[3 * at + j] += normal.getComponent(i, j);
  }
  const n = new Vector3();
  for (const i of weld.values()) n.fromArray(normals, 3 * i).normalize().toArray(normals, 3 * i);
  const outer = legs.map(({ top }) => pattern.compress ? bandCover(bottoms, top) : null);
  const bare = shod || clad || bottoms.length ? new Set(Array.from({ length: geometry.index.count / 3 }, (_, k) => {
    const face = geometry.index.array.subarray(3 * k, 3 * k + 3);
    return Array.from(face, i => ids[i]).join('/');
  })) : null;
  // Clothes leave out the skin that nobody sees under them, and may lie a little inside it there. The knit of
  // legwear ends with the skin, or it would come through them.
  const shown = (a, b, c, low, high) => !(low ? shod : clad || high > yoke) || bare.has(a + '/' + b + '/' + c) || Math.min(fitted[3 * a + 1], fitted[3 * b + 1], fitted[3 * c + 1]) < under + behindHem && !low;
  const faces = triangles.map(i => ids[i]), [{ hip, knee }] = legs;
  const ways = leanInFold(fitted, normals, faces, geometry.attributes, { bent, balls, hip: pattern.top ? Infinity : hip.y, reach: .5 * (hip.y - knee.y) });
  const tucked = clad && tuckOf(geometry, ids);
  if (tucked && under) drawIn(tucked, fitted, normals, under);
  const cloth = clothGeometry(fitted, ways, faces, body, legs, pattern, outer, shown, tucked, hasNails);
  if (!cloth) return null;
  const { made, ...shell } = cloth;
  const stitches = Int32Array.from(ids, i => made.get(i) ?? -1);
  return { ...shell, fitted, normals, ids, outer, stitches };
}

export function compressBand(body, { fitted, normals, ids, outer }, legs) {
  const p = new Vector3(), n = new Vector3(), shade = new Vector3(), tangent = new Vector3();
  const { position, normal } = body.geometry.attributes;
  const onArm = armTest({ skeleton: body.skeleton }, body);
  let moved, turned;
  for (let i = 0; i < position.count; i++) {
    p.fromArray(fitted, 3 * i);
    const leg = legs[p.x >= 0 ? 0 : 1], depth = leg.level(p) - leg.top, lift = reliefAt(p, leg, outer);
    if (!lift || onArm(i)) continue;
    moved ??= new Float32Array(plain(position));
    turned ??= new Float32Array(plain(normal));
    n.fromArray(normals, 3 * ids[i]);
    for (let j = 0; j < 3; j++) moved[3 * i + j] += lift * n.getComponent(j);
    const tilt = .00155 * slope(depth, .007, .013) - .00165 * slope(depth, -.005, .012);
    tangent.set(0, 1, 0).addScaledVector(n, -n.y);
    shade.fromBufferAttribute(normal, i).addScaledVector(tangent, -tilt).normalize().toArray(turned, 3 * i);
  }
  return moved && { position: new Float32BufferAttribute(moved, 3), normal: new Float32BufferAttribute(turned, 3) };
}
