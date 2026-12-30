"""Hand joints, flexion axes and skin weights.

All lengths scale with the hand: H runs from the wrist joint to the tip of the
straight middle finger, W is the breadth across the knuckles. docs/hands.md
lists the sources of the proportions.
"""
import numpy as np

from .source import smooth

FINGERS = ('index', 'middle', 'ring', 'pinky')
DIGITS = ('thumb', *FINGERS)
CUPPED = ('ring', 'pinky')
# Wrist to knuckle, over H.
KNUCKLE = dict(index=.468, middle=.455, ring=.433, pinky=.414)
# Knuckle below the skin on the back of the hand, over H.
DEPTH = dict(index=.057, middle=.060, ring=.055, pinky=.049)
# The outer knuckles sit a little wide of the line of their fingers, over W.
WIDE = dict(index=0, middle=0, ring=-.012, pinky=-.024)
# Metacarpal length over H, for the two that move.
METACARPAL = dict(ring=.305, pinky=.283)
# Base of each finger ray in the palm, for the weights. (radial W, palmar H, distal H)
RAY = dict(index=(.13, -.02, .11), middle=(0, -.02, .11), ring=(-.13, -.02, .11), pinky=(-.21, 0, .11))
THUMB_BASE = (.390, .022, .102)


def cube(digit, end):
    return f'finger-{DIGITS.index(digit)+1}-{end}'


class Hand:
    """One hand in its own frame: x radial, y palmar, z distal."""

    def __init__(self, source, rest, side):
        self.side, self.source, self.rest = side, source, rest
        self.wrist = source.marker(rest, f'joint-{side}-hand')
        self.marks = {d: np.array([source.marker(rest, f'joint-{side}-{cube(d, k)}') for k in (1, 2, 3, 4)]) for d in DIGITS}
        chain = np.vstack([self.wrist, self.marks['middle']])
        self.H = np.linalg.norm(np.diff(chain, axis=0), axis=1).sum()
        z = self.marks['middle'][0]-self.wrist
        z /= np.linalg.norm(z)
        x = self.marks['index'][0]-self.marks['pinky'][0]
        x -= (x @ z)*z
        x /= np.linalg.norm(x)
        self.axes = np.stack([x, np.cross(z, x)*(1 if side == 'l' else -1), z], axis=1)
        skin = self.local(rest[source.body])
        self.near = np.flatnonzero((np.linalg.norm(skin, axis=1) < 1.35*self.H) & (skin[:, 2] > -.3*self.H))
        self.skin = skin[self.near]
        self.joints = self._joints()

    def local(self, points):
        return (points-self.wrist) @ self.axes

    def world(self, points):
        return points @ self.axes.T+self.wrist

    def back(self, x, z):
        """Height of the skin on the back of the hand."""
        close = np.hypot(self.skin[:, 0]-x, self.skin[:, 2]-z) < .045*self.H
        return self.skin[close, 1].min()

    def _joints(self):
        H, marks = self.H, {d: self.local(m) for d, m in self.marks.items()}
        across = self.skin[(abs(self.skin[:, 2]-.43*H) < .03*H) & (self.skin[:, 0] < .2*H), 0]
        self.W = np.ptp(across)
        joints = {}
        for digit in FINGERS:
            first, second = marks[digit][:2]
            away = (first-second)/np.linalg.norm(first-second)
            point = first.copy()
            for _ in range(8):
                # Walk back along the finger to the measured distance, then
                # set the depth from the skin over the knuckle.
                reach = np.sqrt((KNUCKLE[digit]*H)**2-point[0]**2-point[1]**2)
                point = np.array([first[0]+away[0]*(reach-first[2])/away[2]+WIDE[digit]*self.W, point[1], reach])
                point[1] = self.back(point[0], point[2])+DEPTH[digit]*H
            if digit == 'middle':
                # The hand axis runs through this joint.
                point = np.array([0, 0, KNUCKLE[digit]*H])
            joints[digit+'_01'] = point
        for digit in CUPPED:
            ray = np.array(RAY[digit])*[self.W, H, H]
            head = joints[digit+'_01']
            joints[digit+'_metacarpal'] = head+(ray-head)/np.linalg.norm(ray-head)*METACARPAL[digit]*H
        joints['thumb_01'] = np.array(THUMB_BASE)*[self.W, H, H]
        joints['thumb_02'] = marks['thumb'][1]
        for digit in DIGITS:
            joints[digit+'_03'] = marks[digit][2]
            joints[digit+'_tip'] = marks[digit][3]
            if digit != 'thumb':
                joints[digit+'_02'] = marks[digit][1]
        return joints

    def nail(self, digit):
        """Outward normal of the nail and the vertices of its plate."""
        ids = self.source.groups['fingernails']
        tip, base = self.marks[digit][3], self.marks[digit][2]
        ids = ids[np.linalg.norm(self.rest[ids]-.5*(tip+base), axis=1) < .11*self.H]
        centre = self.rest[ids].mean(axis=0)
        normal = np.linalg.svd(self.rest[ids]-centre, full_matrices=False)[2][2]
        return self.axes.T @ (normal*np.sign(normal @ (centre-.5*(tip+base)))), ids

    def flexion(self):
        """For each digit, the direction its pad faces. Fingers bend in the plane
        of the ray and the palm normal, so the curled tips converge on the wrist."""
        result = {}
        for digit in DIGITS:
            along = self.joints[digit+'_tip']-self.joints[digit+('_02' if digit == 'thumb' else '_01')]
            along /= np.linalg.norm(along)
            pad = -self.nail(digit)[0] if digit == 'thumb' else np.array([0., 1, 0])
            pad -= (pad @ along)*along
            result[digit] = pad/np.linalg.norm(pad)
        return result


