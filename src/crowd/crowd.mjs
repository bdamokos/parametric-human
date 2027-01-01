// Draws hundreds of baked people. Each level is one batch with one material:
// a texture layer and a vertex range per person, and one shared texture with
// everybody's joint matrices. Which level a person shows follows only from
// where they are and how large they look, so any moment can be drawn alone.
import {
  BatchedMesh, BufferAttribute, BufferGeometry, CompressedArrayTexture, DataArrayTexture, DataTexture, FloatType, Frustum, Group, LinearFilter, LinearMipmapLinearFilter,
  Matrix4, MeshBasicMaterial, MeshDepthMaterial, MeshStandardMaterial, RED_GREEN_RGTC2_Format, OrthographicCamera, RGBADepthPacking, RGBAFormat, RGB_S3TC_DXT1_Format, Sphere, SRGBColorSpace, UnsignedByteType, Vector3,
} from 'three';
import { decodeBlocks } from './atlas.mjs';
import { bakedClips, hairStyle } from './keys.mjs';
import { turnDouble } from './look.mjs';
import { slopeHead, slopeNormal, slopes } from './slope.mjs';
import { partly, partOfPixel, samplesOf } from './veil.mjs';
import { drawsFigures, edit, plainFill } from '../shared/shader-edit.mjs';

// A row of the joint texture holds 341 matrices of three texels.
const jointTexels = 1023;

// `crowdMember`: start of the joints, texture layer, share of pixels (above 0 when nearer).
const head = /* glsl */`
uniform highp sampler2D crowdJoints, crowdMembers;
varying vec2 vCrowd;
vec4 crowdMember;
mat4 crowdJoint(float j) {
  int at = int(crowdMember.x) + 3 * int(j);
  ivec2 p = ivec2(at % ${jointTexels}, at / ${jointTexels});
  return transpose(mat4(texelFetch(crowdJoints, p, 0), texelFetch(crowdJoints, p + ivec2(1, 0), 0), texelFetch(crowdJoints, p + ivec2(2, 0), 0), vec4(0, 0, 0, 1)));
}
mat4 crowdSkin;
`;
const skin = leaning => /* glsl */`
crowdMember = texelFetch(crowdMembers, ivec2(int(getIndirectIndex(gl_DrawID)), 0), 0);
crowdSkin = mat4(0.);
${leaning ? 'crowdLeanX = crowdLeanY = vec3(0.);' : ''}
for (int k = 0; k < 4; k++) if (crowdWeight[k] > 0.) {
  mat4 joint = crowdJoint(crowdIndex[k]);
  crowdSkin += crowdWeight[k] * joint;
  ${leaning ? `vec3 there = (joint * vec4(position, 1.)).xyz;
  crowdLeanX += crowdSlopeX[k] * there;
  crowdLeanY += crowdSlopeY[k] * there;` : ''}
}
`;
// Of two levels that overlap, the finer one is drawn a little nearer, so the
// other never shows through it. What lies inside a hem is drawn farther, so a
// leg on its way forward never shows through the cloth.
const pull = /* glsl */`
float crowdPull = max(0., sign(crowdMember.z)) * NEARER - .06 * crowdSurface.w;
if (crowdPull != 0.) {
  vec4 crowdNear = projectionMatrix * vec4(mvPosition.xy, mvPosition.z + crowdPull, 1.);
  gl_Position.z = crowdNear.z / crowdNear.w * gl_Position.w;
}
`;
const fade = /* glsl */`
float crowdPart = vCrowd.y < 1. ? partOfPixel(vCrowd.y) : 1.;
if (crowdPart <= 0.) discard;
`;

