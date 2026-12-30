import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { DIGITS, handModel } from '../shared/hand-model.mjs';
import { handSkin, patch, patchPoint, poseSkin } from '../shared/hand-contact.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { planHandshape } from './handshapes.mjs';

const { clamp, smoothstep, smootherstep } = MathUtils;
const v = (x, y, z) => new Vector3(x, y, z);

// A tucked shirt runs down to the waistband of what is worn below, stands over
// it a little and turns in behind it. How far it leans in, and turns in, there.
const blouse = .005;
function tuckedIn(figure, { mesh, data: { belt, closure: { cotton } } }, shirt) {
  const level = figure.lod.find(meshes => meshes.includes(mesh));
  let top = -Infinity, band = 0, front = 0, near = Infinity;
  for (const { material, userData, geometry: { attributes: { position: p } } } of level) {
    if (material.name !== 'Garment_bottom' || userData.behind) continue;
    for (let i = 0; i < p.count; i++) {
      if (Math.abs(p.getX(i)) > .03 || p.getZ(i) < .05 || p.getY(i) <= top) continue;
      top = p.getY(i);
      band = p.getZ(i);
    }
  }
  for (let j = 0; j < cotton.length; j += 4) {
    const i = cotton[j], away = Math.abs(shirt.getX(i)) + Math.abs(shirt.getY(i) - belt);
    if (away < near) { near = away; front = shirt.getZ(i) + cotton[j + 1]; }
  }
  const lean = band ? Math.max(0, front - band - blouse) : 0;
  return { lean, into: band ? Math.max(0, front - band + .004) - lean : .02 };
}

// Work in pattern coordinates until the last step. The hands need the
// *skinned* button and eye, including torso lean, scale and root heading.
// The edge is held this far above the button and from its end, in metres.
const raise = .045, hem = .015;

