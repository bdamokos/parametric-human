// What skin is like from place to place. On the head the regions are written on
// the face map, elsewhere they follow the joints that carry the skin.
//
// Pores, oil and hair by region: Flament et al. 2015 (Clin Cosmet Investig
// Dermatol 8:85) for visible pores, Youn et al. 2002 (Skin Res Technol 8:168)
// for sebum in the T-zone, Otberg et al. 2004 (J Invest Dermatol 122:14) for
// vellus hairs. Values run from 0 to 1.
//
// Colour by region: Xiao et al. 2017 (Skin Res Technol 23:21) measured 960
// people. Forehead and cheek are equally red. The forehead is 0 to 4 L* darker.
// The back of the hand has an a* about 3 lower, the inner arm 5 lower. On African
// skin (Coetzee and Perrett 2014, J Biomed Opt 19:025004) the forehead is 5 L*
// darker, the outer arm 1 lower in a* and the inner arm 3. Lips, nose, ears,
// lids, chin, jaw and neck are set by eye.
import { Vector3 } from 'three';
import { adultForm } from '../families.mjs';
import { bell, chartAt, onHead, random, smooth } from './chart.mjs';
import { foldShade } from './creases.mjs';
import { bloodClouds, cloudy, lining, nailBed, palmar, shift } from './tone.mjs';

const { abs, hypot, max, min } = Math;
const lerp = (a, b, t) => a + (b - a) * t;

/** How far a place on the face map is below the border of the red of an adult's lower lip. */
export const underLip = (s, y) => y - .582 - .036 * max(0, 1 - (s / .072) ** 2) ** .6;

