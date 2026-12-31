// Fingernails. Ten curved plates lie on the nail beds of the skin and move with
// the last joint of each digit. One picture holds all of them laid flat, in real
// millimetres: the living nail, polish and artwork on it, and what time has
// done to them.
import { BufferAttribute, BufferGeometry, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshPhysicalMaterial, RGBAFormat, SkinnedMesh, SRGBColorSpace, Vector2, Vector3 } from 'three';
import { attachMesh } from '../attach.mjs';
import { isAdult } from '../shared/grown.mjs';
import { createRandom, mixSeed } from '../shared/random.mjs';
import { DIGITS } from '../shared/hand-model.mjs';
import { personOf, skinTraits } from '../skin.mjs';
import { showForce } from './nail-force.mjs';
import { flatten, formOn, plateMesh, smooth } from './nail-forms.mjs';
import { wearNails } from '../shared/nail-reach.mjs';
import { describeNails, NAILS, readNails } from './nail-look.mjs';
import { layPictures } from './nail-pictures.mjs';
import { later, pixels } from '../shared/pixels.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { closeFolds, keepSeats, swellTips } from './nail-sore.mjs';
import { nailSeats } from './nails.mjs';

const { max, min, abs, exp, sin, cos, hypot, sqrt, round, floor, PI } = Math;
const clamp = x => max(0, min(1, x));
const mix = (c, to, t) => { for (let k = 0; k < 3; k++) c[k] += t * (to[k] - c[k]); };
const shown = Uint8Array.from({ length: 4096 }, (_, i) => { const x = i / 4095; return round(255 * (x <= .0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - .055)); });

// The living nail shows the blood of its bed through a clear plate, so it is a
// cooler pink than the skin round it: pale moon, pink body, a deeper band where
// the plate lets go, and an ivory free edge. A film of dry skin, the cuticle,
// grows out of the fold onto the plate. The moon is a lighter shade of the
// bed under it, so it stays quiet on dark skin.
// With the years a toenail turns `yellow`,
// and its free edge is `quiet`, closer to the skin.
function tones(skin, yellow = 0, quiet = 0) {
  const light = min(1, (.3 * skin.r + .6 * skin.g + .1 * skin.b) / .35);
  const bed = skin.clone().multiply(new Color(1.1, .9, 1)).lerp(new Color(.6, .31, .28), .15 + .35 * light);
  const free = skin.clone().lerp(new Color(.8, .7, .57), .5);
  const all = {
    bed, free,
    moon: bed.clone().lerp(new Color(.82, .68, .66), .04 + .24 * light),
    band: bed.clone().multiply(new Color(1.02, .86, .84)),
    fold: skin.clone().multiply(new Color(.62, .43, .4)),
    cuticle: skin.clone().multiply(new Color(1.12, 1.02, .98)).lerp(new Color(.8, .7, .64), .1 + .12 * light),
    // Gel of a built-up nail, and the sheer coat under a painted tip.
    gel: bed.clone().lerp(new Color(.84, .6, .55), .3 + .25 * light),
    below: free.clone().multiply(new Color(.8, .72, .66)),
  };
  if (quiet) all.free.lerp(bed, quiet);
  if (yellow) for (const name of ['bed', 'free', 'moon', 'band']) all[name].lerp(skin.clone().lerp(new Color(.62, .47, .24), .6), yellow * (name === 'free' ? .7 : .45));
  return Object.fromEntries(Object.entries(all).map(([name, color]) => [name, color.toArray()]));
}

// A thin, worn plate lets more of the skin below it through, which tells most on
// dark skin. The free edge has no skin below and is a little clear.
function seenThrough(tone, skin) {
  const light = min(1, (.3 * skin.r + .6 * skin.g + .1 * skin.b) / .35), flesh = skin.clone().multiply(new Color(1.12, .82, .78)), own = Object.fromEntries(Object.entries(tone).map(([name, colour]) => [name, colour.slice()]));
  for (const name of ['bed', 'moon', 'band', 'cuticle']) mix(own[name], flesh.toArray(), .2 + .5 * (1 - light));
  mix(own.free, own.bed, .62);
  own.shred = skin.clone().lerp(new Color(.8, .72, .64), .16 + .34 * light).toArray();
  return own;
}

// Skin without its pigment, for a nail on a white patch.
const unpigmented = (skin, { melanin, filter }) => new Color(...skin.toArray().map((x, k) => min(.9, x * exp(max(0, melanin - .15) * filter[k]))));

