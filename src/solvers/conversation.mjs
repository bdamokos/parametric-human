import { expectOptions } from '../shared/options.mjs';
import { GESTURE_FORMS, handShare, planHands, pointingTime, sampleHand, spanAt } from './conversation-gesture.mjs';
import { createRests, firstRest, restShare } from './conversation-rest.mjs';
import { conversationEase, finiteTime, lastAt, randomOf, turnTiming, unit } from './conversation-timing.mjs';
import { planFacialExpression, sampleFacialExpression } from './facial-expression.mjs';

const KINDS = new Set([...GESTURE_FORMS, 'point', 'count', 'shrug']);
const REPLIES = new Set(['agree', 'disagree', 'neutral', 'none']);
const SIDES = ['l', 'r'];
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const order = (a, b) => a.from - b.from;
export const conversationLookahead = 1.9;
// Seconds after the last word in which people still shift and look about.
const AFTERWARDS = 2.4;

// One change of value, and one that comes back.
const rise = (t, from, peak) => conversationEase((t - from) / (peak - from));
const pulse = (t, from, peak, to) => t < peak ? rise(t, from, peak) : 1 - rise(t, peak, to);

function point(value) {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
    throw new TypeError('Expected a world point as three numbers');
  }
  return value.slice();
}

function participant(input, seed) {
  expectOptions(input, ['id', 'eye', 'mark', 'hand', 'occupied', 'countFrom', 'rate', 'size', 'responsive', 'rest', 'seated'], 'field of a participant');
  const { id, eye, mark, occupied = [], countFrom = 'thumb', rest, seated = false } = input;
  if (typeof id !== 'string' || !id) throw new TypeError('Expected a participant id');
  if (!occupied.every(side => SIDES.includes(side))) throw new RangeError('Expected occupied sides l or r');
  if (!['thumb', 'index', 'pinky'].includes(countFrom)) throw new RangeError('Unknown finger counting style');
  const random = randomOf(seed, id, 'style');
  const hand = input.hand ?? (random() < .85 ? 'r' : 'l');
  const rate = input.rate ?? 28 + 14 * random(), size = input.size ?? .76 + .46 * random();
  const responsive = unit(input.responsive ?? .48 + .34 * random(), 'Responsiveness');
  if (!SIDES.includes(hand)) throw new RangeError('Expected preferred hand l or r');
  if (!Number.isFinite(rate) || rate < 0 || rate > 60) throw new RangeError('Gesture rate must be in [0, 60]');
  if (!Number.isFinite(size) || size < 0 || size > 1.5) throw new RangeError('Gesture size must be in [0, 1.5]');
  if (rest !== undefined && !['hanging', 'clasped'].includes(rest)) throw new RangeError('Unknown hand rest');
  if (typeof seated !== 'boolean') throw new TypeError('Expected true or false for a seated participant');
  let root;
  if (mark !== undefined) {
    const { x, z, y, yaw } = mark;
    if (![x, z, y ?? 0, yaw ?? 0].every(Number.isFinite)) throw new TypeError('Expected a finite stage mark');
    root = { x, z, y, yaw };
  }
  return {
    id, eye: eye === undefined ? undefined : point(eye), root, hand, occupied: [...occupied], countFrom, rate, size, responsive, seated, rest: firstRest(rest, occupied, random),
    turns: [], gestures: [], hands: { l: [], r: [] }, emphasis: [], posture: [], responses: [], breaths: [], looks: [], blinks: [], rests: [],
  };
}

// How far a person can reach out before the hands meet somebody else's: half
// the way to the nearest other person, and the direction of that person.
function roomOf(person, people) {
  const { root } = person;
  let nearest;
  for (const other of people) if (root && other !== person && other.root) {
    const x = other.root.x - root.x, z = other.root.z - root.z, metres = .5 * Math.hypot(x, z);
    if (!nearest || metres < nearest.metres) nearest = { metres, towards: Math.atan2(x, z) - root.yaw };
  }
  return nearest && { metres: nearest.metres, ahead: Math.cos(nearest.towards), left: Math.sin(nearest.towards) };
}

