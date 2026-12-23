"""Power wheelchair. The big wheels are in the middle, with casters ahead and behind."""
from math import cos, dist, pi, radians, sin, tan, tau

from .wheels import roadwheel
from .workshop import SIDES, add, basis, between, circle, fillets, mul, sub, transform

SEAT = 460, 450, 525  # width, depth, height
BACK_HEIGHT = 560  # height above the seat
BACK_CONTACT = 0, 220, 675
SLOPE = 7.5
ARMREST = 263, -119, 760
KNOB = 263, -247, 825
FOOT = 82, -465, 112
AXLE = 40
WIDTH, HEIGHT = 650, 1270

UP = (0, 0, 1)
FORWARD = (0, -1, 0)
BACK = (0, 1, 0)


def _gland(p, centre, direction):
    """Flanged rubber cable exit with flexible strain relief."""
    p.lathe('rubber', centre, direction,
            [(-6, 0), (-6, 9), (-1, 13), (2, 13), (4, 11), (4.5, 8),
             (8, 8), (9, 6), (11, 6), (12, 7.5), (15, 7.5), (16, 5.5),
             (18, 5.5), (19, 7), (22, 7), (25, 5.5), (25, 0)], n=20)


def _smooth_stations(stations, steps=3):
    """Hermite interpolation, keeping extrema and the specified contacts."""
    def tangents(axis):
        speeds = [(b[axis]-a[axis]) / (b[0]-a[0]) for a, b in zip(stations, stations[1:])]
        # Average in the interval of monotonicity only, flatten at local extrema.
        return [speeds[0], *(2*u*v/(u+v) if u*v > 0 else 0
                            for u, v in zip(speeds, speeds[1:])), speeds[-1]]

    slopes = list(zip(*(tangents(i) for i in range(len(stations[0])))))
    for i, (a, b) in enumerate(zip(stations, stations[1:])):
        span = b[0]-a[0]
        for j in range(steps):
            t = j / steps
            u = 1-t
            yield tuple(u*u*(1+2*t)*v + t*t*(1+2*u)*w + span*t*u*(u*m-t*n)
                        for v, w, m, n in zip(a, b, slopes[i], slopes[i+1]))
    yield stations[-1]


def _tuck(p, rings, rows, joins, normal):
    """Recess a bowed seam into the insert."""
    for q, bow in reversed(joins):
        row = rows.index(q)
        i = row-1   # the insert begins one row in from the foam edge
        half = len(rings[i])//2
        layers = []
        for offset, recess in ((-6, 0), (-3.7, .35), (-1.6, 1.2),
                               (0, 2.6), (1.6, 1.2), (3.7, .35), (6, 0)):
            ring = []
            for j, v in enumerate(rings[i]):
                u = 2*min(j, 2*half-1-j)/(half-1)-1
                shift = offset + bow*(1-u*u)
                step = 1 if shift > 0 else -1
                blend = shift/(rows[row+step]-q)
                base = between(v, rings[i+step][j], blend)
                inset = recess*(1-abs(u)**6) if j < half else 0
                ring.append(sub(base, mul(normal, inset)))
            layers.append(ring)
        p.tube('seam', layers[3][:half], .8, n=7)
        rings[i:i+1] = layers


def _padding(p, stations, orient, *, centre='weave', spread=15, crown=0, joins=()):
    """Wrap a quilted central panel around a laterally cupped foam core.

    Each station gives its position, half-width, underside, central contact
    level and lateral lift.
    """
    skin, panel = [], []
    seams = [[], []]
    # The change of direction at either selvage is a true rolled edge.
    resolution = 32
    us = [sin(i*pi/(2*resolution)) for i in range(-resolution, resolution+1)]
    stations = list(_smooth_stations(stations))
    outward = sub(orient(0, 0, 1), orient(0, 0, 0))
    for j, (q, width, under, top, lift) in enumerate(stations):
        upper, lower = [], []
        for u in us:
            t = min(1., max(0., (abs(u)-.49) / .42))
            raised = lift*t*t*(3-2*t)
            crest = top - 4 + raised - crown*sin(pi*u)**2
            mid = (under+crest)/2
            edge = (crest-under)/2 * max(0, 1-abs(u)**5)**.2
            upper.append(orient(width*u, q, mid+edge))
            lower.append(orient(width*u, q, mid-edge))
        skin.append(upper + lower[-2:0:-1])
        if 1 <= j < len(stations)-1:
            edge = min(1, j/4, (len(stations)-1-j)/4)
            pad = upper[resolution-spread:resolution+spread+1]
            surface = [add(v, mul(outward, (4-2.8*abs(i/spread)**9)*edge))
                       for i, v in enumerate(pad, -spread)]
            panel.append(surface + [sub(v, mul(outward, 1.8)) for v in reversed(pad)])
            for side, k in enumerate((0, -1)):
                seams[side].append(surface[k])
    _tuck(p, panel, [station[0] for station in stations], joins, outward)
    p._skin('vinyl', skin)
    p._skin(centre, panel)
    for seam in seams:
        p.tube('piping', seam[2:-2], 1.5, n=8)


