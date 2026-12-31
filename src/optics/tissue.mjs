import { AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, MathUtils, Mesh, MeshPhysicalMaterial, Vector3 } from 'three';
import { softShadow } from '../soft-shadow.mjs';
import { IOR } from './anatomy.mjs';
import { decay, sine } from './series.mjs';
import { edit } from '../shared/shader-edit.mjs';

const { lerp, smoothstep, clamp } = MathUtils;
const { acos, exp, log, sqrt, min, max, sin } = Math;

// Rows across the opening, as shares of the way from the lower to the upper
// lid. They crowd at both margins, where the tissue rolls onto the eye, and
// mirror each other about the middle.
const ROWS = [0, .02, .05, .09, .15, .24, .36, .5, .64, .76, .85, .91, .95, .98, 1];
const UNDER = .00025;               // how far the sheet dips below the eye
const HEM = .00056, RIM = .00034;   // how wide the lining rolls onto the eye along the lower and the upper lid
const TEAR = 5;                     // points across the tear film
const BLEND = ROWS.map(v => smoothstep(v, .3, .7)), THIN = Array.from({ length: TEAR }, (_, j) => (1 - j / (TEAR - 1)) ** 2.2);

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

// Tears that well up stand this high and this wide on the lower lid, in metres.
const WELL = { deep: .0011, width: .0016 };

// Smooth normals of one grid. A cell is cut in two along the same diagonal as
// in `mesh`, and each half adds its normal to its corners.
function shade({ attributes: { position: { array: p }, normal: { array: n } } }, grid, columns, rows, flip) {
  const start = 3 * grid * columns * rows, end = start + 3 * columns * rows, step = 3 * rows, sign = flip ? -1 : 1;
  n.fill(0, start, end);
  for (let i = 0, a = start; i < columns - 1; i++, a += 3) {
    let b = a + step, ax = p[a], ay = p[a + 1], az = p[a + 2], bx = p[b], by = p[b + 1], bz = p[b + 2];
    for (let j = 0; j < rows - 1; j++, a += 3, b += 3) {
      const cx = p[a + 3], cy = p[a + 4], cz = p[a + 5], dx = p[b + 3], dy = p[b + 4], dz = p[b + 5];
      const rx = bx - cx, ry = by - cy, rz = bz - cz, ux = cx - ax, uy = cy - ay, uz = cz - az, vx = dx - cx, vy = dy - cy, vz = dz - cz;
      const x = sign * (ry * uz - rz * uy), y = sign * (rz * ux - rx * uz), z = sign * (rx * uy - ry * ux);
      const s = sign * (ry * vz - rz * vy), t = sign * (rz * vx - rx * vz), w = sign * (rx * vy - ry * vx), xs = x + s, yt = y + t, zw = z + w;
      n[a] += x; n[a + 1] += y; n[a + 2] += z;
      n[a + 3] += xs; n[a + 4] += yt; n[a + 5] += zw;
      n[b] += xs; n[b + 1] += yt; n[b + 2] += zw;
      n[b + 3] += s; n[b + 4] += t; n[b + 5] += w;
      ax = cx; ay = cy; az = cz;
      bx = dx; by = dy; bz = dz;
    }
  }
  for (let k = start; k < end; k += 3) {
    const x = n[k], y = n[k + 1], z = n[k + 2], d = 1 / (sqrt(x * x + y * y + z * z) || 1);
    n[k] = d * x; n[k + 1] = d * y; n[k + 2] = d * z;
  }
}

