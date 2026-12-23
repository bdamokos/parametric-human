"""Manual wheelchair with a folding frame, ready to roll with its locks released."""
from math import cos, exp, pi, radians, sin, tan, tau

from .tyres import Curve, letters
from .workshop import SIDES, add, between, circle, fillets, mul, sub, unit

SEAT = 440, 420, 490  # width, depth, height
BACK_HEIGHT = 420  # height above the seat
BACK_CONTACT = 0, 220, 640
BACK_SLOPE = tan(radians(5))
AXLE = 175
Y = (0, 1, 0)
Z = (0, 0, 1)
TYRE_RADIUS = 305
TRACK = 538
HAND_RADIUS = 259.5
HAND_TUBE = 10.5
HAND_OFFSET = 304.5
KINGPIN_Y = -182
BOARD_X = 170
BOARD_Z = 94
RAIL = 206
TRAIL = 40
CASTER_X = 229
CASTER_R = 75


def _rim_point(origin, axis_sign, angle, r, offset):
    """From tread-centred cylindrical coordinates to the wheel's reference frame."""
    return add(origin, (axis_sign * offset, -sin(angle) * r, cos(angle) * r))


def _plate(part, mat, points, centre, thickness, corner=4, side=True):
    """Profiled plate with a small rolled edge, either vertical YZ or horizontal XY."""
    outline = fillets([(x, y, 0) for x, y in points], corner, 4, True)
    mean = tuple(sum(p[i] for p in outline) / len(outline) for i in range(2))
    t = thickness / 2
    b = min(1.25, t * .6)
    sections = []
    for z, inset in ((-t, b), (-t + .25*b, .3*b), (-t+b, 0),
                     (t-b, 0), (t-.25*b, .3*b), (t, b)):
        row = []
        for x, y, _ in outline:
            dx, dy, _ = unit((mean[0]-x, mean[1]-y, 0))
            a, c = x + inset*dx, y + inset*dy
            row.append((centre+z, a, c) if side else (a, c, centre+z))
        sections.append(row)
    part._skin(mat, sections)


def _tread(part, origin, side):
    # Narrow continuous rolling strip, two water channels and feathered,
    # swept shoulders. Section widths are axial, section heights radial.
    # Thin ribs run around the wall below the band and above it.
    flank = [(10, 269.7), (12.8, 272.5), (13.9, 273.3), (14.7, 273.9), (14.3, 274.7),
             (15.8, 277), (17.7, 282), (18.2, 286.5), (17.6, 291), (17.75, 291.5),
             (17.2, 292), (16.8, 293), (16.95, 293.5), (16.3, 294), (16, 295), (13.7, 298.2),
             (11, 300.6), (7.5, 302.25), (3.5, 303.05), (2.7, 303.18),
             (2.5, 304.6), (2.05, 305)]
    axis = (side, 0, 0)
    part.lathe('tyre', origin, axis,
               flank + [(-x, r) for x, r in reversed(flank)], n=160)
    # A fine retroreflective ring on the exposed sidewall.
    part.lathe('reflective_band', origin, axis, [
        (17.85, 283), (17.98, 283), (18.36, 286.5), (18.21, 287.45),
        (18, 287.55), (17.7, 286.5)], n=160)
    wall = Curve([(12.8, 272.5), (15.8, 277), (17.7, 282)])
    for text, middle in (('24 x 1 3/8', 0), ('INFLATE TO 500 kPa', pi)):
        letters(part, origin, side, wall, text, 4.5, middle)
    # Leading and trailing edges have a short chamfer. The base sinks into
    # the carcass. An offset on the second side staggers the chevrons.
    for sign in (-1, 1):
        for i in range(104):
            angle = tau*(i + .38*sign) / 104
            rows = []
            for x, r, lead, width in ((3.5, 304, 0, 7.1), (4.1, 304.64, .5, 7.7),
                                      (8, 303.32, 2, 7.6), (12, 301.1, 5.7, 6.7),
                                      (14.2, 298.8, 6.3, 5.8), (14.6, 297.8, 6.4, 5.2)):
                rows.append([_rim_point(origin, side, angle + (lead+d)/r, r+h, x*sign)
                             for d, h in ((-width-.8, -1.7), (-width, -.65),
                                          (.6-width, 0), (width-.6, 0),
                                          (width, -.65), (width+.8, -1.7))])
            part._skin('tread', rows)


