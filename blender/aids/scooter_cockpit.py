"""Tiller, grips, thumb levers, dash, basket and mirrors of the scooters."""
from math import atan, cos, sin, sqrt, tau

from .workshop import SIDES, add, circle, fillets, mul, smooth_stations, sub, transform, unit

X, Y, Z = (1, 0, 0), (0, 1, 0), (0, 0, 1)
GLASS_SAG_RADIUS = 550
GLASS_DEPTH = 12.8


def _gaiter(base, rotating, rake):
    """Fixed rubber boot. Turn the shaft above it in an inclined circular race."""
    origin = rotating.pivot
    axis = unit((0, rake, 1))
    # The cuff at the bottom sits flat on the painted nose. Ease the plane
    # of each convolution towards the shaft normal at the top. A rotating
    # horizontal cuff would lift away from one side at steering lock.
    stations = [(-1., 69.2), (2., 72.1), (4., 72.3)]
    for i in range(5):
        axial, radius = 4+12.6*i, 72.3-3.5*i
        stations.extend((axial+h, radius-r) for h, r in (
            (1, .6), (4.6, 10.1), (5.4, 10.9), (6.5, 10.8),
            (10.4, 4.2), (11.4, 3.5), (12.6, 3.5)))
    stations.extend([(68.1, 53.8), (70, 50.1), (71.8, 49.8)])
    folds = []
    for h, r in stations:
        t = min(1., max(0., (h-5)/62))
        angle = atan(rake)*t*t*(3-2*t)
        c = add(origin, mul(axis, h))
        folds.append([add(c, (r*x, r*y*cos(angle), -r*y*sin(angle))) for x, y in circle(64)])
    base._skin('rubber', folds)
    base.lathe('black', origin, axis,
               [(69.6, 0), (69.6, 51.2), (70.5, 53.2), (72.3, 53.4),
                (73.5, 52.8), (74.3, 48.5), (78., 48.), (78.35, 47.5), (78.35, 0)], 64)
    base.lathe('chrome', origin, axis,
               [(74.8, 48.), (74.8, 49.7), (75.2, 50.1), (76.4, 50.1),
                (76.8, 49.7), (76.8, 47.6)], 64)
    rotating.lathe('black', origin, axis,
                   [(78.32, 0), (78.32, 46.8), (79., 50.7), (80., 51.1),
                    (82., 51.3), (83., 50.), (83., 0)], 64)


