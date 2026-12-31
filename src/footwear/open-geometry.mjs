// MIT code · CC0 1.0 procedural geometry. All dimensions in metres.
import { Color, MathUtils, Vector3 } from 'three';
import { workshop } from './open-mesh.mjs';
import { sole, solePlan } from './open-mesh-sole.mjs';
import { belt, lowerStay } from './open-mesh-belt.mjs';
import { bit, stud } from './open-mesh-trim.mjs';

const { lerp, smoothstep, clamp } = MathUtils;
const { PI, cos, sin, abs } = Math;

// Ease a strip over the facets between skin samples, fixing both ends.
function fair(points, passes = 2, amount = 1) {
  const neighbour = .25 * amount, centre = 1 - 2 * neighbour;
  for (let k = 0; k < passes; k++) {
    let { x, y, z } = points[0];
    for (let i = 1; i < points.length - 1; i++) {
      const p = points[i], q = points[i + 1], a = p.x, b = p.y, c = p.z;
      p.set(centre * a + neighbour * (x + q.x), centre * b + neighbour * (y + q.y), centre * c + neighbour * (z + q.z));
      x = a;
      y = b;
      z = c;
    }
  }
}

const finishes = {
  // Upper, sole, hardware, footbed, binding, roughness.
  sandal:    ['#ac542b', '#553529', '#e7b969', '#cb905b', '#f0d7a8', .46],
  slipper:   ['#50667e', '#796653', '#ca905c', '#d2bda5', '#f8ead2', .96],
  flip_flop: ['#de4f3d', '#184850', '#ffd495', '#338984', '#fee2a1', .58],
  mule:      ['#18554d', '#452c25', '#e7b354', '#c4926e', '#102f2e', .57],
  mary_jane: ['#762538', '#291e24', '#e0b671', '#c79b78', '#401725', .31],
  slingback: ['#dab694', '#432c27', '#d6a461', '#d3a888', '#322328', .39],
};

function palette({ material }, style, colors) {
  const [leather, outsole, hardware, insole, binding, roughness] = finishes[style];
  const upper = new Color(colors.upper ?? leather), sole = new Color(colors.sole ?? outsole);
  const thread = upper.clone().lerp(new Color('#ffebc5'), style === 'slipper' ? .74 : .32);
  return {
    upper: material('Upper', upper, roughness, 0, style === 'slipper' ? .25 : .043),
    edge: material('Binding', binding, roughness),
    dark: material('Recess', '#1b1212', .93),
    thread: material('Waxed thread', thread, .74),
    bed: material('Sockliner', insole, .85, 0, style === 'slipper' ? .24 : .038),
    sole: material('Rubber', sole, .88),
    layers: material('Stacked sole', '#ffffff', .66),
    metal: material('Hardware', colors.hardware ?? hardware, .24, .69),
  };
}

