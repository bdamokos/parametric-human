// Write a posed figure as one frame for style-render.py: its surfaces, their
// textures by content, and the strands of its hair.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { Color, Vector3 } from 'three';
import { eachSurface, splitMetal } from './surfaces.mjs';

const stored = new WeakMap();
function save(out, texture) {
  if (!texture) return;
  if (stored.has(texture)) return stored.get(texture);
  const { data, width, height } = texture.image;
  const id = createHash('sha256').update(data).digest('hex') + '.png';
  const path = join(out, 'maps', id);
  mkdirSync(join(out, 'maps'), { recursive: true });
  if (!existsSync(path)) writeFileSync(path, PNG.sync.write({ width, height, data: Buffer.from(data) }));
  stored.set(texture, id);
  return id;
}

// The strands of a groom as one file: float32 xyz per point, radius per point
// and RGB per strand, or per point where hair is dyed, then uint32 points per strand.
export function saveStrands(folder, name, { points, radius, color, colors = color, counts, roughness }) {
  mkdirSync(join(folder, 'strands'), { recursive: true });
  const file = join('strands', name + '.bin');
  writeFileSync(join(folder, file), Buffer.concat([points, radius, colors, counts].map(a => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
  return { file, points: radius.length, strands: counts.length, colours: colors.length / 3, roughness };
}

// `camera` holds the centre, azimuth, elevation, height and size of the shot.
export function freeze(out, name, h, camera) {
  const meshes = [];
  eachSurface(h, mesh => {
    const { geometry: g, material: m } = mesh;
    const v = new Vector3(), positions = [], colors = [], color = new Color();
    for (let i = 0; i < g.attributes.position.count; i++) {
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
      positions.push(v.x, -v.z, v.y);
      if (m.vertexColors && g.attributes.color) {
        color.fromBufferAttribute(g.attributes.color, i).multiply(m.color);
        colors.push(color.r, color.g, color.b, m.transparent && g.attributes.color.itemSize > 3 ? g.attributes.color.getW(i) : 1);
      }
    }
    const indices = g.index ? Array.from(g.index.array) : Array.from({ length: positions.length / 3 }, (_, i) => i);
    const surface = { positions, indices, colors, material: m.name, rgb: m.color.toArray(), rough: m.roughness, metal: m.metalness,
      finish: m.userData.finish, opacity: m.transparent ? m.opacity : 1 };
    // The scalp cards have no motion guides. Under a hat their fitted
    // fibres still need to reach Cycles, just like the skinned lengths.
    const strands = (mesh.userData.hair || mesh.userData.groom?.cover) && mesh.userData.film?.strands?.(h);
    if (strands) surface.strands = saveStrands(out, name + '-' + meshes.length, strands);
    if (m.map) {
      surface.maps = { color: save(out, m.map), normal: save(out, m.normalMap), rough: save(out, m.roughnessMap),
        srgb: m.map.colorSpace === 'srgb', alpha: m.transparent && !m.userData.finish, opacity: m.transparent ? m.opacity : 1, cutoff: m.alphaTest, bump: m.bumpScale,
        fabric: m.map.name === 'Cotton' || ['knit', 'felt', 'fabric', 'leather'].includes(m.userData.finish), uv: [...g.attributes.uv.array] };
    }
    meshes.push(...splitMetal(surface, mesh));
  });
  writeFileSync(join(out, name + '.json'), JSON.stringify({ meshes, level: h.level.name, ...camera }));
  console.log(name);
}
