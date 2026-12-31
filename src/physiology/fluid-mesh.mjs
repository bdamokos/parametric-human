// Draws a plan of biofluids.mjs with three.js: threads, drops and the wet film.
// All of it is made of meshes of their own. The skin and its shader know
// nothing of them, so they cost nothing until somebody asks for them.
import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshPhysicalMaterial, Quaternion, ShaderChunk, Vector3 } from 'three';
import { adultMesh, adultParents } from '../shared/grown.mjs';
import { chartAt, onHead } from '../skin/chart.mjs';
import { noise } from '../skin/noise.mjs';
import { sampleFilm, sampleFluid } from '../solvers/biofluids.mjs';
import { meshSurface } from '../solvers/fluid-surface.mjs';
import { edit, plainFill } from '../shared/shader-edit.mjs';

const { abs, ceil, cos, exp, floor, hypot, log2, max, min, PI, sin, sqrt } = Math;
const smooth = (a, b, x) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Children, teenagers and babies get none of it.
const WHAT = 'Body fluid';

/**
 * The skin of an adult figure, or one mesh of it such as a shirt, as it is posed now, for `planFluid`.
 * `near: { at, reach }` keeps what lies close to a place. Call `surface.read()` after a later pose for
 * the positions that `update` of a fluid mesh takes, and the film moves along.
 */
export function figureSurface(source, { near, name = 'skin', cell } = {}) {
  const mesh = source.isMesh ? source : (source.lod.find(level => level.some(m => m.visible && m.material.name === 'Human_skin')) ?? source.lod[0]).find(m => m.material.name === 'Human_skin');
  adultMesh(mesh, WHAT);
  const { attributes: { position }, index } = mesh.geometry, p = new Vector3();
  mesh.updateWorldMatrix(true, false);
  const read = (out = new Float32Array(3 * position.count)) => {
    mesh.updateWorldMatrix(true, false);
    for (let i = 0; i < position.count; i++) mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).toArray(out, 3 * i);
    return out;
  };
  return Object.assign(meshSurface({ positions: read(), index: index?.array ?? Uint32Array.from({ length: position.count }, (_, i) => i), name, near, cell }), { read });
}

/**
 * Where liquid leaves the posed face of an adult, as `{ at, direction }` in the room: `mouth`, the
 * corners `mouth_l` and `mouth_r`, `nostril_l` and `nostril_r`, and `eye_l` and `eye_r` at the
 * lower lid. The directions of the mouth and nostrils are those of the breath.
 */
