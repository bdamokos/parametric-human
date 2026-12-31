import { Vector3 } from 'three';
import { contract } from '../../contract.mjs';
import { skinAtRest } from '../contact.mjs';
import { lidLine } from '../lidline.mjs';

const { max, min, exp } = Math;
const COUNT = 13, FROM = -18, STEP = 3;
const f = x => x.toFixed(5);
const clamp = x => max(0, min(1, x));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// The dark lies between the lower lid and the tear trough, the groove that runs
// from the inner corner of the eye down and outwards. It is deepest at the nose
// and fades before the outer corner. Millimetres: `x` from the pupil towards the
// temple, `d` down from the edge of the lid. The shader and the vertex colours of
// the far level read the same numbers.
const trough = x => 3.2 + 9.3 * smooth(-19, 3, x);
function shade(x, d) {
  const low = trough(x), off = d - low, groove = off / (off > 0 ? 5.5 : 4.2), along = smooth(-21, -14, x) * (1 - .35 * smooth(-10, 8, x)) * (1 - smooth(5, 20, x));
  return along * smooth(-1, 2.5, d) * (.5 * (1 - smooth(-5, 7, off)) + .5 * exp(-groove * groove) * (1 - .8 * smooth(-9, 8, x)));
}
// height of the lower lid against the pupil, in millimetres
// `circleAt`: The place under the nearer eye: across, down from the lid, and 0 for skin further back.
// `circlePuff`: The groove is a slight hollow with a faint pad above it, in metres.
const fragmentHead = /* glsl */`
uniform vec3 circleEyes[ 2 ];
uniform float circleLid[ ${COUNT} ];
uniform vec3 circleTint;
uniform float circleAmount;
float circleTrough( float x ) {
  return 3.2 + 9.3 * smoothstep( - 19.0, 3.0, x );
}
vec3 circleAt() {
  int side = vSkinPlace.x > 0.0 ? 0 : 1;
  vec3 p = ( vSkinPlace.xyz - circleEyes[ side ] ) * 1000.0;
  p.x *= side == 0 ? 1.0 : - 1.0;
  float at = clamp( ( p.x - ${f(FROM)} ) / ${f(STEP)}, 0.0, ${f(COUNT - 1.001)} );
  int i = int( at );
  float t = at - float( i ), lid = mix( circleLid[ i ], circleLid[ i + 1 ], t * t * ( 3.0 - 2.0 * t ) );
  return vec3( p.x, lid - p.y, smoothstep( - 6.0, 0.0, p.z ) * ( 1.0 - smoothstep( 24.0, 30.0, abs( p.x ) ) ) );
}
float circleShade( vec3 at ) {
  float off = at.y - circleTrough( at.x ), groove = off / ( off > 0.0 ? 5.5 : 4.2 );
  float along = smoothstep( - 21.0, - 14.0, at.x ) * ( 1.0 - 0.35 * smoothstep( - 10.0, 8.0, at.x ) ) * ( 1.0 - smoothstep( 5.0, 20.0, at.x ) );
  return at.z * along * smoothstep( - 1.0, 2.5, at.y ) * ( 0.50 * ( 1.0 - smoothstep( - 5.0, 7.0, off ) ) + 0.50 * exp( - groove * groove ) * ( 1.0 - 0.8 * smoothstep( - 9.0, 8.0, at.x ) ) );
}
float circlePuff( vec3 at ) {
  float low = circleTrough( at.x ), off = at.y - low, along = smoothstep( - 20.0, - 12.0, at.x ) * ( 1.0 - smoothstep( 2.0, 17.0, at.x ) );
  float groove = off / ( off > 0.0 ? 5.0 : 3.6 );
  return 0.001 * circleAmount * at.z * along * ( 0.45 * smoothstep( 0.0, 5.0, at.y ) * ( 1.0 - smoothstep( - 4.5, 0.5, off ) ) - 0.80 * exp( - groove * groove ) );
}
`;
// Blood pools unevenly, so the edge and the depth waver a little.
const colour = /* glsl */`
diffuseColor.rgb *= exp( - circleAmount * circleShade( circleAt() ) * ( 1.0 + 0.5 * skinPatch ) * circleTint );
`;
const surface = /* glsl */`
{
  float puff = circlePuff( circleAt() );
  vec2 rise = vec2( dFdx( puff ), dFdy( puff ) );
  normal = skinTurn( - vViewPosition, normal, rise, faceDirection );
  #ifdef SKIN_FINE
    skinSmooth = skinTurn( - vViewPosition, skinSmooth, rise, faceDirection );
  #endif
}
`;

