// Coordinates are fractions of a 64 mm repeat. Thread counts, floats and
// stitch repeats all close on both edges, including the irregularities.
const { abs, cos, floor, max, PI, sin, sqrt } = Math;
const tau = PI * 2;
const frac = x => x - floor(x);
const crown = t => 1 - (2 * frac(t) - 1) ** 2;
const fade = t => t * t * (3 - 2 * t);

// Interpolate a grid with a duplicate last row and column. Rectangular
// grids give much longer changes along a yarn than across it.
export function noise(random, width, height = width) {
  const pitch = width + 1, grid = new Float32Array(pitch * (height + 1));
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) grid[pitch * j + i] = 2 * random() - 1;
    grid[pitch * j + width] = grid[pitch * j];
  }
  grid.copyWithin(pitch * height, 0, pitch);
  return (u, v) => {
    const x = u * width, y = v * height;
    const i = floor(x), j = floor(y), k = i + pitch * j;
    const a = fade(x - i), b = fade(y - j);
    return (grid[k] * (1 - a) + grid[k + 1] * a) * (1 - b)
      + (grid[k + pitch] * (1 - a) + grid[k + pitch + 1] * a) * b;
  };
}

// In basket weaves the *group* goes over or under as a unit. Each end
// still has its own dye, twist and rounded cross section. Crêpe uses
// single crossings, with opposing pairs of highly twisted yarns.
function crossing(name, { ends, picks, slub, crimp = 1 }, random) {
  const basket = name === 'hopsack', oxford = name === 'oxford', crepe = name === 'crepe';
  const bow = noise(random, 18, 12), skew = noise(random, 13, 22);
  const warp = noise(random, oxford ? 2 * ends : ends, 7), weft = noise(random, 9, picks);
  const twist = noise(random, 43, 41), pucker = noise(random, 57, 52);
  const group = basket ? 2 : 1, wobble = crepe ? .34 : oxford ? .082 : .156;
  const torque = crepe && noise(random, ends, picks);
  return (u, v, out) => {
    const tension = twist(u, v), pebble = pucker(u, v);
    // Relaxing opposed twists draws the crêpe into uneven little
    // ridges, locally rotating the crossings without losing their order.
    const torqueAtPick = torque ? torque(u, v) : 0;
    const x = u * ends + .5 + wobble * (bow(u, v) + .47 * tension) + .135 * torqueAtPick;
    const y = v * picks + .5 + wobble * (skew(u, v) - .46 * pebble) - .116 * torqueAtPick;
    const sign = (floor(x / group) + floor(y / group)) % 2 === 0 ? 1 : -1;
    // At a float's end the rising pick is visible before the warp
    // vanishes. Use the higher of the two bending yarn profiles.
    const end = oxford ? 2 * x : x;
    const warpHeight = .45 * crown(end) + .09 * crown(x / group) + sign * .272 * crown(y / group);
    const weftHeight = .45 * crown(y) + .09 * crown(y / group) - sign * .272 * crown(x / group);
    const over = warpHeight > weftHeight;
    const across = over ? end : y, along = over ? y : x;
    // Sample one centreline per thread so dye travels along a float
    // and reappears intact on the other side of a crossing.
    const strand = over ? warp(frac(floor(across) / (oxford ? 2 * ends : ends)), v)
      : weft(u, frac(floor(across) / picks));
    const hand = crepe ? (floor(across / 2) % 2 ? -1 : 1) : over ? 1 : -1;
    const ply = cos(tau * (2 * across + hand * (crepe ? 2 : 1) * along + .4 * strand + .17 * tension));
    const relief = max(warpHeight, weftHeight) - .55 + crown(across) * .063 * ply;
    const curl = crepe ? .23 * pebble + .093 * tension + .122 * torqueAtPick : 0;
    const dye = (over ? 1 : -1) * (basket ? .083 : oxford ? -.064 : .025);
    out.height = .54 + crimp * relief + .078 * strand + curl;
    out.shade = .836 + .47 * crimp * relief + slub * strand + dye + .72 * curl;
    out.tint = .023 * strand + (over ? -1 : 1) * (basket ? .043 : oxford ? .024 : .012);
    // Angle in half turns, measured from U towards increasing image row.
    out.angle = (over ? .5 : 0) + hand * (.071 + .038 * tension + .097 * torqueAtPick);
  };
}

// Stagger the long floats of satin and reverse the twill every eight
// ends for a small herringbone on the tailored tweed.
function woven(name, spec, random) {
  const { ends, picks, repeat = 2, floats = 1, slub = .04, crimp = 1 } = spec;
  const warp = noise(random, ends, 8), weft = noise(random, 9, picks);
  const bow = noise(random, 18, 12), skew = noise(random, 13, 22);
  const denim = name === 'denim', linen = name === 'linen', tweed = name === 'tweed';
  const satin = name === 'satin';
  const wobble = linen ? .29 : tweed ? .23 : satin ? .05 : .12;
  return (u, v, out) => {
    const a = warp(u, v), b = weft(u, v);
    // Sample the yarn's dye and displacement at its centre line.
    const x = u * ends + .5 + wobble * (bow(u, v) + .35 * a);
    const y = v * picks + .5 + wobble * (skew(u, v) + .35 * b);
    const phase = tweed ? abs((x + 16) % 16 - 8) : x;
    const step = floor(phase) - (satin ? 2 : 1) * floor(y);
    const over = (step % repeat + repeat) % repeat < floats;
    const across = crown(x);
    const along = crown(y);
    const strand = over ? a : b;
    const ridge = over ? across : along, under = over ? along : across;
    // Slubs are thickened lengths of flax, not checks painted over the weave.
    const knot = linen ? max(0, abs(strand) - .56) : 0;
    const twill = repeat === 4 ? cos(tau * (phase - y - (floats - 1) * .5) / 4) : 0;
    const twist = sin(tau * (over ? x + .5 * y : y - .5 * x));
    const thread = (denim ? .4 : .61) * (ridge - .67) + .17 * (under - .67)
      + (denim ? .23 : .12) * twill + .052 * twist;
    out.height = .54 + crimp * thread + .4 * knot + .065 * strand;
    out.shade = .866 + .32 * crimp * thread + slub * strand + .27 * knot;
    out.tint = .016 * strand;
    if (denim) {
      // The unbleached picks peep through the dyed warp. Leave a little
      // warm flax in the light thread and a cool cast in the dark one.
      out.shade += .26 * ((over ? 0 : 1) - (1 - floats / repeat)) + .066 * a - .117 * twill;
      out.tint += .073 * (over ? -.35 : 1);
    }
    if (tweed) {
      out.shade += (over ? .064 : -.064) + .028 * twill;
      out.tint += over ? -.032 : .032;
    }
  };
}

