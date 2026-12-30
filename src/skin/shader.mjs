// The WebGL reader of the skin. It extends the standard material of three.js.
//
// `SKIN_FOLDS` adds the creases, freckles and moles and the moving blood.
// `SKIN_FINE` adds pores and furrows, oil, down, and light that spreads in the
// skin: red travels furthest, so it rounds off the shading of small relief and
// bleeds past the edge of a shadow (after Penner 2011 and Jimenez et al. 2015).
import { ShaderChunk } from 'three';
import { softShadow } from '../soft-shadow.mjs';
import { BLOOD, MELANIN } from './tone.mjs';
import { DEEP, DEEPER, FULL, NARROW, SOFT } from './creases.mjs';
import { COLUMNS, TARGETS } from './strain.mjs';
import { WINDOW } from './chart.mjs';
import { SUN, ZONES, zoneReader } from './zones.mjs';
import { BLOODY, PIGMENT, VEINY } from './layers.mjs';
import { GRAIN, MARKS, PATCHES, RELIEF } from './patterns.mjs';
import { ATTRIBUTES, bitsReader } from './fields.mjs';

const f = x => Number(x).toFixed(6), v3 = list => 'vec3(' + list.map(f).join() + ')';

// One vector serves the head and the hands. Vertices above the second height of `skinDivide`
// put their place in the mouth into its first three numbers, those below it what the folds of a
// hand need, and fragments go by the first height. The trunk between them has neither. The last number is
// the distance to the lips, and above 99 how bare the palms and soles are.
const site = `
uniform vec2 skinDivide;
varying vec4 vSkinSite;
`;
const vertexHead = `
${bitsReader}
${site}
uniform sampler2D skinStrain; uniform int skinTargets; uniform vec2 skinWork[${TARGETS}];
varying vec4 vSkinZone, vSkinFlow, vSkinCrease, vSkinPlace, vSkinMark, vSkinBack;
vec3 strainOf(int row, int target) {
  return texelFetch(skinStrain, ivec2(row % ${COLUMNS} * skinTargets + target, row / ${COLUMNS}), 0).xyz;
}
`;

const vertexBody = `
vSkinZone = skinZone(); vSkinFlow = skinFlow();
// The normal travels in what three vectors leave free, and the second number of vSkinMark is for how cold the skin is.
vec4 skinMarked = skinMark();
vSkinPlace = vec4(${ATTRIBUTES.place}.xyz, normal.y); vSkinMark = vec4(skinMarked.x, 0.0, skinMarked.z, normal.z);
vSkinBack = vec4(${ATTRIBUTES.back}.xyz, skinMarked.w);
vSkinSite = vec4(0.0, 0.0, 0.0, ${ATTRIBUTES.site}.z);
{
  // Sum the strain of every target that is at work on this face.
  vec3 strain = vec3(0.0);
  ivec2 rows = ivec2(floor(${ATTRIBUTES.site}.xy + 0.5));
  if (rows.x >= 0 && rows.y >= 0) for (int i = 0; i < ${TARGETS}; i++) {
    float w = skinWork[i].y;
    if (w == 0.0) break;
    int target = int(skinWork[i].x);
    strain += w * (rows.x == rows.y ? strainOf(rows.x, target) : 0.5 * (strainOf(rows.x, target) + strainOf(rows.y, target)));
  }
  vSkinCrease = vec4(skinOpen(strain.xy, vec2(${ATTRIBUTES.place}.w, ${ATTRIBUTES.back}.w)), strain.z, normal.x);
}
`;

// How far creases stand open. Pressed skin folds beyond a small give, pulled
// skin smooths out what was there.
const opening = `
uniform vec4 skinGive;
vec2 skinOpen(vec2 press, vec2 lasting) {
  vec2 fold = smoothstep(skinGive.xx, skinGive.yy, press);
  float most = 1.25 + 0.5 * skinGive.w;
  // Lines that stay for good leave room to deepen as the skin is pressed.
  return min(most + ${f(DEEPER)} * skinGive.w * fold, min(vec2(most), (1.0 + skinGive.w) * lasting * exp(-9.0 * max(vec2(0.0), -press))) + (1.0 - (0.6 - 0.35 * skinGive.w) * lasting) * skinGive.z * fold);
}
`;

