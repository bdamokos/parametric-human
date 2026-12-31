// The hair as a camera far away sees it, for tests of what shows.
import { MathUtils, Vector3 } from 'three';
import { backingDepth } from '../../src/shared/hair-motion.mjs';

// The strands and the backing on the detailed level, seen from the direction
// `turn` round the figure in radians, two millimetres to a pixel. `depth` tells
// how much deeper than it lies the backing is drawn. Returns a map of pixels
// { x, y, z, tone, backing } in metres. `shade(mesh)` returns a function that
// gives the tone of a vertex, in place of its colour and the texture.
export function hairView(human, turn, { pixel = .002, depth = backingDepth, shade } = {}) {
  const seen = new Map(), p = new Vector3(), up = new Vector3(0, 1, 0);
  human.root.updateMatrixWorld(true);
  for (const mesh of human.lod[0].filter(mesh => mesh.userData.groom)) {
    const { position, color, uv, hairMove } = mesh.geometry.attributes, { map, userData: { hair } } = mesh.material, index = mesh.geometry.index.array, own = shade?.(mesh);
    const at = new Float32Array(3 * position.count);
    for (let i = 0; i < position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyAxisAngle(up, -turn);
      if (hair.under && mesh.isSkinnedMesh && hairMove) p.z -= depth(hairMove.getX(i));
      p.toArray(at, 3 * i);
    }
    for (let k = 0; k < index.length; k += 3) {
      const [a, b, c] = [index[k], index[k + 1], index[k + 2]], [ax, ay, bx, by, cx, cy] = [a, b, c].flatMap(i => [at[3 * i] / pixel, at[3 * i + 1] / pixel]);
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-6) continue;
      for (let x = Math.ceil(Math.min(ax, bx, cx)); x <= Math.max(ax, bx, cx); x++) for (let y = Math.ceil(Math.min(ay, by, cy)); y <= Math.max(ay, by, cy); y++) {
        const v = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area, w = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area, u = 1 - v - w;
        if (u < 0 || v < 0 || w < 0) continue;
        const mix = get => u * get(a) + v * get(b) + w * get(c), z = mix(i => at[3 * i + 2]), id = x * 4096 + y, last = seen.get(id);
        if (last && last.z > z) continue;
        let tone = mix(own ?? (i => color.getY(i)));
        if (map) {
          const { data, width, height } = map.image, [s, t] = [mix(i => uv.getX(i)) * width, mix(i => uv.getY(i)) * height].map((x, k) => MathUtils.clamp(Math.floor(x), 0, (k ? height : width) - 1));
          if (data[4 * (t * width + s) + 3] < 128) continue;
          if (!own) tone *= (data[4 * (t * width + s) + 1] / 255) ** 2.2;
          // Strands lie in the shade at their roots.
          if (!own) tone *= .3 + .7 * MathUtils.smoothstep(t / height, 0, .14);
        }
        seen.set(id, { x: x * pixel, y: y * pixel, z, tone, backing: !uv });
      }
    }
  }
  return seen;
}

// The share of the hair where the backing shows, and where it is much darker
// than the strands.
export function backingShown(human, turn, options) {
  const all = [...hairView(human, turn, options).values()], strands = all.filter(x => !x.backing).map(x => x.tone).sort((a, b) => a - b), usual = strands[strands.length >> 1];
  const backing = all.filter(x => x.backing);
  return { shown: backing.length / all.length, dark: backing.filter(x => x.tone < .5 * usual).length / all.length };
}
