// Fixed-length chains in a wrist frame. +Z points along the middle
// finger, -Y towards the palm. Dimensions in metres.
import { add, clamp, cross, dot, mul, rotate, sub } from './vectors.mjs';

// Joint proportions adapted from Cao et al. (2021), doi:10.3390/app11135857.
// Distal lengths include the fingertip. The solver targets the pad centre.
export function handAnatomy(side, H, W) {
  const sign = side === 'right' ? 1 : -1;
  const indexX = 0.264 * W;
  const fingers = [
    ['index', Math.sqrt(Math.max(0, (0.476 * H) ** 2 - indexX ** 2)), indexX, 0.231, 0.128, 0.129, 0.1],
    ['middle', 0.455 * H, 0, 0.258, 0.151, 0.136, 0.102],
    ['ring', 0.421 * H, -0.208 * W, 0.241, 0.145, 0.138, 0.093],
    ['pinky', 0.378 * H, -0.414 * W, 0.192, 0.1, 0.125, 0.08],
  ].map(([name, z, x, a, b, c, base]) => {
    const r0 = base * W;
    return {
      name,
      mcp: [sign * x, 0, z],
      l1: a * H,
      l2: b * H,
      l3: c * H,
      r0,
      r1: 0.9 * r0,
      r2: 0.8 * r0,
      r3: 0.68 * r0,
    };
  });
  const thumb = {
    basePos: [sign * W * 0.42, -H * 0.028, H * 0.1],
    tMeta: H * 0.24,
    tl1: H * 0.19,
    tl2: H * 0.15,
    tr0: H * 0.05,
    tr1: H * 0.048,
    tr2: H * 0.042,
  };
  return { handLength: H, thumbSign: sign, fingers, thumb };
}

// Reconstruct the links independently from the solved joint angles.
// Shorten the last segment by the radius of its rounded end.
export function fingerLinks(anatomy, pose, wrist, frame) {
  const { palmAxisX: x, palmAxisY: y, palmAxisZ: z } = frame;
  const toPart = ([i, j, k]) => add(wrist, add(add(mul(x, i), mul(y, j)), mul(z, k)));
  const links = [];
  function chain(digit, base, lengths, radii, directions, contact) {
    let a = toPart(base);
    for (let i = 0; i < 3; i++) {
      const radius = radii[i],
        direction = directions[i];
      base = add(base, mul(direction, lengths[i] - (i === 2 ? radius : 0)));
      const b = toPart(base);
      links.push({ digit, a, b, radius, direction, pad: i === 2 && contact });
      a = b;
    }
  }
  const { thumb: t, thumbSign: sign } = anatomy;
  const { yaw, pitch, roll, flex1, flex2 } = pose.thumb;
  const thumbDirections = [0, flex1, flex1 + flex2].map((angle) => {
    const i = -sign * Math.sin(angle) * Math.sin(roll),
      j = -Math.sin(angle) * Math.cos(roll),
      k = Math.cos(angle);
    return rotate(
      [i, j * Math.cos(pitch) - k * Math.sin(pitch), j * Math.sin(pitch) + k * Math.cos(pitch)],
      sign * yaw,
    );
  });
  chain('thumb', t.basePos, [t.tMeta, t.tl1, t.tl2], [t.tr0, t.tr1, t.tr2], thumbDirections, true);
  anatomy.fingers.forEach((f, i) => {
    const { angles, yaw, pad } = pose.fingers[i];
    let bend = 0;
    const directions = angles.map((angle) => {
      bend += angle;
      return rotate([0, -Math.sin(bend), Math.cos(bend)], yaw);
    });
    chain(f.name, f.mcp, [f.l1, f.l2, f.l3], [f.r1, f.r2, f.r3], directions, !!pad);
  });
  return links;
}

