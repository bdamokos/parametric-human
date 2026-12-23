// A grasp is solved once in the moving part's coordinates. The thumb and
// fingers must get onto opposite sides of the feature, even on a short lip.
import { partVertices } from './rigid-motion.mjs';
import {
  add,
  clamp,
  cross,
  DEG,
  dot,
  finite,
  handSide,
  mul,
  positive,
  rotate,
  sub,
  triple,
  unit,
} from './vectors.mjs';
import { handAnatomy, fingerLinks, clearLinks } from './grip-hand.mjs';

function gripLimits(limits = {}) {
  if (!limits || typeof limits !== 'object' || Array.isArray(limits)) throw TypeError('Expected finger limits');
  const defaults = { minExtensionBendDeg: 0, maxFingerBendDeg: 105, maxApertureM: 0.115 };
  const values = {};
  for (const k of Object.keys(limits))
    if (!Object.hasOwn(defaults, k)) throw RangeError('Unknown finger limit ' + k);
  for (const [k, d] of Object.entries(defaults)) {
    const v = finite(limits[k] ?? d, k);
    if (v < 0 || v > (k === 'maxApertureM' ? 0.3 : 120)) throw RangeError('Invalid ' + k);
    values[k] = v;
  }
  if (values.minExtensionBendDeg > values.maxFingerBendDeg) throw RangeError('Empty finger range');
  return values;
}

// In the section frame X runs along the handle, Y towards the fingers,
// +Z into the part. Bound the purchase by the actual width and depth.
function gripSection(part, point, normal, side, reverse = false) {
  // Snap accepted anchors to the exact surface before fitting. Even a
  // small tilt in the input normal can otherwise push a pad inside.
  let z = mul(normal, -1);
  const center = part.center ?? [0, 0, 0];
  const delta = sub(point, center);
  let x, half, depth, span, slope;
  const round = part.type === 'cylinder';
  if (round) {
    x = part.horizontal ? rotate([1, 0, 0], part.yaw ?? 0) : [0, 1, 0];
    if (Math.abs(dot(x, z)) > 1e-6) return null;
    z = unit(sub(z, mul(x, dot(x, z))));
    half = part.radius;
    depth = half * 2;
    span = part.height / 2;
  } else if (part.type === 'prism') {
    // At a longitudinal arris the normal bisects two actual faces. Reject
    // anchors on the circumcircle between corners, where there is no solid.
    const n = part.sides ?? 3,
      yaw = part.yaw ?? 0;
    x = part.horizontal ? rotate([1, 0, 0], yaw) : [0, 1, 0];
    const radial = sub(delta, mul(x, dot(delta, x)));
    if (Math.abs(dot(normal, x)) > 1e-6 || Math.hypot(...sub(radial, mul(normal, part.radius))) > 0.0001)
      return null;
    const local = rotate(normal, -yaw);
    const a = Math.atan2(part.horizontal ? -local[1] : local[0], -local[2]);
    if (Math.cos(n * a) < 1 - 1e-8) return null;
    const corner = (Math.round((n * a) / (2 * Math.PI)) * 2 * Math.PI) / n;
    const radialX = Math.sin(corner);
    z = rotate(part.horizontal ? [0, radialX, Math.cos(corner)] : [-radialX, 0, Math.cos(corner)], yaw);
    half = 0;
    depth = part.radius * (1 - Math.cos((2 * Math.PI) / n));
    span = part.height / 2;
    slope = 1 / Math.tan(Math.PI / n);
  } else if (part.half) {
    const axes = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ].map((a, i) => ({ a: rotate(a, part.yaw ?? 0), h: part.half[i] }));
    const face = axes.find((v) => Math.abs(dot(v.a, z)) > 0.99999);
    if (!face) return null;
    z = mul(face.a, Math.sign(dot(face.a, z)));
    const [bar, width] = axes.filter((v) => v !== face).sort((a, b) => b.h - a.h);
    x = bar.a;
    half = width.h;
    depth = face.h * 2;
    span = bar.h;
  } else return null;
  if (!slope && Math.abs(dot(delta, z) + depth / 2) > 0.0001) return null;
  // Thumb uppermost on a vertical handle. Palm down on a horizontal one.
  if (Math.abs(x[1]) > 0.5 ? side === 'left' : dot(cross(z, x), [0, 1, 0]) < 0) x = mul(x, -1);
  if (reverse) x = mul(x, -1);
  const y = cross(z, x);
  if (Math.abs(dot(delta, y)) > (round ? 0.0001 : half + 0.0001) || Math.abs(dot(delta, x)) > span + 0.0001)
    return null;
  return {
    x,
    y,
    z,
    half,
    depth,
    span,
    offset: dot(delta, x),
    origin: sub(add(center, mul(x, dot(delta, x))), mul(z, slope ? part.radius : depth / 2)),
    round,
    ...(slope ? { slope } : {}),
  };
}

