import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, BufferGeometry, Float32BufferAttribute, ShaderLib, Uint16BufferAttribute, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { garmentGrain } from '../src/wardrobe/grain.mjs';
import { grain } from '../src/wardrobe/materials-grain.mjs';
import { fabrics } from '../src/wardrobe/materials.mjs';
import { panelGrain, textile, withHardware } from '../src/wardrobe/textiles.mjs';
import { addTextileMaps } from '../scripts/studio/wardrobe-pbr.mjs';
import { release } from './support/release.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

function tube(point) {
  const positions = [], faces = [], n = 32;
  for (let j = 0; j < 7; j++) for (let i = 0; i < n; i++) {
    // The fold cuts through faces halfway between two columns.
    positions.push(...point(2 * Math.PI * (i + .5) / n, j * .032));
    const a = n * j + i, b = n * j + (i + 1) % n;
    if (j) faces.push(a - n, b - n, a, a, b - n, b);
  }
  const geometry = new BufferGeometry().setIndex(faces);
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(new Float32Array(2 * positions.length / 3), 2));
  return geometry;
}

// A planar projection collapses into streaks on the sides. A longitude
// discontinuity instead winds a whole repeat around one strip of faces.
function checkPitch(geometry) {
  const { position, uv } = geometry.attributes, ids = geometry.index.array;
  const p = i => new Vector3().fromBufferAttribute(position, i);
  for (let i = 0; i < ids.length; i++) {
    const a = ids[i], b = ids[i % 3 === 2 ? i - 2 : i + 1];
    const distance = Math.hypot(uv.getX(a) - uv.getX(b), uv.getY(a) - uv.getY(b)) * .064;
    const ratio = distance / p(a).distanceTo(p(b));
    assert.ok(ratio > .58 && ratio < 1.5, 'grain scale at ' + a + '–' + b + ': ' + ratio);
  }
}

test('the cloth keeps its pitch across both side seams without splitting the panel', () => {
  const g = tube((a, y) => [.186 * Math.sin(a), y, .035 + .126 * Math.cos(a)]);
  const positions = g.attributes.position.array.slice(), indices = g.index.array.slice();
  const print = g.attributes.uv.clone(), hardware = g.attributes.uv.clone();
  print.array.fill(.125);
  hardware.array.fill(.75);
  g.setAttribute('uv1', print).setAttribute('uv2', hardware);
  garmentGrain({}, { geometry: g }, 'skirt');
  checkPitch(g);
  assert.deepEqual(g.index.array, indices);
  assert.deepEqual(g.attributes.position.array, positions);
  assert(g.attributes.uv1.array.every(n => n === .125));
  assert(g.attributes.uv2.array.every(n => n === .75));
  g.dispose();
});

test('mirrored rolls keep the physical thread pitch through the turn of the cloth', () => {
  for (const sign of [-1, 1]) for (const horizontal of [false, true]) {
    const positions = [0, 0, 0], uv = [.1, -.1], cols = horizontal ? 32 : 12, rows = horizontal ? 12 : 32;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const t = (horizontal ? j : i) / 12, along = (horizontal ? i : j) / 32;
      const angle = 2.4 * t - .8;
      const x = .04 * sign * Math.sin(angle), y = .28 * along + .019 * t, z = .04 * Math.cos(angle);
      positions.push(x, y, z);
      uv.push((x + .68 * z) / .064, (y - .37 * z) / .064);
    }
    panelGrain(positions, uv, 1, cols, rows);
    assert.deepEqual(uv.slice(0, 2), [.1, -.1]);
    const point = i => new Vector3().fromArray(positions, 3 * i);
    for (let j = 1; j <= rows; j++) for (let i = 1; i <= cols; i++) {
      const k = 1 + j * (cols + 1) + i;
      for (const l of [k - 1, k - cols - 1, k - cols - 2]) {
        const d = .064 * Math.hypot(uv[2 * k] - uv[2 * l], uv[2 * k + 1] - uv[2 * l + 1]);
        assert(Math.abs(d / point(k).distanceTo(point(l)) - 1) < .01);
      }
    }
  }
});

test('a pinched sash loop opens at the join and keeps its grain facing out', () => {
  const positions = [], cols = 28, rows = 18;
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const bend = Math.sin(Math.PI * j / rows), angle = 2 * Math.PI * i / cols;
    positions.push((.029 - .008 * bend) * Math.sin(angle) - .018 * j / rows,
      .058 * j / rows, (.002 + .019 * bend) * Math.cos(angle) + .022 * bend);
  }
  const uv = new Float32Array(2 * positions.length / 3);
  panelGrain(positions, uv, 0, cols, rows);
  const point = i => new Vector3().fromArray(positions, 3 * i);
  let actual = 0, flattened = 0;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const a = j * (cols + 1) + i, d = a + cols + 2;
    for (const [b, c] of [[a + 1, d], [d, d - 1]]) {
      const du = k => uv[2 * k] - uv[2 * a], dv = k => uv[2 * k + 1] - uv[2 * a + 1];
      const area = (du(b) * dv(c) - dv(b) * du(c)) * .064 ** 2;
      assert(area > 0, 'folded or collapsed UV triangle');
      flattened += area;
      actual += point(b).sub(point(a)).cross(point(c).sub(point(a))).length();
    }
  }
  assert(Math.abs(flattened / actual - 1) < .15);
});