def _column(p, tour, base=None):
    if tour:
        rake = .402

        def centre(z):
            return -690+rake*(z-346)

        def surface(z, x, depth):
            t = min(1., max(0., (525-z)/94))
            angle = atan(rake)*t*t*(3-2*t)
            return x, centre(z)+depth*cos(angle), z-depth*sin(angle)

        _gaiter(base, p, rake)
        sections = [(421.3, 50.8, 50, 2.), (423.3, 53.3, 50.6, 2.1),
                    (430, 56.8, 51, 2.35), (447, 59, 53, 2.6), (475, 62, 54, 2.8),
                    (525, 62, 54, 2.8), (554, 62, 54, 2.8), (648, 63, 54, 2.8),
                    (731, 68, 61, 2.8), (782, 82, 71, 2.8),
                    (814, 88, 74, 2.8), (827, 78, 64, 2.8)]
        p._skin('plastic', [[surface(z, w*x, d*y) for x, y in circle(48, power)]
                            for z, w, d, power in sections])
        # Flush forward fairing. The edge bead and inset stripe follow the
        # taper even where the steering column flares into the dash.
        p._skin('red', [[surface(z, w*.86*x, d*(.36*y-.71)) for x, y in circle(40, 2.5)]
                        for z, w, d, _ in smooth_stations(sections[1:], 2)])
        for s, _ in SIDES:
            p.tube('alloy', [surface(z, s*w*.86, -d*.71) for z, w, d, _ in sections[2:]], 1.8, 8)
            for z in (474, 642, 752):
                p.bolt((s*(61 if z < 740 else 73), centre(z), z), (s, 0, 0), 4, 'black')
        # Small battery-charger cover and a bag hook facing the user.
        p.rod('black', (0, centre(595)+50, 594), (0, centre(595)+65, 588), 23, 24, 2)
        p.rod('rubber', (0, centre(595)+63, 589), (0, centre(595)+71, 586), 20, 24, 1)
        p.bend('dark_metal', [(0, centre(692)+45, 689), (0, centre(692)+85, 680),
                              (0, centre(692)+97, 704)], 8, 9)
        p.oval('rubber', (0, centre(692)+97, 704), (8, 8, 9), 12, 6)
    else:
        def centre(z):
            return -553+.295*(z-296)

        h = (0, -553, 296)
        p.rod('black', (-37, -553, 296), (37, -553, 296), 37, 36, 3)
        p.rod('dark_metal', h, (0, centre(779), 779), 19, 32)
        p.rod('burgundy', (0, centre(337), 337), (0, centre(717), 717), 20.5, 36)
        for z, radius in ((328, 25), (693, 24), (717, 28)):
            p.rod('plastic', (0, centre(z), z), (0, centre(z+18), z+18), radius, 28, 2)
            p.ring('chrome', (0, centre(z+2), z+2), (0, .295, 1), radius-.4, 1.4, 30, 6)
        p.rod('plastic', (0, centre(731), 731), (0, centre(787), 787), 32, 32, 3)
        p.bolt((37, -553, 296), X, 10)
        p.rod('steel', (-35, -553, 296), (-49, -553, 296), 9, 20)
        p.rod('plastic', (-45, -553, 296), (-65, -553, 296), 24, 32, 3)
        for i in range(7):
            a = tau*i/7
            p.oval('plastic', (-54, -553+22*cos(a), 296+22*sin(a)), (10, 7, 7), 12, 6)
        p.rod('dark_metal', (-64, -553, 296), (-67, -553, 296), 15, 20, 1)
        # Feed the control loom into the outer steering column. The inner
        # shaft turns inside the jacket while the carrier stays straight.
        p.bend('rubber', [(16, centre(757)+19, 757), (16, centre(383)+19, 383),
                          (16, -507, 343), (16, -479, 315), (16, -482, 296),
                          (16, -518, 296)], 4, 23, 12, 8)
        for z in (413, 568, 687):
            p.rod('black', (0, centre(z), z), (0, centre(z+5), z+5), 21.8, 32, .8)
            p.rod('black', (16, centre(z)+19, z), (16, centre(z+5)+19, z+5),
                  6.4, 20, .8)
        p.rod('dark_metal', (16, -524, 296), (16, -513, 296), 9, 6, 1)
        p.rod('plastic', (16, -516, 296), (16, -501, 296), 5.8, 18, 1)
        for y in (-510, -506, -502):
            p.ring('rubber', (16, y, 296), Y, 5.5, 1.1, 18, 6)
    return centre


