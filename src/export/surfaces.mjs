// From the OpenPBR materials of a description to what exchange formats share:
// base colour with opacity, metalness and roughness in one image, a tangent
// normal map, and plain numbers for the rest.

const curve = Uint8Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return Math.round(255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055));
});
const toLinear = v => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
const toDisplay = v => (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055);
const place = { r: 0, g: 1, b: 2, a: 3 };
const size = texture => texture.channels.length;
const byte = v => Math.max(0, Math.min(255, Math.round(v)));

// One channel of a texel, in 0 to 1 and without its display curve.
function texel(texture, u, v, channel) {
  const wrap = (x, n, mode) => { x = Math.floor(x * n); return mode === 'clamp' ? Math.max(0, Math.min(n - 1, x)) : (x % n + n) % n; };
  const { width, height, data, wrap: [s, t], color_space } = texture;
  const raw = data[(wrap(v, height, t) * width + wrap(u, width, s)) * size(texture) + place[channel]], value = data instanceof Float32Array ? raw : raw / 255;
  return color_space === 'srgb' && channel !== 'a' ? toLinear(value) : value;
}

// Renderers blend neighbouring pixels before they look at the opacity, so give
// clear pixels the colour of the nearest ones that show. Works in place on
// RGBA, over ever coarser copies of the image.
export function fillClear(data, width, height) {
  const levels = [{ width, height, sum: new Float32Array(4 * width * height) }], { sum } = levels[0];
  let clear = false;
  for (let i = 0; i < sum.length; i += 4) {
    const a = data[i + 3] / 255;
    clear ||= a < .5;
    for (let c = 0; c < 3; c++) sum[i + c] = a * data[i + c];
    sum[i + 3] = a;
  }
  if (!clear) return data;
  while (levels.at(-1).width > 1 || levels.at(-1).height > 1) {
    const { width: w, height: h, sum: fine } = levels.at(-1), W = Math.ceil(w / 2), H = Math.ceil(h / 2), coarse = new Float32Array(4 * W * H);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) coarse[4 * ((y >> 1) * W + (x >> 1)) + c] += fine[4 * (y * w + x) + c];
    levels.push({ width: W, height: H, sum: coarse });
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = 4 * (y * width + x);
    if (data[at + 3] >= 128) continue;
    // The first level with a good share of visible pixels.
    let k = 0, from = at;
    while (k < levels.length - 1 && levels[k].sum[from + 3] < .5) from = 4 * ((y >> ++k) * levels[k].width + (x >> k));
    const { sum: s } = levels[k];
    if (s[from + 3] > 0) for (let c = 0; c < 3; c++) data[at + c] = Math.round(s[from + c] / s[from + 3]);
  }
  return data;
}

const textured = input => input !== null && typeof input === 'object' && !Array.isArray(input);
const factorOf = input => (textured(input) ? input.value : input);

// Tiny lookup textures say which triangles are metal or lacquer. Exchange
// formats can't mix those with a tiled map, so give such triangles a material
// of their own, with the looked-up numbers.
function resolveLookups(part, material, textures) {
  const { surface } = material, looked = Object.entries(surface).filter(([, input]) => textured(input) && textures[input.texture].width * textures[input.texture].height <= 16);
  if (!looked.length) return [[part.index, material]];
  const groups = new Map(), { index, uv } = part;
  for (let k = 0; k < index.length; k += 3) {
    const values = looked.map(([, { value, texture, uv: set, channels }]) => {
      const at = uv[set], [u, v] = [0, 1].map(c => (at[2 * index[k] + c] + at[2 * index[k + 1] + c] + at[2 * index[k + 2] + c]) / 3);
      const found = [...channels].map((channel, c) => (Array.isArray(value) ? value[c] ?? 1 : value) * texel(textures[texture], u, v, channel));
      return found.length > 1 ? found : found[0];
    }), key = JSON.stringify(values);
    if (!groups.has(key)) groups.set(key, { values, index: [] });
    groups.get(key).index.push(index[k], index[k + 1], index[k + 2]);
  }
  return [...groups.values()].map(({ values, index: own }) => [Uint32Array.from(own), { ...material, surface: { ...surface, ...Object.fromEntries(looked.map(([name], i) => [name, values[i]])) } }]);
}

