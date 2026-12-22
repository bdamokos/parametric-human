// Short series for the inner loops of the eye step. They cost a fraction of
// the library calls. On the eye their error is less than a nanometre.

// Sine up to a quarter turn.
export function sine(x) {
  const s = x * x;
  return x * (1 + s * (-1 / 6 + s * (1 / 120 + s * (-1 / 5040 + s * (1 / 362880 + s * (-1 / 39916800 + s / 6227020800))))));
}

// Angle of a direction in front of the eye, z > 0. Abramowitz & Stegun 4.4.49.
export function angle(y, z) {
  const steep = y > z || -y > z, t = steep ? z / y : y / z, s = t * t;
  const a = t * (1 + s * (-.3333314528 + s * (.1999355085 + s * (-.1420889944 + s * (.1065626393 + s * (-.0752896400 + s * (.0429096138 + s * (-.0161657367 + s * .0028662257))))))));
  return steep ? (y > 0 ? 1 : -1) * Math.PI / 2 - a : a;
}

// exp(-x) for x from 0 to 32.
export function decay(x) {
  const t = x / 32;
  let e = 1 / (1 + t * (1 + t * (1 / 2 + t * (1 / 6 + t * (1 / 24 + t * (1 / 120 + t * (1 / 720 + t * (1 / 5040 + t / 40320))))))));
  e *= e; e *= e; e *= e; e *= e;
  return e * e;
}
