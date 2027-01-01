// Shared tools for rigid parts in socket coordinates. All dimensions are in
// millimetres, including the measurements taken on the morphed, unposed skin.
import {
  BufferGeometry, CatmullRomCurve3, CylinderGeometry, Float32BufferAttribute,
  Mesh, MeshStandardMaterial, Ray, TorusGeometry, TubeGeometry, Vector3,
} from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { worldPoint } from '../math.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { finish, made } from '../shared/pose-grid.mjs';
import { isDressed, wornAs } from '../shared/worn.mjs';

export { clock, setWatchTime } from './clock.mjs';

export const tau = 2 * Math.PI;
export const gold = '#e0b478', sea = '#197e81', ink = '#202632';
export const silver = '#c9ced4', rose = '#d9a08a', steel = '#8d949c', pearl = '#efe6d8';
export const point = (x, y, z) => new Vector3(x, y, z);
export const disc = (r, h) => new CylinderGeometry(r, r, h, 48).rotateX(tau / 4);
export const bezel = (r, wire) => new TorusGeometry(r, wire, 10, 48);
/** Triangles that join rings of equal length. `closed` joins the last ring to the first, `wrap` the last point of a ring to its first. Open ends get flat caps. */
export function between(rings, closed, wrap = true) {
  const n = rings[0].length, last = (rings.length - 1) * n, faces = [];
  for (let i = 0; i < rings.length - (closed ? 0 : 1); i++) for (let j = 0; j < n - (wrap ? 0 : 1); j++) {
    const next = (i + 1) % rings.length * n, a = i * n + j, b = i * n + (j + 1) % n;
    faces.push([a, next + j, b], [b, next + j, next + (j + 1) % n]);
  }
  if (!closed) for (let j = 1; j < n - 1; j++) faces.push([0, j, j + 1], [last, last + j + 1, last + j]);
  return faces;
}
/** A geometry of `faces` with smooth normals, or with each face the other way round. */
export function shaped(positions, uvs, faces, turned) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  if (uvs) geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(faces.flatMap(([p, q, r]) => turned ? [p, r, q] : [p, q, r]));
  geometry.computeVertexNormals();
  return geometry;
}
export const tube = (points, radius, closed = false) =>
  new TubeGeometry(new CatmullRomCurve3(points, closed), closed ? 64 : points.length * 5, radius, 10, closed);

// The surfaces the original parts measure. Ear landmarks already lie on the
// surface. At the neck, a top or jacket counts as well as the skin.
const skin = contract.asset.materials.skin;
export const classicSurfaces = (socket, material) => !socket.startsWith('ear_') &&
  (material === skin || (socket === 'neck' && ['Garment_top', 'Garment_outerwear'].includes(material)));
// What goes on over everything else, workwear included: a scarf or a pin.
export const outermost = (socket, material, mesh) => material === skin || isDressed(mesh);
// Skin and every garment, for parts that lie on top of the clothes but beneath workwear.
export const dressedSurfaces = (socket, material) => material === skin || material.startsWith('Garment_');

