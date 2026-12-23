"""Body panels, lights and the battery of the scooters.

A station describes a whole cross-section. The interpolation along the panel is
slope-limited, so that a nose or a wing cannot bulge past its stations.
"""
from math import cos, sin, tau

from .workshop import circle

UP = (0, 0, 1)


def _between(rows, u):
    i = min(int(u), len(rows)-2)
    a, b = rows[i], rows[i+1]
    t = u-i

    def slope(a, b):
        return 2*a*b/(a+b) if a*b > 0 else 0

    def blend(x, y, z, w):
        d = z-y
        left = d if i == 0 else slope(y-x, d)
        right = d if i+2 == len(rows) else slope(d, w-z)
        return y + t*(left + t*(3*d-2*left-right + t*(left+right-2*d)))

    return tuple(map(blend, rows[max(0, i-1)], a, b, rows[min(len(rows)-1, i+2)]))


def _smooth(rows, steps):
    return [_between(rows, i/steps) for i in range(steps*(len(rows)-1)+1)]


def _insert(p, mat, project, centre, radii, start, end, power=2, n=36, *, curved=False):
    """Convex insert, with a buried foot and a small meniscus at the edge."""
    def node(a, b, r, h):
        return project(centre[0]+r*radii[0]*a, centre[1]+r*radii[1]*b, start+(end-start)*h)
    sections = [[node(0, 0, 0, 0)]]
    # The long axis of a mudguard insert may turn through 60 degrees.
    # Carry enough stations across both faces to follow the underlying panel.
    rings = [(.93, 0), (1, .32), (.996, .58), (.954, .80), (.78, .93), (.50, .98)]
    if curved:
        rings = [(.2, 0), (.4, 0), (.6, 0), (.8, 0), (.94, 0),
                 (.995, .2), (1, .52), (.99, .66), (.955, .79),
                 (.885, .87), (.78, .93), (.64, .96), (.5, .98), (.32, .994), (.15, .999)]
    for r, h in rings:
        sections.append([node(a, b, r, h) for a, b in circle(n, power)])
    sections.append([node(0, 0, 0, 1)])
    p._skin(mat, sections)


# From front to back: Y, inner and outer X, lower lip Z and local crown.
_FRONT = [
    # Tuck behind the apron, with a rebate at the optical cassette.
    (-849, 68, 87, 180, 25), (-847, 99, 141, 211, 40),
    (-838, 106, 214, 254, 44), (-821, 108, 264, 273, 38),
    (-790, 106, 302, 290, 31), (-743, 102, 319, 296, 31),
    (-690, 101, 326, 299, 32), (-639, 103, 323, 296, 33),
    (-594, 92, 317, 293, 33), (-559, 81, 303, 277, 36),
    (-535, 73, 285, 246, 40), (-515, 70, 267, 202, 48),
    (-501, 69, 259, 143, 69), (-492, 68, 250, 109, 49),
    (-470, 77, 241, 98, 18), (-454, 102, 226, 98, 9)
]
_REAR = [
    (-180, 130, 224, 105, 17), (-171, 126, 241, 115, 68),
    (-157, 121, 253, 135, 95), (-133, 129, 263, 182, 101),
    (-98, 130, 278, 221, 88), (-47, 134, 300, 249, 79),
    (20, 135, 318, 270, 68), (92, 136, 326, 286, 58),
    (163, 138, 328, 296, 50), (225, 141, 325, 282, 57),
    (279, 142, 309, 250, 72), (314, 143, 283, 215, 72),
    (330, 139, 252, 183, 62), (335, 124, 208, 155, 46),
    (336, 85, 111, 130, 14)
]
_COMPACT = [
    (-114, 100, 177, 86, 11), (-100, 112, 203, 86, 27),
    (-70, 116, 227, 108, 48), (-39, 114, 246, 165, 42),
    (5, 116, 259, 203, 35), (62, 117, 266, 232, 29),
    (115, 117, 267, 240, 26), (169, 119, 264, 232, 29),
    (219, 112, 250, 199, 34), (235, 108, 226, 175, 37),
    (244, 91, 196, 137, 33), (249, 66, 94, 111, 10)
]
# Axial offsets as a fraction of panel width, heights as a fraction of crown.
# The return path forms a hollow underside and a rolled, thicker outside rim.
_SECTION = [
    (0, .08), (0, .76), (.03, .86), (.10, .95), (.24, 1),
    (.39, .985), (.55, .91), (.72, .81), (.82, .74), (.9, .64),
    (.951, .52), (.983, .39), (.998, .27), (1, .16), (.993, .07),
    (.972, .015), (.945, 0), (.919, .04), (.898, .17), (.839, .34),
    (.70, .49), (.50, .56), (.23, .62), (.14, .57), (.06, .16)
]