function patch(material, uniforms, { shadow, fades } = {}) {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    const swap = (stage, chunk, text) => { shader[stage] = '' + edit('the crowd', shader[stage]).replace(`#include <${chunk}>`, text); };
    swap('vertexShader', 'batching_pars_vertex', `#include <batching_pars_vertex>\nattribute vec4 crowdIndex;\nattribute vec4 crowdWeight;\nattribute vec4 crowdSurface;\nattribute vec2 crowdUv;\nvarying vec2 vCrowdUv;\nvarying vec3 vCrowdSurface;\n${head}${shadow ? '' : slopeHead}`);
    swap('vertexShader', 'batching_vertex', `#include <batching_vertex>\n${skin(!shadow)}`);
    swap('vertexShader', 'skinnormal_vertex', shadow ? '' : slopeNormal);
    swap('vertexShader', 'skinning_vertex', 'transformed = (crowdSkin * vec4(transformed, 1.)).xyz;');
    swap('vertexShader', 'project_vertex', `#include <project_vertex>\n${pull.replace('NEARER', shadow ? '0.' : '.03')}\nvCrowdUv = crowdUv;\nvCrowd = vec2(crowdMember.y, abs(crowdMember.z));\nvCrowdSurface = crowdSurface.xyz;`);
    if (shadow) return;
    if (fades) {
      swap('fragmentShader', 'clipping_planes_pars_fragment', `#include <clipping_planes_pars_fragment>\n${partOfPixel}`);
      swap('fragmentShader', 'clipping_planes_fragment', `#include <clipping_planes_fragment>\n${fade}`);
      swap('fragmentShader', 'opaque_fragment', '#include <opaque_fragment>\ngl_FragColor.a = crowdPart;');
    }
    shader.fragmentShader = plainFill(shader.fragmentShader);
    swap('fragmentShader', 'map_pars_fragment', 'uniform mediump sampler2DArray crowdColor;\nuniform mediump sampler2DArray crowdBump;\nvarying vec2 vCrowd;\nvarying vec2 vCrowdUv;\nvarying vec3 vCrowdSurface;');
    swap('fragmentShader', 'map_fragment', 'diffuseColor.rgb *= texture(crowdColor, vec3(vCrowdUv, vCrowd.x)).rgb;');
    swap('fragmentShader', 'roughnessmap_fragment', 'float roughnessFactor = vCrowdSurface.x;');
    swap('fragmentShader', 'metalnessmap_fragment', 'float metalnessFactor = vCrowdSurface.y;');
    swap('fragmentShader', 'lights_physical_fragment', '#include <lights_physical_fragment>\nmaterial.specularColorBlended *= mix(vCrowdSurface.z, 1., metalnessFactor);\nmaterial.specularF90 *= mix(vCrowdSurface.z, 1., metalnessFactor);');
    // A stride pulls loose cloth round further than its joints turn. No
    // normal leans more than 45 degrees from the face that is drawn.
    swap('fragmentShader', 'normal_fragment_maps', /* glsl */`
      vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
      vec3 face = normalize(cross(dx, dy));
      float upright = dot(normal, face);
      if (upright < .7) normal = normalize(normalize(normal - upright * face) + face);
      vec2 du = dFdx(vCrowdUv), dv = dFdy(vCrowdUv);
      vec3 across = cross(dy, normal), along = cross(normal, dx), T = across * du.x + along * dv.x, B = across * du.y + along * dv.y;
      vec2 lean = texture(crowdBump, vec3(vCrowdUv, vCrowd.x)).xy * 2. - 1.;
      float square = max(dot(T, T), dot(B, B));
      if (square > 0.) normal = normalize((T * lean.x + B * lean.y) * inversesqrt(square) + normal * sqrt(max(.04, 1. - dot(lean, lean))));
    `);
  };
  material.customProgramCacheKey = () => `crowd ${!!shadow} ${!!fades}`;
  return material;
}