test('sleeve grain follows the forearm after the elbow changes direction', () => {
  const bones = {};
  for (const sign of [-1, 1]) {
    const side = sign > 0 ? 'l' : 'r';
    for (const [key, x, y, z] of [['upperarm', .17, .4, 0], ['lowerarm', .35, .2, 0], ['hand', .35, .2, .28]]) {
      const bone = new Bone();
      bone.position.set(x * sign, y, z);
      bone.name = key + '_' + side;
      bones[bone.name] = bone;
    }
  }
  const figure = { bones, skeleton: { bones: [bones.lowerarm_l] } };
  const g = tube((a, d) => [.35 + .045 * Math.cos(a), .2 + .045 * Math.sin(a), .09 + d]);
  const weights = new Float32Array(4 * g.attributes.position.count);
  g.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(weights.length), 4));
  for (let i = 0; i < weights.length; i += 4) weights[i] = 1;
  g.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  garmentGrain(figure, { geometry: g }, 'bodice');
  checkPitch(g);
  g.dispose();
});

// Projected along one line, the weave ran out into rings like those of wood
// where a pocket curves round the chest.
test('pockets and plackets carry the weave round the chest without stretching it', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['field_jacket'], level: 'live' });
  release(figure);
  const { attributes: { position, uv, metalness }, index } = figure.lod[0].find(m => m.userData.coatInsert).geometry, ids = index.array;
  const at = i => new Vector3().fromBufferAttribute(position, i);
  let cloth = 0, thin = 0;
  for (let t = 0; t < ids.length; t += 3) {
    const [a, b, c] = ids.slice(t, t + 3);
    if (metalness?.getX(a)) continue;
    const x = at(b).sub(at(a)), y = at(c).sub(at(a)), area = x.clone().cross(y).length();
    const weave = .064 ** 2 * Math.abs((uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a)) - (uv.getX(c) - uv.getX(a)) * (uv.getY(b) - uv.getY(a)));
    cloth += area;
    if (weave < .5 * area) thin += area;
  }
  assert.ok(thin < .05 * cloth, 'the weave is pulled to more than twice its size on ' + thin / cloth + ' of the sewn cloth');
});

test('the tangent normal follows the tiled height field across the image edges', () => {
  const owned = [], make = () => textile('bottom', r => (owned.push(r), r), false, 'denim');
  const m = make(), other = make();
  const { data: height, width: n } = m.bumpMap.image;
  const normal = m.normalMap.image.data;
  const h = (x, y) => height[4 * ((y + n) % n * n + (x + n) % n)] / 255 * m.bumpScale;
  // Compare the physical slope per millimetre in both UV directions,
  // including samples that require neighbours across the repeat.
  const distance = 2 * .064 / n;
  let peak = 0;
  for (let x = 0; x < n; x += 7) for (const y of [0, n / 2, n - 1]) {
    const k = 4 * (y * n + x), nz = normal[k + 2] - 127.5;
    const dx = (h(x - 1, y) - h(x + 1, y)) / distance;
    const dy = (h(x, y - 1) - h(x, y + 1)) / distance;
    assert(Math.abs(dx - (normal[k] - 127.5) * m.normalScale.x / nz) < .012);
    assert(Math.abs(dy - (normal[k + 1] - 127.5) * m.normalScale.y / nz) < .012);
    peak = Math.max(peak, Math.hypot(dx, dy));
  }
  assert(peak > .1, 'flat relief');
  const first = height[0];
  height[0] ^= 255;
  assert.equal(other.bumpMap.image.data[0], first);
  assert.equal(make().bumpMap.image.data[0], first);
  for (const resource of owned) resource.dispose();
});

