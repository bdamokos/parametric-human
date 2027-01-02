// A thumb hooked in a front pocket or behind the edge of the waistband. The
// palm and the fingers stay outside, on the cloth below it. The place is worked
// out in the pattern, as for a hand in a pocket.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { FINGERS, anglesOf } from '../shared/hand-model.mjs';
import { poseSkin } from '../shared/hand-contact.mjs';
import { pocketsOf } from '../shared/pocket-cloth.mjs';

const { clamp } = MathUtils, down = new Vector3(0, -1, 0), Y = new Vector3(0, 1, 0);
// The thumb lies opposite the fingers and the edge comes in between.
const thumb = { abduct: 4, flex: 20, roll: 10, mcp: 2, ip: 10 };
// How far down the hand the edge comes, as a share of the length of the palm,
// how much of the thumb the cloth makes room for and how deep the heel of the
// hand presses in, in metres.
const web = .84, room = .009, soft = .006, tip = .45;
// The fingers side by side, from straight on to curled.
const straight = { mcp: -14, pip: 8, dip: 3 }, curled = { mcp: 46, pip: 52, dip: 26 }, fan = [1, 0, -2, -4];
const fingersAt = bends => Object.fromEntries(FINGERS.map((name, f) => [name, { ...Object.fromEntries(Object.keys(straight).map(k => [k, straight[k] + bends[f] * (curled[k] - straight[k])])), spread: fan[f] }]));

// The waist of a dress is a seam and has no edge.
const onePiece = figure => figure.recipe?.wardrobe?.some(item => /dress$|^thobe$/.test(item?.id ?? item));
// The edge of the waistband on one side as the mouth of a pocket, or null.
export function waistbandOf(figure, side, level, cut) {
  if (onePiece(figure)) return null;
  const s = side[0], sewn = pocketsOf(figure).find(p => p.slot === 'bottom' && p.level === level && p.side === s);
  const mesh = sewn?.shells[0].mesh ?? figure.lod[level].find(m => m.material.name === 'Garment_bottom');
  if (!mesh) return null;
  const { geometry } = mesh, index = geometry.userData.sewnIndex ?? geometry.index, faces = sewn?.shells[0].faces ?? geometry.userData.sheet ?? index.count, p = cut.get(mesh) ?? geometry.attributes.position.array;
  const { skeleton } = figure, hip = new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.findIndex(b => b.name === 'thigh_' + s)].clone().invert());
  const axis = sewn?.axis ?? { x: .55 * hip.x, z: hip.z - .005 }, way = s === 'l' ? 1 : -1;
  // A stitch of the edge has none above it.
  const above = new Set(), all = new Set(), place = i => { const a = way * (p[3 * i] - axis.x), b = p[3 * i + 2] - axis.z; return [.12 * Math.atan2(a, b), p[3 * i + 1], Math.hypot(a, b)]; };
  for (let k = 0; k < faces; k += 3) for (let n = 0; n < 3; n++) {
    const a = index.array[k + n];
    if (p[3 * a + 1] < hip.y || place(a)[0] < -.05 || place(a)[0] > .15) continue;
    all.add(a);
    for (const m of [1, 2]) { const b = index.array[k + (n + m) % 3], [s0, y0] = place(a), [s1, y1] = place(b); if (y1 - y0 > Math.max(5e-4, .7 * Math.abs(s1 - s0))) above.add(a); }
  }
  let edge = [...all].filter(i => !above.has(i)).map(i => ({ i, at: place(i) })).sort((a, b) => a.at[0] - b.at[0]);
  const top = at => Math.max(...edge.filter(e => Math.abs(e.at[0] - at) < .012).map(e => e.at[1]));
  edge = edge.filter(e => e.at[1] > top(e.at[0]) - .008);
  edge = edge.filter(e => !edge.some(o => o !== e && Math.abs(o.at[0] - e.at[0]) < .0025 && o.at[2] > e.at[2]));
  if (edge.length < 4) return null;
  return {
    name: 'waistband', rim: true, slot: 'bottom', side: s, level, shells: [{ mesh, faces }], axis, lining: sewn?.lining, heading: .38, entry: .62, reach: .16, cloth: { spread: .05, edge: 5 }, trims: geometry.userData.sheet ? .002 : 0,
    mouth: edge.map(({ i }) => [p[3 * i], p[3 * i + 1] - 3e-4, p[3 * i + 2]]),
  };
}