// Whether this device reads both block formats. Phones mostly don't.
let readable;
function readsBlocks() {
  if (typeof document === 'undefined') return true;
  if (readable === undefined) {
    const gl = document.createElement('canvas').getContext('webgl2');
    readable = !!(gl?.getExtension('WEBGL_compressed_texture_s3tc_srgb') && gl.getExtension('EXT_texture_compression_rgtc'));
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return readable;
}

// Texture layers for `slots` people, in the block format where the device
// reads it and unpacked where it doesn't.
function layers(levels, slots, format, colorSpace, blocks) {
  const sizes = levels.map((_, i) => Math.max(4, levels[0].size >> i));
  const mips = sizes.map((size, i) => ({ width: size, height: size, data: new Uint8Array(slots * (blocks ? levels[i].bytes : 4 * size * size)) }));
  const texture = blocks ? new CompressedArrayTexture(mips, sizes[0], sizes[0], slots, format, UnsignedByteType) : new DataArrayTexture(mips[0].data, sizes[0], sizes[0], slots);
  texture.colorSpace = colorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = !blocks;
  if (blocks) texture.needsUpdate = true;
  return {
    texture, bytes: mips.reduce((sum, mip) => sum + mip.data.length, 0) * (blocks ? 1 : 4 / 3),
    write(slot, chain, channels) {
      if (blocks) chain.forEach((data, i) => mips[i].data.set(data, slot * data.length));
      else mips[0].data.set(decodeBlocks(chain[0], sizes[0], channels), slot * 4 * sizes[0] ** 2);
      texture.addLayerUpdate(slot);
      texture.needsUpdate = true;
    },
  };
}

function floats(width, height) {
  const texture = new DataTexture(new Float32Array(4 * width * height), width, height, RGBAFormat, FloatType);
  texture.needsUpdate = true;
  return texture;
}

// Who holds which of a few places. The one unused for longest makes way.
function shelf(places, fill) {
  const slotOf = new Map(), used = new Float64Array(places), owner = [];
  return {
    has: person => slotOf.has(person),
    // The place of a person, or -1 when everybody there is needed now.
    load(person, tick) {
      let slot = slotOf.get(person);
      if (slot === undefined) {
        const fresh = owner.length < places;
        slot = fresh ? owner.length : used.reduce((best, v, i) => (v < used[best] ? i : best), 0);
        if (!fresh && used[slot] >= tick) return -1;
        slotOf.delete(owner[slot]);
        fill(person, slot, fresh);
        slotOf.set(person, slot);
        owner[slot] = person;
      }
      used[slot] = tick;
      return slot;
    },
  };
}

// Kept with the level: somebody who comes back needs no second look.
const leans = new WeakMap(), leansOf = level => leans.get(level) ?? leans.set(level, slopes(level)).get(level);

const compact = (level, person, { shadow } = {}) => {
  const { position, normal, uv, joints, weights, surface, index } = level, n = position.length / 3, geometry = new BufferGeometry(), normals = new Int8Array(4 * n);
  for (let i = 0; i < n; i++) normals.set(normal.subarray(3 * i, 3 * i + 3), 4 * i);
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 4, true));
  geometry.setAttribute('crowdUv', new BufferAttribute(uv, 2, true));
  geometry.setAttribute('crowdIndex', new BufferAttribute(joints, 4));
  geometry.setAttribute('crowdWeight', new BufferAttribute(weights, 4, true));
  geometry.setAttribute('crowdSurface', new BufferAttribute(surface, 4, true));
  if (!shadow) for (const [name, lean] of Object.entries({ crowdSlopeX: leansOf(level).x, crowdSlopeY: leansOf(level).y })) geometry.setAttribute(name, new BufferAttribute(lean, 4, true));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.boundingSphere = new Sphere(new Vector3(0, person.height / 2, 0), person.height * .75);
  return geometry;
};

