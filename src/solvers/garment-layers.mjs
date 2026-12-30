import { MathUtils, Matrix4, Vector3 } from 'three';
import { motionPanels } from '../shared/cloth.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
const tau = 2 * Math.PI;

// Below the waist all the moving coat stitches are bound to the pelvis.
// Sample the already animated skirt in that frame. Keep the outer ridge
// of each sector, including the folds beneath the lining and turned hem.
export function skirtSupport(figure, coat, { level, belt, length, pelvis, centre }) {
  const panel = motionPanels(figure).find(p => p.kind === 'skirt' && figure.lod[level].includes(p.mesh));
  if (!panel) return;
  const { mesh, data } = panel;
  const { bones, boneInverses } = coat.skeleton;
  const transform = new Matrix4(), point = new Vector3();
  const around = 40, rows = 12, size = length / (rows - 2);
  const surface = new Float32Array(rows * around), smooth = surface.slice();
  // Cloth that slants back over a leg goes further than it falls.
  const samples = data.cloth.filter(v => v.d < 1.7 * length + .1);
  const sector = (x, z) => (Math.atan2(x, z) / tau + 1) * around;
  function sample() {
    transform.multiplyMatrices(bones[pelvis].matrixWorld, boneInverses[pelvis]).invert().multiply(mesh.matrixWorld);
    surface.fill(0);
    for (let i = 0; i < samples.length; i++) {
      mesh.getVertexPosition(samples[i].id, point).applyMatrix4(transform);
      const d = belt - point.y;
      if (d < size || d > length + size) continue;
      const x = point.x, z = point.z - centre;
      const u = sector(x, z), v = d / size, radius = Math.sqrt(x * x + z * z);
      const k = Math.floor(u), j = Math.floor(v);
      // Splat to both bounding rays and rows. Taper distant samples so
      // the support does not jump when a ridge passes a grid line.
      for (let a = k; a <= k + 1; a++) for (let b = j; b <= j + 1 && b < rows; b++) {
        const at = b * around + a % around;
        surface[at] = Math.max(surface[at], radius - .015 * (a - u) ** 2 - .022 * (b - v) ** 2);
      }
    }
    for (let i = 0; i < surface.length; i++) {
      const col = i % around;
      const left = col ? i - 1 : i + around - 1, right = col < around - 1 ? i + 1 : i - around + 1;
      smooth[i] = Math.max(surface[i], .25 * (surface[left] + 2 * surface[i] + surface[right]));
    }
  }
  // Weightless cloth clears the skirt by less and eases onto it. What is sewn on
  // top goes along by its height, and a little more over the coarser cloth
  // beneath, or it would sink into it.
  function lift(p, k, share, weightless, above = 0) {
    const x = p[k], z = p[k + 2] - centre, d = belt - p[k + 1];
    const u = sector(x, z), v = clamp(d / size, 0, rows - 1);
    const i = Math.floor(u), j = Math.min(rows - 2, Math.floor(v));
    const a = j * around + i % around, b = j * around + (i + 1) % around;
    const support = lerp(lerp(smooth[a], smooth[b], u - i),
      lerp(smooth[a + around], smooth[b + around], u - i), v - j);
    const radius = Math.sqrt(x * x + z * z);
    let push = support + (weightless ? .006 + 1.5 * above : .015) - radius;
    if (weightless && Math.abs(push) < .012) push = (push + .012) ** 2 / .048;
    push = share * clamp(push, 0, .24) * (weightless ? smoothstep(d / length, .28, .5) : smoothstep(d / length, .12, .3));
    if (!push || !radius) return;
    p[k] += push * x / radius;
    p[k + 1] += .23 * push;
    p[k + 2] += push * z / radius;
  }
  return { sample, lift };
}