const fragmentHead = `
${site}
#define vMouth vec4(vSkinPlace.y > skinDivide.x ? vSkinSite.xyz : vec3(0.0), vSkinSite.w)
varying vec4 vSkinZone, vSkinFlow, vSkinCrease, vSkinPlace, vSkinMark, vSkinBack;
uniform vec2 skinAge;
// Slopes of the creases, and above them their heights. Freckles, moles and patches, then the slopes of the grain and its pits.
uniform sampler2D skinCrease, skinPattern;
uniform vec4 skinBlood, skinLook; uniform vec3 skinSeed, skinCloud, skinRise; uniform vec2 skinShow; uniform float skinGradient;
vec3 skinSmooth; vec2 skinOil; float skinCavity, skinPit, skinPatch, skinCup, skinLost = 0.0;
// Two of the three projections along the axes, those that face the surface most.
struct SkinSides { vec2 a, b, ax, ay, bx, by, share; };
vec2 skinOnto(vec3 p, int axis) { return axis == 0 ? p.yz : axis == 1 ? p.zx : p.xy; }
// The square of the slope of a surface that climbs by this much from pixel to pixel along x and y.
float skinSteep(vec2 rise, vec3 x, vec3 y) {
  float xx = dot(x, x), xy = dot(x, y), yy = dot(y, y);
  return max(0.0, yy * rise.x * rise.x - 2.0 * xy * rise.x * rise.y + xx * rise.y * rise.y) / max(1e-22, xx * yy - xy * xy);
}
float skinAlong(vec3 p, int axis) { return axis == 0 ? p.x : axis == 1 ? p.y : p.z; }
// x and y are the ways to the pixels beside this one.
SkinSides skinSides(float repeat, vec3 offset, vec3 x, vec3 y) {
  vec3 p = vSkinPlace.xyz / repeat + offset, side = vec3(vSkinCrease.w, vSkinPlace.w, vSkinMark.w), n = abs(side);
  int first = n.x > n.y && n.x > n.z ? 0 : n.y > n.z ? 1 : 2;
  SkinSides s;
  // Opposite sides of the body see different parts of the patch.
  s.a = skinOnto(p, first) + 0.37 * sign(skinAlong(side, first));
  #ifdef SKIN_FINE
  vec3 dx = x / repeat, dy = y / repeat;
  s.ax = skinOnto(dx, first); s.ay = skinOnto(dy, first);
  int mid = 3 - first - (n.x < n.y && n.x < n.z ? 0 : n.y < n.z ? 1 : 2);
  s.b = skinOnto(p, mid) + 0.37 * sign(skinAlong(side, mid)); s.bx = skinOnto(dx, mid); s.by = skinOnto(dy, mid);
  vec2 w = pow(clamp((vec2(skinAlong(n, first), skinAlong(n, mid)) - 0.5773) / 0.4227, 0.0, 1.0), vec2(0.7));
  s.share = w.x + w.y > 0.0 ? w / (w.x + w.y) : vec2(1.0, 0.0);
  #endif
  return s;
}
// One half of the picture of creases.
vec4 skinLines(vec2 at, float part, vec2 x, vec2 y) { return textureGrad(skinCrease, vec2(at.x, 0.5 * (at.y + part)), x * vec2(1.0, 0.5), y * vec2(1.0, 0.5)); }
#ifdef SKIN_FINE
// One patch of the picture, by where it begins.
vec4 skinPiece(float from, vec2 at, vec2 x, vec2 y) {
  const vec2 part = vec2(1.0, ${f(1 / PATCHES.all)});
  return textureGrad(skinPattern, vec2(at.x, from + fract(at.y)) * part, x * part, y * part);
}
// Marks are soft spots. Two samples along a slanted pixel are enough for them, though the grain in the same picture takes eight.
vec4 skinSpot(vec2 at, vec2 x, vec2 y) {
  float wide = length(x), tall = length(y);
  return skinPiece(${f(PATCHES.marks)}, at, x * max(1.0, 0.5 * tall / max(wide, 1e-12)), y * max(1.0, 0.5 * wide / max(tall, 1e-12)));
}
#endif
// Freckles, moles, uneven pigment and uneven blood.
vec4 skinMarks(SkinSides s) {
  #ifdef SKIN_FINE
    vec4 seen = skinSpot(s.a, s.ax, s.ay) * s.share.x;
    if (s.share.y > 0.0) seen += skinSpot(s.b, s.bx, s.by) * s.share.y;
    return seen;
  #else
    // Where the side changes this reads the average of the tile, which has no marks.
    return texture(skinPattern, s.a);
  #endif
}
// Slopes add up as the square of alpha, which is the fourth power of roughness (Olano and Baker 2010).
float skinRough(float rough, float slopes) { return sqrt(sqrt(min(1.0, pow4(rough) + slopes))); }
vec3 skinTurn(vec3 at, vec3 n, vec2 rise, float side) {
  vec3 sx = dFdx(at), sy = dFdy(at), r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1) * side;
  // Inside a fold the shaded normal may lean far away from the face, and there any rise would turn the light over.
  rise *= smoothstep(0.0, 0.35, abs(det) / max(1e-20, length(cross(sx, sy))));
  return normalize(abs(det) * n - sign(det) * (rise.x * r1 + rise.y * r2));
}
`;

