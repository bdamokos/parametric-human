"""A buttoned shirt with a turned-down collar, drafted for one body from its
measures. The block is our own.

On the pattern of the body x runs to the figure's left from the middle and y up
from the bottom of the armhole. On a sleeve y runs up from the armpit and x > 0
is the front half of the left one. Right-hand panels are mirrored.
"""
from types import SimpleNamespace

import numpy as np

from pattern import Garment, Panel, backwards, bezier, length, line, mirrored, offset

SIDES = (('L', 1), ('R', -1))
# How many times stiffer than plain cloth, where it is doubled and lined.
PLACKET, FALL, LINED = 12, 30, 60
EASE = .12             # round the chest
OVERLAP = .016         # of the fronts, past their middle
CUFF = .062            # height
STAND = .031           # height of the band the collar stands on
FALL_BACK, FALL_POINT = .045, .066   # width of the collar at the back and at its points
STAND_RADIUS, FALL_RADIUS = 1.1, .85   # of the arcs these two are cut along
FRONT_BUTTONS = 7


def draft(m, spacing, top):
    """The sewn shirt. `top` is the side whose front lies on top: 1 for the
    left one, as on a man's shirt, -1 for the right one."""
    garment = Garment(spacing)
    d = _body(garment, m, top)
    _sleeves(garment, m, d)
    _collar(garment, m, d, top)
    _seams(garment)
    garment.build()
    _trims(garment, d, top)
    return garment


def _both(side, edges):
    return {name: curve if side == 1 else mirrored(curve) for name, curve in edges.items()}


def _bisect(low, high, rounds, too_small):
    for _ in range(rounds):
        middle = (low+high)/2
        if too_small(middle):
            low = middle
        else:
            high = middle
    return middle


def _body(garment, m, top):
    d = SimpleNamespace()
    d.chest = (m.chest+EASE)/4
    hips = max(d.chest, (m.hips+.07)/4)
    narrow_waist = m.waist < .8*m.hips
    waist = d.chest-(.014 if narrow_waist else .006)
    waist_y = m.waist_height-m.armpit_height
    d.hem = m.hem_height-m.armpit_height
    nape = (m.nape[1]-m.armpit_height)*1.05+.006
    back_neck = nape+.022
    d.shoulder_x = m.shoulder_x+.012
    d.back_shoulder = back_neck-.034
    # A full bust takes more length in front.
    bust = .012 if m.waist < .8*m.chest else 0
    front_shoulder = back_neck-.044+bust
    front_neck = back_neck+.004+bust

    # The neckline is as long as a collar that closes with two fingers of air.
    base = .55 if top > 0 else .37
    wanted = base*m.neck_base+(1-base)*m.neck_narrow
    full = m.neck_girth/5+.004

    def necklines(size):
        x, drop = full*size, front_neck-.086*size
        back = bezier((x, back_neck), (x*.75, nape+.002), (x*.45, nape), (0, nape))
        front = bezier((x, front_neck), (x*.98, front_neck-.055*size), (x*.62, front_neck-.083*size), (0, drop))
        return x, back, front, drop

    size = _bisect(.5, 1.2, 40, lambda size: 2*sum(map(length, necklines(size)[1:3])) < wanted)
    neck_x, d.back_neckline, d.front_neckline, d.neck_drop = necklines(size)

    d.back_armhole = bezier((d.shoulder_x, d.back_shoulder), (d.shoulder_x-.010, .55*d.back_shoulder), (d.shoulder_x-.008, .004), (d.chest, 0))
    d.front_armhole = bezier((d.shoulder_x, front_shoulder), (d.shoulder_x-.026, .5*front_shoulder), (d.shoulder_x-.024, .002), (d.chest, 0))
    side_hem = d.hem+.045
    upper = bezier((d.chest, 0), (d.chest-.004, waist_y*.5), (waist, waist_y*.75), (waist, waist_y))
    lower = bezier((waist, waist_y), (waist, waist_y*1.25), (hips, (waist_y+d.hem)/2), (hips, side_hem))
    side_seam = np.r_[upper, lower[1:]]
    hem = bezier((-hips, side_hem), (-hips*.72, d.hem-.012), (-hips*.45, d.hem-.02), (0, d.hem-.02))

    def around(front, side, lift=0):
        """The pattern wrapped round the trunk, the shoulders leaning in."""
        def place(q):
            x, y = q[:, 0]*side, q[:, 1]
            turn = np.clip(x/d.chest, -1.2, 1.1)*np.pi/2
            height = m.armpit_height+np.minimum(y, 0)
            wide = np.interp(height, m.heights, m.side)+.02
            before = np.interp(height, m.heights, m.front)+.018
            behind = np.interp(height, m.heights, m.back)-.018
            middle = (before+behind)/2
            shoulder_line = np.interp(abs(x), [0, neck_x, d.shoulder_x], [back_neck, back_neck, d.back_shoulder])
            up = np.clip(y/shoulder_line, 0, 1)
            depth = ((before-middle) if front else (middle-behind))*np.sqrt(1-.97*up**2)+lift
            z = middle+(1 if front else -1)*depth*np.cos(turn)
            z = np.where(y > 0, z+(m.shoulder[2]-middle)*up**2, z)
            rising = m.armpit_height+y*(m.neck[1]+.022-m.armpit_height)/back_neck
            return np.stack([side*((wide+lift)*np.sin(turn)), np.where(y > 0, rising, height), z], 1)
        return place

    garment.add(Panel('back', {
        'hem': np.r_[hem, backwards(mirrored(hem))[1:]],
        'sideL': backwards(side_seam),
        'armL': backwards(d.back_armhole),
        'shoulderL': line((d.shoulder_x, d.back_shoulder), (neck_x, back_neck)),
        'neckL': d.back_neckline,
        'neckR': backwards(mirrored(d.back_neckline)),
        'shoulderR': line((-neck_x, back_neck), (-d.shoulder_x, d.back_shoulder)),
        'armR': mirrored(d.back_armhole),
        'sideR': mirrored(side_seam),
    }, around(False, 1)))
    for tag, side in SIDES:
        edges = _both(side, {
            'hem': bezier((-OVERLAP, d.hem), (hips*.4, d.hem), (hips*.72, d.hem+.006), (hips, side_hem)),
            'side': backwards(side_seam),
            'arm': backwards(d.front_armhole),
            'shoulder': line((d.shoulder_x, front_shoulder), (neck_x, front_neck)),
            'neck': d.front_neckline,
            'neck_overlap': line((0, d.neck_drop), (-OVERLAP, d.neck_drop+.001)),
            'front': line((-OVERLAP, d.neck_drop+.001), (-OVERLAP, d.hem)),
        })
        placket = lambda points, side=side: np.where(points[:, 0]*side < OVERLAP, PLACKET, 1)
        garment.add(Panel('front'+tag, edges, around(True, side, .007 if side == top else 0), placket))
    return d


