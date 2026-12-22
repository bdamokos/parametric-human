"""Tyres with lugs, swept alloy spokes and motor covers for the powered aids.

The axle is local X. The tyre, hub and valve fit in the rolling radius and width.
"""
from math import cos, sin, tau

from . import workshop
from .workshop import add, mul


def _rubber(p, centre, radius, width, seat, style):
    x, y, z = centre
    half = width/2
    compact = style == 'compact'
    grooves = 0 if workshop.detail < 1 else 2.4 if compact else 4.2
    shoulder = min(.19*radius, .51*half)
    wall = radius - grooves - shoulder
    crown = radius - grooves
    side = [(0, seat-2), (.64*half, seat-2), (.74*half, seat+1),
            (.77*half, seat+3), (.84*half, seat+4),
            (.93*half, seat+(wall-seat)*.32), (.988*half, seat+(wall-seat)*.54),
            (half, seat+(wall-seat)*.74), (.98*half, seat+(wall-seat)*.90),
            (.97*half, wall), (.93*half, wall+.40*shoulder),
            (.86*half, wall+.68*shoulder), (.75*half, wall+.87*shoulder),
            (.58*half, crown-.045*shoulder), (.40*half, crown-.018*shoulder),
            (.19*half, crown)]
    profile = side + [(-dx, r) for dx, r in reversed(side[1:])]
    p.lathe('tyre', centre, (1, 0, 0), profile, 112)
    if workshop.detail < 1:
        return
    count = {'compact': 40, 'sport': 52, 'tour': 48}[style]
    pitch = tau/count

    def lug(a, edge, points):
        # Wrap the chevrons around the crown. Two small insets give the
        # leading and trailing edges a demoulding taper and an eased lip.
        mx = sum(u for u, _ in points)/len(points)
        my = sum(v for _, v in points)/len(points)
        layers = []
        for lift, scale in ((-1.6, 1.05), (grooves-.65, 1.), (grooves, .92)):
            ring = []
            for u, v in points:
                q = mx+(u-mx)*scale
                theta = a+(my+(v-my)*scale)*pitch
                radius_here = crown+lift-shoulder*(.086*q*q+.69*q**8)
                ring.append((x+edge*half*q, y+sin(theta)*radius_here, z-cos(theta)*radius_here))
            layers.append(ring)
        p._skin('tread', layers)

    # Stagger the outer shoulder against the central chevrons.
    for j in range(count):
        a = j*pitch
        if compact:
            lug(a, 1, [(-.45, -.46), (0, -.33), (.45, -.46),
                       (.45, .27), (0, .4), (-.45, .27)])
        else:
            lug(a, 1, [(-.28, -.41), (.28, -.26), (.28, .38), (-.28, .23)])
        for s in (-1, 1):
            if compact:
                lug(a+.38*pitch, s, [(.51, -.29), (.9, -.45), (.96, .29), (.51, .42)])
            else:
                lug(a+.55*pitch, s, [(.33, -.44), (.66, -.25), (.66, .40), (.33, .29)])
                lug(a, s, [(.72, -.23), (.91, -.39), (.961, -.29),
                           (.954, .26), (.72, .46)])

    # The central land is uninterrupted within a 4 mm rib. Its groove-edge
    # strips catch the rim light even in an orthographic elevation.
    p.lathe('tread', centre, (1, 0, 0),
            [(-1.9, crown-1), (-1.9, radius-.6), (-1.45, radius),
             (1.45, radius), (1.9, radius-.6), (1.9, crown-1)], 160)


def _spoke(p, centre, side, t, radius, half, compact):
    """Tapered hollow-looking casting, with an inset diamond-cut face."""
    def section(d, w, offset, mat, height, face):
        rows = []
        for length, extent, angle, depth in zip(d, w, offset, height):
            theta = t+angle
            cy, cz = sin(theta), cos(theta)
            h = extent*radius
            r = length*radius
            span = min(3.2, h*.14)
            start, end = depth*half, depth*half-face
            edge = min(span, face*.36)
            rows.append([(centre[0]+side*axial, centre[1]+r*cy+c*cz, centre[2]+r*cz-c*cy)
                         for c, axial in [(-h+span, start), (h-span, start),
                                          (h, start-edge), (h, end+edge),
                                          (h-span, end), (-h+span, end),
                                          (-h, end+edge), (-h, start-edge)]])
        p._skin(mat, rows)

    lengths = [.24, .38, .52, .69, .81, .92, .99]
    widths = ([.28, .265, .253, .226, .22, .25, .27] if compact else
              [.23, .212, .163, .135, .12, .148, .169])
    profile = [.76, .77, .755, .715, .68, .68, .67]
    angles = [-.10, -.068, -.024, .012, .038, .054, .05]
    section(lengths, widths, angles, 'black', profile, half*.61)
    section(lengths, [w*.78 for w in widths], angles,
            'anodized' if compact else 'alloy', [h+.037 for h in profile], half*.051)


