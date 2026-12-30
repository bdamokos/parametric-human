// Groups of two to eight in four places, with somebody who comes and somebody
// who goes, and what has to hold for each of them at every second.
import { withThings } from '../../src/solvers/outline.mjs';
import { closest, outlineAt, TICK, trackAt } from '../../src/solvers/track.mjs';
import { passersby } from './passersby.mjs';

const { man, woman, chair, pram } = passersby;
export const scaled = (person, k) => ({ ...person, legLength: k * person.legLength, outline: JSON.parse(JSON.stringify(person.outline), (_, v) => typeof v === 'number' ? k * v : v) });
export const wall = (z, from = 4, to = -4) => ({ from: { x: from, z }, to: { x: to, z } });
// Leans on a stick in the right hand.
const stick = { ...woman, speed: .85, support: { hand: 'right' }, outline: withThings(woman.outline, { boxes: [[[-.36, 0, -.3], [-.3, .86, .27]]] }) };
export const everybody = { woman, man, chair, stick, pram, tall: scaled(man, 1.1), short: scaled(woman, .84) };
const crew = ['woman', 'chair', 'man', 'stick', 'short', 'pram', 'tall', 'woman'];

// The way through a door in a wall behind the group, and a table they stand at.
const door = { from: { x: 0, z: -2.6 }, to: { x: 0, z: 2.6 }, wide: .9 };
export const places = {
  open: {},
  wall: { obstacles: [wall(-.75)] },
  table: { obstacles: [{ x: 0, z: 0, radius: .35, table: true }] },
  doorway: { middle: { x: -.9, z: -.4 }, obstacles: [wall(-1.4, -.5), wall(-1.4, 4, .5)], clear: [door] },
};

/** People in a place: the one before last comes after 8 s and the first goes after 24 s. */
export function visit(place, list, { seed = 1, ...more } = {}) {
  const people = list.map(person => ({ ...person })), door = place === 'doorway';
  Object.assign(people.at(people.length > 2 ? -2 : -1), { arrive: 8, from: door ? { x: 0, z: -4.6 } : { x: -4.5, z: 1.5 } });
  Object.assign(people[0], { leave: 24, to: door ? { x: 0, z: -4.6 } : { x: 4.5, z: 2.5 } });
  return { ...places[place], people, duration: 36, seed, ...more };
}
/** `n` of a crew of eight in a place. Another `turn` begins with another of them. */
export function gathering(place, n, { turn = 0, ...more } = {}) {
  const names = [...crew.slice(turn % 8), ...crew.slice(0, turn % 8)].slice(0, n), people = names.map((name, i) => ({ ...everybody[name], seed: 10 * turn + i + 1 }));
  return { names, options: visit(place, people, { seed: turn + 1, ...more }) };
}

const angle = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * 180 / Math.PI;
// A wall, a table or a way as an outline that stays.
export const block = ({ from, to, x, z, radius, wide = 0 }) => ({ from: -Infinity, until: Infinity, placed: { has: () => true, get: () => {
  const bar = from ? [from.x, from.z, to.x, to.z, wide / 2, 0, 2.5] : [x, z, x, z, radius, .68, .76], at = [(bar[0] + bar[2]) / 2, (bar[1] + bar[3]) / 2];
  return Object.assign([bar], { x: at[0], z: at[1], far: 20 });
} } });
export const moving = ({ moves }, t, more = .1) => moves.some(m => m.at - more < t && t < m.until + more);

/** Everything wrong with a plan, as sentences. */
export function faults(plan, { obstacles = [], clear = [], duration = 36 } = {}) {
  const { people } = plan, end = Math.round(duration / TICK), list = plan.late.filter(({ why }) => why !== 'room').map(({ person, why }) => `${person} finds no way to ${why}`), said = new Set();
  // Each kind once for each person.
  const say = (what, i, t) => {
    const kind = i + what.replace(/\d+ mm/, '');
    if (!said.has(kind)) list.push(`${i} ${what} at ${t.toFixed(1)} s`);
    said.add(kind);
  };
  people.forEach((track, i) => {
    const { gap, time, who } = closest(track, people.slice(0, i), 0, end);
    if (gap < -.005) say(`is ${(-1000 * gap).toFixed(0)} mm inside ${people.indexOf(who)}`, i, time);
    for (const thing of obstacles) {
      const { gap, time } = closest(track, [block(thing)], 0, end);
      if (gap < -.02) say(`is ${(-1000 * gap).toFixed(0)} mm inside a ${thing.from ? 'wall' : 'table'}`, i, time);
    }
    // Whoever stands leaves the way free.
    for (const way of clear.map(block)) for (let k = 0; k <= end; k += 2) if (outlineAt(track, k) && !moving(track, k * TICK) && closest(track, [way], k, k).gap < 0) say(`stands ${(-1000 * closest(track, [way], k, k).gap).toFixed(0)} mm in the way`, i, k * TICK);
    let last = null;
    for (let t = 0; t < duration; t += .05) {
      const at = trackAt(track, t);
      if (at && last && (Math.hypot(at.x - last.x, at.z - last.z) > .1 || angle(at.yaw, last.yaw) > 12)) say('jumps', i, t);
      last = at;
    }
  });
  for (let t = .5; t < duration; t += .5) {
    const there = plan.present(t).map(i => ({ i, ...trackAt(people[i], t), high: people[i].person.outline.head.high })), who = plan.turns.findLast(({ at, until }) => at <= t && t < until)?.speaker, speaker = there.find(({ i }) => i === who);
    if (speaker) for (const own of there) if (own !== speaker && !moving(people[own.i], t) && !moving(people[who], t)) {
      if (angle(Math.atan2(own.x - speaker.x, speaker.z - own.z), own.yaw) > 115) say('has the speaker behind them', own.i, t);
      const dx = speaker.x - own.x, dz = speaker.z - own.z, l = Math.hypot(dx, dz);
      for (const other of there) if (other !== own && other !== speaker && !moving(people[other.i], t) && other.high > .9 * Math.min(own.high, speaker.high)) {
        const u = ((other.x - own.x) * dx + (other.z - own.z) * dz) / (l * l), off = Math.abs((other.x - own.x) * dz - (other.z - own.z) * dx) / l;
        if (u > 0 && u < 1 && off < .08) say(`has ${other.i} before the speaker ${who}`, own.i, t);
      }
    }
  }
  return list;
}
