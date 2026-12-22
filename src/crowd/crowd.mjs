// Draws hundreds of baked people. Each level is one batch with one material:
// a texture layer and a vertex range per person, and one shared texture with
// everybody's joint matrices. Which level a person shows follows only from
// where they are and how large they look, so any moment can be drawn alone.
import {
  BatchedMesh, BufferAttribute, BufferGeometry, CompressedArrayTexture, DataArrayTexture, DataTexture, FloatType, Frustum, Group, LinearFilter, LinearMipmapLinearFilter,
  Matrix4, MeshBasicMaterial, MeshDepthMaterial, MeshStandardMaterial, RED_GREEN_RGTC2_Format, OrthographicCamera, RGBADepthPacking, RGBAFormat, RGB_S3TC_DXT1_Format, Sphere, SRGBColorSpace, UnsignedByteType, Vector3,
} from 'three';
import { decodeBlocks } from './atlas.mjs';

// A row of the joint texture holds 341 matrices of three texels.
const jointTexels = 1023;

const head = /* glsl */`
uniform highp sampler2D crowdJoints, crowdMembers;
varying vec2 vCrowd;
// Start of the joints, texture layer, share of pixels (above 0 when nearer).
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
// other never shows through it. The lid inside a hem is drawn farther, so it
// never shows through the cloth.
const pull = /* glsl */`
float crowdPull = max(0., sign(crowdMember.z)) * NEARER - .06 * crowdSurface.w;
if (crowdPull != 0.) {
  vec4 crowdNear = projectionMatrix * vec4(mvPosition.xy, mvPosition.z + crowdPull, 1.);
  gl_Position.z = crowdNear.z / crowdNear.w * gl_Position.w;
}
`;
// Interleaved gradient noise (Jimenez 2014) as the order in which pixels fade.
const fade = /* glsl */`
if (vCrowd.y < 1. && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) >= vCrowd.y) discard;
`;

function patch(material, uniforms, { shadow, fades } = {}) {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    const swap = (stage, chunk, text) => { shader[stage] = shader[stage].replace(`#include <${chunk}>`, text); };
    swap('vertexShader', 'batching_pars_vertex', `#include <batching_pars_vertex>\nattribute vec4 crowdIndex;\nattribute vec4 crowdWeight;\nattribute vec4 crowdSurface;\nattribute vec2 crowdUv;\nvarying vec2 vCrowdUv;\nvarying vec3 vCrowdSurface;\n${head}`);
    swap('vertexShader', 'batching_vertex', `#include <batching_vertex>\n${skin}`);
    swap('vertexShader', 'skinnormal_vertex', 'objectNormal = normalize(mat3(crowdSkin) * objectNormal);');
    swap('vertexShader', 'skinning_vertex', 'transformed = (crowdSkin * vec4(transformed, 1.)).xyz;');
    swap('vertexShader', 'project_vertex', `#include <project_vertex>\n${pull.replace('NEARER', shadow ? '0.' : '.03')}\nvCrowdUv = crowdUv;\nvCrowd = vec2(crowdMember.y, abs(crowdMember.z));\nvCrowdSurface = crowdSurface.xyz;`);
    if (shadow) return;
    if (fades) swap('fragmentShader', 'clipping_planes_fragment', `#include <clipping_planes_fragment>\n${fade}`);
    swap('fragmentShader', 'map_pars_fragment', 'uniform mediump sampler2DArray crowdColor;\nuniform mediump sampler2DArray crowdBump;\nvarying vec2 vCrowd;\nvarying vec2 vCrowdUv;\nvarying vec3 vCrowdSurface;');
    swap('fragmentShader', 'map_fragment', 'diffuseColor.rgb *= texture(crowdColor, vec3(vCrowdUv, vCrowd.x)).rgb;');
    swap('fragmentShader', 'roughnessmap_fragment', 'float roughnessFactor = vCrowdSurface.x;');
    swap('fragmentShader', 'metalnessmap_fragment', 'float metalnessFactor = vCrowdSurface.y;');
    swap('fragmentShader', 'lights_physical_fragment', '#include <lights_physical_fragment>\nmaterial.specularColorBlended *= mix(vCrowdSurface.z, 1., metalnessFactor);\nmaterial.specularF90 *= mix(vCrowdSurface.z, 1., metalnessFactor);');
    swap('fragmentShader', 'normal_fragment_maps', /* glsl */`
      vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
      // A stride pulls loose cloth round further than its joints turn. No
      // normal leans more than 45 degrees from the face that is drawn.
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

const compact = (level, person) => {
  const { position, normal, uv, joints, weights, surface, index } = level, n = position.length / 3, geometry = new BufferGeometry(), normals = new Int8Array(4 * n);
  for (let i = 0; i < n; i++) normals.set(normal.subarray(3 * i, 3 * i + 3), 4 * i);
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 4, true));
  geometry.setAttribute('crowdUv', new BufferAttribute(uv, 2, true));
  geometry.setAttribute('crowdIndex', new BufferAttribute(joints, 4));
  geometry.setAttribute('crowdWeight', new BufferAttribute(weights, 4, true));
  geometry.setAttribute('crowdSurface', new BufferAttribute(surface, 4, true));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.boundingSphere = new Sphere(new Vector3(0, person.height / 2, 0), person.height * .75);
  return geometry;
};

// `people` come from bakePerson. `switches` are the heights on screen, in
// pixels, at which a person moves to the next lighter level, and `overlap`
// the share of that height over which both are blended. The defaults suit
// crowdLevels, with or without closeLevel.
export function createCrowd(people, { members: limit = Math.max(people.length, 64), slots, switches, overlap = .16, blocks = readsBlocks(), loads = 4, shadows = true } = {}) {
  const root = new Group(), depth = people[0].levels.length;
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
    const [mesh, fading] = [false, true].map(fades => {
      const mesh = new BatchedMesh(limit, places * vertices, places * indices, patch(new MeshStandardMaterial({ name: 'Crowd_' + l }), uniforms, { fades }));
      mesh.name = 'Crowd_' + l + (fades ? '_fading' : '');
      mesh.frustumCulled = false;
      mesh.receiveShadow = shadows;
      root.add(mesh);
      return mesh;
    });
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
    return { mesh, fading, table, textures: [table, colors.texture, relief.texture], load, has, bytes: colors.bytes + relief.bytes + places * (vertices * 32 + indices * 4), triangles: person => person.levels[l].index.length / 3 };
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
    const far = new Map(people.map(person => [person, mesh.addGeometry(compact(person.levels[last], person), v0, i0)]));
    for (const [l, room] of rooms.entries()) room.shelf = shelf(room.places, (person, slot, fresh) => {
      const geometry = compact(person.levels[l + 1], person);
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

  const meshes = [...batches.flatMap(({ mesh, fading }) => [mesh, fading]), ...(shade ? [shade.mesh] : [])];

  function add(person, { position = [0, 0, 0], heading = 0, clip = Object.keys(person.clips)[0], phase = 0, rate = 1 } = {}) {
    const id = members.length;
    if (id >= limit) throw new RangeError(`This crowd has room for ${limit} members`);
    const member = { id, person, position: new Vector3(...position), heading, clip, phase, rate, pose: null, visible: true, pixels: 0, level: depth - 1, hero: null };
    for (const mesh of meshes) {
      mesh.addInstance(0);
      mesh.setVisibleAt(id, false);
    }
    members.push(member);
    return member;
  }

  // Let a full figure take over from a member who stands taller on screen than
  // `at` pixels. `clip` is what the member's clip was baked from, or a function
  // that makes it for a figure. Without one, pose the figure yourself: `read`
  // from bakePerson then keeps the member in the same pose.
  function promote(member, human, { clip, read, at: height = depth > 3 ? 900 : 420, overlap: band = overlap } = {}) {
    const seat = new Group(), motion = typeof clip === 'function' ? clip(human) : clip, inner = new Matrix4();
    seat.name = 'Crowd_figure';
    seat.matrixAutoUpdate = false;
    seat.visible = false;
    seat.add(human.root);
    root.add(seat);
    const casters = [], cast = on => casters.forEach(mesh => { mesh.castShadow = on; });
    human.root.traverse(object => { if (object.castShadow) casters.push(object); });
    member.hero = {
      human, seat,
      share: pixels => Math.max(0, Math.min(1, (pixels / height - 1 + band / 2) / band)),
      show(seconds, share) {
        seat.visible = true;
        cast(share >= .5);
        seat.matrix.makeRotationY(member.heading).setPosition(member.position);
        if (motion) {
          const { place: { origin, drift, turn } } = member.person.clips[member.clip], turns = seconds * member.rate / motion.duration + member.phase, t = motion.duration * (motion.loop === false ? Math.min(1, Math.max(0, turns)) : turns - Math.floor(turns));
          // Solvers work in world space, so pose the figure on its own.
          human.root.removeFromParent();
          motion.pose(human, t);
          seat.add(human.root);
          seat.matrix.multiply(inner.makeRotationY(turn)).multiply(inner.makeTranslation(-origin[0] - drift[0] * t, 0, -origin[1] - drift[1] * t));
          // Simulated hair hangs on joints of its own that follow no parent.
          const loose = new Set();
          human.root.traverse(object => { for (const bone of object.skeleton?.bones ?? []) if (!bone.parent) loose.add(bone); });
          inner.multiplyMatrices(root.matrixWorld, seat.matrix);
          for (const bone of loose) bone.matrixWorld.premultiply(inner);
        } else if (read) member.pose = read();
        seat.updateMatrixWorld(true);
      },
      hide() { seat.visible = false; },
    };
    return function release() {
      motion?.dispose?.();
      cast(true);
      seat.remove(human.root);
      seat.removeFromParent();
      member.hero = null;
      if (read) member.pose = null;
    };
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

  const stats = { members: 0, triangles: 0, shown: [], bytes: batches.reduce((sum, b) => sum + b.bytes, data.byteLength + (shade ? shade.bytes : 0)) };
  // Set everybody up for a camera and a time in seconds. `height` is the
  // height of the picture in pixels.
  function update(camera, seconds, { height, wait = false } = {}) {
    tick++;
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
    const zoom = camera.projectionMatrix.elements[5] * height / 2, eye = at.setFromMatrixPosition(camera.matrixWorld).clone();
    stats.shown = new Array(depth).fill(0);
    stats.triangles = 0;
    let quota = wait ? Infinity : loads;
    const order = members.map(member => {
      const { position: { x, y, z }, person } = member, distance = view.set(x, y + person.height / 2, z).distanceTo(eye), away = camera.isPerspectiveCamera ? Math.max(.1, distance) : 1;
      member.pixels = person.height * zoom / away;
      ball.set(view, person.height * .75);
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
      // A full figure is solid behind the light one, which fades to reveal it.
      const { hero } = member, taken = hero && member.visible ? hero.share(pixels) : 0;
      if (taken) hero.show(seconds, taken);
      else hero?.hide();
      if (taken) wanted.splice(0, 2, ...taken < 1 ? [[0, 1 - taken, 1]] : []);
      member.level -= taken;
      if (!member.visible || taken === 1) continue;
      let drawn = !member.inView;
      const show = (level, cover, near) => {
        const batch = batches[level];
        if (!batch.has(person)) {
          if (quota <= 0) return false;
          quota--;
        }
        const slot = batch.load(person, tick);
        if (slot < 0) return false;
        const mesh = cover < 1 ? batch.fading : batch.mesh;
        mesh.setGeometryIdAt(id, slot);
        mesh.setVisibleAt(id, true);
        batch.table.image.data.set([start(id), slot, near ? cover : -cover, 0], 4 * id);
        batch.table.needsUpdate = true;
        stats.shown[level]++;
        stats.triangles += batch.triangles(person);
        return drawn = true;
      };
      if (!drawn) for (const [level, cover, near] of wanted) show(level, cover, near);
      // Not loaded yet: show whatever level is there.
      if (!drawn && !taken) for (let k = l + 1; k < depth && !drawn; k++) show(k, 1, 0);
      if (shade && taken < .5) shade.show(id, person, member.level);
      pose(member, seconds, data, 4 * start(id));
      matrix.makeRotationY(member.heading).setPosition(member.position);
      for (const mesh of meshes) mesh.setMatrixAt(id, matrix);
    }
    if (shade) shade.table.needsUpdate = true;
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
    for (const mesh of meshes) {
      mesh.dispose();
      mesh.material.dispose();
      mesh.customDepthMaterial?.dispose();
    }
    for (const texture of batches.flatMap(({ textures }) => textures)) texture.dispose();
    shade?.table.dispose();
    jointMap.dispose();
    root.removeFromParent();
  }
  return { root, members, add, promote, update, preload, stats, dispose };
}
