import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { handModel } from '../shared/hand-model.mjs';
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
  for (const { material, geometry: { attributes: { position: p } } } of level) {
    if (material.name !== 'Garment_bottom') continue;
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
function jacket(figure, panel, tail, surface) {
  const { mesh, data: { layers, forepart, closure: { buttons, hand, wool, cotton, lips, facing } } } = panel;
  const { quarters, seam } = tail.data, button = buttons.at(-1);
  function patch(object, stride, list, hardware = []) {
    const { geometry } = object, { position } = geometry.attributes;
    const mask = new Uint8Array(position.count);
    for (let i = 0; i < list.length; i += stride) mask[list[i]] = 1;
    for (const { first, end } of hardware) mask.fill(1, first, end);
    return { position, ...surface(geometry, mask) };
  }
  const front = patch(mesh, 4, wool, buttons), shirt = patch(layers[0], 4, cotton);
  const skirt = patch(tail.mesh, 4, quarters);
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
  // One pad presses on the wool just inside its free edge, the other comes
  // round the edge to the back.
  const height = i => mesh.geometry.attributes.position.getY(i);
  const row = Array.from({ length: forepart.rows + 1 }, (_, j) => forepart.first + j * (forepart.cols + 1))
    .reduce((best, i) => Math.abs(height(i) - button.pivot.y - .060) < Math.abs(height(best) - button.pivot.y - .060) ? i : best);
  function hold() {
    const edge = world(row), inner = [1, 2, 3, 4].map(k => world(row + k)).find(p => p.distanceTo(edge) > .009) ?? world(row + 4);
    const above = world(row + forepart.cols + 1), scale = mesh.matrixWorld.getMaxScaleOnAxis();
    const across = inner.clone().sub(edge), normal = across.clone().cross(above.sub(edge)).normalize();
    if (normal.dot(v(0, 0, 1).transformDirection(mesh.matrixWorld)) < 0) normal.negate();
    const p = edge.addScaledVector(across.normalize(), .008 * scale);
    return [p.clone().addScaledVector(normal, -.004 * scale), p.addScaledVector(normal, .0008 * scale)];
  }
  // The two sides of the horn that the index and the thumb close on. It tips
  // about the line between them.
  function rim() {
    const across = v(hand, 0, 0).transformDirection(mesh.matrixWorld), p = v();
    let most = -Infinity, least = Infinity;
    const centre = v();
    for (let i = button.disc; i < button.end; i++) {
      const d = mesh.localToWorld(mesh.getVertexPosition(i, p)).dot(across);
      centre.add(p);
      most = Math.max(most, d);
      least = Math.min(least, d);
    }
    centre.multiplyScalar(1 / (button.end - button.disc));
    return [most, least].map(d => centre.clone().addScaledVector(across, d - centre.dot(across)));
  }
  function apply(t) {
    for (const piece of pieces) piece.save();
    const open = smoothstep(t, .50, .76);
    const grip = smoothstep(t, .26, .41) * (1 - smoothstep(t, .55, .74));
    const tilt = smoothstep(t, .32, .43) * (1 - smoothstep(t, .51, .62));
    const push = smoothstep(t, .40, .51);
    const p = front.position;
    for (let j = 0; j < wool.length; j += 4) {
      const id = wool[j];
      p.setX(id, p.getX(id) + wool[j + 1] * open);
      const spread = id >= facing ? smoothstep(t, .49, .60) : open;
      p.setZ(id, p.getZ(id) + wool[j + 2] * spread + .024 * grip * wool[j + 3]);
    }
    for (let j = 0; j < lips.length; j += 3) {
      const id = lips[j];
      p.setY(id, p.getY(id) + lips[j + 1] * (.0037 * grip + .0007 * open - lips[j + 2] * (grip + open - grip * open)));
    }
    for (let j = 0; j < cotton.length; j += 4) {
      const id = cotton[j];
      const turn = cotton[j + 2] * Math.PI / 2;
      // Keep the side allowances caught under the moving edges. The
      // centre placket only flattens once there is room between them.
      const gap = cotton[j + 3], x = hand * shirt.position.getX(id);
      const width = x > 0 ? Math.max(.15, open - (1 - open) * .032 / gap) : .06 + .94 * open;
      shirt.position.setX(id, hand * x * width);
      shirt.position.setZ(id, shirt.position.getZ(id) + cotton[j + 1] * smoothstep(t, .526, .607)
        - (into * (1 - Math.cos(turn)) + leans(shirt.position.getY(id))) * open);
      if (turn) shirt.position.setY(id, shirt.position.getY(id) - .010 * Math.sin(turn) * open);
    }
    for (let j = 0; j < under.length; j += 2) body.position.setZ(under[j], body.position.getZ(under[j]) - under[j + 1] * open);
    // The quarters hang from the waist, so the hem trails the hands and
    // swings a little past its place before it settles.
    const rest = clamp((t - .74) / .26, 0, 1), sway = .16 * Math.sin(2 * Math.PI * rest) * (1 - rest) ** 2;
    for (let j = 0; j < quarters.length; j += 4) {
      const id = quarters[j], low = smoothstep(panel.data.belt - skirt.position.getY(id), 0, .22);
      const late = smoothstep(t, .50 + .07 * low, .76 + .07 * low) + low * sway;
      skirt.position.setX(id, skirt.position.getX(id) + quarters[j + 1] * late);
      skirt.position.setZ(id, skirt.position.getZ(id) + quarters[j + 2] * late + .024 * grip * quarters[j + 3]);
    }
    // Ease the seam allowance behind the shirt where the two lower
    // quarters part, keeping thigh movement in the original lap frame.
    for (let i = 0; i < seam.length; i += 2) {
      const id = seam[i];
      skirt.position.setZ(id, skirt.position.getZ(id) - seam[i + 1] * open);
    }
    // Turn the disc edge-on and pass it behind the raised eye before
    // drawing the fronts apart. The unworked lower horn stays on its side.
    for (const part of buttons) {
      const { first, end, pivot, delta } = part;
      const active = part === button;
      const a = active ? tilt * 1.54 : 0, c = Math.cos(a), s = Math.sin(a);
      const z = delta.z * open + (active ? grip * (.035 - .025 * push) : 0);
      for (let i = first; i < end; i++) {
        const dy = p.getY(i) - pivot.y, dz = p.getZ(i) - pivot.z;
        // The soft thread pivots at the eye. Only the horn is rigid.
        if (i < part.disc) {
          const along = (i - first) / (part.disc - first);
          const base = grip * .013 * (1 - smoothstep(t, .44, .54));
          const pull = MathUtils.lerp(base, z, Math.floor(4 * along) / 3);
          p.setX(i, p.getX(i) + delta.x * open);
          p.setZ(i, p.getZ(i) + pull);
        } else {
          p.setXYZ(i, p.getX(i) + delta.x * open, pivot.y + c * dy - s * dz, pivot.z + z + s * dy + c * dz);
        }
      }
    }
    for (const piece of pieces) piece.update();
    const eye = world(button.eye).lerp(world(button.first - 1), .5);
    const horn = world(button.anchor);
    return { eye, horn, hand, open, hold: hold(), rim: rim() };
  }
  const restore = () => { for (const piece of pieces) piece.restore(); };
  // The pattern of the outfit with the fronts drawn fully apart. It is asked
  // for while they are held open, so everything is put back as it was.
  function part(cut) {
    const cloth = [mesh, layers[0], tail.mesh], parted = new Map(cut), geometries = cloth.map(m => m.geometry.attributes);
    const copy = () => geometries.map(({ position, normal }) => [position.array.slice(), normal.array.slice()]);
    const write = kept => geometries.forEach(({ position, normal }, i) => { position.array.set(kept[i][0]); normal.array.set(kept[i][1]); });
    const shown = copy();
    restore();
    const base = copy();
    for (const m of cloth) m.geometry.attributes.position.array.set(cut.get(m));
    apply(1);
    for (const m of cloth) parted.set(m, m.geometry.attributes.position.array.slice());
    write(base);
    for (const piece of pieces) piece.save();
    write(shown);
    return parted;
  }
  return { apply, restore, part };
}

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
    const pads = values => {
      poseSkin(skin, values);
      return ['index.pad', 'thumb.pad'].map(name => patchPoint(skin, patch(skin, name)));
    };
    // One pinch, closed and open, with the distance between the pads.
    const pinch = names => {
      const shapes = names.map(name => {
        const values = Float64Array.from(planHandshape(skeleton, side, name).values);
        // The folded fingers hold nothing here and lie loosely side by side.
        for (const [digit, loose] of [['ring', .02], ['pinky', .05]]) values[model.find[digit + '.spread'].index] -= loose;
        return values;
      });
      return { shapes, gap: shapes.map(values => { const [a, b] = pads(values); return a.distanceTo(b); }) };
    };
    return { sign, side, hand: bones['hand_' + side], joints: joints.filter(([b]) => !model.hinges.some(h => h.bone === b || h.helper === b)), model, pads, pinch };
  });
  let active = false;
  function apply(t, { hold, rim, hand }) {
    // The steady hand leads. The working hand lets the button through the eye
    // and takes it again to draw its side open.
    const phases = steady => steady
      ? { reach: smootherstep(t, 0, .25), close: smoothstep(t, .17, .27), let: smoothstep(t, .72, .78), back: smootherstep(t, .74, .97) }
      : { reach: smootherstep(t, .03, .28), close: smoothstep(t, .20, .29), let: smoothstep(t, .50, .56), again: smoothstep(t, .59, .65) * (1 - smoothstep(t, .73, .79)), back: smootherstep(t, .74, 1) };
    if (!t || t === 1) return;
    active = true;
    frame.multiplyMatrices(spine.matrixWorld, inverse);
    const scale = v().setFromMatrixScale(frame).x;
    const axis = (x, y, z) => v(x, y, z).transformDirection(frame);
    const out = axis(0, 0, 1);
    for (const arm of arms) {
      const { sign, side, joints, hand: palm, model, pads } = arm, idle = arm.idle = model.measure();
      for (const [b, base] of joints) base.copy(b.quaternion);
      const steady = sign === hand, { shapes: [shut, open], gap } = arm[steady ? 'hook' : 'edge'] ??= arm.pinch(steady ? ['hook_pinch', 'hook_open'] : ['edge_pinch', 'edge_open']);
      const phase = phases(steady), grip = phase.close * (1 - phase.let) + (phase.again ?? 0);
      const reach = phase.reach * (1 - phase.back);
      const [index, thumb] = steady ? hold : rim;
      // Fingers open on the way and shut on the contact.
      const spread = index.clone().sub(thumb), width = spread.length();
      const wide = width + (steady ? .034 : .016) * scale * (1 - grip);
      spread.normalize();
      const middle = index.clone().add(thumb).multiplyScalar(.5).addScaledVector(out, .024 * scale * (1 - grip));
      // The steady hand reaches in past the edge, the other comes from the side.
      const fingerDir = steady ? axis(-.80 * sign, -.25, -.55) : axis(-.90 * sign, -.41, -.13);
      const palmNormal = steady ? axis(.50 * sign, -.20, -.80) : axis(.12 * sign, .18, -.98);
      palmNormal.addScaledVector(fingerDir, -palmNormal.dot(fingerDir)).normalize();
      const shoulder = v().setFromMatrixPosition(bones['upperarm_' + side].matrixWorld);
      const elbowPole = shoulder.addScaledVector(axis(sign, -1, -.10), .34 * scale);
      const goal = { position: middle.clone().addScaledVector(fingerDir, -.10 * scale), fingerDir, palmNormal, elbowPole };
      const shape = mix(shut, open, clamp((wide / scale - gap[0]) / (gap[1] - gap[0]), 0, 1)), tips = pads(shape);
      // Both pads face each other across what they hold. The steady hand
      // turns about that line until it comes from its own side and leaves both
      // grips in view.
      const line = tips[0].clone().sub(tips[1]).normalize(), x = v().crossVectors(fingerDir, palmNormal), own = v().crossVectors(model.palm.along, model.palm.normal);
      const facing = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, fingerDir, palmNormal))
        .multiply(new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(own, model.palm.along, model.palm.normal)).invert());
      facing.premultiply(new Quaternion().setFromUnitVectors(line.applyQuaternion(facing), spread))
        .premultiply(new Quaternion().setFromAxisAngle(spread, (steady ? -1.75 : .2) * sign));
      fingerDir.copy(model.palm.along).applyQuaternion(facing);
      palmNormal.copy(model.palm.normal).applyQuaternion(facing);
      const at = tips.map(() => v());
      const place = () => {
        solveHandChain(skeleton, side, goal, { spine: false });
        palm.updateWorldMatrix(true, false);
        return at.map((p, i) => palm.localToWorld(p.copy(tips[i])));
      };
      for (let i = 0; i < 4; i++) {
        const [one, two] = place();
        goal.position.add(middle).sub(one.lerp(two, .5));
      }
      place();
      model.apply(mix(idle, shape, smoothstep(reach, 0, .8)));
      for (const [b, base] of joints) b.quaternion.slerp(base, 1 - reach);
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