test('material ownership and compact studio attributes survive a hardware variant', () => {
  const resources = new Set();
  const own = resource => {
    assert(!resources.has(resource));
    resources.add(resource);
    return resource;
  };
  const simple = textile('top', own, true, 'tweed');
  assert(!simple.map && !simple.normalMap && !simple.roughnessMap && !simple.bumpMap);
  const base = textile('top', own, false, 'tweed');
  const g = own(new BufferGeometry());
  g.setAttribute('uv', new Float32BufferAttribute([1, 2, 3, 4, 5, 6, 7, 8], 2));
  g.setAttribute('metalness', new Float32BufferAttribute([0, .5, .25, 1], 1));
  const m = withHardware(g, base);
  assert.equal(withHardware(g, base), m);
  assert.equal(base.metalnessMap, null);
  assert.equal(m.metalnessMap.channel, 2);
  assert.equal(m.bumpMap, m.roughnessMap);
  for (const r of [m, m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) assert(resources.has(r));
  const strip = g.attributes.uv2;
  for (let i = 0; i < strip.count; i++) {
    // Linear interpolation between the two texel centres.
    const t = strip.getX(i) * 2 - .5, data = m.metalnessMap.image.data;
    assert.equal(((1 - t) * data[2] + t * data[6]) / 255, g.attributes.metalness.getX(i));
  }
  // The Breton print travels on uv1. Its grain and hardware still need
  // the source vertex order translated to the compact frame.
  m.map.channel = 1;
  const part = { maps: { color: 'print.png', uv: [0, 0, 1, 0, 1, 1] }, metal: m.metalness };
  addTextileMaps(part, { geometry: g, material: m }, map => map.name, [1, -1, 2, 0]);
  assert.equal(part.maps.normal, m.normalMap.name);
  assert.equal(part.maps.rough, m.roughnessMap.name);
  assert.deepEqual(part.maps.textile.uv, [7, 8, 1, 2, 5, 6]);
  assert.deepEqual(part.maps.textile.metalness, [1, 0, .25]);
  assert.equal(part.metal, 0);
  for (const resource of resources) resource.dispose();
  // A retained material must not return a disposed variant or keep the
  // former owner available for allocating more maps.
  assert.equal(withHardware(g, base), base);
});

test('paired ends have separate crowns and follow the same over-under path', () => {
  // Straighten the yarns to inspect the weave independently of dye and tension.
  function sample(name) {
    const spec = fabrics[name], read = grain(name, spec, () => .5);
    return (x, y) => {
      const thread = {};
      read((x + 7.5) / spec.ends, (y + 7.5) / spec.picks, thread);
      return thread;
    };
  }
  const vertical = p => Math.abs(p.angle - .5) < .25;
  for (const name of ['hopsack', 'oxford']) {
    const at = sample(name), group = name === 'oxford' ? 1 : 2;
    for (const x of [.25 * group, .75 * group]) {
      for (let y = .5; y < group; y++) {
        assert(vertical(at(x, y)));
        assert(!vertical(at(x, y + group)));
        assert(!vertical(at(x + group, y)));
        assert(at(x, y).height > at(.5 * group, y).height);
      }
    }
  }
  const crepe = sample('crepe');
  assert(oppositeTwist(crepe(.5, .5), crepe(2.5, .5)));
  const loop = sample('cashmere');
  assert(oppositeTwist(loop(.75, 1), loop(1.25, 1)));

  function oppositeTwist(a, b) {
    return vertical(a) && vertical(b) && (a.angle - .5) * (b.angle - .5) < 0;
  }
});

test('still captures register the fibre direction with the dyed yarn and keep motion maps compact', () => {
  const owned = [], material = textile('outerwear', r => (owned.push(r), r), false, 'hopsack');
  const geometry = new BufferGeometry();
  const capture = part => addTextileMaps({ ...part, maps: { color: material.map.image } },
    { geometry, material }, map => map.image).maps;
  const motion = capture({ count: 3 }), still = capture({ positions: Array(9).fill(0) });
  assert.equal(motion.rough, material.roughnessMap.image);
  assert.equal(motion.color, material.map.image);
  assert(!motion.textile.yarnAngle);
  assert(still.textile.yarnAngle);
  assert(still.color.width > motion.color.width);
  assert.equal(still.normal.width, still.color.width);
  assert.equal(still.rough.width, still.color.width);
  // Losing the blue channel or flipping one map makes the warp and weft
  // average out to the same tint.
  const count = [0, 0], tint = [0, 0];
  for (let k = 0; k < still.rough.data.length; k += 4 * 13) {
    const warp = Number(still.rough.data[k + 2] > 127);
    count[warp]++;
    tint[warp] += still.color.data[k + 2] - still.color.data[k];
  }
  assert(tint[0] / count[0] < -5 && tint[1] / count[1] > 5);
  geometry.dispose();
  for (const resource of owned) resource.dispose();
});

// Collars, plackets and pockets are sewn with either side up. Offset the wrong
// way, half of them lie in their own shadow.
test('Every side of the cloth starts its shadow test off the side that is seen', () => {
  for (const simple of [false, true]) {
    const owned = [], material = textile('top', r => (owned.push(r), r), simple, 'oxford');
    const geometry = new BufferGeometry();
    geometry.setAttribute('metalness', new Float32BufferAttribute([1], 1));
    for (const seen of [material, withHardware(geometry, material)]) {
      const shader = { vertexShader: ShaderLib[seen.isMeshPhysicalMaterial ? 'physical' : 'standard'].vertexShader };
      seen.onBeforeCompile(shader);
      const [before, after] = shader.vertexShader.split('#include <shadowmap_vertex>');
      assert.ok(before.indexOf('faceforward(transformedNormal') > before.indexOf('#include <project_vertex>'), seen.name);
      assert.ok(after);
    }
    for (const resource of owned) resource.dispose();
  }
});

test('every cloth has a colour, a relief and a sheen of its own', () => {
  for (const name of Object.keys(fabrics)) {
    const cloth = textile('body', resource => resource, false, name);
    for (const kind of ['map', 'normalMap', 'roughnessMap', 'bumpMap']) {
      const { data } = cloth[kind]?.image ?? {};
      assert.ok(data?.some(value => value !== data[0]), name + ' has an empty ' + kind);
    }
    cloth.dispose();
  }
});
