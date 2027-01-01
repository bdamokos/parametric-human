// The shapes and expressions of a body on the graphics card. Three.js gives each
// geometry a texture with every target at every vertex, 80 MB for one body, and
// keeps a copy in the page. Here all figures of a base read one table of what
// moves, a tenth of that. Targets that only one figure has lie in a small table
// of its own. `morphAttributes` stay as they are for whatever runs on the CPU.
import { BufferAttribute, BufferGeometry, DataTexture, MeshDepthMaterial, MeshDistanceMaterial, RGBAIntegerFormat, UnsignedIntType } from 'three';
import { baseTargets, glance } from '../geometry.mjs';
import { drawsFigures, edit, reshade } from './shader-edit.mjs';

const WIDTH = 2048;
// Moves and tilts are whole numbers of 2 µm, 21 bits each, up to 2 m either way.
const STEP = 2 ** -19, MOST = 2 ** 20 - 1;
// Less than this can't be seen. The normals of a base carry noise of that size.
const MOVE = 2e-6, TILT = 2e-4;

const whole = v => Math.max(-MOST, Math.min(MOST, Math.round(v / STEP))) & 0x1fffff;
function put(out, at, a, i) {
  const y = whole(a[i + 1]);
  out[at] = whole(a[i]) | y << 21;
  out[at + 1] = y >>> 11 | whole(a[i + 2]) << 10;
}
const over = (a, i, least) => Math.abs(a[i]) > least || Math.abs(a[i + 1]) > least || Math.abs(a[i + 2]) > least;

// A vertex has one texel with the place of its first entry and a bit for each
// target that moves it. The entries of a vertex follow each other by target, one
// texel each for the move and the tilt.
function sparse(moves, tilts, count) {
  const heads = new Uint32Array(4 * count), next = new Uint32Array(count);
  moves.forEach((p, t) => {
    const n = tilts?.[t], word = 1 + (t >> 5);
    for (let i = 0; i < count; i++) if (over(p, 3 * i, MOVE) || n && over(n, 3 * i, TILT)) {
      heads[4 * i + word] |= 1 << t;
      next[i]++;
    }
  });
  let total = count;
  for (let i = 0; i < count; i++) {
    heads[4 * i] = total;
    total += next[i];
    next[i] = heads[4 * i];
  }
  const height = Math.ceil(total / WIDTH), data = new Uint32Array(4 * WIDTH * height);
  data.set(heads);
  moves.forEach((p, t) => {
    const n = tilts?.[t], word = 1 + (t >> 5);
    for (let i = 0; i < count; i++) if (heads[4 * i + word] >>> t & 1) {
      const at = 4 * next[i]++;
      put(data, at, p, 3 * i);
      if (n) put(data, at + 2, n, 3 * i);
    }
  });
  return { data, height };
}

// With only one or two targets the bits would take as much room as they save.
function dense(moves, tilts, count) {
  const height = Math.ceil(count * moves.length / WIDTH), data = new Uint32Array(4 * WIDTH * height);
  moves.forEach((p, t) => {
    for (let i = 0; i < count; i++) {
      const at = 4 * (i * moves.length + t);
      put(data, at, p, 3 * i);
      if (tilts) put(data, at + 2, tilts[t], 3 * i);
    }
  });
  return { data, height };
}

// Tables by their last target. Each has a texture while a figure uses it.
const tables = new WeakMap();
function take(fill, position, normal) {
  const key = position.at(-1);
  if (!tables.has(key)) {
    const numbers = target => glance(target).array, make = () => fill(position.map(numbers), normal?.map(numbers), key.count);
    let made = make();
    const texture = new DataTexture(null, WIDTH, made.height, RGBAIntegerFormat, UnsignedIntType);
    // Nothing keeps the numbers once they are sent. A second renderer, or one
    // that lost its context, has them made again.
    Object.defineProperty(texture.image, 'data', { get: () => (made ??= make()).data });
    texture.onUpdate = () => { made = null; };
    texture.needsUpdate = true;
    tables.set(key, { texture, users: 0, release() {
      if (--this.users) return;
      texture.dispose();
      tables.delete(key);
    } });
  }
  const table = tables.get(key);
  table.users++;
  return table;
}

const plain = a => (a.glance || a.array instanceof Float32Array) && a.itemSize === 3 && !a.isInterleavedBufferAttribute;

