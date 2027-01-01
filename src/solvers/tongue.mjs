// The mouth driver supplies the opening, the root and a clear path through the
// dental arch. Bend the free blade in that frame. Coordinates in the mouth are
// millimetres left, back and up. Public points are in world metres.
import { CubicBezierCurve3, Matrix4, Quaternion, Vector3 } from 'three';
import { clamp, finite, handSide, known, smoothstep, triple } from './vectors.mjs';
import { prepareLick } from './lick.mjs';
import { isAdult } from '../shared/grown.mjs';
import { nearLips } from '../shared/lip-edge.mjs';

const vec = (x, y, z) => new Vector3(x, y, z);
const names = ['tongue_01', 'tongue_02', 'tongue_03', 'tongue_04'];
const ease = (a, b, x) => smoothstep((x - a) / (b - a));
const range = (x, name, min = 0) => {
  if (finite(x, name) < min || x > 1) throw RangeError(`Expected ${name} between ${min} and 1`);
  return x;
};
const point = (p, label) => vec(...triple(p?.isVector3 ? p.toArray() : p, label));

function blades({ lod, skeleton }) {
  const slots = names.map(name => skeleton.bones.findIndex(b => b.name === name));
  return [...new Set(lod.flat())].filter(m => ['Human_tongue', 'Human_mouth'].includes(m.material.name)).map(mesh => {
    const { skinIndex, skinWeight, position } = mesh.geometry.attributes, vertices = [];
    for (let i = 0; i < position.count; i++) {
      const weights = [];
      let share = 0;
      for (let j = 0; j < 4; j++) {
        const bone = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
        if (!w) continue;
        weights.push([bone, w]);
        if (slots.includes(bone)) share += w;
      }
      // Only positions rewritten on every ordinary mouth pose belong to us.
      if (share > .02) vertices.push({ i, weights, p: vec() });
    }
    return { mesh, position, vertices };
  });
}

// A supporting line on each lip, sampled along the fitted opening. Tilting
// the line lets the tip roll over the edge while the blade stays between lips.
function opening(body) {
  const { uv1 } = body.geometry.attributes, ids = nearLips(body, 10);
  return toLocal => {
    const lips = [[], []];
    for (const i of ids) {
      const p = body.getVertexPosition(i, vec()).applyMatrix4(body.matrixWorld).applyMatrix4(toLocal);
      if (Math.abs(p.x) < 24) lips[+(uv1.getY(i) > .5)].push(p);
    }
    return lips.map((lip, j) => {
      const sign = j ? -1 : 1;
      const profile = Array.from({ length: 41 }, (_, i) => {
        let low = Infinity, corner = Infinity, front = Infinity;
        const near = [];
        for (const p of lip) {
          const dx = Math.abs(p.x - (i - 20));
          if (dx > 3.7) continue;
          // Points come and go at the sides by degrees, so that nothing jumps when they do.
          const aside = 12 * Math.max(0, dx - 2.5) ** 2;
          low = Math.min(low, sign * p.z + aside);
          front = Math.min(front, p.y + aside);
          const edge = sign * p.z + .8 * p.y + .15 * dx ** 2 + aside;
          corner = Math.min(corner, edge);
          near.push([p, edge]);
        }
        // The edge runs between the points that are almost as far out as the outermost.
        const at = vec();
        let all = 0;
        for (const [p, edge] of near) {
          const w = Math.exp((corner - edge) / .2);
          at.addScaledVector(p, w);
          all += w;
        }
        at.divideScalar(all);
        return { low, corner, front, at };
      });
      return (x, key) => {
        const u = clamp(x + 20, 0, 39.999), i = Math.floor(u);
        const a = profile[i], b = profile[i + 1];
        if (key === 'at') return a.at.clone().lerp(b.at, u - i);
        return (1 - u + i) * a[key] + (u - i) * b[key];
      };
    });
  };
}

// Lifts a height above a floor. What lay lower stays lower, or the underside of a thin blade
// would come through its top.
const press = (z, floor) => floor + (z - floor + Math.hypot(z - floor, 1.2)) / 2;

