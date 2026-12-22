// Draws hundreds of baked people. Each level is one batch with one material:
// a texture layer and a vertex range per person, and one shared texture with
// everybody's joint matrices. Which level a person shows follows only from
// where they are and how large they look, so any moment can be drawn alone.
import {
  BatchedMesh, BufferAttribute, BufferGeometry, CompressedArrayTexture, DataArrayTexture, DataTexture, FloatType, Group, LinearFilter, LinearMipmapLinearFilter,
  Matrix4, MeshDepthMaterial, MeshStandardMaterial, RED_GREEN_RGTC2_Format, RGBADepthPacking, RGBAFormat, RGB_S3TC_DXT1_Format, Sphere, SRGBColorSpace, UnsignedByteType, Vector3, Vector4,
} from 'three';
import { decodeBlocks } from './atlas.mjs';

// A row of the joint texture holds 341 matrices of three texels.
const jointTexels = 1023;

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
const skin = /* glsl */`
crowdMember = texelFetch(crowdMembers, ivec2(int(getIndirectIndex(gl_DrawID)), 0), 0);
crowdSkin = mat4(0.);
for (int k = 0; k < 4; k++) if (crowdWeight[k] > 0.) crowdSkin += crowdWeight[k] * crowdJoint(crowdIndex[k]);
`;
// Of two levels that overlap, the finer one is drawn a little nearer, so the
// other never shows through it.
const pull = /* glsl */`
float crowdPull = sign(crowdMember.z) * ${'PULL'};
if (crowdPull > 0.) {
  vec4 crowdNear = projectionMatrix * vec4(mvPosition.xy, mvPosition.z + crowdPull, 1.);
  gl_Position.z = crowdNear.z / crowdNear.w * gl_Position.w;
}
`;
// Interleaved gradient noise (Jimenez 2014) as the order in which pixels fade.
const fade = /* glsl */`
if (vCrowd.y < 1. && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) >= vCrowd.y) discard;
`;

function patch(material, uniforms, shadow) {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    const swap = (stage, chunk, text) => { shader[stage] = shader[stage].replace(`#include <${chunk}>`, text); };
    swap('vertexShader', 'batching_pars_vertex', `#include <batching_pars_vertex>\nattribute vec4 crowdIndex;\nattribute vec4 crowdWeight;\nattribute vec4 crowdSurface;\nattribute vec2 crowdUv;\nvarying vec2 vCrowdUv;\nvarying vec3 vCrowdSurface;\n${head}`);
    swap('vertexShader', 'batching_vertex', `#include <batching_vertex>\n${skin}`);
    swap('vertexShader', 'skinnormal_vertex', 'objectNormal = normalize(mat3(crowdSkin) * objectNormal);');
    swap('vertexShader', 'skinning_vertex', 'transformed = (crowdSkin * vec4(transformed, 1.)).xyz;');
    swap('vertexShader', 'project_vertex', `#include <project_vertex>\n${shadow ? 'if (crowdMember.w < .5) gl_Position = vec4(0., 0., -2., 1.);' : pull.replace('PULL', '.03')}\nvCrowdUv = crowdUv;\nvCrowd = vec2(crowdMember.y, abs(crowdMember.z));\nvCrowdSurface = crowdSurface.xyz;`);
    if (shadow) return;
    swap('fragmentShader', 'clipping_planes_fragment', `#include <clipping_planes_fragment>\n${fade}`);
    swap('fragmentShader', 'map_pars_fragment', 'uniform mediump sampler2DArray crowdColor;\nuniform mediump sampler2DArray crowdBump;\nvarying vec2 vCrowd;\nvarying vec2 vCrowdUv;\nvarying vec3 vCrowdSurface;');
    swap('fragmentShader', 'map_fragment', 'diffuseColor.rgb *= texture(crowdColor, vec3(vCrowdUv, vCrowd.x)).rgb;');
    swap('fragmentShader', 'roughnessmap_fragment', 'float roughnessFactor = vCrowdSurface.x;');
    swap('fragmentShader', 'metalnessmap_fragment', 'float metalnessFactor = vCrowdSurface.y;');
    swap('fragmentShader', 'lights_physical_fragment', '#include <lights_physical_fragment>\nmaterial.specularColorBlended *= mix(vCrowdSurface.z, 1., metalnessFactor);\nmaterial.specularF90 *= mix(vCrowdSurface.z, 1., metalnessFactor);');
    swap('fragmentShader', 'normal_fragment_maps', /* glsl */`
      vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
      vec2 du = dFdx(vCrowdUv), dv = dFdy(vCrowdUv);
      vec3 across = cross(dy, normal), along = cross(normal, dx), T = across * du.x + along * dv.x, B = across * du.y + along * dv.y;
      vec2 lean = texture(crowdBump, vec3(vCrowdUv, vCrowd.x)).xy * 2. - 1.;
      float square = max(dot(T, T), dot(B, B));
      if (square > 0.) normal = normalize((T * lean.x + B * lean.y) * inversesqrt(square) + normal * sqrt(max(.04, 1. - dot(lean, lean))));
    `);
  };
  return material;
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