// Metres of surface per unit of texture, for relief given as a height.
function spread({ index, position, uv }, set) {
  const at = uv[set];
  let area = 0, flat = 0;
  for (let k = 0; k < index.length; k += 3) {
    const [a, b, c] = [index[k], index[k + 1], index[k + 2]], e = [0, 1, 2].map(i => position[3 * b + i] - position[3 * a + i]), f = [0, 1, 2].map(i => position[3 * c + i] - position[3 * a + i]);
    area += Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]);
    flat += Math.abs((at[2 * b] - at[2 * a]) * (at[2 * c + 1] - at[2 * a + 1]) - (at[2 * c] - at[2 * a]) * (at[2 * b + 1] - at[2 * a + 1]));
  }
  return Math.sqrt(area / (flat || 1)) || 1;
}

// Skin under clothes is left out of the triangles. Leave out its vertices too.
// Triangles that use a corner twice go as well.
export function trimPart(source) {
  const flat = [];
  for (let k = 0; k < source.index.length; k += 3) {
    const [a, b, c] = source.index.subarray(k, k + 3);
    if (a === b || b === c || c === a) flat.push(k);
  }
  const drop = new Set(flat), part = flat.length ? { ...source, index: source.index.filter((_, k) => !drop.has(k - k % 3)) } : source;
  const count = part.position.length / 3, seen = new Uint8Array(count);
  for (const i of part.index) seen[i] = 1;
  const kept = [], at = new Uint32Array(count);
  for (let i = 0; i < count; i++) if (seen[i]) at[i] = kept.push(i) - 1;
  if (kept.length === count) return part;
  const pick = (values, size) => {
    const out = new values.constructor(kept.length * size);
    kept.forEach((i, to) => { for (let k = 0; k < size; k++) out[to * size + k] = values[i * size + k]; });
    return out;
  };
  return { ...part, index: part.index.map(i => at[i]), position: pick(part.position, 3), normal: pick(part.normal, 3),
    uv: Object.fromEntries(Object.entries(part.uv).map(([set, values]) => [set, pick(values, 2)])),
    ...(part.color && { color: { ...part.color, data: pick(part.color.data, part.color.size) } }),
    ...(part.skin && { skin: { ...part.skin, joints: pick(part.skin.joints, part.skin.size), weights: pick(part.skin.weights, part.skin.size) } }),
    morphs: part.morphs.map(m => ({ ...m, position: pick(m.position, 3), normal: m.normal && pick(m.normal, 3) })) };
}

/**
 * Split the parts of a rig by the materials other programs can show, and turn
 * those into factors and images. An image is { name, width, height, channels,
 * data, use }, top row at v = 0, `use` 'color' (sRGB), 'data' or 'normal'.
 */