// On withdrawal, the blade must lift over the lower crowns before sinking
// behind them. Track their leading edge on this jaw as it opens. The loose
// sides draw in behind the canines while the mouth is nearly closed.
function dentalArch({ lod, skeleton, bones }) {
  const teeth = lod[0].find(m => m.material.name === 'Human_teeth'), ids = [];
  if (teeth) {
    const jaw = skeleton.bones.indexOf(bones.jaw), { skinIndex } = teeth.geometry.attributes;
    for (let i = 0; i < skinIndex.count; i++) if (skinIndex.getX(i) === jaw) ids.push(i);
  }
  return (local, open, amount, held) => {
    let height = -Infinity, depth = 0, front = Infinity;
    const q = vec();
    for (const i of ids) {
      teeth.getVertexPosition(i, q).applyMatrix4(teeth.matrixWorld).applyMatrix4(local);
      if (Math.abs(q.x) < 14 && q.y < 20 && q.z > height) { height = q.z; depth = q.y; }
      if (Math.abs(q.x) < 9 && q.y < 14) front = Math.min(front, q.y);
    }
    return Object.assign(p => {
      if (height > -Infinity && (held || p.z < height + .6)) {
        const lift = ease(11 + 4 * held, 6, Math.abs(p.y - depth)) * ease(.4, .91, open) * Math.max(held, ease(1, .62, amount));
        p.z += lift * ((held ? press(p.z, height + .4) : height + .6) - p.z);
      }
      const side = ease(8, 12, Math.abs(p.x)) * ease(10, 17, p.y) * ease(31, 23, p.y);
      p.x *= 1 - .14 * side * ease(0, .08, open) * (1 - open);
      return p;
    }, { front });
  };
}

// Half the width of a tongue that is out, this many millimetres from its tip: a round
// end of 15 mm, and a little wider towards the teeth.
const outline = far => far < 15 ? 12.4 * Math.sqrt(Math.max(0, 1 - (1 - far / 15) ** 2)) : 12.4 + .05 * Math.min(20, far - 15);

// How high a point has to lie above the lower lip, or below the upper one: it may roll over the edge,
// `shy` millimetres in front of it.
function rim(lip, p, shy = 0) {
  const low = lip(p.x, 'low');
  return Math.max(low, lip(p.x, 'corner') - .8 * (p.y + shy), low + 4 * (lip(p.x, 'front') - shy - p.y));
}

