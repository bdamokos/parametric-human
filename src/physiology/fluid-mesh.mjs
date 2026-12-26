// Draws a plan of biofluids.mjs with three.js: threads, drops and the wet film.
// All of it is made of meshes of their own. The skin and its shader know
// nothing of them, so they cost nothing until somebody asks for them.
import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshPhysicalMaterial, Quaternion, Vector3 } from 'three';
import { chartAt, onHead } from '../skin/chart.mjs';
import { noise } from '../skin/noise.mjs';
import { sampleFilm, sampleFluid } from '../solvers/biofluids.mjs';
import { meshSurface } from '../solvers/fluid-surface.mjs';

const { abs, ceil, cos, exp, floor, hypot, log2, max, min, PI, sin, sqrt } = Math;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * The skin of a figure, or any mesh, as it is posed now, for `planFluid`. `near: { at, reach }`
 * keeps what lies close to a place. Call `surface.read()` after a later pose for
 * the positions that `update` of a fluid mesh takes, and the film moves along.
 */
export function figureSurface(source, { near, name = 'skin', cell } = {}) {
  const mesh = source.isMesh ? source : (source.lod.find(level => level.some(m => m.visible && m.material.name === 'Human_skin')) ?? source.lod[0]).find(m => m.material.name === 'Human_skin'), { position, index } = { position: mesh.geometry.attributes.position, index: mesh.geometry.index }, p = new Vector3();
  mesh.updateWorldMatrix(true, false);
  const read = (out = new Float32Array(3 * position.count)) => {
    mesh.updateWorldMatrix(true, false);
    for (let i = 0; i < position.count; i++) mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).toArray(out, 3 * i);
    return out;
  };
  return Object.assign(meshSurface({ positions: read(), index: index?.array ?? Uint32Array.from({ length: position.count }, (_, i) => i), name, near, cell }), { read });
}

/**
 * Where liquid leaves a posed face, as `{ at, direction }` in the room: `mouth`, the
 * corners `mouth_l` and `mouth_r`, `nostril_l` and `nostril_r`, and `eye_l` and `eye_r` at the
 * lower lid. The directions of the mouth and nostrils are those of the breath.
 */
export function figureOpenings(figure) {
  const mesh = figure.lod[0].find(m => m.material.name === 'Human_skin'), { uv, position } = mesh.geometry.attributes, near = [], p = new Vector3();
  if (!uv) throw new Error('This body has no map of the face');
  mesh.updateWorldMatrix(true, false);
  for (let i = 0; i < position.count; i++) if (onHead(uv.getX(i), uv.getY(i))) {
    const [s, y] = chartAt(uv.getX(i), uv.getY(i));
    if (abs(s) < .16 && y > .28 && y < .72) near.push({ s, y, i });
  }
  if (!near.length) throw new Error('This body has no map of the face');
  const point = ({ i }) => mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).toArray(), mean = list => [0, 1, 2].map(k => list.reduce((sum, q) => sum + q[k], 0) / list.length);
  const at = (s, y, count = 4) => mean([...near].sort((a, b) => hypot(a.s - s, a.y - y) - hypot(b.s - s, b.y - y)).slice(0, count).map(point));
  const minus = (a, b) => a.map((x, k) => x - b[k]), along = v => v.map(x => x / (hypot(...v) || 1));
  // Up the face from chin to nose, across it, and straight ahead.
  const up = along(minus(at(0, .43), at(0, .69))), across = along(minus(at(.12, .5), at(-.12, .5))), ahead = along([across[1] * up[2] - across[2] * up[1], across[2] * up[0] - across[0] * up[2], across[0] * up[1] - across[1] * up[0]]);
  const way = (a, b) => along(ahead.map((x, k) => a * x + b * up[k]));
  const nostril = side => {
    // The part of the wing of the nose that lies lowest, behind the tip.
    const list = near.filter(({ s, y }) => side * s > .008 && side * s < .05 && y > .43 && y < .5).map(point), low = q => q.reduce((sum, x, k) => sum + x * up[k], 0), wing = at(side * .028, .46);
    return mean(list.filter(q => hypot(...minus(q, wing)) < .011).sort((a, b) => low(a) - low(b)).slice(0, 4));
  };
  return {
    mouth: { at: at(0, .56, 6), direction: way(1, -.12) },
    mouth_l: { at: at(.072, .578), direction: way(1, -.12) }, mouth_r: { at: at(-.072, .578), direction: way(1, -.12) },
    nostril_l: { at: nostril(1), direction: way(.5, -.85) }, nostril_r: { at: nostril(-1), direction: way(.5, -.85) },
    eye_l: { at: at(.1, .365), direction: way(.7, -.7) }, eye_r: { at: at(-.1, .365), direction: way(.7, -.7) },
  };
}