// A closed toe box is cut as one continuous vamp. Measure longitudinal
// sections once per frame, then ease the leather over the toes. The scoop
// at the opening recedes down both sides to meet the quarters.
function vamp(kit) {
  const { grid, seam, last, style, materials: m, plan } = kit;
  const { length } = last;
  const slipper = style === 'slipper', mule = style === 'mule', twoTone = style === 'slingback';
  const leatherCap = mule || style === 'mary_jane';
  const base = length * (slipper ? .445 : mule ? .47 : .51);
  const neck = length * (slipper ? .53 : mule ? .65 : .735);
  const depth = slipper ? .0045 : .0025;
  const front = plan.end - depth - (twoTone ? .002 : .0018);
  const slices = 22, cols = 42, rows = 30;
  const rise = new Float64Array(slices + 1), width = new Float64Array(slices + 1);
  const cuts = Array.from({ length: slices + 1 }, (_, i) => {
    const z = lerp(base, length, i / slices);
    return { z, ...plan.cut(z) };
  });
  const pattern = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const u = i / cols, v = j / rows, a = u * PI;
    const power = slipper ? 2.8 : 3.3;
    const den = (abs(cos(a)) ** power + sin(a) ** power) ** (1 / power);
    const x = -cos(a) / den, y = sin(a) / den;
    const opening = lerp(base, neck, sin(a) ** .88);
    pattern.push({ u, v, x, y, opening, t: 1 - (1 - v) ** 1.3 });
  }
  // Plantarflexion carries the neck of the foot towards the toes. Move
  // the opening with it, leaving the shape of the toe cap unchanged.
  const sections = new Array(slices + 1);
  let offset, end;
  function recut(shift, toes) {
    if (offset === shift && end === toes) return;
    offset = shift;
    end = toes;
    for (const point of pattern) {
      const z = lerp(point.opening + shift, front, point.t);
      const station = slices * Math.min(1, (z - base) / (length - base));
      const k = Math.min(slices - 1, Math.floor(station));
      const shoulder = Math.min(toes - .014, front - .022);
      const roll = Math.max(0, (z - shoulder) / (front - shoulder));
      point.z = z;
      point.cut = plan.cut(z);
      point.k = k;
      point.f = station - k;
      point.taper = Math.sqrt(Math.max(0, 1 - roll * roll));
      point.round = smoothstep(z / length, .70, .83);
    }
  }
  const leather = grid('Vamp and toe box', m.upper, cols, rows, {
    depth, width: 7, height: 5, dye: (u, v) => {
      const t = smoothstep(Math.min(u, 1 - u), .02, .35);
      return new Color().multiplyScalar((.66 + .34 * t) * (slipper ? .93 + .07 * cos(u * 40 * PI) : 1));
    },
  });
  const trim = [
    seam(leather, 'Rolled throat', m.edge, t => [.015 + .97 * t, .009], 56, slipper ? .0055 : .00135),
    seam(leather, 'Throat seam', m.thread, t => [t, slipper ? .112 : .049], 56, slipper ? .00065 : .00032, true),
  ];
  if (slipper) {
    trim.push(seam(leather, 'Wool cuff', m.edge, t => [.014 + .972 * t, .057], 56, .0043));
    for (const u of [.22, .36, .5, .64, .78]) {
      trim.push(seam(leather, 'Quilt channel', m.thread, t => [u, .15 + .72 * t], 29, .00039, true));
    }
  }
  if (mule) trim.push(bit(kit, leather));
  if (twoTone) {
    const cap = grid('Contrast toe cap', m.edge, cols, 12, { depth: .001 });
    trim.push(() => cap.update((p, u, v) => leather.at(p, u, .56 + .44 * v, -.00018)));
  }
  if (twoTone || style === 'mary_jane') {
    const v = twoTone ? .56 : .47;
    trim.push(seam(leather, 'Toe cap piping', m.edge, t => [t, v], 52, .0011),
      seam(leather, 'Toe cap topstitch', m.thread, t => [t, v - .031], 45, .00031, true));
  }
  // Fair the closed toe box over the individual toe sections. The edge
  // sewn to the sole does not move.
  const shell = pattern.map(() => new Vector3());
  const curvature = pattern.map(() => new Vector3());
  function fairCap() {
    const stride = cols + 1;
    // Ease the opening across the instep. A high sample on one side
    // must not turn into a pointed lip on the other side of the foot.
    for (let j = 0; j < 8; j++) {
      const line = shell.slice(j * stride, (j + 1) * stride);
      fair(line, 10, 1 - smoothstep(j, 0, 8));
      for (let i = 1; i < cols; i++) {
        const point = pattern[j * stride + i], p = line[i];
        p.z = point.z;
        p.y = Math.max(point.fitY - .0008, p.y);
        p.x = i < cols / 2 ? Math.min(point.fitX + .0008, p.x) : Math.max(point.fitX - .0008, p.x);
        point.fitX = p.x;
        point.fitY = p.y;
      }
    }
    // Fair the stiffer leather across several toe sections first, then
    // smooth out the stitches. Keep enough clearance for the inner face.
    const give = leatherCap ? .00055 : 0;
    if (leatherCap) for (const q of curvature) q.setScalar(0);
    for (let pass = 0; pass < 42; pass++) {
      const step = leatherCap && pass < 14 ? 2 : 1, row = step * stride;
      for (let j = step; j <= rows - step; j++) for (let i = step; i <= cols - step; i++) {
        const k = j * stride + i, p = shell[k];
        const a = shell[k - step], b = shell[k + step], c = shell[k - row], d = shell[k + row];
        curvature[k].set(.25 * (a.x + b.x + c.x + d.x) - p.x, .25 * (a.y + b.y + c.y + d.y) - p.y, 0);
      }
      for (let j = step; j <= rows - step; j++) for (let i = step; i <= cols - step; i++) {
        const k = j * stride + i, p = shell[k], point = pattern[k], q = curvature[k];
        if (!point.round) continue;
        const a = curvature[k - step], b = curvature[k + step], c = curvature[k - row], d = curvature[k + row];
        const x = p.x + .39 * (q.x - .25 * (a.x + b.x + c.x + d.x));
        const y = p.y + .39 * (q.y - .25 * (a.y + b.y + c.y + d.y));
        p.x = i < cols / 2 ? Math.min(point.fitX + give, x) : Math.max(point.fitX - give, x);
        p.y = Math.max(point.fitY - give, y);
      }
    }
    for (let k = 0; k < pattern.length; k++) {
      const { fitX, fitY, round } = pattern[k], p = shell[k];
      p.x = lerp(fitX, p.x, round);
      p.y = lerp(fitY, p.y, round);
    }
  }
  function update({ section, seat, heelHeight, tip = 0, toeEnd = length, entry = 0, worn = 0 }) {
    const throat = (slipper ? .036 : .011) * smoothstep(heelHeight, .03, .078);
    const give = (slipper ? .036 : mule ? .028 : .003) * smoothstep(tip, .03, .26);
    const release = mule ? entry * smoothstep(worn, .63, .99) : 0;
    recut(throat + give + .019 * release, clamp(toeEnd + .002, length, front - .002));
    for (let i = 0; i <= slices; i++) {
      const { x, r, z } = cuts[i], sample = sections[i] = section(z, lerp(.008, .003, smoothstep(z / length, .87, 1)));
      width[i] = Math.max(0, Math.max(x - sample.minX, sample.maxX - x) + .004 + depth - r);
      rise[i] = Math.max(.025, sample.maxY - seat(z) + (slipper ? .008 : .005));
    }
    // Ease away isolated changes in the sampled height. Never iron a
    // ridge down into the foot.
    for (let k = 0; k < 3; k++) for (let i = 1; i < slices; i++) {
      rise[i] = Math.max(rise[i], .5 * (rise[i - 1] + rise[i + 1]));
      width[i] = Math.max(width[i], .5 * (width[i - 1] + width[i + 1]));
    }
    for (let index = 0; index < pattern.length; index++) {
      const point = pattern[index], p = shell[index];
      const { u, v, x, y, z, cut, k, f, taper } = point;
      const ease = entry * (1 - smoothstep(v, 0, .56));
      let h = lerp(rise[k], rise[k + 1], f) + .018 * ease * (1 - release);
      const lip = !slipper && !entry && v < .26 ? 1 - smoothstep(v, 0, .26) : 0;
      if (lip) h = lerp(h, section(z, 0).maxY - seat(z) + .003, lip);
      const r = Math.max(.0005, cut.r - depth - .0008);
      const room = (lerp(width[k], width[k + 1], f) * smoothstep(y, 0, .43)
        + .021 * ease * smoothstep(y, 0, mule ? .073 : .16)) * taper ** 2;
      const quilt = slipper ? .0011 * (cos(14 * PI * u) - .5) * (1 - smoothstep(v, .62, .90)) : 0;
      const dx = x * (r + room), dy = y * (h + quilt) * taper;
      let stretch = 1;
      // A plate can span the full measured width and height and still cut
      // the diagonal through a raised instep. Keep the sewn curve beyond
      // the hull between stations, where the edge of a skin face can cross.
      if (z <= end && y > .045) {
        const radius = Math.max(.001, Math.hypot(dx, dy));
        let needed = Math.max(sections[k].radial?.(cut.x, dx / radius, dy / radius) ?? 0,
          sections[k + 1].radial?.(cut.x, dx / radius, dy / radius) ?? 0);
        if (lip) needed = lerp(needed, section(z, 0).radial(cut.x, dx / radius, dy / radius, .003), lip);
        stretch = lerp(1, Math.max(1, needed / radius), smoothstep(y, .045, .18));
      }
      p.set(cut.x + dx * stretch, seat(z) + dy * stretch - .0002, z);
      point.fitX = p.x;
      point.fitY = p.y;
    }
    fairCap();
    leather.update((p, u, v, i, j) => p.copy(shell[i + j * (cols + 1)]));
    for (const move of trim) move();
  }
  return { leather, update };
}