def _seat(g):
    p = g.part('cushion')
    width, depth, h = SEAT
    w = width/2
    d = depth/2
    _padding(p, [
        (-d,    w-39, h-33, h-19,  1),
        (-d+3,  w-19, h-42, h-10,  7),
        (-d+10, w-7,  h-47, h+1,  15),
        (-d+28, w-2,  h-50, h+9,  20),
        (-150,  w,    h-50, h+11, 24),
        (-66,   w,    h-50, h+4,  28),
        (0,     w,    h-50, h,    29),
        (98,    w-1,  h-50, h-2,  30),
        (165,   w-3,  h-50, h+1,  23),
        (d-20,  w-13, h-50, h+6,  15),
        (d-4,   w-31, h-45, h,     6),
        (d,     w-56, h-31, h-10,  0),
    ], lambda x, y, z: (x, y, z), crown=5, joins=((-150, -8), (98, 9)))
    # Poured foam rests in a low-profile pan, with a folded return on the edge.
    p.loft('black', [(0, 4, 461, w-15, d-11), (0, 4, 465, w-6, d-6),
                     (0, 4, 471, w-4, d-4), (0, 4, 475, w-6, d-5)], power=10)

    _, contact, height = BACK_CONTACT
    slope = tan(radians(SLOPE))
    p = g.part('back')
    top = h + BACK_HEIGHT

    def back(x, z, offset):
        return x, contact + (z-height)*slope - offset, z

    _padding(p, [
        (h-3,    149, -48, -29,  3),
        (h+5,    181, -63, -17, 15),
        (h+24,   203, -70, -9,  27),
        (612,    213, -70, -3,  44),
        (height-10, 217, -71, 0, 56),
        (height, 218, -71,  0,  58),
        (height+10, 219, -71, 0, 61),
        (728,    219, -72, -3,  71),
        (776,    216, -74, -9,  76),
        (845,    214, -73, -13, 69),
        (920,    209, -71, -9,  58),
        (975,    196, -70, -4,  44),
        (1017,   182, -67, -2,  30),
        (top-27, 159, -63, -4,  17),
        (top-10, 134, -57, -9,   7),
        (top-3,  101, -51, -16,  3),
        (top,     53, -42, -25,  0),
    ], back, spread=14, centre='airknit', joins=((728, -6), (975, 7)))

    # Rear hard shell and separate service cover. The paired rails take the
    # hinge loads and the head restraint attaches to the central spine.
    def back_plate(finish, rows):
        p.loft(finish, [(*back(0, z, -shift), rw, rd) for z, rw, rd, shift in rows],
               power=4.5, n=48)

    back_plate('plastic', [(536, 121, 12, 55), (551, 163, 18, 60), (587, 182, 18, 65),
                           (800, 186, 16, 70), (900, 181, 17, 67), (986, 164, 17, 62),
                           (1027, 144, 16, 58), (1054, 112, 13, 55), (1060, 82, 9, 53)])
    back_plate('black', [(605, 65, 12, 79), (619, 110, 14, 81), (648, 121, 16, 82),
                         (880, 116, 15, 86), (988, 105, 13, 79), (1012, 94, 11, 77),
                         (1021, 68, 8, 76)])
    for s, _ in SIDES:
        # Lateral uprights, end plugs and twin screw collars.
        a = back(s*170, 504, -77)
        b = back(s*170, 977, -77)
        p.rod('black', a, b, 13, n=24, bevel=1.5)
        p.rod('rubber', b, back(s*170, 986, -77), 12, n=20, bevel=2)
        for z in (600, 805, 905):
            p.box('dark_metal', back(s*159, z, -77), (56, 35, 18), 6, 3,
                  rot=(-SLOPE, 0, 0))
            p.bolt(back(s*149, z, -94), BACK, 4)
        for z, depth in ((640, 95), (945, 93)):
            p.bolt(back(s*92, z, -depth), BACK, 4, 'anodized')
        for z in (907, 919, 931, 943):
            p.rod('seam', back(s*34, z, -98), back(s*77, z, -96), 2.2, n=8)
        p.bend('dark_metal', [(s*203, 199, 470), (s*200, 201, 519), a,
                              back(s*170, 559, -77)], 14, fillet=17)
    # Powered recline cylinder, with a separately modelled cable and plug.
    p.box('plastic', back(0, 862, -103), (304, 52, 48), 13)
    p.box('black', (0, 308, 552), (288, 68, 45), 10)
    a, b = (0, 341, 553), back(0, 861, -121)
    for lo, hi, r, mat in ((0, 1, 11, 'chrome'), (.02, .44, 32, 'black'),
                            (.38, .68, 23, 'alloy'), (.65, .71, 26, 'rubber')):
        p.rod(mat, between(a, b, lo), between(a, b, hi), r, n=24, bevel=1.8)
    for c in (a, b):
        p.rod('dark_metal', add(c, (-39, 0, 0)), add(c, (39, 0, 0)), 15, bevel=2)
        for s, _ in SIDES:
            p.bolt(add(c, (s*39, 0, 0)), (s, 0, 0), 7)
    p.bend('rubber', [(16, 358, 575), (58, 376, 576), (82, 364, 551),
                      (87, 332, 445), (66, 291, 403), (44, 265, 348)], 4, fillet=30)
    _gland(p, (27, 363, 575), (1, .42, 0))
    for s, _ in SIDES:
        p.rod('black', (s*109, 309, 549), (s*166, 242, 459), 13, bevel=2)
    _head_support(g, back)


def _head_support(g, back):
    # A clamp on the back shell, two curved links and the pad.
    p = g.parts['back']
    p.box('dark_metal', back(0, 970, -99), (58, 41, 106), 7,
          rot=(-SLOPE, 0, 0))
    p.rod('anodized', back(0, 951, -106), back(0, 1084, -106), 12)
    p.rod('black', back(0, 980, -111), back(0, 980, -132), 16, bevel=2)
    p.bolt(back(0, 980, -132), BACK, 9)
    pivots = [back(0, 1073, -107), (0, 428, 1112), (0, 445, 1172),
              (0, 418, 1216), (0, 365, 1220), (0, 355, 1186)]
    lower = upper = g.part('headrest_links')
    for s, _ in SIDES:
        link = [add(c, (s*12, 0, 0)) for c in pivots]
        lower.bend('black', link[:3], 10.6, fillet=31, n=16, steps=6)
        upper.bend('black', link[2:], 10.6, fillet=31, n=16, steps=6)
    for i, v in enumerate(pivots):
        p = lower if i <= 2 else upper
        r = 17 if i in (0, 2, 4, 5) else 12
        p.rod('dark_metal', add(v, (-24, 0, 0)), add(v, (24, 0, 0)), r, n=24, bevel=2)
        for s, _ in SIDES:
            p.bolt(add(v, (24*s, 0, 0)), (s, 0, 0), r*.44)
    p = g.part('headrest')
    p.box('plastic', (0, 315, 1190), (164, 39, 88), 17, 4)
    # A central lug carries the clamp. Leave both sides clear for a hex
    # key to reach the bolt heads behind the moulded pad backing.
    p.box('dark_metal', (0, 343, 1186), (15, 34, 30), 6, 4)
    for s, _ in SIDES:
        p.bolt((s*63, 334, 1192), BACK, 5)
    top = HEIGHT
    _padding(p, [
        (1120,   61, -294, -269,  5),
        (1127,   90, -305, -255, 17),
        (1141,  129, -311, -246, 36),
        (1160,  158, -312, -240, 56),
        (1194,  178, -311, -241, 74),
        (1220,  173, -306, -244, 78),
        (1244,  158, -296, -250, 69),
        (1258,  136, -291, -258, 47),
        (top-4, 116, -284, -267, 25),
        (top,    93, -282, -273,  4),
    ], lambda x, z, d: (x, -d, z), centre='head_pad', spread=10)


