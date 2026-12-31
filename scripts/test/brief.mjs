// A failed assertion prints what it compared, every field as deep as it goes, and sends
// it to the test runner. With a mesh or a whole figure among it that takes all memory, and
// the file ends without naming what failed. Loaded before a test file (--import), this names
// large things instead of printing them.
import assert, { AssertionError } from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';

const MOST = 2000;    // fields and numbers that still print in full

function large(value) {
  const seen = new Set(), left = [value];
  let count = 0;
  while (left.length) {
    const next = left.pop();
    if (next === null || typeof next !== 'object' || seen.has(next)) continue;
    seen.add(next);
    const size = ArrayBuffer.isView(next) ? next.length ?? next.byteLength : next.size ?? 0;
    if ((count += Number(size) || 0) > MOST) return true;
    if (ArrayBuffer.isView(next)) continue;
    for (const inner of next instanceof Map ? [...next.keys(), ...next.values()] : next instanceof Set ? next : []) left.push(inner);
    for (const key of Object.keys(next)) {
      if (++count > MOST) return true;
      left.push(next[key]);
    }
  }
  return false;
}

function brief(value) {
  if (value === null || typeof value !== 'object') return typeof value === 'function' ? 'function ' + value.name : String(value);
  const name = value.name || value.material?.name;
  return (value.constructor?.name ?? 'Object') + (name ? ` "${name}"` : '') + (value.length >= 0 ? ` of ${value.length}` : '');
}

function difference(a, b) {
  if (!(a?.length >= 0 && b?.length >= 0) || a.length !== b.length) return '';
  let first = -1, count = 0;
  for (let i = 0; i < a.length; i++) if (!isDeepStrictEqual(a[i], b[i])) { if (first < 0) first = i; count++; }
  return first < 0 ? '' : `: ${count} differ, the first at ${first}, ${brief(a[first])} and ${brief(b[first])}`;
}

for (const [names, same, says] of [
  [['equal', 'strictEqual'], Object.is, 'is not the same as'],
  [['deepEqual', 'deepStrictEqual'], isDeepStrictEqual, 'does not equal'],
]) for (const name of names) {
  const own = assert[name];
  assert[name] = function (...args) {
    const [actual, expected, message] = args;
    if (args.length < 2 || same(actual, expected) || message instanceof Error || !large(actual) && !large(expected)) return own(...args);
    const what = `${brief(actual)} ${says} ${brief(expected)}${same === Object.is ? '' : difference(actual, expected)}`;
    throw new AssertionError({ message: message === undefined ? what : `${message} (${what})`, actual: brief(actual), expected: brief(expected), operator: name, stackStartFn: assert[name] });
  };
}