// The rail sets the centreline. Keep both selvedges outside the skin,
// even where the contour changes rapidly across the width of the strap.
function fitInstep(p, section, seat, weight, pad) {
  const cut = section(p.z, 0), x = (cut.minX + cut.maxX) / 2;
  const y = seat(p.z), dx = p.x - x, dy = Math.max(.0001, p.y - y);
  const r = Math.hypot(dx, dy), margin = cut.radial(x, dx / r, dy / r, pad);
  const give = weight * Math.max(0, margin - r) / r;
  p.x += dx * give;
  p.y += dy * give;
}

function fitWrap(p, cut, weight, pad) {
  const dx = p.x - cut.x, dz = p.z - cut.z;
  const r = Math.hypot(dx, dz) || .00001;
  const give = weight * Math.max(0, cut.radius(dx / r, dz / r, pad) - r) / r;
  p.x += dx * give;
  p.z += dz * give;
}

// Two finished edges and inset rows of saddle stitching.
function strap(kit, name, columns, width, material = kit.materials.upper, reverse = false) {
  const { grid, seam, materials: m } = kit;
  const panel = grid(name, material, columns, 6, { depth: .00245, reverse, width: columns * .16, height: width / .027 });
  const trim = [];
  for (const edge of [0, 1]) {
    const inset = lerp(edge, .5, Math.min(.45, .0045 / width));
    trim.push(seam(panel, 'Edge cord', m.edge, t => [t, edge], columns, .0007),
      seam(panel, 'Saddle stitch', m.thread, t => [t, inset], columns, .00032, true));
  }
  function update(write) {
    panel.update(write);
    for (const move of trim) move();
  }
  return { ...panel, update };
}

