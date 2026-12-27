// Ears that differ: attached and free lobes, ears that stand out, a rim and a fold
// of another form, and lobes stretched round a hole. The skin takes the shape
// before hair, earrings, glasses and hearing aids measure it.
import { Float32BufferAttribute, MathUtils, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { addIdentity, plain } from '../geometry.mjs';
import { finite } from '../math.mjs';
import { definePlugin } from '../plugins.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { skinFields } from '../skin/fields.mjs';
import { MATERIALS, hangLobe } from './lobe.mjs';
import { canal, creaseShare, earField, earShare, measureEar, rimShare } from './shape.mjs';

const { smoothstep, lerp } = MathUtils, TARGET = 'ear_shape', SIDES = ['l', 'r'], mm = .001;
const RANGES = { lobe: [-1, 1], prominence: [0, 1], size: [-1, 1], helix: [-1, 1], point: [0, 1], antihelix: [0, 1] };
const PLUGS = ['open', 'tunnel', 'plug'];
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function known(value, names, what) {
  if (!isObject(value)) throw new TypeError('Expected ' + what + ' as an object');
  for (const name of Object.keys(value)) if (!names.includes(name)) throw new RangeError('Unknown option ' + name + ' of ' + what + ', not one of ' + names.join(', '));
}

/** The options checked and written out for each ear, or null when they change nothing. */
export function readEars(options = {}) {
  known(options, [...Object.keys(RANGES), 'stretched'], 'earShape');
  const ears = { l: {}, r: {} };
  for (const [name, [low, high]] of Object.entries(RANGES)) {
    const given = options[name] ?? 0;
    if (isObject(given)) known(given, SIDES, 'earShape.' + name);
    for (const side of SIDES) {
      const value = isObject(given) ? given[side] ?? 0 : given;
      if (finite(value, 'earShape.' + name) < low || value > high) throw new RangeError('Expected earShape.' + name + ' from ' + low + ' to ' + high);
      ears[side][name] = value;
    }
  }
  const { stretched = {} } = options;
  known(stretched, [...SIDES, 'plug', 'color', 'material'], 'earShape.stretched');
  const { plug = 'open', material = 'steel', color = MATERIALS[material]?.color } = stretched;
  if (!PLUGS.includes(plug)) throw new RangeError('Expected earShape.stretched.plug as one of ' + PLUGS.join(', '));
  if (!Object.hasOwn(MATERIALS, material)) throw new RangeError('Expected earShape.stretched.material as one of ' + Object.keys(MATERIALS).join(', '));
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) throw new TypeError('Expected earShape.stretched.color as #rrggbb');
  for (const side of SIDES) {
    const hole = stretched[side] ?? 0;
    if (finite(hole, 'earShape.stretched.' + side) && (hole < 4 || hole > 25)) throw new RangeError('Expected earShape.stretched.' + side + ' as 0 or from 4 to 25 mm');
    // The ring takes the place of a hanging lobe.
    Object.assign(ears[side], { hole, plug, material, color });
    if (hole) ears[side].lobe = 0;
  }
  const changes = SIDES.filter(side => ears[side].hole || Object.keys(RANGES).some(name => ears[side][name]));
  return changes.length ? { ears, changes } : null;
}

// Moves the points of one skin as its last identity target. `at` gives the resting
// place of a landmark.
function shapeSkin(mesh, sides, target) {
  const { position, normal } = mesh.geometry.attributes, move = target.position.array, tilt = target.normal.array;
  const d = [0, 0, 0], e = [0, 0, 0], n = new Vector3(), a = new Vector3(), b = new Vector3(), step = .1;
  for (const { mirror, origin, field } of sides) for (let i = 0; i < position.count; i++) {
    const x = (mirror * position.getX(i) - origin.x) / mm, y = (position.getY(i) - origin.y) / mm, z = (position.getZ(i) - origin.z) / mm;
    if (x < -20 || y < -24 || y > 66 || z < -42 || z > 24) continue;
    field(x, y, z, d);
    if (d[0] * d[0] + d[1] * d[1] + d[2] * d[2] < 1e-8) continue;
    move[3 * i] = mirror * d[0] * mm; move[3 * i + 1] = d[1] * mm; move[3 * i + 2] = d[2] * mm;
    // Two directions along the skin follow the field, and the normal stays square to them.
    n.fromBufferAttribute(normal, i);
    n.x *= mirror;
    const long = n.length();
    n.divideScalar(long);
    if (Math.abs(n.y) < .7) a.set(n.z, 0, -n.x).normalize();
    else a.set(0, -n.z, n.y).normalize();
    b.crossVectors(n, a);
    for (const way of [a, b]) {
      const from = field(x - step * way.x, y - step * way.y, z - step * way.z, e).slice(), to = field(x + step * way.x, y + step * way.y, z + step * way.z, e);
      way.set(way.x + (to[0] - from[0]) / (2 * step), way.y + (to[1] - from[1]) / (2 * step), way.z + (to[2] - from[2]) / (2 * step));
    }
    a.cross(b);
    if (a.dot(n) <= 0) a.copy(n);
    a.setLength(long).sub(n.multiplyScalar(long));
    tilt[3 * i] = mirror * a.x; tilt[3 * i + 1] = a.y; tilt[3 * i + 2] = a.z;
  }
}

