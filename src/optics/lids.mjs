import { Color, Matrix4, Mesh, Quaternion, Vector3 } from 'three';
import { releaseShared, shareGeometry } from '../geometry.mjs';
import { worldPoint, worldRotation } from '../math.mjs';
import { createLidContact } from './contact.mjs';
import { brows, hairMaterial, lashes, plant, randomSource, rootOnSkin, sweep } from './fibres.mjs';
import { lidLine } from './lidline.mjs';
import { fitTissue } from './tissue.mjs';

const { min, max, asin, PI } = Math;
const sides = ['l', 'r'];

const value = (mesh, name) => mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]] ?? 0;
const closing = (mesh, side) => value(mesh, 'blink') + value(mesh, 'blink_' + side);
const closure = (mesh, side) => min(1, closing(mesh, side));

// The upper lid travels with the cornea. Pose inputs are absolute: the bridge
// restores the expression frame first, so repeated calls cannot add up.
function follow(mesh, pitch) {
  const set = (name, amount) => {
    const index = mesh.morphTargetDictionary[name];
    if (index !== undefined) mesh.morphTargetInfluences[index] = amount;
  };
  const raised = value(mesh, 'expr_upper_lid_raise');
  const open = 1 - max(...sides.map(side => closure(mesh, side)));
  const upward = max(0, -.5 * (pitch[0] + pitch[1]) / 25);
  set('expr_upper_lid_raise', raised + .8 * min(1, upward) * open * (1 - raised));
  sides.forEach((side, e) => {
    const down = max(0, pitch[e] / 30), key = 'blink_' + side;
    set(key, value(mesh, key) + .46 * down * (1 - closure(mesh, side)) * (1 - .6 * raised));
  });
}

// Seat the lids of every body level on the turning eyes. Call `pose` after the
// gaze and the expression are set. It returns true if anything moved.
// The lashes stand on the solved rim. `at` runs from the inner to the outer
// corner and the frame leans with the lid, so they point down once it closes.
function fitLashes({ eyes, contact, rims }, material, dense, { add }) {
  const random = randomSource(8149), strands = [], rows = rims.flatMap((rim, e) => [[e, rim.upper], [e, rim.lower]]);
  const points = rows.map(([, samples]) => samples.map(() => new Vector3()));
  for (const [row, [e]] of rows.entries()) for (const lash of lashes(row % 2 === 0, random, dense ? 1 : .8)) {
    strands.push({ ...lash, row, e, sign: e ? -1 : 1 });
  }
  const count = rows[0][1].length, next = new Vector3();
  function frame({ row, e, at, spread, depth, sign }, root, along, up, out) {
    const line = points[row], { centre } = eyes[e], length = line.length_;
    const u = Math.max(0, Math.min(count - 1.001, (at + spread / length) * (count - 1))), i = Math.floor(u);
    root.copy(line[i]).lerp(line[i + 1], u - i);
    along.subVectors(line[Math.min(count - 1, i + 3)], line[Math.max(0, i - 2)]).normalize();
    out.subVectors(root, centre).normalize();
    // Lashes leave the margin forwards, not square to the ball at the corners.
    out.lerp(next.set(0, out.y, 1).normalize(), .45).normalize();
    up.crossVectors(out, along).multiplyScalar(sign).normalize();
    along.crossVectors(up, out).multiplyScalar(sign);
    // Start on the margin. A deeper root would graze the skin when the lid lifts.
    root.addScaledVector(out, .00004).addScaledVector(up, depth);
  }
  const { mesh, trace } = plant(add, material, strands, dense ? 7 : 5, dense ? 4 : 3, frame);
  return { mesh, trace() {
    for (const [row, [, samples]] of rows.entries()) {
      const line = points[row];
      line.length_ = 0;
      samples.forEach((sample, i) => {
        contact.sample(sample, line[i]);
        if (i) line.length_ += line[i].distanceTo(line[i - 1]);
      });
    }
    trace();
  } };
}

