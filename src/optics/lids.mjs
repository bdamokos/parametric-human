import { CatmullRomCurve3, Color, MathUtils, Mesh, MeshPhysicalMaterial, Vector3 } from 'three';
import { brows, lashes, randomSource, rootOnSkin, sweep } from './fibres.mjs';

const { lerp } = MathUtils;

// Trace the roll from the inner lid to the forward-facing skin. Intersect
// triangles with a contour of normal.z, then take equally spaced sections
// along the eye. Retain barycentric weights so subdivision, posing and
// expressions never require a new search or a list of vertex numbers.
function lidCurve(body, eyes, side, upper) {
  const { index, attributes: { position, normal }, morphAttributes } = body.geometry;
  const centre = new Vector3(...eyes[side]), sign = side === 'l' ? 1 : -1;
  const blink = morphAttributes.position[body.morphTargetDictionary.blink];
  const r = eyes.radius, segments = [];
  const point = i => new Vector3().fromBufferAttribute(position, i).sub(centre).multiplyScalar(1 / r);
  for (let k = 0; k < index.count; k += 3) {
    const a = index.getX(k);
    if (Math.abs(position.getX(a) - centre.x) > 1.6 * r || Math.abs(position.getY(a) - centre.y) > r
      || position.getZ(a) < centre.z) continue;
    const ids = [a, index.getX(k + 1), index.getX(k + 2)], ends = [];
    for (let j = 0; j < 3; j++) {
      const i = ids[j], b = ids[(j + 1) % 3], z = normal.getZ(i), w = normal.getZ(b);
      if ((z < .5) === (w < .5)) continue;
      const t = (.5 - z) / (w - z), p = point(i).lerp(point(b), t);
      const ny = lerp(normal.getY(i), normal.getY(b), t);
      const closure = -lerp(blink.getY(i), blink.getY(b), t);
      if (p.z < .4 || (upper ? ny > -.52 || closure < .0006 || p.y > .43 : ny < .52 || p.y > 0 || p.y < -.58)) continue;
      ends.push({ i, b, t, x: sign * p.x, z: p.z });
    }
    if (ends.length === 2) segments.push(ends.sort((a, b) => a.x - b.x));
  }
  const samples = [];
  for (let k = -14; k <= 20; k++) {
    const x = k / 20;
    let depth = -Infinity, sample;
    for (const [a, b] of segments) {
      if (a.x > x || b.x < x || a.x === b.x) continue;
      const t = (x - a.x) / (b.x - a.x), z = lerp(a.z, b.z, t);
      if (z <= depth) continue;
      depth = z;
      sample = [[a.i, (1 - t) * (1 - a.t)], [a.b, (1 - t) * a.t], [b.i, t * (1 - b.t)], [b.b, t * b.t]];
    }
    if (sample) samples.push(sample);
  }
  return samples;
}

// These meshes are rigidly attached to the head. Sample the morphed
// vertices before skinning, so a head turn only acts once and needs no
// geometry update. Each distinct source vertex is evaluated once per pose.
function surface(mesh) {
  const sources = new Map(), bindings = [];
  function anchor(weights, offset = new Vector3()) {
    const point = new Vector3();
    const terms = weights.map(([i, weight]) => {
      if (!sources.has(i)) sources.set(i, new Vector3());
      return [sources.get(i), weight];
    });
    bindings.push({ point, terms, offset });
    return point;
  }
  let previous;
  function refresh() {
    const frame = mesh.morphTargetInfluences;
    if (previous && frame.every((value, i) => value === previous[i])) return false;
    previous = frame.slice();
    for (const [i, p] of sources) Mesh.prototype.getVertexPosition.call(mesh, i, p);
    for (const { point, terms, offset } of bindings) {
      point.copy(offset);
      for (const [v, weight] of terms) point.addScaledVector(v, weight);
    }
    return true;
  }
  return { anchor, refresh };
}

const value = (mesh, name) => mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]] ?? 0;
const closed = (mesh, side) => Math.min(1, value(mesh, 'blink') + value(mesh, 'blink_' + side));

