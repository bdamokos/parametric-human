// Ray-cast what the full figure shows onto the light mesh, texel by texel,
// and compress it into the block formats that desktop GPUs read directly.
import { onLayer } from './shell.mjs';
import { sample } from './soup.mjs';

const jitter = Array.from({ length: 16 }, (_, i) => (i ? [(i * .7548776662 + .5) % 1, (i * .5698402910 + .5) % 1] : [.5, .5]));

// Can a ray stop here? Cut-outs let it through where they are clear. Soft
// edges such as brows, and clear frames, let it through as often as they show
// what lies behind. A page blends them in display values, where dark ones cover
// more than light ones. `met` tells that a ray came past one of them. With a
// `layer` it passes everything else.
export function stopper(soup) {
  const rgba = [0, 0, 0, 0];
  let seed = 1;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  function stop(t, u, v) {
    const look = soup.parts[soup.part[t]];
    if (stop.layer !== null && !onLayer(soup.layer[t], stop.layer)) return false;
    if (!look.cutoff && !look.soft) return true;
    stop.met = true;
    rgba.fill(1);
    const a = soup.index[3 * t], b = soup.index[3 * t + 1], c = soup.index[3 * t + 2], w = 1 - u - v, { uv, alpha } = soup;
    if (look.map) {
      sample(look.map, w * uv[2 * a] + u * uv[2 * b] + v * uv[2 * c], w * uv[2 * a + 1] + u * uv[2 * b + 1] + v * uv[2 * c + 1], 0, rgba);
    }
    if (!look.soft) return rgba[3] >= look.cutoff;
    const light = Math.max(...look.color.map((v, k) => v * rgba[k])) ** (1 / 2.2);
    return 1 - (1 - rgba[3] * look.opacity * (w * alpha[a] + u * alpha[b] + v * alpha[c])) ** (2.2 - 1.2 * Math.min(1, light)) > random();
  }
  stop.layer = null;
  return stop;
}

