import { contract } from '../contract.mjs';
import { pullSmile, readAsymmetry } from '../asymmetry.mjs';
import { roundLobes } from '../face-lobes.mjs';
import { FACE, applyFace } from '../face-shape.mjs';
import { defineFeature } from '../plugins.mjs';

/** A face of one's own, with two sides that differ and a smile that pulls to one of them. */
export const face = defineFeature({
  id: 'face', fields: ['face', 'asymmetry.face', 'asymmetry.smile'], applies: () => true,
  read: ({ asymmetry }) => ({ uneven: asymmetry ? readAsymmetry(asymmetry) : null }),
  * shape(parts, { meta, identity, recipe, own }, { uneven }) {
    if (parts.form.lobesRound) for (const mesh of parts.meshes) if (mesh.material.name === contract.asset.materials.skin) roundLobes(mesh, meta, own);
    const next = yield* applyFace(parts, meta, identity, recipe.face, uneven, own);
    return next && [FACE, next];
  },
  expression: (frame, { uneven }) => pullSmile(frame, uneven?.smile ?? 0),
});