def _caster(g, side, label, front, arm):
    """Single-sided trailing fork and grooved non-marking polyurethane tyre."""
    x = (272 if front else 176) * side
    y = -260 if front else 494
    centre = x, y, 76
    axis = side, 0, 0
    name = ('caster_' if front else 'rear_')+label
    py = y - 40
    fork = g.part(name+'_fork', (x, py, 0), arm.name)
    p = g.part(name, centre, fork.name)
    profile = [(0, 47), (17, 47), (19, 51), (21, 54),
               (21.5, 54.5), (21.1, 55), (21.7, 55.5), (22, 56), (23, 62),
               (22, 68), (19, 73), (16, 75), (9, 75.8), (8, 74),
               (7.5, 72.8), (6.2, 72.8), (5.5, 75.9), (0, 76)]
    p.lathe('tread', centre, axis, profile + [(-x, r) for x, r in profile[-2:0:-1]], n=64)
    p.lathe('plastic', centre, axis, [
        (-21, 0), (-21, 18), (-14, 21), (-14, 39), (-18, 46), (-18, 51),
        (18, 51), (20, 50), (20, 46), (15, 42), (14, 38), (14, 20),
        (16, 18), (22, 17), (23, 13), (23, 0)], n=56)
    p.ring('dark_metal', add(centre, mul(axis, 19.7)), axis, 47.5, 1.4, n=48, sides=6)
    p.bolt(add(centre, mul(axis, 23)), axis, 9.5, 'black')
    for i in range(4):
        t = i*pi/2 + .38
        p.bolt(add(centre, (14*side, 30*cos(t), 30*sin(t))), axis, 4.7, 'dark_metal')

    p = fork
    p.rod('steel', (x-42*side, y, 76), centre, 8)
    p.rod('black', (x-45*side, y, 76), (x-23*side, y, 76), 19, n=24, bevel=2)
    p.bolt((x-45*side, y, 76), (-side, 0, 0), 8)
    p.loft('black', [(x-side*dx, y-dy, z, rw, rd) for (dx, dy, z, rw, rd) in [
        (34,  0,  59,  6, 10), (34,  0,  64,  8, 17),
        (34,  2,  79, 10, 21), (34,  7, 101,  9, 21),
        (34, 19, 124,  9, 19), (34, 29, 144, 10, 19),
        (33, 35, 154, 11, 20), (28, 38, 158, 16, 21),
        (14, 40, 163, 30, 21), (12, 40, 171, 29, 19),
        (5,  40, 175, 20, 17)]], n=24)
    p.lathe('dark_metal', (x, py, 166), UP,
            [(0, 0), (0, 17), (3, 21), (8, 23), (11, 23), (13, 17),
             (25, 16), (25, 0)], n=32)
    p.rod('rubber', (x, py, 178), (x, py, 184), 19.8, n=24, bevel=1.3)
    p.rod('anodized', (x, py, 184), (x, py, 189), 19.2, n=24)
    return x, py


def _spring(p, a, b):
    length = dist(a, b)
    u, v, w = basis(sub(b, a))
    p.rod('chrome', a, b, 11, n=18)
    p.rod('dark_metal', between(a, b, .48), b, 15, n=18, bevel=1.2)
    # Pigtail end coils close up against both seats.
    path = []
    for i in range(97):
        f = i/96
        a1 = tau*6*f
        r = 21.5 + 2.5*sin(f*pi)
        axial = 10+(length-20)*(f - sin(tau*f)*.047)
        path.append(add(a, add(mul(w, axial), add(mul(u, r*cos(a1)), mul(v, r*sin(a1))))))
    p.tube('anodized', path, 4.1, n=8)
    for t in (0, 1):
        centre = between(a, b, t)
        p.rod('black', sub(centre, mul(w, 6)), add(centre, mul(w, 6)), 29, n=24, bevel=2)


def _suspension(g, s, label):
    front = p = g.part(f'caster_{label}_arm', (s*211, -70, 215))
    rear = g.part(f'rear_{label}_arm', (s*176, 257, 94))
    fx, fy = _caster(g, s, label, True, front)
    rx, ry = _caster(g, s, label, False, rear)
    p.rod('plastic', (fx, fy, 186), (fx, fy, 261), 26, n=32, bevel=4)
    p.rod('dark_metal', (fx, fy, 257), (fx, fy, 265), 23.5, n=32, bevel=2)
    p.bolt((fx, fy, 265), UP, 8, 'black')
    # Two links clear the drive tyre's inner shoulder before splaying out.
    for z, height in ((207, 159), (249, 272)):
        p.rod('dark_metal', (s*139, -70, height), (s*211, -70, height), 23,
              n=24, bevel=3)
        p.bolt((s*211, -70, height), (s, 0, 0), 11)
        p.bend('black', [(s*193, -70, height), (s*212, -136, height),
                         (s*250, -226, z+6), (fx, fy+24, z)], 16, 37, 16)
        p.rod('plastic', (fx-s*21, fy+27, z), (fx+s*23, fy+27, z), 19, bevel=2)
        p.bolt((fx+s*23, fy+27, z), (s, 0, 0), 9, 'dark_metal')
    p.box('plastic', (fx, fy+16, 226), (44, 49, 72), 9, 3)
    p.rod('anodized', (s*223, -163, 191), (s*220, -124, 307), 8, n=16)
    p.rod('black', (s*222, -147, 238), (s*219, -119, 315), 13, n=20, bevel=1)
    for inside, y, z in ((151, -119, 315), (203, -163, 191)):
        p.rod('dark_metal', (s*inside, y, z), (s*233, y, z), 15, n=16, bevel=2)
        p.bolt((s*233, y, z), (s, 0, 0), 7, 'black')
    p = rear
    p.rod('dark_metal', (s*119, 257, 94), (s*236, 257, 94), 18, n=20, bevel=1.5)
    p.bolt((s*236, 257, 94), (s, 0, 0), 9, 'black')
    p.rod('plastic', (rx, ry, 184), (rx, ry, 253), 24, n=32, bevel=4)
    p.rod('dark_metal', (rx, ry, 244), (rx, ry, 253), 21, n=28, bevel=2)
    p.bolt((rx, ry, 253), UP, 8, 'black')
    p.loft('black', [(rx, y, z, w, h) for y, z, w, h in (
        (238, 127, 23, 33), (277, 129, 25, 41), (315, 156, 23, 38),
        (354, 188, 21, 35), (393, 209, 20, 28), (440, 216, 21, 21),
        (451, 215, 20, 19))], axis='y', power=2.8, n=24)
    _spring(p, (rx, 391, 224), (rx, 283, 308))
    p.rod('black', (s*145, 284, 308), (s*201, 284, 308), 20, bevel=2)
    p.bolt((s*201, 284, 308), (s, 0, 0), 10)
    p.loft('slate', [(rx, 370, 242, 25, 11), (rx, 382, 247, 31, 17),
                     (rx, 398, 248, 30, 15), (rx, 425, 239, 24, 10),
                     (rx, 441, 230, 15, 5)], axis='y', n=24)


