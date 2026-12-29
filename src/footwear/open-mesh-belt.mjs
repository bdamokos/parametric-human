// MIT code · CC0 1.0 procedural geometry. All lengths in metres.
import { MathUtils, Vector3 } from 'three';
import { buckle, punctures } from './open-mesh-trim.mjs';
import { buckleControls } from './open-transfer.mjs';

const { lerp, smoothstep } = MathUtils;
const { PI, cos, sin, atan2, abs, hypot, max, min } = Math;
const vector = () => new Vector3();
const row = size => Array.from({ length: size }, vector);
const up = new Vector3(0, 1, 0);

// Manual transfers have separate controls. The scalar still gives an
// independently seekable cycle for a prop or a partially fastened shoe.
function operation({ fasten: f, buckle: b }) {
  const { hold, feed, pull, pin } = { ...buckleControls(f), ...b };
  return { hold, feed, pull, pin, lift: max(hold, feed, pull, pin) };
}

// Rest on the plane supporting the rigid part of this shoe, including
// when it lies on its side. Never use last frame's loose leather as a prop.
function ground(rigid, gravity) {
  const falls = !gravity || gravity.lengthSq() > 0;
  if (!falls) return { normal: up, height: -Infinity, falls };
  const normal = gravity?.lengthSq() ? gravity.clone().normalize().negate() : up;
  let height = 0;
  if (normal.y < .9999) {
    const p = vector();
    height = Infinity;
    for (const mesh of rigid) {
      const attr = mesh.geometry.attributes.position;
      for (let i = 0; i < attr.count; i++) height = min(height, p.fromBufferAttribute(attr, i).dot(normal));
    }
  }
  return { normal, height, falls };
}

// Lay out a strip by arc length. Below the attachment it falls freely,
// then turns into the supporting plane, retaining a little curl at the tip.
function fall(line, anchor, length, floor, side, turn) {
  const { normal, height, falls } = floor, last = line.length - 1;
  const step = length / last, t = vector(), down = vector();
  line[0].copy(anchor);
  for (let i = 1; i <= last; i++) {
    const p = line[i].copy(line[i - 1]), s = i * step;
    const a = turn * (1.25 * smoothstep(s, 0, .083) + .32 * smoothstep(s, .083, .16));
    if (side) t.set(side * cos(a), 0, sin(a));
    else t.set(0, 0, -1); // heel stay
    t.projectOnPlane(normal);
    if (t.lengthSq() < 1e-5) t.set(0, 1, 0).projectOnPlane(normal);
    const gap = max(0, p.dot(normal) - height - .001);
    const bend = side ? 1.21 * smoothstep(s, .003, .029) : lerp(-.52, 1.15, smoothstep(s, .005, .044));
    const pitch = falls ? min(bend, Math.atan(gap / .008)) : 0;
    down.copy(normal).multiplyScalar(-sin(pitch));
    p.addScaledVector(t.normalize(), step * cos(pitch)).addScaledVector(down, step);
  }
  // The doubled end is stiffer than the belt. Leave a small arch for
  // the thumb while allowing the weight of the fitting to turn it down.
  if (side && falls) for (let i = 1; i <= last; i++) {
    const d = (last - i) * step, p = line[i];
    const fold = (1 - smoothstep(d, .015, .040)) * smoothstep(i * step, 0, .019);
    const rise = .005 + .004 * smoothstep(d, .002, .014);
    p.addScaledVector(normal, fold * max(0, rise + height - p.dot(normal)));
  }
}

function distance(line) {
  const arc = [0];
  for (let i = 1; i < line.length; i++) arc.push(arc[i - 1] + line[i].distanceTo(line[i - 1]));
  return arc;
}

// Locate fittings and finger pads by physical distance measured back from
// the moving cut edge. Preserve the same distance as the leather bends.
function fromTip(arc, d) {
  const x = max(0, arc.at(-1) - d);
  let i = arc.length - 1;
  while (i > 1 && arc[i - 1] > x) i--;
  return (i - 1 + (x - arc[i - 1]) / max(1e-9, arc[i] - arc[i - 1])) / (arc.length - 1);
}

function contact(panel, u) {
  const normal = vector(), point = panel.at(vector(), u, .5, 0, normal);
  const width = panel.at(vector(), u, 0).distanceTo(panel.at(vector(), u, 1));
  const along = panel.at(vector(), min(1, u + .01), .5).sub(panel.at(vector(), max(0, u - .01), .5));
  return { point, normal, width, along: along.projectOnPlane(normal).normalize() };
}

