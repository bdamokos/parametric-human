"""Two mobility scooters: a four-wheel one for the road, and a compact three-wheel one."""
from math import atan, cos, degrees, sin, tau

from .scooter_body import bodywork
from .scooter_cockpit import cockpit
from .scooter_seat import chair
from .wheels import roadwheel
from .workshop import SIDES, add, fillets

UP = (0, 0, 1)
X = (1, 0, 0)

FOUR = dict(tour=True, seat=(510, 470, 560), back=490, back_contact=(0, 226, 720), slope=7,
            hand=(220, -416, 848), foot=(134, -335, 120), rear=163, front=-690, height=1255)
THREE = dict(tour=False, seat=(432, 432, 525), back=370, back_contact=(0, 204, 657), slope=6,
             hand=(196, -364, 796), foot=(147.8, -335, 108), rear=115, front=-573.4, height=895)


def _running_gear(g, spec, tour):
    rear, front = spec['rear'], spec['front']
    radius, half_track, width = (140, 279, 102) if tour else (114.3, 230.4, 76.2)
    axle = (0, rear, radius)
    drive = g.part('axle')
    drive.rod('dark_metal', (-half_track, rear, radius), (half_track, rear, radius), 17, 24)
    drive.lathe('black', axle, X, [(-182, 0), (-182, 26), (-153, 32), (-76, 35),
                                    (-59, 52), (-38, 58), (35, 58), (57, 48),
                                    (83, 35), (151, 34), (172, 28), (172, 0)], 40)
    for s, label in SIDES:
        yoke = (s*half_track, rear, radius)
        roadwheel(g.part('fixed_'+label, yoke), yoke, radius, width, s,
                  'tour' if tour else 'compact')
        drive.rod('steel', (s*156, rear, radius), (s*(half_track-width/2), rear, radius), 21, 20, 2)
        for t in (64, 75, 141):
            drive.ring('dark_metal', (s*t, rear, radius), X, 35, 2.5, 28, 6)
        rail_end = front+(192 if tour else 105)
        drive.box('black', (s*117, (rail_end+rear)/2, 97 if tour else 81),
                  (32, rear-rail_end, 34 if tour else 27), 3, 2)
        drive.rod('black', (s*117, rear-57, 101), (s*117, rear, radius), 18, 12)
        if not tour:
            continue

        # Pull the rails inboard ahead of the foot deck to clear the
        # inner tyre near full steering lock.
        drive.bend('black', [(s*117, -479, 96), (s*110, -502, 96), (s*55, -558, 100),
                             (s*43, -635, 122)], 16, 31, 12)
        # Black wishbones and a spring on each side under the wheel arch.
        hub = (s*276, front, 140)
        joint = g.part(f'steered_{label}_fork', (s*219, front, 0))
        roadwheel(g.part('steered_'+label, hub, joint.name), hub, 140, 90, s, 'tour')
        joint.rod('dark_metal', (s*202, front, 140), hub, 19, 20, 1.6)
        joint.rod('black', (s*211, front, 107), (s*218, front, 170), 16, 20, 2)
        joint.bolt((s*218, front, 170), UP, 9)
        arm = g.part('suspension_'+label)
        for d in (-64, 39):
            arm.rod('black', (s*69, front+d, 122), (s*211, front, 112), 11, 16)
        arm.rod('anodized', (s*169, front, 121), (s*136, front, 281), 12, 16)
        arm.rod('black', (s*138, front, 261), (s*133, front, 321), 17, 16)
        coil = [(s*(166-26*t/96+19*cos(t*tau/16)), front+19*sin(t*tau/16),
                 142+t*1.2) for t in range(97)]
        arm.tube('dark_metal', coil, 4.6, 8)
        for z, x in ((138, 166), (260, 140)):
            arm.rod('black', (s*x, front, z-4), (s*x, front, z+4), 25, 16, 1)

    if not tour:
        _single_fork(g, front)


