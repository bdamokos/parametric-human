// What a path tracer adds to the wet surfaces of the mouth, as OpenPBR
// parameters in `mesh.userData.film`. Lengths are in metres. Enamel lets light
// travel a millimetre or two, so a crown glows at its edges and its neighbours
// tint it. Mucosa scatters red light furthest.
const saliva = { coat_weight: 1, coat_ior: 1.336, coat_roughness: .05 };
const mucosa = { ...saliva, specular_ior: 1.4, subsurface_radius_scale: [1, .32, .2] };

const surfaces = {
  Human_teeth: { ...saliva, coat_roughness: .035, specular_ior: 1.62, specular_roughness: .22,
    subsurface_weight: .55, subsurface_radius: .0011, subsurface_radius_scale: [1, .82, .62] },
  Human_gums: { ...mucosa, specular_roughness: .38, subsurface_weight: .5, subsurface_radius: .0022 },
  Human_tongue: { ...mucosa, coat_weight: .8, coat_roughness: .16, specular_roughness: .5, subsurface_weight: .5, subsurface_radius: .0026 },
  Human_throat: { ...mucosa, coat_roughness: .1, specular_roughness: .45, subsurface_weight: .45, subsurface_radius: .0026 },
};

export function filmMouth(meshes) {
  for (const mesh of meshes) {
    const surface = surfaces[mesh.material.name];
    if (surface) mesh.userData.film = { ...mesh.userData.film, surface: { ...surface } };
  }
}
