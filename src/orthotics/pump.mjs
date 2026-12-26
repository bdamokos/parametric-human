// An insulin pump on the waistband, with a loop of thin tubing that goes back
// under the clothes to the infusion set.
import { CylinderGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter, Matrix4, SRGBColorSpace } from 'three';
import { clamp, lerp, smooth, tau, vec } from './field.mjs';
import { fabrics } from './fabrics.mjs';
import { createPress, gathers, over, ring } from './laying.mjs';
import { Limb, columns, step } from './limb.mjs';
import { colour, orthosis } from './part.mjs';
import { mergeParts, roundedBar } from './solids.mjs';
import { Work } from './work.mjs';

const { abs, max, min, PI, sin, round } = Math, none = 8;
const wide = .080, tall = .050, deep = .0155;

// The screen: a reading, a trend line inside its range, and what is left in the battery and the reservoir.
// Digits are drawn in strokes: across the top, down the right, along the bottom, up the left and through the middle.
const strokes = { a: [0, 0, 1, 0], b: [1, 0, 1, 1], c: [1, 1, 1, 2], d: [0, 2, 1, 2], e: [0, 1, 0, 2], f: [0, 0, 0, 1], g: [0, 1, 1, 1] };
const digits = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgecd', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
function screen(reading) {
  const w = 256, h = 160, data = new Uint8Array(4 * w * h);
  const mix = (x, y, tone, share = 1) => { const at = 4 * ((h - 1 - y) * w + x); for (let c = 0; c < 3; c++) data[at + c] = lerp(data[at + c], tone[c], share); data[at + 3] = 255; };
  const box = (x, y, a, b, tone) => { for (let j = 2 * y; j < 2 * (y + b); j++) for (let i = 2 * x; i < 2 * (x + a); i++) mix(i, j, tone); };
  // A line with round ends between two points, in dots of the picture.
  const line = (ax, ay, bx, by, half, tone) => {
    for (let y = round(min(ay, by) - half - 1); y <= max(ay, by) + half + 1; y++) for (let x = round(min(ax, bx) - half - 1); x <= max(ax, bx) + half + 1; x++) {
      const t = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1));
      mix(x, y, tone, clamp(half + .5 - Math.hypot(x - lerp(ax, bx, t), y - lerp(ay, by, t))));
    }
  };
  box(0, 0, 128, 80, [12, 17, 24]);
  const white = [236, 242, 246];
  let x = 20;
  for (const sign of reading) {
    if (sign === '.') { line(x - 4, 66, x - 4, 66, 3.6, white); x += 8; continue; }
    for (const name of digits[sign]) { const [a, b, c, d] = strokes[name]; line(x + 22 * a, 18 + 24 * b, x + 22 * c, 18 + 24 * d, 3.1, white); }
    x += 38;
  }
  box(98, 9, 20, 9, [96, 108, 120]);
  box(99, 10, 14, 7, [112, 196, 122]);
  box(98, 24, 20, 9, [96, 108, 120]);
  box(99, 25, 11, 7, [92, 160, 226]);
  box(8, 48, 112, 1, [58, 72, 86]);
  box(8, 70, 112, 1, [58, 72, 86]);
  for (let i = 0; i < 23; i++) { const y = 2 * (61 - 6 * sin(.33 * i) - 3 * sin(.12 * i + 1)); line(20 + 10 * i, y, 20 + 10 * i, y, 2.8, [118, 214, 170]); }
  const map = new DataTexture(data, w, h);
  return Object.assign(map, { colorSpace: SRGBColorSpace, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 8, needsUpdate: true });
}