function knitted(name, { ends, picks, crimp = 1 }, random) {
  const pull = noise(random, 17, 15), row = noise(random, 11, picks);
  const rib = name === 'rib', pique = name === 'pique';
  const marl = name === 'cashmere' && noise(random, 15, 96);
  function leg(dx, t) {
    const lateral = dx - (.25 + .32 * t - .019 * sin(tau * t));
    const tip = max(0, abs(t) - .32);
    return max(0, 1 - (lateral / .195) ** 2 - (tip / .32) ** 2);
  }
  return (u, v, out) => {
    const tension = pull(u, v), dye = row(u, v);
    const x = u * ends + .12 * tension, y = v * picks + .1 * dye;
    // Follow two legs of a loop from the narrow foot out to the head,
    // where it turns under the next pair of legs.
    const dx = abs(frac(x) - .5), t = frac(y) - .5;
    const turn = max(0, 1 - ((.5 - dx) / .2) ** 2 - ((abs(t) - .5) / .21) ** 2);
    const loop = max(leg(dx, t), leg(dx, t > 0 ? t - 1 : t + 1), .45 * turn);
    const twist = cos(tau * (dx * 3 + y * 2));
    const wale = rib ? cos(PI * (x - .5)) : 0;
    const tuck = pique ? cos(PI * x) * cos(PI * y) : 0;
    const stitch = crimp * (.46 * (loop - .5) + .039 * twist + .18 * wale + .18 * tuck);
    out.height = .51 + stitch + .041 * tension;
    out.shade = .877 + .42 * stitch + .058 * dye + .04 * tension;
    out.tint = .011 * dye;
    if (marl) {
      const yarn = marl(u, v);
      // The plies follow each leg and turn under the next loop. The
      // opposing diagonal directions also comb the raised fibres.
      const ply = loop * cos(tau * (6 * dx - y + .33 * yarn + .2 * tension));
      out.height += .058 * ply + .056 * yarn;
      out.shade += .184 * yarn + .056 * ply + .085 * stitch;
      out.tint += .036 * yarn;
      out.angle = .5 + (frac(x) < .5 ? 1 : -1) * (.142 - .051 * cos(tau * t));
    }
  };
}

// Two nearest follicle centres. The difference in distance rounds each
// grain island and leaves a narrow valley between neighbouring islands.
function hide(name, { ends, picks }, random) {
  const points = new Float32Array(2 * ends * picks);
  for (let i = 0; i < points.length; i++) points[i] = .08 + .84 * random();
  const wrinkle = noise(random, 15, 58), fold = noise(random, 63, 23);
  const calf = name === 'calfskin';
  return (u, v, out) => {
    const a = wrinkle(u, v), b = fold(u, v);
    const x = u * ends + .56 * a, y = v * picks + .52 * b;
    const i = floor(x), j = floor(y);
    let first = 5, second = 5;
    for (let row = j - 1; row <= j + 1; row++) {
      const start = (row + picks) % picks * ends;
      for (let col = i - 1; col <= i + 1; col++) {
        const k = 2 * (start + (col + ends) % ends);
        const d = (x - col - points[k]) ** 2 + (y - row - points[k + 1]) ** 2;
        if (d < first) { second = first; first = d; }
        else if (d < second) second = d;
      }
    }
    const valley = max(0, 1 - 4.7 * (sqrt(second) - sqrt(first)));
    const pore = max(0, 1 - 66 * first);
    const grain = .16 - .41 * valley ** 2 - .18 * pore;
    const crease = .088 * a + .071 * b - .28 * max(0, -a - .62);
    out.height = .5 + (calf ? .7 : 1) * grain + crease;
    out.shade = .90 + .16 * grain + .29 * crease;
    out.tint = .022 * a;
  };
}

function brushed(random) {
  const nap = noise(random, 55, 13), pile = noise(random, 104, 89), stroke = noise(random, 23, 6);
  return (u, v, out) => {
    const direction = .68 * nap(u, v) + .32 * stroke(u, v), fuzz = pile(u, v);
    out.height = .5 + .18 * fuzz + .08 * direction;
    out.shade = .862 + .098 * fuzz + .096 * direction;
    out.tint = .023 * direction;
  };
}

export function grain(name, spec, random) {
  if (name === 'hopsack' || name === 'oxford' || name === 'crepe') return crossing(name, spec, random);
  if (name === 'suede') return brushed(random);
  if (name === 'leather' || name === 'calfskin') return hide(name, spec, random);
  if (spec.knit) return knitted(name, spec, random);
  return woven(name, spec, random);
}
