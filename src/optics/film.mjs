import {
  BufferGeometry, ClampToEdgeWrapping, Color, Float32BufferAttribute, Matrix4, Mesh, MeshPhysicalMaterial, RepeatWrapping,
  SRGBColorSpace, Vector2, Vector3,
} from 'three';
import { IOR } from './anatomy.mjs';
import { COOL, HAZE, mapped, pigmentTone, RIM, scleraMap, SPAN, stroma } from './pigment.mjs';

const { PI, sin, cos, min, max, hypot } = Math;
const smooth = (x, a, b) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// The eye as real layers, for a renderer that traces light: a clear cornea
// that runs on as the tear film, the white under it, and the iris behind in a
// dark chamber. All of them come from the surface and the maps that the live
// shader reads, so both renderers draw the same eye.
const NAMES = { cornea: 'Human_cornea', white: 'Human_sclera', iris: 'Human_iris', pupil: 'Human_pupil' };

const encode = v => 255 * (v <= .0031308 ? 12.92 * v : 1.055 * max(0, v) ** (1 / 2.4) - .055);

function coloured(data, width, height, name) {
  const texture = mapped(data, width, height, name);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

// The large drawing of the stroma takes a second, and every iris uses it.
let drawing;
// `side` and `paints` tell what layers add to one of the eyes.
function irisMaps(tone, arcus, side = 0, paints = []) {
  const { width, height, light, brown, relief } = drawing ??= stroma(4096, 1024);
  const brownTone = pigmentTone(tone), size = width * height;
  const gain = 1.65 + (2.35 - 1.65) * smooth(.2126 * tone.r + .7152 * tone.g + .0722 * tone.b, .012, .065);
  const color = new Uint8ClampedArray(4 * size), normal = new Uint8ClampedArray(4 * size), rise = new Uint8ClampedArray(4 * size);
  // Slopes match the live shader: per texel of its map, 0.55 and 0.75.
  const step = 4, seen = [0, 0, 0];
  for (let y = 0, i = 0; y < height; y++) {
    const row = y * width, above = min(height - 1, y + step) * width, below = max(0, y - step) * width;
    // The pale ring of age lies in the cornea above the outer iris.
    const ring = arcus * smooth(y / height, .55, .75) * (1 - .6 * smooth(y / height, .88, .97));
    for (let x = 0; x < width; x++, i++) {
      const b = min(1, max(0, brown[i])), l = light[i] * gain;
      seen[0] = (tone.r + b * (brownTone.r - tone.r)) * l;
      seen[1] = (tone.g + b * (brownTone.g - tone.g)) * l;
      seen[2] = (tone.b + b * (brownTone.b - tone.b)) * l;
      for (const paint of paints) paint.iris?.(side, { around: 2 * PI * (x / width - (side ? .37 : 0)), across: y / height, light: light[i], brown: b }, seen);
      for (let c = 0; c < 3; c++) color[4 * i + c] = encode(seen[c] * (1 - .8 * ring) + .8 * ring * .3);
      const out = .55 * (relief[above + x] - relief[below + x]), round = .75 * (relief[row + (x + step) % width] - relief[row + (x + width - step) % width]);
      const n = 1 / hypot(out, round, 1);
      normal[4 * i] = 127.5 - 127.5 * round * n;
      normal[4 * i + 1] = 127.5 + 127.5 * out * n;
      normal[4 * i + 2] = 127.5 + 127.5 * n;
      rise[4 * i] = rise[4 * i + 1] = rise[4 * i + 2] = 127.5 * relief[i];
      color[4 * i + 3] = normal[4 * i + 3] = rise[4 * i + 3] = 255;
    }
  }
  const maps = { map: coloured(color, width, height, 'Iris'), normalMap: mapped(normal, width, height, 'Iris relief'), rise: mapped(rise, width, height, 'Iris height') };
  for (const texture of Object.values(maps)) {
    texture.wrapS = RepeatWrapping;
    texture.wrapT = ClampToEdgeWrapping;
  }
  return maps;
}

function whiteMap(shape, yellow, arcus, side = 0, paints = []) {
  const source = scleraMap(), { data, width } = source.image, out = new Uint8ClampedArray(data.length), limit = shape.irisAngle;
  for (let j = 0, k = 0; j < width; j++) for (let i = 0; i < width; i++, k += 4) {
    const angle = SPAN * hypot(2 * (i + .5) / width - 1, 2 * (j + .5) / width - 1);
    const limbus = .55 * (1 - smooth(angle, limit, limit + .16)), clear = smooth(angle, limit, limit + HAZE), red = data[k] / 255, flush = data[k + 1] / 255;
    // The white thins out over the edge of the cornea. The dark ring goes on
    // over the iris, under the pale ring of age.
    const white = smooth(angle, limit - .034, limit + .034), ring = RIM[1] * (1 - .8 * arcus) * smooth(angle / limit, RIM[0], 1), cover = white + (1 - white) * ring;
    const shares = paints.map(paint => paint.white?.(side, { vessel: red, flush, angle, limbus: limit }) ?? [1, 1, 1]);
    // The bare white is grey and warm: between lids and lashes it hardly outshines the skin.
    [[.50, .405, .10, .05], [.418, .358, .85, .30], [.348, .312, .75, .30]].forEach(([far, near, vessel, spread], c) => {
      out[k + c] = encode(white / max(cover, 1e-4) * (COOL[c] + clear * (1 - COOL[c])) * (far + limbus * (near - far)) * Math.exp(-red * vessel - flush * spread) * (1 - yellow * [.05, .12, .27][c]) * shares.reduce((all, share) => all * share[c], 1));
    });
    out[k + 3] = 255 * cover;
  }
  source.dispose();
  const map = coloured(out, width, width, 'Sclera');
  map.wrapS = map.wrapT = ClampToEdgeWrapping;
  return map;
}

// Rings of vertices round the optical axis. `at(ring, b)` returns the radius
// and depth, and `extra` the texture coordinates and the shade.
function lathe(rings, turns, at, uv, shade, tip) {
  const position = [], coords = [], color = [], index = [], stride = turns + 1;
  for (const ring of rings) for (let k = 0; k <= turns; k++) {
    const b = 2 * PI * (k % turns) / turns, [r, z] = at(ring), x = r * cos(b), y = r * sin(b);
    position.push(x, y, z);
    if (uv) coords.push(...uv(ring, k / turns, b));
    if (shade) color.push(...Array(3).fill(shade(ring)));
  }
  for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < turns; k++) {
    const a = i * stride + k, b = a + stride;
    index.push(a, b, b + 1, a, b + 1, a + 1);
  }
  if (tip !== undefined) {
    const id = position.length / 3;
    position.push(0, 0, tip);
    if (uv) coords.push(.5, .5);
    if (shade) color.push(1, 1, 1);
    for (let k = 0; k < turns; k++) index.push(id, k, k + 1);
  }
  const geometry = new BufferGeometry();
  geometry.setIndex(index);
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  if (uv) geometry.setAttribute('uv', new Float32BufferAttribute(coords, 2));
  if (shade) geometry.setAttribute('color', new Float32BufferAttribute(color, 3));
  geometry.computeVertexNormals();
  // The first and the last column stand on one line and share their normals.
  const { normal } = geometry.attributes, a = new Vector3(), b = new Vector3();
  for (let i = 0; i < rings.length; i++) {
    a.fromBufferAttribute(normal, i * stride).add(b.fromBufferAttribute(normal, i * stride + turns)).normalize();
    for (const k of [0, turns]) normal.setXYZ(i * stride + k, a.x, a.y, a.z);
  }
  return geometry;
}