// The geometry that one of our materials is drawing, and its targets while
// `spare` shows three.js others.
let drawn = null, hidden = null;

// What the materials of a body read. A solver may give the body another geometry
// later, so look again whenever its targets are others.
function reader(mesh, base) {
  let known, held = [];
  const drop = () => {
    held.splice(0).forEach(table => table.release());
    known = null;
  };
  const at = k => {
    const now = hidden ?? mesh.geometry.morphAttributes;
    if (known !== now) {
      const { position, normal } = known = now, before = held;
      held = [take(sparse, position.slice(0, base), normal?.slice(0, base))];
      if (position.length > base) held.push(take(dense, position.slice(base), normal?.slice(base)));
      before.forEach(table => table.release());
    }
    return held[k]?.texture;
  };
  return { base, drop, uniforms: { morphTable: { get value() { return at(0); } }, morphOwn: { get value() { return at(1); } } } };
}

const head = base => `
#ifdef USE_MORPHTARGETS
  uniform float morphTargetInfluences[MORPHTARGETS_COUNT];
  uniform highp usampler2D morphTable, morphOwn;
  vec3 morphMove = vec3(0.0), morphTilt = vec3(0.0);
  uvec4 morphTexel(highp usampler2D table, int i) { return texelFetch(table, ivec2(i % ${WIDTH}, i / ${WIDTH}), 0); }
  vec3 morphThree(uvec2 v) { return vec3(ivec3(v.x << 11, (v.x >> 21 | v.y << 11) << 11, v.y << 1) >> 11) * ${STEP.toFixed(24)}; }
  void morphBy(uvec4 entry, float share) {
    morphMove += share * morphThree(entry.xy);
    morphTilt += share * morphThree(entry.zw);
  }
  void morph(int vertex) {
    uvec4 place = morphTexel(morphTable, vertex);
    int at = int(place.x);
    uint moves = place.y;
    for (int i = 0; i < ${base}; i++, moves >>= 1) {
      if (i == 32) moves = place.z;
      if ((moves & 1u) == 0u) continue;
      if (morphTargetInfluences[i] != 0.0) morphBy(morphTexel(morphTable, at), morphTargetInfluences[i]);
      at++;
    }
    #if MORPHTARGETS_COUNT > ${base}
      const int own = MORPHTARGETS_COUNT - ${base};
      for (int i = 0; i < own; i++) {
        float share = morphTargetInfluences[${base} + i];
        if (share != 0.0) morphBy(morphTexel(morphOwn, vertex * own + i), share);
      }
    #endif
  }
#endif
`;
const parts = {
  'void main() {': 'void main() {\n#ifdef USE_MORPHTARGETS\n  morph(gl_VertexID);\n#endif\n',
  '#include <morphnormal_vertex>': '#ifdef USE_MORPHNORMALS\n  objectNormal += morphTilt;\n#endif\n',
  '#include <morphtarget_vertex>': '#ifdef USE_MORPHTARGETS\n  transformed += morphMove;\n#endif\n',
};

const swapped = (shader, base) => '' + Object.entries({ '#include <morphtarget_pars_vertex>': head(base), ...parts })
  .reduce((made, [chunk, text]) => made.replace(chunk, () => text), edit('the shapes of a body', shader));

const readers = new WeakMap();
// The mesh a material belongs to, or null if several have it. Its values are sent
// once for all of them, so those leave the targets to three.js.
const owners = new WeakMap();
function claim(material, mesh) {
  if (!owners.has(material)) owners.set(material, mesh);
  else if (owners.get(material) && owners.get(material) !== mesh) {
    owners.set(material, null);
    material.needsUpdate = true;
  }
  return owners.get(material) === mesh;
}

/** Let a material draw the targets of `mesh` from the tables, if that mesh has any. */
export function readMorphs(material, mesh) {
  const from = readers.get(mesh), known = owners.has(material);
  if (!from || !claim(material, mesh) || known) return material;
  reshade(material, () => owners.get(material) ? ':morphs' + from.base : '', shader => {
    if (!owners.get(material)) return;
    try {
      const text = swapped(shader.vertexShader, from.base);
      Object.assign(shader.uniforms, from.uniforms);
      shader.vertexShader = text;
    } catch ({ message }) {
      // Three.js draws the shapes itself then, from a table ten times the size.
      if (!material.isShaderMaterial) console.warn(message);
    }
  });
  return material;
}

