// Encode 8-bit pixels as PNG with what browsers and Node both have.
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1;
  return n >>> 0;
});

export function crc32(bytes, start = 0) {
  let c = ~start;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 255] ^ c >>> 8;
  return ~c >>> 0;
}

export function join(chunks) {
  const out = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

// Rows top to bottom, 1, 3 or 4 channels. Every row takes the filter that
// leaves the smallest numbers.
export async function encodePNG({ width, height, channels, data }) {
  const row = width * channels, out = new Uint8Array((row + 1) * height), line = [0, 1, 2, 4].map(() => new Uint8Array(row));
  const [plain, sub, up, paeth] = line, cost = d => (d < 128 ? d : 256 - d);
  for (let y = 0; y < height; y++) {
    const at = y * row;
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
    for (let x = 0; x < row; x++) {
      const v = data[at + x], left = x >= channels, a = left ? data[at + x - channels] : 0, b = y ? data[at + x - row] : 0, c = left && y ? data[at + x - row - channels] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      s0 += cost(plain[x] = v);
      s1 += cost(sub[x] = v - a);
      s2 += cost(up[x] = v - b);
      s3 += cost(paeth[x] = v - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c));
    }
    const sums = [s0, s1, s2, s3], best = sums.indexOf(Math.min(...sums));
    out[y * (row + 1)] = [0, 1, 2, 4][best];
    out.set(line[best], y * (row + 1) + 1);
  }
  const head = new Uint8Array(13), view = new DataView(head.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  head.set([8, { 1: 0, 3: 2, 4: 6 }[channels]], 8);
  return join([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', head), chunk('IDAT', await deflate(out)), chunk('IEND', new Uint8Array(0))]);
}
