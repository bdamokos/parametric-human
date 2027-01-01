import { Color, MathUtils, Matrix4, Mesh, Quaternion, Vector3 } from 'three';
import { readAsymmetry, unevenFace } from '../asymmetry.mjs';
import { glance, releaseShared, shareGeometry } from '../geometry.mjs';
import { worldPoint, worldRotation } from '../math.mjs';
import { createLidContact } from './contact.mjs';
import { paintBrows, readBrows } from '../brows.mjs';
import { generator } from '../shared/random.mjs';
import { LID, brows, hairMaterial, lashes, plant, rootOnSkin, sweep, whiten } from './fibres.mjs';
import { lidLine, rimLines } from './lidline.mjs';
import { fitTissue } from './tissue.mjs';

const { min, max, asin, sqrt, round, PI } = Math;
const { smoothstep } = MathUtils;
const sides = ['l', 'r'], blinks = { l: 'blink_l', r: 'blink_r' };

const value = (mesh, name) => mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]] ?? 0;
const closing = (mesh, side) => value(mesh, 'blink') + value(mesh, blinks[side]);
const closure = (mesh, side) => min(1, closing(mesh, side));

// Awake and at ease, the upper lid covers a little of the iris.
const RELAXED = .035;

// The share of a blink that lowers the lid by a millimetre.
const PER_MM = .095;

// How far each upper lid rests down, with the left one `half` a millimetre
// higher and the right one as much lower. A lid that can't open any further
// leaves the rest of the difference to the other.
function restingLids(half) {
  const by = PER_MM * Math.abs(half), high = max(0, RELAXED - by), low = high + 2 * by;
  return half > 0 ? [high, low] : [low, high];
}

// The upper lid travels with the cornea. Pose inputs are absolute: the bridge
// restores the expression frame first, so repeated calls cannot add up.
function follow(mesh, pitch, resting) {
  const set = (name, amount) => {
    const index = mesh.morphTargetDictionary[name];
    if (index !== undefined) mesh.morphTargetInfluences[index] = amount;
  };
  const raised = value(mesh, 'expr_upper_lid_raise');
  const open = 1 - max(...sides.map(side => closure(mesh, side)));
  const upward = max(0, -.5 * (pitch[0] + pitch[1]) / 25);
  set('expr_upper_lid_raise', raised + .8 * min(1, upward) * open * (1 - raised));
  sides.forEach((side, e) => {
    const down = max(0, pitch[e] / 30), key = blinks[side];
    set(key, value(mesh, key) + (resting[e] * (1 - upward) + .46 * down * (1 - .6 * raised)) * (1 - raised) * (1 - closure(mesh, side)));
  });
}