// The moon is large on the thumb and mostly hidden on the little finger, and no
// two free edges are the same.
const MOON = [1, .72, .66, .45, 0], GROWN = [.2, -.1, .15, 0, -.2];

// Polish flakes off in angular pieces that start at the free edge. Returns how
// far a point lies outside the nearest one, in millimetres.
function flakes(amount, form, flat, random) {
  const count = amount && round(1 + 7 * amount * (.4 + random())), list = Array.from({ length: count }, () => {
    const u = 1.9 * random() - .95, [x, y] = flat.at(u, form.rim(u)), size = (.3 + 1.3 * random() ** 2.5) * (.4 + 1.1 * amount), turn = 2 * PI * random(), n = 5 + floor(3 * random());
    const sides = Array.from({ length: n }, (_, k) => { const a = turn + 2 * PI * (k + .7 * random()) / n; return [cos(a), sin(a), size * (.55 + .6 * random())]; });
    return { x, y: y - .3 * size * random(), sides, reach: 2.2 * size };
  });
  return (X, Y) => {
    let least = 9;
    for (const { x, y, sides, reach } of list) {
      const dx = X - x, dy = Y - y;
      if (abs(dx) > reach || abs(dy) > reach) continue;
      const ragged = .07 * sin(4.7 * X + 3.1 * Y) + .05 * sin(9.1 * Y - 6.3 * X);
      let out = -9;
      for (const [a, b, r] of sides) out = max(out, dx * a + dy * b - r + ragged);
      least = min(least, out);
    }
    return least;
  };
}

// Height of a coat above the nail, `inside` millimetres from its edge.
const coat = (inside, thick, round) => inside <= 0 ? 0 : inside >= round ? thick : thick * sqrt(1 - (1 - inside / round) ** 2);
const POLISH = .07, GEL = .16, GLOSS = [.62, .36];