def _basket(g, p, tour, centre):
    # Bottom and top planes. The rear wall leans back with the tiller.
    low, high = ((520, 149, -838, -700), (750, 182, -848, -625)) if tour else (
        (451, 115, -652, -551), (646, 146, -665, -490))
    radius = 30 if tour else 23
    z0, z1 = low[0], high[0]
    basket = g.part('basket', parent=p.name)
    def corners(t):
        z, w, f, b = [v+t*(u-v) for v, u in zip(low, high)]
        return [(w, f, z), (w, b, z), (-w, b, z), (-w, f, z)]

    def wire(t):
        if not tour:
            return fillets(corners(t), radius, 5, True)
        # A generous return on the two rear corners lets the basket
        # pass the seating area as the column turns. Keep the two front
        # corners and the flat floor aligned with the bail and wire grid.
        front = fillets(corners(t), radius, 8, True)
        rear = fillets(corners(t), radius+77*t, 8, True)
        return front[:9]+rear[9:27]+front[27:]

    # Welded open-wire mesh. Interpolation between corresponding vertices
    # keeps the corner stays aligned with all of the horizontal hoops.
    for i in range(1, 16):
        basket.tube('basket_wire', wire(i/16), .94, 6, True)
    for t, r in ((0, 3.5), (.054, 1.9), (.938, 1.9), (1, 4.1)):
        basket.tube('basket_wire', wire(t), r, 10, True)

    def uprights(t):
        points = wire(t)
        for j, a in enumerate(points):
            b = points[(j+1) % len(points)]
            # Subdivide the four long straight runs, once per 12 mm.
            stride = 9 if tour else 6
            sector = j//stride
            count = (10, 19, 10, 25)[sector] if tour else (10, 21, 10, 21)[sector]
            if j % stride != stride-1:
                count = 1
            for i in range(count):
                yield tuple(v+(u-v)*i/count for v, u in zip(a, b)), i == 0 and j % stride == (stride-1)//2

    for (a, strong), (b, _) in zip(uprights(0), uprights(1)):
        basket.tube('basket_wire', [a, b], 2.45 if strong else 1.05, 8 if strong else 6)
    _, w, f, b = low
    for x in range(-int(w)+radius, int(w)-radius+1, 12):
        basket.tube('basket_wire', [(x, f, z0), (x, b, z0)], 1.1, 6)
    for y in range(f+radius, b-radius+1, 11):
        basket.tube('basket_wire', [(-w, y, z0), (w, y, z0)], 1.1, 6)
    _, w, f, b = high
    cy = (f+b)*.5
    bail = g.part('basket_handle', parent=p.name)
    # The 18 mm grip rests on top of the rolled lip. Outside the wire
    # basket, the ends of the bail are welded to two hollow pivot eyes.
    grip = z1+13.12
    arm = w+9.5
    start = add((0, cy, z1-14), mul(unit((0, f-cy, grip-z1+14)), 7.8))
    bail.bend('black', [(-arm, *start[1:]), (-arm, f, grip),
                        (arm, f, grip), (arm, *start[1:])], 3.5, radius+4, 12)
    bail.rod('rubber', (-56, f, grip), (56, f, grip), 9, 24, 3.4)
    for s, _ in SIDES:
        basket.box('black', (s*(w-1), cy, z1-16), (8, 38, 29), 3, 2)
        basket.rod('alloy', (s*w, cy, z1-14), (s*(w+15), cy, z1-14), 6, 32)
        bail.lathe('black', (s*arm, cy, z1-14), X,
                   [(-3.7, 5.98), (-3.7, 8.7), (-2.8, 9.6), (2.8, 9.6),
                    (3.7, 8.7), (3.7, 5.98)], 32)
        basket.bolt((s*(w+15), cy, z1-14), (s, 0, 0), 6.7, 'dark_metal')

    # Two lift-off hooks and rubber stops locate the basket on a separate
    # carrier. No invisible connection through the side of the shroud.
    for t in (.16, .82):
        z = z0+t*(z1-z0)
        back = low[3]+t*(high[3]-low[3])
        p.rod('dark_metal', (0, centre(z), z), (0, back+12, z), 13, 16)
        p.rod('black', (-59, back+13, z), (59, back+13, z), 6.3, 32)
        for s, _ in SIDES:
            x = s*46
            if t > .5:
                # The hook carries weight at its crown. A little clearance
                # at the sides leaves room to lift it off the round bar.
                hook = [(x, back-3, z-27)]
                for i in range(21):
                    a = tau*i/40
                    hook.append((x, back+13-11.2*cos(a), z-.73+11.2*sin(a)))
                hook.append((x, back+25, z-10))
                basket.tube('black', hook, 4.2, 16)
            else:
                basket.rod('rubber', (x, back-6, z), (x, back+7, z), 12, 18, 2.3)
            basket.box('black', (x, back-2, z), (29, 5, 38), 2, 2, rot=(-18, 0, 0))
            basket.bolt((x, back-5, z), (0, -1, .32), 4, 'alloy')


def _console_frame(spec, tour):
    y = spec['hand'][1]-(54 if tour else 47)
    z = spec['hand'][2]+(22 if tour else 6)
    k = 1 if tour else .83
    world = transform((0, y, z), (-26, 0, 0))

    def at(x, y, z):
        return world(k*x, k*y, k*z)

    return at, k


