// Falling rain to draw round a figure, one instanced quad per drop in a single
// draw. Where each drop is follows from the time alone, so any moment can be
// drawn again.
import { BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Color, DoubleSide, Mesh, ShaderMaterial, Vector2, Vector3, Vector4 } from 'three';
import { draw, keyOf } from '../shared/seeded.mjs';

/**
 * Rain that fills a box of `size` metres round `position`. `exposure` is the
 * shutter time in seconds that turns a drop into a streak. Nothing falls through
 * the open canopy of `umbrella`. Call `update(camera)` before drawing.
 */
export function createRainfall(weather, { size = [5, 3.4, 5], position = [0, 1.7, 0], exposure = 1 / 70, count, umbrella, color = '#dfe8ee', opacity = .75, seed = 0 } = {}) {
  // Some 90 drops above 1 mm hang in a cubic metre of steady rain of 4 mm per
  // hour, and their number grows with about the square root of it (Marshall & Palmer 1948).
  const number = Math.round(count ?? 90 * size[0] * size[1] * size[2] * Math.sqrt(weather.rain / 4)), key = keyOf(seed, 41);
  const geometry = new InstancedBufferGeometry(), seeds = new Float32Array(4 * Math.max(1, number));
  for (let i = 0; i < seeds.length; i++) seeds[i] = draw(key, i);
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setAttribute('drop', new InstancedBufferAttribute(seeds, 4));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.instanceCount = number;
  const uniforms = { gone: { value: new Vector3() }, fall: { value: new Vector3() }, box: { value: new Vector3(...size) }, middle: { value: new Vector3(...position) }, exposure: { value: exposure },
    canopy: { value: new Vector4() }, axis: { value: new Vector3(0, 1, 0) }, view: { value: new Vector2(1, 1) }, tint: { value: new Color(color) }, opacity: { value: opacity } };
  const material = new ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: DoubleSide,
    vertexShader: `
      attribute vec4 drop;
      uniform vec3 gone, fall, box, middle, axis;
      uniform vec4 canopy;
      uniform vec2 view;
      uniform float exposure;
      varying float vAcross, vAlong, vClear;
      void main() {
        // Large drops fall faster than small ones.
        float speed = mix( .8, 1.15, drop.w );
        vec3 way = vec3( fall.x, fall.y * speed, fall.z );
        vec3 at = middle + ( fract( drop.xyz + gone * vec3( 1.0, speed, 1.0 ) / box ) - .5 ) * box;
        vec4 low = viewMatrix * vec4( at, 1.0 ), high = viewMatrix * vec4( at - way * exposure, 1.0 );
        vec2 along = normalize( high.xy / - high.z - low.xy / - low.z + 1e-7 );
        vec4 p = mix( low, high, position.y );
        // A streak thinner than a pixel gets fainter instead.
        float wide = mix( .0006, .0014, drop.w ), pixel = - p.z * view.x, drawn = max( wide, .7 * pixel );
        p.xy += vec2( - along.y, along.x ) * position.x * drawn;
        vAcross = position.x;
        vAlong = position.y;
        // None hangs right in front of the lens.
        vClear = wide / drawn * smoothstep( .5, 1.8, - low.z );
        // What the canopy keeps out.
        float lean = - dot( way, axis ), over = dot( canopy.xyz - at, axis ) / lean;
        if ( canopy.w > 0.0 && lean > 0.0 && over > 0.0 && distance( at - way * over, canopy.xyz ) < canopy.w ) vClear = 0.0;
        gl_Position = vClear > 0.0 ? projectionMatrix * p : vec4( 2.0, 2.0, 2.0, 1.0 );
      }`,
    fragmentShader: `
      uniform vec3 tint;
      uniform float opacity;
      varying float vAcross, vAlong, vClear;
      void main() {
        gl_FragColor = vec4( tint, opacity * vClear * ( 1.0 - vAcross * vAcross ) * smoothstep( 0.0, .15, vAlong ) * smoothstep( 1.0, .5, vAlong ) );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(geometry, material), p = new Vector3();
  mesh.name = 'rainfall';
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.renderOrder = 10;
  // `height` is that of the picture in pixels.
  mesh.userData.update = (camera, height = 1080) => {
    weather.drops(uniforms.fall.value);
    for (const e of ['x', 'y', 'z']) uniforms.gone.value[e] = uniforms.fall.value[e] * weather.time;
    uniforms.view.value.x = 2 / (camera.projectionMatrix.elements[5] * height);
    const state = umbrella?.userData.state;
    if (state?.open > .8) {
      umbrella.updateWorldMatrix(true, false);
      uniforms.axis.value.set(0, 1, 0).transformDirection(umbrella.matrixWorld);
      p.set(0, state.crown - .5 * state.depth, 0).applyMatrix4(umbrella.matrixWorld);
      uniforms.canopy.value.set(p.x, p.y, p.z, state.radius);
    } else uniforms.canopy.value.w = 0;
  };
  mesh.userData.dispose = () => { geometry.dispose(); material.dispose(); };
  return mesh;
}