function stage(person, floor, members, opening, front) {
  const { root, id, eye } = person;
  const exchange = floor.find(turn => (turn.speaker === id && turn.addressee) || turn.addressee === id);
  const other = members.get(exchange?.speaker === id ? exchange.addressee : exchange?.speaker), partner = other?.root;
  // Without a mark they face whoever they talk with.
  person.facing = eye && other?.eye ? Math.atan2(other.eye[0] - eye[0], other.eye[2] - eye[2]) : front;
  if (!root) return;
  if (!partner) {
    person.facing = root.yaw ??= front;
    return;
  }
  const x = partner.x - root.x, z = partner.z - root.z, towards = Math.atan2(x, z);
  if (Math.hypot(x, z) < 1e-6) throw new RangeError('Conversation marks must leave space between people');
  if (root.yaw === undefined) {
    const amount = (Math.PI - opening) * .5, choose = Math.sign(Math.sin(front - towards)) || 1;
    root.yaw = towards + amount * choose;
  }
  person.facing = root.yaw;
  person.leanSide = Math.sin(towards - root.yaw);
}

// Seconds a person needs from one cue to the next.
const CUE_GAP = .25;

function readCue(cue, turn, at) {
  expectOptions(cue, ['kind', 't', 'hand', 'style', 'count', 'target'], 'field of a cue');
  const { kind, hand, style, count } = cue, t = at + finiteTime(cue.t);
  if (!KINDS.has(kind)) throw new RangeError('Unknown conversation gesture ' + kind);
  if (hand !== undefined && !SIDES.includes(hand)) throw new RangeError('Expected cue hand l or r');
  if (t < turn.from || t > turn.to) throw new RangeError('Gesture cue falls outside its turn');
  if (kind === 'count' && !(Number.isInteger(count) && count >= 1 && count <= 5)) throw new RangeError('Expected a finger count from 1 to 5');
  if (style !== undefined && (kind !== 'point' || !['index', 'open'].includes(style))) throw new RangeError('Unknown pointing style');
  if ((count !== undefined && kind !== 'count') || (cue.target !== undefined && kind !== 'point')) throw new RangeError('A ' + kind + ' has no ' + (cue.target === undefined ? 'count' : 'target'));
  return { kind, t, hand, style, count, target: kind === 'point' ? point(cue.target) : undefined };
}

function readTurn(input, members) {
  expectOptions(input, ['speaker', 'at', 'addressee', 'reactions', 'cues', 'speech', 'words', 'prosody', 'pauses'], 'field of a turn');
  const { speaker, at = 0, reactions = {} } = input;
  if (!members.has(speaker)) throw new RangeError('Unknown speaker ' + speaker);
  let addressee = input.addressee;
  if (addressee === undefined && members.size === 2) addressee = [...members.keys()].find(id => id !== speaker);
  if (addressee !== undefined && (!members.has(addressee) || addressee === speaker)) throw new RangeError('Invalid addressee');
  for (const [id, reaction] of Object.entries(reactions)) {
    if (!members.has(id) || id === speaker || !REPLIES.has(reaction)) throw new RangeError('Invalid response for ' + id);
  }
  const { accents, phrases } = turnTiming(input);
  const from = phrases[0].from, to = phrases.at(-1).to;
  const turn = { speaker, addressee, from, to, phrases, accents, reactions: { ...reactions } };
  turn.cues = (input.cues ?? []).map(cue => readCue(cue, turn, at)).sort((a, b) => a.t - b.t);
  members.get(speaker).turns.push(turn);
  return turn;
}