function freePath(line, end, curl, amount, lips, contact, { over = 0, shy = 0 } = {}) {
  const start = line[2], tip = line[4], along = tip.clone().sub(start), length = along.length();
  along.normalize();
  const up = vec(0, along.z, -along.y);
  const a = start.clone().add(vec(over ? .35 * end.x : 0, -13, -2.6));
  const b = end.clone().add(vec((over < 0 ? -.4 : over ? -.2 : -.55) * end.x, 11 - 6 * Math.abs(curl), clamp(-9 - end.z, -7, 7) - 5 * curl));
  const curve = new CubicBezierCurve3(start, a, b, end);
  // Height of the original fourth joint above the chord. Remove the old bend
  // before laying the transverse sections perpendicular to the new one.
  const fourth = line[3].clone().sub(start), h = fourth.dot(up), bend = fourth.dot(along) / length;
  // A tip that reaches aside draws in and gets thicker.
  const aside = ease(3, 12, Math.abs(end.x));
  const offset = vec(), centre = vec(), tangent = vec(), through = ease(0, .025, amount), STEP = 2;
  // Half the width of the blade as it comes, at every other millimetre from its tip.
  let wide = [];
  const across = far => {
    const u = clamp(far / STEP, 0, wide.length - 1.001), i = Math.floor(u);
    return (1 - u + i) * wide[i] + (u - i) * wide[i + 1];
  };
  function measure(points) {
    const most = Array(Math.floor(length / STEP) + 1).fill(0);
    for (const p of points) {
      const far = Math.max(0, length - offset.subVectors(p, start).dot(along)) / STEP, first = Math.floor(far);
      // A point counts less for the farther of its two places, so none jumps from one to the next.
      for (const i of [first, first + 1]) if (i < most.length) most[i] = Math.max(most[i], Math.abs(p.x) * ease(1, .5, Math.abs(far - i)));
    }
    for (let i = 1; i < most.length; i++) most[i] = Math.max(most[i], .97 * most[i - 1]);
    wide = most.map((v, i) => .25 * (most[i - 1] ?? v) + .5 * v + .25 * (most[i + 1] ?? v));
  }
  const bent = p => {
    offset.subVectors(p, start);
    const t = clamp(offset.dot(along) / length, 0, 1);
    if (!t) return p;
    // The part outside the lips is no longer compressed by the incisors.
    // Restore some thickness there, keeping the very end on the same path.
    const free = ease(.5, .92, t) * ease(-10, -18, end.y);
    const rise = (offset.dot(up) - h * Math.min(t / bend, (1 - t) / (1 - bend))) * (1 + ((over > 0 ? .15 : .42) + .3 * aside * (1 - Math.abs(curl))) * free);
    curve.getPoint(t, centre);
    curve.getTangent(t, tangent);
    const norm = Math.hypot(tangent.y, tangent.z) || 1;
    const far = (1 - t) * length, width = 1 + ease(38, 22, far) * ((1 - .25 * aside) * outline(far + .6) / Math.max(1, across(far)) - 1);
    // The blade turns with its middle line, so its end stays round when it points aside. Where it runs
    // down it turns no further, or it would close up on itself.
    const ahead = Math.max(-tangent.y, .9 * tangent.length()), level = Math.hypot(tangent.x, ahead) || 1;
    centre.x += p.x * width * ahead / level;
    centre.y += p.x * width * tangent.x / level + tangent.z * rise / norm;
    centre.z -= tangent.y * rise / norm;
    p.lerp(centre, amount * ease(0, .35, t));
    // Keep a small margin around hard edges, relaxing it outside the arch.
    const z = p.z, limit = ease(-5, 0, p.y) * ease(16, 8, p.y);
    p.z = Math.min(p.z, 12 - 13 * limit);
    for (let k = 0; k < 2; k++) {
      const sign = k ? -1 : 1;
      const edge = rim(lips[k], p, k * shy) - .36;
      p.z = k && shy ? press(p.z, -edge) : sign * Math.min(sign * p.z, edge);
    }
    p.z = z + through * (p.z - z);
    // A tangent plane supports convex surfaces, even between triangle samples.
    if (contact) {
      const gap = offset.subVectors(p, contact.point).dot(contact.normal);
      if (gap < .08) p.addScaledVector(contact.normal, (.08 - gap) * contact.weight);
    }
    return p;
  };
  return Object.assign(bent, { measure });
}

// Rotate each joint with its segment. Pull the remaining soft-tissue correction
// back through the weighted skin matrix, including the share carried by the jaw.
function bendTongue(figure, meshes, world, local, deform, line) {
  const { bones, skeleton } = figure;
  for (const { mesh, vertices } of meshes) for (const { i, p } of vertices) {
    mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyMatrix4(local);
  }
  const all = meshes.flatMap(({ vertices }) => vertices.map(({ p }) => p));
  deform.measure?.(all);
  all.forEach(deform);
  // It lies on the lower lip.
  const sunk = deform.settle?.(all);
  if (sunk) all.forEach(sunk);
  const posed = line.map(p => deform(p.clone())).map(p => sunk ? sunk(p) : p);
  const frames = names.map((name, i) => {
    const dir = path => path[i + 1].clone().sub(path[i]).normalize();
    const turn = new Quaternion().setFromUnitVectors(dir(line), dir(posed));
    const delta = new Matrix4().makeRotationFromQuaternion(turn).setPosition(posed[i].clone().sub(line[i].clone().applyQuaternion(turn)));
    return world.clone().multiply(delta).multiply(local).multiply(bones[name].matrixWorld);
  });
  names.forEach((name, i) => {
    const bone = bones[name];
    bone.parent.matrixWorld.clone().invert().multiply(frames[i]).decompose(bone.position, bone.quaternion, bone.scale);
    bone.updateWorldMatrix(false, false);
  });
  const matrix = new Matrix4(), diff = vec();
  for (const { mesh, vertices, position } of meshes) {
    const transforms = [];
    for (const { i, p, weights } of vertices) {
      matrix.elements.fill(0);
      for (const [id, w] of weights) {
        const m = transforms[id] ??= skeleton.bones[id].matrixWorld.clone().multiply(skeleton.boneInverses[id]).multiply(mesh.bindMatrix);
        for (let j = 0; j < 16; j++) matrix.elements[j] += w * m.elements[j];
      }
      // Leave all identity morph offsets in place.
      mesh.getVertexPosition(i, diff).applyMatrix4(mesh.matrixWorld);
      p.applyMatrix4(world);
      matrix.invert();
      p.applyMatrix4(matrix).sub(diff.applyMatrix4(matrix));
      position.setXYZ(i, position.getX(i) + p.x, position.getY(i) + p.y, position.getZ(i) + p.z);
    }
    position.needsUpdate = true;
  }
  figure.mouth.points = posed.map(p => [p.y, p.z]);
  return posed.map(p => p.applyMatrix4(world));
}

