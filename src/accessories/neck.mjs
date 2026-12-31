// Necklaces. Each one is laid on the measured body and clothes by a small
// rope simulation, then built link by link along that path. Every link keeps
// the skin weights of the surface below it, so the chain stays on the
// collarbones when the head turns and lifts with them when an arm does.
import {
  BoxGeometry, BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry, Float32BufferAttribute,
  IcosahedronGeometry, MathUtils, Matrix4, Mesh, MeshStandardMaterial, SkinnedMesh, SphereGeometry,
  Triangle, Uint16BufferAttribute, Vector2, Vector3,
} from 'three';
import { worldPoint } from '../math.mjs';
import { generator } from '../strands.mjs';
import { hangs } from './hang.mjs';
import { closedSurface, fall, swell } from './neck-fall.mjs';
import { napeContact, trunkContact } from './trunk.mjs';
import { dressedSurfaces, ink, part, point, section, silver, tau } from './kit.mjs';

const { lerp, smoothstep } = MathUtils;
// Pale 18 carat yellow gold.
const gold = '#e1b872';
const centre = new Vector3(), cell = 12, reach = 9;

// Closest points on the measured surfaces, from a grid of their triangles.
// Every triangle is listed in all the cells within reach of it.
function contactField({ surfaces, figure, frame }, [low, high]) {
  const meshes = figure.lod.flat().filter(({ material }) => dressedSurfaces('', material.name));
  const cells = new Map(), chest = [], key = (x, y, z) => ((x + 64) * 128 + y + 64) * 128 + z + 64;
  surfaces.forEach(({ vertices, index }, layer) => {
    const normals = vertices.map(() => new Vector3()), n = new Vector3();
    for (let k = 0; k < index.length; k += 3) {
      const ids = [index[k], index[k + 1], index[k + 2]], [a, b, c] = ids.map(i => vertices[i]);
      if (Math.min(a.y, b.y, c.y) > high || Math.max(a.y, b.y, c.y) < low || Math.min(Math.abs(a.x), Math.abs(b.x), Math.abs(c.x)) > 150) continue;
      const triangle = new Triangle(a, b, c);
      n.subVectors(b, a).cross(centre.subVectors(c, a));
      if (n.lengthSq() < 1e-12) continue;
      const middle = triangle.getMidpoint(new Vector3());
      // The teeth and pull of a zip are closed blocks. Only their outer faces
      // count, or a chain could come to rest behind them.
      if (n.x * middle.x + n.z * middle.z < -.5 * n.length() * Math.hypot(middle.x, middle.z)) continue;
      for (const i of ids) normals[i].add(n);
      const face = { triangle, ids, layer, normals, middle, size: Math.sqrt(Math.max(...[a, b, c].map(v => v.distanceToSquared(middle)))) };
      if (middle.z > 20 && Math.abs(middle.x) < 30) chest.push(triangle);
      const [from, to] = ['min', 'max'].map((side, s) => ['x', 'y', 'z'].map(axis =>
        Math.floor((Math[side](a[axis], b[axis], c[axis]) + (s ? reach : -reach)) / cell)));
      for (let x = from[0]; x <= to[0]; x++) for (let y = from[1]; y <= to[1]; y++) for (let z = from[2]; z <= to[2]; z++) {
        const id = key(x, y, z);
        if (!cells.has(id)) cells.set(id, []);
        cells.get(id).push(face);
      }
    }
    for (const normal of normals) normal.normalize();
  });
  const q = new Vector3(), share = new Vector3();
  // The nearest point of each layer around p, with its smooth normal.
  function contacts(p) {
    const best = [];
    for (const face of cells.get(key(Math.floor(p.x / cell), Math.floor(p.y / cell), Math.floor(p.z / cell))) ?? []) {
      // Pass over triangles that cannot be nearer than the best so far.
      const now = best[face.layer], limit = face.size + (now ? Math.sqrt(now.distance) : reach);
      if (face.middle.distanceToSquared(p) > limit * limit) continue;
      face.triangle.closestPointToPoint(p, q);
      const distance = q.distanceToSquared(p);
      if (!now) best[face.layer] = { face, distance, q: q.clone() };
      else if (distance < now.distance) Object.assign(now, { face, distance }).q.copy(q);
    }
    return best.filter(Boolean).map(({ face, distance, q }) => {
      face.triangle.getBarycoord(q, share);
      const normal = new Vector3();
      face.ids.forEach((i, j) => normal.addScaledVector(face.normals[i], share.getComponent(j)));
      return { q, distance: Math.sqrt(distance), normal: normal.normalize(), share: share.toArray(), ...face };
    });
  }
  // Move p until it clears every layer. Below a surface the offset points
  // against the normal. Beside a hem it does neither, so leave that alone.
  const offset = new Vector3();
  function clear(p, clearance) {
    let touching = null;
    for (const { q, normal } of contacts(p)) {
      offset.subVectors(p, q);
      const distance = offset.length(), height = offset.dot(normal);
      if (height < 0 && height < -.8 * distance) p.copy(q).addScaledVector(normal, clearance);
      else if (distance < clearance && distance > 1e-6) p.copy(q).addScaledVector(offset, clearance / distance);
      else continue;
      touching = normal;
    }
    return touching;
  }
  // The skin weights and normal of the closest surface at the finer detail.
  function support(p) {
    const hits = contacts(p).filter(({ layer }) => figure.lod[0].includes(meshes[layer]));
    if (!hits.length) return null;
    const hit = hits.reduce((a, b) => a.distance < b.distance ? a : b), weights = new Map();
    const { skinIndex, skinWeight } = meshes[hit.layer].geometry.attributes;
    hit.ids.forEach((i, corner) => {
      for (let j = 0; j < 4; j++) {
        const w = skinWeight.getComponent(i, j) * hit.share[corner], bone = skinIndex.getComponent(i, j);
        if (w) weights.set(bone, (weights.get(bone) ?? 0) + w);
      }
    });
    return { normal: hit.normal, weights, distance: hit.distance };
  }
  // The outermost surface in front of the chest at x and y.
  const down = new Vector3();
  function front(x, y) {
    let z = -Infinity;
    for (const { a, b, c } of chest) {
      if (Math.min(a.x, b.x, c.x) > x || Math.max(a.x, b.x, c.x) < x || Math.min(a.y, b.y, c.y) > y || Math.max(a.y, b.y, c.y) < y) continue;
      const det = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
      if (Math.abs(det) < 1e-9) continue;
      const u = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / det;
      const v = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / det;
      if (u >= 0 && v >= 0 && u + v <= 1) z = Math.max(z, down.set(a.z, b.z, c.z).dot(centre.set(u, v, 1 - u - v)));
    }
    return z;
  }
  // Whether a point keeps its distance from every layer. It may run below a collar
  // that stands well away from the neck.
  const free = (p, clearance) => contacts(p).every(({ q, normal, distance, layer }) => {
    offset.subVectors(p, q);
    return distance >= clearance && (offset.dot(normal) > -.8 * distance || distance > 4 && meshes[layer].material.name.startsWith('Garment_'));
  });
  // Chains of an adult fall on the closed surface.
  const closed = figure.meta.stage === 'adult' ? closedSurface(trunkContact(figure)[0], frame) : null;
  return { clear, support, front, free, closed };
}

const mirror = p => point(-p.x, p.y, p.z);

