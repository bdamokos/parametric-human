// Several solvers write to one attribute before it is drawn. What one of them
// changed must not get lost because another one asked for less.
import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferAttribute } from 'three';
import { upload } from '../src/shared/upload.mjs';

test('everything written since the last frame reaches the graphics card, whoever wrote it', () => {
  const orders = [[[[0, 6]], [[30, 9]]], [[[3, 9]], [[6, 12]], [[0, 3]]], [null, [[12, 3]]], [[[12, 3]], null], [[[0, 3], [27, 3]], [[3, 24]]]];
  for (const writes of orders) {
    const attribute = new BufferAttribute(new Float32Array(60), 3), card = attribute.array.slice(), { array, updateRanges } = attribute;
    for (let frame = 1; frame < 4; frame++) {
      writes.forEach((ranges, i) => {
        for (const [start, count] of ranges ?? [[0, 60]]) array.fill(10 * frame + i, start, start + count);
        upload(attribute, ranges ?? undefined);
      });
      // As Three.js does it: the listed ranges, or everything if there are none.
      if (!updateRanges.length) card.set(array);
      for (const { start, count } of updateRanges) card.set(array.subarray(start, start + count), start);
      attribute.clearUpdateRanges();
      attribute.onUploadCallback();
      assert.deepEqual([...card], [...array], JSON.stringify(writes) + ' in frame ' + frame);
    }
  }
});