def _motor(p, s):
    # Gear housing inboard of the drive wheel. Finned commutator end faces aft.
    x = s*195
    p.rod('dark_metal', (s*137, AXLE, 177.5), (s*280, AXLE, 177.5), 54, n=32, bevel=6)
    p.lathe('black', (x, 0, 157), BACK, [
        (-22, 0), (-22, 51), (1, 60), (69, 61), (94, 52),
        (159, 46), (243, 46), (270, 42), (276, 37), (276, 0)], n=40)
    for y in range(206, 242, 5):
        p.lathe('anodized', (x, y, 157), BACK,
                [(0, 45), (0, 49.5), (2, 50.2), (3.5, 49.5), (3.5, 45)], n=32)
    p.rod('dark_metal', (s*236, 224, 157), (s*247, 224, 157), 14, bevel=2)
    p.bolt((s*247, 224, 157), (s, 0, 0), 9, 'black')
    p.bend('rubber', [(x, 272, 148), (x, 304, 156), (x, 295, 261),
                      (s*145, 281, 300)], 6, fillet=19)
    p.rod('steel', (s*224, 262, 155), (s*222, 279, 239), 5, n=12)
    p.rod('reflector', (s*222, 274, 219), (s*222, 279, 241), 8, n=16, bevel=2)


def _wing(p, s):
    """Double-skin rolled mudguard with hem and raked tail-light fairing."""
    def point(theta, dx, radius):
        return s*dx, AXLE+radius*sin(theta), 177.5+radius*cos(theta)

    shell, liner, bead = [], [], []
    for i in range(53):
        t = i/52
        ang = radians(-53 + 111*t)
        shoulder = 12*max(0., 1-10*t, 10*t-9)**2
        outer = 324 - shoulder
        edge = 191 - 3*cos(pi*t)
        # Crown and rolled side returns are radiused in transverse section.
        shell.append([point(ang, x, r) for x, r in [
            (223, edge-6), (225, edge+1), (238, edge+4), (267, edge+5),
            (294, edge+5), (outer-9, edge+3), (outer-3, edge+1),
            (outer, edge-2), (outer, edge-7), (outer-3, edge-9),
            (outer-8, edge-6), (298, edge-2.65), (252, edge-2),
            (233, edge-3), (227, edge-7)]])
        liner.append([point(ang, x, r) for x, r in [
            (224, edge-7), (247, edge-3), (293, edge-3), (outer-5, edge-7),
            (outer-6, edge-10), (293, edge-6), (247, edge-6), (224, edge-9)]])
        bead.append(point(ang, outer-.5, edge-6.7))
    p._skin('slate', shell)
    p._skin('rubber', liner)
    p.tube('dark_metal', bead, 1, n=6)
    for y, z in ((-31, 347), (84, 357)):
        p.rod('black', (s*169, y, z), (s*234, y, z), 9, n=16, bevel=1)
    p.loft('slate', [(s*x, y, z, w, h) for y, x, z, w, h in _smooth_stations([
        (113, 226, 355, 30, 10), (142, 230, 350, 47, 19), (187, 234, 339, 66, 27),
        (243, 224, 340, 70, 32), (292, 210, 341, 69, 26), (320, 204, 338, 58, 18),
        (331, 205, 334, 51, 11)])], axis='y', power=3.0, n=32)
    p.box('dark_metal', (s*204, 329, 335), (100, 19, 32), 8, 3)
    p.box('reflector', (s*204, 337, 335), (89, 15, 22), 6, 3)
    for i in range(-4, 5):
        p.rod('tail_prism', (s*204+i*8, 344.3, 328), (s*204+i*8, 344.3, 342), 1.25, n=7)
    p.ring('black', (s*236, 318, 278), BACK, 17, 3, n=32, sides=8)
    p.rod('reflector', (s*236, 309, 278), (s*236, 320, 278), 16, n=28, bevel=2)
    p.rod('black', (s*236, 311, 277), (s*236, 294, 333), 6)


def _headlamp(p, s):
    x = s*273
    p.bend('black', [(s*211, -119, 329), (s*248, -164, 330),
                     (x, -168, 331), (x, -168, 367)], 10, fillet=12)
    p.bend('rubber', [(s*177, -140, 309), (s*218, -193, 299),
                      (x, -169, 321)], 3, fillet=22, n=9)
    for r, z, finish in ((27, 357, 'lamp'), (17, 312, 'amber')):
        centre = x, -188, z
        p.lathe('black', centre, FORWARD,
                [(-33, 0), (-33, r*.52), (-28, r*.83), (-12, r),
                 (6, r), (9, .92*r), (10, .79*r), (3, 0)], n=32)
        p.ring('chrome', (x, -197, z), FORWARD, r*.82, 2.1, n=36, sides=8)
        p.oval('alloy', (x, -196, z), (r*.77, 5, r*.77), n=40, rings=14)
        p.lathe('optic_lens' if finish == 'lamp' else 'amber_lens', centre, FORWARD,
                [(14.7, 0), (12.2, r*.59), (8, r*.76), (8, r*.8), (11, r*.78),
                 (16, r*.55), (18.2, r*.26), (18.7, 0)], n=40)
        p.rod(finish, (x, -200, z), (x, -203, z),
              r*.28, n=16, bevel=1)
        p.ring('chrome', (x, -201, z), FORWARD, r*.28, .75, n=24, sides=6)
        for j in range(6):
            a = tau*j/6
            c = x+r*.49*cos(a), -200, z+r*.49*sin(a)
            p.rod(finish, add(c, BACK), sub(c, BACK),
                  r*.13, n=10)