function gripBasis(section, theta) {
  const { x, y, z } = section;
  const c = Math.cos(theta),
    s = Math.sin(theta);
  return { palmAxisX: x, palmAxisY: add(mul(y, c), mul(z, -s)), palmAxisZ: add(mul(y, s), mul(z, c)) };
}

// Solve a fixed-length three-link chain by sampling the pad's incidence,
// then solving the proximal two links by the cosine rule. Work at the
// centre of the pulp, one tip radius short of the end of the last link.
function closeFinger(f, theta, offset, depth, width, inset, limits, wrap, slope) {
  const y = offset + Math.cos(theta) * f.mcp[1] + Math.sin(theta) * f.mcp[2];
  const z = -depth - Math.sin(theta) * f.mcp[1] + Math.cos(theta) * f.mcp[2];
  const a = f.l1,
    b = f.l2,
    c = f.l3 - f.r3;
  const scale = Math.hypot(1, slope);
  const ty = (width + f.r3 * scale) * Math.cos(wrap),
    tz = inset + (width + f.r3) * Math.sin(wrap);
  let best = null;
  for (let i = 0; i < 32; i++) {
    const phi = Math.atan(slope) - (62 + 3 * i) * DEG;
    const dy = ty - y - c * Math.sin(phi),
      dz = tz - z - c * Math.cos(phi);
    const cos = (dy * dy + dz * dz - a * a - b * b) / (2 * a * b);
    if (Math.abs(cos) > 1) continue;
    const beta = Math.acos(cos);
    const alpha = theta - Math.atan2(dy, dz) - Math.atan2(b * Math.sin(beta), a + b * cos);
    const gamma = theta - alpha - beta - phi;
    if (
      Math.min(alpha, beta, gamma) < limits.minExtensionBendDeg * DEG ||
      Math.max(alpha, beta, gamma) > limits.maxFingerBendDeg * DEG ||
      alpha > 1.55 ||
      beta < 0.1 ||
      gamma < 0.05 ||
      gamma > 1.36
    )
      continue;
    const pipY = y + a * Math.sin(theta - alpha),
      pipZ = z + a * Math.cos(theta - alpha);
    const dipY = pipY + b * Math.sin(theta - alpha - beta),
      dipZ = pipZ + b * Math.cos(theta - alpha - beta);
    // The distal segment must approach from outside the tangent at
    // the pad. The middle link stays outside the circular cross-section.
    if (slope) {
      if (y - z * slope < f.r0 * scale || pipY - pipZ * slope < f.r1 * scale || dipY - dipZ * slope < f.r2 * scale)
        continue;
    } else if (Math.min(y - f.r0, pipY - f.r1) < width) continue;
    if (wrap) {
      if (Math.sin(phi + wrap) > 0) continue;
      const t = clamp(((inset - pipZ) * (dipZ - pipZ) - pipY * (dipY - pipY)) / (b * b), 0, 1);
      if (Math.hypot(pipY + t * (dipY - pipY), pipZ - inset + t * (dipZ - pipZ)) < width + f.r2) continue;
    } else if (!slope && dipY - f.r2 < width) continue;
    const cost =
      (gamma - beta * 0.65) ** 2 + 0.3 * (alpha - 0.42) ** 2 + 0.1 * (beta - 1.2) ** 2 + 0.1 * (phi + 1.6) ** 2;
    if (!best || cost < best.cost)
      best = {
        name: f.name,
        yaw: 0,
        angles: [alpha, beta, gamma],
        cost,
        far: Math.max(pipZ + f.r1, dipZ + f.r2, tz + f.r3),
        pad: [f.mcp[0], ty, tz],
      };
  }
  return best;
}