def _sleeves(garment, m, d):
    front, back = length(d.front_armhole), length(d.back_armhole)
    cap = .30*(front+back)*.92

    def cap_curve(width, front):
        return bezier((width, 0), (width*.62, cap*(.02 if front else .06)), (width*.52, cap*(1.0 if front else 1.04)), (0, cap))

    # The cap is as long as the armhole, plus a little to ease in.
    fitted = lambda front, armhole: _bisect(.06, .4, 50, lambda width: length(cap_curve(width, front)) < armhole*1.015)
    front_width, back_width = fitted(True, front), fitted(False, back)
    width = front_width+back_width
    d.cuff_width = m.wrist_girth+.036
    d.sleeve = m.arm_length-(d.shoulder_x-m.shoulder_tip[0])+.022-CUFF-cap
    end = max((d.cuff_width+.05)/2, .115)
    upper, lower = np.linalg.norm(m.elbow-m.shoulder), np.linalg.norm(m.wrist-m.elbow)

    def around_arm(side, girth=None):
        """The pattern rolled round the arm, bent a little at the elbow. A
        sleeve narrows to its end, a cuff has one girth."""
        def place(q):
            x, y = q[:, 0]*side, q[:, 1]
            down = cap-y-.02
            around = np.interp(-y, [0, d.sleeve], [width, 2*end]) if girth is None else np.full(len(q), girth)
            turn = x/around*2*np.pi
            radius = np.maximum(around/(2*np.pi), .04 if girth is None else .035)
            to_elbow, to_wrist = (m.elbow-m.shoulder)/upper, (m.wrist-m.elbow)/lower
            blend = np.clip((down-upper+.03)/.06, 0, 1)[:, None]
            along = to_elbow*(1-blend)+to_wrist*blend
            along /= np.linalg.norm(along, axis=1)[:, None]
            bone = np.where((down < upper)[:, None], m.shoulder+down[:, None]*to_elbow, m.elbow+(down-upper)[:, None]*to_wrist)
            outer = np.cross(np.array([0, 0, 1.]), along)
            outer *= np.sign(outer[:, 1:2])
            outer /= np.linalg.norm(outer, axis=1)[:, None]
            before = np.cross(along, outer)
            before *= np.sign(before[:, 2:3])
            return (bone+radius[:, None]*(np.cos(turn)[:, None]*outer+np.sin(turn)[:, None]*before))*[side, 1, 1]
        return place

    top, bottom, half = -d.sleeve, -d.sleeve-CUFF, d.cuff_width/2
    for tag, side in SIDES:
        garment.add(Panel('sleeve'+tag, _both(side, {
            'seam_front': line((end, top), (front_width, 0)),
            'cap_front': cap_curve(front_width, True),
            'cap_back': backwards(mirrored(cap_curve(back_width, False))),
            'seam_back': line((-back_width, 0), (-end, top)),
            'end': line((-end, top), (end, top)),
        }), around_arm(side)))
        garment.add(Panel('cuff'+tag, _both(side, {
            'front': line((half, bottom), (half, top)),
            'top': line((half, top), (-half, top)),
            'back': line((-half, top), (-half, bottom)),
            'bottom': line((-half, bottom), (half, bottom)),
        }), around_arm(side, d.cuff_width), lambda points: LINED))