def _spokes(part, origin, side):
    """36 spokes, two-cross. Two dished flanges and alternating elbow sides."""
    axis = (side, 0, 0)
    for i in range(36):
        flange = 1 if i % 2 else -1
        lace = 1 if i % 4 < 2 else -1
        a = i*tau/36
        b = a + radians(40)*lace
        # Hidden elbows carry through the drilled flange. The alternating
        # heads and stepped spoke ends are visible from either side.
        head = _rim_point(origin, side, b, 21, 21*flange)
        at_hub = add(head, mul(axis, 2.95*lace))
        at_rim = _rim_point(origin, side, a, 257, 2*flange)
        part.rod('steel', add(head, mul(axis, -2.1*lace)), at_hub, 1.18, 8)
        part.rod('alloy', add(head, mul(axis, -1.5*lace)),
                 add(head, mul(axis, -2.45*lace)), 2, 10)
        part.rod('spoke', at_hub, at_rim, 1.12, 8)
        part.rod('alloy', between(at_rim, at_hub, .043), at_rim, 2.2, 8)
        part.rod('dark_metal', between(at_rim, at_hub, .015), at_rim, 3.2, 10)


def _drive_wheel(g, side, label):
    o = (TRACK*side/2, AXLE, TYRE_RADIUS)
    p = g.part('fixed_'+label, o)
    axis = (side, 0, 0)
    _tread(p, o, side)
    # Double-wall aluminium channel, machined lip and valve opposite the
    # spoke crossing. Separate the hand rim from the structural rim.
    p.lathe('dark_metal', o, axis, [
        (-12, 272), (-12, 264), (-10, 260), (-5, 256), (0, 255), (5, 256),
        (10, 260), (12, 264), (12, 272), (10.4, 274), (-10.4, 274)], n=160)
    p.lathe('alloy', o, axis, [(11.8, 265), (12.4, 265), (12.4, 269),
                                (12, 269.6), (11.8, 269.6)], n=160)
    valve = radians(135)
    for start, end, r, mat in ((257, 249, 4.5, 'rubber'), (250, 231, 3.3, 'alloy'),
                               (235, 223, 4.1, 'plastic')):
        p.rod(mat, _rim_point(o, side, valve, start, 0),
              _rim_point(o, side, valve, end, 0), r, 12, .5)
    _spokes(p, o, side)
    p.lathe('dark_metal', o, axis, [
        (-28, 0), (-28, 13), (-26, 15), (-23, 16), (-23, 24), (-22, 25.5),
        (-20, 25.5), (-19, 24), (-19, 16), (-16, 14), (-9, 12.5), (9, 12.5),
        (16, 14), (19, 16), (19, 24), (20, 25.5), (22, 25.5), (23, 24),
        (23, 16), (27, 15), (28, 13.5), (28, 0)])
    p.lathe('alloy', o, axis, [(27, 7.5), (27, 14), (29, 14),
                               (31.5, 12.5), (31.5, 8.5), (31, 7.5)])
    p.lathe('black', o, axis, [(27, 0), (27, 8.25), (32, 8.25),
                               (33.4, 7), (33.4, 0)], n=32)
    p.lathe('teal', o, axis, [(33, 0), (33, 5.65), (33.75, 5.4), (34, 0)], n=32)
    hand = (HAND_OFFSET*side, AXLE, TYRE_RADIUS)
    p.ring('handrim', hand, axis, HAND_RADIUS, HAND_TUBE, n=192, sides=20)
    for i in range(6):
        # Index a spacer between spoke nipples. Leave the channel clear
        # across the full grip centred 30 degrees ahead of the crown.
        a = tau*i/6 + radians(5)
        root = _rim_point(o, side, a, 261, 9.2)
        p.rod('anodized', root, _rim_point(o, side, a, HAND_RADIUS, 31), 5, 16, .6)
        p.rod('black', root, _rim_point(o, side, a, 261, 14), 7, 16, .8)
        p.bolt(_rim_point(o, side, a, 256.65, 12.3),
               (0, sin(a), -cos(a)), r=3.6)