def _delta_bars(g, p, spec, tour):
    """Continuous hand return, cushioned grip, thumb throttle and brake."""
    x, y, top = spec['hand']
    grip = 17 if tour else 16
    z = top-grip
    k = 1 if tour else .86
    # Keep a full-width working grip on the smaller return loop.
    handle = 1 if tour else .98
    at, scale = _console_frame(spec, tour)
    for s, label in SIDES:
        origin = (s*x, y, z)
        def local(dx, dy, dz):
            return add(origin, (-s*dx*k, dy*k, dz*k))

        lead = local(138, -110, 31) if tour else local(151, -110, 19)
        p.bend('rubber', [lead, local(0, -114, 19), add(origin, (0, -45*handle, 0))],
               grip-2.2, 48*k, 20, 9)
        # Aim the rear returns at the lower moulding in dash coordinates.
        # The sleeve root is buried, so no tube end floats beside the bezel.
        seat = at(s*86, 90, -34)
        axis = unit(sub(at(s*116, 121, -31), seat))
        p.bend('rubber', [add(origin, (0, 45*handle, 0)), local(0, 107, -2), local(67, 109, -6),
                          add(seat, mul(axis, 40*scale)), add(seat, mul(axis, -34*scale))],
               grip-2.2, 39*k, 20, 9)
        p.lathe('plastic', seat, axis,
                [(-17, 0), (-17, grip+3), (3, grip+3), (8, grip+2),
                 (16, grip+2), (18, grip+1), (19, grip-1), (19, 0)], 28)
        p.ring('seam', add(seat, mul(axis, 8)), axis, grip+2.2, 1.75, 28, 8)
        p.ring('anodized', add(seat, mul(axis, 16)), axis, grip+1.55, .93, 28, 8)
        p.lathe('rubber', origin, Y,
                [(handle*u, grip+v if v is not None else 0) for u, v in
                 [(-54, None), (-54, -2.7), (-52, .6), (-49, 1), (-44, .75),
                  (-35, .1), (-24, -.35), (-14, 0), (0, 0), (14, 0), (24, -.35),
                  (37, .1), (44, .75), (49, 1), (52, .6), (54, -2.7), (54, None)]], 32)
        for m in (-1, 1):
            p.ring('dark_metal', add(origin, (0, m*51*handle, 0)), Y, grip+.35, 1.1, 24, 6)
            for j in (30, 36, 42):
                p.ring('seam', add(origin, (0, m*j*handle, 0)), Y, grip+.04, .59, 20, 5)
        p.rod('plastic', local(108, -111, 28 if tour else 19), lead, 20*k, 24, 2)

        # The hand stays on the outboard rubber. The inboard paddle rotates
        # around a vertical pin under the display.
        pin = local(101, -23, -28)
        def bearing(dx, dy, dz):
            return add(pin, (s*dx*k, dy*k, dz*k))

        # A fixed shelf carries the bearing below the bezel. The hands
        # operate opposed paddles, each with a separate steel pivot and
        # a recessed retaining screw under the moving eye.
        p.rod('black', bearing(-58, -10, 15), bearing(0, 0, 15), 6.6*k, 20, 1.1*k)
        p.lathe('black', pin, Z, [(h*k, r*k) for h, r in (
            (7.5, 0), (7.5, 9.5), (8.5, 11.6), (19., 11.6), (21.5, 9.), (21.5, 0))], 28)
        p.rod('steel', bearing(0, 0, -9), bearing(0, 0, 15), 4.65*k, 24)
        p.bolt(bearing(0, 0, -8.7), (0, 0, -1), 6.6*k, 'dark_metal')
        lever = g.part('lever_'+label, pin, 'tiller')
        lever.lathe('dark_metal', pin, Z, [(h*k, r*k) for h, r in (
            (-6.6, 4.55), (-6.6, 9.), (-5.1, 10.1), (5.1, 10.1), (6.6, 9.), (6.6, 4.55))], 24)
        lever.bend('alloy', [bearing(6, 1, 0), local(85, -14, -27),
                             local(61, -8, -23)], 3.75*k, 12, 14)
        lever.loft('rubber', [(*local(dx, dy, dz), a*k, b*k) for dx, dy, dz, a, b in
                              [(80, -12, -25, 8, 4), (76, -11, -25, 11, 6),
                               (64, -7, -22, 14, 6), (44, 1, -18, 13, 6),
                               (35, 6, -16, 10, 6), (31, 8, -15, 7, 4)]],
                   axis='x', n=16)
        for i in range(4):
            q = local(43+9*i, 1-3.5*i, -12.30-1.8*i)
            lever.rod('rubber', add(q, (0, -7*k, 0)), add(q, (0, 7*k, 0)), 1.02*k, 8)
    if tour:
        point = (-116, y-109, z+57)
        brake = g.part('parking_brake', parent='tiller')
        p.box('black', (-116, y-109, z+39), (29, 34, 41), 8, 3)
        brake.bolt(point, Z, 7)
        brake.bend('dark_metal', [point, (-154, y-136, z+51), (-204, y-124, z+48),
                                   (-240, y-87, z+35)], 6, 23, 12)
        brake.oval('black', (-240, y-87, z+35), (8, 8, 8), 16, 8)
        p.bend('rubber', [(-120, y-124, z+45), (-110, y-147, z+38),
                          (-96, y-161, z-51), (-53, y-123, z-111)], 3.5, 37, 12)
        a = (-53, y-123, z-111)
        b = unit((-43, -38, 60))
        p.rod('plastic', add(a, mul(b, -3)), add(a, mul(b, 23)), 7.6, 18, 1.2)
        for r in (21, 24, 27):
            p.ring('rubber', add(a, mul(b, r)), b, 4.5, 1.2, 16, 6)