// Colour, tangent-space normal and coverage for each texel, from `samples`
// pairs of rays, or `fine` where strands make neighbours differ. `layerOf` tells
// which layer the corners of a triangle show, or null for all of them.
export function bakeAtlas(mesh, normals, soup, rays, accept, texels, { reach = .03, samples = 1, fine = 16, layerOf = () => null } = {}) {
  const { position, uv, index } = mesh, count = texels * texels;
  const color = new Float32Array(3 * count), bump = new Float32Array(2 * count), hit = new Uint8Array(count);
  // Roughness, metalness, shine and weight around each vertex: of metal, and of
  // everything else.
  const finish = [0, 1].map(() => new Float32Array(4 * position.length / 3));
  const rgba = [0, 0, 0, 0], tallies = [new Float64Array(4), new Float64Array(4)];
  // The shell closes openings such as a hem with a lid that no surface
  // backs. It shows the nearest cloth around it, dark as an inside is.
  function inside(x, y, z) {
    let best = null;
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, hit = rays.cast(x, y, z, Math.cos(a) * .9, .436, Math.sin(a) * .9, best?.t ?? .4, accept);
      if (hit) best = { ...hit, open: true };
    }
    return best;
  }
  // Does a surface with one side only show it to somebody who looks along `d`?
  const faces = (t, dx, dy, dz) => {
    const n = 3 * soup.index[3 * t], { normal } = soup;
    return !soup.parts[soup.part[t]].double && normal[n] * dx + normal[n + 1] * dy + normal[n + 2] * dz < 0;
  };
  for (let k = 0; k < index.length; k += 3) {
    const [a, b, c] = [index[k], index[k + 1], index[k + 2]];
    accept.layer = layerOf(a, b, c);
    const P = i => [position[3 * i], position[3 * i + 1], position[3 * i + 2]];
    const [pa, pb, pc] = [P(a), P(b), P(c)], ua = uv[2 * a] * texels, va = uv[2 * a + 1] * texels, ub = uv[2 * b] * texels, vb = uv[2 * b + 1] * texels, uc = uv[2 * c] * texels, vc = uv[2 * c + 1] * texels;
    const det = (ub - ua) * (vc - va) - (uc - ua) * (vb - va);
    if (Math.abs(det) < 1e-9) continue;
    // The surface direction in which u and v grow.
    const T = [0, 1, 2].map(i => ((pb[i] - pa[i]) * (vc - va) - (pc[i] - pa[i]) * (vb - va)) / det), B = [0, 1, 2].map(i => ((pc[i] - pa[i]) * (ub - ua) - (pb[i] - pa[i]) * (uc - ua)) / det);
    const x0 = Math.max(0, Math.floor(Math.min(ua, ub, uc) - 1)), x1 = Math.min(texels - 1, Math.ceil(Math.max(ua, ub, uc) + 1)), y0 = Math.max(0, Math.floor(Math.min(va, vb, vc) - 1)), y1 = Math.min(texels - 1, Math.ceil(Math.max(va, vb, vc) + 1));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const at = y * texels + x, bary = (s, t) => { const u = ((s - ua) * (vc - va) - (uc - ua) * (t - va)) / det, v = ((ub - ua) * (t - va) - (s - ua) * (vb - va)) / det; return [1 - u - v, u, v]; };
      const middle = bary(x + .5, y + .5), inner = Math.min(...middle) >= -1e-6;
      if (!inner && (hit[at] || Math.min(...middle) < -.7 / Math.sqrt(Math.abs(det)) - .02)) continue;
      if (inner && hit[at] === 2) continue;
      let r = 0, g = 0, bl = 0, nx = 0, ny = 0, nz = 0, n = 0, wanted = samples;
      for (const tally of tallies) tally.fill(0);
      for (let i = 0; i < wanted; i++) {
        const [w, u, v] = bary(x + jitter[i][0], y + jitter[i][1]), N = [0, 1, 2].map(j => w * normals[3 * a + j] + u * normals[3 * b + j] + v * normals[3 * c + j]), l = Math.hypot(...N) || 1;
        const [dx, dy, dz] = N.map(q => q / l), [ox, oy, oz] = [0, 1, 2].map(j => w * pa[j] + u * pb[j] + v * pc[j]);
        accept.met = false;
        // Look in from a little outside, but not from beyond another surface. One
        // that turns its front this way, as the ear does to the hair before it,
        // is not what lies here, so the look starts short of it.
        const free = rays.cast(ox + .002 * dx, oy + .002 * dy, oz + .002 * dz, dx, dy, dz, reach, accept), out = free ? Math.min(reach, free.t + (faces(free.triangle, dx, dy, dz) ? .0015 : .0025)) : reach;
        const found = rays.cast(ox + out * dx, oy + out * dy, oz + out * dz, -dx, -dy, -dz, out + reach, accept) ?? inside(ox, oy, oz);
        if (accept.met) wanted = Math.max(wanted, fine);
        if (!found) continue;
        const t = found.triangle, A = soup.index[3 * t], C = soup.index[3 * t + 1], D = soup.index[3 * t + 2], look = soup.parts[soup.part[t]], fu = found.u, fv = found.v, fw = 1 - fu - fv;
        let [cr, cg, cb] = look.color;
        cr *= fw * soup.color[3 * A] + fu * soup.color[3 * C] + fv * soup.color[3 * D];
        cg *= fw * soup.color[3 * A + 1] + fu * soup.color[3 * C + 1] + fv * soup.color[3 * D + 1];
        cb *= fw * soup.color[3 * A + 2] + fu * soup.color[3 * C + 2] + fv * soup.color[3 * D + 2];
        if (look.map) {
          // One atlas texel in units of this triangle's own texture. It spans
          // many strands of hair: one of them alone would make it glitter.
          const M = soup.uv, S = soup.position, e = [C, D].map(to => [0, 1, 2].map(j => S[3 * to + j] - S[3 * A + j])), f = [C, D].map(to => [0, 1].map(j => M[2 * to + j] - M[2 * A + j]));
          const area = Math.hypot(e[0][1] * e[1][2] - e[0][2] * e[1][1], e[0][2] * e[1][0] - e[0][0] * e[1][2], e[0][0] * e[1][1] - e[0][1] * e[1][0]), mu = Math.sqrt(Math.abs(f[0][0] * f[1][1] - f[0][1] * f[1][0]) / (area || 1));
          sample(look.map, fw * M[2 * A] + fu * M[2 * C] + fv * M[2 * D], fw * M[2 * A + 1] + fu * M[2 * C + 1] + fv * M[2 * D + 1], mu * mesh.metres, rgba);
          cr *= rgba[0]; cg *= rgba[1]; cb *= rgba[2];
        }
        const lit = found.open ? .25 : 1;
        r += lit * (cr + look.fuzz[0]); g += lit * (cg + look.fuzz[1]); bl += lit * (cb + look.fuzz[2]); n++;
        // Roughness is green and metalness blue, as in the materials.
        const M = soup.uv, place = [fw * M[2 * A] + fu * M[2 * C] + fv * M[2 * D], fw * M[2 * A + 1] + fu * M[2 * C + 1] + fv * M[2 * D + 1]];
        const metal = look.metal * (look.metalMap ? sample(look.metalMap, ...place, .02, rgba)[2] : 1), tally = tallies[+(metal > .5)];
        tally[0] += look.rough * (look.roughMap ? sample(look.roughMap, ...place, .02, rgba)[1] : 1);
        tally[1] += metal;
        tally[2] += look.shine;
        tally[3]++;
        if (look.cards) { nx += dx; ny += dy; nz += dz; } else {
          const sx = fw * soup.normal[3 * A] + fu * soup.normal[3 * C] + fv * soup.normal[3 * D], sy = fw * soup.normal[3 * A + 1] + fu * soup.normal[3 * C + 1] + fv * soup.normal[3 * D + 1], sz = fw * soup.normal[3 * A + 2] + fu * soup.normal[3 * C + 2] + fv * soup.normal[3 * D + 2];
          const side = sx * dx + sy * dy + sz * dz < 0 ? -1 : 1;
          nx += side * sx; ny += side * sy; nz += side * sz;
        }
      }
      if (!n) continue;
      hit[at] = inner ? 2 : 1;
      color[3 * at] = r / n; color[3 * at + 1] = g / n; color[3 * at + 2] = bl / n;
      const N = [0, 1, 2].map(j => middle[0] * normals[3 * a + j] + middle[1] * normals[3 * b + j] + middle[2] * normals[3 * c + j]), l = Math.hypot(...N) || 1, m = Math.hypot(nx, ny, nz) || 1;
      const flat = V => { const d = (V[0] * N[0] + V[1] * N[1] + V[2] * N[2]) / l / l, W = V.map((q, j) => q - d * N[j]), k = Math.hypot(...W) || 1; return W.map(q => q / k); };
      const tx = flat(T), ty = flat(B);
      bump[2 * at] = (nx * tx[0] + ny * tx[1] + nz * tx[2]) / m;
      bump[2 * at + 1] = (nx * ty[0] + ny * ty[1] + nz * ty[2]) / m;
      if (inner) for (const [v, w] of [[a, middle[0]], [b, middle[1]], [c, middle[2]]]) {
        finish.forEach((all, kind) => tallies[kind].forEach((sum, k) => { all[4 * v + k] += w * sum / n; }));
      }
    }
  }
  accept.layer = null;
  // Whatever fills more of the surroundings decides. A thin wire would turn the
  // hair and skin around it into half a mirror. Where it runs along the edges of
  // small triangles it can fill what one vertex sees, but not what its neighbours do.
  const beside = [0, 1].map(() => new Float64Array(position.length / 3));
  for (let k = 0; k < index.length; k += 3) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    if (i !== j) finish.forEach((all, kind) => { beside[kind][index[k + i]] += all[4 * index[k + j] + 3]; });
  }
  const surface = [.8, 0, 1].map((plain, k) => Float32Array.from({ length: position.length / 3 }, (_, v) => {
    const all = finish[+(finish[1][4 * v + 3] > finish[0][4 * v + 3] && 3 * beside[1][v] > beside[0][v])], seen = all[4 * v + 3];
    return seen ? all[4 * v + k] / seen : plain;
  }));
  return { color, bump, hit, surface };
}