def _wing(p, s, rows, compact=False, front=False):
    sections = _smooth(rows, 4)
    def at(row, q, v):
        y, inner, outer, low, crown = row
        x = inner+(outer-inner)*q
        if front and y > -518 and x < 237:
            # Recess the inboard toe well. The full-depth outboard lip
            # leaves the steered tyre clear at every angle.
            a = min(1., (y+518)/46)
            b = min(1., (237-x)/52)
            y -= 26*a*a*(3-2*a)*b*b*(3-2*b)
        return s*x, y, low+v*crown

    p._skin('burgundy' if compact else 'red',
            [[at(row, q, v) for q, v in _SECTION] for row in sections])
    # Rubber return and a fine inlaid strip on the outer swage line.
    p._skin('rubber', [[at(row, q, v) for q, v in
                       [(.956, .12), (.989, .08), (.988, -.01),
                        (.968, -.07), (.906, -.08), (.887, .12), (.853, .35)]]
                       for row in sections[1:-1]])
    bead = [at(row, .998, .25) for row in sections[4:-4]]
    p.tube('alloy' if compact else 'chrome', bead, 1.65 if compact else 2.15, 6)
    if compact:
        # A flush retroreflector follows the top of each trailing mudguard.
        def reflector(x, y, depth):
            return at(_between(rows, 8.82+y), .70+x+.03*y, .821-.56*x+depth*.03)
        _insert(p, 'seam', reflector, (0, 0), (.175, .71), -3, 3.65, 3.2, 32, curved=True)
        _insert(p, 'reflector', reflector, (0, 0), (.15, .615), 2.6, 5.4, 3.2, 32, curved=True)
        for i in range(-4, 5):
            p.tube('stop_prism', [reflector(.029*i, j*.08, 5.38-.018*i*i-.03*j*j)
                                  for j in range(-5, 6)], .68, 6)
        _insert(p, 'ruby_lens', reflector, (0, 0), (.155, .636), 3.3, 7.3, 3.2, 32, curved=True)
        return

    # Place the reflector along the actual compound curvature of the fairing.
    def patch(x, y, depth):
        i = 3.03 + y if front else 11.30 - y
        q = (.681 if front else .665) + x + .113*y
        for (u, a), (v, b) in zip(_SECTION[1:], _SECTION[2:]):
            if u <= q <= v:
                top = a+(b-a)*(q-u)/(v-u)
                break
        px, py, pz = at(_between(rows, i), q, top)
        return px, py, pz+depth

    _insert(p, 'seam', patch, (0, 0), (.195, 1.23), -2.6, 4.25, 2.55, 48, curved=True)
    _insert(p, 'chrome', patch, (0, 0), (.174, 1.11), 2.6, 6.2, 2.55, 48, curved=True)
    _insert(p, 'glass', patch, (0, 0), (.159, 1.01), 4.4, 7.25, 2.6, 48, curved=True)
    # Serrated dispersers under smooth, tinted polycarbonate lenses.
    for index in ((0,) if front else (-1, 1)):
        cx = .073*index
        w, d = (.143, .91) if front else (.068, .832)
        base, flute, cover = (('reflector', 'stop_prism', 'ruby_lens') if index < 0
                              else ('amber', 'signal_prism', 'amber_lens'))
        _insert(p, base, patch, (cx, 0), (w, d), 5.3, 8.6, 2.85, 36, curved=True)
        steps = 6 if front else 3
        for j in range(-steps, steps+1):
            t = j/steps
            pts = [patch(cx+w*t*.79, d*v/10, 8.55-.42*t*t-.008*v*v)
                   for v in range(-7, 8)]
            p.tube(flute, pts, .98 if front else .86, 6)
        _insert(p, cover, patch, (cx, 0), (w*1.03, d*1.035), 6.1, 10.6, 2.85, 40, curved=True)