const compact = level => {
  const { position, normal, uv, joints, weights, surface, index } = level, n = position.length / 3, geometry = new BufferGeometry(), normals = new Int8Array(4 * n);
  for (let i = 0; i < n; i++) normals.set(normal.subarray(3 * i, 3 * i + 3), 4 * i);
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 4, true));
  geometry.setAttribute('crowdUv', new BufferAttribute(uv, 2, true));
  geometry.setAttribute('crowdIndex', new BufferAttribute(joints, 4));
  geometry.setAttribute('crowdWeight', new BufferAttribute(weights, 4, true));
  geometry.setAttribute('crowdSurface', new BufferAttribute(surface, 4, true));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
};

// `people` come from bakePerson. `switches` are the heights on screen, in
// pixels, at which a person moves to the next lighter level, and `overlap`
// the share of that height over which both are blended.
export function createCrowd(people, { members: limit = Math.max(people.length, 64), slots = [64, 192], switches = [120, 40], overlap = .16, blocks = true, loads = 4, shadows = true } = {}) {
  const root = new Group(), depth = people[0].levels.length, joints = Math.max(...people.map(p => p.joints.length)), span = 3 * joints;
  root.name = 'Crowd';
  const jointMap = floats(jointTexels, Math.ceil(limit * span / jointTexels)), data = jointMap.image.data;
  const members = [], matrix = new Matrix4(), turn = new Matrix4(), at = new Vector3(), view = new Vector3();
  const start = i => i * span;

  const batches = Array.from({ length: depth }, (_, l) => {
    const places = Math.min(people.length, slots[l] ?? people.length), levels = people.map(p => p.levels[l]);
    const vertices = Math.max(...levels.map(v => v.position.length / 3)), indices = Math.max(...levels.map(v => v.index.length)), { texels, color, bump } = levels[0];
    const table = floats(limit, 1), chain = (list, size) => list.map(v => ({ size, bytes: v.length }));
    const colors = layers(chain(color, texels), places, RGB_S3TC_DXT1_Format, SRGBColorSpace, blocks), relief = layers(chain(bump, texels >> 1), places, RED_GREEN_RGTC2_Format, '', blocks);
    const uniforms = { crowdJoints: { value: jointMap }, crowdMembers: { value: table }, crowdColor: { value: colors.texture }, crowdBump: { value: relief.texture } };
    const mesh = new BatchedMesh(limit, places * vertices, places * indices, patch(new MeshStandardMaterial({ name: 'Crowd_' + l }), uniforms));
    mesh.customDepthMaterial = patch(new MeshDepthMaterial({ depthPacking: RGBADepthPacking }), uniforms, true);
    mesh.name = 'Crowd_' + l;
    mesh.frustumCulled = false;
    mesh.sortObjects = false;
    mesh.castShadow = mesh.receiveShadow = shadows;
    root.add(mesh);
    const slotOf = new Map(), free = Array.from({ length: places }, (_, i) => i), used = new Float64Array(places), owner = new Array(places);
    // The slot of a person, loading them if there is one to spare.
    function load(person, tick) {
      let slot = slotOf.get(person);
      if (slot !== undefined) { used[slot] = tick; return slot; }
      slot = free.shift();
      if (slot === undefined) {
        slot = used.reduce((best, v, i) => (v < used[best] ? i : best), 0);
        if (used[slot] >= tick) return -1;
        slotOf.delete(owner[slot]);
      }
      const level = person.levels[l], geometry = compact(level);
      geometry.boundingSphere = new Sphere(new Vector3(0, person.height / 2, 0), person.height * .75);
      if (owner[slot]) mesh.setGeometryAt(slot, geometry);
      else mesh.addGeometry(geometry, vertices, indices);
      colors.write(slot, level.color, 3);
      relief.write(slot, level.bump, 2);
      slotOf.set(person, slot);
      owner[slot] = person;
      used[slot] = tick;
      return slot;
    }
    load(people[0], 0);
    const bytes = colors.bytes + relief.bytes + places * (vertices * 32 + indices * 4);
    return { mesh, table, load, has: person => slotOf.has(person), bytes, triangles: person => person.levels[l].index.length / 3 };
  });

  function add(person, { position = [0, 0, 0], heading = 0, clip = Object.keys(person.clips)[0], phase = 0, rate = 1 } = {}) {
    const id = members.length;
    if (id >= limit) throw new RangeError(`This crowd has room for ${limit} members`);
    const member = { id, person, position: new Vector3(...position), heading, clip, phase, rate, pose: null, visible: true, pixels: 0, level: depth - 1, hero: null };
    for (const { mesh } of batches) {
      mesh.addInstance(0);
      mesh.setVisibleAt(id, false);
    }
    members.push(member);
    return member;
  }

  // Joint matrices of a member at a moment, between two recorded frames.
  function pose({ person, clip, phase, rate, pose: fixed }, seconds, out, o) {
    const n = 12 * person.joints.length;
    if (fixed) { for (let i = 0; i < n; i++) out[o + i] = fixed[i]; return; }
    const { data: from, frames, duration, loop } = person.clips[clip];
    let f = (seconds * rate / duration + phase) * (loop ? frames : frames - 1);
    f = loop ? f - Math.floor(f / frames) * frames : Math.min(frames - 1, Math.max(0, f));
    const i0 = Math.min(frames - 1, Math.floor(f)), i1 = loop ? (i0 + 1) % frames : Math.min(frames - 1, i0 + 1), k = f - i0;
    for (let i = 0, a = i0 * n, b = i1 * n; i < n; i++) out[o + i] = from[a + i] + k * (from[b + i] - from[a + i]);
  }

  const stats = { members: 0, triangles: 0, shown: [], loaded: 0, bytes: batches.reduce((sum, b) => sum + b.bytes, data.byteLength), calls: depth };
  const size = new Vector4();
  let tick = 0;

  // Set everybody up for a camera and a time in seconds. `height` is the
  // height of the picture in pixels.
  function update(camera, seconds, { height, wait = false } = {}) {
    tick++;
    camera.updateMatrixWorld();
    const zoom = camera.projectionMatrix.elements[5] * height / 2, eye = at.setFromMatrixPosition(camera.matrixWorld).clone();
    stats.shown = new Array(depth).fill(0);
    stats.triangles = 0;
    let quota = wait ? Infinity : loads;
    const order = members.map(member => {
      const { position: { x, y, z }, person } = member, away = camera.isPerspectiveCamera ? Math.max(.1, view.set(x, y + person.height / 2, z).distanceTo(eye)) : 1;
      member.pixels = person.height * zoom / away;
      return member;
    }).sort((a, b) => b.pixels - a.pixels);
    for (const member of order) {
      const { id, person, pixels } = member, wanted = [];
      let l = 0, t = 0;
      while (l < switches.length && pixels < switches[l] * (1 + overlap / 2)) l++;
      // Inside an overlap the level before is on its way in.
      if (l > 0) {
        t = (pixels / switches[l - 1] - 1 + overlap / 2) / overlap;
        t = Math.max(0, Math.min(1, t));
      }
      wanted.push([l, t > 0 ? Math.min(1, 2 - 2 * t) : 1, 0, t < .5]);
      if (t > 0) wanted.push([l - 1, Math.min(1, 2 * t), 1, t >= .5]);
      for (const { mesh } of batches) mesh.setVisibleAt(id, false);
      member.level = l - t;
      if (!member.visible) continue;
      let drawn = false;
      const show = (level, cover, near, casts) => {
        const batch = batches[level];
        if (!batch.has(person)) {
          if (quota <= 0) return false;
          quota--;
        }
        const slot = batch.load(person, tick);
        if (slot < 0) return false;
        batch.mesh.setGeometryIdAt(id, slot);
        batch.mesh.setVisibleAt(id, true);
        batch.table.image.data.set([start(id), slot, near ? cover : -cover, casts ? 1 : 0], 4 * id);
        batch.table.needsUpdate = true;
        stats.shown[level]++;
        stats.triangles += batch.triangles(person);
        return drawn = true;
      };
      for (const [level, cover, near, casts] of wanted) show(level, cover, near, casts);
      // Not loaded yet: show whatever level is there.
      if (!drawn) for (let k = l + 1; k < depth && !drawn; k++) show(k, 1, 0, true);
      pose(member, seconds, data, 4 * start(id));
      matrix.makeRotationY(member.heading).setPosition(member.position);
      for (const { mesh } of batches) mesh.setMatrixAt(id, matrix);
    }
    jointMap.needsUpdate = true;
    stats.members = members.length;
    return stats;
  }

  // Upload everything before the first frame.
  function preload() {
    tick++;
    for (const { load } of batches) for (const person of people) load(person, tick);
  }

  function dispose() {
    for (const { mesh, table } of batches) {
      mesh.dispose();
      mesh.material.dispose();
      mesh.customDepthMaterial.dispose();
      table.dispose();
    }
    jointMap.dispose();
    root.removeFromParent();
  }
  return { root, members, add, update, preload, stats, dispose };
}