function jacket(figure, panel, tail, surface) {
  const { mesh, data: { layers, forepart, closure: { buttons, hand, wool, cotton, lips, facing, tucked } } } = panel;
  const { quarters, seam } = tail.data, button = buttons.at(-1);
  function patch(object, stride, list, hardware = []) {
    const { geometry } = object, { position } = geometry.attributes;
    const mask = new Uint8Array(position.count);
    for (let i = 0; i < list.length; i += stride) mask[list[i]] = 1;
    for (const { first, end } of hardware) mask.fill(1, first, end);
    return { position, ...surface(geometry, mask) };
  }
  const front = patch(mesh, 4, wool, buttons), shirt = patch(layers[0], 4, cotton);
  const skirt = patch(tail.mesh, 4, [...quarters, ...seam.flatMap((id, i) => i % 2 ? [] : [id, 0, 0, 0])]);
  const linen = layers[0].geometry, closed = linen.index;
  const { belt } = panel.data, { lean, into } = tuckedIn(figure, panel, shirt.position);
  const leans = y => lean * (1 - smoothstep(y - belt, .006, .13));
  // The body of the coat runs on under the shirt and gives way with it, a little
  // further, as far as the front lies over it. Beside that it shows.
  const shell = figure.lod.flat().find(m => m.uuid === mesh.userData.coatInsert), under = [], { position } = shell.geometry.attributes;
  let side = .090;
  for (let j = 0, i = forepart.first + forepart.cols; j <= forepart.rows; j++, i += forepart.cols + 1) {
    if (front.position.getY(i) - belt < .13) side = Math.min(side, Math.abs(front.position.getX(i)));
  }
  for (let i = 0; lean && i < position.count; i++) {
    const back = position.getZ(i) > 0 ? (1 + .016 / lean) * leans(position.getY(i)) * (1 - smoothstep(Math.abs(position.getX(i)), side - .024, side)) : 0;
    if (back) under.push(i, back);
  }
  const body = patch(shell, 2, under), pieces = [front, shirt, skirt, body];
  const world = i => mesh.localToWorld(mesh.getVertexPosition(i, v()));
  const rest = i => v().fromBufferAttribute(front.position, i);
  // The spot that one hand holds, near the edge with the buttonhole, and the
  // way the cloth turns there to lie between thumb and index finger.
  const row = Array.from({ length: forepart.rows + 1 }, (_, j) => forepart.first + j * (forepart.cols + 1))
    .reduce((best, i) => Math.abs(rest(i).y - button.pivot.y - raise) < Math.abs(rest(best).y - button.pivot.y - raise) ? i : best);
  const spot = [0, 1, 2, 3, 4, 5].map(k => row + k).reduce((best, i) => Math.abs(rest(i).distanceTo(rest(row)) - hem) < Math.abs(rest(best).distanceTo(rest(row)) - hem) ? i : best);
  const held = rest(spot), slope = v(-.3 * hand, .3, .9).normalize(), roll = new Quaternion().setFromUnitVectors(v(0, 0, 1), slope);
  const pinched = [];
  for (let j = 0; j < wool.length; j += 4) if (wool[j + 3]) {
    const near = 1 - smoothstep(rest(wool[j]).distanceTo(held), .012, .042);
    if (near) pinched.push([wool[j], near]);
  }
  // The outside of the front where fingers can touch it, as a height over the
  // pattern. High points count more than low ones.
  const outside = [];
  for (let i = 0, p = v(); i < front.position.count; i++) if (p.fromBufferAttribute(front.position, i).z > 0 && Math.hypot(p.x, p.y - button.pivot.y) < .13) outside.push(i);
  function height(x, y) {
    const { array } = front.position;
    let sum = 1e-30, total = 0;
    for (const i of outside) {
      const away = (array[3 * i] - x) ** 2 + (array[3 * i + 1] - y) ** 2;
      if (away > .001) continue;
      const w = Math.exp(-away / .00012 + 250 * (array[3 * i + 2] - button.pivot.z));
      sum += w;
      total += w * array[3 * i + 2];
    }
    return sum > 1e-12 ? total / sum : -Infinity;
  }
  // What a hand closes on: the middle between its two pads, the direction from
  // the thumb to the index finger, the way the back of the hand looks and the
  // distance between the pads. Directions are those of the pattern. One hand
  // holds the edge with the buttonhole from above, its thumb behind the cloth and
  // the fingers in front.
  const edge = () => ({ at: world(spot), axis: slope, back: v(.6 * hand, .7, .2), width: .004 });
  // The other hand holds the rim from below, thumb and index finger on either
  // side of the button, which can be seen between them. The pads follow it into
  // the eye along the half that is still in front of the cloth.
  function rim(tilt, past, clear, open) {
    const centre = v(), p = v();
    for (let i = button.disc; i < button.end; i++) centre.add(mesh.localToWorld(mesh.getVertexPosition(i, p)));
    centre.multiplyScalar(1 / (button.end - button.disc));
    const near = Math.max(.002 + .004 * open, past), chord = 2 * Math.sqrt(Math.max(0, .0098 ** 2 - Math.min(near, .0098) ** 2));
    return { at: centre, off: v(0, 0, near + .010 * clear), axis: v(.93 * hand, -.37, 0).lerp(v(hand, 0, 0), tilt), back: v(-.1 * hand, -.5, .8).lerp(v(-.35 * hand, 0, .95), open),
      width: Math.max(.004, chord) };
  }
  // How the cloth yields at a distance from the button: a dent under the
  // fingertips, and two folds that run from the end of the eye up and down the front.
  function give(x, y, dent, fold) {
    let height = -dent * Math.exp(-(x * x + y * y) / .00034);
    for (const side of [-1, 1]) {
      const along = .64 * (x - .008) + side * .77 * y, across = .77 * (x - .008) - side * .64 * y;
      height += fold * smoothstep(along, .002, .010) * (1 - smoothstep(along, .012, .042)) * Math.exp(-across * across / .00004);
    }
    return height;
  }
  function apply(t) {
    for (const piece of pieces) piece.save();
    linen.index = t < .5 ? closed : linen.userData.sewnIndex;
    // Tip the button between the fingers, push it through the raised eye, let
    // the eye close and only then draw the front with the eye aside. The other
    // front follows as soon as the button is held again.
    const outer = smoothstep(t, .58, .76), inner = smoothstep(t, .71, .85);
    const grip = smoothstep(t, .22, .30) * (1 - smoothstep(t, .57, .74));
    const tilt = smoothstep(t, .27, .37) * (1 - smoothstep(t, .56, .61));
    const push = smoothstep(t, .35, .52), pushed = 1 - smoothstep(t, .54, .60);
    // The side with the buttons comes forward first.
    const spread = smoothstep(t, .57, .67);
    const shut = smoothstep(t, .54, .57), pass = smoothstep(push, .08, .4) * (1 - shut);
    // The fingers press a dent into the cloth, which pulls two folds towards the eye.
    const dent = .008 * smoothstep(push, .1, .75) * pushed, fold = .006 * smoothstep(tilt, .2, 1) * pushed;
    const p = front.position;
    for (let j = 0; j < wool.length; j += 4) {
      const id = wool[j];
      const x = p.getX(id), y = p.getY(id);
      p.setX(id, x + wool[j + 1] * (wool[j + 1] * hand > 0 ? outer : inner));
      p.setZ(id, p.getZ(id) + wool[j + 2] * smoothstep(t, .57, id >= facing ? .64 : .68) + .024 * grip * wool[j + 3] + (wool[j + 3] ? give(hand * (x - button.pivot.x), y - button.pivot.y, dent, fold) : 0));
    }
    // Between the pads the cloth stands off the body and follows the finger.
    const pinch = smoothstep(t, .16, .25) * (1 - smoothstep(t, .76, .84)), q = v();
    const pivot = rest(spot);
    for (const [id, near] of pinched) {
      q.fromBufferAttribute(p, id).sub(pivot);
      const flat = q.clone();
      q.applyQuaternion(roll).sub(flat).multiplyScalar(pinch * near);
      p.setXYZ(id, p.getX(id) + q.x, p.getY(id) + q.y, p.getZ(id) + q.z + .010 * pinch * near);
    }
    for (let j = 0; j < lips.length; j += 3) {
      const id = lips[j];
      p.setY(id, p.getY(id) + .0027 * pass * lips[j + 1] - shut * lips[j + 2]);
      p.setZ(id, p.getZ(id) - .0007 * pass * Math.abs(lips[j + 1]));
    }
    for (let j = 0; j < cotton.length; j += 4) {
      const id = cotton[j];
      const turn = cotton[j + 2] * Math.PI / 2;
      // Keep the side allowances caught under the moving edges. The
      // centre placket only flattens once there is room between them.
      const gap = cotton[j + 3], x = hand * shirt.position.getX(id);
      const width = x > 0 ? Math.max(.15, outer - (1 - outer) * .032 / gap) : .06 + .94 * inner;
      shirt.position.setX(id, hand * x * width);
      shirt.position.setZ(id, shirt.position.getZ(id) + cotton[j + 1] * smoothstep(t, .57, .645)
        - (into * (1 - Math.cos(turn)) + leans(shirt.position.getY(id))) * outer);
      if (turn) shirt.position.setY(id, shirt.position.getY(id) - tucked * (Math.sin(turn) - cotton[j + 2]) * outer);
    }
    for (let j = 0; j < under.length; j += 2) body.position.setZ(under[j], body.position.getZ(under[j]) - under[j + 1] * outer);
    // The quarters hang from the waist, so the hem trails the hands and
    // swings a little past its place before it settles.
    const after = clamp((t - .80) / .20, 0, 1), sway = .16 * Math.sin(2 * Math.PI * after) * (1 - after) ** 2;
    for (let j = 0; j < quarters.length; j += 4) {
      const id = quarters[j], low = smoothstep(panel.data.belt - skirt.position.getY(id), 0, .22);
      const late = (quarters[j + 1] * hand > 0 ? smoothstep(t, .58 + .06 * low, .76 + .08 * low) : smoothstep(t, .71 + .03 * low, .85 + .04 * low)) + low * sway;
      skirt.position.setX(id, skirt.position.getX(id) + quarters[j + 1] * late);
      skirt.position.setZ(id, skirt.position.getZ(id) + quarters[j + 2] * (smoothstep(t, .57 + .07 * low, .68 + .20 * low) + low * sway) + .024 * grip * quarters[j + 3]);
    }
    // Ease the seam allowance behind the shirt where the two lower
    // quarters part, keeping thigh movement in the original lap frame.
    for (let i = 0; i < seam.length; i += 2) {
      const id = seam[i];
      skirt.position.setZ(id, skirt.position.getZ(id) - seam[i + 1] * outer);
    }
    // Turn the disc edge-on and pass it behind the raised eye before
    // drawing the fronts apart. The unworked lower horn stays on its side.
    for (const part of buttons) {
      const { first, end, pivot, delta } = part;
      const active = part === button;
      // It is sewn on behind the edge of its own front. Out of sight it slips back there.
      const aside = active ? MathUtils.lerp(.019 / Math.abs(delta.x) * smoothstep(t, .54, .61), 1, inner) : inner;
      const a = active ? -tilt * 1.45 : 0, c = Math.cos(a), s = Math.sin(a);
      const z = delta.z * spread + (active ? grip * (.035 - .030 * push) : 0);
      for (let i = first; i < end; i++) {
        const dy = p.getY(i) - pivot.y, dz = p.getZ(i) - pivot.z;
        // The soft thread pivots at the eye. Only the horn is rigid.
        if (i < part.disc) {
          const along = (i - first) / (part.disc - first);
          const base = grip * .013 * (1 - smoothstep(t, .43, .55));
          const pull = MathUtils.lerp(base, z, Math.floor(4 * along) / 3);
          p.setX(i, p.getX(i) + delta.x * aside);
          p.setZ(i, p.getZ(i) + pull);
        } else {
          p.setXYZ(i, p.getX(i) + delta.x * aside, pivot.y + c * dy - s * dz, pivot.z + z + s * dy + c * dz);
        }
      }
    }
    for (const piece of pieces) piece.update();
    const eye = world(button.eye).lerp(world(button.first - 1), .5);
    // How far the disc stands behind the outside of the cloth.
    const past = grip * (.030 * push - .011) - dent;
    // Once it is let go the fingers wait in front of the cloth until the edge has passed.
    const clear = smoothstep(t, .54, .58) * (1 - smoothstep(t, .67, .71));
    return { eye, horn: world(button.anchor), hand, open: outer, edge: edge(), button: rim(tilt, past - .002 * pushed, clear, inner), height };
  }
  const restore = () => {
    for (const piece of pieces) piece.restore();
    linen.index = closed;
  };
  // The pattern of the outfit with the fronts drawn fully apart. It is asked
  // for while they are held open, so everything is put back as it was.
  function part(cut) {
    const cloth = [mesh, layers[0], tail.mesh], parted = new Map(cut), geometries = [...cloth, shell].map(m => m.geometry.attributes);
    const copy = () => geometries.map(({ position, normal }) => [position.array.slice(), normal.array.slice()]);
    const write = kept => geometries.forEach(({ position, normal }, i) => { position.array.set(kept[i][0]); normal.array.set(kept[i][1]); });
    const shown = copy(), { index } = linen;
    restore();
    const base = copy();
    for (const m of cloth) m.geometry.attributes.position.array.set(cut.get(m));
    apply(1);
    for (const m of cloth) parted.set(m, m.geometry.attributes.position.array.slice());
    write(base);
    for (const piece of pieces) piece.save();
    write(shown);
    linen.index = index;
    return parted;
  }
  return { apply, restore, part };
}

