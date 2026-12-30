// What the flesh of a hand does where it is squeezed. Two fingers that press
// together flatten each other, a fingertip sinks into the palm and the palm
// closes round it, and the skin beside the pressed part swells.
// Works on the drawn skin as it is posed, in metres.
import { Matrix4, Vector3 } from 'three';
import { DIGITS } from './hand-model.mjs';
import { drawnHandSkin, encloses, handSkin, placeSkin, probe, within } from './hand-contact.mjs';
import { finish } from './pose-grid.mjs';

const PALM = DIGITS.length, pairs = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [2, 3], [3, 4], [1, 3], [2, 4]];
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// How much each point gives: pads and palm most, the back of a finger less and
// the bed of a nail not at all.
function softness({ model, region, link, faces, rest, count }) {
  const normals = new Float64Array(3 * count), a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (const f of faces) {
    a.fromArray(rest, 3 * f[0]);
    b.fromArray(rest, 3 * f[1]).sub(a);
    c.fromArray(rest, 3 * f[2]).sub(a);
    b.cross(c);
    for (const i of f) for (let k = 0; k < 3; k++) normals[3 * i + k] += b.getComponent(k);
  }
  return Float64Array.from({ length: count }, (_, i) => {
    if (region[i] === PALM) return 1.2;
    const hinge = model.hinges[link[i]], pad = a.fromArray(normals, 3 * i).normalize().dot(b.set(0, 0, 1).applyQuaternion(hinge.bindQ));
    return /_03$/.test(hinge.name) ? smooth(-.45, .25, pad) : .25 + .75 * smooth(-.7, .1, pad);
  });
}

function neighbours({ faces, count }) {
  const next = Array.from({ length: count }, () => new Set());
  for (const f of faces) for (const a of f) for (const b of f) if (a !== b) next[a].add(b);
  return next.map(set => [...set]);
}

// The flesh of one hand of a figure, by its joints as they stand. `update`
// returns the way each point of the skin gives, in the frame of the bind pose
// of the hand, or null while no finger turned by more than `limit`, a share of a
// half turn. `updating` does it in short steps. `pressing` tells whether
// anything gives.
export function handFlesh(skeleton, side) {
  const shared = drawnHandSkin(skeleton, side);
  if (!shared?.members.every(list => list.length)) return null;
  // Solvers pose the shared skins, so these have points of their own.
  const own = shared => ({ ...shared, nails: null, posed: new Float64Array(3 * shared.count), matrices: shared.matrices.map(m => m.slice()), pose: 0, found: undefined,
    surfaces: shared.surfaces.map(s => ({ ...s, boxes: s.boxes.slice(), whole: s.whole.slice(), pose: -1, last: new Int32Array(shared.count).fill(-1) })) });
  const skin = own(shared), press = pressing(own(handSkin(skeleton, side)), skin);
  const { model, matrices, slot, weight, count } = skin, n = model.hinges.length, bones = [];
  model.hinges.forEach(({ bone, helper, pad }, i) => {
    bones.push([1 + i, bone]);
    if (helper) bones.push([1 + n + i, helper]);
    if (pad) bones.push([1 + 2 * n + i, pad]);
  });
  const fromHand = model.toHand.clone().invert(), binds = bones.map(([, bone]) => skeleton.boneInverses[skeleton.bones.indexOf(bone)].clone().multiply(fromHand));
  const before = new Float64Array(7 * bones.length).fill(NaN), given = new Float64Array(3 * count), m = new Matrix4(), local = new Matrix4(), M = new Float64Array(9);
  let pressed = false, folds = false;
  function* updating(limit = .0015) {
    // The skin of a sharp bend goes further than the joints below it.
    if (folds) limit *= .3;
    let still = true;
    bones.forEach(([, { quaternion: q, position: p }], b) => {
      const now = [q.x, q.y, q.z, q.w, 10 * p.x, 10 * p.y, 10 * p.z];
      for (let k = 0; k < 7; k++) if (!(Math.abs(now[k] - before[7 * b + k]) < limit)) still = false;
    });
    if (still) return null;
    bones.forEach(([at, bone], b) => {
      const { quaternion: q, position: p } = bone;
      before.set([q.x, q.y, q.z, q.w, 10 * p.x, 10 * p.y, 10 * p.z], 7 * b);
      m.copy(binds[b]);
      for (let up = bone; up !== model.hand; up = up.parent) m.premultiply(local.compose(up.position, up.quaternion, up.scale));
      const e = m.elements;
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) matrices[at][4 * r + c] = e[4 * c + r];
    });
    placeSkin(skin);
    given.fill(0);
    yield;
    const eased = ease(skin);
    yield;
    const bent = gather(skin, crease(skin, eased));
    yield;
    const unfolded = unfold(skin, bent);
    yield;
    const moved = yield* press(unfolded);
    yield;
    pressed = !!moved;
    folds = !!bent;
    if (moved) for (let i = 0; i < count; i++) {
      const x = moved[3 * i], y = moved[3 * i + 1], z = moved[3 * i + 2];
      if (!x && !y && !z) continue;
      // Back through the blend of joints that carries the point.
      M.fill(0);
      for (let k = 4 * i; k < 4 * i + 4; k++) if (weight[k]) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) M[3 * r + c] += weight[k] * matrices[slot[k]][4 * r + c];
      const a = M[4] * M[8] - M[5] * M[7], b = M[5] * M[6] - M[3] * M[8], c = M[3] * M[7] - M[4] * M[6], det = M[0] * a + M[1] * b + M[2] * c;
      if (Math.abs(det) < .05) continue;
      given[3 * i] = (a * x + (M[2] * M[7] - M[1] * M[8]) * y + (M[1] * M[5] - M[2] * M[4]) * z) / det;
      given[3 * i + 1] = (b * x + (M[0] * M[8] - M[2] * M[6]) * y + (M[2] * M[3] - M[0] * M[5]) * z) / det;
      given[3 * i + 2] = (c * x + (M[1] * M[6] - M[0] * M[7]) * y + (M[0] * M[4] - M[1] * M[3]) * z) / det;
    }
    return given;
  }
  return { skin, updating, update: limit => finish(updating(limit)), pressing: () => pressed };
}