// Morphed points of a card, weighted at build time.
function surface(mesh) {
  const sources = new Map(), bindings = [], { position } = mesh.geometry.attributes;
  function anchor(weights, offset = new Vector3()) {
    const point = new Vector3();
    const terms = weights.map(([i, weight]) => {
      if (!sources.has(i)) sources.set(i, new Vector3());
      return [sources.get(i), weight];
    });
    bindings.push({ point, terms, offset });
    return point;
  }
  // Only the targets that reach these points, as flat offsets.
  let ids, rest, targets, now, drawn;
  function read(attribute, out = new Float32Array(3 * ids.length)) {
    const { array } = attribute;
    for (let k = 0; k < ids.length; k++) for (let j = 0; j < 3; j++) out[3 * k + j] = array[3 * ids[k] + j];
    return out;
  }
  function gather() {
    ids = [...sources.keys()];
    rest = new Float32Array(3 * ids.length);
    now = new Float32Array(3 * ids.length);
    targets = mesh.geometry.morphAttributes.position.map((attribute, index) => ({ index, delta: read(attribute), weight: NaN })).filter(({ delta }) => delta.some(Boolean));
  }
  // On a grid of 20 microns, so that a move too small to see changes nothing.
  // `shifted` says that the lids moved the mesh itself.
  function refresh(shifted) {
    if (!targets) gather();
    if (!shifted && targets.every(target => target.weight === mesh.morphTargetInfluences[target.index])) return false;
    now.set(read(mesh.geometry.attributes.position, rest));
    for (const target of targets) {
      const w = target.weight = mesh.morphTargetInfluences[target.index], { delta } = target;
      if (w) for (let k = 0; k < now.length; k++) now[k] += w * delta[k];
    }
    for (let k = 0; k < now.length; k++) now[k] = Math.round(now[k] * 5e4) / 5e4;
    if (drawn && now.every((v, k) => v === drawn[k])) return false;
    drawn = now.slice();
    let k = 0;
    for (const p of sources.values()) p.fromArray(now, 3 * k++);
    for (const { point, terms, offset } of bindings) {
      let { x, y, z } = offset;
      for (const [v, w] of terms) {
        x += w * v.x;
        y += w * v.y;
        z += w * v.z;
      }
      point.set(x, y, z);
    }
    return true;
  }
  return { anchor, refresh };
}

function fitBrows(card, body, tint, dense, { add }) {
  const skin = surface(body), brow = surface(card), random = randomSource(3301);
  const root = rootOnSkin(card, body, skin.anchor);
  card.renderOrder = -4;
  const trace = sweep(add, hairMaterial('Human_brow_fibres', tint), [1, -1].flatMap(sign => brows(card, sign, brow.anchor, root, random, dense ? 360 : 150)), dense ? 5 : 3, dense ? 4 : 3);
  return shifted => {
    const moved = skin.refresh(shifted);
    if (brow.refresh() || moved) trace();
  };
}

