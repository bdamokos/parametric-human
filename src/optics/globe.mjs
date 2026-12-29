import { BufferGeometry, Color, Float32BufferAttribute, MeshPhysicalMaterial, Vector3 } from 'three';
import { releaseShared, shareGeometry } from '../geometry.mjs';
import { MAGNIFIED } from './anatomy.mjs';
import { tracedLight } from './caustic.mjs';
import { filmEye } from './film.mjs';
import { eyeMaterial, lidShade } from './material.mjs';
import { paintedEye } from './painted.mjs';
import { holdTexture, irisMap, irisTone, whiteMap } from './pigment.mjs';
import { pigments } from '../skin/tone.mjs';

const FRONT = new Vector3(0, 0, 1);
const { acos, cos, sin, sqrt, min, max, abs, hypot, PI } = Math;

// Rings by angle from the pupil. They crowd at the limbus, where the dome
// meets the white, and thin out at the back.
const RINGS = [.07, .15, .23, .31, .38, .43, .465, .485, .5, .515, .535, .57, .64, .75, .9, 1.1, 1.35, 1.65, 2, 2.4, 2.8];

// Both eyes as one draw that follows the imported joints and identity
// targets. It depends on the base alone, so figures share it.
const built = new WeakMap();
function eyeballs(source, eyes, shape, turns) {
  const rows = built.get(source) ?? built.set(source, new Map()).get(source);
  if (rows.has(turns)) return rows.get(turns);
  const from = source.attributes, position = [], normal = [], space = [], index = [], seeds = [];
  for (const [side, key] of ['l', 'r'].entries()) {
    let seed = 0;
    while (from.position.getX(seed) > 0 === (key === 'r')) seed++;
    const first = position.length / 3, centre = eyes[key];
    const put = (x, y, z, r, slope, bx, by) => {
      position.push(centre[0] + r * x, centre[1] + r * y, centre[2] + r * z);
      const s = hypot(x, y), n = new Vector3(r * x - slope * z * bx, r * y - slope * z * by, r * z + slope * s).normalize();
      normal.push(n.x, n.y, n.z);
      space.push(r * x, r * y, r * z, side);
      seeds.push(seed);
    };
    put(0, 0, 1, shape.reach(1), 0, 0, 0);
    for (const ring of RINGS) {
      const a = ring < .7 ? 2 * ring * shape.irisAngle : ring, r = shape.reach(cos(a));
      const slope = (shape.reach(cos(a + 1e-4)) - shape.reach(cos(a - 1e-4))) / 2e-4;
      for (let k = 0; k < turns; k++) {
        const b = 2 * PI * k / turns;
        put(sin(a) * cos(b), sin(a) * sin(b), cos(a), r, slope, cos(b), sin(b));
      }
    }
    put(0, 0, -1, shape.radius, 0, 0, 0);
    const at = (i, k) => first + 1 + i * turns + k % turns, last = position.length / 3 - 1;
    for (let k = 0; k < turns; k++) {
      index.push(first, at(0, k), at(0, k + 1));
      for (let i = 0; i < RINGS.length - 1; i++) index.push(at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k), at(i + 1, k + 1), at(i, k + 1));
      index.push(at(RINGS.length - 1, k), last, at(RINGS.length - 1, k + 1));
    }
  }
  const geometry = new BufferGeometry(), copy = attribute => {
    const { itemSize, array } = attribute, out = attribute.clone();
    out.array = new array.constructor(seeds.length * itemSize);
    out.count = seeds.length;
    seeds.forEach((seed, i) => {
      for (let j = 0; j < itemSize; j++) out.array[i * itemSize + j] = array[seed * itemSize + j];
    });
    return out;
  };
  geometry.name = source.name;
  geometry.setIndex(index);
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setAttribute('eyeSpace', new Float32BufferAttribute(space, 4));
  for (const name of ['skinIndex', 'skinWeight']) geometry.setAttribute(name, copy(from[name]));
  // The identity moves each eye as a whole.
  if (source.morphAttributes.position) geometry.morphAttributes.position = source.morphAttributes.position.map(copy);
  geometry.morphTargetsRelative = source.morphTargetsRelative;
  rows.set(turns, geometry);
  source.addEventListener('dispose', () => geometry.dispose());
  return geometry;
}

// Flat mean colours at an angle from the optical axis. `edge` is where the
// pupil seems to end, seen through the cornea.
function flatColours(shape, tone, light = 1, dark = new Color(.004, .004, .004)) {
  const iris = tone.clone().multiplyScalar(.92 * light), rim = iris.clone().multiplyScalar(.55), white = new Color(.56, .53, .495).multiplyScalar(light), limit = shape.irisAngle;
  return (angle, edge) => (angle < edge ? dark : angle < .88 * limit ? iris : angle < limit ? rim : white);
}

