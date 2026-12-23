// A full-size behind-the-ear aid with a hinged battery compartment and a
// thumbwheel. The left earlobe is the origin. All dimensions in millimetres.
import { cloth, concha, decal, lathe, relief, sampled, spline, stand } from './audio.mjs';
import { restBehindEar } from './hearing-path.mjs';
import { point as v, tau } from './kit.mjs';

const { cos, sin } = Math;
const out = v(1, 0, 0);
const umber = '#684631', bronze = '#b18668';

export function classicHousing({ top, back, layers, beside }, count, studio, textures, shell, draw) {
  // Stations along the crescent, tail to hook. The last three columns are
  // the lateral and fore-aft radii and the tilt of each oval section. Roll
  // the ends more slowly than the spine to keep the inside curve smooth.
  const path = spline([
    [-5, -38, 1.8, 0, 0, -.48],
    [-4.7, -37, 1.1, 2.8, 3.2, -.47],
    [-3.4, -34.3, -1.35, 4.1, 4.9, -.41],
    [-1.2, -29.8, -4.35, 4.55, 5.65, -.26],
    [1.7, -23.8, -5.8, 4.6, 5.75, -.03],
    [3.8, -17.5, -5.45, 4.4, 5.4, .18],
    [5.4, -11.8, -4.1, 4.05, 4.8, .38],
    [6, -7.2, -1.6, 3.4, 3.75, .59],
    [6, -4.2, .95, 2.35, 2.55, .81],
    [6, -3, 2.35, 0, 0, .91],
  ]);
  const rest = restBehindEar(t => {
    const [x, y, z, ...section] = path(t);
    return [x, top + y, back + z, ...section];
  }, layers, beside);
  const centre = t => {
    const [x, y, z] = path(t);
    return rest(t, v(x, top + y, back + z));
  };
  function surface(t, angle) {
    const [,,, width, depth, tilt] = path(t), r = depth * sin(angle), p = centre(t);
    return p.set(p.x + width * cos(angle), p.y + r * sin(tilt), p.z - r * cos(tilt));
  }
  // Mill a circular seat into the outer cheek. Concentrate the profile
  // samples around the lip so it stays round even on the low tier.
  const wheel = surface(.505, tau / 4).add(v(2.85, 0, 2.45));
  // A coarse triangle chords across the lip. Allow for that chord on low.
  const seatRadius = count(28) < 20 ? 4.1 : 3.15;
  function recessed(t, angle) {
    const u = t * 2 - 1;
    const station = .5 + .5 * u * (.5 + .5 * u * u);
    const a = angle - .78;
    const p = surface(station, angle - .58 * sin(a));
    const r = Math.hypot(p.y - wheel.y, p.z - wheel.z);
    const depth = Math.max(0, Math.min(1, (r - seatRadius) / .55));
    const floor = wheel.x - 1.28;
    if (p.x > floor) p.x = floor + (p.x - floor) * depth * depth * (3 - 2 * depth);
    return p;
  }
  shell('housing', [sampled(recessed, count(44), count(28))]);

  // Narrow seams follow the curved surface around the case.
  const seam = at => sampled((u, angle) => {
    const t = at + (u - .5) * .007;
    return centre(t).lerp(surface(t, angle), 1 + .024 * sin(u * Math.PI));
  }, 4, count(22));

  // A pivot pin across the back of the battery door. Both ends of the pin
  // remain visible in the rounded barrel.
  const split = .31, pivot = surface(split, tau / 4);
  const barrel = lathe([[0, -3], [.42, -3], [.46, -2.8], [.8, -2.8], [.9, -2.65],
    [.9, 2.65], [.8, 2.8], [.46, 2.8], [.42, 3], [0, 3]], count(12));
  draw('hinge', bronze, stand(barrel, pivot, out), .42, .38);

  // The wheel sits in the back of the case, with just its milled rim and
  // projecting cheek exposed. The teeth of the rim follow the detail tier.
  const axle = lathe([[0, -1.65], [.56, -1.65], [.56, -.88], [0, -.88]], count(12));
  const knob = lathe([[0, -1.02], [2.4, -1.02], [2.75, -.8, true], [2.75, .86, true],
    [2.4, 1.08], [0, 1.08]], count(36), .32);
  draw('controls', umber, [seam(split), ...stand(axle, wheel, out)], .08, .47);
  draw('wheel', umber, stand(knob, wheel, out), .08, .47);
  const inside = centre(.55);
  const grille = t => decal(surface, [t, .52], [.021, .32], inside, { lift: .1, sides: count(16), pitch: 1.4 });
  draw('microphones', '#584638', [grille(.69), grille(.755)], .27, .45, cloth(textures, 'perforated'));
  if (studio) {
    const centrePin = lathe([[0, 1.05], [.85, 1.05], [.8, 1.22], [.53, 1.3], [0, 1.3]], count(16));
    draw('trim', '#dfc7a6', [...stand(centrePin, wheel, out), seam(.86)], .65, .34);
  }
  return { centre, surface };
}

// A soft full-shell mould. Seat its narrow end in the measured canal
// entrance. The broad end fills the concha, sweeping back under the rim
// above and narrowing beside the tragus below.
export function earmould({ surfaces, side }, count, draw) {
  const field = relief(surfaces, side, [8, 36], [-18, 8], .5, -40);
  const seat = concha(field), floor = field.over(seat.y, seat.z);
  seat.x = Number.isFinite(floor) ? floor : -7;
  const section = spline([
    [-1.6, 0, 0, 0, 0],
    [-1.2, 0, 0, 2, 1.9],
    [.3, .3, -.25, 3, 2.75],
    [2.7, 1.6, -.95, 5.6, 4.6],
    [5.4, 3.1, -1.4, 7.3, 5.95],
    [7.6, 3.5, -1.5, 7.65, 6.25],
    [9.3, 3.65, -1.55, 6.6, 5.5],
    [10.3, 3.4, -1.65, 4.2, 3.8],
    // Round over into a small vent below the sound tube.
    [10.6, 2.45, -2.05, 2.15, 2.05],
    [10.62, 2.1, -2.2, 1, 1],
    [10.46, 2.1, -2.2, .7, .7],
    [9.6, 2.1, -2.2, .64, .64],
  ]);
  const surface = (t, angle) => {
    const [x, y, z, height, width] = section(t), u = cos(angle);
    const sweep = u * Math.min(1, Math.max(0, (width - 1) / 4));
    return seat.clone().add(v(x, y + height * u, z + width * (sin(angle) * (1 + .18 * sweep) - .36 * sweep)));
  };
  draw('earmould', '#e7bf9c', [sampled(surface, count(24), count(24))], .02, .29,
    { transparent: true, opacity: .73 });
  const recess = lathe([[0, 9.45], [.77, 9.45], [.77, 9.94], [.5, 9.85], [0, 9.8]], count(14));
  draw('vent', '#845f48', stand(recess, seat.clone().add(v(0, 2.1, -2.2)), out), .01, .61);
  return seat.add(v(9.4, 3.4, .5));
}
