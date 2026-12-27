// The contact frame has two tangent coordinates in metres and an outward height.
import { Vector3 } from 'three';

const presets = {
  pad: { radii: [.012, .015], maxDepth: .004, stiffness: 1800, reach: .016 },
  skin: { radii: [.035, .045], maxDepth: .012, stiffness: 2500, reach: .040 },
  fabric: { radii: [.040, .055], maxDepth: .016, stiffness: 1700, reach: .045 },
  face: { radii: [.013, .014], maxDepth: .004, stiffness: 1200, reach: .016 },
};

function number(value, name, min, max = Infinity) {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError('Invalid contact ' + name);
  return value;
}

function vector(value, name) {
  const xyz = value?.isVector3 ? value.toArray() : value;
  if (!xyz || xyz.length !== 3 || !Array.from(xyz).every(Number.isFinite)) throw new RangeError('Invalid contact ' + name);
  return new Vector3().fromArray(xyz);
}

function fraction(a, b, x) {
  return Math.max(0, Math.min(1, (x - a) / (b - a)));
}

export function smooth(a, b, x) {
  const t = fraction(a, b, x);
  return t * t * (3 - 2 * t);
}

function smoother(a, b, x) {
  const t = fraction(a, b, x);
  return t ** 3 * (10 + t * (-15 + 6 * t));
}

function compliant(request, max) {
  if (request <= max / 2) return request;
  return max * (1 - .5 * Math.exp(1 - 2 * request / max));
}

// C1 positive part that is exact past the narrow transition at the plane.
function above(x, width) {
  if (x <= 0) return 0;
  if (x >= width) return x;
  const t = x / width;
  return x * t * (2 - t);
}

export function readField(options) {
  const { kind = 'skin' } = options;
  if (!Object.hasOwn(presets, kind)) throw new RangeError('Unknown contact kind: ' + kind);
  const { presser = 'finger' } = options;
  if (kind === 'face' && presser !== 'finger' && presser !== 'pillow') throw new RangeError('Expected a finger or pillow for facial contact');
  const finger = kind === 'face' && presser === 'finger';
  const preset = kind === 'face' && !finger
    ? { radii: [.036, .047], maxDepth: .009, stiffness: 1200, reach: .033 } : presets[kind];
  const point = vector(options.point, 'point'), out = vector(options.normal, 'normal');
  if (out.lengthSq() < 1e-12) throw new RangeError('A contact requires an outward normal');
  out.normalize();
  const fallback = Math.abs(out.x) < .8 ? [1, 0, 0] : [0, 1, 0];
  const across = vector(options.tangent ?? fallback, 'tangent');
  across.addScaledVector(out, -across.dot(out));
  if (across.lengthSq() < 1e-12) throw new RangeError('Contact tangent must differ from the normal');
  across.normalize();
  const along = new Vector3().crossVectors(out, across);
  const radii = options.radii ?? preset.radii;
  if (radii.length !== 2) throw new RangeError('Contact radii must be a pair');
  const radiusLimit = finger ? .014 : Infinity;
  const a = Math.min(radiusLimit, number(radii[0], 'radius', 1e-4)), b = Math.min(radiusLimit, number(radii[1], 'radius', 1e-4));
  const geometricLimit = Math.min(a, b) * .65, depthLimit = finger ? Math.min(.005, geometricLimit) : geometricLimit;
  const maxDepth = Math.min(depthLimit, number(options.maxDepth ?? Math.min(preset.maxDepth, Math.min(a, b) * .4), 'maxDepth', 1e-5, finger ? Infinity : depthLimit));
  const reach = Math.min(finger ? .021 : Infinity, number(options.reach ?? preset.reach, 'reach', 1e-4));
  const stiffness = number(options.stiffness ?? preset.stiffness, 'stiffness', 1e-6);
  const request = number(options.penetration ?? 0, 'penetration', 0) + number(options.force ?? 0, 'force', 0) / stiffness;
  // Linear at low load. Flatten the compliance curve before reaching its limit.
  const depth = compliant(request, maxDepth);
  const rimReach = finger ? 2 : kind === 'fabric' ? 1.72 : kind === 'skin' ? 1.50 : 1.65;
  const shear = number(options.shear ?? .42, 'shear', -1, 1);
  return { kind, finger, point, out, across, along, a, b, reach, depth, shear, rimReach };
}

