// The cloth from the bake on a full figure. For every corner the graphics card
// adds up a mean shape and a few movements, so the page works out no shape and
// sends none: only how much of each movement a picture shows.
import { DataTexture, MeshDepthMaterial, MeshDistanceMaterial, RGBAIntegerFormat, ShortType } from 'three';
import { unpackRest, worn } from './cloth.mjs';
import { edit } from '../shared/shader-edit.mjs';

const wide = 2048;
// Clips and movements that one picture can add up.
const most = 4, moves = 48;

const head = `
uniform highp isampler2D clothTable;
// The first line, the first row, how many rows a corner has, and how many of
// the clips below count. A clip has its row, its share and what one step is
// worth in metres and in normals, a movement its row and the same two.
uniform ivec4 clothPlan;
uniform int clothMoving;
uniform vec4 clothClips[${most}];
uniform vec3 clothMoves[${moves}];
vec3 clothPlace, clothNormal;
ivec4 clothTexel(int i) { return texelFetch(clothTable, ivec2(i % ${wide}, i / ${wide}), 0); }
void clothHangs() {
  clothPlace = position;
  clothNormal = normal;
  ivec4 line = clothTexel(clothPlan.x + gl_VertexID);
  if (line.y == 0) return;
  int rows = clothPlan.y + (line.x & 0xffff) * clothPlan.z;
  clothPlace = clothNormal = vec3(0.);
  for (int i = 0; i < clothPlan.w; i++) {
    vec4 clip = clothClips[i];
    ivec4 mean = clothTexel(rows + int(clip.x));
    // A clip that leaves this corner alone has it at rest.
    clothPlace += mean.w == 0 ? clip.y * position : clip.z * vec3(mean.xyz);
    clothNormal += mean.w == 0 ? clip.y * normal : clip.w * vec3(clothTexel(rows + int(clip.x) + 1).xyz);
  }
  for (int i = 0; i < clothMoving; i++) {
    ivec3 both = clothTexel(rows + int(clothMoves[i].x)).xyz;
    clothPlace += clothMoves[i].y * vec3(both << 24 >> 24);
    clothNormal += clothMoves[i].z * vec3(both >> 8);
  }
}
`;

function patch(material, uniforms) {
  const { onBeforeCompile } = material, key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    onBeforeCompile.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = head + edit('the clothes of a crowd', shader.vertexShader).replace('void main() {', 'void main() {\n  clothHangs();')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n  objectNormal = clothNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  transformed = clothPlace;');
  };
  material.customProgramCacheKey = () => key + ' cloth';
  return material;
}

// One table for all garments. Each has a line for every corner, which says where
// its rows are, if it moves. For every clip a corner has two rows with its mean
// place and normal and one for each movement, the place in the low bytes.
// Returns that plan, how many lines of texels it takes, and what writes them.
function tabulate(garments) {
  let size = 0;
  const plans = garments.map(({ count, tapes }) => {
    const slots = new Int32Array(count).fill(-1), firsts = [];
    let known = 0, stride = 0;
    for (const { cloth, frames } of tapes) {
      for (const v of cloth.at) if (slots[v] < 0) slots[v] = known++;
      firsts.push(stride);
      stride += 2 + cloth.times.length / frames;
    }
    const lines = size, rows = size + count;
    size = rows + known * stride;
    return { slots, firsts, lines, rows, stride };
  });
  const height = Math.ceil(size / wide), write = () => {
    const data = new Int16Array(4 * wide * height);
    garments.forEach(({ tapes }, g) => {
      const { slots, firsts, lines, rows, stride } = plans[g];
      slots.forEach((slot, v) => { if (slot >= 0) data.set([slot, 1], 4 * (lines + v)); });
      tapes.forEach(({ cloth: { at, places, normals, times, moves }, frames }, c) => {
        const n = 3 * at.length, count = times.length / frames;
        at.forEach((v, i) => {
          const to = 4 * (rows + slots[v] * stride + firsts[c]);
          data[to + 3] = 1;
          for (let k = 0; k < 3; k++) {
            data[to + k] = places[3 * i + k];
            data[to + 4 + k] = normals[3 * i + k];
            for (let m = 0; m < count; m++) data[to + 8 + 4 * m + k] = moves[2 * m * n + 3 * i + k] & 255 | moves[(2 * m + 1) * n + 3 * i + k] << 8;
          }
        });
      });
    });
    return data;
  };
  return { plans, height, write };
}

