"""Rounded lips modelled as finished faces: drawn together for "oo", open and flared for "o" and "sh".

The line between the lips is laid as a shorter arch in front of the teeth, and the red
follows it as a band that turns outwards. The skin from there to the nose, the cheeks
and the chin bends as little as it can, so what the mouth loses in width comes out of
the whole face round it and not out of a strip beside the lips.

Millimetres as in whole.py: x to the left, y back, z up. The table is in percent of the
height from the eyes to the chin.
"""
import numpy as np

from .sculpt import Sculptor, behind, smooth

# What is left of the width of the mouth, how far the middle and the corners come forward,
# how far the line between the lips sinks, how far the lips part above and below it, by how
# many degrees the red of each lip turns out, and how much of its height is left in the
# middle and beside the corners.
FULL = .78   # the strength at which the shapes are as designed. Everyday speech uses .6 and careful speech .85.
BOW = .3     # how much more of it the middle of the lips has than their ends
INSIDE = .7  # how much of its lost width the lining has back behind the lips
POSES = {
    'expr_lip_pucker': dict(width=.56, ahead=(6.8, 5.2), down=-.8, part=(0, 0), turn=(20, 14), tall=(.95, .85)),
    'expr_lip_funnel': dict(width=.72, ahead=(6., 3.2), down=-.8, part=(1.2, 3.2), turn=(24, 24), tall=(.95, .85)),
}
# Part: box as in sculpt.py, then its movement out, up and forward in both shapes.
PARTS = {
    'beside the eye': ((42, 54, -8, 8), (0, 0, 0)),
    'cheek': ((26, 44, -40, -22), (-.6, -.5, 0)),
    'side of the cheek': ((48, 62, -50, -20), (-.3, 0, 0)),
    'wing of the nose': ((10, 16, -44, -34), (-.3, -.3, 0)),
    'under the nose': ((0, 5, -46, -41), (0, -.4, .8)),
    'chin': ((0, 12, -92, -80), (0, .8, .4)),
    'side of the chin': ((16, 28, -90, -76), (-.5, .3, 0)),
    'jaw line': ((40, 55, -85, -60), (-.3, 0, 0)),
}


def turned(v, axis, angle):
    """Vectors turned about unit axes."""
    c, s = np.cos(angle)[:, None], np.sin(angle)[:, None]
    return v*c+np.cross(axis, v)*s+axis*(v*axis).sum(axis=1, keepdims=True)*(1-c)


def lips(sculptor, width, ahead, down, part, turn, tall):
    """Where the points of the lips go, and which points those are."""
    s, face, H = sculptor, sculptor.face, sculptor.H
    ring = np.flatnonzero((abs(face.d) < .6) & (face.p[:, 0] > -.5))
    angle, top = np.arctan2(face.up, abs(face.across)), face.up > 0
    # The line that both lips share at rest, evened out along the arch.
    x, y, z = s.x[ring], s.y[ring], s.z[ring]
    even = np.vander((x/s.xc)**2, 4)
    arch = np.linalg.lstsq(even, y, rcond=None)[0]
    middle = z[x < .15*s.xc].mean()
    at = lambda x: np.vander((x/s.xc)**2, 4) @ arch
    slope = lambda x: (at(x+.05)-at(x-.05))/.1
    edge = np.zeros_like(face.p)
    for half in (True, False):
        r = ring[(top[ring] == half) | (abs(face.across[ring]) > .995)]
        r = r[np.argsort(angle[r])]
        for c in range(3):
            edge[top == half, c] = np.interp(angle[top == half], angle[r], face.p[r, c])
        # Small waves of the line belong to the line. Skin further out measures from an even one.
        wave = np.linalg.lstsq(np.vander((s.x[r]/s.xc)**2, 4), face.p[r, 1:], rcond=None)[0]
        plain = np.vander((np.minimum(edge[:, 0], s.xc)/s.xc)**2, 4) @ wave
        share = (smooth(.5, 4, abs(face.d))*(top == half))[:, None]
        edge[:, 1:] += share*(plain-edge[:, 1:])
    t = np.clip(edge[:, 0]/s.xc, 0, 1)
    # Behind the lips the lining goes back to the width it had, or it would stand in the opening.
    # The middle of the lips keeps more of its width than their ends, or the red would come to a point under the nose.
    to = np.minimum(1, width+BOW*width*(1-t)+(1-width)*INSIDE*smooth(-3, -9, face.d))*edge[:, 0]
    out = np.empty_like(edge)
    out[:, 0] = to
    out[:, 1] = at(to)-H*(ahead[0]+(ahead[1]-ahead[0])*t**2)
    # Closed lips meet in a level line. Open ones part in an oval.
    oval = np.sqrt(np.clip(1-t**2, 0, 1))
    out[:, 2] = middle-H*down+H*np.where(top, part[0], -part[1])*oval
    # The cross-section keeps its place on the arch: across the lip, along it and up.
    def frame(slope):
        along = np.column_stack((np.ones_like(slope), slope, 0*slope))/np.hypot(1, slope)[:, None]
        return along, np.column_stack((along[:, 1], -along[:, 0], 0*slope))
    off = np.column_stack((s.x, s.y, s.z))-edge
    before, after = frame(slope(edge[:, 0])), frame(slope(to)+2*H*(ahead[0]-ahead[1])*t/(width*s.xc))
    a, o = ((off*axis).sum(axis=1) for axis in before)
    k = tall[0]+(tall[1]-tall[0])*t**2
    # Along the lip the red gets as short as the line, up to where the skin takes over.
    a = a*(width+BOW*width*(1-2*t)*(1-t**4)+(1-width)*smooth(.8, 1, t)*.35)
    new = after[0]*a[:, None]+after[1]*o[:, None]
    new[:, 2] = off[:, 2]*k
    # The red turns out about a core inside the lip.
    core = np.column_stack((0*o, 0*o, np.where(top, 5., -5.)*H))-after[1]*4*H
    degrees = np.radians(np.where(top, -turn[0], turn[1]))*(1-t**3)*smooth(-9, -2, face.d)
    axis = after[0]
    new = core+turned(new-core, axis, degrees)
    edge_at = core+turned(-core, axis, degrees)
    # The line itself stays where it was laid.
    new -= edge_at
    move = out+new-np.column_stack((s.x, s.y, s.z))
    move[:, 0] *= face.side
    move[s.x < .05, 0] = 0
    reach = np.where(top, 8.5, 9)-4.5*t**3
    return move, (face.d > -8) & (face.d < reach)


