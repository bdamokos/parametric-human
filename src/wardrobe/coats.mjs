import { Color, MathUtils, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';
import { details, overlapSide, shade } from './coat-details.mjs';
import { breastEdge, tailoredFront } from './coat-lapel.mjs';
import { buttonhole, cuff, navalButton } from './coat-lapel-buttons.mjs';
import { neckBand, strap, throat, turnDown } from './coat-lapel-casual.mjs';
import { tails } from './coat-tails.mjs';
import { easingCollar } from './collar-skin.mjs';
import { armShare, armTest, includePatterns } from './patterns.mjs';
import { coatDrag, sleevePadding } from './sleeve-pattern.mjs';
import { styling } from './styling-hooks.mjs';
import { upper } from './upper.mjs';

const { smoothstep, lerp } = MathUtils;
const sides = [-1, 1];
const brass = new Color(0xc29b62), nickel = new Color(0xc3c7c8);

// The interlining behind a patch pocket and the doubled cloth along
// a seam resist sideways drag. Back the trim and the cloth under it
// together, fading out above the waist band and around the pocket.
function stays({ figure, spec, belt, shoulder, neck, parts, open }, shell, trim) {
  const field = spec.weave === 'canvas';
  if (parts || open || !spec.setIn || !(field || spec.weave === 'denim' || spec.weave === 'leather')) return;
  const pieces = [shell, trim].map(mesh => {
    const arm = armTest(figure, mesh), { position } = mesh.geometry.attributes;
    const ids = [], keep = [];
    for (let i = 0; i < position.count; i++) {
      const x = .18 * Math.abs(position.getX(i)) / shoulder.x;
      const y = .47 * (position.getY(i) - belt) / (neck.y - belt);
      const z = position.getZ(i);
      if (x > .17 || y < 0 || y > .36) continue;
      const back = 1 - smoothstep(z, -.052, .005);
      // The canvas is sewn to a separate tail at the belt. Leave the
      // shared stitches free to follow the same motion on both panels.
      const hem = field ? smoothstep(y, .012, .057) : 1;
      const width = hem * (1 - smoothstep(x, .12, .17));
      // On a short jacket the band sits below the fullness of the
      // back. A stay ending at the fullest row leaves a shelf there.
      const waist = back * (1 - smoothstep(y, .132, .286));
      const stay = field ? smoothstep(y, .038, .146) * (1 - smoothstep(y, .298, .36)) : 0;
      const pull = width * Math.max(.85 * waist, .72 * stay);
      if (!pull || arm(i)) continue;
      ids.push(3 * i);
      keep.push(pull, .76 * width * waist, Math.max(.82 * width * waist, .35 * pull * back));
    }
    return { points: position.array, ids, keep, cut: new Float32Array(keep.length) };
  });
  return {
    take() {
      for (const { points, ids, cut } of pieces) {
        let k = 0;
        for (const i of ids) for (let j = 0; j < 3; j++) cut[k++] = points[i + j];
      }
    },
    press() {
      for (const { points, ids, cut, keep } of pieces) {
        let k = 0;
        for (const i of ids) for (let j = 0; j < 3; j++, k++) points[i + j] = lerp(points[i + j], cut[k], keep[k]);
      }
    },
  };
}

// Work along the surface normal so changes in fullness carry round the
// sides, across the back and under the sleeves. Leave every cut edge sewn.
export function coat({ cut, decorate, padding = 0, ...spec }) {
  return upper({
    slot: 'outerwear', long: true, sleeve: .97, setIn: !padding && !spec.dinner, ...spec,
    // Canvas or padding inside holds the trunk of a coat in shape.
    structured: padding > 0 || ['hopsack', 'melton', 'leather'].includes(spec.weave),
    shape({ figure, geometry, inset, shoulder, neck, belt, spec }) {
      const { position, normal } = geometry.attributes, p = new Vector3(), n = new Vector3();
      const share = padding && armShare(figure, { geometry });
      const fill = padding && sleevePadding(figure, geometry, spec);
      const axis = worldPoint(figure.bones.lowerarm_l).sub(shoulder).normalize();
      for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i);
        const x = .18 * Math.abs(p.x) / shoulder.x, y = .47 * (p.y - belt) / (neck.y - belt);
        let fullness = padding + cut(x, y, inset[i]);
        n.fromBufferAttribute(normal, i);
        // Canvas supports the shoulder slope, but ends at the sleeve head.
        if (spec.setIn) {
          const cap = smoothstep(x, .123, .192) * smoothstep(y, .28, .36);
          const crown = smoothstep(p.y - shoulder.y, .008, .067) * (1 - smoothstep(x, .175, .222));
          fullness *= 1 - cap * (1 - crown);
          fullness += coatDrag(p, shoulder, axis);
        }
        if (padding) {
          // Taper the batting across both sides of the armhole. A step
          // at the seam can bury the upper sleeve in the padded shell.
          const dx = Math.abs(p.x) - shoulder.x, dy = p.y - shoulder.y;
          const inside = dx * axis.y - dy * axis.x;
          const cap = 1 - smoothstep(dx * axis.x + dy * axis.y, .145, .22);
          fullness *= 1 - cap * smoothstep(inside, -.018, .020) * smoothstep(dx, -.085, -.030);
          // The batting of the arm begins with it. All at once it would leave a ledge
          // across the front of the shoulder.
          const arm = smoothstep(share(i), 0, 1);
          fullness *= (1 - arm * smoothstep(inside, -.012, .032)) * fill(i, p, n, arm);
        }
        p.addScaledVector(n, fullness * smoothstep(inset[i], .005, .042));
        position.setXYZ(i, p.x, p.y, p.z);
      }
    },
    stays,
    decorate: ctx => decorate(details(ctx, ctx.spec.setIn && !ctx.parts && !ctx.open), ctx),
    * finishDetails(mesh, ctx) {
      mesh.userData.padding = padding;
      yield* easingCollar(ctx, mesh);
      if (ctx.options.collar === 'up') styling.fitPoppedCollar(mesh, ctx);
    },
  });
}