def _shell(p, mat, stations, side, *, steps=3, n=80):
    """Z sections with a surface evaluator for fittings on the leading/trailing face."""
    sections = _smooth(stations, steps)
    p.loft(mat, [(0, y, z, w, d, power) for z, y, w, d, power in sections], n=n)

    def project(x, z, relief, orientation=side):
        for a, b in zip(sections, sections[1:]):
            if a[0] <= z <= b[0]:
                frac = (z-a[0])/(b[0]-a[0])
                _, y, w, d, power = (u+frac*(v-u) for u, v in zip(a, b))
                return x, y+orientation*(d*(1-abs(x/w)**power)**(1/power)+relief), z
        raise ValueError(f'Fitting above or below panel at {z}')
    return project


def _kick_panel(p):
    """Return the two inner mudguards into a common moulding over the footwell."""
    # Each wheel arch runs further back than the central light housing.
    # Span the gap with a separate bowed inner panel. Leave room for both
    # the steering sweep ahead and the raised toe of a shoe behind it.
    stations = [
        (102, -514, 77, 12, 4), (114, -518, 85, 19, 4.2),
        (137, -523, 92, 24, 4.4), (172, -525, 96, 25, 4.4),
        (203, -530, 98, 29, 4.5), (233, -537, 101, 34, 4.3),
        (263, -548, 105, 37, 4.2), (281, -559, 109, 39, 4),
        (296, -569, 112, 39, 3.8), (307, -577, 116, 35, 3.8),
        (313, -582, 118, 30, 3.6), (317, -587, 119, 26, 3.4),
        (320, -593, 116, 17, 3.2), (321, -598, 108, 12, 3),
    ]
    face = _shell(p, 'plastic', stations, 1, steps=2, n=48)
    for sign in (-1, 1):
        for x, z in ((69, 150), (77, 273)):
            p.bolt(face(sign*x, z, .1), (0, 1., .10 if z < 160 else .60), 4.3, 'black')
    # Moulded protective ribs fade into the return above the footwell.
    for i in range(-3, 4):
        x = i*13
        top = 253-4*i*i
        points = [face(x, h, d) for h, d in
                  [(131, -1.6), (134, -.2), (148, .06), (175, .1),
                   (192, .1), (top-10, .05), (top-3, -.2), (top, -2.1)]]
        p.tube('black', points, 2.7, 10)