const range = (from, to, count) => Array.from({ length: count }, (_, i) => from + (to - from) * i / (count - 1));

export function filmEye(figure, mesh, shape, live) {
  const { reach, iris } = shape, kept = [];
  const keep = item => (kept.push(item), item);
  let fixed;
  function build() {
    const surface = depth => angle => [(reach(cos(angle)) - depth) * sin(angle), (reach(cos(angle)) - depth) * cos(angle)];
    const { map, normalMap, rise } = irisMaps(live.userData.eye.eyeTone, live.userData.eye.eyeAge.x);
    const material = (name, settings) => keep(new MeshPhysicalMaterial({ name, ...settings }));
    [map, normalMap, rise].forEach(keep);
    const cornea = keep(lathe([...range(.02, .42, 14), ...range(.43, .60, 18), ...range(.63, 1.75, 20)], 128, surface(0), null, null, shape.apex));
    const white = [1, -1].map(flip => keep(lathe([...range(.36, .60, 14), ...range(.65, 2.9, 30)], 128, a => {
      const r = min(reach(cos(a)), shape.radius) - .00004;
      return [r * sin(a), r * cos(a)];
    }, (a, u, b) => [.5 + .5 * flip * cos(b) * min(a, SPAN) / SPAN, .5 + .5 * flip * sin(b) * min(a, SPAN) / SPAN])));
    return {
      rise, cornea, white, materials: {
        cornea: material(NAMES.cornea, { transmission: 1, ior: IOR, roughness: 0, thickness: 0, attenuationDistance: Infinity }),
        white: material(NAMES.white, { map: keep(whiteMap(shape, live.userData.eye.eyeAge.y, live.userData.eye.eyeAge.x)), transparent: true, roughness: .5, specularIntensity: 0 }),
        iris: material(NAMES.iris, { map, normalMap, vertexColors: true, roughness: .8, specularIntensity: .1, normalScale: new Vector2(1, -1) }),
        pupil: material(NAMES.pupil, { color: new Color(0, 0, 0), roughness: 1, specularIntensity: 0 }),
      },
    };
  }
  // What layers add to the live eye, for each eye on its own.
  const own = [];
  let dressed, materials;
  function strip() {
    for (const item of own.splice(0)) item.dispose();
  }
  function dress() {
    const paints = live.userData.layers.flatMap(({ paint }) => paint ?? []), key = paints.map(paint => paint.key()).join('|');
    if (materials && key === dressed) return false;
    strip();
    dressed = key;
    const { eyeTone, eyeAge } = live.userData.eye, copy = (kind, settings) => {
      const material = Object.assign(fixed.materials[kind].clone(), settings);
      own.push(material, ...settings.map ? [settings.map] : []);
      return material;
    };
    materials = [0, 1].map(side => {
      const all = { ...fixed.materials }, ending = side ? ' right' : ' left';
      if (paints.some(paint => paint.white)) all.white = copy('white', { map: whiteMap(shape, eyeAge.y, eyeAge.x, side, paints) });
      if (paints.some(paint => paint.iris)) {
        const { map, normalMap, rise } = irisMaps(eyeTone, eyeAge.x, side, paints);
        normalMap.dispose();
        rise.dispose();
        all.iris = copy('iris', { map });
      }
      const lens = paints.map(paint => paint.lens?.(side)).find(Boolean);
      if (lens) all.pupil = copy('pupil', { color: new Color(...lens) });
      for (const kind of ['white', 'iris']) if (all[kind] !== fixed.materials[kind]) all[kind].map.name += ending;
      return all;
    });
    return true;
  }
  // The iris follows the pupil, so it is built for the pose at hand.
  function irisLayers(pupil, side) {
    const depth = rho => iris.depth - iris.fall * rho * rho, offset = side ? .37 : 0;
    // The root of a wide iris stays inside the white: rho at .985 of the radius.
    const bend = iris.fall ** 2, slope = iris.radius ** 2 - 2 * iris.depth * iris.fall, rest = iris.depth ** 2 - (.985 * shape.radius) ** 2;
    const inside = Math.sqrt((Math.sqrt(slope ** 2 - 4 * bend * rest) - slope) / (2 * bend));
    const rings = [...range(pupil, 1, 24), 1.04, 1.08, 1.2, 1.3].filter(rho => rho < inside);
    if (inside < 1.3) rings.push(inside);
    const disc = lathe(rings, 160, rho => [rho * iris.radius, depth(rho)],
      (rho, u) => [u + offset, max(.004, min(.996, (rho - pupil) / (1 - pupil)))], rho => 1 - .75 * smooth(rho, .97, 1.08));
    // Behind the opening it is dark. The edge of the iris hides the rim.
    const back = pupil * iris.radius, floor = depth(pupil) - .0005;
    const dark = lathe([[.5 * back, floor], [back + .0008, floor], [back + 1e-5, depth(pupil) - 1e-5]], 64, ring => ring, null, null, floor);
    return [disc, dark];
  }
  let drawn, layers, parts;
  function shed() {
    for (const old of layers?.flat() ?? []) old.dispose();
  }
  function assemble(pupil) {
    shed();
    layers = [0, 1].map(side => irisLayers(pupil, side));
    drawn = pupil;
    const { cornea, white, rise } = fixed;
    parts = ['l', 'r'].flatMap((side, e) => [[cornea, 'cornea'], [white[e], 'white'], [layers[e][0], 'iris'], [layers[e][1], 'pupil']].map(([geometry, kind]) => {
      const part = new Mesh(geometry, materials[e][kind]);
      part.name = 'LOD0_' + materials[e][kind].name.slice('Human_'.length) + '_' + side;
      part.castShadow = kind !== 'cornea';
      part.receiveShadow = true;
      part.matrixAutoUpdate = part.matrixWorldAutoUpdate = false;
      if (kind === 'iris') part.userData.film = { displacement: { map: rise, scale: .00012, mid: .5 } };
      return { side, part };
    }));
  }
  return {
    // The same meshes on every call, moved to the current pose. A new pupil
    // brings a new iris.
    meshes() {
      fixed ??= build();
      if (dress() || live.userData.pupil.value !== drawn) assemble(live.userData.pupil.value);
      figure.root.updateWorldMatrix(true, false);
      figure.root.updateMatrixWorld(true);
      const outer = new Matrix4().multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse), { bones, boneInverses } = mesh.skeleton;
      for (const { side, part } of parts) {
        const bone = figure.bones['eye_' + side];
        part.matrixWorld.copy(outer).multiply(bone.matrixWorld).multiply(boneInverses[bones.indexOf(bone)]).multiply(mesh.bindMatrix)
          .setPosition(new Vector3().setFromMatrixPosition(bone.matrixWorld));
        part.matrix.copy(part.matrixWorld);
      }
      return parts.map(({ part }) => part);
    },
    dispose() {
      shed();
      strip();
      for (const item of kept.splice(0)) item.dispose();
      fixed = drawn = layers = parts = materials = undefined;
    },
  };
}