// Choose the accents that get a hand stroke. A person has livelier and quieter
// phrases, and the strongest accents come first.
function strokesOf(person, turn, seed) {
  const { accents, cues, phrases, from, to } = turn, chosen = cues.map(cue => ({ strength: 1, ...cue, turn }));
  const loudest = accents.reduce((high, accent) => Math.max(high, accent.strength), 0);
  const quiet = loudest < .71 && randomOf(seed, person.id, from, 'still hands')() < .58;
  if (!person.rate || !person.size || quiet) return chosen;
  const random = randomOf(seed, person.id, from, 'strokes'), liveliness = phrases.map(() => random());
  // In a long turn the hands take a rest now and then. Some turns begin with
  // the voice alone.
  const calm = random() < .5 && to - from > 1.8 ? [{ from, to: from + .9 }] : [];
  for (let i = 0, busy = 0, until = -Infinity; i < phrases.length; i++) {
    const { from } = phrases[i];
    if (phrases.length > 3 && random() < .1 * busy) calm.push({ from, to: until = from + 2.3 + random() });
    busy = from < until ? 0 : busy + 1;
  }
  const rests = t => calm.some(rest => t >= rest.from && t < rest.to);
  const budget = Math.max(1, Math.round(person.rate / 60 * (to - from) + random() - .5));
  const scored = accents.map(accent => ({ accent, score: accent.strength + (accent.nuclear ? .16 : 0) + .6 * liveliness[accent.phrase] + .3 * random() }));
  scored.find(({ accent }) => accent.strength === loudest).score += 9;
  // Lively phrases get several strokes, but no long stretch stays without one.
  const alone = ({ t }) => Math.max(0, chosen.reduce((near, s) => Math.min(near, Math.abs(s.t - t)), 6) - 2.6);
  // The way to a target and back takes longer than the way to the next stroke.
  const spare = chosen.map(cue => cue.kind === 'point' ? .3 + pointingTime(person, cue) : 0);
  const fits = ({ t, strength }) => strength > 0 && !chosen.some((s, i) => s.t > t - (s.automatic ? .54 : Math.max(.62, spare[i])) && s.t < t + (s.automatic ? .54 : Math.max(.7, spare[i])));
  for (let left = budget; left > 0; left--) {
    const { accent } = scored.reduce((best, entry) => {
      const value = fits(entry.accent) && !rests(entry.accent.t) ? entry.score + .4 * alone(entry.accent) : -Infinity;
      return value > best.value ? { accent: entry.accent, value } : best;
    }, { value: -Infinity });
    if (!accent) break;
    chosen.push({ ...accent, kind: 'accent', automatic: true, lively: liveliness[accent.phrase], turn });
  }
  const small = accents.filter(accent => accent.strength > .2 && !chosen.some(s => Math.abs(s.t - accent.t) < .2));
  return [...chosen, ...small.map(accent => ({ ...accent, automatic: true, small: true, turn }))].sort((a, b) => a.t - b.t);
}

// Up, down or to the side, with the shares seen in speakers who look away.
function awayFrom(random) {
  const way = random(), side = random() < .5 ? -1 : 1;
  if (way < .3) return { aside: side * (9 + 13 * random()), down: -12 - 9 * random() };
  if (way < .59) return { aside: side * (9 + 14 * random()), down: 13 + 11 * random() };
  return { aside: side * (21 + 15 * random()), down: -4 + 10 * random() };
}

function planSpeaker(person, turn, seed) {
  const random = randomOf(seed, person.id, turn.from, 'delivery'), previous = person.turns[person.turns.indexOf(turn) - 1];
  for (const beat of turn.accents) {
    // Not every accent gets a nod, and some go up.
    const nod = random() < .3 + .6 * beat.strength ? 1 : .3, peak = beat.t - .015 - .02 * random();
    const strength = beat.strength * (.45 + .75 * random()) * (.6 + .4 * person.size);
    const pitch = nod * (random() < .24 ? -4 : beat.nuclear ? 8 : 5.6) * strength;
    person.emphasis.push({ from: peak - .13 - .014 * Math.abs(pitch) - .1 * random(), peak, to: peak + .24 + .3 * random(), pitch,
      tilt: (random() - .5) * 6 * strength, yaw: (random() - .5) * 7 * strength,
      lean: nod * (beat.nuclear ? 2.2 : 1) * strength,
      // Most brows go up with the voice. Some draw together.
      brow: (beat.nuclear ? .92 : .68) * (random() < .55 ? 1.15 : .3) * strength, knit: random() < .22 ? .42 * strength : 0 });
  }

  // Whoever has finished lifts chin and brows a little and waits for the
  // answer with the lips not quite closed.
  const closes = turn.to + .06 + .16 * random(), away = random() < .5 ? -1 : 1;
  person.emphasis.push({ from: closes - .36, peak: closes, to: closes + 1.1 + .4 * random(), pitch: -1.8 - 2.4 * random(), tilt: away * (1.5 + 3 * random()), yaw: 0, lean: 0, brow: .28 + .3 * random(), knit: 0, lips: .16 + .12 * random() });

  for (let i = 0; i < turn.phrases.length; i++) {
    const { from, to } = turn.phrases[i], endBefore = turn.phrases[i - 1]?.to ?? previous?.to ?? -Infinity;
    if (from - endBefore < .33 || (i > 0 && from - endBefore < .54)) continue;
    const lead = .31 + .19 * random() + .10 * Math.min(1, (to - from) / 3);
    const before = Math.max(endBefore + .025, from - lead);
    person.breaths.push({ from: before, peak: from - .035, to: Math.min(to, from + 1.24),
      depth: .60 + .36 * Math.min(1, (to - from) / 3) });
  }

  // Look away to plan the line, look back while speaking, and be back well
  // before the end. Without an addressee the listener is straight ahead.
  const gaze = randomOf(seed, person.id, turn.from, 'gaze'), at = turn.addressee === undefined ? { ahead: true } : { person: turn.addressee };
  const { from, to } = turn, back = Math.max(from, to - Math.min(1.9 + 1.1 * gaze(), .42 + .3 * (to - from)));
  person.looks.push({ from: from - .08, to: to + .34, ...at, priority: 2 });
  let free = from + .6 + 1.4 * gaze();
  if (back - from > .49 && gaze() < .73) {
    const until = Math.min(back, from + .35 + 1.1 * gaze());
    person.looks.push({ from: Math.max(from - .25 - .75 * gaze(), (previous?.to ?? -Infinity) + .2), to: until, ...at, ...awayFrom(gaze), priority: 3 });
    free = until;
  }
  for (;;) {
    let start = free + 2 + 3.8 * gaze();
    // A new thought often starts with a look away.
    const near = turn.phrases.find(phrase => Math.abs(phrase.from - .2 - start) < 1.1);
    if (near) start = Math.max(free + 1.6, near.from - .1 - .3 * gaze());
    const until = Math.min(back, start + .8 + 1.8 * gaze());
    if (until - start < .5) break;
    person.looks.push({ from: start, to: until, ...at, ...awayFrom(gaze), priority: 3 });
    free = until;
  }
}