def _caster(g, side, label):
    """Five-vane wheel, 150 by 30 mm, in an openwork trailing fork."""
    x = CASTER_X * side
    axle = (x, KINGPIN_Y+TRAIL, CASTER_R)
    axis = (side, 0, 0)
    fork = g.part(f'caster_{label}_fork', (x, KINGPIN_Y, 0))
    wheel = g.part('caster_'+label, axle, fork.name)
    # A shallow groove on each shoulder leaves the running strip continuous.
    half, seat, wall = 14.85, 54, 72
    flank = [(11.8, 54.74), (13, 56.9), (13.55, 58.2),
             (.93*half, seat+.32*(wall-seat)), (.988*half, seat+.54*(wall-seat)),
             (15, 65.5), (14.45, 68), (13, 70.7), (10.4, 72.6),
             (7.4, 73.96), (7.18, 73.92), (6.85, 73.38), (6.44, 73.48),
             (6.31, 74.19), (6.09, 74.32), (4.8, 74.7), (2.8, 75)]
    wheel.lathe('caster_tyre', axle, axis, flank + [(-x, r) for x, r in reversed(flank)], n=72)
    wheel.lathe('black', axle, axis, [
        (-11, 57), (-12, 55), (-12, 52), (-10, 50), (-8, 49),
        (8, 49), (10, 50), (12, 52), (12, 55), (11, 57)], n=72)
    for i in range(5):
        rows = []
        for r, angle, width, half in ((16, -.25, 9.5, 10), (23, -.15, 7.7, 9),
                                     (34, .04, 5, 8), (45, .16, 5, 8.5),
                                     (51, .18, 8.3, 10)):
            rows.append([_rim_point(axle, side, tau*i/5+angle+u*width/r, r, half*v)
                         for u, v in circle(12, 3.6)])
        wheel._skin('dark_metal', rows)
    wheel.lathe('black', axle, axis, [
        (-14, 0), (-14, 15), (-12, 18), (-9, 19.5), (9, 19.5),
        (12, 18), (14, 15), (14, 0)], n=36)
    wheel.rod('steel', add(axle, (-18, 0, 0)), add(axle, (18, 0, 0)), 9)
    for sign in (-1, 1):
        wheel.ring('teal', add(axle, (12*sign, 0, 0)), axis, 53.8, .83, 64, 6)
    for sign in (-1, 1):
        # The window follows the sweep of the forging. Each side plate is
        # a single closed annulus with radiused lips to the lightening slot.
        rows = []
        for d, h, w, z0 in ((17.4, 28, 8, 122), (17.4, 52.3, 14, 115),
                            (18.7, 54, 15.65, 115), (23.7, 54, 15.65, 115),
                            (25, 52.3, 14, 115), (25, 28, 8, 122),
                            (23.7, 26.4, 6.7, 122), (18.7, 26.4, 6.7, 122)):
            row = []
            for u, v in circle(32, 2.85):
                z = z0 + h*v
                y = axle[1] - .425*(z - 75) + u*w + 2.6*(v*v - 1)
                row.append((x + sign*d, y, z))
            rows.append(row)
        fork._skin('black', rows, closed=True)
        fork.bolt((x+25*sign, axle[1], 75), (sign, 0, 0), 7.2)
        fork.rod('dark_metal', (x+sign*24.8, -176, 157),
                 (x+sign*25.6, -176, 157), 3.5, 12)
    fork.loft('black', [(x, KINGPIN_Y, 155, 20, 10), (x, KINGPIN_Y, 157, 24.9, 14),
                        (x, KINGPIN_Y, 165, 25, 14.7), (x, KINGPIN_Y, 172, 20, 14),
                        (x, KINGPIN_Y, 175, 16, 13)], n=28)
    fork.rod('steel', (x, KINGPIN_Y, 173), (x, KINGPIN_Y, 185), 9)
    fork.rod('dark_metal', (x, KINGPIN_Y, 175), (x, KINGPIN_Y, 180), 14.2, 28, .9)


def _tipper(p, side):
    """A lever behind the axle, to tip the chair with a foot."""
    x = side*206
    p.rod('dark_metal', (x, 227, 240), (x, 286, 240), 14, 24, 1.1)
    p.rod('rubber', (x, 270, 240), (x, 322, 240), 15.5, 24, 5)
    for y in (284, 296, 308):
        p.ring('rubber', (x, y, 240), Y, 15.2, 1.1, 24, 6)


def _axle_plate(p, side):
    """Pierced axle adjuster and cheek clamps spanning the frame rails."""
    x = side*224
    axis = (side, 0, 0)
    # Each hole follows the same square-to-circle pattern. Weld adjacent
    # cells and cancel their shared walls to form one solid, pierced web.
    vertices, faces = {}, {}
    for i in range(5):
        for j in (-1, 0, 1):
            y, z = AXLE+22*j, 281+i*24
            rows = []
            for d, r in ((-4, 6.4), (-4, None), (4, None), (4, 6.4), (3, 5.3), (-3, 5.3)):
                row = []
                for u, v in circle(16):
                    edge = max(abs(u), abs(v))
                    dy, dz = (u*r, v*r) if r else (11*u/edge, 12*v/edge)
                    vtx = (x+side*d, round(y+dy, 7), round(z+dz, 7))
                    row.append(vertices.setdefault(vtx, len(vertices)))
                rows.append(row)
            for a, b in zip(rows, rows[1:]+rows[:1]):
                for k in range(len(a)):
                    quad = (a[k-1], a[k], b[k], b[k-1])
                    key = frozenset(quad)
                    if key in faces:
                        del faces[key]
                    else:
                        faces[key] = quad
    p.mesh('dark_metal', vertices.keys(), faces.values(), smooth=False)
    for z in (240, 420):
        towards = 1 if z == 240 else -1
        p.rod('black', (206*side, AXLE-34, z), (206*side, AXLE+34, z), 15.2, 28, 1.5)
        p.box('dark_metal', (217*side, AXLE, z+towards*14),
              (23, 68, 36), 3.5, steps=3)
        for offset in (-21, 21):
            p.bolt((228*side, AXLE+offset, z+6*towards), axis, 6.5)
    pivot = (x, AXLE, TYRE_RADIUS)
    p.rod('anodized', add(pivot, mul(axis, -14)), add(pivot, mul(axis, 18)), 14, 24, 1)
    p.rod('steel', add(pivot, mul(axis, 6)), add(pivot, mul(axis, 15)), 17, 6)
    p.bolt(add(pivot, mul(axis, -14)), mul(axis, -1), 9)


