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

// Milliseconds of processor time this thread has used. Other programs on a busy
// machine hardly change it, so a budget of milliseconds belongs on it and not
// on the clock.
export const spent = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};
