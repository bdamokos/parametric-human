// Rigid parts in socket coordinates. All dimensions below are in millimetres,
// including the measurements taken on the morphed, unposed skin.
import {
  BoxGeometry, BufferGeometry, CatmullRomCurve3, CylinderGeometry, Float32BufferAttribute,
  Mesh, MeshStandardMaterial, Ray, SphereGeometry, TorusGeometry, TubeGeometry, Vector3,
} from 'three';
import { contract } from './contract.mjs';
import { fittedPositions } from './garment.mjs';
import { worldPoint } from './math.mjs';

const tau = 2 * Math.PI;
const gold = '#e0b478', sea = '#197e81', ink = '#202632';
const point = (x, y, z) => new Vector3(x, y, z);
const disc = (r, h) => new CylinderGeometry(r, r, h, 48).rotateX(tau / 4);
const bezel = (r, wire) => new TorusGeometry(r, wire, 10, 48);
const tube = (points, radius, closed = false) =>
  new TubeGeometry(new CatmullRomCurve3(points, closed), closed ? 64 : points.length * 5, radius, 10, closed);

// One draw per finish, even for the scale and hands of the watch.
function part(id, sockets, make) {
  return {
    sockets,
    install({ figure, socket, options, addMesh, own }) {
      const frame = figure.socket(socket).matrixWorld.clone().invert();
      const local = bone => worldPoint(figure.bones[bone]).applyMatrix4(frame).multiplyScalar(1000);
      // Ear landmarks already lie on the surface. Other sockets need a fit.
      const surfaces = socket.startsWith('ear_') ? [] : figure.lod.flat().filter(({ material }) =>
        material.name === contract.asset.materials.skin ||
        (socket === 'neck' && ['Garment_top', 'Garment_outerwear'].includes(material.name))
      ).map(mesh => {
        const points = fittedPositions(mesh), { geometry } = mesh;
        const vertices = Array.from({ length: points.length / 3 }, (_, i) =>
          new Vector3().fromArray(points, 3 * i).applyMatrix4(frame).multiplyScalar(1000));
        return { vertices, index: (geometry.userData.fullIndex ?? geometry.index).array, material: mesh.material.name };
      });
      function finish(name, color, shapes, metalness = .1, roughness = .3) {
        const positions = [], normals = [], indices = [];
        for (const shape of shapes) {
          const base = positions.length / 3;
          for (const i of shape.index.array) indices.push(base + i);
          for (const v of shape.attributes.position.array) positions.push(v * .001);
          for (const v of shape.attributes.normal.array) normals.push(v);
        }
        const g = own(new BufferGeometry());
        g.setAttribute('position', new Float32BufferAttribute(positions, 3));
        g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
        g.setIndex(indices);
        const label = 'Accessory_' + id + '_' + name;
        const material = own(new MeshStandardMaterial({ name: label, color, metalness, roughness }));
        const mesh = new Mesh(g, material);
        mesh.name = label + '_' + socket;
        mesh.castShadow = mesh.receiveShadow = true;
        addMesh(mesh);
      }
      make({ local, surfaces, recipe: figure.recipe, side: socket.endsWith('_l') ? 1 : -1, color: options.color, finish });
    },
  };
}