const bell = x => Math.exp(-x * x);
const shoulderPad = (x, y) => bell((x - .167) / .064) * smoothstep(y, .335, .423);
const waist = (x, y) => (1 - smoothstep(x, .155, .205)) * bell((y - .105) / .084);

// The one- and two-button cuts carry the shirt collar and cuffs.
const blazer = coat({
  opens: { top: .74, gap: .042, more: .035 },
  color: '#1f2c3b', weave: 'hopsack', ease: .009, sleeve: .93, neck: -.017, vee: .065, veeWidth: .045,
  extend: tails('blazer'),
  cut: (x, y) => .003 * shoulderPad(x, y) + .0025 * bell((y - .26) / .086) * bell(x / .145),
  decorate: tailoredFront,
});

const peacoat = coat({
  opens: { top: .62, gap: .040, more: .025 },
  color: '#293951', weave: 'melton', ease: .019, neck: -.017,
  fastening: { line: () => 0, edge: y => breastEdge(y, true), whole: true },
  extend: tails('peacoat'),
  cut: (x, y) => .009 * shoulderPad(x, y) + .008 * waist(x, y) + .006 * smoothstep(y, .35, .43),
  * decorate(detail, ctx) {
    const { face, strip, main, trim, reverse } = detail;
    // The fly widens to the top pair of buttons. Broad peaked lapels
    // turn out from the overlap and meet the storm collar.
    yield* tailoredFront(detail, ctx, true);
    for (const s of sides) {
      for (const [x, y] of [[.051, .059], [.059, .179]]) navalButton(ctx, face, s * x, y, brass);
      strip([s * .112, .097], [s * .127, .213], .018, shade(main, .52));
      strip([s * .109, .097], [s * .124, .213], .014, shade(main, 1.10), .005);
    }
    strip([-.113, .054], [.113, .054], .036, trim, .005, reverse);
    for (const y of [.039, .069]) strip([-.113, y], [.113, y], .002, shade(main, 1.33), .008, reverse);
  },
});