def glass_frame(s):
    """Local X and Z span the pane. Positive Y points out of the glass."""
    return transform((s*255, -592, 1066), (8.5, -s*9, s*4))


def _mirror(g, p, s, label):
    joint = (s*230, -592, 1031)
    socket = (s*123, -526, 863)
    p.bend('chrome', [socket, (s*123, -526, 921), (s*211, -588, 985), joint],
           6.6, 24, 16)
    p.lathe('black', socket, Z, [(0, 0), (0, 17), (20, 15), (30, 10), (32, 9), (32, 0)], 24)
    p.ring('alloy', add(socket, (0, 0, 24)), Z, 12.5, 2, 24, 6)
    q = g.part('mirror_'+label, parent='tiller')
    q.oval('black', joint, (14, 16, 15), 20, 10)
    surface = glass_frame(s)

    def case(mat, sections):
        q._skin(mat, [[surface(63*x*w, d, 40*z*w*(1+.11*s*x))
                       for x, z in circle(44, 2.7)] for d, w in sections])
    case('red', [(-27, .14), (-25, .48), (-19, .78), (-11, .934), (-4, .976), (1, .974)])
    case('black', [(-4, .97), (-2, 1), (7, 1), (12, .96), (12.5, .896), (10, .87), (7, .85)])
    # Cut a shallow spherical surface to the skewed outline. Scaling an
    # elliptical dome would give two different optical magnifications.
    # The 9 mm central patch provides a stable normal for the axial ray.
    def pane(w, sphere=True):
        points = []
        radius = GLASS_SAG_RADIUS
        for u, v in circle(48, 2.7):
            x, z = 63*u*w, 40*v*w*(1+.11*s*u)
            sag = radius-sqrt(radius*radius-x*x-z*z) if w > .075 else 0
            points.append(surface(x, GLASS_DEPTH-sag if sphere else 8.5, z))
        return points

    q._skin('mirror', [pane(.88, False), pane(.882),
                       *(pane(.075+i*.05) for i in range(16, -1, -1))])