const FREE = ['middle', 'ring', 'pinky'], bends = [-.1, .1, .25, .4, .55, .7, .85, 1];
const mix = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);

function hands(figure, helpers) {
  const { skeleton, bones, root } = figure;
  const frame = new Matrix4(), spine = bones.spine_02;
  const inverse = skeleton.boneInverses[skeleton.bones.indexOf(spine)];
  const arms = [1, -1].map(sign => {
    const side = sign > 0 ? 'l' : 'r', joints = [];
    bones['clavicle_' + side].traverse(b => { if (b.isBone) joints.push([b, b.quaternion.clone()]); });
    const model = handModel(skeleton, side), skin = handSkin(skeleton, side);
    if (!model.complete || !skin) throw new RangeError('Button action requires articulated thumbs and index fingers');
    // Where the pads of index and thumb lie in the hand.
    const pads = (values, index) => {
      poseSkin(skin, values);
      return [index, 'thumb.pad'].map(name => patchPoint(skin, patch(skin, name)));
    };
    // Where a finger would lie, bent more and more. The last bend is the shape.
    const spread = shape => bends.map(bend => {
      poseSkin(skin, shape.map((value, i) => ['mcp', 'pip', 'dip'].includes(model.angles[i].control) ? value * bend : value));
      return FREE.map(digit => ['tip', 'pad', 'back', 'middle.pad', 'middle.back'].map(place => patchPoint(skin, patch(skin, digit + '.' + place))));
    });
    return { spread, sign, side, hand: bones['hand_' + side], joints: joints.filter(([b]) => !model.hinges.some(h => h.bone === b || h.helper === b || h.pad === b)), model, pads };
  });
  // One pinch, closed and open, with the distance between the pads.
  function pinch({ side, pads }, name, index) {
    const shapes = ['_pinch', '_open'].map(state => planHandshape(skeleton, side, name + state).values);
    return { shapes, index, gap: shapes.map(values => { const [a, b] = pads(values, index); return a.distanceTo(b); }) };
  }
  let active = false;
  function apply(t, { edge, button, hand, height }) {
    // The hand at the edge leads. The other lets the button through the eye
    // and takes it again to draw its side open.
    const phases = steady => steady
      ? { reach: smootherstep(t, 0, .23), close: smoothstep(t, .16, .25), let: smoothstep(t, .76, .84), back: smootherstep(t, .78, 1) }
      : { reach: smootherstep(t, .02, .25), close: smoothstep(t, .18, .26), let: smoothstep(t, .54, .58), again: smoothstep(t, .66, .71) * (1 - smoothstep(t, .84, .89)), back: smootherstep(t, .85, 1) };
    if (!t || t === 1) return;
    active = true;
    frame.multiplyMatrices(spine.matrixWorld, inverse);
    const scale = v().setFromMatrixScale(frame).x;
    const direction = (x, y, z) => v(x, y, z).transformDirection(frame);
    const out = direction(0, 0, 1), pattern = frame.clone().invert();
    for (const arm of arms) {
      const { sign, side, joints, hand: palm, model, pads } = arm, idle = arm.idle = model.measure();
      for (const [b, base] of joints) base.copy(b.quaternion);
      const steady = sign === hand, { shapes: [shut, open], index, gap } = arm.grip ??= steady ? pinch(arm, 'edge', 'index.pad') : pinch(arm, 'button', 'index.pad'), hold = steady ? edge : button;
      const phase = phases(steady), grip = phase.close * (1 - phase.let) + (phase.again ?? 0);
      const reach = phase.reach * (1 - phase.back);
      // Fingers open on the way and shut on the contact.
      const wide = hold.width + .014 * (1 - grip), axis = direction(...hold.axis), back = direction(...hold.back);
      const middle = hold.at.clone().add(hold.off ? direction(...hold.off).multiplyScalar(hold.off.length() * scale) : v()).addScaledVector(out, MathUtils.lerp(.038, .008, phase.let) * scale * (1 - grip));
      const shape = mix(shut, open, clamp((wide - gap[0]) / (gap[1] - gap[0]), 0, 1)), tips = pads(shape, index);
      // Both pads face each other across what they hold. About that line the
      // hand turns until its back is to the viewer.
      const own = tips[0].clone().sub(tips[1]).normalize();
      const facing = basis(axis, back).multiply(basis(own, model.palm.normal.clone().negate()).invert());
      const goal = { position: middle.clone(), fingerDir: model.palm.along.clone().applyQuaternion(facing), palmNormal: model.palm.normal.clone().applyQuaternion(facing),
        elbowPole: v().setFromMatrixPosition(bones['upperarm_' + side].matrixWorld).addScaledVector(direction(.55 * sign, -.9, -.25), .34 * scale) };
      goal.position.addScaledVector(goal.fingerDir, -.10 * scale);
      const place = () => {
        solveHandChain(skeleton, side, goal, { spine: false });
        palm.updateWorldMatrix(true, false);
        return tips.map(p => palm.localToWorld(p.clone()));
      };
      for (let i = 0; i < 4; i++) {
        const [one, two] = place();
        goal.position.add(middle).sub(one.lerp(two, .5));
      }
      place();
      // The free fingers bend as far as the cloth in front of them allows.
      const most = steady ? .62 : .75;
      const lies = arm.grip.lies ??= arm.grip.shapes.map(arm.spread), blend = clamp((wide - gap[0]) / (gap[1] - gap[0]), 0, 1);
      const bent = FREE.map((digit, f) => {
        let bend = bends[0], free = 1;
        for (let k = 1; k < bends.length && free; k++) {
          const room = Math.min(...lies[0][k][f].map((p, i) => {
            const q = palm.localToWorld(p.clone().lerp(lies[1][k][f][i], blend)).applyMatrix4(pattern);
            return q.z - height(q.x, q.y);
          }));
          free *= smoothstep(room, -.002, .005);
          bend += (bends[k] - bends[k - 1]) * free;
        }
        return Math.min(MathUtils.lerp(bend, 1, steady ? 0 : smoothstep(t, .60, .72)), most);
      });
      // Neighbours go together, and fan out as they straighten, or one would
      // run into the other.
      for (const f of [1, 0, 1, 2]) bent[f] = Math.min(bent[f], (bent[f - 1] ?? 1) + .1, (bent[f + 1] ?? 1) + .1);
      FREE.forEach((digit, f) => {
        const at = control => model.find[digit + '.' + control].index;
        for (const control of ['mcp', 'pip', 'dip']) shape[at(control)] *= bent[f];
        shape[at('spread')] -= .02 + .09 * f * (1 - bent[f]);
      });
      // One finger after another takes its place, and relaxes again.
      model.apply(idle.map((value, i) => {
        const late = .07 * DIGITS.indexOf(model.angles[i].digit);
        return value + (shape[i] - value) * smoothstep(phase.reach, .1 + late, .6 + late) * (1 - smoothstep(phase.back, late, .5 + late));
      }));
      // The elbow bends first and straightens last, which takes the hand round
      // the front of the coat.
      for (const [b, base] of joints) b.quaternion.slerp(base, b.name === 'lowerarm_' + side ? (1 - reach) ** 1.4 : 1 - reach);
    }
    helpers();
    root.updateMatrixWorld(true);
  }
  return { apply, restore() {
    if (!active) return;
    active = false;
    for (const { joints, model, idle } of arms) {
      for (const [b, base] of joints) b.quaternion.copy(base);
      model.apply(idle);
    }
    helpers();
    root.updateMatrixWorld(true);
  } };
}

// The rotation that has `x` as its first axis and keeps `y` as close as it can.
function basis(x, y) {
  const across = y.clone().addScaledVector(x, -x.dot(y)).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, across, x.clone().cross(across)));
}

export function buttonAction(figure, panels, surface) {
  const jackets = panels.filter(p => p.kind === 'lapels' && p.data.closure);
  if (!jackets.length) throw new RangeError('Button action requires a single-breasted blazer');
  const arms = hands(figure, jackets[0].data.closure.createHelperDriver(figure)), cache = new Map();
  let active;
  return {
    apply(t) {
      const panel = jackets.find(p => p.mesh.visible);
      if (!panel) return;
      if (!cache.has(panel)) {
        const tail = panels.find(p => p.kind === 'tails' && p.mesh.visible && p.data.quarters.length);
        cache.set(panel, jacket(figure, panel, tail, surface));
      }
      active = cache.get(panel);
      const pose = active.apply(t);
      arms.apply(t, pose);
      return pose;
    },
    part: cut => active.part(cut),
    restore() { active?.restore(); active = null; arms.restore(); },
  };
}