function instep(kit) {
  const { last, sign } = kit;
  const width = .017, line = Array.from({ length: 81 }, () => new Vector3());
  const bands = belt(kit, strap, ['Buckle tab', 'Instep tongue'], width, sign > 0 ? [24, 55] : [45, 34]);
  return frame => {
    const { section, seat, heelHeight } = frame;
    const z = last.length * .525 + .031 * smoothstep(heelHeight, .015, .077);
    const cut = section(z, 0);
    const floor = Math.max(seat(z - width / 2), seat(z + width / 2));
    // Lay the full width along the slope of the instep. A horizontal
    // strip would have to turn sharply up at the edge facing the ankle.
    const rise = section(z - width / 2, 0).maxY - section(z + width / 2, 0).maxY;
    const slope = clamp(Math.atan2(rise, width), 0, PI / 3);
    for (let i = 0; i <= 80; i++) {
      const t = 1 - i / 80;
      line[i].copy(cut.contour(t));
      line[i].y += floor - seat(z) + .0013 * sin(PI * t);
    }
    fair(line, 6);
    const centre = new Vector3((cut.minX + cut.maxX) / 2, floor, z);
    bands.update(frame, line, 40 - 16 * sign, centre, null, (p, weight) => {
      const tilt = slope * weight * smoothstep(p.y - floor, .012, cut.maxY - floor);
      const across = p.z - z;
      p.y -= across * sin(tilt);
      p.z = z + across * cos(tilt);
      fitInstep(p, section, seat, weight, .0021);
    });
  };
}

