"""Swivel seats of the scooters. Bolsters, rolled edges and seams share one surface."""
from bisect import bisect_right
from math import cos, exp, pi, radians, sin, sqrt, tan

from .workshop import SIDES, add, mul


def _pad(p, width, length, thickness, origin, rise, *, back=False, slope=0,
         compact=False, contact_v=None, head=False):
    """Dished, closed pad with side returns, a welt and recessed stitched joins."""
    ox, oy, oz = origin
    roll = min(thickness*.38, 24 if head else 32)
    hw, hl = width/2, length/2
    tangent = tan(radians(slope))
    def surface(u, v, reach=0, drop=0):
        # Squared centre, soft corners. The linear taper slims the shoulder.
        taper = 1 - ((.076 if not compact else .04) * max(0, v)**2 if back else 0)
        x = (hw-roll+reach)*u*sqrt(1-.24*v**6)*taper
        y = (hl-roll+reach)*v*sqrt(1-.24*u**6)
        height = rise(u, v)-drop
        if back:
            return ox+x, oy+y*tangent-height, oz+y
        return ox+x, oy+y, oz+height

    n = 32 if head else 64
    m = 28 if head else 52
    uvalues = [2*i/n-1 for i in range(n+1)]
    vvalues = [2*i/m-1 for i in range(m+1)]
    if not head:
        # Additional knots at both sides of the deep trim channels.
        uvalues = sorted(set(uvalues + [s*k for s in (-1, 1)
                                       for k in (.57, .585, .60, .612, .625, .64, .65, .663, .68)]))
    if contact_v is not None:
        vvalues = sorted(set(vvalues+[contact_v-.004, contact_v, contact_v+.004]))
    if back and not head:
        # Refine only the band crossed by the bowed horizontal seam.
        vvalues = sorted(vvalues+[v+2*t/m for v in vvalues if .37 < v < .6
                                  for t in (1/3, 2/3)])
    n = len(uvalues)-1
    m = len(vvalues)-1
    verts = [surface(u, v) for v in vvalues for u in uvalues]
    faces = []
    for j in range(m):
        for i in range(n):
            a = j*(n+1)+i
            faces.append((a, a+1, a+n+2, a+n+1))
    border = (list(range(n)) + [j*(n+1)+n for j in range(m)] +
              [m*(n+1)+i for i in range(n, 0, -1)] + [j*(n+1) for j in range(m, 0, -1)])
    rim = [(uvalues[i % (n+1)], vvalues[i//(n+1)]) for i in border]

    def edge(reach, depth, blend=0):
        return [surface(u, v, reach, depth+blend*rise(u, v)) for u, v in rim]

    def extend(row):
        nonlocal border
        indices = list(range(len(verts), len(verts)+len(row)))
        verts.extend(row)
        faces.extend((border[i], border[i-1], indices[i-1], indices[i]) for i in range(len(row)))
        border = indices

    for j in range(1, 8):
        t = pi*j/14
        extend(edge(roll*sin(t), roll*(1-cos(t))))
    extend(edge(roll-1, thickness*.66, .64))
    extend(edge(roll-5, thickness*.86, .93))
    extend(edge(roll-12, thickness*.965, 1))
    extend(edge(roll-23, thickness, 1))
    faces.append(tuple(reversed(border)))
    p.mesh('vinyl' if not compact else 'trim', verts, faces)
    def on_mesh(u, v):
        # Follow the tessellated trim, including interpolation through the
        # compressed seams, so fine stitches always enter the real surface.
        i = min(n-1, bisect_right(uvalues, u)-1)
        j = min(m-1, bisect_right(vvalues, v)-1)
        tx = (u-uvalues[i])/(uvalues[i+1]-uvalues[i])
        ty = (v-vvalues[j])/(vvalues[j+1]-vvalues[j])
        def at(row):
            a = row*(n+1)+i
            return add(mul(verts[a], 1-tx), mul(verts[a+1], tx))
        return add(mul(at(j), 1-ty), mul(at(j+1), ty))

    trim = edge(roll*.91, roll*.59)
    p.tube('piping', trim, 1.52, 7, True)
    if not head:
        for s in (-1, 1):
            join = [on_mesh(s*_channel(v), v) for v in vvalues]
            p.tube('seam', join, 1.35, 7)
        if back:
            row = [on_mesh(u, _yoke(u)) for u in uvalues if abs(u) <= .612]
            p.tube('seam', row, 1.17, 7)


def _channel(v):
    return .607 + .058*v*v - .013*v


def _yoke(u):
    return .46 + .25*u*u


def _quilt(u, v, back, compact):
    """Bolster crown, broad lumbar roll, edge tension and compressed seams."""
    d = abs(u)-_channel(v)
    shoulder = exp(-((abs(u)-.857)/.23)**2)
    if back:
        profile = (23 if compact else 37)*shoulder*(1-.58*v*v)
        profile += 7*exp(-((v+.38)/.34)**2)-3.4*v*v
        weight = max(0., min(1., (.014-d)/.05))
        profile -= 3.4*weight*weight*(3-2*weight)*exp(-((v-_yoke(u))/.033)**2)
    else:
        profile = (13 if compact else 20)*shoulder*(1-.66*v*v)
        profile += 5.2*u*u-5*v+3.1*v*v
    # Fade the compressed joins into the rounded roll. Small tension
    # wrinkles radiate out from the side seam without shifting the datum.
    tuck = (1-.94*v**8)*exp(-(d/.025)**2)
    ripple = sin(48*v+14*u)+.43*sin(35*v-20*u+.8)
    grain = .63*ripple*exp(-((abs(u)-.785)/.12)**2)*(.51+.49*v**4)
    return profile-4.1*tuck+grain


def _fixed_mount(shell, d, base):
    """Short pressed supports on the compact seat."""
    for sign in (-1, 1):
        x = sign*74
        shell.box('black', (x, 0, base+7), (33, d*.72, 14), 3)
        shell.box('steel', (x, 0, base+12), (35, d*.61, 5), 1)
        for y in (-d*.325, d*.325):
            shell.bolt((x, y, base), (0, 0, -1), 5, 'steel')
    shell.bend('dark_metal', [(-72, -110, base+7), (-72, -d*.506, base+7),
                              (72, -d*.506, base+7), (72, -110, base+7)], 3.4, 17)
    shell.rod('plastic', (-45, -d*.506, base+7), (45, -d*.506, base+7), 7.8, 24, 2.8)


def _runners(g, shell, base):
    """Interlocking, folded steel channels on a common rotating receiver."""
    lower = g.part('seat_rails')
    lower.box('black', (0, 0, base+3.1), (156, 74, 6.2), 3)
    for sign in (-1, 1):
        x = sign*74
        # A 260 mm shoe rides on a 336 mm bearing, between two end stops.
        # The bearing faces meet at 8.5 above the swivel plate.
        lower.box('black', (x, 0, base+4.25), (34, 336, 8.5), 1.6)
        for side in (-1, 1):
            lower.box('dark_metal', (x+side*15.3, 0, base+8), (3.4, 334, 5), .7)
            lower.box('rubber', (x, side*163.5, base+9.4), (25, 6, 3.6), 1.1)
            lower.bolt((x, side*149, base), (0, 0, -1), 5, 'steel')
            # The folded return runs a millimetre above the transverse plate.
            shell.box('dark_metal', (x+side*19.5, 0, base+11), (3, 259, 7.6), 1.4)
        shell.box('steel', (x, 0, base+11.25), (25, 260, 5.5), 1.1)
        shell.box('dark_metal', (x, 0, base+14), (41, 260, 4), 1.5)
        # Clevis, pivot and torsion spring on each end of the release bar.
        shell.box('black', (sign*49, -101, base+10.2), (13.5, 22, 14), 2)
        shell.rod('steel', (sign*33, -101, base+8), (sign*54, -101, base+8), 3.2, 20, .8)
        shell.bolt((sign*34, -101, base+8), (-sign, 0, 0), 4, 'steel')
        spring = []
        for i in range(81):
            phase = i*pi/10
            spring.append((sign*(34.7+i*.071), -101+4.3*cos(phase), base+8+4.3*sin(phase)))
        spring.extend([(sign*40.9, -96.7, base+8), (sign*43.2, -96.4, base+7)])
        shell.tube('alloy', spring, .52, n=7)
    shell.bend('dark_metal', [(-40, -101, base+8), (-40, -235, base+8),
                              (40, -235, base+8), (40, -101, base+8)], 3.4, 16, n=18)
    shell.rod('rubber', (-30, -235, base+8), (30, -235, base+8), 7.7, 32, 3)
    for i in range(-4, 5):
        shell.ring('rubber', (6*i, -235, base+8), (1, 0, 0), 7.55, .54, 28, 6)


def _trim(g, spec, compact, base):
    w, d, h = spec['seat']
    shell = g.part('seat', (0, 0, base))
    if compact:
        _fixed_mount(shell, d, base)
    else:
        _runners(g, shell, base)
    shell.box('black', (0, 91, base+23), (w+44, 37, 23), 4)
    shell.loft('plastic', [(0, 4, base+13, w*.34, d*.34), (0, 4, base+18, w*.41, d*.385),
                           (0, 4, base+24, w*.442, d*.424), (0, 4, base+31, w*.445, d*.43)],
               power=5)
    zero = _quilt(0, 0, False, compact)
    _pad(shell, w, d, h-base-23, (0, 0, h),
         lambda u, v: _quilt(u, v, False, compact)-zero, compact=compact)


def _back(g, spec, compact):
    w, d, h = spec['seat']
    top = h+spec['back']
    bottom = h+8
    centre = (top+bottom)/2
    _, cy, cz = spec['back_contact']
    slope = spec['slope']
    tilt = tan(radians(slope))
    y = cy+(centre-cz)*tilt
    thickness = 73 if compact else 87
    v0 = (cz-centre)/((top-bottom)/2-min(thickness*.38, 32))
    zero = _quilt(0, v0, True, compact)
    # Centre the nominal tangent on the lumbar contact. Taper the correction
    # away from the contact so the shoulder still has its own cushion roll.
    gradient = (_quilt(0, v0+.004, True, compact)-_quilt(0, v0-.004, True, compact))/.008

    def padding(u, v):
        correction = gradient*(v-v0)*exp(-((v-v0)/.32)**2)
        return _quilt(u, v, True, compact)-zero-correction

    panel = g.part('back', parent='seat')
    _pad(panel, w-10, top-bottom, thickness, (0, y, centre),
         padding,
         back=True, slope=slope, compact=compact, contact_v=v0)

    # Storage pocket, folded top binding and vertical attachment tape.
    half = .33*w
    height = .40*(top-bottom)
    low = bottom+63
    def rear(x, z, lift=0):
        return x, y+thickness+(z-centre)*tilt+lift, z
    verts = []
    front = []
    for j in range(12):
        v = j/11
        strip = []
        for i in range(33):
            u = i/16-1
            stretch = (1-u**6)*v
            strip.append(rear(half*u, low+height*v-8*stretch, 1.6+16*stretch))
        verts.extend(strip)
        front.append(strip)
    faces = [(a, a+1, a+34, a+33) for j in range(11)
             for a in range(33*j, 33*j+32)]
    size = len(verts)
    verts += [add(pt, (0, -2.0, 0)) for pt in verts]
    faces += [tuple(i+size for i in reversed(f)) for f in faces]
    edge = list(range(33)) + [33*j+32 for j in range(1, 12)]
    edge += list(range(size-2, size-34, -1)) + [33*j for j in range(10, 0, -1)]
    faces += [(j, i, i+size, j+size) for i, j in zip(edge, edge[1:]+edge[:1])]
    panel.mesh('weave', verts, faces)
    panel.tube('piping', front[-1], 3.9, n=10)
    for sign, label in SIDES:
        panel.rod('piping', rear(sign*half, low), rear(sign*half, low+height), 3, 10)
        # Reinforced, two-piece hinge housing between back and seat pan.
        dog = sign*(w/2-9)
        anchor = (dog, d*.49, h+32)
        axis = (sign, 0, 0)
        panel.bend('dark_metal', [(sign*(w*.316), cy+39, h+150),
                                  (sign*(w*.36), cy+41, h+32), anchor], 11, 26)
        bracket = g.part('back_hinge_'+label, parent='seat')
        bracket.bend('black', [(sign*w*.38, 87, h-49), (dog, d*.346, h-49),
                               (dog, d*.49, h+32)], 18, 30)
        bracket.lathe('plastic', anchor, axis, [(-22, 0), (-22, 29), (-14, 35),
                      (9, 36), (14, 34), (19, 28), (21, 21), (21, 0)], n=40)
        bracket.ring('seam', add(anchor, mul(axis, 21)), axis, 21, 1.3, 40, 6)
        bracket.bolt(add(anchor, mul(axis, 21)), axis, 8, 'dark_metal')
    if not compact:
        z = spec['height']
        head = g.part('headrest', parent='seat')
        for sign in (-1, 1):
            pt = (sign*67, y+(top-centre)*tilt+44, top)
            head.rod('chrome', add(pt, (0, 0, -29)), add(pt, (0, 0, 61)), 7.6, 24)
            head.rod('plastic', add(pt, (0, 0, -12)), add(pt, (0, 0, 6)), 14, 24, 2)
            head.ring('rubber', add(pt, (0, 0, 6)), (0, 0, 1), 8.6, 1.5, 28, 8)
        _pad(head, 279, z-top-27, 105, (0, cy+18, (z+top+27)/2),
             lambda u, v: 9*(1-v*v)+8*u*u, back=True, slope=-4, head=True)


def _arms(g, spec, compact, base):
    h = spec['seat'][2]
    reach = 304 if compact else 365
    pad_w = 55 if compact else 67
    x = (268.5 if compact else 318) - pad_w/2
    top = h+(191 if compact else 218)
    pivot_y = 91
    for sign, label in SIDES:
        a = sign*x
        origin = (a, pivot_y, top-65)
        axis = (sign, 0, 0)
        sleeve = g.part('arm_post_'+label, parent='seat')
        sleeve.box('black', (a, pivot_y, base+55), (38, 53, 94), 10)
        sleeve.loft('dark_metal' if compact else 'anodized',
                    [(a, pivot_y, z, dx, dy) for z, dx, dy in
                     [(base+86, 20, 26), (base+96, 20, 27), (top-91, 16, 19),
                      (top-69, 15, 17)]], power=3.2, n=24)
        sleeve.box('rubber', (a, pivot_y, base+92), (42, 56, 9), 4)
        sleeve.bolt((a+sign*19, pivot_y, base+34), axis, 7)
        arm = g.part('armrest_'+label, origin, 'seat')
        arm.rod('black', add(origin, mul(axis, -21)), add(origin, mul(axis, 21)), 21, 36, 3)
        arm.rod('alloy', add(origin, mul(axis, 20)), add(origin, mul(axis, 22)), 13, 30, .65)
        arm.bolt(add(origin, mul(axis, 22)), axis, 7.5, 'dark_metal')
        arm.box('black', (a, pivot_y-19, top-50), (31, 74, 33), 8)
        cy = pivot_y+48-reach/2
        arm.box('plastic', (a, cy, top-37), (pad_w*.91, reach*.973, 29), 13, 5)
        arm.loft('vinyl', [(a, cy, top+dz, pad_w*wf, reach*lf)
                          for dz, wf, lf in [(-31, .46, .488), (-27, .495, .497),
                                             (-18, .50, .50), (-9, .476, .493),
                                             (-4, .417, .478), (-1, .32, .452),
                                             (0, .20, .41)]], power=4.5, n=56)
        for dy in (-reach*.31, reach*.16):
            arm.bolt((a, cy+dy, top-51), (0, 0, -1), 4.5, 'steel')


def chair(g, spec):
    compact = not spec['tour']
    base = spec['seat'][2]-(90 if compact else 108)
    _trim(g, spec, compact, base)
    _back(g, spec, compact)
    _arms(g, spec, compact, base)