// Keep slack between the sewn end and the fingers as a soft outward
// bend. Find its depth from the missing arc length, leaving the grip,
// the tip and the part already under the buckle rail undisturbed.
function slack(line, offsets, centre, arch, length, held, lift) {
  const arc = distance(line), free = arc.at(-1) - held - .004;
  if (free < .008 || arc.at(-1) >= length) return;
  for (let i = 0; i < line.length; i++) {
    const n = offsets[i].subVectors(line[i], centre);
    if (arch) n.z = 0;
    else n.y = 0;
    n.normalize().multiplyScalar(sin(PI * min(1, arc[i] / free)) ** 2);
  }
  const a = vector(), b = vector();
  let low = 0, high = min(.027, .72 * free) * smoothstep(lift, 0, .35);
  for (let pass = 0; pass < 8; pass++) {
    const h = (low + high) / 2;
    let total = 0;
    a.copy(line[0]);
    for (let i = 1; i < line.length; i++) {
      b.copy(line[i]).addScaledVector(offsets[i], h);
      total += b.distanceTo(a);
      a.copy(b);
    }
    if (total < length) low = h;
    else high = h;
  }
  for (let i = 1; i < line.length; i++) line[i].addScaledVector(offsets[i], low);
}

// Work in an unwrapped cross-section around the instep or hindfoot.
// Blending direct XYZ coordinates would pull the far end through the leg.
function wrap(line, loose, centre, arch, ankle, lift) {
  let prev;
  const x = centre.x, y = arch ? centre.y : centre.z;
  // Lift the toe-facing part above the instep before pulling it across.
  const turn = ankle ? lift * smoothstep(lift, .23, .62) : lift;
  const unwrap = arch ? smoothstep(lift, 0, .55) : ankle ? smoothstep(lift, 0, .47) : lift;
  for (let i = 0; i < line.length; i++) {
    const p = line[i], q = loose[i];
    const ax = q.x - x, ay = (arch ? q.y : q.z) - y;
    const bx = p.x - x, by = (arch ? p.y : p.z) - y;
    const a = atan2(ay, ax);
    let sweep = atan2(by, bx) - a;
    sweep += 2 * PI * Math.round(((prev ?? 0) - sweep) / (2 * PI));
    prev = sweep;
    const angle = a + sweep * turn;
    // Swing clear of the arch before bringing the two ends together.
    // Return the instep strap to its transverse plane early in the lift,
    // before it can brush the front of the shin.
    const ease = (arch ? .032 : .018) * sin(PI * lift) * smoothstep(abs(sweep), .06, .98);
    const r = lerp(hypot(ax, ay), hypot(bx, by), lift) + ease;
    p.lerp(q, 1 - unwrap);
    p.x = x + r * cos(angle);
    if (arch) p.y = y + r * sin(angle);
    else p.z = y + r * sin(angle);
  }
}

