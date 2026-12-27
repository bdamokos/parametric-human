// CC0 procedural footwear patterns fitted to the adult skin.
import { MathUtils, Matrix4, Mesh, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { legSkin, readFoot } from '../feet/anatomy.mjs';
import { shareGeometry, releaseShared } from '../shared/own-geometry.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
export const skinMesh = list => list.find(mesh => mesh.material.name === contract.asset.materials.skin);
export const unit = x => clamp(x, 0, 1);

function envelope(points) {
  const sorted = points.sort((a, b) => a.x - b.x || a.y - b.y);
  const half = order => {
    const out = [];
    for (const p of order) {
      while (out.length > 1) {
        const a = out[out.length - 2], b = out[out.length - 1];
        if ((b.x - a.x) * (p.y - a.y) > (b.y - a.y) * (p.x - a.x)) break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  };
  return half(sorted).concat(half(sorted.reverse()));
}

// Intersect a ray with a convex cross section. Offset its edges before
// intersecting, so the trim has clearance even across a sharp ankle bone.
function outside(hull, x, y, dx, dy, pad) {
  let radius = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const nx = b.y - a.y, ny = a.x - b.x, along = nx * dx + ny * dy;
    if (along > 1e-10) radius = Math.min(radius, (nx * (a.x - x) + ny * (a.y - y) + pad * Math.hypot(nx, ny)) / along);
  }
  return Number.isFinite(radius) ? Math.max(0, radius) : pad;
}

const p = new Vector3();
function bindPoint(mesh, i, into) {
  return Mesh.prototype.getVertexPosition.call(mesh, i, into).applyMatrix4(mesh.bindMatrix);
}

function outlineOf(points, length) {
  const rim = [[], []];
  for (let i = 0; i <= 36; i++) {
    const z = i * length / 36, window = .003 + length / 50;
    const near = points.filter(p => p.y < .056 && Math.abs(p.z - z) < window);
    const lo = Math.min(...near.map(p => p.x)), hi = Math.max(...near.map(p => p.x));
    if (near.length) {
      rim[0].push({ x: lo, z });
      rim[1].push({ x: hi, z });
    }
  }
  return rim[0].concat(rim[1].reverse());
}

const boneBind = (skeleton, bone) => new Vector3().setFromMatrixPosition(
  new Matrix4().copy(skeleton.boneInverses[skeleton.bones.indexOf(bone)]).invert(),
);

export function measureLast(figure, side, scale) {
  const mesh = skinMesh(figure.lod[0]), s = side === 'left' ? 1 : -1;
  if (!mesh?.geometry.index) throw new RangeError('Footwear requires a fitted adult foot');
  const ankle = boneBind(figure.skeleton, figure.bones['foot_' + side[0]]).multiplyScalar(scale);
  const ball = boneBind(figure.skeleton, figure.bones['ball_' + side[0]]).multiplyScalar(scale);
  const count = mesh.geometry.attributes.position.count, ids = [], points = [];
  const used = new Uint8Array(count);
  for (const i of mesh.geometry.index.array) used[i] = 1;
  for (let i = 0; i < count; i++) {
    if (!used[i]) continue;
    bindPoint(mesh, i, p).multiplyScalar(scale);
    if (p.x * s <= 0 || p.y > ankle.y + .16 || Math.abs(p.x - ankle.x) > .15) continue;
    ids.push(i);
    points.push(p.clone());
  }
  const low = points.filter(q => q.y < ankle.y - .017);
  if (!low.length) throw new RangeError('Footwear requires a fitted adult foot');
  const heel = Math.min(...low.map(q => q.z)), end = Math.max(...low.map(q => q.z));
  const floor = Math.min(...low.map(q => q.y)), length = end - heel;
  if (length < .1 * scale) throw new RangeError('Footwear requires a fitted adult foot');
  const rear = low.filter(q => q.z < heel + .16 * length), middle = (Math.min(...rear.map(q => q.x)) + Math.max(...rear.map(q => q.x))) / 2;
  const origin = new Vector3(middle, floor, heel);
  points.forEach(q => q.sub(origin));
  ankle.sub(origin);
  ball.sub(origin);
  const toePost = { x: ball.x - .024 * s * scale, z: length * .82 };
  // Get the first web between the toes, including changes in toe order.
  const places = new Float32Array(count * 3);
  places.fill(Infinity);
  for (let i = 0; i < ids.length; i++) points[i].toArray(places, 3 * ids[i]);
  // legSkin expects a finite positive signed x over the entire selected leg.
  for (let i = 0; i < ids.length; i++) places[3 * ids[i]] += middle;
  try {
    const web = readFoot(legSkin(places, mesh.geometry.index, s, 0)).webs[0];
    toePost.x = s * .001 * web[0] - middle;
    toePost.z = .001 * web[2] + .003 * scale;
  } catch {
    // At coarse detail the webs may already touch on the fitted skin.
  }
  let webIndex = 0, nearest = Infinity;
  for (const [i, p] of points.entries()) {
    const d = Math.hypot(p.x - toePost.x, p.y - .014 * scale, p.z - toePost.z);
    if (d < nearest) {
      nearest = d;
      webIndex = i;
    }
  }
  const outline = outlineOf(points, length);
  const toeTip = points.reduce((a, b) => a.z > b.z ? a : b).clone();
  const heelContact = Math.min(...low.filter(q => q.z < .25 * length && q.y < .004 * scale).map(q => q.z));
  return { mesh, side, scale, ids, points, outline, length, origin, ankle, ball: ball.z, joint: ball, heelX: 0,
    heelContact: Number.isFinite(heelContact) ? heelContact : .09 * length, toePost, toeTip, webIndex };
}

// Bounds across each width of a strap. Build the rear and transverse cuts
// from the entire swept skin band, including the space between skin samples.
export function contours(points, last, seat, ankleTop) {
  const step = .004 * last.scale, across = new Map(), behind = new Map(), sections = new Map(), backs = new Map(), ankles = new Map();
  function add(map, value, point) {
    const k = Math.round(value / step);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(point);
  }
  for (const p of points) {
    add(across, p.z, p);
    add(behind, p.y, p);
  }
  function band(by, at, width) {
    const list = [];
    for (let i = Math.round((at - width) / step) - 1; i <= Math.round((at + width) / step) + 1; i++) {
      for (const p of by.get(i) ?? []) list.push(p);
    }
    return list;
  }
  function section(z, width = .005, headroom = 0) {
    const key = Math.round(z * 2000) + '/' + Math.round(width * 2000) + '/' + Math.round(headroom * 2000);
    if (sections.has(key)) return sections.get(key);
    const list = band(across, z, width).filter(p => p.y < ankleTop + headroom), floor = seat(z);
    const fallback = last.outline.reduce((a, b) => Math.abs(a.z - z) < Math.abs(b.z - z) ? a : b);
    const minX = list.length ? Math.min(...list.map(p => p.x)) : fallback.x - .002;
    const maxX = list.length ? Math.max(...list.map(p => p.x)) : fallback.x + .002;
    const maxY = Math.max(floor + .002, ...list.map(p => p.y));
    const x = (minX + maxX) / 2;
    const hull = envelope([{ x: minX, y: floor }, { x: maxX, y: floor }, { x, y: maxY - .001 },
      ...list.map(({ x, y }) => ({ x, y: Math.max(floor, y) }))]);
    const contour = u => {
      const dx = -Math.cos(Math.PI * u), dy = Math.sin(Math.PI * u);
      const r = outside(hull, x, floor, dx, dy, .0022);
      return new Vector3(x + r * dx, floor + r * dy, z);
    };
    const radial = (at, dx, dy) => outside(hull, at, floor, dx, dy, .0034);
    const value = { minX, maxX, maxY, contour, radial };
    sections.set(key, value);
    return value;
  }
  function rear(y, width = .005) {
    const key = Math.round(y * 2000) + '/' + Math.round(width * 2000);
    if (backs.has(key)) return backs.get(key);
    const list = band(behind, y, width).filter(p => p.z < last.ball * .80);
    const near = list.length ? list : last.outline.filter(p => p.z < last.length * .23);
    const minX = Math.min(...near.map(p => p.x)), maxX = Math.max(...near.map(p => p.x)), z = Math.max(...near.map(p => p.z));
    const x = (minX + maxX) / 2;
    const hull = envelope([{ x: minX, y: z }, { x: maxX, y: z }, ...near.map(({ x, z }) => ({ x, y: z }))]);
    const contour = u => {
      const dx = -Math.cos(Math.PI * u), dz = -Math.sin(Math.PI * u);
      const r = outside(hull, x, z, dx, dz, .0032);
      return new Vector3(x + r * dx, y, z + r * dz);
    };
    const value = { contour, minX, maxX };
    backs.set(key, value);
    return value;
  }
  function ankle(y, width = .005) {
    const key = Math.round(y * 2000) + '/' + Math.round(width * 2000);
    if (ankles.has(key)) return ankles.get(key);
    const list = band(behind, y, width), near = list.length ? list : last.outline.filter(p => p.z < last.length * .4);
    const x = (Math.min(...near.map(p => p.x)) + Math.max(...near.map(p => p.x))) / 2;
    const z = (Math.min(...near.map(p => p.z)) + Math.max(...near.map(p => p.z))) / 2;
    const hull = envelope(near.map(({ x, z }) => ({ x, y: z })));
    const value = { contour(u) {
      const dx = -Math.cos(2 * Math.PI * u), dz = -Math.sin(2 * Math.PI * u);
      const r = outside(hull, x, z, dx, dz, .0032);
      return new Vector3(x + r * dx, y, z + r * dz);
    } };
    ankles.set(key, value);
    return value;
  }
  return { section, rear, ankle };
}

export function sampleSkin(last) {
  return last.ids.map(i => last.mesh.getVertexPosition(i, new Vector3()).applyMatrix4(last.mesh.matrixWorld));
}

// Own only the mutable position/normal buffers. Keep indices, morph targets,
// skin weights and nail meshes intact, even while the shoe is detached.
export function skinFit(figure, lasts) {
  const left = lasts.left, right = lasts.right, copies = new Map();
  const meshList = figure.lod.flat().filter(mesh => mesh === skinMesh([mesh]) || mesh.name.endsWith('_toenails'));
  let past = [];
  function own(mesh) {
    const source = mesh.geometry, geometry = shareGeometry(source);
    geometry.groups = source.groups.map(group => ({ ...group }));
    geometry.setDrawRange(source.drawRange.start, source.drawRange.count);
    geometry.boundingBox = source.boundingBox?.clone() ?? null;
    geometry.boundingSphere = source.boundingSphere?.clone() ?? null;
    const position = source.attributes.position.clone(), normal = source.attributes.normal.clone();
    geometry.setAttribute('position', position);
    geometry.setAttribute('normal', normal);
    const changes = [];
    const vertex = new Vector3();
    for (let i = 0; i < position.count; i++) {
      bindPoint(mesh, i, vertex).multiplyScalar(left.scale);
      const side = vertex.x > 0 ? 0 : 1, last = side ? right : left;
      const { x, y, z } = vertex.clone().sub(last.origin);
      if (y > last.ankle.y + .15 || Math.abs(x) > .12) continue;
      const t = z / last.length, forward = smoothstep(t, .44, .91) * (1 - smoothstep(y, .038, .09));
      const calf = smoothstep(y - last.ankle.y, .015, .118) * (1 - smoothstep(y - last.ankle.y, .118, .15));
      const tendon = (1 - smoothstep(Math.abs(x - last.ankle.x), .005, .020))
        * (1 - smoothstep(z - last.ankle.z, -.04, -.019))
        * smoothstep(y - last.ankle.y, -.012, .037) * (1 - smoothstep(y - last.ankle.y, .045, .12));
      const centre = lerp(last.ankle.x, last.joint.x, smoothstep(t, .45, .8));
      if (forward || calf || tendon) changes.push({ i, side, dx: (centre - x) * .075 * forward / last.scale,
        dy: -Math.max(0, y) * .055 * forward / last.scale, calf: .036 * x * calf / last.scale,
        tendon: (-.0016 * tendon - .0010 * calf) / last.scale, forward });
    }
    mesh.geometry = geometry;
    const result = { source, geometry, changes };
    copies.set(mesh, result);
    return result;
  }

  function apply(fit, tension) {
    const next = [fit.left, fit.right, tension.left, tension.right];
    if (next.every((v, i) => v === past[i])) return;
    past = next;
    if (!next.some(Boolean) && !copies.size) return;
    for (const mesh of new Set(meshList)) {
      const { source, geometry, changes } = copies.get(mesh) ?? own(mesh);
      const { position, normal } = geometry.attributes, a = source.attributes.position, b = source.attributes.normal;
      for (const { i, side, dx, dy, calf, tendon, forward } of changes) {
        const f = next[side], t = next[side + 2];
        position.setXYZ(i, a.getX(i) + f * dx + t * calf, a.getY(i) + f * dy, a.getZ(i) + t * tendon);
        p.set(b.getX(i) / (1 - .075 * f * forward), b.getY(i) / (1 - .055 * f * forward), b.getZ(i)).normalize();
        normal.setXYZ(i, p.x, p.y, p.z);
      }
      position.needsUpdate = normal.needsUpdate = true;
    }
  }
  function dispose() {
    for (const [mesh, { source, geometry }] of copies) {
      if (mesh.geometry === geometry) mesh.geometry = source;
      releaseShared(geometry, source);
    }
    copies.clear();
  }
  return { apply, dispose };
}
