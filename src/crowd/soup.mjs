// Everything a posed figure shows, as one list of triangles in world space.
// Nothing here knows about garments, hair or plugins: a mesh is its surface,
// its material and the joints that carry it.
import { AdditiveBlending, Color, Matrix3, Matrix4, Vector3 } from 'three';

const images = new WeakMap();

// Linear-light pixels of a texture, with a chain of halved copies so that one
// sample can stand for the area an atlas texel covers.
export function pixels(texture, step = 1) {
  if (!texture?.image) return null;
  const known = images.get(texture) ?? images.set(texture, []).get(texture);
  if (known[step]) return known[step];
  const { image } = texture;
  let { data, width, height } = image;
  if (!data) {
    const canvas = new OffscreenCanvas(width, height), context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    ({ data } = context.getImageData(0, 0, width, height));
  }
  const channels = data.length / (width * height), wide = width, top = data instanceof Float32Array ? 1 : 255;
  const decode = texture.colorSpace === 'srgb'
    ? Float32Array.from({ length: 256 }, (_, v) => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4) : null;
  width = Math.max(1, Math.floor(width / step));
  height = Math.max(1, Math.floor(height / step));
  const first = new Float32Array(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    const from = channels * step * (y * wide + x);
    for (let k = 0; k < 3; k++) {
      const v = data[from + (channels > 2 ? k : 0)];
      first[4 * i + k] = decode ? decode[v] : v / top;
    }
    first[4 * i + 3] = channels === 4 ? data[from + 3] / top : 1;
  }
  const levels = [{ data: first, width, height }];
  while (levels.at(-1).width > 4 && levels.at(-1).height > 4) {
    // Colours count as far as they cover, so what lies between strands or
    // around a print doesn't tint them.
    const { data: from, width: w, height: h } = levels.at(-1), W = w >> 1, H = h >> 1, to = new Float32Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const a = 4 * (2 * y * w + 2 * x), four = [a, a + 4, a + 4 * w, a + 4 * w + 4], out = 4 * (y * W + x), cover = four.reduce((sum, i) => sum + from[i + 3], 0);
      for (const i of four) for (let k = 0; k < 3; k++) to[out + k] += from[i + k] * (cover ? from[i + 3] / cover : .25);
      to[out + 3] = cover / 4;
    }
    levels.push({ data: to, width: W, height: H });
  }
  const { offset, repeat, flipY } = texture;
  const result = { levels, width, height, offset: offset.toArray(), repeat: repeat.toArray(), flipY, wrap: [texture.wrapS, texture.wrapT] };
  return known[step] = result;
}

const clampToEdge = 1001, mirrored = 1002;

function fold(t, wrap) {
  if (wrap === clampToEdge) return Math.min(.999999, Math.max(0, t));
  const f = t - Math.floor(t);
  return wrap === mirrored && Math.floor(t) & 1 ? .999999 - f : f;
}

// RGBA at a uv, taken from the copy whose texels are about `size` uv units.
export function sample(image, u, v, size, out) {
  u = u * image.repeat[0] + image.offset[0];
  v = v * image.repeat[1] + image.offset[1];
  const texels = size * Math.max(image.width * image.repeat[0], image.height * image.repeat[1]);
  const { data, width, height } = image.levels[Math.max(0, Math.min(image.levels.length - 1, Math.round(Math.log2(Math.max(1, texels)))))];
  u = fold(u, image.wrap[0]);
  v = fold(v, image.wrap[1]);
  if (image.flipY) v = 1 - v;
  const at = 4 * (Math.min(height - 1, Math.floor(v * height)) * width + Math.min(width - 1, Math.floor(u * width)));
  out[0] = data[at]; out[1] = data[at + 1]; out[2] = data[at + 2]; out[3] = data[at + 3];
  return out;
}

