// The room around the person: a paper sweep without an edge, a floor that runs
// into it, the slats of a blind and the marks of the feet.
import {
  BackSide, BufferGeometry, CircleGeometry, Color, DataTexture, DoubleSide, Float32BufferAttribute, LinearFilter, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PlaneGeometry, PMREMGenerator, RedFormat, Scene, ShaderMaterial, SphereGeometry, Vector3, Vector4,
} from 'three';
import { posedPoints } from './shadows.mjs';
import { plainFill } from '../shared/fill-light.mjs';
import { edit } from '../shared/shader-edit.mjs';

export const FLOOR = 1.9; // metres from the person to where the floor has become the wall
const PRINT = 1.6, WALL = 1.5;

// The colour of the sweep at a place on the picture. A pool of light lies behind
// the person, on the side away from the lamp. `ray` leads from the camera to it.
const sweep = /* glsl */`
uniform vec3 stageBase, stageGlow, stageBounce; uniform float stageSide; uniform vec4 stageSlats, stageSlat; uniform vec3 stageMiddle, stageBack;
vec3 stageSweep( vec2 uv, vec3 ray ) {
  vec2 d = uv - vec2( 0.5 - 0.17 * stageSide, 0.60 ), b = uv - vec2( 0.5 + 0.30 * stageSide, 0.16 );
  vec3 wall = mix( stageBase, stageGlow, exp( - dot( d * d, vec2( 5.2, 3.6 ) ) ) ) + stageBounce * 0.6 * exp( - 6.0 * dot( b, b ) );
  float edge = length( uv - 0.5 );
  wall *= 1.0 - 0.32 * smoothstep( 0.32, 0.80, edge );
  if ( stageSlat.x > 0.0 ) {
    // Follow the ray to the wall and from there the light back to the slats.
    float far = dot( stageMiddle + ${WALL.toFixed(1)} * stageBack - cameraPosition, stageBack ) / max( 0.05, dot( ray, stageBack ) );
    float phase = fract( dot( cameraPosition + far * ray, stageSlats.xyz ) + stageSlats.w ), open = stageSlat.y;
    float lit = smoothstep( 0.0, 0.16, phase ) * ( 1.0 - smoothstep( open - 0.10, open + 0.06, phase ) );
    wall *= mix( 1.0, 0.62 + 0.66 * lit, stageSlat.x );
  }
  return wall;
}
`;

const quiet = object => Object.assign(object, { raycast: () => {}, frustumCulled: false });

