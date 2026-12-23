import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { solveFingerGrasp, solveHandChain } from './hand-ik.mjs';

const { clamp, smoothstep, smootherstep } = MathUtils;
const v = (x, y, z) => new Vector3(x, y, z);

// How far the shirt turns in at the waist to end behind the waistband of what
// is worn below.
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
  return band ? Math.max(0, front - band + .004) : .02;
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
  const pieces = [front, shirt, skirt], into = tuckedIn(figure, panel, shirt.position);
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
  // The two sides of the horn that the thumb and the index close on.
  function rim() {
    const up = v(0, 1, -.25).transformDirection(mesh.matrixWorld), p = v();
    let high, low, most = -Infinity, least = Infinity;
    for (let i = button.disc; i < button.end; i++) {
      const d = mesh.localToWorld(mesh.getVertexPosition(i, p)).dot(up);
      if (d > most) { most = d; high = p.clone(); }
      if (d < least) { least = d; low = p.clone(); }
    }
    const centre = high.clone().add(low).multiplyScalar(.5), half = .5 * (most - least);
    return [centre.clone().addScaledVector(up, half), centre.addScaledVector(up, -half)];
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
        - into * (1 - Math.cos(turn)) * open);
      if (turn) shirt.position.setY(id, shirt.position.getY(id) - .014 * Math.sin(turn) * open);
    }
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

// Work in the palm frame of solveFingerGrasp: a finger bent by an angle has
// its phalanx at (fan, -sin, cos).
const curl = angles => {
  let sum = 0;
  return angles.map(a => [0, -Math.sin(sum += a * MathUtils.DEG2RAD), Math.cos(sum)]);
};

// Thumb (placed by its contact), index, then the idle fingers, each curled a
// little further than the last.
const grasp = [[0, 0, 0], [55, 14, 7], [70, 88, 48], [79, 96, 53], [88, 104, 57]].flatMap(curl);

// The soft point of a fingertip, fixed in the frame of the last phalanx.
function fingerPad(skin, skeleton, bone, facing) {
  const { position, skinIndex, skinWeight } = skin.geometry.attributes, id = skeleton.bones.indexOf(bone);
  const inverse = skeleton.boneInverses[id], length = bone.position.length(), p = v(), best = v();
  const side = facing.clone().transformDirection(inverse).setY(0).normalize();
  let most = -Infinity;
  for (let i = 0; i < position.count; i++) {
    let w = 0;
    for (let j = 0; j < 4; j++) if (skinIndex.getComponent(i, j) === id) w += skinWeight.getComponent(i, j);
    if (w < .8) continue;
    p.fromBufferAttribute(position, i).applyMatrix4(inverse);
    const score = p.dot(side) - 1.4 * Math.abs(p.y - .62 * length);
    if (score > most) { most = score; best.copy(p); }
  }
  return best;
}