/** What the dark under the eyes absorbs: violet where fair skin lets the vessels through, brown where pigment gathers in dark skin. */
export function circleTint(melanin) {
  const dark = smooth(.3, 1.3, melanin), violet = [.98, 1.24, .98], brown = [.80, 1.02, 1.14];
  return violet.map((v, i) => v + dark * (brown[i] - v));
}

export function darkCircles(figure, amount) {
  const { skin, meta, lod } = figure, bodies = [...new Set(lod.flat())].filter(mesh => mesh.material.name === contract.asset.materials.skin);
  const [body] = bodies, geometry = { index: body.geometry.index, userData: body.geometry.userData, attributes: skinAtRest(body.geometry) };
  const eyes = ['l', 'r'].map(side => new Vector3().fromArray(meta.eyes[side]));
  const line = lidLine({ geometry }, eyes[0], meta.eyes.radius, 1);
  if (!line) return () => {};
  const p = new Vector3(), rim = line.lower.map(row => {
    const at = new Vector3();
    for (const [i, w] of row) at.addScaledVector(p.fromBufferAttribute(geometry.attributes.position, i), w);
    return at.sub(eyes[0]).multiplyScalar(1000);
  });
  const lid = Array.from({ length: COUNT }, (_, k) => {
    const x = FROM + STEP * k, i = rim.findIndex(at => at.x > x);
    if (i <= 0) return (i ? rim.at(-1) : rim[0]).y;
    return rim[i - 1].y + (rim[i].y - rim[i - 1].y) * (x - rim[i - 1].x) / (rim[i].x - rim[i - 1].x);
  });
  const tint = circleTint(skin?.tone?.melanin ?? .3);
  skin?.extend?.({ key: 'circles', uniforms: { circleEyes: { value: eyes }, circleLid: { value: lid }, circleTint: { value: new Vector3(...tint) }, circleAmount: { value: amount } }, fragmentHead, colour, surface });
  // The coarse skin has no shader of its own and takes the colour per vertex.
  const undo = [];
  for (const mesh of bodies) {
    const { color } = mesh.geometry.attributes, { position } = skinAtRest(mesh.geometry);
    if (lod[0].includes(mesh) || !color || color.normalized) continue;
    const before = color.array.slice();
    for (let i = 0; i < color.count; i++) {
      const side = position.getX(i) > 0 ? 0 : 1, eye = eyes[side], x = 1000 * (position.getX(i) - eye.x) * (side ? -1 : 1), y = 1000 * (position.getY(i) - eye.y);
      if (Math.abs(x) > 26 || y > 5 || y < -30 || position.getZ(i) < eye.z) continue;
      const at = max(0, min(COUNT - 1.001, (x - FROM) / STEP)), k = Math.floor(at), dark = amount * shade(x, lid[k] + (at - k) * (lid[k + 1] - lid[k]) - y);
      for (let j = 0; j < 3; j++) color.setComponent(i, j, color.getComponent(i, j) * exp(-dark * tint[j]));
    }
    color.needsUpdate = true;
    undo.push(() => {
      color.array.set(before);
      color.needsUpdate = true;
    });
  }
  return () => undo.forEach(back => back());
}