def _chassis(g):
    p = g.part('chassis')
    # Battery drawer, undertray, clip-on cover, grille reveals, upper cowl.
    p.loft('black', [(0, 47, 68, 124, 208), (0, 45, 70, 138, 225),
                     (0, 42, 87, 155, 243), (0, 33, 112, 166, 257),
                     (0, 32, 268, 166, 265), (0, 33, 296, 153, 262)], power=5)
    p.loft('plastic', [(0, 43, 107, 145, 260), (0, 44, 128, 154, 274),
                       (0, 47, 242, 154, 284), (0, 47, 300, 160, 292),
                       (0, 45, 313, 166, 299)], power=5)
    # Relief in the leading edge for the central actuator and calf yoke.
    # Retain the full shoulder of each outer lamp nacelle.
    def cover(material, shape, stations):
        def rim(y, z, width, depth, cut):
            for u, v in circle(64, shape):
                t = max(0., min(1., (abs(u)-.62)/.30))
                relief = cut*(1-t*t*(3-2*t)) if v < 0 else 0
                yield u*width, y+v*depth+relief, z

        p._skin(material, [list(rim(*station)) for station in stations])

    cover('rubber', 5, [(44, 304, 153, 299, 4), (44, 310, 183, 306, 9),
                        (44, 323, 183, 306, 13), (44, 328, 175, 301, 14)])
    cover('slate', 4.2, [(42, 322, 184, 306, 13), (42, 332, 200, 307, 15),
                         (40, 348, 212, 303, 17), (44, 365, 207, 282, 8),
                         (44, 369, 190, 273, 6)])
    _gland(p, (52.4, 274.9, 369), (22, 26, 55))
    # The front of the battery door rakes forward as it rises. Each pair of
    # vent lips leaves a thin black shadow and follows the rake of the door.
    p.box('dark_metal', (0, -235, 169), (188, 12, 72), 5, 3, rot=(3.5, 0, 0))
    for z in range(149, 190, 10):
        y = -241-.061*(z-169)
        p.box('seam', (0, y, z), (138, 5, 6), 2, 2)
        p.box('black', (0, y-1, z+3), (141, 6, 3.5), 1.6, 2)
    for s, _ in SIDES:
        p.bolt((s*82, -241, 169), FORWARD, 5, 'black')
    p.loft('plastic', [(0, 216, 108, 79, 96), (0, 227, 133, 87, 96),
                       (0, 228, 287, 107, 120), (0, 227, 321, 128, 122)], power=5)
    for i in range(5):
        p.box('seam', (0, 337+i*1.6, 212+i*11), (111, 6, 6), 2, 2,
              rot=(-9, 0, 0))
    p.bolt((0, 324, 144), BACK, 9, 'dark_metal')
    p.box('dark_metal', (0, 48, 376), (381, 428, 32), 11, 3)
    for s, label in SIDES:
        centre = s*(WIDTH/2-38), AXLE, 177.5
        roadwheel(g.part('fixed_'+label, centre), centre, 177.5, 76, s, style='sport')
        _suspension(g, s, label)
        _motor(p, s)
        _wing(p, s)
        _headlamp(p, s)
        for y, sign in ((-209, -1), (326, 1)):
            p.bend('dark_metal', [(s*103, y, 319), (s*103, y+sign*45, 310),
                                 (s*151, y+sign*45, 310), (s*151, y, 319)],
                   6, fillet=22, n=10, steps=7)


def _seat_carriage(g):
    """Tilt linkage, trunnions, slotted rails, and forward leg-rest mount."""
    p = g.part('carriage')
    p.rod('black', (-207, -181, 431), (207, -181, 431), 17, n=24)
    p.rod('chrome', (0, 211, 391), (0, -173, 433), 11)
    p.rod('black', (0, 212, 391), (0, 28, 411), 22, n=24, bevel=2)
    for y in (-206, 192):
        p.box('black', (0, y, 447), (449, 32, 34), 6, 3)
        for x in (-191, -162, -134, -105, -76, 76, 105, 134, 162, 191):
            p.rod('seam', (x, y-15, 447), (x, y-16.5, 447), 5, n=12)
        for x in (-121, 121):
            p.bolt((x, y-16, 447), FORWARD, 5)
    for s, _ in SIDES:
        p.box('black', (s*155, 32, 395), (50, 386, 30), 7, 3)
        for y1, y2 in ((-134, 171), (171, -134)):
            x = s*(160 if y1 < 0 else 132)
            p.rod('dark_metal', (x, y1, 396), (x, y2, 454), 14, n=16, bevel=2)
            for y, z in ((y1, 396), (y2, 454)):
                p.rod('black', (s*110, y, z), (s*192, y, z), 17, n=16, bevel=1.5)
                p.bolt((s*192, y, z), (s, 0, 0), 8)
        x = s*209
        p.box('dark_metal', (x, 0, 448), (44, 436, 32), 5, 3)
        p.box('seam', (s*230, 0, 449), (4, 407, 10), 1.8, 2)
        p.box('anodized', (s*230, 0, 457), (3, 409, 2), .6, 2)
        for y in (-171, -93, 82, 138):
            p.bolt((s*232, y, 449), (s, 0, 0), 5)
        # A warning mark beside the sliding rail.
        p._skin('warning', [[(s*q, 110+y, 449+z) for y, z in
                              ((-9, -7), (9, -7), (0, 9))]
                            for q in (231.5, 232.8)], smooth=False)
        p.box('seam', (s*232.9, 110, 450), (.6, 1.8, 6), .25, 2)
        p.rod('seam', (s*232.6, 110, 445), (s*233.2, 110, 445), 1.05, n=10)
        p.box('black', (s*205, 199, 487), (44, 64, 106), 12, 3, rot=(-9, 0, 0))
        p.rod('dark_metal', (s*208, 192, 468), (s*245, 192, 468), 22, bevel=3)
        p.bolt((s*245, 192, 468), (s, 0, 0), 12, 'black')
        # A pair of cantilevered eyes under the pan carry the recline struts.
        p.box('black', (s*185, 218, 455), (22, 68, 32), 8, 3)
        p.rod('dark_metal', (s*149, 242, 459), (s*201, 242, 459), 16, bevel=2)
        p.bolt((s*201, 242, 459), (s, 0, 0), 7, 'black')
        # Wide yoke links the side uprights to the T-rails under the pan.
        p.box('black', (s*241, 18, 455), (63, 53, 38), 7, 3)
        p.box('dark_metal', (s*260, 18, 521), (36, 45, 154), 7, 3)
        p.box('anodized', (s*261, 18, 653), (28, 32, 139), 5, 3)
        for z in range(611, 703, 17):
            p.rod('seam', (s*273, 18, z), (s*276, 18, z), 3.5, n=10)
        p.box('black', (s*260, 18, 586), (46, 52, 33), 7, 3)
        p.rod('plastic', (s*278, 18, 582), (s*298, 18, 582), 15, bevel=3)
        p.bolt((s*298, 18, 582), (s, 0, 0), 6, 'dark_metal')
        p.bend('black', [(s*292, 18, 582), (s*298, 42, 574), (s*299, 74, 568)],
               6, fillet=10, n=12)


