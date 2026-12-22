import { MathUtils, Vector3 } from 'three';
import { sourceFaces } from './lidline.mjs';
import { COLUMNS } from './material.mjs';

const { smoothstep, clamp } = MathUtils;
const { abs, atan2, cos, exp, sin, hypot, sqrt, max, min } = Math;

// Lids slide on the eye. Expression targets are straight offsets, so half a
// blink cuts through the globe, stacked targets overshoot, and none of them
// knows where the cornea points. Read each lid vertex as a direction from the
// centre of the eye and a height above its surface instead: blend directions
// and heights apart, meet the two lids at one line, then stand every vertex on
// the surface as it is turned now. The result depends on the pose alone.
const REACH = .025, HOLD = .017;    // the solve fades out between these distances from the eye
const TOUCH = .0001, SKIN = .0014;  // least height of the back of a lid and of its outer skin
const SHUT = .0024;       const LIFT = .0006;                 // most a pose raises a margin off the eye
const RISE = .42;                   // most the lower lid climbs, as a share of the opening
const EDGE = .004;                  // angle between two margins in contact

// The skin before any lid moved. Solvers for breathing and the like put a copy
// of the geometry in place, and the copy takes this record along.
const REST = Symbol('skin at rest');

// Shares of a face to check: its middle and the middle of each edge, then
// the points of the face and its edges nearest to the centres of the eye and of
// the corneal dome.
const SPOTS = Float64Array.from([1 / 3, 1 / 3, 1 / 3, .5, .5, 0, 0, .5, .5, .5, 0, .5, ...Array(24).fill(0)]);
const FIXED = 12;
function spot(at, s, t) {
  // On an edge the third corner has no share. Rounding must not give it one.
  const rest = 1 - s - t;
  SPOTS[at] = rest > 1e-9 ? rest : 0;
  SPOTS[at + 1] = s;
  SPOTS[at + 2] = t;
  return at + 3;
}

// The corners stay put when the lower lid follows the gaze.
const taper = c => sin(Math.PI * c / (COLUMNS - 1)) ** .6;
const elevation = (y, z) => atan2(y, max(1e-4, z));

function gather({ geometry }, position, eyes) {
  const slots = new Map(), ids = [], owner = [];
  const p = new Vector3(), count = geometry.userData.sourceVertexCount ?? position.count;
  for (let i = 0; i < count; i++) {
    p.fromBufferAttribute(position, i);
    const e = p.x > 0 ? 0 : 1;
    if (p.distanceTo(eyes[e].template) > REACH || p.z < eyes[e].template.z - .004) continue;
    slots.set(i, ids.length);
    ids.push(i);
    owner.push(e);
  }
  return { slots, ids, owner };
}

// Runs of neighbouring vertices, so that a pose uploads a few kilobytes.
function runs(ids, gap) {
  const out = [];
  for (const i of [...ids].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && i - last[1] < gap) last[1] = i;
    else out.push([i, i]);
  }
  return out.map(([a, b]) => [3 * a, 3 * (b - a + 1)]);
}