// Blended joints pull the skin of a sharp bend into spikes and corners. Spread
// its shape over its neighbours there, as one sheet would: the smooth part
// comes from the pose, the detail from the hand at rest. Returns the way of
// every point, or null for a hand without such a bend.
const rounds = 5, palmar = /^(index|middle|ring|pinky)_01/;
function ease(skin) {
  const { model, rest, posed, count, matrices, slot, weight } = skin, next = skin.next ??= neighbours(skin);
  const turns = model.hinges.map(({ rest: r, bone }) => 2 * Math.acos(Math.min(1, Math.abs(r.dot(bone.quaternion)))));
  const bends = model.hinges.map(({ name }, h) => smooth(...palmar.test(name) ? [.3, .9] : [.75, 1.35], turns[h]));
  const folded = (skin.folded ??= new Float64Array(count)).fill(0);
  if (!bends.some(b => b > 0)) return null;
  // The share of every point in the bends beside it.
  (skin.near ??= nearness(skin)).forEach((list, i) => { for (const [h, w] of list) folded[i] = Math.max(folded[i], w * bends[h]); });
  const blur = source => {
    let from = Float64Array.from(source);
    for (let pass = 0; pass < rounds; pass++) {
      const to = from.slice();
      for (let i = 0; i < count; i++) {
        const list = next[i], l = list.length;
        if (!l) continue;
        for (let k = 0; k < 3; k++) {
          let sum = 0;
          for (let j = 0; j < l; j++) sum += from[3 * list[j] + k];
          to[3 * i + k] = .5 * from[3 * i + k] + .5 * sum / l;
        }
      }
      from = to;
    }
    return from;
  };
  const still = skin.still ??= blur(rest), now = blur(posed), way = skin.way ??= new Float64Array(3 * count);
  way.fill(0);
  for (let i = 0; i < count; i++) if (folded[i] > 0) {
    const x = rest[3 * i] - still[3 * i], y = rest[3 * i + 1] - still[3 * i + 1], z = rest[3 * i + 2] - still[3 * i + 2];
    for (let r = 0; r < 3; r++) {
      let detail = 0;
      for (let k = 4 * i; k < 4 * i + 4; k++) if (weight[k]) {
        const m = matrices[slot[k]];
        detail += weight[k] * (m[4 * r] * x + m[4 * r + 1] * y + m[4 * r + 2] * z);
      }
      way[3 * i + r] = folded[i] * (now[3 * i + r] + detail - posed[3 * i + r]);
    }
  }
  for (let i = 0; i < 3 * count; i++) posed[i] += way[i];
  // The fold between the palm and a clenched finger is wide.
  const wide = [];
  skin.near.forEach((list, i) => {
    let most = 0;
    for (const [h, w] of list) if (palmar.test(model.hinges[h].name)) most = Math.max(most, w * smooth(1.1, 1.4, turns[h]));
    if (most > 0) wide.push(i, most);
  });
  even(skin, wide, way, 8);
  // Tight skin spans the hollows between the bones of the back.
  const tight = [];
  for (const { id, between, share } of skin.hollows ??= hollows(skin)) {
    const w = share * smooth(1.1, 1.4, Math.min(...between.map(h => turns[h])));
    if (w > 0) tight.push(id, w);
  }
  even(skin, tight, way, 10);
  skin.pose++;
  return way;
}