// The skin of the ears up close: fine pores and lines with a little shine, spread
// as the skin lies now, and less light through it than through a thin sheet. No light
// comes back out of the canal.
function surface(mesh, sides, target, folds) {
  const { position, color } = mesh.geometry.attributes, { pores, lines, oil, fuzz, thin, shade, place, changed } = skinFields(mesh);
  if (pores && thin && place) {
    const { position: moved } = target;
    for (const { mirror, origin, measures } of sides) for (let i = 0; i < position.count; i++) {
      const x = (mirror * position.getX(i) - origin.x) / mm, y = (position.getY(i) - origin.y) / mm, z = (position.getZ(i) - origin.z) / mm;
      if (x < -20 || y < -24 || y > 66 || z < -42 || z > 24) continue;
      place.set(i, place.get(i, 0) + moved.getX(i), place.get(i, 1) + moved.getY(i), place.get(i, 2) + moved.getZ(i));
      const part = earShare(x, y, z, measures);
      if (!part) continue;
      pores.set(i, Math.max(pores.get(i), .3 * part));
      lines.set(i, Math.max(lines.get(i), .4 * part));
      oil.set(i, Math.max(oil.get(i), .18 * part));
      thin.set(i, Math.min(thin.get(i), lerp(1, .55, part)));
    }
    changed('pores', 'lines', 'oil', 'fuzz', 'thin', 'place');
  }
  if (!color) return;
  for (const { mirror, origin, measures, ear } of sides) for (let i = 0; i < position.count; i++) {
    const x = (mirror * position.getX(i) - origin.x) / mm, y = (position.getY(i) - origin.y) / mm, z = (position.getZ(i) - origin.z) / mm;
    // Little light gets into the fold behind an ear that stands out.
    const fold = ear.prominence && (folds ? folds[i] : ear.prominence * creaseShare(x, y, z, measures) ** 1.5);
    if (fold > .002) {
      color.setXYZ(i, color.getX(i) * (1 - .48 * fold), color.getY(i) * (1 - .48 * fold), color.getZ(i) * (1 - .48 * fold));
      shade?.set(i, Math.max(shade.get(i), fold));
      fuzz?.set(i, fuzz.get(i) * (1 - fold));
    }
    const deep = canal(x, y, z, measures.flap);
    if (!deep) continue;
    color.setXYZ(i, color.getX(i) * (1 - .9 * deep), color.getY(i) * (1 - .97 * deep), color.getZ(i) * (1 - .97 * deep));
    // Nor does it shine.
    shade?.set(i, Math.max(shade.get(i), deep));
  }
  color.needsUpdate = true;
  changed('shade');
}