function bindMesh(mesh, eyes, lines) {
  const { geometry } = mesh, { position, normal } = geometry.attributes;
  if (geometry.userData[REST]?.position.count !== position.count) geometry.userData[REST] = { position, normal };
  // Values at rest, and the buffers to write to. A buffer that somebody else
  // made for this figure stays in place, because they write to it as well.
  const source = geometry.userData[REST], own = {};
  if (position !== source.position) own.position = position;
  if (normal !== source.normal) own.normal = normal;
  const { slots, ids, owner } = gather(mesh, source.position, eyes), n = ids.length, { sourceEdges, sourceVertexCount } = geometry.userData;
  // Subdivision adds the middle of every edge. Those follow both ends.
  const middles = (sourceEdges ?? []).flatMap(([a, b], k) => slots.has(a) || slots.has(b) ? [sourceVertexCount + k, slots.get(a) ?? n, slots.get(b) ?? n] : []);
  const influences = mesh.morphTargetInfluences;
  const morph = geometry.morphAttributes, names = Object.entries(mesh.morphTargetDictionary);
  const base = new Float32Array(3 * n), baseNormal = new Float32Array(3 * n);
  const read = (attribute, out) => ids.forEach((i, k) => {
    out[3 * k] = attribute.getX(i);
    out[3 * k + 1] = attribute.getY(i);
    out[3 * k + 2] = attribute.getZ(i);
  });
  read(source.position, base);
  read(source.normal, baseNormal);
  const targets = names.map(([name, index]) => {
    const delta = new Float32Array(3 * n), normal = new Float32Array(3 * n);
    read(morph.position[index], delta);
    if (morph.normal) read(morph.normal[index], normal);
    return { name, index, delta, normal, moves: delta.some(v => Math.abs(v) > 1e-6) };
  }).filter(target => target.moves);

  // Triangles of the region over welded vertices, for the shading.
  const weld = new Uint16Array(n), at = new Map();
  let welded = 0;
  for (let k = 0; k < n; k++) {
    const key = [0, 1, 2].map(j => Math.round(base[3 * k + j] * 1e6)).join();
    if (!at.has(key)) at.set(key, welded++);
    weld[k] = at.get(key);
  }
  const faces = sourceFaces(geometry).map(face => face.map(i => slots.get(i))).filter(face => face.every(k => k !== undefined)).flat();
  const seated = [...ids, ...middles.filter((_, k) => k % 3 === 0)];
  return {
    mesh, geometry, source, slots, ids, owner, n, influences, targets, base, baseNormal, weld, welded, faces: Uint16Array.from(faces),
    own, middles, ranges: runs(seated, 64), touched: runs(seated, 2), curves: lines && lines.map(line => line && ['upper', 'lower'].map(key =>
      line[key].map(row => row.map(([i, w]) => [slots.get(i), w])))),
  };
}