const trucker = coat({
  opens: { top: .52, gap: .040 },
  color: '#466c8e', weave: 'denim', ease: .014, neck: -.013, sleeve: .95, worn: { turned: true }, popCollar: true, buttonCuff: true,
  cut: (x, y, d) => .004 * waist(x, y) + .005 * smoothstep(x, .19, .23) * bell((d - .066) / .046),
  fastening: { line: (y, hand) => -.0165 * hand },
  decorate({ strip, face, stud, pocket, main, trim, dark, reverse, undone }, ctx) {
    const thread = new Color(0xc69661), copper = new Color(0xb77b49);
    const top = throat(ctx), hand = overlapSide(ctx);
    turnDown(ctx, face, { start: .16, tip: [.075, .356], cloth: shade(main, 1.14), thread });
    strip([hand * .001, .005], [hand * .001, top], .034, trim);
    const foot = top * (1 - ctx.open);
    if (ctx.open) undone(.0165, .034, [Math.max(.003, foot), top], main);
    if (ctx.open < 1) strip([-hand * .016, .005], [-hand * .016, foot], .0018, dark, .0027);
    for (const s of sides) {
      if (!ctx.spec.up && !ctx.spec.cuffBand) strap(ctx, s, copper, thread, true);
      // The front seams converge on the waistband. The back yoke drops
      // to a point between the shoulder blades.
      strip([s * .014, .007], [s * .014, top - .003], .0012, thread, .005);
      strip([s * .017, .349], [s * .145, .338], .009, dark);
      for (const d of [-.003, .003]) {
        strip([s * .017, .349 + d], [s * .145, .338 + d], .0015, thread, .005);
        strip([s * (.029 + d), .031], [s * (.052 + d), .344], .0015, thread, .004);
        strip([0, .309 + d], [s * .142, .355 + d], .0016, thread, .004, reverse);
      }
      strip([s * .058, .031], [s * .092, .247], .003, shade(main, .58));
      strip([s * .073, .031], [s * .1, .34], .003, shade(main, .55), .003, reverse);
      pocket(s, .084, .334, .078, .094, thread, copper);
      strip([s * .094, .061], [s * .121, .18], .009, dark);
      strip([s * .098, .061], [s * .125, .18], .003, thread, .005);
    }
    for (const y of [.018, .097, .179, .261, .343, top - .018]) {
      ctx.on(hand, () => buttonhole(ctx, (x, dy, h) => face(hand * (.005 - x), y + dy, .005 + h), main, .019, .0026));
      ctx.on(-hand, () => stud(0, y, .008, copper, y > foot ? .0045 : .009));
    }
  },
});

const bomber = coat({
  opens: { top: .52, gap: .040 },
  color: '#536753', trim: '#293c36', weave: 'satin', ribbed: true, ease: .013, padding: .004, neck: -.019, worn: { depth: .012 },
  cut: (x, y, d) => .014 * waist(x, y) + .012 * smoothstep(x, .17, .24) * smoothstep(d, .036, .095),
  fastening: { line: () => 0 },
  decorate({ strip, zip, closure, stud, reverse, main, trim, dark }, ctx) {
    const { figure, belt, shoulder, neck } = ctx;
    const orange = new Color(0xeb772f);
    neckBand(ctx);
    closure([0, .006], [0, throat(ctx)], brass);
    for (const s of sides) {
      strip([s * .052, .179], [s * .112, .081], .031, dark);
      strip([s * .048, .176], [s * .108, .078], .026, shade(main, 1.14), .005);
      stud(s * .078, .127, .0068, trim, .01);
      strip([0, .334], [s * .121, .302], .004, shade(main, .65), .0018, reverse);
    }
    // Orient the utility pocket along the left upper arm in bind pose.
    const elbow = worldPoint(figure.bones.lowerarm_l);
    const arm = t => [.18 * lerp(shoulder.x, elbow.x, t) / shoulder.x,
      .47 * (lerp(shoulder.y, elbow.y, t) - belt) / (neck.y - belt)];
    strip(arm(.67), arm(.32), .064, shade(main, .76));
    zip(arm(.64), arm(.35), nickel, orange, true);
    const tail = arm(.58);
    strip(arm(.41), [tail[0] + .011, tail[1]], .009, orange, .012);
  },
});

