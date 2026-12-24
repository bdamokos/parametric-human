import { Color } from 'three';

// The surfaces that an offline renderer draws. A part can bring its own film
// meshes, such as the layers of the eye, in place of its WebGL mesh.
export function eachSurface(human, visit) {
  human.root.updateMatrixWorld(true);
  human.root.traverseVisible(mesh => {
    if (!mesh.isMesh) return;
    const { film } = mesh.userData;
    for (const part of film?.meshes?.(human) ?? []) visit(part);
    if (!film?.hidden) visit(mesh);
  });
}

// What a mesh looks like to an offline renderer: its `material` and the `film`
// values that refine it. The shader of the screen adds marks and blush to the
// skin, and a renderer without that shader needs the picture that holds them.
export function drawnMaterial({ material, userData }) {
  const { base_color: picture, ...film } = userData.film?.surface ?? {};
  if (picture) material = Object.create(material, { map: { value: picture.map }, color: { value: new Color(...picture.value) } });
  return { material, film };
}

// Cloth and its buttons share a mesh, and a vertex attribute tells them apart.
// The renderer takes one amount of metal for each surface, so this splits a
// `surface` frozen from `mesh`. Returns one or two surfaces.
export function splitMetal(surface, { geometry, material }) {
  const { metalness } = geometry.attributes, metal = [], cloth = [];
  if (!material.metalnessMap || !metalness) return [surface];
  for (let i = 0; i < surface.indices.length; i += 3) {
    const face = surface.indices.slice(i, i + 3);
    (face.some(k => metalness.getX(k) > .4) ? metal : cloth).push(...face);
  }
  const parts = [{ ...surface, indices: cloth, metal: 0 }];
  if (metal.length) {
    const ids = [...new Set(metal)], place = new Map(ids.map((id, i) => [id, i])), pick = (array, n) => ids.flatMap(i => array.slice(n * i, n * i + n));
    parts.push({ ...surface, positions: pick(surface.positions, 3), colors: pick(surface.colors, 4), indices: metal.map(i => place.get(i)), metal: .8,
      ...surface.maps && { maps: { ...surface.maps, uv: pick(surface.maps.uv, 2) } } });
  }
  return parts;
}