// Paint one nail. `write(i, j, colour, height, ridges, coat, roughness, metal)`
// takes the texels of a field of `width` by `height`, whose corner lies at
// `left` and `bottom` on the plate laid flat.
function* paintNail({ bed, form, flat, look, seed, tone, art, millimetre, digit, moon = MOON[digit], ahead = GROWN[digit] }, d, { width, height, left, bottom, texel }, write) {
  const random = createRandom(seed), { base, half, edge } = bed, { root } = form, c = [0, 0, 0], spot = [0, 0, 0, 0], place = [0, 0];
  const body = edge - base, chipped = flakes(look.chips, form, flat, random), p = [random(), random(), random(), random()].map(x => 2 * PI * x);
  const [color, tip] = [look.color, look.tip].map(hex => hex && new Color(hex).toArray()), { painted, built } = look, bare = painted ? .4 : look.gloss, torn = look.bitten || look.broken;
  const natural = u => form.natural(u) - .75 - ahead + .12 * sin(5 * u + 2 * d) + .07 * sin(13 * u + d);
  for (let j = 0; j < height; j++) {
    if (j % 32 === 31) yield;
    const Y = bottom + (j + .5) * texel, row = flat.back(Y), covered = form.hidden(row.y), beside = smooth(form.from - 1, form.from + 1, row.y);
    for (let i = 0; i < width; i++) {
      const X = left + (i + .5) * texel;
      row.find(X, place);
      const u = place[0], y = place[1], up = y - base;
      for (let k = 0; k < 3; k++) c[k] = tone.bed[k];
      // The front of the moon is a clear arc.
      const far = hypot(u / .8, up / (moon * .3 * body + .01));
      mix(c, tone.moon, min(1, 1.6 * moon) * (1 - smooth(.8, 1.1, far + .03 * sin(4 * u + d))));
      // The plate lets go of the bed in an uneven line.
      const line = natural(u);
      mix(c, tone.band, .55 * exp(-(((y - line + .9) / .8) ** 2)));
      mix(c, tone.free, smooth(line - (look.broken ? .14 : .35), line + (look.broken ? .2 : .45), y));
      // The cuticle of a bitten nail is dry and pale, and a little uneven.
      const fray = look.bitten && look.bitten * (.12 + .09 * sin(3 * u + p[0]) + .03 * sin(8 * u + p[1]));
      const grown = y - root(u), film = .55 + .1 * sin(7 * u + d) + .06 * sin(17 * u + 3 * d) + fray;
      mix(c, tone.cuticle, .75 * (1 - smooth(film - .15, film + .1, grown)));
      if (fray) mix(c, tone.shred, .45 * look.bitten * (1 - smooth(film - .4, film + .2, grown)) * (1 - smooth(.6, .9, abs(u))));
      // Millimetres from the cuticle straight across its curve, and from the sides.
      const slope = (root(u + .01) - root(u - .01)) / (.02 * half), cuticle = millimetre * grown / hypot(1, slope);
      const side = (X < 0 ? X - row.left : row.right - X) - millimetre * covered, room = side + 3 * beside;
      let h = 0, plain = 1, coated = 0, rough = GLOSS[0] - GLOSS[1] * bare, metal = 0;
      if (built) {
        const inside = min(cuticle - .25 - look.grown, room - .1), share = clamp(inside / .3);
        mix(c, tone.gel, .75 * share);
        h += coat(inside, GEL, .4);
        plain *= 1 - share;
        rough += share * (.3 - rough);
      }
      if (painted) {
        const brushed = min(cuticle - .4 - look.grown - .05 * sin(6 * u + p[0]) - .03 * sin(15 * u + p[1]), room - .16 - .03 * sin(2.1 * Y + p[2]));
        // Every day rubs a little more off the edge.
        const rubbed = look.chips ? millimetre * (form.rim(u) - y) - look.chips * (.18 + .16 * sin(9 * u + p[2]) + .1 * sin(23 * u + p[3])) : 9;
        const broken = min(chipped(X, Y), rubbed), inside = min(brushed, broken), share = clamp(min(brushed / .12, broken / texel + .5));
        if (share > 0) {
          if (color) mix(c, color, share);
          else if (tip) mix(c, tone.gel, .45 * share);
          if (tip) {
            // The smile of a painted tip follows the edge of the bed, deeper on a long nail.
            const smile = form.natural(u) + min(-.75, form.rim(0) - form.natural(0) - 1.6 / millimetre) - .06 * half * min(2, max(0, form.end - bed.tip) / 4) * (4 * u * u - 1);
            mix(c, tip, share * clamp(millimetre * (y - smile) / texel + .5));
          }
          if (art) {
            art(X, Y, spot);
            for (let k = 0; k < 3; k++) c[k] += share * (spot[k] - spot[3] * c[k]);
          }
          h += min(coat(brushed, POLISH, .22), coat(broken, POLISH, .05));
          plain *= 1 - share;
          rough += share * (GLOSS[0] - GLOSS[1] * look.gloss - rough);
          coated = share;
          // Flakes lie at all angles, so part of the light comes back from any side.
          metal = .65 * share * look.metal;
        }
      }
      if (torn) {
        // Where it broke the plate is dry and pale. On one side its upper layer has
        // come off and leaves a thinner, smoother one that catches the light.
        const short = millimetre * (form.rim(u) - y), bare = plain * look.broken * (1 - smooth(0, .3, short));
        const reach = look.broken * 1.5 * smooth(.75, .1, abs(u - .45 * sin(p[2]))) * (1 + .12 * sin(3.1 * u + p[3])), peeled = plain * look.broken * smooth(.05, .5, reach) * (1 - smooth(reach - .7, reach + .1, short));
        mix(c, tone.free, .08 * bare + .25 * look.broken * plain * smooth(.25, .05, short));
        mix(c, tone.bed, .22 * peeled);
        rough += .16 * bare - .2 * peeled;
        h -= .035 * peeled;
        // A bitten edge is a thin, pale, dry line.
        mix(c, tone.shred, .36 * look.bitten * plain * smooth(.32, .06, short + .06 * sin(17 * u + p[1])));
        for (const crack of form.cracks) {
          const down = form.rim(crack.u - .5 / half) - y, aside = millimetre * half * (u - crack.u) - .12 * crack.lean * down - .05 * sin(3 * y + p[0]), line = exp(-((aside / .075) ** 2)) * (1 - smooth(.7 * crack.long, crack.long, down));
          mix(c, tone.fold, .6 * line);
          h -= .06 * line;
        }
      }
      mix(c, tone.fold, (painted ? .35 : torn ? .3 : .6) * max(1 - smooth(-.05, .3, grown), smooth(.92, 1, abs(u)) * (1 - smooth(line, line + 1, y))));
      write(i, j, c, h, plain, painted ? coated : 1, rough, metal);
    }
  }
}

