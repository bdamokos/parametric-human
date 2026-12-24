import { conversationEase, finiteTime, lastAt, turnTiming, unit } from './conversation-timing.mjs';
import { planFacialExpression, sampleFacialExpression } from './facial-expression.mjs';

const KINDS = new Set(['beat', 'present', 'point', 'count', 'shrug']);
const REPLIES = new Set(['agree', 'disagree', 'neutral', 'none']);
const SIDES = ['l', 'r'];
const other = side => side === 'l' ? 'r' : 'l';
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const order = (a, b) => a.from - b.from;
const claspLead = .65, claspReturn = .74;
export const conversationLookahead = 1.42;

function randomOf(...keys) {
  let state = 2166136261;
  for (const char of JSON.stringify(keys)) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let n = Math.imul(state ^ state >>> 15, 1 | state);
    n ^= n + Math.imul(n ^ n >>> 7, 61 | n);
    return ((n ^ n >>> 14) >>> 0) / 4294967296;
  };
}

const rise = (t, from, peak) => conversationEase((t - from) / (peak - from));
const pulse = (t, from, peak, to) => t < peak ? rise(t, from, peak) : 1 - rise(t, peak, to);

function point(value) {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
    throw new TypeError('Expected a world point as three numbers');
  }
  return value.slice();
}

function participant(input, seed) {
  const { id, eye, mark, occupied = [], countFrom = 'thumb', rest } = input;
  if (typeof id !== 'string' || !id) throw new TypeError('Expected a participant id');
  if (!occupied.every(side => SIDES.includes(side))) throw new RangeError('Expected occupied sides l or r');
  if (!['thumb', 'index', 'pinky'].includes(countFrom)) throw new RangeError('Unknown finger counting style');
  const random = randomOf(seed, id, 'style');
  const hand = input.hand ?? (random() < .85 ? 'r' : 'l');
  const rate = input.rate ?? 11 + 10 * random(), size = input.size ?? .76 + .46 * random();
  const responsive = unit(input.responsive ?? .48 + .34 * random(), 'Responsiveness');
  if (!SIDES.includes(hand)) throw new RangeError('Expected preferred hand l or r');
  if (!Number.isFinite(rate) || rate < 0 || rate > 45) throw new RangeError('Gesture rate must be in [0, 45]');
  if (!Number.isFinite(size) || size < 0 || size > 1.5) throw new RangeError('Gesture size must be in [0, 1.5]');
  if (rest !== undefined && !['hanging', 'clasped'].includes(rest)) throw new RangeError('Unknown hand rest');
  const clasped = Number(!occupied.length && (rest === undefined ? random() < .41 : rest === 'clasped'));
  let root;
  if (mark !== undefined) {
    const { x, z, y, yaw } = mark;
    if (![x, z, y ?? 0, yaw ?? 0].every(Number.isFinite)) throw new TypeError('Expected a finite stage mark');
    root = { x, z, y, yaw };
  }
  return {
    id, eye: eye === undefined ? undefined : point(eye), root, hand, occupied: [...occupied], countFrom, rate, size, responsive, clasped,
    turns: [], gestures: [], emphasis: [], responses: [], breaths: [], looks: [], rests: [],
  };
}

function stage(person, floor, members, opening, front) {
  const { root, id } = person;
  const exchange = floor.find(turn => (turn.speaker === id && turn.addressee) || turn.addressee === id);
  const partner = members.get(exchange?.speaker === id ? exchange.addressee : exchange?.speaker)?.root;
  if (!root) return;
  if (!partner) {
    root.yaw ??= front;
    return;
  }
  const x = partner.x - root.x, z = partner.z - root.z, towards = Math.atan2(x, z);
  if (Math.hypot(x, z) < 1e-6) throw new RangeError('Conversation marks must leave space between people');
  if (root.yaw === undefined) {
    const amount = (Math.PI - opening) * .5, choose = Math.sign(Math.sin(front - towards)) || 1;
    root.yaw = towards + amount * choose;
  }
  person.leanSide = Math.sin(towards - root.yaw);
}

