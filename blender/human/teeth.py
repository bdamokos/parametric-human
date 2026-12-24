"""Crowns of 28 permanent teeth, set along a dental arch.

Units are millimetres in the frame of `oral.py`: x to the left of the figure,
a backwards from the upper incisal edge, z up. Crown sizes are the averages in
Nelson, Wheeler's Dental Anatomy, table 1-1. The incisal edges and the buccal
cusps lie on the beta curve of Braun et al. 1998, The form of the human dental
arch, Angle Orthod 68:29-36.
"""
import numpy as np

from .source import smooth

NAMES = ('central', 'lateral', 'canine', 'premolar1', 'premolar2', 'molar1', 'molar2')
# Mesiodistal width, crown height, labiolingual depth.
UPPER = ((8.5, 10.5, 7), (6.5, 9, 6), (7.5, 10, 8), (7, 8.5, 9), (7, 8.5, 9), (10, 7.5, 11), (9, 7, 11))
LOWER = ((5, 9, 6), (5.5, 9.5, 6.5), (7, 11, 7.5), (7, 8.5, 7.5), (7, 8, 8), (11, 7.5, 10.5), (10.5, 7, 10))
# Buccal tilt of the crown and how far each tip stands above the bite plane.
TILT = {1: (17, 15, 8, 2, 0, -4, -8), -1: (13, 10, 4, -4, -9, -14, -18)}
STEP = {1: (0, .55, .1, .3, .3, .3, .4), -1: (0, 0, -.5, .2, .3, .3, .3)}
# Cusps as (mesial, buccal, height) in shares of the crown.
CUSPS = {
    'premolar1': ((0, .30, 0), (0, -.30, -1.0)), 'premolar2': ((0, .29, 0), (0, -.29, -.5)),
    'molar1': ((.24, .30, 0), (-.24, .30, -.2), (.24, -.27, -.1), (-.24, -.29, -.5)),
    'molar2': ((.24, .30, 0), (-.24, .29, -.4), (.24, -.27, -.2), (-.24, -.28, -.8)),
}
# How far the middle of a crown lies inside the curve, in depths of the crown. Canines stand a little proud.
SEAT = (0, 0, -.05, .30, .30, .30, .30)
ROOT = 1.28  # The stub continues below the gum line, in crown heights.


def arch(total, width):
    """Points along half an arch, by distance from the midline."""
    x = .5*width*np.sin(np.linspace(0, .5*np.pi, 900))

    def curve(depth):
        a = depth*(1-3.0314*np.maximum(0, (.5+x/width)*(.5-x/width))**.8)
        s = np.concatenate(([0], np.cumsum(np.hypot(np.diff(x), np.diff(a)))))
        return a, s

    low, high = 5, 120
    for _ in range(40):
        depth = .5*(low+high)
        low, high = (depth, high) if curve(depth)[1][-1] < total else (low, depth)
    a, s = curve(high)
    return lambda q: np.stack([np.interp(q, s, x), np.interp(q, s, a)], axis=-1)


def crown(kind, jaw, size, around, rows, caps):
    """One crown: rings from the root stub to the tip, then across the biting
    surface to its middle. Returns points (mesial, buccal, up from the tip),
    the share of the crown height, how deep a point lies between the cusps and
    the angle."""
    width, height, depth = size
    front = kind in ('central', 'lateral', 'canine')
    theta = np.linspace(0, 2*np.pi, around, endpoint=False)
    c, s = np.cos(theta), np.sin(theta)

    def section(t):
        """Half extents at share t of the height, from the tip to the neck."""
        if front:
            mesial = np.interp(t, (0, .1, .28, .6, 1, 1.3), (.455, .485, .5, .465, .385, .34))
            distal = np.interp(t, (0, .1, .28, .6, 1, 1.3), (.425, .47, .5, .46, .375, .33))
            labial = np.interp(t, (0, .08, .35, .7, 1, 1.3), (.055, .11, .23, .30, .29, .24))
            lingual = np.interp(t, (0, .08, .35, .62, .85, 1, 1.3), (.055, .07, .10, .24, .43, .42, .32))
        else:
            mesial = np.interp(t, (0, .12, .35, .7, 1, 1.3), (.40, .465, .5, .465, .42, .38))
            distal = np.interp(t, (0, .12, .35, .7, 1, 1.3), (.39, .455, .5, .455, .41, .37))
            labial = np.interp(t, (0, .15, .45, .8, 1, 1.3), (.33, .40, .47, .5, .46, .40))
            lingual = np.interp(t, (0, .15, .45, .8, 1, 1.3), (.34, .42, .49, .48, .43, .37))
        return mesial*width, distal*width, labial*depth, lingual*depth

    def relief(m, b):
        """Height of the biting surface over the plane through the tip."""
        if kind == 'canine':
            return -(.26*np.abs(m-.02*width)+.06*m*m/width)
        if front:
            # The distal corner is rounder than the mesial one, and both more so on a lateral.
            corner = np.where(m > 0, .7, 1.5)*(1.35 if kind == 'lateral' else 1)*np.abs(2*m/width)**(3.6 if kind == 'lateral' else 4)
            lobes = .10*np.cos(3*2*np.pi*m/width)*np.exp(-(2.2*m/width)**4)
            return -corner+(lobes if jaw > 0 else .4*lobes)-.10
        # The one buccal cusp of a premolar has broad shoulders.
        broad = .43 if 'premolar' in kind else .30
        tops = [h-1.5*np.hypot((m/width-cm)/broad, (b/depth-cb)/.27)**1.35 for cm, cb, h in CUSPS[kind]]
        k = .55
        return k*np.log(sum(np.exp(t/k) for t in tops))-.35*np.exp(-(b/depth/.07)**2)*np.exp(-(m/width/.33)**4)

    points, share, pits = [], [], []
    sides = np.concatenate((np.linspace(ROOT, .98, 3)[:2], np.linspace(.98, .3, rows-4), [.18, .09, .03]))
    power = 2.5 if front else 2.9
    for t in sides:
        mesial, distal, labial, lingual = section(t)
        r = (np.abs(c)**power+np.abs(s)**power)**(-1/power)
        m = np.where(c > 0, mesial, distal)*c*r
        b = np.where(s > 0, labial, lingual)*s*r
        if front:
            # Faint developmental grooves between the three labial lobes.
            b += (s > 0)*.11*np.cos(2*np.pi*2*m/width)*s*smooth(1.05, .5, t)*smooth(0, .2, t)
        rim = relief(m, b)*smooth(.75, 0, t)
        points.append(np.stack([m, b, -t*height+rim], axis=1))
        share.append(np.full(around, t))
        pits.append(np.zeros(around))
    edge = points[-1]
    middle = edge[:, :2].mean(axis=0)
    for r in np.linspace(1, 0, caps+1)[1:]:
        flat = middle+(edge[:, :2]-middle)*r
        lift = relief(flat[:, 0], flat[:, 1])
        points.append(np.column_stack((flat, lift-.012*height*(r*r))))
        share.append(np.full(around, .02*r))
        pits.append(np.zeros(around) if front else smooth(-.8, -2.4, lift))
    # Keep the crest of a thin incisal edge slightly round.
    return np.stack(points), np.stack(share), np.stack(pits), theta