def _single_fork(g, y):
    """Eight-inch centre wheel with two fork blades and an independent crown."""
    r = 101.6
    centre = (0, y, r)
    p = g.part('steered_fork', (0, y+16, 0))
    roadwheel(g.part('steered', centre, p.name), centre, r, 50.8, 1, 'compact')
    p.rod('steel', (-49, y, r), (49, y, r), 7.5, 16)
    p.rod('dark_metal', (0, y, 220), (0, y+18, 280), 22, 32)
    p.lathe('black', (0, y+4, 231), (0, .30, 1),
            [(-12, 0), (-12, 29), (0, 29), (4, 26), (5, 24), (5, 0)], 32)
    p.rod('chrome', (0, y+12, 260), (0, y+19, 283), 24, 32)
    for s, _ in SIDES:
        p.loft('black', [(s*x, y+dy, z, w, d) for x, dy, z, w, d in
                        [(40, 0, 85, 6, 10), (40, 0, 89, 8, 15),
                         (40, 0, r, 8, 18), (40, 4, 127, 8, 15), (42, 9, 185, 9, 17),
                         (43, 13, 205, 9, 20), (35, 14, 214, 16, 21),
                         (22, 14, 219, 22, 20), (12, 14, 222, 18, 16)]], n=20)
        p.rod('alloy', (s*47, y, r), (s*53, y, r), 13, 24, 1.2)
        p.bolt((s*53, y, r), (s, 0, 0), 8, 'steel')
        p.bolt((s*51, y+14, 205), (s, 0, 0), 4, 'steel')

    # The front mudguard is a curved, rolled shell, open around the tyre.
    def arc(x, radius, a):
        return x, y+sin(a)*radius, r+cos(a)*radius
    path = [-.88+1.98*j/60 for j in range(61)]
    section = [(-51, 112), (-53, 114), (-52, 118), (-47, 122), (-40, 125), (-32, 127),
               (-23, 128.3), (-14, 129.2), (0, 130), (14, 129.2), (23, 128.3), (32, 127), (40, 125), (47, 122), (52, 118),
               (53, 114), (51, 112), (42, 113), (24, 118), (0, 121), (-24, 118), (-42, 113)]
    p._skin('burgundy', [[arc(x, d, a) for x, d in section] for a in path])
    for s, _ in SIDES:
        p.tube('rubber', [arc(s*51, 113, a) for a in path], 3, 8)
    neck = g.part('head_tube')
    neck.loft('black', [(0, y+155, 78, 71, 34), (0, y+156, 123, 66, 30),
                        (0, y+145, 179, 54, 28), (0, y+110, 229, 47, 28),
                        (0, y+54, 244, 38, 40), (0, y+18, 262, 31, 24)], n=32)
    neck.ring('rubber', (0, y+16, 263), (0, .30, 1), 25, 4, 28, 8)


def _anti_tip(g, tour):
    """Rollers behind, clear of the ground."""
    x, y, r, gap = (159, 380, 30, 30) if tour else (133, 315, 26, 21)
    for s, label in SIDES:
        c = (s*x, y, r+gap)
        guard = roller = g.part('tipper_'+label)
        guard.bend('black', [(s*x, y-247, 126), (s*x, y-148, 88),
                             (s*x, y-52, r+gap)], 13, 28, 12)
        for dx in (-17, 17):
            guard.bend('dark_metal', [(s*x, y-78, r+gap+6), (s*x+dx, y-39, r+gap),
                                      (s*x+dx, y+3, r+gap)], 6, 8, 10)
        roller.rod('caster_tyre', add(c, (-13, 0, 0)), add(c, (13, 0, 0)), r, 36, 4)
        roller.rod('plastic', add(c, (-22, 0, 0)), add(c, (22, 0, 0)), r*.40, 20, 1)
        guard.bolt(add(c, (s*22, 0, 0)), (s, 0, 0), 6, 'alloy')


def _turntable(g, tour):
    """Post, indexing plate and sprung release for the swivelling chair."""
    z, r, base = (452, 95, 351) if tour else (435, 85, 261)
    p = g.part('pedestal')
    p.lathe('dark_metal', (0, 0, base), UP,
            [(-12, 0), (-12, 51), (4, 52), (7, 51), (8, 39),
             (14, 35), (35, 34), (38, 32), (38, 0)], 48)
    p.rod('chrome', (0, 0, base+28), (0, 0, z-15), 27, 40)
    p.ring('rubber', (0, 0, base+38), UP, 30, 3.2, 48, 8)
    for a in range(4):
        t = tau*(a+.5)/4
        p.bolt((44*cos(t), 44*sin(t), base+8), UP, 4.3)
    p.lathe('black', (0, 0, z), UP,
            [(-31, 0), (-31, 32), (-29, 38), (-20, 46), (-16, r-4),
             (-14, r), (-9, r), (-8, r-8), (-7, r-8),
             (-6, r), (-1, r), (0, r-2), (0, 0)], 56)
    p.ring('steel', (0, 0, z-7.5), UP, r-4, 1.9, 48, 8)
    for i in range(12):
        t = tau*i/12
        p.bolt(((r-9)*cos(t), (r-9)*sin(t), z-15), (0, 0, -1), 4, 'black')
    pivot = (-.65*r, -32, z-13)
    lever = g.part('swivel_lever', parent='seat')
    lever.bend('dark_metal', [pivot, (-122, -36, z-17), (-166, -48, z-46),
                              (-230 if tour else -205, -58, z-49)], 6, 10, 12)
    lever.rod('rubber', (-165, -48, z-46), (-233 if tour else -208, -58, z-49), 13, 20, 5)
    for k in range(4):
        length = (68 if tour else 43)
        frac = (k+1)/5
        lever.ring('seam', (-165-frac*length, -48-10*frac, z-46-3*frac),
                   (length, 10, 3), 12.9, .8, 16, 5)