function backdrop(uniforms) {
  return quiet(Object.assign(new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
    name: 'Studio_backdrop', uniforms, depthTest: false, depthWrite: false,
    // Directions through the four corners of the picture.
    vertexShader: `varying vec2 vUv; varying vec3 vRay;
      void main() {
        vUv = uv;
        gl_Position = vec4( position.xy, 1.0, 1.0 );
        vRay = vec3( ( position.x + projectionMatrix[ 2 ][ 0 ] ) / projectionMatrix[ 0 ][ 0 ], ( position.y + projectionMatrix[ 2 ][ 1 ] ) / projectionMatrix[ 1 ][ 1 ], -1.0 ) * mat3( viewMatrix );
      }`,
    fragmentShader: `varying vec2 vUv; varying vec3 vRay;\n${sweep}
      void main() {
        gl_FragColor = vec4( stageSweep( vUv, vRay ), 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })), { name: 'Studio_backdrop', renderOrder: -1000 }));
}

export function ground(uniforms) {
  const material = new MeshStandardMaterial({ name: 'Studio_floor', roughness: .82 });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'varying vec4 vStage; varying vec3 vFloor;\n' + edit('the studio floor', shader.vertexShader).replace('#include <project_vertex>', '#include <project_vertex>\nvStage = gl_Position; vFloor = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = '' + edit('the studio floor', plainFill(shader.fragmentShader)).replace('void main() {', `varying vec4 vStage; varying vec3 vFloor; uniform sampler2D stagePrints;\n${sweep}\nvoid main() {`)
      .replace('#include <opaque_fragment>', `
        vec2 stageAt = vFloor.xz - stageMiddle.xz;
        float print = texture2D( stagePrints, stageAt / ${PRINT.toFixed(1)} + 0.5 ).r;
        outgoingLight *= 1.0 - 0.86 * print;
        outgoingLight = mix( outgoingLight, stageSweep( 0.5 + 0.5 * vStage.xy / vStage.w, vFloor - cameraPosition ), smoothstep( 0.35, ${FLOOR.toFixed(1)}, length( stageAt ) ) );
        #include <opaque_fragment>`);
  };
  const mesh = quiet(new Mesh(new CircleGeometry(FLOOR * 1.05, 64).rotateX(-Math.PI / 2), material));
  return Object.assign(mesh, { name: 'Studio_floor', receiveShadow: true, renderOrder: -999 });
}

// Slats between the lamp and the person. Only the shadow map sees them.
const SLATS = 25; // a layer of three.js that nothing else here uses
function blind() {
  const material = new MeshBasicMaterial({ side: DoubleSide });
  const mesh = quiet(Object.assign(new Mesh(new BufferGeometry(), material), { name: 'Studio_blind', castShadow: true, visible: false }));
  mesh.layers.set(SLATS);
  return mesh;
}

/** Hang a blind of `slats` before the lamp, 1.1 m from `middle`. Returns the plane of its slats as the wall needs it, or null. */
export function hangBlind(mesh, key, middle, slats) {
  const { camera } = key.shadow;
  mesh.visible = !!slats;
  if (!slats) {
    camera.layers.disable(SLATS);
    return null;
  }
  const { pitch, open, tilt } = slats;
  if (mesh.userData.slats !== slats) {
    const half = Math.ceil(1.9 / pitch), points = [];
    for (let i = -half; i < half; i++) {
      const low = (i + open) * pitch, high = (i + 1) * pitch;
      points.push(-2, low, 0, 2, low, 0, 2, high, 0, -2, low, 0, 2, high, 0, -2, high, 0);
    }
    mesh.geometry.dispose();
    mesh.geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3));
    mesh.userData.slats = slats;
  }
  const way = new Vector3().setFromMatrixPosition(key.matrixWorld).sub(new Vector3().setFromMatrixPosition(key.target.matrixWorld)).normalize();
  mesh.position.copy(middle).addScaledVector(way, 1.1);
  mesh.lookAt(middle);
  mesh.rotateZ(tilt * Math.PI / 180);
  mesh.updateMatrixWorld();
  // With a layer of its own set, the map takes that one and layer 0.
  camera.layers.enable(0);
  camera.layers.enable(SLATS);
  const up = new Vector3(0, 1, 0).transformDirection(mesh.matrixWorld).divideScalar(pitch);
  return new Vector4(up.x, up.y, up.z, -up.dot(middle));
}

const SIZE = 256, CELLS = 32, WIDE = 24;
/**
 * Marks where something comes within 7 cm of the floor: dark and narrow under
 * a sole, wide and faint under a raised heel.
 */
export function footprints(things, middle, level, data = new Uint8Array(SIZE * SIZE)) {
  data.fill(0);
  const low = new Float32Array(CELLS * CELLS);
  for (const p of posedPoints(things, 6000)) {
    const above = Math.max(0, p.y - level - .002);
    if (above > .07) continue;
    const x = ((p.x - middle.x) / PRINT + .5) * SIZE, y = ((p.z - middle.z) / PRINT + .5) * SIZE;
    const radius = (.017 + .75 * above) / PRINT * SIZE, strength = 215 * Math.exp(-46 * above);
    const cell = Math.floor(x / SIZE * CELLS) + CELLS * Math.floor(y / SIZE * CELLS);
    if (x >= 0 && x < SIZE && y >= 0 && y < SIZE) low[cell] = Math.max(low[cell], Math.exp(-46 * above));
    for (let j = Math.max(0, Math.ceil(y - radius)); j < Math.min(SIZE, y + radius); j++) for (let i = Math.max(0, Math.ceil(x - radius)); i < Math.min(SIZE, x + radius); i++) {
      const w = Math.max(0, 1 - ((i - x) ** 2 + (j - y) ** 2) / radius ** 2), k = i + SIZE * j;
      data[k] = Math.max(data[k], strength * w * w);
    }
  }
  // The person above keeps some of the sky from the floor around the feet too.
  const near = [];
  low.forEach((on, c) => { if (on) near.push([on, (c % CELLS + .5) * SIZE / CELLS, (Math.floor(c / CELLS) + .5) * SIZE / CELLS]); });
  if (near.length) for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
    let sum = 0;
    for (const [w, x, y] of near) sum += w * Math.exp(-((i - x) ** 2 + (j - y) ** 2) / (2 * WIDE ** 2));
    const k = i + SIZE * j, edge = Math.min(1, 6 * Math.min(i, j, SIZE - 1 - i, SIZE - 1 - j) / SIZE);
    data[k] = 255 - (255 - data[k]) * (1 - .30 * edge * sum / (sum + .35 * near.length));
  }
  return data;
}

