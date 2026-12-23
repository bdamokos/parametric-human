import { ShaderChunk } from 'three';

// three.js softens a shadow with five samples and turns them by another angle in
// every pixel, which shows as a weave on skin and on the white of an eye. These
// samples lie the same way everywhere. Where the first five disagree, at the
// edge of a shadow, fifteen more fill the gaps between them.
const ring = (size, turn) => `( ${[0, 1, 2, 3, 4].map(k =>
  `texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( ${k}, 5, ${turn.toFixed(4)} ) * ${size.toFixed(2)} * radius, shadowCoord.z ) )`).join(' + ')} ) * 0.2`;
const dithered = /float phi = interleavedGradientNoise\( gl_FragCoord\.xy \) \* PI2;\s+shadow = \([^;]+\) \* 0\.2;/;
// The shadow of a point light takes twelve samples that all lie the same way.
const point = /float phi = interleavedGradientNoise\( gl_FragCoord\.xy \) \* PI2;(\s+shadow = 0\.0;\s+for \( int i = 0; i < )5(;[^]*?vogelDiskSample\( i, )5(, )phi( \);[^]*?)shadow \*= 0\.2;/;
const { shadowmap_pars_fragment: chunk } = ShaderChunk;
if (!dithered.test(chunk) || !point.test(chunk)) throw new Error('Soft shadows do not fit this version of three.js');

export const softShadow = chunk.replace(dithered, `shadow = ${ring(1.2, .942)};
        if ( shadow > 0.0 && shadow < 1.0 ) shadow = 0.25 * ( shadow + ${[0, 1, 2].map(i => ring(.75 + .15 * i, .314 * i)).join(' + ')} );`)
  .replace(point, '$112$212$30.942$4shadow /= 12.0;');