// Let a closed chain of a given length settle around the neck. Solve the left
// half, from nape to sternum, against both sides of the body. `radius(t)` is
// the clearance along that half, `load` the weight of a pendant in nodes,
// `bar` the half length of a straight piece at the front and `others` the
// paths that already lie there. Returns the full loop from nape to nape.
function drape(field, neck, { length, radius, load = 0, bar = 0, others = [] }) {
  if (field.closed) return fall(field.closed, neck, { length, radius, load, bar, others });
  const nodes = Math.round(length / 7), step = length / 2 / nodes, flat = Math.round(bar / step);
  // Start just outside a sloping ring at the root of the neck.
  const points = Array.from({ length: nodes + 1 }, (_, i) => {
    const a = Math.PI * i / nodes, d = point(Math.sin(a), .42 * Math.cos(a), -Math.cos(a)).normalize();
    const p = point(0, 0, 0);
    let r = 150;
    for (; r > 25; r -= 3) {
      p.copy(neck).addScaledVector(d, r);
      if (Math.abs(p.x) < 95 && field.clear(centre.copy(p), 5)) break;
    }
    return p.copy(neck).addScaledVector(d, r + 2);
  });
  const before = points.map(p => p.clone()), move = new Vector3(), side = new Vector3();
  const clearances = points.map((_, i) => radius(i / nodes));
  const weight = points.map((_, i) => i === nodes ? 1 / (1 + load) : 1);
  // Keep the nodes behind a bar in a level row. Averaging their depth lets the
  // body push the row out and the chain draw it back. At the end the row moves
  // out to its furthest node, since the chest is rounder than the bar.
  function straighten(finish) {
    const row = points.slice(nodes - flat), mean = axis => row.reduce((sum, p) => sum + p[axis], 0) / row.length;
    const y = mean('y'), z = finish ? Math.max(...row.map(p => p.z)) : mean('z');
    row.forEach((p, k) => p.set(step * (flat - k), y, z));
  }
  const steps = 420, last = points.map(p => p.clone());
  for (let pass = 0; pass < steps; pass++) {
    // Stop when nothing has moved by a hundredth of a millimetre.
    if (pass % 20 === 19) {
      if (points.every((p, i) => p.distanceToSquared(last[i]) < 1e-4)) break;
      points.forEach((p, i) => last[i].copy(p));
    }
    const settle = smoothstep(pass, steps * .6, steps);
    points.forEach((p, i) => {
      move.subVectors(p, before[i]).multiplyScalar(lerp(.94, .5, settle)).clampLength(0, 1.6);
      before[i].copy(p);
      p.add(move);
      p.y -= .09;
    });
    for (let sweep = 0; sweep < 8; sweep++) for (let k = 0; k < nodes; k++) {
      const i = sweep % 2 ? nodes - 1 - k : k, a = points[i], b = points[i + 1];
      move.subVectors(b, a);
      const size = move.length(), pull = (size - step) / size / (weight[i] + weight[i + 1]);
      a.addScaledVector(move, pull * weight[i]);
      b.addScaledVector(move, -pull * weight[i + 1]);
      points[0].x = points[nodes].x = 0;
    }
    // A little stiffness keeps single nodes from folding into a crease.
    for (let i = 1; i < nodes; i++) points[i].lerp(move.addVectors(points[i - 1], points[i + 1]).multiplyScalar(.5), .12);
    if (flat) straighten(false);
    points.forEach((p, i) => {
      for (const other of others) for (const q of other.nodes) {
        const gap = clearances[i] + other.radius + 2.6 * (1 - smoothstep(i / nodes, .04, .12)), distance = q.distanceTo(p);
        if (distance < gap) p.addScaledVector(side.subVectors(p, q), .5 * (gap / Math.max(distance, 1e-6) - 1));
      }
      const touch = field.clear(p, clearances[i]), reflected = mirror(p);
      const opposite = field.clear(reflected, clearances[i]);
      p.set(-reflected.x, reflected.y, reflected.z);
      // Friction holds the resting parts against a slow creep.
      if (touch || opposite) before[i].lerp(p, .25);
    });
    points[0].x = points[nodes].x = 0;
  }
  if (flat) straighten(true);
  return [...points, ...points.slice(0, -1).reverse().map(mirror)];
}

// Samples of a finished path at even steps of arc length, with a frame and
// smoothed skin weights: at(s) gives { p, along, out, weights, raise }. `raise`
// moves the piece out and towards the left or the right shoulder.
function follow(field, nodes, radius, settle, pendant) {
  // Narrow hardware such as a zip pull can fit between two nodes.
  const fine = new CatmullRomCurve3(nodes, false, 'centripetal').getSpacedPoints(nodes.length * 3 - (field.closed ? 3 : 0));
  const room = i => radius(1 - Math.abs(2 * i / (fine.length - 1) - 1));
  if (field.closed && !settle) swell(field.closed, fine, 7 / 3, (p, i) => field.free(p, room(i)), !!pendant);
  else fine.forEach((p, i) => {
    field.clear(p, room(i));
    settle?.(p);
  });
  if (field.closed && pendant) {
    // The front of the chain stands out as far as what hangs there needs.
    const middle = (fine.length - 1) / 2, { pitch, lift } = tilt(field, fine[middle], pendant), out = point(0, Math.sin(pitch), Math.cos(pitch));
    fine.forEach((p, i) => p.addScaledVector(out, lift * (1 - smoothstep(Math.abs(i - middle) * 7 / 3, 0, 50))));
  }
  const curve = new CatmullRomCurve3(fine, false, 'centripetal');
  curve.arcLengthDivisions = fine.length * 4;
  const length = curve.getLength(), count = Math.round(length / 2.5);
  const samples = curve.getSpacedPoints(count).map(p => ({ p, ...field.support(p) }));
  samples.forEach((sample, i) => {
    if (sample.weights) return;
    // Where the chain bridges a hollow, take the nearest supported sample.
    const other = samples.filter(s => s.distance != null).reduce((a, b) =>
      a.p.distanceToSquared(sample.p) < b.p.distanceToSquared(sample.p) ? a : b);
    samples[i] = { p: sample.p, normal: other.normal, weights: other.weights };
  });
  const smooth = samples.map((_, i) => {
    const weights = new Map(), out = new Vector3();
    let total = 0;
    for (let j = -4; j <= 4; j++) {
      const s = samples[MathUtils.clamp(i + j, 0, count)], w = 5 - Math.abs(j);
      for (const [bone, v] of s.weights) weights.set(bone, (weights.get(bone) ?? 0) + v * w);
      out.addScaledVector(s.normal, w);
      total += w;
    }
    for (const [bone, v] of weights) weights.set(bone, v / total);
    return { weights, out: out.normalize() };
  });
  const path = { length };
  const at = s => {
    const k = MathUtils.clamp(s / length * count, 0, count), i = Math.min(count - 1, Math.floor(k)), t = k - i;
    const p = samples[i].p.clone().lerp(samples[i + 1].p, t);
    const along = samples[Math.min(count, i + 2)].p.clone().sub(samples[Math.max(0, i - 1)].p).normalize();
    const out = smooth[i].out.clone().lerp(smooth[i + 1].out, t);
    out.addScaledVector(along, -out.dot(along)).normalize();
    const weights = new Map();
    for (const [j, share] of [[i, 1 - t], [i + 1, t]]) for (const [bone, v] of smooth[j].weights) {
      weights.set(bone, (weights.get(bone) ?? 0) + v * share);
    }
    const half = 1 - Math.abs(2 * s / length - 1), side = p.x > 0 ? 0 : 1;
    const lift = out.clone().setX(out.x + (side ? -2 : 2)).normalize();
    const raise = [0, 1].map(k => lift.clone().multiplyScalar(k === side ? smoothstep(half, .06, .2) * (1 - smoothstep(half, .9, 1)) : 0));
    return { p, along, out, weights, raise, s, path };
  };
  return Object.assign(path, { at });
}

// X runs along the chain, Y across it and Z away from the body.
const frameOf = ({ p, along, out }) => new Matrix4().makeBasis(along, out.clone().cross(along), out).setPosition(p);

// What each vertex of a mesh rides on: its path, how far along, and whether it
// hangs from there.
const rides = new WeakMap();