def sculpt(source, rest):
    """Shape the pads of the palm and the folds round the nails, and round the
    corner between the thumb and the wrist. Heights are in reference mm along the skin normal."""
    skin = rest[source.body]
    triangles = np.array([(face[0], a, b) for face in source.faces for a, b in zip(face[1:], face[2:])])
    a, b, c = skin[triangles].transpose(1, 0, 2)
    normals = np.zeros_like(skin)
    np.add.at(normals, triangles.ravel(), np.repeat(np.cross(b-a, c-a), 3, axis=0))
    normals /= np.linalg.norm(normals, axis=1, keepdims=True).clip(1e-12)
    i, j = np.concatenate((source.edges, source.edges[:, ::-1])).T
    for side in 'lr':
        hand = Hand(source, rest, side)
        size, ids = hand.H/187.6, hand.near
        p = hand.skin/size
        J = {name: point/size for name, point in hand.joints.items()}
        palmar = smooth(.15, .7, (normals[ids] @ hand.axes)[:, 1])

        def mound(x, z, wide, long, turn=0):
            dx, dz = p[:, 0]-x, p[:, 2]-z
            c, s = np.cos(turn), np.sin(turn)
            return np.exp(-((dx*c+dz*s)/wide)**2-((dz*c-dx*s)/long)**2)

        base, knuckle = J['thumb_01'], J['thumb_02']
        middle = .55*base+.45*knuckle
        lean = -np.arctan2(knuckle[0]-base[0], knuckle[2]-base[2])
        height = 1.5*mound(middle[0]-3, middle[2], 12, 21, lean)
        height += 1.8*mound(J['pinky_01'][0]+4, 34, 9, 23)
        height -= 1.7*mound(.3*J['pinky_01'][0]+2, 47, 8, 19, .2)
        for one, two in zip(FINGERS, FINGERS[1:]):
            # The skin bulges between the heads of the metacarpals.
            between = .5*(J[one+'_01']+J[two+'_01'])
            height += .8*mound(between[0], between[2]+5, 5, 7)
        for digit in FINGERS:
            for start, end, rise in (('_01', '_02', .5), ('_02', '_03', .6)):
                axis = J[digit+end]-J[digit+start]
                length = np.linalg.norm(axis)
                along = (p-J[digit+start]) @ axis/length
                away = np.linalg.norm(p-J[digit+start]-np.outer(along, axis/length), axis=1)
                height += rise*np.exp(-((along/length-(.72 if start == '_01' else .5))/.2)**2)*(away < 13)
        height *= palmar
        # The heads of the two forearm bones, and the tendons in front of the wrist.
        out = normals[ids] @ hand.axes
        ulna = np.array([-.34*hand.W/size, 0, -17])
        height += 2.6*np.exp(-((p[:, 0]-ulna[0])/8)**2-((p[:, 2]-ulna[2])/10)**2)*smooth(-.1, -.7, out[:, 1])
        height += 1.2*np.exp(-((p[:, 2]+6)/9)**2)*smooth(.35, .9, out[:, 0])
        rest[source.body[ids]] += normals[ids]*(height*size)[:, None]

        # The outline from the wrist to the thumb, as a fillet.
        corner = np.zeros(len(skin))
        radial = smooth(.08, .3, p[:, 0]/(hand.W/size))
        corner[ids] = radial*np.exp(-(((p[:, 2]-7)/17)**2))*(np.abs(p[:, 1]) < 30)
        active = corner[i] > .02
        a, b = i[active], j[active]
        degree = np.bincount(a, minlength=len(skin)).clip(1)
        skin = rest[source.body]
        for step in range(24):
            # Alternate signs keep the volume of the wrist. Taubin 1995.
            delta = np.zeros_like(skin)
            np.add.at(delta, a, skin[b]-skin[a])
            skin = skin+delta*((.6 if step % 2 == 0 else -.42)*corner/degree)[:, None]
        rest[source.body] = skin
    nail_folds(source, rest)


