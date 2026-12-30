import {
  BufferAttribute, DataTexture, DoubleSide, Line3, LinearFilter, LinearMipmapLinearFilter, MathUtils,
  MeshPhysicalMaterial, MeshStandardMaterial, RepeatWrapping, Uint16BufferAttribute, Vector3,
} from 'three';
import { skinBlender } from './garment.mjs';
import { worldPoint } from './math.mjs';
import { addZip } from './zipper.mjs';
import { coatDrag, raglanSeam } from './wardrobe/sleeve-pattern.mjs';
import { clings } from './wardrobe/maternity.mjs';
import { armTest } from './wardrobe/patterns.mjs';
import { settled, sleeveFall } from './wardrobe/tee-drape.mjs';

// A repeatable 64 mm swatch. Stagger the yarns and vary their brightness
// slightly across the roll. Use the same height field for colour and bump.
export function fabric(slot, own, simple = false, color = 0xffffff) {
  if (simple) return own(new MeshStandardMaterial({
    name: 'Garment_' + slot, vertexColors: slot === 'feet', side: DoubleSide, color, roughness: .94,
  }));
  const size = 128, pixels = new Uint8Array(size * size * 4);
  let seed = 193;
  const noise = () => ((seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296 - .5);
  for (let y = 0; y < size; y++) {
    const yarn = 19 * noise();
    for (let x = 0; x < size; x++) {
      const row = Math.floor(y / 2);
      const rib = Math.cos((x + row) * Math.PI / 2) * Math.sin((y + .5) * Math.PI / 2);
      const shade = Math.min(255, 218 + 19 * rib + yarn + noise() * 43);
      const index = (x + y * size) * 4;
      pixels[index] = pixels[index + 1] = pixels[index + 2] = shade;
      pixels[index + 3] = 255;
    }
  }
  const map = own(new DataTexture(pixels, size, size));
  map.name = 'Cotton';
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.generateMipmaps = map.needsUpdate = true;
  return own(new MeshPhysicalMaterial({
    name: 'Garment_' + slot, vertexColors: true, side: DoubleSide, roughness: .94, specularIntensity: .16,
    map, bumpMap: map, bumpScale: .00085,
  }));
}

// Split the longer edges so gathered fabric can bend between body landmarks.
// Share midpoints, skin influences and distance to the cut edge. `least` gives
// the length that may stay whole at a point, where a finer cloth is wanted. Its
// new points keep to the round of the limb.
function* refine(geometry, inset, seam, least) {
  const { position, normal, skinIndex, skinWeight } = geometry.attributes, m = new Vector3(), n = new Vector3();
  const points = [...position.array], joints = [...skinIndex.array], weights = [...skinWeight.array];
  const blend = skinBlender(geometry.attributes), triangles = [], midpoints = new Map();
  const p = new Vector3(), q = new Vector3();
  function middle(a, b) {
    const key = Math.min(a, b) * position.count + Math.max(a, b);
    if (midpoints.has(key)) return midpoints.get(key);
    p.fromBufferAttribute(position, a);
    q.fromBufferAttribute(position, b);
    const whole = least?.(m.addVectors(p, q).multiplyScalar(.5)) ?? .016;
    if (p.distanceToSquared(q) < whole ** 2) return -1;
    if (whole < .016) {
      m.fromBufferAttribute(normal, a);
      n.fromBufferAttribute(normal, b);
      const rise = MathUtils.clamp(p.clone().sub(q).dot(m.clone().sub(n)) / 8, -.0015, .0015);
      m.add(n).normalize().multiplyScalar(rise);
    } else m.setScalar(0);
    const id = inset.push((inset[a] + inset[b]) * .5) - 1;
    if (seam) seam.push((seam[a] + seam[b]) * .5);
    points.push(...p.lerp(q, .5).add(m).toArray());
    const skin = blend([[a, .5], [b, .5]]);
    for (let i = 0; i < 4; i++) {
      joints.push(skin[i]?.[0] ?? 0);
      weights.push(skin[i]?.[1] ?? 0);
    }
    midpoints.set(key, id);
    return id;
  }
  function split(a, b, c, ab, bc, ca) {
    if (ab < 0 && bc < 0 && ca < 0) triangles.push(a, b, c);
    else if (ab >= 0 && bc >= 0 && ca >= 0) triangles.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    else if (ab < 0 || ca >= 0) split(b, c, a, bc, ca, ab);
    else if (bc < 0) triangles.push(a, ab, c, ab, b, c);
    else triangles.push(ab, b, bc, a, ab, bc, a, bc, c);
  }
  const index = geometry.index.array;
  for (let k = 0; k < index.length; k += 3) {
    if (!(k % 24576)) yield;
    const a = index[k], b = index[k + 1], c = index[k + 2];
    split(a, b, c, middle(a, b), middle(b, c), middle(c, a));
  }
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array(weights), 4));
  geometry.setIndex(triangles);
  geometry.deleteAttribute('normal');
  geometry.computeVertexNormals();
  yield;
}

