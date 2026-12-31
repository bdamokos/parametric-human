import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three';

import { createKioskProps } from './kiosk.mjs';

const CABINET = Object.freeze({ width: .2, length: 1.7, lead: .3 });
const FLAP = Object.freeze({ z: .92, height: .62, low: .27, thick: .012 });

/**
 * A ticket gate with a reader on its slanted top, and the card, phone or watch
 * for it. The origin is on the floor in the middle of the lane, level with the
 * middle of the reader. People walk along +Z, +X is their left. `lane` is the
 * clear width and `height` that of the middle of the reader, in metres. `tilt`
 * turns the reader from lying flat, 0, to upright, 90 degrees.
 */
export function createGateProps({ mode = 'card', side = 'right', lane = .62, height = 1.03, tilt = 25 } = {}) {
  if (!['card', 'phone', 'watch'].includes(mode)) throw RangeError('Unknown gate tap ' + mode + '. Expected card, phone or watch');
  if (!['left', 'right'].includes(side)) throw RangeError('Expected the reader on the left or right side');
  if (!(lane >= .5 && lane <= 1.2)) throw RangeError('Expected a lane from 0.5 to 1.2 m');
  if (!(height >= .8 && height <= 1.3)) throw RangeError('Expected a reader height from 0.8 to 1.3 m');
  if (!(tilt >= 0 && tilt <= 60)) throw RangeError('Expected a reader tilt from 0 to 60 degrees');
  const own = createKioskProps({ mode, mounting: 'wall' }), reader = own.kiosk, k = side === 'left' ? 1 : -1;
  const root = new Group(), materials = new Map(), slope = tilt * Math.PI / 180;
  root.name = 'ticket gate';
  function box(name, color, [w, h, d], [x, y, z], parent = root, more = {}) {
    if (!materials.has(color)) materials.set(color, new MeshStandardMaterial({ color, roughness: .45, ...more }));
    const mesh = new Mesh(new BoxGeometry(w, h, d), materials.get(color));
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  // The block of the reader is let into the lid, so the lid stays below its lowest edge.
  const x = lane / 2 + CABINET.width / 2, top = height - .125 * Math.sin(slope) - .045 * Math.cos(slope);
  const middle = CABINET.length / 2 - CABINET.lead;
  for (const s of [1, -1]) {
    box('cabinet', '#c3cbd0', [CABINET.width, top - .02, CABINET.length], [s * x, (top - .02) / 2, middle]);
    box('lid', '#27343b', [CABINET.width, .02, CABINET.length], [s * x, top - .01, middle]);
  }
  const position = [k * x, height, 0];
  reader.root.position.set(...position);
  reader.root.rotation.x = Math.PI / 2 - slope;
  root.add(reader.root);
  // Two glass wings that swing out of the way in the direction of travel.
  const wings = [1, -1].map(s => {
    const hinge = new Group(), width = lane / 2 - .006;
    hinge.position.set(s * lane / 2, 0, FLAP.z);
    box('wing', '#9fd0dc', [width, FLAP.height, FLAP.thick], [-s * width / 2, FLAP.low + FLAP.height / 2, 0], hinge, { transparent: true, opacity: .42, roughness: .1 }).castShadow = false;
    root.add(hinge);
    return { hinge, s };
  });
  let disposed = false;
  return {
    mode, side, lane, root, reader, tilt, position, normal: [0, Math.cos(slope), -Math.sin(slope)], wings: FLAP.z,
    // What a sleeve must not go through, as [least, most] corners in the frame of the gate.
    solids: [1, -1].map(s => [[s * x - CABINET.width / 2, 0, middle - CABINET.length / 2], [s * x + CABINET.width / 2, top, middle + CABINET.length / 2]]),
    get device() { return own.device; }, fitWatch: own.fitWatch, get disposed() { return disposed; },
    /** `open` from 0 to 1 swings the wings, `active` lights the reader. */
    update(open, active) {
      for (const { hinge, s } of wings) hinge.rotation.y = s * open * Math.PI / 2;
      reader.update(0, active);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      own.dispose();
      root.removeFromParent();
      root.traverse(o => o.geometry?.dispose());
      for (const material of materials.values()) material.dispose();
    },
  };
}