// Three.js makes a texture of all targets at the first draw of a geometry, whether
// or not the shader reads it, and keeps it for as long as their number is the same.
// So let it make one of a single vertex, in a draw that ends before the first
// triangle. Anybody else who draws the geometry, with a material of their own or as
// a second mesh, needs the real one. They can be told by looking at the targets
// while none of ours is drawing: then the small one goes, and three.js makes its own.
// Whatever a later version changes here costs memory again, never the picture.
const watched = new WeakMap(), nothing = new BufferAttribute(new Float32Array(0), 3);
function watch(geometry) {
  // By renderer, what frees the small texture. After a lost context it has new properties.
  const small = new Map(), forget = () => small.clear();
  let targets = geometry.morphAttributes;
  Object.defineProperty(geometry, 'morphAttributes', {
    configurable: true, enumerable: true,
    get() {
      if (small.size && drawn !== geometry) {
        for (const free of small.values()) free();
        forget();
      }
      return targets;
    },
    set(value) { targets = value; },
  });
  geometry.addEventListener('dispose', forget);
  watched.set(geometry, small);
  return small;
}

function spare(renderer, scene, camera, geometry, material, object, group) {
  drawn = null;
  if (!drawsFigures(renderer) || !owners.has(material) || !claim(material, object)) return;
  const small = watched.get(geometry) ?? watch(geometry), { properties } = renderer, compiled = () => properties.get(material).uniforms;
  // Whether a material reads the tables shows only once it is compiled.
  if (!small.has(properties) || !compiled()) {
    // Its values are sent now, so they have to be current.
    if (scene) material.onBeforeRender(renderer, scene, camera, geometry, object, group);
    drawn = geometry;
    const { attributes, morphAttributes, drawRange } = geometry;
    let free = small.get(properties) ?? (() => {});
    hidden = morphAttributes;
    geometry.attributes = { ...attributes, position: { count: 1 } };
    geometry.morphAttributes = Object.fromEntries(Object.entries(morphAttributes).map(([name, list]) => [name, list.map(() => nothing)]));
    geometry.drawRange = { start: 0, count: -1 };
    geometry.addEventListener = (type, listener) => {
      free = listener;
      BufferGeometry.prototype.addEventListener.call(geometry, type, listener);
    };
    try { renderer.renderBufferDirect(camera, scene, geometry, material, object, group); } finally {
      Object.assign(geometry, { attributes, morphAttributes, drawRange });
      delete geometry.addEventListener;
      drawn = hidden = null;
    }
    small.set(properties, free);
  }
  if (compiled()?.morphTable) drawn = geometry;
}

// How many targets of a mesh go into the table that figures share, or 0 if it can't have one.
function tabled(mesh) {
  const { morphAttributes: { position, normal }, morphTargetsRelative } = mesh.geometry, base = baseTargets(mesh);
  return base <= 64 && morphTargetsRelative && [position, normal ?? []].flat().every(plain) ? base : 0;
}

/** Let a stand-in for a material of `mesh` ask for the shader that the material has once `shareMorphs` has run. */
export function likeShared(stand, mesh) {
  const base = readers.has(mesh) ? 0 : tabled(mesh);
  if (base) reshade(stand, ':morphs' + base, shader => { shader.vertexShader = swapped(shader.vertexShader, base); });
  return stand;
}

/**
 * Draw the targets of a body from tables that figures share. Call it when nothing
 * else changes the material any more. `own` takes the function that frees what
 * belongs to this figure.
 */
export function shareMorphs(mesh, own) {
  const base = tabled(mesh);
  if (!base) return;
  const from = reader(mesh, base), shades = { customDepthMaterial: new MeshDepthMaterial(), customDistanceMaterial: new MeshDistanceMaterial() };
  readers.set(mesh, from);
  for (const material of [mesh.material, ...Object.values(shades)]) readMorphs(material, mesh);
  Object.assign(mesh, shades);
  mesh.onBeforeRender = (renderer, scene, camera, geometry, material, group) => spare(renderer, scene, camera, geometry, material, mesh, group);
  mesh.onBeforeShadow = (renderer, object, camera, shadowCamera, geometry, material, group) => spare(renderer, null, shadowCamera, geometry, material, mesh, group);
  mesh.onAfterRender = mesh.onAfterShadow = () => { drawn = null; };
  own(() => {
    from.drop();
    for (const material of Object.values(shades)) material.dispose();
  });
}