// A low quarter and a sling use the same path around the heel. Extend
// the two ends of the horizontal cut along the sides into the vamp.
function back(kit, leather) {
  const { grid, seam, last, sign, style, plan, materials: m } = kit;
  const sling = style === 'slingback', width = .014;
  const bands = sling && belt(kit, strap, ['Sling buckle tab', 'Heel sling'], width, sign > 0 ? [62, 33] : [25, 70]);
  const panel = !sling && grid('Quarters and heel counter', m.upper, 68, 13, { depth: .0026, width: 13, height: 2 });
  const trim = sling ? [
    stud(kit, bands.tab, .036, .5, .0028), stud(kit, bands.tongue, .036, .5, .0028),
  ] : [
    seam(panel, 'Counter binding', m.edge, t => [t, 1], 78, .00135),
    seam(panel, 'Counter seam', m.thread, t => [t, .925], 95, .00031, true),
    seam(panel, 'Closing seam', m.edge, t => [.5, t], 16, .00072),
  ];
  const end = new Vector3(), line = Array.from({ length: 69 }, () => new Vector3());
  return frame => {
    const { seat, rear, entry = 0 } = frame;
    const h = sling ? .047 : .053;
    const ramp = seat(0) - seat(.42 * last.length);
    const band = rear(seat(0) - ramp / 2 + h * (sling ? 1 : .5), (sling ? width / 2 : h / 2) + ramp / 2 + .004);
    for (let i = 0; i <= 68; i++) {
      const w = i / 34 - 1, side = Math.sign(w), out = abs(w), p = line[i];
      // Spend more stations on the tight curve behind the heel.
      const turn = clamp(w / .75, -1, 1);
      const t = .5 + .31 * turn * (.48 + .52 * turn ** 2);
      p.copy(band.contour(t));
      if (sling) p.copy(rear(seat(p.z) + h, 0).contour(t));
      p.z -= entry * .031 * (1 - out);
      p.x += ((sling ? 0 : .0013) + entry * .020) * side * smoothstep(out, 0, .35);
      if (sling) {
        // The sling descends from the back of the heel in one sweep.
        // Begin the descent on the bend, before the straight side run.
        leather.at(end, side < 0 ? .108 : .892, .042, -.0009);
        const height = seat(0) + h;
        p.y = lerp(height, end.y, smoothstep(out, .14, 1.15));
        if (out > .75) p.lerp(end, (out - .75) * 4);
      }
    }
    fair(line, sling ? 14 : 5);
    if (sling) {
      const centre = new Vector3((band.minX + band.maxX) / 2, 0, last.length * .29);
      bands.update(frame, line, 34 + sign * 18, centre, null, (p, weight) => {
        const slice = rear(p.y, 0);
        if (p.z < slice.z) fitWrap(p, slice, weight, .0022);
      });
    } else panel.update((p, u, v, i) => {
      const w = 2 * u - 1, side = Math.sign(w), out = abs(w);
      p.copy(line[i]);
      // The bottom of a counter stays sewn to the welt even when the
      // heel lifts. Roll the top edge in to cup the back of the foot.
      const heel = 1 - smoothstep(out, .09, .65);
      const anchor = plan.start + .0048 + .034 * w * w;
      p.z -= Math.max(0, p.z - anchor) * heel * (1 - smoothstep(v, .04, .82));
      p.z -= .002 * heel * sin(PI * v);
      p.y = seat(p.z) + v * lerp(.028, h, heel) * (1 - .43 * entry * (1 - out));
      if (out > .75) {
        const toe = .14 * v;
        leather.at(end, side < 0 ? toe : 1 - toe, .042, -.0009);
        p.lerp(end, (out - .75) * 4);
      }
    });
    for (const move of trim) move(frame);
  };
}

