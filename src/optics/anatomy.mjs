// One closed-form eye. The path tracer's glass, the live shader, the lid
// solver and the tear film all evaluate this surface, so they cannot drift
// apart. Lengths in metres, in the eye's own frame with the pupil towards +Z.
//
// The outer eye is a scleral sphere with a corneal dome of radius 7.8 mm on a
// limbus 11.5 mm across. The iris is a shallow dome behind it, 3.2 mm below
// the corneal apex at the pupil. One refraction at the keratometric index
// 1.3375 stands in for the front and back faces of the cornea.
const { cos, sin, sqrt, max, min } = Math;

export const IOR = 1.3375;
// The cornea magnifies the pupil by an eighth, seen from the front.
export const MAGNIFIED = 1.12;

export function eyeShape({ radius, irisAngle, cornea = .65 * radius }) {
  const limbus = radius * sin(irisAngle), rise = radius * cos(irisAngle);
  const offset = rise - sqrt(cornea ** 2 - limbus ** 2), apex = offset + cornea;
  const sulcus = radius / 60;
  // Depth of the iris plane at the pupil and how far it falls back at the root.
  const iris = { radius: 1.04 * limbus, depth: apex - .0032 * radius / .012, fall: .0005 * radius / .012 };

  // Distance from the centre to the surface, by cosine to the optical axis.
  const inside = radius - sulcus, edge = (inside ** 2 + offset ** 2 - cornea ** 2) / (2 * inside * offset) - 1e-9;
  const square = cornea ** 2, shift = offset ** 2;
  function reach(c) {
    if (c <= edge) return radius;
    const gap = offset * c + sqrt(max(0, square - shift * (1 - c * c))) - radius;
    const t = max(0, min(1, .5 + .5 * gap / sulcus));
    return radius + t * gap + .5 * sulcus * t * (1 - t);
  }
  return { radius, irisAngle, cornea, offset, apex, limbus, sulcus, iris, reach };
}

// The same surface for the shader. eyeA = radius, corneal radius, offset, sulcus.
// `eyeB`: iris radius, depth, fall, 1 / index
// `eyeNormal`: Outward normal, from the slope of the reach along the meridian.
export const eyeGLSL = /* glsl */`
uniform vec4 eyeA;
uniform vec4 eyeB;
float eyeReach( float c ) {
  float k = max( c, 0.0 );
  float gap = eyeA.z * k + sqrt( max( 0.0, eyeA.y * eyeA.y - eyeA.z * eyeA.z * ( 1.0 - k * k ) ) ) - eyeA.x;
  float t = clamp( 0.5 + 0.5 * gap / eyeA.w, 0.0, 1.0 );
  return eyeA.x + t * gap + 0.5 * eyeA.w * t * ( 1.0 - t );
}
vec3 eyeNormal( vec3 dir ) {
  float c = dir.z, s = sqrt( max( 1e-8, 1.0 - c * c ) ), h = 0.002;
  float slope = ( eyeReach( c - h * s ) - eyeReach( c + h * s ) ) / ( 2.0 * h );
  vec3 along = vec3( dir.xy / s * c, - s );
  return normalize( dir * eyeReach( c ) - along * slope );
}
`;

export function eyeUniforms(shape) {
  const { radius, cornea, offset, sulcus, iris } = shape;
  return { eyeA: [radius, cornea, offset, sulcus], eyeB: [iris.radius, iris.depth, iris.fall, 1 / IOR] };
}
