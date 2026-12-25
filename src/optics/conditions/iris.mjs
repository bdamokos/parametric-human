import { Color, Vector4 } from 'three';
import { irisTone, pigmentTone } from '../pigment.mjs';

const { PI } = Math;

// One eye with another pigment. A sector keeps to the fibres of the stroma: a
// bright fibre at the edge stays with one side and the gap beside it goes to the
// other, so the border frays as it does in life. `sector.at` counts clockwise
// from the top, as seen by whoever faces the figure.
const head = /* glsl */`
uniform vec3 irisOtherTone, irisOtherPigment;
uniform vec4 irisOther; // the eye, the middle and half the width of the sector, and 1 for a whole iris
`;
const iris = /* glsl */`
if ( float( eyeSide ) == irisOther.x ) {
  float away = abs( mod( around - irisOther.y + 3.14159265, 6.2831853 ) - 3.14159265 );
  float fray = 0.55 * ( stroma.r - 0.45 ) + 0.07 * sin( 5.0 * across + 2.0 * irisOther.y ) + 0.05 * sin( 13.0 * across );
  float share = max( irisOther.w, 1.0 - smoothstep( - 0.07, 0.07, away - irisOther.z + fray ) );
  float gain = mix( 1.65, 2.35, smoothstep( 0.012, 0.065, dot( irisOtherTone, vec3( 0.2126, 0.7152, 0.0722 ) ) ) );
  eyeIrisColor = mix( eyeIrisColor, mix( irisOtherTone, irisOtherPigment, stroma.g ) * stroma.r * gain, share );
}
`;

export function otherIris({ eye, irisHex, sector }) {
  const tone = irisTone(irisHex), pigment = pigmentTone(tone), middle = sector ? PI / 2 - sector.at * PI / 180 : 0, half = sector ? sector.width * PI / 360 : PI;
  const uniforms = {
    irisOtherTone: { value: new Color().copy(tone) }, irisOtherPigment: { value: pigment },
    irisOther: { value: new Vector4(eye === 'l' ? 0 : 1, middle, half, sector ? 0 : 1) },
  };
  return { tone, layer: { key: 'other-iris', uniforms, head, iris } };
}