function readCue(cue, turn, at) {
  const { kind, hand, style, count } = cue, t = at + finiteTime(cue.t);
  if (!KINDS.has(kind)) throw new RangeError('Unknown conversation gesture ' + kind);
  if (hand !== undefined && !SIDES.includes(hand)) throw new RangeError('Expected cue hand l or r');
  if (t < turn.from || t > turn.to) throw new RangeError('Gesture cue falls outside its turn');
  if (kind === 'count' && !(Number.isInteger(count) && count >= 1 && count <= 5)) throw new RangeError('Expected a finger count from 1 to 5');
  if (style !== undefined && (kind !== 'point' || !['index', 'open'].includes(style))) throw new RangeError('Unknown pointing style');
  return { kind, t, hand, style, count, target: kind === 'point' ? point(cue.target) : undefined };
}

function readTurn(input, members) {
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

function shapeGesture(person, cue, random) {
  const { kind, t, strength = 1, count, style, target } = cue;
  const prefer = cue.hand ?? person.hand;
  const hand = !person.occupied.includes(prefer) ? prefer : !person.occupied.includes(other(prefer)) ? other(prefer) : null;
  if (!hand && kind !== 'shrug') return null;
  const beat = kind === 'beat', point = kind === 'point';
  const apex = t - .008 - .033 * random();
  const stroke = apex - (.115 + .075 * random());
  const from = stroke - (.255 + .145 * random());
  const hold = beat ? .035 + .065 * random() : .16 + .17 * random();
  const release = apex + hold, to = release + (point ? .46 : .34) + .17 * random();
  const size = person.size * (.72 + .26 * random() + .2 * strength);
  const swivel = random() - .5, height = random() - .5, sweep = random() - .5;
  return {
    kind, hand: kind === 'shrug' ? null : hand, style, target, from, stroke, apex, release, to, accent: t,
    ...(point && { lookFrom: from - .16, bodyFrom: from - .08 }),
    ...(kind === 'count' && { counts: [{ count, at: apex }] }),
    size, swivel, height, sweep, compact: random() < .36,
  };
}

function gesturesFor(person, turn, seed) {
  let next = turn.from, last = person.gestures.at(-1);
  const intensity = turn.accents.reduce((high, accent) => Math.max(high, accent.strength), 0);
  const handsQuiet = intensity < .71 && randomOf(seed, person.id, turn.from, 'still hands')() < .58;
  const cadence = 60 / Math.max(1, person.rate);
  const freeAccents = handsQuiet || !person.rate || !person.size ? [] : turn.accents.filter(({ t }) =>
    !turn.cues.some(intent => intent.t >= t - .68 && intent.t <= t + .26));
  const candidates = [
    ...freeAccents.map(accent => ({ ...accent, automatic: true })),
    ...turn.cues,
  ].sort((a, b) => a.t - b.t || Number(!!a.automatic) - Number(!!b.automatic));
  for (const cue of candidates) {
    const random = randomOf(seed, person.id, cue.t, cue.automatic ? 'accent' : cue.kind);
    const { automatic, t, strength } = cue;
    if (automatic && (t < next || t < turn.from + .15 && strength < .65)) continue;
    if (automatic && strength < .4 && random() > .36) continue;

    const type = automatic ? { ...cue, kind: cue.nuclear && random() < .41 ? 'present' : 'beat',
      hand: random() < .14 ? other(person.hand) : person.hand } : cue;
    const gesture = shapeGesture(person, type, random);
    if (!gesture) continue;
    if (last?.kind === 'count' && gesture.kind === 'count' && last.hand === gesture.hand &&
        gesture.apex > last.counts.at(-1).at && gesture.apex - last.counts.at(-1).at <= 1.1) {
      last.counts.push(gesture.counts[0]);
      last.release = gesture.release;
      last.to = gesture.to;
      continue;
    }

    if (last && last.to > gesture.from) {
      if (automatic) continue;
      const apex = last.echo?.apex ?? last.counts?.at(-1).at ?? last.apex;
      if (gesture.stroke - apex < .14) throw new RangeError('Give consecutive gesture cues more time');
      // Release the previous cue before preparing the next. Both keep their
      // stroke times. The wrist crosses its rest pose once in this interval.
      const join = apex + (gesture.stroke - apex) * .55;
      last.release = Math.min(last.release, apex + (join - apex) * .3);
      last.to = join;
      gesture.from = Math.max(gesture.from, join);
    }
    if (automatic && gesture.kind !== 'point' && random() < .67) {
      const accent = turn.accents.find(beat => beat.phrase === cue.phrase &&
        beat.t >= t + .29 && beat.t < t + .65 && beat.strength >= .60);
      if (accent && !turn.cues.some(intent => Math.abs(intent.t - accent.t) < .57)) {
        const apex = accent.t - .015 - .017 * random(), stroke = apex - .10 - .03 * random();
        gesture.echo = { from: gesture.apex + .065, stroke, apex, accent: accent.t };
        gesture.to += apex - gesture.apex;
        gesture.release += apex - gesture.apex;
      }
    }
    const broad = gesture.kind === 'present' || gesture.kind === 'beat' && cue.nuclear && strength > .74;
    if (automatic && broad && !person.occupied.length && gesture.size > .83 && random() < .53) {
      gesture.support = { hand: other(gesture.hand), size: gesture.size * (.36 + .20 * random()) };
    }
    const gap = cadence * (.44 + .90 * random());
    if (automatic) {
      // Save this arm movement for a much stronger accent that would compete
      // for its preparation or recovery. Both still receive head and brow beats.
      const competingUntil = Math.max(t + gap, t + .7 * cadence, gesture.to + .58);
      const first = lastAt(freeAccents, t, 't') + 1, end = lastAt(freeAccents, competingUntil, 't') + 1;
      if (freeAccents.slice(first, end).some(accent => accent.strength >= .68 && accent.strength > strength + .18)) continue;
    }
    person.gestures.push(gesture);
    last = gesture;
    next = t + gap;
  }
}

function planSpeaker(person, turn, seed) {
  const random = randomOf(seed, person.id, turn.from, 'delivery');
  gesturesFor(person, turn, seed);
  turn.posture = {
    from: turn.from - .38 - .16 * random(), to: turn.to + .34 + .24 * random(),
    peak: turn.from + Math.min(.60, .54 * (turn.to - turn.from)),
    lean: 2 + 3.2 * random(), side: person.leanSide ?? (random() - .5),
  };
  for (const beat of turn.accents) {
    const strength = beat.strength * (.62 + .5 * random()) * (.6 + .4 * person.size);
    const peak = beat.t - .015;
    person.emphasis.push({ from: peak - .10 - .11 * random(), peak, to: peak + .18 + .17 * random(),
      pitch: (random() < .26 ? -3.2 : 5.2) * strength,
      tilt: (random() - .5) * 4 * strength,
      brow: (beat.nuclear ? .63 : .32) * strength });
  }

  const previous = person.turns[person.turns.indexOf(turn) - 1];
  for (let i = 0; i < turn.phrases.length; i++) {
    const { from, to } = turn.phrases[i], endBefore = turn.phrases[i - 1]?.to ?? previous?.to ?? -Infinity;
    if (from - endBefore < .33 || (i > 0 && from - endBefore < .54)) continue;
    const lead = .31 + .19 * random() + .10 * Math.min(1, (to - from) / 3);
    const before = Math.max(endBefore + .025, from - lead);
    person.breaths.push({ from: before, peak: from - .035, to: Math.min(to, from + 1.24),
      depth: .60 + .36 * Math.min(1, (to - from) / 3) });
  }

  if (!turn.addressee) return;
  const aim = turn.addressee;
  // Think away briefly, attend through the line, and return to the
  // addressee by the final voiced syllable.
  const finalLook = Math.max(turn.from, turn.to - .42 - .17 * random());
  person.looks.push({ from: turn.from - .08, to: turn.to + .34, person: aim, priority: 2 });
  if (finalLook - turn.from > .49 && random() < .73) {
    person.looks.push({ from: turn.from - .05, to: Math.min(finalLook, turn.from + .25 + .22 * random()),
      person: aim, aside: (random() < .5 ? -1 : 1) * (12 + 15 * random()), down: 4 + 8 * random(), priority: 3 });
  }
  for (let i = 0; i < turn.phrases.length - 1; i++) {
    const { to } = turn.phrases[i];
    if (to < turn.from + .76 || to > finalLook - .45 || random() > .4) continue;
    person.looks.push({ from: to - .14, to: to + .25 + .08 * random(), person: aim,
      aside: (random() < .5 ? -1 : 1) * (10 + 13 * random()), down: 3 + 7 * random(), priority: 3 });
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

  let last = person.responses.at(-1)?.to ?? -Infinity;
  for (let i = 0; i < phrases.length; i++) {
    const phrase = phrases[i], final = i === phrases.length - 1;
    const acknowledgment = scriptedStance && !final;
    const gap = final ? Infinity : phrases[i + 1].from - phrase.to;
    const directed = turn.addressee === person.id;
    if (!final && gap < .16) continue;
    if ((!reply || !final) && random() > person.responsive * (directed ? 1 : .65)) continue;
    const from = phrase.to + .028 + .074 * random();
    const kind = final && reply ? reply : random() < .68 && !acknowledgment ? 'agree' : 'neutral';
    const duration = acknowledgment ? .48 + .16 * random()
      : kind === 'disagree' ? .61 + .22 * random() : .35 + .21 * random();
    const to = from + duration;
    // Leave room for an authored answer, even if an earlier clause also
    // offered a natural place for an acknowledgment.
    if (reply && !final && to + .68 > turn.to) continue;
    const before = own[lastAt(own, from)], after = own[lastAt(own, from) + 1];
    if (from - last < .68 || from < turn.from + .38 || before?.to > from || after?.from < to + .08) continue;
    const direction = random() < .5 ? -1 : 1;
    const emotion = kind === 'agree' ? 'warm_affection' : kind === 'disagree' ? 'skeptical_scrutiny' : 'curious_quirk';
    const intensity = acknowledgment ? .38 : kind === 'agree' ? .61 : .67;
    const expression = planFacialExpression({ emotion, intensity }, seed + ':' + person.id + ':' + from);
    const { expressions } = sampleFacialExpression(expression, 2.4);
    const channels = acknowledgment ? /brow_raise|lid/ : /brow|lid|smile|lip_press|dimpler/;
    const face = Object.fromEntries(Object.entries(expressions).filter(([key, weight]) =>
      weight > 0 && channels.test(key)));
    const closing = final && scriptedStance;
    const response = { from, to, kind, direction, size: .82 + .36 * random(),
      double: kind === 'agree' && random() < .28, face, ...acknowledgment && { acknowledgment } };
    if (closing) {
      const linger = 1.18 + .44 * randomOf(seed, person.id, from, 'settle')();
      response.settleTo = Math.max(to, Math.min(to + linger, nextTurn, (after?.from ?? Infinity) - .08));
    }
    person.responses.push(response);
    last = to;
    if (closing) {
      person.looks.push({ from, to: Math.max(to + .09, response.settleTo), person: speaker, priority: 1 });
    } else if (kind === 'neutral' && !acknowledgment) {
      person.looks.push({ from: from + .10, to: to + .11, person: speaker,
        aside: direction * (10 + 9 * random()), down: 5 + 6 * random(), priority: 1 });
    }
  }
}

function planRests(person, floor, seed) {
  if (person.occupied.length) return;
  let value = person.clasped, free = -Infinity;
  for (const turn of [...floor].sort((a, b) => a.to - b.to)) {
    const random = randomOf(seed, person.id, turn.to, 'rest');
    const pause = .18 + .21 * random(), ready = random(), length = .76 + .31 * random();
    const from = turn.to + pause + (person.id === turn.speaker ? 0 : .54 + .12 * random());
    if (from < free || ready > .52) continue;
    const to = from + length;
    person.rests.push({ from, to, before: value, after: 1 - value });
    value = 1 - value;
    free = to + .78;
  }
}

/** Plan a finite dialogue. The plan is plain data with absolute scene times. */
export function planConversation({ participants, turns, seed = 0, opening = 110, front = 0 }) {
  if (!participants?.length || !turns?.length) throw new RangeError('Expected conversation participants and turns');
  if (!Number.isFinite(front) || !Number.isFinite(opening) || opening < 90 || opening > 180) {
    throw new RangeError('Expected a finite stage front and an opening in [90, 180] degrees');
  }
  const members = new Map(participants.map(input => [input.id, participant(input, seed)]));
  if (members.size !== participants.length) throw new RangeError('Duplicate participant id');
  const floor = turns.map(input => readTurn(input, members)).sort(order);
  for (const person of members.values()) {
    stage(person, floor, members, opening * Math.PI / 180, front);
    person.turns.sort(order);
    let last = -Infinity;
    for (const turn of person.turns) {
      if (turn.from < last) throw new RangeError('A person cannot speak two turns at the same time');
      planSpeaker(person, turn, seed);
      last = turn.to;
    }
  }
  for (const [i, turn] of floor.entries()) for (const person of members.values()) {
    if (person.id !== turn.speaker) listen(person, turn, seed, floor[i + 1]?.from ?? Infinity);
  }
  let from = floor[0].from, to = Math.max(...floor.map(turn => turn.to));
  for (const person of members.values()) {
    planRests(person, floor, seed);
    for (const g of person.gestures) {
      if (g.kind === 'point') {
        if (restTarget(person, g.from - claspLead) || restTarget(person, g.from)) {
          g.lookFrom = g.from - claspLead - .12;
          g.bodyFrom = g.from - claspLead - .05;
        }
        person.looks.push({ from: g.lookFrom, to: g.release + .17, target: g.target, priority: 4 });
      }
      if (g.hand && !person.occupied.length) {
        from = Math.min(from, g.from - claspLead);
        to = Math.max(to, g.to + claspReturn);
      }
    }
    for (const track of [person.gestures, person.emphasis, person.responses, person.breaths, person.looks, person.rests,
      person.turns.map(turn => turn.posture)]) {
      track.sort(order);
      if (track.length) {
        from = Math.min(from, track[0].from);
        for (const event of track) to = Math.max(to, event.settleTo ?? event.to);
      }
    }
  }
  return { from, to, participants: Object.fromEntries(members), turns: floor };
}

function sampleGesture(person, t) {
  const g = person.gestures[lastAt(person.gestures, t)];
  if (!g || t >= g.to) return null;
  const active = t < g.stroke ? rise(t, g.from, g.stroke) : 1 - rise(t, g.release, g.to);
  let stroke = rise(t, g.stroke, g.apex);
  if (g.echo && t >= g.echo.from) {
    stroke -= .63 * (rise(t, g.echo.from, g.echo.stroke) - rise(t, g.echo.stroke, g.echo.apex));
  }
  let count;
  if (g.counts) {
    const n = Math.max(0, lastAt(g.counts, t + .13, 'at'));
    const next = g.counts[n], previous = g.counts[n - 1];
    const lift = ({ at }) => pulse(t, at - .115, at, at + .145);
    count = { from: previous?.count ?? 0, to: next.count, weight: rise(t, next.at - .13, next.at),
      beat: Math.max(lift(next), previous ? lift(previous) : 0) };
  }
  return { ...g, active, extension: stroke * (1 - rise(t, g.release, g.to)), count };
}

function restTarget(person, t) {
  const change = person.rests[lastAt(person.rests, t)];
  return change ? change.before + (change.after - change.before) * rise(t, change.from, change.to) : person.clasped;
}

function sampleRest(person, t) {
  const clasp = restTarget(person, t);
  if (!clasp) return 0;
  let release = 0;
  for (let i = lastAt(person.gestures, t + claspLead); i >= 0; i--) {
    const gesture = person.gestures[i];
    if (t >= gesture.to + claspReturn) break;
    if (!gesture.hand) continue;
    const before = rise(t, gesture.from - claspLead, gesture.from);
    const after = 1 - rise(t, gesture.to + .09, gesture.to + claspReturn);
    release = Math.max(release, before * after);
  }
  return Math.min(clasp, 1 - release);
}

function sampleConversationTrack(person, t) {
  let pitch = 0, yaw = 0, tilt = 0, brow = 0, furrow = 0, lids = 0;
  let lean = 0, twist = 0, side = 0, x = 0, z = 0;
  for (let i = lastAt(person.emphasis, t); i >= 0; i--) {
    const m = person.emphasis[i];
    if (m.from < t - .58) break;
    const w = pulse(t, m.from, m.peak, m.to);
    pitch += w * m.pitch;
    tilt += w * m.tilt;
    brow = Math.max(brow, w * m.brow);
  }
  const r = person.responses[lastAt(person.responses, t)], face = {};
  if (r && t < (r.settleTo ?? r.to)) {
    const u = (t - r.from) / (r.to - r.from);
    const reaction = pulse(u, 0, .56, 1);
    const settle = r.settleTo > r.to ? rise(u, 0, .56) * (1 - rise(t, r.to, r.settleTo)) : 0;
    const expression = reaction + .28 * settle * (1 - reaction);
    for (const [key, weight] of Object.entries(r.face)) face[key] = expression * weight;
    if (r.acknowledgment) {
      pitch += 2.1 * r.size * reaction;
      brow += .13 * reaction;
    } else if (r.kind === 'agree') {
      const down = (r.double ? .33 : .43) + (r.settleTo === undefined ? 0 : .04);
      pitch += r.size * (10.4 * pulse(u, 0, down, r.double ? .63 : 1)
        + (r.double ? 5.5 * pulse(u, .55, .74, 1) : 0));
      const acknowledge = pulse(u, 0, .52, 1);
      tilt += r.direction * 2.3 * acknowledge;
      lids += .21 * acknowledge;
      lean += 2.5 * acknowledge + .93 * settle;
      z += .006 * settle;
    } else if (r.kind === 'disagree') {
      const strength = r.settleTo === undefined ? 1 : 1.23;
      yaw += r.direction * r.size * strength * (12.2 * pulse(u, 0, .27, .61) - 10.1 * pulse(u, .39, .70, 1));
      const resist = pulse(u, 0, .55, 1);
      tilt += r.direction * 4.7 * resist;
      furrow += .52 * pulse(u, 0, .40, 1) + .09 * settle;
      lean -= 3.2 * resist + 1.12 * settle;
      z -= .008 * settle;
      lids -= .25 * resist;
    } else {
      tilt += r.direction * r.size * 5.5 * pulse(u, 0, .53, 1);
      brow += .27 * pulse(u, 0, .42, 1);
      lean += 1.7 * pulse(u, 0, .64, 1);
    }
  }
  const b = person.breaths[lastAt(person.breaths, t)];
  const breath = b && t < b.to ? b.depth * pulse(t, b.from, b.peak, b.to) : 0;
  const rest = sampleRest(person, t);
  x += (rest - .5) * .026 * (person.leanSide ?? 1);
  const n = lastAt(person.turns, t), turn = person.turns[n];
  for (let i = Math.max(0, n - 1); i <= n + 1 && i < person.turns.length; i++) {
    const line = person.turns[i], posture = line.posture;
    if (t <= posture.from || t >= posture.to) continue;
    const floor = rise(t, posture.from, posture.peak) * (1 - rise(t, Math.max(line.to - .16, posture.peak), posture.to));
    const active = lastAt(line.phrases, t + .12);
    let phraseEnergy = 0;
    for (let j = Math.max(0, active - 1); j <= active; j++) {
      const { from, to } = line.phrases[j];
      phraseEnergy = Math.max(phraseEnergy, pulse(t, from - .12, from + .32 * (to - from), to + .12));
    }
    lean += floor * (posture.lean + 1.5 * phraseEnergy);
    twist += (5 + 2.2 * phraseEnergy) * floor * posture.side;
    side -= 2 * floor * posture.side;
    x += .048 * floor * posture.side;
    z += .019 * floor;
  }
  return {
    speaking: !!turn && t < turn.to,
    gesture: sampleGesture(person, t),
    head: { pitch: clamp(pitch, -11, 12), yaw, tilt: clamp(tilt, -8, 8) },
    brows: { expr_brow_raise: clamp(brow, 0, 1), expr_inner_brow_raise: clamp(brow * .72, 0, 1), expr_brow_furrow: furrow },
    lids: { expr_upper_lid_raise: Math.max(0, lids), expr_lid_tighten: Math.max(0, -lids) },
    face,
    trunk: { lean, twist, side },
    balance: { x, z },
    rest,
    breath,
  };
}

export function sampleConversation(plan, id, t) {
  if (!Object.hasOwn(plan.participants, id)) throw new RangeError('Unknown participant ' + id);
  return sampleConversationTrack(plan.participants[id], finiteTime(t));
}