// The rim is a coarse ring at rest: round its corners, and take the normals of it
// and of the back of the ear from the finished surface.
function polish({ geometry: { attributes: { position, normal }, index, userData } }, sides, target) {
  const move = target.position.array, tilt = target.normal.array, folds = new Float32Array(position.count), ids = (userData.fullIndex ?? index).array;
  for (const { mirror, origin, measures, ear } of sides) {
    // Points in one place, on both sides of a seam of the picture, are one.
    const first = new Map(), one = new Map(), points = [], share = [], round = [], slope = [], near = [], beside = [], faces = [], u = new Vector3(), v = new Vector3();
    for (let i = 0; i < position.count; i++) {
      const x = (mirror * position.getX(i) - origin.x) / mm, y = (position.getY(i) - origin.y) / mm, z = (position.getZ(i) - origin.z) / mm;
      if (x < -14 || y < -14 || y > 62 || z < -36 || z > 16) continue;
      const key = [x, y, z].map(c => Math.round(200 * c)).join();
      if (!first.has(key)) {
        first.set(key, points.length);
        points.push(new Vector3(x + mirror * move[3 * i] / mm, y + move[3 * i + 1] / mm, z + move[3 * i + 2] / mm));
        round.push(rimShare(x, y, z, measures));
        const crease = creaseShare(x, y, z, measures), back = earShare(x, y, z, measures) * smoothstep(-normal.getZ(i) / u.fromBufferAttribute(normal, i).length(), 0, .5);
        share.push(Math.max(round.at(-1), back * smoothstep(-z, 6, 10)));
        slope.push(ear.prominence * Math.max(back * smoothstep(y, 2, 7) * (1 - smoothstep(y, 14, 20)) * smoothstep(-z, 4, 7), .25 * smoothstep(crease, .02, .3)));
        near.push(ear.prominence * crease);
        beside.push(new Set());
      }
      one.set(i, first.get(key));
    }
    for (let k = 0; k < ids.length; k += 3) {
      const face = [one.get(ids[k]), one.get(ids[k + 1]), one.get(ids[k + 2])];
      if (face.includes(undefined)) continue;
      faces.push(face);
      face.forEach((a, j) => { beside[a].add(face[(j + 1) % 3]); beside[face[(j + 1) % 3]].add(a); });
    }
    const even = (from, share, passes) => {
      let now = from;
      for (let pass = 0; pass < passes; pass++) now = now.map((p, i) => {
        if (!share[i]) return p;
        const sum = new Vector3();
        for (const j of beside[i]) sum.add(now[j]);
        return p.clone().lerp(sum.divideScalar(beside[i].size), .5 * share[i]);
      });
      return now;
    };
    // Twice, to give back what the first time takes off a thin rim.
    const soft = even(points, round, 14), softer = even(soft, round, 14), normals = points.map(() => new Vector3());
    // The bulge of the bowl runs down into the back of the lobe without a step, and
    // the fold beside the head is one clean line.
    const done = even(soft.map((p, i) => p.clone().multiplyScalar(2).sub(softer[i])), slope, 60);
    for (const [a, b, c] of faces) {
      u.subVectors(done[b], done[a]).cross(v.subVectors(done[c], done[a])).multiplyScalar(mirror);
      for (const i of [a, b, c]) normals[i].add(u);
    }
    // The bottom of the fold behind the ear: at each height the middle of the skin that
    // bends inwards the most.
    const bends = done.map((p, i) => {
      if (near[i] < .02) return 0;
      u.copy(normals[i]).normalize();
      let sum = 0;
      for (const j of beside[i]) sum += 2 * v.subVectors(done[j], p).dot(u) / v.lengthSq();
      return near[i] * smoothstep(sum / beside[i].size, 0, .3);
    });
    const groove = Array.from({ length: 28 }, (_, k) => {
      let x = 0, z = 0, all = 1e-9;
      done.forEach((p, i) => {
        const w = bends[i] && bends[i] * Math.exp(-(((p.y - 2 * k) / 4) ** 2));
        x += w * p.x; z += w * p.z; all += w;
      });
      return [x / all, z / all];
    });
    const folded = done.map((p, i) => {
      if (near[i] < .02) return 0;
      const at = Math.min(26.99, Math.max(0, p.y / 2)), k = Math.floor(at), [a, b] = groove[k], [c, d] = groove[k + 1];
      const far = Math.hypot(p.x - lerp(a, c, at - k), p.z - lerp(b, d, at - k));
      return ear.prominence * Math.exp(-((far / 1.7) ** 2)) * smoothstep(p.y, 6, 22) * (1 - smoothstep(p.y, 45, 54));
    });
    for (const [i, k] of one) {
      const s = share[k];
      folds[i] = folded[k];
      if (round[k] || slope[k]) {
        const d = u.subVectors(done[k], points[k]).multiplyScalar(mm);
        move[3 * i] += mirror * d.x; move[3 * i + 1] += d.y; move[3 * i + 2] += d.z;
      }
      if (!s || !normals[k].lengthSq()) continue;
      u.fromBufferAttribute(normal, i);
      const long = u.length();
      v.copy(normals[k]).setLength(long);
      v.x *= mirror;
      v.sub(u);
      for (const [c, value] of [v.x, v.y, v.z].entries()) tilt[3 * i + c] += s * (value - tilt[3 * i + c]);
    }
  }
  return folds;
}

// Edges of the ears that are too long for the form of a rim.
const earEdges = (sides, behind = 0) => () => ({ position }) => {
  const p = new Vector3(), q = new Vector3();
  return (i, j) => {
    p.fromBufferAttribute(position, i);
    q.fromBufferAttribute(position, j);
    const long = p.distanceTo(q);
    if (long < (behind || .8) * mm) return false;
    p.add(q).multiplyScalar(.5);
    return sides.some(({ mirror, origin }) => {
      const x = mirror * p.x - origin.x, y = p.y - origin.y, z = p.z - origin.z;
      // The narrow skin behind an ear is drawn wide when the ear turns out.
      // The fold beside the head is the narrowest part of it.
      if (behind) return x > (behind < .8 ? -7 : -9) * mm && x < (behind < .8 ? 2 : 7) * mm && y > 2 * mm && y < 52 * mm && z > -25 * mm && z < (behind < .8 ? -11 : -9) * mm;
      // The knob before the canal and the one across from it are the smallest forms.
      if (long < 1.3 * mm && !(x > -7 * mm && y > 12 * mm && y < 27 * mm && z > -7 * mm && z < 7 * mm)) return false;
      return x > -9 * mm && y > -4 * mm && y < 55 * mm && z > -27 * mm && z < 10 * mm;
    });
  };
};