// Bends what is out down in front of the lower incisors until it touches the lip.
function settle(points, lip, amount, front, shy) {
  const edge = lip(0, 'at');
  let gap = 6;
  // Points come and go at the sides of the lip by degrees, and so does a wide gap.
  for (const p of points) {
    const off = 6 * Math.max(ease(3, 5, Math.abs(p.y - edge.y)), ease(12, 15, Math.abs(p.x)));
    if (off < 6) gap = Math.min(gap, p.z + lip(p.x, 'low') - .4 + off);
  }
  if (gap <= 0) return null;
  gap *= ease(6, 4.5, gap);
  return p => {
    const z = p.z - amount * gap * ease(front - 2, front - 7.5, p.y);
    p.z = Math.max(z, Math.min(p.z, .36 - rim(lip, p, shy)));
    return p;
  };
}

export function createTongueMotion(figure) {
  if (!figure?.mouth || !isAdult(figure)) throw TypeError('Expected an assembled adult with a mouth');
  const body = figure.lod[0].find(m => m.material.name === 'Human_skin');
  const { skeleton, bones } = figure, inverse = skeleton.boneInverses[skeleton.bones.indexOf(bones.head)];
  const toHead = inverse.clone().multiply(body.material.userData.mouth.toMouth.clone().invert());
  const meshes = blades(figure), read = opening(body), arch = dentalArch(figure);

  function pose(controls = {}, entry = {}, loose = 1) {
    known(controls, ['protrusion', 'sweep', 'elevation', 'curl', 'lip', 'target'], 'Tongue');
    const { lip, target, protrusion = target || lip ? 1 : 0, sweep = 0, elevation = 0, curl = 0 } = controls;
    range(protrusion, 'protrusion');
    for (const [name, value] of Object.entries({ sweep, elevation, curl })) range(value, name, -1);
    if (lip !== undefined && (!['upper', 'lower'].includes(lip) || target)) throw RangeError('Choose an upper or lower lip or one target');
    if (!protrusion) { figure.setPose(entry); return { active: false }; }
    const open = ease(0, .35, protrusion), amount = ease(.18, .64, protrusion);
    const morphs = { ...entry.morphs };
    const blend = (name, value) => (morphs[name] ?? 0) * (1 - open) + value * open;
    morphs.jaw_open = blend('jaw_open', (.41 + .13 * protrusion) * loose);
    morphs.expr_lip_part = blend('expr_lip_part', .42 * loose * loose);
    morphs.expr_lip_stretch = blend('expr_lip_stretch', .23 * loose * loose);
    for (const name of ['expr_lip_seal', 'expr_lip_tuck', 'expr_lip_press', 'expr_lip_pucker', 'expr_lip_roll', 'expr_lip_funnel']) {
      if (morphs[name]) morphs[name] *= 1 - open;
    }
    figure.setPose({ ...entry, morphs, tongue: { out: ease(.1, .63, protrusion) }, mouth: { ...entry.mouth, side: 0 } });
    const surface = typeof target === 'function' ? target() : target;
    const aim = surface && point(surface.point ?? surface, 'target'), normal = surface?.normal && point(surface.normal, 'normal');
    if (normal?.lengthSq() === 0) throw RangeError('Expected a nonzero normal');
    const world = bones.head.matrixWorld.clone().multiply(toHead), local = world.clone().invert();
    const line = figure.mouth.points.map(([y, z]) => vec(0, y, z));
    const clear = arch(local, open, amount, +(loose < 1));
    let deform = clear, goal = aim;
    if (amount) {
      const lips = read(local);
      // Extend centrally through the incisors before following a target. In
      // particular, a hand still rising from the chest is well below the lip.
      const follow = ease(.55, 1, protrusion);
      const end = vec(13 * sweep * amount, -7 - 20 * protrusion + 4 * Math.abs(curl), -10 + (11 * elevation + 6 * curl) * follow);
      // Between lips that are nearly closed the few triangles of the blade must not cut the edge of the lower one.
      const shy = loose < 1 ? 5.5 : 0;
      let contact;
      if (lip) {
        const sign = lip === 'upper' ? 1 : -1;
        const edge = lips[+(sign < 0)](12 * sweep, 'at');
        goal = edge.clone().applyMatrix4(world);
        end.copy(edge).add(vec(0, sign > 0 ? -3.6 : -3.4, sign > 0 ? 5 : -2.4));
      } else if (aim) {
        const p = aim.clone().applyMatrix4(local);
        end.lerp(vec(clamp(p.x, -15, 15), clamp(p.y, -34, -9), clamp(p.z, -23, 3)), follow);
        // The side of a rounded tip can arrive well before its centre. Ease
        // the support in over a blade width and keep it through withdrawal.
        if (normal && normal.transformDirection(local).y > .5 && p.y < -8) {
          contact = { point: p, normal, weight: ease(26, 13, p.distanceTo(end)) };
        }
      }
      const bend = freePath(line, end, lip ? (lip === 'upper' ? 1 : -1) : curl, amount, lips, contact, { over: lip === 'lower' ? -1 : lip ? 1 : 0, shy });
      deform = Object.assign(p => clear(bend(p)), { measure: bend.measure, settle: aim || lip ? null : points => settle(points, lips[1], amount, clear.front, shy) });
    }
    const path = bendTongue(figure, meshes, world, local, deform, line);
    return { active: true, path, tip: path[4], target: goal, error: goal ? goal.distanceTo(path[4]) : undefined };
  }

  function gesture(name, phase, entry = {}) {
    range(phase, 'phase');
    const u = ease(.27, .73, phase), peak = ease(0, .28, phase) * ease(1, .72, phase);
    const expression = (name, w) => (entry.morphs?.[name] ?? 0) * (1 - peak) + w * peak;
    if (name === 'playful') return pose({ protrusion: peak, elevation: -.6, curl: -.67 + .3 * u, sweep: .25 * (2 * u - 1) },
      { ...entry, morphs: { ...entry.morphs, expr_smile_duchenne: expression('expr_smile_duchenne', .48), expr_brow_raise: expression('expr_brow_raise', .28) } });
    if (name === 'concentration') return pose({ protrusion: .76 * peak, sweep: .55, curl: -.45 },
      { ...entry, morphs: { ...entry.morphs, expr_brow_furrow: expression('expr_brow_furrow', .42), expr_lid_tighten: expression('expr_lid_tighten', .24) } }, .5);
    if (name === 'upper' || name === 'lower') return pose({ protrusion: peak, lip: name, sweep: (name === 'upper' ? .72 : 1) * (2 * u - 1) }, entry);
    throw RangeError('Expected playful, concentration, upper or lower');
  }
  function lick(item, { hand = 'right' } = {}) {
    const sample = prepareLick(figure, item, handSide(hand), toHead);
    return (phase, entry = {}) => sample(range(phase, 'phase'), pose, entry);
  }
  return { pose, gesture, lick };
}
