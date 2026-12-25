"""Clothes of an infant, drawn from survey girths plus the ease of the garment.

They are the body of the figure: an outer surface from the collar to the toes
with nothing underneath. A sleepsuit and a snowsuit are one closed piece, a
swaddle wraps the arms and legs in one cocoon, and a knitted cap fits the head.
"""
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from ..child.cloth import Surface, Trunk, Tube, graph_distance, join, lerp, noise, normals, shirt, trousers, unit
from ..child.outfits import Tailor
from ..source import smooth

SLOTS = ('main', 'trim', 'cap')
OUTFITS = ('sleepsuit', 'snowsuit', 'swaddle')
COLUMNS = 72
WRAP = {1: .0055, -1: .0021}     # how far the outer and the inner layer of a swaddle stand off it, in metres
ROUND = .042                    # height of the round end of a swaddle


class BabyTailor(Tailor):
    """Cuts for an infant. The size unit `k` is that of the child clothes."""

    def collar_height(self):
        return self.h['notch']+.0105

    def sections(self, ease, flare=None):
        """A round belly, and a seat that narrows into the legs."""
        shape = super().sections(ease, flare)
        shape.a[0], shape.b[0], shape.z[0] = .80*shape.a[0], .60*shape.b[0], shape.z[0]-.016
        shape.b[1] -= .0040
        shape.y[1] -= .0050
        shape.b[2] += .0050
        shape.y[2] -= .0035
        return shape

    def make(self, outfit):
        self.parts = []
        getattr(self, outfit)()
        return self.merged()

    def seated(self, points, *_):
        return np.zeros_like(points)

    # --- One piece ------------------------------------------------------------

    def foot_line(self, side):
        """Heel, ball and toe of a soft bootee."""
        ankle, ball, long = self.j['foot_'+side], self.j['ball_'+side], self.d['footLength']
        ahead = unit((ball-ankle)*[1, 1, 0])
        level = .0235
        heel = ankle*[1, 1, 0]-ahead*.11*long+[0, 0, level]
        return heel, ankle*[1, 1, 0]+ahead*.62*long+[0, 0, level-.002]

    def footed_leg(self, side, ease, nappy=0.):
        """Tubes of a leg down to the toes, and of the foot alone from heel to toe.
        A nappy fills the top of the leg."""
        d = self.d
        a, b, c = (self.j[n+side] for n in ('thigh_', 'calf_', 'foot_'))
        heel, toe = self.foot_line(side)
        thigh, calf, ankle = (d[n+'Circumference']/(2*np.pi) for n in ('thigh', 'calf', 'ankle'))
        half = .5*d['footBreadth']+ease[2]
        instep = c+[0, 0, .006]
        line = np.array([a, b, instep, toe])
        ends = np.concatenate(([0], np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))))
        knee, low = ends[1:3]/ends[-1]
        room = .5*d['hipBreadth']-abs(a[0])
        leg = Tube(line, [(0, room+ease[0]+.45*nappy, .98*thigh+ease[0]+.60*nappy), (.55*knee, .92*thigh+ease[0]+.10*nappy, .95*thigh+ease[0]+.15*nappy), (knee, .98*calf+ease[1], 1.02*calf+ease[1]),
                          (lerp(knee, low, .4), calf+ease[1], calf+ease[1]), (low-.03, 1.02*ankle+ease[2], 1.02*ankle+ease[2]),
                          (lerp(low, 1, .5), .95*half, .018+.6*ease[2]), (1, .84*half, .0145+.6*ease[2])])
        foot = Tube([heel, toe], [(0, .80*half, .0185+.6*ease[2]), (.6, half, .0195+.6*ease[2]), (1, .86*half, .0165+.6*ease[2])], front=(0, 0, 1))
        return leg, foot

    def suit(self, *, trunk, sleeve, leg, seed, rows, leg_rows, gap, collar, quilt=0., fold=1., nappy=0.):
        """A one-piece suit with feet, from the collar to the toes. Eases are in metres."""
        k, h = self.size, self.h
        body = self.sections(trunk)
        # The bulk of a nappy: most of it under the seat, less at the sides and the belly.
        body.a[:3] += nappy*np.array([.60, .45, .05])
        body.b[:3] += nappy*np.array([1.20, 1.05, .40])
        body.y[:3] += nappy*np.array([.25, .20, .10])
        body.z[0] -= .5*nappy
        waist = h['hip']+.030
        tubes = {x: self.sleeve(x, sleeve, end=-.009) for x in 'lr'}
        legs = {x: self.footed_leg(x, leg, nappy) for x in 'lr'}
        s = shirt(dict(trunk=body, sleeves=tubes, hem=waist, armpit=h['armpit']-.004, tip=h['tip']+.008*k, neck=self.neckline(gap, .008, .003)),
                  columns=COLUMNS, rows=rows, arm=6, sleeve_rows=36)
        lower = trousers(dict(trunk=body, legs={x: tube for x, (tube, _) in legs.items()}, waist=waist, crotch=h['crotch']-.004-.5*nappy, rise=.020, start=.10),
                         columns=COLUMNS, top=9, leg_rows=leg_rows)
        self.sew(s, lower)
        for x in 'lr':
            self.close(s, s.rings['toe_'+x])
        s.fixed = {int(i) for name in ('neck', 'cuff_l', 'cuff_r') for i in s.rings[name]}
        low = [join(list(pair), .012) for pair in legs.values()]
        shoulders = join([body, self.yoke('l', sleeve[0]), self.yoke('r', sleeve[0])], .030*k)
        s.settle(join([shoulders, tubes['l'], tubes['r'], join(low, .008)], .026), 46)
        p = np.array(s.p)
        for x in 'lr':
            away, height = graph_distance(p, s.edges(), s.rings['armhole_'+x]), p[:, 2]-self.j['upperarm_'+x][2]
            s.relax(smooth(.07*k, .025*k, away)*smooth(-.03*k, .015*k, height), passes=24)
        s.relax(np.where(s.field('leg') > 0, 0, smooth(1-14/sum(rows), 1-5/sum(rows), s.field('v'))))
        p = np.array(s.p)
        n = normals(p, s.quads)
        arm, side, down, half = s.field('s'), s.field('side'), s.field('leg'), s.field('legside')
        trunk_only = (side == 0) & (down == 0)
        full = fold*.0010*noise(p*[1, .7, .4], seed, .050)
        # Its waistband shows through the jersey.
        full += trunk_only*.14*nappy*smooth(h['hip']+.048, h['hip']+.038, p[:, 2])
        if quilt:
            # Padded channels run round the trunk, the sleeves and the legs. They end at the seams.
            seam = smooth(0, .018, graph_distance(p, s.edges(), [*s.rings['armhole_l'], *s.rings['armhole_r']]))
            puff = lambda at, pitch: abs(np.sin(np.pi*at/pitch))**.6-.55
            full += trunk_only*seam*smooth(h['crotch']+.012, h['hip']+.012, p[:, 2])*quilt*puff(p[:, 2]-waist, .031)
        for x, sign in (('l', 1), ('r', -1)):
            sleeve_on, leg_on = side*sign > 0, half*sign > 0
            if quilt:
                full += sleeve_on*smooth(.02, .12, arm)*smooth(1, .93, arm)*quilt*puff(arm*tubes[x].start[-1], .029)
                full += leg_on*smooth(.08, .20, down)*smooth(.76, .70, down)*quilt*puff(down*legs[x][0].start[-1], .031)
                continue
            full += sleeve_on*self.creases(p, tubes[x], .52, .17, .0016*fold, seed+18+sign)
            full += sleeve_on*self.creases(p, tubes[x], .86, .12, .0017*fold, seed+28+sign, around=True)
            full += leg_on*smooth(.05, .2, down)*self.creases(p, legs[x][0], .42, .12, .0023*fold, seed+38+sign)
            # The jersey bunches at the hip and over the ankle.
            full += leg_on*smooth(.02, .10, down)*self.creases(p, legs[x][0], .14, .07, .0019*fold, seed+58+sign)
            full += leg_on*smooth(.05, .2, down)*self.creases(p, legs[x][0], .70, .08, .0021*fold, seed+48+sign, around=True)
        full[list(s.fixed)] = 0
        s.p = list(p+n*full[:, None])
        for x in 'lr':
            self.rib(s, 'cuff_'+x, .0165, inwards=.0024, slot='trim')
        self.rib(s, 'neck', collar, inwards=.0022, slot='trim')
        weights = self.suit_weights(s)
        self.add(s, 'main', weights)
        return s, weights

    @staticmethod
    def sew(s, lower):
        """Join trousers to the hem of a shirt, vertex to vertex."""
        waist, hem = [int(i) for i in lower.rings['waist']], [int(i) for i in s.rings['hem']]
        place, start = dict(zip(waist, hem)), len(s.p)
        for i in range(len(lower.p)):
            if i not in place:
                place[i] = start
                start += 1
        rest = [i for i in range(len(lower.p)) if i not in set(waist)]
        s.p.extend(lower.p[i] for i in rest)
        for old, new in (('s', 'leg'), ('side', 'legside')):
            s.fields[new] = {place[i]: v for i, v in lower.fields.get(old, {}).items()}
        for quad, slot, cell in zip(lower.quads, lower.slots, lower.cells):
            s.quad(*(place[i] for i in quad), slot, cell)
        for name, (rows, middle) in lower.panels.items():
            s.panels[name] = [[place[int(i)] for i in row] for row in rows], middle
        s.rings.update({'toe_'+x: [place[int(i)] for i in lower.rings['cuff_'+x]] for x in 'lr'})

    def close(self, s, ring, rounds=5):
        """Close the end of a tube with a few rings and a middle point."""
        edge = np.array(s.p)[ring]
        middle, flip = edge.mean(axis=0), self.outward(s, None, ring)
        fields = {name: s.field(name)[ring] for name in ('leg', 'legside')}
        previous = ring
        for t in np.linspace(1, 0, rounds+1)[1:-1]:
            new = s.add(middle+(edge-middle)*t, **fields)
            s.strip(previous, new, flip=not flip)
            previous = new
        tip = s.add(middle, **{name: value[0] for name, value in fields.items()})[0]
        for a, b in zip(previous, np.roll(previous, -1)):
            s.quad(*((a, b, tip, tip) if flip else (b, a, tip, tip)))

    @staticmethod
    def outward(s, ring, ids=None):
        """Which way round a strip runs, so that all quads face out."""
        ids = s.rings[ring] if ids is None else ids
        a, b = int(ids[0]), int(ids[1])
        for q in s.quads:
            if a in q and b in q:
                return (q.index(b)-q.index(a)) % 4 != 1
        return True

    def suit_weights(self, s):
        weights, p = self.top_weights(s), np.array(s.p)
        for side, sign in (('l', 1), ('r', -1)):
            shin, ankle, ball = (self.j[n+side] for n in ('calf_', 'foot_', 'ball_'))
            ahead = unit((ball-ankle)*[1, 1, 0])
            foot = smooth(-.016, .014, (p-ankle) @ unit(unit(ankle-shin)+ahead))*(sign*p[:, 0] > 0)*(p[:, 2] < self.h['knee'])
            toe = smooth(-.008, .014, (p-ball) @ ahead)
            whole = weights['calf_'+side]
            weights['calf_'+side] = whole*(1-foot)
            weights['foot_'+side], weights['ball_'+side] = whole*foot*(1-toe), whole*foot*toe
        return weights

    # --- Garments -------------------------------------------------------------

    def sleepsuit(self):
        s, weights = self.suit(trunk=(.007, .0075, .004, .0035, (.002, .003), .0015), sleeve=(.0030, .0030, .0020), leg=(.0050, .0040, .0030),
                               seed=5, rows=(24, 11, 8), leg_rows=56, gap=.0022, collar=.0085, nappy=.010)
        # A narrow placket with press studs runs down from the collar.
        top = self.front(s, 0, self.h['notch']-.004)[0][2]
        z = np.linspace(top, self.h['hip']+.004, 44)
        self.cord(s, weights, np.column_stack((0*z, 0*z, z)), .0062, .0017, 'main')
        for z in np.linspace(top-.010, self.h['hip']+.012, 7):
            self.stud(s, weights, z, .0032)

    def snowsuit(self):
        s, weights = self.suit(trunk=(.016, .0165, .0145, .012, (.008, .010), .004), sleeve=(.0090, .0090, .0035), leg=(.0125, .0115, .0075),
                               seed=31, rows=(34, 12, 8), leg_rows=54, gap=.0040, collar=.0085, quilt=.0042, fold=.8)
        self.hood_rim(s)
        z = np.linspace(self.h['notch']-.014, self.h['hip'], 60)
        self.cord(s, weights, np.column_stack((0*z, 0*z, z)), .0042, .0024, 'trim')

    def hood_rim(self, s, around=72, section=14):
        """The padded hood lies back on the shoulders and its lined rim goes round the collar."""
        t = 2*np.pi*np.arange(around)/around
        back = .5-.5*np.cos(t)
        seam = self.neckline(.0045, .010, .001)(t)
        out = np.column_stack((np.sin(t), -np.cos(t), 0*t))
        for thick, tall, away, drop, slot in ((lerp(.0080, .0210, smooth(.2, .95, back)), lerp(.0072, .0170, smooth(.2, .95, back)), .55, .0055, 'main'),
                                              (lerp(.0040, .0048, back), lerp(.0044, .0050, back), .6, -.0005, 'trim')):
            middle = seam+out*(thick*away+.0010)[:, None]
            middle[:, 2] -= drop+.004*back
            hood, rows = Surface(), []
            for j in range(section):
                w = 2*np.pi*j/section
                ripple = 1+.05*noise(np.column_stack((np.cos(t), np.sin(t), 0*t+.3*np.cos(w))), 7, .8)
                ring = middle+out*(np.cos(w)*thick*ripple)[:, None]
                ring[:, 2] += np.sin(w)*tall*ripple-.45*np.maximum(0, np.cos(w))*thick
                rows.append(hood.add(ring))
            for a, b in zip(rows, [*rows[1:], rows[0]]):
                hood.strip(a, b, slot, flip=False, panel='hood', middle=around//2)
            self.add(hood, slot, self.torso(np.array(hood.p)))

    def front(self, s, x, z):
        """Point, normal and nearest vertex of the front of a garment."""
        p, quads = np.array(s.p), [list(dict.fromkeys(q)) for q in s.quads]
        tree = BVHTree.FromPolygons([Vector(v) for v in p], quads)
        point, normal, face, _ = tree.ray_cast(Vector((x, -.5, z)), Vector((0, 1, 0)))
        point, normal = np.array(point), np.array(normal)
        near = quads[face]
        return point, normal*np.sign(-normal[1]), near[int(np.linalg.norm(p[near]-point, axis=1).argmin())]

    def stud(self, s, weights, z, radius, around=12):
        """A flat round press stud on the placket."""
        point, normal, nearest = self.front(s, 0, z)
        point = point+normal*.0033
        across = unit(np.cross(normal, [0, 0, 1.]))
        up = np.cross(across, normal)
        t = 2*np.pi*np.arange(around)/around
        ring = np.outer(np.cos(t), across)+np.outer(np.sin(t), up)
        dome, rows = Surface(), []
        for r, h in ((1, -.0008), (1, .0004), (.86, .0009), (.45, .0011)):
            rows.append(dome.add(point+ring*radius*r+normal*h))
        for a, b in zip(rows, rows[1:]):
            dome.strip(a, b, 'trim', flip=False)
        tip = dome.add(point+normal*.0011)[0]
        for a, b in zip(rows[-1], np.roll(rows[-1], -1)):
            dome.quad(a, b, tip, tip, 'trim')
        if (normals(np.array(dome.p), dome.quads)[tip] @ normal) < 0:
            dome.quads = [q[::-1] for q in dome.quads]
        self.add(dome, 'trim', {name: np.repeat(np.asarray(value)[nearest], len(dome.p)) for name, value in weights.items()})

    # --- Swaddle --------------------------------------------------------------

    def cocoon(self):
        """Sections of the wrap: over folded arms at the chest, wide where the hips and
        knees lie open, and gathered in below the feet."""
        d, h = self.d, self.h
        chest, hip = .5*d['chestBreadth'], .5*d['hipBreadth']
        deep = .5*d['chestDepth']
        top, (y, wide, back) = self.collar_height(), self.neck_section(self.collar_height())
        return Trunk([
            (0, .036, .034, -.012), (ROUND, .053, .048, -.015), (.088, .068, .058, -.018), (h['knee']-.004, .080, .066, -.020),
            (.180, hip+.0165, deep+.013, -.018), (.225, hip+.0175, deep+.014, -.015), (h['hip']+.012, hip+.016, deep+.013, -.013),
            (h['waist'], hip+.015, deep+.010, -.013), (h['armpit']-.022, chest+.020, deep+.011, -.014), (h['armpit']+.014, chest+.018, deep+.008, -.012), (h['shoulder']+.001, chest+.004, deep-.003, -.007),
            (h['tip']+.0010, lerp(chest, wide, .52), lerp(deep, back, .55), -.002+.4*y), (top-.0060, wide+.0080, back+.0080, y), (top+.02, wide+.0065, back+.0065, y)], square=2.15)

    def swaddle(self, columns=112):
        shape, top = self.cocoon(), self.collar_height()
        # Heights with even steps along the outline.
        fine = np.linspace(ROUND, top-.0060, 900)
        wide = shape.at(fine)[0]
        along = np.concatenate(([0], np.cumsum(np.hypot(np.diff(fine), np.diff(wide)))))
        z = np.interp(np.linspace(0, along[-1], 100), along, fine)
        angle = 2*np.pi*np.arange(columns)/columns

        def pull(turn, level, at, height, folds, reach):
            """Folds that run out from the place where the cloth is held."""
            round_ = np.mod(turn-at+np.pi, 2*np.pi)-np.pi
            across, up = .078*round_, level-height
            far = np.hypot(across, up)
            phase = folds*np.arctan2(up, across)+1.2*noise(np.column_stack((across, up, 0*up))/.06, folds, 1.6)
            return (1.5*np.abs(np.sin(.5*phase))**.8-1)*smooth(.012, .055, far)*np.exp(-far/reach)*smooth(np.pi, 2.2, abs(round_))

        def bent(turn, level):
            """Both knees push the cloth out in front."""
            apart = lambda at: np.mod(turn-at+np.pi, 2*np.pi)-np.pi
            return sum(np.exp(-(apart(at)/.42)**2) for at in (-.62, .62))*np.exp(-((level-self.h['knee']-.012)/.036)**2)

        def cloth(turn, level, lift=0.):
            """Points of the wrap at these angles and heights, `lift` metres off it."""
            a, b, y = shape.at(level)
            c, s = np.sin(turn), -np.cos(turn)
            r = (np.abs(c/a)**shape.n+np.abs(s/b)**shape.n)**(-1/shape.n)
            # The cloth pulls in long soft folds from the tuck at the hip and from the shoulder.
            calm = smooth(top-.004, top-.030, level)
            ring = np.column_stack((np.cos(turn), np.sin(turn), level/.09))
            wave = np.sin(68*level+4.2*np.sin(turn-.4)+1.6*noise(ring, 3, 2.6))
            lift = lift+calm*(.0011*noise(ring*[1, 1, .8], 9, 1.3)+.0009*wave*(.4+.6*np.cos(turn-.3)**2)*smooth(.03, .10, level))
            lift = lift+calm*(.0030*pull(turn, level, np.radians(-104), self.h['hip']-.012, 13, .10)+.0019*pull(turn, level, np.radians(66), top-.035, 11, .06))
            lift = lift+.0050*bent(turn, level)
            # Below the feet it is gathered, and the end is folded up over the front.
            lift = lift+.0021*smooth(.110, .035, level)*np.sin(9*turn+1.5*np.sin(2*turn))
            lift = lift+.0024*smooth(-.0035, .0035, .074+.020*np.sin(turn+.5)-level)*smooth(-.35, .25, np.cos(turn))
            dip = .0098*(.5+.5*np.cos(turn))**1.4*smooth(top-.045, top-.008, level)
            return np.column_stack((c*(r+lift), y+s*(r+lift), level-dip))

        s = Surface()
        rows = []
        for i, q in enumerate(np.linspace(.12, 1, 9)[:-1]):
            # The end below the feet is round.
            level = ROUND*(1-np.cos(.5*np.pi*q))
            ring = cloth(angle, np.full(columns, level))
            middle = ring.mean(axis=0)
            ring = middle+(ring-middle)*np.sin(.5*np.pi*q)
            ring[:, 2] = level
            rows.append(s.add(ring))
        rows += [s.add(cloth(angle, np.full(columns, level))) for level in z]
        # Under the roll at the neck the cloth turns in, so no gap opens below it.
        edge = np.array(s.p)[rows[-1]]
        middle = edge.mean(axis=0)*[1, 1, 0]
        rows += [s.add(middle+(edge-middle)*[grow, grow, 1]+[0, 0, up]) for grow, up in ((.97, .0014), (.90, .0022), (.80, .0024))]
        for a, b in zip(rows, rows[1:]):
            s.strip(a, b, 'main', panel='wrap', middle=0)
        tip = s.add(np.array(s.p)[rows[0]].mean(axis=0)-[0, 0, .0004])[0]
        for a, b in zip(rows[0], np.roll(rows[0], -1)):
            s.quad(b, a, tip, tip, 'main')
        lowest = min(v[2] for v in s.p)
        self.add(s, 'main', self.cocoon_weights(np.array(s.p)))
        self.flap(cloth, top-.0120)
        self.rim(top)
        for part in self.parts:
            part['p'][:, 2] -= min(0, lowest)*smooth(.06, 0, part['p'][:, 2])

    @staticmethod
    def hem(turn, sign):
        """Height of the upper edge of a layer: from one shoulder down across the
        chest to the other hip, as a share of the way."""
        return smooth(-.02, 1, np.clip((np.radians(62)-sign*turn)/np.radians(167), 0, 1))**1.35

    def layer(self, turn, level, sign, top, low):
        """How far one layer stands off the wrap, and its upper edge there."""
        edge = lerp(top, low, self.hem(turn, sign))
        thick = lerp(-.0014, WRAP[sign], smooth(top-.330, edge-.045, level))
        # It comes from behind one side and is tucked in behind the other.
        ends = smooth(np.radians(118), np.radians(86), sign*turn)*smooth(np.radians(-112), np.radians(-84), sign*turn)
        return (thick+.0014)*ends-.0014, edge

    def flap(self, cloth, top, across=80, down=40):
        """The two corners of the cloth cross over the chest and leave a V at the
        neck. The left one lies on top."""
        low = {1: self.h['hip']-.020, -1: self.h['hip']+.010}
        for sign in (-1, 1):
            s, rows = Surface(), []
            turn = np.radians(np.linspace(-112, 118, across))[::sign]*sign
            edge = self.layer(turn, np.full(across, top), sign, top, low[sign])[1]
            for v in np.linspace(0, 1, down):
                # More rows towards the edge, which ends in a soft roll.
                level = lerp(top-.330, edge, 1-(1-v)**1.4)
                lift = self.layer(turn, level, sign, top, low[sign])[0]
                shown = smooth(0, .0020, lift)
                lift = lift+.0010*shown*smooth(.86, .96, v)
                if sign < 0:
                    over, line = self.layer(turn, level, 1, top, low[1])
                    lift = np.where(level < line+.002, np.minimum(lift, over-.0014), lift)
                rows.append(s.add(cloth(turn, level, lift)))
            # The hem turns back under.
            for up, share in ((.0012, .75), (.0015, .25), (.0004, -.3)):
                rows.append(s.add(cloth(turn, level+up, np.where(lift > 0, lift*share, lift))))
            for i, (a, b) in enumerate(zip(rows, rows[1:])):
                for j in range(across-1):
                    s.quad(b[j], a[j], a[j+1], b[j+1], 'main', ('flap', i, j))
            s.panels['flap'] = [[int(v) for v in row] for row in rows], across//2
            self.add(s, 'main', self.cocoon_weights(np.array(s.p)))

    def rim(self, top, around=88, section=12):
        """The upper edge of the wrap, folded over loosely round the neck,
        with the ribbed collar of the vest inside it."""
        t = 2*np.pi*np.arange(around)/around
        seam = self.neckline(.0060, .008, -.0015)(t)
        out = np.column_stack((np.sin(t), -np.cos(t), 0*t))
        roll, rows = Surface(), []
        soft = 1+.16*noise(np.column_stack((np.cos(t), np.sin(t), 0*t)), 23, 1.1)
        for j in range(section):
            w = 2*np.pi*j/section
            ring = seam+out*((.0020+.0044*np.cos(w)-.0014*np.sin(w))*soft)[:, None]
            ring[:, 2] += (.0072*np.sin(w)-.0036*np.cos(w))*soft-.0068
            rows.append(roll.add(ring))
        for a, b in zip(rows, [*rows[1:], rows[0]]):
            roll.strip(a, b, 'main', panel='rim', middle=around//2)
        self.add(roll, 'main', self.torso(np.array(roll.p)))
        vest, rows = Surface(), []
        inner = self.neckline(.0016, .008, .003)(t)
        for grow, up in ((.0014, -.010), (.0014, .0028), (.0009, .0040), (0, .0043), (-.0006, .0036), (-.0008, -.004)):
            rows.append(vest.add(inner+out*grow+[0, 0, up]))
        for a, b in zip(rows, rows[1:]):
            vest.strip(a, b, 'trim', panel='vest', middle=around//2)
        self.add(vest, 'trim', self.torso(np.array(vest.p)))

    def cocoon_weights(self, p):
        """Both legs move the wrap together, with a wide soft middle."""
        out, z = self.torso(p), p[:, 2]
        below = smooth(self.h['hip']+.045, self.h['hip']-.045, z)
        knee = smooth(self.h['knee']+.032, self.h['knee']-.032, z)
        foot = smooth(self.h['ankle']+.022, self.h['ankle']-.012, z)
        for name in out:
            out[name] = out[name]*np.maximum(0, 1-2*below)
        half, full = 1-abs(2*below-1), np.maximum(0, 2*below-1)
        for side, share in (('l', smooth(-.045, .045, p[:, 0])), ('r', smooth(.045, -.045, p[:, 0]))):
            out['thigh_half_'+side] = half*share
            out['thigh_'+side] = full*share*np.maximum(0, 1-2*knee)
            out['calf_half_'+side] = full*share*(1-abs(2*knee-1))
            out['calf_'+side] = full*share*np.maximum(0, 2*knee-1)*(1-foot)
            out['foot_'+side] = full*share*np.maximum(0, 2*knee-1)*foot
        return out


# --- Cap ----------------------------------------------------------------------

def cap(skin, ears, eye, columns=128, crown=30):
    """A knitted cap over the measured head: points, quads and their charts.

    `skin` are points of the head, `ears` those of the ears and `eye` the height
    and depth of the eyes, all in metres.
    """
    turn = 2*np.pi*np.arange(columns)/columns
    top, lobe = skin[:, 2].max(), ears[:, 2].min()
    # The edge crosses the forehead over the brows and goes down behind the ears.
    behind = .5-.5*np.cos(turn)
    edge = lerp(eye[1]+.0275, lobe-.004, smooth(.10, .47, behind))
    centre = np.array([0, .5*(skin[:, 1].min()+skin[:, 1].max())+.004, lerp(edge.min(), top, .42)])
    way = np.column_stack((np.sin(turn), -np.cos(turn)))
    near = np.arctan2(skin[:, 0], -(skin[:, 1]-centre[1]))
    limit = np.interp(np.mod(near, 2*np.pi), np.append(turn, 2*np.pi), np.append(edge, edge[0]))
    under = skin[skin[:, 2] > limit-.006]-centre

    def reach(ways):
        """How far the taut knit lies from the centre: the hull of what is under it."""
        bm = bmesh.new()
        for point in under:
            bm.verts.new(point)
        bmesh.ops.convex_hull(bm, input=bm.verts)
        tree = BVHTree.FromBMesh(bm)
        bm.free()
        return np.array([tree.ray_cast(Vector((0, 0, 0)), Vector(w))[3] or np.nan for w in ways])

    s = Surface()
    rows, ways, floor = [], [], np.arcsin(np.clip((edge-centre[2])/.085, -.95, .95))
    for q in np.linspace(0, 1, crown+1)[:-1]:
        lift = lerp(floor, .5*np.pi, q)
        ways.append(np.column_stack((way*np.cos(lift)[:, None], np.sin(lift))))
    ways = np.array(ways)
    far = reach(ways.reshape(-1, 3)).reshape(crown, columns)
    for i in range(crown):
        ok = np.isfinite(far[i])
        far[i] = np.interp(np.arange(columns), np.flatnonzero(ok), far[i][ok], period=columns)
    # Near the edge the knit draws in to the skin, over the hollow of the temple.
    size = np.linalg.norm(under, axis=1)
    order = np.argsort(-(ways.reshape(-1, 3) @ (under/size[:, None]).T), axis=1)[:, :6]
    close = size[order].max(axis=1).reshape(crown, columns)
    hold = smooth(.34, .10, np.linspace(0, 1, crown))[:, None]
    far = lerp(far, np.minimum(far, close+.0012), hold)
    need = far.copy()
    for _ in range(14):
        grid = np.vstack((far[:1], far, far[-1:]))
        far = .4*far+.15*(grid[:-2]+grid[2:]+np.roll(far, 1, axis=1)+np.roll(far, -1, axis=1))
    far = np.maximum(far, need)+.0017
    q = np.linspace(0, 1, crown+1)[:-1]
    # The crown is loose. It sinks back a little and gathers towards its middle.
    slack = np.exp(-(np.arccos(np.clip(ways @ unit([0, .45, .90]), -1, 1))/.55)**2)
    gather = (.5+.5*np.cos(11*turn+.8*np.sin(2*turn)))*(smooth(.45, .80, q)*smooth(1, .90, q))[:, None]
    loose = 1+.5*noise(ways.reshape(-1, 3), 17, .9).reshape(crown, columns)
    far += .0055*slack*loose.clip(.3, 1.7)+.0013*gather
    rib = np.cos(32*turn)
    knit = .00035*rib*smooth(1, .75, q)[:, None]
    shell = centre+ways*(far+knit)[:, :, None]
    rows = [s.add(ring) for ring in shell]
    # The folded cuff: from the shell out, down over the edge and in again.
    base, height = shell[0], .021
    outer = np.column_stack((way, 0*turn))
    wall = np.array([np.interp(height*v, np.append(0, np.cumsum(np.linalg.norm(np.diff(shell[:14, j], axis=0), axis=1))), np.arange(14))
                     for v in np.linspace(0, 1, 8) for j in range(columns)]).reshape(8, columns)
    lay = lambda v: np.array([lerp(shell[int(w), j], shell[min(int(w)+1, 13), j], w-int(w)) for j, w in enumerate(wall[v])])
    cuff = [base-outer*.0012-[0, 0, .0010], base-[0, 0, .0024]+outer*.0006]
    for v in range(8):
        full = (.0022+.0024*np.sin(np.pi*(v+.5)/8)**.7)*(1+.16*np.sin(3*turn+.7)+.10*np.sin(7*turn))
        cuff.append(lay(v)+outer*(full+.0004*rib)[:, None])
    cuff += [lay(7)+outer*.0014+[0, 0, .0012], lay(7)+outer*.0002+[0, 0, .0010]]
    for a, b in zip(rows, rows[1:]):
        s.strip(a, b, 'cap', panel='crown', middle=0)
    tip = s.add(np.array(s.p)[rows[-1]].mean(axis=0))[0]
    for a, b in zip(rows[-1], np.roll(rows[-1], -1)):
        s.quad(a, b, tip, tip, 'cap')
    bands = [s.add(ring) for ring in cuff]
    for a, b in zip(bands, bands[1:]):
        s.strip(a, b, 'cap', panel='cuff', middle=0)
    return np.array(s.p), np.array(s.quads), s.chart()