// An accessory for the library. `make` builds it in the frame of its socket:
//   make({ local, surfaces, recipe, side, color, options, finish, socket, figure, frame, addMesh, own })
// `local(bone)` is a joint, `surfaces` are the measured meshes as { vertices,
// index, material, worn } and `finish` adds one draw per material. `measure(socket,
// material, mesh)` chooses the meshes to fit against, by the name of their material
// (Human_skin, Garment_<slot>, Hair_<style>) or by what they are worn as. `frame` takes world metres to
// socket metres for parts that build their own meshes. A generator builds in
// short steps. `options` lists what a recipe may set besides the colour. A part
// that goes on after it is built returns { hook } with its afterPose or dispose.
export function part(id, sockets, make, { measure = classicSurfaces, options = [], adult = false } = {}) {
  return {
    sockets, options: ['color', ...options],
    * install({ figure, socket, options, addMesh, own }) {
      if (adult) adultsOnly(figure, id);
      const frame = figure.socket(socket).matrixWorld.clone().invert();
      const local = bone => worldPoint(figure.bones[bone]).applyMatrix4(frame).multiplyScalar(1000);
      // Skin that a plugin adds, such as a free lobe, counts as skin.
      const surfaces = [], nameOf = ({ material, userData }) => userData.flesh ? skin : material.name;
      for (const mesh of figure.lod.flat().filter(mesh => measure(socket, nameOf(mesh), mesh))) {
        yield;
        const points = fittedPositions(mesh), { geometry } = mesh;
        // A rigid mesh, such as the crown of a hairstyle, keeps its vertices
        // in the space of the joint that carries it.
        let place = frame;
        if (!mesh.isSkinnedMesh) {
          mesh.updateWorldMatrix(true, false);
          place = frame.clone().multiply(mesh.matrixWorld);
        }
        const vertices = Array.from({ length: points.length / 3 }, (_, i) =>
          new Vector3().fromArray(points, 3 * i).applyMatrix4(place).multiplyScalar(1000));
        surfaces.push({ vertices, index: (geometry.userData.fullIndex ?? geometry.index).array, material: nameOf(mesh), worn: wornAs(mesh) });
      }
      yield;
      // Merge the shapes of one finish into a single draw. `look` may add
      // material settings (map, opacity, side...), a `kind` for exporters
      // (lens, gem, pearl, enamel, leather, knit, felt, fabric, or screen for a
      // display that glows with its `map`) and `uv` or
      // `colors` to carry those attributes when every shape has them.
      function finish(name, color, shapes, metalness = .1, roughness = .3, { kind, uv = false, colors = false, ...settings } = {}) {
        const positions = [], normals = [], indices = [], uvs = [], tints = [];
        for (const shape of shapes) {
          const base = positions.length / 3;
          for (const i of shape.index.array) indices.push(base + i);
          for (const v of shape.attributes.position.array) positions.push(v * .001);
          for (const v of shape.attributes.normal.array) normals.push(v);
          if (uv) for (const v of shape.attributes.uv.array) uvs.push(v);
          if (colors) for (const v of shape.attributes.color.array) tints.push(v);
        }
        const g = own(new BufferGeometry());
        g.setAttribute('position', new Float32BufferAttribute(positions, 3));
        g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
        if (uv) g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
        if (colors) g.setAttribute('color', new Float32BufferAttribute(tints, 3));
        g.setIndex(indices);
        const label = 'Accessory_' + id + '_' + name;
        const material = own(new MeshStandardMaterial({ name: label, color, metalness, roughness, vertexColors: colors, ...settings }));
        for (const texture of new Set(Object.values(settings))) if (texture?.isTexture) own(texture);
        if (kind) material.userData.finish = kind;
        const mesh = new Mesh(g, material);
        mesh.name = label + '_' + socket;
        mesh.castShadow = mesh.receiveShadow = true;
        addMesh(mesh);
        return mesh;
      }
      const result = yield* made(make({ local, surfaces, recipe: figure.recipe, side: socket.endsWith('_l') ? 1 : -1, color: options.color,
        options, finish, socket, figure, frame, addMesh, own }));
      return result?.hook;
    },
  };
}

export const count = 64;
export const directions = Array.from({ length: count }, (_, i) => point(Math.cos(tau * i / count), 0, Math.sin(tau * i / count)));

// Every depth at which a line along axis `c` crosses the surfaces, as a
// function of the other two coordinates.
export const columns = (...given) => finish(sorted(...given));
export function* sorted(surfaces, [a, b, c], keep = () => true) {
  const { abs, min, max } = Math;
  const cells = new Map(), size = 4, cell = v => Math.floor(v / size);
  for (const { vertices, index } of surfaces) for (let k = 0; k < index.length; k += 3) {
    if (k % 24576 === 24573) yield;
    const p = vertices[index[k]], q = vertices[index[k + 1]], r = vertices[index[k + 2]];
    if (!keep(p) || !keep(q) || !keep(r)) continue;
    const face = [p, q, r], right = cell(max(p[a], q[a], r[a])), top = cell(max(p[b], q[b], r[b]));
    for (let i = cell(min(p[a], q[a], r[a])); i <= right; i++) for (let j = cell(min(p[b], q[b], r[b])); j <= top; j++) {
      const key = i * 4096 + j;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(face);
    }
  }
  return (u, v) => {
    const depths = [];
    for (const [p, q, r] of cells.get(cell(u) * 4096 + cell(v)) ?? []) {
      const det = (q[a] - p[a]) * (r[b] - p[b]) - (r[a] - p[a]) * (q[b] - p[b]);
      if (abs(det) < 1e-9) continue;
      const s = ((u - p[a]) * (r[b] - p[b]) - (r[a] - p[a]) * (v - p[b])) / det;
      const t = ((q[a] - p[a]) * (v - p[b]) - (u - p[a]) * (q[b] - p[b])) / det;
      if (s >= -1e-6 && t >= -1e-6 && s + t <= 1 + 1e-6) depths.push(p[c] + s * (q[c] - p[c]) + t * (r[c] - p[c]));
    }
    return depths;
  };
}