// Where the hand and its fingers lie. `cloth` is the pocket or the edge, `skin`
// and `model` the hand, `frame` turns a hand to a direction and a palm normal,
// `arm` has the shoulder and the lengths of the arm, `hem` is how far down a
// shirt hangs over the pocket and `above` has the stitches of what is worn there.
export function hookThumb({ side, pocket, cloth, skin, model, link, frame, rest, arm, hem = Infinity, above = [], inside }) {
  const { chart, line, find, blendOf } = cloth, own = side === 'left' ? -1 : 1;
  // Below the hem of a shirt that hangs over the pocket, if the pocket goes on that far.
  let entry = pocket.rim ? pocket.entry : pocket.hook ?? .34;
  while (entry < .7 && line.at(entry)[1] > hem - .012) entry += .03;
  const mouth = line.at(entry), radius = (s, y) => find(s, y)?.r;
  const n0 = link.normal, w0 = down.clone().cross(n0), p = new Vector3(), length = 2.2 * skin.size, place = [0, 0, 0];
  const values = bends => anglesOf(model, { ...fingersAt(bends), thumb }, rest);
  let bends = [.3, .3, .3, .3], angles = values(bends), posed = poseSkin(skin, angles);
  const seen = i => { p.fromArray(posed, 3 * i).applyQuaternion(link.q); return [p.dot(down), p.dot(n0), p.dot(w0)]; };
  const digit = skin.link.map(l => model.hinges[l]?.digit), isThumb = i => digit[i] === 'thumb';
  // The edge crosses the thumb here, with its back towards the cloth.
  const along = web * skin.size, slice = [];
  for (let i = 0; i < posed.length / 3; i++) if (isThumb(i)) { const at = seen(i); if (Math.abs(at[0] - along) < .005) slice.push(at); }
  const back = Math.min(...slice.map(at => at[1])), aside = slice.reduce((sum, at) => sum + at[2], 0) / slice.length;
  const edge = chart.from(...mouth, radius(...mouth) ?? radius(mouth[0], mouth[1] - .004), new Vector3());
  function lie(heading) {
    const ds = -Math.sin(heading), dy = -Math.cos(heading), at = d => radius(mouth[0] + d * ds, mouth[1] + d * dy), out = chart.out(mouth[0] + .04 * ds, new Vector3());
    const near = at(.01), far = at(.10) ?? at(.07), slope = near && far ? (far - near) / (at(.10) ? .09 : .06) : 0;
    const direction = new Vector3(chart.sign * out.z, 0, -chart.sign * out.x).multiplyScalar(ds).addScaledVector(Y, dy).addScaledVector(out, slope).normalize();
    const normal = out.clone().projectOnPlane(direction).normalize(), across = direction.clone().cross(normal.clone().negate());
    const origin = edge.clone().addScaledVector(direction, -along).addScaledVector(normal, back + room).addScaledVector(across, -aside);
    return { direction, normal, across, origin };
  }
  // What the heel of the hand lies on above the edge, as places on the map. It
  // tips out until it sinks in no more than a soft belly allows.
  const worn = new Map(), cell = .01, key = (s, y) => Math.round(s / cell) + '_' + Math.round(y / cell);
  for (let i = 0; i < above.length; i += 3) {
    if (above[i + 1] < edge.y - .03 || above[i + 1] > edge.y + .16) continue;
    const [s, y, r] = chart.to(above[i], above[i + 1], above[i + 2], place);
    if (Math.abs(s - mouth[0]) < .12 && r < .3) worn.set(key(s, y), Math.max(worn.get(key(s, y)) ?? 0, r));
  }
  function tipped({ direction, normal, across, origin }) {
    const q = frame(link, direction, normal.clone().negate()).multiply(link.q);
    let turn = 0;
    for (let i = 0; i < posed.length; i += 6) {
      p.fromArray(posed, i).applyQuaternion(q).add(origin);
      const lever = edge.clone().sub(p).dot(direction);
      if (lever < .02) continue;
      const [s, y, r] = chart.to(p.x, p.y, p.z, place), under = worn.get(key(s, y));
      if (under) turn = Math.max(turn, (under - soft - r) / lever);
    }
    const way = new Quaternion().setFromAxisAngle(across, -Math.min(tip, turn)), move = v => v.clone().applyQuaternion(way);
    return { direction: move(direction), normal: move(normal), across, origin: edge.clone().add(move(origin.clone().sub(edge))) };
  }
  // The elbow stands out to the side, and the hand points where the wrist
  // stays easy.
  function wrist({ direction, normal, across, origin }, swing) {
    const { shoulder, dir, a, b } = arm, axis = origin.clone().sub(shoulder), d = Math.min(axis.length(), a + b - 1e-6);
    axis.normalize();
    const far = (a * a + d * d - b * b) / (2 * d), rise = Math.sqrt(Math.max(0, a * a - far * far)), behind = new Vector3(1, 0, 0).cross(axis).normalize(), outer = axis.clone().cross(behind), turn = Math.atan(.55) + swing;
    const elbow = shoulder.clone().addScaledVector(axis, far).addScaledVector(behind, rise * Math.cos(turn)).addScaledVector(outer, dir * rise * Math.sin(turn)), fore = origin.clone().sub(elbow).normalize();
    // Bent back and bent towards the thumb are above zero.
    return { back: Math.atan2(-fore.dot(normal), fore.dot(direction)), aside: -own * Math.atan2(fore.dot(across), fore.dot(direction)) };
  }
  let best = { cost: Infinity };
  for (let heading = 0; heading <= .9; heading += .075) {
    const laid = tipped(lie(heading));
    for (let swing = .2; swing <= 1.25; swing += .075) {
      const bent = wrist(laid, swing), cost = bent.back ** 2 + 2 * bent.aside ** 2 + .8 * (swing - .38) ** 2 + .6 * (heading - pocket.heading) ** 2;
      if (cost < best.cost) best = { cost, heading, swing, bent, ...laid };
    }
  }
  const { direction, normal, origin, swing } = best, palm = frame(link, direction, normal.clone().negate()), q = palm.clone().multiply(link.q);
  const points = new Float64Array(posed.length), lay = () => { for (let i = 0; i < posed.length; i += 3) p.fromArray(posed, i).applyQuaternion(q).add(origin).toArray(points, i); };
  lay();
  const faces = skin.faces.filter(f => f.every(isThumb)), arm_ = [];
  inside?.({ points, faces, arm: arm_ });
  // Each finger closes until it lies on the cloth.
  const gap = f => {
    let least = Infinity;
    for (let i = 0; i < posed.length / 3; i++) if (digit[i] === FINGERS[f]) {
      chart.to(points[3 * i], points[3 * i + 1], points[3 * i + 2], place);
      const r = cloth.over?.(place[0], place[1]) ?? radius(place[0], place[1]);
      if (r) least = Math.min(least, place[2] - r);
    }
    return least;
  };
  const shut = [0, 0, 0, 0].map(() => false);
  for (let bend = 0; bend <= 1.001 && !shut.every(Boolean); bend += .05) {
    const tried = bends.map((b, f) => shut[f] ? b : bend);
    angles = values(tried); posed = poseSkin(skin, angles); lay();
    tried.forEach((b, f) => { if (!shut[f]) { bends[f] = Math.max(0, bend - (gap(f) < -.0015 ? .05 : 0)); shut[f] = gap(f) < .001; } });
  }
  angles = values(bends); posed = poseSkin(skin, angles); lay();
  const knuckle = mouth.map((x, k) => x - .02 * (k ? Math.cos(best.heading) : Math.sin(best.heading))), anchor = blendOf(find(...knuckle));
  return { direction, normal, travel: .35 * length, points, arm: arm_, faces, origin, palm, values: angles, model, carried: anchor, tips: anchor, swing, bent: best.bent, bends, heading: best.heading, edge, brush: { origin: edge.clone().setY(edge.y - .046), points: [edge.x, edge.y - .046, edge.z] } };
}