def _armrest(g, s, label):
    x, y, h = ARMREST
    x *= s
    p = g.part('guard_'+label)
    # Moulded hip shield curves away below the arm cap.
    guards = [(-161, 478, 493), (-150, 470, 524), (-125, 468, 559),
              (-68, 468, 608), (16, 468, 634), (83, 468, 636),
              (136, 470, 625), (156, 479, 606), (161, 494, 581)]
    p.loft('plastic', [(s*241, q, (a+b)/2, 7, (b-a)/2)
                       for q, a, b in _smooth_stations(guards)], axis='y', n=24)
    for i in range(3):
        curve = [(-151+31*i, 493), (-132+30*i, 524), (-101+28*i, 556-13*i),
                 (-60+18*i, 584-21*i), (-12, 601-24*i)]
        p.tube('black', [(s*247.5, q, z) for q, z in _smooth_stations(curve)], 4, n=9)
    p.box('black', (s*249, 94, 524), (11, 86, 56), 5, 3)
    p.box('amber', (s*256, 94, 524), (8, 64, 38), 3, 3)
    for i in range(7):
        p.rod('amber', (s*260, 71+i*7.5, 510), (s*260, 71+i*7.5, 538), 1.1, n=6)
    p = g.part('armrest_'+label, (x, 17, h-56))
    p.box('black', (x, -14, h-41), (44, 270, 22), 6, 3)
    p.box('dark_metal', (x, 17, h-56), (43, 62, 33), 5, 3)
    p.bolt((x+s*21, 17, h-56), (s, 0, 0), 8)
    # A thin hard substrate and a separately rolled top pad form the arm cap.
    rows = list(_smooth_stations([
        (-188, 13, -12,  7), (-179, 28, -5, 13),
        (-162, 36,  -1, 16), (y,    38,  0, 18),
        (-45,  38,   0, 17), (41,   34,  0, 16),
        (104,  31,  -2, 15), (140,  29, -8, 15),
        (159,  24, -16, 13), (171,  12, -24,  7)]))
    p.loft('vinyl', [(x, q, h+level-r, w, r) for q, w, level, r in rows],
           axis='y', power=3.1, n=32)
    p.loft('plastic', [(x, q, h+level-2*r, w-3, 5) for q, w, level, r in rows],
           axis='y', n=24)
    for sign in (-1, 1):
        p.tube('seam', [(x+sign*w*.98, q, h+level-1.37*r) for q, w, level, r in rows],
               1.1, n=7)


def _leg_support(g):
    p = g.part('legrest')
    p.rod('dark_metal', (-55, -223, 445), (55, -223, 445), 15, n=24, bevel=2)
    p.box('black', (0, -239, 428), (73, 52, 66), 9, 3, rot=(-17, 0, 0))
    p.loft('dark_metal', [(0, -316, 101, 28, 14), (0, -306, 162, 26, 13),
                          (0, -283, 311, 27, 14), (0, -251, 428, 32, 21)], power=5)
    p.loft('plastic', [(0, -312, 226, 30, 18), (0, -307, 243, 35, 22),
                       (0, -266, 398, 36, 25), (0, -251, 438, 31, 23)], power=5)
    p.box('black', (0, -306, 329), (38, 6, 164), 2, 3, rot=(-15, 0, 0))
    p.box('slate', (0, -309, 329), (10, 4, 113), 1.8, 2, rot=(-15, 0, 0))
    for z in (125, 145, 165, 185, 205):
        y = -316+(z-100)*.155
        p.rod('seam', (0, y-12, z), (0, y-15, z), 3.7, n=10)
    # End the axle just beyond the hinge barrels, inside the caster sweep.
    p.box('dark_metal', (0, -332, 101), (12, 46, 18), 4, 3)
    p.rod('black', (-149, -351, 101), (149, -351, 101), 10, n=24, bevel=2)
    # Two padded leaves. The upper crossbar carries their hinges and
    # the lower one takes the load through replaceable rubber stops.
    mid = transform((0, -304, 326), (-17, 0, 0))
    p.rod('dark_metal', mid(-88, 25, 88), mid(88, 25, 88), 11.6, n=28, bevel=1.5)
    p.rod('steel', mid(-107, 31, -10), mid(107, 31, -10), 8.5, n=24)
    for s, label in SIDES:
        p.bolt((s*55, -223, 445), (s, 0, 0), 11)
        p.bolt((s*149, -351, 101), (s, 0, 0), 8)
        p.rod('anodized', (s*21, -328, 113), (s*21, -309, 234), 5.5, n=12)
        to_world = transform((s*103, -304, 326), (-17, 0, 0))
        p.box('black', to_world(0, 30, -10), (36, 24, 36), 6, 3, rot=(-17, 0, 0))
        p.rod('rubber', to_world(0, 10.91, -10), to_world(0, 20, -10), 13, 28, .9)
        p.bolt(to_world(s*18, 30, -10), (s, 0, 0), 6.5)
        hinge = to_world(0, 25, 88)
        axis = (s, 0, 0)
        p.rod('steel', to_world(-s*19, 25, 88), to_world(s*17, 25, 88), 5.5, 28)
        p.rod('black', to_world(s*14, 25, 88), to_world(s*18, 25, 88), 11.2, 28, .6)
        p.bolt(to_world(s*18, 25, 88), axis, 8.1)
        q = g.part('calf_pad_'+label)
        q.lathe('dark_metal', hinge, axis,
                [(-13, 5.4), (-13, 10.8), (-11.6, 12.1), (11.6, 12.1),
                 (13, 10.8), (13, 5.4)], n=32)
        q.bend('dark_metal', [to_world(0, 6, 35), to_world(0, 25, 35),
                             to_world(0, 25, 81)], 6.2, fillet=10, n=16)
        q.box('black', to_world(0, 12, 35), (42, 8, 28), 3, 3, rot=(-17, 0, 0))
        for dx in (-15, 15):
            q.bolt(to_world(dx, 16, 35), (0, .956, -.292), 4.4)
        for mat, layers in [
            ('plastic', [(11, 50, 76), (8, 62, 82), (0, 64, 84), (-6, 60, 82)]),
            ('vinyl', [(-4, 62, 82), (-10, 65, 84), (-19, 63, 82), (-24, 58, 76),
                       (-27, 50, 69), (-28, 38, 58)])]:
            # Cup depends on actual distance from the centre. Close each
            # curved end with nested rings. One large non-planar polygon
            # would bridge the trough or show a diagonal crease after export.
            def cup(dy, w, h):
                return [to_world(u*w, dy-8*(u*w/65)**2*min(1, (11-dy)/15), v*h)
                        for u, v in circle(40, 4)]

            def end(d, w, h):
                return [cup(d, w*j/6, h*j/6) for j in range(5, 0, -1)]+[[to_world(0, d, 0)]]

            rows = [cup(*layer) for layer in layers]
            if mat == 'vinyl':
                rows = end(*layers[0])[::-1]+rows
            q._skin(mat, rows+end(*layers[-1]))
        q.tube('seam', [to_world(u*64, -10-8*u*u, v*83.7) for u, v in circle(40, 4)],
               1.2, n=8, closed=True)
        for z in (-53, 54):
            q.bolt(to_world(0, 11, z), (0, .956, -.292), 5.5, 'black')
        _footboard(g, s, label)


