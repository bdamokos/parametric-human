"""Relaxed brows, the two muscles that raise them, and the cheeks of a true smile.

The brow cards slope down towards the nose, which reads as a frown on a face at
rest. Level them. The source brow units bend the cards but hold the forehead
still, so move the skin itself: the inner half of the frontalis (FACS AU1)
lifts the inner ends, the outer half (AU2) the arch and the tail, and both
slide the forehead over the skull. Under the eye the orbicularis (AU6) lifts
the cheek against the lower lid.

All fields are in millimetres from the midline and from the height of the eye.
"""
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from .source import smooth

MM = .001
# How far to move the drawn brow up, by distance from the midline.
LEVEL = {
    'female': ((8, 4.4), (20, 2.8), (30, .6), (43, -1.6), (52, -.2), (58, 1.4)),
    'male': ((6, 5.0), (20, 3.8), (32, 2.2), (43, 1.6), (52, 2.2), (58, 3.2)),
}
INNER = 9          # where the hair of the brow begins
LIFT = 7           # travel of a fully raised brow
STANDOFF = .0005   # the card lies this far off the skin, in metres
FURROW = 13        # distance between the folds of the forehead
GRID = 2.


def tree(source, rest):
    return BVHTree.FromPolygons([Vector(p) for p in rest[source.body]], source.faces)


class Front:
    """Depth of the face seen from the front, for skin that slides over it."""

    def __init__(self, source, rest, level):
        self.x, self.z = np.arange(-90, 90.1, GRID), np.arange(-60, 90.1, GRID)
        skin, start = tree(source, rest), rest[source.body, 1].min()-.05
        depth = np.array([[(skin.ray_cast(Vector((x*MM, start, level+z*MM)), Vector((0, 1, 0)))[0] or (0, .1, 0))[1]
                           for z in self.z] for x in self.x])
        kernel = np.exp(-.5*(np.arange(-6, 7)*GRID/5)**2)
        kernel /= kernel.sum()
        for axis in (0, 1):
            depth = np.apply_along_axis(lambda row: np.convolve(np.pad(row, 6, 'edge'), kernel, 'valid'), axis, depth)
        self.depth = depth

    def __call__(self, x, z):
        u = np.clip((x-self.x[0])/GRID, 0, len(self.x)-1.001)
        v = np.clip((z-self.z[0])/GRID, 0, len(self.z)-1.001)
        i, j = u.astype(int), v.astype(int)
        u, v, d = u-i, v-j, self.depth
        return (1-u)*((1-v)*d[i, j]+v*d[i, j+1])+u*((1-v)*d[i+1, j]+v*d[i+1, j+1])


def forehead(d, z):
    """Share of the lift: none at the lid, all along the brow, none at the hairline.

    Both ends of the brow reach lower than its arch."""
    start = 4-3.5*smooth(26, 16, d)-2.5*smooth(46, 54, d)
    return smooth(0, 7, z-start)*smooth(64, 24, z)


def folds(z):
    """Skin gathers in even folds above the brow."""
    return np.cos(2*np.pi*(z-33)/FURROW)*smooth(22, 31, z)*smooth(64, 50, z)


def raised(front, x, z, share, fold):
    """Offsets of skin that slides up the forehead by a share of the full lift."""
    up = LIFT*share*forehead(abs(x), z)
    out = np.zeros((len(x), 3))
    out[:, 2] = up*MM
    # The brow takes part of its own thickness along.
    out[:, 1] = .7*(front(x, z+up)-front(x, z))-1.7*MM*fold*folds(z)
    return out