def _side_frame(p, side):
    x = side*206
    axis = (side, 0, 0)
    p.bend('aluminium', [(x, 224, 420), (x, -206, 420),
                        (x, -206, 240), (x, 244, 240)],
           12.5, fillet=32, n=24, steps=8)
    p.rod('aluminium', (x, 215, 240), (x, 215, 454), 12.5)
    for z in (240, 420):
        p.rod('black', (x, 215, z-12), (x, 215, z+15), 14.7, 24, 1.2)
        p.bolt((x-14*side, 215, z), mul(axis, -1), 5.7)
    _axle_plate(p, side)
    # Kingpin sleeve, bearing races and angular adjustment clamp.
    k = (side*CASTER_X, KINGPIN_Y, 180)
    p.lathe('black', k, Z, [(0, 0), (0, 14.5), (2, 16), (53, 16),
                           (57, 14.5), (70, 14.5), (72, 12), (72, 0)], 32)
    p.lathe('teal', k, Z, [(4, 15), (4, 16.25), (9, 16.25), (9, 15)], 32)
    p.box('dark_metal', (219*side, -178, 237), (42, 48, 37), 9)
    p.bolt((240*side, -173, 237), axis, 7.8)
    p.bolt((k[0], k[1], 255), Z, 6.6)
    # Sockets beneath the removable seat rails.
    for y in (-180, 120):
        p.box('plastic', (x, y, 435), (28, 31, 26), 5)
        p.bolt((x+14*side, y, 439), axis, 4.5)


def _folding_frame(p):
    """Two crossed links with clearance at the pin."""
    pin, rail = 345, 450
    for side, _ in SIDES:
        y = 18*side
        x = RAIL*side
        lower = (-x, y, 240)
        upper = (x, y, rail)
        p.rod('black', lower, upper, 12.8)
        p.rod('black', (-x, y-28, 240), (-x, y+28, 240), 15.7, 24, 1.7)
        p.rod('anodized', (x, -203, rail), (x, 199, rail), 11.6)
        for yy in (-203, 199):
            p.rod('plastic', (x, yy-3, rail), (x, yy+3, rail), 12, 20, 1.6)
        # A sliding stabiliser follows each diagonal.
        joint = between(lower, upper, .69)
        off = mul(Y, side*20)
        a, b = add(joint, off), add((x, y, 420), off)
        axis = unit(sub(b, a))
        p.rod('anodized', a, add(a, mul(axis, 84)), 6.2, 20, 1.6)
        p.rod('black', add(a, mul(axis, 76)), add(a, mul(axis, 85)), 7.3, 20, .9)
        p.rod('steel', add(b, mul(axis, -64)), b, 4.5, 16)
        for end in (joint, (x, y, 420)):
            p.rod('dark_metal', end, add(end, mul(Y, side*27)), 9.6, 16)
            p.bolt(add(end, mul(Y, side*27)), mul(Y, side), 5.5)
    p.rod('steel', (0, -34, pin), (0, 34, pin), 8)
    p.rod('plastic', (0, -6, pin), (0, 6, pin), 15, 24, .65)
    for sign in (-1, 1):
        p.rod('dark_metal', (0, sign*27, pin), (0, sign*35, pin), 16, 24, .7)
        p.bolt((0, sign*35, pin), mul(Y, sign), 9.4)