// `people` come from bakePerson. `switches` are the heights on screen, in
// pixels, at which a person moves to the next lighter level, and `overlap`
// the share of that height over which both are blended. The defaults suit
// crowdLevels, with or without closeLevel. All full figures together may take
// `full` milliseconds of a picture, as their levels estimate it. `hero` makes a full
// figure take over: without it there are baked people alone.
export function createCrowd(people, { members: limit = Math.max(people.length, 64), slots, switches, overlap = .16, blocks = readsBlocks(), loads = 4, full = 50, shadows = true, hero: createHero } = {}) {
  if (!people?.length) throw new TypeError('Expected at least one person from bakePerson or unpackPeople');
  if (!(full >= 0)) throw new RangeError('Expected `full` in milliseconds, or 0 for no full figures');
  const root = new Group(), depth = people[0].levels.length, odd = people.find(({ levels }) => levels.length !== depth || levels.some(({ texels }, l) => texels !== people[0].levels[l].texels));
  if (odd) throw new RangeError(`${odd.name} was baked with other levels than ${people[0].name}. Everybody in a crowd needs the same`);
  switches ??= [420, 200, 60].slice(-depth + 1 || 3);
  slots ??= [16, 64, 192].slice(-depth + 1 || 3);
  const joints = Math.max(...people.map(p => p.joints.length)), span = 3 * joints;
  root.name = 'Crowd';
  const jointMap = floats(jointTexels, Math.ceil(limit * span / jointTexels)), data = jointMap.image.data;
  const members = [], matrix = new Matrix4(), at = new Vector3(), view = new Vector3(), frustum = new Frustum(), ball = new Sphere();
  const start = i => i * span;
  let tick = 0;

  const batches = Array.from({ length: depth }, (_, l) => {
    const places = Math.min(people.length, slots[l] ?? people.length), levels = people.map(p => p.levels[l]);
    const vertices = Math.max(...levels.map(v => v.position.length / 3)), indices = Math.max(...levels.map(v => v.index.length)), { texels, color, bump } = levels[0];
    const table = floats(limit, 1), chain = (list, size) => list.map(v => ({ size, bytes: v.length }));
    const colors = layers(chain(color, texels), places, RGB_S3TC_DXT1_Format, SRGBColorSpace, blocks), relief = layers(chain(bump, texels >> 1), places, RED_GREEN_RGTC2_Format, '', blocks);
    const uniforms = { crowdJoints: { value: jointMap }, crowdMembers: { value: table }, crowdColor: { value: colors.texture }, crowdBump: { value: relief.texture } };
    // Pixels that may be left out are slow to draw, because the GPU can't
    // discard what they hide early. So only people who are between two levels
    // go through the second mesh, which shares its buffers with the first.
    const samples = { value: 1 }, [mesh, fading] = [false, true].map(fades => {
      const mesh = new BatchedMesh(limit, places * vertices, places * indices, patch(new MeshStandardMaterial({ name: 'Crowd_' + l, ...fades && partly }), { ...uniforms, samplesOfPixel: samples }, { fades }));
      mesh.name = 'Crowd_' + l + (fades ? '_fading' : '');
      mesh.frustumCulled = false;
      mesh.receiveShadow = shadows;
      root.add(mesh);
      return mesh;
    });
    const draw = fading.onBeforeRender.bind(fading);
    fading.onBeforeRender = (renderer, ...rest) => {
      samples.value = samplesOf(renderer);
      draw(renderer, ...rest);
    };
    const { load, has } = shelf(places, (person, slot, fresh) => {
      const level = person.levels[l], geometry = compact(level, person);
      for (const each of [mesh, fading]) {
        if (fresh) each.addGeometry(geometry, vertices, indices);
        else each.setGeometryAt(slot, geometry);
      }
      if (fading.geometry !== mesh.geometry) {
        fading.geometry.dispose();
        fading.geometry = mesh.geometry;
      }
      colors.write(slot, level.color, 3);
      relief.write(slot, level.bump, 2);
    });
    load(people[0], 0);
    return { mesh, fading, table, textures: [table, colors.texture, relief.texture], load, has, bytes: colors.bytes + relief.bytes + places * (vertices * 48 + indices * 4), triangles: person => person.levels[l].index.length / 3 };
  });

  // Shadows come from one batch of their own, with the mesh a level lighter
  // than the one on screen.
  const shade = shadows && caster();
  function caster() {
    const last = depth - 1, most = l => ['position', 'index'].map((key, i) => Math.max(...people.map(p => p.levels[l][key].length / (i ? 1 : 3))));
    const rooms = Array.from({ length: Math.max(0, last - 1) }, (_, l) => ({ places: Math.min(people.length, slots[l] ?? people.length), size: most(l + 1), ids: [] })), [v0, i0] = most(last);
    const sum = k => people.length * [v0, i0][k] + rooms.reduce((all, { places, size }) => all + places * size[k], 0);
    const table = floats(limit, 1), mesh = new BatchedMesh(limit, sum(0), sum(1), new MeshBasicMaterial({ name: 'Crowd_shadow' }));
    mesh.customDepthMaterial = patch(new MeshDepthMaterial({ depthPacking: RGBADepthPacking }), { crowdJoints: { value: jointMap }, crowdMembers: { value: table } }, { shadow: true });
    mesh.name = 'Crowd_shadow';
    mesh.frustumCulled = false;
    mesh.sortObjects = false;
    mesh.castShadow = true;
    // The picture itself leaves it out: this camera sees nobody.
    const nowhere = new OrthographicCamera(0, 1e-3, 1e-3, 0, 0, 1e-3), draw = mesh.onBeforeRender.bind(mesh);
    nowhere.position.setScalar(-1e7);
    nowhere.updateMatrixWorld();
    mesh.onBeforeShadow = (renderer, object, camera, shadowCamera, geometry, material) => draw(renderer, null, shadowCamera, geometry, material);
    mesh.onBeforeRender = (renderer, scene, camera, geometry, material) => draw(renderer, scene, nowhere, geometry, material);
    root.add(mesh);
    const far = new Map(people.map(person => [person, mesh.addGeometry(compact(person.levels[last], person, { shadow: true }), v0, i0)]));
    for (const [l, room] of rooms.entries()) room.shelf = shelf(room.places, (person, slot, fresh) => {
      const geometry = compact(person.levels[l + 1], person, { shadow: true });
      if (fresh) room.ids[slot] = mesh.addGeometry(geometry, ...room.size);
      else mesh.setGeometryAt(room.ids[slot], geometry);
    });
    return {
      mesh, table, bytes: sum(0) * 32 + sum(1) * 4,
      show(id, person, level) {
        const room = rooms[Math.round(level)], slot = room ? room.shelf.load(person, tick) : -1;
        mesh.setGeometryIdAt(id, slot < 0 ? far.get(person) : room.ids[slot]);
        table.image.data[4 * id] = start(id);
        mesh.setVisibleAt(id, true);
      },
    };
  }

  // What the crowd is drawn with, for figures that are about to join it.
  let stage = null;
  {
    const [{ mesh }] = batches, draw = mesh.onBeforeRender.bind(mesh);
    mesh.onBeforeRender = (renderer, scene, camera, ...rest) => {
      drawsFigures(renderer);
      stage = { renderer, scene, camera, target: renderer.getRenderTarget() };
      draw(renderer, scene, camera, ...rest);
    };
  }

  const meshes = [...batches.flatMap(({ mesh, fading }) => [mesh, fading]), ...(shade ? [shade.mesh] : [])];

  // Seconds over which a member goes from one clip to the next.
  const change = .2, clipOf = (person, name) => {
    const clip = person.clips[name];
    if (!clip) throw new RangeError(`${person.name} has no clip named ${name}. Baked with it: ${Object.keys(person.clips).join(', ') || 'none'}`);
    return clip;
  };
  let clock = NaN;
  // The full figure whose cloth and hair catch up at the moment.
  let runner = null;
  // What a member plays at a moment, the newest clip first.
  function moments({ person, clip, rate, phase, past }, seconds) {
    const at = (clip, rate, phase) => {
      const { duration, loop } = person.clips[clip], turns = seconds * rate / duration + phase;
      return duration * (loop ? turns - Math.floor(turns) : Math.min(1, Math.max(0, turns)));
    };
    const share = past ? Math.min(1, Math.max(0, (seconds - past.until) / change + 1)) : 1, list = [{ clip, at: at(clip, rate, phase), share }];
    if (share < 1) list.push({ clip: past.clip, at: at(past.clip, past.rate, past.phase), share: 1 - share });
    return list;
  }

  const spare = [];
  // Without a clip somebody stands in the pose they were baked in.
  function add(person, { position = [0, 0, 0], heading = 0, clip = Object.keys(person.clips)[0], phase = 0, rate = 1, look = [0, 0] } = {}) {
    if (!people.includes(person)) throw new TypeError('Expected one of the people this crowd was made for');
    if (clip !== undefined) clipOf(person, clip);
    if (members.length >= limit) throw new RangeError(`This crowd has room for ${limit} members`);
    const id = spare.pop() ?? members.length;
    const member = {
      id, person, position: new Vector3(...position), heading, phase, look, past: null, pose: null, visible: true, pixels: 0, level: depth - 1, hero: null,
      get clip() { return clip; },
      // A loop goes on from the same part of its round, anything else begins.
      set clip(name) {
        if (name === clip) return;
        const { duration, loop } = clipOf(person, name);
        if (!Number.isNaN(clock)) {
          const last = clip && person.clips[clip];
          if (last) member.past = { clip, rate, phase: member.phase, until: clock + change };
          member.phase = (last && loop && last.loop ? clock * rate / last.duration + member.phase : 0) - clock * rate / duration;
        }
        clip = name;
      },
      get rate() { return rate; },
      set rate(value) {
        if (!Number.isFinite(value)) throw new TypeError('Expected a number for the rate');
        if (clip && !Number.isNaN(clock)) member.phase += clock * (rate - value) / person.clips[clip].duration;
        rate = value;
      },
    };
    if (id === meshes[0].instanceCount) for (const mesh of meshes) {
      mesh.addInstance(0);
      mesh.setVisibleAt(id, false);
    }
    members.push(member);
    return member;
  }

  function remove(member) {
    const i = members.indexOf(member);
    if (i < 0) return;
    member.hero?.release();
    member.hero = null;
    for (const mesh of meshes) mesh.setVisibleAt(member.id, false);
    members.splice(i, 1);
    spare.push(member.id);
  }

  // Let a full figure take over from a member who stands taller on screen than
  // `at` pixels. It goes through the clips with `settle` as they were baked, and
  // through others that you pass as `clips`. Or pose the figure yourself: `read`
  // from bakePerson then keeps the member in the same pose.
  function promote(member, human, { clips = {}, read, things = [], at: height = depth > 3 ? 700 : 420, overlap: band = overlap } = {}) {
    if (!members.includes(member)) throw new TypeError('Expected a member of this crowd');
    if (!createHero) throw new RangeError('This crowd has baked people alone. For full figures, take createCrowd from parametric-human/crowd');
    if (member.hero) throw new Error(`${member.person.name} already has a full figure. Release it first`);
    const style = member.person.hairStyle;
    if (style !== undefined && style !== hairStyle(human))
      throw new RangeError(`Expected the same hair style for ${member.person.name} as in the bake (${style ?? 'none'})`);
    for (const name in clips) clipOf(member.person, name);
    const own = { ...!read && bakedClips(member.person, human, things), ...Object.fromEntries(Object.entries(clips).map(([name, clip]) => [name, typeof clip === 'function' ? clip(human) : clip])) };
    if (!read && !Object.keys(own).length) throw new TypeError(`No clip of ${member.person.name} was baked with \`settle\`. Pass its \`clips\` again, or \`read\` from the bake`);
    const hero = member.hero = createHero(root, member, human, { clips: own, read, things, height, band, stage, lends: !!shade, moments: seconds => moments(member, seconds) });
    return function release() {
      if (member.hero !== hero) return;
      hero.release();
      if (runner === hero) runner = null;
      member.hero = null;
    };
  }

  // Joint matrices of a member at a moment, between recorded frames.
  function pose(member, seconds, out, o) {
    const { person, clip, pose: fixed } = member, n = 12 * person.joints.length;
    if (fixed) { for (let i = 0; i < n; i++) out[o + i] = fixed[i]; return; }
    if (!clip) for (let i = 0; i < n; i++) out[o + i] = i % 12 % 5 ? 0 : 1;
    else moments(member, seconds).forEach(({ clip, at, share }, turn) => {
      const { data: from, frames, duration, loop } = person.clips[clip], f = at / duration * (loop ? frames : frames - 1);
      const i0 = Math.min(frames - 1, Math.floor(f)), i1 = loop ? (i0 + 1) % frames : Math.min(frames - 1, i0 + 1), k = f - i0;
      for (let i = 0, a = i0 * n, b = i1 * n; i < n; i++) out[o + i] = (turn ? out[o + i] : 0) + share * (from[a + i] + k * (from[b + i] - from[a + i]));
    });
    turnDouble(person.looks, member.look, out, o);
  }

  // Solving cloth takes longer than anything else. So only a few full figures
  // do it in one picture, whoever has waited longest first. Nobody new starts
  // while the others would come round too seldom to swing well.
  const solving = 8, seldom = .12;
  function turns(seconds, dt) {
    const due = [], turn = new Set();
    let left = solving, load = 0;
    for (const { hero } of members) if (hero?.waits && (hero.shown || seconds - hero.solved < seldom)) {
      due.push(hero);
      load += hero.cost;
    }
    for (const { hero } of members) if (hero?.waits && !due.includes(hero) && (!due.length || (load + (hero.cost || solving)) / solving * dt <= seldom)) {
      due.push(hero);
      load += hero.cost || solving;
    }
    for (const hero of due.sort((a, b) => a.solved - b.solved)) if (!turn.size || hero.cost <= left) {
      turn.add(hero);
      left -= hero.cost;
    }
    return turn;
  }

  // Where something was and its metres a second, evened out over the last one.
  const soon = 20, ways = new WeakMap();
  function speedOf(thing, now, seconds) {
    const way = ways.get(thing), dt = seconds - way?.seconds;
    if (dt > 0 && dt < .5) {
      view.subVectors(now, way.at).divideScalar(dt);
      way.speed ? way.speed.lerp(view, -Math.expm1(-dt)) : way.speed = view.clone();
      way.at.copy(now);
      way.seconds = seconds;
    } else if (dt !== 0) ways.set(thing, { at: now.clone(), seconds, speed: null });
    return ways.get(thing).speed;
  }
  // How the camera travels. One that goes forward ends up where it looks, however
  // much it sways on the way.
  function travel(camera, eye, seconds) {
    const speed = speedOf(camera, eye, seconds)?.clone() ?? new Vector3(), fast = speed.length(), ahead = camera.getWorldDirection(new Vector3());
    return speed.dot(ahead) > .7 * fast ? ahead.multiplyScalar(fast) : speed;
  }
  // How close a camera that travels like that comes to a member within the next
  // seconds, if both go on as they do.
  function approach(member, eye, way, seconds) {
    const now = at.copy(member.position).applyMatrix4(root.matrixWorld), speed = speedOf(member, now, seconds);
    now.sub(eye);
    if (!speed) return now.length();
    view.subVectors(speed, way);
    return now.addScaledVector(view, Math.max(0, Math.min(soon, -now.dot(view) / (view.lengthSq() || 1)))).length();
  }

  // The nearest become full figures. Whoever is one already keeps the place
  // until somebody is clearly nearer.
  function places(order) {
    const seen = new Set();
    let left = full;
    for (const { hero } of order.filter(({ hero, inView }) => hero && inView).sort((a, b) => b.pixels * (b.hero.shown ? 1.15 : 1) - a.pixels * (a.hero.shown ? 1.15 : 1))) if (full && !seen.size || hero.price <= left) {
      seen.add(hero);
      left -= hero.price;
    }
    return seen;
  }

  // `loading` is how many full figures still have to go to the GPU, and
  // `preparing` how many of those that may show can't yet for want of their cloth.
  const stats = { members: 0, triangles: 0, loading: 0, preparing: 0, shown: [], bytes: batches.reduce((sum, b) => sum + b.bytes, data.byteLength + (shade ? shade.bytes : 0)) };
  // Set everybody up for a camera and a time in seconds. `height` is the
  // height of the picture in pixels. With `wait` nothing is left for a later
  // update, for pictures that are made one by one.
  function update(camera, seconds, { height, wait = false } = {}) {
    if (!(height > 0)) throw new TypeError('Expected { height }, the height of the picture in pixels');
    if (!Number.isFinite(seconds)) throw new TypeError('Expected a time in seconds');
    tick++;
    const turn = turns(seconds, Math.abs(seconds - clock) || 0);
    let send = true, free = !turn.size, swung = false;
    clock = seconds;
    root.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
    const zoom = camera.projectionMatrix.elements[5] * height / 2, scale = root.matrixWorld.getMaxScaleOnAxis(), eye = at.setFromMatrixPosition(camera.matrixWorld).clone();
    stats.shown = new Array(depth).fill(0);
    stats.triangles = 0;
    let quota = wait ? Infinity : loads;
    const order = members.map(member => {
      const { position: { x, y, z }, person } = member, distance = view.set(x, y + person.height / 2, z).applyMatrix4(root.matrixWorld).distanceTo(eye), away = camera.isPerspectiveCamera ? Math.max(.1, distance) : 1;
      member.pixels = scale * person.height * zoom / away;
      ball.set(view, scale * person.height * .75);
      member.inView = member.visible && frustum.intersectsSphere(ball);
      return member;
    }).sort((a, b) => b.pixels - a.pixels);
    // Too many people close by for the finer levels: switch later, so that
    // those who miss out are the smallest on screen.
    const heights = switches.map((height, l) => {
      const near = new Set();
      for (const { person, pixels, inView } of order) if (inView) {
        near.add(person);
        if (near.size > (slots[l] ?? Infinity)) return Math.max(height, pixels / (1 - overlap / 2) * 1.0001);
      }
      return height;
    });
    for (let l = heights.length - 2; l >= 0; l--) heights[l] = Math.max(heights[l], heights[l + 1] * (1 + overlap));
    const seen = places(order);
    // One figure after the other works out its cloth, as far as they may all be
    // seen together. First whom the camera is heading for: people who only pass
    // by are gone before theirs is done. Those out of view come last, and
    // nobody has a turn while another needs the time.
    // What they play now comes first, and what else they can do when everybody has
    // that. The first in line gets both at once: people stop to be walked up to.
    let left = full;
    const way = travel(camera, eye, seconds), course = wait ? [] : order.filter(({ hero }) => hero).map(member => ({ member, least: approach(member, eye, way, seconds) })).sort((a, b) => b.member.inView - a.member.inView || a.least - b.least);
    const near = course.flatMap(({ member }) => (left > 0 && (left -= member.hero.price, true) ? member : [])), ready = near.filter(({ hero }) => hero.sent || !stage);
    if (!turn.size && !runner) ready.slice(0, 1).some(({ hero }) => hero.prepare(seconds, true)) || ready.some(({ hero }) => hero.prepare(seconds, false)) || ready.some(({ hero }) => hero.prepare(seconds, true));
    // Large things go to the GPU as soon as there is one, a figure at a time.
    if (stage && !wait) order.find(({ hero }) => hero?.large)?.hero.load(stage);
    for (const member of order) {
      const { id, person, pixels } = member, wanted = [];
      let l = 0, t = 0;
      while (l < heights.length && pixels < heights[l] * (1 + overlap / 2)) l++;
      // Inside an overlap the level before is on its way in.
      if (l > 0) {
        t = (pixels / heights[l - 1] - 1 + overlap / 2) / overlap;
        t = Math.max(0, Math.min(1, t));
      }
      wanted.push([l, t > 0 ? Math.min(1, 2 - 2 * t) : 1, 0]);
      if (t > 0) wanted.push([l - 1, Math.min(1, 2 * t), 1]);
      for (const mesh of meshes) mesh.setVisibleAt(id, false);
      member.level = l - t;
      // A full figure is drawn where its double leaves part of a pixel out.
      const { hero } = member, taken = hero?.follow(seconds, { pixels, inView: member.inView, wait, stage, send, turn: free || turn.has(hero), first: !swung && (!runner || runner === hero), room: wait || seen.has(hero) }) ?? 0;
      if (hero && !hero.sent) send = false;
      if (hero?.solved === seconds) free = false;
      // One of them per picture, also when it gets there halfway.
      swung ||= hero?.swung === seconds;
      if (hero?.behind) runner = hero;
      else if (runner === hero) runner = null;
      if (taken) wanted.splice(0, 2, ...taken < 1 ? [[0, 1 - taken, 0]] : []);
      member.level -= taken;
      const casts = shade && !hero?.casts;
      if (!member.visible || taken === 1 && !casts) continue;
      let drawn = !member.inView || taken === 1;
      const hold = level => {
        const batch = batches[level];
        if (!batch.has(person)) {
          if (quota <= 0) return -1;
          quota--;
        }
        return batch.load(person, tick);
      };
      const show = (level, slot, cover, near) => {
        const batch = batches[level], mesh = cover < 1 ? batch.fading : batch.mesh;
        mesh.setGeometryIdAt(id, slot);
        mesh.setVisibleAt(id, true);
        batch.table.image.data.set([start(id), slot, near ? cover : -cover, 0], 4 * id);
        batch.table.needsUpdate = true;
        stats.shown[level]++;
        stats.triangles += batch.triangles(person);
        drawn = true;
      };
      if (!drawn) {
        const held = wanted.map(([level, cover, near]) => [level, hold(level), cover, near]).filter(([, slot]) => slot >= 0);
        // The other one isn't there yet: this one alone, and whole.
        if (held.length < wanted.length && held.length && !taken) held[0][2] = 1;
        for (const each of held) show(...each);
      }
      // Not loaded yet: show whatever level is there.
      for (let k = taken ? 1 : l + 1; k < depth && !drawn; k++) {
        const slot = hold(k);
        if (slot >= 0) show(k, slot, 1 - taken, 0);
      }
      if (!drawn && taken) hero.alone();
      if (casts) shade.show(id, person, Math.max(0, member.level));
      pose(member, seconds, data, 4 * start(id));
      matrix.makeRotationY(member.heading).setPosition(member.position);
      for (const mesh of meshes) mesh.setMatrixAt(id, matrix);
    }
    if (shade) shade.table.needsUpdate = true;
    jointMap.needsUpdate = true;
    stats.members = members.length;
    stats.loading = members.filter(({ hero }) => hero && !hero.sent).length;
    stats.preparing = near.filter(({ hero }) => hero.prepares).length;
    return stats;
  }

  // Upload everything before the first frame.
  function preload() {
    tick++;
    for (const { load } of batches) for (const person of people) load(person, tick);
  }

  function dispose() {
    for (const member of members) member.hero?.release();
    for (const mesh of meshes) {
      mesh.dispose();
      mesh.material.dispose();
      mesh.customDepthMaterial?.dispose();
    }
    for (const texture of batches.flatMap(({ textures }) => textures)) texture.dispose();
    if (shade) shade.table.dispose();
    jointMap.dispose();
    root.removeFromParent();
  }
  return { root, members, add, remove, promote, update, preload, stats, dispose };
}