def expressions(source, rest, eyes, expression):
    """Fill in the brow units and lift the cheeks of the full smile."""
    centre = eyes['l'][0]
    front = Front(source, rest, centre[2])
    x, z = rest[:, 0]/MM, (rest[:, 2]-centre[2])/MM
    side = np.where(x < 0, -1, 1)
    near = (rest[:, 1]-front(x, z) < .009) & (abs(x) < 78) & (abs(z) < 72)
    near &= rest[:, 1] < centre[1]+.045
    d = abs(x)
    inner = (.56+.12*smooth(0, 10, d))*smooth(46, 16, d)
    outer = (.42+.6*smooth(10, 38, d))*smooth(72, 50, d)
    for name, share, fold in (('expr_inner_brow_raise', inner, smooth(36, 14, d)),
                              ('expr_brow_raise', outer, .3+.7*smooth(8, 30, d)*smooth(66, 46, d))):
        expression[name] = expression[name]+raised(front, x, z, share, fold)*near[:, None]

    # The cheek rises and rounds. A band of it runs up to the lower lid.
    eye = centre[0]/MM
    apart = np.hypot((d-1.17*eye)/25, (z+24)/np.where(z > -24, 25, 19))
    apple = np.clip(1-apart**2, 0, 1)**2
    lid = np.clip(1-((d-1.05*eye)/19)**2, 0, 1)**2*smooth(-16, -6, z)*smooth(1, -3, z)
    corner = np.clip(1-np.hypot((d-eye-18)/12, (z+3)/15)**2, 0, 1)**2
    cheek = np.zeros_like(rest)
    cheek[:, 2] = (6*apple+3*lid+.8*corner)*MM
    cheek[:, 1] = -(5.6*apple+1.2*lid)*MM
    cheek[:, 0] = side*(1.2*apple-1.2*corner)*MM
    expression['expr_smile_duchenne'] = expression['expr_smile_duchenne']+cheek*near[:, None]


def refine(xyz, quads, uv):
    """Split each quad in four. The first vertices keep their order."""
    points, seen = [*xyz], {}

    def middle(ids):
        key = tuple(sorted(ids))
        if key not in seen:
            seen[key] = len(points)
            points.append(xyz[list(ids)].mean(axis=0))
        return seen[key]

    faces, chart = [], []
    for quad, corners in zip(quads, uv.reshape(-1, 4, 2)):
        centre, sides = middle(quad), [middle((quad[k], quad[(k+1) % 4])) for k in range(4)]
        edges = (corners+np.roll(corners, -1, axis=0))/2
        for k in range(4):
            faces.append([quad[k], sides[k], centre, sides[k-1]])
            chart += [corners[k], edges[k], corners.mean(axis=0), edges[k-1]]
    return np.array(points), faces, np.array(chart, np.float32)


def relax(ctx, xyz, faces, uv):
    """Level a brow card at rest and lay it on the skin.

    Returns the finer card and a function that carries any offset of the
    figure over to it.
    """
    xyz, faces, uv = refine(xyz, faces, uv)
    level = ctx.eyes['l'][0][2]
    side = np.where(xyz[:, 0] < 0, -1, 1)
    x, z = abs(xyz[:, 0])/MM, (xyz[:, 2]-level)/MM
    at, lift = np.array(LEVEL[ctx.family], float).T
    z += np.interp(x, at, lift)
    x += max(0, INNER-x.min())*smooth(34, x.min(), x)

    corners = np.array([(f[0], a, b) for f in ctx.source.faces for a, b in zip(f[1:], f[2:])])
    skin = ctx.rest[ctx.source.body]
    surface = BVHTree.FromPolygons([Vector(p) for p in skin], corners.tolist())
    out, ids, weights = np.empty_like(xyz), np.empty((len(xyz), 3), int), np.empty((len(xyz), 3))
    for i, start in enumerate(np.column_stack((side*x*MM, np.full(len(x), skin[:, 1].min()-.05), level+z*MM))):
        foot, normal, face, _ = surface.ray_cast(Vector(start), Vector((0, 1, 0)))
        out[i] = np.array(foot)-np.array(normal)*np.sign(normal.y)*STANDOFF
        a, b, c = skin[corners[face]]
        u, v = np.linalg.lstsq(np.column_stack((b-a, c-a)), np.array(foot)-a, rcond=None)[0]
        ids[i], weights[i] = ctx.source.body[corners[face]], (1-u-v, u, v)
    return out, faces, uv, lambda delta: np.einsum('ij,ijk->ik', weights, delta[ids])
