"""Seat measured eyes behind the lids and wrap the lids around them.

The source mesh is drawn round an eyeball 31 mm across, with narrow openings
set wide apart. A real globe is about 24 mm across. Move the corners of the
eye to surveyed positions, place the globe two millimetres behind the edge of
the lids and bring the back of the lid margin onto it. Everything happens in
space, not by vertex number, so it holds for any source shape.
"""
from types import SimpleNamespace

import numpy as np

from .source import smooth

RADIUS = .012            # scleral radius: axial length about 24 mm with the cornea
CORNEA = .65             # corneal radius over scleral radius (7.8 mm)
SULCUS = .0002           # softness of the furrow between cornea and sclera
IRIS = .5                # angle from the optical axis to the limbus (11.5 mm across)
MARGIN = .002            # thickness of the lid margin in front of the globe
CONTACT = .00012         # tear film and conjunctiva between margin and globe
# Half the distance between the inner corners, between the outer corners and
# between the pupils, and the height of the opening. Metres, relaxed adults.
# `corners` are the heights of the inner and the outer one over the pupil.
FACE = {
    'female': dict(inner=.0161, outer=.0447, pupil=.03085, height=.0088, corners=(-.0033, -.0017)),
    'male': dict(inner=.0170, outer=.0454, pupil=.0318, height=.0090, corners=(-.0023, -.0010)),
}
# The opening is an almond, not an oval: it narrows long before the corners. The
# upper lid makes most of the arch, highest towards the nose, and the lower lid
# hangs lowest towards the temple. Height of the opening and depth of the lower
# lid under the line between the corners, in tenths of the way to the outer one.
ALMOND = (0, .33, .53, .77, .94, 1, .99, .91, .73, .44, 0)
SLING = (0, .12, .22, .38, .64, .88, 1, .95, .75, .43, 0)


def breadth():
    """The globe against an adult's."""
    return RADIUS/.012


def reach(cosine):
    """Distance from the centre to the outer eye, by angle from the optical axis."""
    k = CORNEA*RADIUS
    limbus = RADIUS*np.sin(IRIS)
    d = RADIUS*np.cos(IRIS)-np.sqrt(k*k-limbus**2)
    c = np.clip(cosine, 0, 1)
    dome = d*c+np.sqrt(np.maximum(0, k*k-d*d*(1-c*c)))
    # Round the furrow at the limbus. src/optics/anatomy.mjs evaluates the same surface.
    ease = np.clip(.5+.5*(dome-RADIUS)/SULCUS, 0, 1)
    return np.where(cosine > 0, RADIUS+ease*(dome-RADIUS)+.5*SULCUS*ease*(1-ease), RADIUS)


def front(source, xyz, centre):
    """Skin triangles before the eye, relative to its centre."""
    faces = np.array([f if len(f) == 4 else [*f, f[0]] for f in source.faces])
    corners = source.body[np.concatenate([faces[:, [0, 1, 2]], faces[:, [0, 2, 3]]])]
    p = xyz-centre
    near = (np.linalg.norm(p, axis=1) < .034) & (p[:, 1] < .002)
    return p, corners[near[corners].all(axis=1)]


def opening(source, xyz, centre, step=.0002):
    """Raster of the gap between the lids seen from the front: axis, mask."""
    p, faces = front(source, xyz, centre)
    axis = np.arange(-.022, .022, step)
    x, z = np.meshgrid(axis, axis, indexing='ij')
    covered = np.zeros(x.shape, bool)
    for a, b, c in p[faces][:, :, [0, 2]]:
        lo, hi = np.minimum(np.minimum(a, b), c), np.maximum(np.maximum(a, b), c)
        i, j = (slice(*np.searchsorted(axis, [lo[k]-step, hi[k]+step])) for k in (0, 1))
        u, v = x[i, j], z[i, j]
        s = np.stack([(q[0]-o[0])*(v-o[1])-(q[1]-o[1])*(u-o[0]) for o, q in ((a, b), (b, c), (c, a))])
        covered[i, j] |= (s >= 0).all(axis=0) | (s <= 0).all(axis=0)
    # Keep the region connected to the open cell nearest the middle.
    free = np.argwhere(~covered)
    start = free[np.argmin(((free-len(axis)/2)**2).sum(axis=1))]
    seen, queue = np.zeros_like(covered), [tuple(start)]
    while queue:
        i, j = queue.pop()
        if min(i, j) < 0 or max(i, j) >= len(axis) or covered[i, j] or seen[i, j]:
            continue
        seen[i, j] = True
        queue += [(i+1, j), (i-1, j), (i, j+1), (i, j-1)]
    return axis, seen


def measure(source, xyz, centre):
    axis, gap = opening(source, xyz, centre)
    columns = np.flatnonzero(gap.any(axis=1))
    at = lambda i: axis[gap[i]].mean()
    middle = (columns[0]+columns[-1])//2
    rows = axis[gap[middle]]
    return SimpleNamespace(
        inner=np.array([axis[columns[0]], at(columns[0])]), outer=np.array([axis[columns[-1]], at(columns[-1])]),
        x=axis[middle], low=rows.min(), high=rows.max())