def _footboard(g, s, label):
    x, y, top = FOOT
    x *= s
    p = g.part('footplate_'+label, (x, -351, 101))
    p.loft('dark_metal', [
        (x, y, top-17, 67, 117), (x, y, top-16, 72, 122),
        (x, y, top-13, 75, 125), (x, y, top-7, 75, 125),
        (x, y, top-5, 73, 123)], power=6, n=96)
    p.loft('rubber', [(x, y, top-6, 70, 120), (x, y, top-4, 70, 120),
                      (x, y, top-3, 69, 119)], power=6, n=96)
    # Rounded herringbone lands. The central land fixes the support datum.
    for i in range(-9, 9):
        w = 61 - 7*max(0, abs(i)-7)
        p.loft('tread', [(x+u*w, y+12*i + (abs(u)*6 if i else 0), top-2, r, 2)
                         for u, r in ((-1, 2), (-.94, 3.5), (-.11, 3.5), (0, 3.5),
                                      (.11, 3.5), (.94, 3.5), (1, 2))],
               axis='x', n=12)
    for q in (x-s*50, x+s*50):
        p.rod('black', (q-13, -351, 101), (q+13, -351, 101), 13, n=20, bevel=2)
        p.bolt((q, y-98, top-3), UP, 4, 'dark_metal')
    # Shallow ribs on the cast underside and the heads of the mat fasteners.
    # The crossing ribs run into the hinge barrels behind the heel loops.
    for sign in (-1, 1):
        p.box('dark_metal', (x+sign*50, y+5, top-18), (5, 194, 5), 1.8, 2)
        p.box('dark_metal', (x, y-3, top-18), (4.4, 195, 4), 1.7, 2,
              rot=(0, 0, sign*29.5))
        for dy in (-98, 79):
            p.bolt((x+sign*50, y+dy, top-17), (0, 0, -1), 4, 'black')
    for dy in (-89, 84):
        p.box('dark_metal', (x, y+dy, top-18), (102, 5, 4.5), 1.7, 2)
    p.bend('rubber', [(x-49, -369, 107), (x-47, -351, 131),
                      (x, -339, 134), (x+47, -351, 131), (x+49, -369, 107)],
           5, fillet=13, n=10)


def _dashboard(p, centre):
    """Raised display pod. Icons and individually moulded keys are geometry."""
    angle = -55
    face = transform(centre, (angle, 0, 0))

    def panel(mat, x, y, z, w, h, depth, bevel=1):
        p.box(mat, face(x, y, z), (w, h, depth), bevel, 2, (angle, 0, 0))

    # Wrapped rear cover, satin surround, smoked touch panel and status strip.
    p._skin('plastic', [[face(u*w, v*h, z) for u, v in circle(88, 6)]
                       for z, w, h in ((-14, 30, 51), (-12, 35, 54),
                                       (-8, 39, 57), (3, 39, 57), (5, 37, 55))])
    p._skin('alloy', [[face(u*w, v*h, z) for u, v in circle(96, 6)]
                     for z, w, h in ((2, 39, 57), (3, 40, 58), (8, 40, 58),
                                     (10, 38, 56), (11, 34, 52))])
    p._skin('glass', [[face(u*w, v*h, z) for u, v in circle(92, 6)]
                     for z, w, h in ((10, 36, 54), (11, 36, 54), (12, 35, 53))])
    # A thin elastomer edge and a parallel stripe give the inset display
    # a visible return, including where the glazing is catching a highlight.
    def screen(w, h, z):
        corners = [(u*w, 2+v*h, z) for u, v in ((1, 1), (1, -1), (-1, -1), (-1, 1))]
        return [face(*v) for v in fillets(corners, 2.4, 8, True)]

    p.tube('seam', screen(27.1, 37.25, 12.06), .60, 8, True)
    p.tube('dial', screen(26.4, 36.5, 12.15), .26, 8, True)
    p._skin('lcd', [[face(0, 2, 11.9)], screen(26.95, 37, 11.9),
                    screen(26.84, 36.9, 12.3), [face(0, 2, 12.3)]], smooth=False)
    for i in range(7):
        panel('signal' if i < 6 else 'rubber', 21-i*7, -27, 12.45, 5, 3.8, .45, .2)
    panel('dial', 0, -21, 12.29, 46, .32, .24, .1)
    for i in range(18):
        t = -pi*.68 + pi*1.36*i/17
        a, b = [face(-r*sin(t), 5-r*cos(t), 12.55) for r in (16.5, 21.5)]
        p.rod('led' if i < 6 else 'dial', a, b, 1.15, n=5)
    p.tube('white', [face(5.3*u, 4+8.5*v, 12.57) for u, v in circle(44, 3)], .88,
           n=6, closed=True)
    for s in (-1, 1):
        panel('dark_metal', s*15, 29, 12.5, 15, 10, .9, .4)
        panel('white', s*15, 29, 13, 7, 1.6, .45, .2)
    panel('white', -15, 29, 13, 1.6, 7, .45, .2)
    panel('rubber', 0, -43, 12, 26, 13, 4.5, 2)
    p.tube('signal', [face(3.8*sin(t), -43-3.8*cos(t), 14.2)
                      for t in (.63+i*(tau-1.26)/18 for i in range(19))], .65, n=6)
    p.rod('signal', face(0, -48, 14.2), face(0, -43, 14.2), .65, n=6)
    for i in range(4):
        panel('seam', 0, -30+i*5, -14, 39, 2.3, .9, .4)
    for x in (-19, 19):
        p.bolt(face(x, 32, -14), (0, sin(radians(angle)), -cos(radians(angle))),
               3.8, 'dark_metal')