export function project(points, { point, across, along, out }) {
  const local = new Float64Array(points.length), p = new Vector3();
  for (let i = 0; i < points.length; i += 3) {
    p.fromArray(points, i).sub(point);
    local[i] = p.dot(across);
    local[i + 1] = p.dot(along);
    local[i + 2] = p.dot(out);
  }
  return local;
}

// Signed volume between the initial triangles and their displaced copies.
// Their common boundary cancels, including the boundary of an open surface.
function volume(before, after, index, changed) {
  let sum = 0;
  for (let f = 0; f < index.length; f += 3) {
    const i = index[f], j = index[f + 1], k = index[f + 2];
    if (!changed[i] && !changed[j] && !changed[k]) continue;
    sum += sixVolume(after, i * 3, j * 3, k * 3) - sixVolume(before, i * 3, j * 3, k * 3);
  }
  return sum;
}

function sixVolume(p, i, j, k) {
  return p[i] * (p[j + 1] * p[k + 2] - p[j + 2] * p[k + 1])
    + p[i + 1] * (p[j + 2] * p[k] - p[j] * p[k + 2])
    + p[i + 2] * (p[j] * p[k + 1] - p[j + 1] * p[k]);
}

// Rim displacement is one-dimensional once the tangential motion is set.
// The z coefficient of a triangle's signed volume is the cross product of
// the other two corners in the contact plane.
function rimTerms(points, index, rim) {
  const sums = new Float64Array(rim.length);
  for (let f = 0; f < index.length; f += 3) {
    for (let k = 0; k < 3; k++) {
      const i = index[f + k];
      if (!rim[i]) continue;
      const j = 3 * index[f + (k + 1) % 3], l = 3 * index[f + (k + 2) % 3];
      sums[i] += points[j] * points[l + 1] - points[j + 1] * points[l];
    }
  }
  const terms = [];
  for (let i = 0; i < rim.length; i++) if (rim[i] && sums[i]) terms.push({ i, weight: rim[i], area: sums[i] });
  return terms;
}

function balance(before, moved, index, changed, rim, room, depth, faceCap, fabricCap) {
  let dent = volume(before, moved, index, changed);
  if (dent > 0 && room) {
    // At low load the sideward motion can account for the whole displaced
    // volume. Scale it back against the original normal-only compression.
    const normalOnly = moved.slice();
    for (let i = 0; i < rim.length; i++) {
      normalOnly[3 * i] = before[3 * i];
      normalOnly[3 * i + 1] = before[3 * i + 1];
    }
    const normalDent = volume(before, normalOnly, index, changed);
    const scale = Math.max(0, .8 * -normalDent / (dent - normalDent));
    for (let i = 0; i < rim.length; i++) {
      moved[3 * i] = before[3 * i] + scale * (moved[3 * i] - before[3 * i]);
      moved[3 * i + 1] = before[3 * i + 1] + scale * (moved[3 * i + 1] - before[3 * i + 1]);
    }
    dent = volume(before, moved, index, changed);
  }
  if (Math.abs(dent) < 1e-14) return 1;
  const terms = rimTerms(moved, index, rim);
  if (!room) {
    const gain = terms.reduce((sum, { area, weight }) => sum + area * weight, 0);
    // Some compressed cheek volume moves into tissue below the surface.
    // Avoid concentrating every bit of it in the remaining mobile rim.
    if (faceCap && gain <= 0) return 1;
    const height = faceCap ? compliant(Math.max(0, -dent / gain), faceCap) : -dent / gain;
    if (!(height >= 0 && height <= 3 * depth)) return 0;
    // Keep a tight fabric shoulder low. Fabric moves only along the contact
    // normal, so scaling the balanced profile still preserves swept volume.
    const scale = fabricCap && height > 0 ? compliant(height, fabricCap) / height : 1;
    if (scale < 1) for (let i = 2; i < moved.length; i += 3) moved[i] = before[i] + scale * (moved[i] - before[i]);
    for (const { i, weight } of terms) moved[3 * i + 2] += scale * height * weight;
    return scale;
  }

  // Smoothly saturate the rim where it approaches the rigid surface.
  const available = terms.filter(({ i }) => room[i] > 0);
  const raise = ({ i, weight }, amplitude) => room[i] * Math.tanh(amplitude * weight / room[i]);
  const gain = amplitude => available.reduce((sum, term) => sum + term.area * raise(term, amplitude), dent);
  let low = 0, high = 3 * depth;
  if (dent > 0 || gain(high) < 0) return 0;
  for (let pass = 0; pass < 18; pass++) {
    const mid = (low + high) / 2;
    if (gain(mid) >= 0) high = mid;
    else low = mid;
  }
  for (const term of available) moved[3 * term.i + 2] += raise(term, (low + high) / 2);
  return 1;
}