function face(s, y, light, melanin, red, { flatLips: flat, scalp: bare }, eyeTone, out) {
  const d = abs(s);
  const lids = smooth(1.15, .75, hypot((d - .111) / .042, (y - .342) / (y < .342 ? .034 : .026)));
  // The border of the red, which narrows to the corners faster than an ellipse.
  // On the upper lip it has two peaks, with the bow between them. Flat lips have none.
  const along = max(0, 1 - (d / .072) ** 2), lips = flat ? smooth(.0075, -.0035, y < .582 ? .582 - .034 * along ** .8 - y : y - .582 - .035 * along ** .6) * smooth(.076, .064, d)
    : (y < .582 ? smooth(.006, -.0045, .582 - .043 * along ** .6 + .005 * bell(d, 0, .009) - .004 * bell(d, .018, .012) - y) : smooth(.008, -.006, underLip(d, y))) * smooth(.076, .066, d);
  // On dark skin extend the mask over the baked vermilion so the upper lip stays darker
  // and the lower lip stays warm rose without dipping into beige putty.
  const span = max(0, 1 - (d / .078) ** 2), wideMouth = smooth(1.8, .4, y < .582 ? (.582 - y) / (.034 * span ** .4 + .004) : (y - .582) / (.034 * span ** .6 + .004)) * smooth(.08, .064, d);
  const dark = smooth(.5, 1.7, melanin), mouth = flat ? lips : lerp(lips, max(lips, wideMouth), dark);
  // The pigment of dark lips sits at their border and thins towards the wet edge. Beside
  // the middle the upper lip faces the floor, so it needs less to look the same.
  const flank = flat ? 0 : smooth(.024, .05, d) * smooth(.074, .06, d), brown = flat ? .14 : .05 - .12 * smooth(.552, .576, y) - .08 * flank;
  const lower = smooth(.576, .592, y), upper = 1 - lower, rim = 4 * mouth * (1 - mouth), centre = smooth(.062, .016, d);
  const nose = smooth(1.2, .7, hypot(d / .056, (y - (d > .03 ? .455 : .43)) / (y < .43 ? .11 : .042)));
  const tip = smooth(1.2, .4, hypot(d / .034, (y - .455) / .03)), wing = smooth(1.2, .4, hypot((d - .046) / .017, (y - .458) / .022));
  const cheek = bell(d, .125, .055) * bell(y, .455, .06), medial = bell(d, .075, .03) * bell(y, .43, .05);
  const forehead = smooth(.3, .26, y) * smooth(.08, .13, y) * smooth(.26, .17, d), middle = forehead * smooth(.16, .05, d);
  const chin = bell(d, 0, .05) * bell(y, .685, .035);
  const upperLip = smooth(.08, .055, d) * bell(y, .515, .025);
  const jaw = smooth(.1, .2, d) * smooth(.42, .55, y) * smooth(.92, .8, y), side = smooth(.13, .2, d) * smooth(.36, .44, y);
  const ear = smooth(1.25, .85, hypot((d - .478) / .05, (y - .375) / .085));
  const under = bell(d, .107, .036) * bell(y, .382, .016), corner = bell(d, .072, .014) * bell(y, .35, .03);
  const below = smooth(.7, .78, y), scalp = smooth(.13, .07, y) + smooth(.3, .4, d) * smooth(.34, .28, y);
  // The skin that shows between the roots has a slightly lighter tone
  // and a broader sheen, feathered into the temples and forehead.
  const crown = bare * min(1, scalp) * (1 - ear);
  const open = (1 - lids) * (1 - lips) * (1 - ear);
  Object.assign(out, {
    pores: open * min(1, .16 + .84 * nose + .72 * medial + .5 * cheek + .34 * middle + .5 * chin + .38 * upperLip - .1 * scalp),
    lines: max(.62 * lids, open * (.33 + .08 * forehead + .33 * below + .06 * side)),
    oil: open * (.95 * nose + .62 * middle + .4 * chin + .22 * medial - .2 * side - .2 * below - .55 * under - .7 * upperLip + .32 * crown) + .22 * lids - .5 * mouth * smooth(.4, .8, mouth),
    fuzz: open * (1 - .9 * nose) * min(1, .34 + .5 * jaw + .4 * side + .3 * upperLip + .12 * forehead) + .5 * ear,
    thin: .04 + .94 * ear + .5 * wing + .28 * tip + .3 * lids + .22 * lips,
    freckle: open * min(1, .25 + .9 * cheek + .9 * medial + .8 * bell(d, 0, .05) * bell(y, .42, .06) + .4 * forehead) * (1 - .8 * below) * smooth(.04, .12, y),
    mole: open * (1 - .8 * nose) * smooth(1.15, 1.6, hypot(d / .066, (y - .582) / .04)),
    blush: min(1.2, .16 + 1.05 * cheek + .5 * medial + .75 * ear + .35 * tip + .2 * forehead + .25 * chin + .15 * below),
    heat: min(1.1, .32 + .68 * cheek + .2 * forehead + .25 * nose + .5 * ear + .1 * below) * (1 - .7 * upperLip * (1 - lips)) * (1 - .4 * lids),
    melanin: ((.055 * under + .05 * corner + .035 * lids) * eyeTone + .028 * bell(y, .6, .06) * bell(d, .08, .03)) * (1 + .45 * melanin) + .03 * smooth(.16, .24, d) * smooth(.34, .28, y) - .012 * cheek + .04 * melanin * forehead
      - .035 * melanin * crown + .08 * melanin * (.5 - red) * mouth * (1 - dark)
      + dark * melanin * (mouth * (brown * upper - .04 * lower * centre + .04 * (.5 - red)) + (flat ? .03 : .04) * rim),
    blood: .1 * tip + .12 * wing + .01 * cheek + .02 * medial + .03 * forehead
      + mouth * lerp((.22 + .12 * light) * (.35 + 1.25 * red) * (flat ? 1 : 1 + .3 * lower), upper * (.10 + .16 * red) + lower * (flat ? .26 + .32 * red : .17 + .3 * red) * (.75 + .25 * centre), dark)
      + .1 * ear + .03 * chin + (.05 * under + .1 * corner + .06 * lids) * eyeTone + .03 * light * min(1, jaw + side) * (1 - below) - .02 * below,
    // Where the sun has fallen for years: temples, cheeks, the top of the forehead.
    sun: open * smooth(.04, .12, y) * min(1, .2 + .9 * smooth(.12, .22, d) * smooth(.62, .5, y) + .5 * forehead) * (1 - .9 * below) * (1 - .6 * nose),
    palm: 0,
    // Small vessels widen with the years, on the wings of the nose first. The lips pale.
    vessels: .8 * tip + wing + .5 * medial + .3 * cheek + .25 * chin + .5 * under - 3.2 * lips, shade: under + .6 * corner,
  });
}