function glasses({ local, surfaces, color = ink, finish }) {
  const eye = local('eye_l').lerp(local('eye_r'), .5);
  let front = eye.z + 24, temple = 65, ear = eye.y, nose = eye.z + 21;
  for (const { vertices } of surfaces) for (const { x, y, z } of vertices) {
    if (Math.abs(y - eye.y) < 17 && Math.abs(x) < 45 && (y > eye.y - 8 || Math.abs(x) > 9)) {
      front = Math.max(front, z);
    }
    if (Math.abs(y - eye.y) < 7 && Math.abs(x) < 13) nose = Math.max(nose, z);
    if (Math.abs(y - eye.y - 9) < 12 && z > 16 && z < 64) temple = Math.max(temple, Math.abs(x));
  }
  // The arms have to clear both the side of the skull and the upper ear.
  for (const { vertices } of surfaces) for (const { x, y, z } of vertices) {
    if (z > -25 && z < 18 && y < eye.y + 18 && Math.abs(x) > temple + 3) ear = Math.max(ear, y);
  }
  front += 6;
  temple += 6.5;
  const level = Math.max(eye.y + 6, ear + 3.2);
  const frame = [], pins = [];
  const curve = t => Math.sign(t) * Math.abs(t) ** .76;
  for (const s of [-1, 1]) {
    const rim = Array.from({ length: 32 }, (_, i) => {
      const u = curve(Math.cos(tau * i / 32)), v = curve(Math.sin(tau * i / 32));
      return point(s * (36 + 26 * u + 2 * v), eye.y - 2 + 20 * v + 1.8 * u, front - 4 * (u + 1));
    });
    frame.push(tube(rim, 2.25, true));
    frame.push(tube([
      point(s * 60, eye.y + 9, front - 7), point(s * 66, eye.y + 9, front - 9),
      point(s * 71, eye.y + 9, front - 18), point(s * temple, level, 42),
      point(s * temple, level, -9), point(s * temple, level - 3, -21), point(s * temple, level - 17, -33),
    ], 2.1));
    frame.push(new SphereGeometry(2.1, 12, 8).translate(s * temple, level - 17, -33));
    pins.push(tube([point(s * 10, eye.y + 2, front), point(s * 10, eye.y + 1, nose + 2.7)], .85));
    frame.push(new SphereGeometry(2.3, 16, 10).scale(.9, 1.8, 1.2).translate(s * 10, eye.y, nose + 2.7));
    for (const dx of [0, 3]) pins.push(new SphereGeometry(1, 12, 8).translate(s * (62 + dx), eye.y + 9, front - 5.8 - dx * .32));
  }
  frame.push(tube([point(-11, eye.y + 3, front), point(0, eye.y + 7, front + 1), point(11, eye.y + 3, front)], 2));
  finish('frame', color, frame);
  finish('rivets', gold, pins, .82);
}

function stud({ side, color = sea, finish }) {
  const tilt = g => g.rotateY(side * .91);
  finish('setting', gold, [
    tilt(disc(.6, 11)), tilt(disc(4.6, 1.5).translate(0, 0, 5.7)), tilt(bezel(4.1, .7).translate(0, 0, 6.5)),
  ], .84);
  finish('stone', color, [tilt(new SphereGeometry(3.8, 24, 16).scale(1, 1, .58).translate(0, 0, 7))], .2, .18);
}

const count = 64;
const directions = Array.from({ length: count }, (_, i) => point(Math.cos(tau * i / count), 0, Math.sin(tau * i / count)));