export function deform(before, index, field, layered) {
  const { kind, finger, a, b, depth, reach, shear, rimReach, mobility } = field;
  const moved = before.slice(), rim = new Float64Array(before.length / 3), changed = new Uint8Array(rim.length);
  const room = kind === 'pad' ? new Float64Array(rim.length) : null;
  for (let i = 0, k = 0; i < before.length; i += 3, k++) {
    const x = before[i] / a, y = before[i + 1] / b, h = before[i + 2], q = x * x + y * y;
    if (q >= rimReach * rimReach || h <= -reach || h >= reach) continue;
    const tissue = mobility ? mobility(before[i], before[i + 1], h) : 1;
    if (!tissue) continue;
    const fabric = kind === 'fabric', fade = fabric ? smoother : smooth;
    const window = fade(-reach, -.36 * reach, h) * (1 - fade(.45 * reach, reach, h));
    const core = 1 - (fabric ? smoother(.10, 1.02, q)
      : kind === 'pad' ? smooth(.52, 1.02, q) : smooth(.14, finger ? 1 : .70, q));
    // The fabric shoulder has a curved crown. Overlap the rising and
    // descending ramps so the crest has no flat band along the strap.
    const edge = fabric ? smoother(.59, 1.42, q) * (1 - smoother(.87, rimReach * rimReach, q))
      : smooth(.52, 1.20, q) * (1 - smooth(1.30, rimReach * rimReach, q));
    rim[k] = window * edge * tissue * tissue;
    if (kind === 'pad') {
      const knee = Math.min(.00035, .1 * depth);
      const press = window * core * (above(h + depth, knee) - above(h, knee));
      moved[i + 2] -= press;
      // The displaced tissue can rise where there is room beneath the plane.
      room[k] = above(-depth - moved[i + 2], knee);
      if (!layered) {
        const spread = press * .44;
        moved[i] += x * spread;
        moved[i + 1] += y * spread;
      }
    } else {
      moved[i + 2] -= window * core * depth * tissue;
      if (kind === 'face') {
        // Slip gathers a short curved fold just past the loaded pad. Both
        // ends fade before the fold reaches the orbit or jaw.
        const arc = Math.sign(shear) * x + .21 * y * y;
        const end = 1 - smooth(.36, 1.02, Math.abs(y)), load = Math.abs(shear) * depth;
        const fold = Math.exp(-((arc - .91) ** 2) / .025) - .73 * Math.exp(-((arc - .69) ** 2) / .023);
        const slip = window * tissue * tissue;
        moved[i] += (finger ? .45 : .65) * shear * depth * slip * (1 - smooth(.10, 1.35, q));
        moved[i + 2] += .38 * load * slip * end * (1 - smooth(1.02, 2.30, q)) * fold;
      }
    }
    changed[k] = 1;
  }
  // A coarse or clipped patch can lack a usable rim.
  const faceCap = finger ? Math.min(.0015, 1.5 * depth) : 0;
  const fabricCap = kind === 'fabric' ? Math.min(.0033, .11 * Math.min(a, b)) : 0;
  const scale = balance(before, moved, index, changed, rim, room, depth, faceCap, fabricCap);
  if (!scale) return { moved: before, changed: new Uint8Array(rim.length), scale: 0 };
  return { moved, changed, scale };
}