// Thumb abduction/opposition and flexion are independent of the four rays.
// For a given amount of flex, solve pitch and yaw to aim the pulp exactly.
function closeThumb(t, sign, theta, offset, depth, width, inset, slope) {
  const [x, y, z] = t.basePos;
  const scale = Math.hypot(1, slope);
  const ty = -width - t.tr2 * scale,
    dy = ty - offset,
    dz = depth + inset;
  const Y = dy * Math.cos(theta) - dz * Math.sin(theta) - y;
  const Z = dy * Math.sin(theta) + dz * Math.cos(theta) - z;
  const a = t.tMeta,
    b = t.tl1,
    c = t.tl2 - t.tr2;
  let best = null;
  for (let i = 1; i <= 27; i++) {
    const f = i * 0.045,
      g = 0.74 * f,
      bend = b * Math.sin(f) + c * Math.sin(f + g);
    const h = a + b * Math.cos(f) + c * Math.cos(f + g);
    const dx2 = h * h + bend * bend - Y * Y - Z * Z;
    if (dx2 < 0) continue;
    const dx = -sign * Math.sqrt(dx2);
    for (const roll of [1.32, 1.58, 1.85, 2.1]) {
      const cy = -bend * Math.cos(roll),
        cx = -sign * bend * Math.sin(roll);
      if (Math.abs(Y) > Math.hypot(cy, h)) continue;
      const pitch = Math.atan2(cy, h) - Math.asin(clamp(Y / Math.hypot(cy, h), -1, 1));
      const forward = cy * Math.sin(pitch) + h * Math.cos(pitch);
      const yaw = sign * (Math.atan2(dx, Z) - Math.atan2(cx, forward));
      if (pitch < -0.2 || pitch > 1.36 || yaw < -0.65 || yaw > 0.85 || forward < 0) continue;
      const u = f + g,
        ly = -Math.sin(u) * Math.cos(roll),
        lz = Math.cos(u);
      const py = ly * Math.cos(pitch) - lz * Math.sin(pitch);
      const pz =
        (ly * Math.sin(pitch) + lz * Math.cos(pitch)) * Math.cos(yaw) +
        Math.sin(u) * Math.sin(roll) * Math.sin(yaw);
      const side = py * Math.cos(theta) + pz * Math.sin(theta);
      const advance = pz * Math.cos(theta) - py * Math.sin(theta);
      if ((side + slope * advance) * c < (t.tr1 - t.tr2 + 0.0002) * scale) continue;
      const cost =
        0.08 * (roll - 1.42) ** 2 +
        600 * (x + dx - sign * 0.012) ** 2 +
        0.15 * (yaw - 0.12) ** 2 +
        0.12 * (pitch - 0.7) ** 2 +
        0.2 * (f - 0.5) ** 2;
      if (!best || cost < best.cost)
        best = { yaw, pitch, roll, flex1: f, flex2: g, cost, pad: [x + dx, ty, inset] };
    }
  }
  return best;
}