// Collects shapes in socket millimetres with the weights each one follows, and
// adds one skinned draw per finish. The figure is still in its bind pose. A
// `rigid` piece hangs from its socket instead.
function bench({ id, frame, socket, addMesh, own }, rigid = false) {
  const toMetres = (rigid ? new Matrix4() : frame.clone().invert()).scale(new Vector3(.001, .001, .001)), skins = new Map();
  const four = weights => {
    if (!skins.has(weights)) {
      const top = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((s, [, w]) => s + w, 0);
      while (top.length < 4) top.push([0, 0]);
      skins.set(weights, [top.map(([bone]) => bone), top.map(([, w]) => w / sum)]);
    }
    return skins.get(weights);
  };
  return function finish(name, color, metalness, roughness, look = {}) {
    const positions = [], normals = [], indices = [], joints = [], weights = [], tints = [], raised = [[], []], ride = [];
    const p = new Vector3(), n = new Vector3(), matrix = new Matrix4();
    const { kind, ...settings } = look;
    return {
      // `at` is the place on the path that the shape follows.
      add(shape, place, { weights: skin, raise, path, s, hung }, tint) {
        const { position, normal } = shape.attributes, base = positions.length / 3;
        matrix.multiplyMatrices(toMetres, place);
        ride.push({ path, s, hung, count: position.count });
        for (let i = 0; i < position.count; i++) {
          positions.push(...p.fromBufferAttribute(position, i).applyMatrix4(matrix).toArray());
          normals.push(...n.fromBufferAttribute(normal, i).transformDirection(matrix).toArray());
          if (tint) tints.push(...tint);
          if (rigid) continue;
          const [bones, shares] = four(skin);
          joints.push(...bones);
          weights.push(...shares);
          raise.forEach((v, side) => raised[side].push(...n.copy(v).multiplyScalar(.001).toArray()));
        }
        for (const i of shape.index.array) indices.push(base + i);
      },
      done() {
        const g = own(new BufferGeometry()), label = 'Accessory_' + id + '_' + name;
        g.setAttribute('position', new Float32BufferAttribute(positions, 3));
        g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
        if (tints.length) g.setAttribute('color', new Float32BufferAttribute(tints, 3));
        g.setIndex(indices);
        if (!rigid) {
          g.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
          g.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
          // Millimetres along the socket axes, which match the figure's.
          g.morphAttributes.position = raised.map(values => new Float32BufferAttribute(values, 3));
          g.morphTargetsRelative = true;
        }
        const material = own(new MeshStandardMaterial({ name: label, color, metalness, roughness, vertexColors: tints.length > 0, ...settings }));
        if (kind) material.userData.finish = kind;
        const mesh = new (rigid ? Mesh : SkinnedMesh)(g, material);
        mesh.name = label + '_' + socket;
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.userData.contact = false;
        if (!rigid) rides.set(mesh, ride);
        mesh.userData.soft = !rigid;
        addMesh(mesh);
        return mesh;
      },
    };
  };
}

// A closed wire along centre(t), with round section. The loop stays close to
// the XY plane, which gives every section its frame.
function wire(centreline, thickness, around, sides, offset = 0) {
  const positions = [], normals = [], indices = [];
  const points = Array.from({ length: around }, (_, i) => centreline(tau * (i + offset) / around));
  points.forEach((p, i) => {
    const along = points[(i + 1) % around].clone().sub(points[(i + around - 1) % around]).normalize();
    const u = point(along.y, -along.x, 0).normalize(), v = along.clone().cross(u);
    for (let j = 0; j < sides; j++) {
      const a = tau * (j + .5) / sides, n = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
      normals.push(...n.toArray());
      positions.push(...p.clone().addScaledVector(n, thickness / 2).toArray());
      const next = (j + 1) % sides, row = i * sides, other = (i + 1) % around * sides;
      indices.push(row + j, row + next, other + j, row + next, other + next, other + j);
    }
  });
  const g = new BufferGeometry().setIndex(indices);
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  return g;
}

// Skin a row of sections. Each section is a list of runs of points. Runs
// do not share vertices, so every chamfer and facet keeps a crisp edge.
function loft(sections, closed = true) {
  const positions = [], indices = [], rows = sections.length;
  sections[0].forEach((run, r) => {
    const base = positions.length / 3, width = run.length;
    for (const section of sections) for (const p of section[r]) positions.push(p.x, p.y, p.z);
    for (let i = 0; i < (closed ? rows : rows - 1); i++) for (let k = 0; k < width - 1; k++) {
      const a = base + i * width + k, b = base + (i + 1) % rows * width + k;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  });
  const g = new BufferGeometry().setIndex(indices);
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}

// Turn runs of [radius, height] about Z, from the back to the front.
// `tall` draws the circle out into an oval along Y.
const spun = (runs, around, tall = 1) => loft(Array.from({ length: around }, (_, i) => {
  const x = Math.cos(tau * i / around), y = tall * Math.sin(tau * i / around);
  return runs.map(run => run.map(([r, z]) => point(r * x, r * y, z)));
}));
// Straight facets between successive points of a profile.
const facets = points => points.slice(1).map((p, i) => [points[i], p]);

// Flat stock along X with chamfered edges and slightly rounded corners. A
// `crown` domes the face so that it catches a gradient of light.
function stock(length, width, depth, { corner = .35, chamfer = .18, crown = 0, steps = 3 } = {}) {
  const x = length / 2, y = width / 2, z = depth / 2, sections = [];
  for (const [sx, sy, turn] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]]) for (let i = 0; i <= steps; i++) {
    const a = tau / 4 * (turn + i / steps);
    const edge = (inset, h) => point(sx * (x - corner) + (corner - inset) * Math.cos(a), sy * (y - corner) + (corner - inset) * Math.sin(a), h);
    const spine = h => point(MathUtils.clamp(sx * x, -Math.max(0, x - y), Math.max(0, x - y)), 0, h);
    sections.push([[spine(-z), edge(chamfer, -z)], [edge(chamfer, -z), edge(0, chamfer - z)], [edge(0, chamfer - z), edge(0, z - chamfer)],
      [edge(0, z - chamfer), edge(chamfer, z)], [edge(chamfer, z), edge(chamfer, z).lerp(spine(z), .45).setZ(z + .75 * crown), spine(z + crown)]]);
  }
  return loft(sections);
}

// Links are ovals of the given outer size. `twist` lifts opposite corners,
// as in a curb chain, so that flat links pass through one another. `cut`
// files the wire to six flats. `rolls` turn successive links about the
// chain, and `rise` is half the depth of the finished chain. `fine` is the
// closer version for the front, where people look.
function style({ long, wide, gauge, twist = 0, rolls, around = 12, sides = 4, cut = false }) {
  const a = (long - gauge) / 2, b = (wide - gauge) / 2, straight = a - b;
  // An untwisted link has straight sides between two half rounds.
  const line = t => {
    const x = Math.cos(t), y = Math.sin(t);
    return point(straight * (twist ? MathUtils.clamp(x * 1.6, -1, 1) : Math.sign(x)) + b * x, b * y, twist * Math.sin(2 * t));
  };
  const make = (around, sides) => cut ? loft(Array.from({ length: around }, (_, i) => {
    const t = tau * (i + .5) / around, p = line(t), along = line(t + .01).sub(line(t - .01)).normalize();
    const u = point(along.y, -along.x, 0).normalize(), v = along.clone().cross(u);
    const corners = Array.from({ length: 7 }, (_, j) => p.clone().addScaledVector(u, .56 * gauge * Math.cos(tau * j / 6))
      .addScaledVector(v, -.54 * gauge * Math.sin(tau * j / 6)));
    return facets(corners);
  })) : wire(line, gauge, around, sides, .5);
  return { shape: make(around, sides), fine: make(around + 4, sides + 2), rolls, pitch: 2 * a - gauge, gauge, rise: Math.max(...rolls.map(r => Math.abs(Math.sin(r)) * b + Math.cos(r) * twist)) + gauge / 2 };
}
const cross = [tau / 8, -tau / 8];
const styles = {
  cable: () => style({ long: 3, wide: 1.9, gauge: .44, rolls: cross }),
  curb: () => style({ long: 4.1, wide: 3.1, gauge: .74, twist: .42, rolls: [0], cut: true }),
  belcher: () => style({ long: 3.7, wide: 2.8, gauge: .58, rolls: cross }),
  trace: () => style({ long: 4.2, wide: 2.5, gauge: .48, rolls: cross }),
  clip: () => style({ long: 10, wide: 3.2, gauge: .8, rolls: cross }),
};

// Lay links between two places on the path, with a pitch that fits exactly.
function links(metal, path, from, to, { shape, fine, rolls, pitch }) {
  const count = Math.round((to - from) / pitch), gap = (to - from) / count, roll = new Matrix4();
  for (let i = 0; i < count; i++) {
    const s = from + (i + .5) * gap, at = path.at(s);
    metal.add(Math.abs(s - path.length / 2) < 25 ? fine : shape, frameOf(at).multiply(roll.makeRotationX(rolls[i % rolls.length])), at);
  }
}