function hands(figure, helpers) {
  const { skeleton, bones, root } = figure;
  const frame = new Matrix4(), spine = bones.spine_02;
  const inverse = skeleton.boneInverses[skeleton.bones.indexOf(spine)];
  const skin = figure.lod[0].find(m => m.material.name === 'Human_skin');
  const bind = name => v().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones[name])].clone().invert());
  const arms = [1, -1].map(sign => {
    const side = sign > 0 ? 'l' : 'r', joints = [];
    bones['clavicle_' + side].traverse(b => { if (b.isBone) joints.push([b, b.quaternion.clone()]); });
    const chain = digit => [1, 2, 3].map(i => bones[digit + '_0' + i + '_' + side]);
    const index = chain('index'), thumb = chain('thumb');
    if (![...index, ...thumb].every(Boolean)) throw new RangeError('Button action requires articulated thumbs and index fingers');
    const away = (a, b) => bind(a + '_' + side).sub(bind(b + '_' + side)).normalize();
    const palm = away('middle_01', 'hand').cross(away('index_01', 'pinky_01')).multiplyScalar(sign).normalize();
    // The thumb faces the index across the palm.
    const across = away('index_02', 'thumb_03').add(palm);
    const digits = [index, thumb].map((links, i) => ({ links, pad: fingerPad(skin, skeleton, links[2], i ? across : palm) }));
    return { sign, side, joints, digits };
  });
  let active = false;
  const world = ({ links, pad }) => links[2].localToWorld(pad.clone());

  // Close one digit on its contact. The outer joints are hinges, the root
  // also swings sideways.
  function touch({ links, pad }, target) {
    const at = v(), reach = v(), aim = v(), axis = v(), hinge = v(), q = new Quaternion(), parent = new Quaternion();
    for (let pass = 0; pass < 24; pass++) for (let j = 2; j >= 0; j--) {
      const joint = links[j];
      links[2].localToWorld(at.copy(pad));
      if (at.distanceTo(target) < .0002) return;
      const pivot = v().setFromMatrixPosition(joint.matrixWorld);
      reach.subVectors(at, pivot);
      aim.subVectors(target, pivot);
      axis.crossVectors(reach, aim);
      if (j) {
        hinge.setFromMatrixPosition(links[2].matrixWorld).sub(v().setFromMatrixPosition(links[1].matrixWorld));
        hinge.cross(v().setFromMatrixPosition(links[1].matrixWorld).sub(v().setFromMatrixPosition(links[0].matrixWorld))).normalize();
        const along = axis.dot(hinge);
        axis.copy(hinge).multiplyScalar(along);
      }
      const angle = Math.min(.12, axis.length() / Math.max(1e-9, reach.length() * aim.length()));
      if (angle < 1e-7) continue;
      joint.parent.getWorldQuaternion(parent);
      q.setFromAxisAngle(axis.normalize(), .8 * angle);
      joint.quaternion.premultiply(parent.clone().invert().multiply(q).multiply(parent));
      joint.updateWorldMatrix(false, true);
    }
  }

  function apply(t, { hold, rim, hand }) {
    // The steady hand leads and the working hand leaves the button last.
    const phases = steady => steady
      ? { reach: smootherstep(t, 0, .25), close: smoothstep(t, .17, .27), let: smoothstep(t, .72, .78), back: smootherstep(t, .74, .97) }
      : { reach: smootherstep(t, .03, .28), close: smoothstep(t, .20, .29), let: smoothstep(t, .50, .58), back: smootherstep(t, .74, 1) };
    if (!t || t === 1) return;
    active = true;
    frame.multiplyMatrices(spine.matrixWorld, inverse);
    const scale = v().setFromMatrixScale(frame).x;
    const axis = (x, y, z) => v(x, y, z).transformDirection(frame);
    const out = axis(0, 0, 1);
    for (const { sign, side, joints, digits } of arms) {
      for (const [b, base] of joints) base.copy(b.quaternion);
      const steady = sign === hand, phase = phases(steady), grip = phase.close * (1 - phase.let);
      const reach = phase.reach * (1 - phase.back);
      const [index, thumb] = steady ? hold : rim;
      // Fingers open on the way and shut on the contact.
      const spread = index.clone().sub(thumb), width = spread.length();
      spread.normalize().multiplyScalar(.5 * (width + .034 * scale * (1 - grip)));
      const middle = index.clone().add(thumb).multiplyScalar(.5).addScaledVector(out, .024 * scale * (1 - grip));
      const contact = [middle.clone().add(spread), middle.clone().sub(spread)];
      const fingerDir = axis(-.90 * sign, -.41, -.13);
      const palmNormal = axis(.12 * sign, steady ? -.11 : .18, -.98);
      const shoulder = v().setFromMatrixPosition(bones['upperarm_' + side].matrixWorld);
      const elbowPole = shoulder.addScaledVector(axis(.10 * sign, -1, -.10), .34 * scale);
      const goal = { position: middle.clone().addScaledVector(fingerDir, -.10 * scale), fingerDir, palmNormal, elbowPole };
      // An open pinch keeps the palm and the idle fingers clear of the cloth.
      solveHandChain(skeleton, side, { ...goal, grasp: 'pinch' }, { spine: false });
      const thumbs = digits[1].links.map(b => b.quaternion.clone());
      solveFingerGrasp(skeleton, side, { type: 'opposed', directions: grasp });
      digits[1].links.forEach((b, i) => b.quaternion.copy(thumbs[i]));
      bones['hand_' + side].updateWorldMatrix(true, true);
      for (let i = 0; i < 5; i++) {
        goal.position.add(middle).sub(world(digits[0]).lerp(world(digits[1]), .5));
        solveHandChain(skeleton, side, goal, { spine: false });
      }
      digits.forEach((digit, i) => touch(digit, contact[i]));
      goal.position.add(middle).sub(world(digits[0]).lerp(world(digits[1]), .5));
      solveHandChain(skeleton, side, goal, { spine: false });
      digits.forEach((digit, i) => touch(digit, contact[i]));
      for (const [b, base] of joints) b.quaternion.slerp(base, 1 - reach);
    }
    helpers();
    root.updateMatrixWorld(true);
  }
  return { apply, restore() {
    if (!active) return;
    active = false;
    for (const { joints } of arms) for (const [b, base] of joints) b.quaternion.copy(base);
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