def _motor_cover(p, centre, outside, seat, h):
    """Five recessed radial slots moulded directly into the motor enclosure."""
    def radial(r, a, height):
        return add(centre, (outside[0]*h*height, seat*r*sin(a), seat*r*cos(a)))

    def row(r, z, depth, width=1.):
        # Concentrate angular samples on each vent lip. Hold the width
        # constant over its length, even though its angular extent changes.
        points = []
        for i in range(5):
            phi = i*tau/5+.10
            for j, k in [(-.081, 0), (-.069, .05), (-.06, .23), (-.055, .89),
                         (-.045, 1.), (.045, 1.), (.055, .89), (.06, .23),
                         (.069, .05), (.081, 0)]:
                points.append(radial(r, phi+j*width/r, z-k*depth))
            for j in range(1, 21):
                u = j/21
                points.append(radial(r, phi+u*tau/5+.081*(1-2*u)*width/r, z))
        return points

    sections = [[radial(0, 0, .70)]]
    sections += [row(*station) for station in [
        (.34, .73, 0), (.44, .75, 0), (.48, .754, 0, .92),
        (.50, .756, .036, .91), (.51, .756, .167), (.526, .756, .215),
        (.72, .737, .215), (.746, .735, .194, .92), (.757, .734, .058, .82),
        (.769, .731, 0, .72), (.80, .72, 0), (.848, .70, 0),
        (.895, .661, 0), (.91, .635, 0), (.96, .54, 0), (.96, 0, 0)]]
    sections.append([radial(0, 0, 0)])
    p._skin('motor_shell', sections)
    p.lathe('azure', centre, outside,
            [(.68*h, .335*seat), (.68*h, .477*seat), (.77*h, .477*seat),
             (.80*h, .460*seat), (.815*h, .351*seat), (.80*h, .335*seat)], 100)
    for i in range(5):
        a = i*tau/5+.10
        tongue = []
        for r, span, top in [(.436, .085, .800), (.472, .085, .799),
                             (.509, .057, .798), (.521, .045, .779)]:
            tongue.append([radial(r, a+span*k/r, top+q) for k, q in
                           ((-.9, 0), (.9, 0), (1, -.02), (1, -.115), (-1, -.115), (-1, -.02))])
        p._skin('azure', tongue)
        p.bolt(radial(.837, a+.61, .696), outside, 2.85, 'dark_metal')
    p.ring('dark_metal', add(centre, mul(outside, .663*h)), outside, .89*seat, 1.15, 80, 8)


def roadwheel(p, centre, radius, width, side, style='tour'):
    """Build a complete ground wheel. Side 1 is left, −1 is right."""
    h = width/2
    outside = (side, 0, 0)
    sport = style == 'sport'
    compact = style == 'compact'
    seat = radius*{'sport': .692, 'tour': .608, 'compact': .583}[style]
    _rubber(p, centre, radius, width, seat, style)
    p.lathe('dark_metal' if sport else 'black', centre, outside,
            [(x*h, y*seat) for x, y in [(-.76, .92), (-.76, 1.02), (-.7, 1.055),
              (-.55, 1.015), (.57, 1.015), (.71, 1.05), (.78, 1.02), (.78, .96),
              (.74, .90), (.55, .88), (.27, .86), (-.48, .87)]], 96)
    at = lambda f: add(centre, mul(outside, f*h))
    p.ring('dark_metal' if sport else 'alloy', at(.74), outside, seat*.99,
           2.25 if compact else 2.8, 96, 8)
    p.ring('black', at(-.73), outside, seat*1.01, 1.7, 72, 6)
    if sport:
        _motor_cover(p, centre, outside, seat, h)
    else:
        count = 3 if compact else 5
        for i in range(count):
            _spoke(p, centre, side, tau*i/count, seat, h, compact)
        if not compact:
            # Valve stem, right angle elbow, ferrule and dust cap.
            t = tau*.104
            def valve(r, dx):
                return add(at(dx), (0, seat*r*sin(t), seat*r*cos(t)))
            p.bend('rubber', [valve(.934, .19), valve(.77, .19), valve(.77, .49)], 3.2, 4)
            p.rod('steel', valve(.77, .48), valve(.77, .57), 3.0, 14)
            p.rod('plastic', valve(.77, .56), valve(.77, .74), 3.7, 14, .6)
    s = seat*(.34 if sport else .37)
    p.lathe('motor_shell' if sport else 'alloy', centre, outside,
            [(-h, 0), (-h, .68*s), (-.93*h, .76*s), (-.5*h, .76*s), (.25*h, s),
             (.72*h, s), (.796*h, .95*s), (.807*h, .55*s), (.80*h, 0)], 64)
    if not sport:
        for i in range(3 if compact else 5):
            a = tau*i/(3 if compact else 5)
            pt = add(at(.805), (0, .75*s*sin(a), .75*s*cos(a)))
            p.rod('dark_metal', pt, add(pt, mul(outside, .64)), s*.17, 16)
            p.bolt(add(pt, mul(outside, .62)), outside, s*.12, 'steel')
    if sport:
        p.lathe('plastic', centre, outside, [(.78*h, 0), (.78*h, s*.92), (.81*h, s*.91),
                (.84*h, s*.86), (.85*h, s*.73), (.875*h, 0)], 72)
        return
    p.lathe('black', centre, outside,
            [(.8*h, 0), (.8*h, s*.57), (.875*h, s*.56), (.92*h, s*.48),
             (.936*h, s*.38), (.946*h, 0)], 48)
    p.ring('steel', at(.91), outside, s*.49, .85, 48, 6)