def _deck(g, spec, tour):
    p = g.part('deck')
    # Rib pattern centre. The support contacts sit on the second rear
    # rib on the touring deck and outboard of the compact steering neck.
    px, py = (134, -367) if tour else (121, -337)
    z = spec['foot'][2]
    # The compact platform has a real notch in front of the fork. The
    # centre is open beneath the mudguard, not occupied by a floor slab.
    edge = ([(0, -558), (76, -542), (135, -509), (208, -486), (245, -468), (241, -420),
             (241, -319), (259, -220), (257, -140), (172, -90), (0, -90)] if tour else
            [(0, -429), (89, -432), (117, -483), (186, -482), (212, -428),
             (211, -268), (220, -188), (206, -116), (145, -67), (0, -67)])
    outline = [*edge, *((-x, y) for x, y in edge[-2:0:-1])]
    path = fillets([(x, y, 0) for x, y in outline], 32 if tour else 17, 5, True)

    def cut(mat, scales):
        p._skin(mat, [[(x*sx, py+(y-py)*sy, h) for x, y, _ in path] for sx, sy, h in scales])
    cut('plastic', [(.94, .94, 80 if tour else 66), (.98, .97, z-34), (.994, .994, z-29),
                    (1, 1, z-22), (1, 1, z-13), (.992, .992, z-9), (.976, .98, z-7)])
    cut('rubber', [(.971, .97, z-9), (.974, .973, z-5), (.967, .966, z-3)])
    # Rolled sills, narrow brightwork and a separate anti-slip mat.
    for s, _ in SIDES:
        rail = path[1:len(path)//2-2]
        rail = [(s*x, y, z-20) for x, y, _ in rail if x > 124]
        p.tube('red' if tour else 'burgundy', rail, 10.1, 16)
        p.tube('alloy', [(x+7*s, y, h-7.4) for x, y, h in rail], 2.3, 8)

        # Amber side markers sit in separate rub strips along the sill.
        for marker_y in ((-391, -254) if tour else (-393,)):
            a, b = next((a, b) for a, b in zip(rail, rail[1:]) if a[1] <= marker_y < b[1])
            slope = (b[0]-a[0])/(b[1]-a[1])
            marker_x = a[0]+slope*(marker_y-a[1])
            rot = (0, 0, -degrees(atan(slope)))
            length = 42 if tour else 33
            p.box('seam', (marker_x+s*9, marker_y, z-20), (6, length, 16), 2.8, 3, rot)
            p.box('amber', (marker_x+s*12, marker_y, z-20), (4, length-6, 11), 1.8, 3, rot)

        # Raised ribs leave drainage channels between both foot stations.
        span = 83 if tour else 67
        for i in range(-8, 10):
            y = py+16*i
            if (not tour and y > -202) or (tour and y > -212):
                continue
            d = span - max(0, abs(i)-6)*5
            if tour and i <= -7:
                d -= 27 if i == -8 else 16
            inner = px-d if tour or y >= -424 else 125-(y+466)*.45
            mid = max(px, inner+15)
            rib = [(s*inner, y+9, z-2), (s*mid, y, z-2), (s*(px+d), y+5, z-2)]
            p.tube('rubber', rib, 2, 8)
        for i in (-1, 1):
            p.bolt((s*(px+span+3), py+i*(105 if tour else 90), z-3), UP, 3.7, 'dark_metal')
        p.bend('seam', [(s*(px-span-5), py-(105 if tour else 72), z-3), (s*(px-span-5), py+110, z-3),
                        (s*(px-span+10), py+124, z-3), (s*(px+span-10), py+124, z-3),
                        (s*(px+span+5), py+110, z-3), (s*(px+span+5), py-101, z-3)],
               1.6, 12, 6, 4)
    for x in (-19, 0, 19):
        p.rod('rubber', (x, py+133, z-2), (x, py-81, z-2), 1.9, 8)


def build(g, spec):
    tour = spec['tour']
    g.part('frame')
    _running_gear(g, spec, tour)
    _anti_tip(g, tour)
    _deck(g, spec, tour)
    _turntable(g, tour)
    bodywork(g, tour)
    cockpit(g, spec, tour)
    chair(g, spec)