// The lashes stand on the solved rim. `at` runs from the inner to the outer
// corner and the frame leans with the lid, so they point down once it closes.
function fitLashes(lids, material, dense, { add }, grey = 0, lost = 0, white, share = 1, folds) {
  const { eyes, contact, rims } = lids, random = generator(8149), fallen = generator(4517), strands = [], rows = rims.flatMap((rim, e) => [[e, rim.upper], [e, rim.lower]]);
  for (const [row, [e]] of rows.entries()) for (const lash of lashes(row % 2 === 0, random, (dense ? 1 : .8) * share, share)) {
    // None grows through a fold in front of the inner corner, nor leans back behind it. The fold runs on below the lower lid.
    // They come out where it draws back from a lid that shuts.
    const low = row % 2, behind = folds?.[e].hidden?.[low ? 'below' : 'above'], hidden = behind ? behind + .08 * low : 0, { at, spread, form: { lean, length } } = lash;
    if (!lost || fallen() >= lost) strands.push({ ...lash, row, e, sign: e ? -1 : 1, behind: hidden > 0 && at + (spread + 1.5 * min(0, lean) * length) / LID < hidden });
  }
  whiten(strands, material.color, .3 * grey, 6011);
  // Most lashes on a lid without pigment are white.
  if (white) {
    const pale = rows.map(([, samples]) => samples.map(white));
    whiten(strands, material.color, ({ row, at }) => .75 * pale[row][round(at * (pale[row].length - 1))], 6029);
  }
  const lines = contact.track(rows.map(([, samples]) => samples)), lengths = rows.map(() => 0), count = rows[0][1].length;
  // Write the root, then the axes along the lid, up and out.
  function frame({ row, e, at, spread, depth, sign, behind }, axes) {
    const line = lines.rows[row], { centre } = eyes[e];
    const u = max(0, min(count - 1.001, (at + spread / lengths[row]) * (count - 1))), i = Math.floor(u), t = u - i;
    const j = 3 * i, x = line[j] + t * (line[j + 3] - line[j]), y = line[j + 1] + t * (line[j + 4] - line[j + 1]), z = line[j + 2] + t * (line[j + 5] - line[j + 2]);
    const a = 3 * max(0, i - 2), b = 3 * min(count - 1, i + 3);
    let ax = line[b] - line[a], ay = line[b + 1] - line[a + 1], az = line[b + 2] - line[a + 2], d = 1 / sqrt(ax * ax + ay * ay + az * az);
    ax *= d; ay *= d; az *= d;
    let ox = x - centre.x, oy = y - centre.y, oz = z - centre.z;
    d = 1 / sqrt(ox * ox + oy * oy + oz * oz);
    ox *= d; oy *= d; oz *= d;
    // Lashes leave the margin forwards, not square to the ball at the corners.
    d = .45 / sqrt(oy * oy + 1);
    ox *= .55; oy = .55 * oy + d * oy; oz = .55 * oz + d;
    d = 1 / sqrt(ox * ox + oy * oy + oz * oz);
    ox *= d; oy *= d; oz *= d;
    let ux = oy * az - oz * ay, uy = oz * ax - ox * az, uz = ox * ay - oy * ax;
    d = sign / sqrt(ux * ux + uy * uy + uz * uz);
    ux *= d; uy *= d; uz *= d;
    // Under a lid that hangs by itself or has a low crease they point down. A blink leans them anyway.
    const lean = row % 2 ? 0 : max(lids.heavy?.[e] ?? 0, behind ? 0 : folds?.[e].lean ?? 0) * min(1, 2.2 * (1 - eyes[e].closed));
    if (lean) {
      const c = Math.cos(lean), s = Math.sin(lean), x1 = ox, y1 = oy, z1 = oz;
      ox = c * ox - s * ux; oy = c * oy - s * uy; oz = c * oz - s * uz;
      ux = c * ux + s * x1; uy = c * uy + s * y1; uz = c * uz + s * z1;
    }
    // Start on the margin. A deeper root would graze the skin when the lid lifts.
    axes[0] = x + .00004 * ox + depth * ux;
    axes[1] = y + .00004 * oy + depth * uy;
    axes[2] = z + .00004 * oz + depth * uz;
    axes[3] = sign * (uy * oz - uz * oy);
    axes[4] = sign * (uz * ox - ux * oz);
    axes[5] = sign * (ux * oy - uy * ox);
    axes[6] = ux; axes[7] = uy; axes[8] = uz;
    axes[9] = ox; axes[10] = oy; axes[11] = oz;
    axes[12] = behind ? smoothstep(eyes[e].closed, .25, .55) : 1;
  }
  const { mesh, trace, coat } = plant(add, material, strands, dense ? 7 : 5, dense ? 4 : 3, frame);
  // What somebody puts on the lashes, or nothing to take it off.
  mesh.userData.coat = given => {
    coat(given);
    trace([true, true], .85 * lids.welling);
  };
  return { mesh, trace() {
    for (let row = 0; row < rows.length; row++) if (contact.moved[rows[row][0]]) {
      const line = lines.read(row);
      let length = 0;
      for (let i = 3; i < line.length; i += 3) length += sqrt((line[i] - line[i - 3]) ** 2 + (line[i + 1] - line[i - 2]) ** 2 + (line[i + 2] - line[i - 1]) ** 2);
      lengths[row] = length;
    }
    trace(contact.moved, .85 * lids.welling);
  } };
}