const field = coat({
  opens: { top: .60, gap: .042, more: .025 },
  color: '#968162', trim: '#695a43', weave: 'canvas', ease: .016, neck: -.012, worn: { turned: true }, popCollar: true, buttonCuff: true,
  extend: tails('field'),
  cut: (x, y) => .008 * waist(x, y) * (1 - bell((y - .065) / .05)) + .005 * bell((y - .402) / .064),
  fastening: { line: (y, hand) => -.0185 * hand },
  decorate({ pocket, strip, face, stud, main, trim, dark, reverse, undone }, ctx) {
    const snap = new Color(0x544e3e);
    const top = throat(ctx);
    turnDown(ctx, face, { start: .26, tip: [.094, .376], cloth: main.clone().lerp(trim, .38), thread: trim });
    for (const s of sides) {
      if (!ctx.spec.up && !ctx.spec.cuffBand) strap(ctx, s, snap, trim);
      strip([s * .021, .365], [s * .139, .354], .005, trim);
      pocket(s, .080, .316, .088, .115, trim, snap, true);
      strip([s * .021, .065], [s * .133, .065], .012, trim);
      strip([s * .021, .065], [s * .133, .065], .007, main, .005);
      strip([s * .085, .071], [s * .103, .346], .013, trim, .003, reverse);
      strip([s * .082, .071], [s * .1, .346], .009, main, .006, reverse);
    }
    strip([-.14, .346], [.14, .346], .008, dark, .003, reverse);
    strip([-.122, .065], [.122, .065], .012, trim, .004, reverse);
    const hand = overlapSide(ctx);
    const foot = top * (1 - ctx.open);
    if (ctx.open) undone(.0185, .036, [Math.max(.002, foot), top], main);
    if (ctx.open < 1) strip([0, .0005], [0, foot], .044, dark);
    ctx.on(hand, () => strip([.002 * hand, .001], [.002 * hand, top], .04, shade(main, 1.1), .006));
    for (const y of [.045, .145, .245, .345, top - .017]) {
      ctx.on(hand, () => stud(0, y, .0075, snap, .011));
      if (y > foot) ctx.on(-hand, () => stud(0, y, .0062, snap, .0045));
    }
  },
});