// The nostrils of a base are shallow pits. Real ones lead on into the dark, so their insides get the shade of a deep hole.
const intoNose = (s, y) => hypot((abs(s) - .027) / .012, (y - .4798) / .01), nostril = (s, y) => smooth(1.4, .55, intoNose(s, y));
// Where they do lead up into the nose, the rim stays light, the skin behind it is dark and the end of the tube darker still.
const openNostril = (s, y) => smooth(1.25, .82, intoNose(s, y)), upNose = (s, y) => smooth(.9, .55, intoNose(s, y)), OPEN = .005;
const HOLE = [.15, .085, .075];

// Skin without a feature of its own.
const plain = { pores: .12, lines: .4, oil: -.12, fuzz: .25, thin: .04, freckle: .12, mole: .8, blush: 0, heat: .15, melanin: 0, blood: 0, palm: 0, inside: 0, sun: .02, vessels: 0, shade: 0, hole: 0, deep: 0 };

// Where the UV map of the head is cut from that of the neck: how far a vertex
// of the head is from the cut, up to `reach` metres.
const onLining = (u, v) => u > .75 && v > .86, onFace = (u, v) => onHead(u, v) && !onLining(u, v);
function cutOfNeck({ position, uv }, reach) {
  const key = i => [position.getX(i), position.getY(i), position.getZ(i)].map(x => Math.round(1e6 * x)).join();
  const heads = new Set(), cut = [];
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < position.count; i++) if (onFace(uv.getX(i), uv.getY(i))) {
    heads.add(key(i));
    low = min(low, position.getY(i));
  }
  for (let i = 0; i < position.count; i++) {
    const u = uv.getX(i), v = uv.getY(i), y = position.getY(i);
    if (y < low - 1e-6 || onHead(u, v) || onLining(u, v) || !heads.has(key(i))) continue;
    cut.push(new Vector3().fromBufferAttribute(position, i));
    high = max(high, y);
  }
  return p => p.y > high + reach ? reach : cut.reduce((near, at) => min(near, at.distanceTo(p)), reach);
}

// The nails on the UV map: centre, half width, half length and the way they
// point. The other hand is a mirror image. Where a plate covers the bed, only
// its middle is `bare` of pigment, or the light bed would show beside the plate.
const NAILS = [[.5009, .9827, .0026, .0045, -.251, -.968], [.4452, .9848, .0025, .004, .488, -.873], [.4131, .9547, .0024, .0042, -.779, .627],
  [.4078, .918, .002, .0022, -.85, -.527], [.537, .943, .0033, .004, -.695, -.719]];
const onNail = (u, v, bare) => {
  if (v < .9) return false;
  if (u > .5622) u = 1.1244 - u;
  return NAILS.some(([a, b, wide, long, x, y]) => hypot((x * (v - b) - y * (u - a)) / wide, (x * (u - a) + y * (v - b)) / long) < bare);
};

// How deep each vertex sits in a hollow narrower than about a centimetre, such
// as the groove beside the nostril, from the bend of the surface along its edges.
function* hollows({ attributes: { position, normal }, index }) {
  const at = new Map(), same = Int32Array.from({ length: position.count }, (_, i) => {
    const key = [position.getX(i), position.getY(i), position.getZ(i)].map(x => Math.round(1e6 * x)).join();
    if (!at.has(key)) at.set(key, i);
    return at.get(key);
  });
  const bend = new Float64Array(position.count), count = new Uint16Array(position.count), p = new Vector3(), q = new Vector3(), n = new Vector3();
  yield;
  function* pass(visit) {
    for (let k = 0; k < index.count; k += 3) {
      if (k % 24576 === 24573) yield;
      for (let c = 0; c < 3; c++) {
        const i = same[index.getX(k + c)], j = same[index.getX(k + (c + 1) % 3)];
        if (i !== j) visit(i, j);
      }
    }
  }
  yield* pass((i, j) => {
    p.fromBufferAttribute(position, i);
    q.fromBufferAttribute(position, j).sub(p);
    const reach = 2 / max(q.lengthSq(), 1e-8);
    bend[i] += reach * n.fromBufferAttribute(normal, i).dot(q);
    bend[j] -= reach * n.fromBufferAttribute(normal, j).dot(q);
    count[i]++;
    count[j]++;
  });
  const deep = bend.map((b, i) => count[i] ? smooth(70, 380, b / count[i]) : 0), out = deep.slice();
  yield;
  yield* pass((i, j) => {
    out[i] = max(out[i], .5 * deep[j]);
    out[j] = max(out[j], .5 * deep[i]);
  });
  return i => out[same[i]];
}