def _lock(frame, side):
    """Wheel lock, released. A handle and a rocker that carries the shoe."""
    axis = (side, 0, 0)
    frame.rod('black', (side*206, -178, 420), (side*206, -124, 420), 15.4, 24, 1)
    frame.box('dark_metal', (side*217, -152, 421), (30, 50, 23), 4, steps=3)
    _plate(frame, 'black', [(-187, 435), (-178, 402), (-139, 400),
                            (-118, 424), (-134, 450), (-163, 447)], 227*side, 15, 9)
    # Fixed pins through the back plate. Each lever retains its own pivot.
    for y, z, end, r in ((-162, 433, 243, 4.5), (-148, 411, 252.6, 5.9)):
        frame.rod('steel', (side*231, y, z), (side*end, y, z), 4.25, 16)
        frame.bolt((side*end, y, z), axis, r)
    p = shoe = frame
    _plate(p, 'dark_metal', [(-168, 415), (-153, 413), (-155, 431),
                              (-121, 522), (-136, 520), (-168, 434)],
           side*239.3, 8.2, 4)
    p.rod('steel', (side*240, -160, 420), (side*254, -160, 420), 3.1, 16)
    p.bolt((side*253.4, -160, 420), axis, 4.45, mat='anodized')
    p.loft('rubber', [(side*241, -146, 476, 7.5, 8.5),
                      (side*241, -145, 479, 9, 10.6),
                      (side*241, -126, 530, 11, 12.6),
                      (side*241, -122, 543, 10.8, 13.4),
                      (side*241, -122, 548, 8.8, 11.6),
                      (side*241, -122, 550, 6.5, 8)], n=24)
    p.loft('teal', [(side*241, -143.51, 483, 9.7, 11.3),
                      (side*241, -141.65, 488, 9.9, 11.5)], n=24)
    _plate(shoe, 'dark_metal', [(-155, 410), (-148, 401), (-118, 411),
                                 (-110, 419), (-116, 432), (-130, 429), (-151, 420)],
           249.3*side, 6, 6)
    # Slot in the clevis for the pin of the handle.
    rows = []
    for x, a, b in ((246, 5.2, 4.1), (246, 8.4, 7.2), (246.7, 9, 7.8),
                    (252.2, 9, 7.8), (252.9, 8.4, 7.2), (252.9, 5.2, 4.1),
                    (252.2, 4.7, 3.6), (246.7, 4.7, 3.6)):
        rows.append([(x*side, -159.2-.8*a*u-.6*b*v, 419.4+.6*a*u-.8*b*v)
                     for u, v in circle(24, 2.45)])
    shoe._skin('black', rows, closed=True)
    # Serrated elastomer sleeve on the brake shaft.
    y, z = AXLE-296, 421
    shoe.rod('anodized', (249*side, y, z), (287*side, y, z), 6.6, 20, .5)
    shoe.rod('rubber', (251.5*side, y, z), (285*side, y, z), 8, 24, .6)
    for i in range(12):
        a = i*tau/12
        dy, dz = 7.8*cos(a), 7.8*sin(a)
        shoe.rod('rubber', (253*side, y+dy, z+dz), (283*side, y+dy, z+dz), .91, 6)


def _arm(g, frame, side, label):
    """Clothes guard and desk arm, which swings back about X."""
    x = 234*side
    tray = 247*side
    guard = 229.5*side
    axis = (side, 0, 0)
    p = g.part('armrest_'+label, (x, 229, 630))
    p.rod('dark_metal', (205*side, 229, 630), (240*side, 229, 630), 14, 24, 1.4)
    p.bolt((240*side, 229, 630), axis, 7.2)
    p.bend('black', [(x, 229, 630), (tray, 176, 683), (tray, -29, 683),
                     (tray, -29, 640), (x, -99, 593), (x, -99, 447)],
           9, fillet=23, n=18)
    frame.box('dark_metal', (221*side, -99, 434), (42, 37, 28), 5, 3)
    p.rod('black', (x, -99, 439), (x, -99, 489), 12, 24, 1)
    p.bolt((246*side, -99, 456), axis, 5.8)
    p.bend('plastic', [(x, -99, 466), (x, -81, 466), (x, -63, 456)],
           5.4, 6, 14)
    p.rod('teal', (x, -73, 461), (x, -60, 454), 7.2, 16, 1.3)
    # The upper guard follows the tyre's rear arc. The front scoop clears
    # the desk edge and lets the lock handle rise outside the guard.
    _plate(p, 'plastic', [(-115, 490), (-110, 519), (-84, 561), (-61, 612),
                          (9, 638), (98, 650), (204, 645), (220, 633),
                          (215, 511), (179, 486), (-73, 480)],
           226.3*side, 6.6, 14)
    p.bend('black', [(guard, -107, 521), (guard, -82, 564), (guard, -57, 611),
                     (guard, 6, 636), (guard, 99, 647), (guard, 204, 643), (guard, 222, 631)],
           4.1, 25, 14)
    p.bend('dark_metal', [(guard, 166, 620), (guard, 125, 632),
                          (guard, 28, 627), (guard, -8, 612)], 2.2, 25, 10)
    p.rod('anodized', (x, 98, 638), (tray, 98, 687), 10.4, 20)
    p.bolt((251*side, 98, 663), axis, 5)
    # Offset tray lets the pad clear the attendant grip as it flips back.
    cx = 254*side
    p.loft('plastic', [(cx, 54, 684, 18, 110), (cx, 54, 687, 23, 124),
                       (cx, 54, 693, 24, 133), (cx, 54, 695, 24, 133)],
           power=7, n=48)
    p.loft('vinyl', [(cx, 54, 692, 24, 133), (cx, 54, 694, 26, 137),
                     (cx, 54, 698, 27, 139), (cx, 54, 704, 26.6, 137),
                     (cx, 52, 712, 25, 131), (cx, 50, 717, 21, 123),
                     (cx, 50, 719, 16, 113), (cx, 51, 720, 10, 90)],
           power=6, n=48)
    p.tube('seam', [(cx+26*u, 54+137*v, 695) for u, v in circle(48, 6)],
           .95, 6, closed=True)