def bump(d):
    return np.clip(1-d*d, 0, 1)**2


def edge(p, body, x, z, sign):
    """Depth of the skin at the front edge of one lid in the middle of the opening."""
    q = p[body]
    rise = sign*(q[:, 2]-z)
    near = (abs(q[:, 0]-x) < .004) & (rise > -.0006) & (rise < .0026) & (q[:, 1] < 0)
    return q[near, 1].min()


def hug(source, p, centre, gap, corners=(.0072, .0040)):
    """How far each lid stands from its place in front of the globe, by x.

    Returns {lid: (x, forward shift, height of the rim)}. The rim follows the
    curve of the globe one lid thickness in front of it. Past the edge of the
    globe it runs straight to the corner of the eye. `corners` are the depths of
    the inner and the outer corner before the centre of the globe.
    """
    axis, seen = gap
    xs = axis[seen.any(axis=1)]
    columns, turn = np.linspace(xs[0], xs[-1], 21), .0094*breadth()
    q = (p-centre)[source.body]
    shifts = {}
    for sign in (1, -1):
        rims, depths = [], []
        for x in columns:
            rows = axis[seen[np.argmin(abs(axis-x))]]
            rim = rows.max() if sign > 0 else rows.min()
            rise = sign*(q[:, 2]-rim)
            for reach_x in (.0016, .0026, .004):
                near = (abs(q[:, 0]-x) < reach_x) & (rise > -.0008) & (rise < .0024) & (q[:, 1] < 0)
                if near.any():
                    break
            rims.append(rim)
            depths.append(q[near, 1].min())
        rims, depths = np.array(rims), np.array(depths)
        rho = np.hypot(columns, rims)
        side = np.minimum(rho, turn)
        d = np.full(len(rho), RADIUS)
        for _ in range(12):
            d = np.sqrt(reach(d/np.hypot(d, side))**2-side**2)
        d += MARGIN*(1-.3*smooth(.004, .010, rho))
        # Straight on to the corner once the globe falls away.
        for corner, depth in zip((0, -1), corners):
            out = (columns < 0) if corner == 0 else (columns > 0)
            share = np.clip((rho-turn)/(abs(columns[corner])-turn), 0, 1)
            d = np.where(out & (rho > turn), d+(depth-d)*share**.8, d)
        shift = np.convolve(np.pad(-d-depths, 2, 'edge'), [.1, .2, .4, .2, .1], 'valid')
        shifts[sign] = columns, shift, rims
    return shifts


def almond(source, xyz, centre, corners):
    """How far each lid moves up to give the opening its shape: (x, upper lid,
    lower lid, height of the middle between them)."""
    axis, seen = opening(source, xyz, centre)
    xs = axis[seen.any(axis=1)]
    columns = np.linspace(xs[0], xs[-1], 41)
    rows = [axis[seen[np.argmin(abs(axis-x))]] for x in columns]
    high, low = (np.array([side(row) for row in rows]) for side in (np.max, np.min))
    u, tenths = np.linspace(0, 1, 41), np.linspace(0, 1, 11)
    ease = lambda row: np.convolve(np.pad(row, 2, 'edge'), [.1, .2, .4, .2, .1], 'valid')
    line = corners[0]+u*(corners[1]-corners[0])
    sling, wide = (ease(np.interp(u, tenths, row)) for row in (SLING, ALMOND))
    lower = line-sling*(line[24]-low.min())
    return columns, ease(lower+wide*(high-low).max()-high), ease(lower-low), .5*(high+low)