// Veins and marks of this person alone. 'SKIN_OWN' counts the parts of the map that have a picture.
const own = `
#ifdef SKIN_OWN
uniform sampler2DArray skinOwn; uniform vec4 skinParts[SKIN_OWN]; uniform vec3 skinVein, skinFilter;
vec4 ownColour = vec4(0.0), ownShape = vec4(0.0);
void readOwn(vec2 at, vec2 gx, vec2 gy) {
  for (int i = 0; i < SKIN_OWN; i++) {
    vec4 part = skinParts[i];
    vec2 q = (at - part.xy) * part.z;
    if (min(q.x, q.y) > 0.0 && max(q.x, q.y) < 1.0) {
      ownColour = textureGrad(skinOwn, vec3(q, float(2 * i)), gx * part.z, gy * part.z) * 2.0 - 1.00392;
      ownColour *= vec4(${f(PIGMENT)}, ${f(BLOODY)} * abs(ownColour.g), ${f(VEINY)} * abs(ownColour.b), 1.0);
      ownShape = textureGrad(skinOwn, vec3(q, float(2 * i + 1)), gx * part.z, gy * part.z) * vec4(2.0, 2.0, 1.0, 1.0) - vec4(1.00392, 1.00392, 0.0, 0.0);
      ownShape.xy *= part.w;
      return;
    }
  }
}
#endif
// Patches whose shine changes while the figure is shown. Each texel goes by the nearest.
#ifdef SKIN_SHEENS
uniform vec4 skinSheenAt[SKIN_SHEENS]; uniform vec2 skinSheens[SKIN_SHEENS]; float skinCoat = 0.0;
vec2 sheenAt(vec3 at) {
  float best = 1e6;
  vec2 found = vec2(0.0);
  for (int i = 0; i < SKIN_SHEENS; i++) {
    float d = distance(at, skinSheenAt[i].xyz) * skinSheenAt[i].w;
    if (d < best) { best = d; found = skinSheens[i]; }
  }
  return found;
}
#endif
`;

// Tendons run to the four knuckles, with hollows between them. Height
// in millimetres at a place on the back of the hand.
const hand = `
float skinHand(vec2 at) {
  float u = at.x, v = at.y, scale = 1.0 / mix(0.36, 1.0, clamp(v, 0.0, 1.0));
  float ends = smoothstep(0.02, 0.35, v) * smoothstep(0.98, 0.78, v), inside = smoothstep(-0.45, 0.1, u) * smoothstep(3.5, 2.9, u);
  float d = (u - clamp(floor(u + 0.5), 0.0, 3.0)) / (0.13 * scale);
  float tendon = exp(-d * d) * ends, hollow = (0.5 - 0.5 * cos(6.2832 * u)) * smoothstep(0.25, 0.6, v) * smoothstep(0.96, 0.72, v) * inside;
  return 1.1 * tendon - 1.6 * hollow;
}
`;

// Height (mm) and depth of the fine furrows. Each fold starts at a bend
// in the scar and runs out at a different distance along the wall.
const navel = `
vec2 skinNavel(vec2 at) {
  float phase = 6.2832 * skinSeed.z;
  vec2 p = at * vec2(1.0, 1.0 / 1.45) - vec2(0.55 * sin(phase), 0.35 * cos(phase) - 0.28);
  float r = length(p), a = atan(p.y, p.x + 0.00001);
  float winding = a + 1.1 * exp(-0.88 * r) + 0.18 * sin(2.0 * a + phase + 1.2 * r);
  float count = 3.0 + floor(2.999 * skinSeed.y);
  float fold = count * winding + phase + 0.47 * sin(3.0 * a - 0.8 * r);
  float lengthwise = smoothstep(0.1, 0.62, r) * (1.0 - smoothstep(1.15, 3.65, r + 0.56 * sin(a + phase)));
  float pinch = 1.0 - cos(fold);
  float valley = lengthwise * exp(-3.2 * pinch);
  float mound = lengthwise * (0.5 - 0.5 * cos(fold + 0.6));
  // A short, curved seam through the knot, open on one side.
  float across = p.x + 0.21 * sin(3.1 * p.y + phase) - 0.2 * p.y;
  float seam = exp(-24.0 * across * across - 1.35 * p.y * p.y);
  // A few of the pulls travel past the rim, shallower and narrower.
  float pull = 1.0 - cos(7.0 * a + 1.7 * sin(3.0 * a + phase) + 0.5 * r);
  float lip = smoothstep(2.1, 3.6, r) * exp(-5.0 * pull) * smoothstep(-0.7, 0.6, sin(4.0 * a + phase));
  return vec2(0.22 * mound - 0.19 * valley - 0.29 * seam - 0.14 * lip,
              min(1.0, 0.76 * valley + 0.94 * seam + 0.32 * lip));
}
`;