function texture(data, width, height, colour) {
  const map = new DataTexture(data, width, height, RGBAFormat);
  if (colour) map.colorSpace = SRGBColorSpace;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

// All nails side by side. The row above them is their underside.
const PAD = .6, UNDER = 1.2;
function* drawNails(nails, texel, plain) {
  let across = 0, tall = 0;
  for (const nail of nails) {
    nail.x = across;
    nail.wide = Math.ceil((nail.flat.width + 2 * PAD) / texel);
    across += nail.wide;
    tall = max(tall, nail.flat.length);
  }
  const bottom = -1.4, high = Math.ceil((tall - bottom + PAD) / texel), band = Math.ceil(UNDER / texel), W = across, H = high + band, size = W * H, sheet = {};
  function* draw() {
    const colours = new Uint8Array(4 * size), finish = plain ? null : new Uint8Array(4 * size), relief = new Uint8Array(4 * size), heights = new Float32Array(size), ridged = new Float32Array(size);
    const show = (at, c) => { for (let k = 0; k < 3; k++) colours[at + k] = shown[max(0, min(4095, round(4095 * c[k])))]; colours[at + 3] = 255; };
    for (const nail of nails) {
      const { flat, x, wide, look, tone } = nail, left = flat.left - PAD;
      yield* paintNail(nail, nail.digit, { width: wide, height: high, left, bottom, texel }, (i, j, c, h, bare, coated, rough, metal) => {
        const at = j * W + x + i;
        show(4 * at, c);
        heights[at] = h;
        ridged[at] = bare;
        if (finish) finish.set([255 * coated, 255 * rough, 255 * metal, 255], 4 * at);
      });
      yield;
      // Grime and shade gather where the finger meets the plate.
      const below = look.built ? tone.gel.map((v, k) => .6 * v + .3 * tone.below[k]) : tone.below;
      for (let j = high; j < H; j++) for (let i = 0; i < wide; i++) {
        const at = j * W + x + i;
        show(4 * at, below);
        if (finish) finish.set([0, 128, 0, 255], 4 * at);
      }
      yield;
      // Fine ridges along the plate, never quite straight or evenly spaced.
      const middle = .5 * nail.wide;
      for (let j = 0; j < H; j++) for (let i = 0; i < wide; i++) {
        const at = j * W + x + i, u = (i - middle) / middle, v = j / high;
        let s = 0;
        if (j < high && ridged[at]) for (const [f, p, w] of [[19, 2.6, .7], [31, .4, 1], [53, 1.9, .8]]) s += w * cos(f * u + p + nail.phase + .5 * sin(3 * v + p));
        const [l, r, b, t] = [i ? at - 1 : at, i + 1 < wide ? at + 1 : at, j ? at - W : at, j + 1 < high ? at + W : at];
        const dx = -.05 * (nail.ridges ?? 1) * ridged[at] * s - .5 * (heights[r] - heights[l]) / texel, dy = -.5 * (heights[t] - heights[b]) / texel, n = 127.5 / hypot(dx, dy, 1);
        relief.set([127.5 + dx * n, 127.5 + dy * n, 127.5 + n, 255], 4 * at);
      }
    }
    return [colours, relief, finish];
  }
  yield* pixels(sheet, draw, 'pictures');
  const [map, normalMap, finish] = [true, false, false].map((colour, k) => {
    if (k > 1 && plain) return null;
    const picture = texture(null, W, H, colour);
    later(picture.image, () => sheet.pictures[k]);
    return picture;
  });
  return {
    map, normalMap, finish,
    place: (nail, [X, Y], under) => [(nail.x + max(.5, min(nail.wide - .5, (X - nail.flat.left + PAD) / texel))) / W, (under ? high + .5 * band : max(.5, min(high - .5, (Y - bottom) / texel))) / H],
  };
}

const skinOf = figure => figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
function readFigure(figure, options) {
  const { seed, each } = readNails(options, skinTraits({}, personOf(figure.recipe)).seed);
  return { seed, nails: function* () { return (yield* nailSeats(skinOf(figure))).map((seat, k) => {
    const look = each[NAILS[k]], millimetre = 1e3 * seat.unit, own = mixSeed(seed, k), form = formOn(seat, look, own);
    return { ...seat, name: NAILS[k], digit: k % DIGITS.length, look, millimetre, form, flat: flatten(form, millimetre), seed: own, phase: k % DIGITS.length * 4 };
  }); } };
}

// Install on a figure in its fitted bind pose.
export function* installNails(figure, options) {
  const { seed, nails: seat } = readFigure(figure, options), body = skinOf(figure);
  if (!figure.atLeast('skin', 'mapped') || !body?.geometry.attributes.uv || !figure.bones.thumb_03_l) return {};
  const nails = yield* seat(), sore = nails.some(({ look }) => look.bitten || look.broken);
  if (sore && !Object.isFrozen(figure.reshape)) figure.reshape.push(mesh => swellTips(mesh, mesh === body ? nails : []));
  keepSeats(figure, nails);
  if (sore) closeFolds(figure);
  return yield* layPlates(figure, body, nails, { name: 'nails', described: describeNails(options, seed), reach: true });
}

// The plates of some nails as one mesh with one picture, `Human_` and `LOD0_` with
// their `name`. With `reach`, solvers learn where long ones stand out past the skin.
export function* layPlates(figure, body, nails, { name, described, reach, yellow, quiet }) {
  const looks = nails.map(({ look }) => look), fine = figure.atLeast('body', 'smooth');
  const [{ gloss }] = looks, plain = looks.every(look => !look.painted && !look.built && !look.worn && !look.bitten && !look.broken && look.gloss === gloss && look.length === looks[0].length && look.shape === looks[0].shape);
  const artful = looks.some(look => look.pictures || look.chips || look.tip || look.bitten || look.broken), texel = plain ? fine ? .1 : .16 : fine ? artful ? .05 : .07 : artful ? .08 : .12;
  const lay = layPictures(Object.fromEntries(nails.map(({ name, flat }) => [name, flat])), texel);
  for (const nail of nails) if (nail.look.pictures) nail.art = lay(nail.name, nail.look.pictures);
  const skin = body.material.color.clone().multiplyScalar(body.material.map ? figure.meta.appearance?.albedoReference ?? 1 : 1);
  yield;
  const position = [], uv = [], index = [], joint = [], reaching = [], p = new Vector3(), longest = max(...looks.map(look => look.length)), uneven = looks.some(look => look.worn || look.bitten || look.broken), cut = looks.some(look => look.shape !== 'natural');
  const grid = { across: (fine ? 21 : 13) + (uneven ? 16 : cut && fine ? 8 : 0), along: fine ? 22 : 12, free: (fine ? 4 : 2) + Math.ceil(longest / (fine ? .8 : 1.6)) };
  const { white, tone } = figure.skin ?? {}, own = tones(skin, yellow, quiet);
  let pale;
  for (const nail of nails) {
    const { bed, unit, back, form, flat } = nail, { points, places, below, index: faces } = plateMesh(bed, form, flat, grid), first = position.length / 3;
    let bare = 0;
    for (const [x, y, z] of points) {
      p.copy(bed.joint.p).addScaledVector(bed.x, x).addScaledVector(bed.y, y).addScaledVector(bed.z, z).multiplyScalar(unit).applyMatrix4(back);
      position.push(p.x, p.y, p.z);
      joint.push(bed.joint.hinge.index);
      if (white?.(p)) bare++;
    }
    // Where the skin has lost its pigment, so has the bed.
    nail.tone = bare > .5 * points.length ? pale ??= tones(unpigmented(skin, tone), yellow, quiet) : own;
    if (nail.look.bitten || nail.look.broken) nail.tone = seenThrough(nail.tone, skin);
    Object.assign(nail, { places, below });
    for (const i of faces) index.push(first + i);
    // Shorter nails stay behind the pad, whatever it touches.
    if (reach && nail.look.length >= 2) {
      const bone = body.skeleton.boneInverses[bed.joint.hinge.index].clone().multiply(body.bindMatrix), kept = [];
      // From the free edge back, one point for every millimetre and a half.
      for (const i of points.map((_, i) => i).sort((a, b) => points[b][1] - points[a][1])) {
        if (points[i][1] >= bed.tip - 1 && kept.every(k => hypot(...points[k].map((x, n) => x - points[i][n])) > 1.4)) kept.push(i);
      }
      reaching.push([nail.name, kept.flatMap(i => p.fromArray(position, 3 * (first + i)).applyMatrix4(bone).toArray())]);
    }
  }
  yield;
  // Both hands share the picture of plain nails of the same tone.
  const drawn = plain ? nails.filter((nail, k) => nails.findIndex(({ digit, tone }) => digit === nail.digit && tone === nail.tone) === k) : nails;
  const { map, normalMap, finish, place } = yield* drawNails(drawn, texel, plain);
  yield;
  for (const nail of nails) {
    const shown = plain ? drawn.find(({ digit, tone }) => digit === nail.digit && tone === nail.tone) : nail;
    nail.places.forEach((spot, i) => uv.push(...place(shown, spot, nail.below[i])));
  }
  if (reach) wearNails(figure.skeleton, Object.fromEntries(reaching));
  const count = joint.length, geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(4 * count).map((_, i) => i % 4 ? 0 : joint[i / 4]), 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array(4 * count).map((_, i) => i % 4 ? 0 : 1), 4));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const glossy = max(...looks.map(look => look.gloss)), painted = looks.some(look => look.painted);
  const material = new MeshPhysicalMaterial({
    name: 'Human_' + name, map, normalMap, ior: 1.5, clearcoat: smooth(.3, 1, glossy), clearcoatRoughness: .3 - .25 * glossy,
    ...(finish ? { roughnessMap: finish, metalnessMap: finish, clearcoatMap: finish, metalness: 1, roughness: 1, clearcoatNormalMap: normalMap, clearcoatNormalScale: new Vector2(1, 1) } : { roughness: GLOSS[0] - GLOSS[1] * gloss }),
  });
  material.userData.nails = described;
  const mesh = new SkinnedMesh(geometry, material);
  mesh.name = 'LOD0_' + name;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.userData.contact = false;
  // Light passes a third of a millimetre of keratin and comes back pink.
  mesh.userData.film = { surface: { subsurface_weight: painted ? 0 : .35, subsurface_radius: .0012, specular_ior: 1.54 } };
  attachMesh(figure, mesh, { lod: 0 });
  // Fingers press on what they hold, and the bed shows it through a clear plate.
  const press = reach && isAdult(figure) && showForce(material, nails.map(nail => {
    const { bed, form, flat, look } = nail, shown = plain ? drawn.find(({ digit, tone }) => digit === nail.digit && tone === nail.tone) : nail;
    const on = (u, y) => place(shown, flat.at(u, y), false), line = u => on(u, form.natural(u) - .75 - GROWN[nail.digit]), [middle, end] = line(0), [side, back] = line(.7);
    return { joint: bed.joint.hinge.index, bed: [on(0, form.root(0))[1], end, middle, (end - back) / (side - middle) ** 2],
      seen: look.color || look.pictures ? 0 : look.built ? .35 : look.tip ? .5 : 1 };
  }));
  let pressed = false;
  return {
    mesh, seats: nails,
    ...press && { update(entry) {
      const forces = entry?.fingerForce;
      if (!forces && !pressed) return;
      pressed = Boolean(forces);
      nails.forEach(({ name }, k) => press(k, forces?.[name.endsWith('_l') ? 'left' : 'right']?.[name.slice(0, -2)] ?? 0));
    } },
    dispose() {
      mesh.removeFromParent();
      for (const resource of [map, normalMap, finish, material, geometry]) resource?.dispose();
    },
  };
}