// Broad patches where a person has a little more of one pigment, several
// centimetres wide. A few waves in chance directions never repeat on a body.
function patches(next) {
  const waves = Array.from({ length: 7 }, () => {
    const up = 2 * next() - 1, turn = 2 * Math.PI * next(), out = Math.sqrt(1 - up * up), rate = 2 * Math.PI / (.035 + .055 * next());
    return [out * Math.cos(turn) * rate, up * rate, out * Math.sin(turn) * rate, 2 * Math.PI * next()];
  });
  // About a normal distribution, without its rare extremes: those read as stains.
  return p => 1.5 * Math.tanh(waves.reduce((sum, [x, y, z, phase]) => sum + Math.sin(x * p.x + y * p.y + z * p.z + phase), 0) / 2.8);
}

/**
 * Regions of every vertex, as attributes for the shader and a colour
 * factor for the tone at rest. `pigment` holds the pigments of the figure's skin,
 * and `seed` places its patches. `form` holds what a figure's
 * form says about skin. The red of flat lips stays inside their border. `uneven` is the share of older skin in the patches. Only `rich`
 * meshes shade their hollows. `folds` is how far the folds of the `neck`, of
 * the `smile` and below the corners of the `mouth` stand open, and `joints`
 * holds the place of each joint where the mesh was modelled.
 */