def row(jaw, scale, *, width, around=16, rows=10, caps=3):
    """All 14 teeth of one jaw. `jaw` is 1 for the upper and -1 for the lower."""
    sizes = np.array(UPPER if jaw > 0 else LOWER, float)*scale
    curve = arch(sizes[:, 0].sum(), width*scale)
    seat = SEAT*sizes[:, 2]
    points, share, pits, faces, uv, teeth = [], [], [], [], [], []
    count = 0
    for side in (1, -1):
        reach = 0
        for k, kind in enumerate(NAMES):
            size = sizes[k]
            # Cusps need more rings than an edge.
            local, t, pit, theta = crown(kind, jaw, size, around, rows, 2*caps if kind in CUSPS else caps)
            centre = reach+.5*size[0]
            reach += size[0]
            here, ahead, behind = curve(centre), curve(centre+.3), curve(max(0, centre-.3))
            tangent = (ahead-behind)/np.linalg.norm(ahead-behind)
            outward = np.array([tangent[1], -tangent[0]])
            # Everyone's teeth are a little irregular. The two sides differ.
            wobble = np.sin(np.array([1.7, 2.9, 4.3])*(k+1)*(1 if side > 0 else 1.31)+(0 if jaw > 0 else 2))
            turn, lean = np.radians(3.4*wobble[0]), np.radians(TILT[jaw][k]+2.2*wobble[1])
            m, b, h = local.reshape(-1, 3).T
            m, b = m*np.cos(turn)-b*np.sin(turn), m*np.sin(turn)+b*np.cos(turn)
            b, h = b*np.cos(lean)+h*np.sin(lean), h*np.cos(lean)-b*np.sin(lean)
            # Local mesial points back towards the midline.
            flat = here-m[:, None]*tangent+(b-seat[k])[:, None]*outward
            tip = -(STEP[jaw][k]+.2*wobble[2])*scale
            z = jaw*-(h+tip)
            xyz = np.column_stack((side*flat[:, 0], flat[:, 1], z))
            rings = len(local)
            grid = count+np.arange(rings*around).reshape(rings, around)
            quads = np.stack([grid[:-1], np.roll(grid[:-1], -1, 1), np.roll(grid[1:], -1, 1), grid[1:]], axis=-1).reshape(-1, 4)
            if side*jaw > 0:
                quads = quads[:, ::-1]
            faces.append(quads)
            points.append(xyz)
            share.append(t.ravel())
            pits.append(pit.ravel())
            tile = (k+(0 if side > 0 else 7), 0 if jaw > 0 else 1)
            teeth.append(dict(jaw=jaw, side=side, kind=kind, index=k, start=count, count=len(xyz), centre=centre*side,
                              size=size, tile=tile, tangent=tangent, outward=outward, at=here-seat[k]*outward))
            v = np.repeat(np.linspace(0, 1, rings), around)
            uv.append(np.column_stack((np.tile(theta/(2*np.pi), rings), t.ravel(), v)))
            count += len(xyz)
    return dict(points=np.concatenate(points), share=np.concatenate(share), pits=np.concatenate(pits), faces=np.concatenate(faces),
                chart=np.concatenate(uv), teeth=teeth, curve=curve, seat=seat, reach=sizes[:, 0].sum(), sizes=sizes)