def _stand(up, start, end, count=1):
    """Along the band of the collar, `up` from its lower edge. Its ends curve up."""
    return _on_stand(up, np.linspace(start, end, count))


def _on_stand(up, along):
    r = STAND_RADIUS
    return np.stack([(r-up)*np.sin(along/r), r-(r-up)*np.cos(along/r)], 1)


def _along_stand(q):
    """The way back: how far up and how far along."""
    x, y = q.T
    return STAND_RADIUS-np.hypot(x, STAND_RADIUS-y), STAND_RADIUS*np.arctan2(x, STAND_RADIUS-y)


def _fall(down, along):
    """On the part that is folded over, `down` from the fold. Its outer edge is
    longer than the fold."""
    r = FALL_RADIUS
    return np.stack([(r+down)*np.sin(along/r), r-(r+down)*np.cos(along/r)], 1)


def _collar(garment, m, d, top):
    back = length(d.back_neckline)
    half = d.half_collar = length(d.front_neckline)+back
    end = half+OVERLAP
    stand = {
        'overlapR': _stand(0, -end, -half, 8), 'frontR': _stand(0, -half, -back, 60), 'backR': _stand(0, -back, 0, 60),
        'backL': _stand(0, 0, back, 60), 'frontL': _stand(0, back, half, 60), 'overlapL': _stand(0, half, end, 8),
    }
    corner = stand['overlapL'][-1]
    stand['endL'] = bezier(corner, _stand(STAND*.6, end, end)[0], _stand(STAND, end, end)[0], _stand(STAND, half+.003, half+.003)[0])
    # The fall stops a little before the middle of the front.
    stand['stepL'] = _stand(STAND, half+.003, half-.004, 4)
    stand['top'] = _stand(STAND, half-.004, -half+.004, 160)
    stand['stepR'] = _stand(STAND, -half+.004, -half-.003, 4)
    stand['endR'] = backwards(mirrored(stand['endL']))

    def ring(out, up, along):
        """Round the neck, from its middle at the back."""
        turn = np.pi*along/half
        across = np.outer((m.neck_half_width+out)*np.sin(turn), [1, 0, 0])
        forward = np.outer((m.neck_half_depth+out)*np.cos(turn), m.neck_forward)
        # The end that lies on top starts in front of the other one.
        over = np.outer(.006*(np.sign(along) == top)*(abs(along) > half-.05), m.neck_forward)
        return m.neck+across-forward+np.outer(up, m.neck_up)+over

    def place_stand(q):
        up, along = _along_stand(q)
        return ring(.014-.05*up, up+.012, along)

    garment.add(Panel('stand', stand, place_stand, lambda points: LINED))

    fold = length(stand['top'])/2
    share = np.linspace(-1, 1, 160)
    towards_point = np.clip((abs(share)-.45)/.55, 0, 1)**1.6
    outer = _fall(FALL_BACK+(FALL_POINT-FALL_BACK)*towards_point, -share*(fold-.020))
    folded = _fall(0*share, share*fold)

    def place_fall(q):
        # It starts upright, as cut, and is turned down once the shirt hangs on
        # the shoulders.
        x, y = q.T
        along = FALL_RADIUS*np.arctan2(x, FALL_RADIUS-y)
        up = np.hypot(x, FALL_RADIUS-y)-FALL_RADIUS
        return ring(.014-.05*STAND+.35*up, STAND+.93*up, along*(half-.004)/fold)

    garment.add(Panel('fall', {
        'fold': folded, 'pointL': line(folded[-1], outer[0]), 'outer': outer, 'pointR': line(outer[-1], folded[0]),
    }, place_fall, lambda points: FALL))
    # Buttons hold the points of the collar down, as on an Oxford shirt.
    d.tips = [corner*.80+start*.20-np.array([side*.009, 0]) for corner, start, side in ((outer[0], folded[-1], 1), (outer[-1], folded[0], -1))]