// Intersect the upper edge, centre and lower edge of a band with both skin
// levels. Keep the first crossing only, since another finger may be very near.
// A sloping cut lets the collar sit under the jaw and above the shoulders.
export function section(surfaces, y, width, clearance, slope = 0, limit = Infinity) {
  const sample = [], ray = new Ray(), hit = new Vector3();
  for (const { vertices, index, material } of surfaces) {
    const heights = vertices.map(p => p.y + slope * p.z);
    // Rays from the neck hit the jacket before the zipper. Include the
    // placket's raised hardware even if it falls between two samples.
    if (material === 'Garment_outerwear' && slope) {
      vertices.forEach((p, i) => {
        if (Math.abs(p.x) < 12 && p.z > 0 && p.z < limit && Math.abs(heights[i] - y) < width) sample.push(p);
      });
    }
    const triangles = [];
    for (let k = 0; k < index.length; k += 3) {
      const a = index[k], b = index[k + 1], c = index[k + 2];
      if (Math.min(heights[a], heights[b], heights[c]) > y + width / 2 ||
          Math.max(heights[a], heights[b], heights[c]) < y - width / 2) continue;
      triangles.push([vertices[a], vertices[b], vertices[c]]);
    }
    for (const edge of [-.5, 0, .5]) {
      ray.origin.set(0, y + edge * width, 0);
      for (const d of directions) {
        ray.direction.set(d.x, -slope * d.z, d.z).normalize();
        let best = Infinity;
        for (const [a, b, c] of triangles) {
          if (ray.intersectTriangle(a, b, c, false, hit)) best = Math.min(best, hit.dot(d));
        }
        if (best < limit) sample.push(d.clone().multiplyScalar(best));
      }
    }
  }
  // Support planes enclose the samples even when the joint is off centre.
  // Intersect adjacent planes to get the outline. Average nearby supports
  // before the intersection to soften the corners of the measured polygon.
  if (!sample.length) throw new RangeError('Expected skin around the accessory socket');
  const radius = directions.map(d => sample.reduce((r, p) => Math.max(r, p.dot(d)), 0));
  const reach = directions.map((_, i) => clearance +
    (radius[(i + count - 1) % count] + 2 * radius[i] + radius[(i + 1) % count]) / 4);
  return (out = 0, lift = 0) => directions.map((a, i) => {
    const j = (i + 1) % count, b = directions[j];
    const det = a.x * b.z - a.z * b.x;
    const x = ((reach[i] + out) * b.z - (reach[j] + out) * a.z) / det;
    const z = ((reach[j] + out) * a.x - (reach[i] + out) * b.x) / det;
    return point(x, y + lift - slope * z, z);
  });
}

// Sweep a rounded rectangular profile around the measured outline.
export function band(outline, height, thickness) {
  const r = Math.min(height, thickness) * .31, profile = [];
  for (let i = 0; i < 4; i++) {
    const x = i === 0 || i === 3 ? thickness - r : r, y = (height / 2 - r) * (i < 2 ? 1 : -1);
    for (let j = 0; j < 3; j++) {
      const angle = tau / 4 * (i + j / 2);
      profile.push(outline(x + r * Math.cos(angle), y + r * Math.sin(angle)));
    }
  }
  const positions = [], indices = [];
  for (let i = 0; i < profile.length; i++) for (let j = 0; j < count; j++) {
    positions.push(...profile[i][j].toArray());
    const next = (j + 1) % count, row = i * count, other = (i + 1) % profile.length * count;
    indices.push(row + j, other + j, row + next, row + next, other + j, other + next);
  }
  const geometry = new BufferGeometry().setIndex(indices);
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

// A watch tells a new time through its draws: `mesh.userData.setTime(clock,
// readings)` is called for each draw that has one. `turning` makes that
// function for a hand, which turns about `axis` through `pivot` and now stands
// at `angle`. Both are in the coordinates of the finished mesh, in metres, and
// `axis` points out of the dial. `key` names the angle of `clock` that the
// hand follows: hour, minute, second or day24.
export function turning(mesh, key, pivot, axis, angle) {
  const spin = axis.clone().normalize(), p = new Vector3();
  mesh.userData.setTime = time => {
    const { position, normal } = mesh.geometry.attributes, by = angle - time[key];
    for (let i = 0; i < position.count; i++) {
      position.setXYZ(i, ...p.fromBufferAttribute(position, i).sub(pivot).applyAxisAngle(spin, by).add(pivot));
      normal.setXYZ(i, ...p.fromBufferAttribute(normal, i).applyAxisAngle(spin, by));
    }
    position.needsUpdate = normal.needsUpdate = true;
    angle = time[key];
  };
  return mesh;
}