// Clear liquid shows as light on its surface, so a highlight stays full where the body of the film is nearly gone.
function material(wet, clear = false, haze = false) {
  const own = new MeshPhysicalMaterial({ ior: 1.35, roughness: 1, metalness: 0, vertexColors: true, transparent: true, depthWrite: false, premultipliedAlpha: true, polygonOffset: wet, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  own.name = wet ? 'Fluid_film' : 'Fluid_drops';
  own.onBeforeCompile = shader => {
    const own = wet ? ['attribute float shore;', 'varying float vShore;', 'vShore = shore;'] : ['', '', ''];
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float rough, faint;\nvarying float vRough, vFaint;' + own[0] + own[1]).replace('#include <begin_vertex>', '#include <begin_vertex>\nvRough = rough;\nvFaint = faint;' + own[2]);
    // The film ends at a line between the corners of its triangles, as smooth as the picture is fine.
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vRough, vFaint;' + own[1])
      .replace('#include <roughnessmap_fragment>', (wet ? 'float line = max(fwidth(vShore), 1e-5), inside = smoothstep(-.5 * line, .5 * line, vShore);\nif (inside <= 0.) discard;\n' : '') + 'float roughnessFactor = vRough;')
      // At the rim of a steep drop the smooth normal may point away from the eye, which would shine like a mirror.
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nvec3 eye = normalize(vViewPosition);\nnormal = normalize(normal + eye * max(0., .3 - dot(normal, eye)));')
      .replace('#include <opaque_fragment>', `float edge = pow(1. - saturate(dot(normal, normalize(vViewPosition))), 3.);
        // A clear drop turns the room upside down: the bright upper half shows in its lower side.
        float lens = ${clear && !wet ? '1. - smoothstep(-.85, .25, dot(normal, normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz)))' : '0.'};
        float body = ${wet ? 'diffuseColor.a * inside' : 'min(1., diffuseColor.a + .35 * edge + .6 * lens)'}, present = ${wet ? 'inside' : '1.'};
        // A dry crust is too rough and cracked to shine.
        vec3 light = present * totalSpecular * (1. - .65 * smoothstep(.3, .6, vRough));
        ${clear ? 'light += 8. * max(light - .06, 0.);' : ''}
        ${haze ? 'light *= 0.; body = diffuseColor.a * pow(saturate(dot(normal, eye)), 2.5);' : ''}
        body *= 1. - vFaint;
        light *= 1. - vFaint;
        float shown = clamp(body + max(light.r, max(light.g, light.b)), 0., 1.);
        gl_FragColor = vec4((body * totalDiffuse * (1. + ${clear && !wet ? '1.2 * lens - .7 * edge' : '0.'}) + light) / max(shown, 1e-4), shown);`);
  };
  own.customProgramCacheKey = () => ['fluid', wet, clear, haze].join('-');
  return own;
}

/** Colour, cover and roughness of a liquid at a height and age. Blood brings its own `look`. */
function lookOf(fluid) {
  if (fluid.look) return fluid.look;
  const { colour, cloud } = fluid;
  return height => ({ rgb: colour, cover: 1 - (1 - .035) * exp(-1000 * cloud * height), roughness: cloud < .2 ? .12 : .07 });
}

/**
 * Meshes for a plan. Add `object` to the scene and call `update(seconds)`. `detail` is the
 * width of the smallest triangle of the film in metres. `shutter` in seconds draws flying drops
 * as the streaks a camera sees, 0 freezes them, and `least` is the smallest width in metres that a drop is drawn with. `most` limits the triangles of the film.
 */
export function createFluidMesh(plan, { detail = 5e-4, shutter = 0, least = 0, most = 160000, relief = 1 } = {}) {
  const object = new Group(), look = lookOf(plan.fluid), clear = !plan.fluid.look && plan.fluid.cloud < .2, films = [], cleanup = [];
  object.name = 'Fluid';
  const add = (mesh, name) => {
    mesh.name = name;
    mesh.frustumCulled = false;
    object.add(mesh);
    cleanup.push(() => {
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose?.();
    });
    return mesh;
  };

  // The film ------------------------------------------------------------------
  // Everywhere that anything will ever lie, in one mesh to a surface.
  const reaches = new Map(), reach = (surface, p, r) => {
    if (!reaches.has(surface)) reaches.set(surface, []);
    reaches.get(surface).push([p, r]);
  };
  // A long one lies partly behind the place it was hit, and mostly ahead of it.
  const lying = ({ surface, point, along, radius, long }, r) => {
    const half = along ? radius * (long - 1) : 0, count = half > 1e-5 ? min(24, ceil(2 * half / r)) : 0;
    for (let i = 0; i <= count; i++) reach(surface, count ? point.map((x, k) => x + (2 * i / count - .4) * half * along[k]) : point, r);
  };
  for (const stain of plan.stains) lying(stain, 1.35 * stain.radius);
  for (const pool of plan.pools) lying(pool, 1.3 * max(pool.radius, plan.breadth(pool.volume)));
  for (const run of plan.runs) run.points.forEach((p, i) => reach(run.surface, p, .75 * run.widths[i]));
  for (const [surface, list] of reaches) films.push(film(surface, list));

  function film(surface, list) {
    const place = [], up = [], faces = [], weights = [], index = [], ties = [], cell = .008, grid = new Map(), id = (i, j, k) => i + ',' + j + ',' + k;
    for (const [p, r] of list) {
      const [a, b] = [-1, 1].map(way => p.map(x => floor((x + way * r) / cell)));
      for (let i = a[0]; i <= b[0]; i++) for (let j = a[1]; j <= b[1]; j++) for (let k = a[2]; k <= b[2]; k++) {
        const at = id(i, j, k);
        if (!grid.has(at)) grid.set(at, []);
        grid.get(at).push([p, r]);
      }
    }
    const covered = (p, more) => grid.get(id(...p.map(x => floor(x / cell))))?.some(([q, r]) => hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < r + more);
    if (surface.plane) {
      const n = surface.closest(list[0][0], 1).normal, x = abs(n[1]) < .9 ? [n[2], 0, -n[0]] : [1, 0, 0], long = hypot(...x), a = x.map(v => v / long), b = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]], o = list[0][0];
      const area = list.reduce((sum, [, r]) => sum + PI * r * r, 0), step = max(detail, sqrt(2 * area / most)), seen = new Map(), cells = new Set();
      const vertex = (i, j) => {
        const at = i + ',' + j;
        if (!seen.has(at)) {
          seen.set(at, place.length / 3);
          place.push(...o.map((v, k) => v + step * (i * a[k] + j * b[k])));
          up.push(...n);
        }
        return seen.get(at);
      };
      for (const [p, r] of list) {
        const d = p.map((v, k) => v - o[k]), u = (d[0] * a[0] + d[1] * a[1] + d[2] * a[2]) / step, v = (d[0] * b[0] + d[1] * b[1] + d[2] * b[2]) / step, w = r / step + 1;
        for (let i = floor(u - w); i <= u + w; i++) for (let j = floor(v - w); j <= v + w; j++) if (hypot(i + .5 - u, j + .5 - v) <= w && !cells.has(i + ',' + j)) {
          cells.add(i + ',' + j);
          index.push(vertex(i, j), vertex(i + 1, j), vertex(i + 1, j + 1), vertex(i, j), vertex(i + 1, j + 1), vertex(i, j + 1));
        }
      }
    } else {
      // Triangles of the skin itself, cut finer, so that the film lies on it without a gap.
      const { positions, index: own } = surface, seen = new Map(), corner = i => [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
      for (const f of surface.faces) {
        const t = [0, 1, 2].map(k => corner(own[f + k])), n = [0, 1, 2].map(k => surface.normalAt(own[f + k])), edges = [0, 1, 2].map(k => hypot(...t[k].map((x, m) => x - t[(k + 1) % 3][m]))), edge = max(...edges), parts = edges.map(x => 2 ** max(0, min(6, Math.round(log2(x / detail))))), cuts = max(...parts);
        const probe = min(6, ceil(edge / .003));
        let any = false;
        for (let i = 0; i <= probe && !any; i++) for (let j = 0; j <= probe - i && !any; j++) any = covered([0, 1, 2].map(k => t[0][k] * (1 - (i + j) / probe) + t[1][k] * i / probe + t[2][k] * j / probe), .002);
        if (!any) continue;
        const at = [];
        for (let i = 0; i <= cuts; i++) for (let j = 0; j <= cuts - i; j++) {
          const w = [1 - (i + j) / cuts, i / cuts, j / cuts], p = [0, 1, 2].map(k => t[0][k] * w[0] + t[1][k] * w[1] + t[2][k] * w[2]), mark = p.map(x => Math.round(x * 2e5)).join();
          if (!seen.has(mark)) {
            seen.set(mark, place.length / 3);
            place.push(...p);
            const m = [0, 1, 2].map(k => n[0][k] * w[0] + n[1][k] * w[1] + n[2][k] * w[2]), long = hypot(...m) || 1;
            up.push(...m.map(x => x / long));
            faces.push(f);
            weights.push(...w);
          }
          at.push(seen.get(mark));
        }
        const row = i => i * (cuts + 1) - i * (i - 1) / 2;
        for (let i = 0; i < cuts; i++) for (let j = 0; j < cuts - i; j++) {
          index.push(at[row(i) + j], at[row(i + 1) + j], at[row(i) + j + 1]);
          if (j < cuts - i - 1) index.push(at[row(i + 1) + j], at[row(i + 1) + j + 1], at[row(i) + j + 1]);
        }
        // Both triangles at an edge cut it alike. Corners in between that only one of them has stay on the line, or the film would show cracks.
        parts.forEach((part, k) => {
          const step = cuts / part, on = s => at[[row(s), row(cuts - s) + s, s][k]];
          for (let s = 1; s < cuts; s++) if (s % step) ties.push(on(s), on(s - s % step), on(s - s % step + step), (s % step) / step);
        });
      }
    }
    const count = place.length / 3, geometry = new BufferGeometry(), base = Float32Array.from(place), normal = Float32Array.from(up), live = name => geometry.attributes[name].setUsage(DynamicDrawUsage);
    geometry.setAttribute('position', new BufferAttribute(base.slice(), 3));
    geometry.setAttribute('normal', new BufferAttribute(normal.slice(), 3));
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(4 * count), 4));
    geometry.setAttribute('rough', new BufferAttribute(new Float32Array(count).fill(.1), 1));
    geometry.setIndex(index);
    geometry.setAttribute('shore', new BufferAttribute(new Float32Array(count).fill(-1), 1));
    ['position', 'normal', 'color', 'rough', 'shore'].forEach(live);
    // An uneven edge in metres, fixed to the place.
    const uneven = Float32Array.from({ length: count }, (_, i) => {
      const u = 1000 * (base[3 * i] + .73 * base[3 * i + 2]), v = 1000 * (base[3 * i + 1] + .61 * base[3 * i + 2]);
      return 2.2e-4 * noise(u / 2.6, v / 2.6, 5) + 8e-5 * noise(u / .9, v / .9, 9);
    });
    return { surface, geometry, base, normal, faces, weights, index, ties, uneven, height: new Float32Array(count), age: new Float32Array(count), out: new Float32Array(count), rim: new Float32Array(count), shore: geometry.attributes.shore.array, mesh: add(new Mesh(geometry, material(true, clear)), 'Fluid_film') };
  }

  function wet(own, pieces) {
    const { base, height, age, out, uneven, rim, shore } = own, count = height.length, beyond = 2.5 * detail, cell = .006, grid = new Map(), id = (i, j, k) => (i * 73856093 ^ j * 19349663 ^ k * 83492791) >>> 0;
    for (const piece of pieces) {
      const r = 1.2 * piece.radius + beyond, at = [0, 1, 2].map(k => [floor((min(piece.from[k], piece.to[k]) - r) / cell), floor((max(piece.from[k], piece.to[k]) + r) / cell)]);
      for (let i = at[0][0]; i <= at[0][1]; i++) for (let j = at[1][0]; j <= at[1][1]; j++) for (let k = at[2][0]; k <= at[2][1]; k++) {
        const key = id(i, j, k);
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(piece);
      }
    }
    // Heights are looked up where the film was planned, also after the skin has moved.
    for (let i = 0; i < count; i++) {
      height[i] = rim[i] = 0;
      shore[i] = -beyond;
      const x = base[3 * i], y = base[3 * i + 1], z = base[3 * i + 2];
      for (const { from, to, radius, height: full, age: old, oval, pool, hangs = 0 } of grid.get(id(floor(x / cell), floor(y / cell), floor(z / cell))) ?? []) {
        const a = to[0] - from[0], b = to[1] - from[1], c = to[2] - from[2], u = x - from[0], v = y - from[1], w = z - from[2], whole = a * a + b * b + c * c, t = whole ? max(0, min(1, (a * u + b * v + c * w) / whole)) : 0;
        let d = hypot(u - t * a, v - t * b, w - t * c) / radius;
        if (oval) {
          // A drop that came in at a slant leaves a round heel and a pointed end.
          const long = sqrt(whole), s = (a * u + b * v + c * w) / long - long / 2, k = s / (long / 2 + radius), aside = sqrt(max(0, u * u + v * v + w * w - (s + long / 2) ** 2));
          d = hypot(k, aside / (radius * (1 - .55 * min(1, .8 * long / radius) * max(0, min(1, k)) ** 2)));
        }
        d += max(-.16, min(.16, uneven[i] / radius));
        // A wide pool spreads further where the floor lets it.
        if (pool) d += .2 * smooth(.004, .02, radius) * noise((x + .7 * y) / (.8 * radius), (z + .7 * y) / (.8 * radius), 31);
        // How far inside the edge, also for corners that lie just outside.
        const within = (1 - d) * radius;
        if (within > shore[i]) {
          shore[i] = within;
        }
        if (within <= -beyond) continue;
        // A cap, which goes on below the ground past its edge, so that the slope does not jump there.
        const deep = 1 - d * d, h = full * (deep > 0 ? deep * (2 - deep - hangs * (1 - deep)) : 2 * deep);
        if (!rim[i] || h > height[i]) {
          height[i] = h;
          rim[i] = .5 * full;
          age[i] = old;
          out[i] = min(1, d);
        }
      }
    }
    // Surface tension leaves no crease where two pieces meet.
    const { index, sum = own.sum = new Float32Array(count), near = own.near = new Uint16Array(count) } = own;
    for (let pass = 0; pass < (clear ? 8 : 3); pass++) {
      sum.fill(0);
      near.fill(0);
      for (let f = 0; f < index.length; f += 3) {
        const a = index[f], b = index[f + 1], c = index[f + 2];
        if (!rim[a] || !rim[b] || !rim[c]) continue;
        const whole = height[a] + height[b] + height[c];
        for (const i of [a, b, c]) {
          sum[i] += whole - height[i];
          near[i] += 2;
        }
      }
      for (let i = 0; i < count; i++) if (near[i]) height[i] = .4 * height[i] + .6 * sum[i] / near[i];
    }
  }

  function draw(own, now) {
    const { base, normal, height, age, out, rim, faces, weights, index, ties, geometry, surface } = own, { position, normal: normals, color, rough, shore: line } = geometry.attributes, count = height.length;
    const straighten = ({ array, itemSize: n }) => {
      for (let q = 0; q < ties.length; q += 4) for (let k = 0; k < n; k++) array[n * ties[q] + k] = (1 - ties[q + 3]) * array[n * ties[q + 1] + k] + ties[q + 3] * array[n * ties[q + 2] + k];
    };
    let ground = base, up = normal;
    if (now && !surface.plane) {
      ground = own.moved ??= new Float32Array(base.length);
      for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) ground[3 * i + k] = [0, 1, 2].reduce((sum, c) => sum + weights[3 * i + c] * now[3 * surface.index[faces[i] + c] + k], 0);
      up = own.turned ??= new Float32Array(base.length);
      slopes(ground, index, up);
    }
    for (let i = 0; i < count; i++) {
      const h = relief * height[i];
      for (let k = 0; k < 3; k++) position.array[3 * i + k] = ground[3 * i + k] + h * up[3 * i + k];
      const tone = max(height[i], rim[i]);
      if (!tone) {
        color.array[4 * i + 3] = 0;
        continue;
      }
      const { rgb, cover, roughness, dry = 0 } = look(tone, age[i]);
      // What dries leaves most at its edge and flakes in between (Deegan et al. 1997, Nature 389:827).
      const x = 1000 * (base[3 * i] + .7 * base[3 * i + 2]), y = 1000 * (base[3 * i + 1] + .6 * base[3 * i + 2]), worn = dry * (.3 * smooth(.1, .7, noise(x / 1.4, y / 1.9, 21) + .4 * noise(x / .45, y / .45, 23)) * (1 - out[i] * out[i]) - .5 * out[i] ** 4);
      for (let k = 0; k < 3; k++) color.array[4 * i + k] = rgb[k] * (1 + .25 * worn);
      color.array[4 * i + 3] = min(1, cover * (1 - worn));
      rough.array[i] = roughness;
    }
    // The slope of the film on top of the round skin, without the facets of its triangles.
    const flat = own.flat && !now ? own.flat : slopes(ground, index, new Float32Array(3 * count));
    if (!now) own.flat = flat;
    straighten(position);
    slopes(position.array, index, normals.array);
    for (let i = 0; i < count; i++) {
      const a = 3 * i, n = [0, 1, 2].map(k => up[a + k] + normals.array[a + k] - flat[a + k]), long = hypot(...n) || 1;
      for (let k = 0; k < 3; k++) normals.array[a + k] = n[k] / long;
      // A clear drop is a lens: it gathers the light from above at its lower edge and leaves the upper one dark.
      if (!clear || !rim[i]) continue;
      const lens = up[a + 1] - normals.array[a + 1];
      color.array.fill(smooth(.015, .1, lens), 4 * i, 4 * i + 3);
      color.array[4 * i + 3] = min(.65, .05 + (lens > 0 ? .62 : .5) * abs(lens));
    }
    // Nothing is drawn below the ground.
    for (let i = 0; i < count; i++) if (rim[i]) {
      const lift = 2e-5 + max(0, -relief * height[i]);
      for (let k = 0; k < 3; k++) position.array[3 * i + k] += lift * up[3 * i + k];
    }
    for (const attribute of [position, normals, color, rough, line]) {
      straighten(attribute);
      attribute.needsUpdate = true;
    }
    own.mesh.visible = height.some(h => h > 0);
  }

  // Threads and drops ---------------------------------------------------------
  const SIDES = 10, FINE = 3, nodes = plan.parcels.some(p => p.jet) ? min(2400, 2 * plan.parcels.filter(p => p.jet).length) * FINE : 0;
  let tube = null, balls = null;
  const { rgb, cover } = look(8e-4, 0), paint = (geometry, count, alpha) => {
    geometry.setAttribute('color', new BufferAttribute(Float32Array.from({ length: 4 * count }, (_, i) => i % 4 === 3 ? alpha : rgb[i % 4]), 4));
    geometry.setAttribute('rough', new BufferAttribute(new Float32Array(count).fill(.05), 1));
  };
  if (nodes) {
    const geometry = new BufferGeometry(), count = nodes * SIDES;
    for (const name of ['position', 'normal']) geometry.setAttribute(name, new BufferAttribute(new Float32Array(3 * count), 3).setUsage(DynamicDrawUsage));
    paint(geometry, count, max(cover, .1));
    geometry.setIndex(new BufferAttribute(new Uint32Array(6 * count), 1).setUsage(DynamicDrawUsage));
    tube = add(new Mesh(geometry, material(false, clear)), 'Fluid_threads');
  }
  if (plan.parcels.length) {
    const geometry = new IcosahedronGeometry(.5, 3), count = plan.parcels.length * (nodes ? 2 : 1);
    paint(geometry, geometry.attributes.position.count, plan.mist ? .035 : max(cover, .1));
    geometry.setAttribute('faint', new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage));
    balls = add(new InstancedMesh(geometry, material(false, clear, plan.mist), count), plan.mist ? 'Fluid_mist' : 'Fluid_drops');
  }
  const cubic = (a, b, c, d, t) => .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - 3 * c + d - a) * t * t * t);
  function threads(list) {
    const { position, normal } = tube.geometry.attributes, order = tube.geometry.index.array;
    let v = 0, e = 0;
    for (const thread of list) {
      const from = v, get = i => thread[max(0, min(thread.length - 1, i))], x = new Vector3(), y = new Vector3(), way = new Vector3();
      let last = null;
      for (let i = 0; i < thread.length; i++) for (let s = 0; s < (i === thread.length - 1 ? 1 : FINE); s++) {
        if (v >= nodes) break;
        const [a, b, c, d] = [-1, 0, 1, 2].map(k => get(i + k)), t = s / FINE, tip = b.age < .004 ? 1 : min(i ? 1 : t, i === thread.length - 1 ? 0 : i === thread.length - 2 && c.age > .004 ? 1 - t : 1), p = [0, 1, 2].map(k => cubic(a.point[k], b.point[k], c.point[k], d.point[k], t)), r = max(8e-6, b.radius + (c.radius - b.radius) * smooth(0, 1, t)) * max(.04, sqrt(1 - (1 - tip) ** 2));
        way.set(...[0, 1, 2].map(k => c.point[k] - a.point[k])).normalize();
        if (!last) x.set(way.z, 0, -way.x).lengthSq() < 1e-6 && x.set(1, 0, 0);
        x.addScaledVector(way, -x.dot(way)).normalize();
        y.crossVectors(way, x);
        last = p;
        for (let k = 0; k < SIDES; k++) {
          const u = cos(2 * PI * k / SIDES), w = sin(2 * PI * k / SIDES), o = 3 * (v * SIDES + k), n = [x.x * u + y.x * w, x.y * u + y.y * w, x.z * u + y.z * w];
          for (let m = 0; m < 3; m++) {
            normal.array[o + m] = n[m];
            position.array[o + m] = p[m] + r * n[m];
          }
          if (v > from) {
            const q = (k + 1) % SIDES, below = (v - 1) * SIDES, here = v * SIDES;
            order.set([below + k, below + q, here + k, here + k, below + q, here + q], e);
            e += 6;
          }
        }
        v++;
      }
    }
    tube.geometry.setDrawRange(0, e);
    tube.visible = e > 0;
    position.needsUpdate = normal.needsUpdate = tube.geometry.index.needsUpdate = true;
  }
  const matrix = new Matrix4(), turn = new Quaternion(), place = new Vector3(), size = new Vector3(), ahead = new Vector3(), forward = new Vector3(0, 0, 1);
  function drops(list) {
    const { faint } = balls.geometry.attributes;
    list.forEach(({ point, velocity, diameter: real, ring, age, way }, i) => {
      if (plan.mist) {
        // A puff of haze widens with its way and thins out.
        const wide = .012 + .2 * way;
        faint.array[i] = 1 - min(1, (.05 / wide) ** 1.2) * exp(-age / .8);
        balls.setMatrixAt(i, matrix.compose(place.set(...point), turn.identity(), size.setScalar(wide)));
        return;
      }
      // What is finer than the picture can show is drawn wider and fainter.
      faint.array[i] = 1 - max(.12, min(1, real / max(real, least)));
      const diameter = max(real, least);
      ahead.set(...velocity);
      const speed = ahead.length(), streak = max(diameter * (1 + ring), diameter + speed * shutter);
      turn.setFromUnitVectors(forward, speed > 1e-4 ? ahead.divideScalar(speed) : forward);
      const across = shutter ? diameter : diameter / sqrt(1 + ring);
      balls.setMatrixAt(i, matrix.compose(place.set(...point), turn, size.set(across, across, streak)));
    });
    balls.count = list.length;
    balls.visible = list.length > 0;
    balls.instanceMatrix.needsUpdate = faint.needsUpdate = true;
  }

  return {
    object, plan,
    /** Show the plan at a second. `positions` of a surface after a later pose, by the name of that surface, carry its film along. */
    update(t, positions = {}) {
      const air = sampleFluid(plan, t);
      if (tube) threads(air.threads);
      if (balls) drops(air.drops);
      const pieces = films.length ? sampleFilm(plan, t) : [];
      for (const own of films) {
        wet(own, pieces.filter(piece => piece.surface === own.surface));
        draw(own, positions[own.surface.name]);
      }
    },
    dispose() {
      object.removeFromParent();
      cleanup.splice(0).forEach(release => release());
    },
  };
}

// Smooth normals of a triangle mesh.
function slopes(points, index, out) {
  out.fill(0);
  for (let f = 0; f < index.length; f += 3) {
    const [a, b, c] = [3 * index[f], 3 * index[f + 1], 3 * index[f + 2]], x = points[b] - points[a], y = points[b + 1] - points[a + 1], z = points[b + 2] - points[a + 2], u = points[c] - points[a], v = points[c + 1] - points[a + 1], w = points[c + 2] - points[a + 2], n = [y * w - z * v, z * u - x * w, x * v - y * u];
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) out[i + k] += n[k];
  }
  for (let i = 0; i < out.length; i += 3) {
    const long = hypot(out[i], out[i + 1], out[i + 2]) || 1;
    for (let k = 0; k < 3; k++) out[i + k] /= long;
  }
  return out;
}