export const lampWay = (side, at = new Vector3()) => at.set(Math.sin(side), .35, Math.cos(side)).normalize();

// What shiny things mirror and what fills the shadows: the pale side of the room
// where the lamp is, the sky colour above and the floor below. `studioRoom` in
// `surfaces.mjs` is the same room for skin.
function room(renderer, { sky, wall, key }, side) {
  const scene = new Scene(), colour = c => ({ value: new Color(c) });
  const ball = new Mesh(new SphereGeometry(5, 32, 24), new ShaderMaterial({
    side: BackSide, uniforms: { top: colour(sky.top), ground: colour(sky.ground), wall: colour(wall[1]), lamp: colour(key.color), way: { value: lampWay(side) } },
    vertexShader: 'varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: `varying vec3 vAt; uniform vec3 top, ground, wall, lamp, way;
      void main() {
        vec3 d = normalize( vAt );
        vec3 c = mix( mix( ground * 0.55, wall, smoothstep( -0.35, 0.05, d.y ) ), top, smoothstep( 0.0, 0.8, d.y ) );
        gl_FragColor = vec4( c * 0.75 + lamp * 1.5 * smoothstep( 0.55, 1.0, dot( d, way ) ), 1.0 );
      }`,
  }));
  scene.add(ball);
  const maker = new PMREMGenerator(renderer), target = maker.fromScene(scene, .04);
  maker.dispose();
  ball.geometry.dispose();
  ball.material.dispose();
  return target;
}

export function buildStage(renderer) {
  const data = new Uint8Array(SIZE * SIZE), prints = new DataTexture(data, SIZE, SIZE, RedFormat);
  prints.minFilter = prints.magFilter = LinearFilter;
  const uniforms = {
    stageBase: { value: new Color() }, stageGlow: { value: new Color() }, stageBounce: { value: new Color() }, stageSide: { value: 0 },
    stageSlats: { value: new Vector4() }, stageSlat: { value: new Vector4() }, stageMiddle: { value: new Vector3() }, stageBack: { value: new Vector3() }, stagePrints: { value: prints },
  };
  const wall = backdrop(uniforms), floor = ground(uniforms), slats = blind(), rooms = new Map();
  return {
    wall, floor, slats, uniforms,
    paint(preset) {
      const [base, glow, bounce] = preset.wall, side = preset.key.angle * Math.PI / 180;
      uniforms.stageBase.value.set(base);
      uniforms.stageGlow.value.set(glow);
      uniforms.stageBounce.value.set(bounce);
      uniforms.stageSide.value = Math.sin(side);
      floor.material.color.set(preset.floor);
      if (!rooms.has(preset)) rooms.set(preset, room(renderer, preset, side));
      return rooms.get(preset).texture;
    },
    print(things, middle, level) {
      footprints(things, middle, level, data);
      prints.needsUpdate = true;
    },
    unprint() {
      data.fill(0);
      prints.needsUpdate = true;
    },
    dispose() {
      for (const target of rooms.values()) target.dispose();
      for (const mesh of [wall, floor, slats]) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      prints.dispose();
    },
  };
}
