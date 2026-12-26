"""An infant's face for the shared eye, brow and mouth code, and a mouth without teeth.

The survey gives real metres. `register` stores them at the working size.
"""
from functools import partial
from types import SimpleNamespace

import numpy as np

from .. import brows, eyes, lids, lips, mesh, oral, oral_maps, skin, teeth, tongue
from ..source import smooth
from . import hair

# How far to raise the drawn brow: a low, even arch, further above the large eye.
BROW = ((8, 4.2), (20, 4.0), (30, 3.2), (43, 2.0), (52, 1.8), (58, 2.0))
RIDGE = 3.2         # height of the bare gum ridge over the bite plane, in millimetres
GLOBE = .0100       # radius of the eyeball, in metres
CORNEA = .76        # radius of the cornea against the globe's: 7.6 mm, close to an adult's
CORNERS = -.0028, -.0018    # height of the inner and the outer corner of the eye over the pupil
DEPTHS = .0094, .0044       # how far the inner and the outer corner lie before the middle of the globe
OPEN = 1.06        # reach of the lids past the middle of the eye, in radii
EVEN = .35          # share of the adult blotches and shadows that is taken off the skin
ROSY = np.array([.03, -.09, -.06])
WARM = np.array([.018, -.080, -.056])
LIDS = np.array([.02, -.075, -.055])   # and in the thin skin of the lids
LINING = np.array([.97, .74, .70])  # the wet edge of the lips against the skin
CREASED = .35       # depth of the furrows across the lips against an adult's
DOWN = np.array([.60, .53, .46])   # what the down on the scalp leaves of the light, under dense hair
DENSE = .52         # how much of the scalp it hides
TOUCH = .25         # how firmly the resting lips touch, in millimetres
# The shapes an infant's face has.
EXPRESSION = ('blink', 'blink_l', 'blink_r', 'smile', 'jaw_open', 'expr_smile_duchenne', 'expr_brow_furrow', 'expr_brow_raise',
              'expr_inner_brow_raise', 'expr_eye_wide', 'expr_upper_lid_raise', 'expr_lip_part', 'expr_lip_press', 'expr_lip_pucker',
              'expr_lip_seal', 'expr_jaw_drop')


def register(name, face, shrink):
    """Add this figure to the tables that the shared code reads by family."""
    lids.RADIUS, lids.CORNEA = GLOBE/shrink, CORNEA
    lids.FACE[name] = dict(corners=CORNERS, depths=[d/shrink for d in DEPTHS], inner=face['innerCanthus']/2/shrink, outer=min(face['outerCanthus']/2, face['interpupillary']/2+OPEN*GLOBE)/shrink,
                           pupil=face['interpupillary']/2/shrink, height=face['lidOpening']/shrink)
    lids.IRIS = eyes.IRIS = float(np.arcsin(.5*face['irisDiameter']/shrink/lids.RADIUS))
    brows.LEVEL[name] = BROW
    oral.SHOW[name] = 2.2
    oral.SIZE[name] = .92
    teeth.row = ridge
    skin._detail = partial(even, skin._detail)
    skin._regions = partial(scalp, skin._regions)


def scalp(regions, source, chart):
    """The regions of the skin, and after them the growth of the hair."""
    return np.column_stack((regions(source, chart), hair.cover(source, source.rest))).astype(np.float32)


def down(cover, inside, reach=8):
    """Soft, uneven down over the scalp, and a few texels past the edges of the sheet."""
    grain = np.random.default_rng(31).standard_normal(cover.shape, dtype=np.float32)
    grain = sum(np.roll(grain, step, axis) for axis in (0, 1) for step in (0, 1))/2
    cover = np.where(inside, cover, 0)
    for _ in range(reach):
        for axis in (0, 1):
            for step in (1, -1):
                near = np.roll(inside, step, axis) & ~inside
                cover = np.where(near, np.roll(cover, step, axis), cover)
                inside = inside | near
    return np.clip(DENSE*cover*(1+.22*grain), 0, 1)[:, :, None]


def even(detail, assets, asset, regions, gain=None):
    """The pigment of the skin without an adult's blotches. Lips and ears keep theirs."""
    regions, growth = regions[:, :, :-1], regions[:, :, -1]
    out = detail(assets, asset, regions, gain)
    # The red fades out from the line between the lips, without a border.
    lip = regions[:, :, 1]*smooth(10, 1.5, regions[:, :, 9])
    keep = np.maximum(.6*lip, .6*regions[:, :, 2])
    share = EVEN+(.60-EVEN)*regions[:, :, 7]       # and more of it goes round the eyes
    out[:, :, :3] *= (1-share*(1-np.clip(keep, 0, 1)))[:, :, None]
    # Rosy lips and a trace of warmth in the cheeks.
    red, cheek = lip[:, :, None], blur(regions[:, :, 4], regions[:, :, 0] > 0)[:, :, None]
    out[:, :, :3] = (1+out[:, :, :3])*(1+red*ROSY)*(1+cheek*WARM)*(1+blur(regions[:, :, 7], regions[:, :, 0] > 0, 9)[:, :, None]*LIDS)*(1+down(growth, regions[:, :, 0] > 0)*(DOWN-1))-1
    # The edge of the lining shows in the corners of the mouth, so it is as pale as the lips.
    reach = regions[:, :, 9]
    edge = (smooth(-.5, -2.5, reach)*smooth(-14, -8, reach))[:, :, None]
    out[:, :, :3] += .85*edge*(LINING-1-out[:, :, :3])
    out[:, :, 4] *= CREASED
    return out