// A lobster clasp across the nape. A ring takes the last link at one end and
// the hook closes on the ring at the other.
const claspLength = 12;
function clasp(metal, path, lift) {
  const at = path.at(0), end = path.at(path.length);
  at.along = path.at(5).p.sub(path.at(path.length - 5).p).normalize();
  at.out.add(end.out).normalize();
  at.p.addScaledVector(at.out, lift);
  const place = frameOf(at), put = shape => metal.add(shape, place, at);
  const line = t => point(-.3 + 3.2 * Math.cos(t), 1.7 * Math.sin(t) * (1 - .3 * Math.cos(t)), 0);
  // A cast bar along the loop, heavy at the pivot, with cushioned faces and a
  // narrow flat down each side. Sections of no size close the two ends.
  const bar = (from, to, steps, width, depth) => loft(Array.from({ length: steps + 3 }, (_, i) => {
    const k = MathUtils.clamp((i - 1) / steps, 0, 1), t = lerp(from, to, k), p = line(t);
    const along = line(t + .01).sub(line(t - .01)).normalize(), u = point(along.y, -along.x, 0);
    const size = i === 0 || i === steps + 2 ? 0 : 1, w = size * width(k) / 2, d = size * depth / 2;
    const run = corners => corners.map(([x, z]) => p.clone().addScaledVector(u, w * x).setZ(d * z));
    const face = [[1, .35], [.88, .7], [.55, .95], [0, 1.04], [-.55, .95], [-.88, .7], [-1, .35]];
    return [run([[1, -.35], [1, .35]]), run(face), run([[-1, .35], [-1, -.35]]), run(face.map(([x, z]) => [-x, -z]))];
  }), false);
  put(bar(-.75, 3.75, 20, k => lerp(1.75, .85, smoothstep(k, 0, .75)), 1.45));
  put(bar(3.83, tau - .62, 7, () => .72, 1.05));
  // The thumb tab of the gate, its rivet and the swivel with its ring.
  put(stock(1.5, .62, .95, { corner: .2, chamfer: .12 }).rotateZ(.35).translate(1.15, -1.95, 0));
  put(spun(facets([[0, -.86], [.38, -.86], [.46, -.78], [.46, .78], [.38, .86], [0, .86]]), 14).translate(2.5, -.75, 0));
  put(wire(t => point(4.45 + .95 * Math.cos(t), .95 * Math.sin(t), 0), .5, 16, 6));
  put(wire(t => point(1.4 * Math.cos(t), 1.4 * Math.sin(t), 0), .5, 18, 6).rotateX(tau / 6).translate(-4.4, 0, 0));
  // The maker's tag, a small oval with a raised rim, hangs flat from the ring.
  const down = new Vector3().setFromMatrixColumn(place, 1).y > 0 ? -1 : 1;
  put(wire(t => point(.62 * Math.cos(t), .62 * Math.sin(t), 0), .34, 12, 5).rotateY(tau / 4).translate(4.45, down * 1.3, 0));
  put(spun(facets([[0, -.2], [1.02, -.2], [1.12, -.1], [1.12, .14], [1.04, .22], [.9, .22], [.84, .12], [0, .12]]), 28, 1.5)
    .translate(4.45, down * 3.45, 0));
}

// Run a chain from clasp to clasp, with a gap at the front when a bar or the
// like takes its place.
function lay(metal, path, chain, gap = 0) {
  const half = path.length / 2, start = claspLength / 2 - .5;
  if (!gap) links(metal, path, start, path.length - start, chain);
  else {
    links(metal, path, start, half - gap, chain);
    links(metal, path, half + gap, path.length - start, chain);
  }
  clasp(metal, path, 1.3);
}

// Clearance along the half path. Skin and cloth shift most over the shoulders.
// A zip needs extra room at the front, and so does a bail of half depth `deep`.
const margin = .7;
// A string on the closed surface is measured against the zip itself, and needs less.
const easing = (surfaces, rise, deep = 0, closed = false) => {
  const worn = name => surfaces.some(({ material }) => material === name);
  const zip = worn('Garment_outerwear') ? closed ? .8 : 2 : 0, sides = zip || worn('Garment_top') ? 1.3 : 1.2;
  return t => margin + .5 * (1 - smoothstep(t, .03, .1)) + Math.max(rise(t), deep * smoothstep(t, .88, .94)) +
    sides * smoothstep(t, .08, .25) * (1 - smoothstep(t, .8, .97)) + zip * smoothstep(t, .75, .9);
};

// The frame of a pendant at the lowest point. It tips forward about its bail
// until its back clears the chest. The piece is `width` wide and spans `from`
// to `to` below the hinge, and `back(s)` is its depth behind the hinge there.
function hang(field, path, { width, from, to, back }) {
  const at = path.at(path.length / 2), { p } = at;
  let pitch = 0;
  if (field.closed) return flat(field, at, { width, from, to, back });
  for (let down = 1; down <= to; down += 1) for (const x of [-1.3, -1, -.5, 0, .5, 1, 1.3]) {
    const z = field.front(x * width / 2, p.y - down) - p.z, far = Math.hypot(z, down);
    if (z < -60 || far < from || far > to + 1) continue;
    const deep = back(far) * Math.max(.5, 1 - .35 * x * x) + margin + .6;
    pitch = Math.max(pitch, Math.atan2(z, down) + Math.asin(Math.min(1, deep / far)));
  }
  return hinged(field, at, new Matrix4().makeRotationX(-Math.min(pitch, 1.5)).setPosition(p), from, to);
}

// On an adult it lies along the closed surface with its face outwards. It tips a
// little from there to clear a fold, and its bail gives a little room to lift it.
const degree = tau / 360;
function tilt(field, p, { width, from, to, back }) {
  const q = new Vector3(), way = new Vector3(), points = [];
  let slope = 0;
  for (let turn = 0; turn < 3; turn++) {
    way.set(0, 0, 0);
    for (let s = from; s <= to; s += 1) way.add(field.closed(q.set(0, p.y - s * Math.cos(slope), p.z + s * Math.sin(slope))).way);
    slope = Math.atan2(way.y, way.z);
  }
  for (let down = .5; down <= to; down += .5) for (const x of [-1, -.7, -.35, 0, .35, .7, 1]) {
    const z = field.front(x * width / 2, p.y - down) - p.z;
    if (z > -60) points.push({ x, y: -down, z });
  }
  const need = pitch => Math.max(0, ...points.map(({ x, y, z }) => {
    const c = Math.cos(pitch), d = Math.sin(pitch), s = z * d - y * c;
    return s < from || s > to ? 0 : z * c + y * d + back(s) * Math.max(.5, 1 - .35 * x * x) + margin + .3;
  }));
  // Below a crew neck the chest looks up. There it stands on its lower edge,
  // halfway between the chest and plumb.
  const steep = slope * (1 - .5 * smoothstep(slope, 35 * degree, 50 * degree));
  if (steep < slope) return { pitch: steep, lift: Math.min(7, need(steep)) };
  let pitch = slope, best = Infinity;
  for (let k = 0; k <= 12; k++) for (const side of [1, -1]) {
    const cost = need(slope + side * degree * k) + .08 * k;
    if (cost < best - 1e-6) [best, pitch] = [cost, slope + side * degree * k];
  }
  return { pitch, lift: need(pitch) };
}
function flat(field, at, spec) {
  const { pitch, lift } = tilt(field, at.p, spec), place = new Matrix4().makeRotationX(-pitch);
  place.setPosition(at.p.clone().addScaledVector(new Vector3().setFromMatrixColumn(place, 2), lift));
  return hinged(field, at, place, spec.from, spec.to);
}

// A short piece swings free in its eye, so it is plumb. Where the `backs` of it would
// be under skin or cloth it tips forward until they are clear. A chest that stands
// further out than this goes past the piece, as in figureContact.
const deepest = 15;
function dangle(field, at, backs, radius, from, to) {
  const q = new Vector3(), place = new Matrix4();
  for (let pitch = 0; pitch <= 80; pitch += .25) {
    place.makeRotationX(-pitch * degree).setPosition(at.p);
    if (backs.every(p => {
      const under = field.front(q.copy(p).applyMatrix4(place).x, q.y) - q.z;
      return under <= -radius || under > deepest;
    })) break;
  }
  return hinged(field, at, place, from, to);
}
function hinged(field, at, place, from, to) {
  // The spine bends between the hinge and the foot of a long piece. Let it
  // follow the chest below as well as its chain.
  const below = field.support(point(0, -(from + to) / 2, 0).applyMatrix4(place)), weights = new Map();
  for (const part of [at.weights, below?.weights ?? at.weights]) for (const [bone, v] of part) weights.set(bone, (weights.get(bone) ?? 0) + v / 2);
  return { place, at: { ...at, weights, hung: place } };
}