const ramp = (a, b, x) => MathUtils.smoothstep(x, a, b);
const bell = x => Math.exp(-x * x);
// One turned fold with a shadow on the tension side, in metres.
const pleat = (d, w) => bell(d / w) - .55 * bell(d / w + 1.65);

// The mesh of the body is finest at the front of the chest. Cloth moved out along
// the normals of such small triangles would cross itself, so give neighbours less
// than a centimetre apart much the same direction.
function even(geometry, shoulder) {
  const { position, normal } = geometry.attributes, index = geometry.index.array, near = new Map();
  const a = new Vector3(), b = new Vector3(), mean = new Vector3();
  const front = p => p.z > .06 && Math.abs(p.x) < shoulder.x && p.y < shoulder.y;
  for (let k = 0; k < index.length; k++) {
    const i = index[k], j = index[k % 3 === 2 ? k - 2 : k + 1], pull = 1 - a.fromBufferAttribute(position, i).distanceTo(b.fromBufferAttribute(position, j)) / .012;
    if (pull <= 0 || !front(a) || !front(b)) continue;
    for (const [from, to] of [[i, j], [j, i]]) {
      if (!near.has(from)) near.set(from, []);
      near.get(from).push([to, pull]);
    }
  }
  for (let pass = 0; pass < 12; pass++) for (const [i, ring] of near) {
    mean.fromBufferAttribute(normal, i);
    for (const [j, pull] of ring) mean.addScaledVector(a.fromBufferAttribute(normal, j), pull);
    normal.setXYZ(i, ...mean.normalize().toArray());
  }
}