// Folds that run round the throat, from ear to ear and lowest in front. Each is
// a soft valley with a line at its bottom, deep here and faint there. Height in
// millimetres.
const throat = `
float skinRing(vec2 at, float level, float phase) {
  float d = (at.y - level - 0.045 * sin(5.3 * phase) + 0.11 * at.x * at.x - 0.03 * sin(2.7 * at.x + phase) - 0.008 * sin(8.0 * at.x + 2.3 * phase)) / 0.014;
  // Each ends somewhere on its way round, and some hardly show.
  float here = smoothstep(-0.7, 0.8, sin(2.3 * at.x + 2.9 * phase)) * (0.35 + 0.65 * fract(7.7 * phase));
  return here * (0.35 * exp(-d * d) + 0.65 * exp(-0.06 * d * d));
}
float skinThroat(vec2 at) {
  float phase = 6.0 * skinSeed.x;
  return -skinRing(at, -0.05, phase) - 0.6 * skinRing(at, 0.05, phase + 2.0) - skinRing(at, 0.18, phase + 4.0) - 0.7 * skinRing(at, 0.34, phase + 1.0);
}
`;

const pigment = `
{
  float risen = skinBlood.x * vSkinFlow.x + skinBlood.y * vSkinFlow.y, blood = -skinBlood.z * (0.55 + 0.45 * vSkinFlow.y);
  // Skin that is pulled tight loses blood, skin that is pressed together keeps it.
  blood -= clamp(0.3 * vSkinCrease.z, -0.04, 0.07) * skinBlood.w;
  vec3 placeX = dFdx(vSkinPlace.xyz), placeY = dFdy(vSkinPlace.xyz);
  SkinSides sides = skinSides(${f(MARKS)}, skinSeed, placeX, placeY);
  vec4 marks = skinMarks(sides);
  vec2 edge = 1.0 - skinShow * vec2(vSkinFlow.w, vSkinMark.x), seen = smoothstep(edge, edge + vec2(0.42, 0.4), marks.xy) * step(0.001, skinShow);
  float melanin = seen.x * skinLook.x + seen.y * skinLook.y, uneven = (marks.z - 0.5) * skinLook.z;
  blood += (marks.w - 0.5) * skinLook.w;
  skinPatch = marks.z + marks.w - 1.0;
  #ifdef SKIN_OWN
    readOwn(vMapUv, dFdx(vMapUv), dFdy(vMapUv));
    blood += ownColour.y;
    diffuseColor.rgb *= exp(-ownColour.z * skinVein - ownColour.x * skinFilter);
  #endif
  if (skinAge.x * vSkinBack.w > 0.01) {
    // Flat brown spots of 3 to 10 mm that the sun leaves. Each has its own depth
    // and an edge that frays.
    vec4 old = skinMarks(skinSides(5.0 * ${f(MARKS)}, skinSeed.zxy, placeX, placeY));
    float from = 0.68 - 0.56 * skinAge.x * vSkinBack.w, spot = old.x + 0.34 * (old.z - 0.5) + 0.10 * (marks.z - 0.5);
    melanin += (0.32 + 0.5 * marks.w) * smoothstep(0.0, 0.1, skinAge.x * vSkinBack.w) * smoothstep(from, from + 0.34, spot);
  }
  diffuseColor.rgb *= exp(-melanin * ${v3(MELANIN)} - uneven * skinCloud - blood * ${v3(BLOOD)} - risen * skinRise);
}
`;

/** Where the colours of the vertices come in, before the pigment. Their fourth number is free for a layer. */
export const TINT = 'diffuseColor.rgb *= vColor.rgb;';

/**
 * Blood that rises in some zones of the body and not in others, and in skin that the sun
 * has burnt. Other layers use the same shares and the rest of `vSkinMoist`.
 */