// Halve an image while leaving uncovered texels out of the average.
function halve(data, cover, size, channels) {
  const n = size >> 1, out = new Float32Array(channels * n * n), kept = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let sum = 0;
    for (const at of [2 * y * size + 2 * x, 2 * y * size + 2 * x + 1, (2 * y + 1) * size + 2 * x, (2 * y + 1) * size + 2 * x + 1]) {
      if (!cover[at]) continue;
      sum += cover[at];
      for (let k = 0; k < channels; k++) out[channels * (y * n + x) + k] += cover[at] * data[channels * at + k];
    }
    if (sum) for (let k = 0; k < channels; k++) out[channels * (y * n + x) + k] /= sum;
    kept[y * n + x] = sum / 4;
  }
  return [out, kept];
}

// Spread the colours of covered texels over the empty ones around them.
function bleed(data, cover, size, channels) {
  const levels = [[data, cover, size]];
  while (levels.at(-1)[2] > 1) {
    const [d, c, s] = levels.at(-1);
    levels.push([...halve(d, c, s, channels), s >> 1]);
  }
  for (let i = levels.length - 2; i >= 0; i--) {
    const [d, c, s] = levels[i], [coarse, , half] = levels[i + 1];
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      if (c[y * s + x]) continue;
      for (let k = 0; k < channels; k++) d[channels * (y * s + x) + k] = coarse[channels * ((y >> 1) * half + (x >> 1)) + k];
    }
  }
  return data;
}

