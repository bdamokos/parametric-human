// A head as a camera sees it that is far away, drawn without light: the full
// figure and its double from the bake, for tests of whether they are alike.
import { BufferAttribute, Vector3 } from 'three';
import { createRays } from '../../src/crowd/rays.mjs';
import { decodeBlocks, stopper } from '../../src/crowd/atlas.mjs';
import { gather, sample } from '../../src/crowd/soup.mjs';
import { openPose } from '../../src/crowd/bake.mjs';

export const sides = { front: 0, left: 90, back: 180, right: 270 };
const spots = [[.25, .25], [.75, .5], [.25, .75], [.75, .95]], light = v => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4), shown = v => 255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055);

// Pictures of `wide` by `tall` pixels round `middle`, one for each side. Every
// pixel has the part that is covered, the part that is hair, and its colour.
function draw({ cast }, accept, lookAt, middle, { pixel, wide, tall }) {
  return Object.fromEntries(Object.entries(sides).map(([side, turn]) => {
    const a = turn * Math.PI / 180, [s, c] = [Math.sin(a), Math.cos(a)], cover = new Float32Array(wide * tall), hair = new Float32Array(wide * tall), color = new Float32Array(3 * wide * tall);
    for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) for (const [dx, dy] of spots) {
      const right = (x + dx - wide / 2) * pixel, up = (tall / 2 - y - dy) * pixel, i = y * wide + x;
      const hit = cast(middle.x + right * c + .5 * s, middle.y + up, middle.z - right * s + .5 * c, -s, 0, -c, 1, accept);
      if (!hit) continue;
      const seen = lookAt(hit);
      cover[i] += 1 / spots.length;
      hair[i] += seen.hair / spots.length;
      for (let k = 0; k < 3; k++) color[3 * i + k] += seen.color[k] / spots.length;
    }
    return [side, { cover, hair, color, wide, tall }];
  }));
}

// The meshes of a figure cut down to its head and what hangs beside it, for a
// bake that takes seconds.
export function headOf(human, reach = .26) {
  human.setPose(openPose);
  human.root.updateMatrixWorld(true);
  const middle = human.bones.head.getWorldPosition(new Vector3()), p = new Vector3();
  return human.lod[0].flatMap(mesh => {
    const { geometry, material } = mesh, { index, attributes: { position } } = geometry, all = (index ?? position).count;
    if (mesh.isInstancedMesh) return [mesh];
    const near = Uint8Array.from({ length: position.count }, (_, v) => +(mesh.getVertexPosition(v, p).applyMatrix4(mesh.matrixWorld).distanceTo(middle) < reach)), list = [], groups = [];
    for (const { start, count, materialIndex } of Array.isArray(material) ? geometry.groups : [{ start: 0, count: all }]) {
      const from = list.length;
      for (let k = start; k < Math.min(all, start + count); k += 3) {
        const corners = [k, k + 1, k + 2].map(i => index?.getX(i) ?? i);
        if (corners.every(v => near[v])) list.push(...corners);
      }
      groups.push({ start: from, count: list.length - from, materialIndex });
    }
    return list.length ? [Object.create(mesh, { geometry: { value: Object.create(geometry, { index: { value: new BufferAttribute(Uint32Array.from(list), 1) }, groups: { value: groups } }) } })] : [];
  });
}

export function figureViews(human, middle, frame, meshes = human.lod[0]) {
  human.setPose(openPose);
  const soup = gather(human, meshes), rgba = [0, 0, 0, 0], { index, uv } = soup;
  return draw(createRays(soup), stopper(soup), ({ triangle: t, u, v }) => {
    const [a, b, c] = [0, 1, 2].map(k => index[3 * t + k]), w = 1 - u - v, mix = (list, size, k) => w * list[size * a + k] + u * list[size * b + k] + v * list[size * c + k], part = soup.parts[soup.part[t]];
    rgba.fill(1);
    if (part.map) sample(part.map, mix(uv, 2, 0), mix(uv, 2, 1), 0, rgba);
    return { hair: +/^Hair_/.test(part.name), color: part.color.map((tone, k) => tone * mix(soup.color, 3, k) * rgba[k] + part.fuzz[k]) };
  }, middle, frame);
}

export function doubleViews({ position, uv, index, texels, color }, middle, frame) {
  const image = decodeBlocks(color[0], texels, 3);
  return draw(createRays({ position, index }), undefined, ({ triangle: t, u, v }) => {
    const [a, b, c] = [0, 1, 2].map(k => index[3 * t + k]), w = 1 - u - v, [x, y] = [0, 1].map(k => Math.min(texels - 1, Math.floor((w * uv[2 * a + k] + u * uv[2 * b + k] + v * uv[2 * c + k]) / 65535 * texels)));
    return { hair: 0, color: [0, 1, 2].map(k => light(image[4 * (y * texels + x) + k] / 255)) };
  }, middle, frame);
}

// How far two pictures of a head are apart. `stray` is the part of the head
// that only one of them covers, farther than `near` pixels from the other.
// `tone` is the difference of the mean colour of the hair and `patch` that of
// the worst of its patches of `block` pixels, of 255.
export function apart(full, double, { near = 3, block = 6 } = {}) {
  const { wide, tall } = full, covered = ({ cover }, x, y) => x >= 0 && y >= 0 && x < wide && y < tall && cover[y * wide + x] > .5;
  const beside = (view, x, y) => { for (let dy = -near; dy <= near; dy++) for (let dx = -near; dx <= near; dx++) if (dx * dx + dy * dy <= near * near && covered(view, x + dx, y + dy)) return true; return false; };
  let stray = 0, area = 0;
  const sums = [0, 1].map(() => [0, 0, 0]), patches = new Map();
  let count = 0;
  for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) {
    const i = y * wide + x, [f, d] = [covered(full, x, y), covered(double, x, y)];
    area += f;
    if (f !== d && !beside(f ? double : full, x, y)) stray++;
    if (full.hair[i] < .9 || double.cover[i] < 1) continue;
    const id = Math.floor(y / block) * wide + Math.floor(x / block), patch = patches.get(id) ?? patches.set(id, { n: 0, sums: [[0, 0, 0], [0, 0, 0]] }).get(id);
    count++;
    patch.n++;
    [full, double].forEach(({ color }, k) => { for (let c = 0; c < 3; c++) { sums[k][c] += color[3 * i + c]; patch.sums[k][c] += color[3 * i + c]; } });
  }
  const off = ([a, b], n) => Math.max(...a.map((v, k) => Math.abs(shown(v / n) - shown(b[k] / n))));
  const worst = [...patches.values()].filter(({ n }) => n > .6 * block * block).map(({ n, sums }) => off(sums, n)).sort((a, b) => a - b);
  return { stray: stray / area, tone: count ? off(sums, count) : 0, patch: worst.length ? worst[Math.floor(.95 * worst.length)] : 0, hair: count };
}