export const flushLayer = flush => ({
  key: 'zones', uniforms: { skinFlush: { value: flush } },
  vertexHead: zoneReader + `uniform float skinFlush[${ZONES.length + 1}]; varying vec4 vSkinMoist;\n`,
  vertexBody: `
{
  float flush = 0.0, face = zoneShare(0) + zoneShare(1);
  for (int z = 0; z < ${ZONES.length}; z++) flush += skinFlush[z] * zoneShare(z);
  // On a face the cheeks and ears fill first, and the skin round the mouth stays pale.
  flush *= mix(1.0, 0.4 + 0.45 * vSkinFlow.x + 0.35 * vSkinFlow.y, face);
  vSkinMoist = vec4(0.0, 0.0, flush + skinFlush[${ZONES.length}] * zoneShare(${SUN}), 0.0);
}
`,
  fragmentHead: 'varying vec4 vSkinMoist;\n',
  colour: `
{
  // Vessels do not open evenly: a flush comes in patches a few centimetres wide, which run together as it deepens
  // and hardly show on a face.
  vec4 patches = skinMarks(skinSides(${f(4.3 * MARKS)}, skinSeed.yzx, dFdx(vSkinPlace.xyz), dFdy(vSkinPlace.xyz)));
  float even = max(smoothstep(0.25, 0.8, vSkinMoist.z), smoothstep(0.6, 0.95, vSkinFlow.y));
  diffuseColor.rgb *= exp(-max(0.0, vSkinMoist.z) * clamp(1.0 + (2.2 - 1.6 * even) * (patches.w - 0.5) + (1.2 - 0.9 * even) * (patches.z - 0.5), 0.25, 1.8) * skinRise);
}
`,
});