def blur(field, inside, reach=36):
    """Even out a field over the texels of the skin."""
    def spread(image):
        for axis in (0, 1, 0, 1, 0, 1):
            total = np.cumsum(np.pad(image, [(reach+1, reach) if k == axis else (0, 0) for k in (0, 1)]), axis=axis, dtype=float)
            ahead, behind = np.take(total, range(2*reach+1, total.shape[axis]), axis), np.take(total, range(total.shape[axis]-2*reach-1), axis)
            image = (ahead-behind)/(2*reach+1)
        return image
    return np.where(inside, spread(field*inside)/spread(inside.astype(float)).clip(1e-3), 0)


def rest_lips(ctx):
    """Bring the two lips of the resting mouth together along their whole length."""
    lip = lips.Lips(ctx)
    apart = lip.column(lip.p, 1)-lip.column(lip.p, -1)
    print('gap between the lips', np.round(np.percentile(apart[:, 2]/lip.k, (5, 50, 95)), 2), 'mm')
    meet = np.maximum(0, apart[:, 2]+TOUCH*lip.k)*lip.near(12, 16)
    ctx.rest[lip.chart.ids, 2] += .5*meet*(lip.low-lip.top)


def ridge(jaw, scale, *, width, **_):
    """Stands in for teeth.row: an arch of bare gum."""
    sizes = teeth.UPPER if jaw > 0 else teeth.LOWER
    total = sum(size[0] for size in sizes)*scale
    ends = np.linspace(0, total, 9)
    tilts = np.interp(np.linspace(0, 6, 8), range(7), teeth.TILT[jaw])
    cells = [SimpleNamespace(start=a, end=b, size=np.array((b-a, RIDGE*scale, 7*scale)), seat=.2*7*scale, tilt=.5*tilt, fill=0., kind=None)
             for a, b, tilt in zip(ends, ends[1:], tilts)]
    return dict(points=np.zeros((0, 3)), teeth=[], curve=teeth.arch(total, width*scale), cells=cells)


def mouth(ctx, quality):
    """Gums, tongue and throat, then the light version of all three."""
    objects = []
    if quality != 'low':
        maps = oral_maps.build(512)
        parts, points = oral.gums(ctx, oral.arches(ctx, False))
        shift = len(parts[0][0])
        faces = parts[0][1]+[[i+shift for i in f] for f in parts[1][1]]
        upper = (np.arange(len(points)) < shift).astype(float)
        grey = lambda shade: np.repeat(shade[:, None], 3, axis=1)
        objects.append(oral.surface(ctx, 'LOD0_gums', points, faces, oral_maps.material('gums', maps, .3), np.concatenate([p[2] for p in parts]),
                                    grey(np.concatenate([p[3] for p in parts])), {'head': upper, 'jaw': 1-upper}))
        points, faces, uv, shade, weights = tongue.build(24, 20)
        objects.append(oral.surface(ctx, 'LOD0_tongue', points, faces, oral_maps.material('tongue', maps, .36),
                                    oral.around_uv(faces, uv, 1.), grey(shade), weights))
        points, faces, colour, drop = oral.throat(1)
        mat = mesh.material('Human_throat', (.42, .115, .095), .38, vertex_color=True)
        flat = np.column_stack((.5+points[:, 0]/60, .5+points[:, 2]/80))
        objects.append(oral.surface(ctx, 'LOD0_throat', points, faces, mat, flat, colour, {'head': 1-drop, 'jaw': drop}))
    return [*objects, oral.light(ctx)]


def lidded(ctx):
    """The skin of the lids round their margins, which need every vertex to shut."""
    rest = ctx.rest[ctx.source.body]
    share = np.zeros(len(rest))
    for centre in (ctx.eyes[side][0] for side in 'lr'):
        off = rest-centre
        share += smooth(1.35, 1.15, np.linalg.norm(off, axis=1)/lids.RADIUS)*(off[:, 1] < 0)
    return share


def settle(expression, rest, chin, shrink):
    """The shapes to keep, with the wide-eyed face. Skin inside the collar stays still."""
    free = smooth(chin-.013/shrink, chin-.003/shrink, rest[:, 2])[:, None]
    for name in expression:
        expression[name] = expression[name]*free
    expression['expr_eye_wide'] = expression['expr_upper_lid_raise'].copy()
    return {name: expression[name] for name in EXPRESSION}


def soften(objects):
    """An infant's brow is a faint, pale down."""
    for obj in objects:
        strength = {'LOD0_brows': (.45, .24, 1.35), 'LOD0_lashes': (.40, .10, 1.3)}.get(obj.name)
        if not strength:
            continue
        keep, cover, power = strength
        for node in obj.data.materials[0].node_tree.nodes:
            if node.type != 'TEX_IMAGE':
                continue
            image = node.image
            pixels = np.empty((image.size[1]*image.size[0], 4), np.float32)
            image.pixels.foreach_get(pixels.ravel())
            pixels[:, :3] = pixels[:, :3]*keep+(1-keep)*np.array([.62, .46, .34])
            pixels[:, 3] = cover*pixels[:, 3]**power
            image.pixels.foreach_set(pixels.ravel())
            image.pack()


def lean(images, size):
    """Halve large skin maps. A small head and two hands need fewer texels."""
    for image in images:
        if image.name.startswith('Skin_') and image.size[0] > size:
            image.scale(size, size)
            image.pack()
