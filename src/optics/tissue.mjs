import { AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, MathUtils, MeshPhysicalMaterial, Vector3 } from 'three';

const { lerp, smoothstep, clamp } = MathUtils;
const { exp, log, sqrt, min, max, abs, sin } = Math;

// Rows across the opening, as shares of the way from the lower to the upper
// lid. They crowd at both margins, where the tissue rolls onto the eye.
const ROWS = [0, .02, .05, .09, .15, .24, .36, .5, .64, .76, .85, .91, .95, .98, 1];
const UNDER = .00025;               // how far the sheet dips below the eye
const TEAR = 5;                     // points across the tear film

// One grid per entry of `mirrored`, which tells the strips that wind the other way.
function mesh(columns, rows, mirrored, size) {
  const geometry = new BufferGeometry(), index = [], total = mirrored.length * columns * rows;
  for (const [g, flip] of mirrored.entries()) for (let i = 0; i < columns - 1; i++) for (let j = 0; j < rows - 1; j++) {
    const a = g * columns * rows + i * rows + j, b = a + rows;
    if (flip) index.push(a, a + 1, b, a + 1, b + 1, b);
    else index.push(a, b, a + 1, a + 1, b, b + 1);
  }
  geometry.setIndex(index);
  for (const [name, width] of [['position', 3], ['normal', 3], ...(size ? [['color', size]] : [])]) {
    geometry.setAttribute(name, new Float32BufferAttribute(new Float32Array(total * width), width));
  }
  return geometry;
}

// Smooth normals, without the garbage and the calls of the general routine.
function shade({ index: { array: index }, attributes: { position: { array: p }, normal: { array: n } } }) {
  n.fill(0);
  for (let k = 0; k < index.length; k += 3) {
    const a = 3 * index[k], b = 3 * index[k + 1], c = 3 * index[k + 2];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    n[a] += x; n[a + 1] += y; n[a + 2] += z;
    n[b] += x; n[b + 1] += y; n[b + 2] += z;
    n[c] += x; n[c + 1] += y; n[c + 2] += z;
  }
  for (let k = 0; k < n.length; k += 3) {
    const d = 1 / (sqrt(n[k] ** 2 + n[k + 1] ** 2 + n[k + 2] ** 2) || 1);
    n[k] *= d; n[k + 1] *= d; n[k + 2] *= d;
  }
}