// Pose inputs are absolute. The bridge restores the expression frame before
// each call, so looking down and returning to level cannot stack blinks.
function follow(mesh, gaze) {
  const set = (name, amount) => {
    const index = mesh.morphTargetDictionary[name];
    if (index !== undefined) mesh.morphTargetInfluences[index] = amount;
  };
  const raised = value(mesh, 'expr_upper_lid_raise');
  const open = 1 - Math.max(closed(mesh, 'l'), closed(mesh, 'r'));
  const upward = Math.max(0, -.5 * (gaze.l.pitch + gaze.r.pitch) / 25);
  set('expr_upper_lid_raise', raised + .54 * upward * open * (1 - raised));
  for (const side of ['l', 'r']) {
    const down = Math.max(0, gaze[side].pitch / 30), key = 'blink_' + side;
    set(key, value(mesh, key) + .32 * down * (1 - closed(mesh, side)) * (1 - raised));
  }
}

function waterline(lid) {
  const { curve, upper } = lid, sign = upper ? 1 : -1;
  return {
    point(t, p) {
      curve.getPoint(t, p);
      p.y -= sign * (.000025 - .00024 * lid.closed);
      p.z -= .00006 + .00022 * lid.closed;
    },
    radius(t) {
      return (upper ? .000093 : .000154) * (.16 + .84 * Math.sin(t * Math.PI) ** .42) * (1 - .9 * lid.closed);
    },
  };
}

function hairMaterial(name, color) {
  return new MeshPhysicalMaterial({ name, color, roughness: .68, vertexColors: true, specularIntensity: .34 });
}

export function fitLids(figure, { add, environment }) {
  const { lod, meta, recipe } = figure;
  const feature = id => lod[0].find(m => m.name === 'LOD0_' + id);
  const body = feature('body'), card = feature('brows');
  if (!meta.eyes || !body?.geometry.attributes.normal || !feature('lashes') || !card) return;
  const skin = surface(body), lids = [], random = randomSource(8149);
  for (const side of ['l', 'r']) for (const upper of [true, false]) {
    const weights = lidCurve(body, meta.eyes, side, upper);
    if (weights.length < 4) continue;
    const points = weights.map(row => skin.anchor(row));
    lids.push({ side, upper, sign: side === 'l' ? 1 : -1, curve: new CatmullRomCurve3(points), closed: 0 });
  }
  if (!lids.length) return;
  const targets = lod.flat().filter(mesh => /^LOD[01]_(body|lashes|brows)$/.test(mesh.name));
  const color = body.material.color.clone().multiplyScalar(meta.appearance?.albedoReference ?? 1);
  const water = new MeshPhysicalMaterial({
    name: 'Human_waterline', color: color.lerp(new Color(0xb46760), .42), vertexColors: true,
    roughness: .14, ior: 1.336, clearcoat: 1, clearcoatRoughness: .06, envMap: environment(),
  });
  const trace = sweep(add, water, lids.map(waterline), 64, 6);
  let comb, arch, brow;
  if (figure.atLeast('eyes', 'fine')) {
    const strands = lids.flatMap(lid => lashes(lid, random));
    comb = sweep(add, hairMaterial('Human_lash_fibres', 0x281a16), strands, 7, 4);
    brow = surface(card);
    const root = rootOnSkin(card, body, skin.anchor);
    const hairs = [1, -1].flatMap(sign => brows(card, sign, brow.anchor, root, random));
    const tint = new Color(0x39251d);
    if (/^#[0-9a-f]{6}$/i.test(recipe.hair?.color)) tint.lerp(new Color(recipe.hair.color), .36);
    arch = sweep(add, hairMaterial('Human_brow_fibres', tint), hairs, 5, 4);
  }
  return gaze => {
    if (gaze) for (const mesh of targets) follow(mesh, gaze);
    const changed = skin.refresh();
    if (changed) {
      for (const lid of lids) lid.closed = closed(body, lid.side);
      trace();
      comb?.();
    }
    if (brow && (brow.refresh() || changed)) arch();
  };
}