function* pump({ figure, options, own, addMesh, socket, sides: [side] }) {
  const { tubing = true, reading = '5.8' } = options, way = side === 'l' ? 1 : -1, work = new Work(figure, 'insulin_pump', { own, addMesh, socket });
  if (typeof tubing !== 'boolean') throw new TypeError('Expected tubing as true or false');
  if (!/^(\d{1,3}|\d{1,2}\.\d)$/.test(reading)) throw new RangeError('Expected reading as text such as 5.8 or 104');
  const tint = colour(options.color, '#2b3038');
  work.finish('case', { color: tint, roughness: .42, kind: 'enamel' });
  work.finish('trim', { color: '#15171b', roughness: .5 });
  const lit = screen(reading);
  work.finish('screen', { color: '#ffffff', roughness: .16, map: lit, emissive: '#ffffff', emissiveMap: lit, emissiveIntensity: .55, kind: 'screen', tile: 1 });
  if (tubing) work.finish('tubing', { color: '#dfe7ec', roughness: .18, tile: .01 });
  figure.root.updateMatrixWorld(true);
  const limb = new Limb(figure, {
    joints: ['spine_03', 'spine_02', 'pelvis'], tip: vec(0, -.16, .012), from: -.03, to: .31, reach: [.05, .09], front: vec(0, 0, 1), radius: .42,
    turns: [{ bone: 'spine_01' }, { bone: 'pelvis', from: .07, to: .13 }], on: joint => /^(pelvis|spine|thigh)/.test(joint),
  });
  yield;
  work.finish('belt', { color: '#1a1c20', roughness: .92, tile: .012, kind: 'fabric', bumpMap: fabrics.webbing(), bumpScale: .5 });
  const strap = work.sheet('belt', 120, 6, { thick: .0016, round: true, size: [1, .030] }), { press, lift: release } = createPress(figure);
  const shell = work.solid('case', roundedBar(wide, tall, deep, .010, .0032)), band = work.solid('trim', roundedBar(wide + .0004, tall + .0004, .0022, .0102, .0004));
  const glass = roundedBar(.050, .0325, .0012, .0025, .0004), { position, uv } = glass.attributes;
  for (let i = 0; i < position.count; i++) uv.setXY(i, position.getX(i) / .050 + .5, position.getY(i) / .0325 + .5);
  const face = work.solid('screen', glass), bezel = work.solid('trim', roundedBar(.054, .0365, .0010, .0035, .0004));
  const keys = work.solid('trim', mergeParts([-1, 0, 1].map(i => roundedBar(.0085, .0068, .0016, .0032, .0005).translate(0, .0115 * i, 0))));
  const clip = work.solid('trim', mergeParts([roundedBar(.024, .046, .0022, .003, .0006).translate(0, -.002, -.0040), roundedBar(.024, .0030, .0125, .0012, .0006).translate(0, .0225, -.0118), roundedBar(.022, .040, .0018, .003, .0005).translate(0, .003, -.0122)]));
  const cap = work.solid('trim', mergeParts([new CylinderGeometry(.0058, .0062, .007, 24), new CylinderGeometry(.0026, .0040, .006, 20).translate(0, .0062, 0)]));
  const count = 84, line = tubing ? work.cord('tubing', count, { radius: .00095, sides: 8, length: .4 }) : null;
  // The upper edge of the waistband, or the waist without one. It stays where it is on the hips.
  limb.pose();
  const angle = way * .95, goal = way * .24, bottom = limb.draw(['bottom']), upper = limb.draw(['top']), gown = /dress/.test(JSON.stringify(figure.recipe?.wardrobe ?? ''));
  const edgeOf = a => { for (let s = 0; s < .27; s += step / 5) if (limb.read(bottom, a, s) > .05) return s; return .105; }, edge = edgeOf(angle) + (gown ? .03 : 0), close = edgeOf(goal), middle = edge + .004;
  // Over a dress, or a top that hangs over the waistband, the pump sits on a belt of its own.
  const belted = gown || limb.read(upper, angle, edge + .025) > .05 || !(limb.read(bottom, angle, edge + .01) > .05);
  yield;
  return () => {
    release();
    limb.pose();
    const { field, number } = limb, joint = [number.pelvis, number.spine_01, .25], coat = limb.draw(['outerwear'], true);
    // A shirt is gathered under the belt. A dress only has it laid round.
    if (belted && !gown) press(limb, limb.wrap(limb.draw(['skin', 'bottom']), { passes: 10, gap: .0045 }), ['top'], gathers(middle - .016, middle + .016, .085, .0045));
    const tops = limb.draw(['top']), plain = limb.wrap(limb.draw(['skin', 'top', 'bottom']), { passes: gown ? 12 : 6, gap: .0008 }), at = belted ? middle + .006 : edge + tall / 2 - .008;
    strap.lay(ring(limb, plain, .0034, middle - .014, middle + .014, .0016), () => joint);
    const body = belted ? over(limb, plain, (a, s) => (abs(s - middle) < .015 ? .0036 : 0), 0) : plain;
    // A stiff case touches the cloth and doesn't sink into it.
    const matrix = limb.stand(body, angle, at, 0), out = [0, 0, 0], p = vec(), normal = vec().setFromMatrixColumn(matrix, 2);
    let push = 0;
    for (let i = -4; i <= 4; i++) for (let j = -3; j <= 3; j++) {
      p.set(i / 8 * wide, j / 6 * tall, 0).applyMatrix4(matrix);
      if (limb.locate(p.x, p.y, p.z, out)) push = max(push, field.at(body, out[0], out[1]) - out[2]);
    }
    const stand = (x, y, z) => matrix.clone().multiply(matrix.clone().makeTranslation(x, y, z)).setPosition(p.set(x, y, z).applyMatrix4(matrix).addScaledVector(normal, push + .0045));
    shell.lay(stand(0, 0, 0), joint);
    band.lay(stand(0, 0, .0052), joint);
    bezel.lay(stand(-way * .0085, 0, deep - .0004), joint);
    face.lay(stand(-way * .0085, 0, deep - .0001), joint);
    keys.lay(stand(way * .0295, 0, deep - .0006), joint);
    clip.lay(stand(0, 0, 0), joint);
    // The reservoir cap points towards the middle of the body.
    const capAt = stand(-way * (wide / 2 + .0022), tall / 2 - .012, deep / 2).multiply(new Matrix4().makeRotationZ(way * PI / 2));
    cap.lay(capAt, joint);
    const shown = !(limb.read(coat, angle, at) < none);
    for (const piece of [shell, band, bezel, face, keys, clip, cap]) piece.shown = shown ? null : [];
    strap.shown = shown && belted ? null : [];
    if (!line) return work.finishUp();
    // Out of the cap, down in a loop on the cloth and up again. It ends out of sight:
    // up under the hem of a top that hangs over the waistband, over the edge of the
    // waistband and down inside it, or behind the belt on a dress.
    const trousers = limb.draw(['bottom']), beneath = limb.draw(['skin', 'bottom']), covered = s => limb.read(tops, goal, s) > limb.read(trousers, goal, s) + .003;
    let last = belted ? middle + .014 : close, hem = false;
    if (!gown && covered(last + .004)) {
      while (last < limb.from + (field.rows - 6) * step && covered(last)) last += step / 4;
      hem = true;
    }
    const edged = !hem && !belted, inner = hem ? beneath : edged ? limb.draw(['skin', 'top']) : plain;
    const start = vec(0, .0092, 0).applyMatrix4(capAt), above = vec(0, .018, 0).applyMatrix4(capAt), points = [], tail = 20, head = count - tail;
    if (!limb.locate(above.x, above.y, above.z, out)) out.splice(0, 3, angle / tau * columns, limb.row(edge), .2);
    const first = { a: out[0] / columns * tau, s: limb.from + out[1] * step, r: out[2] };
    first.a -= tau * round((first.a - angle) / tau);
    const deepest = max(last + (hem ? .036 : .062), first.s + .03), turn = edged ? last - .0015 : last + .006;
    for (let k = 0; k < head; k++) {
      const t = k / (head - 1), u = clamp((t - .06) / .94), a = lerp(first.a, goal, smooth(u, -.12, hem ? 1 : .85));
      const s = u < .5 ? lerp(first.s, deepest, 1 - (1 - 2 * u) ** 2) : lerp(deepest, turn, (2 * u - 1) ** 1.6);
      points.push(t < .06 ? start.clone().lerp(above, t / .06) : limb.place(a, s, lerp(first.r, limb.read(body, a, s) + .0016, smooth(u, 0, .3)), vec()));
    }
    // It bends evenly and hangs clear of the cloth. The push of the neighbours is
    // shared, so the line doesn't step at the rim of the belt.
    for (let pass = 0; pass < 30; pass++) for (let k = 2; k < head - 1; k++) points[k].lerp(p.copy(points[k - 1]).add(points[k + 1]).multiplyScalar(.5), .5);
    const seats = points.map((point, k) => (limb.locate(point.x, point.y, point.z, out) ? [...out, lerp(field.at(body, out[0], out[1]), edged ? 0 : field.at(inner, out[0], out[1]), edged ? 0 : smooth(k / head, .72, .9)) + .0016 - out[2]] : null));
    points.forEach((point, k) => {
      if (k < 5 || !seats[k]) return;
      let push = 0;
      for (let n = -8; n <= 8; n++) if (k + n >= 5 && seats[k + n]) push = max(push, seats[k + n][3] * (1 - (n / 9) ** 2));
      const [column, row, reach, own] = seats[k];
      limb.place(column / columns * tau, limb.from + row * step, reach + lerp(push, own, smooth(k / head, .85, 1)), point);
    });
    for (let pass = 0; pass < 12; pass++) for (let k = 6; k < head - 1; k++) points[k].lerp(p.copy(points[k - 1]).add(points[k + 1]).multiplyScalar(.5), .5);
    for (let k = 6; k < head * .7; k++) if (limb.locate(points[k].x, points[k].y, points[k].z, out)) {
      const ground = field.at(body, out[0], out[1]) + .0012;
      if (out[2] < ground) limb.place(out[0] / columns * tau, limb.from + out[1] * step, ground, points[k]);
    }
    const outer = limb.read(body, goal, last + .002) + .0014;
    const beside = goal - way * .060, low = close + edgeOf(beside) - edgeOf(goal);
    for (let k = 1; k <= tail; k++) {
      const t = k / tail;
      if (edged) {
        // An arch over the edge, then down between the band and what is tucked into it.
        const bow = min(1, t / .65), s = lerp(lerp(turn, low - .0015, smooth(bow)) - .0040 * sin(PI * bow), low + .016, smooth(t, .6, 1)), behind = min(limb.read(inner, beside, s) + .0008, outer - .0032);
        points.push(limb.place(lerp(goal, beside, .5 - .5 * Math.cos(PI * bow)), s, lerp(outer, behind, smooth(bow, .25, .9)), vec()));
      } else {
        const s = lerp(turn, last - .016, t);
        points.push(limb.place(goal, s, limb.read(inner, goal, s) + .0011, vec()));
      }
    }
    line.lay(points, () => joint);
    line.shown = shown ? null : [];
    work.finishUp();
  };
}

export const pumpParts = { insulin_pump: orthosis(pump, ['side', 'tubing', 'reading']) };