// `meshes()` lists the skins, LOD0 first. `lines` holds the rim of each eye on
// that first skin. `expression` tells posed targets from the fitted identity.
export function createLidContact(meshes, eyes, shape, lines, expression) {
  const neutral = shape.reach;
  let bound;

  // Heights and shares are measured once on the fitted identity.
  function prepare(part) {
    const { n, base, targets, influences, owner } = part;
    const p0 = part.rest = base.slice(), n0 = part.restNormal = part.baseNormal.slice();
    part.active = [];
    for (const t of targets) {
      const w = influences[t.index];
      if (!expression.has(t.name)) {
        if (w) for (let k = 0; k < 3 * n; k++) {
          p0[k] += w * t.delta[k];
          n0[k] += w * t.normal[k];
        }
      } else part.active.push(t);
    }
    part.height = new Float32Array(n);
    part.floor = new Float32Array(n);
    part.hold = new Float32Array(n);
    part.follow = new Float32Array(n);
    part.above = new Uint8Array(n);
    part.side = new Float32Array(n);
    part.soft = new Float32Array(n);
    part.back = new Float32Array(n);
    part.lining = new Float32Array(n);
    part.cling = new Float32Array(n);
    part.under = new Float32Array(n);
    part.column = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const { centre, margin } = eyes[owner[k]];
      const x = p0[3 * k] - centre.x, y = p0[3 * k + 1] - centre.y, z = p0[3 * k + 2] - centre.z, r = hypot(x, y, z);
      part.height[k] = r - neutral(z / r);
      part.soft[k] = .8 * smoothstep(part.height[k], .0010, .0026);
      part.floor[k] = clamp(part.height[k], TOUCH, SKIN);
      part.hold[k] = 1 - smoothstep(r, HOLD, REACH);
      const { upper, lower, across } = margin, u = part.column[k] = across(x);
      const up = elevation(y, z) - lerpAt(upper, u), middle = .5 * (lerpAt(upper, u) + lerpAt(lower, u));
      // Skin of the upper lid follows its margin, less towards the crease.
      const side = part.side[k] = across.inside(x);
      const above = part.above[k] = elevation(y, z) > middle ? 1 : 0;
      part.follow[k] = above ? side * (1 - smoothstep(up, .12, .85)) : 0;
      part.back[k] = above ? up : elevation(y, z) - lerpAt(lower, u);
      // Skin that faces the eye is the back of the lid.
      part.lining[k] = (x * n0[3 * k] + y * n0[3 * k + 1] + z * n0[3 * k + 2]) / r < .2 ? 9 : .03;
      const off = above ? up : lerpAt(lower, u) - elevation(y, z);
      part.cling[k] = side * (1 - smoothstep(off, .10, .55));
      part.under[k] = above ? 0 : side * taper(u) * (1 - smoothstep(lerpAt(lower, u) - elevation(y, z), .1, .6));
    }
    // Long flat faces that lie close to the eye can dip into it.
    const near = [], span = (a, b, at = p0) => (at[3 * a] - at[3 * b]) ** 2 + (at[3 * a + 1] - at[3 * b + 1]) ** 2 + (at[3 * a + 2] - at[3 * b + 2]) ** 2;
    const shut = p0.slice();
    for (const t of part.active) if (/^blink_[lr]$/.test(t.name)) for (let k = 0; k < 3 * n; k++) shut[k] += t.delta[k];
    for (let j = 0; j < part.faces.length; j += 3) {
      const [a, b, c] = part.faces.subarray(j, j + 3), dip = max(...[p0, shut].flatMap(at => [span(a, b, at), span(b, c, at), span(c, a, at)])) / (6 * shape.cornea);
      if (dip > .3 * TOUCH && min(part.height[a], part.height[b], part.height[c]) < dip + .0025) near.push(a, b, c);
    }
    part.near = Uint16Array.from(near);
    part.close = Uint16Array.from(new Set(near));
    part.movers = Uint16Array.from(Array(n).keys()).filter(k => part.follow[k]);
    // The skin over an edge of the lid's back has to stay over it.
    const covers = new Map();
    for (let j = 0; j < part.faces.length; j++) {
      let a = part.faces[j], b = part.faces[j % 3 === 2 ? j - 2 : j + 1];
      if (part.height[a] > part.height[b]) [a, b] = [b, a];
      const thick = part.height[b] - part.height[a];
      if (part.cling[b] > .4 && thick > .0001 && thick < .003 && span(a, b) - thick * thick < .0014 ** 2) covers.set(part.weld[a] + ',' + b, [a, b, .5 * thick]);
    }
    part.covers = [...covers.values()];
    for (const t of part.active) {
      t.height = new Float32Array(n);
      const closing = t.closing = t.name.startsWith('blink'), wink = ['blink_l', 'blink_r'].indexOf(t.name);
      for (let k = 0; k < n; k++) {
        if (wink >= 0 && wink !== owner[k]) continue;
        const { centre } = eyes[owner[k]];
        const x = p0[3 * k] + t.delta[3 * k] - centre.x, y = p0[3 * k + 1] + t.delta[3 * k + 1] - centre.y;
        const z = p0[3 * k + 2] + t.delta[3 * k + 2] - centre.z, r = hypot(x, y, z);
        let h = max(part.floor[k], r - neutral(z / r));
        // Unfolded skin lies flat on the eye rather than as a thick shutter.
        if (closing && h > SHUT) h += (SHUT + .3 * (h - SHUT) - h) * (1 - smoothstep(elevation(y, z), .1, .75)) * part.follow[k];
        t.height[k] = h - part.height[k];
      }
    }
  }

  function lerpAt(row, u) {
    const i = min(COLUMNS - 2, Math.floor(u));
    return row[i] + (row[i + 1] - row[i]) * (u - i);
  }

  // Elevation of both margins over evenly spaced columns between the corners.
  function profile(part, position, e, value = (x, y, z) => elevation(y, z)) {
    const { centre } = eyes[e], { left, width } = eyes[e].span;
    return part.curves[e].map((curve, low) => {
      const points = curve.map(row => {
        let x = -centre.x, y = -centre.y, z = -centre.z;
        for (const [k, w] of row) {
          x += w * position[3 * k];
          y += w * position[3 * k + 1];
          z += w * position[3 * k + 2];
        }
        return [x, value(x, y, z)];
      }).sort((a, b) => a[0] - b[0]);
      // The inner corner ends bluntly. The lower lid begins at its foot.
      if (low) for (let i = 7; i >= 0; i--) if (points[i + 1][0] < points[0][0] + .0014) points[i][1] = min(points[i][1], points[i + 1][1]);
      const out = new Float32Array(COLUMNS);
      for (let c = 0, i = 1; c < COLUMNS; c++) {
        const x = left + width * c / (COLUMNS - 1);
        while (i < points.length - 1 && points[i][0] < x) i++;
        const [a, b] = [points[i - 1], points[i]];
        out[c] = a[1] + (b[1] - a[1]) * clamp((x - a[0]) / (b[0] - a[0] || 1), 0, 1);
      }
      return out;
    });
  }

  function bind() {
    bound = meshes().map((mesh, i) => bindMesh(mesh, eyes, i ? null : lines));
    const first = bound[0];
    // Margins at rest, before anything reads them.
    const p = first.base.slice();
    for (const t of first.targets) {
      const w = first.influences[t.index];
      if (w && !expression.has(t.name)) for (let k = 0; k < p.length; k++) p[k] += w * t.delta[k];
    }
    for (const [e, eye] of eyes.entries()) {
      const xs = first.curves[e].flat().map(row => row.reduce((sum, [k, w]) => sum + w * p[3 * k], -eye.centre.x));
      const left = min(...xs), right = max(...xs), width = right - left;
      eye.span = { left, width };
      const across = x => clamp((x - left) / width, 0, 1) * (COLUMNS - 1);
      across.inside = x => smoothstep(x, left - .003, left + .002) * (1 - smoothstep(x, right - .002, right + .003));
      const [upper, lower] = profile(first, p, e);
      const heights = profile(first, p, e, (x, y, z) => hypot(x, y, z) - neutral(z / hypot(x, y, z)));
      // How far the lower margin stands above the upper one, off the eye.
      eye.margin = { upper, lower, across, step: heights[0].map((h, c) => heights[1][c] - h) };
    }
    for (const part of bound) prepare(part);
  }

  function solve(part, forward, meet) {
    const { n, rest, active, influences, owner, height, floor, hold, follow, above, side, cling, under: below, soft, back, lining, column, movers } = part;
    const p = part.blend ??= new Float32Array(3 * n), h = part.lift ??= new Float32Array(n);
    const shut = part.shut ??= new Float32Array(3 * n), shutLift = part.shutLift ??= new Float32Array(n);
    p.set(rest);
    h.set(height);
    shut.fill(0);
    shutLift.fill(0);
    for (const t of active) {
      const w = influences[t.index];
      if (!w) continue;
      const { delta, height: rise } = t, [to, up] = t.closing ? [shut, shutLift] : [p, h];
      for (let k = 0; k < 3 * n; k++) to[k] += w * delta[k];
      for (let k = 0; k < n; k++) up[k] += w * rise[k];
    }
    const raw = part.raw ??= new Float32Array(3 * n), posed = part.posed ??= new Float32Array(3 * n);
    for (let k = 0; k < 3 * n; k++) raw[k] = p[k] + shut[k];
    const taken = meet ?? eyes.map((eye, e) => {
      const { margin, weight } = eye, [open, lower] = profile(part, p, e);
      // Cheek and squint targets add up. The lower lid rises by less than half
      // of the opening, however hard both pull.
      const rise = lower.map((l, c) => {
        const rise = l - margin.lower[c], most = RISE * max(0, margin.upper[c] - margin.lower[c]), free = .5 * most;
        return rise > free ? free + (most - free) * (1 - exp((free - rise) / max(1e-6, most - free))) : rise;
      });
      // The corners give way less than the middle. Spread the step between them.
      for (let pass = 0; pass < 6; pass++) for (let c = 1 + pass % 2; c < COLUMNS - 1; c += 2) rise[c] = .5 * rise[c] + .25 * (rise[c - 1] + rise[c + 1]);
      const drop = rise.map((v, c) => v - lower[c] + margin.lower[c]);
      const line = lower.map((l, c) => l + (drop[c] + eye.dip) * taper(c) + EDGE);
      // A blink target knows neither the corners, which stay, nor what other
      // targets did to the opening. Scale its travel in each column so that a
      // full blink just meets the lower lid.
      let share = null;
      if (weight) {
        for (let k = 0; k < 3 * n; k++) posed[k] = p[k] + shut[k] / weight;
        share = profile(part, posed, e)[0].map((full, c) => eye.closed / weight * clamp((open[c] - line[c]) / max(1e-4, open[c] - full), 0, 1.5));
        // The corners belong to both lids and give way by half.
        share[0] = max(share[0], .5 * share[1]);
        share[COLUMNS - 1] = max(share[COLUMNS - 1], .5 * share[COLUMNS - 2]);
      }
      return { eye, line, drop, share, shift: null };
    });
    for (let k = 0; k < n; k++) {
      const { share } = taken[owner[k]];
      if (!share) continue;
      const s = lerpAt(share, column[k]);
      for (let j = 3 * k; j < 3 * k + 3; j++) p[j] += s * shut[j];
      h[k] += s * shutLift[k];
    }
    for (const [e, item] of taken.entries()) {
      if (item.shift) continue;
      const [upper] = profile(part, p, e);
      item.shift = upper.map((u, c) => {
        const gap = u - item.line[c];
        return gap < 0 ? -gap : -gap * smoothstep(item.eye.closed, .86, 1);
      });
      item.bare = upper;
      item.seam = upper.map((u, c) => .5 * (u + item.shift[c] + item.line[c]));
    }
    const out = posed;
    for (let pass = 0; ; pass++) {
      // Only the skin that follows the upper margin changes after the first pass.
      const some = pass ? movers : null, count = some ? some.length : n;
      for (let i = 0; i < count; i++) {
        const k = some ? some[i] : i, e = owner[k], { centre, margin, closed, dip } = eyes[e], f = forward[e], s = hold[k], item = taken[e];
        let x = p[3 * k] - centre.x, y = p[3 * k + 1] - centre.y, z = p[3 * k + 2] - centre.z;
        const u = side[k] || follow[k] || below[k] ? margin.across(x) : 0;
        const turn = follow[k] ? follow[k] * lerpAt(item.shift, u) : below[k] && below[k] * (dip + lerpAt(item.drop, u));
        if (turn) {
          const c = cos(turn), d = sin(turn), before = y;
          y = y * c + z * d;
          z = z * c - before * d;
        }
        // The two margins meet at the seam. Neither lid's inner edge passes it.
        if (side[k] && z > 0) {
          // It also stays with the margin that it belongs to.
          let seam = lerpAt(item.seam, u);
          if (above[k] && back[k] < lining[k]) seam = max(seam, lerpAt(item.bare, u) + lerpAt(item.shift, u) + back[k]);
          else if (!above[k] && -back[k] < lining[k]) seam = min(seam, lerpAt(item.line, u) - EDGE + back[k]);
          const past = y - z * (seam + seam * seam * seam / 3);
          if (above[k] ? past < 0 : past > 0) {
            const short = side[k] * (seam - atan2(y, z)), c = cos(short), d = sin(short), before = y;
            y = y * c + z * d;
            z = z * c - before * d;
          }
        }
        // A margin slides on the eye. Only skin further off lifts away from it.
        const rise = h[k] - height[k], lift = rise > LIFT ? rise - cling[k] * (rise - LIFT) : rise;
        let top = max(floor[k], height[k] + lift);
        // Closed margins lie edge to edge.
        const level = closed && above[k] * cling[k] * closed;
        if (level) top += level * (max(floor[k], height[k] + lerpAt(margin.step, u)) - top);
        // Lids travel up and down, so keep x and settle the other two on the eye.
        const flat = sqrt(y * y + z * z) || 1e-6;
        let scale = 1;
        for (let step = 0; step < 2; step++) {
          const wy = y * scale, wz = z * scale, r = sqrt(x * x + wy * wy + wz * wz);
          let under = shape.reach((x * f.x + wy * f.y + wz * f.z) / r);
          // Thicker skin takes up some of the travelling bulge of the cornea.
          if (soft[k]) under -= soft[k] * (under - neutral(wz / r));
          const wanted = under + top;
          scale = sqrt(max(.09 * flat * flat, wanted * wanted - x * x)) / flat;
        }
        scale = 1 + s * (scale - 1);
        out[3 * k] = centre.x + x;
        out[3 * k + 1] = centre.y + y * scale;
        out[3 * k + 2] = centre.z + z * scale;
      }
      if (meet) break;
      // Skin near the corners follows its margin only in part, so look again.
      let apart = true;
      for (const [e, eye] of eyes.entries()) {
        const [upper, lower] = profile(part, out, e);
        Object.assign(eye, { upper, lower });
        const { shift } = taken[e], still = eye.closed > .98 && !pass ? 1 : 0;
        const error = upper.map((u, c) => {
          const over = lower[c] + .5 * EDGE - u;
          return over > 0 ? over : still * over;
        });
        if (error.every(v => abs(v) < .3 * EDGE)) continue;
        apart = false;
        // Even out the correction. The corners belong to both lids and stay.
        for (let c = 1; c < COLUMNS - 1; c++) shift[c] += min(1, .5 * min(c, COLUMNS - 1 - c)) * (.25 * error[c - 1] + .6 * error[c] + .25 * error[c + 1]);
      }
      if (apart || pass === 2) break;
    }
    clear(part, forward);
    cover(part);
    return taken;
  }

  // Raise the corners of any face whose middle or edges dip into the eye.
  function clear(part, forward) {
    const { posed, near, close, owner, weld, welded, n } = part, lift = part.push ??= new Float32Array(welded), gap = part.gap ??= new Float32Array(n);
    for (let pass = 0; pass < 4; pass++) {
      let moved = false;
      lift.fill(0);
      for (const k of close) {
        const { centre } = eyes[owner[k]], f = forward[owner[k]];
        const x = posed[3 * k] - centre.x, y = posed[3 * k + 1] - centre.y, z = posed[3 * k + 2] - centre.z, r = sqrt(x * x + y * y + z * z);
        gap[k] = r - shape.reach((x * f.x + y * f.y + z * f.z) / r);
      }
      for (let k = 0; k < near.length; k += 3) {
        const a = near[k], b = near[k + 1], c = near[k + 2];
        // The middle of a face lies lower than its corners by its sagitta.
        const ax = posed[3 * a], ay = posed[3 * a + 1], az = posed[3 * a + 2], bx = posed[3 * b], by = posed[3 * b + 1], bz = posed[3 * b + 2];
        const cx = posed[3 * c], cy = posed[3 * c + 1], cz = posed[3 * c + 2];
        const long = max((ax - bx) ** 2 + (ay - by) ** 2 + (az - bz) ** 2, (cx - bx) ** 2 + (cy - by) ** 2 + (cz - bz) ** 2, (ax - cx) ** 2 + (ay - cy) ** 2 + (az - cz) ** 2);
        if (min(gap[a], gap[b], gap[c]) > long / (6 * shape.cornea) + TOUCH) continue;
        const { centre } = eyes[owner[a]], f = forward[owner[a]];
        const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
        const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz, square = uu * vv - uv * uv || 1;
        let spots = FIXED;
        for (let ball = 0; ball < 2; ball++) {
          const o = ball * shape.offset, wx = centre.x + o * f.x - ax, wy = centre.y + o * f.y - ay, wz = centre.z + o * f.z - az;
          const uw = ux * wx + uy * wy + uz * wz, vw = vx * wx + vy * wy + vz * wz;
          const s = (vv * uw - uv * vw) / square, t = (uu * vw - uv * uw) / square, far = (uu - uv + vw - uw) / (uu + vv - 2 * uv || 1);
          if (s > 0 && t > 0 && s + t < 1) spots = spot(spots, s, t);
          if (uw > 0 && uw < uu) spots = spot(spots, uw / uu, 0);
          if (vw > 0 && vw < vv) spots = spot(spots, 0, vw / vv);
          if (far > 0 && far < 1) spots = spot(spots, 1 - far, far);
        }
        for (let j = 0; j < spots; j += 3) {
          const wa = SPOTS[j], wb = SPOTS[j + 1], wc = SPOTS[j + 2];
          const x = wa * ax + wb * bx + wc * cx - centre.x;
          const y = wa * ay + wb * by + wc * cy - centre.y;
          const z = wa * az + wb * bz + wc * cz - centre.z;
          const r = sqrt(x * x + y * y + z * z), short = shape.reach((x * f.x + y * f.y + z * f.z) / r) + .5 * TOUCH - r;
          if (short <= 0) continue;
          moved = true;
          if (wa) lift[weld[a]] = max(lift[weld[a]], short);
          if (wb) lift[weld[b]] = max(lift[weld[b]], short);
          if (wc) lift[weld[c]] = max(lift[weld[c]], short);
        }
      }
      if (!moved) return;
      for (let k = 0; k < n; k++) {
        const by = lift[weld[k]];
        if (!by) continue;
        const { centre } = eyes[owner[k]], x = posed[3 * k] - centre.x, y = posed[3 * k + 1] - centre.y, z = posed[3 * k + 2] - centre.z;
        const share = 1.05 * by / sqrt(x * x + y * y + z * z);
        posed[3 * k] += share * x;
        posed[3 * k + 1] += share * y;
        posed[3 * k + 2] += share * z;
      }
    }
  }

  function cover({ posed, covers, owner }) {
    for (const [a, b, thick] of covers) {
      const { centre } = eyes[owner[b]], i = 3 * a, j = 3 * b;
      const x = posed[j] - centre.x, y = posed[j + 1] - centre.y, z = posed[j + 2] - centre.z, r = sqrt(x * x + y * y + z * z);
      const short = sqrt((posed[i] - centre.x) ** 2 + (posed[i + 1] - centre.y) ** 2 + (posed[i + 2] - centre.z) ** 2) + thick - r;
      if (short <= 0) continue;
      posed[j] += short * x / r;
      posed[j + 1] += short * y / r;
      posed[j + 2] += short * z / r;
    }
  }

  // Shade the solved surface, blending into the baked normals at the edge.
  function shade(part) {
    const { posed, faces, weld, welded, n, hold, restNormal, active, influences } = part;
    const sum = part.sum ??= new Float32Array(3 * welded);
    sum.fill(0);
    for (let k = 0; k < faces.length; k += 3) {
      const a = 3 * faces[k], b = 3 * faces[k + 1], c = 3 * faces[k + 2];
      const ux = posed[b] - posed[a], uy = posed[b + 1] - posed[a + 1], uz = posed[b + 2] - posed[a + 2];
      const vx = posed[c] - posed[a], vy = posed[c + 1] - posed[a + 1], vz = posed[c + 2] - posed[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      for (let j = 0; j < 3; j++) {
        const w = 3 * weld[faces[k + j]];
        sum[w] += x;
        sum[w + 1] += y;
        sum[w + 2] += z;
      }
    }
    const out = part.posedNormal ??= new Float32Array(3 * n);
    out.set(restNormal);
    for (const t of active) {
      const w = influences[t.index], { normal } = t;
      if (w) for (let k = 0; k < 3 * n; k++) out[k] += w * normal[k];
    }
    (part.rawNormal ??= new Float32Array(3 * n)).set(out);
    for (let k = 0; k < n; k++) {
      const w = 3 * weld[k], d = hypot(sum[w], sum[w + 1], sum[w + 2]), s = d > 1e-14 ? hold[k] : 0;
      const e = hypot(out[3 * k], out[3 * k + 1], out[3 * k + 2]) || 1;
      for (let j = 0; j < 3; j++) out[3 * k + j] = (1 - s) * out[3 * k + j] / e + (s && s * sum[w + j] / d);
    }
  }

  // The mesh still adds its weighted targets, which make up `raw - base`.
  function write(part, key, posed, raw, base) {
    const { ids, geometry, n } = part, attribute = part.own[key], { array } = attribute;
    for (let k = 0; k < n; k++) {
      const i = 3 * ids[k], j = 3 * k;
      array[i] = posed[j] - raw[j] + base[j];
      array[i + 1] = posed[j + 1] - raw[j + 1] + base[j + 1];
      array[i + 2] = posed[j + 2] - raw[j + 2] + base[j + 2];
    }
    const { middles } = part, start = part.source[key].array, moved = (j, m) => j < 3 * n ? posed[j + m] - raw[j + m] : 0;
    for (let k = 0; k < middles.length; k += 3) {
      const i = 3 * middles[k], a = 3 * middles[k + 1], b = 3 * middles[k + 2];
      for (let m = 0; m < 3; m++) array[i + m] = start[i + m] + .5 * (moved(a, m) + moved(b, m));
    }
    attribute.clearUpdateRanges();
    for (const range of part.ranges) attribute.addUpdateRange(...range);
    attribute.needsUpdate = true;
    if (geometry.attributes[key] !== attribute) geometry.setAttribute(key, attribute);
  }

  function restore() {
    for (const { own, source, touched } of bound ?? []) for (const key in own) {
      for (const [start, count] of touched) own[key].array.set(source[key].array.subarray(start, start + count), start);
    }
  }

  let previous, meet, turned, shown = 0;
  function seat(level) {
    const part = bound[level];
    if (!part) return;
    if (!part.solved) {
      meet = solve(part, turned, meet);
      shade(part);
      part.solved = true;
    }
    // Attributes come from a shared template until the first solve.
    for (const key of ['position', 'normal']) part.own[key] ??= part.source[key].clone();
    write(part, 'position', part.posed, part.raw, part.base);
    write(part, 'normal', part.posedNormal, part.rawNormal, part.baseNormal);
  }
  return {
    // The parts are bound late because subdivision replaces the body geometry.
    apply(forward, weight, dip) {
      if (bound && bound.some(({ mesh, geometry }) => mesh.geometry !== geometry)) {
        restore();
        bound = previous = undefined;
      }
      if (!bound) bind();
      const now = [...forward.flatMap(f => [f.x, f.y, f.z]), ...weight, ...dip, ...bound.flatMap(part => part.active.map(t => part.influences[t.index]))];
      const same = previous && now.every((v, i) => v === previous[i]);
      previous = now;
      if (same && !bound.stale) return false;
      eyes.forEach((eye, e) => Object.assign(eye, { weight: weight[e], closed: min(1, weight[e]), dip: dip[e] }));
      if (!same) {
        turned = forward;
        meet = undefined;
        for (const part of bound) part.solved = false;
      }
      seat(0);
      if (shown) seat(shown);
      bound.stale = false;
      return !same;
    },
    // A level that is not on display waits until it is.
    show(level) {
      shown = level;
      if (level && bound && !bound.stale) seat(level);
    },
    restore() {
      if (!bound) return;
      restore();
      bound.stale = true;
    },
    // Posed position of a weighted sample on the first mesh, in the fitted frame.
    sample(row, out) {
      const { slots, posed } = bound[0];
      out.set(0, 0, 0);
      for (const [i, w] of row) {
        const k = 3 * slots.get(i);
        out.x += w * posed[k];
        out.y += w * posed[k + 1];
        out.z += w * posed[k + 2];
      }
      return out;
    },
    // Solved elevation of both margins, by even columns across the opening.
    line: e => ({ ...eyes[e].span, upper: eyes[e].upper, lower: eyes[e].lower }),
    get parts() {
      return bound;
    },
  };
}