const relief = `
{
  skinSmooth = normal;
  vec2 rise = vec2(0.0);
  skinCavity = skinPit = 0.0;
  vec2 face = (vMapUv - vec2(${f(WINDOW.u)}, ${f(WINDOW.v)})) / ${f(WINDOW.size)};
  vec2 gx = dFdx(vMapUv), gy = dFdy(vMapUv);
  // Neighbouring pixels are compared here, outside every branch. Inside one that a neighbour does not take there is nothing to compare with.
  vec3 placeX = dFdx(vSkinPlace.xyz), placeY = dFdy(vSkinPlace.xyz), viewX = dFdx(vViewPosition), viewY = dFdy(vViewPosition);
  vec2 backX = dFdx(vSkinBack.xy), backY = dFdy(vSkinBack.xy);
  // Millimetres of skin that a pixel covers. From far away no line is wide enough to see.
  float pixel = 1000.0 * max(length(placeX), length(placeY)), close = 1.0 - smoothstep(1.0, 1.6, pixel);
  if (close > 0.0 && max(vSkinCrease.x, vSkinCrease.y) > 0.004 && face.x > 0.0 && face.x < 1.0 && face.y > 0.0 && face.y < 1.0) {
    // A fold down the face that is hardly pressed is a wide, soft valley. Pressing makes it narrow.
    float calm = (1.0 - smoothstep(${f(NARROW[0])}, ${f(NARROW[1])}, vSkinCrease.y)) * smoothstep(0.0, 0.15, vSkinCrease.y - vSkinCrease.x)
      * smoothstep(0.054, 0.078, abs(face.y - 0.5));
    float wide = max(1.0, ${f(SOFT)} * calm / pixel) / ${f(WINDOW.size)};
    vec2 open = vSkinCrease.xy * close;
    vec4 slope = (skinLines(face, 0.0, gx * wide, gy * wide) * 2.0 - 1.004) * open.xxyy * skinGradient * vec2(1.0, 1.0 + ${f(FULL)} * calm).xxyy;
    rise += vec2(dot(slope.xy + slope.zw, gx), dot(slope.xy + slope.zw, gy));
    // A pose squeezes one triangle more than the next. The fold keeps the slope it
    // is drawn with, or it would step at every edge.
    rise *= clamp(sqrt(skinSteep(rise, placeX, placeY) / max(1e-9, skinSteep(rise, viewX, viewY))), 0.3, 1.2);
    vec2 low = (skinLines(face, 1.0, gx * wide, gy * wide).xy * 2.0 - 1.004) * open;
    // A shallow line is a little dark as well. Without that it looks like a ridge.
    float deep = max(0.0, -${f(DEEP)} * (low.x + low.y));
    skinCavity = min(1.0, 0.55 * deep + 0.4 * deep * deep);
  }
  #ifdef SKIN_OWN
    vec2 bump = vec2(dot(ownShape.xy, gx), dot(ownShape.xy, gy));
    normal = skinTurn(-vViewPosition, normal, bump, faceDirection);
  #endif
  // Positive weights above the hand chart belong to the resting belly.
  // Differentiate the height after rejoining the other fragments, as on
  // the boundary of the chart a neighbour can have zero height.
  skinCup = vSkinBack.y > 4.0 ? max(0.0, vSkinBack.z) : 0.0;
  vec2 scar = vec2(0.0);
  if (skinCup > 0.0 && close > 0.0) {
    float width = max(length(backX), length(backY));
    scar = skinNavel(vSkinBack.xy - vec2(0.0, 16.0)) * skinCup * close * (1.0 - smoothstep(0.15, 0.55, width));
    skinCavity = max(skinCavity, scar.y);
    diffuseColor.rgb *= exp(-0.12 * scar.y * ${v3(BLOOD)});
  } else if (skinCup == 0.0 && skinAge.y * vSkinBack.z > 0.01) {
    vec2 at = vSkinBack.xy;
    float here = skinHand(at);
    rise += 0.001 * skinAge.y * vSkinBack.z * vec2(skinHand(at + backX) - here, skinHand(at + backY) - here);
  }
  rise += 0.001 * vec2(dFdx(scar.x), dFdy(scar.x));
  if (vSkinBack.z < -0.01) {
    vec2 at = vSkinBack.xy;
    float here = skinThroat(at), much = 0.0010 * vSkinBack.z;
    rise -= much * vec2(skinThroat(at + backX) - here, skinThroat(at + backY) - here);
    skinCavity = max(skinCavity, 0.45 * vSkinBack.z * here);
  }
  #ifdef SKIN_FINE
    skinSmooth = skinTurn(-vViewPosition, normal, 0.55 * rise, faceDirection);
    float lost = smoothstep(0.06, 0.85, pixel);
    SkinSides sides = skinSides(${f(GRAIN)}, skinSeed.yzx, placeX, placeY);
    // Pressed skin deepens its furrows, stretched skin loses them.
    vec2 amount = vec2(vSkinZone.x * skinOil.x, vSkinZone.y * skinWet.z * (1.0 - 0.85 * skinCavity) * clamp(1.0 - 2.6 * vSkinCrease.z, 0.25, 1.3));
    #ifdef SKIN_OWN
      amount *= 1.0 - ownShape.z;
    #endif
    if (lost < 1.0) {
      // The mip levels average opposing slopes, but retain the mean pit
      // shade. Fade that too, or it ends in a dark ring at the cutoff.
      vec4 a = (skinPiece(${f(PATCHES.grain)}, sides.a, sides.ax, sides.ay) * 2.0 - 1.004) * sides.share.x;
      vec2 slope = (a.xy * amount.x + a.zw * amount.y) * ${f(GRAIN * RELIEF)}, pit = skinPiece(${f(PATCHES.pits)}, sides.a, sides.ax, sides.ay).xy * sides.share.x;
      rise += vec2(dot(slope, sides.ax), dot(slope, sides.ay));
      // Most of the skin faces one side enough to need no other.
      if (sides.share.y > 0.0) {
        vec4 b = (skinPiece(${f(PATCHES.grain)}, sides.b, sides.bx, sides.by) * 2.0 - 1.004) * sides.share.y;
        slope = (b.xy * amount.x + b.zw * amount.y) * ${f(GRAIN * RELIEF)};
        rise += vec2(dot(slope, sides.bx), dot(slope, sides.by));
        pit += skinPiece(${f(PATCHES.pits)}, sides.b, sides.bx, sides.by).xy * sides.share.y;
      }
      // Pits and furrows hold back light, the gloss first.
      skinPit = (1.0 - lost) * min(1.0, dot(pit, amount * vec2(1.0, 0.45)));
    }
    // Mean squared slopes of the pore and groove maps. Relief too small
    // for a pixel spreads the highlight instead: 0.19 mm hide half of it.
    skinLost = dot(amount * amount, vec2(0.0033, 0.0053)) * pixel * pixel / (pixel * pixel + 0.036);
  #endif
  normal = skinTurn(-vViewPosition, normal, rise, faceDirection);
}
`;

const gloss = `
{
  float oil = clamp(vSkinZone.z * skinOil.y + skinOil.y * 0.25 - 0.25 + 0.2 * skinPatch, -1.0, 1.6);
  skinCalm = skinWet.w;
  #ifdef SKIN_OWN
    oil += 2.0 * ownColour.w;
    // A scar that is stretched smooth keeps its shine on any skin.
    skinCalm *= 1.0 - smoothstep(0.15, 0.45, ownColour.w);
  #endif
  // Under much melanin nothing is as smooth as glass, the lips included.
  roughnessFactor = clamp(max(roughnessFactor, 4.9 * skinCalm) - 0.17 * oil + 0.1 * skinCavityNow + skinCalm, 0.2, 1.0);
  #ifdef SKIN_SHEENS
    vec2 sheen = ownShape.w * sheenAt(vSkinPlace.xyz);
    skinCoat = sheen.y;
    roughnessFactor = clamp(mix(roughnessFactor + sheen.x, 0.15, skinCoat * (2.0 - skinCoat)), 0.12, 1.0);
  #endif
  roughnessFactor = skinRough(roughnessFactor, skinLost);
}
`;

