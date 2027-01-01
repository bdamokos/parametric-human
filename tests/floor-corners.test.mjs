// Cloth over the edges of a seat: what its faces show between their corners.
import assert from 'node:assert/strict';
import test from 'node:test';
import { seatBox } from '../src/shared/cloth-net.mjs';
import { cornersOf } from '../src/solvers/floor-corners.mjs';

const box = seatBox({ x: 0, z: 0, wide: .46, deep: .44, top: .45, thick: .06 }), ROOM = .0015;
// Faces with all their corners on a net. The last corner of the second one is the first one's again, as at a seam.
function facesOf(places) {
  const full = Float32Array.from(places.flat()), count = places.length, index = { array: Uint16Array.from({ length: count }, (_, n) => n) };
  return { full, clear: cornersOf({ mesh: { geometry: { index } }, ids: Uint32Array.from({ length: count }, (_, n) => n), own: new Float32Array(count).fill(1), full }) };
}
function moved(places) {
  const { full, clear } = facesOf(places), now = Float64Array.from(full), by = new Map();
  clear(now.slice(), box, ROOM, (n, x, y, z) => { by.set(n, Math.hypot(x, y, z)); now[3 * n] += x; now[3 * n + 1] += y; now[3 * n + 2] += z; });
  return { now, by };
}
// How deep the seat comes through a face.
function deepest(now, face) {
  let most = 0;
  for (let i = 0; i <= 20; i++) for (let j = 0; i + j <= 20; j++) {
    const at = [0, 1, 2].map(e => (now[9 * face + e] * (20 - i - j) + now[9 * face + 3 + e] * i + now[9 * face + 6 + e] * j) / 20);
    most = Math.max(most, box.against(...at, 0, true)?.depth ?? 0);
  }
  return most;
}
// A face 5 cm long across the front corner of the seat, each of its corners some millimetres off it.
const over = [[.209, .40, .229], [.239, .40, .203], [.239, .44, .203]];

// The corner of a seat showed as a slit in a skirt, between corners that were all clear of it.
test('a face over the corner of a seat comes clear of it, and a seam stays closed', () => {
  const beside = [over[0], over[2], [.209, .44, .229]], places = [...over, ...beside], before = Float64Array.from(places.flat());
  for (const at of places) assert.equal(box.against(...at, .001), null, 'its corners are clear');
  assert.ok(deepest(before, 0) > .004 && deepest(before, 1) > .004);
  const { now, by } = moved(places);
  assert.ok(deepest(now, 0) < .001 && deepest(now, 1) < .001, `${deepest(now, 0)}, ${deepest(now, 1)}`);
  for (const [a, b] of [[0, 3], [2, 4]]) for (let e = 0; e < 3; e++) assert.equal(now[3 * a + e], now[3 * b + e]);
  for (const far of by.values()) assert.ok(far <= .012 + 1e-9);
});

// Cloth that is clear was moved as well, or went up through the seat with what hangs below it.
test('cloth that is clear of the seat or goes right through it stays where it is', () => {
  const up = (by, out = 0) => over.map(([x, y, z]) => [x + out, y + by, z + out]);
  assert.equal(moved(up(0, .03)).by.size, 0, 'beside it');
  assert.equal(moved(up(.3)).by.size, 0, 'above it');
  assert.equal(moved([[.1, .47, .1], [.13, .37, .1], [.1, .37, .13]]).by.size, 0, 'through the middle of it');
});
