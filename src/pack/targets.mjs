// Leaving morph targets out: in every primitive, in the weights, in the names and
// in the metadata at once. What stays keeps its order.
import { metaOf } from './select.mjs';

/** Changes `json`. Targets that the metadata does not list, such as that of clothes on a seat, always stay. */
export function pruneTargets(json, { identity, expression, pose }) {
  const meta = metaOf(json), keep = new Set([...identity, ...expression, ...pose]), gone = new Set([...meta.targets.identity, ...meta.targets.expression, ...meta.targets.pose ?? []].filter(name => !keep.has(name)));
  for (const mesh of json.meshes) {
    const names = mesh.extras?.targetNames;
    if (!names) continue;
    const left = names.flatMap((name, k) => gone.has(name) ? [] : k), pick = list => left.map(k => list[k]);
    for (const primitive of mesh.primitives) {
      if (primitive.targets?.length !== names.length) throw new Error(mesh.name + ' has other targets than it names');
      primitive.targets = pick(primitive.targets);
      if (!left.length) delete primitive.targets;
    }
    if (mesh.weights) mesh.weights = pick(mesh.weights);
    mesh.extras.targetNames = pick(names);
    if (!left.length) {
      delete mesh.weights;
      delete mesh.extras.targetNames;
      if (!Object.keys(mesh.extras).length) delete mesh.extras;
    }
  }
  const cut = table => table && Object.fromEntries(Object.entries(table).filter(([name]) => !gone.has(name)));
  meta.targets = { ...meta.targets, identity, signed: (meta.targets.signed ?? []).filter(name => keep.has(name)), expression, ...meta.targets.pose && { pose } };
  meta.jointOffsets = cut(meta.jointOffsets);
  meta.statureOffsets = cut(meta.statureOffsets);
}
