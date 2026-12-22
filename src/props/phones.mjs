// MIT code · CC0 1.0 procedural geometry and artwork.
// Dimensions here are millimetres. The public scene and landmarks use metres.
import {
  BufferGeometry,
  Color,
  DataTexture,
  Float32BufferAttribute,
  Group,
  LinearFilter,
  Mesh,
  MeshPhysicalMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three';

const models = {
  smartphone_pro: [75, 159, 8.3, 12, '#a3998a'],
  smartphone: [72, 151, 7.7, 11, '#567770'],
  flip_smartphone: [71.5, 166, 6.9, 10, '#a89aac'],
  burner_phone: [47, 112, 14, 9, '#304456'],
};
export const PHONE_MODELS = Object.freeze(Object.keys(models));

// Loft nested rounded rectangles. The rings have independent corner and edge
// radii, giving even a very thin plate a flat face and a continuous rolled rim.
function plate(w, h, d, radius, bevel, uv = [0, 1], leaf = 0) {
  const b = Math.min(bevel, radius * 0.98, d * 0.49);
  const steps = radius > 4 ? 12 : 6,
    count = 4 * (steps + 1);
  const points = [],
    indices = [],
    tex = [],
    normals = [];
  function vertex(x, y, z, nx, ny, nz) {
    points.push(x / 1000, y / 1000, z / 1000);
    normals.push(nx, ny, nz);
    tex.push(0.5 + x / w, uv[0] + (0.5 - y / h) * (uv[1] - uv[0]));
  }
  for (const side of [-1, 1]) {
    for (let k = 0; k <= 3; k++) {
      const t = ((side === -1 ? k - 3 : k) * Math.PI) / 6;

      const z = side * (d / 2 - b) + b * Math.sin(t);
      const start = points.length / 3;
      for (let c = 0; c < 4; c++) {
        const corner = (c < 2 ? 1 : -1) === -leaf ? b + 0.01 : radius;
        const r = corner - b * (1 - Math.cos(t));
        for (let j = 0; j <= steps; j++) {
          const a = ((c + j / steps) * Math.PI) / 2;
          const x = Math.cos(a),
            y = Math.sin(a);
          vertex(
            (c === 0 || c === 3 ? 1 : -1) * (w / 2 - corner) + r * x,
            (c < 2 ? 1 : -1) * (h / 2 - corner) + r * y,
            z,
            x * Math.cos(t),
            y * Math.cos(t),
            Math.sin(t)
          );
        }
      }
      if (start)
        for (let i = 0; i < count; i++) {
          const a = start + i,
            next = start + ((i + 1) % count);
          indices.push(a - count, next - count, a, a, next - count, next);
        }
    }
  }
  const last = points.length / 3 - count;
  for (let i = 1; i < count - 1; i++) indices.push(0, i + 1, i, last, last + i, last + i + 1);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(points, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new Float32BufferAttribute(tex, 2));
  g.setIndex(indices);
  return g;
}

// Three by five dot-matrix numerals for the clock and moulded key legends.
const digits = [31599, 11415, 29671, 29647, 23497, 31183, 31215, 29257, 31727, 31695];
function glyph(n, x, y) {
  return x >= 0 && x < 3 && y >= 0 && y < 5 && (digits[n] >> (14 - Math.floor(y) * 3 - Math.floor(x))) & 1;
}

// Each octal digit is one three-pixel row of a secondary keypad legend.
const letters = [
  0o25755, 0o65656, 0o34443, 0o65556, 0o74647, 0o74644, 0o34553, 0o55755, 0o72227, 0o11152, 0o55655, 0o44447, 0o57755,
  0o57555, 0o25552, 0o65644, 0o25573, 0o65655, 0o34216, 0o72222, 0o55557, 0o55552, 0o55775, 0o55255, 0o55222, 0o71247,
];
const legends = ['', '', 'ABC', 'DEF', 'GHI', 'JKL', 'MNO', 'PQRS', 'TUV', 'WXYZ'];
function keyInk(key, x, y) {
  const u = x - 48,
    v = y - 32;
  if (key === 10) return Math.hypot(u, v) < 17 && (Math.abs(u) < 2.5 || Math.abs(Math.abs(v) - 0.58 * Math.abs(u)) < 3);
  if (key === 11)
    return (
      Math.max(Math.abs(u), Math.abs(v)) < 17 &&
      (Math.abs(Math.abs(u + v * 0.18) - 7) < 2.4 || Math.abs(Math.abs(v) - 6) < 2.4)
    );
  const group = legends[key];
  if (!group) return glyph(key, 1.5 + u / 7, 2.5 + v / 7);
  if (glyph(key, 1.5 + u / 5, 2.5 + (v + 9) / 5)) return true;
  const col = Math.floor(u / 2 + group.length * 2.5),
    row = Math.floor((v - 8) / 2);
  const letter = letters[group.charCodeAt(Math.floor(col / 5)) - 65];
  return letter && col % 5 < 3 && row >= 0 && row < 5 && (letter >> (14 - row * 3 - (col % 5))) & 1;
}

function artwork(lcd, key) {
  const width = key == null ? 384 : 96,
    height = key == null ? (lcd ? 280 : 832) : 64;
  const data = new Uint8Array(width * height * 4);
  const palette = [
    [30, 45, 80],
    [234, 133, 101],
    [255, 202, 139],
    [165, 99, 105],
    [89, 72, 104],
    [45, 58, 84],
    [22, 36, 57],
  ];
  const ridges = Array.from({ length: width }, (_, x) => {
    const u = x / width;
    return Array.from(
      { length: 4 },
      (_, k) =>
        0.53 +
        k * 0.089 +
        0.059 * Math.sin(4.6 * u + k * 3) +
        0.016 * Math.cos(13 * u + k) +
        0.008 * Math.cos(28 * u + k * 8) +
        0.003 * Math.sin(71 * u + k)
    );
  });
  const sky = Array.from({ length: height }, (_, y) => {
    const p = Math.min(1.999, (y / height) * 3.3),
      i = Math.floor(p);
    return palette[i].map((c, j) => c + (p - i) * (palette[i + 1][j] - c));
  });
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const u = x / width,
        v = y / height;
      let rgb;
      if (key != null) {
        rgb = keyInk(key, x, y) ? [221, 231, 231] : [37, 46, 55];
      } else {
        rgb = sky[y];
        if (Math.hypot(u - 0.67, (v - 0.46) * 2.16) < 0.087) rgb = [255, 244, 201];
        for (let k = 0; k < 4; k++) {
          if (v > ridges[x][k]) rgb = palette[3 + k];
        }
        const dx = (u - 0.5) * 34,
          dy = (v - (lcd ? 0.5 : 0.205)) * (lcd ? 25 : 74) + 2.5;
        const clock =
          (dy >= 0 && dy < 5 && [1, 9, 0, 8].some((n, k) => glyph(n, dx + 8.5 - 4 * k - (k >= 2 ? 2 : 0), dy))) ||
          (Math.abs(dx) < 0.46 && (Math.abs(dy - 1.5) < 0.46 || Math.abs(dy - 3.5) < 0.46));
        const bar = v > 0.965 && v < 0.971 && Math.abs(u - 0.5) < 0.16;
        const status =
          (u > 0.83 && u < 0.91 && v > 0.037 && v < 0.051) ||
          (u > 0.09 && u < 0.17 && (u * 47) % 1 < 0.67 && v < 0.052 && v > 0.047 - (u - 0.09) * 0.2);
        if (lcd) rgb = clock || status ? [28, 54, 51] : [169, 197, 165];
        else if (bar || status || clock) rgb = [255, 251, 242];
      }
      const j = 4 * (y * width + x);
      data[j] = rgb[0];
      data[j + 1] = rgb[1];
      data[j + 2] = rgb[2];
      data[j + 3] = 255;
    }
  const map = new DataTexture(data, width, height);
  map.colorSpace = SRGBColorSpace;
  map.magFilter = map.minFilter = LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function createPhone(
  id = 'smartphone',
  { color, screen, screenTexture, glow = 0.65, openAngle = 180, size = 'standard' } = {}
) {
  if (!PHONE_MODELS.includes(id)) throw RangeError('Unknown phone ' + id);
  if (!Number.isFinite(glow) || glow < 0) throw RangeError('Expected nonnegative glow');
  if (screen && screenTexture) throw TypeError('Supply either a screen or a texture');
  if (screen && !screen.texture?.isTexture) throw TypeError('Expected a phone screen');
  if (screenTexture != null && !screenTexture.isTexture) throw TypeError('Expected a Three.js texture');
  if (size !== 'standard' && !(id === 'smartphone_pro' && size === 'large'))
    throw RangeError('Large size is available on smartphone_pro');
  const [w, h, d, r, finish] = size === 'large' ? [78, 163.4, 8.75, 12, models[id][4]] : models[id],
    shutterY = 37.5 - h / 2,
    z = d / 2;
  const pro = id === 'smartphone_pro',
    flip = id === 'flip_smartphone',
    bar = id === 'burner_phone';
  const root = new Group(),
    lid = new Group(),
    materials = new Set(),
    textures = new Set();
  root.name = id;
  function paint(name, color, roughness, metalness = 0, options = {}) {
    const m = new MeshPhysicalMaterial({ name: 'Phone_' + name, color, roughness, metalness, ...options });
    materials.add(m);
    return m;
  }
  function mapFor(key) {
    const map = artwork(bar, key);
    textures.add(map);
    return map;
  }
  const shell = paint('shell', color ?? finish, bar ? 0.51 : 0.34, bar ? 0.02 : 0.39, { clearcoat: bar ? 0 : 0.3 });
  const rail = paint('rail', color ?? finish, 0.29, 0.79, { anisotropy: 0.38 });
  const bright = paint('chamfer', '#ccd1d4', 0.22, 0.89);
  const black = paint('seal', '#0b0d12', 0.4, 0.14);
  const glass = paint('glass', '#11151c', 0.14, 0.24, { clearcoat: 0.85 });
  const blue = paint('optics', '#203553', 0.095, 0.55, { clearcoat: 1, iridescence: 0.45 });
  const screenMap = screen?.texture ?? screenTexture ?? mapFor();
  const panel = paint('display', '#ffffff', 0.24, 0.04, {
    map: screenMap,
    emissive: new Color(0xffffff),
    emissiveMap: screenMap,
    emissiveIntensity: glow,
    clearcoat: 0.25,
  });
  let parent = root,
    leaf = 0;
  function part(name, mat, x, y, z, w, h, d, r, b = 0.15, uv) {
    const item = new Mesh(plate(w, h, d, Math.min(r, w * 0.4999, h * 0.4999), b, uv, leaf), mat);
    item.name = name;
    item.position.set(x, y, z).multiplyScalar(0.001);
    parent.add(item);
    return item;
  }
  const disc = (name, mat, x, y, z, diameter, depth) =>
    part(name, mat, x, y, z, diameter, diameter, depth, diameter / 2);
  const pivot = z + 0.48,
    face = z + 0.35;
  const sw = bar ? 36 : w - 5,
    sh = bar ? 26 : h - 5,
    sy = bar ? 24 : 0;
  if (flip) {
    lid.name = 'lid';
    lid.position.z = pivot / 1000;
    root.add(lid);
    for (const s of [-1, 1])
      part('hinge', bright, s * (w / 2 - 2.55), 0, z - 1.2, 3.8, 3.8, 5, 1.9).rotation.y = Math.PI / 2;
  }
  for (const s of flip ? [-1, 1] : [0]) {
    parent = s === 1 ? lid : root;
    leaf = s;
    const offset = s === 1 ? -pivot : 0,
      y = s * (h / 4 + 0.25),
      length = s ? h / 2 - 0.5 : h;
    part('frame', bar ? shell : rail, 0, y, offset, w, length, d, r, bar ? 3.9 : 1.05);
    if (!bar) {
      part('satin back', shell, 0, y, offset - z, w - 2.2, length - 2.2, 0.38, r - 1, 0.18);
      for (const sign of [-1, 1])
        part('antenna', black, sign * (w / 2 - 0.04), y + length / 2 - 16, offset, d - 2, 0.85, 0.13, 0.25).rotation.y =
          Math.PI / 2;
    }
    part('bezel', glass, 0, bar ? sy : y, offset + z, bar ? 42 : w - 2, bar ? 33 : length - 2, 0.53, bar ? 4 : r - 1);
    part(
      'screen',
      panel,
      0,
      sy + (s * sh) / 4,
      offset + face - 0.05,
      sw,
      s ? sh / 2 : sh,
      0.1,
      bar ? 1.3 : r - 2.5,
      0.04,
      s ? (s > 0 ? [0, 0.5] : [0.5, 1]) : undefined
    );
    leaf = 0;
    if (s >= 0) {
      part(
        'receiver',
        black,
        0,
        h / 2 - (bar ? 8 : 1.9),
        offset + z + (bar ? 0.05 : 0.28),
        12,
        bar ? 2 : 0.65,
        0.21,
        1
      );
      if (!bar) {
        part('front sensor', black, 0, h / 2 - 7, offset + face + 0.04, pro ? 19 : 4, 4, 0.1, 2);
        disc('front lens', blue, pro ? 6.6 : 0, h / 2 - 7, offset + face + 0.1, 2.3, 0.1);
      }
    }
  }
  parent = root;
  function button(name, side, y, length, mat) {
    part(name + ' gasket', black, (side * w) / 2, y, 0, 3.5, length + 0.65, 0.21, 1.75).rotation.y = Math.PI / 2;
    part(name, mat, side * (w / 2 + 0.29), y, 0, 2.95, length, 0.58, 1.46, 0.23).rotation.y = Math.PI / 2;
  }
  button('power', 1, flip ? -18 : 15, 14, rail);
  if (pro) button('camera control', 1, shutterY, 17, glass);
  if (!bar) for (const i of [0, 1]) button('volume', -1, (flip ? -16 : 32) - i * 14, 11, rail);
  part('charging port', black, 0, -h / 2, 0, 9, 3, 0.12, 1.5).rotation.x = Math.PI / 2;
  part('connector', bright, 0, -h / 2 - 0.07, 0, 6, 0.7, 0.07, 0.35).rotation.x = Math.PI / 2;
  if (!bar)
    for (const s of [-1, 1])
      for (let i = 0; i < 6; i++)
        disc('speaker', black, s * (11 + i * 2.25), -h / 2, 0, 1.15, 0.12).rotation.x = Math.PI / 2;

  const keypad = [];
  if (bar) {
    for (let i = 0; i < 12; i++) {
      const mat = paint('rubber', '#ffffff', 0.54, 0, { map: mapFor([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0, 11][i]) });
      const key = part('key', mat, ((i % 3) - 1) * 13.4, -15.5 - 9.6 * Math.floor(i / 3), z + 0.63, 12, 8, 2.4, 3, 1.1);
      keypad.push(key.position.clone().add(new Vector3(0, 0, 0.0012)));
    }
    disc('navigation', black, 0, 0.3, z + 0.45, 18, 1.8);
    disc('ring', bright, 0, 0.3, z + 1.23, 16, 0.6);
    disc('select', shell, 0, 0.3, z + 1.55, 11, 1.3);
    for (const s of [-1, 1]) {
      part('soft key', black, s * 15, 0.3, z + 0.6, 9, 12, 2, 4, 0.85);
      part('call key', paint('ink', s < 0 ? '#6fc992' : '#f27263', 0.55), s * 15, 0.3, z + 1.6, 5, 1.5, 0.15, 0.7);
    }
  }
  if (flip) {
    parent = lid;
    part('cover glass', glass, 0, 41.5, -pivot - z - 0.24, w - 3, 79, 0.35, 9);
    // The hinge turns the back face through X. Undo it in the cover's UV frame.
    part('cover display', panel, 0, 31, -pivot - z - 0.46, w - 8, 51, 0.12, 7, 0.04, [0, 0.44]).rotation.x = Math.PI;
  }
  const back = -z - (flip ? pivot + 0.42 : 0.18);
  const cameras = pro
    ? [
        [19, 61],
        [19, 36],
        [-1, 48.5],
      ]
    : flip
      ? [
          [21, 68],
          [3, 68],
        ]
      : bar
        ? [[0, 38]]
        : [
            [20, 57],
            [20, 36],
          ];
  if (pro || (!bar && !flip)) {
    const y = pro ? 48.5 : 46.5;
    part('island rim', rail, pro ? 9 : 20, y, back - 0.72, pro ? 48 : 24, pro ? 51 : 45, 1.65, 12, 0.78);
    part('recess', pro ? shell : glass, pro ? 9 : 20, y, back - 1.54, pro ? 46 : 22, pro ? 49 : 43, 0.14, 11);
  }
  // The raised plate and the lenses on it as [x, y, width, height, rise].
  const lens = bar ? 9 : flip ? 15 : pro ? 21 : 18;
  const raised = cameras.map(([x, y]) => [x, y, lens, lens, bar || flip ? 2.6 : 4.2]);
  if (pro || (!bar && !flip)) raised.push([pro ? 9 : 20, pro ? 48.5 : 46.5, pro ? 48 : 24, pro ? 51 : 45, 1.8]);
  if (!bar) {
    const x = pro ? -4 : flip ? -14 : 0.5,
      y = pro ? 65 : flip ? 68 : 59;
    disc('flash ring', rail, x, y, back - (pro ? 1.7 : 0.2), 7.5, 0.58);
    disc('diffuser', paint('diffuser', '#fff2cd', 0.45), x, y, back - (pro ? 2 : 0.5), 6.5, 0.45);
    if (pro) disc('rangefinder', glass, -4, 32, back - 1.7, 8, 0.45);
  }
  for (const [x, y] of cameras) {
    const a = back - (bar || flip ? 0 : 1.61),
      size = bar ? 9 : flip ? 15 : pro ? 21 : 18;
    for (const [name, mat, diameter, depth, dz] of [
      ['barrel', rail, 1, 1.8, 0.83],
      ['machined lip', bright, 0.94, 0.36, 1.68],
      ['gasket', black, 0.89, 0.41, 1.75],
      ['optic', blue, 0.68, 0.25, 1.9],
      ['baffle', glass, 0.61, 0.19, 2],
      ['lens', blue, 0.46, 0.22, 2.08],
      ['aperture', glass, 0.32, 0.12, 2.18],
    ])
      disc(name, mat, x, y, a - dz, diameter * size, depth);
  }
  let angle;
  function setOpenAngle(degrees) {
    if (!Number.isFinite(degrees) || degrees < 0 || degrees > 180 || (!flip && degrees !== 180))
      throw RangeError('Expected flip angle in [0, 180] degrees or a flat phone');
    angle = degrees;
    lid.rotation.x = ((180 - angle) * Math.PI) / 180;
  }
  setOpenAngle(openAngle);
  function screenPoint(u, v) {
    if (![u, v].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) throw RangeError('Expected normalized u, v');
    // Parameterize the full visible row, including the two circular corners.
    const y = (0.5 - v) * sh,
      radius = bar ? 1.3 : r - 2.5;
    const dy = Math.max(0, Math.abs(y) - (sh / 2 - radius));
    const half = sw / 2 - radius + Math.sqrt(Math.max(0, radius * radius - dy * dy));
    const p = new Vector3((2 * u - 1) * half, sy + y, face).multiplyScalar(0.001);
    if (flip && p.y > 0) p.sub(lid.position).applyQuaternion(lid.quaternion).add(lid.position);
    return p;
  }
  function dispose() {
    root.removeFromParent();
    root.traverse(o => o.geometry?.dispose());
    materials.forEach(m => m.dispose());
    textures.forEach(t => t.dispose());
  }
  return {
    id,
    root,
    screen,
    keypad,
    width: w / 1000,
    height: h / 1000,
    depth: d / 1000,
    // What stands out of the back, in metres. The lid of a clamshell carries its own.
    raised: raised.map(box => box.map(n => n / 1000)),
    screenPoint,
    select: bar ? new Vector3(0, 0.0003, (z + 2.2) / 1000) : null,
    cameraButton: pro ? new Vector3((w / 2 + 0.58) / 1000, shutterY / 1000, 0) : null,
    get openAngle() {
      return angle;
    },
    setOpenAngle,
    dispose,
  };
}