/**
 * Shape the ears of an adult. Each option is a number for both ears or `{ l, r }`:
 * `lobe` from -1 attached to 1 long and free, `prominence` 0 to 1, `size`, `helix`
 * -1 to 1, `point` and `antihelix` 0 to 1. `stretched: { l, r, plug, color,
 * material }` gives a lobe a hole of 4 to 25 millimetres.
 */
export const earShape = options => {
  const wanted = readEars(options);
  return definePlugin({ id: 'ears/shape', install: wanted ? context => install(context, wanted) : undefined });
};

function install({ figure, meta, addMesh, own }, { ears, changes }) {
  adultsOnly(figure, 'earShape');
  if (Object.values(ears).some(({ hole }) => hole)) adultsOnly(figure, 'A stretched ear lobe', [], 18);
  const bodies = [...new Set(figure.lod.flat())].filter(mesh => mesh.material.name === contract.asset.materials.skin);
  const weights = Object.entries(bodies[0].morphTargetDictionary ?? {}).map(([name, k]) => [name, bodies[0].morphTargetInfluences[k]]).filter(([, w]) => w);
  const { position, normal } = bodies[0].geometry.attributes;
  const sides = changes.map(side => {
    const landmark = meta.landmarks?.['ear_' + side];
    if (!landmark) throw new Error('This base has no ears to shape');
    const mirror = side === 'l' ? 1 : -1, origin = new Vector3(...landmark.position), points = [];
    origin.x *= mirror;
    for (let i = 0; i < position.count; i++) {
      const p = [(mirror * position.getX(i) - origin.x) / mm, (position.getY(i) - origin.y) / mm, (position.getZ(i) - origin.z) / mm];
      if (p[0] > -20 && p[0] < 20 && p[2] < 10 && p[2] > -38 && p[1] > 5 && p[1] < 46) points.push({ p, n: [mirror * normal.getX(i), normal.getY(i), normal.getZ(i)] });
    }
    // Where the landmark is on this person.
    const shift = new Vector3();
    for (const [name, w] of weights) if (landmark.offsets[name]) shift.addScaledVector(new Vector3(...landmark.offsets[name]), w);
    shift.x *= mirror;
    const measures = measureEar(points);
    return { side, mirror, origin, shift, measures, ear: ears[side], field: earField(ears[side], measures) };
  });
  for (const mesh of bodies) {
    const make = () => new Float32BufferAttribute(new Float32Array(3 * mesh.geometry.attributes.position.count), 3), target = { position: make(), normal: make() };
    shapeSkin(mesh, sides, target);
    addIdentity(mesh, TARGET, target.position, target.normal, release => own({ dispose: release }));
    mesh.morphTargetInfluences[mesh.morphTargetDictionary[TARGET]] = 1;
  }
  // What hangs from the ear goes where its lobe went.
  for (const shaped of sides) {
    const { side, mirror, ear, field } = shaped, [x, y, z] = field(0, .5, ear.lobe > 0 ? -3 * ear.lobe : 0, [0, 0, 0]);
    if (Math.hypot(x, y, z) < .05) continue;
    const socket = figure.socket('ear_' + side), at = new Vector3(mirror * x * mm, y * mm, z * mm).add(socket.getWorldPosition(new Vector3()));
    socket.position.copy(socket.parent.worldToLocal(at));
    socket.updateMatrixWorld(true);
  }
  const last = mesh => {
    const k = mesh.morphTargetDictionary[TARGET], { position, normal } = mesh.geometry.morphAttributes;
    return { position: position[k], normal: normal[k] };
  };
  const round = figure.atLeast('body', 'round'), bands = [];
  const finish = (mesh, folds) => {
    surface(mesh, sides, last(mesh), folds);
    for (const side of sides) if (side.ear.hole) bands.push(hangLobe({ mesh, side, target: last(mesh), fine: figure.lod[0].includes(mesh), dense: round && figure.lod[0].includes(mesh), addMesh, own }));
  };
  for (const mesh of bodies) if (!round || !figure.lod[0].includes(mesh)) finish(mesh);
  // The finest skin gets its shape again at the points that lie between.
  if (round) figure.finer.push({ edges: earEdges(sides), again: sides.some(({ ear }) => ear.prominence) ? [earEdges(sides, .8), earEdges(sides, .45)] : undefined, shape(mesh) {
    const target = last(mesh);
    target.position.array.fill(0);
    target.normal.array.fill(0);
    shapeSkin(mesh, sides, target);
    finish(mesh, polish(mesh, sides, target));
  } });
  return { match: () => bands.forEach(match => match()) };
}