def _nose(g):
    p = g.part('cowl')
    # The low black apron carries the bumper. The upper panel rises
    # to the steering bellows without taking space out of the wheel wells.
    lens = _shell(p, 'red', [
        (103, -680, 65, 112, 3.3), (122, -681, 72, 145, 3.5),
        (169, -684, 77, 164, 3.8), (204, -688, 90, 163, 3.7),
        (249, -690, 115, 151, 3.5), (286, -691, 150, 136, 3.0),
        (317, -692, 156, 113, 2.8), (334, -690, 130, 95, 2.6),
        (342, -690, 99, 84, 2.3), (344, -690, 81, 75, 2.1)], -1)
    _shell(p, 'plastic', [
        (83, -657, 58, 141, 3.5), (91, -665, 65, 160, 3.8),
        (121, -675, 72, 174, 3.8), (138, -680, 76, 177, 3.8),
        (158, -681, 79, 176, 3.8), (189, -683, 82, 173, 3.6),
        (204, -684, 88, 168, 3.6), (210, -685, 90, 161, 3.6)], -1)
    # A wraparound lower valance buries the rolled wing ends. Its face
    # follows the lower shell and seats the vents and two captive bolts.
    bumper = _shell(p, 'plastic', [
        (150, -831, 88, 16, 3.5), (159, -833, 100, 19, 3.6),
        (169, -835, 107, 22.8, 3.8), (182, -836, 110, 22.1, 4.1),
        (196, -836, 113, 21.3, 4), (207, -835, 116, 20, 3.7),
        (216, -834, 114, 16, 3.6), (225, -832, 100, 10, 3.1)], -1)
    p.loft('rubber', [(0, -840, z, w, d, 3.6) for z, w, d in
                      [(130, 99, 14), (133, 112, 18), (139, 120, 20),
                       (153, 120, 20), (160, 112, 18), (163, 99, 14)]], n=60)
    for i in range(3):
        z = 169+10*i
        _insert(p, 'seam', bumper, (0, z), (58-5*i, 3.6), -1.5, 1.45, 5.2, 24)
    for s in (-1, 1):
        _wing(p, s, _FRONT, front=True)
        p.bolt(bumper(s*75, 181, 0), (0, -1, 0), 4, 'dark_metal')
    _kick_panel(p)
    # The boot of this trim is seated in the nose. Tilt the optics up
    # slightly, within the bumper envelope even at the bottom of the glass.
    def visor(x, z, relief):
        return x, -843.1+.302*(z-256)+.00052*x*x-relief, z+.00067*x*x
    for mat, profile in [
            ('red', [(0, 0, -41), (114, 39, -36), (136, 49, -23), (138, 51, -11),
                     (132, 51, -5), (109, 42, -3), (104, 40, -2.4), (96, 37, -2),
                     (64, 24, -2), (0, 0, -2)]),
            ('seam', [(0, 0, -12), (101, 39, -10), (102, 40, -1.6), (101, 39, -.2),
                      (100, 38, .4), (95, 35, .9), (0, 0, .9)]),
            ('chrome', [(0, 0, -1), (97, 36, -1), (98, 37, 1.5), (97.5, 36.5, 2.5),
                        (96, 35, 3), (92, 33, 3.2), (0, 0, 3.2)]),
            ('glass', [(0, 0, 1), (93, 33, 1), (94, 33.5, 3.3), (93, 33, 4.1),
                       (87, 30, 4.5), (74, 26, 4.8), (47, 17, 4.96), (0, 0, 5)])]:
        p._skin(mat, [[visor(w*a, 256+h*b, d) for a, b in (circle(80, 3) if w else [(0, 0)])]
                      for w, h, d in profile])
    for s in (-1, 1):
        cx = s*37
        # A compact circular projector with a stepped shield, faceted
        # reflector, central light source and a curved clear outer cap.
        def rim(mat, levels):
            rings = []
            for r, depth in levels:
                rings.append([visor(cx+x*r, 258+z*r, depth)
                              for x, z in (circle(48) if r else [(0, 0)])])
            p._skin(mat, rings)
        rim('steel', [(0, 3), (24.3, 3), (24.5, 5.8), (24, 6.2), (23, 6.6),
                      (21, 6.7), (20.4, 6.4), (0, 5.4)])
        rim('seam', [(0, 5), (21.5, 5.6), (21.6, 7), (20.8, 8), (18.6, 8), (0, 6.9)])
        rim('dark_metal', [(0, 6.6), (19.1, 6.6), (19.1, 8.7), (18.8, 9.4),
                       (16.3, 9.5), (9, 7.9), (0, 7.6)])
        for k in range(24):
            t = k*tau/24
            p.tube('alloy', [visor(cx+r*cos(t), 258+r*sin(t), d)
                             for r, d in ((9, 8.1), (12, 8.77), (17, 9.66))], .54, 6)
        rim('dark_metal', [(0, 7), (9.5, 7.4), (9.3, 9.6), (8.4, 10.4), (0, 9.2)])
        rim('lamp', [(0, 8), (8.2, 9.2), (8.2, 10.7), (6.6, 11.85), (0, 12.2)])
        rim('optic_lens', [(0, 9.8), (10.4, 8), (16.2, 8.8), (17.1, 9.6),
                           (16.9, 10.8), (12, 13.6), (6, 14.7), (0, 15.0)])
        # Three staggered daytime-running elements behind each smoked slot.
        _insert(p, 'dark_metal', visor, (s*73, 258), (6.8, 20.5), 1.5, 6.6, 3.3, 24)
        for i in range(-1, 2):
            _insert(p, 'lamp', visor, (s*(73+1.3*i), 258+10.5*i),
                    (3.4, 4.0), 4, 8.2, 2.8, 16)
        for j in range(3):
            p.tube('chrome', [lens(s*x, 314+.13*(x-37)+3*j, .42)
                              for x in range(22+j*6, 89, 3)], .88, 8)
    p.lathe('black', (0, -690, 343), UP,
            [(-12, 0), (-12, 81), (0, 81), (4, 78), (7, 66), (8, 0)], 48)
    p.ring('chrome', (0, -690, 346), UP, 77, 2.3, 60, 8)