// Dress the garments among `meshes` in the cloth that `person` has from the bake
// for the clips in `names`. Not for a mesh of another shape.
export function createDrape(meshes, { cloth, clips }, names) {
  const still = unpackRest(cloth), garments = meshes.filter(worn).map((mesh, g) => {
    const { position, normal } = mesh.geometry.attributes;
    return { mesh, count: position.count, attributes: [position, normal], tapes: names.map(name => ({ cloth: clips[name].cloth[g], frames: clips[name].frames })) };
  });
  if (garments.length !== still.length || garments.some(({ count }, g) => 3 * count !== still[g][0].length)) throw new RangeError('The clothes differ from those in the bake. Assemble the recipe that the member was baked from, and bake again after an update of the package');
  const { plans, height, write } = tabulate(garments), texture = new DataTexture(null, wide, height, RGBAIntegerFormat, ShortType), undo = [() => texture.dispose()];
  // The page needs the numbers only until they are sent, or when the graphics
  // card has lost them.
  let data;
  Object.defineProperty(texture.image, 'data', { get: () => data ??= write() });
  texture.onUpdate = () => { data = null; };
  texture.name = 'Cloth_table';
  texture.needsUpdate = true;
  const shown = garments.map(({ mesh, attributes }, g) => {
    const { firsts, lines, rows, stride } = plans[g], own = [mesh.material, mesh.customDepthMaterial, mesh.customDistanceMaterial], before = attributes.map(({ array }) => array.slice());
    const uniforms = { clothTable: { value: texture }, clothPlan: { value: new Int32Array([lines, rows, stride, 0]) }, clothMoving: { value: 0 }, clothClips: { value: new Float32Array(4 * most) }, clothMoves: { value: new Float32Array(3 * moves) } };
    const copy = material => patch(Object.assign(material.clone(), { onBeforeCompile: material.onBeforeCompile, customProgramCacheKey: material.customProgramCacheKey }), uniforms);
    // Whoever sends the figure ahead of time finds the table on its material.
    const made = [Object.assign(copy(mesh.material), { clothTable: texture }), patch(own[1]?.clone() ?? new MeshDepthMaterial(), uniforms), patch(own[2]?.clone() ?? new MeshDistanceMaterial(), uniforms)];
    [mesh.material, mesh.customDepthMaterial, mesh.customDistanceMaterial] = made;
    const lay = shape => attributes.forEach((attribute, s) => { attribute.array.set(shape[s]); attribute.needsUpdate = true; });
    lay(still[g]);
    undo.push(() => {
      [mesh.material, mesh.customDepthMaterial, mesh.customDistanceMaterial] = own;
      for (const material of made) material.dispose();
      lay(before);
    });
    return { uniforms, firsts };
  });
  return {
    // Moments of clips, { clip, at, share }, with `at` from 0 to 1.
    play(list) {
      list = list.slice(0, most);
      const all = list.reduce((sum, { share }) => sum + share, 0);
      shown.forEach(({ uniforms: { clothPlan, clothMoving, clothClips, clothMoves }, firsts }, g) => {
        let count = 0;
        list.forEach(({ clip, at, share }, i) => {
          const { frames, loop, cloth } = clips[clip], { times, scales } = cloth[g], first = firsts[names.indexOf(clip)], spot = at * (loop ? frames : frames - 1), a = Math.min(frames - 1, Math.floor(spot)), b = loop ? (a + 1) % frames : Math.min(frames - 1, a + 1);
          share /= all;
          clothClips.value.set([first, share, share * scales[0], share * scales[1]], 4 * i);
          for (let m = 0; m < times.length / frames && count < moves; m++) {
            const much = share * (times[m * frames + a] + (spot - a) * (times[m * frames + b] - times[m * frames + a]));
            clothMoves.value.set([first + 2 + m, much * scales[2 + 2 * m], much * scales[3 + 2 * m]], 3 * count++);
          }
        });
        clothPlan.value[3] = list.length;
        clothMoving.value = count;
      });
    },
    // The meshes as they were.
    free() { for (const each of undo.splice(0)) each(); },
  };
}