// Morphed points of a card, weighted at build time. A move marks the strand
// that a point belongs to.
export function surface(mesh) {
  const slots = new Map(), points = [], offsets = [], start = [0], slot = [], share = [];
  function anchor(weights, offset = new Vector3()) {
    const point = new Vector3();
    for (const [i, weight] of weights) {
      if (!slots.has(i)) slots.set(i, slots.size);
      slot.push(3 * slots.get(i));
      share.push(weight);
    }
    points.push(point);
    offsets.push(offset);
    start.push(slot.length);
    return point;
  }
  // Only the targets that reach these points, as flat offsets.
  let ids, rest, targets, now, drawn, fresh, known;
  function read({ array }, out = new Float32Array(3 * ids.length)) {
    for (let k = 0; k < ids.length; k++) for (let j = 0; j < 3; j++) out[3 * k + j] = array[3 * ids[k] + j];
    return out;
  }
  function gather() {
    ids = Int32Array.from(slots.keys());
    rest = new Float32Array(3 * ids.length);
    now = new Float32Array(3 * ids.length);
    drawn = new Float32Array(3 * ids.length).fill(NaN);
    fresh = new Uint8Array(3 * ids.length);
    known = mesh.geometry.morphAttributes.position;
    targets = (known ?? []).map((attribute, index) => ({ index, delta: read(glance(attribute)), weight: NaN })).filter(({ delta }) => delta.some(Boolean));
  }
  // On a grid of 20 microns, so that a move too small to see changes nothing.
  // `shifted` says that the lids moved the mesh itself.
  function refresh(shifted) {
    // A plugin may give the mesh another target.
    if (!targets || known !== mesh.geometry.morphAttributes.position) gather();
    const { morphTargetInfluences: influences } = mesh;
    let news = shifted;
    for (const target of targets) if (target.weight !== influences[target.index]) {
      target.weight = influences[target.index];
      news = true;
    }
    if (!news) return false;
    now.set(read(mesh.geometry.attributes.position, rest));
    for (const { weight, delta } of targets) if (weight) for (let k = 0; k < now.length; k++) now[k] += weight * delta[k];
    news = false;
    for (let k = 0; k < now.length; k += 3) {
      let changed = 0;
      for (let j = k; j < k + 3; j++) {
        now[j] = round(now[j] * 5e4) / 5e4;
        if (now[j] !== drawn[j]) {
          drawn[j] = now[j];
          changed = 1;
        }
      }
      fresh[k] = changed;
      if (changed) news = true;
    }
    if (!news) return false;
    for (let i = 0; i < points.length; i++) {
      let any = 0;
      for (let j = start[i]; j < start[i + 1]; j++) any |= fresh[slot[j]];
      if (!any) continue;
      let { x, y, z } = offsets[i];
      for (let j = start[i]; j < start[i + 1]; j++) {
        const k = slot[j], w = share[j];
        x += w * now[k];
        y += w * now[k + 1];
        z += w * now[k + 2];
      }
      const point = points[i];
      point.x = x;
      point.y = y;
      point.z = z;
      point.strand.stale = true;
    }
    return true;
  }
  return { anchor, refresh };
}

function* fitBrows(card, body, family, { tint, density, grey, sweep: brushed, strays }, dense, { add }, { bald, white } = {}, lost = 0) {
  const skin = surface(body), brow = surface(card), random = generator(3301), fallen = generator(4519);
  const root = rootOnSkin(card, body, skin.anchor);
  card.renderOrder = -4;
  let hairs = [], fresh = false;
  for (const sign of [1, -1]) hairs.push(...yield* brows(card, family, sign, brow.anchor, root, random, dense ? 460 : 280, density, { sweep: brushed }));
  const loose = strays && generator(9127);
  if (loose) for (const sign of [1, -1]) hairs.push(...yield* brows(card, family, sign, brow.anchor, root, random, dense ? 460 : 280, .2 * strays, { strays: loose }));
  yield;
  if (bald || white || lost) for (const hair of hairs) for (const knot of hair.knots) knot.strand = hair;
  if (lost) hairs = hairs.filter(() => fallen() >= lost);
  if (bald || white) {
    // None grow through a scar or lie across it. The roots are known once the knots have a place.
    skin.refresh(true);
    fresh = brow.refresh(true);
    const p = new Vector3(), clear = ({ knots }) => {
      for (let s = 0; s < .8 * (knots.length - 1); s += .25) if (bald(p.lerpVectors(knots[Math.floor(s)], knots[Math.floor(s) + 1], s % 1))) return false;
      return true;
    };
    if (bald) hairs = hairs.filter(clear);
    if (white) whiten(hairs, tint, ({ knots }) => .8 * white(knots[0]), 7043);
  }
  const trace = sweep(add, hairMaterial('Human_brow_fibres', tint), whiten(hairs, tint, grey, 7027), dense ? 5 : 3, dense ? 4 : 3);
  return shifted => {
    const moved = skin.refresh(shifted);
    if (brow.refresh() || moved || fresh) trace();
    fresh = false;
  };
}