// How a person carries the trunk and head: small moves from one posture to the
// next, seldom twice the same, and never back to zero in between.
function carry(person, floor, seed, from) {
  const random = randomOf(seed, person.id, 'posture'), lean = person.leanSide ?? (random() - .5), chain = person.posture;
  const lively = Math.min(1.25, .4 + .6 * person.size), between = (lo, hi) => lo + (hi - lo) * random();
  let last = from;
  function move(at, talking, length) {
    // Trunk and shoulders are quiet while the head answers.
    if (!talking) for (const { from, to } of person.responses) if (at < to + .1 && at + length > from - .1) {
      const early = from - .1 - length;
      at = early > last + 1.6 ? early : to + .1;
    }
    if (at < last + (talking ? .9 : 1.6)) return;
    const { x } = chain.at(-1)?.to ?? { x: 0 };
    const to = talking
      ? { pitch: between(-5, 6), yaw: between(-10, 10), tilt: between(-8.5, 8.5), lean: between(-3, 7.5), twist: 5 * lean + between(-9, 9), side: -1.6 * lean + between(-3.4, 3.4),
        x: .03 * lean + between(-.018, .018), z: between(.006, .024) }
      // The shoulders go along when the weight goes over to the other leg.
      : { pitch: between(-3, 5), yaw: between(-4.5, 4.5), tilt: between(-7.5, 7.5), lean: between(-2.2, 6.5), twist: between(-7, 7), side: (x > 0 ? 1 : -1) * between(.6, 5),
        x: (x > 0 ? -1 : 1) * between(.012, .034), z: between(-.012, .009) };
    // Who uses big gestures also moves the trunk and head more.
    if (talking) for (const key of ['pitch', 'yaw', 'tilt', 'lean', 'side']) to[key] *= lively;
    chain.push({ from: at, until: Math.max(at + length, (chain.at(-1)?.until ?? from) + .1), to });
    last = at;
  }
  for (const [i, turn] of floor.entries()) {
    const talking = turn.speaker === person.id, end = Math.max(turn.to, floor[i + 1]?.from ?? turn.to + AFTERWARDS);
    if (!talking && person.turns.some(own => own.from < turn.to && own.to > turn.from)) continue;
    move(talking ? turn.from - between(.3, .7) : turn.from + between(.3, 1.3), talking, talking ? between(.6, 1) : between(.9, 1.7));
    for (;;) {
      let next = last + (talking ? between(1.8, 4.6) : between(3.4, 7));
      const phrase = talking && turn.phrases.find(({ from }) => from > last + 1.3 && from < next);
      if (phrase && random() < .7) next = phrase.from - between(0, .3);
      // The body shifts as the hands go from one rest to another.
      const shift = person.rests.find(rest => rest.at > last + 2.2 && rest.at < next + 2);
      if (shift) next = shift.at - .55;
      if (next > end) break;
      move(next, talking, between(.7, 1.6));
    }
    if (i === floor.length - 1 && last < turn.to) move(Math.max(last + 1.6, turn.to + between(.3, 1.4)), false, between(.9, 1.5));
  }
}