def _joystick(g, s, label):
    x, y, top = KNOB
    x *= s
    p = g.part('controller', parent='armrest_'+label)
    for q in (-112, y):
        p.rod('black', (x, q, 653), (x, q, 722), 18, n=24, bevel=3)
        p.ring('anodized', (x, q, 678), UP, 17.4, 1.5, n=24, sides=6)
        _gland(p, (x, q, 654), (0, 0, -1))
    for a in (-1, 1):
        p.box('dark_metal', (x+a*12, (y-112)/2, 665), (16, -y-97, 19), 5, 3)
    # Both cable exits are on the vertical hinge axes. The service loop
    # follows the arm while the rear harness stays with the seat.
    def loop(t):
        # Vertical entry at both glands with a slight outboard bow.
        bulge = 4*t*(1-t)
        return x+s*21*bulge**2, y-(y+112)*t*t*(3-2*t), 637-bulge*(51-12*t)

    p.tube('rubber', [loop(i/36) for i in range(37)], 4.3, n=12)
    fixed = g.parts['carriage']
    fixed.bend('rubber', [(x, -112, 702), (x+s*18, -101, 696), (x+s*23, -73, 675),
                         (x+s*23, -20, 675), (x+s*22, 4, 614), (x+s*16, 3, 462),
                         (x+s*10, 43, 420), (s*167, 47, 412)],
               4.3, fillet=31, n=12, steps=8)
    for z in (532, 648):
        fixed.box('black', (x+s*18, 8, z), (22, 23, 8), 3, 2)
    p.loft('plastic', [(x, y, 690, 24, 35), (x, y, 693, 30, 36),
                       (x, y, 712, 35, 43), (x, y-2, 731, 39, 48),
                       (x, y-3, 740, 40, 49)], power=4.5, n=80)
    p.loft('alloy', [(x, y-3, 739, 40, 49), (x, y-3, 741, 41, 50),
                     (x, y-3, 748, 41, 50), (x, y-3, 750, 39, 49)], power=4.5, n=80)
    p.loft('glass', [(x, y-3, 749, 38, 47), (x, y-3, 752, 38, 47),
                     (x, y-3, 753, 36, 45)], power=4.3, n=80)
    p.rod('dark_metal', (x, y-37, 716), (x, y-49, 716), 14, bevel=2)
    p.rod('seam', (x, y-48, 716), (x, y-50, 716), 11)
    for i in range(3):
        a = i*tau/3
        p.rod('steel', (x+5*cos(a), y-50, 716+5*sin(a)),
              (x+5*cos(a), y-51, 716+5*sin(a)), 1.5, n=8)
    # Side bosses capture the adjustable display hinge. The raised keys
    # remain distinct by touch from the flexible boot of the joystick.
    p.rod('alloy', (x-39, y-46, 750), (x+39, y-46, 750), 8, n=20, bevel=1.5)
    for a in (-1, 1):
        p.bolt((x+a*39, y-46, 750), (a, 0, 0), 4, 'black')
        p.box('rubber', (x+a*25, y+30, 753), (14, 11, 3.2), 1.5, 3)
    p.tube('amber', [(x+25+dx, y+30+dy, 754.6) for dx, dy in
                     ((-4, 3), (0, -3.4), (4, 3))], .65, n=6, closed=True)
    p.tube('white', [(x-25+dx, y+30+dy, 754.6) for dx, dy in
                     ((-3.5, 1.5), (-3.5, -1.5), (-1, -1.5), (2, -3.2),
                      (2, 3.2), (-1, 1.5))], .6, n=6, closed=True)
    p.tube('white', [(x-21.5, y+28.4, 754.6), (x-21, y+30, 754.6),
                     (x-21.5, y+31.6, 754.6)], .5, n=6)
    _dashboard(p, (x, y-74, 796))

    # Keep the rubber boot seated on the glass. Only the ball and the
    # handle tilt, with the local origin at the centre of the socket.
    p.lathe('rubber', (x, y, 753), UP,
            [(-1, 0), (-1, 30), (0, 31.7), (1.7, 32), (2.7, 31.5), (3.7, 24),
             (4.6, 23.8), (6.6, 27), (7.5, 27.1), (8.5, 26.6), (10.6, 19.8),
             (11.4, 19.7), (13.7, 23.7), (14.6, 24), (15.6, 23.7), (17.4, 17.7),
             (18.3, 17.7), (20.6, 22.1), (21.5, 22.4), (22.5, 22.1), (25.3, 18.5),
             (26.9, 17.5), (27.5, 16.4), (27.1, 14.95), (25., 15.28),
             (23.5, 15.34), (21., 15.14), (18., 14.4), (15., 12.85), (12., 10.37),
             (10., 7.72), (8., 0)], n=64)
    q = g.part('joystick', (x, y, 776.5), 'armrest_'+label)
    q.oval('dark_metal', q.pivot, (15.5, 15.5, 15.5), n=56, rings=32)
    q.lathe('plastic', (x, y, top), UP,
            [(-38.5, 0), (-38.5, 9.5), (-36, 10.6), (-33, 11.9), (-29, 11.5),
             (-24, 11), (-14, 12), (-10, 12), (-5, 11), (-2, 8), (-.4, 4.5),
             (0, 0)], n=40)
    q.ring('rubber', (x, y, top-32.5), UP, 11.65, 1.2, n=40, sides=8)


def build(g, stick='right'):
    g.part('frame')
    _chassis(g)
    _seat_carriage(g)
    _seat(g)
    for s, label in SIDES:
        _armrest(g, s, label)
    _leg_support(g)
    _joystick(g, *next(side for side in SIDES if side[1] == stick))
