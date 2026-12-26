// The light in a clear round brilliant. A ray from the eye goes in through the crown, is thrown
// back by the facets below and leaves through the crown again, so every facet changes as the
// stone turns. The angles are those of a well-cut stone: 34.5 degrees above the girdle and
// 41 below it. The stone has its girdle, of radius 1, at height 0 and looks along z.
import { Matrix4, Vector4 } from 'three';

const { atan, cos, PI, sin, tan } = Math;
const plane = (azimuth, tilt, from, down) => new Vector4(sin(tilt) * cos(azimuth), sin(tilt) * sin(azimuth), down * cos(tilt), from);
// Height of the table and of the girdle, as in the shape of the stone.
const TABLE = .34, GIRDLE = .03, crown = atan((TABLE - GIRDLE) / .45), main = 40.8 * PI / 180;
// The lower halves run from the girdle to where they meet the mains, a quarter of the way from the middle.
const deep = tan(main) * (1 - .25 * cos(PI / 8)), half = atan(deep / (.75 * cos(PI / 16))), PLANES = [
  new Vector4(0, 0, 1, TABLE),
  ...Array.from({ length: 8 }, (_, k) => plane(k * PI / 4, crown, sin(crown) + GIRDLE * cos(crown), 1)),
  ...Array.from({ length: 8 }, (_, k) => plane(k * PI / 4, main, sin(main), -1)),
  ...Array.from({ length: 16 }, (_, k) => plane((k + .5) * PI / 8, half, sin(half) * cos(PI / 16), -1)),
];
const UP = 9;

const vertex = `
uniform mat4 stoneFrom;
varying vec3 vStone, vStoneEye;
varying mat3 vStoneOut;
`, place = `
vStone = (stoneFrom * vec4(position, 1.0)).xyz;
vStoneEye = (stoneFrom * inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
vStoneOut = mat3(modelViewMatrix) * transpose(mat3(stoneFrom));
`;
const fragment = `
uniform vec4 stonePlanes[${PLANES.length}];
varying vec3 vStone, vStoneEye;
varying mat3 vStoneOut;
vec3 stoneSky(vec3 way, float rough) {
  #ifdef USE_ENVMAP
    return getIBLRadiance(way, way, rough);
  #else
    return ambientLightColor * RECIPROCAL_PI + 0.1;
  #endif
}
vec3 stoneLight(vec3 gloss) {
  vec3 eye = normalize(vStoneEye - vStone), n = normalize(cross(dFdx(vStone), dFdy(vStone)));
  if (dot(n, eye) < 0.0) n = -n;
  vec3 at = vStone, way = refract(-eye, n, 1.0 / 2.42), last = n;
  float kept = 1.0;
  bool free = false;
  for (int turn = 0; turn < 6 && !free; turn++) {
    float far = 1e3;
    int hit = 0;
    for (int i = 0; i < ${PLANES.length}; i++) {
      float along = dot(way, stonePlanes[i].xyz), t = (stonePlanes[i].w - dot(at, stonePlanes[i].xyz)) / along;
      if (along > 1e-4 && t > 1e-4 && t < far) { far = t; hit = i; }
    }
    at += min(far, 3.0) * way;
    last = -stonePlanes[hit].xyz;
    vec3 out1 = refract(way, last, 2.42);
    if (dot(out1, out1) > 0.0) {
      free = hit < ${UP};
      // Below, the setting throws a part of it back.
      if (!free) kept *= 0.35;
    }
    if (!free) way = reflect(way, last);
  }
  vec3 green = free ? refract(way, last, 2.42) : way, red = refract(way, last, 2.37), blue = refract(way, last, 2.48);
  if (dot(red, red) == 0.0) red = green;
  if (dot(blue, blue) == 0.0) blue = green;
  // The head of whoever looks keeps the light off, and so does the skin round the stone.
  float open = kept * mix(1.0, 0.1, smoothstep(0.9, 0.97, dot(green, eye))) * mix(0.12, 1.0, smoothstep(0.02, 0.3, green.z));
  vec3 seen = normalize(vStoneOut * green), mean = stoneSky(normalize(vStoneOut * vec3(0.0, 0.0, 1.0)), 1.0) + 1e-4, sky = stoneSky(seen, 0.08);
  float share = dot(sky, vec3(0.333)) / dot(mean, vec3(0.333));
  vec3 light = open * sky / max(share, 1e-3) * min(5.0, 0.1 + 1.5 * pow(share, 1.7));
  #if NUM_DIR_LIGHTS > 0
    vec3 seenRed = normalize(vStoneOut * red), seenBlue = normalize(vStoneOut * blue), front = normalize(vStoneOut * vec3(0.0, 0.0, 1.0));
    for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
      vec3 lamp = directionalLights[i].direction, near = vec3(dot(seenRed, lamp), dot(seen, lamp), dot(seenBlue, lamp));
      light += kept * step(0.0, dot(front, lamp)) * directionalLights[i].color * 7.0 * smoothstep(vec3(0.962), vec3(0.986), near);
    }
  #endif
  return light + 0.25 * gloss;
}
`;

/** The source of a shader with `text` in place of a chunk. */
export function insert(source, chunk, text) {
  if (!source.includes(chunk)) throw new Error('The shader of a piercing does not fit this version of three.js: ' + chunk);
  return source.replace(chunk, () => text);
}

/** Let a material show the light in a stone. `frame` is where the stone is in the shape: its middle, axes and radius. */
export function clearLight(material, frame) {
  const from = new Matrix4().copy(frame).invert();
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { stoneFrom: { value: from }, stonePlanes: { value: PLANES } });
    shader.vertexShader = insert(insert(shader.vertexShader, '#include <common>', '#include <common>' + vertex), '#include <begin_vertex>', '#include <begin_vertex>' + place);
    shader.fragmentShader = insert(insert(shader.fragmentShader, 'void main() {', fragment + 'void main() {'), '#include <opaque_fragment>', 'outgoingLight = stoneLight(totalSpecular);\n#include <opaque_fragment>');
  };
  material.customProgramCacheKey = () => 'clear-stone';
  return material;
}