// Closest pair on AB and PQ. Check the boundary of the parameter
// square, then the common perpendicular if the lines are nonparallel.
const along = (a, d, t) => add(a, mul(d, t));
function distanceSquared(a, b, p, q) {
  const d = sub(b, a),
    e = sub(q, p),
    w = sub(p, a);
  const dd = dot(d, d),
    ee = dot(e, e);
  let squared = Infinity;
  function candidate(x, y) {
    const diff = sub(along(a, d, x), along(p, e, y));
    const value = dot(diff, diff);
    squared = Math.min(squared, value);
  }
  candidate(0, ee ? clamp(-dot(w, e) / ee, 0, 1) : 0);
  candidate(1, ee ? clamp(dot(sub(b, p), e) / ee, 0, 1) : 0);
  candidate(dd ? clamp(dot(w, d) / dd, 0, 1) : 0, 0);
  candidate(dd ? clamp(dot(sub(q, a), d) / dd, 0, 1) : 0, 1);
  const n = cross(d, e),
    nn = dot(n, n);
  if (nn > 0) {
    const x = dot(cross(w, e), n) / nn;
    // Reproject from one parameter. Two independently rounded line
    // parameters can put near-parallel points far apart along the edge.
    if (x > 0 && x < 1) {
      const y = dot(sub(along(a, d, x), p), e) / ee;
      if (y > 0 && y < 1) candidate(x, y);
    }
  }
  return squared;
}

function segmentBoxSquared(a, b, half) {
  const d = sub(b, a);
  const cuts = [0, 1];
  for (let i = 0; i < 3; i++) {
    if (!d[i]) continue;
    const t0 = (-half[i] - a[i]) / d[i],
      t1 = (half[i] - a[i]) / d[i];
    if (t0 > 0 && t0 < 1) cuts.push(t0);
    if (t1 > 0 && t1 < 1) cuts.push(t1);
  }
  cuts.sort((x, y) => x - y);
  let nearest = Infinity;
  for (let k = 1; k < cuts.length; k++) {
    const lo = cuts[k - 1],
      hi = cuts[k],
      mid = (lo + hi) / 2;
    if (lo === hi) continue;
    let slope = 0,
      curvature = 0;
    for (let i = 0; i < 3; i++) {
      const x = a[i] + d[i] * mid;
      if (Math.abs(x) <= half[i]) continue;
      slope += d[i] * (a[i] - Math.sign(x) * half[i]);
      curvature += d[i] * d[i];
    }
    const t = curvature ? clamp(-slope / curvature, lo, hi) : mid;
    let squared = 0;
    for (let i = 0; i < 3; i++) squared += Math.max(0, Math.abs(a[i] + d[i] * t) - half[i]) ** 2;
    if (squared === 0) return 0;
    nearest = Math.min(nearest, squared);
  }
  return nearest;
}

// In section coordinates the grasped edge runs along X. Check the
// complete links, including the three unloaded fingers of a pinch.
function touchesPart(a, b, r, { half, depth, round, slope, offset, span }) {
  if (round) {
    const d = sub(b, a);
    const t = clamp((-a[1] * d[1] + (half - a[2]) * d[2]) / (d[1] ** 2 + d[2] ** 2 || 1), 0, 1);
    return Math.hypot(a[1] + t * d[1], a[2] + t * d[2] - half) < half + r;
  }
  if (slope) {
    // Clip against both inclined faces of the corner, expanded by r.
    let lo = 0,
      hi = 1;
    for (const sign of [-1, 1]) {
      const gap = (p) => sign * p[1] - slope * p[2] - r * Math.hypot(1, slope);
      const u = gap(a),
        v = gap(b);
      if (u >= 0 && v >= 0) return false;
      if (u >= 0) lo = Math.max(lo, u / (u - v));
      if (v >= 0) hi = Math.min(hi, u / (u - v));
    }
    return hi > lo;
  }
  const center = [-offset, 0, depth / 2];
  return segmentBoxSquared(sub(a, center), sub(b, center), [span, half, depth / 2]) < r * r;
}

export function clearLinks(links, trim, section) {
  const { x, y, z, origin } = section;
  const local = (p) => [x, y, z].map((axis) => dot(sub(p, origin), axis));
  for (const [i, link] of links.entries()) {
    const a = local(link.a),
      b = local(link.b);
    if (touchesPart(a, b, link.radius - 1e-8, section)) return false;
    for (const box of trim) {
      const center = box.map(([lo, hi]) => (lo + hi) / 2);
      if (
        segmentBoxSquared(
          sub(a, center),
          sub(b, center),
          box.map(([lo, hi]) => (hi - lo) / 2),
        ) <
        link.radius ** 2
      )
        return false;
    }
    for (let j = 0; j < i; j++) {
      const other = links[j];
      if (
        link.digit !== other.digit &&
        distanceSquared(link.a, link.b, other.a, other.b) < (link.radius + other.radius) ** 2
      )
        return false;
    }
  }
  return true;
}