// The points on the back of the palm that lie between two knuckles or behind
// them, with the joints on both sides.
function hollows({ model, rest, region, count }) {
  const p = new Vector3(), q = new Vector3(), list = [];
  const roots = model.hinges.flatMap(({ name }, h) => palmar.test(name) ? [h] : []);
  for (let i = 0; i < count; i++) if (region[i] === PALM) for (let k = 1; k < roots.length; k++) {
    const between = [roots[k - 1], roots[k]], [a, b] = between.map(h => {
      const { bindP, bindQ } = model.hinges[h];
      p.fromArray(rest, 3 * i).sub(bindP);
      return [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(axis => p.dot(q.set(...axis).applyQuaternion(bindQ)));
    });
    if (a[0] * b[0] >= 0) continue;
    const y = .5 * (a[1] + b[1]), aside = Math.min(Math.abs(a[0]), Math.abs(b[0]));
    const share = smooth(.001, .005, aside) * smooth(-.04, -.026, y) * (1 - smooth(-.004, .004, y)) * (1 - smooth(-.008, -.003, Math.max(a[2], b[2])));
    if (share > .01) list.push({ id: i, between, share });
  }
  return list;
}

// How much each bend of a finger concerns a point: near the joint, most on the
// side that folds.
function nearness({ model, rest, region, count }) {
  const p = new Vector3(), q = new Vector3(), pad = new Vector3();
  return Array.from({ length: count }, (_, i) => {
    const list = [];
    for (const [h, { name, digit, bindP, bindQ }] of model.hinges.entries()) {
      const root = palmar.test(name);
      if (DIGITS[region[i]] !== digit && !(root && region[i] === PALM) || !(root || /_0[23]$/.test(name))) continue;
      p.fromArray(rest, 3 * i).sub(bindP);
      const y = p.dot(q.set(0, 1, 0).applyQuaternion(bindQ)), z = p.dot(pad.set(0, 0, 1).applyQuaternion(bindQ));
      const wide = root ? 1 - smooth(.008, .016, Math.abs(p.dot(q.set(1, 0, 0).applyQuaternion(bindQ)))) : 1;
      const w = wide * (1 - smooth(.009, root ? .02 : .016, Math.abs(y))) * (root ? smooth(-.002, .005, z) : .35 + .65 * smooth(-.004, .003, z));
      if (w > 0) list.push([h, w]);
    }
    return list;
  });
}

// Takes points, each followed by its share, some way to the middle of their
// neighbours.
function even({ posed, next }, points, way, passes) {
  const slip = new Float64Array(1.5 * points.length);
  for (let pass = 0; pass < passes; pass++) {
    for (let k = 0; k < points.length; k += 2) for (let r = 0, i = points[k], list = next[i]; r < 3; r++) {
      let sum = 0;
      for (const j of list) sum += posed[3 * j + r];
      slip[1.5 * k + r] = .5 * points[k + 1] * (sum / list.length - posed[3 * i + r]);
    }
    for (let k = 0; k < points.length; k += 2) for (let r = 0, o = 3 * points[k]; r < 3; r++) {
      way[o + r] += slip[1.5 * k + r];
      posed[o + r] += slip[1.5 * k + r];
    }
  }
}

// The palmar skin of a bent finger folds against itself. Where two of its links
// come closer than their flesh is thick, both end halfway between their bones,
// and meet there in one line.
const thinnest = .0025, plumpest = .0042;
function crease(skin, way) {
  const { model, rest, posed, count, region, matrices, link } = skin, next = skin.next ??= neighbours(skin), into = skin.into ??= new Float64Array(count), digits = skin.rays ??= DIGITS.map((digit, r) => {
    const links = skin.cores.filter(core => core.digit === r).map(({ hinge, end }) => {
      const { bindP, bindQ, bone, rest: straight } = model.hinges[hinge];
      return { hinge, bone, straight, from: bindP, to: end.clone().applyQuaternion(bindQ).add(bindP), a: new Vector3(), b: new Vector3() };
    });
    const p = new Vector3(), pad = new Vector3(), y = new Vector3();
    const own = Array.from({ length: count }, (_, i) => i).filter(i => region[i] === r && links.some(l => l.hinge === link[i])).map(i => {
      const { bindP, bindQ } = model.hinges[link[i]];
      p.fromArray(rest, 3 * i).sub(bindP);
      return { i, at: links.findIndex(l => l.hinge === link[i]), share: smooth(-.003, .001, p.dot(pad.set(0, 0, 1).applyQuaternion(bindQ))) };
    }).filter(({ share }) => share > 0);
    return { links, own };
  });
  const x = new Vector3(), foot = new Vector3(), other = new Vector3(), aim = new Vector3();
  const place = (m, v, to) => to.set(m[0] * v.x + m[1] * v.y + m[2] * v.z + m[3], m[4] * v.x + m[5] * v.y + m[6] * v.z + m[7], m[8] * v.x + m[9] * v.y + m[10] * v.z + m[11]);
  const nearest = ({ a, b }, p, to) => {
    const t = Math.max(0, Math.min(1, to.subVectors(b, a).dot(aim.subVectors(p, a)) / to.lengthSq()));
    return to.multiplyScalar(t).add(a);
  };
  const sunk = [], went = (skin.went ??= new Float64Array(count)).fill(0);
  let any = false;
  // The pads of a finger that is rolled up squeeze out between its links and
  // close the space that the bones leave there.
  const plump = (links, own, by) => {
    const full = skin.full ??= new Float64Array(count);
    let most = 0;
    for (const { i, at, share } of own) {
      full[i] = 0;
      if (at === 1) continue;
      x.fromArray(posed, 3 * i);
      nearest(links[at], x, foot);
      nearest(links[2 - at], x, aim2);
      const deep = x.distanceTo(foot), apart = x.distanceTo(aim2);
      const faces = other.subVectors(x, foot).dot(aim.subVectors(aim2, x)) / (deep * apart), half = .5 * (apart - deep) / Math.max(.5, faces);
      if (half > 0) most = Math.max(most, full[i] = by * share * smooth(.1, .6, faces) * Math.min(half, plumpest) * (1 - smooth(plumpest, 1.8 * plumpest, half)));
    }
    if (most < 1e-5) return;
    if (!any) way ??= (skin.way ??= new Float64Array(3 * count)).fill(0);
    any = true;
    for (let pass = 0; pass < 2; pass++) {
      const mean = own.map(({ i }) => .5 * full[i] + .5 * next[i].reduce((sum, j) => sum + full[j], 0) / next[i].length);
      own.forEach(({ i }, k) => { full[i] = mean[k]; });
    }
    for (const { i, at } of own) {
      if (full[i]) {
        x.fromArray(posed, 3 * i);
        nearest(links[at], x, foot);
        aim.subVectors(x, foot).setLength(full[i]);
        went[i] += full[i];
        for (let k = 0; k < 3; k++) {
          way[3 * i + k] += aim.getComponent(k);
          posed[3 * i + k] += aim.getComponent(k);
        }
      }
      full[i] = 0;
    }
  };
  for (const { links, own } of digits) {
    const bends = links.map(({ straight, bone }) => 2 * Math.acos(Math.min(1, Math.abs(straight.dot(bone.quaternion)))));
    const strength = smooth(.6, 1.1, Math.max(...bends.slice(1)));
    if (!strength) continue;
    for (const l of links) {
      place(matrices[1 + l.hinge], l.from, l.a);
      place(matrices[1 + l.hinge], l.to, l.b);
    }
    const rolled = links.length === 3 && !/^thumb/.test(model.hinges[links[0].hinge].name) ? smooth(1.3, 1.75, bends[1]) : 0;
    if (rolled) plump(links, own, rolled);
    for (const { i, at, share } of own) {
      x.fromArray(posed, 3 * i);
      nearest(links[at], x, foot);
      const deep = x.distanceTo(foot);
      let most = 0;
      links.forEach((l, k) => {
        if (k === at) return;
        // Towards the own bone until the other one is as far.
        let by = 0;
        for (let step = 0; step < 4; step++) {
          other.copy(x).lerp(foot, by / deep);
          const gap = other.distanceTo(nearest(l, other, aim2)) - (deep - by);
          if (gap >= -1e-5 && !step) return;
          const turn = other.sub(aim2).normalize().dot(aim.subVectors(foot, x).divideScalar(deep));
          by = Math.max(0, Math.min(deep - thinnest, by - gap / Math.max(.4, 1 + turn)));
        }
        most = Math.max(most, by);
      });
      into[i] = most;
    }
    if (!own.some(({ i }) => into[i] > 0)) continue;
    // Skin beside a deep point goes in with it, so that the line stays even.
    for (let pass = 0; pass < 4; pass++) {
      const least = own.map(({ i }) => next[i].reduce((sum, j) => sum + into[j], 0) / next[i].length);
      own.forEach(({ i }, k) => { into[i] = Math.max(into[i], least[k]); });
    }
    if (!any) way ??= (skin.way ??= new Float64Array(3 * count)).fill(0);
    any = true;
    for (const { i, at, share } of own) {
      if (!into[i]) continue;
      x.fromArray(posed, 3 * i);
      nearest(links[at], x, foot);
      const deep = x.distanceTo(foot);
      aim.subVectors(foot, x).multiplyScalar(strength * share * Math.max(0, Math.min(deep - thinnest, into[i])) / deep);
      sunk.push(i, strength * share * smooth(0, .0006, into[i]));
      went[i] += aim.length();
      for (let k = 0; k < 3; k++) {
        const d = aim.getComponent(k);
        way[3 * i + k] += d;
        posed[3 * i + k] += d;
      }
    }
    for (const { i } of own) into[i] = 0;
  }
  if (any) {
    // The web between two fingers goes where the skin round it went.
    const webs = skin.webs ??= Array.from({ length: count }, (_, i) => i).filter(i => region[i] === PALM && next[i].some(j => region[j] !== PALM));
    for (const i of webs) {
      const share = next[i].reduce((sum, j) => sum + smooth(0, .0006, went[j]), 0) / next[i].length;
      if (share > 0) sunk.push(i, share);
    }
    // Both sides of the fold are smooth where they come out of it.
    even(skin, sunk, way, 3);
    skin.pose++;
  }
  return way;
}
const aim2 = new Vector3();

// The muscles below the little finger that cup the palm thicken as they
// shorten, so the outer palm stands up beside a clenched little finger.
const thick = .0035;
function gather(skin, way) {
  const { model, rest, posed, count, region } = skin, bone = name => model.hinges.find(h => h.name.startsWith(name));
  const turned = h => h ? 2 * Math.acos(Math.min(1, Math.abs(h.rest.dot(h.bone.quaternion)))) : 0;
  const by = thick * smooth(.12, .4, turned(bone('pinky_metacarpal'))) * smooth(.5, 1.4, turned(bone('pinky_01')));
  if (!(by > 1e-5)) return way;
  const heel = skin.heel ??= (() => {
    const { along, normal } = model.palm, knuckle = bone('pinky_01').bindP, p = new Vector3(), across = new Vector3().crossVectors(along, normal), far = knuckle.dot(along);
    if (across.dot(knuckle) < 0) across.negate();
    return Float64Array.from({ length: count }, (_, i) => {
      if (region[i] !== PALM) return 0;
      p.fromArray(rest, 3 * i);
      const up = (p.dot(along) / far - .56) / .36, out = (p.dot(across) - knuckle.dot(across) + .001) / .017;
      return Math.exp(-up * up - out * out) * smooth(-.006, .004, p.dot(normal) - knuckle.dot(normal));
    });
  })();
  way ??= (skin.way ??= new Float64Array(3 * count)).fill(0);
  const { normal } = model.palm;
  for (let i = 0; i < count; i++) if (heel[i] > .01) for (let k = 0; k < 3; k++) {
    const d = by * heel[i] * normal.getComponent(k);
    way[3 * i + k] += d;
    posed[3 * i + k] += d;
  }
  skin.pose++;
  return way;
}

// Skin turns no sharp corner outwards. Where the joints have pulled a web into
// one, let the skin round it slip until it lies flat.
const flat = [Math.cos(1.3), Math.cos(2.1)];
function unfold(skin, way) {
  const { rest, posed, count, corners } = skin, next = skin.next ??= neighbours(skin), faces = corners.length / 3, normals = skin.facing ??= new Float64Array(3 * faces);
  const facing = (P, f, to) => {
    const a = 3 * corners[3 * f], b = 3 * corners[3 * f + 1], c = 3 * corners[3 * f + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.sqrt(x * x + y * y + z * z) || 1;
    to[3 * f] = x / l;
    to[3 * f + 1] = y / l;
    to[3 * f + 2] = z / l;
  };
  const between = (f, g) => normals[3 * f] * normals[3 * g] + normals[3 * f + 1] * normals[3 * g + 1] + normals[3 * f + 2] * normals[3 * g + 2];
  // Pairs of triangles that lie side by side at rest, with the corner of the
  // second that the first hasn't.
  const pairs = skin.sides ??= (() => {
    const seen = new Map(), list = [];
    for (let f = 0; f < faces; f++) facing(rest, f, normals);
    for (let f = 0; f < faces; f++) for (let k = 0; k < 3; k++) {
      const a = corners[3 * f + k], b = corners[3 * f + (k + 1) % 3], key = Math.min(a, b) * count + Math.max(a, b);
      if (!seen.has(key)) seen.set(key, f);
      else if (between(f, seen.get(key)) > .6) list.push(seen.get(key), f, corners[3 * f + (k + 2) % 3], a);
    }
    return Int32Array.from(list);
  })();
  const loose = new Float64Array(count), slip = new Float64Array(3 * count);
  let any = false;
  for (let pass = 0; pass < 8; pass++) {
    const points = new Set();
    for (let f = 0; f < faces; f++) facing(posed, f, normals);
    for (let k = 0; k < pairs.length; k += 4) {
      const f = pairs[k], g = pairs[k + 1], turn = between(f, g);
      if (turn > flat[0]) continue;
      const o = 3 * pairs[k + 2], a = 3 * pairs[k + 3];
      if ((posed[o] - posed[a]) * normals[3 * f] + (posed[o + 1] - posed[a + 1]) * normals[3 * f + 1] + (posed[o + 2] - posed[a + 2]) * normals[3 * f + 2] > 0) continue;
      const by = smooth(0, 1, (flat[0] - turn) / (flat[0] - flat[1]));
      for (const t of [f, g]) for (let c = 3 * t; c < 3 * t + 3; c++) {
        loose[corners[c]] = Math.max(loose[corners[c]], by);
        points.add(corners[c]);
      }
    }
    if (!points.size) break;
    if (!any && !way) way = (skin.way ??= new Float64Array(3 * count)).fill(0);
    any = true;
    for (const i of points) for (let k = 0; k < 3; k++) {
      let sum = 0;
      for (const j of next[i]) sum += posed[3 * j + k];
      slip[3 * i + k] = loose[i] * (sum / next[i].length - posed[3 * i + k]);
    }
    for (const i of points) {
      loose[i] = 0;
      for (let k = 0; k < 3; k++) {
        way[3 * i + k] += slip[3 * i + k];
        posed[3 * i + k] += slip[3 * i + k];
      }
    }
  }
  if (any) skin.pose++;
  return way;
}

// How deep the hand presses into itself. Most hands don't, and most of their
// points are further from the next digit than they moved since the last look,
// so only the others are looked at.
const least = [.0002, .0007], reach = .005;
const rooted = skin => skin.root ??= skin.link.map((k, i) => skin.region[i] && k >= 0 && /_01$/.test(skin.model.hinges[k].name));
function* deepest(skin) {
  const { members, surfaces, posed, count, outer, region, faces } = skin, root = rooted(skin);
  const seen = skin.seen ??= { posed: new Float64Array(3 * count).fill(NaN), room: new Map() }, travelled = new Float64Array(PALM + 1);
  for (let i = 0; i < count; i++) {
    const o = 3 * i, x = posed[o] - seen.posed[o], y = posed[o + 1] - seen.posed[o + 1], z = posed[o + 2] - seen.posed[o + 2], d = x * x + y * y + z * z;
    if (!(d <= travelled[region[i]])) travelled[region[i]] = d >= 0 ? d : Infinity;
  }
  for (let r = 0; r <= PALM; r++) travelled[r] = Math.sqrt(travelled[r]);
  seen.posed.set(posed);
  let most = 0;
  const look = (a, b) => {
    const key = 8 * a + b, samples = a === PALM || b !== PALM ? members[a] : outer[a], by = travelled[a] + travelled[b];
    if (!seen.room.has(key)) seen.room.set(key, new Float32Array(count));
    const room = seen.room.get(key), list = [];
    for (const i of samples) if (!((room[i] -= by) > 0)) {
      // What can't be told apart from its own skin is looked at again soon.
      room[i] = .0003;
      list.push(i);
    }
    if (list.length) probe(skin, list, surfaces[b], reach, (i, face, u, v, w, nx, ny, nz, gap) => {
      room[i] = Math.max(0, gap);
      if (-gap > most && !(region[i] === PALM && faces[face].some(k => root[k]))) most = -gap;
    }, (i, free) => { room[i] = free; });
  };
  for (const [a, b] of [...pairs, ...DIGITS.map((_, d) => [d, PALM])]) {
    look(a, b);
    yield;
    look(b, a);
    yield;
  }
  return most;
}

// Squeezes the few points that every level of a figure has, carries their ways
// to the many that are drawn, and lets those part what still presses.
const spare = .0008;
function pressing(coarse, skin) {
  const { count, posed, ids } = skin, { sourceEdges = [], sourceVertexCount: n } = skin.mesh.geometry.userData;
  const at = Int32Array.from(coarse.sources, i => ids[i]), has = new Uint8Array(count), between = [];
  for (const k of at) has[k] = 1;
  sourceEdges.forEach(([a, b], k) => {
    const id = ids[n + k];
    if (id < 0 || has[id]) return;
    has[id] = 1;
    between.push([id, ids[a], ids[b]]);
  });
  const start = new Float64Array(3 * coarse.count), way = new Float64Array(3 * count), moved = new Float64Array(3 * count), none = new Float64Array(3 * count);
  const apart = (a, b) => Math.sqrt((posed[3 * a] - posed[3 * b]) ** 2 + (posed[3 * a + 1] - posed[3 * b + 1]) ** 2 + (posed[3 * a + 2] - posed[3 * b + 2]) ** 2);
  return function* (eased) {
    at.forEach((k, i) => {
      for (let r = 0; r < 3; r++) {
        coarse.posed[3 * i + r] = posed[3 * k + r];
        start[3 * i + r] = eased ? eased[3 * k + r] : 0;
      }
      if (skin.folded) (coarse.folded ??= new Float64Array(coarse.count))[i] = skin.folded[k];
    });
    coarse.pose++;
    let strength = smooth(...least, yield* deepest(coarse));
    const pushed = strength && (yield* squeeze(coarse, eased && start, strength)), left = pushed && pushed !== start ? coarse.left : coarse.seen.room;
    moved.set(eased ?? none);
    if (left === coarse.left) {
      way.fill(0);
      at.forEach((k, i) => { for (let r = 0; r < 3; r++) way[3 * k + r] = pushed[3 * i + r] - start[3 * i + r]; });
      for (const [id, a, b] of between) for (let r = 0; r < 3; r++) way[3 * id + r] = .5 * ((a < 0 ? 0 : way[3 * a + r]) + (b < 0 ? 0 : way[3 * b + r]));
      for (let i = 0; i < 3 * count; i++) {
        moved[i] += way[i];
        posed[i] += way[i];
      }
      skin.pose++;
    }
    // A point between two others has as much room as either, less the way there.
    const { room: rooms } = skin.seen ??= { posed: new Float64Array(3 * count), room: new Map() };
    skin.seen.posed.set(posed);
    for (const [key, own] of left) {
      if (!rooms.has(key)) rooms.set(key, new Float32Array(count));
      const room = rooms.get(key);
      at.forEach((k, i) => { room[k] = own[i] - spare; });
      for (const [id, a, b] of between) room[id] = Math.max(0, a < 0 ? 0 : room[a] - apart(id, a), b < 0 ? 0 : room[b] - apart(id, b));
    }
    // Between the shared points the drawn skin is rounder, and can press alone.
    strength = Math.max(strength, smooth(...least, yield* deepest(skin)));
    let any = left === coarse.left;
    if (strength) {
      const { round } = parting(skin, moved, strength), inside = (_, i, r) => encloses(coarse, r, posed[3 * i], posed[3 * i + 1], posed[3 * i + 2]);
      for (let pass = 0; pass < 4 && (yield* round(inside)); pass++) any = true;
    }
    return meet(skin, moved) || any ? moved : eased;
  };
}

// Pads that hold each other don't touch in one point, as hard balls do. Their
// flesh swells into the narrow space round it, from both sides, and the thumb
// lies flat on the finger it meets. Adds the ways to `moved`.
const narrow = [.0006, .0013];
function meet(skin, moved) {
  const { members, surfaces, posed, faces, link, model, seen } = skin, soft = skin.soft ??= softness(skin);
  const end = skin.end ??= link.map(k => k >= 0 && /_03$/.test(model.hinges[k].name)), near = [];
  for (let d = 1; d < PALM; d++) for (const [a, b] of [[0, d], [d, 0]]) {
    const room = seen.room.get(8 * a + b), list = room ? members[a].filter(i => end[i] && soft[i] && room[i] < 2 * narrow[1]) : [];
    if (list.length) probe(skin, list, surfaces[b], reach, (i, face, u, v, w, nx, ny, nz, gap) => {
      const [p, q, r] = faces[face];
      if (!(gap > 0 && gap < narrow[1]) || !end[p] || !end[q] || !end[r]) return;
      const other = u * soft[p] + v * soft[q] + w * soft[r];
      near.push(i, -gap * (1 - smooth(...narrow, gap)) * soft[i] / (soft[i] + other), nx, ny, nz);
    });
  }
  for (let k = 0; k < near.length; k += 5) for (let r = 0; r < 3; r++) {
    const by = near[k + 1] * near[k + 2 + r];
    posed[3 * near[k] + r] += by;
    moved[3 * near[k] + r] += by;
  }
  if (near.length) skin.pose++;
  return near.length > 0;
}

// Moves the posed points of the skin out of each other and returns how far, or
// `eased` when nothing presses. `skin.posed` then holds the squeezed hand.
function* squeeze(skin, eased, strength, passes = 4) {
  const { posed, count } = skin, next = skin.next ??= neighbours(skin), moved = skin.moved ??= new Float64Array(3 * count);
  if (eased) moved.set(eased);
  else moved.fill(0);
  const { round, went, forget, left } = parting(skin, moved, strength);
  let any = false;
  for (let pass = 0; pass < passes && (yield* round(any ? within : () => true)); pass++) any = true;
  if (!any) return eased;
  const before = posed.slice();
  swell(skin, next, eased ? moved.map((v, i) => v - eased[i]) : moved, moved);
  level(skin, next, eased, moved);
  went(posed.map((v, i) => v - before[i]));
  forget();
  skin.pose++;
  for (let pass = 0; pass < 2 * passes && (yield* round()); pass++);
  skin.left = left();
  return moved;
}

// One round at a time, moves the points that press into each other apart and
// adds their ways to `moved`. Goes by what `deepest` has seen.
function parting(skin, moved, strength) {
  const { members, surfaces, posed, count, faces, region, outer, model } = skin, root = rooted(skin);
  const soft = skin.soft ??= softness(skin), next = skin.next ??= neighbours(skin);
  const push = skin.push ??= new Float64Array(3 * count), deep = skin.deep ??= new Float64Array(count);
  // Skin that lies in a fold has nowhere to go and leaves it to the other side.
  const bent = DIGITS.map(digit => model.hinges.find(h => h.digit === digit && /_01$/.test(h.name))).map(h => smooth(.5, 1.3, 2 * Math.acos(Math.min(1, Math.abs(h.rest.dot(h.bone.quaternion))))));
  const yields = soft.map((s, i) => s * (1 - Math.max(.85 * (skin.folded?.[i] ?? 0), root[i] ? .95 * bent[region[i]] : 0)));
  // A point between two others gives way to the deeper one.
  const give = (i, by, x, y, z) => {
    if (by <= deep[i]) return;
    deep[i] = by;
    push[3 * i] = by * x;
    push[3 * i + 1] = by * y;
    push[3 * i + 2] = by * z;
  };
  let sure = within;
  const press = (i, face, u, v, w, nx, ny, nz, gap) => {
    if (gap >= 0) return;
    const [a, b, c] = faces[face];
    // The root of a finger folds onto the palm, that is one skin.
    if (region[i] === PALM && [a, b, c].some(k => root[k])) return;
    if (gap < -.0005 && region[i] !== PALM && !sure(skin, i, Math.min(region[a], region[b], region[c]))) return;
    // Each side gives by its softness. What a point takes from a triangle, the
    // corners of the triangle share, so a hard nail sinks between them.
    const other = u * yields[a] + v * yields[b] + w * yields[c], all = yields[i] + other || 1, whole = -strength * gap, theirs = whole * other / all / (u * u + v * v + w * w);
    give(i, whole * yields[i] / all, nx, ny, nz);
    give(a, u * theirs, -nx, -ny, -nz);
    give(b, v * theirs, -nx, -ny, -nz);
    give(c, w * theirs, -nx, -ny, -nz);
  };
  // How far the skin of each digit went at most so far. Only a point with less
  // room than that needs another look.
  const gone = new Float64Array(PALM + 1), room = new Map();
  const look = (a, b) => {
    const key = 8 * a + b, by = gone[a] + gone[b];
    if (!room.has(key)) room.set(key, skin.seen.room.get(key).slice());
    const left = room.get(key), list = (a === PALM || b !== PALM ? members[a] : outer[a]).filter(i => left[i] <= by);
    for (const i of list) left[i] = by + .0003;
    if (list.length) probe(skin, list, surfaces[b], reach, (i, face, u, v, w, nx, ny, nz, gap) => {
      left[i] = by + Math.max(0, gap);
      press(i, face, u, v, w, nx, ny, nz, gap);
    }, (i, free) => { left[i] = by + free; });
  };
  const went = way => {
    const most = new Float64Array(PALM + 1);
    for (let i = 0; i < count; i++) {
      const x = way[3 * i], y = way[3 * i + 1], z = way[3 * i + 2];
      if (x || y || z) most[region[i]] = Math.max(most[region[i]], x * x + y * y + z * z);
    }
    most.forEach((d, r) => { gone[r] += Math.sqrt(d); });
  };
  return {
    went,
    // The room that every point still has.
    left: () => room.forEach((left, key) => { for (let i = 0; i < count; i++) left[i] -= gone[key >> 3] + gone[key & 7]; }) ?? room,
    // In a fold the nearest skin changes sides without any point going far.
    forget() { for (const left of room.values()) for (let i = 0; i < count; i++) if (root[i] || skin.folded?.[i] > .5) left[i] = 0; },
    // Asks `inside` whether a point that lies deep is in the other digit at all.
    *round(inside = within) {
      sure = inside;
      push.fill(0);
      deep.fill(0);
      for (const [a, b] of [...pairs, ...DIGITS.map((_, d) => [d, PALM])]) {
        look(a, b);
        look(b, a);
        yield;
      }
      // A tenth of a millimetre is left alone, and what is hardly deeper gives a
      // little, so that nothing jumps in a hand that closes slowly.
      const share = Math.min(1, 1e4 * deep.reduce((most, d) => Math.max(most, d), 0) - 1);
      if (share <= 0) return false;
      drag(skin, next);
      for (let i = 0; i < 3 * count; i++) push[i] *= share;
      went(push);
      for (let i = 0; i < 3 * count; i++) {
        moved[i] += push[i];
        posed[i] += push[i];
      }
      skin.pose++;
      return true;
    },
  };
}

// Skin is one sheet: what is pushed takes its neighbours along, and goes a
// little the way that they go.
function drag({ push, deep, soft, count }, next) {
  const own = push.slice();
  for (let i = 0; i < count; i++) {
    const list = next[i];
    let n = 0, x = 0, y = 0, z = 0;
    for (const j of list) if (deep[j]) {
      n++;
      x += own[3 * j];
      y += own[3 * j + 1];
      z += own[3 * j + 2];
    }
    if (!n) continue;
    const by = deep[i] ? .3 / n : Math.min(1, soft[i]) / list.length;
    [x, y, z].forEach((v, k) => { push[3 * i + k] = (deep[i] ? .7 * own[3 * i + k] : 0) + by * v; });
  }
}

// The thick skin of the palm bends in wide curves, so a dent draws in the skin
// around it.
function level({ posed, region, members }, next, eased, moved) {
  let from = Float64Array.from(moved, (v, i) => region[i / 3 | 0] === PALM ? v - (eased?.[i] ?? 0) : 0);
  const start = from;
  for (let pass = 0; pass < 3; pass++) {
    const to = from.slice();
    for (const i of members[PALM]) for (let k = 0; k < 3 && next[i].length; k++) {
      let sum = 0;
      for (const j of next[i]) sum += from[3 * j + k];
      to[3 * i + k] = .5 * from[3 * i + k] + .5 * sum / next[i].length;
    }
    from = to;
  }
  for (const i of members[PALM]) for (let k = 3 * i; k < 3 * i + 3; k++) {
    moved[k] += from[k] - start[k];
    posed[k] += from[k] - start[k];
  }
}

// Flesh does not vanish: what is pressed in comes up beside it.
// The heel of the palm is a loose cushion and rises round the fingertips.
const share = .45, cushion = 1.1;
function swell({ posed, count, soft, faces, region }, next, pushed, moved) {
  const pressed = new Float64Array(count), normal = new Float64Array(3 * count);
  for (let i = 0; i < count; i++) pressed[i] = Math.hypot(pushed[3 * i], pushed[3 * i + 1], pushed[3 * i + 2]);
  let spread = pressed.slice();
  for (let pass = 0; pass < 7; pass++) {
    const wider = spread.slice();
    for (let i = 0; i < count; i++) if (next[i].length) {
      let sum = 0;
      for (const j of next[i]) sum += spread[j];
      wider[i] = .5 * spread[i] + .5 * sum / next[i].length;
    }
    spread = wider;
  }
  for (const [a, b, c] of faces) {
    if (!(spread[a] + spread[b] + spread[c] > 1e-6)) continue;
    const ux = posed[3 * b] - posed[3 * a], uy = posed[3 * b + 1] - posed[3 * a + 1], uz = posed[3 * b + 2] - posed[3 * a + 2];
    const vx = posed[3 * c] - posed[3 * a], vy = posed[3 * c + 1] - posed[3 * a + 1], vz = posed[3 * c + 2] - posed[3 * a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) normal[3 * i + k] += n[k];
  }
  for (let i = 0; i < count; i++) {
    const by = (region[i] === PALM ? cushion : share * soft[i]) * Math.max(0, spread[i] - pressed[i]);
    if (by < 1e-6) continue;
    const l = Math.hypot(normal[3 * i], normal[3 * i + 1], normal[3 * i + 2]) || 1;
    for (let k = 0; k < 3; k++) {
      const d = by * normal[3 * i + k] / l;
      moved[3 * i + k] += d;
      posed[3 * i + k] += d;
    }
  }
}