def nail_folds(source, rest):
    """The plates of the source lie in deep sockets. Bring each nail bed level
    with the back of the finger, and end the skin in a low, round fold nearly a
    millimetre above it. Heights are in reference mm."""
    for side in 'lr':
        hand = Hand(source, rest, side)
        size = hand.H/187.6
        for digit in DIGITS:
            normal, plate = hand.nail(digit)
            tip, base = hand.marks[digit][3], hand.marks[digit][2]
            y = (tip-base)/np.linalg.norm(tip-base)
            z = hand.axes @ normal
            z -= (z @ y)*y
            z /= np.linalg.norm(z)
            p = (rest[source.body]-base) @ np.stack([np.cross(y, z), y, z], axis=1)/size
            nail = np.isin(source.body, plate)
            centre, half = .5*(p[nail, 0].min()+p[nail, 0].max()), .5*np.ptp(p[nail, 0])
            root, long = p[nail, 1].min(), np.ptp(p[nail, 1])
            u, v = (p[:, 0]-centre)/half, (p[:, 1]-root)/long
            back = (np.linalg.norm(p-[centre, root, 0], axis=1) < 26) & (p[:, 2] > 0)
            # One smooth surface through the back of the finger and the front of the plate.
            reach = 9 if digit == 'thumb' else 6
            sound = back & (abs(u) < 1.3) & np.where(nail, v > .3, (p[:, 1] < root-reach) & (p[:, 1] > root-reach-9))
            power = lambda u, v: np.stack([np.ones_like(u), u, v, u*u, u*v, v*v, u*u*v, v**3], axis=1)
            A = power(u[sound], v[sound])
            level = power(u, v) @ np.linalg.solve(A.T @ A+1e-2*np.eye(8), A.T @ p[sound, 2])
            # Distance outside the outline of the plate, which is oval at the root.
            line = root+.35*half*np.clip(abs(u), 0, 1)**2
            behind, beside = np.maximum(0, line-p[:, 1]), np.maximum(0, abs(u)-1)*half
            out = np.hypot(behind, beside)
            fold = (1-.4*smooth(0, .5, v))*(1-smooth(.5, 1, v))*(1-smooth(1, 6, out))
            share = (1-smooth(reach, reach+4, behind))*(1-smooth(1.5, 4, beside))*(1-smooth(.85, 1.05, v))
            share = np.where(nail, 1-smooth(.35, .8, v), share)*back
            rise = np.where(nail, level-.7*(1-smooth(0, .7, v)), level+.2*fold)-p[:, 2]
            rest[source.body] += np.outer(rise*share*size, z)
            # The wall behind the root leans over the plate in places. Set it back.
            rim = np.flatnonzero(nail & (v < .3))
            rim = rim[np.argsort(p[rim, 0])]
            clear = np.interp(p[:, 0], p[rim, 0], p[rim, 1])-p[:, 1]
            lean = np.where(back & ~nail & (abs(u) < 1.05) & (clear > -1.2) & (v < .4), np.maximum(0, .5-clear), 0)
            rest[source.body] -= np.outer(lean*size, y)


def joints(source, rest, result):
    """Replace the hand joints of the rig and add the two moving metacarpals."""
    for side in 'lr':
        hand = Hand(source, rest, side)
        place = {name: hand.world(point) for name, point in hand.joints.items()}
        pads = hand.flexion()
        for digit in DIGITS:
            pad = hand.axes @ pads[digit]
            names = [digit+'_0'+k for k in '123']
            if digit in CUPPED:
                names.insert(0, digit+'_metacarpal')
            parent = 'hand_'+side
            for name, end in zip(names, [*names[1:], digit+'_tip']):
                result[name+'_'+side] = dict(head=place[name], tail=place[end], roll=0, pad=pad, parent=parent)
                parent = name+'_'+side
    return result


