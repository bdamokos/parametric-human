import { studioSwatch } from '../../src/wardrobe/materials.mjs';

// Only the still captures have baked positions. Keep the higher sample
// rate out of the Three.js cache and the moving dressed surfaces.
const closeups = new Map();
function detailed(weave, maps, save) {
  if (!closeups.has(weave)) {
    const { size, albedo, normal, surface } = studioSwatch(weave);
    const texture = data => ({ image: { width: size, height: size, data } });
    closeups.set(weave, { color: texture(albedo), normal: texture(normal), rough: texture(surface) });
  }
  for (const [key, texture] of Object.entries(closeups.get(weave))) maps[key] = save(texture);
}

// The full-length capture compacts unused vertices. Keep the extra
// attributes in exactly the same order as the baked positions.
function values(attribute, remap) {
  if (!remap) return [...attribute.array];
  const result = [];
  for (let i = 0; i < remap.length; i++) {
    if (remap[i] < 0) continue;
    for (let j = 0; j < attribute.itemSize; j++) {
      result[attribute.itemSize * remap[i] + j] = attribute.getComponent(i, j);
    }
  }
  return result;
}

export function addTextileMaps(part, mesh, save, remap) {
  const { material: m, geometry: { attributes } } = mesh;
  if (!m.userData.textile) return part;
  const maps = part.maps;
  // Height and roughness share an image. The studio's original fabric
  // switch would instead derive relief from the colour of the print.
  maps.fabric = false;
  maps.bump = m.bumpScale;
  const textile = maps.textile = {
    weave: m.userData.textile, specular: m.specularIntensity, anisotropy: m.anisotropy,
    sheen: m.sheen, tint: m.sheenColor.toArray(), sheenRoughness: m.sheenRoughness,
  };
  if (part.positions && !m.map.channel && ['hopsack', 'oxford', 'crepe', 'cashmere'].includes(textile.weave)) {
    detailed(textile.weave, maps, save);
    textile.yarnAngle = true;
  }
  maps.normal ??= save(m.normalMap);
  maps.rough ??= save(m.roughnessMap);
  if (m.map.channel) textile.uv = values(attributes.uv, remap);
  if (m.metalnessMap && attributes.metalness) {
    // The material's scalar factor is unity for the Three.js lookup strip.
    // In the studio the vertex fraction drives a separate metal BSDF.
    part.metal = 0;
    textile.metalness = values(attributes.metalness, remap);
  }
  return part;
}
