// MIT code · original procedural geometry dedicated to the public domain (CC0 1.0).
import { CatmullRomCurve3, CylinderGeometry, Group, LatheGeometry, Mesh, MeshStandardMaterial, Object3D,
  SphereGeometry, TubeGeometry, Vector2, Vector3 } from 'three';

// Metres. The origin is at the centre of the grip. The shaft points down -Y.
const radii = { nylon: .014, roller: .025, pencil: .0055, ball: .029 };

export function createWhiteCane({ length, fit, variant, folded = false, tip = 'nylon', lod = 0 } = {}) {
  const gripTop = .082, gripRadius = .014, tipRadius = Object.hasOwn(radii, tip) ? radii[tip] : undefined;
  if (variant !== undefined && variant !== 'rigid' && variant !== 'folding')
    throw new RangeError('Expected a rigid or folding white cane');
  if (folded && variant !== 'folding') throw new RangeError('Only a folding white cane can be folded');
  if (!tipRadius) throw new RangeError('Expected a nylon, roller, pencil or ball tip');
  if (![0, 1, 2].includes(lod)) throw new RangeError('Expected white cane lod 0, 1 or 2');
  const modern = variant !== undefined || tip !== 'nylon';
  const radial = [24, 16, 8][lod], rings = [16, 10, 6][lod];
  if (fit) {
    const fitted = Math.hypot(fit.height - tipRadius, fit.run) + gripTop + tipRadius;
    length ??= fitted;
    if (!Number.isFinite(length) || Math.abs(length - fitted) > fit.adjustment)
      throw new RangeError('White cane length is outside this adult’s fit range');
  }
  length ??= 1.26;
  if (!Number.isFinite(length) || length < .75 || length > 1.85)
    throw new RangeError('Expected a white cane length between 0.75 and 1.85 m');
  const reach = length - gripTop - tipRadius;
  const cane = new Group();
  cane.name = 'White mobility cane';
  function material(color, roughness, metalness = 0) {
    return new MeshStandardMaterial({ color, roughness, metalness });
  }
  const rubber = material(0x28272a, .86);
  const texture = material(0x38373b, .93);
  const enamel = material(0xfaf8f1, .34, .12);
  const reflector = material(0xc42232, .36, .12);
  const metal = material(0x858b92, .36, .62);
  const nylon = material(0xeee9df, .49);
  const tape = modern ? material(0xf4f5f0, .28, .27) : null;
  let segment = cane;
  function mesh(name, geometry, material, y) {
    const part = new Mesh(geometry, material);
    part.name = name;
    part.position.y = y;
    part.castShadow = true;
    segment.add(part);
    return part;
  }
  function tube(name, bottom, top, upperRadius, lowerRadius, material) {
    return mesh(name, new CylinderGeometry(upperRadius, lowerRadius, top - bottom, radial),
      material, (top + bottom) / 2);
  }

  if (modern) {
    const shape = [[0, -.070], [.010, -.070], [.013, -.066], [gripRadius, -.050],
      [gripRadius, .055], [.0133, .067], [.0127, .071], [0, .071]];
    mesh('Contoured rubber grip', new LatheGeometry(shape.map(p => new Vector2(...p)), radial), rubber, 0);
  } else tube('Rubber grip', -.070, .071, gripRadius, gripRadius, rubber);
  tube('Grip end cap', .070, gripTop, .0127, .0144, rubber);
  for (let i = 0; i < 15 && lod < 2; i += lod + 1) {
    const y = -.064 + i * .009;
    tube('Grip rib', y, y + .0013, .01415, .01415, texture);
  }
  const joint = -.070 - .44 * (reach - .070);
  const marker = (name, y) => {
    const point = new Object3D();
    point.name = name;
    point.position.y = y;
    segment.add(point);
    return point;
  };
  marker('grip', 0);
  let roller;
  function fitTip(y) {
    const ferrule = tip === 'roller' ? .019 : tip === 'pencil' ? .017 : .008;
    tube('Tip ferrule', y + ferrule, y + ferrule + .017, .0063, .0079, metal);
    marker('tip-center', y);
    if (tip === 'roller') {
      const parent = segment;
      roller = new Group();
      roller.name = 'Marshmallow roller';
      roller.position.y = y;
      segment.add(roller);
      segment = roller;
      // The bearing shares the shaft axis. A round lower profile
      // keeps the contact radius as the traveller inclines the cane.
      const round = Array.from({ length: rings + 1 }, (_, i) => {
        const a = i / rings * Math.PI / 2;
        return new Vector2(tipRadius * Math.sin(a), -tipRadius * Math.cos(a));
      });
      const cap = [[tipRadius, .007], [.023, .017], [.018, .022], [.011, .023], [0, .023]]
        .map(p => new Vector2(...p));
      mesh('Nylon roller barrel', new LatheGeometry([...round, ...cap], radial), nylon, 0);
      tube('Bearing seal', .0225, .0245, .0105, .0105, texture);
      if (lod < 2) {
        const mark = mesh('Molded roller mark', new SphereGeometry(.0015, 8, 6), texture, .0165);
        mark.position.z = .0224;
        mark.scale.z = .28;
      }
      segment = parent;
    } else if (tip === 'pencil') {
      // The fixed nib continues the ferrule down the shaft axis. Preserve
      // the round nose used by the contact solver when the cane is tilted.
      const nose = Array.from({ length: rings + 1 }, (_, i) => {
        const a = i / rings * Math.PI / 2;
        return new Vector2(tipRadius * Math.sin(a), -tipRadius * Math.cos(a));
      });
      const neck = [[.0056, .003], [.0065, .009], [.0079, ferrule], [.0079, ferrule + .001], [0, ferrule + .001]]
        .map(p => new Vector2(...p));
      mesh('Rounded pencil tip', new LatheGeometry([...nose, ...neck], radial), nylon, y);
    } else {
      const name = tip === 'ball' ? 'Nylon ball tip' : 'Rounded nylon tip';
      mesh(name, new SphereGeometry(tipRadius, radial, rings), nylon, y);
    }
  }

  if (variant === 'folding') {
    const pieces = 4, spacing = .021;
    const span = (reach - .02) / pieces;
    // The longer handle section leaves space for the hand above the bundle.
    const extra = .026, short = span - extra, long = span + 3 * extra;
    const starts = [0, -long, -long - short, -long - 2 * short];
    let foldedY = 0;
    for (let i = 0; i < pieces; i++) {
      const section = new Group();
      section.name = 'Folding section ' + (i + 1);
      const top = starts[i], bottom = starts[i + 1] ?? -reach + (tip === 'roller' ? .031 : .015);
      const column = i * spacing;
      section.position.set(folded ? column : 0, folded ? foldedY : top, 0);
      if (folded && i % 2) section.rotation.z = Math.PI;
      cane.add(section);
      segment = section;
      tube('White shaft', bottom - top, i ? -.0015 : -.070, .0065, .0065, enamel);
      if (i < pieces - 1) {
        const end = bottom - top;
        tube('Joint sleeve', end + .0013, end + .033, .0079, .0079, enamel);
        tube('Joint ring', end + .0013, end + .004, .00815, .00815, metal);
        tube('Reflective white band', end + .041, end + .069, .00665, .00665, tape);
      } else {
        tube('Reflective red band', bottom - top + .008, bottom - top + .132, .00665, .00665, reflector);
        fitTip(-reach - top);
      }
      if (folded && i < pieces - 1) {
        segment = cane;
        foldedY += (i % 2 ? 1 : -1) * (i === 0 ? long : short);
        const y = foldedY, bow = i % 2 ? .017 : -.017;
        const cord = new CatmullRomCurve3([new Vector3(column, y, 0), new Vector3(column + .005, y + bow, 0),
          new Vector3(column + .016, y + bow, 0), new Vector3(column + spacing, y, 0)]);
        mesh('Folded shock cord', new TubeGeometry(cord, 12, .0017, 6), texture, 0);
      }
    }
    if (folded) {
      segment = cane;
      const end = spacing * (pieces - 1), y = -long + .46 * short;
      const keeper = new CatmullRomCurve3([[-.010, -.004], [-.003, -.010], [end + .003, -.010],
        [end + .010, -.004], [end + .010, .004], [end + .003, .010], [-.003, .010], [-.010, .004]]
        .map(([x, z]) => new Vector3(x, y, z)), true, 'centripetal');
      mesh('Folded bundle keeper', new TubeGeometry(keeper, 28, .0023, 6), texture, 0);
    }
  } else {
    tube('White upper shaft', joint, -.070, .0066, .0066, enamel);
    tube('Anodised telescoping collar', joint - .010, joint + .011, .0081, .0076, metal);
    tube('Lower shaft', -reach + (tip === 'roller' ? .031 : .015), joint, .0049, .0049, enamel);
    tube(modern ? 'Reflective red band' : 'Red visibility band', -reach + .022, -reach + .160, .00505, .00505, reflector);
    if (modern) tube('Reflective white band', joint - .067, joint - .026, .00507, .00507, tape);
    fitTip(-reach);
  }

  let loop;
  if (modern) {
    segment = cane;
    loop = new Group();
    loop.name = 'Wrist loop';
    loop.position.set(0, gripTop, 0);
    cane.add(loop);
    const loopCurve = new CatmullRomCurve3([[0, 0, 0], [.014, -.025, 0], [.040, -.065, 0],
      [.035, -.105, 0], [0, -.132, 0], [-.033, -.106, 0], [-.038, -.067, 0], [-.012, -.025, 0]]
      .map(p => new Vector3(...p)), true);
    segment = loop;
    mesh('Woven wrist cord', new TubeGeometry(loopCurve, [40, 24, 14][lod], .0024, [8, 6, 4][lod]),
      texture, 0);
    segment = cane;
    tube('Lanyard eyelet', gripTop - .002, gripTop + .004, .005, .0065, rubber);
  }

  cane.userData = { length, reach, gripRadius, tipRadius, variant: variant ?? 'rigid', folded, tip, lod, roller, loop, dispose() {
    cane.removeFromParent();
    cane.traverse(part => part.geometry?.dispose());
    for (const finish of [rubber, texture, enamel, reflector, metal, nylon, tape]) finish?.dispose();
  } };
  return cane;
}
