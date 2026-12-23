import { inflateSync } from 'node:zlib';

// The pixels of an 8-bit PNG, as { width, height, channels, data }, top row first.
export function decodePNG(bytes) {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), width = file.readUInt32BE(16), height = file.readUInt32BE(20), channels = { 0: 1, 2: 3, 6: 4 }[file[25]], body = [];
  for (let at = 8; at < file.length; at += 12 + file.readUInt32BE(at)) if (file.toString('latin1', at + 4, at + 8) === 'IDAT') body.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)));
  const raw = inflateSync(Buffer.concat(body)), row = width * channels, data = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) for (let x = 0, filter = raw[y * (row + 1)]; x < row; x++) {
    const at = y * row + x, a = x < channels ? 0 : data[at - channels], b = y ? data[at - row] : 0, c = x < channels || !y ? 0 : data[at - row - channels];
    const near = [a, b, c].reduce((best, v) => (Math.abs(a + b - c - v) < Math.abs(a + b - c - best) ? v : best));
    data[at] = raw[y * (row + 1) + 1 + x] + [0, a, b, a + b >> 1, near][filter];
  }
  return { width, height, channels, data };
}
