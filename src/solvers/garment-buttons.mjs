import { MathUtils, Matrix4, Vector3 } from 'three';
import { solveFingerGrasp, solveHandChain } from './hand-ik.mjs';

const { smoothstep } = MathUtils;
const v = (x, y, z) => new Vector3(x, y, z);

// Work in pattern coordinates until the last step. The hands need the
// *skinned* button and eye, including torso lean, scale and root heading.
function jacket(panel, tail, surface) {
  const { mesh, data: { layers, closure: { buttons, hand, wool, cotton, lips, facing } } } = panel;
  const { quarters, seam } = tail.data, button = buttons.at(-1);
  function patch(object, stride, list, hardware = []) {
    const { geometry } = object, { position } = geometry.attributes;
    const mask = new Uint8Array(position.count);
    for (let i = 0; i < list.length; i += stride) mask[list[i]] = 1;
    for (const { first, end } of hardware) mask.fill(1, first, end);
    return { position, ...surface(geometry, mask) };
  }
  const front = patch(mesh, 4, wool, buttons), shirt = patch(layers[0], 4, cotton);
  const skirt = patch(tail.mesh, 2, quarters);
  const pieces = [front, shirt, skirt];
  const world = i => mesh.localToWorld(mesh.getVertexPosition(i, v()));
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
      const stretch = cotton[j + 2], lift = Math.max(0, shirt.position.getY(id) - panel.data.belt);
      // Keep the side allowances caught under the moving edges. The
      // centre placket only flattens once there is room between them.
      const gap = cotton[j + 3], x = hand * shirt.position.getX(id);
      const width = x > 0 ? Math.max(.15, open - (1 - open) * .032 / gap) : .06 + .94 * open;
      shirt.position.setX(id, hand * x * width);
      shirt.position.setZ(id, shirt.position.getZ(id) + cotton[j + 1] * smoothstep(t, .526, .607)
        - stretch * (.050 * stretch ** 2 - .038 * lift) * open);
      if (stretch) shirt.position.setY(id, shirt.position.getY(id) - stretch * (lift + .023) * open);
    }
    for (let j = 0; j < quarters.length; j += 2) {
      const id = quarters[j];
      skirt.position.setX(id, skirt.position.getX(id) + quarters[j + 1] * open);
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
    return { eye, horn, hand, open };
  }
  return { apply, restore() { for (const piece of pieces) piece.restore(); } };
}

// Project the two fingertip pads against the swept wool and hardware.
// Coordinates are metres in the chest frame, independent of root scale.
function contactField(panel, toChest) {
  const { mesh, data: { closure: { buttons, wool } } } = panel;
  const cells = new Map(), p = v(), cell = x => Math.floor(x / .009);
  const local = (object, id) => object.getVertexPosition(id, p).applyMatrix4(object.matrixWorld).applyMatrix4(toChest);
  function add(i) {
    local(mesh, i);
    const key = 512 * cell(p.y) + cell(p.x);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(p.x, p.y, p.z);
  }
  for (let j = 0; j < wool.length; j += 4) add(wool[j]);
  for (const { first, end } of buttons) for (let i = first; i < end; i++) add(i);
  return (skin, pads) => {
    let push = -.023;
    for (const id of pads) {
      local(skin, id);
      const key = 512 * cell(p.y) + cell(p.x);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const points = cells.get(key + 512 * a + b);
        if (!points) continue;
        for (let j = 0; j < points.length; j += 3) {
          const d2 = (p.x - points[j]) ** 2 + (p.y - points[j + 1]) ** 2;
          push = Math.max(push, points[j + 2] - p.z + .0021 - 52 * d2);
        }
      }
    }
    return push;
  };
}