export function* regionFields({ mesh, skeleton, joints: at, pigment, rich, seed, lips = .5, form = adultForm.skin, uneven = 0, folds = {} }) {
  const { melanin, filter } = pigment;
  const { position, normal, uv, skinIndex, skinWeight } = mesh.geometry.attributes, n = position.count;
  const zone = new Float32Array(4 * n), flow = new Float32Array(4 * n), tone = new Float32Array(3 * n), marks = new Float32Array(3 * n), back = new Float32Array(4 * n), hollow = rich ? yield* hollows(mesh.geometry) : () => 0;
  yield;
  const names = skeleton.bones.map(b => b.name);
  // The palm faces the way the fingers close.
  const palms = Object.fromEntries(['l', 'r'].map(side => {
    const hand = at.get('hand_' + side), index = at.get('index_01_' + side), pinky = at.get('pinky_01_' + side), middle = at.get('middle_01_' + side);
    const n = index.clone().sub(pinky).cross(middle.clone().sub(hand)).normalize();
    return [side, side === 'l' ? n.negate() : n];
  }));
  // Places on the back of a hand: 0 to 3 across the knuckles from the index to
  // the little finger, 0 to 1 from the wrist to the knuckles, and how much.
  const rays = Object.fromEntries(['l', 'r'].map(side => {
    const wrist = at.get('hand_' + side), knuckles = ['index', 'middle', 'ring', 'pinky'].map(name => at.get(name + '_01_' + side));
    const along = knuckles[1].clone().add(knuckles[2]).multiplyScalar(.5).sub(wrist), length = along.length();
    along.divideScalar(length);
    const wide = knuckles[3].clone().sub(knuckles[0]);
    wide.addScaledVector(along, -wide.dot(along)).normalize();
    return [side, { wrist, along, wide, length, rows: knuckles.map(k => k.clone().sub(wrist)).map(k => [k.dot(along) / length, k.dot(wide)]) }];
  }));
  function onBack(p, side, share) {
    const { wrist, along, wide, length, rows } = rays[side], d = q.copy(p).sub(wrist), v = d.dot(along) / length, w = d.dot(wide);
    // The tendons fan out from the middle of the wrist.
    const spread = max(.25, .34 + .66 * v), places = rows.map(row => row[1] * spread);
    let k = 0;
    while (k < 2 && w > places[k + 1]) k++;
    return [k + (w - places[k]) / (places[k + 1] - places[k]), v, share];
  }
  // Places on the throat, which every base has in the same part of its UV map:
  // the angle round the neck, how far down in lengths of the neck, and how much,
  // less than nothing to tell it from a hand.
  function onThroat(u, v) {
    const turn = 23 * (u - .3805), down = (v - .07) / .13;
    return [turn, down, -folds.neck * smooth(1.7, 1, abs(turn)) * smooth(-.2, -.1, down) * smooth(.68, .5, down)];
  }
  // Little melanin lets the blood below show.
  const light = smooth(1.2, .5, melanin), cloud = cloudy(melanin), seen = bloodClouds(melanin);
  const next = random(seed), tan = patches(next), flush = patches(next);
  // Periorbital tone starts light in young adults (no makeup smudge), deepens gently with age,
  // and varies naturally from person to person.
  const eyeTone = form.eyeTone ?? min(1.35, (.4 + .65 * uneven) * (.75 + .5 * random((seed ^ 0x2f1a) >>> 0)()));
  const foldSide = .35 * (random((seed ^ 0x51c3) >>> 0)() - .5);
  const p = new Vector3(), q = new Vector3(), m = new Vector3(), r = {};
  // The lining of the mouth is an island of its own that begins between the lips.
  const parting = [];
  let inmost = -Infinity, edge = -Infinity;
  if (uv) for (let i = 0; i < n; i++) if (onHead(uv.getX(i), uv.getY(i))) {
    const [s, y] = chartAt(uv.getX(i), uv.getY(i));
    if (abs(s) < .09 && y > .565 && y < .6) parting.push(new Vector3().fromBufferAttribute(position, i));
    const far = intoNose(s, y);
    if (far < .5) inmost = max(inmost, position.getY(i));
    else if (far > .95 && far < 1.15) edge = max(edge, position.getY(i));
  }
  const open = inmost - edge > OPEN, holeAt = open ? openNostril : nostril;
  // How far the skin lies from the middle of each eye. It is closest where a lid touches the eye.
  const lidded = rich && uv ? ['eye_l', 'eye_r'].flatMap(name => at.get(name) ?? []).map(eye => {
    let least = Infinity;
    for (let i = 0; i < n; i++) least = min(least, p.fromBufferAttribute(position, i).distanceTo(eye));
    return { eye, least };
  }) : [];
  const BLEND = .03, fromNeck = uv ? cutOfNeck(mesh.geometry.attributes, BLEND) : null;
  const joints = ['index', 'middle', 'ring', 'pinky'].flatMap(f => [f + '_01', f + '_02', f + '_03']).concat('thumb_02', 'thumb_03');
  for (let i = 0; i < n; i++) {
    if (!(i % 2048)) yield;
    p.fromBufferAttribute(position, i);
    m.fromBufferAttribute(normal, i);
    const u = uv ? uv.getX(i) : 0, v = uv ? uv.getY(i) : 0;
    Object.assign(r, plain);
    let crease = 0, rim = 0, finger = 0, hand = 0, foot = 0, fore = 0, upper = 0, calf = 0, neck = 0, head = 0, chest = 0;
    for (let j = 0; j < skinWeight.itemSize; j++) {
      const w = skinWeight.getComponent(i, j), name = names[skinIndex.getComponent(i, j)];
      if (/^(thumb|index|middle|ring|pinky)_0/.test(name)) finger += w;
      else if (/^(hand|\w+_metacarpal)/.test(name)) hand += w;
      else if (/^(foot|ball)/.test(name)) foot += w;
      else if (/^lowerarm/.test(name)) fore += w;
      else if (/^(upperarm|clavicle|scapula)/.test(name)) upper += w;
      else if (/^calf/.test(name)) calf += w;
      else if (/^neck/.test(name)) neck += w;
      else if (/^(head|eye|jaw)/.test(name)) head += w;
      else if (/^spine_03/.test(name)) chest += w;
    }
    const side = p.x > 0 ? 'l' : 'r', throat = neck + head;
    const trunk = { blood: -.03 - .05 * light, pores: plain.pores + .2 * fore, lines: .4 + (.25 + .35 * (folds.neck ?? 0)) * throat, fuzz: .25 + .45 * fore + .3 * throat + .15 * upper,
      freckle: .12 + .4 * fore + .45 * upper + .3 * chest + .1 * throat, heat: .15 + .5 * throat + .35 * chest, blush: .35 * throat + .25 * chest };
    if (head + neck > .5 && uv && onFace(u, v)) {
      const [s, y] = chartAt(u, v);
      face(s, y, light, melanin, lips, form, eyeTone, r);
      if (rich && folds.smile) {
        const [smile, mouth] = foldShade(s, y);
        const side = 1 + foldSide * (s < 0 ? -1 : 1);
        // Beside the chin the skin turns up to the light, which takes from the shade there.
        const low = 1 + .8 * smooth(.545, .6, y);
        crease = 1.05 * side * max(.85 * low * folds.smile * smile, .5 * folds.mouth * mouth);
      }
      // The edges of the lids turn towards the opening. They are full of blood, and
      // the brow, the other lid and the lashes keep the light of the sky off them.
      for (const { eye, least } of lidded) {
        const far = q.copy(p).sub(eye).length(), inwards = -(q.x * m.x + 1.6 * q.y * m.y) / hypot(q.x, 1.6 * q.y);
        rim = max(rim, smooth(.0021, .0009, far - least), smooth(.0055, .0035, far - least) * smooth(.93, .65, q.dot(m) / far) * smooth(.05, .3, inwards));
      }
      r.blood += .1 * light * rim;
      r.fuzz *= 1 - rim;
      r.oil -= .4 * rim;
      crease = max(crease, 1.1 * rim);
      // Where the lips meet, the brightest skin already has the colour of the lining.
      r.inside = .7 * max(0, 1 - melanin) * bell(y, .582, .011) * smooth(.066, .056, abs(s));
      // The young keep the skin of their base there.
      if (!form.flatLips) {
        r.hole = holeAt(s, y);
        r.deep = open ? upNose(s, y) : 0;
        for (const k of ['pores', 'oil', 'fuzz', 'thin', 'blush']) r[k] *= 1 - r.hole;
      }
      // The skin of the head runs into that of the neck.
      const share = smooth(0, BLEND, fromNeck(p));
      if (share < 1) for (const k in plain) r[k] = lerp(trunk[k] ?? plain[k], r[k], share);
    } else if (head > .5 && uv && onLining(u, v)) {
      let far = Infinity;
      for (const at of parting) far = min(far, at.distanceTo(p));
      r.inside = far < Infinity ? smooth(0, .004, far) : 0;
      Object.assign(r, { pores: 0, lines: 0, oil: 0, fuzz: 0, freckle: 0, mole: 0 });
    } else {
      Object.assign(r, trunk);
      if (hand + finger + fore > .3) {
        const inner = m.dot(palms[side]), wrist = at.get('hand_' + side);
        const isHand = smooth(.25, .7, hand + finger);
        // Skin without hair or much pigment covers the palm alone. It ends softly, on the palm side of
        // both edges of the hand, and over the heel of the hand on the way to the wrist.
        const { along, length } = rays[side], down = q.copy(p).sub(wrist).dot(along) / length;
        r.palm = isHand * smooth(.02, .62, inner) * smooth(-.02, .26, down);
        const outside = isHand * (1 - r.palm);
        r.lines = lerp(lerp(r.lines, .85, outside), .3, r.palm);
        r.fuzz = lerp(r.fuzz, .25 * (1 - finger), isHand) * (1 - r.palm);
        r.pores = lerp(r.pores, .06, isHand);
        r.oil = lerp(-.15, -.4, isHand);
        r.freckle = lerp(r.freckle, .35 * (1 - .7 * finger), isHand) * (1 - r.palm);
        r.mole *= 1 - isHand;
        r.sun = max(.45 * fore * (1 - isHand) * smooth(.3, -.4, inner), isHand * (1 - r.palm) * (1 - .75 * finger));
        let knuckle = 0, tip = 0;
        if (isHand) for (const name of joints) {
          const joint = at.get(name + '_' + side);
          if (!joint) continue;
          const big = name.endsWith('_01'), reach = big ? .013 : .0085;
          knuckle = max(knuckle, smooth(1.5, .5, q.copy(p).sub(joint).length() / reach) * (big ? .8 : 1));
          if (name.endsWith('_03')) tip = max(tip, smooth(.012, .022, q.copy(p).sub(joint).length()) * smooth(.045, .03, q.length()) * finger);
        }
        knuckle *= outside;
        if (isHand) back.set(onBack(p, side, outside), 4 * i);
        r.lines = min(1, r.lines + .3 * knuckle);
        r.oil -= .25 * knuckle;
        r.melanin += knuckle * (.03 + .13 * melanin) + .03 * outside * melanin;
        r.blood += .13 * knuckle + .12 * tip;
        r.heat = max(r.heat, .3 * isHand);
        r.thin = .04 + .56 * finger;
        // Elbow: the skin over the point, on the outer side of the joint.
        const elbow = at.get('lowerarm_' + side), arm = q.copy(wrist).sub(elbow).normalize(), bend = p.clone().sub(elbow);
        const behind = -m.z, near = smooth(.042, .016, bend.length() - .02);
        const point = near * smooth(.2, .75, behind) * smooth(-.05, -.0, -abs(bend.dot(arm)) + .035);
        r.melanin += point * (.05 + .22 * melanin);
        r.blood += .1 * point;
        r.lines = min(1, r.lines + .6 * point);
        r.oil -= .45 * point;
        // Inner arms see less sun.
        const shade = (fore + upper) * (1 - isHand) * smooth(0, .6, inner);
        r.melanin -= (.03 + .06 * melanin) * shade;
        r.blood -= .05 * shade;
      }
      if (foot > .3) {
        r.palm = foot * smooth(.35, .8, -m.y) * smooth(.045, .02, p.y);
        r.mole = 0;
      }
      if (calf > .3) {
        const knee = at.get('calf_' + side), point = smooth(.065, .03, q.copy(p).sub(knee).length() - .03) * smooth(.2, .8, m.z);
        r.melanin += point * (.03 + .1 * melanin);
        r.blood += .08 * point;
        r.lines = min(1, r.lines + .4 * point);
      }
    }
    if (folds.neck && uv && head + neck + chest > .5) back.set(onThroat(u, v), 4 * i);
    let patch = (.022 + .02 * melanin) * (1 + .45 * uneven) * tan(p) * (1 - r.palm);
    r.blood += .014 * seen * (1 + 2 * uneven) * flush(p) * (1 - .5 * r.palm);
    r.blood += uneven * (.1 * r.vessels * (1 + .35 * flush(p)) + .05 * r.shade);
    r.melanin += uneven * .05 * r.shade;
    if (uv && hand + finger > .5 && onNail(u, v, rich ? .7 : 1.12)) {
      // A smooth plate over a bed that has little pigment.
      patch = 0;
      Object.assign(r, { pores: 0, lines: 0, oil: .5, fuzz: 0, freckle: 0, mole: 0, melanin: 0, blood: .06, palm: 0 });
      r.melanin = .8 * (nailBed(melanin) - melanin);
    }
    r.melanin += (palmar(melanin) - melanin) * r.palm;
    zone.set([r.pores, r.lines * (1 - .3 * r.palm), r.oil, r.fuzz], 4 * i);
    flow.set([r.blush, r.heat, r.thin, r.freckle], 4 * i);
    // Inside a nostril nothing gleams.
    marks.set([r.mole, r.palm, max(form.hollow * max(hollow(i), crease), r.hole)], 3 * i);
    back[4 * i + 3] = r.sun;
    for (let c = 0; c < 3; c++) tone[3 * i + c] = lerp(shift(r.melanin, r.blood, c, filter) * Math.exp(-patch * cloud[c]), lining(pigment, c), r.inside) * lerp(1, HOLE[c], r.hole) * (1 - .7 * r.deep);
  }
  return { zone, flow, tone, marks, back };
}