function listen(person, turn, seed, nextTurn) {
  const { speaker, from, to, phrases, reactions } = turn, reply = reactions[person.id];
  const scriptedStance = reply === 'agree' || reply === 'disagree';
  const random = randomOf(seed, person.id, from, speaker, 'listen');
  const own = person.turns;
  // Split attention at competing turns, so an outgoing listener look
  // cannot take over from a turn that this participant is speaking.
  let start = from + .10 + .13 * random();
  for (let i = Math.max(0, lastAt(own, start)); i < own.length && own[i].from < to; i++) {
    if (own[i].from > start) person.looks.push({ from: start, to: own[i].from, person: speaker, priority: 0 });
    start = Math.max(start, own[i].to);
  }
  if (start < to + .15) person.looks.push({ from: start, to: to + .15, person: speaker, priority: 0 });
  if (reply === 'none') return;

  // One clear answer at a time, with a few seconds of attention after each.
  let last = person.responses.at(-1)?.to ?? -Infinity, pause = 1.6 + 1.8 * random(), nodded = 0;
  const directed = turn.addressee === person.id, keen = Math.min(1, person.responsive * (directed ? 1.25 : .8));
  // Listeners answer in the gaps, and now and then after a stress inside a long phrase.
  const chances = phrases.flatMap(({ from, to }, i) => {
    const inside = turn.accents.filter(({ t, phrase }) => phrase === i && t > from + 1.2 && t < to - .9);
    const end = { at: to, final: i === phrases.length - 1, gap: (phrases[i + 1]?.from ?? Infinity) - to };
    return [...inside.map(({ t }) => ({ at: t + .16, inside: true })), end];
  });
  for (const { at, final = false, gap, inside } of chances) {
    const acknowledgment = scriptedStance && !final;
    if (!final && gap < .16) continue;
    if ((!reply || !final) && (at - last < pause + (inside ? 1.4 : 0) || random() > keen * (inside && at - last < 6 ? .6 : 1))) continue;
    const from = at + .028 + .074 * random();
    // A nod, or a tilt of the head with the brows up. Seldom three nods in a row.
    const kind = final && reply ? reply : random() < (nodded > 1 ? .3 : nodded ? .65 : .85) && !acknowledgment ? 'agree' : 'neutral';
    const closing = final && scriptedStance, size = .82 + .36 * random(), direction = random() < .5 ? -1 : 1;
    const swing = kind === 'agree' ? nods(from, inside ? .75 * size : size, closing, random) : kind === 'disagree' ? shake(from, direction * size, random) : null;
    const to = swing ? swing.at(-1).to : from + (acknowledgment ? .48 + .16 * random() : 1.1 + .6 * random());
    // Leave room for an authored answer, even if an earlier clause also
    // offered a natural place for an acknowledgment.
    if (reply && !final && to + .68 > turn.to) continue;
    const before = own[lastAt(own, from)], after = own[lastAt(own, from) + 1];
    if (from - last < .68 || from < turn.from + .38 || before?.to > from || after?.from < Math.min(to, from + .8) + .08) continue;
    const emotion = kind === 'agree' ? 'warm_affection' : kind === 'disagree' ? 'skeptical_scrutiny' : 'curious_quirk';
    const intensity = acknowledgment ? .38 : kind === 'agree' ? .61 : .67;
    const expression = planFacialExpression({ emotion, intensity }, seed + ':' + person.id + ':' + from);
    const { expressions } = sampleFacialExpression(expression, 2.4);
    const channels = acknowledgment ? /brow_raise|lid/ : /brow|lid|smile|lip_press|dimpler/;
    const face = Object.fromEntries(Object.entries(expressions).filter(([key, weight]) =>
      weight > 0 && channels.test(key)));
    const response = { from, to, kind, direction, size, ...swing && { swing }, face, ...acknowledgment && { acknowledgment } };
    if (closing) {
      const linger = 1.18 + .44 * randomOf(seed, person.id, from, 'settle')();
      response.settleTo = Math.max(to, Math.min(to + linger, nextTurn, (after?.from ?? Infinity) - .08));
    }
    person.responses.push(response);
    last = to;
    pause = 1.8 + 1.9 * random();
    nodded = kind === 'agree' ? nodded + 1 : 0;
    if (closing) person.looks.push({ from, to: Math.max(to + .09, response.settleTo), person: speaker, priority: 1 });
  }

  // A listener looks away now and then, but not while answering.
  const stop = Math.max(from, to - (scriptedStance ? 1.6 : .5)), glances = randomOf(seed, person.id, from, 'glances');
  for (let t = from + 2.6 + 4.6 * glances(); t < stop;) {
    const until = Math.min(stop, t + .75 + .85 * glances()), away = awayFrom(glances);
    const busy = person.responses.some(r => r.from < until + .15 && r.to > t - .15) || own.some(line => line.from - 1 < until && line.to > t);
    if (busy) t += .8;
    else {
      if (until - t > .5) person.looks.push({ from: t, to: until, person: speaker, ...away, priority: 1 });
      t = until + 4.2 + 5.2 * glances();
    }
  }
}

