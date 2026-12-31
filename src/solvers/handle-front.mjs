// A jacket done up or undone over what is worn beneath. Both hands take the hems and bring
// them together. Then one pulls the zip up while the other holds the hem, or both go
// up the front from button to button. The cloth is in front-cloth.mjs.
// Metres at the size of the base and seconds.
import { DEG, vec } from './habit-body.mjs';
import { basis, pinchOf } from './habit-carry.mjs';
import { about, keyed, planHandling, rigid } from './handling.mjs';
import { closingFront } from './front-cloth.mjs';
import { flowing } from './strap-lead.mjs';

const sides = { l: 1, r: -1 };
// The heights of the buttons from the hem up. A button and its hole are at the same one.
function buttonsOf({ sewn, seam, top }) {
  const all = sewn[0].concat(sewn[1] ?? []).filter(({ middle, size }) => Math.abs(middle.x - seam(middle.y).x) < .02 && Math.max(size.x, size.y) > .008 && middle.y < top + .03).map(({ middle }) => middle.y).sort((a, b) => a - b), list = [];
  for (const y of all) if (!list.length || y - list.at(-1) > .03) list.push(y);
  return list;
}

export function planFront(scene, { off = false, hand, start, reach = .8, leave = .8 }) {
  const { human, under } = scene, { bones } = human, front = closingFront(human), { hem, top } = front, chest = bones.spine_03;
  human.setPose(under(start));
  human.root.updateMatrixWorld(true);
  const zip = front.slider.some(list => list.length), pulls = hand === 'left' ? 'l' : 'r', holdsHem = pulls === 'r' ? 'l' : 'r', at = t => t - start - reach;
  const heights = zip ? [] : buttonsOf(front), long = top - hem, share = y => 1 + (y - hem) / long, low = hem + .012;
  // How far the front is done up, and how high each hand is on its edge.
  let T, closing, high;
  if (zip) {
    T = { met: .9, tab: 1.5, up: 1.5 + Math.max(1, 2.6 * long), free: 0 };
    T.free = T.up + .15;
    closing = keyed([[0, 0], [T.met, 1, .8], [T.up, 2, T.up - T.tab]]);
    high = () => low;
  } else {
    const each = .85, first = 1;
    T = { met: first, up: first + each * (heights.length - 1) + .3, free: first + each * (heights.length - 1) + .45 };
    closing = keyed([[0, 0], ...heights.map((y, k) => [first + each * k, share(y + .012), k ? .35 : .9])]);
    high = keyed([[0, heights[0]], ...heights.slice(1).map((y, k) => [first + each * (k + 1) - .4, y, .38])]);
  }
  if (!zip && !heights.length) throw new RangeError('This jacket has neither a zip nor buttons to do up');

  // A place of the front seen from the chest.
  const own = p => chest.worldToLocal(p), figure = v => v.clone().transformDirection(human.root.matrixWorld).transformDirection(chest.matrixWorld.clone().invert());
  const count = 60, last = T.up, table = side => { const list = Array.from({ length: count + 1 }, (_, i) => { const t = last * i / count, y = high(t), s = closing(t); return own(front.worn(front.edge(s, sides[side], y), sides[side], y)); }); return t => { const x = Math.min(count - 1e-6, Math.max(0, t / last * count)), i = Math.floor(x); return list[i].clone().lerp(list[i + 1], x - i); }; };
  const edges = { l: table('l'), r: table('r') };
  // The tab hangs a little out from the slider.
  const tab = t => { const y = front.foot(closing(t)), p = front.seam(y); return own(front.worn(p.setZ(p.z + .016).setY(y + .012), 1, y)); };
  const ahead = figure(vec(0, 0, 1)), left = figure(vec(1, 0, 0));
  // The thumb is in front and to its own side, the finger behind the cloth. `turn` swings the hand about
  // the line between them: palm up at the hem, to the chest higher up and down at the throat.
  const pinched = (side, point, gap) => {
    const inward = left.clone().multiplyScalar(-sides[side]), across = inward.clone().sub(ahead).normalize(), palm = inward.clone().add(ahead).normalize().negate();
    const pinch = pinchOf(human, side, gap), q = basis(across, palm).multiply(pinch.frame.clone().invert());
    return { digits: pinch.values, free(t, turn) { const p = point(at(t)); return about(p, across, sides[side] * turn * DEG).multiply(rigid(p.clone().sub(pinch.middle.clone().applyQuaternion(q)), q)); } };
  };
  const edgeHold = side => pinched(side, t => edges[side](t).addScaledVector(left, .006 * sides[side]).addScaledVector(ahead, .002), .006), tabHold = side => pinched(side, tab, .003);
  const zero = start + reach, common = { reach, way: [0, 0, 0], wide: 110, approach: .02 }, holds = zip ? [
    { ...common, side: holdsHem, from: zero, to: zero + T.tab + .45 * (T.up - T.tab), leave, ...edgeHold(holdsHem) },
    { ...common, side: pulls, from: zero, to: zero + T.met + .1, leave: 0, ...edgeHold(pulls) },
    { ...common, side: pulls, from: zero + T.tab - .05, to: zero + T.free, reach: 0, leave, lift: 0, open: .5, ...tabHold(pulls) },
  ] : ['l', 'r'].map(side => ({ ...common, side, from: zero, to: zero + T.free, leave, ...edgeHold(side) }));

  // The eyes follow the hands down and come up again.
  const bow = flowing(zip ? [[-reach, 0], [0, 26], [T.tab + .2, 26], [T.up, -4], [T.free + leave, 0]] : [[-reach, 0], [0, 26], [T.up, 14], [T.free + leave, 0]]);
  const body = (t, entry) => {
    const [nod] = bow(at(t)), { head = {}, neck = {}, spine = {} } = entry.joints ?? {};
    return { ...entry, joints: { ...entry.joints, neck: { ...neck, pitch: (neck.pitch ?? 0) + .45 * nod }, head: { ...head, pitch: (head.pitch ?? 0) + .55 * nod }, spine: { ...spine, lean: (spine.lean ?? 0) + .12 * Math.max(0, nod) } } };
  };
  const plan = planHandling(scene, { legs: [{ frame: 'spine_03', from: -Infinity, to: Infinity, at: () => rigid(vec(), chest.quaternion.clone().identity()), loose: -Infinity }], holds, body, from: zero, to: zero + T.free, thing: { wear() {}, show() {} } });
  const total = zero + T.free + leave, turned = t => off ? start + total - t : t;
  return {
    ...plan, duration: total, marks: { T, zip, heights },
    pose: (t, entry = under(t)) => { front.lift(); return plan.pose(turned(t), entry); },
    carry(t) { front.at(closing(at(turned(t)))); },
  };
}
