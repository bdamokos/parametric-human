// Bind-space positions with the fixed identity weights applied.
export function fitted(mesh, names) {
  const { position } = mesh.geometry.attributes, out = Float64Array.from(position.array);
  for (const name of names) {
    const index = mesh.morphTargetDictionary?.[name], w = mesh.morphTargetInfluences?.[index];
    if (!w) continue;
    const delta = mesh.geometry.morphAttributes.position[index].array;
    for (let i = 0; i < out.length; i++) out[i] += w * delta[i];
  }
  return out;
}

// Where the teeth and gums of a figure would stand in an even row, by mesh, for
// those that were moved. The soft tongue keeps the form it has there: it is too
// coarse to follow a single tooth, and sinks a little into one that leans in.
export const evenRow = new WeakMap();