const encode = v => (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055) * 255;

// BC1: two 5:6:5 colours along the block's main axis and a 2-bit step each.
// The ends then move by single steps to where the blends between them come
// closest, or dark and flat colours would drift by up to 4 of 255.
const depths = [31, 63, 31], blend = [1, 0, 2 / 3, 1 / 3];
function bc1(rgb, size) {
  const n = Math.max(1, size >> 2), out = new Uint8Array(8 * n * n), view = new DataView(out.buffer), px = new Float32Array(48), steps = new Uint8Array(16);
  const snap = c => c.map((v, k) => Math.round(Math.min(255, Math.max(0, v)) / 255 * depths[k])), pack = c => c[0] << 11 | c[1] << 5 | c[2];
  const choose = (p, q) => {
    for (let i = 0; i < 16; i++) {
      let least = Infinity;
      for (let j = 0; j < 4; j++) {
        let e = 0;
        for (let k = 0; k < 3; k++) e += (px[3 * i + k] - (blend[j] * p[k] + (1 - blend[j]) * q[k]) * 255 / depths[k]) ** 2;
        if (e < least) { least = e; steps[i] = j; }
      }
    }
  };
  const tune = (p, q) => {
    for (let k = 0; k < 3; k++) {
      let least = Infinity, ends = null;
      for (let a = Math.max(0, p[k] - 1); a <= Math.min(depths[k], p[k] + 1); a++) for (let b = Math.max(0, q[k] - 1); b <= Math.min(depths[k], q[k] + 1); b++) {
        let e = 0;
        for (let i = 0; i < 16; i++) e += (px[3 * i + k] - (blend[steps[i]] * a + (1 - blend[steps[i]]) * b) * 255 / depths[k]) ** 2;
        if (e < least) [least, ends] = [e, [a, b]];
      }
      [p[k], q[k]] = ends;
    }
  };
  for (let by = 0; by < n; by++) for (let bx = 0; bx < n; bx++) {
    const mean = [0, 0, 0];
    for (let i = 0; i < 16; i++) {
      const at = 3 * (Math.min(size - 1, 4 * by + (i >> 2)) * size + Math.min(size - 1, 4 * bx + (i & 3)));
      for (let k = 0; k < 3; k++) mean[k] += (px[3 * i + k] = rgb[at + k]) / 16;
    }
    const m = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 16; i++) {
      const r = px[3 * i] - mean[0], g = px[3 * i + 1] - mean[1], b = px[3 * i + 2] - mean[2];
      m[0] += r * r; m[1] += r * g; m[2] += r * b; m[3] += g * g; m[4] += g * b; m[5] += b * b;
    }
    let axis = [.3, .59, .11];
    for (let i = 0; i < 4; i++) {
      const [r, g, b] = axis, v = [m[0] * r + m[1] * g + m[2] * b, m[1] * r + m[3] * g + m[4] * b, m[2] * r + m[4] * g + m[5] * b], l = Math.hypot(...v);
      if (l < 1e-6) break;
      axis = v.map(q => q / l);
    }
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < 16; i++) {
      const d = (px[3 * i] - mean[0]) * axis[0] + (px[3 * i + 1] - mean[1]) * axis[1] + (px[3 * i + 2] - mean[2]) * axis[2];
      low = Math.min(low, d); high = Math.max(high, d);
    }
    const inset = (high - low) / 16;
    let p = snap(mean.map((v, k) => v + (high - inset) * axis[k])), q = snap(mean.map((v, k) => v + (low + inset) * axis[k]));
    if (pack(p) === pack(q)) steps.fill(2);
    else choose(p, q);
    tune(p, q);
    // Blends need the larger number first.
    if (pack(p) < pack(q)) [p, q] = [q, p];
    const at = 8 * (by * n + bx);
    view.setUint16(at, pack(p), true);
    view.setUint16(at + 2, pack(q), true);
    if (pack(p) === pack(q)) continue;
    choose(p, q);
    let bits = 0;
    for (let i = 15; i >= 0; i--) bits = bits << 2 | steps[i];
    view.setUint32(at + 4, bits >>> 0, true);
  }
  return out;
}