// Both halves run from their sewn anchor to their free end. The tab
// follows increasing stations of the fitted contour, the tongue decreasing.
export function belt(kit, strap, names, width, columns) {
  const arch = kit.style === 'mary_jane', ankle = kit.style === 'sandal';
  // Hold the leather behind the buckle, leaving room for the threading hand.
  const braceDistance = arch ? .023 : ankle ? .017 : .036;
  const rigid = kit.root.children.filter(o => o.isMesh);
  const halves = names.map((name, i) => {
    const n = columns[i];
    return { panel: strap(kit, name, n, width, kit.materials.upper, !!i), line: row(n + 1),
      across: row(n + 1), loose: row(n + 1) };
  });
  const [tab, tongue] = halves;
  const hardware = buckle(kit, tab.panel, width), holes = punctures(kit, tongue.panel);
  let brace, grip;
  kit.contact = () => brace == null ? null : {
    stabilize: contact(tab.panel, brace), pinch: contact(tongue.panel, grip), pin: hardware.contact(),
  };

  function update(frame, path, station, centre, stay, fit) {
    const state = operation(frame), { hold, feed, pull, lift } = state;
    const floor = ground(rigid, frame.gravity);
    const arc = distance(path), roller = .54 * width;
    const buckleAt = arc[station];
    const reach = lerp(.018, -.009, feed) - .020 * pull;
    const held = .020 + .015 * feed + .015 * pull;
    const end = stay?.(lift, floor);
    const axis = arch ? new Vector3(0, 0, -1) : up;
    const t = vector(), n = vector();
    // The hardware is rigid even on the tight curve of an ankle. Use
    // one common tangent through the slot on both pieces of leather.
    const rail = path[station + 2].clone().sub(path[station - 2]).normalize();
    const slot = vector();
    for (const half of halves) {
      const { panel, line, across, loose } = half, last = line.length - 1;
      const isTab = half === tab, way = isTab ? 1 : -1;
      const root = isTab ? 0 : arc.at(-1), tip = buckleAt + (isTab ? -roller : reach);
      let j = isTab ? 1 : arc.length - 1;
      for (let i = 0; i <= last; i++) {
        const d = lerp(root, tip, i / last), s = d - buckleAt;
        while (j < arc.length - 1 && arc[j] < d) j++;
        while (j > 1 && arc[j - 1] > d) j--;
        const p = line[i].copy(path[j - 1]).lerp(path[j], (d - arc[j - 1]) / max(1e-9, arc[j] - arc[j - 1]));
        const straighten = 1 - smoothstep(abs(s), .011, .022);
        p.lerp(slot.copy(path[station]).addScaledVector(rail, s), straighten);
        t.subVectors(path[j], path[j - 1]).normalize().lerp(rail, straighten);
        n.crossVectors(axis, t).normalize();
        const length = s < 0 ? buckleAt : arc.at(-1) - buckleAt;
        const work = hold * (1 - smoothstep(abs(s), max(.015, min(.030, length * .35)), min(.084, length)));
        p.x += kit.sign * .022 * work;
        p.y += .011 * work;
        p.z += .007 * work;
        if (!isTab) {
          // Slide under the front rail, rise over the rear roller and
          // lie on the outside of the tab under the leather keeper.
          const overlap = 1 - smoothstep(s, -.010, .010);
          const roll = .00135 * (1 - smoothstep(abs(s + roller), 0, .010));
          p.addScaledVector(n, .00345 * overlap + roll);
        }
      }
      if (lift < 1) {
        const length = abs(root - (buckleAt - (isTab ? roller : .029)));
        fall(loose, end ?? line[0], length, floor, (arch || ankle ? 1 : -1) * way, ankle ? 1 : -1);
        wrap(line, loose, centre, arch, ankle, lift);
        if (end) {
          // Both straps share the moving stitch at the top of the stay.
          const offset = end.clone().sub(line[0]);
          offset.z -= .0027 * lift;
          for (let i = 0; i <= last; i++) line[i].addScaledVector(offset, 1 - smoothstep(i * length / last, 0, .046));
        }
      }
      if (!isTab && hold) slack(line, loose, centre, arch, root - buckleAt + .029, held, lift);
      for (let i = 0; i <= last; i++) {
        const b = across[i], p = line[i];
        t.subVectors(line[min(last, i + 1)], line[max(0, i - 1)]).normalize().multiplyScalar(way);
        b.copy(axis);
        if (lift < 1) {
          n.crossVectors(axis, t).normalize().lerp(floor.normal, 1 - lift);
          if (arch) n.z += .5 * sin(PI * lift);
          b.crossVectors(t, n).normalize().lerp(axis, smoothstep(lift, .8, 1)).normalize();
          // Keep the inside selvedge on the outside of its attachment
          // as the instep strap rolls over the side of the shoe.
          if (arch) p.x += way * (.5 * width * abs(b.x) + .0045 * sin(PI * lift))
            * (1 - smoothstep(i / last, .035, .24));
          const clear = floor.height + .0008 + .5 * width * abs(b.dot(floor.normal));
          p.addScaledVector(floor.normal, max(0, clear - p.dot(floor.normal)));
        }
      }
      const span = distance(line);
      const fitted = fit && smoothstep(lift, .88, 1);
      panel.update((p, u, v, i) => {
        const taper = isTab ? 1 : lerp(.67, 1, smoothstep(span.at(-1) - span[i], 0, .008));
        p.copy(line[i]).addScaledVector(across[i], width * taper * (v - .5));
        if (fitted) fit(p, fitted * (ankle ? 1 : smoothstep(u, 0, .12)));
      });
      if (isTab) {
        brace = fromTip(span, braceDistance);
        hardware.update(state, fromTip(span, .010));
      } else {
        grip = fromTip(span, held);
        holes([.010, .018, .026, .034].map(d => fromTip(span, d)));
      }
    }
  }
  return { update, tab: tab.panel, tongue: tongue.panel };
}

export function lowerStay(spine, lift, floor) {
  if (lift === 1 || !floor.falls) return;
  const loose = row(spine.length), length = distance(spine).at(-1);
  fall(loose, spine[0], length, floor, 0, 0);
  // The sewn base starts upright. On a low sole the excess length
  // folds back on itself, keeping the trailing edge out of the toe path.
  // A semicircle at the crest and a quarter turn at the floor use the
  // length remaining after the straight drop.
  const drop = Math.max(0, spine[0].y - .0035);
  const curl = min(.012, max(0, length - drop) * .15);
  const r = (length - drop - (PI / 2 - 1) * curl) / (PI + 2);
  const fold = smoothstep(floor.normal.y, .35, .9) * smoothstep(r, .002, .008);
  const bend = vector();
  for (let i = 1; i < spine.length; i++) {
    const p = spine[i], t = i / (spine.length - 1);
    if (fold) {
      const s = length * t, a = min(PI, max(0, (s - r) / r));
      const b = max(0, PI / 2 - (length - s) / curl);
      bend.copy(spine[0]);
      bend.y += min(s, r) + r * sin(a) - min(drop + r - curl, max(0, s - (1 + PI) * r)) - curl * sin(b);
      bend.z += r * (cos(a) - 1) + curl * (1 - cos(b));
      bend.z = min(bend.z, p.z - .0025);
      loose[i].lerp(bend, fold);
    }
    p.lerp(loose[i], 1 - lift);
    p.z -= .028 * sin(PI * lift) * t;
    p.y += .020 * sin(PI * lift) * t;
    // The lining faces up when the stay folds back, leaving its
    // thickness and topstitch between the lining and the floor.
    const clear = floor.height + .0032 + .021 * abs(floor.normal.x);
    p.addScaledVector(floor.normal, max(0, clear - p.dot(floor.normal)));
  }
}