def anchors(source, rest, joints):
    """Every hand joint moves with the skin and joint markers around it."""
    points = np.concatenate([source.body, *(source.groups[g] for g in source.groups if g.startswith('joint-') and ('finger' in g or 'hand' in g))])
    result = {}
    for name, joint in joints.items():
        if 'pad' in joint:
            distance = np.linalg.norm(rest[points]-joint['head'], axis=1)
            weight = np.exp(-(distance/(.012*source.height/1.745))**2)
            keep = weight > weight.max()*1e-3
            result[name] = points[keep], weight[keep]/weight[keep].sum()
    return result


def weights(source, rest, w, column, broad=False):
    """Rebuild the share of every hand vertex that does not belong to the forearm.
    With `broad` the skin gives way to the root of the thumb over its whole ball,
    as on the adults."""
    for side in 'lr':
        hand = Hand(source, rest, side)
        J, size, ids = hand.joints, hand.H/187.6, hand.near
        p = hand.skin/size
        J = {name: point/size for name, point in J.items()}
        old = {d: w[ids][:, [column[f'{d}_0{k}_{side}'] for k in (1, 2, 3)]].sum(axis=1) for d in DIGITS}
        total = w[ids, column['hand_'+side]]+sum(old.values())
        chosen = total > 1e-6
        out = np.zeros((len(ids), w.shape[1]))
        pads = hand.flexion()
        W, H = hand.W/size, 187.6

        def along(a, b, tail=False):
            """Distance along a segment from a, and distance from it."""
            axis = b-a
            length = np.linalg.norm(axis)
            t = (p-a) @ axis/length
            nearest = np.clip(t, None if tail else 0, length)
            return t, np.linalg.norm(p-a-np.outer(nearest, axis/length), axis=1)

        def bend(joint, before, after, pad, dorsal, palmar):
            """0 to 1 across a joint. Each side of the digit has its own span,
            measured along the bisector so that both phalanges share it."""
            a = (joint-before)/np.linalg.norm(joint-before)
            b = (after-joint)/np.linalg.norm(after-joint)
            axis = (a+b)/np.linalg.norm(a+b)
            s = (p-joint) @ axis
            across = (p-joint)-np.outer(s, axis)
            side_ = across @ pad/np.linalg.norm(across, axis=1).clip(1e-6)
            t = .5+.5*side_
            t = t*t*(3-2*t)
            lo, hi = (dorsal[i]+(palmar[i]-dorsal[i])*t for i in (0, 1))
            return smooth(0, 1, (s-lo)/(hi-lo))

        def hinge(value, amount, helper=None):
            """Share out an amount between two joints and the half rotation.
            A plain blend loses 3 to 4 mm at a clenched knuckle or middle
            joint, and about 1 mm at the others, which go without a helper."""
            if not helper:
                return amount*(1-value), amount*value
            out[:, column[helper+'_'+side]] += amount*(1-abs(2*value-1))
            return amount*np.maximum(0, 1-2*value), amount*np.maximum(0, 2*value-1)

        # Which digit each vertex belongs to.
        rays = {d: np.array(RAY[d])*[W, H, H] for d in FINGERS}
        distance = {}
        for d in FINGERS:
            chain = [rays[d], J[d+'_01'], J[d+'_02'], J[d+'_03'], J[d+'_tip']]
            distance[d] = np.min([along(a, b)[1] for a, b in zip(chain, chain[1:])], axis=0)
        square = np.stack([distance[d]**2 for d in FINGERS])
        belongs = np.exp(-(square-square.min(axis=0))/90)
        belongs /= belongs.sum(axis=0)
        free = np.stack([old[d] for d in FINGERS])
        loose = free.sum(axis=0)
        fraction = smooth(.35, .95, loose/total.clip(1e-9))
        belongs = belongs*(1-fraction)+free/loose.clip(1e-9)*fraction
        belongs /= belongs.sum(axis=0).clip(1e-9)

        # The thumb takes the ball of the palm with it. The web to the index
        # finger stretches between both.
        chain = [J['thumb_01'], J['thumb_02'], J['thumb_03'], J['thumb_tip']]
        thumb = np.min([along(a, b)[1] for a, b in zip(chain, chain[1:])], axis=0)
        palm = np.min([np.minimum(distance[d], along(rays[d], J[d+'_01'], True)[1]) for d in FINGERS], axis=0)
        ball = np.clip((palm/(palm+thumb).clip(1e-6)-.26)/.44, 0, 1)
        beyond = smooth(-4, 14, along(J['thumb_02'], J['thumb_03'], True)[0])
        ball = np.maximum(ball, smooth(.5, .98, old['thumb']/total.clip(1e-9))*beyond)
        ball *= 1-fraction*(loose > old['thumb'])

        # Opposed, the root of the thumb turns by more than 40 degrees. In a short
        # span that leaves a shelf over the wrist.
        spans = ((-16, 16), (-28, 36)) if broad else ((-7, 9), (-12, 16))
        value = bend(J['thumb_01'], 2*J['thumb_01']-J['thumb_02'], J['thumb_02'], pads['thumb'], *spans)
        base, metacarpal = hinge(value, ball)
        if broad:
            # Both shares have corners where one bone or finger comes nearer than
            # the next. They would show as streaks over the web.
            place = np.full(len(source.body), -1)
            place[ids] = np.arange(len(ids))
            i, j = place[np.concatenate((source.edges, source.edges[:, ::-1])).T]
            near = (i >= 0) & (j >= 0)
            i, j = i[near], j[near]
            shares = np.stack([ball, metacarpal], axis=1)
            degree = np.bincount(i, minlength=len(ids)).clip(1)[:, None]
            for _ in range(10):
                around = np.zeros_like(shares)
                np.add.at(around, i, shares[j])
                shares += .5*(around/degree-shares)
            ball, metacarpal = shares.T
            base = ball-metacarpal
        rest_share = 1-ball
        out[:, column['hand_'+side]] += base
        value = bend(J['thumb_02'], J['thumb_01'], J['thumb_03'], pads['thumb'], (-9, 8), (-11, 12))
        metacarpal, proximal = hinge(value, metacarpal)
        value = bend(J['thumb_03'], J['thumb_02'], J['thumb_tip'], pads['thumb'], (-8, 7), (-10, 9))
        proximal, distal = hinge(value, proximal)
        for name, part in (('thumb_01', metacarpal), ('thumb_02', proximal), ('thumb_03', distal)):
            out[:, column[name+'_'+side]] += part

        for d, share in zip(FINGERS, belongs):
            amount = share*rest_share
            # On the palm side the skin folds at the joint. Further out it keeps
            # the root of the finger full. The index finger shows its whole side,
            # where a short fold would turn the skin over beside the thumb.
            palmar = (-14, 22)
            if d == 'index':
                palmar = (-12, 18)
                if broad:
                    aside = np.cross(J[d+'_02']-J[d+'_01'], pads[d])
                    aside *= np.sign(aside @ (J['thumb_02']-J[d+'_01']))/np.linalg.norm(aside)
                    beside = smooth(0, 7, (p-J[d+'_01']) @ aside)
                    palmar = (-12-2*beside, 18+8*beside)
            value = bend(J[d+'_01'], rays[d], J[d+'_02'], pads[d], (-19, 18), palmar)
            base, proximal = hinge(value, amount, d+'_01_half')
            if d in CUPPED:
                t, _ = along(J[d+'_metacarpal'], J[d+'_01'])
                carried = smooth(-2, 30, t)
                out[:, column[f'{d}_metacarpal_{side}']] += base*carried
                base = base*(1-carried)
            out[:, column['hand_'+side]] += base
            value = bend(J[d+'_02'], J[d+'_01'], J[d+'_03'], pads[d], (-11, 11), (-11, 11))
            proximal, middle = hinge(value, proximal, d+'_02_half')
            value = bend(J[d+'_03'], J[d+'_02'], J[d+'_tip'], pads[d], (-7, 6), (-9, 8))
            middle, distal = hinge(value, middle)
            # The flesh on the palm side of the first link, which has to go
            # somewhere when the finger folds onto it.
            axis = J[d+'_02']-J[d+'_01']
            length = np.linalg.norm(axis)
            t = (p-J[d+'_01']) @ axis/length
            flesh = proximal*np.exp(-((t/length-.46)/.38)**4)*smooth(1, 7, (p-J[d+'_01']) @ pads[d])
            out[:, column[d+'_01_pad_'+side]] += flesh
            proximal = proximal-flesh
            for name, part in (('_01', proximal), ('_02', middle), ('_03', distal)):
                out[:, column[d+name+'_'+side]] += part

        whole = [column['hand_'+side], *(column[name] for name in column if name.endswith('_'+side) and name.startswith(DIGITS))]
        ids, out = ids[chosen], out[chosen]*total[chosen, None]
        w[np.ix_(ids, whole)] = 0
        w[ids] += out
