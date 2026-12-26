// Glasses off and on with one hand. Thumb and index finger take the temple just
// behind its hinge, one below and one above. The glasses then go forward along
// their temples, the back lifted so far that the ends come free of the ears, and
// down in front of the chest. On again is the same way back.
import { Matrix4, Quaternion } from 'three';
import { found, nearest } from '../shared/worn-surface.mjs';
import { clamp, DEG, ease, mix, vec } from './habit-body.mjs';
import { carried, keepBefore, pinchOf, pointsOf, takeHold } from './habit-carry.mjs';

// The glasses move this much further once their ends are past the face, in metres.
const BEYOND = .03;
const STEPS = 12;

export function glassesOn(human, touch) {
  const { held } = touch.resolve(touch.anchor('glasses', 'r'), 'r');
  const all = [];
  human.root.traverse(o => { if (o.isMesh && o.parent === held.mesh.parent && o.material.name.startsWith(held.name)) all.push(o); });
  return all;
}

export function planGlasses({ human, touch, under }, { off, hand, start, reach = .8, hold = true, leave = .8 }) {
  const side = hand[0], s = side === 'l' ? 1 : -1, { bones } = human, bone = bones['hand_' + side], name = 'hand_' + side;
  human.setPose(under(start));
  const thing = carried(human, glassesOn(human, touch)), shown = thing.meshes.filter(mesh => human.lod[0].includes(mesh));
  thing.wear();
  const slide = .5, carry = .75, grip = .1, rests = typeof hold === 'number' ? hold : 0;
  // The way off counts from the grip. On the way back the same clock runs down.
  const whole = grip + slide * .62 + carry, contact = off ? start + reach : start + (hold === true ? 0 : reach + rests) + whole;
  const nod = { pitch: 5, tilt: 3, lean: 1, eyes: 0 };
  const posed = under(contact);
  human.setPose({ ...posed, joints: { ...posed.joints, head: { ...posed.joints?.head, pitch: (posed.joints?.head?.pitch ?? 0) + nod.pitch } } });

  // The temple behind the hinge, on the side of the hand.
  const worn = pointsOf(human, shown, 'head'), front = Math.max(...worn.map(p => p.z)), wide = Math.max(...worn.map(p => s * p.x));
  const at = front - .034, slice = worn.filter(p => Math.abs(p.z - at) < .009 && s * p.x > .8 * wide), range = key => [Math.min, Math.max].map(f => f(...slice.map(p => p[key])));
  const [low, high] = range('y'), [inner, outer] = range('x'), point = vec((inner + outer) / 2, (low + high) / 2, at);
  const { parts } = touch.resolve(touch.anchor('temple', side), side), pinch = pinchOf(human, side, high - low - .0004);
  const ways = [];
  for (let tilt = -40; tilt <= 40; tilt += 10) for (let turn = -20; turn <= 100; turn += 10) {
    const across = vec(s * Math.sin(tilt * DEG), Math.cos(tilt * DEG), 0), ahead = vec(-s, 0, 0).addScaledVector(across, s * across.x).normalize().applyAxisAngle(across, s * turn * DEG);
    ways.push({ across, ahead, cost: (tilt / 30) ** 2 + ((turn - 35) / 45) ** 2, tilt, turn });
  }
  const taken = takeHold(human, { side, frame: 'head', point, pinch, ways, parts });

  // Where the glasses are after a share of the way: forward by `z`, up by `y`, and
  // turned about their bridge so that the ends rise by an angle.
  const skin = parts.filter(part => part.kind === 'skin'), bridge = vec(0, point.y, front), behind = worn.filter((p, i) => p.z < front - .02 && i % 7 === 0), back = Math.min(...worn.map(p => p.z));
  const nose = Math.max(...skin.flatMap(part => Array.from(part.vertices, i => part.points[3 * i + 2])));
  const far = nose - back - .02, p = vec(), turned = vec(1, 0, 0);
  const inside = (z, y, pitch) => {
    let sum = 0, most = 0;
    for (const q of behind) {
      p.copy(q).sub(bridge).applyAxisAngle(turned, pitch).add(bridge);
      p.y += y; p.z += z;
      for (const part of skin) if (nearest(part, p.x, p.y, p.z, .02) && found.gap < 0) { sum -= found.gap; most = Math.max(most, -found.gap); }
    }
    return { sum, most };
  };
  const stations = [{ z: 0, y: 0, pitch: 0, ...inside(0, 0, 0) }];
  for (let k = 1; k <= STEPS; k++) {
    const z = far * k / STEPS, last = stations.at(-1);
    let best = null;
    for (let y = 0; y <= .024; y += .004) for (let a = 0; a <= 18; a += 2) {
      const pitch = a * DEG, { sum, most } = inside(z, y, pitch), cost = 900 * sum + 1500 * most + (y / .012) ** 2 + (a / 9) ** 2 + 1.5 * ((y - last.y) / .006) ** 2 + 1.5 * ((pitch - last.pitch) / DEG / 5) ** 2;
      if (!best || cost < best.cost) best = { z, y, pitch, sum, most, cost };
    }
    stations.push(best);
  }
  const along = share => {
    const x = clamp(share) * STEPS, i = Math.min(STEPS - 1, Math.floor(x)), t = x - i, at = k => stations[clamp(k, 0, STEPS)], [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    return Object.fromEntries(['z', 'y', 'pitch'].map(key => {
      const m = .5 * (c[key] - a[key]), n = .5 * (d[key] - b[key]), rise = c[key] - b[key];
      return [key, b[key] + t * (m + t * (3 * rise - 2 * m - n + t * (m + n - 2 * rise)))];
    }));
  };
  const moved = share => {
    const { z, y, pitch } = along(share), turn = new Quaternion().setFromAxisAngle(turned, pitch), over = Math.max(0, share - 1) * far;
    return { turn, shift: bridge.clone().sub(bridge.clone().applyQuaternion(turn)).add(vec(0, y, z + over)) };
  };

  // The grip and the hand that takes it there. The rest of the way is ours.
  const times = off ? { start, reach, hold: grip + .15, leave: slide + carry } : { start: contact - slide - .3, reach: slide + .3, hold: grip, leave };
  const plan = touch.plan({ hand, ...times, place: { ...taken.hand, way: [s * .8, -.1, .6] }, using: { patch: 'index.tip', approach: .02 }, nod }, { pose: under });
  const track = plan.tracks[0], key = { ...track.keys[0], weight: 1 }, { dent, ...firm } = key;
  const wrist = vec(key.position), palm = new Quaternion(...key.quaternion);
  const onWay = share => {
    const { turn, shift } = moved(share), combed = Math.max(0, 1 - 12 * share);
    return { ...firm, ...(dent && combed && { dent: dent.map(part => ({ ...part, share: part.share * combed })) }), position: wrist.clone().applyQuaternion(turn).add(shift).toArray(), quaternion: turn.multiply(palm).toArray() };
  };
  human.setPose(plan.pose(off ? contact : track.release));
  const offset = thing.offset(bone);

  // The hand that keeps them before the chest.
  human.setPose(under(start));
  const holds = pointsOf(human, shown, 'head', 23).map(q => q.applyMatrix4(bones.head.matrixWorld).applyMatrix4(thing.parent.matrixWorld.clone().invert()).applyMatrix4(offset));
  const { parts: chest } = touch.resolve(touch.anchor('sternum', side), side, {}, .4), kept = keepBefore(human, { side, things: holds, digits: key.digits, parts: chest }), keep = { ...kept.spec, weight: 1 };

  const total = off ? contact + whole : contact + grip, end = off ? hold === true ? total : total + rests + leave : track.end;
  // Seconds after the grip on the way off, which the way on runs back through.
  const clock = t => off ? t - contact : contact - t + grip;
  const course = t => {
    const u = clock(t), share = ease(u, grip, grip + slide) * (1 + BEYOND / far), w = ease(u, grip + slide * .62, whole);
    const spec = w < 1 ? onWay(share) : keep;
    return w > 0 && w < 1 ? { ...keep, weight: w, under: spec } : spec;
  };
  // The arm that hangs keeps its fingers closed round the temple.
  const hanging = (from, to) => t => {
    const weight = Math.max(1e-4, from < to ? ease(t, from, to) : 1 - ease(t, to, from));
    return weight < 1 ? { ...keep, weight, shares: { shoulder: 1, forearm: 1, wrist: 1, fingers: 1 / weight } } : keep;
  };
  const raising = hanging(start, start + reach), lowering = hanging(end, total + rests);
  const hands = t => {
    if (off) return t < contact ? null : t < total || hold === true ? course(t) : lowering(t);
    if (t > contact) return null;
    return hold === true || t >= contact - whole ? course(t) : raising(t);
  };
  // The lids half close as the frame goes past the eyes.
  const blink = t => { const u = clock(t); return .75 * (ease(u, grip - .06, grip + .08) - ease(u, grip + .2, grip + .42)); };
  const inHand = t => off ? t >= contact : t < contact;
  return {
    duration: Math.max(end, plan.duration), tracks: plan.tracks, inHand,
    pose(t, entry = under(t)) {
      const met = plan.pose(t, entry), spec = hands(t), shut = blink(t), out = shut > 0 ? { ...met, morphs: { ...met.morphs, blink: Math.max(met.morphs?.blink ?? 0, shut) } } : met;
      return spec ? { ...out, hands: { ...out.hands, [name]: spec } } : out;
    },
    carry(t) { inHand(t) ? thing.hold(bone, offset) : thing.wear(); },
    marks: { contact, whole, total, stations, taken, kept },
  };
}