// Seat the lids of every body level on the turning eyes. Call `pose` after the
// gaze and the expression are set. It returns true if anything moved.
export function* fitLids(figure, shape, uniforms, tools) {
  const { release } = tools;
  const matrix = new Matrix4();
  const { bones, lod, meta, form } = figure, bodies = lod.map(level => level.find(mesh => /^LOD[01]_body$/.test(mesh.name)));
  const [body] = bodies;
  if (!body?.geometry.attributes.normal || body.morphTargetDictionary?.blink === undefined) return;
  const eyes = sides.map(side => ({ side, template: new Vector3(...meta.eyes[side]), centre: worldPoint(bones['eye_' + side]) }));
  const trace = level => eyes.map(({ side, template }) => lidLine(body, template, shape.radius, side === 'l' ? 1 : -1, 41, level));
  const lines = rimLines(bodies, eyes.map(eye => eye.template), shape.radius), [rims] = lines;
  if (!lines.flat().every(Boolean)) return;
  for (const mesh of bodies) {
    const source = mesh.geometry, own = mesh.geometry = shareGeometry(source);
    release(() => {
      if (mesh.geometry !== own) return;
      mesh.geometry = source;
      releaseShared(own, source);
    });
  }
  yield;
  const hood = figure.years?.hood ?? 0, uneven = readAsymmetry(figure.recipe.asymmetry);
  const resting = restingLids(uneven ? unevenFace(uneven).lid : 0);
  const contact = createLidContact(() => bodies, eyes, shape, lines, new Set(meta.targets.expression), { hood, size: form.lidsScaled ? shape.radius / .012 : 1, laughs: form.laughFolds, folds: meta.lidFolds });

  // Turn of each eye in the fitted frame, from the joints themselves, so any
  // gaze driver works.
  const head = worldRotation(bones.head), back = head.clone().invert();
  const rest = sides.map(side => bones['eye_' + side].quaternion.clone().invert());
  const turn = sides.map(() => new Quaternion()), forward = sides.map(() => new Vector3(0, 0, 1));
  const posed = lod.flat().filter(mesh => /^LOD[01]_(body|lashes|brows)$/.test(mesh.name));
  const lids = { contact, trace, rims, eyes, forward }, parts = [];
  let arch, shown = 0, card = () => {};
  // `figure.welling`, from 0 to 1, fills the eyes with tears.
  lids.welling = 0;
  const given = readBrows(figure.recipe.brows);
  if (figure.atLeast('eyes', 'layered')) {
    const tone = body.material.color.clone().multiplyScalar(meta.appearance?.albedoReference ?? 1), { recipe } = figure;
    const hair = /^#[0-9a-f]{6}$/i.test(recipe.hair?.color) && new Color(recipe.hair.color), dense = figure.atLeast('eyes', 'fine');
    // Brows turn grey some years after the hair of the head, and lashes last.
    const grey = (figure.years?.grey ?? 0) ** 1.2 * .92;
    const shade = (hex, share) => hair ? new Color(hex).lerp(hair, share) : new Color(hex);
    const brow = { ...given, tint: given.color ?? shade(0x39251d, .36), grey };
    yield;
    const tissue = fitTissue(lids, shape, tone, tools);
    if (tissue) parts.push(tissue);
    yield;
    const { brows: bare = 0, lashes: fallen = 0 } = figure.hairLoss?.lost ?? {}, corner = new Vector3();
    const white = figure.skin?.white && (sample => figure.skin.white(sample.reduce((p, [i, w]) => p.addScaledVector(corner.fromBufferAttribute(body.geometry.attributes.position, i), w), new Vector3())));
    if (fallen < .97) parts.push(fitLashes(lids, hairMaterial('Human_lash_fibres', form.lashes.color ? new Color(form.lashes.color) : shade(0x1d1310, .3)), dense, tools, grey, fallen, white, form.lashes.share, meta.lidFolds).trace);
    yield;
    const find = name => lod[0].find(mesh => mesh.name === 'LOD0_' + name), strip = find('lashes');
    if (strip) {
      // The fibres take the place of the imported strip.
      const parent = strip.parent;
      lod[0].splice(lod[0].indexOf(strip), 1);
      strip.removeFromParent();
      release(() => {
        parent.add(strip);
        lod[0].push(strip);
      });
    }
    const browCard = find('brows');
    if (browCard) {
      const laughAt = browCard.morphTargetDictionary?.expr_laugh;
      if (laughAt !== undefined && browCard.geometry.morphAttributes.position?.[laughAt]) {
        const source = browCard.geometry, own = browCard.geometry = shareGeometry(source);
        const pos = source.attributes.position, delta = source.morphAttributes.position[laughAt].clone();
        const sm = (x, a, b) => { const t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
        for (let i = 0; i < pos.count; i++) {
          const e = pos.getX(i) > 0 ? 0 : 1, c = eyes[e].template;
          const sx = (e ? -1 : 1) * (pos.getX(i) - c.x), y = pos.getY(i) - c.y, z = pos.getZ(i) - c.z;
          const band = sm(y, .009, .014) * (1 - sm(y, .019, .025)) * sm(z, -.002, .004);
          const outer = sm(sx, .005, .014) * (1 - sm(sx, .030, .038));
          const inner = sm(sx, -.018, -.009) * (1 - sm(sx, -.001, .009));
          const drop = band * ((1 - .65 * hood) * .0014 * outer + (.00035 + .00145 * hood) * inner);
          if (drop) delta.setY(i, delta.getY(i) - drop);
        }
        own.morphAttributes = { ...source.morphAttributes, position: source.morphAttributes.position.with(laughAt, delta) };
        release(() => {
          if (browCard.geometry !== own) return;
          browCard.geometry = source;
          releaseShared(own, source);
        });
      }
      arch = yield* fitBrows(browCard, body, meta.sex ?? meta.family, brow, dense, tools, figure.skin ?? undefined, bare);
      // Far away the card is the brow. The coarser skin may rise through it.
      lod[1].push(browCard);
      Object.assign(browCard.material, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -40 });
    }
    yield;
    // Close up the hairs carry the brow and the card is the down between them.
    // Smaller copies of the card's map thin out the tail, so lift it far away.
    if (find('brows')) card = paintBrows(find('brows').material, { ...brow, lost: bare });
    card(0);
  }
  // Bring everything that only the finest level shows up to its lids.
  function dress() {
    const { moved } = contact, { welling = 0 } = figure;
    // `figure.heavyLids`: how far the upper lashes of the left and the right eye lean down, in radians.
    lids.heavy = figure.heavyLids;
    if (welling !== lids.welling) {
      lids.welling = welling;
      moved.fill(true);
    }
    const any = moved[0] || moved[1];
    if (any) {
      if (uniforms) sides.forEach((side, e) => {
        const { left, width, upper, lower } = contact.line(e);
        uniforms.eyeTurn[e].setFromMatrix4(matrix.makeRotationFromQuaternion(turn[e]));
        uniforms.eyeSpan[e].set(left, width);
        uniforms.eyeLids.forEach((row, i) => e ? (row.z = upper[i], row.w = lower[i]) : (row.x = upper[i], row.y = lower[i]));
      });
      for (const part of parts) part();
    }
    arch?.(any);
    moved.fill(false);
  }

  return {
    ...lids, body, turn,
    show(level) {
      if (level === shown) return;
      shown = level;
      card(level);
      contact.show(level);
      if (!level) dress();
    },
    closed: e => closure(body, sides[e]),
    pose() {
      const pitch = sides.map((side, e) => {
        turn[e].copy(head).multiply(bones['eye_' + side].quaternion).multiply(rest[e]).multiply(back).normalize();
        return -asin(max(-1, min(1, forward[e].set(0, 0, 1).applyQuaternion(turn[e]).y))) * 180 / PI;
      });
      for (const mesh of posed) follow(mesh, pitch, resting);
      const closed = sides.map(side => closure(body, side));
      // The globe carries the lower lid down with it and lifts it a little.
      const dip = pitch.map((p, e) => (1 - closed[e]) * (p > 0 ? -.42 : -.3) * p * PI / 180);
      const moved = contact.apply(forward, sides.map(side => closing(body, side)), dip);
      if (!shown) dress();
      return moved;
    },
  };
}
