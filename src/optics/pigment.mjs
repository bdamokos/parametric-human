import {
  DataTexture, EquirectangularReflectionMapping, HalfFloatType, LinearFilter,
  LinearMipmapLinearFilter, MathUtils, RepeatWrapping, DataUtils,
} from 'three';

const { smoothstep, lerp, clamp } = MathUtils;
const tau = 2 * Math.PI;

// Tileable angular noise. Low frequencies split the stroma into bundles,
// higher frequencies follow their bends but diverge towards the limbus.
function band(frequency) {
  const values = [];
  let seed = frequency;
  for (let i = 0; i < frequency; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    values.push(seed / 2147483648 - 1);
  }
  return u => {
    const x = (u + 1) * frequency, i = Math.floor(x);
    return lerp(values[i % frequency], values[(i + 1) % frequency], smoothstep(x - i, 0, 1));
  };
}

// A single, immutable annulus in polar coordinates. The pupil dilates by
// compressing its geometry, so pigment landmarks move with the iris tissue.
let pigment;
export function irisTexture() {
  const width = 1024, height = 192;
  if (!pigment) {
    pigment = new Uint8Array(4 * width * height);
    const [sector, fan, thread, grain, spots] = [23, 89, 307, 463, 53].map(band);
    for (let x = 0; x < width; x++) {
      const u = (x + .5) / width, phase = sector(u), group = fan(u);
      const collarette = .31 + .076 * phase + .034 * group + .016 * thread(u);
      for (let y = 0; y < height; y++) {
        const t = (y + .5) / height;
        const a = u + .0036 * phase * Math.sin(t * 5) + .0013 * group * Math.sin(t * 11);
        const strand = thread(a) + .56 * grain(a + .013 * t * group);
        const fold = Math.sin(tau * (12 * t + .5 * phase + .12 * group));
        const pit = smoothstep(spots(a), .15, .95) * Math.exp(-110 * (t - collarette - .07) ** 2);
        const fringe = Math.exp(-420 * (t - collarette) ** 2);
        const edge = (1 - .78 * smoothstep(t + .014 * strand, .82, 1)) * (.24 + .76 * smoothstep(t, 0, .12));
        const value = 255 * clamp(.54 + .10 * phase + .10 * fan(a) + .22 * strand
          + .07 * fold * smoothstep(t, .5, .76) - .39 * pit + .19 * fringe, .035, 1) * edge;
        const warmth = 1 - smoothstep(t, collarette - .03, collarette + .04);
        const i = 4 * (y * width + x);
        pigment[i] = Math.min(255, value * (1 + .21 * warmth));
        pigment[i + 1] = value * (1 - .08 * warmth);
        pigment[i + 2] = value * (1 - .38 * warmth);
        pigment[i + 3] = 255;
      }
    }
  }
  const texture = new DataTexture(pigment.slice(), width, height);
  texture.name = 'Iris fibres';
  texture.wrapS = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = texture.needsUpdate = true;
  return texture;
}

// A pair of rectangular studio lights for the reflective surfaces. This is
// an environment, so highlights move with the normal and the viewing ray.
let panels;
export function studioLight() {
  const width = 256, height = 128;
  if (!panels) {
    panels = new Uint16Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const u = (x + .5) / width, v = (y + .5) / height;
      const panel = (a, b, w, h) => 1 - smoothstep(Math.max(Math.abs(u - a) / w, Math.abs(v - b) / h), .86, 1);
      // Keep the key low enough to reach the cornea under the upper lid.
      const key = 20 * panel(.822, .545, .016, .034), fill = 4 * panel(.647, .53, .014, .042);
      const i = 4 * (y * width + x);
      panels[i] = DataUtils.toHalfFloat(key + .8 * fill);
      panels[i + 1] = DataUtils.toHalfFloat(.95 * key + .9 * fill);
      panels[i + 2] = DataUtils.toHalfFloat(.89 * key + fill);
      panels[i + 3] = DataUtils.toHalfFloat(1);
    }
  }
  const texture = new DataTexture(panels.slice(), width, height);
  texture.name = 'Eye softboxes';
  texture.type = HalfFloatType;
  texture.mapping = EquirectangularReflectionMapping;
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
