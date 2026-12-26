// Falling rain to draw round a figure, one instanced quad per drop in a single
// draw. Where each drop is follows from the time alone, so any moment can be
// drawn again.
import { BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Color, DoubleSide, Mesh, ShaderMaterial, Vector2, Vector3, Vector4 } from 'three';
import { draw, keyOf } from '../shared/seeded.mjs';

/**
 * Rain that fills a box of `size` metres round `position`. `exposure` is the
 * shutter time in seconds that turns a drop into a streak. Nothing falls through
 * the open canopy of `umbrella`, and water drips off its ribs. Call `update(camera)` before drawing.
 */
export function createRainfall(weather, { size = [5, 3.4, 5], position = [0, 1.7, 0], exposure = 1 / 70, count, umbrella, color = '#dfe8ee', opacity = .75, seed = 0 } = {}) {
  // Some 90 drops above 1 mm hang in a cubic metre of steady rain of 4 mm per
  // hour, and their number grows with about the square root of it (Marshall & Palmer 1948).
  const number = Math.round(count ?? 90 * size[0] * size[1] * size[2] * Math.sqrt(weather.rain / 4)), key = keyOf(seed, 41);
  // The first ones drip off the rim of the canopy, and the next splash up from the ground.
  const drips = umbrella ? 40 : 0, splashes = Math.round(.08 * number), all = number + drips + splashes;
  const geometry = new InstancedBufferGeometry(), seeds = new Float32Array(4 * Math.max(1, all));
  for (let i = 0; i < seeds.length; i++) seeds[i] = draw(key, i);
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setAttribute('drop', new InstancedBufferAttribute(seeds, 4));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.instanceCount = number && all;
  const uniforms = { gone: { value: new Vector3() }, fall: { value: new Vector3() }, box: { value: new Vector3(...size) }, middle: { value: new Vector3(...position) }, exposure: { value: exposure },
    canopy: { value: new Vector4() }, axis: { value: new Vector3(0, 1, 0) }, rim: { value: new Vector3() }, ribX: { value: new Vector3() }, ribZ: { value: new Vector3() }, time: { value: 0 }, kinds: { value: new Vector2(drips, drips + splashes) }, view: { value: new Vector2(1, 1) }, tint: { value: new Color(color) }, opacity: { value: opacity } };
  const material = new ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: DoubleSide,
    vertexShader: `
      attribute vec4 drop;
      uniform vec3 gone, fall, box, middle, axis, rim, ribX, ribZ;
      uniform vec4 canopy;
      uniform vec2 view, kinds;
      uniform float exposure, time;
      varying float vAcross, vAlong, vClear;
      void main() {
        float number = float( gl_InstanceID ), wide = mix( .0006, .0014, drop.w ), bright = mix( .4, 1.0, fract( drop.w * 7.31 ) ), shown = 1.0;
        vec3 way, at;
        if ( number < kinds.x ) {
          // It gathers at the end of a rib, lets go and speeds up.
          float cycle = mix( .7, 1.6, drop.x ), turn = .785398 * floor( mod( number, 8.0 ) ), since = ( fract( time / cycle + drop.y ) - .35 ) * cycle, falls = max( 0.0, since );
          vec3 out_ = sin( turn ) * ribX + cos( turn ) * ribZ;
          at = rim + out_ + vec3( .3 * fall.x, 0.0, .3 * fall.z ) * falls * falls - vec3( 0.0, 4.905 * falls * falls + .004, 0.0 );
          way = vec3( .6 * fall.x * falls, - 9.81 * falls - .25, .6 * fall.z * falls );
          wide = mix( .0013, .002, drop.w );
          bright = 1.0;
          // Water runs to the low side.
          shown = canopy.w > 0.0 && at.y > middle.y - .5 * box.y && drop.z > .6 + 1.2 * out_.y / canopy.w ? 1.0 : 0.0;
        } else if ( number < kinds.y ) {
          float cycle = mix( .1, .2, drop.w ), turn = time / cycle + drop.z, since = fract( turn ) * cycle;
          vec2 place = fract( sin( floor( turn ) * vec2( 12.9898, 39.3461 ) + drop.xy * 78.233 ) * 43758.5453 );
          way = vec3( .55 * cos( 6.2832 * drop.x ), .95 - 9.81 * since, .55 * sin( 6.2832 * drop.x ) );
          at = vec3( middle.x + ( place.x - .5 ) * box.x, middle.y - .5 * box.y + .002, middle.z + ( place.y - .5 ) * box.z ) + vec3( way.x, .95 - 4.905 * since, way.z ) * since;
          bright = 1.0;
        } else {
          // Large drops fall faster than small ones.
          float speed = mix( .8, 1.15, drop.w );
          way = vec3( fall.x, fall.y * speed, fall.z );
          at = middle + ( fract( drop.xyz + gone * vec3( 1.0, speed, 1.0 ) / box ) - .5 ) * box;
        }
        vec4 low = viewMatrix * vec4( at, 1.0 ), high = viewMatrix * vec4( at - way * exposure, 1.0 );
        vec2 along = normalize( high.xy / - high.z - low.xy / - low.z + 1e-7 );
        vec4 p = mix( low, high, position.y );
        // A streak thinner than a pixel gets fainter instead.
        float pixel = - p.z * view.x, drawn = max( wide, .7 * pixel );
        p.xy += vec2( - along.y, along.x ) * position.x * drawn;
        vAcross = position.x;
        vAlong = position.y;
        // None hangs right in front of the lens.
        vClear = shown * bright * wide / drawn * smoothstep( .5, 1.8, - low.z );
        if ( canopy.w > 0.0 && number >= kinds.x ) {
          // What the canopy keeps out.
          vec3 falls = normalize( fall );
          float lean = - dot( falls, axis ), over = dot( canopy.xyz - at, axis ) / lean;
          if ( lean > 0.0 && over > 0.0 && distance( at - falls * over, canopy.xyz ) < canopy.w ) vClear = 0.0;
          // Rain between the lens and the dry place under it would look as if it fell inside.
          vec3 sight = normalize( at - cameraPosition ), from = canopy.xyz - cameraPosition;
          float tilt = dot( sight, falls ), down = clamp( ( tilt * dot( sight, from ) - dot( falls, from ) ) / max( 1e-4, 1.0 - tilt * tilt ), 0.0, 1.5 );
          vec3 core = from + falls * down;
          float far = dot( core, sight );
          if ( distance( at, cameraPosition ) < far ) vClear *= mix( .12, 1.0, smoothstep( .75, 1.1, distance( core, sight * far ) / canopy.w ) );
        }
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
    uniforms.time.value = weather.time;
    const state = umbrella?.userData.state;
    if (state?.open > .8) {
      umbrella.updateWorldMatrix(true, false);
      uniforms.axis.value.set(0, 1, 0).transformDirection(umbrella.matrixWorld);
      p.set(0, state.crown - .5 * state.depth, 0).applyMatrix4(umbrella.matrixWorld);
      uniforms.canopy.value.set(p.x, p.y, p.z, state.radius);
      uniforms.rim.value.set(0, state.crown - state.depth, 0).applyMatrix4(umbrella.matrixWorld);
      uniforms.ribX.value.set(1, 0, 0).transformDirection(umbrella.matrixWorld).multiplyScalar(state.radius);
      uniforms.ribZ.value.set(0, 0, 1).transformDirection(umbrella.matrixWorld).multiplyScalar(state.radius);
    } else uniforms.canopy.value.w = 0;
  };
  mesh.userData.dispose = () => { geometry.dispose(); material.dispose(); };
  return mesh;
}