// When nobody goes on speaking, the eyes leave the other person after a moment.
function lookAbout(person, turn, seed) {
  const random = randomOf(seed, person.id, turn.to, 'afterwards'), own = turn.speaker === person.id, last = person.responses.at(-1);
  const from = Math.max(turn.to + (own ? .75 : .45) + .6 * random(), last ? (last.settleTo ?? last.to) - .3 : -Infinity), to = from + .7 + .6 * random();
  const at = own ? turn.addressee === undefined ? { ahead: true } : { person: turn.addressee } : { person: turn.speaker };
  if (from > turn.to + AFTERWARDS - .6) return;
  person.looks.push({ from, to, ...at, ...awayFrom(random), priority: 3 }, { from: to - .05, to: to + 1.2, ...at, priority: 0 });
}

// Head movements as a chain of angles. Each one starts where the last ended.
function nods(from, size, closing, random) {
  // The chin comes up a little, goes well down, and dies away over two or three
  // nods. A sign of attention in the middle of a turn is one nod, or two.
  const count = (closing ? 2 : 1) + Number(random() < .5), depth = size * (closing ? 13 : 10.5), pace = .94 + .16 * random();
  const swing = [{ from, to: from + .16 * pace, pitch: -.2 * depth }];
  for (let i = 0; i < count; i++) {
    const { to: t } = swing.at(-1), left = .62 ** i, down = (.2 + .05 * left) * pace, up = (.23 + .06 * left) * pace;
    swing.push({ from: t, to: t + down, pitch: depth * left * (.94 + .12 * random()) });
    swing.push({ from: t + down, to: t + down + up, pitch: i === count - 1 ? 0 : -.08 * depth * left });
  }
  return swing;
}
function shake(from, size, random) {
  const width = size * (13 + 3 * random()), swing = [];
  let t = from;
  for (const share of [.55, -1, .82, -.42, 0]) {
    const to = t + (share === .55 ? .2 : .25) + .06 * random();
    swing.push({ from: t, to, yaw: width * share * (.92 + .16 * random()) });
    t = to;
  }
  return swing;
}

// Blinks come at uneven intervals, often in pairs, more often while speaking,
// and gather at the ends of phrases and where the gaze moves.
function planBlinks(person, floor, from, to, seed) {
  const random = randomOf(seed, person.id, 'blinks');
  const anchors = [...floor.flatMap(turn => turn.phrases.map(phrase => phrase.to + .04)), ...person.responses.map(response => response.from), ...person.looks.filter(look => look.aside).map(look => look.from + .02)].sort((a, b) => a - b);
  let t = from - 2 * random();
  while (t < to) {
    const n = lastAt(person.turns, t), speaking = n >= 0 && t < person.turns[n].to;
    // The logarithms of the intervals have a normal distribution.
    const normal = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    let next = t + Math.min(5.4, Math.max(.32, (speaking ? 2 : 2.4) * Math.exp(.68 * normal)));
    const near = anchors.find(at => at > t + .5 && Math.abs(at - next) < .8);
    if (near !== undefined && random() < .75) next = near + .16 * random();
    const slow = .85 + .5 * random();
    person.blinks.push({ from: next, shut: next + .07 * slow, open: next + (.1 + .04 * random()) * slow, to: next + .27 * slow,
      depth: random() < .12 ? .5 + .3 * random() : 1 });
    t = next;
  }
}

