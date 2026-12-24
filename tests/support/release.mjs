import { afterEach } from 'node:test';

// Node keeps every test, with all its hooks close over, until the file ends.
// A figure handed over here goes with the test that dressed it, so a file can
// dress dozens without holding them all in memory.
const held = new Set();
afterEach(() => {
  for (const thing of held) thing.dispose();
  held.clear();
});
export const release = thing => held.add(thing);