def _hanger(frame, side):
    """Swing-away elbow, spring hook and adjustable lower tube."""
    x = side*206
    axis = (side, 0, 0)
    p = frame
    for z in (330, 420):
        frame.box('black', (x, -209, z), (30, 28, 31), 6, 3)
        p.rod('dark_metal', (x, -236, z-20), (x, -236, z+20), 14.5, 20, 1.5)
        p.rod('alloy', (x, -236, z+19), (x, -236, z+25), 9, 20, .8)
        frame.bolt((x+15*side, -211, z), axis, 5.5)
    elbow = (x, -290, 420)
    foot = (196*side, -436, 81)
    p.bend('aluminium', [(x, -236, 420), elbow, between(elbow, foot, .72)],
           12.5, fillet=47, steps=10, n=24)
    p.rod('anodized', between(elbow, foot, .705), foot, 9.45, 20)
    p.rod('black', between(elbow, foot, .67), between(elbow, foot, .75), 14, 24, 2)
    p.bolt(add(between(elbow, foot, .71), mul(axis, 13.8)), axis, 5)
    for t in (.79, .84, .89):
        pos = between(elbow, foot, t)
        p.rod('black', add(pos, mul(axis, 8)), add(pos, mul(axis, 9.65)), 3.25, 12)
    p.rod('black', between(elbow, foot, .92), foot, 13, 20, 1.3)
    p.rod('aluminium', (x, -236, 330), between(elbow, foot, .264), 9.5, 20)
    p.rod('black', (x, -249, 330), (x, -282, 330), 12.4, 20, 2)
    p.bend('plastic', [(x, -260, 332), (x, -258, 363), (x, -271, 378)],
           6.8, fillet=8, n=16)
    p.rod('teal', (x, -263, 368), (x, -276, 382), 8.7, 18, 2.1)
    p.bolt((x+12*side, -262, 330), axis, 5)
    # Offset knuckle, clear of the board as it turns up.
    inner, outer = BOARD_X*side, 196*side
    p.rod('black', (outer, -480, BOARD_Z), (outer, -379, BOARD_Z), 12, 24, 2)
    for y in (-475, -383):
        p.rod('dark_metal', (inner, y, BOARD_Z), (outer, y, BOARD_Z), 8, 24, 1)
        p.rod('black', (inner, y-7, BOARD_Z), (inner, y+7, BOARD_Z), 9, 24, 1.2)
    p.rod('steel', (inner, -482, BOARD_Z), (inner, -376, BOARD_Z), 5, 20)
    p.bolt((inner, -482, BOARD_Z), (0, -1, 0), 6.4)
    p.bolt((inner, -376, BOARD_Z), Y, 6.4)


def _footplate(g, side, label):
    hinge = (BOARD_X*side, -436, BOARD_Z)
    p = g.part('footplate_'+label, hinge)
    outline = [(side*x, y) for x, y in ((12, -498), (24, -540), (143, -540),
                                      (161, -524), (161, -367), (149, -336),
                                      (32, -336), (11, -351))]
    _plate(p, 'plastic', outline, 78, 16, 19, side=False)
    p.rod('plastic', (158*side, -464, 84), (158*side, -394, 84), 9.5, 24, 1.3)
    p.rod('dark_metal', (hinge[0], -466, BOARD_Z), (hinge[0], -392, BOARD_Z), 11.6, 24, 1.6)
    for i in range(-4, 4):
        # The central rib carries the flat sole target at z=90.
        y = -424 + 21*i
        w = 110 if i == -4 else 124
        p.box('rubber', (side*88, y, 87.6), (w, 13.4, 4.8), 2.1, steps=3)
    for x, y in ((30, -372), (142, -372), (38, -526), (140, -523)):
        p.bolt((side*x, y, 86), Z, 3.7, mat='black')
    # Woven heel strap. Its centre sits behind the shoe, above the board.
    points = []
    for sign in (-1, 1):
        x = (89 + 58*sign)*side
        p.box('black', (x, -340, 111), (12, 19, 62), 4, steps=3)
        p.bolt((x+sign*side*6, -340, 121), (side*sign, 0, 0), 4.7)
    for i in range(33):
        a = i*pi/32
        centre = ((89 + 58*cos(a))*side, -340+28*sin(a), 127-7*sin(a))
        normal = unit((side*cos(a)/58, sin(a)/28, 0))
        points.append((centre, normal))
    p._skin('weave', [[add(add(c, mul(normal, 1.55*u)), (0, 0, 19*v))
                       for u, v in circle(12, 6)] for c, normal in points])
    for h in (-17.6, 17.6):
        p.tube('seam', [add(add(c, mul(n, 1.25)), (0, 0, h)) for c, n in points], .93, 6)