// A tapered strap of sheet metal over the chain, with a ring below it.
function bail(put) {
  const sections = Array.from({ length: 22 }, (_, i) => {
    const t = tau * i / 22, top = .5 + .5 * Math.sin(t), half = lerp(.55, 1.35, top), z = 1.15 * Math.cos(t) * lerp(.62, 1, top);
    const y = -.75 + 1.95 * Math.sin(t), r = point(0, Math.sin(t), 1.5 * Math.cos(t)).normalize();
    const at = (x, out) => point(x, y + out * r.y, z + out * r.z);
    return facets([at(half - .1, .17), at(.1 - half, .17), at(-half, .07), at(-half, -.17), at(half, -.17), at(half, .07), at(half - .1, .17)]);
  });
  put(loft(sections));
  put(wire(t => point(.85 * Math.cos(t), .85 * Math.sin(t), 0), .38, 18, 6).translate(0, -3.2, 0));
}

// A round brilliant of radius 1 with its girdle at z = 0: table, stars, kites
// and halves above, mains and halves below. Every facet is flat.
function brilliant() {
  const ring = (n, r, z, turn = 0) => Array.from({ length: n }, (_, i) => point(r * Math.cos(tau * (i + turn) / n), r * Math.sin(tau * (i + turn) / n), z));
  const table = ring(8, .56, .32), star = ring(8, .78, .19, .5), top = ring(16, 1, .03), base = ring(16, 1, -.03);
  const low = ring(8, .3, -.62, .5), tip = point(0, 0, -.86), faces = [];
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8, a = 2 * i, b = a + 1, c = 2 * j, h = (i + 7) % 8;
    faces.push([point(0, 0, .32), table[i], table[j]], [table[i], star[i], table[j]],
      [table[i], star[h], top[a]], [table[i], top[a], star[i]], [star[i], top[a], top[b]], [star[i], top[b], top[c]],
      [top[a], base[a], base[b]], [top[a], base[b], top[b]], [top[b], base[b], base[c]], [top[b], base[c], top[c]],
      [base[a], low[i], base[b]], [base[b], low[i], base[c]], [base[a], low[h], low[i]], [low[h], tip, low[i]]);
  }
  const g = new BufferGeometry().setFromPoints(faces.flat());
  g.computeVertexNormals();
  return g.setIndex(faces.flat().map((_, i) => i));
}

// A six millimetre stone in a tapered bezel. The wall is spun over the girdle,
// cut bright on the inside and edged with a row of fine grains. `tall` makes
// the stone and its setting oval.
function setting(put, putStone, tall = 1) {
  put(spun(facets([[1.75, -1.2], [1.75, -2], [1.95, -2.1], [2.35, -2.1], [2.5, -1.98], [3.5, .55], [3.5, 1.12], [3.38, 1.26], [3.16, 1.26],
    [2.86, .98], [2.8, .35], [1.75, -1.2]]), 48, tall));
  for (let i = 0; i < 44; i++) put(new SphereGeometry(.19, 6, 4).translate(3.52 * Math.cos(tau * i / 44), 3.52 * tall * Math.sin(tau * i / 44), .86));
  // Scale the normals along with the facets.
  putStone(brilliant().applyMatrix4(new Matrix4().makeScale(3, 3 * tall, 3)).translate(0, 0, .74));
}

// How wide the pieces are, how far below the hinge they go, and their depth behind it.
const shapes = {
  pendant: { width: 7, from: 4.4, to: 10.4, back: () => 2.1 },
  locket: { width: 15, from: 5, to: 25, back: s => .7 + 1.75 * Math.max(0, 1 - ((s - 15.1) / 10) ** 2) },
  medallion: { width: 12.6, from: 6, to: 18.8, back: () => 1.1 },
};

function bezelPendant({ field, path, metal, finish, options }) {
  const { place, at } = hang(field, path, shapes.pendant);
  const stone = finish('stone', options.stone ?? '#1c4384', .05, .03, { kind: 'gem' });
  const put = into => shape => into.add(shape.translate(0, -7.35, 0), place, at);
  bail(shape => metal.add(shape, place, at));
  setting(put(metal), put(stone));
  stone.done();
}

// The oval case is turned and then drawn out along Y. `relief` gives the
// height of its lid, so the engraving lies in the surface.
function locketPendant({ field, path, metal, finish, color }) {
  const { place, at } = hang(field, path, shapes.locket);
  const put = (shape, into = metal) => into.add(shape.translate(0, -15.1, 0), place, at), tall = 1.24, r = 8.2;
  const lid = [[8.2, .12], [8.2, .75], [7.95, 1.02], [7.4, 1.08], [7.1, 1.3], [6.2, 1.85], [4.6, 2.4], [2.4, 2.75], [0, 2.85]];
  bail(shape => metal.add(shape, place, at));
  // Both shells have a straight wall and a stepped rim around the dome, with
  // a shadow line between them.
  const shell = [...facets(lid.slice(0, 5)), lid.slice(4)];
  put(spun(shell, 56, tall));
  put(spun(shell.map(run => run.map(([x, z]) => [x, -.85 * z]).reverse()).reverse(), 56, tall));
  put(spun([[[7.85, -.14], [7.85, .14]]], 40, tall));
  put(wire(t => point(.95 * Math.cos(t), .95 * Math.sin(t), 0), .55, 18, 8).translate(0, r * tall + .7, 0));
  for (const y of [-1.7, 0, 1.7]) put(spun(facets([[0, -.8], [.44, -.8], [.56, -.68], [.56, .68], [.44, .8], [0, .8]]), 14).rotateX(tau / 4).translate(-r - .25, y, 0));
  put(new SphereGeometry(.6, 10, 8).scale(.8, 1.7, 1).translate(r + .1, 0, 0));
  const relief = q => {
    const d = Math.hypot(q.x, q.y / tall), i = Math.max(1, lid.findIndex(([x]) => x <= d));
    return lerp(lid[i - 1][1], lid[i][1], (lid[i - 1][0] - d) / (lid[i - 1][0] - lid[i][0]));
  };
  const cut = finish('engraving', '#' + new Color(color).multiplyScalar(.5).getHexString(), .9, .36);
  // One pass of the graver: a tapered V between two low burrs.
  const engrave = (line, width = .3, steps = 7) => {
    const on = (x, y, h) => point(x, y, relief({ x, y }) + h);
    const a = new Vector2(), b = new Vector2();
    put(loft(Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps, w = width * Math.max(.04, Math.sin(Math.PI * t ** .8)) / 2;
      a.set(...line(t));
      b.set(...line(t + .01)).sub(new Vector2(...line(t - .01))).normalize();
      const at = (d, h) => on(a.x - b.y * d * w, a.y + b.x * d * w, h);
      const lip = .015 + .3 * w;
      return facets([at(1.35, -.02), at(1, lip), at(0, .012), at(-1, lip), at(-1.35, -.02)]);
    }), false), cut);
  };
  const polar = (d, a) => [d * Math.cos(a), d * tall * Math.sin(a)];
  // A border of slanting cuts around a polished field, with a small flower of
  // eight petals in the middle and a vein in each.
  for (let i = 0; i < 44; i++) engrave(t => polar(5.95 + .95 * t, tau * (i + .55 * t) / 44), .3, 3);
  for (let i = 0; i < 8; i++) {
    const a = tau * i / 8;
    for (const s of [-1, 1]) engrave(t => polar(.55 + 2.15 * t, a + s * .36 * Math.max(0, Math.sin(Math.PI * t)) ** .8), .26, 6);
    engrave(t => polar(.8 + 1.1 * t, a), .16, 3);
  }
  put(new SphereGeometry(.4, 12, 6).scale(1, 1, .45).translate(0, 0, 2.86), cut);
  cut.done();
}

