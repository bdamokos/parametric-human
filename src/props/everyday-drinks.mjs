// MIT code · CC0 1.0 procedural geometry. Profiles in millimetres from the foot.
import { CylinderGeometry } from 'three';
import { turned } from './aid-joints.mjs';
import { v } from './parts.mjs';

function vessel(b, key, profile) {
  turned(b, key, v(), v(0, 1, 0), profile.map(([y, r]) => [y / 1000, r / 1000]), b.detail.round * 2);
}

export function flask(b) {
  vessel(b, 'steel', [[0, 0], [0, 28], [.4, 30], [2, 32], [4, 32.6], [9, 32.6], [10, 32], [10, 0]]);
  vessel(b, 'enamel', [[8, 31], [9, 32.5], [10, 33], [161, 33], [166, 32.9], [170, 32], [174, 30],
    [180, 25], [183, 23.5], [186, 23], [186, 0]]);
  vessel(b, 'steel', [[185, 0], [185, 23], [185.5, 23.6], [192, 23.6], [193, 22], [195, 22], [195, 0]]);
  vessel(b, 'lid', [[193, 0], [193, 24], [194, 25], [209, 25], [211, 24], [212, 22], [212, 0]]);
  if (b.detail.spokes) {
    for (let i = 0; i < 36; i++) {
      const t = Math.PI * i / 18, x = .02495 * Math.cos(t), z = .02495 * Math.sin(t);
      b.rod('lid', [x, .196, z], [x, .207, z], .00054);
    }
  }
  b.tube('lid', [[-.019, .209, 0], [-.019, .236, 0], [.019, .236, 0], [.019, .209, 0]], .0048, { fillet: .013 });
  for (const x of [-.018, .018]) b.rod('steel', [x, .215, -.005], [x, .215, .005], .0024);
}

export function coffee(b) {
  vessel(b, 'paper', [[0, 0], [0, 26], [.6, 27], [5, 27], [26, 30.2], [95, 32.5], [130, 39], [132, 39], [132, 0]]);
  // The sleeve tapers around the wrap grip. Fluting grows
  // inward so that the crests stay on the contact surface.
  const n = b.detail.spokes ? 160 : 24;
  const sleeve = new CylinderGeometry(.0346, .0314, .073, n, 1, false);
  const p = sleeve.attributes.position;
  if (b.detail.spokes) for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getX(i), p.getZ(i));
    if (Math.cos(80 * a) < 0) p.setXYZ(i, p.getX(i) * .976, p.getY(i), p.getZ(i) * .976);
  }
  const flutes = sleeve.translate(0, .061, 0).toNonIndexed();
  flutes.computeVertexNormals();
  b.put('kraft', flutes);
  vessel(b, 'lid', [[129, 36], [129, 40], [130, 41], [133, 41], [134, 40], [134, 38], [141, 37],
    [143, 36], [144, 35], [144, 29], [143, 28], [138, 27], [137, 26], [137, 0]]);
  b.ball('ink', v(0, .144, -.032), .005, [1, .08, .42]);
  b.ball('ink', v(0, .137, .018), .001, [1, .3, 1]);
}