/** Plan a finite dialogue. The plan is plain data with absolute scene times. */
export function planConversation(options) {
  expectOptions(options, ['participants', 'turns', 'seed', 'opening', 'front'], 'option for a conversation');
  const { participants, turns, seed = 0, opening = 110, front = 0 } = options;
  if (!participants?.length || !turns?.length) throw new RangeError('Expected conversation participants and turns');
  if (!Number.isFinite(front) || !Number.isFinite(opening) || opening < 90 || opening > 180) {
    throw new RangeError('Expected a finite stage front and an opening in [90, 180] degrees');
  }
  const members = new Map(participants.map(input => [input.id, participant(input, seed)]));
  // Folded hands seldom meet folded hands.
  const folded = [...members.values()].filter(({ rest }) => rest.over);
  for (const { id, rest } of folded.slice(1)) if (participants.some(input => input.id === id && input.rest === undefined)) rest.over = null;
  if (members.size !== participants.length) throw new RangeError('Duplicate participant id');
  const floor = turns.map(input => readTurn(input, members)).sort(order);
  for (const person of members.values()) {
    stage(person, floor, members, opening * Math.PI / 180, front);
    person.turns.sort(order);
    let last = -Infinity, before;
    for (const turn of person.turns) {
      if (turn.from < last) throw new RangeError('A person cannot speak two turns at the same time');
      for (const cue of turn.cues) {
        if (before && cue.t - before.t < CUE_GAP - 1e-9) throw new RangeError('The ' + before.kind + ' at ' + before.t.toFixed(2) + ' s and the ' + cue.kind + ' at ' + cue.t.toFixed(2) + ' s need ' + CUE_GAP + ' s between them');
        before = cue;
      }
      planSpeaker(person, turn, seed);
      last = turn.to;
    }
  }
  for (const [i, turn] of floor.entries()) for (const person of members.values()) {
    if (person.id !== turn.speaker) listen(person, turn, seed, floor[i + 1]?.from ?? Infinity);
  }
  for (const person of members.values()) lookAbout(person, floor.at(-1), seed);
  let from = floor[0].from, to = Math.max(...floor.map(turn => turn.to));
  const last = to;
  const people = [...members.values()];
  for (const person of people) {
    person.room = roomOf(person, people);
    const strokes = person.turns.flatMap(turn => strokesOf(person, turn, seed)), rests = createRests(person, people.filter(other => other !== person), seed);
    Object.assign(person, planHands(person, strokes, { seed, rests, span: { from: floor[0].from, to: last },
      answerAt: t => floor.find(turn => turn.speaker !== person.id && turn.to > t)?.from ?? Infinity }));
    for (const [i, g] of person.gestures.entries()) if (g.kind === 'point') {
      // Look where one hand points before turning to where the other one does.
      const before = person.gestures[i - 1]?.apex ?? -Infinity;
      Object.assign(g, { lookFrom: Math.max(g.from - .16, before), bodyFrom: Math.max(g.from - .08, before) });
      person.looks.push({ from: g.lookFrom, to: g.release + .17, target: g.target, priority: 4 });
    }
    carry(person, floor, seed, from - 2);
    for (const track of [person.gestures, person.hands.l, person.hands.r, person.emphasis, person.posture, person.responses, person.breaths, person.looks, person.rests]) {
      track.sort(order);
      if (track.length) from = Math.min(from, track[0].from);
      for (const event of track) to = Math.max(to, event.settleTo ?? event.until ?? event.to);
    }
  }
  for (const person of people) planBlinks(person, floor, from, to, seed);
  return { from, to, participants: Object.fromEntries(members), turns: floor };
}

/**
 * The stretches in which a participant's hands are away from rest, in order:
 * [{ hand, from, to }].
 */
export function handSpans(plan, id) {
  const { l, r } = participantOf(plan, id).hands;
  return [...l, ...r].map(({ hand, from, to }) => ({ hand, from, to })).sort(order);
}

function participantOf(plan, id) {
  if (!Object.hasOwn(plan.participants, id)) throw new RangeError('Unknown participant ' + id);
  return plan.participants[id];
}

// Postures add up, so the next move may begin before the last one ends.
const carried = ['pitch', 'yaw', 'tilt', 'lean', 'twist', 'side', 'x', 'z'];
function sampleCarriage(chain, t) {
  const i = lastAt(chain, t);
  let first = i;
  while (first >= 0 && chain[first].until > t) first--;
  const out = {}, below = chain[first]?.to;
  for (const key of carried) out[key] = below?.[key] ?? 0;
  for (let k = first + 1; k <= i; k++) {
    const { from, until, to } = chain[k], before = chain[k - 1]?.to, w = rise(t, from, until);
    for (const key of carried) out[key] += w * (to[key] - (before?.[key] ?? 0));
  }
  return out;
}

function sampleSwing(swing, t, key) {
  let value = 0;
  for (let i = 0; i < swing.length && swing[i].from < t; i++) {
    value += (swing[i][key] - (swing[i - 1]?.[key] ?? 0)) * rise(t, swing[i].from, swing[i].to);
  }
  return value;
}

function sampleBlink(blinks, t) {
  const b = blinks[lastAt(blinks, t)];
  return b && t < b.to ? b.depth * rise(t, b.from, b.shut) * (1 - rise(t, b.open, b.to)) : 0;
}