const barHalf = 16;
function barPiece({ path, metal }) {
  const at = path.at(path.length / 2), place = frameOf(at);
  metal.add(stock(2 * barHalf, 2.4, 1.4, { corner: .3, chamfer: .2, crown: .22 }), place, at);
  for (const side of [-1, 1]) {
    metal.add(wire(t => point(.72 * Math.cos(t), .72 * Math.sin(t), 0), .5, 16, 6).translate(side * (barHalf + .55), 0, 0), place, at);
    metal.add(wire(t => point(.95 * Math.cos(t), .95 * Math.sin(t), 0), .4, 16, 6).rotateX(tau / 4).translate(side * (barHalf + 1.75), 0, 0), place, at);
  }
}

// A fine chain with whatever hangs from it. `color` tints all of the metal.
function simple(id, { length, chain, hue = gold, load, bar = 0, deep, extra, hung }) {
  return context => {
    const { color = hue, local, surfaces } = context, field = contactField(context, span), finish = bench({ id, ...context });
    const kind = styles[chain](), radius = easing(surfaces, () => kind.rise, deep, !!field.closed);
    const path = follow(field, drape(field, neckRoot(local), { length, load, bar, radius }), radius, null, hung);
    Object.assign(path, { load, bar, rise: kind.rise });
    const metal = finish('metal', color, .92, .24);
    lay(metal, path, kind, bar);
    extra?.({ ...context, field, path, metal, finish, color });
    metal.done();
  };
}
const neckRoot = local => local('neck_01').add(point(0, 10, 14));
const span = [-140, 260];

// A short trace chain with small beads and a longer paper-clip chain with a
// coin. The second settles around the first, which keeps the clasps apart.
function layered(context) {
  const { color = gold, local, surfaces } = context, field = contactField(context, span), finish = bench({ id: 'layered_chains', ...context });
  const others = [], metal = finish('metal', color, .92, .24);
  const add = (chain, { deep, ...settings }) => {
    const kind = styles[chain](), radius = easing(surfaces, () => kind.rise, deep, !!field.closed);
    const nodes = drape(field, neckRoot(local), { ...settings, radius, others });
    others.push({ nodes, radius: kind.rise });
    const path = Object.assign(follow(field, nodes, radius, null, settings.hung), { load: settings.load, rise: kind.rise });
    lay(metal, path, kind);
    return path;
  };
  const short = add('trace', { length: 425 });
  for (const t of [-.2, -.12, -.04, .04, .12, .2]) {
    const at = short.at(short.length * (.5 + t));
    metal.add(new SphereGeometry(1.35, 12, 8), frameOf(at), at);
  }
  const long = add('clip', { length: 510, load: 8, deep: 2.9, hung: shapes.medallion });
  const { place, at } = hang(field, long, shapes.medallion);
  const put = shape => metal.add(shape.translate(0, -12.4, 0), place, at);
  // Wide enough for the links of this chain.
  bail(shape => metal.add(shape.scale(1.3, 1.3, 1.3), place, at));
  put(wire(t => point(.95 * Math.cos(t), .95 * Math.sin(t), 0), .6, 16, 6).translate(0, 7.2, 0));
  // A struck coin with a raised rim and a sunburst.
  put(spun(facets([[0, -.55], [6.25, -.55], [6.4, -.4], [6.4, .5], [6.27, .64], [5.72, .64], [5.5, .25], [0, .25]]), 48));
  for (let i = 0; i < 16; i++) {
    const long = i % 2 ? 1.7 : 2.7;
    put(new CylinderGeometry(.05, .3, long, 6).scale(1, 1, .7).translate(0, 1.95 + long / 2, .32).rotateZ(tau * i / 16));
  }
  put(new SphereGeometry(1.4, 16, 8).scale(1, 1, .4).translate(0, 0, .3));
  metal.done();
}

// A sphere of even triangles that share their vertices, so it shades smooth.
function pearl(detail) {
  const { position } = new IcosahedronGeometry(1, detail).attributes, seen = new Map(), points = [], index = [];
  for (let i = 0; i < position.count; i++) {
    const p = new Vector3().fromBufferAttribute(position, i), key = p.toArray().map(v => Math.round(v * 1e4)).join();
    if (!seen.has(key)) {
      seen.set(key, points.length);
      points.push(p);
    }
    index.push(seen.get(key));
  }
  const g = new BufferGeometry().setFromPoints(points).setIndex(index);
  return g.setAttribute('normal', g.attributes.position);
}

// Pearls graduate from the nape to the front and touch over tiny silk knots.
function pearls(context) {
  const { color = gold, local, surfaces } = context, field = contactField(context, span), finish = bench({ id: 'pearl_strand', ...context });
  const size = t => lerp(2.6, 3.7, smoothstep(t, .15, 1)), radius = easing(surfaces, size, 0, !!field.closed);
  const path = follow(field, drape(field, neckRoot(local), { length: 450, radius }), radius), half = path.length / 2;
  path.rise = size(1);
  const nacre = finish('pearls', '#e8d7c0', 0, .2, { kind: 'pearl' }), silk = finish('silk', '#e9dfcf', 0, .8, { kind: 'fabric' });
  const metal = finish('clasp', color, .92, .24), random = generator(433);
  const ball = pearl(3), fine = pearl(4), knot = new SphereGeometry(.62, 5, 4), matrix = new Matrix4();
  let reachEnd = 0;
  for (const side of [-1, 1]) for (let s = side < 0 ? 0 : 2 * size(1) + .3; s < half - 7.5;) {
    const r = size(1 - s / half), at = path.at(half + side * s), k = r * (1 + .02 * (random() - .5));
    // The overtone of each pearl drifts between rose, cream and pale green.
    const rose = random(), green = random(), tone = .88 + .12 * random();
    nacre.add(s < 36 ? fine : ball, frameOf(at).multiply(matrix.makeScale(k, k, k * .99)), at, [tone * lerp(1, .95, green), tone * lerp(1, .925, rose), tone * lerp(.93, 1, rose)]);
    const next = path.at(half + side * (s + r + .1));
    silk.add(knot, frameOf(next), next);
    reachEnd = Math.max(reachEnd, s + r);
    s += 2 * r + .3;
  }
  // A fluted barrel clasp with a collar and a ring at either end.
  const at = path.at(0), long = half - reachEnd - 1.4;
  at.along = path.at(5).p.sub(path.at(path.length - 5).p).normalize();
  at.p.addScaledVector(at.out, .5);
  const place = frameOf(at), put = shape => metal.add(shape, place, at);
  put(loft(Array.from({ length: 36 }, (_, i) => {
    const a = tau * i / 36, flute = 1 - .085 * Math.abs(Math.sin(6 * a));
    const ring = (x, r) => point(x, -r * Math.cos(a), r * Math.sin(a));
    const barrel = Array.from({ length: 7 }, (_, k) => ring(long * (k / 3 - 1) * .8, flute * 2.25 * Math.sqrt(1 - (.72 * (k / 3 - 1)) ** 2)));
    const end = side => [[.8, 1.75], [.83, 1.85], [.93, 1.85], [.96, 1.75], [1, .5]].map(([x, r]) => ring(side * x * long, r));
    return [...facets(end(-1).reverse()), barrel, ...facets(end(1))];
  })));
  for (const side of [-1, 1]) put(wire(t => point(.75 * Math.cos(t), .75 * Math.sin(t), 0), .42, 14, 6).translate(side * (long + .55), 0, 0));
  nacre.done();
  silk.done();
  metal.done();
}