const biker = coat({
  opens: { top: .52, gap: .040 },
  color: '#343237', trim: '#1e1e22', weave: 'leather', ease: .01, neck: -.012, sleeve: .95,
  cut: (x, y) => .008 * shoulderPad(x, y) + .003 * bell((y - .055) / .025),
  decorate({ strip, fold, face, zip, stud, main, trim, dark, reverse }, ctx) {
    const top = throat(ctx);
    turnDown(ctx, face, { start: .36, tip: [.113, .384], cloth: trim, thread: main, snap: nickel });
    fold([[.031, .277], [.052, .277], [.048, top], [-.045, top]], dark, .003, .001);
    fold([[.034, .271], [.019, .242], [-.128, .359], [-.042, .405]], shade(main, 1.55), .006, .009);
    fold([[.047, .285], [.073, .275], [.129, .372], [.043, .398]], shade(main, 1.45), .006, .009);
    for (const s of sides) {
      stud(s * .105, s > 0 ? .358 : .351, .007, nickel, .014);
      zip([s * .097, .075], [s * .055, .179], nickel, nickel, true);
      const wrist = cuff(ctx, s, ctx.spec.sleeve);
      zip([0, .107], [0, .006], nickel, nickel, true, (x, d, h) => wrist(.58 + x / .05, d, h * .53));
      strip([s * .07, .057], [s * .117, .307], .005, dark, .003, reverse);
      strip([0, .341], [s * .137, .301], .006, trim, .003, reverse);
    }
    zip([-.025, .04], [.045, .28], nickel);
    zip([-.123, .251], [-.058, .276], nickel, nickel, true);
    // A leather belt crosses over the base of the asymmetric zip.
    strip([-.12, .029], [.12, .029], .036, trim, .007);
    for (const y of [.011, .047]) strip([-.04, y], [.005, y], .004, nickel, .011, face, .88);
    for (const x of [-.04, .005]) strip([x, .011], [x, .047], .004, nickel, .011, face, .88);
    strip([-.043, .029], [-.017, .029], .003, nickel, .012, face, .88);
    for (const x of [-.083, .064]) strip([x, .006], [x, .053], .013, main, .011);
  },
});

// Four horizontal down chambers end at the contrast yoke. On the sleeves
// the same channels turn to run perpendicular to the upper arm.
function quilting(x, y) {
  const torso = y - .012 * (x / .14) ** 2;
  const sleeve = .38 + .74 * (y - .38) - .67 * (x - .18);
  return lerp(torso, sleeve, smoothstep(x, .176, .244));
}
const chamber = h => 1 - Math.cos((h - .04) * Math.PI / .08) ** 4;

const puffer = coat({
  opens: { top: .52, gap: .040 },
  color: '#8d4731', trim: '#2c2d2e', weave: 'nylon', ribbed: true, sleeve: .93, ease: .016, padding: .013, neck: .012,
  yoke(p, { shoulder, neck, belt }) {
    return quilting(.18 * Math.abs(p.x) / shoulder.x, .47 * (p.y - belt) / (neck.y - belt)) - .36;
  },
  cut(x, y) {
    const h = quilting(x, y);
    const fill = chamber(h), pucker = Math.sin(164 * x + 23 * y + .81 * Math.sin(112 * y));
    return h > .36 ? .005 * smoothstep(h, .36, .40) : .008 * fill + .0013 * pucker * (1 - fill);
  },
  fastening: { line: () => 0 },
  decorate({ strip, zip, closure, main, trim, face, reverse }, ctx) {
    const { geometry, inset, shoulder, belt, neck } = ctx;
    const { position, color } = geometry.attributes, seam = shade(main, .65);
    neckBand(ctx, true);
    for (let i = 0; i < position.count; i++) {
      if (inset[i] < .03) continue;
      const x = .18 * Math.abs(position.getX(i)) / shoulder.x;
      const y = .47 * (position.getY(i) - belt) / (neck.y - belt);
      const h = quilting(x, y);
      const dye = h > .36 ? trim : shade(main, .88 + .15 * chamber(h));
      color.setXYZ(i, dye.r, dye.g, dye.b);
    }
    for (const surface of [face, reverse]) for (const s of sides) {
      for (const y of [.04, .12, .2, .28, .36]) {
        strip([0, y], [s * .07, y + .003], .0017, seam, .0014, surface);
        strip([s * .07, y + .003], [s * .136, y + .011], .0017, seam, .0014, surface);
      }
    }
    closure([0, .006], [0, throat(ctx)], nickel, new Color(0xf5bd56));
    for (const s of sides) zip([s * .08, .058], [s * .114, .186], trim, nickel, true);
  },
});

export const coats = includePatterns({
  blazer, peacoat, denim_jacket: trucker, bomber_jacket: bomber,
  field_jacket: field, biker_jacket: biker, puffer_jacket: puffer,
});