// Without the traced cornea, paint the same eye on the imported rings.
function paint(geometry, shape, eyes, tone) {
  const { position, normal } = geometry.attributes, p = position.clone(), n = normal?.clone();
  const rest = .45 * shape.irisAngle, limit = shape.irisAngle, points = [];
  const color = new Float32BufferAttribute(new Float32Array(3 * position.count), 3);
  const colours = flatColours(shape, tone), rings = [];
  const v = new Vector3(), at = new Vector3();
  for (let i = 0; i < position.count; i++) {
    const centre = position.getX(i) > 0 ? eyes.l : eyes.r;
    v.fromBufferAttribute(position, i).sub(at.fromArray(centre)).normalize();
    const angle = acos(min(1, v.z));
    rings.push([centre === eyes.l ? 'l' : 'r', angle]);
    color.setXYZ(i, ...colours(angle, .92 * rest * 1.08).toArray());
    if (angle > .01 && angle < .97 * limit) points.push({ i, angle, centre, x: v.x / sin(angle), y: v.y / sin(angle) });
  }
  geometry.setAttribute('position', p);
  geometry.setAttribute('color', color);
  if (n) geometry.setAttribute('normal', n);
  // Give one eye another iris, and another colour behind the pupil.
  const tint = (side, tone, lens) => {
    const colours = flatColours(shape, tone, 1, lens);
    rings.forEach(([on, angle], i) => { if (on === side) color.setXYZ(i, ...colours(angle, .92 * rest * 1.08).toArray()); });
    color.needsUpdate = true;
  };
  return { tint, dilate: size => {
    const wanted = size * limit;
    for (const { i, angle, centre, x, y } of points) {
      // The narrow step between pupil and iris moves as a pair.
      const a = abs(angle - rest) < .03 * limit ? wanted + angle - rest : angle < rest ? angle * wanted / rest
        : wanted + (angle - rest) * (limit - wanted) / (limit - rest);
      const r = shape.reach(cos(a)), slope = (shape.reach(cos(a + 1e-3)) - shape.reach(cos(a - 1e-3))) / 2e-3;
      p.setXYZ(i, centre[0] + r * sin(a) * x, centre[1] + r * sin(a) * y, centre[2] + r * cos(a));
      if (!n) continue;
      const nr = r * sin(a) - slope * cos(a), nz = r * cos(a) + slope * sin(a), d = sqrt(nr * nr + nz * nz);
      n.setXYZ(i, nr / d * x, nr / d * y, nz / d);
    }
    p.needsUpdate = true;
    if (n) n.needsUpdate = true;
  } };
}

// `traced` picks the refracting eye. Returns the pupil control and, for a
// traced eye, the uniforms that follow the lids.
export function* fitGlobe(figure, recipe, mesh, shape, traced, { own, release }) {
  const { eyes } = figure.meta, source = mesh.geometry, material = mesh.material, tone = irisTone(recipe.irisHex);
  release(() => {
    mesh.geometry = source;
    mesh.material = material;
  });
  if (!traced) {
    const geometry = mesh.geometry = shareGeometry(source);
    release(() => releaseShared(geometry, source));
    mesh.material = own(new MeshPhysicalMaterial({ name: material.name, vertexColors: true, roughness: .16, ior: 1.336, clearcoat: .5, clearcoatRoughness: .05 }));
    const { dilate, tint } = paint(geometry, shape, eyes, tone);
    mesh.userData.tintEye = tint;
    release(() => delete mesh.userData.tintEye);
    return { dilate };
  }
  const maps = { iris: own(yield* holdTexture(irisMap)).texture, white: own(yield* holdTexture(whiteMap)).texture };
  maps.caustic = own(yield* causticFor(shape)).texture;
  yield;
  // Darker skin brings warmer conjunctival pigment to the white of the eye.
  const age = figure.years?.eyes, melanin = figure.skinHex ? pigments(new Color(figure.skinHex).toArray()).melanin : 0;
  const yellow = min(1, (age?.yellow ?? 0) + .55 * min(1, max(0, melanin - .45) / 1.3));
  const live = mesh.material = own(eyeMaterial(shape, tone, maps, { arcus: age?.arcus ?? 0, yellow, young: figure.form.eyesClear }));
  mesh.geometry = eyeballs(source, eyes, shape, figure.atLeast('eyes', 'fine') ? 96 : 56);
  // Skin shadows blend in at the lids, so the ball itself casts none.
  mesh.castShadow = false;
  // A path tracer takes the layers of the eye in place of this mesh.
  const film = own(filmEye(figure, mesh, shape, live));
  mesh.userData.film = { hidden: true, meshes: film.meshes };
  // Other programs can't run the shader, so files hold a picture of the eye.
  mesh.userData.plain = own(paintedEye(mesh, shape, live, figure.atLeast('eyes', 'fine') ? 1024 : 512)).plain;
  // A crowd bake asks for the colour per vertex, in the shade of the lids and
  // lashes as they are. A white as bright at its edge as in the middle makes
  // people stare.
  const { eyeSpace } = mesh.geometry.attributes, colours = [0, 1].map(() => flatColours(shape, tone)), at = new Vector3();
  mesh.userData.tintEye = (side, tone, lens) => { colours[side === 'l' ? 0 : 1] = flatColours(shape, tone, 1, lens); };
  mesh.userData.colorAt = i => {
    const side = eyeSpace.getW(i) > .5 ? 1 : 0, colour = colours[side](at.fromBufferAttribute(eyeSpace, i).angleTo(FRONT), live.userData.pupil.value * MAGNIFIED * shape.iris.radius / shape.limbus * shape.irisAngle);
    return colour.clone().multiplyScalar(lidShade(live.userData.eye, side, at));
  };
  release(() => {
    delete mesh.userData.film;
    delete mesh.userData.colorAt;
    delete mesh.userData.tintEye;
    delete mesh.userData.plain;
  });
  return {
    material: live,
    dilate: size => live.userData.pupil.value = max(.02, size / MAGNIFIED * shape.limbus / shape.iris.radius),
  };
}

// Bases differ in eye size only by scale, so one table serves equal shapes.
const tables = new Map();
function causticFor(shape) {
  const key = [shape.radius, shape.irisAngle, shape.cornea].map(v => v.toFixed(5)).join();
  if (!tables.has(key)) tables.set(key, () => tracedLight(shape));
  return holdTexture(tables.get(key));
}