// On a broad flat face the target is a plane. Solve the base angle for
// tangency at each candidate curvature, leaving the purchase free. A small
// fan about the centre of the hand separates neighbours as they extend.
function panelFinger(f, theta, offset, depth, width, section, limits, yaw) {
  const cy = Math.cos(yaw),
    sy = Math.sin(yaw),
    c = Math.cos(theta),
    s = Math.sin(theta);
  const y0 = offset + c * f.mcp[1] + s * f.mcp[2],
    z0 = -depth - s * f.mcp[1] + c * f.mcp[2];
  const lengths = [f.l1, f.l2, f.l3 - f.r3],
    radii = [f.r1, f.r2, f.r3];
  const min = limits.minExtensionBendDeg * DEG,
    max = limits.maxFingerBendDeg * DEG;
  const tilt = Math.atan2(s * cy, c);
  let best = null;
  for (let i = 8; i <= (section.stops?.length ? 100 : 60); i += 2) {
    const beta = i * DEG,
      gamma = Math.max(min, 0.58 * beta);
    const x = f.l1 + f.l2 * Math.cos(beta) + lengths[2] * Math.cos(beta + gamma);
    const y = f.l2 * Math.sin(beta) + lengths[2] * Math.sin(beta + gamma);
    const sine = (y0 - width - f.r3) / (Math.hypot(x, y) * Math.hypot(c, s * cy));
    if (Math.abs(sine) > 1) continue;
    const alpha = tilt - Math.atan2(y, x) + Math.asin(sine);
    if (Math.min(alpha, beta) < min || Math.max(alpha, beta, gamma) > max || alpha > 1.55) continue;
    const angles = [alpha, beta, gamma];
    let px = f.mcp[0],
      py = y0,
      pz = z0,
      bend = 0,
      far = 0;
    for (let k = 0; k < 3; k++) {
      bend += angles[k];
      const reach = lengths[k] * Math.cos(bend),
        drop = lengths[k] * Math.sin(bend);
      px += reach * sy;
      py += s * reach * cy - c * drop;
      pz += c * reach * cy + s * drop;
      if (py - radii[k] < width - 1e-8) {
        far = Infinity;
        break;
      }
      far = Math.max(far, pz + radii[k]);
    }
    if (far > section.depth || pz < f.r3 || bend - tilt > 2) continue;
    if (
      section.stops?.some(
        (stop) => far + 0.003 > stop.z && px + f.r3 + 0.003 > stop.min && px - f.r3 - 0.003 < stop.max,
      )
    )
      continue;
    const cost = (beta - 0.36) ** 2 + 0.35 * (bend - tilt - 0.62) ** 2 + 0.2 * (alpha - 0.65) ** 2;
    if (!best || cost < best.cost) best = { name: f.name, yaw, angles, cost, pad: [px, py, pz], far };
  }
  return best;
}

function fitGrip(section, anatomy, limits, style, trim) {
  const { depth, round, slope = 0 } = section;
  if (depth < 0.006) return null;
  const h = anatomy.handLength;
  let best = null;
  const panel = !round && !slope && depth >= 0.35 * h;
  const wraps = round && style !== 'pinch' ? [48, 30, 0] : [0];
  // At a corner, solve for a purchase on each adjoining face. Pad centres
  // are offset from the face along its normal, not from a surrogate bar.
  const insets = slope
    ? [0.2, 0.24, 0.16, 0.12, 0.08].flatMap((a) => [0.04, 0.08, 0.12, 0.16].map((b) => [a * h, b * h]))
    : [[round ? depth / 2 : Math.min(depth * 0.42, 0.053 * h)]];
  const inclinations = slope
    ? [10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65]
    : [44, 50, 56, 38, 62, 32, 68, 74, 26, 20];
  const offsets = slope
    ? [0.11, 0.15, 0.19, 0.23, 0.27, 0.31, 0.35, 0.39, 0.43, 0.47, 0.51]
    : [0.12, 0.16, 0.2, 0.24, 0.28, 0.32, 0.36];
  for (const [inset, opposition = inset] of insets)
    for (const wrap of wraps) {
      const half = section.half + inset * slope;
      const span = Math.hypot(2 * section.half + (inset + opposition) * slope, inset - opposition);
      if (span > limits.maxApertureM || span > h * 0.58 || (slope && Math.max(inset, opposition) + 0.012 > depth))
        continue;
      for (const degree of inclinations) {
        const theta = degree * DEG;
        for (const share of [0.53, 0.56, 0.5, 0.59, 0.47, 0.44, 0.41, 0.38, 0.35, 0.32]) {
          const d = share * h;
          for (const lift of offsets) {
            const offset = (slope ? 0 : half) + lift * h - anatomy.fingers[1].mcp[2] * Math.sin(theta);
            const thumb = closeThumb(
              anatomy.thumb,
              anatomy.thumbSign,
              theta,
              offset,
              d,
              slope ? opposition * slope : half,
              opposition,
              slope,
            );
            if (!thumb) continue;
            const fingers = anatomy.fingers.map((f, i) => {
              if (panel && (style !== 'pinch' || !i)) {
                return panelFinger(
                  f,
                  theta,
                  offset,
                  d,
                  half,
                  section,
                  limits,
                  anatomy.thumbSign * (1.5 - i) * 0.084,
                );
              }
              if (style !== 'pinch' || !i)
                return closeFinger(f, theta, offset, d, half, inset, limits, wrap * DEG, slope);
              // Keep the remaining rays clear of the index-thumb contact.
              const angles = [0.08, 0.42, 0.3].map((x) =>
                clamp(x, limits.minExtensionBendDeg * DEG, limits.maxFingerBendDeg * DEG),
              );
              return { name: f.name, yaw: 0, angles, cost: 0 };
            });
            if (fingers.some((f) => !f)) continue;
            const cost =
              thumb.cost +
              fingers.reduce((v, f) => v + f.cost, 0) / 4 +
              0.25 * (theta - 0.82) ** 2 +
              (panel
                ? 2 * (theta - 26 * DEG) ** 2 + 5 * (share - 0.5) ** 2 + 5 * (lift - 0.2) ** 2
                : round
                  ? 0
                  : 1.8 * theta ** 2);
            if (best && cost >= best.cost) continue;
            const digits = [thumb, ...fingers];
            if (digits.some((f) => f.pad && Math.abs(section.offset + f.pad[0]) > section.span)) continue;
            const pose = { theta, offset, depth: d, fingers, thumb, cost };
            const frame = gripBasis(section, theta);
            const wrist = add(section.origin, sub(mul(section.y, offset), mul(section.z, d)));
            const links = fingerLinks(anatomy, pose, wrist, frame);
            if (!clearLinks(links, trim, section)) continue;
            best = { cost, wrist, frame, links, fingers, thumb };
          }
        }
      }
      if (best) break;
    }
  return best;
}

