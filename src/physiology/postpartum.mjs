// One shape on both levels of the fitted body. Abdominal fullness falls most
// quickly in the first few weeks. The soft tissue and chest change more slowly.
// The sizes and curves are visual controls, not clinical measurements.
import { Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { ownPoints, turnedNormals } from '../geometry.mjs';
import { finite } from '../math.mjs';
import { expectOptions } from '../shared/options.mjs';
import { smooth } from '../skin/chart.mjs';

const { abs, exp, hypot } = Math;

export function readPostpartum(value, meta, age = 25) {
  if (meta.kind !== 'body' || meta.stage !== 'adult' || [age, meta.age].some(years => years !== undefined && (!Number.isFinite(years) || years < 18))) {
    throw new RangeError('Postpartum recovery is for adults aged 18 or older');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected postpartum as an object');
  expectOptions(value, ['weeks', 'striae'], 'postpartum trait');
  const { weeks, striae = .8 } = value;
  if (finite(weeks, 'postpartum.weeks') < 0 || weeks > 52) throw new RangeError('Expected postpartum.weeks from 0 to 52');
  if (finite(striae, 'postpartum.striae') < 0 || striae > 1) throw new RangeError('Expected postpartum.striae from 0 to 1');
  const tail = smooth(52, 24, weeks);
  return {
    weeks,
    abdomen: (.6 * exp(-weeks / 2.8) + .4 * exp(-weeks / 17)) * tail,
    chest: exp(-weeks / 23) * tail,
    striae: striae * (1 - .34 * smooth(20, 42, age)),
    mature: smooth(0, 46, weeks),
  };
}

// A rounded projection below the navel with a softer flank, and two much
// shallower lobes on the ribs. Displacements are relative to the person's own
// build and chest. They precede proportions and garment fitting.
export function* applyPostpartum({ root, bones, meshes }, meta, identity, recovery, volume, own) {
  root.updateMatrixWorld(true);
  const at = name => {
    const p = bones[name].getWorldPosition(new Vector3());
    for (const [target, w] of Object.entries(identity)) {
      const by = meta.jointOffsets[target]?.[name];
      if (by && w) p.addScaledVector(new Vector3().fromArray(by), w);
    }
    return p;
  };
  const hip = at('pelvis'), ribs = at('spine_03'), neck = at('neck_01');
  const scale = (neck.y - hip.y) / .57, middle = hip.y + .43 * (ribs.y - hip.y);
  const bust = ribs.y + (meta.family === 'male' ? .43 : .38) * (neck.y - ribs.y);
  const width = at('upperarm_l').x;
  const across = .54 * width, height = .118 * scale, depth = .019 * scale * recovery.chest;
  for (const mesh of meshes) {
    if (mesh.material.name !== contract.asset.materials.skin) continue;
    const weights = (mesh.morphTargetInfluences ?? []).map(() => 0);
    for (const [name, k] of Object.entries(mesh.morphTargetDictionary ?? {})) weights[k] = identity[name] ?? 0;
    const points = fittedPositions({ geometry: mesh.geometry, morphTargetInfluences: weights });
    const moved = new Float32Array(points.length);
    for (let k = 0; k < points.length; k += 3) {
      if (k % 12288 === 0) yield;
      const x = points[k], y = points[k + 1], z = points[k + 2];
      if (abs(x) > 1.15 * width || y < hip.y - .04 * scale || y > neck.y) continue;
      const front = smooth(.012, .115, (z - ribs.z) / scale);
      if (!front) continue;
      const u = x / width, v = (y - middle) / scale;
      const belly = recovery.abdomen * smooth(1, 0, hypot(u / 1.12, v / (v < 0 ? .145 : .193)));
      const fullness = smooth(1, 0, hypot((abs(x) - .56 * width) / across, (y - bust) / height));
      const chest = recovery.chest * fullness;
      moved[k] = scale * front * (.028 * u * belly + .007 * u * chest);
      moved[k + 1] = scale * front * (-.008 * belly + .002 * chest);
      moved[k + 2] = front * (.072 * scale * belly + depth * fullness);
    }
    // This is a fixed shape for the life of the figure. Bake the offsets into
    // its own bind points, so even a body with no private morph table keeps
    // the same sampler count. Existing relative targets keep their weights.
    const [turned] = turnedNormals(mesh, points, [moved], identity);
    ownPoints(mesh, own);
    const { position, normal } = mesh.geometry.attributes;
    for (const [attribute, offset] of [[position, moved], [normal, turned]]) {
      for (let i = 0; i < attribute.count; i++) {
        const k = 3 * i;
        if (offset[k] || offset[k + 1] || offset[k + 2]) {
          attribute.setXYZ(i, attribute.getX(i) + offset[k], attribute.getY(i) + offset[k + 1], attribute.getZ(i) + offset[k + 2]);
        }
      }
    }
    yield;
  }
  // A shaped chest already has a volume estimate. Keep that baseline as
  // fullness tends to zero. A radial cubic smoothstep averages .3 over a disk.
  const extra = .3 * Math.PI * across * height * depth;
  return volume && { l: volume.l + extra, r: volume.r + extra };
}