def _pad(p, mat, half_width, half_length, roll, corner, surface, nx=52, ny=48):
    """Quilt over a rectangular chart with roll-off into the boxing.

    The surface callback maps (width, length, frontness) into world mm. Only
    the front and back need a full grid. Eight perimeter rings form the roll.
    """
    w, h = half_width, half_length
    outer = [(i, 0) for i in range(nx)] + [(nx, j) for j in range(ny)]
    outer += [(i, ny) for i in range(nx, 0, -1)] + [(0, j) for j in range(ny, 0, -1)]
    verts, faces = [], []

    def make_point(i, j, inset, depth):
        x = (w-inset)*(2*i/nx-1)
        y = (h-inset)*(2*j/ny-1)
        # Map square margins around each corner onto a circular arc.
        a = abs(x) - w + corner
        b = abs(y) - h + corner
        if a > 0 and b > 0:
            s = max(a, b) / (a*a+b*b)**.5
            x += (1 if x >= 0 else -1)*a*(s-1)
            y += (1 if y >= 0 else -1)*b*(s-1)
        verts.append(surface(x, y, depth))
        return len(verts)-1

    last = []
    for fraction, depth in ((1, 0), (.53, .035), (.16, .125), (0, .27),
                            (0, .65), (.09, .79), (.29, .91), (.62, .98), (1, 1)):
        if depth in (0, 1):
            grid = [[make_point(i, j, roll, depth) for i in range(nx+1)]
                    for j in range(ny+1)]
            for j in range(ny):
                for i in range(nx):
                    quad = (grid[j][i], grid[j][i+1], grid[j+1][i+1], grid[j+1][i])
                    faces.append(quad if depth else quad[::-1])
            row = [grid[j][i] for i, j in outer]
        else:
            row = [make_point(i, j, fraction*roll, depth) for i, j in outer]
        if last:
            faces.extend((last[k-1], last[k], row[k], row[k-1]) for k in range(len(row)))
        last = row
    p.mesh(mat, verts, faces)


def _seat(g):
    w, d, h = SEAT
    p = g.part('sling')

    def seam(y):
        return 161 + 13*cos((y+33)*pi/370)

    def contour(x, y, t):
        u, v = 2*x/w, 2*y/d
        # Shallow twin dishes and tension creases either side of the darts.
        # The centre of the web is the seat datum, clear of the raised welts.
        lift = 8*u*u - 5*v*v*v*exp(-((v-.67)/.41)**2)
        lift -= 3.6*sin(1.6*pi*u)**2 * exp(-((v-.43)/.60)**2)
        lift -= 2.4*exp(-((abs(x)-seam(y))/11)**2)
        folds = sin(y*.163+x*.077) + .56*sin(y*.29+x*.10)
        lift += 1.48*folds*exp(-((abs(u)-.826)/.128)**2)
        return x, y, h - 32*(1-t) + lift*t

    _pad(p, 'seat_mesh', w/2, d/2, 11, 34, contour, nx=76, ny=64)
    wrap = [(210-11*i, t) for i, t in
            ((0, .39), (0, .65), (.09, .79), (.29, .91), (.62, .98), (1, 1))]
    face = [(y, 1) for y in range(-195, 196, 5)]
    path = [(-y, t) for y, t in wrap] + face + wrap[::-1]
    for s in (-1, 1):
        p.tube('seam', [contour(seam(y)*s, y, t) for y, t in path], 1.27, n=8)
    border = fillets([(w/2, d/2, 0), (-w/2, d/2, 0), (-w/2, -d/2, 0),
                      (w/2, -d/2, 0)], 34, 10, True)
    p.tube('seam', [contour(x, y, .64) for x, y, _ in border], 1.3, n=8, closed=True)
    # A loop under the seat, to fold the chair by.
    p.bend('weave', [(-40, -180, 465), (-31, -187, 427), (31, -187, 427), (40, -180, 465)], 3.9, fillet=17, n=12)