def _seams(garment):
    # The order numbers the sewn points.
    sew = garment.sew
    for tag, _ in SIDES:
        sew('front'+tag, 'side', 'back', 'side'+tag)
        sew('front'+tag, 'shoulder', 'back', 'shoulder'+tag)
    for tag, _ in SIDES:
        sew('sleeve'+tag, 'cap_front', 'front'+tag, 'arm')
        sew('sleeve'+tag, 'cap_back', 'back', 'arm'+tag)
        sew('sleeve'+tag, 'seam_front', 'sleeve'+tag, 'seam_back')
        sew('cuff'+tag, 'top', 'sleeve'+tag, 'end')
        sew('cuff'+tag, 'front', 'cuff'+tag, 'back')
    sew('fall', 'fold', 'stand', 'top')
    for tag, _ in SIDES:
        sew('stand', 'back'+tag, 'back', 'neck'+tag)
    for tag, _ in SIDES:
        sew('stand', 'front'+tag, 'front'+tag, 'neck')
    for tag, _ in SIDES:
        sew('stand', 'overlap'+tag, 'front'+tag, 'neck_overlap')
    garment.press('fall', 'fold')


def _trims(garment, d, top):
    """What holds the shirt closed, and what is sewn on: rows of stitches as
    (panel, curve, height above the cloth or None), buttons as (panel, place,
    radius) and the corners of the pocket."""
    upper, under = ('frontL', 'frontR') if top > 0 else ('frontR', 'frontL')
    heights = np.linspace(d.neck_drop-.056, d.hem+.11, FRONT_BUTTONS)
    band = lambda side: _stand(STAND*.55, side*d.half_collar, side*d.half_collar)[0]
    garment.upper, garment.under = upper, under
    # Which place on one layer the buttons hold on which place of the other.
    # Along the band of the collar it is as far past the middle of the front.
    strip = lambda q: abs(q[:, 0]) <= OVERLAP
    end = lambda side: lambda q: side*_along_stand(q)[1] >= d.half_collar-OVERLAP
    def across(side):
        def place(q):
            up, along = _along_stand(q)
            return _on_stand(up, along-2*side*d.half_collar)
        return place

    garment.laps = [(upper, strip, under, lambda q: q, 1), (under, strip, upper, lambda q: q, -1)]
    garment.end = lambda q: top*_along_stand(q)[1] > d.half_collar+.004
    garment.laps += [('stand', end(side), 'stand', across(side), side*top) for side in (1, -1)]
    garment.ties = [(garment.nearest('frontL', (0, y)), garment.nearest('frontR', (0, y))) for y in heights]
    garment.ties.append((garment.nearest('stand', band(1)), garment.nearest('stand', band(-1))))
    for (tag, side), tip in zip(SIDES, d.tips):
        garment.ties.append((garment.nearest('fall', tip), garment.nearest('front'+tag, (side*.035, d.neck_drop-.026))))

    garment.buttons = [(upper, (0, y), .0056) for y in heights]+[('stand', band(top), .0052)]
    garment.buttons += [('fall', tip, .0046) for tip in d.tips]
    garment.buttons += [('cuff'+tag, (-side*.030, -d.sleeve-CUFF/2), .0052) for tag, side in SIDES]

    rows = [(upper, line((top*x, d.neck_drop-.004), (top*x, d.hem+.004))) for x in (-OVERLAP+.005, OVERLAP-.0005)]
    half = d.cuff_width/2-.002
    for tag, _ in SIDES:
        rows += [('cuff'+tag, line((-half, y), (half, y))) for y in (-d.sleeve-.005, -d.sleeve-CUFF+.005)]
    inside = lambda panel, edge, distance: (panel, offset(garment.panels[panel].edges[edge], distance))
    rows += [inside('back', 'hem', .007), inside('frontL', 'hem', .007), inside('frontR', 'hem', -.007)]
    rows += [inside('fall', edge, .005) for edge in ('pointL', 'outer', 'pointR')]
    # The yoke across the shoulder blades.
    yoke, wide = d.back_shoulder-.055, d.shoulder_x*.93
    rows += [('back', line((-wide, y), (wide, y))) for y in (yoke, yoke-.005)]
    garment.stitches = [(*row, None) for row in rows]

    x, y, width, height = .052, .030, .108, .122
    garment.pocket = line((x, y), (x+width, y+.004), (x+width, y-height), (x, y-height))
    above = .0021
    garment.stitches.append(('frontL', line((x+.002, y-.026), (x+width-.002, y-.022)), above))
    left, right, bottom = x+.0025, x+width-.0025, y-height+.0025
    sewn_on = line((left, y-.003), (left, bottom), (right, bottom), (right, y+.001))
    corners = np.linspace(0, 3, 121)
    garment.stitches.append(('frontL', np.stack([np.interp(corners, range(4), sewn_on[:, k]) for k in (0, 1)], 1), above))