function sandal(kit) {
  const { last, sign, materials: m, grid, seam, plan } = kit;
  const broad = strap(kit, 'Forefoot band', 46, .027);
  const narrow = strap(kit, 'Split vamp strap', 44, .012);
  const inset = grid('Inlaid stripe', m.edge, 46, 2, { depth: .00078 });
  const trim = [-1, 1].map(s => stud(kit, broad, .5 + .39 * s, .5, .00295));
  // The heel stay passes under the two ends of the ankle strap.
  const width = .016;
  const bands = belt(kit, strap, ['Ankle buckle tab', 'Ankle strap'], width, sign > 0 ? [26, 62] : [53, 35]);
  const path = Array.from({ length: 101 }, () => new Vector3());
  const stay = grid('Heel stay', m.upper, 14, 16, { depth: .0027, width: 1, height: 4 });
  for (const x of [.08, .92]) trim.push(seam(stay, 'Stay topstitch', m.thread, t => [x, t], 27, .00034, true));
  const spine = Array.from({ length: 17 }, () => new Vector3());
  return frame => {
    const { section, seat, ankle, rear, entry = 0 } = frame;
    const high = smoothstep(frame.heelHeight, .049, .075);
    function band(panel, z, width) {
      // The leading and trailing edges cross different parts of the
      // forefoot. Fit each of them where the leather actually lies.
      const cuts = Array.from({ length: 7 }, (_, j) => section(z + width * (j / 6 - .5), entry ? .004 : 0));
      panel.update((p, u, v, i, j) => {
        p.copy(cuts[j].contour(u));
        p.y += (.0007 + entry * .012) * sin(PI * u);
        const welt = 1 - smoothstep(Math.min(u, 1 - u), .03, .18);
        p.x -= (.006 * entry + .0045 * high * welt) * cos(PI * u);
        fitInstep(p, section, seat, 1, .0040);
      });
    }
    const ball = last.ball + .012 * smoothstep(frame.heelHeight, .045, .082);
    band(broad, ball, .027);
    band(narrow, ball - .03, .012);
    inset.update((p, u, v) => broad.at(p, u, .425 + .15 * v, -.0001));
    const height = seat(0) + .101;
    const loop = ankle(height, 0);
    const back = loop.contour(.25);
    // A leather stay runs from a fixed point on the welt to the ankle
    // strap. During a stride the heel can move clear of the lower end.
    const root = new Vector3(last.heelX, seat(0), plan.start + .0055);
    for (let j = 0; j < spine.length; j++) {
      const y = lerp(seat(0), height, j / 16);
      const ring = rear(y, .004);
      const p = spine[j].copy(root).lerp(back, j / 16);
      const clear = Math.min(ring.contour(.5).z, ring.contour(.46).z, ring.contour(.54).z);
      p.z = lerp(p.z, Math.min(p.z, clear), smoothstep(j, 0, 3) * (1 - smoothstep(j, 13, 16)));
      p.z -= .0016 * sin(PI * j / 16);
    }
    fair(spine, 7);
    const ease = .0008 + .0016 * smoothstep(frame.tip ?? 0, .012, .075);
    for (let i = 0; i <= 100; i++) {
      const angle = .25 + i / 100, p = path[i];
      p.copy(loop.contour(angle));
      p.x -= ease * cos(2 * PI * angle);
      p.z -= ease * sin(2 * PI * angle);
    }
    fair(path);
    const centre = back.clone().lerp(loop.contour(.75), .5);
    bands.update(frame, path, 50 - 20 * sign, centre, (lift, floor) => {
      lowerStay(spine, lift, floor);
      const raised = smoothstep(lift, .88, 1);
      if (raised) for (let j = 1; j < spine.length; j++) {
        const centre = spine[j], cut = rear(centre.y, 0);
        if (centre.z < cut.z) fitWrap(centre, cut, raised * smoothstep(j / 16, .40, .90), .0026);
      }
      stay.update((p, u, v, i, j) => {
        const dx = (u - .5) * lerp(.028, .024, smoothstep(v, .06, .69));
        p.copy(spine[j]);
        p.x += dx;
        p.z += dx * dx * 11;
        if (raised && v > .40) {
          const cut = rear(p.y, 0);
          if (p.z < cut.z) fitWrap(p, cut, raised * smoothstep(v, .40, .90), .0026);
        }
      });
      return spine.at(-1);
    }, (p, weight) => fitWrap(p, ankle(p.y, 0), weight, .0023));
    for (const move of trim) move();
  };
}