export function fitLids(figure, shape, uniforms, tools) {
  const { release } = tools;
  const matrix = new Matrix4();
  const { bones, lod, meta } = figure, bodies = lod.map(level => level.find(mesh => /^LOD[01]_body$/.test(mesh.name)));
  const [body] = bodies;
  if (!body?.geometry.attributes.normal || body.morphTargetDictionary?.blink === undefined) return;
  const eyes = sides.map(side => ({ side, template: new Vector3(...meta.eyes[side]), centre: worldPoint(bones['eye_' + side]) }));
  const trace = level => eyes.map(({ side, template }) => lidLine(body, template, shape.radius, side === 'l' ? 1 : -1, 41, level));
  const rims = trace(.42);
  if (!rims.every(Boolean)) return;
  for (const mesh of bodies) {
    const source = mesh.geometry, own = mesh.geometry = shareGeometry(source);
    release(() => {
      if (mesh.geometry !== own) return;
      mesh.geometry = source;
      releaseShared(own, source);
    });
  }
  const contact = createLidContact(() => bodies, eyes, shape, rims, new Set(meta.targets.expression));

  // Turn of each eye in the fitted frame, from the joints themselves, so any
  // gaze driver works.
  const head = worldRotation(bones.head), back = head.clone().invert();
  const rest = sides.map(side => bones['eye_' + side].quaternion.clone().invert());
  const turn = sides.map(() => new Quaternion()), forward = sides.map(() => new Vector3(0, 0, 1));
  const posed = lod.flat().filter(mesh => /^LOD[01]_(body|lashes|brows)$/.test(mesh.name));
  const lids = { contact, trace, rims, eyes, forward }, parts = [];
  let arch, show = () => {};
  if (figure.detail.textures) {
    const tone = body.material.color.clone().multiplyScalar(meta.appearance?.albedoReference ?? 1), { recipe } = figure;
    const hair = /^#[0-9a-f]{6}$/i.test(recipe.hair?.color) && new Color(recipe.hair.color), dense = figure.quality === 'studio';
    const shade = (hex, share) => hair ? new Color(hex).lerp(hair, share) : new Color(hex);
    const tissue = fitTissue(lids, shape, tone, tools);
    if (tissue) parts.push(tissue);
    parts.push(fitLashes(lids, hairMaterial('Human_lash_fibres', shade(0x1d1310, .3)), dense, tools).trace);
    const card = name => lod[0].find(mesh => mesh.name === 'LOD0_' + name), strip = card('lashes');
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
    if (card('brows')) {
      arch = fitBrows(card('brows'), body, shade(0x39251d, .36), dense, tools);
      // Far away the card is the brow. The coarser skin may rise through it.
      lod[1].push(card('brows'));
      Object.assign(card('brows').material, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -40 });
    }
    // Close up the hairs carry the brow and the card is the down between them.
    // Smaller copies of the card's map thin out the tail, so lift it far away.
    const down = card('brows')?.material, curve = { value: 1 };
    show = level => {
      if (!down) return;
      down.opacity = level ? .6 : .5;
      curve.value = level ? .55 : 1;
    };
    if (down) {
      down.onBeforeCompile = shader => {
        shader.uniforms.browCurve = curve;
        shader.fragmentShader = 'uniform float browCurve;\n' + shader.fragmentShader
          .replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.a = opacity * pow( diffuseColor.a / opacity, browCurve );');
      };
      down.customProgramCacheKey = () => 'human-brow';
    }
    show(0);
  }
  return {
    ...lids, body, turn, show,
    closed: e => closure(body, sides[e]),
    pose() {
      const pitch = sides.map((side, e) => {
        turn[e].copy(head).multiply(bones['eye_' + side].quaternion).multiply(rest[e]).multiply(back).normalize();
        return -asin(max(-1, min(1, forward[e].set(0, 0, 1).applyQuaternion(turn[e]).y))) * 180 / PI;
      });
      for (const mesh of posed) follow(mesh, pitch);
      const closed = sides.map(side => closure(body, side));
      // The globe carries the lower lid down with it and lifts it a little.
      const dip = pitch.map((p, e) => (1 - closed[e]) * (p > 0 ? -.42 : -.12) * p * PI / 180);
      const moved = contact.apply(forward, sides.map(side => closing(body, side)), dip);
      if (moved && uniforms) sides.forEach((side, e) => {
        const { left, width, upper, lower } = contact.line(e);
        uniforms.eyeTurn[e].setFromMatrix4(matrix.makeRotationFromQuaternion(turn[e]));
        uniforms.eyeSpan[e].set(left, width);
        uniforms.eyeLids.forEach((row, i) => e ? (row.z = upper[i], row.w = lower[i]) : (row.x = upper[i], row.y = lower[i]));
      });
      if (moved) for (const part of parts) part();
      arch?.(moved);
      return moved;
    },
  };
}
