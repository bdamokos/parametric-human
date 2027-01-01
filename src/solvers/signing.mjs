// Finger-spelling and signs. A pack says for every letter which part of one
// hand meets which part of the other, or where a hand stands in front of the
// body, and how it is shaped. createSigner solves these contacts on the
// figure's own hands and joins them into fluent movement. The plan is a pure
// function of time.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { nearestHand } from '../shared/hand-library.mjs';
import { handSkin, overlap, poseSkin } from '../shared/hand-contact.mjs';
import { handModel, namedAngles } from '../shared/hand-model.mjs';
import { expectOptions } from '../shared/options.mjs';
import { finish as finished } from '../shared/pose-grid.mjs';
import { inSpareTime, stopped } from '../shared/spare-time.mjs';
import { readSignShape } from '../shared/sign-shapes.mjs';
import { surfaceOf } from '../shared/worn-surface.mjs';
import { createChannelMixer } from './channel-mixer.mjs';
import { planHandTransition } from './hand-transition.mjs';
import { planHandshape } from './handshapes.mjs';
import { drift, free, roomOf, roomOn, swayed } from './sign-life.mjs';
import { claimSpeech, planSpeech, sampleViseme } from './speech.mjs';
import { readSpeech } from './speech-input.mjs';
import { createTouch } from './touch.mjs';
import { meet, sink } from './touch-settle.mjs';

const { max, min, hypot } = Math;
const jerk = u => { u = max(0, min(1, u)); return u * u * u * (10 - 15 * u + 6 * u * u); };
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const turn = (a, b, t) => new Quaternion().fromArray(a).slerp(new Quaternion().fromArray(b), t).toArray();
const smooth = u => { u = max(0, min(1, u)); return u * u * (3 - 2 * u); };
const words = { left: 'right', right: 'left' };
const nodes = 5, farthest = .09, widest = .14;
const bow = t => 16 * (t * (1 - t)) ** 2;

// A signer's mouth has to be read, so it always moves in full.
const spoken = { jaw: 1.15, lips: 1.15, slow: 1 };

// Seconds in which one face gives way to the next.
const fade = .22;

// Fastest that a hand moves from one place to the next, in metres a second.
// A turn swings the fingers round the wrist, as far as `lever` for each radian.
const speed = 1.6, lever = .1;

// The base hand gets ready in this share of the time. Turning over shows its
// other side at once, so it takes longer over a turn: `overturn` for each radian.
const early = .9, overturn = .17;

// Fingers are ready in this share of the time that the hand takes. No joint of
// them turns faster than `nimble`, in radians a second, unless a high rate asks
// for it. A way between two shapes is `peak` times as fast in the middle.
const ready = .9, nimble = 12, peak = 1.78;

// What the face adds to a sign.
const brows = { raise: { expr_brow_raise: .8, expr_inner_brow_raise: .4 }, furrow: { expr_brow_furrow: .85 } };
const browsOf = name => {
  if (!(name in brows)) throw new RangeError(`Unknown brows ${name}. Expected one of ${Object.keys(brows).join(', ')}`);
  return brows[name];
};
const soundsOf = (words, { ipa, language }) => readSpeech(words, ipa ? { format: 'ipa' } : { format: 'text', language });
// Sounds of a few words, each fitted between two seconds. They keep their own
// pace unless the hands need longer, up to `most` times as long.
function saying(parts, most = 1.8) {
  const all = [];
  for (const { sounds, start: wished, end } of parts) {
    const start = max(wished, (all.at(-1)?.end ?? -Infinity) + .04), from = sounds[0].start, scale = max(1, min(most, (end - start) / (sounds.at(-1).end - from)));
    all.push(...sounds.map(sound => ({ ...sound, start: start + scale * (sound.start - from), end: start + scale * (sound.end - from) })));
  }
  return all.length ? planSpeech(all, { effort: spoken }) : null;
}
// Where a plan starts, and the pose under it.
const timing = ['pose', 'start', 'raise', 'lower'];

// Give the hands, the mouth, the brows, the head and the eyes to a plan while it
// needs them. `at` is the second of the scene at which the plan starts.
export function claimSigning(mixer, plan, { layer = 'signs', at = 0, ...options } = {}) {
  const claims = plan.cues.map(cue => mixer.claim(layer, { ...cue, at: at + cue.at, until: at + cue.until, ...options }));
  return { claims, frame: t => plan.signs(t - at), release: (t, how) => claims.forEach(claim => claim.release(t, how)) };
}