def _back(g):
    z0 = SEAT[2]
    z1 = z0 + BACK_HEIGHT
    _, cy, cz = BACK_CONTACT
    p = g.part('back')

    def back(x, z):
        h = z-cz
        u = x/218
        # Gathers at the panel junctions give way to a taut lumbar web.
        gathers = exp(-((abs(x)-104)/64)**2) * (1-exp(-(h*h+x*x)/4000))
        # Elongate the folds where the centre panel takes the tension.
        ripples = .58*sin(z*.118+x*.037+.9*cos(z*.065)) + .43*sin(z*.241-x*.074)
        ripples *= .84+.34*sin(z*.059+x*.021)
        press = 1.7*exp(-((z-699-.23*x)/9)**2) - 1.26*exp(-((z-686-.23*x)/13)**2)
        return cy + BACK_SLOPE*h + 5.6*sin(h/130)**2 - 12*u*u + gathers*(ripples+press)

    def pad(x, v, t):
        z = (z0 + z1)/2 + v
        return x, back(x, z) + (1-t)*(27 + 8*(x/218)**2), z

    _pad(p, 'seat_mesh', 218, (z1-z0)/2, 10, 28, pad, nx=62, ny=80)
    # A flexible skirt folds over the back of the seat sling between the
    # uprights. Its two returns tuck underneath the seat and the lumbar pad.
    skirt = []
    for i in range(45):
        x = 400*(i/44-.5)
        y = 211 - 8*(x/206)**2 + .75*sin(x*.13)
        skirt.append([(x, y+offset, z0+height) for offset, height in
                      ((-11, -19), (1, -19), (11, -13), (19, 2), (20, 23),
                       (4, 23), (1, 12), (-3, 5), (-9, 0))])
    p._skin('sling_edge', skirt)
    # Tailored side panels wrap forward from the shoulder to the lumbar pad.
    # Their curved sewn edge picks up small tension folds beside the seam.
    for sign in (-1, 1):
        def wing(u, v, t):
            z = 701 + v
            left = 83 + 58/(1+exp((z-685)/31))
            fraction = (u+50)/100
            x = sign*(left + (209-left)*fraction)
            pleat = (1.03*sin(z*.36) + .65*cos(z*.72))*exp(-fraction*8)
            relief = 4.7 + 7.8*sin(fraction*pi) + pleat
            return x, back(x, z) + 1.5*(1-t) - relief*t, z

        _pad(p, 'sling_edge', 50, 193, 5, 23, wing, nx=16, ny=64)
        p.tube('seam', [wing(-45, v, 1) for v in range(-175, 176, 5)], .94, n=8)
    # The attendant's pocket has a shallow belly and a zip tucked under
    # the top welt. Two horizontal webbing bands carry load to the canes.
    for z in (542, 850):
        sections = []
        for i in range(31):
            x = 421*(i/30-.5)
            sections.append([(x, back(x, z+18*v) + 27 + 8*(x/218)**2 + u*2.7,
                              z+18*v) for u, v in circle(12, 5)])
        p._skin('sling_edge', sections)

    def pocket(x, v, t):
        z = 690 + v
        billow = 9 + 17*(1-(x/180)**2)*cos(v*pi/268)
        return x, back(x, z) + 27 + 8*(x/218)**2 + t*billow - 2, z

    _pad(p, 'sling_edge', 180, 112, 6, 24, pocket, nx=36, ny=24)
    for z, r, mat in ((87, 2.6, 'seam'), (93, 1, 'weave'), (81, .7, 'thread')):
        p.tube(mat, [pocket(x, z, 1) for x in range(-160, 161, 8)], r, n=8)
    pull = pocket(-137, 87, 1)
    p.box('dark_metal', add(pull, (0, 2, 0)), (14, 8, 9), 2.2, 3)
    p.bend('dark_metal', [add(pull, (x, y, z)) for x, y, z in
           ((-2, 6, 0), (-7, 11, -23), (3, 11, -24), (3, 6, 0))], 1.4, 3, n=8)


def _handle(p, side):
    x = 206*side
    top = 941
    bend_y = 215 + (top-445)*BACK_SLOPE
    p.bend('aluminium', [(x, 215, 445), (x, bend_y, top), (x, 390, top)],
           11, fillet=32, n=20, steps=10)
    p.rod('black', (x, 215, 437), (x, 219.8, 501), 14, 24, 1.7)
    p.bolt((x-13*side, 217, 475), (-side, 0, 0), 5.2)
    p.lathe('plastic', (x, 215 + 446*BACK_SLOPE, 891), (0, BACK_SLOPE, 1),
            [(0, 0), (0, 14), (3, 15), (10, 14), (20, 13), (22, 12), (22, 0)], n=32)
    grip = (x, 286, top)
    p.lathe('rubber', grip, Y, [
        (0, 0), (0, 15), (3, 18.5), (7, 19), (10, 18.3), (14, 16),
        (27, 15.7), (67, 16.7), (91, 17.4), (100, 18), (106, 19),
        (112, 18.3), (116, 15), (116, 0)], n=40)
    for i in range(11):
        t = 21 + i*6.9
        p.ring('rubber', add(grip, (0, t, 0)), Y, 15.7+(t-25)*.025, .48, 28, 6)
    p.rod('black', (x, 401, top), (x, 404, top), 12.5, 28, 1.15)
    p.rod('reflector', (x, 403, top), (x, 405, top), 9.5, 28, .75)


def build(g):
    frame = g.part('frame')
    _folding_frame(frame)
    _seat(g)
    _back(g)
    for side, label in SIDES:
        _side_frame(frame, side)
        _handle(frame, side)
        _drive_wheel(g, side, label)
        _caster(g, side, label)
        _tipper(frame, side)
        _lock(frame, side)
        _arm(g, frame, side, label)
        _hanger(frame, side)
        _footplate(g, side, label)
