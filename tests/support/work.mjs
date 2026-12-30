// How much geometry a call works through: the vector and triangle operations
// it makes. The same on every machine and however busy it is, so it can have a
// limit where seconds can't.
import { Triangle, Vector3 } from 'three';

export function workOf(action) {
  let count = 0;
  const own = [Vector3.prototype, Triangle.prototype].flatMap(type => Object.entries(Object.getOwnPropertyDescriptors(type))
    .filter(([name, { value }]) => name !== 'constructor' && typeof value === 'function').map(([name, { value }]) => [type, name, value]));
  for (const [type, name, value] of own) type[name] = function (...args) { count++; return value.apply(this, args); };
  try { return { result: action(), work: count }; } finally {
    for (const [type, name, value] of own) type[name] = value;
  }
}

// How often a call uses the named functions of an object. A search that takes
// `Math.max` once for every cell it visits shows how many it went through.
export function callsOf(owner, names, action) {
  const own = names.map(name => owner[name]);
  let count = 0;
  names.forEach((name, k) => { owner[name] = function (...args) { count++; return own[k].apply(this, args); }; });
  try { action(); } finally { names.forEach((name, k) => { owner[name] = own[k]; }); }
  return count;
}

// Milliseconds of processor time this thread has used. Other programs on a busy
// machine hardly change it, so a budget of milliseconds belongs on it and not
// on the clock.
export const spent = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};

// How much slower than a quiet desktop core the present one is, at least 1. A
// laptop has cores of several speeds, and which one a test gets is chance.
// Divide a time by it, measured right after.
const numbers = Float64Array.from({ length: 4096 }, (_, i) => i + 1);
export function slowness() {
  const start = spent();
  let sum = 0;
  for (let round = 0; round < 2000; round++) for (let i = 1; i < numbers.length; i++) sum += Math.sqrt(numbers[i] * numbers[i - 1] + round);
  return sum && Math.max(1, (spent() - start) / 17.5);
}