// Direct light. Three.js calls this once for every lamp.
const lit = `
    vec3 bent = normalize(mix(geometryNormal, skinSmooth, 0.8));
    vec3 spread = vec3(0.16, 0.055, 0.035) * (0.55 + vSkinFlow.z) * skinDown.y;
    vec3 turn = vec3(dot(bent, directLight.direction), dot(normalize(geometryNormal + bent), directLight.direction), dot(geometryNormal, directLight.direction));
    vec3 inside = max(vec3(0.0), (turn + spread) / (1.0 + spread));
    float across = max(0.0, -dot(geometryNormal, directLight.direction)), against = max(0.0, -dot(geometryViewDir, directLight.direction));
    vec3 through = vSkinFlow.z * across * (0.25 + 0.75 * against * against) * vec3(0.5, 0.055, 0.02);
    reflectedLight.directDiffuse += (inside * directLight.color + through * skinBehind) * diffuseBRDF * (1.0 - F);
    // A thin film of oil adds a second, tighter highlight.
    PhysicalMaterial film = material;
    film.roughness = max(0.2, skinRough(0.62 * sqrt(sqrt(max(0.0, pow4(material.roughness) - skinLost))), skinLost));
    reflectedLight.directSpecular += irradiance * (0.13 - skinCalm) * clamp(0.35 + vSkinZone.z + 0.35 * skinPatch, 0.0, 1.3) * BRDF_GGX(directLight.direction, geometryViewDir, geometryNormal, film);
    #ifdef SKIN_SHEENS
      film.roughness = 0.14;
      reflectedLight.directSpecular += irradiance * skinCoat * BRDF_GGX(directLight.direction, geometryViewDir, geometryNormal, film);
    #endif
    // Down stands off the skin and lights up where the eye looks along it.
    float graze = 1.0 - clamp(dot(skinSmooth, geometryViewDir), 0.0, 1.0);
    reflectedLight.directSpecular += directLight.color * vSkinZone.w * (1.0 - vSkinMark.z) * skinDown.x * graze * graze * graze * graze
      * clamp(dot(skinSmooth, directLight.direction) + 0.35, 0.0, 1.0) * vec3(1.0, 0.94, 0.87);
`;

const shadowOf = /directLight\.color \*= \( directLight\.visible && receiveShadow \) \? (getShadow\(.+?\)|getPointShadow\(.+?\)|getSunShadow\(.+?\)) : 1\.0;/g;

// An ear shades its own front, and yet light comes through it. For thin skin look
// for the shadow 8 mm nearer to the lamp, on the far side of an ear but still
// inside a head.
const behind = `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
#endif
vec3 skinBehind;
`;
const beyond = read => read.includes('vDirectionalShadowCoord') ? `(vSkinFlow.z < 0.3 ? open : ${read.replace('vDirectionalShadowCoord[ i ]',
  'vDirectionalShadowCoord[ i ] + directionalShadowMatrix[ i ] * vec4((vec4(directLight.direction, 0.0) * viewMatrix).xyz * 0.008, 0.0)')})` : 'open';

// The maps lie on one another, so they share one place in the picture. Its two numbers fill what vectors of three leave free.
const shareUV = text => text.replace('varying vec2 vMapUv;', 'varying float vMapU, vMapV;\n#define vMapUv vec2(vMapU, vMapV)').replace(/varying vec2 (v(?:Normal|Roughness|Metalness)MapUv);/g, '#define $1 vMapUv');
const placeUV = text => text.replace(/^.*v(Normal|Roughness|Metalness)MapUv = .*$/gm, '').replace(/vMapUv = (.*);/, 'vec2 onMap = $1;\n\tvMapU = onMap.x; vMapV = onMap.y;');

/**
 * Join the skin to a shader of three.js. Each of `layers` lies on top of it: `uniforms`,
 * and the text it adds as `vertexHead` and `vertexBody`, `fragmentHead`, `colour` after the
 * pigments, `surface` once normal and roughness are known, `coat` for the normal of the clear
 * coat, `light` for the finished material and `gleam` once all light is gathered.
 */
