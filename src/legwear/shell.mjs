import { BufferGeometry, Float32BufferAttribute, MathUtils, Uint16BufferAttribute, Vector3 } from 'three';
import { fittedPositions, skinBlender } from '../garment.mjs';
import { plain } from '../geometry.mjs';
import { armTest } from '../wardrobe/patterns.mjs';
import { toeBox } from './toes.mjs';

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

function clothGeometry(points, normals, triangles, body, legs, pattern, outer, exposed, nails, denier) {
  const position = [], joints = [], weights = [], colors = [], welt = [], radial = [], rolls = [], faces = [], made = new Map();
  const seat = ['seat_l', 'seat_r'].flatMap(name => {
    const target = body.morphTargetDictionary?.[name];
    return target === undefined ? [] : [{ target, source: body.geometry.morphAttributes.position[target], delta: [] }];
  });
  const skin = skinBlender(body.geometry.attributes);
  const toes = !pattern.footless && !exposed && denier >= 60 ? legs.map(leg => toeBox(body, leg, points, nails)) : [];
  const p = new Vector3(), q = new Vector3(), n = new Vector3();
  const shoeStitches = [];
  function vertex(a, b, y, leg, cut) {
    const key = a === b ? a : a + '/' + b + '/' + (cut ? 'toe' : y);
    if (made.has(key)) return made.get(key);
    const t = a === b ? 0 : cut ? (cut.cut - points[3 * a + 2]) / (points[3 * b + 2] - points[3 * a + 2])
      : (y - points[3 * a + 1]) / (points[3 * b + 1] - points[3 * a + 1]);
    p.fromArray(points, 3 * a).lerp(q.fromArray(points, 3 * b), t);
    n.fromArray(normals, 3 * a).lerp(q.fromArray(normals, 3 * b), t).normalize();
    const { hip, knee, ankle } = leg, toward = p.y > knee.y ? hip : ankle;
    q.copy(knee).lerp(toward, MathUtils.clamp((p.y - knee.y) / (toward.y - knee.y), 0, 1));
    const trunk = smoothstep(p.y, hip.y - .045, hip.y + .025);
    radial.push(p.x - lerp(q.x, 0, trunk), p.z - q.z);
    const depth = leg.top - p.y, width = pattern.band;
    const weltWeight = Math.max(width ? 1 - smoothstep(depth, width - .001, width + .002) : 0,
      pattern.footless ? .72 * (1 - smoothstep(p.y - leg.hem, .007, .019)) : 0);
    // A rolled selvage catches a narrow strip of light along the elastic.
    const roll = width && !outer[leg.side]?.(p, leg.centre)
      ? .00075 * hump(depth, .0015, .004) + .00035 * hump(depth, width - .001, .0025) : 0;
    const foot = 1 - smoothstep(p.y, ankle.y - .025, ankle.y + .015);
    const pocket = toes[leg.side];
    const reinforced = pocket && p.y < ankle.y ? smoothstep(p.z, pocket.cut - .020, pocket.cut + .018) : 0;
    if (pocket && p.y < ankle.y && p.z > pocket.cut - pocket.reach) pocket.instep.push({ i: made.size, normal: n.clone(), z: p.z });
    const clearance = lerp(.00038, pocket ? .0013 : nails ? .0023 : .00055, foot);
    position.push(...p.addScaledVector(n, clearance + roll).toArray());
    rolls.push(roll);
    for (const { source, delta } of seat) {
      p.fromBufferAttribute(source, a).lerp(q.fromBufferAttribute(source, b), t);
      delta.push(p.x, p.y, p.z);
    }
    const binding = hump(depth, .0015, .0025) + hump(depth, width - .001, .0025);
    const shade = 1 - (.13 + .09 * binding) * weltWeight;
    colors.push(shade, shade, shade, 1);
    welt.push(Math.max(weltWeight, reinforced));
    const blend = skin(a === b ? [[a, 1]] : [[a, 1 - t], [b, t]]);
    for (let j = 0; j < 4; j++) {
      joints.push(blend[j]?.[0] ?? 0);
      weights.push(blend[j]?.[1] ?? 0);
    }
    const i = made.size;
    if (cut || y < ankle.y + .17) shoeStitches.push({ i, a, b, t });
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
  for (let k = 0; k < triangles.length; k += 3) {
    const a = triangles[k], b = triangles[k + 1], c = triangles[k + 2];
    const heights = [points[3 * a + 1], points[3 * b + 1], points[3 * c + 1]];
    const low = Math.min(...heights), high = Math.max(...heights);
    const leg = legs[points[3 * a] + points[3 * b] + points[3 * c] >= 0 ? 0 : 1];
    if (low >= leg.top || high <= leg.hem || onArm(a) || onArm(b) || onArm(c)) continue;
    if (exposed && high < leg.ankle.y + .072 && !exposed.has(a + '/' + b + '/' + c)) continue;
    const ids = [a, b, c];
    const box = toes[leg.side];
    if (box && high < leg.ankle.y && ids.some(i => points[3 * i + 2] > box.cut)) {
      ring.length = 0;
      for (let j = 0; j < 3; j++) {
        const u = ids[j], v = ids[(j + 1) % 3], keep = points[3 * u + 2] <= box.cut;
        if (keep) ring.push(vertex(u, u, heights[j], leg));
        if (keep !== (points[3 * v + 2] <= box.cut)) {
          const i = vertex(Math.min(u, v), Math.max(u, v), null, leg, box);
          box.seam.add(i);
          ring.push(i);
        }
      }
      for (let i = 2; i < ring.length; i++) faces.push(ring[0], ring[i - 1], ring[i]);
      continue;
    }
    for (let j = 1; j < leg.rows.length; j++) {
      const from = leg.rows[j - 1], to = leg.rows[j];
      if (high > from && low < to) panel(ids, heights, from, to, leg);
    }
  }
  const caps = toes.flatMap((box, side) => {
    if (!box || box.seam.size < 3) return [];
    const first = position.length / 3;
    const cap = box.knit({ position, faces, stitch(joint, depth) {
      position.push(0, 0, 0);
      joints.push(joint, 0, 0, 0);
      weights.push(1, 0, 0, 0);
      colors.push(1, 1, 1, 1);
      welt.push(smoothstep(depth, -.020, .018));
      rolls.push(0);
      for (const { delta } of seat) delta.push(0, 0, 0);
    } });
    const { ankle } = legs[side];
    for (let i = 3 * first; i < position.length; i += 3) radial.push(position[i] - ankle.x, position[i + 2] - ankle.z);
    return [cap];
  });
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
  const fitToes = caps.length ? mesh => caps.reduce((moved, cap) => cap.fit(pointsOf.array, mesh) || moved, false) : null;
  return { geometry, welt, made, fitToes, shapeSeat() {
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
  }, deformFeet(mesh) {
    for (const { i, offset } of fit) {
      p.fromBufferAttribute(pointsOf, i);
      restored.push({ i, point: p.clone() });
      p.add(offset);
      pointsOf.setXYZ(i, p.x, p.y, p.z);
    }
    const refitted = fitToes?.(mesh);
    return restored.length > 0 || !!refitted;
  }, restoreFeet() {
    const moved = restored.length > 0;
    for (const cap of caps) cap.release(pointsOf.array);
    for (const { i, point } of restored) pointsOf.setXYZ(i, point.x, point.y, point.z);
    restored.length = 0;
    return moved;
  } };
}

export function fittedShell(body, pattern, legs, outerMeshes, shod, nails, denier) {
  const { geometry } = body, fitted = fittedPositions(body);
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
  const outer = legs.map(({ top }) => pattern.compress ? bandCover(outerMeshes, top) : null);
  const visible = shod ? new Set(Array.from({ length: geometry.index.count / 3 }, (_, k) => {
    const face = geometry.index.array.subarray(3 * k, 3 * k + 3);
    return Array.from(face, i => ids[i]).join('/');
  })) : null;
  const { made, ...shell } = clothGeometry(fitted, normals, triangles.map(i => ids[i]), body, legs, pattern, outer, visible, nails, denier);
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
    const leg = legs[p.x >= 0 ? 0 : 1], depth = p.y - leg.top;
    if (Math.abs(depth) > .027 || onArm(i) || outer[leg.side]?.(p, leg.centre)) continue;
    const lift = .00155 * hump(depth, .007, .013) - .00165 * hump(depth, -.005, .012);
    if (!lift) continue;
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