function flipFlop(kit) {
  const { last, grid, seam, sign, materials: m } = kit;
  const postRings = 16;
  const postRadius = { x: .00060, z: .00250 };
  const post = grid('Toe post', m.upper, 12, postRings, { wrap: true });
  const webbing = Array.from({ length: postRings + 1 }, () => new Vector3());
  const arms = [-1, 1].map(side => {
    const arm = grid('Thong branch', m.upper, 6, 28, { depth: .0038, width: .5, height: 4 });
    const rib = seam(arm, 'Moulded stripe', m.edge, t => [.5, t], 28, .00115);
    const button = stud(kit, arm, .5, .145, .0031);
    return { arm, rib, side, button };
  });
  const rosette = stud(kit, arms[0].arm, 1, 1, .00515);
  const cuts = new Array(29);
  const rails = Array.from({ length: 7 }, () => Array.from({ length: 29 }, () => new Vector3()));
  const through = (tip, x) => {
    let lo = 0, hi = 1;
    for (let i = 0; i < 12; i++) {
      const t = (lo + hi) / 2;
      if (tip.contour(t).x < x) lo = t;
      else hi = t;
    }
    return (lo + hi) / 2;
  };
  return ({ section, clearance, seat, web = last.toePost, webHeight, toeSlot, toePath, tip: lag = 0, worn = 0, entry = 0 }) => {
    // Keep both branches at the toe web. The flat post below can bend into
    // the cleft independently as the gap changes shape.
    const x = web.x + sign * .00092, z = web.z - .00086;
    // Both branches meet above the toe web, even as the instep pushes
    // them open during entry.
    const tip = section(z, 0), restY = tip.contour(through(tip, x)).y;
    const liveTip = clearance?.(z, .012);
    const rise = liveTip ? Math.max(0, liveTip.contour(through(liveTip, x)).y - restY) : 0;
    const seated = worn > .99 && !entry;
    const forkCut = seated ? section(z, .0025) : tip;
    const top = Math.max(restY + rise, ...[x - .003, x, x + .003].map(at => forkCut.contour(through(forkCut, at)).y)) + .0016;
    const base = seat(z) - .0002;
    // At full extension the toes pull the strap taut. Keep the extra
    // length of the post then, or when the shorter path cannot fit.
    const taut = smoothstep((top - base) / last.scale, .053, .068);
    const snug = seated ? clamp(webHeight(x, z) + .0007, top - .005, top) : top;
    let forkY = seated ? lerp(snug, top, taut) : top;
    let path = toePath?.(x, z, base, forkY, postRings, postRadius);
    if (!path && forkY < top) {
      forkY = top;
      path = toePath(x, z, base, forkY, postRings, postRadius);
    }
    const halfStep = (forkY - base) / (2 * postRings - 2);
    for (let j = 0; j <= postRings; j++) {
      const y = lerp(base, forkY, j / postRings);
      const slot = path?.[j] ?? (j && j < postRings && toeSlot?.(x, z, y - halfStep, y + halfStep));
      webbing[j].set(slot?.x ?? x, y, slot?.z ?? z);
    }
    post.update((p, u, v, i, j) => {
      p.copy(webbing[j]);
      p.x += cos(u * 2 * PI) * postRadius.x;
      p.z += sin(u * 2 * PI) * postRadius.z;
    });
    for (let j = 0; j <= 28; j++) cuts[j] = section(lerp(.43 * last.length, z, j / 28), 0);
    const mid = through(cuts[28], x);
    const round = smoothstep(lag, .06, .25);
    const band = clearance ?? section;
    const width = clearance ? .008 : seated ? .003 : 0;
    const room = clearance ? .0045 : seated ? .0038 : .002;
    const strapSection = at => band(at, width);
    for (const { arm, rib, side, button } of arms) {
      for (let i = 0; i <= 6; i++) {
        const u = i / 6;
        for (let j = 0; j <= 28; j++) {
          const v = j / 28, p = rails[i][j];
          const t = lerp(side < 0 ? 0 : 1, mid, sin(v * PI / 2) ** 1.24);
          const spread = Math.min(t, 1 - t, .082);
          const q = t + spread * (u - .5 + .5 * side * smoothstep(v, .74, 1));
          p.copy(cuts[j].contour(q));
          const floor = seat(p.z);
          p.z += (u - .5) * .014 * side * (1 - v);
          p.x += side * .0012 * (1 - v);
          p.y += .0013 * smoothstep(v, 0, .39) + .0013 * round * sin(PI * v)
            + rise * smoothstep(v, .69, 1) + Math.max(0, seat(p.z) - floor);
        }
        // Let the inside corners settle over the cleft. The wider edges
        // still run over the round shoulders of the neighbouring toes.
        const end = rails[i][28];
        end.y = seated ? lerp(forkY, Math.max(forkY, end.y - .0006), smoothstep(Math.abs(end.x - x), 0, .006)) : forkY;
        fair(rails[i], 5);
        if (round) fair(rails[i], 3, round);
        for (let j = 1; j < 28; j++) {
          fitInstep(rails[i][j], strapSection, seat, smoothstep(j / 28, 0, seated ? .065 : .12), seated ? lerp(room, .0014, smoothstep(j, 20, 28)) : room);
        }
        if (seated) {
          // Fair the fitted strap as well as its guide, then keep the lining
          // outside the skin at each station.
          fair(rails[i], 6);
          for (let j = 1; j < 28; j++) {
            fitInstep(rails[i][j], section, seat, smoothstep(j / 28, 0, .065), lerp(.0025, .001, smoothstep(j, 20, 28)));
          }
        }
      }
      arm.update((p, u, v, i, j) => p.copy(rails[i][j]));
      rib();
      button();
    }
    rosette();
  };
}

export function buildOpenShoe(style, last, colors = {}) {
  const kit = workshop(style + '_' + last.side), sign = last.side === 'left' ? 1 : -1;
  Object.assign(kit, { last, sign, style, materials: palette(kit, style, colors), plan: solePlan(last, style) });
  const updateSole = sole(kit);
  const parts = [];
  if (style === 'sandal') parts.push(sandal(kit));
  else if (style === 'flip_flop') parts.push(flipFlop(kit));
  else {
    const toe = vamp(kit);
    parts.push(toe.update);
    if (style === 'mary_jane' || style === 'slingback') parts.push(back(kit, toe.leather));
    if (style === 'mary_jane') parts.push(instep(kit));
  }
  return { root: kit.root, plan: kit.plan, contact: kit.contact ?? (() => null), updateSole(frame) {
    updateSole(frame);
    kit.settle(frame.bend);
  }, update(frame) {
    updateSole(frame);
    for (const move of parts) move(frame);
    kit.settle(frame.bend);
  }, dispose: kit.dispose };
}