def level(sculptor, q, laid):
    """How far back the points `q` of the red go to lie on an even band along each lip."""
    face, out = sculptor.face, np.zeros(len(q))
    for half in (face.up > 0, face.up <= 0):
        ids = np.flatnonzero(laid & half & (face.d > .6))
        across, along = q[ids, 0], face.d[ids]
        dx, dd = across-across[:, None], along-along[:, None]
        weight = np.exp(-.5*((dx/2.4)**2+(dd/.9)**2))
        basis = np.stack((np.ones_like(dx), dx, dd, dx*dx), axis=2)
        left = np.einsum('ij,ijk,ijl->ikl', weight, basis, basis)+1e-6*np.eye(4)
        fit = np.linalg.solve(left, np.einsum('ij,ijk,j->ik', weight, basis, q[ids, 1])[..., None])[:, 0, 0]
        out[ids] = (fit-q[ids, 1])*smooth(.6, 2, along)*smooth(1, .85, abs(face.across[ids]))
    return out


def pose(sculptor, name):
    """The finished face as a movement from rest."""
    s, face, H = sculptor, sculptor.face, sculptor.H
    move, laid = lips(s, **POSES[name])
    # From the lower lids up, and on the nose down to its tip, nothing moves.
    still = (s.z > -14*H) | ((s.z > -36*H) & (s.x < 17*H) & (s.y < 5))
    # Drawn together, the hollow under the nose and the pads of the lips would stand out twice as
    # steep. They get flatter instead.
    move[:, 1] += level(s, face.p+move, laid)
    flat = .75*smooth(3, 8, face.d)*smooth(34, 26, face.d)*smooth(20*H, 11*H, s.x)*(s.front > 0)
    given, hold = np.where(laid[:, None], move, 0), laid | still
    parts = []
    a = s.x/H, s.z/H
    for box, aim in PARTS.values():
        inside = (a[0] >= box[0]) & (a[0] <= box[1]) & (a[1] >= box[2]) & (a[1] <= box[3]) & (s.front > .1) & (face.d > 0) & ~hold & (s.y < 40)
        for side in (1, -1):
            ids = np.flatnonzero(inside & (face.p[:, 0]*side > -.01) & s.used)
            if len(ids):
                parts.append((ids, np.array([side*aim[0], -aim[2], aim[1]])*H, 1.))
    u = s.solve(given, hold, parts, -flat[:, None]*s.bend(face.p), np.ones(len(face.p)))
    u = s.clear(s.even_sides(u), name)
    # The jaw comes on top of this, so the lining keeps further behind the skin.
    inner, skin = (np.flatnonzero((abs(face.d) < 50) & (s.x < 40) & (face.up < 0) & part) for part in ((face.d < -9) & (s.y < 0), (face.d > 7) & (s.front > .1)))
    q = face.p+u
    u[inner, 1] += behind(q[inner], q[skin], 2.6)
    return s.even_sides(u)


def poses(face):
    """Both shapes as movements from rest."""
    sculptor = Sculptor(face)
    return {name: pose(sculptor, name)/(FULL if name == 'expr_lip_pucker' else 1) for name in POSES}