// The sloping plane of a choker, below the jaw and above any neckline. A
// collar that reaches the jaw leaves no bare throat, so go around it instead.
function throatline(surfaces) {
  const near = (test, x) => surfaces.filter(({ material }) => test(material)).flatMap(({ vertices }) => vertices.filter(p => Math.abs(p.x) < x));
  const skin = near(name => !name.startsWith('Garment_'), 8), cloth = near(name => name.startsWith('Garment_'), 25);
  const throat = Math.max(...skin.filter(p => p.y > -52 && p.y < -35).map(p => p.z));
  const nape = Math.min(...skin.filter(p => Math.abs(p.y) < 20).map(p => p.z));
  const jaw = Math.min(...skin.filter(p => p.y > -40 && p.z > throat + 25).map(p => p.y));
  const hem = side => Math.max(-Infinity, ...cloth.filter(p => p.y < 60 && side * (p.z - (throat + nape) / 2) > 0).map(p => p.y)) + 5;
  // Without a modelled throat and chin, take the plane of an average neck.
  if (![throat, nape, jaw].every(Number.isFinite)) return { level: -7, slope: .46, gap: 1.5, limit: 112 };
  if (hem(1) > jaw - 3) return { level: -10, slope: .4, gap: 6, limit: 105 };
  const front = Math.max(hem(1), jaw - 32), back = Math.max(hem(-1), front + 38);
  const slope = (back - front) / (throat - nape);
  // The neckline may rise above the plane between the throat and the nape.
  const level = Math.max(front + slope * throat, ...near(name => name.startsWith('Garment_'), 60).map(p => p.y + slope * p.z + 6));
  return { level, slope, gap: 1.5, limit: 112 };
}

// One plate of an omega chain: a D section across the chain, with a chamfer
// at either end.
function plate(length, width, depth, chamfer = .14) {
  const outline = [...Array.from({ length: 8 }, (_, i) => [Math.cos(tau * i / 14), Math.max(0, Math.sin(tau * i / 14)) ** .8]), [-.92, -.35], [.92, -.35]];
  return loft(outline.map(([y, z]) => {
    const at = (x, inset) => point(x, y * (width / 2 - inset), z * (depth - inset)), x = length / 2;
    return facets([point(-x, 0, 0), at(-x, chamfer), at(chamfer - x, 0), at(x - chamfer, 0), at(x, chamfer), point(x, 0, 0)]);
  }));
}

// An omega chain: narrow domed plates on a hidden mesh, worn close to the
// throat. It bridges the hollows of the neck like the taut band it is, and
// stays in its plane where the chin would push it down.
function choker(context) {
  const { color = gold, surfaces } = context, field = contactField(context, [-120, 70]), finish = bench({ id: 'choker', ...context });
  const { level, slope, gap: rise, limit } = throatline(surfaces);
  const outline = section(surfaces, level, 3, rise + .1, slope, limit)(), nodes = [...outline.slice(48), ...outline.slice(0, 49)];
  const path = follow(field, nodes, () => rise, p => p.setY(level - slope * p.z)), metal = finish('metal', color, .92, .2), mesh = finish('core', color, .85, .42);
  const start = claspLength / 2 - .5, count = Math.round((path.length - 2 * start) / 1.9), gap = (path.length - 2 * start) / count;
  const slat = plate(gap - .07, 3.2, .62), inner = new BoxGeometry(gap, 2.2, .5).translate(0, 0, -.1);
  for (let i = 0; i < count; i++) {
    const at = path.at(start + (i + .5) * gap), place = frameOf(at);
    metal.add(slat, place, at);
    mesh.add(inner, place, at);
  }
  clasp(metal, path, .7);
  metal.done();
  mesh.done();
}

// One weft cord of a grosgrain ribbon: rounded across, with its ends turned at
// the selvedge. Neighbours share their end sections.
function cord(length, width, depth) {
  const y = width / 2, z = depth / 2, x = length / 2;
  const outline = [[y, 0], [y - .16, .85 * z], [0, z], [.16 - y, .85 * z], [-y, 0], [.16 - y, -.85 * z], [y - .16, -.85 * z]];
  return loft(outline.map(([b, c]) => [[[-x, 0], [-.5 * x, 1], [.5 * x, 1], [x, 0]].map(([a, k]) =>
    point(a, b * lerp(.965, 1, k), c * lerp(.6, 1, k)))]));
}

// A grosgrain ribbon close to the throat. Its ends are held in clamps at the
// nape, and a slider at the front carries an oval stone in a bezel. The ribbon
// lies on the neck and follows its skin. Only its front goes rigidly with the
// joint that the stone swings from, so there it leaves room for the throat.
function collar(context) {
  const { color = ink, surfaces, figure, socket } = context, field = contactField(context, [-120, 70]), worn = bench({ id: 'collar', ...context }), finish = bench({ id: 'collar', ...context }, true);
  const { level, slope, gap, limit } = throatline(surfaces), wide = 6.4, thick = .8, joint = figure.skeleton.bones.indexOf(figure.bones.neck_01), front = t => smoothstep(t, .6, .9);
  const outline = section(surfaces, level, wide, gap + .1, slope, limit)(), nodes = [...outline.slice(48), ...outline.slice(0, 49)];
  const path = follow(field, nodes, t => gap + 4 * front(t), p => p.setY(level - slope * p.z)), { at: on } = path;
  path.at = s => {
    const at = on(s), k = front(1 - Math.abs(2 * s / path.length - 1)), weights = new Map([...at.weights].map(([bone, w]) => [bone, w * (1 - k)]));
    return { ...at, weights: weights.set(joint, (weights.get(joint) ?? 0) + k) };
  };
  const ribbon = worn('ribbon', color, 0, .78, { kind: 'fabric' }), metal = worn('setting', gold, .92, .24);
  const stone = finish('stone', '#0f5a5e', .05, .03, { kind: 'gem' });
  const start = claspLength / 2 - .4, from = start + 2, count = Math.round((path.length - 2 * from) / 1.05), step = (path.length - 2 * from) / count;
  const weft = cord(step, wide, thick);
  for (let i = 0; i < count; i++) {
    const at = path.at(from + (i + .5) * step);
    ribbon.add(weft, frameOf(at), at);
  }
  for (const [s, side] of [[start, 1], [path.length - start, -1]]) {
    const at = path.at(s + side * 2), place = frameOf(at);
    metal.add(plate(2.8, wide + .8, 1.25, .2).translate(0, 0, -.12), place, at);
    metal.add(wire(t => point(.62 * Math.cos(t), .62 * Math.sin(t), 0), .42, 14, 6).translate(-side * 1.8, 0, 0), place, at);
  }
  clasp(metal, path, .7);
  // The slider wraps the ribbon. An eye below it takes the ring of the pendant.
  const at = path.at(path.length / 2), place = new Matrix4().makeBasis(at.along.clone().negate(), at.along.clone().cross(at.out), at.out).setPosition(at.p);
  const high = wide / 2 + .42, deep = thick / 2 + .36, put = shape => metal.add(shape, place, at);
  put(loft(Array.from({ length: 32 }, (_, i) => {
    const a = tau * i / 32, c = Math.cos(a), d = Math.sin(a), bend = v => Math.sign(v) * Math.abs(v) ** .3;
    const on = (x, out) => point(x, (high + out) * bend(c), (deep + out) * bend(d));
    return facets([on(1.3, .2), on(-1.3, .2), on(-1.5, 0), on(-1.5, -.2), on(1.5, -.2), on(1.5, 0), on(1.3, .2)]);
  })));
  put(wire(t => point(.75 * Math.cos(t), .75 * Math.sin(t), 0), .42, 16, 6).translate(0, -high - .75, 0));
  const hinge = { ...at, p: point(0, -high - .75, 0).applyMatrix4(place) };
  // Points on its back that meet the throat or the shirt.
  const backs = [[0, -5], [-3, -8], [3, -8], [0, -12]].map(([x, y]) => point(x, y, -2.1));
  const drop = field.closed ? dangle(field, hinge, backs, .8, 2.4, 12.8) : hang(field, { length: 0, at: () => hinge }, { width: 7.2, from: 2.4, to: 12.8, back: s => lerp(.6, 5.2, smoothstep(s, 2.5, 6)) });
  const low = (into, y = 0) => shape => into.add(shape.translate(0, y, 0), drop.place, drop.at);
  const bezel = finish('bezel', gold, .92, .24);
  low(bezel)(wire(t => point(.95 * Math.cos(t), .95 * Math.sin(t), 0), .4, 18, 6).rotateY(tau / 4).translate(0, -1.4, 0));
  low(bezel)(wire(t => point(.75 * Math.cos(t), .75 * Math.sin(t), 0), .5, 16, 6).translate(0, -2.9, 0));
  setting(low(bezel, -8.05), low(stone, -8.05), 1.28);
  for (const part of [ribbon, metal]) part.done();
  // The stone swings in the eye and rests with its back on the throat or shirt.
  const meshes = [bezel, stone].map(part => part.done()), down = point(0, -1, 0).transformDirection(drop.place), across = at.along.clone();
  if (figure.meta.stage !== 'adult') return;
  hangs(figure, { socket, meshes, pivot: hinge.p.clone().multiplyScalar(.001), down, axis: across, length: .0075, radius: .004, damping: .3,
    points: backs.map(p => ({ at: p.applyMatrix4(drop.place).multiplyScalar(.001).toArray(), radius: .0008 })), contact: { reach: .04 } });
}