// BC5: two independent 8-bit channels, each with 3-bit steps.
function bc5(rg, size) {
  const n = Math.max(1, size >> 2), out = new Uint8Array(16 * n * n), px = new Uint8Array(16);
  for (let by = 0; by < n; by++) for (let bx = 0; bx < n; bx++) for (let k = 0; k < 2; k++) {
    let high = 0, low = 255;
    for (let i = 0; i < 16; i++) {
      const at = 2 * (Math.min(size - 1, 4 * by + (i >> 2)) * size + Math.min(size - 1, 4 * bx + (i & 3)));
      px[i] = Math.round(Math.min(255, Math.max(0, 127.5 + 127.5 * rg[at + k])));
      high = Math.max(high, px[i]); low = Math.min(low, px[i]);
    }
    const at = 16 * (by * n + bx) + 8 * k;
    out[at] = high;
    out[at + 1] = low;
    if (high === low) continue;
    let bits = 0n;
    for (let i = 15; i >= 0; i--) {
      const step = Math.round(7 * (high - px[i]) / (high - low));
      bits = bits << 3n | BigInt(step === 0 ? 0 : step === 7 ? 1 : step + 1);
    }
    for (let i = 0; i < 6; i++) out[at + 2 + i] = Number(bits >> BigInt(8 * i) & 255n);
  }
  return out;
}

export function decodeBlocks(data, size, channels) {
  const n = Math.max(1, size >> 2), out = new Uint8Array(4 * size * size).fill(255), view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const put = (bx, by, i, k, v) => { const x = 4 * bx + (i & 3), y = 4 * by + (i >> 2); if (x < size && y < size) out[4 * (y * size + x) + k] = v; };
  for (let by = 0; by < n; by++) for (let bx = 0; bx < n; bx++) {
    if (channels === 3) {
      const at = 8 * (by * n + bx), c = [view.getUint16(at, true), view.getUint16(at + 2, true)].map(v => [(v >> 11) * 255 / 31, (v >> 5 & 63) * 255 / 63, (v & 31) * 255 / 31]), bits = view.getUint32(at + 4, true);
      const table = [c[0], c[1], c[0].map((v, k) => (2 * v + c[1][k]) / 3), c[0].map((v, k) => (v + 2 * c[1][k]) / 3)];
      for (let i = 0; i < 16; i++) table[bits >>> 2 * i & 3].forEach((v, k) => put(bx, by, i, k, Math.round(v)));
    } else for (let k = 0; k < 2; k++) {
      const at = 16 * (by * n + bx) + 8 * k, [high, low] = [data[at], data[at + 1]];
      let bits = 0n;
      for (let i = 5; i >= 0; i--) bits = bits << 8n | BigInt(data[at + 2 + i]);
      for (let i = 0; i < 16; i++) {
        const step = Number(bits >> BigInt(3 * i) & 7n);
        put(bx, by, i, k, Math.round(step < 2 ? step ? low : high : ((8 - step) * high + (step - 1) * low) / 7));
      }
    }
  }
  return out;
}

// All mip levels of an atlas in one buffer each: colour, and relief at half
// its resolution.
export function compress({ color, bump, hit }, texels) {
  const cover = Float32Array.from(hit, v => (v ? 1 : 0)), result = { color: [], bump: [] };
  let [c, w, size] = [color, cover, texels];
  for (; size >= 4; size >>= 1) {
    const filled = bleed(c.slice(), w, size, 3);
    result.color.push(bc1(filled.map(encode), size));
    if (size > 4) [c, w] = halve(c, w, size, 3);
  }
  [c, w] = halve(bump, cover, texels, 2);
  for (size = texels >> 1; size >= 4; size >>= 1) {
    result.bump.push(bc5(bleed(c.slice(), w, size, 2), size));
    if (size > 4) [c, w] = halve(c, w, size, 2);
  }
  return result;
}