/**
 * The nails of a figure laid flat, for artwork drawn one to one: the size of
 * each in millimetres, its outline as [across, along] from the lower left
 * corner, and an SVG sheet of all ten with the outlines to draw in. Takes the
 * same options as the recipe field `nails`, and those of the figure without any.
 */
export function nailTemplate(figure, options = figure.recipe.nails) {
  if (!skinOf(figure) || !figure.bones.thumb_03_l) throw new TypeError('Expected a figure with modelled hands');
  const us = Array.from({ length: 61 }, (_, i) => sin(PI * (i / 60 - .5))), short = x => +x.toFixed(3);
  const nails = Object.fromEntries(finish(readFigure(figure, options).nails()).map(({ name, form, flat }) => {
    const at = (u, y) => { const [X, Y] = flat.at(u, y); return [short(X - flat.left), short(Y)]; };
    return [name, { width: short(flat.width), length: short(flat.length), outline: [...us.map(u => at(u, form.root(u))), ...us.toReversed().map(u => at(u, form.rim(u)))] }];
  }));
  let x = 5;
  const tall = max(...Object.values(nails).map(nail => nail.length)), shapes = Object.entries(nails).map(([name, { width, length, outline }]) => {
    const text = `<g id="${name}" transform="translate(${x.toFixed(2)} 5)"><rect width="${width}" height="${length}" fill="none" stroke="#bbb" stroke-width=".1"/><path d="M${outline.map(([a, b]) => `${a} ${(length - b).toFixed(3)}`).join('L')}Z" fill="none" stroke="#000" stroke-width=".1"/></g>`;
    x += width + 5;
    return text;
  });
  return { nails, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${x.toFixed(2)}mm" height="${(tall + 10).toFixed(2)}mm" viewBox="0 0 ${x.toFixed(2)} ${(tall + 10).toFixed(2)}">${shapes.join('')}</svg>` };
}
