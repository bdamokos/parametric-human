// Where the graphics card draws a mesh whose cloth comes from the bake: the
// steps of the shader, on the table and the numbers that it gets.
import { ShaderLib } from 'three';

export function drawn({ geometry, material }) {
  const { position, normal } = geometry.attributes, uniforms = {};
  material.onBeforeCompile({ ...ShaderLib.physical, uniforms });
  if (!uniforms.clothTable) return position.array.slice();
  const { clothTable: { value: { image: { data } } }, clothPlan: { value: [lines, rows, stride, playing] }, clothMoving, clothClips: { value: clips }, clothMoves: { value: moves } } = uniforms, out = position.array.slice();
  for (let v = 0; v < position.count; v++) {
    const [slot, moved] = data.subarray(4 * (lines + v)), first = rows + (slot & 0xffff) * stride;
    if (!moved) continue;
    for (let k = 0; k < 3; k++) {
      let sum = 0;
      for (let i = 0; i < playing; i++) {
        const mean = 4 * (first + clips[4 * i]);
        sum += data[mean + 3] ? clips[4 * i + 2] * data[mean + k] : clips[4 * i + 1] * position.array[3 * v + k];
      }
      for (let i = 0; i < clothMoving.value; i++) sum += moves[3 * i + 1] * (data[4 * (first + moves[3 * i]) + k] << 24 >> 24);
      out[3 * v + k] = sum;
    }
  }
  return out;
}