// The share of light that cloth fuzz returns, averaged over all directions of
// light and view (the sheen lobe of Estevez and Kulla 2017).
const fuzz = new Map();
function sheenAlbedo(rough) {
  if (fuzz.has(rough)) return fuzz.get(rough);
  const power = 1 / Math.max(.0001, rough ** 2) / 2, steps = 12;
  let sum = 0;
  for (let i = 0; i < steps; i++) for (let j = 0; j < steps; j++) for (let k = 0; k < steps; k++) {
    const nl = Math.sqrt((i + .5) / steps), nv = Math.sqrt((j + .5) / steps), a = Math.PI * (k + .5) / steps;
    const lv = nl * nv + Math.sqrt((1 - nl * nl) * (1 - nv * nv)) * Math.cos(a), nh2 = (nl + nv) ** 2 / (2 + 2 * lv);
    sum += (2 + 2 * power) * Math.max(.0078125, 1 - nh2) ** power / 2 * Math.min(1, 1 / (4 * (nl + nv - nl * nv)));
  }
  fuzz.set(rough, sum /= steps ** 3);
  return sum;
}

// What a mesh is drawn as: one piece for each of its materials and copies.
function piecesOf(mesh) {
  const { geometry: { groups, index, attributes, drawRange }, material } = mesh, all = (index ?? attributes.position).count;
  const draws = Array.isArray(material) ? groups.map(({ start, count, materialIndex }) => ({ m: material[materialIndex], from: start, to: Math.min(all, start + count) })) : [{ m: material, from: 0, to: Math.min(all, drawRange.count) }];
  return Array.from({ length: mesh.isInstancedMesh ? mesh.count : 1 }, (_, copy) => draws.map(draw => ({ mesh, copy, ...draw }))).flat()
    // Glass and wet films only add glints.
    .filter(({ m, from, to }) => to > from && attributes.position.count && m?.visible && m.opacity > .2 && !(m.transmission > .5) && m.blending !== AdditiveBlending);
}

const own = new Matrix4(), white = new Color(1, 1, 1);
// Where a copy of a mesh stands.
export function placeOf({ mesh, copy }, to) {
  if (!mesh.isInstancedMesh) return to.copy(mesh.matrixWorld);
  mesh.getMatrixAt(copy, own);
  return to.multiplyMatrices(mesh.matrixWorld, own);
}

