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
// `skinLight`: The light that falls on skin which faces along n. It lies beside the ball, out of its shadow.
// `share`: A ray that leaves towards the plane of the skin meets it; any other goes out to the room.
// `share`: Under an overhang such as the lip the skin comes forward again below, so more rays meet it.
// `open`: The steeper the ray, the closer to the ball it lands, and there the skin lies in its shadow.
// The room is light above and dark below, where the body and the floor are.
const pars = `
uniform vec4 ballAt[${MOST}];
uniform float ballUnder;
uniform vec3 ballFront[${MOST}], ballSkin, ballDown;
varying vec3 vPiece;
varying mat3 vPieceTurn;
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
    float below = dot(back, down), away = dot(back, front);
    float share = smoothstep(0.075, -0.075, away);
    share = max(share, 0.95 * smoothstep(-0.2, 0.6, below) * ballUnder);
    float open = mix(1.0, 0.3, smoothstep(0.05, -0.85, away)) * mix(0.8, 1.0, smoothstep(-0.8, 0.2, below));
    vec3 skin = ballSkin * min(vec3(0.75), 1.15 * diffuse) * skinLight(front);
    vec3 room = metal * mix(1.0, 0.35, smoothstep(-0.15, 0.45, below));
    return mix(room, open * skin + 0.12 * metal, 0.94 * share);
  }
  return metal;
}
`;

/**
 * Let a metal mirror the skin in its balls, given as { at, front, radius } in the units of the shape.
 * `skin` is { color, down, under }: its linear colour, the way down, and whether it overhangs the
 * balls, as a lip does.
 */
export function mirrorSkin(material, balls, { color, down, under }) {
  if (!balls.length) return material;
  const all = Array.from({ length: MOST }, (_, i) => balls[i]), values = {
    ballAt: all.map(ball => ball ? new Vector4(...ball.at.toArray(), ball.radius) : new Vector4(0, 0, 0, -1)),
    ballFront: all.map(ball => ball?.front ?? new Vector3(0, 0, 1)), ballSkin: new Vector3(...color), ballDown: down, ballUnder: under ? 1 : 0,
  };
  material.onBeforeCompile = shader => {
    for (const name in values) shader.uniforms[name] = { value: values[name] };
    shader.vertexShader = insert(insert(shader.vertexShader, '#include <common>', '#include <common>' + vertex), '#include <begin_vertex>', '#include <begin_vertex>' + place);
    shader.fragmentShader = insert(insert(shader.fragmentShader, 'void main() {', pars + 'void main() {'), '#include <opaque_fragment>', 'outgoingLight = mirrored(outgoingLight, normal);\n#include <opaque_fragment>');
  };
  material.customProgramCacheKey = () => 'mirrored-skin';
  return material;
}