// The wet lining between the lids. One sheet spans the opening from margin to
// margin. In the middle it tucks under the eye and only the rolled edge shows.
// Where the lids converge it stays up and fills the corner, with the caruncle
// at the nose. A concave strip of tears runs where the lining meets the eye.
export function fitTissue(lids, shape, tone, { add, own }) {
  const { eyes, contact, forward } = lids, rims = lids.trace(.42);
  // The inner edge of the margin: the last closed contour before the skin
  // turns back towards the eye. Skin that faces exactly sideways has no clear
  // edge: on some bases the contour of one eye runs off along the lid there.
  const ledges = [.08, .16, .24, .32].map(lids.trace).find(rows => rows.every(Boolean)) ?? rims;
  const columns = rims[0].upper.length, rows = ROWS.length + 2;
  const sheet = mesh(columns, rows, [false, true], 4), film = mesh(columns, TEAR, [false, true, true, false]);
  // Wet light on the rim comes from the tears alone. At its outer edge the lining would mirror the sky in one white line.
  const lining = new MeshPhysicalMaterial({
    name: 'Human_waterline', vertexColors: true, transparent: true, roughness: .5, ior: 1.38,
    specularIntensity: .06,
    onBeforeCompile: shader => {
      shader.fragmentShader = '' + edit('the rims of the eyes', shader.fragmentShader).replace('#include <shadowmap_pars_fragment>', softShadow);
    },
  });
  const tears = new MeshPhysicalMaterial({
    name: 'Human_tear', color: 0x000000, transparent: true, blending: AdditiveBlending, depthWrite: false, roughness: .09, ior: 1.336,
  });
  // Files hold eyes that turn, and a turned cornea would dip under the middle
  // of the sheet. They get the rolled edges and the corners. The glint of the
  // tears lives on additive blending, which files don't have.
  const buried = i => {
    const u = Math.floor(i / rows) % columns / (columns - 1), v = ROWS[i % rows - 1];
    return u >= .32 && u <= .82 && v >= .09 && v <= .91;
  };
  const { array: whole } = sheet.index, rolled = whole.filter((_, k) => ![0, 1, 2].every(j => buried(whole[k - k % 3 + j])));
  // Before the lashes, and before glass that may stand in front.
  for (const [geometry, material, order] of [[sheet, lining, -3], [film, tears, -2]]) {
    const part = add(geometry, material, 'head');
    part.castShadow = false;
    part.renderOrder = order;
    part.userData.film = { hidden: true, meshes: () => [filmPart(part)] };
    part.userData.plain = geometry === sheet ? () => ({ index: rolled }) : () => null;
  }
  // Behind a clear cornea the sheet would hide the iris, so film keeps only
  // what rises out of the eye. The tears there are water, not a glint.
  const solid = own(new MeshPhysicalMaterial({ name: 'Human_waterline', vertexColors: true, transparent: true, roughness: .35, ior: 1.38, clearcoat: .8, clearcoatRoughness: .08 }));
  const water = own(new MeshPhysicalMaterial({ name: 'Human_tear', transmission: 1, ior: IOR, roughness: 0 }));
  solid.userData.role = 'mucosa';
  water.userData.role = 'tears';
  const stills = new Map();
  function filmPart(part) {
    const { geometry } = part, lined = geometry === sheet;
    if (!stills.has(part)) {
      const still = new Mesh(lined ? own(new BufferGeometry()) : geometry, lined ? solid : water);
      still.name = part.name;
      // The sheet is thinner than light travels in flesh and has no inside.
      if (lined) still.userData.film = { surface: { subsurface_weight: 0 } };
      still.castShadow = lined;
      still.receiveShadow = true;
      still.matrixAutoUpdate = still.matrixWorldAutoUpdate = false;
      stills.set(part, still);
    }
    const still = stills.get(part);
    if (lined) emerge(still.geometry);
    still.matrix.copy(part.matrixWorld);
    still.matrixWorld.copy(part.matrixWorld);
    return still;
  }
  // Cut the sheet along the line where it meets the eye.
  function emerge(out) {
    const { index: { array: index }, attributes } = sheet, kept = [], cuts = new Map();
    const data = ['position', 'normal', 'color'].map(name => [name, attributes[name].itemSize, Array.from(attributes[name].array)]);
    const height = Array.from({ length: position.count }, (_, i) => {
      const e = Math.floor(i / (columns * rows));
      return above(e, p.fromBufferAttribute(position, i).sub(eyes[e].centre));
    });
    const cut = (a, b) => {
      const key = min(a, b) + '_' + max(a, b);
      if (!cuts.has(key)) {
        const t = height[a] / (height[a] - height[b]);
        for (const [, size, values] of data) for (let k = 0; k < size; k++) values.push(lerp(values[size * a + k], values[size * b + k], t));
        cuts.set(key, data[0][2].length / 3 - 1);
      }
      return cuts.get(key);
    };
    for (let k = 0; k < index.length; k += 3) {
      const face = [];
      for (let j = 0; j < 3; j++) {
        const a = index[k + j], b = index[k + (j + 1) % 3];
        if (height[a] >= 0) face.push(a);
        if (height[a] >= 0 !== height[b] >= 0) face.push(cut(a, b));
      }
      for (let j = 2; j < face.length; j++) kept.push(face[0], face[j - 1], face[j]);
    }
    out.setIndex(kept);
    for (const [name, size, values] of data) out.setAttribute(name, new Float32BufferAttribute(values, size));
  }
  // The rim of a lid is hardly paler than the skin around it, and it is darker in dark skin.
  const skin = tone.clone(), crease = skin.clone().multiplyScalar(.7), depth = lerp(.6, 1, smoothstep(.2126 * skin.r + .7152 * skin.g + .0722 * skin.b, .03, .32));
  const [flesh, pale, plump, white] = [[.3, .115, .092], [.28, .12, .098], [.4, .155, .125], [.4, .28, .24]].map(c => new Color(...c).multiplyScalar(depth));
  flesh.lerp(skin, .3);
  pale.lerp(skin, .3);
  const p = new Vector3();
  const { position, color } = sheet.attributes, [flesh3, pale3, plump3, white3, skin3, crease3] = [flesh, pale, plump, white, skin, crease].map(c => c.toArray());
  // Outline of the opening: the ledges at both lids, then the rims.
  const outline = contact.track(eyes.flatMap((_, e) => [ledges[e].upper, ledges[e].lower, rims[e].upper, rims[e].lower]));
  // The parts of the relief that depend on the place alone.
  const mounds = new Float32Array(columns * ROWS.length), bumps = new Float32Array(columns * ROWS.length);
  for (let i = 0; i < columns; i++) for (let j = 0; j < ROWS.length; j++) {
    const u = i / (columns - 1), v = ROWS[j];
    // Caruncle: a small mound a little way in from the corner.
    mounds[i * ROWS.length + j] = exp(-(((u - .075) / .05) ** 2) - ((v - .42) / .32) ** 2);
    bumps[i * ROWS.length + j] = .0013 + .00018 * sin(61 * u + 9 * v) * sin(17 * v - 23 * u + 1.3);
  }

  function above(e, v) {
    const r = v.length();
    return r - shape.reach(v.dot(forward[e]) / r);
  }
  function pose(e) {
    const { centre: { x: cx, y: cy, z: cz }, closed } = eyes[e], { x: fx, y: fy, z: fz } = forward[e], { reach } = shape;
    const [upper, lower, rimUpper, rimLower] = [0, 1, 2, 3].map(k => outline.read(4 * e + k));
    const arc = new Float64Array(ROWS.length), at = position.array, tint = color.array, wet = film.attributes.position.array;
    // Closed lids leave a crease at the corners. It takes the colour of the skin.
    const sunk = smoothstep(closed, .85, 1);
    for (let i = 0; i < columns; i++) {
      let ux = upper[3 * i] - cx, uy = upper[3 * i + 1] - cy, uz = upper[3 * i + 2] - cz, lx = lower[3 * i] - cx, ly = lower[3 * i + 1] - cy, lz = lower[3 * i + 2] - cz;
      const gap = sqrt((ux - lx) ** 2 + (uy - ly) ** 2 + (uz - lz) ** 2), ru = sqrt(ux * ux + uy * uy + uz * uz), rl = sqrt(lx * lx + ly * ly + lz * lz);
      ux /= ru; uy /= ru; uz /= ru;
      lx /= rl; ly /= rl; lz /= rl;
      const fu = ux * fx + uy * fy + uz * fz, fl = lx * fx + ly * fy + lz * fz, hu = ru - reach(fu), hl = rl - reach(fl);
      const u = i / (columns - 1), first = e * columns * rows + i * rows;
      const inner = 1 - smoothstep(u, .03, .32), outer = smoothstep(u, .82, .98), rolls = [HEM, RIM].map(least => lerp(least, .0021, max(inner, .4 * outer)));
      // Between the caruncle and the white the lining lies over the eye and is nearly as pale.
      const veil = .8 * smoothstep(u, .13, .22) * (1 - smoothstep(u, .90, .98));
      const total = acos(clamp(ux * lx + uy * ly + uz * lz, -1, 1)), s = sin(total), flat = s < 1e-5, wide = smoothstep(gap, .0008, .0032), lit = .62 + .38 * smoothstep(gap, 0, .006);
      const corner = max(inner, outer), least = .8 * min(hl, hu), under = lerp(-UNDER, min(-UNDER, least), sunk);
      for (let j = 0; j < ROWS.length; j++) arc[j] = flat ? ROWS[j] : sine(ROWS[j] * total) / s;
      for (let j = 0; j < ROWS.length; j++) {
        const v = ROWS[j], d = min(v, 1 - v) * gap, roll = rolls[v < .5 ? 0 : 1], k = first + 1 + j, a = arc[ROWS.length - 1 - j], b = arc[j], m = i * ROWS.length + j;
        const over = reach(a * fl + b * fu);
        if (d > 4 * roll && mounds[m] < 1e-6) {
          // The middle of the sheet lies under the eye.
          const r = over + under;
          at[3 * k] = cx + r * (a * lx + b * ux);
          at[3 * k + 1] = cy + r * (a * ly + b * uy);
          at[3 * k + 2] = cz + r * (a * lz + b * uz);
          const dim = lerp(1, lit, corner);
          for (let q = 0; q < 3; q++) {
            const c = flesh3[q] + .75 * (pale3[q] - flesh3[q]);
            tint[4 * k + q] = (c + sunk * (crease3[q] - c)) * dim;
          }
          tint[4 * k + 3] = 1;
          continue;
        }
        const steep = (d / roll) ** 2, rise = steep < 32 ? decay(steep) : 0, edge = v < .5 ? hl : hu;
        const share = lerp(hl, hu, BLEND[j]), top = lerp(edge, share, smoothstep(d, 0, .001));
        const mound = mounds[m] * wide;
        const full = -UNDER + (top + UNDER) * rise * (1 - .42 * inner * smoothstep(d, 0, .0012)) + mound * bumps[m];
        const height = lerp(full, min(full, least), sunk), r = over + height;
        at[3 * k] = cx + r * (a * lx + b * ux);
        at[3 * k + 1] = cy + r * (a * ly + b * uy);
        at[3 * k + 2] = cz + r * (a * lz + b * uz);
        const near = .45 * (1 - smoothstep(d, 0, .0011)), low = .75 * (1 - smoothstep(height, -.0001, .0011)) * (1 - mound), fleshy = .8 * mound;
        // Light reaches the bottom of the corner less well.
        const away = smoothstep(d, .0007, .0018), dim = lerp(1, lit, corner * (1 - mound));
        for (let q = 0; q < 3; q++) {
          let c = flesh3[q];
          c += low * (pale3[q] - c);
          c += fleshy * (plump3[q] - c);
          c += near * (skin3[q] - c);
          c += veil * away * (white3[q] - c);
          c += sunk * (crease3[q] - c);
          tint[4 * k + q] = c * dim;
        }
        // Where it meets the eye, the tissue thins out over the white.
        tint[4 * k + 3] = max(sunk, smoothstep(height, -.00005, .0005));
      }
      for (let side = 0; side < 2; side++) {
        const rim = side ? rimUpper : rimLower, k = side ? first + rows - 1 : first, next = side ? k - 1 : k + 1;
        const x = rim[3 * i] - cx, y = rim[3 * i + 1] - cy, z = rim[3 * i + 2] - cz, r = 1 + .00003 / sqrt(x * x + y * y + z * z);
        at[3 * k] = cx + r * x;
        at[3 * k + 1] = cy + r * y;
        at[3 * k + 2] = cz + r * z;
        for (let q = 0; q < 3; q++) tint[4 * k + q] = tint[4 * next + q];
        tint[4 * k + 3] = 0;
      }

      // The film climbs both the lining and the eye, and pools at the nose.
      const { welling } = lids, lake = 1 + .9 * inner, taper = smoothstep(gap, lerp(.0012, .0006, welling), lerp(.008, .0045, welling)) * (1 - closed), sink = taper < .02 ? .0002 : 0;
      for (let side = 0; side < 2; side++) {
        const h = side ? hu : hl, full = side ? .25 * welling : welling, brim = max(h, 0);
        const deep = lerp(min(brim, (side ? .00013 : .00030) * lake), min(brim + .0002, WELL.deep * lake), full), width = lerp((side ? .00016 : .00044) * lake, WELL.width * (1 + .5 * inner), full);
        const from = rolls[side] * sqrt(max(0, log((max(h, 1e-6) + UNDER) / (deep + UNDER)))), base = 2 * columns * TEAR * side + e * columns * TEAR + i * TEAR;
        for (let j = 0; j < TEAR; j++) {
          const d = min(.45 * gap, from + (j / (TEAR - 1) - .12) * width * taper), t = clamp(d / max(gap, 1e-6), 0, .5), v = side ? 1 - t : t;
          const a = flat ? 1 - v : sine((1 - v) * total) / s, b = flat ? v : sine(v * total) / s, r = reach(a * fl + b * fu) + .00002 + deep * THIN[j] * taper - sink, k = 3 * (base + j);
          wet[k] = cx + r * (a * lx + b * ux);
          wet[k + 1] = cy + r * (a * ly + b * uy);
          wet[k + 2] = cz + r * (a * lz + b * uz);
        }
      }
    }
    shade(sheet, e, columns, rows, e === 1);
    shade(film, e, columns, TEAR, e === 1);
    shade(film, 2 + e, columns, TEAR, e === 0);
  }
  return () => {
    for (let e = 0; e < 2; e++) if (contact.moved[e]) pose(e);
    for (const geometry of [sheet, film]) {
      geometry.attributes.position.needsUpdate = geometry.attributes.normal.needsUpdate = true;
      geometry.boundingBox = geometry.boundingSphere = null;
    }
    color.needsUpdate = true;
  };
}
