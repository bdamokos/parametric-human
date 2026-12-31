import { Color, Vector4 } from 'three';
import { irisTone, pigmentTone } from '../pigment.mjs';

const { PI, abs, floor, max, sin } = Math;
const smooth = (x, a, b) => {
  const t = max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Fibres run along the radius, so which side one belongs to hangs on its angle and
// hardly on how far out it is: near the border the two colours lie side by side in
// strands, and some strands change colour on their way out.
const strands = [[23, 1.9, 4, .8, .10], [41, 1.6, 7, -1.6, .08], [89, 1.3, 13, 1.9, .06]];
const fibres = (a, r) => strands.reduce((sum, [n, bend, m, drift, size]) => sum + size * sin(n * a + bend * sin(m * a) + drift * r), 0);

// One eye with another pigment. A sector keeps to the fibres of the stroma, so its
// border frays as it does in life. `sector.at` counts clockwise
// from the top, as seen by whoever faces the figure.
// `irisOther`: the eye, the middle and half the width of the sector, and 1 for a whole iris
const head = /* glsl */`
uniform vec3 irisOtherTone, irisOtherPigment;
uniform vec4 irisOther;
float irisFibres( float a, float r ) {
  return ${strands.map(([n, bend, m, drift, size]) => `${size.toFixed(2)} * sin( ${n}.0 * a + ${bend.toFixed(1)} * sin( ${m}.0 * a ) + ${drift.toFixed(1)} * r )`).join(' + ')};
}
`;
const iris = /* glsl */`
if ( float( eyeSide ) == irisOther.x ) {
  float away = abs( mod( around - irisOther.y + 3.14159265, 6.2831853 ) - 3.14159265 );
  float fray = irisFibres( around, across ) + 0.22 * ( stroma.r - 0.45 );
  float share = max( irisOther.w, 1.0 - smoothstep( - 0.17, 0.17, away - irisOther.z + fray ) );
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
  const mine = eye === 'l' ? 0 : 1, gain = 1.65 + .7 * smooth(.2126 * tone.r + .7152 * tone.g + .0722 * tone.b, .012, .065), tones = [tone.toArray(), pigment.toArray()];
  const paint = {
    key: () => [eye, irisHex, middle, half].join(),
    iris(side, { around, across, light, brown }, color) {
      if (side !== mine) return;
      const turn = (around - middle) / (2 * PI) + .5, away = abs(turn - floor(turn) - .5) * 2 * PI, fray = fibres(around, across) + .22 * (light - .45);
      const share = sector ? 1 - smooth(away - half + fray, -.17, .17) : 1;
      for (let c = 0; c < 3; c++) color[c] += share * ((tones[0][c] + brown * (tones[1][c] - tones[0][c])) * light * gain - color[c]);
    },
  };
  return { tone, layer: { key: 'other-iris', uniforms, head, iris, paint } };
}