// The wet lining between the lids. One sheet spans the opening from margin to
// margin. In the middle it tucks under the eye and only the rolled edge shows.
// Where the lids converge it stays up and fills the corner, with the caruncle
// at the nose. A concave strip of tears runs where the lining meets the eye.
export function fitTissue(lids, shape, tone, { add }) {
  const { eyes, contact, forward } = lids, rims = lids.trace(.42);
  // The inner edge of the margin: the last closed contour before the skin
  // turns back towards the eye.
  const ledges = [0, .08, .16, .24, .32].map(lids.trace).find(rows => rows.every(Boolean)) ?? rims;
  const columns = rims[0].upper.length, rows = ROWS.length + 2;
  const sheet = mesh(columns, rows, [false, true], 4), film = mesh(columns, TEAR, [false, true, true, false]);
  const lining = new MeshPhysicalMaterial({
    name: 'Human_waterline', vertexColors: true, transparent: true, roughness: .5, ior: 1.38,
    clearcoat: .8, clearcoatRoughness: .14,
  });
  const tears = new MeshPhysicalMaterial({
    name: 'Human_tear', color: 0x000000, transparent: true, blending: AdditiveBlending, depthWrite: false, roughness: .09, ior: 1.336,
  });
  for (const [geometry, material, order] of [[sheet, lining, 1], [film, tears, 2]]) {
    const part = add(geometry, material, 'head');
    part.castShadow = false;
    part.renderOrder = order;
  }
  const skin = tone.clone(), crease = skin.clone().multiplyScalar(.7), flesh = new Color(.44, .135, .11).lerp(skin, .18), pale = new Color(.54, .37, .33), plump = new Color(.52, .15, .115);
  const upper = new Vector3(), lower = new Vector3(), p = new Vector3(), rim = new Vector3(), c = new Color();
  const { position, color } = sheet.attributes;

  function seat(e, direction, height, out) {
    const f = forward[e], surface = shape.reach(direction.dot(f));
    return out.copy(direction).multiplyScalar(surface + height);
  }
  function above(e, v) {
    const r = v.length();
    return r - shape.reach(v.dot(forward[e]) / r);
  }
  return () => {
    for (const [e, eye] of eyes.entries()) {
      const { centre } = eye;
      for (let i = 0; i < columns; i++) {
        contact.sample(ledges[e].upper[i], upper).sub(centre);
        contact.sample(ledges[e].lower[i], lower).sub(centre);
        const hu = above(e, upper), hl = above(e, lower), u = i / (columns - 1);
        const gap = upper.distanceTo(lower), first = e * columns * rows + i * rows;
        upper.normalize();
        lower.normalize();
        const inner = 1 - smoothstep(u, .05, .21), outer = smoothstep(u, .90, .99), roll = lerp(.00034, .0021, max(inner, .4 * outer));
        // Closed lids leave a crease at the corners. It takes the colour of the skin.
        const sunk = smoothstep(eye.closed, .85, 1);
        const total = upper.angleTo(lower), s = sin(total);
        const across = v => {
          const a = s < 1e-5 ? 1 - v : sin((1 - v) * total) / s, b = s < 1e-5 ? v : sin(v * total) / s;
          return p.set(a * lower.x + b * upper.x, a * lower.y + b * upper.y, a * lower.z + b * upper.z);
        };
        for (let j = 0; j < ROWS.length; j++) {
          const v = ROWS[j], d = min(v, 1 - v) * gap, rise = exp(-((d / roll) ** 2)), edge = v < .5 ? hl : hu;
          const share = lerp(hl, hu, smoothstep(v, .3, .7)), top = lerp(edge, share, smoothstep(d, 0, .001));
          // Caruncle: a small mound a little way in from the corner.
          const mound = exp(-(((u - .075) / .05) ** 2)) * exp(-(((v - .42) / .32) ** 2)) * smoothstep(gap, .0008, .0032);
          const bumps = sin(61 * u + 9 * v) * sin(17 * v - 23 * u + 1.3);
          const full = -UNDER + (top + UNDER) * rise * (1 - .42 * inner * smoothstep(d, 0, .0012))
            + mound * (.0013 + .00018 * bumps);
          const height = lerp(full, min(full, .8 * min(hl, hu)), sunk);
          seat(e, across(v), height, p).add(centre);
          const k = first + 1 + j;
          position.setXYZ(k, p.x, p.y, p.z);
          const near = 1 - smoothstep(d, 0, .0011), low = 1 - smoothstep(height, -.0001, .0011);
          c.copy(flesh).lerp(pale, .75 * low * (1 - mound)).lerp(plump, .8 * mound).lerp(skin, .45 * near).lerp(crease, sunk);
          // Light reaches the bottom of the corner less well.
          const dim = lerp(1, .62 + .38 * smoothstep(gap, 0, .006), max(inner, outer) * (1 - mound));
          color.setXYZW(k, c.r * dim, c.g * dim, c.b * dim, 1);
        }
        for (const [k, rows1, next] of [[first, rims[e].lower[i], first + 1], [first + rows - 1, rims[e].upper[i], first + rows - 2]]) {
          contact.sample(rows1, rim).sub(centre);
          rim.multiplyScalar(1 + .00003 / rim.length()).add(centre);
          position.setXYZ(k, rim.x, rim.y, rim.z);
          color.setXYZW(k, color.getX(next), color.getY(next), color.getZ(next), 0);
        }

        // The film climbs both the lining and the eye, and pools at the nose.
        for (const [which, h, start] of [[0, hl, 0], [1, hu, 1]]) {
          const lake = 1 + .9 * inner, wet = min(max(h, 0), (which ? .00013 : .00024) * lake), width = (which ? .00016 : .00034) * lake;
          const taper = smoothstep(gap, .0012, .004) * (1 - eye.closed);
          const from = roll * sqrt(max(0, log((max(h, 1e-6) + UNDER) / (wet + UNDER)))), base = 2 * columns * TEAR * which + e * columns * TEAR + i * TEAR;
          for (let j = 0; j < TEAR; j++) {
            const q = j / (TEAR - 1), d = min(.45 * gap, from + (q - .12) * width * taper), v = clamp(d / max(gap, 1e-6), 0, .5);
            seat(e, across(abs(start - v)), .00002 + wet * (1 - q) ** 2.2 * taper - (taper < .02 ? .0002 : 0), p).add(centre);
            film.attributes.position.setXYZ(base + j, p.x, p.y, p.z);
          }
        }
      }
    }
    for (const geometry of [sheet, film]) {
      shade(geometry);
      geometry.attributes.position.needsUpdate = geometry.attributes.normal.needsUpdate = true;
      geometry.boundingBox = geometry.boundingSphere = null;
    }
    color.needsUpdate = true;
  };
}