// `things` move on their own beside the bones of the figure. What is `loose`
// lies over the rest and swings away from it, so it makes a layer of its own.
export function gather(figure, meshes = figure.lod[0], things = [], loose = () => false) {
  const { skeleton, root } = figure, jointOf = new Map([...skeleton.bones, ...things].map((joint, j) => [joint, j]));
  // The nearest joint above.
  const host = object => {
    while (object && !jointOf.has(object)) object = object.parent;
    return object;
  };
  root.updateMatrixWorld(true);
  const pieces = meshes.flatMap(piecesOf);
  let vertices = 0, corners = 0;
  for (const { mesh, from, to } of pieces) {
    vertices += mesh.geometry.attributes.position.count;
    corners += to - from;
  }
  const soup = {
    position: new Float32Array(3 * vertices), normal: new Float32Array(3 * vertices), uv: new Float32Array(2 * vertices),
    color: new Float32Array(3 * vertices).fill(1), alpha: new Float32Array(vertices).fill(1), joint: new Uint16Array(4 * vertices), weight: new Float32Array(4 * vertices),
    index: new Uint32Array(corners), part: new Uint16Array(corners / 3), layer: new Uint8Array(corners / 3), parts: [],
  };
  const p = new Vector3(), n = new Vector3(), tint = new Color(), normal3 = new Matrix3(), joint = new Matrix4(), place = new Matrix4();
  let v0 = 0, c0 = 0;
  pieces.forEach((piece, id) => {
    // What a shader paints can't be read from the mesh. `colorAt` tells it per
    // vertex, `wholeColour` as a map that also holds every other colour.
    const { mesh, copy, m, from, to } = piece, { geometry, skeleton: rig, userData: { colorAt, wholeColour } } = mesh, { position, normal, color, skinIndex, skinWeight } = geometry.attributes;
    // The set of coordinates that the colours are laid out by.
    const uv = geometry.attributes[m.map?.channel ? 'uv' + m.map.channel : 'uv'];
    const rigid = mesh.isSkinnedMesh ? null : jointOf.get(host(mesh)) ?? 0;
    // A layer that thins out from vertex to vertex says so itself.
    const thins = m.transparent && m.vertexColors && color?.itemSize === 4, painted = !thins && colorAt;
    normal3.getNormalMatrix(placeOf(piece, place));
    // Normals turn with the strongest joint. Blending four matrices per
    // vertex changes nothing an atlas can hold.
    const turns = rig?.bones.map((bone, j) => new Matrix3().setFromMatrix4(joint.multiplyMatrices(bone.matrixWorld, rig.boneInverses[j]).multiply(mesh.bindMatrix)));
    for (let i = 0; i < position.count; i++) {
      const v = v0 + i;
      mesh.getVertexPosition(i, p).applyMatrix4(place).toArray(soup.position, 3 * v);
      if (rigid === null) {
        let lead = 0, most = -1;
        for (let j = 0; j < 4; j++) {
          const w = skinWeight.getComponent(i, j), b = skinIndex.getComponent(i, j);
          soup.weight[4 * v + j] = w;
          soup.joint[4 * v + j] = rig === skeleton ? b : jointOf.get(rig.bones[b]) ?? jointOf.get(host(rig.bones[b].parent)) ?? 0;
          if (w > most) [most, lead] = [w, b];
        }
        if (normal) n.fromBufferAttribute(normal, i).applyMatrix3(turns[lead]);
      } else {
        soup.joint[4 * v] = rigid;
        soup.weight[4 * v] = 1;
        if (normal) n.fromBufferAttribute(normal, i).applyMatrix3(normal3);
      }
      n.normalize().toArray(soup.normal, 3 * v);
      if (uv) {
        soup.uv[2 * v] = uv.getX(i);
        soup.uv[2 * v + 1] = uv.getY(i);
      }
      if (painted) colorAt(i).toArray(soup.color, 3 * v);
      else if (color && m.vertexColors && !wholeColour) tint.fromBufferAttribute(color, i).toArray(soup.color, 3 * v);
      if (thins) soup.alpha[v] = color.getW(i);
    }
    const count = to - from, ids = geometry.index?.array;
    for (let k = 0; k < count; k++) soup.index[c0 + k] = v0 + (ids ? ids[from + k] : from + k);
    soup.part.fill(id, c0 / 3, (c0 + count) / 3);
    soup.layer.fill(+loose(m, mesh), c0 / 3, (c0 + count) / 3);
    if (mesh.instanceColor) mesh.getColorAt(copy, tint);
    else tint.set(1, 1, 1);
    soup.parts.push({
      mesh, copy, start: v0, name: m.name, color: (painted || wholeColour ? tint : tint.multiply(m.color ?? white)).toArray(), map: pixels(wholeColour?.(1024) ?? m.map), rough: m.roughness ?? .8, roughMap: pixels(m.roughnessMap, 4), metal: m.metalness ?? 0, metalMap: pixels(m.metalnessMap, 4), opacity: m.opacity,
      shine: m.userData.shine ?? Math.min(1, (m.specularIntensity ?? 1) + (m.clearcoatMap ? 0 : m.clearcoat ?? 0)), fuzz: m.sheen ? m.sheenColor.toArray().map(v => v * m.sheen * sheenAlbedo(m.sheenRoughness) / 4) : [0, 0, 0],
      cutoff: m.alphaTest, soft: m.transparent, double: m.side === 2, cards: Boolean(m.map && m.alphaTest && !m.transparent && m.side === 2),
    });
    v0 += position.count;
    c0 += count;
  });
  return soup;
}