// A raised arm bunches skin and cloth over the collarbone, and a turned head
// twists them. Lift that side of the necklace out of the fold.
// The chains among these meshes, for the solver. A piece that hangs from one
// meets the chest with its back and its rim.
function loosen(figure, socket, meshes) {
  const all = meshes.flatMap(mesh => rides.get(mesh) ?? []), p = new Vector3(), into = figure.socket(socket).matrixWorld.clone().invert();
  const paths = [...new Set(all.map(({ path }) => path))], hung = paths.map(() => []), frames = [];
  const pieces = meshes.filter(mesh => rides.has(mesh)).map(mesh => {
    const { position } = mesh.geometry.attributes, places = new Float32Array(position.count), strand = new Uint8Array(position.count);
    let v = 0;
    for (const ride of rides.get(mesh)) {
      const which = paths.indexOf(ride.path);
      if (ride.hung) frames[which] = ride.hung;
      for (let k = 0; k < ride.count; k++, v++) {
        strand[v] = which;
        places[v] = ride.hung ? NaN : ride.s;
        if (ride.hung) hung[which].push(p.fromBufferAttribute(position, v).applyMatrix4(into).clone());
      }
    }
    return { mesh, places, strand };
  });
  const strands = paths.map((path, which) => {
    const half = path.length / 2, bar = path.bar ?? 0, steps = Math.round((half - bar) / 7), nodes = [];
    const put = s => {
      const { p, out, weights, raise } = path.at(s);
      nodes.push({ s, at: p.multiplyScalar(.001), out, weights, raise });
    };
    // No node behind a bar, which is one long link.
    for (let i = 0; i <= steps; i++) put((half - bar) * i / steps);
    for (let i = steps - (bar ? 0 : 1); i > 0; i--) put(path.length - (half - bar) * i / steps);
    let pendant;
    if (hung[which].length) {
      const all = hung[which], pivot = nodes[steps].at, turn = new Matrix4().extractRotation(frames[which]);
      const middle = all.reduce((sum, q) => sum.add(q), new Vector3()).divideScalar(all.length).sub(pivot);
      const points = Array.from({ length: 11 }, (_, i) => {
        const way = (i < 10 ? point(Math.cos(tau * i / 10), Math.sin(tau * i / 10), -.7) : point(0, 0, -1)).applyMatrix4(turn);
        return { at: all.reduce((a, b) => b.dot(way) > a.dot(way) ? b : a), radius: .0004 };
      });
      pendant = { node: steps, pivot, down: middle.clone().normalize(), length: middle.length(), points, damping: .8 };
    }
    return { nodes, closed: true, length: path.length, load: path.load ? [{ node: steps, mass: path.load, slide: { from: 2, to: nodes.length - 2 } }] : [], pendant, room: .001 * (path.rise + .3) };
  });
  return { pieces, strands };
}

function necklace(id, make, { socket = 'chest', options, loose: free = true } = {}) {
  const { install, ...rest } = part(id, [socket], make, { measure: dressedSurfaces, options });
  return {
    ...rest,
    * install(context) {
      const { bones } = context.figure, meshes = [];
      yield* install({ ...context, addMesh(mesh, settings) {
        meshes.push(mesh);
        return context.addMesh(mesh, settings);
      } });
      const { figure } = context, loose = free && figure.meta.stage === 'adult' ? hangs(figure, { socket, contact: 'trunk', contacts: [napeContact(figure)], ...loosen(figure, socket, meshes) }) : null;
      const facing = bone => new Vector3(0, 0, 1).transformDirection(bone.matrixWorld);
      const rest = facing(bones.head).angleTo(facing(bones.spine_03));
      return {
        afterPose() {
          const up = worldPoint(bones.neck_01).sub(worldPoint(bones.spine_01)).normalize();
          const turn = smoothstep(Math.abs(facing(bones.head).angleTo(facing(bones.spine_03)) - rest), .15, .6);
          const raise = ['l', 'r'].map(side => {
            const arm = worldPoint(bones['lowerarm_' + side]).sub(worldPoint(bones['upperarm_' + side])).normalize();
            return Math.max(4 * smoothstep(up.dot(arm), -.2, .6), 2.8 * turn);
          });
          if (loose) loose.lift(raise);
          else for (const mesh of meshes) mesh.morphTargetInfluences?.splice(0, 2, ...raise);
        },
        dispose: () => loose?.remove(),
      };
    },
  };
}
export const parts = {
  chain: necklace('chain', simple('chain', { length: 440, chain: 'curb' })),
  pendant: necklace('pendant', simple('pendant', { length: 450, chain: 'cable', load: 6, deep: 1.5, extra: bezelPendant, hung: shapes.pendant }), { options: ['stone'] }),
  locket: necklace('locket', simple('locket', { length: 500, chain: 'belcher', load: 10, deep: 1.5, extra: locketPendant, hung: shapes.locket })),
  pearl_strand: necklace('pearl_strand', pearls),
  choker: necklace('choker', choker, { socket: 'neck', loose: false }),
  layered_chains: necklace('layered_chains', layered),
  bar_necklace: necklace('bar_necklace', simple('bar_necklace', { length: 440, chain: 'cable', hue: silver, bar: barHalf + 2.3, deep: 2, extra: barPiece })),
};

// Takes the place of the first ribbon collar, under the same id.
export const classics = { collar: necklace('collar', collar, { socket: 'neck', loose: false }) };

// Offsets are in metres from the root of the neck. Pendants lean back with the
// chest, so look at those from higher up.
const front = { at: 'neck_01', offset: [0, -.012, .045], az: 14, el: 8, height: .2 };
const close = (y, z, height, el = 24) => ({ at: 'neck_01', offset: [0, y, z], az: 12, el, height });
const nape = (y, z) => ({ at: 'neck_01', offset: [0, y, z], az: 180, el: 14, height: .045 });
const long = shot => ({ ...shot, outfit: 'long' });
export const catalog = [
  { id: 'collar', label: 'Ribbon collar', group: 'neck', family: 'female',
    shots: [{ ...front, offset: [0, .02, .035] }, close(-.008, .07, .062, 8)] },
  { id: 'chain', label: 'Curb chain', group: 'neck', family: 'male',
    shots: [front, close(-.028, .087, .05), nape(.009, -.051), { ...front, az: 30, pose: 'turned' }] },
  { id: 'pendant', label: 'Bezel pendant', group: 'neck', family: 'female', shots: [front, close(-.033, .117, .04, 38)] },
  { id: 'locket', label: 'Engraved locket', group: 'neck', family: 'female',
    shots: [long({ ...front, offset: [0, -.025, .06], height: .21 }), long(close(-.054, .15, .052, 38))] },
  { id: 'pearl_strand', label: 'Pearl strand', group: 'neck', family: 'female',
    shots: [long(front), long(close(-.02, .104, .055)), long(nape(.014, -.039))] },
  { id: 'choker', label: 'Omega choker', group: 'neck', family: 'female',
    shots: [{ ...front, offset: [0, .02, .035] }, close(.013, .078, .05, 8), nape(.05, -.014), { ...front, offset: [0, .02, .035], az: 30, pose: 'turned' }] },
  { id: 'layered_chains', label: 'Layered chains', group: 'neck', family: 'female',
    shots: [long({ ...front, offset: [0, -.025, .06], height: .21 }), long(close(-.045, .13, .07, 38))] },
  { id: 'bar_necklace', label: 'Bar necklace', group: 'neck', family: 'female', shots: [front, close(-.022, .094, .05, 32)] },
].map(entry => ({ ...entry, shot: entry.shots[0] }));
