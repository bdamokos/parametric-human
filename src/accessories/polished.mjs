// Polished balls on the skin. Metal shows what lies round it, and half of that is skin. A ray that
// the ball throws back to the skin finds it as bright as the lamps make it, less what the
// metal takes.
import { Vector3, Vector4 } from 'three';
import { insert } from './clear-stone.mjs';

const MOST = 4;
const vertex = `
varying vec3 vPiece;
varying mat3 vPieceTurn;
`, place = `
vPiece = position;
vPieceTurn = mat3(modelViewMatrix);
`;
const pars = `
uniform vec4 ballAt[${MOST}];
uniform vec3 ballFront[${MOST}], ballSkin, ballDown;
varying vec3 vPiece;
varying mat3 vPieceTurn;
// The light that falls on skin which faces along n. It lies beside the ball, out of its shadow.
vec3 skinLight(vec3 n) {
  vec3 sum = getAmbientLightIrradiance(ambientLightColor);
  #ifdef USE_ENVMAP
    sum += getIBLIrradiance(n);
  #endif
  #if NUM_HEMI_LIGHTS > 0
    for (int i = 0; i < NUM_HEMI_LIGHTS; i++) sum += getHemisphereLightIrradiance(hemisphereLights[i], n);
  #endif
  IncidentLight lamp;
  #if NUM_DIR_LIGHTS > 0
    for (int i = 0; i < NUM_DIR_LIGHTS; i++) sum += directionalLights[i].color * max(0.0, dot(n, directionalLights[i].direction));
  #endif
  #if NUM_POINT_LIGHTS > 0
    for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
      getPointLightInfo(pointLights[i], -vViewPosition, lamp);
      sum += lamp.color * max(0.0, dot(n, lamp.direction));
    }
  #endif
  #if NUM_SPOT_LIGHTS > 0
    for (int i = 0; i < NUM_SPOT_LIGHTS; i++) {
      getSpotLightInfo(spotLights[i], -vViewPosition, lamp);
      sum += lamp.color * max(0.0, dot(n, lamp.direction));
    }
  #endif
  return sum * RECIPROCAL_PI;
}
vec3 mirrored(vec3 metal, vec3 n) {
  for (int i = 0; i < ${MOST}; i++) {
    vec3 off = vPiece - ballAt[i].xyz;
    if (length(off) > 1.02 * ballAt[i].w) continue;
    vec3 front = normalize(vPieceTurn * ballFront[i]), down = normalize(vPieceTurn * ballDown), back = reflect(-normalize(vViewPosition), n);
    float below = dot(back, down), high = dot(off, ballFront[i]) / ballAt[i].w;
    // The skin fades into the room at its horizon. Below there is more of it.
    float share = max(smoothstep(0.55, -0.45, dot(back, front)), 0.95 * smoothstep(-0.2, 0.6, below));
    // Close to the ball the skin lies in its shadow, and under a lip or brow it gets less light.
    float open = mix(0.3, 1.0, smoothstep(-0.7, 0.35, high)) * mix(0.8, 1.0, smoothstep(-0.8, 0.2, below));
    vec3 skin = ballSkin * min(vec3(0.75), 1.15 * diffuse) * skinLight(front);
    // The lamps still glint on it.
    return mix(metal, open * skin + 0.12 * metal, 0.94 * share);
  }
  return metal;
}
`;

/**
 * Let a metal mirror the skin in its balls, given as { at, front, radius } in the units of the shape.
 * `skin` is { color, down }: its linear colour, and the way down.
 */
export function mirrorSkin(material, balls, { color, down }) {
  if (!balls.length) return material;
  const all = Array.from({ length: MOST }, (_, i) => balls[i]), values = {
    ballAt: all.map(ball => ball ? new Vector4(...ball.at.toArray(), ball.radius) : new Vector4(0, 0, 0, -1)),
    ballFront: all.map(ball => ball?.front ?? new Vector3(0, 0, 1)), ballSkin: new Vector3(...color), ballDown: down,
  };
  material.onBeforeCompile = shader => {
    for (const name in values) shader.uniforms[name] = { value: values[name] };
    shader.vertexShader = insert(insert(shader.vertexShader, '#include <common>', '#include <common>' + vertex), '#include <begin_vertex>', '#include <begin_vertex>' + place);
    shader.fragmentShader = insert(insert(shader.fragmentShader, 'void main() {', pars + 'void main() {'), '#include <opaque_fragment>', 'outgoingLight = mirrored(outgoingLight, normal);\n#include <opaque_fragment>');
  };
  material.customProgramCacheKey = () => 'mirrored-skin';
  return material;
}