export function standardSurfaces({ parts, materials, textures }) {
  const images = [], cache = new Map(), known = new Map(), out = [], pieces = [];
  function image(key, build) {
    if (!cache.has(key)) {
      cache.set(key, images.length);
      images.push(build());
    }
    return cache.get(key);
  }
  const reference = (input, id) => ({ image: id, uv: input.uv, wrap: textures[input.texture].wrap, ...(input.transform && { transform: input.transform }) });

  function convert(material, scale) {
    const { surface: s, alpha } = material, result = { name: material.name, double_sided: material.double_sided, alpha: { ...alpha }, vertex_color: material.vertex_color };
    // Colour and opacity.
    const color = s.base_color, cover = s.geometry_opacity, over = Math.max(1, ...factorOf(color)), shown = alpha.mode !== 'opaque';
    result.color = factorOf(color).map(v => v / over);
    result.opacity = factorOf(cover);
    const map = textured(color) ? color : textured(cover) ? cover : null;
    if (map) {
      const source = textures[map.texture], other = textured(color) && textured(cover) && cover.texture !== color.texture ? textures[cover.texture] : null;
      const same = other && (other.width !== source.width || other.height !== source.height);
      if (same) throw new RangeError('Colour and opacity of ' + material.name + ' need images of one size');
      const see = shown && textured(cover) && size(source) !== 3, n = size(source);
      result.colorImage = reference(map, image(['color', map.texture, other ? cover.texture : '', cover?.channels, see, over, textured(color)].join(), () => {
        const { width, height, data, color_space } = source, channels = see ? 4 : 3, pixels = new Uint8Array(width * height * channels), whole = data instanceof Float32Array;
        const lift = Uint8Array.from({ length: 256 }, (_, i) => color_space === 'srgb' ? over > 1 ? byte(255 * toDisplay(Math.min(1, over * toLinear(i / 255)))) : i : over > 1 ? byte(255 * toDisplay(Math.min(1, over * i / 255))) : curve[i]);
        for (let i = 0; i < width * height; i++) {
          for (let c = 0; c < 3; c++) {
            const v = data[i * n + (n < 3 ? 0 : c)];
            pixels[i * channels + c] = !textured(color) ? 255 : whole ? byte(255 * toDisplay(Math.min(1, over * v))) : lift[v];
          }
          if (see) {
            const from = other ?? source, v = from.data[i * size(from) + place[cover.channels]];
            pixels[i * channels + 3] = from.data instanceof Float32Array ? byte(255 * v) : v;
          }
        }
        return { name: source.name || material.name, width, height, channels, data: see ? fillClear(pixels, width, height) : pixels, use: 'color' };
      }));
    }
    // Roughness in green, metalness in blue, and in red a coat drawn with them.
    const rough = s.specular_roughness, metal = s.base_metalness, coat = s.coat_weight;
    result.metalness = factorOf(metal);
    result.roughness = factorOf(rough);
    if (textured(rough) || textured(metal)) {
      const main = textured(rough) ? rough : metal, source = textures[main.texture], n = size(source), whole = source.data instanceof Float32Array;
      const both = textured(rough) && textured(metal) && metal.texture === rough.texture;
      if (textured(rough) && textured(metal) && !both) throw new RangeError('Metalness and roughness of ' + material.name + ' need one texture');
      const coated = textured(coat) && coat.texture === main.texture;
      result.surfaceImage = reference(main, image(['surface', main.texture, both, coated, textured(rough) ? rough.channels : '', textured(metal) ? metal.channels : ''].join(), () => {
        const { width, height, data } = source, pixels = new Uint8Array(3 * width * height), read = (i, channel) => (whole ? byte(255 * data[i * n + place[channel]]) : data[i * n + place[channel]]);
        for (let i = 0; i < width * height; i++) {
          pixels[3 * i] = coated ? read(i, coat.channels) : 255;
          pixels[3 * i + 1] = textured(rough) ? read(i, rough.channels) : 255;
          pixels[3 * i + 2] = textured(metal) ? read(i, metal.channels) : 255;
        }
        return { name: source.name || material.name + ' roughness', width, height, channels: 3, data: pixels, use: 'data' };
      }));
      if (coated) result.coatImage = result.surfaceImage;
    }
    // Relief. In three.js a map drawn for v downwards has a negative y scale.
    if (s.geometry_normal) {
      const { value: [x, y], texture } = s.geometry_normal, source = textures[texture], n = size(source), turned = y > 0;
      result.normalScale = Math.abs(x);
      result.normalImage = reference(s.geometry_normal, image(['normal', texture, turned].join(), () => {
        const { width, height, data } = source, pixels = new Uint8Array(3 * width * height), whole = data instanceof Float32Array;
        for (let i = 0; i < width * height; i++) for (let c = 0; c < 3; c++) {
          const v = whole ? byte(255 * data[i * n + c]) : data[i * n + c];
          pixels[3 * i + c] = turned && c === 1 ? 255 - v : v;
        }
        return { name: source.name || material.name + ' normal', width, height, channels: 3, data: pixels, use: 'normal' };
      }));
    } else if (material.bump && scale) {
      const { value, texture, channels } = material.bump, source = textures[texture], n = size(source), k = place[channels];
      const step = value / scale(material.bump.uv);
      result.normalScale = 1;
      result.normalImage = reference(material.bump, image(['relief', texture, channels, step.toPrecision(3)].join(), () => {
        const { width: w, height: h, data } = source, unit = data instanceof Float32Array ? 1 : 1 / 255, pixels = new Uint8Array(3 * w * h);
        const at = (x, y) => data[((y + h) % h * w + (x + w) % w) * n + k] * unit;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const dx = -step * (at(x + 1, y) - at(x - 1, y)) * w / 2, dy = step * (at(x, y + 1) - at(x, y - 1)) * h / 2, size = Math.hypot(dx, dy, 1);
          pixels.set([byte(127.5 + 127.5 * dx / size), byte(127.5 + 127.5 * dy / size), byte(127.5 + 127.5 / size)], 3 * (y * w + x));
        }
        return { name: (source.name || material.name) + ' relief', width: w, height: h, channels: 3, data: pixels, use: 'normal' };
      }));
    }
    // Light it gives off.
    const glow = s.emission_luminance ?? 0, light = factorOf(s.emission_color) ?? [0, 0, 0];
    result.emission = glow ? light : [0, 0, 0];
    result.emissionStrength = glow || 1;
    if (textured(s.emission_color) && Math.max(...result.emission)) {
      const { texture } = s.emission_color, source = textures[texture];
      result.emissionImage = reference(s.emission_color, image(['color', texture, '', undefined, false, 1, true].join(), () => {
        const { width, height, data, color_space } = source, n = size(source), pixels = new Uint8Array(3 * width * height);
        for (let i = 0; i < width * height; i++) for (let c = 0; c < 3; c++) {
          const v = data[i * n + (n < 3 ? 0 : c)];
          pixels[3 * i + c] = data instanceof Float32Array ? byte(255 * toDisplay(v)) : color_space === 'srgb' ? v : curve[v];
        }
        return { name: source.name || material.name + ' light', width, height, channels: 3, data: pixels, use: 'color' };
      }));
    }
    // Numbers only. A texture on one of these keeps its factor.
    for (const [name, key, neutral] of [['ior', 'specular_ior', 1.5], ['specular', 'specular_weight', 1], ['specularColor', 'specular_color'], ['transmission', 'transmission_weight', 0],
      ['clearcoat', 'coat_weight', 0], ['clearcoatRoughness', 'coat_roughness', 0], ['sheen', 'fuzz_weight', 0], ['sheenColor', 'fuzz_color'], ['sheenRoughness', 'fuzz_roughness', 1],
      ['anisotropy', 'specular_roughness_anisotropy', 0], ['iridescence', 'thin_film_weight', 0]]) result[name] = factorOf(s[key]) ?? neutral;
    if (result.iridescence) Object.assign(result, { iridescenceIor: s.thin_film_ior, iridescenceThickness: 1000 * s.thin_film_thickness });
    if (s.transmission_depth && !s.geometry_thin_walled) Object.assign(result, { attenuationColor: factorOf(s.transmission_color), attenuationDistance: s.transmission_depth });
    return result;
  }

  for (const part of parts.map(part => ({ ...trimPart(part) }))) {
    let source = materials[part.material];
    // Vertex colours above one, as on bright strands, move into the factor.
    const { color: vertex } = part, bright = [1, 1, 1];
    if (vertex) for (let i = 0; i < vertex.data.length; i++) if (i % vertex.size < 3) bright[i % vertex.size] = Math.max(bright[i % vertex.size], vertex.data[i]);
    const lifted = bright.some(v => v > 1), tint = lifted ? bright.map((v, i) => v * (part.tint?.[i] ?? 1)) : part.tint;
    if (lifted) part.color = { ...vertex, data: vertex.data.map((v, i) => (i % vertex.size < 3 ? v / bright[i % vertex.size] : v)) };
    if (tint) {
      const color = source.surface.base_color, own = factorOf(color).map((v, i) => v * tint[i]);
      source = { ...source, surface: { ...source.surface, base_color: textured(color) ? { ...color, value: own } : own } };
    }
    const primitives = resolveLookups(part, source, textures).map(([index, material]) => {
      const relief = !material.surface.geometry_normal && material.bump && part.uv[material.bump.uv], key = JSON.stringify([material, relief ? spread(part, material.bump.uv).toPrecision(2) : 0]);
      if (!known.has(key)) {
        known.set(key, out.length);
        out.push(convert(material, relief ? set => Number(spread(part, set).toPrecision(2)) : null));
      }
      return { index, material: known.get(key) };
    });
    pieces.push({ part, primitives });
  }
  return { pieces, materials: out, images };
}