function drape(figure, geometry, inset, slot, full) {
  const trousers = slot === 'bottom', jacket = slot === 'outerwear';
  const { position, normal } = geometry.attributes;
  const shoulder = worldPoint(figure.bones.upperarm_l), belt = worldPoint(figure.bones.spine_01).y + .012;
  const knee = worldPoint(figure.bones.calf_l), ankle = worldPoint(figure.bones.foot_l);
  const long = full && figure.meta.stage === 'adult';
  const upper = long && jacket && worldPoint(figure.bones.lowerarm_l).sub(shoulder).normalize();
  // Jersey stretched over a belly lies close and without folds.
  const taut = jacket || trousers ? 0 : clings(figure), calm = 1 - .95 * taut;
  const p = new Vector3(), n = new Vector3(), way = new Vector3();
  if (!trousers) even(geometry, shoulder);
  const sleeve = slot === 'top' && sleeveFall(figure, geometry, inset, armTest(figure, { geometry }), full);
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    n.fromBufferAttribute(normal, i);
    const x = Math.abs(p.x), y = p.y, z = p.z, d = inset[i], side = Math.sign(p.x);
    const h = y - belt, free = ramp(.001, .034, d);
    let shift = 0;
    if (trousers) {
      // Flare shorts away from the thigh. Ease the trouser leg at the
      // knee and let the cloth fall straighter from the calf to the cuff.
      const leg = ramp(.135, .30, -h);
      const outside = ramp(.038, .103, x);
      const calf = 1 - ramp(knee.y - .06, knee.y + .12, y);
      const fall = (1 - ramp(.075, .28, y - ankle.y)) * calf;
      const along = y - knee.y;
      // Drawn smooth over the front of the knee, with the slack behind it.
      const hollow = 1 - ramp(-.06, -.01, z - knee.z);
      const kneeFolds = hollow * (.007 * pleat(along - .069 + .3 * (x - knee.x) + .13 * z, .026)
        + .006 * pleat(along + .041 - .35 * (x - knee.x) + .18 * z, .023));
      // The leg narrows below the kneecap. The cloth hangs past it at the front.
      const kneeRoom = .012 * bell(along / .16) + .009 * (1 - hollow) * ramp(.3, 1, n.z) * bell((along + .055) / .06);
      const gather = .007 * pleat(d - .064 + .23 * z + .11 * (x - ankle.x), .017)
        + .005 * pleat(d - .117 - .35 * z, .019);
      const opening = full ? .008 + .013 * fall + kneeRoom + kneeFolds + gather * fall
        : .013 + .008 * (1 - ramp(0, .13, d));
      shift = leg * outside * opening;
      // Bridge the centre front and back of the seat. The shorts end
      // in separate openings, so fade out above the inner hem.
      const seat = ramp(.018, .095, -h) * (1 - ramp(.18, .275, -h));
      const centre = 1 - ramp(.012, .125, x);
      const front = ramp(.04, .115, z), rear = 1 - ramp(-.055, .004, z);
      p.z += seat * centre * (.021 * front - .031 * rear);
      shift += free * (.005 * seat * outside
        + .006 * pleat(h + .122 + .42 * (x - .119) + .011 * side, .024) * front * outside);
      // At the widest part of the hip keep the original silhouette so
      // the fingers of a relaxed hand can still pass beside the pocket.
      shift *= 1 - ramp(.50, .92, Math.abs(n.x)) * (1 - ramp(.235, .337, -h));
    } else {
      const arm = ramp(shoulder.x + .005, shoulder.x + .069, x);
      const torso = (1 - arm) * (1 - ramp(.20, .31, h)) * free;
      const front = ramp(.035, .124, z);
      // A soft volume above the waistband, with tension lines that rise
      // towards the side seams. Break symmetry at the two hips. The stomach
      // in the middle stays smooth.
      const folds = (.0035 * pleat(h - .060 - .20 * x + .012 * side, .019)
        + .003 * pleat(h - .14 + .26 * x + .012 * Math.sin(22 * p.x), .022)) * ramp(.01, .12, x)
        + .002 * pleat(h - .225 + .53 * x, .025) * ramp(.025, .16, x);
      const gather = Math.cos(72 * p.x + 5 * h + .55 * Math.sin(38 * p.x)) * .0015;
      // Less room at the sides, next to the arms. The outer side of a full
      // chest faces that way too, but it is still at the front.
      const aside = Math.min(Math.abs(n.x), x / Math.hypot(x, z - shoulder.z));
      shift = torso * (1 - .90 * ramp(.4, .94, aside)) * ((jacket ? .019 : .010 - .005 * taut) + calm * folds + calm * front * gather);
      if (sleeve) {
        // Over the edge of the shoulder, from along the skin to away from the arm.
        const out = arm && sleeve(p, i, way);
        shift = (1 - arm) * (shift + (1 - taut) * settled(d));
        p.addScaledVector(way, arm * out);
      } else {
        const folded = .005 * pleat(d - .053 + .20 * z, .018) + .005 * pleat(d - .112 - .17 * z, .023);
        // The solver of a close sleeve adds the folds of a bent elbow.
        shift += arm * (long ? .0025 + .32 * free * folded : (full ? .009 : .007) + free * folded);
        if (upper) shift += coatDrag(p, shoulder, upper);
      }
      // The folded neck band sits closer to the neck than the yoke.
      if (jacket && y > shoulder.y - .06 && x < .135) {
        shift += (.0025 * pleat(d - .034, .009) - .0025 * (1 - ramp(0, .029, d))) *
          (1 - ramp(.085, .135, x));
      }
    }
    p.addScaledVector(n, shift);
    position.setXYZ(i, p.x, p.y, p.z);
  }
  geometry.computeVertexNormals();
  return { shoulder, belt };
}

