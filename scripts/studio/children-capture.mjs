// Freeze scenes with children and adults for children-render.py, like capture.mjs.
// The hair of everybody goes along as single strands.
// node scripts/studio/children-capture.mjs <out> [pattern]
// HUMAN_BASES is the folder of all bases.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { Color, Vector3 } from 'three';
import { assembleHuman, hairStrands } from '../../src/index.mjs';
import { assembleChild } from '../../src/children/index.mjs';
import { loadChild, loadHuman } from '../../src/node/index.mjs';
import { saveStrands } from './freeze.mjs';
import { drawnMaterial, eachSurface, splitMetal } from './surfaces.mjs';
import { scenes } from './children-scenes.mjs';

const [, , out, pattern = '.'] = process.argv;
const select = new RegExp(pattern), level = process.env.LEVEL ?? 'live';
mkdirSync(join(out, 'maps'), { recursive: true });

const bases = {};
async function base(name) {
  const child = /^\d+$/.test(name);
  const path = child ? join(process.env.HUMAN_BASES ?? 'build', 'child_' + name.padStart(2, '0') + '.glb')
    : join(process.env.HUMAN_BASES ?? 'build', name + '_base.glb');
  return bases[name] ??= child ? await loadChild(path) : await loadHuman(path);
}

const stored = new WeakMap();
function save(texture) {
  if (!texture) return;
  if (stored.has(texture)) return stored.get(texture);
  const { data, width, height } = texture.image;
  const id = createHash('sha256').update(data).digest('hex') + '.png', path = join(out, 'maps', id);
  if (!existsSync(path)) writeFileSync(path, PNG.sync.write({ width, height, data: Buffer.from(data) }));
  stored.set(texture, id);
  return id;
}

function snapshot(figure) {
  const meshes = [];
  eachSurface(figure, mesh => {
    // Cards and follicles, see `hair` of the frame. The skin has strands too, its down.
    if (mesh.userData.film?.strands && mesh.material.name !== 'Human_skin') return;
    const { geometry: g } = mesh, { material: m, film } = drawnMaterial(mesh), v = new Vector3(), positions = [], colors = [], color = new Color();
    for (let i = 0; i < g.attributes.position.count; i++) {
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
      positions.push(v.x, -v.z, v.y);
      if (m.vertexColors && g.attributes.color) {
        color.fromBufferAttribute(g.attributes.color, i).multiply(m.color);
        colors.push(color.r, color.g, color.b, m.transparent && g.attributes.color.itemSize > 3 ? g.attributes.color.getW(i) : 1);
      }
    }
    const indices = g.index ? Array.from(g.index.array) : Array.from({ length: positions.length / 3 }, (_, i) => i);
    const surface = { positions, indices, colors, material: m.name, rgb: m.color.toArray(), rough: m.roughness, metal: m.metalness, film };
    if (m.map) surface.maps = { color: save(m.map), normal: save(m.normalMap), rough: save(m.roughnessMap), srgb: m.map.colorSpace === 'srgb',
      alpha: m.transparent, opacity: m.transparent ? m.opacity : 1, cutoff: m.alphaTest, bump: m.bumpScale, fabric: m.map.name === 'Cotton', uv: [...g.attributes.uv.array] };
    meshes.push(...splitMetal(surface, mesh));
  });
  return meshes;
}

// A plain mesh of the set, such as a wall or a bench.
function frozen(mesh) {
  mesh.updateMatrixWorld(true);
  const g = mesh.geometry, v = new Vector3(), positions = [];
  for (let i = 0; i < g.attributes.position.count; i++) {
    mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
    positions.push(v.x, -v.z, v.y);
  }
  const { name, color, roughness, metalness } = mesh.material;
  return { positions, indices: g.index ? Array.from(g.index.array) : Array.from({ length: positions.length / 3 }, (_, i) => i), colors: [], material: name || 'Prop', rgb: color.toArray(), rough: roughness, metal: metalness };
}

for (const [name, { people, prepare, ...camera }] of Object.entries(scenes)) {
  if (!select.test(name)) continue;
  const figures = [];
  for (const { base: id, options, ...recipe } of people) {
    const make = /^\d+$/.test(id) ? assembleChild : assembleHuman;
    figures.push(make(await base(id), { level, ...recipe }, options));
  }
  const props = [];
  prepare?.(figures, props);
  for (const figure of figures) figure.refinePaused();
  const { centre, ...view } = camera;
  const at = typeof centre === 'function' ? centre(figures) : centre ?? [0, .89, 0];
  // Close up every hair counts, in a street a share of thicker ones will do.
  const limit = view.height < .75 ? 140000 : figures.length < 5 ? 45000 : 24000;
  const hair = figures.map((figure, i) => saveStrands(out, name + '-' + i, hairStrands(figure, { limit, spacing: .005 })));
  const frame = { hair, centre: at.toArray?.() ?? at, meshes: [...figures.flatMap(snapshot), ...props.map(frozen)], level, az: 0, el: 3, height: 2, width: 1200, pixels: 1200, ...view };
  writeFileSync(join(out, name + '.json'), JSON.stringify(frame));
  console.log(name, figures.map(f => f.age ?? 'adult').join(' '), 'saved');
  for (const figure of figures) figure.dispose();
}