def _rear(g, tour):
    p = g.part('tail')
    if tour:
        tail = _shell(p, 'plastic', [
            (91, 64, 161, 193, 4.2), (104, 61, 190, 214, 4.6),
            (127, 51, 206, 232, 4.8), (174, 64, 213, 249, 4.8),
            (215, 69, 216, 254, 4.9), (271, 74, 217, 249, 4.8),
            (307, 74, 214, 232, 4.5), (330, 71, 204, 215, 4.1),
            (344, 65, 189, 199, 4), (351, 63, 179, 188, 3.8),
            (354, 60, 146, 160, 3.5)], 1)
        # A resilient wrap overlaps the turned-down ends of both arches.
        p.loft('rubber', [(0, 261, z, w, d, 4.4) for z, w, d in
                          [(116, 164, 64), (118, 182, 78), (124, 198, 85),
                           (132, 204, 89), (146, 207, 90), (157, 206, 89),
                           (164, 200, 86), (168, 186, 79), (169, 167, 65)]], n=76)
        _insert(p, 'seam', tail, (0, 251), (146, 31), -6, 7, 4)
        _insert(p, 'reflector', tail, (0, 254), (121, 18), 4, 10, 4)
        for i in range(-7, 8):
            _insert(p, 'stop_prism', tail, (i*15, 254), (4.3, 6.1), 8, 12, 2.7, 12)
        for i in range(3):
            _insert(p, 'seam', tail, (0, 183+10*i), (100+5*i, 2.5), -1, 2, 5, 28)
        p.tube('chrome', [tail(i*5, 290+4*cos(i/10), .5) for i in range(-31, 32)], 2, 8)
        # Recessed freewheel lever and a detent on top of the shroud.
        p.loft('seam', [(101, 191, 338, 35, 54), (101, 191, 354, 36, 54),
                        (101, 191, 356, 34, 52)], power=3.4, n=28)
        p.loft('rubber', [(101, 192, 355, 14, 37), (101, 192, 358, 13, 36),
                          (101, 192, 359, 11, 33)], power=3.4, n=24)
        p.tube('white', [(78, 162, 356.1), (78, 194, 356.1)], 1.1, 6)
        for t in (1, -1):
            p.bend('white', [(74, 178+t*10, 356), (78, 178+t*16, 356),
                             (82, 178+t*10, 356)], 1.1, 1.5, 6, 3)
        p.rod('steel', (101, 193, 354), (101, 207, 375), 6, 16)
        # Removable battery cover. Mould a fine edge around the front
        # service panel and fit the catches just inside the seam.
        def front(x, z, h):
            return tail(x, z, h, orientation=-1)
        for t in (-1, 1):
            p.bolt(front(135*t, 248, 0), (0, -1, 0), 4, 'dark_metal')
        outline = [(x, 284) for x in range(-130, 131, 10)]
        outline += [(148, 278), (158, 266), (158, 240), (158, 210), (158, 184), (148, 171)]
        outline += [(x, 165) for x in range(130, -131, -10)]
        outline += [(-148, 171), (-158, 184), (-158, 210), (-158, 240), (-158, 266), (-148, 278)]
        p.tube('seam', [front(x, z, 0) for x, z in outline], 1.35, 7, True)
        _insert(p, 'seam', front, (0, 248), (47, 13), -2, 2.1, 3.7, 24)
        _insert(p, 'black', front, (0, 253), (43, 6), .4, 5.4, 3.9, 24)
        p.rod('red', (101, 204, 371), (101, 219, 395), 10, 20, 3)
    else:
        tail = _shell(p, 'plastic', [
            (69, 85, 107, 124, 3.1), (76, 80, 146, 141, 3.5),
            (112, 75, 170, 167, 4), (152, 72, 169, 177, 4),
            (208, 73, 163, 169, 4), (237, 80, 157, 152, 4.1),
            (254, 81, 142, 141, 4.1), (263, 81, 118, 128, 3.7)], 1)
        p.loft('rubber', [(0, 194, z, w, d, 3.4) for z, w, d in
                          [(96, 142, 48), (103, 161, 59), (119, 164, 62),
                           (125, 162, 59), (129, 154, 52)]], n=44)
        p.bend('black', [(-137, 193, 157), (-137, 258, 133),
                         (137, 258, 133), (137, 193, 157)], 9, 25, 12)
        p.rod('rubber', (-104, 160, 240), (-105, 163, 264), 13, 20, 2.5)
        p.ring('dark_metal', (-105, 163, 264), UP, 9.5, 1.5, 20, 6)
        p.rod('steel', (-104, 158, 247), (-107, 168, 283), 5, 12)
        p.rod('signal_prism', (-107, 168, 279), (-109, 176, 300), 8, 16, 2)
        for s in (-1, 1):
            _insert(p, 'seam', tail, (s*78, 185), (46, 22), -4, 4, 3.8)
            _insert(p, 'reflector', tail, (s*78, 185), (40, 16), 2, 6.3, 3.4)
            for i in range(-2, 3):
                x = s*78+i*10
                p.tube('stop_prism', [tail(x, z, 6.2) for z in range(176, 195, 3)], .8, 6)
    for s in (-1, 1):
        _wing(p, s, _REAR if tour else _COMPACT, not tour)
        p.bolt(tail(s*(140 if tour else 73), 217, .2), (0, 1, 0), 4.1, 'black')