// A pocket or sleeve seam can terminate in the middle of a panel edge.
// Use the same intermediate vertices on both sides. Otherwise a T junction
// can pull apart on a bent limb even if the two sides meet in the bind pose.
function* joinPanels(points, triangles) {
  const count = points.length / 3, open = new Set();
  for (let k = 0; k < triangles.length; k += 3) {
    for (let j = 0; j < 3; j++) {
      const a = triangles[k + j], b = triangles[k + (j + 1) % 3];
      if (!open.delete(b * count + a)) open.add(a * count + b);
    }
  }
  const ends = [...new Set([...open].map(edge => edge % count))];
  const p = new Vector3(), edge = new Vector3(), offset = new Vector3();
  function stitch(a, b, c) {
    if (!open.has(a * count + b)) return false;
    p.fromArray(points, 3 * a);
    edge.fromArray(points, 3 * b).sub(p);
    const length = edge.lengthSq(), cuts = [];
    for (const id of ends) {
      if (id === a || id === b) continue;
      offset.fromArray(points, 3 * id).sub(p);
      const t = edge.dot(offset) / length;
      if (t > 1e-6 && t < 1 - 1e-6 && offset.addScaledVector(edge, -t).lengthSq() < 1e-16) cuts.push([t, id]);
    }
    if (!cuts.length) return false;
    for (const [, id] of cuts.sort((x, y) => x[0] - y[0])) {
      stitchAll(a, id, c);
      a = id;
    }
    stitchAll(a, b, c);
    return true;
  }
  // A triangle can need it on more than one side. The new edges are closed.
  const out = [];
  function stitchAll(a, b, c) {
    if (!stitch(a, b, c) && !stitch(b, c, a) && !stitch(c, a, b)) out.push(a, b, c);
  }
  for (let k = 0; k < triangles.length; k += 3) {
    if (!(k % 24576)) yield;
    stitchAll(triangles[k], triangles[k + 1], triangles[k + 2]);
  }
  return out;
}

const near = new Vector3();
// The open edges of a cloth between vertices that pass the test.
function rimOf(index, vertices, test) {
  const open = new Map();
  for (let k = 0; k < index.length; k++) {
    const a = index[k], b = index[k % 3 === 2 ? k - 2 : k + 1];
    if (!open.delete(b * vertices.length + a) && test(vertices[a]) && test(vertices[b])) open.set(a * vertices.length + b, new Line3(vertices[a].p, vertices[b].p));
  }
  return [...open.values()];
}