export function figureOpenings(figure) {
  const mesh = figure.lod[0].find(m => m.material.name === 'Human_skin');
  adultMesh(mesh, WHAT);
  const { uv, position } = mesh.geometry.attributes, near = [], p = new Vector3();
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

// Near its edge a film bends down to the skin. The light catches on that bend.
// `diffuseColor.rgb`: What dries leaves most at its edge.
const BEND = `float bend = exp(-max(vShore, 0.) / max(3.5e-4, 1.2 * line)) * (1. - .8 * smoothstep(.2, .55, vRough));
normal = normalize(normal - .9 * bend * vInward / max(length(vInward), .2));
diffuseColor.rgb *= 1. - .5 * exp(-max(vShore, 0.) / 4.5e-4) * smoothstep(.3, .6, vRough);
diffuseColor = mix(vStain, vec4(diffuseColor.rgb, max(vStain.a, diffuseColor.a)), inside);
`;
// Eddies tear a cloud of haze into billows, down to a few millimetres.
// `p`: The billows go along with the cloud.
// `return`: It is made of countless drops, so it is grainy where it is thin.
const HAZE = `varying vec3 vPlace;
float grain(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float billow(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f *= f * (3. - 2. * f);
  return mix(mix(mix(grain(i), grain(i + vec3(1, 0, 0)), f.x), mix(grain(i + vec3(0, 1, 0)), grain(i + vec3(1, 1, 0)), f.x), f.y), mix(mix(grain(i + vec3(0, 0, 1)), grain(i + vec3(1, 0, 1)), f.x), mix(grain(i + vec3(0, 1, 1)), grain(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
uniform vec3 drift;
float torn() {
  vec3 p = 38. * (vPlace - drift);
  p += 1.2 * vec3(billow(.6 * p), billow(.6 * p + 9.), billow(.6 * p + 17.));
  float sum = .5 * billow(p) + .27 * billow(2.3 * p) + .15 * billow(5.1 * p) + .08 * billow(11. * p);
  return 2.2 * smoothstep(.28, .74, sum) * (.55 + 2.2 * pow(billow(620. * mat3(.8, .36, -.48, -.6, .48, -.64, 0., .8, .6) * (vPlace - drift)), 2.));
}
`;
// Clear liquid bends the light of what lies behind it, by its depth at that point. A drop is a strong lens. Drops finer than a
// millimetre scatter so much of the light that they show as bright specks.
const CLEAR = `vec3 lit = totalDiffuse;
${edit('liquids', ShaderChunk.transmission_fragment).replace('material.thickness = thickness;', 'material.thickness = vDeep;')}
`;
function material(wet, clear = false, haze = false, dark = false) {
  const own = new MeshPhysicalMaterial({ ior: 1.35, roughness: 1, metalness: 0, vertexColors: true, transparent: true, depthWrite: wet && !clear, premultipliedAlpha: true, polygonOffset: wet, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), through = clear && !haze;
  if (through) Object.assign(own, { transmission: 1, thickness: .001, ior: 1.33 });
  own.name = wet ? 'Fluid_film' : 'Fluid_drops';
  const drift = own.userData.drift = { value: new Vector3() };
  own.onBeforeCompile = shader => {
    shader.uniforms.drift = drift;
    const own = wet ? ['attribute float shore; attribute vec3 inward; attribute vec4 stain;', 'varying float vShore; varying vec3 vInward; varying vec4 vStain;', 'vShore = shore; vStain = stain; vInward = normalMatrix * inward;'] : ['', '', ''];
    shader.vertexShader = '' + edit('liquids', shader.vertexShader).replace('#include <common>', '#include <common>\nattribute float rough, faint, deep;\nvarying float vRough, vFaint, vDeep;' + (haze ? 'varying vec3 vPlace;' : '') + own[0] + own[1]).replace('#include <begin_vertex>', '#include <begin_vertex>\nvRough = rough;\nvFaint = faint;\nvDeep = deep;' + (haze ? 'vPlace = (modelMatrix * instanceMatrix * vec4(position, 1.)).xyz;' : '') + own[2]);
    // The film ends at a line between the corners of its triangles, as smooth as the picture is fine.
    // `into`: Through its two faces a drop shows the room upside down, most of all near its rim.
    // `totalDiffuse`: Light goes through a small body of a cloudy liquid and comes out all round.
    // `light`: A dry crust is too rough and cracked to shine.
    shader.fragmentShader = '' + edit('liquids', plainFill(shader.fragmentShader)).replace('#include <common>', '#include <common>\nvarying float vRough, vFaint, vDeep;' + (haze ? HAZE : '') + own[1])
      .replace('#include <roughnessmap_fragment>', (wet ? 'float line = max(fwidth(vShore), 1e-5), inside = smoothstep(-.5 * line, .5 * line, vShore);\nif (inside <= 0. && vStain.a < .004) discard;\n' : '') + 'float roughnessFactor = vRough;')
      // At the rim of a steep drop the smooth normal may point away from the eye, which would shine like a mirror.
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + (wet ? BEND : '') + 'vec3 eye = normalize(vViewPosition);\nnormal = normalize(normal + eye * max(0., .3 - dot(normal, eye)));')
      .replace('#include <transmission_fragment>', through ? CLEAR : '')
      .replace('#include <opaque_fragment>', through ? `float rim = pow(1. - saturate(dot(normal, eye)), 3.), milk = diffuseColor.a;
        ${wet ? '' : 'milk = max(milk, .75 * (1. - smoothstep(.0012, .0045, vDeep))); lit *= 1. + (1. - smoothstep(.0012, .0045, vDeep));'}
        vec3 light = totalSpecular + ${wet ? '10. * max(totalSpecular - .035, 0.)' : '4. * max(totalSpecular - .06, 0.)'};
        ${wet ? '' : `vec3 into = refract(-eye, normal, 1. / 1.33), far = normal - 2. * dot(normal, into) * into, out2 = refract(into, -far, 1.33);
        #ifdef USE_ENVMAP
        if (dot(out2, out2) > .5) light += (1. - rim) * smoothstep(.1, .5, 1. + dot(out2, eye)) * getIBLRadiance(-out2, normalize(cross(out2, vec3(.3, .5, .8))), .05);
        #endif
        `}gl_FragColor = vec4(mix(totalDiffuse * (1. - ${wet ? '.25' : '.55'} * rim), 1.3 * lit, milk) + light, ${wet ? 'smoothstep(0., max(line, 5e-4), vShore) * mix(.25, 1., smoothstep(2e-5, 1.5e-4, vDeep))' : '1. - vFaint'});` : `float edge = pow(1. - saturate(dot(normal, normalize(vViewPosition))), 3.);
        float body = ${wet ? 'diffuseColor.a' : 'min(1., diffuseColor.a + .35 * edge * mix(1., .25, step(.5, diffuseColor.a)))'}, present = ${wet ? 'inside' : '1.'};
        vec3 light = present * totalSpecular * (1. - .97 * smoothstep(.1, .3, vRough));
        ${(wet ? '' : 'totalDiffuse = mix(totalDiffuse, diffuseColor.rgb * max(totalDiffuse.r, max(totalDiffuse.g, totalDiffuse.b)) / max(diffuseColor.r, .05), .3) * ' + (dark ? '1.' : '1.45') + ';\n        ') + 'light = ' + (wet ? '1.1 * max(light - .05, 0.);' : dark ? '2. * max(light - .05, 0.);' : '5. * max(light - .02, 0.);')}
        ${haze ? 'light *= 0.; body = diffuseColor.a * pow(saturate(dot(normal, eye)), 2.5) * torn();' : ''}
        body *= 1. - vFaint;
        light *= 1. - vFaint;
        float shown = clamp(body + max(light.r, max(light.g, light.b)), 0., 1.);
        gl_FragColor = vec4((body * totalDiffuse + light) / max(shown, 1e-4), shown);`);
  };
  own.customProgramCacheKey = () => ['fluid', wet, clear, haze, dark].join('-');
  // Whatever a group round it was hung on since, and for copies of the mesh too.
  own.onBeforeRender = (renderer, scene, camera, geometry, mesh) => adultParents(mesh, WHAT);
  return own;
}

// A liquid that is put on a figure under age comes off again at once.
function offTheYoung({ target }) {
  try { adultParents(target, WHAT); } catch (error) {
    target.removeFromParent();
    throw error;
  }
}

// How far round from its lowest point the skin holds a hanging drop, in radians.
const HANG = 2.5;
// How far its weight draws it down from the way the skin faces.
const SLUNG = 1.2;

/** Colour, cover and roughness of a liquid at a height and age. Blood brings its own `look`. */
function lookOf(fluid) {
  if (fluid.look) return fluid.look;
  const { colour, cloud } = fluid;
  // A deep layer has a fuller colour than a thin one.
  return height => ({ rgb: colour.map(x => x ** (.8 + .25 * smooth(1e-4, 3e-3, height))), cover: 1 - (1 - .035) * exp(-1000 * cloud * height), roughness: cloud < .2 ? .05 : .08 });
}

/**
 * Meshes for a plan. Add `object` to the scene and call `update(seconds)`. `detail` is the
 * width of the smallest triangle of the film in metres. `shutter` in seconds draws flying drops
 * as the streaks a camera sees, 0 freezes them, and `least` is the smallest width in metres that a drop is drawn with. `most` limits the triangles of the film.
 */
export function createFluidMesh(plan, { detail = 5e-4, shutter = 0, least = 0, most = 160000, relief = 1 } = {}) {
  const object = new Group(), look = lookOf(plan.fluid), clear = !plan.fluid.look && plan.fluid.cloud < .2, films = [], cleanup = [];
  object.name = 'Fluid';
  object.addEventListener('added', offTheYoung);
  const add = (mesh, name) => {
    mesh.name = name;
    mesh.frustumCulled = false;
    // What still flies or falls is in front of what lies.
    mesh.renderOrder = name === 'Fluid_film' ? 0 : 1;
    mesh.receiveShadow = !clear && !plan.mist && name === 'Fluid_film';
    mesh.castShadow = !clear && !plan.mist && name !== 'Fluid_film';
    mesh.addEventListener('added', offTheYoung);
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
  for (const pool of plan.pools) {
    const r = 1.35 * max(pool.radius, plan.breadth(pool.volume));
    lying(pool, r);
    if (pool.grows.length > 1) reach(pool.surface, pool.centre, 1.1 * r);
    // The tail of a drop that skidded.
    else if (pool.along && pool.long > 1.5) for (let k = 1; k < 5; k++) reach(pool.surface, pool.point.map((x, m) => x + pool.along[m] * k * .8 * pool.radius * (pool.long - 1)), .8 * r);
  }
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
      // Many of them overlap, so what they cover is counted in coarse squares.
      const wide = .003, squares = new Set();
      for (const [p, r] of list) {
        const d = p.map((v, k) => v - o[k]), u = (d[0] * a[0] + d[1] * a[1] + d[2] * a[2]) / wide, v = (d[0] * b[0] + d[1] * b[1] + d[2] * b[2]) / wide, w = r / wide;
        for (let i = floor(u - w); i <= u + w; i++) for (let j = floor(v - w); j <= v + w; j++) if (hypot(i + .5 - u, j + .5 - v) <= w + .7) squares.add(i + ',' + j);
      }
      const step = max(detail, sqrt(2 * squares.size * wide * wide / most)), seen = new Map(), cells = new Set();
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
    geometry.setAttribute('deep', new BufferAttribute(new Float32Array(count), 1));
    geometry.setAttribute('shore', new BufferAttribute(new Float32Array(count).fill(-1), 1));
    geometry.setAttribute('stain', new BufferAttribute(new Float32Array(4 * count), 4));
    geometry.setAttribute('inward', new BufferAttribute(new Float32Array(3 * count), 3));
    ['position', 'normal', 'color', 'rough', 'deep', 'shore', 'stain', 'inward'].forEach(live);
    // An uneven edge in metres, fixed to the place.
    const uneven = Float32Array.from({ length: count }, (_, i) => {
      const u = 1000 * (base[3 * i] + .73 * base[3 * i + 2]), v = 1000 * (base[3 * i + 1] + .61 * base[3 * i + 2]);
      return 2.2e-4 * noise(u / 2.6, v / 2.6, 5) + 8e-5 * noise(u / .9, v / .9, 9);
    });
    return { sag: new Float32Array(count), left: new Float32Array(count), since: new Float32Array(count), surface, geometry, base, normal, faces, weights, index, ties, uneven, height: new Float32Array(count), age: new Float32Array(count), out: new Float32Array(count), rim: new Float32Array(count), shore: geometry.attributes.shore.array, mesh: add(new Mesh(geometry, material(true, clear, false, !!plan.fluid.look)), 'Fluid_film') };
  }

  function wet(own, pieces) {
    const { base, height, age, out, uneven, rim, shore, left, since, sag } = own, bulk = own.bulk ??= new Float32Array(3 * own.height.length), round = own.round ??= new Float32Array(4 * own.height.length), count = height.length, beyond = 3.5 * detail, cell = .006, grid = new Map(), id = (i, j, k) => (i * 73856093 ^ j * 19349663 ^ k * 83492791) >>> 0;
    for (const piece of pieces) {
      const r = 1.2 * piece.radius + beyond, at = [0, 1, 2].map(k => [floor((min(piece.from[k], piece.to[k]) - r) / cell), floor((max(piece.from[k], piece.to[k]) + r) / cell)]);
      for (let i = at[0][0]; i <= at[0][1]; i++) for (let j = at[1][0]; j <= at[1][1]; j++) for (let k = at[2][0]; k <= at[2][1]; k++) {
        const key = id(i, j, k);
        if (!grid.has(key)) grid.set(key, []);
        // Two places may share a key.
        const list = grid.get(key);
        if (list.at(-1) !== piece) list.push(piece);
      }
    }
    // Heights are looked up where the film was planned, also after the skin has moved.
    for (let i = 0; i < count; i++) {
      height[i] = rim[i] = left[i] = sag[i] = bulk[3 * i] = bulk[3 * i + 1] = bulk[3 * i + 2] = 0;
      shore[i] = -beyond;
      const x = base[3 * i], y = base[3 * i + 1], z = base[3 * i + 2];
      for (const { from, to, radius, height: full, age: old, oval, pool, rays = 0, waves = 0, soft, sags = 0 } of grid.get(id(floor(x / cell), floor(y / cell), floor(z / cell))) ?? []) {
        const a = to[0] - from[0], b = to[1] - from[1], c = to[2] - from[2], u = x - from[0], v = y - from[1], w = z - from[2], whole = a * a + b * b + c * c, t = whole ? max(0, min(1, (a * u + b * v + c * w) / whole)) : 0;
        let ragged = 1, d = hypot(u - t * a, v - t * b, w - t * c) / radius;
        if (oval) {
          // A drop that came in at a slant leaves an ellipse, and a thin tail at the far end.
          const long = sqrt(whole), s = (a * u + b * v + c * w) / long, aside = sqrt(max(0, u * u + v * v + w * w - s * s)), drawn = smooth(.6, 2, long / radius), far = radius + (1 - .3 * drawn) * long, middle = (far - radius) / 2, q = (s - middle) / (long + radius - middle);
          d = hypot((s - middle) / (far + radius) * 2, aside / (radius * (1 - .16 * min(1, long / radius) * max(0, min(1, (s - middle) / (far - middle))))));
          ragged = 1 - (1 - 2 * radius / (far + radius)) * min(1, ((s - middle) / (far + radius) * 2) ** 2);
          if (drawn && q > 0 && q < 1) {
            const tail = 1 - (radius * (.32 * max(0, 1 - q / .75) ** 2 + .13 + .06 * smooth(.8, .95, q)) * sqrt(1 - q ** 12) * drawn - aside) / radius, near = max(0, 1 - abs(d - tail) / .5);
            d = min(d, tail) - .125 * near * near;
          }
        }
        d += (clear ? .4 : ragged) * max(-.16, min(.16, uneven[i] / radius));
        // A wide pool spreads further where the floor lets it.
        if (pool && radius > .004) {
          const [p, q, r] = [x - from[0], y - from[1], z - from[2]], far = max(1e-6, hypot(p, q, r)), along = (p + .7 * q) / far, across = (r + .7 * q) / far;
          d += smooth(.004, .02, radius) * smooth(.3, 1, d) * (.17 * noise(1.3 * along, 1.3 * across, 33) + .09 * noise(3.1 * along, 3.1 * across, 35));
        }
        // A hard landing leaves a scalloped edge.
        if (rays) d -= 1.6 * rays * max(-.12, noise(8 * (x - from[0]) / (radius * max(.3, d)) + 7 * from[0] / radius, 8 * (z - from[2] + y - from[1]) / (radius * max(.3, d)), 37)) * smooth(.35, 1, d);
        // A thin stain has no edge.
        if (soft) {
          const thin = d < 1 ? full * (1 - d * d) : 0;
          if (thin > left[i]) [left[i], since[i]] = [thin, old];
          continue;
        }
        // How far inside the edge, also for corners that lie just outside.
        const within = (1 - d) * radius;
        // Drops that lie side by side run into each other.
        const melts = pool ? max(0, 1 - abs(within - shore[i]) / 1.2e-3) ** 2 * 3e-4 : 0;
        shore[i] = max(shore[i], within) + (shore[i] > -beyond ? melts : 0);
        if (within <= -beyond) continue;
        // A cap, which goes on below the ground past its edge, so that the slope does not jump there.
        const deep = 1 - d * d, h = full * (deep > 0 ? deep * (clear ? 1 : 2 - deep) * (1 - sags) + 1.25 * sags * (cos(HANG * d) - cos(HANG)) / (1 - cos(HANG)) : 2 * deep) + (waves && deep > 0 ? 1.8e-4 * waves * deep * cos(1100 * d * radius) * exp(-140 * d * radius) : 0);
        const blend = pool && rim[i] ? max(0, 5e-4 - abs(h - height[i])) ** 2 / 2e-3 : 0;
        if (!rim[i] || h > height[i]) {
          height[i] = h;
          rim[i] = (plan.fluid.look ? .5 : clear ? .12 : .6) * full;
          sag[i] = sags;
          // A hanging drop is wider than the place it hangs from.
          const wider = sags && d < 1 && d > 1e-3 ? sags * (sin(HANG * d) / sin(HANG) / d - 1) : 0;
          if (sags) {
            const slant = min(1.45, HANG * d), side = sin(slant) / (d * radius + 1e-9);
            round.set([side * (u - t * a), side * (v - t * b), side * (w - t * c), cos(slant)], 4 * i);
          }
          bulk.set([wider * (u - t * a), wider * (v - t * b), wider * (w - t * c)], 3 * i);
          age[i] = old;
          out[i] = min(1, d);
        }
        height[i] += blend;
      }
    }
    // Surface tension leaves no crease where two pieces meet.
    even(own, height, 2, i => rim[i] > 0);
    const full = own.full ??= new Float32Array(count), hung = sag.some(x => x);
    full.set(height);
    even(own, height, clear ? 6 : plan.fluid.look ? 1 : 4, i => rim[i] > 0);
    // It evens out along the way, and so does the way it dries.
    even(own, age, 8, i => rim[i] > 0);
    even(own, rim, 8, i => rim[i] > 0);
    // A hanging drop keeps its round belly.
    if (hung) for (let i = 0; i < count; i++) height[i] += sag[i] * (full[i] - height[i]);
    even(own, shore, 3, () => true);
    if (hung) {
      even(own, sag, 24, () => true);
      even(own, bulk, 8, i => rim[i] > 0, 3);
    }
    uphill(own, shore, own.geometry.attributes.inward.array);
  }
  // Which way a value grows along the surface at each corner, from the slopes in its triangles.
  function uphill({ base, index }, list, to) {
    to.fill(0);
    for (let f = 0; f < index.length; f += 3) {
      const a = index[f], b = index[f + 1], c = index[f + 2], p = list[b] - list[a], q = list[c] - list[a];
      if (!p && !q) continue;
      const u = [0, 1, 2].map(k => base[3 * b + k] - base[3 * a + k]), v = [0, 1, 2].map(k => base[3 * c + k] - base[3 * a + k]), uu = u[0] ** 2 + u[1] ** 2 + u[2] ** 2, vv = v[0] ** 2 + v[1] ** 2 + v[2] ** 2, uv = u[0] * v[0] + u[1] * v[1] + u[2] * v[2], whole = uu * vv - uv * uv;
      if (whole < 1e-24) continue;
      const s = (p * vv - q * uv) / whole, t = (q * uu - p * uv) / whole;
      for (let k = 0; k < 3; k++) {
        const way = (s * u[k] + t * v[k]) / 6;
        to[3 * a + k] += way;
        to[3 * b + k] += way;
        to[3 * c + k] += way;
      }
    }
  }

  // Draw values of the corners that `take` part towards those of their neighbours.
  function even(own, list, passes, take, n = 1) {
    const { index, height: { length: count } } = own, sum = own.sum ??= new Float32Array(3 * count), near = own.near ??= new Uint16Array(count);
    for (let pass = 0; pass < passes; pass++) {
      sum.fill(0);
      near.fill(0);
      for (let f = 0; f < index.length; f += 3) {
        const a = index[f], b = index[f + 1], c = index[f + 2];
        if (!take(a) || !take(b) || !take(c)) continue;
        near[a] += 2;
        near[b] += 2;
        near[c] += 2;
        for (let k = 0; k < n; k++) {
          const x = list[n * a + k], y = list[n * b + k], z = list[n * c + k];
          sum[n * a + k] += y + z;
          sum[n * b + k] += x + z;
          sum[n * c + k] += x + y;
        }
      }
      for (let i = 0; i < count; i++) if (near[i]) for (let k = 0; k < n; k++) list[n * i + k] = .4 * list[n * i + k] + .6 * sum[n * i + k] / near[i];
    }
  }

  function draw(own, now) {
    const { base, normal, height, age, out, rim, left, since, sag, faces, weights, index, ties, geometry, surface } = own, { position, normal: normals, color, rough, shore: line, stain, inward, deep: depth } = geometry.attributes, count = height.length;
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
      for (let k = 0; k < 3; k++) position.array[3 * i + k] = ground[3 * i + k] + h * (up[3 * i + k] + SLUNG * sag[i] * plan.down[k]) + relief * own.bulk[3 * i + k];
      if (left[i] || stain.array[4 * i + 3]) {
        const { rgb, cover } = look(left[i], since[i]);
        stain.array.set(rgb, 4 * i);
        stain.array[4 * i + 3] = left[i] ? cover : 0;
      }
      const tone = max(height[i], rim[i]);
      if (!tone) {
        color.array[4 * i + 3] = 0;
        continue;
      }
      const { rgb, cover, roughness, dry = 0 } = look(tone, age[i]);
      // What dries leaves most at its edge, is uneven in between and cracks (Deegan et al. 1997, Nature 389:827).
      const x = 1000 * (base[3 * i] + .7 * base[3 * i + 2]), y = 1000 * (base[3 * i + 1] + .6 * base[3 * i + 2]), worn = dry * (.08 * smooth(-.6, .8, noise(x / .8, y / 1.3, 21) + .5 * noise(x / .4, y / .4, 23)) * (1 - out[i] * out[i])), clots = dry * smooth(-.3, .7, noise(x / 1.7, y / 1.7, 65) + noise((x - 1400 * base[3 * i + 2]) / 1.7, (y - 1200 * base[3 * i + 2]) / 1.7, 66) + .5 * noise(x / .7, y / .7, 67)), crack = dry * (height[i] > 6e-5 ? 1 : .4) * smooth(.12, .02, abs(noise(x / .8, y / .9, 41)));
      for (let k = 0; k < 3; k++) color.array[4 * i + k] = rgb[k] * (1 - worn) * (1 - .09 * crack) * (1 - .34 * clots);
      // Where the skin has moved under it for hours, it flakes off.
      const flaked = dry * smooth(7e3, 6e4, age[i]) * smooth(.35, 1, noise(x / 1.5, y / 1.5, 61) + noise((x - 1400 * base[3 * i + 2]) / 1.5, (y - 1200 * base[3 * i + 2]) / 1.5, 62) + .5 * noise(x / .7, y / .7, 63));
      color.array[4 * i + 3] = min(1, cover * (1 + max(0, worn))) * (1 - .4 * flaked);
      rough.array[i] = roughness;
    }
    // The slope of the film on top of the round skin, without the facets of its triangles.
    const flat = own.flat && !now ? own.flat : slopes(ground, index, new Float32Array(3 * count));
    if (!now) own.flat = flat;
    straighten(position);
    slopes(position.array, index, normals.array);
    const lean = own.lean ??= new Float32Array(3 * count);
    for (let k = 0; k < 3 * count; k++) lean[k] = normals.array[k] - flat[k];
    even(own, lean, clear ? 8 : 5, i => rim[i] > 0, 3);
    for (let i = 0; i < count; i++) {
      const a = 3 * i, n = [0, 1, 2].map(k => up[a + k] + (clear ? 2.4 : 1) * lean[a + k]), long = hypot(...n) || 1;
      for (let k = 0; k < 3; k++) normals.array[a + k] = n[k] / long;
      // The mesh is too coarse for the small round belly of a hanging drop.
      if (sag[i] > .02 && own.round) {
        const share = smooth(.1, .5, sag[i]) * smooth(1, .8, out[i]), low = [0, 1, 2].map(k => up[a + k] + SLUNG * plan.down[k]), size = hypot(...low), m = [0, 1, 2].map(k => (1 - share) * normals.array[a + k] + share * (own.round[4 * i + k] + own.round[4 * i + 3] * low[k] / size)), whole = hypot(...m) || 1;
        for (let k = 0; k < 3; k++) normals.array[a + k] = m[k] / whole;
      }
      // A clear drop is a lens: it gathers the light from above at its lower edge and leaves the upper one dark.
      if (!clear || !rim[i]) continue;
      const lens = [.35, .9, .25].reduce((sum, x, k) => sum + x * (up[a + k] - normals.array[a + k]), 0), steep = 1 - [0, 1, 2].reduce((sum, k) => sum + up[a + k] * normals.array[a + k], 0);
      // Where hardly any is left the skin is only damp: a little darker, with a soft sheen.
      const deep = smooth(2.5e-5, 1.6e-4, height[i]), bright = smooth(.02, .3, lens) * deep, dark = smooth(.05, .4, -lens) * deep, gain = 1 + .4 * bright - (.22 - .1 * sag[i]) * dark - .1 * exp(-age[i] / 20);
      // Pores and fine hairs ruffle it, so that it glints.
      for (let k = 0; k < 3; k++) normals.array[a + k] += (k === 1 ? .8 : .36) * deep * (1 - sag[i]) * noise(1000 * (base[a] + base[a + 2]) / 2.4 + 5 * k, 1000 * base[a + 1] / 5.5, 53 + k);
      for (let k = 0; k < 3; k++) color.array[a + k + i] = gain;
      color.array[4 * i + 3] = 1 - exp(-1000 * plan.fluid.cloud * height[i]);
      depth.array[i] = max(0, height[i]) * (1 + 3 * sag[i]);
      rough.array[i] += .16 * (1 - deep);
    }
    // The stream runs into the drop without a crease.
    if (!clear && sag.some(x => x)) {
      even(own, normals.array, 4, i => sag[i] > .004, 3);
      for (let i = 0; i < count; i++) if (sag[i] > .004) {
        const n = [0, 1, 2].map(k => normals.array[3 * i + k]), long = hypot(...n) || 1;
        for (let k = 0; k < 3; k++) normals.array[3 * i + k] = n[k] / long;
      }
    }
    // Nothing is drawn below the ground.
    for (let i = 0; i < count; i++) if (rim[i]) {
      const lift = 2e-5 + max(0, -relief * height[i]);
      for (let k = 0; k < 3; k++) position.array[3 * i + k] += lift * up[3 * i + k];
    }
    for (const attribute of [position, normals, color, rough, depth, line, stain, inward]) {
      straighten(attribute);
      attribute.needsUpdate = true;
    }
    own.mesh.visible = height.some(h => h > 0);
  }

  // Threads and drops ---------------------------------------------------------
  const SIDES = 14, FINE = 13, nodes = plan.parcels.some(p => p.jet) ? min(2400, 2 * plan.parcels.filter(p => p.jet).length) * FINE : 0;
  let tube = null, balls = null;
  const { rgb, cover } = look(8e-4, 0), milk = 1 - exp(-.12 * plan.fluid.cloud), paint = (geometry, count, alpha) => {
    geometry.setAttribute('color', new BufferAttribute(Float32Array.from({ length: 4 * count }, (_, i) => i % 4 === 3 ? alpha : rgb[i % 4]), 4));
    geometry.setAttribute('rough', new BufferAttribute(new Float32Array(count).fill(.05), 1));
  };
  if (nodes) {
    const geometry = new BufferGeometry(), count = nodes * SIDES;
    for (const name of ['position', 'normal']) geometry.setAttribute(name, new BufferAttribute(new Float32Array(3 * count), 3).setUsage(DynamicDrawUsage));
    paint(geometry, count, clear ? milk : max(cover, .1));
    geometry.setAttribute('deep', new BufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage));
    geometry.setIndex(new BufferAttribute(new Uint32Array(6 * count), 1).setUsage(DynamicDrawUsage));
    tube = add(new Mesh(geometry, material(false, clear, false, !!plan.fluid.look)), 'Fluid_threads');
  }
  if (plan.parcels.length) {
    const geometry = new IcosahedronGeometry(.5, 3), count = plan.parcels.length * (nodes ? 2 : 1);
    paint(geometry, geometry.attributes.position.count, plan.mist ? .035 * plan.mist : clear ? milk : max(cover, .1));
    geometry.setAttribute('deep', new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage));
    geometry.setAttribute('faint', new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage));
    balls = add(new InstancedMesh(geometry, material(false, clear, plan.mist > 0, !!plan.fluid.look), count), plan.mist ? 'Fluid_mist' : 'Fluid_drops');
  }
  const cubic = (a, b, c, d, t) => .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - 3 * c + d - a) * t * t * t);
  function threads(list) {
    const { position, normal, deep } = tube.geometry.attributes, order = tube.geometry.index.array;
    let v = 0, e = 0;
    for (const thread of list) {
      const from = v, get = i => thread[max(0, min(thread.length - 1, i))], x = new Vector3(), y = new Vector3(), way = new Vector3();
      let last = null;
      for (let i = 0; i < thread.length; i++) for (let s = 0; s < (i === thread.length - 1 ? 1 : FINE); s++) {
        if (v >= nodes) break;
        const [a, b, c, d] = [-1, 0, 1, 2].map(k => get(i + k));
        // Beads on a thin thread are round, and the thread between them is even.
        const far = max(1e-7, hypot(...[0, 1, 2].map(k => c.point[k] - b.point[k]))), neck = min(b.neck ?? b.radius, c.neck ?? c.radius), beady = smooth(2, 4, max(b.radius, c.radius) / neck), fit = min(1, far / (b.radius + c.radius)), one = b.radius * fit, two = c.radius * fit;
        const t = s / FINE + beady * ([0, .3 * one, .55 * one, .75 * one, .9 * one, 1.05 * one, min(.5 * far, 1.6 * one), max(.5 * far, far - 1.6 * two), far - 1.05 * two, far - .9 * two, far - .75 * two, far - .55 * two, far - .3 * two][s] / far - s / FINE), x1 = t * far, x2 = far - x1, r1 = sqrt(max(0, b.radius ** 2 - x1 * x1)), r2 = sqrt(max(0, c.radius ** 2 - x2 * x2)), tilt = beady * (max(r1, r2) <= neck ? 0 : r1 > r2 ? x1 / b.radius : -x2 / c.radius), tip = b.age < .004 ? 1 : min(i ? 1 : t, i === thread.length - 1 ? 0 : i === thread.length - 2 && c.age > .004 ? 1 - t : 1), p = [0, 1, 2].map(k => cubic(a.point[k], b.point[k], c.point[k], d.point[k], t)), r = max(8e-6, (1 - beady) * (b.radius + (c.radius - b.radius) * smooth(0, 1, t)) + beady * max(r1, r2, neck + .9 * b.radius * exp(-.9 * x1 / b.radius) * (1 - t) + .9 * c.radius * exp(-.9 * x2 / c.radius) * t)) * max(.04, sqrt(1 - (1 - tip) ** 2));
        way.set(...[0, 1, 2].map(k => c.point[k] - a.point[k])).normalize();
        if (!last) x.set(way.z, 0, -way.x).lengthSq() < 1e-6 && x.set(1, 0, 0);
        x.addScaledVector(way, -x.dot(way)).normalize();
        y.crossVectors(way, x);
        last = p;
        for (let k = 0; k < SIDES; k++) {
          const u = cos(2 * PI * k / SIDES), w = sin(2 * PI * k / SIDES), o = 3 * (v * SIDES + k), n = [x.x * u + y.x * w, x.y * u + y.y * w, x.z * u + y.z * w], out = sqrt(1 - tilt * tilt), along = [way.x, way.y, way.z];
          deep.array[v * SIDES + k] = max(.0075, 8 * r);
          for (let m = 0; m < 3; m++) {
            normal.array[o + m] = out * n[m] + tilt * along[m];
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
    for (const [attribute, used] of [[position, 3 * v * SIDES], [normal, 3 * v * SIDES], [deep, v * SIDES], [tube.geometry.index, e]]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, used);
      attribute.needsUpdate = used > 0;
    }
  }
  const matrix = new Matrix4(), turn = new Quaternion(), place = new Vector3(), size = new Vector3(), ahead = new Vector3(), forward = new Vector3(0, 0, 1);
  function drops(list) {
    const { faint, deep } = balls.geometry.attributes;
    if (plan.mist && list.length) balls.material.userData.drift.value.copy(list.reduce((sum, { point }) => sum.add(place.set(...point)), new Vector3()).multiplyScalar(.7 / list.length).addScalar(plan.mist < .5 ? .36 : 0));
    list.forEach(({ point, velocity, diameter: real, ring, age, way }, i) => {
      if (plan.mist) {
        // A puff of haze widens with its way and thins out.
        const wide = .012 + .2 * way;
        faint.array[i] = 1 - min(1, (.05 / wide) ** 1.2) * exp(-age / .8) * (.4 + .6 * smooth(.02, .2, way));
        balls.setMatrixAt(i, matrix.compose(place.set(...point), turn.identity(), size.setScalar(wide)));
        return;
      }
      // What is finer than the picture can show is drawn wider and fainter.
      faint.array[i] = 1 - max(.35, min(1, real / max(real, least)));
      deep.array[i] = 5 * real;
      const diameter = max(real, least * (.65 + .35 * min(1, real / max(least, 1e-9))));
      ahead.set(...velocity);
      const speed = ahead.length(), streak = max(diameter * (1 + ring), diameter + speed * shutter);
      turn.setFromUnitVectors(forward, speed > 1e-4 ? ahead.divideScalar(speed) : forward);
      const across = shutter ? diameter : diameter / sqrt(1 + ring);
      balls.setMatrixAt(i, matrix.compose(place.set(...point), turn, size.set(across, across, streak)));
    });
    balls.count = list.length;
    balls.visible = list.length > 0;
    balls.instanceMatrix.needsUpdate = faint.needsUpdate = deep.needsUpdate = true;
  }

  return {
    object, plan,
    /** Show the plan at a second. `positions` of a surface after a later pose, by the name of that surface, carry its film along. */
    update(t, positions = {}) {
      adultParents(object, WHAT);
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