def _pack(g):
    """Lift-out battery case with a carry bow and a covered charging socket."""
    p = g.part('battery')
    p.loft('plastic', [(0, -109, z, w, d, 5.0) for z, w, d in
                       [(105, 126, 51), (111, 143, 62), (141, 150, 66),
                        (202, 152, 68), (211, 150, 65), (213, 142, 60)]], n=44)
    p.loft('black', [(0, -109, z, w, d, 5.0) for z, w, d in
                     [(211, 145, 65), (213, 153, 69), (222, 154, 70),
                      (252, 150, 66), (263, 143, 63), (270, 124, 57)]], n=44)
    p.bend('plastic', [(-68, -111, 267), (-58, -111, 313),
                       (58, -111, 313), (68, -111, 267)], 10, 24, 16)
    p.rod('rubber', (-51, -111, 313), (51, -111, 313), 13, 20, 3)
    for s in (-1, 1):
        p.box('dark_metal', (s*74, -111, 270), (39, 31, 5), 2.4, 2)
        p.bolt((s*87, -111, 272), UP, 4.3)
        p.box('plastic', (s*121, -174, 199), (29, 13, 37), 4, 2)
        p.box('dark_metal', (s*121, -179, 198), (17, 8, 21), 3, 2)
        p.rod('steel', (s*112, -181, 207), (s*130, -181, 207), 2, 10)
    p.rod('rubber', (0, -171, 239), (0, -184, 239), 21, 24, 4)
    p.rod('dark_metal', (0, -183, 239), (0, -186, 239), 15, 24, 1)
    p.box('rubber', (0, -187, 224), (14, 4, 17), 1.7, 2)
    # A low-relief polarity symbol on the moulding below the charging port.
    p.box('rubber', (0, -176, 168), (73, 4, 30), 1.8, 2)
    p.bend('dark_metal', [(-21, -178, 160), (-21, -178, 176), (20, -178, 176),
                          (20, -178, 160)], 1.15, 2.4, 7, 3, True)
    p.box('dark_metal', (23, -178, 168), (6, 2, 7), .85, 2)
    for x in (-11, 11):
        p.rod('thread', (x-4, -178, 168), (x+4, -178, 168), .93, 7)
    p.rod('thread', (11, -178, 164), (11, -178, 172), .93, 7)


def bodywork(g, tour):
    if tour:
        _nose(g)
    else:
        _pack(g)
    _rear(g, tour)