export function skinShader(shader, uniforms, fine, layers = []) {
  const parts = uniforms.skinParts?.value.length ?? 0, sheens = uniforms.skinSheenAt?.value.length ?? 0, text = name => layers.map(layer => layer[name] ?? '').join('');
  Object.assign(shader.uniforms, uniforms, ...layers.map(layer => layer.uniforms));
  const swap = (source, chunk, text) => {
    if (!source.includes(chunk)) throw new Error('The skin shader does not fit this version of three.js: ' + chunk);
    return source.replace(chunk, () => text);
  };
  let vertex = shader.vertexShader, fragment = shader.fragmentShader;
  // A graphics card may pass on no more than fifteen vectors.
  vertex = swap(swap(vertex, '#include <uv_pars_vertex>', shareUV(ShaderChunk.uv_pars_vertex)), '#include <uv_vertex>', placeUV(ShaderChunk.uv_vertex));
  fragment = swap(fragment, '#include <uv_pars_fragment>', shareUV(ShaderChunk.uv_pars_fragment));
  vertex = swap(vertex, '#include <skinning_pars_vertex>', '#include <skinning_pars_vertex>\n' + opening + vertexHead + text('vertexHead'));
  vertex = swap(vertex, '#include <begin_vertex>', '#include <begin_vertex>\n' + vertexBody + text('vertexBody'));
  fragment = swap(fragment, '#include <common>', '#include <common>\n' + (fine ? '#define SKIN_FINE\nuniform vec2 skinDown;\n' : '') + (parts ? `#define SKIN_OWN ${parts}\n` : '') + (sheens ? `#define SKIN_SHEENS ${sheens}\n` : '') + fragmentHead + own + hand + navel + throat + 'uniform vec4 skinWet; float skinCavityNow = 0.0, skinCalm = 0.0;\n' + text('fragmentHead'));
  fragment = swap(fragment, '#include <shadowmap_pars_fragment>', softShadow);
  fragment = swap(fragment, '#include <color_fragment>', TINT + '\n' + pigment + text('colour'));
  // Height comes before gloss, because creases and lost relief change it.
  fragment = swap(fragment, '#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nskinOil = skinWet.xy;\n' + relief + 'skinCavityNow = skinCavity;\n' + gloss + text('surface'));
  for (const [name, chunk] of [['coat', '#include <clearcoat_normal_fragment_maps>'], ['light', '#include <lights_physical_fragment>']]) if (text(name)) fragment = swap(fragment, chunk, chunk + '\n' + text(name));
  fragment = swap(fragment, '#include <aomap_fragment>', `#include <aomap_fragment>
{
  // Light skin loses normal relief to subsurface scatter, so keep firmer cavity shade there while easing smoothly on dark skin.
  float dark = smoothstep(0.18, 0.92, clamp(skinWet.w / 0.028, 0.0, 1.0));
  float cav = mix(0.47, 0.105, dark);
  float mark = mix(0.25, 0.070, dark);
  vec3 hidden = pow(vec3(1.0 - cav * skinCavity), vec3(0.92, 1.0, 1.02));
  // In the cup, shadow maps already tell which lamps reach the wall.
  // Keep the bounced light warm, with a higher floor under more melanin.
  float cup = vSkinMark.z * skinCup, other = vSkinMark.z - cup;
  vec3 bounce = mix(vec3(0.24, 0.19, 0.17), vec3(0.38, 0.33, 0.30), dark);
  reflectedLight.indirectDiffuse *= mix(vec3(1.0), bounce, cup);
  reflectedLight.indirectSpecular *= 1.0 - 0.86 * cup;
  hidden *= pow(vec3(1.0 - mark * other), vec3(0.95, 1.0, 1.02)) * (1.0 - 0.15 * skinPit);
  float gleam = (1.0 - mix(0.64, 0.55, dark) * skinCavity) * (1.0 - 0.6 * skinPit) * max(0.1, 1.0 - 0.9 * other) * (1.0 - 7.0 * skinCalm);
  reflectedLight.directDiffuse *= hidden; reflectedLight.indirectDiffuse *= hidden;
  reflectedLight.directSpecular *= gleam; reflectedLight.indirectSpecular *= gleam;
}` + text('gleam'));
  if (fine) {
    const diffuse = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
    fragment = swap(fragment, '#include <lights_physical_pars_fragment>', behind + swap(ShaderChunk.lights_physical_pars_fragment, diffuse, lit));
    fragment = swap(fragment, '#include <lights_fragment_begin>', ShaderChunk.lights_fragment_begin.replace(/get\w+LightInfo\(.+directLight \);/g, '$&\n      skinBehind = directLight.color;').replace(shadowOf, (_, read) => `
      if (directLight.visible && receiveShadow) {
        float open = ${read};
        skinBehind *= ${beyond(read)};
        directLight.color *= vec3(pow(open, 0.62), open, open);
      }`));
  }
  shader.vertexShader = vertex;
  shader.fragmentShader = fragment;
}