function hands(figure, helpers) {
  const { skeleton, bones, root } = figure;
  const frame = new Matrix4(), spine = bones.spine_02;
  const inverse = skeleton.boneInverses[skeleton.bones.indexOf(spine)];
  const skin = figure.lod[0].find(m => m.material.name === 'Human_skin');
  const arms = [1, -1].map(sign => {
    const side = sign > 0 ? 'l' : 'r', joints = [];
    bones['clavicle_' + side].traverse(b => { if (b.isBone) joints.push([b, b.quaternion.clone()]); });
    const tips = ['thumb', 'index'].map(digit => bones[digit + '_03_' + side]);
    if (!tips.every(Boolean)) throw new RangeError('Button action requires articulated thumbs and index fingers');
    const pinch = () => {
      const pad = b => b.localToWorld(v(0, .72 * b.position.length(), 0));
      return pad(tips[0]).lerp(pad(tips[1]), .5);
    };
    const pads = [], ids = skin.geometry.attributes.skinIndex;
    for (let i = 0; i < ids.count; i++) {
      const name = skeleton.bones[ids.getX(i)].name;
      if (name.endsWith('_' + side) && /^(thumb|index|middle|ring|pinky)_0[23]/.test(name)) pads.push(i);
    }
    return { sign, side, joints, pinch, pads };
  });
  let active = false;
  function apply(t, { eye, horn, hand }, panel) {
    const reach = smoothstep(t, 0, .29) * (1 - smoothstep(t, .73, 1));
    if (!reach) return;
    active = true;
    frame.multiplyMatrices(spine.matrixWorld, inverse);
    const scale = v().setFromMatrixScale(frame).x;
    const axis = (x, y, z) => v(x, y, z).transformDirection(frame);
    const across = axis(1, 0, 0), up = axis(0, 1, 0), out = axis(0, 0, 1);
    const contact = reach > .94 && contactField(panel, frame.clone().invert());
    for (const { sign, side, joints, pinch, pads } of arms) {
      for (const [b, base] of joints) base.copy(b.quaternion);
      const steady = sign === hand;
      const target = (steady ? eye : horn).clone()
        .addScaledVector(across, sign * scale * (steady ? .078 - .051 * smoothstep(t, .49, .72) : .003))
        .addScaledVector(up, scale * (steady ? .037 : -.002))
        .addScaledVector(out, scale * (.013 + .12 * (1 - reach) + (steady ? -.003 : .005 * smoothstep(t, .31, .40) + .014 * smoothstep(t, .41, .50) * (1 - smoothstep(t, .53, .68)))));
      const position = target.clone().addScaledVector(across, sign * .081 * scale)
        .addScaledVector(out, .075 * scale).addScaledVector(up, -.019 * scale);
      const goal = { position, fingerDir: axis(-sign, steady ? -.46 : .23, -.42), palmNormal: axis(0, -.05, -1),
        grasp: { type: 'pinch', amount: .55 + .45 * reach } };
      for (let i = 0; i < 4; i++) {
        solveHandChain(skeleton, side, goal, { spine: false });
        position.add(target).sub(pinch());
      }
      // Keep the other three fingers curled clear of the opposite
      // hand while the thumb and index oppose one another on the rim.
      const grip = joints.filter(([b]) => /^(thumb|index)/.test(b.name)).map(([b]) => [b, b.quaternion.clone()]);
      solveFingerGrasp(skeleton, side, { type: 'cylinder', radius: .014 });
      for (const [b, q] of grip) b.quaternion.copy(q);
      if (contact) {
        bones['hand_' + side].updateWorldMatrix(true, true);
        const push = contact(skin, pads) * smoothstep(reach, .94, 1);
        position.addScaledVector(out, push * scale);
        solveHandChain(skeleton, side, { ...goal, grasp: null }, { spine: false });
      }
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
        cache.set(panel, jacket(panel, tail, surface));
      }
      active = cache.get(panel);
      const pose = active.apply(t);
      arms.apply(t, pose, panel);
      return pose;
    },
    restore() { active?.restore(); active = null; arms.restore(); },
  };
}