function sampleConversationTrack(person, t) {
  let { pitch, yaw, tilt, lean, twist, side, x, z } = sampleCarriage(person.posture, t);
  let brow = 0, furrow = 0, lids = 0, lips = 0, nod = 0;
  for (let i = lastAt(person.emphasis, t); i >= 0; i--) {
    const m = person.emphasis[i];
    if (m.from < t - 1.9) break;
    const w = pulse(t, m.from, m.peak, m.to);
    pitch += w * m.pitch;
    yaw += w * m.yaw;
    tilt += w * m.tilt;
    lean += w * m.lean;
    brow = Math.max(brow, w * m.brow);
    furrow = Math.max(furrow, w * m.knit);
    lips = Math.max(lips, w * (m.lips ?? 0));
  }
  const r = person.responses[lastAt(person.responses, t)], face = {};
  if (r && t < (r.settleTo ?? r.to)) {
    const u = (t - r.from) / (r.to - r.from);
    const reaction = pulse(u, 0, .45, 1);
    const settle = r.settleTo > r.to ? rise(u, 0, .56) * (1 - rise(t, r.to, r.settleTo)) : 0;
    const expression = reaction + .28 * settle * (1 - reaction);
    for (const [key, weight] of Object.entries(r.face)) face[key] = expression * weight;
    if (r.acknowledgment) {
      nod = 5.6 * r.size * reaction;
      brow += .16 * reaction;
    } else if (r.kind === 'agree') {
      nod = sampleSwing(r.swing, t, 'pitch');
      tilt += r.direction * 2.3 * reaction;
      lids += .21 * reaction;
      lean += 2.2 * reaction + .93 * settle;
      z += .006 * settle;
    } else if (r.kind === 'disagree') {
      yaw += sampleSwing(r.swing, t, 'yaw');
      tilt += r.direction * 3.4 * reaction;
      furrow += .52 * pulse(u, 0, .4, 1) + .09 * settle;
      lean -= 2.6 * reaction + 1.12 * settle;
      z -= .008 * settle;
      lids -= .25 * reaction;
    } else {
      tilt += r.direction * r.size * 7.5 * reaction;
      brow += .45 * pulse(u, 0, .36, 1);
      lean += 2.4 * reaction;
    }
  }
  const b = person.breaths[lastAt(person.breaths, t)];
  const breath = b && t < b.to ? b.depth * pulse(t, b.from, b.peak, b.to) : 0;
  const rest = restShare(person, t);
  x += (rest - .5) * .026 * (person.leanSide ?? 1);

  // The chest follows the hands.
  const hands = {};
  for (const [key, sign] of [['l', 1], ['r', -1]]) {
    const span = spanAt(person.hands[key], t);
    if (!span) continue;
    const share = handShare(span, t), pose = sampleHand(span, t), out = share * pose[0], ahead = share * (pose[2] - .45);
    hands[key] = { share, pose };
    lean += 9 * ahead;
    twist += sign * (15 * out - 9 * ahead);
    side -= sign * 5 * share * (pose[1] + .6);
  }
  const g = person.gestures[lastAt(person.gestures, t)], turn = person.turns[lastAt(person.turns, t)];
  return {
    speaking: !!turn && t < turn.to,
    gesture: g && t < g.to ? g : null,
    hands,
    // The shoulders are still coming down when the next gesture starts.
    shrug: person.gestures.reduce((most, { kind, stroke, apex }) => kind !== 'shrug' ? most :
      Math.max(most, person.size * rise(t, stroke - .08, apex) * (1 - rise(t, apex + .22, apex + .8))), 0),
    head: { pitch: clamp(pitch, -13, 15 - .5 * Math.max(0, nod)) + nod, yaw, tilt: clamp(tilt, -11, 11) },
    brows: { expr_brow_raise: clamp(brow, 0, 1), expr_inner_brow_raise: clamp(brow * .72, 0, 1), expr_brow_furrow: furrow },
    lips: { expr_lip_part: lips },
    lids: { expr_upper_lid_raise: Math.max(0, lids), expr_lid_tighten: Math.max(0, -lids) },
    face,
    blink: sampleBlink(person.blinks, t),
    // Beyond a few degrees people would rather step closer than lean on.
    trunk: { lean: lean > 7 ? 7 + .4 * (lean - 7) : lean, twist, side },
    balance: { x, z },
    rest,
    breath,
  };
}

export function sampleConversation(plan, id, t) {
  return sampleConversationTrack(participantOf(plan, id), finiteTime(t));
}