export function createSigner(figure, pack, { dominant = 'right', touch = createTouch(figure), ...others } = {}) {
  expectOptions(others, ['dominant', 'touch'], 'option');
  if (!(dominant in words)) throw new RangeError('Expected left or right as the dominant hand');
  const { skeleton } = figure, hands = { strong: dominant, weak: words[dominant] }, bone = { strong: 'hand_' + dominant[0], weak: 'hand_' + words[dominant][0] };
  const shapes = new Map(), known = new Map(), ways = new Map(), apart = new WeakMap(), rests = {}, detours = new Map();

  function shapeOf(role, name) {
    const key = role + ' ' + (typeof name === 'string' ? name : JSON.stringify(name));
    if (!shapes.has(key)) {
      const spec = typeof name === 'string' ? pack.shapes[name] : name;
      if (!spec) throw new RangeError('Unknown handshape ' + name);
      const model = handModel(skeleton, hands[role]), like = nearestHand(model, ({ family }) => pack.angles?.[family]?.[name]);
      const wanted = readSignShape(spec), plan = planHandshape(skeleton, hands[role], wanted, like ? { near: pack.angles[like.family][name] } : { tries: 3 });
      shapes.set(key, { key, angles: namedAngles(plan.model, plan.values), values: plan.values, press: wanted.press, lead: wanted.lead ?? [], contacts: wanted.contacts, brief: true });
    }
    return shapes.get(key);
  }
  // The fingers of a hand that has nothing to say.
  function loose(role) {
    if (!shapes.has(role)) shapes.set(role, { key: role, values: planHandshape(skeleton, hands[role], 'relaxed').values, brief: true });
    return shapes.get(role);
  }
  // What the touch solver is asked for.
  function asking(role, spec) {
    const { shape, place, space, patch = 'palm', shift, by, stop, ...how } = spec, own = shapeOf(role, shape);
    const where = space ? { before: 'sternum', distance: space[2], at: [space[0], space[1]] } : place;
    const using = { patch, room: .008, press: .0008, turn: space ? 10 : 8, ...how, angles: own.angles, ...(!how.palm && { axis: model => new Vector3(0, 1, 0).applyQuaternion(model.digits[patch.split('.')[0]]?.slice(-3)[2].q ?? model.hinges[0].q) }) };
    if (patch === 'palm' && !how.palm) using.axis = model => model.palm.along;
    return { own, touch: { hand: hands[role], place: where, using, nod: false, ...(shift && { offset: shift }) } };
  }

  // Solve the stations of one hand on top of an entry each. `shift` moves the
  // contact over the skin, `by` takes the hand off it: metres to the hand's own
  // side, up and forward. Stations on a hand that keeps still are one stroke.
  function* solve(role, specs, under) {
    const strokes = [], where = ({ by, stop, ...spec }) => JSON.stringify(spec);
    specs.forEach((spec, i) => {
      const entry = under(i), last = strokes.at(-1);
      if (last?.entry !== entry) strokes.push({ entry, touches: [spec], specs: [spec] });
      else {
        last.specs.push(spec);
        if (where(last.touches.at(-1)) !== where(spec)) last.touches.push(spec);
      }
    });
    const keys = [];
    for (const { entry, touches, specs } of strokes) {
      const asked = touches.map(spec => asking(role, spec)), solved = yield* touch.stroking(asked.map(({ touch }) => touch), { pose: entry, rounds: touches[0].space ? 1 : 2 });
      keys.push(...specs.map(spec => {
        const i = touches.findIndex(touch => where(touch) === where(spec)), one = solved[i];
        one.spec.joints = one.joints;
        const key = { spec: one.spec, up: one.way.toArray(), shape: asked[i].own, reached: one.reached, solved: one, role, asked: spec };
        return spec.by ? away(role, key, spec) : key;
      }));
    }
    return keys;
  }

  function away(role, key, asked) {
    const chest = skeleton.getBoneByName('spine_03'), frame = skeleton.getBoneByName(key.spec.frame), s = hands[role] === 'left' ? 1 : -1, [x, y, z] = asked.by;
    figure.setPose(key.solved.pose);
    const rest = new Quaternion().setFromRotationMatrix(new Matrix4().copy(skeleton.boneInverses[skeleton.bones.indexOf(chest)]).invert());
    const move = new Vector3(s * x, y, z).applyQuaternion(rest.invert()).multiplyScalar(figure.root.scale.x);
    const shifted = ({ frame, position }) => {
      const bone = skeleton.getBoneByName(frame), to = chest.localToWorld(move.clone()).sub(chest.localToWorld(new Vector3()));
      return bone.worldToLocal(bone.localToWorld(new Vector3(...position)).add(to)).toArray();
    };
    const { dent, follow, ...spec } = key.spec;
    spec.position = shifted(spec);
    if (spec.still) spec.still = { ...spec.still, position: shifted({ ...spec.still, frame: 'spine_03' }) };
    const pose = { ...key.solved.pose, hands: { ...key.solved.pose.hands, [bone[role]]: spec } };
    figure.setPose(pose);
    spec.joints = touch.joints(hands[role]);
    return { ...key, spec, asked, solved: { ...key.solved, pose, spec } };
  }

  // The stations of a posture: one for a still one, several along a path.
  // `head` is how the head is turned meanwhile.
  function* posture(name, item, head) {
    const id = name + (head ? JSON.stringify(head) : '');
    if (known.has(id)) return known.get(id);
    const steps = ({ path = [], ...start }) => { const { by, stop, shift, ...first } = start; return [start, ...path.map(step => ({ ...first, ...step }))]; };
    const bare = head ? { joints: { head } } : {}, weak = item.weak && (yield* solve('weak', steps(item.weak), () => bare)), under = i => weak ? weak[min(i, weak.length - 1)].solved.pose : bare;
    const strong = yield* solve('strong', steps(item.strong), under);
    const result = { name, item, weak, strong, rooms: rooms(weak, strong), rises: weak?.length === 1 && strong.length > 1 ? clear(strong) : [], reached: [...(weak ?? []), ...strong].every(key => key.reached) };
    known.set(id, result);
    return result;
  }

  // What each hand may move while the posture is held, at its first and its last
  // station. Fingers that the other hand touches at any of them keep still.
  const aloft = ({ spec }) => spec.frame === 'spine_03', onHand = ({ spec }) => spec.frame === bone.weak;
  function rooms(weak, strong) {
    const skins = Object.fromEntries(Object.entries(hands).map(([role, side]) => [role, handSkin(skeleton, side)]));
    const own = (role, key, near) => roomOf(skins[role], key.spec.digits, key.shape.contacts).map((share, i) => share * (near?.[i >> 1] ?? 1));
    const meets = strong.map(key => aloft(key) || key.asked.by ? null : roomOn(skins.strong, key, weak && onHand(key) ? skins.weak : null, weak?.[0].spec.digits));
    const ends = (role, keys, near) => [keys[0], keys.at(-1)].map((key, i) => {
      const { turn, pivot } = near(i) ?? free;
      return { room: own(role, key, near(i)?.own), turn, pivot };
    });
    const touched = meets.reduce((least, now) => now?.other ? now.other.map((share, i) => min(share, least?.[i] ?? 1)) : least, null);
    return {
      strong: ends('strong', strong, i => meets.at(-i)),
      weak: weak && ends('weak', weak, () => touched && { own: touched, turn: 0, pivot: [0, 0, 0] }),
      // Both hands sway with the arms unless one of them is on the body.
      sways: [...weak ?? [], ...strong].every(key => aloft(key) || weak && onHand(key)) ? 1 : 0,
    };
  }

  // Finger angles between two stations that end exactly on both, at an even
  // share of the time: a way between two shapes starts and stops softly itself.
  function wayOf(role, a, b) {
    const key = a.shape.key + '>' + b.shape.key;
    if (!ways.has(key)) ways.set(key, planHandTransition(skeleton, hands[role], a.shape, b.shape, { brief: true }));
    return ways.get(key);
  }
  // Letters touch, and that moves their fingers a little from the bare shapes. Where
  // this brings two fingers into each other on the way, the letters get a way of their own.
  function fingers(role, a, b) {
    if (a.shape === b.shape) return { length: 0, at: u => mix(a.spec.digits, b.spec.digits, jerk(u)) };
    if (!apart.has(a)) apart.set(a, new Map());
    const found = apart.get(a);
    if (!found.has(b)) {
      const between = way => {
        const from = way.at(0), to = way.at(1), last = b.spec?.digits ?? to;
        return { length: way.length, at: u => { const now = way.at(u), s = jerk(u); return now.map((x, i) => x + (1 - s) * (a.spec.digits[i] - from[i]) + s * (last[i] - to[i])); } };
      };
      const skin = handSkin(skeleton, hands[role]), depth = values => overlap(skin, values).digits, looks = ({ length }) => max(32, min(128, Math.ceil(60 * length)));
      // A finger may pass another within two degrees, so a long way is looked at more often.
      const deepest = way => max(...Array.from({ length: looks(way) - 1 }, (_, i) => depth(way.at((i + 1) / looks(way)))));
      let way = between(wayOf(role, a, b));
      const deep = deepest(way);
      if (deep > max(depth(way.at(0)), depth(way.at(1))) + .0005) {
        const own = between(planHandTransition(skeleton, hands[role], { ...a.shape, values: a.spec.digits }, { ...b.shape, values: Float64Array.from(way.at(1)) }, { brief: true }));
        if (deepest(own) < deep) way = own;
      }
      found.set(b, way);
    }
    return found.get(b);
  }

  // Where a station lies in a frame that two stations share.
  const seen = (key, frame) => key.spec.frame === frame ? key.spec : { ...key.spec, ...key.spec.still, frame: 'spine_03', ...(key.spec.follow && { follow: { ...key.spec.follow, frame: key.spec.frame } }), ...(key.spec.dent && { dent: key.spec.dent.map(dent => ({ ...dent, frame: key.spec.frame })) }) };
  const upIn = (key, frame) => {
    if (key.spec.frame === frame) return new Vector3(...key.up);
    const from = new Quaternion(...key.spec.quaternion), to = new Quaternion(...key.spec.still.quaternion);
    return new Vector3(...key.up).applyQuaternion(from.invert()).applyQuaternion(to);
  };

  // Metres off the straight way at a point of it, through nodes with even spaces. It
  // starts and ends at rest, or the hand jolts as it leaves a letter.
  const straight = () => Array.from({ length: nodes }, () => [0, 0, 0]);
  function around(detour, u) {
    const x = max(0, min(1, u)) * (nodes + 1), i = min(nodes, Math.floor(x)), t = x - i, [p, q, r, w] = [i - 2, i - 1, i, i + 1].map(k => detour[k] ?? [0, 0, 0]);
    return q.map((value, k) => {
      const m = i ? .5 * (r[k] - p[k]) : 0, n = i < nodes ? .5 * (w[k] - value) : 0, d = r[k] - value;
      return value + t * (m + t * (3 * d - 2 * m - n + t * (m + n - 2 * d)));
    });
  }

  // Two stations on a hand share its frame, unless that hand turns over between
  // them so that the way is shorter in front of the chest.
  function shared(a, b) {
    if (a.spec.frame !== b.spec.frame) return 'spine_03';
    const way = frame => {
      const [from, to] = [a, b].map(key => seen(key, frame));
      return hypot(...from.position.map((x, i) => x - to.position[i])) + lever * new Quaternion(...from.quaternion).angleTo(new Quaternion(...to.quaternion));
    };
    return a.spec.still && b.spec.still && way('spine_03') < .7 * way(a.spec.frame) ? 'spine_03' : a.spec.frame;
  }

  // One hand on its way between two stations.
  function travel(role, a, b, height) {
    const frame = shared(a, b), from = seen(a, frame), to = seen(b, frame);
    const leave = upIn(a, frame), arrive = upIn(b, frame), { at: digits } = fingers(role, a, b), detour = straight();
    const distance = hypot(...from.position.map((x, i) => x - to.position[i]));
    return {
      a, b, frame, detour, leave, arrive, distance, height,
      at(u) {
        const s = jerk(u), swing = role === 'weak' ? smooth(u) : s, hump = 4 * s * (1 - s), out = height * hump * 1.5 * (1 - s), into = height * hump * 1.5 * s;
        // Fingers lead: they are ready a little before the hand arrives.
        const round = around(detour, u);
        const position = mix(from.position, to.position, s).map((value, k) => value + out * leave.getComponent(k) + into * arrive.getComponent(k) + round[k]);
        const near = u < .5 ? from : to, share = max(0, 1 - min(s, 1 - s) / .04);
        const spec = { ...near, frame, position, quaternion: turn(from.quaternion, to.quaternion, swing), digits: Array.from(digits(min(1, u / ready))), weight: 1, joints: from.joints.map((q, i) => turn(q, to.joints[i], swing)) };
        // The wrist follows the arm and meets the exact place at both ends.
        spec.turned = 1 - smooth(min(s, 1 - s) / .2);
        if (from.trunk?.length === to.trunk?.length && from.trunk) spec.trunk = from.trunk.map((bar, i) => mix(bar, to.trunk[i], s));
        delete spec.dent;
        delete spec.follow;
        if (share && near.dent) spec.dent = near.dent.map(dent => ({ ...dent, share }));
        if (share && near.follow) spec.follow = { ...near.follow, share };
        if (frame === 'spine_03') delete spec.still;
        else if (a.spec.still && b.spec.still) spec.still = { position: mix(a.spec.still.position, b.spec.still.position, s), quaternion: turn(a.spec.still.quaternion, b.spec.still.quaternion, s) };
        return spec;
      },
    };
  }

  // Along the stations of a movement, in contact all the way.
  // A station with `stop` ends a stretch: the hand comes to rest there.
  function stretches(stations, rises) {
    const ends = stations.flatMap((key, i) => i && (key.asked.stop || i === stations.length - 1) ? [i] : []), one = stations.every(({ spec }) => spec.frame === stations[0].spec.frame);
    return ends.map((end, k) => glide(stations.slice(ends[k - 1] ?? 0, end + 1), i => rises[(ends[k - 1] ?? 0) + i], one));
  }

  function stroke(stations, rises) {
    const parts = stretches(stations, rises);
    if (parts.length === 1) return parts[0].at;
    // A short stretch takes less time, though not in proportion.
    const shares = parts.map(part => part.length ** .5), total = shares.reduce((a, b) => a + b);
    return u => {
      let x = u * total, k = 0;
      while (k < parts.length - 1 && x > shares[k]) x -= shares[k++];
      return parts[k].at(min(1, x / shares[k]));
    };
  }

  function glide(stations, rise, one) {
    const line = stations.map(key => one ? key.spec : seen(key, 'spine_03')), length = [0];
    for (let i = 1; i < line.length; i++) length.push(length[i - 1] + max(1e-6, hypot(...line[i].position.map((x, k) => x - line[i - 1].position[k]))));
    // Part `t` of the way from one station to the next.
    const between = (n, t) => {
      const [p, q, r, w] = [n - 1, n, n + 1, n + 2].map(k => line[max(0, min(line.length - 1, k))]);
      const curve = field => q[field].map((value, k) => {
        const m = .5 * (r[field][k] - p[field][k]), n = .5 * (w[field][k] - value), d = r[field][k] - value;
        return value + t * (m + t * (3 * d - 2 * m - n + t * (m + n - 2 * d)));
      });
      const spec = { ...q, position: curve('position'), digits: curve('digits'), quaternion: turn(q.quaternion, r.quaternion, t), joints: q.joints.map((from, i) => turn(from, r.joints[i], t)) };
      if (q.still && r.still) spec.still = { position: mix(q.still.position, r.still.position, t), quaternion: turn(q.still.quaternion, r.still.quaternion, t) };
      const presses = (dents = [], part) => part > 0 ? dents.map(dent => ({ ...dent, share: part * dent.share })) : [];
      spec.dent = [...presses(q.dent, 1 - t), ...presses(r.dent, t)];
      if (!q.follow !== !r.follow) spec.follow = q.follow ? { ...q.follow, share: 1 - t } : { ...r.follow, share: t };
      const high = rise(n);
      if (high) {
        const up = new Vector3(...stations[n].up).lerp(new Vector3(...stations[n + 1].up), t).normalize();
        spec.position = spec.position.map((value, c) => value + high * bow(t) * up.getComponent(c));
      }
      return spec;
    };
    const at = u => {
      const x = jerk(u) * length.at(-1);
      let i = 1;
      while (i < line.length - 1 && length[i] < x) i++;
      return between(i - 1, min(1, (x - length[i - 1]) / (length[i] - length[i - 1])));
    };
    return { at, between, stations, length: max(.01, length.at(-1)) };
  }

  // Skin that rises between two stations lifts the hand on its way over it.
  function clear(stations) {
    const rises = stations.slice(1).map(() => 0), { at: { parts } } = stations[0].solved, skin = handSkin(skeleton, hands.strong);
    let i = 0;
    for (const { between, stations: own } of stretches(stations, rises)) for (let n = 0; n < own.length - 1; n++, i++) {
      if (own[n].asked.by || own[n + 1].asked.by || own[n].spec.frame !== own[n + 1].spec.frame) continue;
      parts.out = own[n].solved.way.clone().add(own[n + 1].solved.way).normalize();
      for (let pass = 0; pass < 4; pass++) {
        let more = 0;
        for (const t of [.15, .3, .4, .5, .6, .7, .85]) {
          const { position, quaternion, digits } = between(n, t);
          poseSkin(skin, digits);
          const { depth } = sink(skin, parts, { p: new Vector3(...position), q: new Quaternion(...quaternion) });
          if (depth > .0006) more = max(more, depth / bow(t));
        }
        if (!more) break;
        rises[i] = min(.02, rises[i] + more);
      }
    }
    return rises;
  }

  // items: postures in a row with { reach, hold } in seconds.
  const timeFor = (a, b, turned = 0, arm = lever) => 1.875 * (a.distanceTo(b) + arm * turned) / speed;
  function* course(items, { pose = {}, start = 0, raise, lower, lift = .02, pace = 1, mouths = () => null, faces = () => [] } = {}) {
    const under = typeof pose === 'function' ? pose : () => pose, tracks = { strong: [], weak: [] }, stations = [];
    let t = start;
    // The hands come up from where they are and go back there.
    if (raise === undefined || lower === undefined) {
      figure.setPose(under(start));
      figure.root.updateMatrixWorld(true);
      const chest = figure.bones.spine_03, rest = role => chest.worldToLocal(figure.bones[bone[role]].getWorldPosition(new Vector3()));
      const [up, down] = [items[0], items.at(-1)].map(({ posture }, i) => max(...['strong', 'weak'].filter(role => posture[role]).map(role => timeFor(rest(role), new Vector3(...seen(posture[role].at(-i), 'spine_03').position)))));
      raise ??= max(.85, 1.3 * up);
      lower ??= max(.85, 1.2 * down);
    }
    // The ways of the fingers, one at a time: a new one takes a while.
    for (let i = 1; i < items.length; i++) for (const role of ['strong', 'weak']) {
      const [a, b] = [items[i - 1].posture[role], items[i].posture[role]];
      if (!a || !b) continue;
      fingers(role, a.at(-1), b[0]);
      yield;
    }
    items.forEach(({ posture: now, hold: still, reach, pause = 0, label, slid = false }, i) => {
      const before = stations.at(-1);
      let travelTime = i ? reach : raise;
      if (before) {
        // A long way takes longer than the beat.
        travelTime = max(reach, ...['strong', 'weak'].map(role => {
          const [a, b] = [before.posture, now].map(({ [role]: keys }, i) => keys && seen(keys.at(i - 1), 'spine_03'));
          if (!a || !b) return 0;
          const shaped = peak * fingers(role, before.posture[role].at(-1), now[role][0]).length / (ready * nimble * pace);
          return max(shaped, timeFor(new Vector3(...a.position), new Vector3(...b.position), new Quaternion(...a.quaternion).angleTo(new Quaternion(...b.quaternion)), role === 'weak' ? overturn : lever)) / (role === 'weak' ? early : 1);
        })) + pause;
      }
      const at = t + travelTime;
      stations.push({ label, posture: now, start: at, end: at + still, slid });
      t = at + still;
    });
    const end = t + lower;
    for (const role of ['strong', 'weak']) {
      const own = stations.filter(station => station.posture[role]);
      own.forEach((station, i) => {
        const keys = station.posture[role], next = own[i + 1], upTo = next ? stations[stations.indexOf(next) - 1] : null;
        tracks[role].push({ from: station.start, to: station.end, at: keys.length > 1 ? stroke(keys, station.posture.rises) : () => keys[0].spec, keys, rooms: station.posture.rooms });
        if (!next) return;
        const target = next.posture[role][0], still = role === 'weak' && keys.at(-1) === target, leaves = max(station.end, upTo.end - (upTo === station ? 0 : upTo.end - station.end));
        if (still) tracks.weak.push({ from: station.end, to: next.start, at: () => keys.at(-1).spec, keys: [keys.at(-1)], rooms: station.posture.rooms, next: next.posture.rooms });
        else {
          // Meanwhile the other hand keeps away.
          const turns = next.posture.weak && upTo.posture.weak && next.posture.weak[0] !== upTo.posture.weak.at(-1), until = role === 'weak' ? leaves + early * (next.start - leaves) : next.start;
          const way = travel(role, keys.at(-1), target, role === 'weak' || next.slid ? 0 : lift + (turns ? .03 + (upTo.posture.item.lift ?? 0) : 0));
          tracks[role].push({ from: leaves, to: until, at: way.at, way, keys: [keys.at(-1), target], rooms: station.posture.rooms, next: next.posture.rooms });
        }
      });
    }
    // The base hand comes up with the first posture and leaves with the last.
    const first = stations[0], last = stations.at(-1);
    const alone = (from, to, key, frame) => ({ from, to, end: true, way: { a: key, b: key, frame, leave: upIn(key, frame), arrive: upIn(key, frame), detour: straight() } });
    const arrives = alone(start, first.start, first.posture.strong[0], first.posture.strong[0].spec.frame), leaves = alone(last.end, end, last.posture.strong.at(-1), 'spine_03');
    // Then the fingers let go of the last letter, as soon as they are off what they touch.
    const lets = Object.fromEntries(Object.entries(tracks).filter(([, track]) => track.length).map(([role, track]) => {
      const key = track.at(-1).keys.at(-1), touches = tracks.weak.length || key.asked.place && !key.asked.by, { at: open } = fingers(role, key, rests[role] ??= { shape: loose(role) });
      return [role, u => open(max(0, min(1, (u - (touches ? .3 : .04)) / .6)))];
    }));
    // The hand that comes to lie on top goes up first.
    const waits = upIn(first.posture.strong[0], 'spine_03').y > .5 ? .16 : 0;
    function handAt(role, time) {
      const track = tracks[role];
      if (!track.length || time <= start || time >= end) return null;
      if (time < first.start || time < track[0].from) {
        const from = role === 'strong' ? arrives.from : track[0].from > first.start ? max(start, track[0].from - raise) : start + waits * (first.start - start);
        const until = track[0].from, w = jerk((time - from) / (until - from) / .92);
        if (!(w > 1e-9)) return null;
        const spec = track[0].at(0), away = track[0].keys[0].up, h = .05 * (1 - jerk(((time - from) / (until - from) - .35) / .65));
        const { dent, ...rest } = spec, round = role === 'strong' ? around(arrives.way.detour, (time - from) / (until - from)) : [0, 0, 0];
        return { ...(h > 1e-4 ? rest : spec), weight: w, position: spec.position.map((x, k) => x + (role === 'strong' ? h : 0) * away[k] + round[k]) };
      }
      const done = max(track.at(-1).to, last.end);
      if (time > done) {
        // The hand that lies lower goes first. The strong one no longer follows the other.
        const u = (time - done) / (end - done), key = track.at(-1).keys.at(-1), stays = (role === 'strong') === leaves.way.leave.y > .5 ? .16 : .04, w = 1 - jerk((u - stays) / (1 - stays));
        if (!(w > 1e-9)) return null;
        const spec = { ...(role === 'strong' ? seen(key, 'spine_03') : key.spec), weight: w, digits: lets[role](u) }, held = 1 - smooth(u / .1), h = role === 'strong' ? .06 * jerk(u / .5) : 0;
        if (spec.dent) spec.dent = spec.dent.map(dent => ({ ...dent, share: held * dent.share }));
        if (spec.follow) spec.follow = { ...spec.follow, share: held };
        const away = leaves.way.leave, round = around(leaves.way.detour, u);
        return role === 'strong' ? { ...spec, position: spec.position.map((x, k) => x + h * away.getComponent(k) + round[k]) } : spec;
      }
      const part = track.findLast(part => time >= part.from) ?? track[0];
      return part.at(part.to > part.from ? max(0, min(1, (time - part.from) / (part.to - part.from))) : 0);
    }
    // The same with the small movement of a living hand. It fades where the hand
    // sets out for the next letter and comes back as it gets there.
    const standing = stations.flatMap(({ posture: { strong, weak } }) => [...weak ?? [], ...strong].map(key => seen(key, 'spine_03').position)), centre = [0, 1, 2].map(k => standing.reduce((sum, at) => sum + at[k], 0) / standing.length);
    function living(role, time) {
      const spec = handAt(role, time), track = tracks[role];
      if (!spec) return spec;
      const done = max(track.at(-1).to, last.end), over = time > done, part = over ? track.at(-1) : track.findLast(part => time >= part.from) ?? track[0];
      const u = over ? (time - done) / (end - done) : max(0, min(1, (time - part.from) / max(1e-6, part.to - part.from))), { rooms, next } = part;
      const ends = next ? [rooms[role][1], next[role][0]] : rooms[role], moves = next || part.keys.length > 1, late = over || moves && u > .5;
      const share = over ? 1 - smooth(u / .25) : moves ? smooth((Math.abs(u - .5) - .2) / .3) : 1, { room, turn, pivot } = ends[late ? 1 : 0];
      const alive = drift(handModel(skeleton, hands[role]), spec, time, { room: room.map(x => share * x), turn: share * turn, pivot }, role === 'strong' ? 0 : 50);
      const sways = next ? rooms.sways + (next.sways - rooms.sways) * smooth(u) : rooms.sways;
      if (spec.frame === 'spine_03') Object.assign(alive, swayed(alive, time, centre, sways));
      if (spec.still) alive.still = swayed(spec.still, time, centre, sways);
      return alive;
    }
    const said = mouths(stations), shown = faces(stations), cues = [{ channels: tracks.weak.length ? ['hand_l', 'hand_r'] : [bone.strong], at: start, until: end, fadeIn: 0, fadeOut: 0 }];
    const cue = (channels, from, until, more) => cues.push({ channels, at: max(start, from), until, ...more });
    if (said) claimSpeech({ claim: (_, claim) => cues.push({ ...claim, at: max(start, claim.at) }) }, said, { pause: .5, fadeIn: .2, fadeOut: .3 });
    // A face lasts from one sign to the next, so brows stay up all through a question.
    shown.forEach((face, i) => { if (shown[i + 1]?.from - face.to < .8) face.to = shown[i + 1].from; });
    const channelsOf = ({ morphs, head, eyes, gaze }) => [...Object.keys(morphs), ...head ? ['head'] : [], ...eyes || gaze ? ['gaze'] : []];
    for (const name of new Set(shown.flatMap(channelsOf))) {
      const spans = [];
      for (const face of shown) if (channelsOf(face).includes(name)) spans.at(-1)?.to === face.from ? spans.at(-1).to = face.to : spans.push({ from: face.from, to: face.to });
      for (const { from, to } of spans) cue([name], from, to + fade, { fadeIn: name === 'gaze' ? .15 : 0, fadeOut: name === 'gaze' ? .15 : 0, ...(name === 'head' && { mode: 'add' }) });
    }
    const sum = (into, from, w) => { for (const [key, value] of Object.entries(from ?? {})) into[key] = (into[key] ?? 0) + w * value; };
    const handsAt = (time, at = handAt) => {
      const strong = at('strong', time), weak = at('weak', time);
      return { ...(weak && { [bone.weak]: weak }), ...(strong && { [bone.strong]: strong }) };
    };
    // What the plan itself moves, and everything on top of a pose.
    function signs(time) {
      const frame = { hands: handsAt(time, living), morphs: {}, joints: {}, ...(said && sampleViseme(said, time)) };
      let looks = 0;
      for (const { from, to, morphs, head, eyes, gaze } of shown) {
        const w = smooth((time - from) / fade) * (1 - smooth((time - to) / fade));
        if (!w) continue;
        sum(frame.morphs, morphs, w);
        if (head) sum(frame.joints.head ??= {}, head, w);
        if (eyes) sum(frame.eyes ??= {}, eyes, w);
        if (gaze) frame.gaze = mix(frame.gaze ?? gaze, gaze, w / (looks += w));
      }
      return frame;
    }
    const mixer = createChannelMixer({ layers: { signs: {} } }), plan = { duration: end, stations, tracks, cues, signs, pose: (time, entry = under(time)) => mixer.mix(time, entry, { signs }) };
    claimSigning(mixer, plan);
    // Look at every way to and between the letters and lead the hand round the other.
    for (const part of [arrives, ...tracks.strong, leaves]) if (part.way) {
      const base = [part.from, part.to].map(time => handAt('weak', time)?.position), id = JSON.stringify([part.end && part.to - part.from, part.way.a.spec.position, part.way.b.spec.position, part.way.height, base]);
      if (!detours.has(id)) detours.set(id, yield* steer(part, time => ({ ...under(time), hands: handsAt(time) })));
      detours.get(id).forEach((node, i) => { part.way.detour[i] = node; });
    }
    return plan;
  }

  // The drawn skin rests meanwhile.
  function* steer(part, poseAt) {
    const drawn = figure.lod[0].filter(({ geometry }) => geometry.userData.rounded), work = lead(part, poseAt);
    for (;;) {
      const were = drawn.map(({ userData }) => userData.stillness);
      for (const { userData } of drawn) userData.stillness = Infinity;
      let step;
      try {
        step = work.next();
      } finally {
        drawn.forEach(({ userData }, i) => were[i] === undefined ? delete userData.stillness : userData.stillness = were[i]);
      }
      if (step.done) return step.value;
      yield;
    }
  }
  function* lead({ from, to, way, end }, poseAt) {
    // Against the other hand, or the body where the way starts or ends on it.
    const place = poseAt(.5 * (from + to)).hands[bone.weak] ? 'palm' : [way.b, way.a].find(({ asked }) => asked.place)?.asked.place;
    if (!place) return way.detour;
    const n = new Vector3(), toFrame = new Quaternion(), up = new Vector3();
    // Looks for every node. A hand on a long way passes a finger in a moment.
    let per = end ? 8 : 4, last = per * (nodes + 1) - 1, looks = 0, stands, room = farthest;
    // The skin of the base hand is read once for every shape that it takes.
    const grounds = new Map(), skin = handSkin(skeleton, hands.strong), base = handSkin(skeleton, hands.weak), at = { p: new Vector3(), q: new Quaternion() }, m = new Matrix4();
    function ground(weak) {
      if (!weak) return grounds.get('') ?? grounds.set('', touch.measure(hands.strong, place, way.b.solved.way).now).get('');
      const values = base.model.measure(), id = Array.from(values, x => x.toFixed(2)).join();
      if (!grounds.has(id)) {
        poseSkin(base, values);
        grounds.set(id, { bone: bone.weak, parts: Object.assign([surfaceOf(base.posed.slice(), base.flat ??= base.faces.flat())], { closed: true, out: way.b.solved.way }) });
      }
      return grounds.get(id);
    }
    // How deep the hand is in the other at a part of the way. `n` leads out.
    function* look(u) {
      // Take a breath now and then. The figure may have moved meanwhile.
      if (!(++looks % 8)) yield;
      const entry = poseAt(from + (to - from) * u);
      if (stands && figure.state === stands) figure.reach(entry.hands, false);
      else {
        figure.setPose(entry);
        stands = figure.state;
      }
      const now = ground(entry.hands[bone.weak]);
      m.copy(figure.bones[now.bone].matrixWorld).invert().multiply(figure.bones[bone.strong].matrixWorld).decompose(at.p, at.q, up);
      poseSkin(skin, skin.model.measure());
      let depth = 0;
      n.set(0, 0, 0);
      meet(skin, now.parts, at, .0015, (part, gap, normal) => {
        depth = max(depth, .0015 - gap);
        n.addScaledVector(normal, .0015 - gap);
      });
      // From the space of the other hand to that of the way.
      if (n.lengthSq()) n.normalize();
      if (way.frame !== now.bone) {
        figure.bones[now.bone].getWorldQuaternion(toFrame);
        n.applyQuaternion(toFrame).applyQuaternion(figure.bones[way.frame].getWorldQuaternion(toFrame).invert());
      }
      return depth;
    }
    const set = detour => detour.forEach((node, i) => { way.detour[i] = node; }), taken = () => way.detour.map(node => [...node]);
    // Push the way out of the other hand wherever it is in it.
    function* push(passes) {
      let check = Array.from({ length: last }, (_, k) => k);
      for (let pass = 0; pass < passes && check.length; pass++) {
        const next = new Set();
        for (const k of check) {
          const u = (k + 1) / (last + 1), s = jerk(u), depth = yield* look(u);
          if (depth < .0022) continue;
          // Fingers deep in each other point every way: leave them as the hand came.
          n.addScaledVector(up.copy(way.leave).lerp(way.arrive, s).normalize(), depth > .004 ? 1 : .3).normalize();
          const i = (k + 1) / per - 1, near = Number.isInteger(i) ? [[i - 1, .5], [i, 1], [i + 1, .5]] : [[Math.floor(i), .8], [Math.ceil(i), .8]];
          for (const [node, share] of near) if (way.detour[node]) {
            const moved = way.detour[node].map((x, c) => x + share * (depth + .001) * n.getComponent(c));
            way.detour[node] = moved.map(x => x * min(1, room / hypot(...moved)));
            for (let around = per * node; around <= per * (node + 2) - 2; around++) next.add(around);
          }
        }
        check = [...next].sort((a, b) => a - b);
      }
      return check.length;
    }
    // Metres that the way bends, and those that it goes through, as far as `most`.
    const node = i => way.detour[i] ?? [0, 0, 0], bends = () => straight().reduce((sum, _, i) => sum + hypot(...node(i).map((x, c) => x - .5 * (node(i - 1)[c] + node(i + 1)[c]))), 0);
    const steps = Array.from({ length: last >> 1 }, (_, i) => 2 * i + 1).sort((a, b) => Math.abs(a - last / 2) - Math.abs(b - last / 2));
    function* price(most) {
      let cost = bends();
      for (const step of steps) if (cost < most) cost += 20 * 4 / per * max(0, (yield* look((step + 1) / (last + 1))) - .0022);
      return cost;
    }
    const stuck = yield* push(6);
    // A finger may slip through a finger between two looks.
    function* finish() {
      if (!end) {
        per *= 2;
        last = per * (nodes + 1) - 1;
        yield* push(4);
      }
      return taken();
    }
    if (!stuck && bends() < .06) return yield* finish();
    // A way that winds or gets stuck: one even bow to a side may be better,
    // round the edge of the hand when it leads from its back to its palm.
    const across = way.arrive.clone().sub(way.leave), sides = [];
    if (across.length() < .7) {
      const first = way.leave.clone().add(way.arrive).normalize(), second = new Vector3(0, 1, 0).addScaledVector(first, -first.y).normalize(), third = first.clone().cross(second);
      sides.push(first, ...[second, third, second.clone().negate(), third.clone().negate()].map(side => side.add(first).normalize()));
    }
    else {
      across.normalize();
      const first = new Vector3(0, 1, 0).addScaledVector(across, -across.y).normalize(), second = across.clone().cross(first);
      for (let i = 0; i < 6; i++) sides.push(first.clone().multiplyScalar(Math.cos(i * Math.PI / 3)).addScaledVector(second, Math.sin(i * Math.PI / 3)));
    }
    let best = { detour: taken(), cost: yield* price(Infinity) };
    // From the palm of a hand to its back it often takes a wide bow to pass all fingers.
    for (const highs of [[.04, .07, .1], [widest]]) {
      let even = null;
      for (const high of highs) for (const side of sides) {
        set([.6, .95, 1, .95, .6].map(share => side.toArray().map(x => x * share * high)));
        const cost = yield* price(even?.cost ?? Infinity);
        if (cost < (even?.cost ?? Infinity)) even = { detour: taken(), cost };
      }
      set(even.detour);
      yield* push(5);
      const cost = yield* price(best.cost);
      if (cost < best.cost) best = { detour: taken(), cost };
      set(best.detour);
      if (best.cost - bends() < .02) break;
      room = widest;
    }
    return yield* finish();
  }

  // Letters of a word, longest first, so that a pack may have signs for groups.
  function letters(text) {
    const list = [], all = Object.keys(pack.letters).sort((a, b) => b.length - a.length), input = text.toLocaleUpperCase(pack.locale).normalize('NFC');
    for (let i = 0; i < input.length;) {
      const found = all.find(letter => input.startsWith(letter, i)) ?? all.find(letter => input[i].normalize('NFD')[0] === letter);
      if (found) list.push(found);
      else if (/[\s-]/.test(input[i])) list.push(' ');
      else throw new RangeError(`No letter for ${input[i]} in ${pack.name}`);
      i += found && input.startsWith(found, i) ? found.length : 1;
    }
    return list;
  }

  // The same letter a little to the side.
  const aside = ({ strong, ...entry }, by) => {
    const move = step => step.space ? { ...step, space: step.space.map((x, i) => x + by[i]) } : step;
    return { ...entry, strong: { ...move(strong), ...(strong.path && { path: strong.path.map(move) }) } };
  };

  // rate: letters a second. A moving letter takes the time of its movement.
  // mouth: what the lips say, { language } or { ipa } with a word for a word, or
  // false. The word is said once, from the first letter on.
  function* spelling(text, { rate = 2.4, holdShare = .32, gap = .35, mouth = pack.mouth ?? false, ...options } = {}) {
    expectOptions(options, ['rate', 'holdShare', 'gap', 'mouth', ...timing], 'option');
    if (!(rate > 0 && rate <= 8)) throw new RangeError('Expected a rate of up to 8 letters a second');
    const items = [], beat = 1 / rate;
    let pause = 0, word = 0;
    for (const letter of letters(text)) {
      if (letter === ' ') { pause = gap; word += items.length ? 1 : 0; continue; }
      const entry = pack.letters[letter], again = items.at(-1)?.label === letter;
      // A second equal letter: touch again, or move the hand a little sideways.
      const slid = again && !!pack.slide && !entry.weak && !items.at(-1).slid, now = yield* slid ? posture(letter + ' again', aside(entry, pack.slide)) : posture(letter, entry);
      const still = max(entry.time ? entry.time / max(1, rate / 2.4) : 0, beat * (again ? .4 : holdShare));
      items.push({ label: letter, slid, posture: now, hold: still, reach: beat * (1 - holdShare), pause, word });
      pause = 0;
    }
    if (!items.length) throw new RangeError('Nothing to spell');
    // Each word as sounds, once with its own length and then fitted to the hands.
    const say = !mouth ? [] : (mouth.ipa ?? text).trim().split(/\s+/).map(part => soundsOf(part, mouth));
    const mouths = stations => saying(say.flatMap((sounds, i) => {
      const own = stations.filter((_, k) => items[k].word === i);
      return own.length && sounds.length ? [{ sounds, start: own[0].start, end: own.at(-1).end }] : [];
    }));
    return yield* course(items, { lift: .012 + .012 * min(1, 2.4 / rate), pace: max(1, rate / 2.4), mouths, ...options });
  }

  // A pack turns head and eyes to the hand's own side.
  const own = turned => turned && Object.fromEntries(Object.entries(turned).map(([name, value]) => [name, name !== 'pitch' && dominant === 'right' ? -value : value]));

  // items: names of signs, { sign, mouth, brows, head, eyes, gaze } and
  // { pause } in seconds. `mouth` is { ipa } or { text, language } for what the
  // lips say, or { gesture } with expression targets.
  function* signing(list, { rate = 1, ...options } = {}) {
    expectOptions(options, ['rate', ...timing], 'option');
    if (!(rate > 0 && rate <= 3)) throw new RangeError('Expected a rate of up to 3');
    const items = [], cues = [];
    let pause = 0;
    for (const raw of [list].flat()) {
      const item = typeof raw === 'string' ? { sign: raw } : raw;
      expectOptions(item, ['sign', 'pause', 'mouth', 'brows', 'head', 'eyes', 'gaze'], 'part of a sign');
      if (item.pause !== undefined) { pause += item.pause; continue; }
      const entry = pack.signs?.[item.sign];
      if (!entry) throw new RangeError(`No sign ${item.sign} in ${pack.name}`);
      const { mouth, brows, head, eyes, gaze } = { ...entry, head: own(entry.head), eyes: own(entry.eyes), ...item };
      cues.push({ mouth, head, eyes, gaze, morphs: { ...(brows && browsOf(brows)), ...mouth?.gesture } });
      items.push({ label: item.sign, posture: yield* posture('sign ' + item.sign, entry, head), hold: entry.time / rate, reach: .36 / rate, pause });
      pause = 0;
    }
    if (!items.length) throw new RangeError('Nothing to sign');
    return yield* course(items, { lift: .02, pace: max(1, rate),
      mouths: stations => saying(stations.flatMap(({ start, end }, i) => {
        const { mouth } = cues[i];
        return mouth?.ipa || mouth?.text ? [{ sounds: soundsOf(mouth.ipa ?? mouth.text, mouth), start: start - .1, end: end + .1 }] : [];
      })),
      faces: stations => stations.map(({ start, end }, i) => ({ from: start - fade, to: end + .05, ...cues[i] })), ...options });
  }

  // The same plan, made between frames. The figure keeps the pose that it has.
  const between = work => (what, { budget = 10, signal, wait, ...options } = {}) => inSpareTime(work(what, options), { budget, signal, wait, turn(go) {
    const pose = figure.state?.pose ?? {};
    go();
    figure.setPose(pose);
  } }).then(plan => {
    if (plan === stopped) throw signal.reason;
    return plan;
  });

  return {
    spell: (text, options) => finished(spelling(text, options)), sign: (items, options) => finished(signing(items, options)),
    prepareSpelling: between(spelling), prepareSigning: between(signing),
    posture: name => finished(posture(name, pack.letters[name])), pack, touch, hands,
  };
}