def _console(g, p, spec, tour):
    at, k = _console_frame(spec, tour)

    def blank(mat, levels):
        p._skin(mat, [[at(x*w, dy+y*d, h) for x, y in circle(48, 3.1)]
                      for h, w, d, dy in levels])

    def disk(mat, x, y, h, r, height, bevel=0, n=20):
        p.rod(mat, at(x, y, h), at(x, y, h+height), k*r, n, k*bevel)

    def badge(mat, x, y, h, w, d, height, bevel=1):
        p.box(mat, at(x, y, h), (w*k, d*k, height*k), k*bevel, 2, rot=(-26, 0, 0))

    def stroke(mat, x, y, h, path, r=.9):
        loop = path[0] == path[-1]
        points = path[:-1] if loop else path
        p.tube(mat, [at(x+dx, y+dy, h) for dx, dy in points], k*r, 7, loop)

    blank('plastic', [(-97, 58, 57, -1), (-87, 74, 65, -3), (-61, 93, 88, -3),
                      (-40, 108, 107, 0), (-23, 115, 113, 0), (-21, 112, 111, 0)])
    blank('red' if tour else 'burgundy',
          [(-23, 111, 111, 0), (-20, 116, 113, 0), (-14, 116, 114, 0),
           (-5, 109, 108, 0), (-3, 104, 104, 0)])
    blank('glass', [(-5, 105, 105, 0), (-2, 104, 103, 0), (0, 99, 98, 0)])
    blank('dash_face', [(-1, 98, 98, 0), (1.4, 95, 96, 0)])
    # Rubber sun brow over a recessed display.
    p.bend('plastic', [at(-88, -33, 2), at(-86, -82, 12), at(0, -96, 15),
                       at(86, -82, 12), at(88, -33, 2)], 4.5*k, 20*k, 10)
    badge('seam', 0, -45, 2, 135, 57, 6, 2.8)
    badge('glass', 0, -45, 5, 129, 52, 3, 1.4)
    # Stepped charge bars, with the unused cells unlit.
    for i in range(10):
        colour = ('reflector' if i < 2 else 'amber' if i < 4 else
                  'gauge_green' if i < 8 else 'dash_face')
        badge(colour, 45-i*10, -57, 6.9, 7, 7+i*.57, 1.2, .4)
    for sign, _ in SIDES:
        x = sign*55
        stroke('white', x, -57, 6.67, [(-4, -3), (-4, 3), (4, 3), (4, -3), (-4, -3)], .51)
        badge('white', x-5, -57, 6.63, 1.5, 3, .72, .25)
        if sign < 0:
            badge('white', x, -57, 6.62, 5.4, 3.25, .6, .22)
    if tour:
        # Standstill indication and paired turn arrows.
        for cx in (-9, 9):
            for d in (-1, 1):
                stroke('led', cx, -35, 7, [(-4, d*9), (4, d*9)], 1.25)
                for j in (-1, 1):
                    stroke('led', cx, -35, 7, [(d*5, j*1), (d*5, j*7.5)], 1.25)
        for s, _ in SIDES:
            stroke('thread', s*52, -35, 7, [(-5*s, -5), (1*s, 0), (-5*s, 5)])
    else:
        # Analogue speed reference. The pointer sits against the low stop.
        for i in range(13):
            t = (i-6)*.117
            stroke('white', 0, -5, 7, [(58*sin(t), -37*cos(t)), (61*sin(t), -40*cos(t))], .65)
        stroke('amber', 0, -26, 7.25, [(0, 0), (33, -9)], 1.05)
        disk('alloy', 0, -26, 6.4, 2.6, 1.5, .4)

    # Knurled speed selector, printed scale and flanking keys.
    disk('seam', 0, 17, 1.3, 26, 4, 1.4)
    disk('alloy', 0, 17, 4, 22, 4, 1.7)
    disk('rubber', 0, 17, 6, 20, 20, 2.6, 36)
    disk('plastic', 0, 17, 25, 17, 1.8, .8)
    for i in range(22):
        t = i*tau/22
        disk('rubber', 19.8*sin(t), 17+19.8*cos(t), 8, 1.2, 14, n=7)
    for i in range(17):
        t = (i-8)*.274
        stroke('white', 0, 17, 1.8, [(-28*sin(t), -28*cos(t)),
                                     (-(31+i*.23)*sin(t), -(31+i*.23)*cos(t))], .75)
    stroke('white', 0, 17, 27, [(-4, -6), (-10, -13)], 1.5)
    for s, _ in SIDES:
        cx = s*53
        disk('seam', cx, 52, 1.3, 16.3, 4, 1.5)
        disk('plastic', cx, 52, 4, 14.1, 3, 1.3)
        stroke('white', cx, 52, 7.4, [(-s*6, 0), (s*6, 0)], 1.1)
        stroke('white', cx, 52, 7.4, [(s, -5), (s*6, 0), (s, 5)], 1.1)
    disk('seam', 0, 70, 1.4, 18, 4, 1)
    disk('signal_prism', 0, 70, 4, 15, 4, 1.8)
    stroke('seam', 0, 70, 8.3, [(-7, 3), (-7, -3), (-2, -3), (4, -7),
                                 (4, 7), (-2, 3), (-7, 3)], 1)
    stroke('seam', 0, 70, 8.3, [(7, -4), (9, 0), (7, 4)], .95)
    disk('seam', 68, 8, 1, 17, 3, 1)
    disk('reflector', 68, 8, 4, 14, 3.5, 1.3)
    stroke('white', 68, 8, 8, [(0, -8), (8, 6), (-8, 6), (0, -8)], 1)
    # Key cylinder, inserted blade, moulded key bow and a steel split ring.
    disk('seam', -68, 8, 1.2, 18, 6, 2)
    disk('chrome', -68, 8, 6, 14, 3, 1)
    disk('dark_metal', -68, 8, 9, 10, 1.2)
    badge('steel', -68, 8, 17, 4, 12, 19)
    badge('rubber', -68, 8, 34, 9, 27, 24, 4)
    p.ring('chrome', at(-68, 25, 39), X, 11*k, 1.3*k, 32, 6)
    for s, _ in SIDES:
        for dy in (-65, 65):
            p.bolt(at(s*79, dy, 0), (0, .438, .899), 2.8*k, 'dark_metal')


def cockpit(g, spec, tour):
    if tour:
        p = column = g.part('tiller', (0, -690, 346), rake=.402)
        centre = _column(column, tour, g.parts['cowl'])
    else:
        # The outer column of the compact scooter stands still and carries the basket.
        column = g.part('column')
        centre = _column(column, tour)
        p = g.part('tiller', (0, centre(717), 717), rake=.295)
    _basket(g, column, tour, centre)
    _delta_bars(g, p, spec, tour)
    _console(g, p, spec, tour)
    if tour:
        for s, label in SIDES:
            _mirror(g, p, s, label)