def seat(source, rest, targets, family):
    """Return the new rest shape, the new target offsets and {side: (centre, radius)}.

    Everything is worked out for the left eye and mirrored, because the source
    is symmetric. Blinks keep their closed shape. Other targets keep their offsets.
    """
    aim = FACE[family]
    mirror = np.array([-1, 1, 1])
    side = np.where(rest[:, [0]] < 0, mirror, 1)          # maps every vertex to the left half
    base = rest*side
    helper = source.groups['helper-l-eye']
    middle = rest[helper].mean(axis=0)

    gap = measure(source, rest, middle)
    raise_by = max(0, aim['height']-(gap.high-gap.low))

    # Slide the corners. The outer one also moves back, round the globe.
    # Raise a low upper lid to the surveyed opening.
    pulls = [(gap.inner, (aim['inner']-middle[0]-gap.inner[0], .0004, 0), .0175, .0175),
             (gap.outer, (aim['outer']-middle[0]-gap.outer[0], .0024, 0), .021, .021),
             ((gap.x, gap.high), (0, 0, raise_by), .0185, .0105)]

    def warp(p):
        out = p.copy()
        q = p-middle
        ahead = smooth(.033, .018, q[:, 1])      # leave the ears and the back of the head
        for (x, z), move, wide, tall in pulls:
            out += (bump(np.hypot((q[:, 0]-x)/wide, (q[:, 2]-z)/tall))*ahead)[:, None]*move
        return out

    first = warp(base)
    gap = measure(source, first*side, middle)
    # The pupil rests above the middle of the opening (3.5 of 8.7 mm from the upper lid).
    x, z = aim['pupil']-middle[0], gap.high-.40*(gap.high-gap.low)
    depths = []
    for sign, rim in ((1, gap.high), (-1, gap.low)):
        c = np.sqrt(1-((rim-z)/(RADIUS*1.05))**2)
        depths.append(edge(first*side-middle, source.body, gap.x, rim, sign)+MARGIN+reach(c)*c)
    centre = middle+[x, np.mean(depths), z]
    arches = almond(source, first*side, centre, aim['corners']) if 'corners' in aim else None

    def draw(p):
        p = warp(p)
        if arches is None:
            return p
        columns, up, down, line = arches
        q = p-centre
        beyond = np.maximum(columns[0]-q[:, 0], q[:, 0]-columns[-1]).clip(0)
        up, down, line = (np.interp(q[:, 0], columns, row) for row in (up, down, line))
        upper = smooth(-.0012, .0012, q[:, 2]-line)
        away = (abs(q[:, 2]-line)-.0045).clip(0)
        share = bump(np.hypot(beyond/.012, away/.0125))*smooth(.030, .016, q[:, 1])
        return p+(share*(down+upper*(up-down)))[:, None]*[0, 0, 1]

    first = draw(base)
    # Curve both lids round the globe, from corner to corner.
    level = opening(source, first*side, centre)
    lids = hug(source, first*side, centre, level, *([aim['depths']] if 'depths' in aim else []))
    ends = lids[1][0][[0, -1]]

    def fit(p):
        q = p-centre
        beyond = np.maximum(ends[0]-q[:, 0], q[:, 0]-ends[1]).clip(0)
        ahead = smooth(.030, .016, q[:, 1])
        columns, up, high = lids[1]
        down, low = lids[-1][1:]
        x = q[:, 0]
        high, low, up, down = (np.interp(x, columns, v) for v in (high, low, up, down))
        middle = .5*(high+low)
        upper = smooth(-.0015, .0015, q[:, 2]-middle)
        away = np.where(q[:, 2] > high, q[:, 2]-high, np.where(q[:, 2] < low, low-q[:, 2], 0))
        out = p.copy()
        out[:, 1] += (down+upper*(up-down))*bump(np.hypot(beyond/.013, away/.0125))*ahead
        return out

    seated = fit(draw(base))

    def wrap(p):
        """Lift skin that lies inside the globe onto it. The margin goes straight
        forward to stay square to the opening, the rest outwards."""
        q = p-centre
        r = np.linalg.norm(q, axis=1)
        limit = reach(-q[:, 1]/r.clip(1e-9))+CONTACT
        inside = np.zeros(len(p), bool)
        inside[source.body] = True
        inside &= (r < limit) & (q[:, 1] < .002)
        rho = np.hypot(q[:, 0], q[:, 2])
        ahead = q.copy()
        for _ in range(12):
            size = np.linalg.norm(ahead, axis=1).clip(1e-9)
            bound = reach(-ahead[:, 1]/size)+CONTACT
            ahead[:, 1] = -np.sqrt(np.maximum(bound**2-rho**2, 0))
        radial = q*(limit/r.clip(1e-9))[:, None]
        share = smooth(.0105*breadth(), .0085*breadth(), rho)[:, None]
        q[inside] = (radial+share*(ahead-radial))[inside]
        # The way between two points of the globe passes under its surface.
        r = np.linalg.norm(q, axis=1).clip(1e-9)
        q[inside] *= np.maximum(1, (reach(-q[:, 1]/r)+CONTACT)/r)[inside, None]
        return q+centre

    shaped = wrap(seated)
    crown = source.body[rest[source.body, 2].argmax()]
    beside = smooth(.030, .013, np.linalg.norm(base-centre, axis=1))[:, None]
    moved = {}
    for name, delta in targets.items():
        d = delta*side
        # The fields above stay where the head is at rest, so take them along
        # when a taller body lifts it, or a narrower face moves the eyes.
        along = d[crown]+beside*(d[helper].mean(axis=0)-d[crown])
        d = d-along
        change = fit(draw(base+d))-seated
        if name.startswith('blink'):
            # Closed lids end where the source closes them, on the globe.
            shut = np.ones(len(rest), bool)
            if name.endswith(('_l', '_r')):
                shut = (rest[:, 0] >= 0) == name.endswith('_l')
            closed = wrap(fit(draw(base+d)))-shaped
            change[shut] = closed[shut]
        change += along
        if name == 'face_narrow':
            # The globe keeps its size, and so does the opening on it horizontally and vertically.
            change[:, [0, 2]] += beside*(change[helper][:, [0, 2]].mean(axis=0)-change[:, [0, 2]])
        change[abs(change).max(axis=1) < 1e-9] = 0
        moved[name] = change*side
    eyes = {'l': (centre, RADIUS), 'r': (centre*mirror, RADIUS)}
    return shaped*side, moved, eyes


def rest(shape, targets, share):
    """Let the lids of the open eye hang a little. Every blink ends where it did before."""
    drop = share*targets['blink']
    for name in ('blink', 'blink_l', 'blink_r'):
        if name in targets:
            targets[name] = (1-share)*targets[name]
    return shape+drop