// The anchor, other solids, wrist, links and contact patches all use
// the moving body's local frame. Solve once, then transform for each pose.
export function solveGrip(
  part,
  {
    point,
    normal,
    side = 'right',
    reverse = false,
    style = 'grip',
    handLength = 0.189,
    handBreadth = (handLength * 0.083) / 0.189,
    limits = {},
    trim = [],
  },
) {
  partVertices(part);
  handSide(side);
  if (!['grip', 'pinch'].includes(style)) throw RangeError('Expected grip or pinch');
  const anatomy = handAnatomy(side, positive(handLength, 'hand length'), positive(handBreadth, 'hand breadth'));
  const constraints = gripLimits(limits);
  const section = gripSection(part, triple(point, 'point'), unit(triple(normal, 'normal')), side, reverse);
  if (!section) return null;
  const { origin, x, y, z, half, round, slope = 0 } = section;
  // Project trim onto the handle axes. A ridge in front of one pad
  // can shorten its reach without forcing the whole hand to curl.
  const bounds = trim.map((other) => {
    const v = partVertices(other).map((p) => sub(p, origin));
    return [x, y, z].map((axis) => {
      const values = v.map((p) => dot(p, axis));
      return [Math.min(...values), Math.max(...values)];
    });
  });
  section.stops = bounds
    .filter(([, a, b]) => a[1] > half && a[0] <= half + 0.06 && b[1] >= 0)
    .map(([a, , b]) => ({ min: a[0], max: a[1], z: b[0] }));
  const fit = fitGrip(section, anatomy, constraints, style, bounds);
  if (!fit) return null;
  const { wrist, frame, links, fingers, thumb } = fit;
  const pads = [];
  for (const { digit, b: center, radius, pad } of links) {
    if (!pad) continue;
    const sign = digit === 'thumb' ? -1 : 1;
    const v = sub(center, origin);
    const outward = round
      ? unit(add(mul(y, dot(v, y)), mul(z, dot(v, z) - half)))
      : unit(sub(mul(y, sign), mul(z, slope)));
    pads.push({ digit, center, radius, point: sub(center, mul(outward, radius)), normal: outward });
  }
  return {
    side,
    style,
    kind: style === 'pinch' ? 'tipN' : round ? 'gripN' : 'palmarN',
    solids: [part, ...trim],
    wrist,
    frame,
    links,
    pads,
    fingers: fingers.map(({ name, yaw, angles }) => ({ name, yaw, angles })),
    thumb: { yaw: thumb.yaw, pitch: thumb.pitch, roll: thumb.roll, flex1: thumb.flex1, flex2: thumb.flex2 },
  };
}