// Intersect the upper edge, centre and lower edge of a band with both skin
// levels. Keep the first crossing only, since another finger may be very near.
// A sloping cut lets the collar sit under the jaw and above the shoulders.
function section(surfaces, y, width, clearance, slope = 0, limit = Infinity) {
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
function band(outline, height, thickness) {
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

function ring({ surfaces, color = gold, finish }) {
  const outline = section(surfaces, 2, 3.4, .72, 0, 25);
  finish('band', color, [band(outline, 3.4, .86)], .86, .23);
}

function bracelet({ surfaces, color = sea, finish }) {
  const outline = section(surfaces, -5, 10, 3);
  finish('cuff', color, [band(outline, 9, 2.4)]);
  finish('edges', gold, [-4, 4].map(y => tube(outline(2.2, y), .9, true)), .83);
}

function collar({ surfaces, recipe, color = ink, finish }) {
  // A high jacket neckline brings the band nearer the jaw.
  const jacket = surfaces.some(s => s.material === 'Garment_outerwear');
  // Allow the shirt to move under the band as the head turns.
  const shirt = surfaces.some(s => s.material === 'Garment_top');
  // The two jacket patterns have different front slopes. Place the band
  // above the slider, then measure its circumference on the fitted yoke.
  const cut = recipe.family === 'female' ? [-4, 10, 9, .34, 111] : [-10, 10, 9, .40, 105];
  const outline = jacket ? section(surfaces, ...cut) : section(surfaces, -21, 10, shirt ? 10 : 8, .39, 105);
  const front = outline(3).reduce((a, b) => a.z > b.z ? a : b);
  const { y, z } = front;
  // Angle the pendant out from its bail if the chest or a shirt rises
  // towards its lower edge. Leave room for the setting and neck rotation.
  let pitch = 0;
  for (const { vertices } of surfaces) for (const p of vertices) {
    const drop = y - p.y;
    if (drop > 7 && drop < 30 && Math.abs(p.x) < 28) pitch = Math.max(pitch, Math.atan2(p.z + 11 - z, drop));
  }
  const hang = (shape, drop) => shape.translate(0, -drop, 0).rotateX(-pitch).translate(0, y, z);
  finish('ribbon', color, [band(outline, 8, 2)]);
  finish('setting', gold, [
    tube(outline(2, 0), .65, true),
    hang(bezel(3, 1), 4), hang(bezel(8, 1.5), 15),
  ], .85);
  finish('stone', sea, [hang(new SphereGeometry(7, 24, 16).scale(1, 1, .45), 15)], .23, .18);
}

function watch({ surfaces, side, color = '#713e31', finish }) {
  const outline = section(surfaces, -9, 18, 3);
  finish('strap', color, [band(outline, 18, 2.6)], .02, .58);
  const depth = Math.max(...outline(2.6).map(p => -side * p.x));
  finish('stitching', '#dbb484', [-7.3, 7.3].map(y => tube(outline(2.55, y), .32, true)), .08, .68);
  const place = shape => shape.translate(0, 0, depth).rotateY(-side * tau / 4).translate(0, -9, 0);
  const bezelParts = [disc(17.6, 5).translate(0, 0, 1.8), bezel(16.6, 1.2).translate(0, 0, 4.4),
    new CylinderGeometry(2, 2, 2.5, 24).translate(0, 18, 2), disc(1.2, 1).translate(0, 0, 5.7)];
  for (const x of [-15, 15]) for (const y of [-8, 8]) {
    bezelParts.push(new BoxGeometry(6.5, 2.4, 3.8).translate(x, y, .8));
  }
  for (let i = 0; i < 12; i++) {
    bezelParts.push(new BoxGeometry(i % 3 ? .7 : 1.4, 2.8, .35).translate(0, 13, 4.9).rotateZ(i * tau / 12));
  }
  for (const [length, angle] of [[9, 2], [12, -2]]) {
    bezelParts.push(new BoxGeometry(1.3, length + 2, .4).translate(0, length / 2 - 1, 5.3).rotateZ(angle * tau / 12 + tau / 4));
  }
  finish('case', gold, bezelParts.map(place), .8, .24);
  finish('dial', '#143649', [place(disc(15.7, .6).translate(0, 0, 4.45))]);
  finish('seconds', '#ef7359', [place(new BoxGeometry(.45, 17, .3).translate(0, 5, 5.7).rotateZ(2.8))]);
}

export const accessories = {
  glasses: part('glasses', ['head'], glasses),
  stud: part('stud', ['ear_l', 'ear_r'], stud),
  collar: part('collar', ['neck'], collar),
  bracelet: part('bracelet', ['wrist_l', 'wrist_r'], bracelet),
  watch: part('watch', ['wrist_l', 'wrist_r'], watch),
  ring: part('ring', ['ring', 'index', 'middle', 'pinky', 'thumb'].flatMap(f => ['finger_' + f + '_l', 'finger_' + f + '_r']), ring),
};
