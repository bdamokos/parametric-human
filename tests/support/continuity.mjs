// One check for everything that is a function of time: the same second gives
// the same answer in any order, nothing jumps, and nothing moves faster than a
// body can.
//
//   smooth('walking', t => ({ hand: at(bones.hand_l) }), { to: plan.duration, fastest: 5 });
//
// `read` returns numbers, arrays or vectors by name. Frames alone cannot tell a
// jump from a quick movement, so each frame is halved for as long as one half
// keeps more than its share of the change. A quick movement evens out after a
// few halvings, a jump is still there after a ten millionth of a second.
import assert from 'node:assert/strict';

const flat = value => typeof value === 'number' ? [value] : Array.isArray(value) ? value : value.toArray();
const apart = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));

// `fastest` is in units a second, for every name or by name. `jump` is the
// largest step that may remain.
export function smooth(label, read, { from = 0, to = 10, step = 1 / 60, fastest = Infinity, jump = 1e-4 } = {}) {
  const at = t => Object.fromEntries(Object.entries(read(t)).map(([name, value]) => [name, flat(value)]));
  const count = Math.ceil((to - from) / step), time = i => from + (to - from) * i / count;
  const frames = Array.from({ length: count + 1 }, (_, i) => at(time(i))), names = Object.keys(frames[0]);
  const say = (name, t, text) => [label + ':', name, text, 'at', t.toFixed(4), 's'].join(' ');
  // Any order: stride through the frames with a step that shares no factor with their number.
  let stride = Math.floor(count * .382) + 1;
  while (gcd(stride, count + 1) > 1) stride++;
  for (let i = 0, k = 0; i <= count; i++, k = (k + stride) % (count + 1)) {
    const again = at(time(k));
    for (const name of names) {
      assert.ok(again[name].every(Number.isFinite), say(name, time(k), 'is not a number'));
      assert.ok(apart(again[name], frames[k][name]) < 1e-7, say(name, time(k), 'depends on what was shown before'));
    }
  }
  for (let i = 0; i < count; i++) {
    let [a, b, start, end] = [frames[i], frames[i + 1], time(i), time(i + 1)];
    for (const name of names) {
      const speed = apart(a[name], b[name]) / (end - start), most = fastest[name] ?? (typeof fastest === 'number' ? fastest : Infinity);
      assert.ok(speed <= most, say(name, start, 'moves at ' + speed.toPrecision(3) + ' a second, more than ' + most));
    }
    while (true) {
      const middle = (start + end) / 2, m = at(middle);
      const halves = names.map(name => [apart(a[name], m[name]), apart(m[name], b[name]), apart(a[name], b[name]), name]);
      const [first, second, , name] = halves.reduce((p, q) => excess(q) > excess(p) ? q : p);
      if (excess([first, second, apart(a[name], b[name])]) < jump / 2) break;
      if (end - start < 1e-7) assert.fail(say(name, middle, 'jumps by ' + Math.max(first, second).toPrecision(3)));
      if (first > second) [b, end] = [m, middle]; else [a, start] = [m, middle];
    }
  }
}

// How much more than half of the change falls into one half of the time.
const excess = ([first, second, whole]) => Math.max(first, second) - whole / 2;
const gcd = (a, b) => b ? gcd(b, a % b) : a;
