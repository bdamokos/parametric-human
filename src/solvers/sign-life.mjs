// The small movement of hands that hold a sign. Nobody keeps a hand as still as
// a picture: arms sway by a millimetre, fingers and wrist drift by a fraction of
// a degree. Everything follows from the time alone. A part that touches
// something moves less, so that skin stays on skin and never sinks in.
import { Quaternion, Vector3 } from 'three';
import { overlap, patch, patchPoint, poseSkin } from '../shared/hand-contact.mjs';
import { DIGITS } from '../shared/hand-model.mjs';
import { found, surfaceOf } from '../shared/worn-surface.mjs';
import { meet, sink } from './touch-settle.mjs';

const DEG = Math.PI / 180, { max, min, sin } = Math;

// Two slow swings that never fall into step, from -1 to 1. Every `n` has its own.
const golden = .618034, part = x => x - Math.floor(x);
const wave = (t, n) => {
  const one = part(n * golden), two = part(n * golden * golden + .3);
  return .6 * sin(2 * Math.PI * (t / (1.3 + .8 * one) + two)) + .4 * sin(2 * Math.PI * (t / (2.6 + 1.4 * two) + one));
};
const axis = new Vector3(), spin = (t, n, most) => {
  axis.set(wave(t, n), wave(t, n + 1), wave(t, n + 2)).multiplyScalar(most);
  const angle = axis.length();
  return new Quaternion().setFromAxisAngle(angle ? axis.divideScalar(angle) : axis, angle);
};

// Degrees that a finger with room bends and swings, and metres and degrees that
// the arms sway. The wrist turns the hand on the spot by `wrist` or, on a place
// that it touches, by up to `resting`.
const bends = { mcp: 1, pip: 1.1, dip: .6, flex: .7, ip: 1 }, swings = { spread: .4, abduct: .5 };
const sway = { by: .0016, turn: .45 * DEG }, wrist = .5 * DEG, resting = .3 * DEG;
// How far fingers may drift into each other or from a place that they touch.
const slack = .00025;

const drifted = (model, digits, room, by) => digits.map((value, i) => {
  const { digit, control, low, high } = model.angles[i], share = room[2 * DIGITS.indexOf(digit) + (control in swings ? 1 : 0)];
  const most = bends[control] ?? swings[control];
  return share && most ? max(min(low, value), min(max(high, value), value + share * most * DEG * by(DIGITS.indexOf(digit), control))) : value;
});

// Shares of its drift that each finger may take, [bend, swing] for each: as much
// as leaves the fingers of the hand and the places where they meet as they are.
export function roomOf(skin, digits, contacts = []) {
  const { model } = skin, places = contacts.map(({ a, b }) => [patch(skin, a), patch(skin, b)]);
  const look = values => {
    const { digits, palm } = overlap(skin, values);
    return [digits, palm, ...places.map(([a, b]) => patchPoint(skin, a).distanceTo(patchPoint(skin, b)))];
  };
  const now = look(digits), room = new Array(2 * DIGITS.length).fill(0);
  for (let k = 0; k < room.length; k++) for (const share of [1, .5, .25]) {
    const only = room.map((_, i) => i === k ? share : 0);
    // Its neighbour may drift the other way meanwhile.
    if (![-1.5, 1.5].every(by => look(drifted(model, digits, only, () => by)).every((x, i) => i < 2 ? x < max(now[i], .0002) + slack : Math.abs(x - now[i]) < slack))) continue;
    room[k] = share;
    break;
  }
  return room;
}

// The same for a hand on the other one or on the body. `base` is the skin of the
// other hand. Returns what that has left, too, and how far the wrist may turn.
export function roomOn(skin, key, base, digits) {
  const near = [skin, base].map(hand => hand && new Array(DIGITS.length + 1).fill(Infinity)), at = { p: new Vector3(...key.spec.position), q: new Quaternion(...key.spec.quaternion) };
  let { parts } = key.solved.at;
  if (base) {
    poseSkin(base, digits);
    parts = Object.assign([surfaceOf(base.posed.slice(), base.flat ??= base.faces.flat())], { closed: true, out: key.solved.way });
  }
  poseSkin(skin, key.spec.digits);
  meet(skin, parts, at, .01, (part, gap, _normal, _point, hand, vertex) => {
    for (const [i] of hand) near[0][skin.region[i]] = min(near[0][skin.region[i]], gap);
    if (base) for (const i of vertex >= 0 ? [vertex] : base.faces[found.face]) near[1][base.region[i]] = min(near[1][base.region[i]], gap);
  });
  // All its joints together move the tip of a finger by up to 2.6 mm, and one of
  // the other hand may come to meet it.
  const share = gap => max(0, min(1, (gap - .001) / .008));
  const pivot = patchPoint(skin, patch(skin, key.asked.patch ?? 'palm')), deep = sink(skin, parts, at).depth;
  let turn = 0;
  for (const most of [resting, .5 * resting]) {
    const holds = [0, 1, 2].every(k => [-1, 1].every(way => {
      const by = new Quaternion().setFromAxisAngle(new Vector3().setComponent(k, 1), way * most);
      return sink(skin, parts, turnedOn(at, by, pivot)).depth < max(deep, .0004) + .0002;
    }));
    if (!holds) continue;
    turn = most;
    break;
  }
  return { own: near[0].slice(0, DIGITS.length).map(share), other: near[1]?.slice(0, DIGITS.length).map(share), turn, pivot: pivot.toArray() };
}

// Turn a hand in its own space about a point of it.
function turnedOn({ p, q }, by, pivot) {
  const to = q.clone().multiply(by);
  return { p: pivot.clone().applyQuaternion(q).add(p).sub(pivot.clone().applyQuaternion(to)), q: to };
}

// What a hand may do while it stands in the air.
export const free = { turn: wrist, pivot: [0, 0, 0] };

// Fingers and wrist of one hand at a second. `room` and `turn` say how much.
export function drift(model, spec, t, { room, turn, pivot }, n) {
  const digits = drifted(model, spec.digits, room, (digit, control) => wave(t, n + 3 * digit + (control in swings ? 1 : control === 'dip' || control === 'ip' ? 2 : 0)));
  if (!turn) return { ...spec, digits };
  const { p, q } = turnedOn({ p: new Vector3(...spec.position), q: new Quaternion(...spec.quaternion) }, spin(t, n + 20, turn), new Vector3(...pivot));
  return { ...spec, digits, position: p.toArray(), quaternion: q.toArray() };
}

// Both arms sway as one, so that hands which touch stay together. `centre` is
// where they stand in front of the chest.
export function swayed({ position, quaternion }, t, centre, share = 1) {
  const by = spin(t, 40, share * sway.turn), c = new Vector3(...centre);
  const p = new Vector3(...position).sub(c).applyQuaternion(by).add(c).add(axis.set(wave(t, 43), wave(t, 44), wave(t, 45)).multiplyScalar(share * sway.by));
  return { position: p.toArray(), quaternion: by.multiply(new Quaternion(...quaternion)).toArray() };
}
