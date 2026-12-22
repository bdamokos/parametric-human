import { MathUtils, Vector3 } from 'three';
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
const SHUT = .0024;                 // thickness of a closed lid over the cornea
const LIFT = .0006;                 // most a pose raises a margin off the eye
const RISE = .42;                   // most the lower lid climbs, as a share of the opening
const EDGE = .004;                  // angle between two margins in contact


// Shares of a face to check: its middle and the middle of each edge.
const SPOTS = [1 / 3, 1 / 3, 1 / 3, .5, .5, 0, 0, .5, .5, .5, 0, .5];

// The corners stay put when the lower lid follows the gaze.
const taper = c => sin(Math.PI * c / (COLUMNS - 1)) ** .6;
const elevation = (y, z) => atan2(y, max(1e-4, z));

function gather(mesh, eyes) {
  const { geometry } = mesh, { position } = geometry.attributes, slots = new Map(), ids = [], owner = [];
  const p = new Vector3();
  for (let i = 0; i < position.count; i++) {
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
function runs(ids) {
  const out = [];
  for (const i of [...ids].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && i - last[1] < 64) last[1] = i;
    else out.push([i, i]);
  }
  return out.map(([a, b]) => [3 * a, 3 * (b - a + 1)]);
}

function bindMesh(mesh, eyes, lines) {
  const { geometry } = mesh, source = { position: geometry.attributes.position, normal: geometry.attributes.normal };
  const { slots, ids, owner } = gather(mesh, eyes), n = ids.length, influences = mesh.morphTargetInfluences;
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
  const faces = [], full = geometry.userData.fullIndex ?? geometry.index;
  for (let k = 0; k < full.count; k += 3) {
    const f = [slots.get(full.getX(k)), slots.get(full.getX(k + 1)), slots.get(full.getX(k + 2))];
    if (f.every(v => v !== undefined)) faces.push(...f);
  }
  return {
    mesh, geometry, source, slots, ids, owner, n, influences, targets, base, baseNormal, weld, welded, faces: Uint16Array.from(faces),
    own: null, ranges: runs(ids), curves: lines && lines.map(line => line && ['upper', 'lower'].map(key =>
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
    part.drape = new Float32Array(n);
    part.cling = new Float32Array(n);
    part.under = new Float32Array(n);
    part.column = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const { centre, margin } = eyes[owner[k]];
      const x = p0[3 * k] - centre.x, y = p0[3 * k + 1] - centre.y, z = p0[3 * k + 2] - centre.z, r = hypot(x, y, z);
      part.height[k] = r - neutral(z / r);
      part.floor[k] = clamp(part.height[k], TOUCH, SKIN);
      part.hold[k] = 1 - smoothstep(r, HOLD, REACH);
      const { upper, lower, across } = margin, u = part.column[k] = across(x);
      const up = elevation(y, z) - lerpAt(upper, u), middle = .5 * (lerpAt(upper, u) + lerpAt(lower, u));
      // Skin of the upper lid follows its margin, less towards the crease.
      const side = across.inside(x);
      const above = elevation(y, z) > middle;
      part.follow[k] = above ? side * (1 - smoothstep(up, .12, .85)) : 0;
      const off = above ? up : lerpAt(lower, u) - elevation(y, z);
      part.cling[k] = side * (1 - smoothstep(off, .10, .55));
      part.drape[k] = above ? across.inside(x) * (1 - smoothstep(up, .75, 1.15)) : 0;
      part.under[k] = above ? 0 : side * taper(u) * (1 - smoothstep(lerpAt(lower, u) - elevation(y, z), .1, .6));
    }
    // Long flat faces that lie close to the eye can dip into it.
    const near = [], span = (a, b) => (p0[3 * a] - p0[3 * b]) ** 2 + (p0[3 * a + 1] - p0[3 * b + 1]) ** 2 + (p0[3 * a + 2] - p0[3 * b + 2]) ** 2;
    for (let j = 0; j < part.faces.length; j += 3) {
      const [a, b, c] = part.faces.subarray(j, j + 3), dip = max(span(a, b), span(b, c), span(c, a)) / (6 * shape.cornea);
      if (dip > .3 * TOUCH && min(part.height[a], part.height[b], part.height[c]) < dip + .0025) near.push(a, b, c);
    }
    part.near = Uint16Array.from(near);
    for (const t of part.active) {
      t.height = new Float32Array(n);
      const closing = t.name.startsWith('blink');
      for (let k = 0; k < n; k++) {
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
  function profile(part, position, e) {
    const { centre } = eyes[e], { left, width } = eyes[e].span;
    return part.curves[e].map(curve => {
      const points = curve.map(row => {
        let x = -centre.x, y = -centre.y, z = -centre.z;
        for (const [k, w] of row) {
          x += w * position[3 * k];
          y += w * position[3 * k + 1];
          z += w * position[3 * k + 2];
        }
        return [x, elevation(y, z)];
      }).sort((a, b) => a[0] - b[0]);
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
      eye.margin = { upper, lower, across };
    }
    for (const part of bound) prepare(part);
  }

  function solve(part, forward, meet) {
    const { n, rest, active, influences, owner, height, floor, hold, follow, drape, cling, under, column } = part;
    const p = part.blend ??= new Float32Array(3 * n), h = part.lift ??= new Float32Array(n);
    p.set(rest);
    h.set(height);
    for (const t of active) {
      const w = influences[t.index];
      if (!w) continue;
      const { delta, height: rise } = t;
      for (let k = 0; k < 3 * n; k++) p[k] += w * delta[k];
      for (let k = 0; k < n; k++) h[k] += w * rise[k];
    }
    (part.raw ??= new Float32Array(3 * n)).set(p);
    const taken = meet ?? eyes.map((eye, e) => {
      const [upper, lower] = profile(part, p, e), { margin } = eye;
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
      // Stacked targets close the lid more than once. Give each column the
      // share of the travel that brings the margins together.
      const share = upper.map((u, c) => u < line[c] ? clamp((margin.upper[c] - line[c]) / (margin.upper[c] - u || 1), 0, 1) : 1);
      return { eye, line, drop, share, shift: null };
    });
    for (let k = 0; k < n; k++) {
      const share = drape[k] ? 1 - drape[k] * (1 - lerpAt(taken[owner[k]].share, column[k])) : 1;
      if (share === 1) continue;
      for (let j = 3 * k; j < 3 * k + 3; j++) p[j] = rest[j] + share * (p[j] - rest[j]);
      h[k] = height[k] + share * (h[k] - height[k]);
    }
    for (const [e, item] of taken.entries()) item.shift ??= profile(part, p, e)[0].map((u, c) => {
      const gap = u - item.line[c];
      return gap < 0 ? -gap : -gap * smoothstep(min(1, item.eye.closed), .86, 1);
    });
    const out = part.posed ??= new Float32Array(3 * n);
    for (let pass = 0; ; pass++) {
      for (let k = 0; k < n; k++) {
        const { centre } = eyes[owner[k]], f = forward[owner[k]], s = hold[k];
        let x = p[3 * k] - centre.x, y = p[3 * k + 1] - centre.y, z = p[3 * k + 2] - centre.z;
        const u = eyes[owner[k]].margin.across(x);
        const turn = follow[k] ? follow[k] * lerpAt(taken[owner[k]].shift, u) : under[k] * (eyes[owner[k]].dip + (under[k] ? lerpAt(taken[owner[k]].drop, u) : 0));
        if (turn) {
          const c = cos(turn), d = sin(turn);
          [y, z] = [y * c + z * d, z * c - y * d];
        }
        const r = hypot(x, y, z), surface = shape.reach((x * f.x + y * f.y + z * f.z) / r);
        // A margin slides on the eye. Only skin further off lifts away from it.
        const rise = h[k] - height[k], lift = rise > LIFT ? rise - cling[k] * (rise - LIFT) : rise;
        const wanted = surface + max(floor[k], height[k] + lift);
        const scale = (r + s * (wanted - r)) / r;
        out[3 * k] = centre.x + x * scale;
        out[3 * k + 1] = centre.y + y * scale;
        out[3 * k + 2] = centre.z + z * scale;
      }
      clear(part, forward);
      if (meet) break;
      // Skin near the corners follows its margin only in part, so look again.
      let apart = true;
      for (const [e, eye] of eyes.entries()) {
        const [upper, lower] = profile(part, out, e);
        Object.assign(eye, { upper, lower });
        const { shift } = taken[e], still = eye.closed > .98 ? 1 : 0;
        const error = upper.map((u, c) => {
          const over = lower[c] + .5 * EDGE - u;
          return over > 0 ? over : still * over;
        });
        if (error.every(v => abs(v) < .3 * EDGE)) continue;
        apart = false;
        // Even out the correction. The corners belong to both lids and stay.
        for (let c = 1; c < COLUMNS - 1; c++) shift[c] += min(1, .5 * min(c, COLUMNS - 1 - c)) * (.25 * error[c - 1] + .6 * error[c] + .25 * error[c + 1]);
      }
      if (apart || pass === 3) break;
    }
    return taken;
  }

  // Raise the corners of any face whose middle or edges dip into the eye.
  function clear(part, forward) {
    const { posed, near, owner, weld, welded, n } = part, lift = part.push ??= new Float32Array(welded);
    for (let pass = 0; pass < 4; pass++) {
      let moved = false;
      lift.fill(0);
      for (let k = 0; k < near.length; k += 3) {
        const a = near[k], b = near[k + 1], c = near[k + 2], { centre } = eyes[owner[a]], f = forward[owner[a]];
        for (let j = 0; j < 4; j++) {
          const wa = SPOTS[3 * j], wb = SPOTS[3 * j + 1], wc = SPOTS[3 * j + 2];
          const x = wa * posed[3 * a] + wb * posed[3 * b] + wc * posed[3 * c] - centre.x;
          const y = wa * posed[3 * a + 1] + wb * posed[3 * b + 1] + wc * posed[3 * c + 1] - centre.y;
          const z = wa * posed[3 * a + 2] + wb * posed[3 * b + 2] + wc * posed[3 * c + 2] - centre.z;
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
    attribute.clearUpdateRanges();
    for (const range of part.ranges) attribute.addUpdateRange(...range);
    attribute.needsUpdate = true;
    if (geometry.attributes[key] !== attribute) geometry.setAttribute(key, attribute);
  }

  function restore() {
    for (const part of bound ?? []) if (part.own) for (const [key, values] of [['position', part.base], ['normal', part.baseNormal]]) {
      const { array } = part.own[key];
      for (let k = 0; k < part.n; k++) for (let j = 0; j < 3; j++) array[3 * part.ids[k] + j] = values[3 * k + j];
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
    part.own ??= { position: part.source.position.clone(), normal: part.source.normal.clone() };
    write(part, 'position', part.posed, part.raw, part.base);
    write(part, 'normal', part.posedNormal, part.rawNormal, part.baseNormal);
  }
  return {
    // The parts are bound late because subdivision replaces the body geometry.
    apply(forward, closed, dip) {
      if (bound && bound.some(({ mesh, geometry }) => mesh.geometry !== geometry)) {
        restore();
        bound = previous = undefined;
      }
      if (!bound) bind();
      const now = [...forward.flatMap(f => [f.x, f.y, f.z]), ...closed, ...dip, ...bound.flatMap(part => part.active.map(t => part.influences[t.index]))];
      const same = previous && now.every((v, i) => v === previous[i]);
      previous = now;
      if (same && !bound.stale) return false;
      eyes.forEach((eye, e) => Object.assign(eye, { closed: closed[e], dip: dip[e] }));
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
    release() {
      for (const { geometry, own, source } of bound ?? []) {
        if (!own) continue;
        for (const key of ['position', 'normal']) if (geometry.attributes[key] === own[key]) geometry.setAttribute(key, source[key]);
      }
    },
  };
}