// Cut the colour boundaries into the triangles. A narrow zip or cuff could
// otherwise disappear between adjacent vertices on the coarser mesh.
export function* tailor(figure, geometry, inset, level, slot, main, trim, full, finish, least) {
  if (!level) yield* refine(geometry, inset, finish?.seam, least);
  const { shoulder, belt } = finish?.shaped
    ? { shoulder: worldPoint(figure.bones.upperarm_l), belt: worldPoint(figure.bones.spine_01).y + .012 }
    : drape(figure, geometry, inset, slot, full);
  const zip = slot === 'outerwear';
  const { position, normal } = geometry.attributes, blend = skinBlender(geometry.attributes);
  const points = [], normals = [], colors = [], weights = [], joints = [], triangles = [], uv = [], depth = [];
  const palette = [main, trim, trim.clone().lerp(main, .4), main.clone().setHex(0xdacdb1),
    main.clone().multiplyScalar(.62), finish?.whole ? main : main.clone().lerp(trim, .19), trim.clone().multiplyScalar(.54)];
  const vertices = Array.from({ length: position.count }, (_, i) => ({
    p: new Vector3().fromBufferAttribute(position, i), n: new Vector3().fromBufferAttribute(normal, i),
    depth: inset[i], rim: inset[i], parts: [[i, 1]], seam: finish?.seam?.[i],
  }));
  const waist = ({ p }) => p.y < belt + .09 && Math.abs(p.x) < shoulder.x * 1.4;
  const throat = ({ p }) => p.y > shoulder.y - .12 && Math.abs(p.x) < shoulder.x;
  // A knitted neckband is equally wide all round. The depth below the neckline
  // follows the relief of the collarbones, so measure from the edge of the cloth.
  if (slot !== 'bottom' && !finish) {
    const collar = vertices.filter(throat), edge = rimOf(geometry.index.array, vertices, v => throat(v) && v.depth < 1e-6);
    if (edge.length) for (const v of collar) v.rim = Math.sqrt(edge.reduce((least, line) => Math.min(least, line.closestPointToPoint(v.p, true, near).distanceToSquared(v.p)), 1));
  }
  const edges = new Map();
  function between(a, b, d, e) {
    const t = d / (d - e);
    const p = a.p.clone().lerp(b.p, t);
    const key = p.toArray().map(x => Math.round(x * 1e8)).join(',');
    if (edges.has(key)) return edges.get(key);
    const cut = {
      p, n: a.n.clone().lerp(b.n, t), depth: MathUtils.lerp(a.depth, b.depth, t), rim: MathUtils.lerp(a.rim, b.rim, t),
      seam: finish?.seam && MathUtils.lerp(a.seam, b.seam, t),
      parts: [...a.parts.map(([i, w]) => [i, w * (1 - t)]), ...b.parts.map(([i, w]) => [i, w * t])],
    };
    edges.set(key, cut);
    return cut;
  }
  function split(ring, distance) {
    const low = [], high = [];
    ring.forEach((v, j) => {
      const w = ring[(j + 1) % ring.length], d = distance(v), e = distance(w);
      if (d <= 0) low.push(v);
      if (d >= 0) high.push(v);
      if (d * e < 0) {
        const cut = between(v, w, d, e);
        low.push(cut);
        high.push(cut);
      }
    });
    return [low, high];
  }
  // Below the shoulder the seam of a knit runs along the fold of the armpit,
  // which opens several times its width under a raised arm. The thread fades
  // out on the way there, and the dye of the sleeve sets in further down it.
  const faded = slot === 'bottom' || finish || zip ? null : ({ p }, color) => {
    if (color !== 4 && color !== 5) return 0;
    const drop = shoulder.y - p.y, out = Math.abs(p.x) - .42 * shoulder.x - .58 * (.075 + drop);
    return ramp(0, .055, drop) * (color === 5 ? 1 - ramp(.004, .10, out) : 1);
  };
  const dye = main.clone();
  function paint(ring, color) {
    if (ring.length < 3) return;
    const ids = ring.map(v => {
      if (v.id != null) return v.id;
      // Use the rest pattern for the grain, so it travels with the skin.
      depth.push(v.depth);
      uv.push((v.p.x + .68 * v.p.z) / .064, (v.p.y - .37 * v.p.z) / .064);
      points.push(...v.p.toArray());
      normals.push(...v.n.clone().normalize().toArray());
      colors.push(...dye.copy(palette[color]).lerp(main, faded?.(v, color) ?? 0).toArray());
      const skin = blend(v.parts);
      for (let j = 0; j < 4; j++) {
        joints.push(skin[j]?.[0] ?? 0);
        weights.push(skin[j]?.[1] ?? 0);
      }
      v.id = points.length / 3 - 1;
      return v.id;
    });
    for (let i = 2; i < ids.length; i++) triangles.push(ids[0], ids[i - 1], ids[i]);
  }
  // Partition a triangle into strips by signed distance to a pattern line.
  function stripes(ring, distance, cuts, draw) {
    for (const [edge, color] of cuts) {
      const [left, right] = split(ring, v => distance(v) - edge);
      if (color == null) draw(left);
      else paint(left, color);
      if (right.length < 3) return;
      ring = right;
    }
    draw(ring);
  }
  function panel(ring) {
    if (ring.length < 3) return;
    if (slot !== 'bottom') {
      const seam = finish?.seam ? v => v.seam : v => raglanSeam(v.p, shoulder);
      if (ring.every(v => seam(v) < -.004)) return paint(ring, 0);
      if (ring.every(v => seam(v) > .005)) return paint(ring, 5);
      const sleeve = part => paint(part, 5), thread = [[-.002, 0], [.001, 4], [.004, zip ? 2 : 5]];
      if (finish?.seam) return stripes(ring, seam, thread, sleeve);
      // Below the shoulder the seam runs along the fold of the armpit, which
      // opens several times its width under a raised arm. Taper the thread out there.
      const drop = v => v.p.y - shoulder.y + .06, [under, above] = split(ring, drop);
      // The same cuts on both sides of the line leave no gap between them.
      if (under.length > 2) stripes(under, v => seam(v) / .1, [[-.002, 0], [.001, 5], [.004, 5]], sleeve);
      if (above.length > 2) stripes(above, v => seam(v) / MathUtils.clamp(drop(v) / .04, .5, 1), thread, sleeve);
    } else {
      // Slanted pocket welts on the front and an outseam down each leg.
      const pocket = v => Math.abs(v.p.x) + .43 * (v.p.y - belt) - .096;
      const seam = v => v.p.z - .03;
      const cloth = part => paint(part, 0);
      const below = ring => {
        if (ring.length < 3) return;
        if (ring.some(v => v.p.y > belt - .17) && ring.every(v => v.p.z > .05)) {
          const [below, above] = split(ring, v => v.p.y - belt + .17);
          cloth(below);
          stripes(above, pocket, [[-.004], [.003, 4], [.006, 6], [.0069]], cloth);
        } else if (ring.some(v => Math.abs(v.p.x) > .16) && ring.some(v => Math.abs(seam(v)) < .023)) {
          stripes(ring, seam, [[-.003], [.001, 4], [.003, 5]], cloth);
        } else cloth(ring);
      };
      // A knitted panel over a pregnant belly, sewn on along a curve below it.
      if (finish?.panel) stripes(ring, v => finish.panel(v.p), [[-.002, 1], [.001, 6], [.0019]], below);
      else below(ring);
    }
  }
  function bands(ring) {
    if (ring.length < 3) return;
    const rib = zip ? .037 : full ? .030 : .016;
    // Cloth sewn on below the waist replaces the rib there. Keep its courses
    // whole: a strip cut from a coarse chord would pucker as the seam is shaped.
    if (ring.every(v => v.rim > rib + .003) || (finish?.sewn && ring.every(waist))) return panel(ring);
    // A collar brings its own seam, so the cloth below it has none.
    const plain = finish?.collared && ring.every(throat);
    const edges = [[.002, 6], [rib - .004, 1], [rib - .002, 6], [rib, 1]].map(([edge, color]) => [edge, plain ? 0 : color]);
    // A close parallel row confines the transition from rib to body dye
    // to the actual stitch width, even on a large coarse triangle.
    edges.push([rib + .0009]);
    // At the raglan collar a long triangle leads from the last
    // stitch onto the shoulder. Keep a second course of plain cloth
    // here so that pulling on the shoulder cannot widen the stitch.
    if (zip && ring.some(throat)) edges.push([rib + .0018]);
    stripes(ring, v => v.rim, edges, panel);
  }
  const { array } = geometry.index;
  for (let i = 0; i < array.length; i += 3) {
    if (!(i % 3072)) yield;
    let ring = [vertices[array[i]], vertices[array[i + 1]], vertices[array[i + 2]]];
    if (zip && ring.every(v => v.p.z > .025) && ring.some(v => v.p.x < .009) && ring.some(v => v.p.x > -.009)) {
      // The first strip to touch a shared edge dyes it. Confine the
      // transition on both sides of the teeth to a stitch, or their
      // pale backing bleeds as far as the next corner of the tape.
      for (const [x, color] of [[-.009], [-.0081, 2], [-.0029, 2], [-.002, 3], [.002, 3], [.0029, 2], [.009, 2], [.0099]]) {
        const [left, right] = split(ring, v => v.p.x - x);
        if (color == null) bands(left);
        else paint(left, color);
        ring = right;
      }
    }
    if (finish?.yoke) {
      // Split the padded yoke and a narrow strip for the seam. A shared
      // vertex between distant rows would spread the dye over a triangle.
      stripes(ring, v => finish.yoke(v.p), [[-.0015], [.0015]], bands);
    } else bands(ring);
  }
  yield;
  if (zip) addZip({ vertices: [...edges.values()], palette, paint, level });
  const floats = (name, data, size) => geometry.setAttribute(name, new BufferAttribute(new Float32Array(data), size));
  floats('position', points, 3);
  floats('normal', normals, 3);
  floats('color', colors, 3);
  floats('uv', uv, 2);
  floats('skinWeight', weights, 4);
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setIndex(yield* joinPanels(points, triangles));
  return depth;
}
