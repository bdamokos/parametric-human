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
ROUND = .036                    # height of the round end of a swaddle
# The loose roll at the neck of a swaddle: share of the way, metres outwards and up.
COWL = (0, .2, .4, .55, .68, .8, 1), (0, .0010, .0016, .0004, -.0024, -.0062, -.0130), (0, .0070, .0138, .0172, .0168, .0120, -.0020)


def wrap(turn):
    """The same angle between -180 and 180 degrees, in radians."""
    return np.mod(turn+np.pi, 2*np.pi)-np.pi


def unit_rows(v):
    return v/np.linalg.norm(v, axis=1, keepdims=True)


def fan(seed, count, start, stop, *, width=(.0056, .0100), depth=(.0040, .0088), bow=.012, cut=.45):
    """Folds that run out from the place `start` (a point and its spread) where the cloth
    is held, over the line `stop`, in metres on the cloth. Some begin late and some
    die out early."""
    r, folds = np.random.default_rng(seed), []
    for spot in (np.arange(count)+r.uniform(.12, .88, count))/count:
        a = np.array(start[0])+r.normal(size=2)*start[1]
        b = lerp(np.array(stop[0]), np.array(stop[1]), spot)
        late, early = r.uniform(0, .30), r.uniform(1-cut, 1.05)
        folds.append((lerp(a, b, late), lerp(a, b, early), r.uniform(-bow, bow), r.uniform(*width), r.uniform(*depth), r.choice((-1, 1))))
    return folds


def stack(seed, count, low, high, reach, *, width=(.0026, .0044), depth=(.0014, .0032)):
    """Short folds across a sleeve or a leg where it is pushed together, from the
    height `low` to `high` and at most `reach` metres long."""
    r, folds = np.random.default_rng(seed), []
    for y in lerp(low, high, (np.arange(count)+r.uniform(.2, .8, count))/count):
        x, half, tilt = r.uniform(-reach, reach), r.uniform(.35, .75)*reach, r.uniform(-.35, .35)
        folds.append((np.array([x-half, y-tilt*half]), np.array([x+half, y+tilt*half]), r.uniform(-.004, .004), r.uniform(*width), r.uniform(*depth), r.choice((-1, 1))))
    return folds


def ridges(x, y, folds, around=np.inf):
    """Height of the cloth over all folds. Where two meet, they fork. `x` repeats
    after `around` metres."""
    total = np.zeros(len(x))
    for a, b, bow, width, depth, lean in folds:
        middle = .5*(a[0]+b[0])
        across = x-middle if np.isinf(around) else np.mod(x-middle+.5*around, around)-.5*around
        along = np.subtract(b, a)
        long = np.linalg.norm(along)
        along /= long
        t = ((across+middle-a[0])*along[0]+(y-a[1])*along[1])/long
        off = (y-a[1])*along[0]-(across+middle-a[0])*along[1]-4*bow*t*(1-t)
        wide = width*lerp(.60, 1.25, np.clip(t, 0, 1))*np.where(off*lean > 0, 1.30, .80)
        total += (depth*np.exp(-(off/wide)**2)*smooth(-.04, .22, t)*smooth(1.06, .62, t))**3
    return np.cbrt(total)


class BabyTailor(Tailor):
    """Cuts for an infant. The size unit `k` is that of the child clothes."""

    def collar_height(self):
        return self.h['notch']+.0105

    def sections(self, ease, flare=None):
        """A round belly, and a seat that narrows into the legs."""
        shape = super().sections(ease, flare)
        shape.a[0], shape.b[0], shape.z[0] = .80*shape.a[0], .70*shape.b[0], shape.z[0]-.016
        shape.b[1] -= .0040
        shape.y[1] -= .0050
        shape.b[2] += .0070
        shape.y[2] -= .0055
        shape.a[1] -= .0030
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
        half = .46*d['footBreadth']+ease[2]
        instep = c+[0, 0, .006]
        line = np.array([a, b, instep, toe])
        ends = np.concatenate(([0], np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))))
        knee, low = ends[1:3]/ends[-1]
        room = .5*d['hipBreadth']-abs(a[0])
        leg = Tube(line, [(0, room+ease[0]+.45*nappy, .98*thigh+ease[0]+.60*nappy), (.55*knee, .92*thigh+ease[0]+.10*nappy, .95*thigh+ease[0]+.15*nappy), (knee, .98*calf+ease[1], 1.02*calf+ease[1]),
                          (lerp(knee, low, .4), calf+ease[1], calf+ease[1]), (low-.03, 1.02*ankle+ease[2], 1.02*ankle+ease[2]),
                          (lerp(low, 1, .5), .95*half, .0165+.6*ease[2]), (.90, .92*half, .0136+.6*ease[2]), (1, .0134+.6*ease[2], .0126+.6*ease[2])])
        foot = Tube([heel, toe], [(0, .80*half, .0180+.6*ease[2]), (.55, .94*half, .0172+.6*ease[2]), (.85, .96*half, .0146+.6*ease[2]), (1, .0138+.6*ease[2], .0128+.6*ease[2])], front=(0, 0, 1))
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
                  columns=COLUMNS, rows=rows, arm=6, sleeve_rows=46)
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
        # The nappy runs on into the legs without a step.
        s.relax(.8*smooth(.040, .012, abs(p[:, 2]-lerp(h['crotch'], h['hip'], .4)))*smooth(.020, .045, abs(p[:, 0])), passes=30)
        p = np.array(s.p)
        # The toes are round.
        away = np.min([np.linalg.norm(p-p[s.rings['toe_'+x]].mean(axis=0), axis=1) for x in 'lr'], axis=0)
        s.relax(smooth(.030, .012, away)*(s.field('leg') > 0), passes=16)
        s.relax(np.where(s.field('leg') > 0, 0, smooth(1-14/sum(rows), 1-5/sum(rows), s.field('v'))))
        p = np.array(s.p)
        n = normals(p, s.quads)
        arm, side, down, half = s.field('s'), s.field('side'), s.field('leg'), s.field('legside')
        trunk_only = (side == 0) & (down == 0)
        full = fold*.0009*noise(p*[1, .7, .4], seed, .050)
        armhole = graph_distance(p, s.edges(), [*s.rings['armhole_l'], *s.rings['armhole_r']])
        turn = np.arctan2(p[:, 0], -p[:, 1])
        facing = smooth(.15, .6, abs(n[:, 1]))
        if quilt:
            # Padded channels of uneven height run round the trunk, the sleeves and the legs, with
            # a seam down each side of the trunk. The stitching puckers them.
            behind = smooth(1.50, 1.58, abs(turn))
            side_seam = np.exp(-((abs(turn)-1.54)*.085/.0045)**2)
            puff = lambda at, seed, tight=0.: self.channels(at+.0022*noise(p, seed, .11), seed, tight)*(.82+.42*noise(p, seed+1, .021))
            wall = lerp(puff(p[:, 2]-waist, seed), puff(p[:, 2]-waist, seed+7), behind)
            full += trunk_only*quilt*lerp(wall, -.55, np.maximum(side_seam, smooth(.014, 0, armhole)))*smooth(h['crotch']+.006, h['hip']+.006, p[:, 2])
        else:
            # The jersey pulls in soft folds from the groin over the hip and under the arms.
            for sign in (1, -1):
                for face, way in ((n[:, 1] < 0, 0), (n[:, 1] > 0, 4)):
                    groin = [*fan(seed+71+sign+way, 5, ((sign*.012, h['crotch']+.004), .005), ((sign*.080, h['hip']-.040), (sign*.086, h['hip']+.040)), width=(.0050, .0078), depth=(.0038, .0070), cut=.45),
                             *fan(seed+81+sign+way, 5, ((sign*.070, h['armpit']-.012), .007), ((sign*.020, h['armpit']-.012), (sign*.050, h['waist'])), width=(.0050, .0080), depth=(.0030, .0058), cut=.45)]
                    full += (side == 0)*face*facing*ridges(p[:, 0], p[:, 2], groin)*smooth(.014, .030, np.hypot(p[:, 0], np.maximum(0, p[:, 2]-h['crotch']-.012)))
            full += .0004*np.exp(-((armhole-.0065)/.0035)**2)-.0009*np.exp(-(armhole/.0032)**2)
        # Its waistband shows through the cloth.
        full += trunk_only*.10*nappy*smooth(h['hip']+.048, h['hip']+.038, p[:, 2])
        for x, sign in (('l', 1), ('r', -1)):
            for on, tube, r, key in ((side*sign > 0, tubes[x], .026, 17), (half*sign > 0, legs[x][0], .034, 47)):
                _, share, across, ahead = tube.station(p)
                bend = tube.dirs[1]-tube.dirs[0] if key == 17 else np.array([0, 1., 0])
                inner = np.arctan2(bend @ tube.side[0], bend @ tube.front[0])
                at, way, long = r*(np.arctan2(across, ahead)-inner), share*tube.start[-1], tube.start[-1]
                joint = tube.start[1]
                last = long if key == 17 else tube.start[2]+.004
                size = dict(width=(.0040, .0066), depth=(.0030*fold, .0062*fold))
                lines = [fold_ for k in (1, -1) for fold_ in fan(seed+key+2*sign+5*k, 5, ((k*.004, joint), .006), ((k*2.7*r, joint-.036), (k*2.4*r, joint+.040)), bow=.006, cut=.6, **size)]
                lines += stack(seed+key+9+sign, 6, last-.050, last-.006, 2.2*r, depth=(.0020*fold, .0046*fold), width=(.0032, .0050))
                bent = np.exp(-((way-joint)/.030)**2)*(.5+.5*np.cos(at/r))
                if quilt:
                    ends = smooth(1, .95, arm) if key == 17 else smooth(.03, .12, down)*smooth(last+.004, last-.012, way)
                    padding = puff(way, seed+key+sign, .5*np.exp(-((way-joint)/.035)**2))*(1-.45*bent)
                    # The top of the sleeve goes down into its seam like the trunk.
                    full += on*ends*quilt*(lerp(-.55, padding, smooth(0, .014, armhole)) if key == 17 else padding)
                    lines = lines[:10]
                else:
                    lines += stack(seed+key+13+sign, 4, .45*joint, .85*joint, 1.6*r, depth=(.0012*fold, .0030*fold), width=(.0036, .0062))
                ease_in = smooth(.03, .16, arm) if key == 17 else smooth(.02, .12, down)
                full += on*ease_in*ridges(at, way, lines, 2*np.pi*r)
                if key == 47 and not quilt:
                    # The seam of the bootee, gathered a little.
                    full -= on*.0010*np.exp(-((way-last-.004+.005*np.cos(at/r))/.0042)**2)*(1+.3*noise(p, seed, .012))
        full[list(s.fixed)] = 0
        s.p = list(p+n*full[:, None])
        s.relax(np.full(len(p), .8), passes=1)
        # Between the legs it lies smooth.
        s.relax(smooth(.034, .014, np.hypot(p[:, 0], p[:, 2]-h['crotch'])), passes=8)
        for x in 'lr':
            self.rib(s, 'cuff_'+x, .0165, inwards=.0024, slot='trim')
        self.rib(s, 'neck', collar, inwards=.0022, slot='trim')
        weights = self.suit_weights(s)
        self.add(s, 'main', weights)
        return s, weights

    @staticmethod
    def channels(at, seed, tight):
        """Height of padded channels of 28 to 45 mm between their stitch lines. `tight`
        is the share by which the padding is squeezed."""
        r = np.random.default_rng(seed)
        lines = np.cumsum(r.uniform(.028, .045, 30))-.6
        k = np.searchsorted(lines, at).clip(1, 29)
        t = (at-lines[k-1])/(lines[k]-lines[k-1])
        return np.sin(np.pi*t.clip(0, 1))**.48*(1-tight)*r.uniform(.85, 1.12, 31)[k]-.55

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
                               seed=5, rows=(24, 11, 8), leg_rows=68, gap=.0022, collar=.0085, nappy=.010)
        # A narrow placket with press studs runs down from the collar.
        top = self.front(s, 0, self.h['notch']-.004)[0][2]
        z = np.linspace(top, self.h['hip']+.004, 44)
        self.band(s, weights, z, .0068, .0013, 'main')
        for z in np.linspace(top-.010, self.h['hip']+.012, 7):
            self.stud(s, weights, z, .0032)

    def snowsuit(self):
        s, weights = self.suit(trunk=(.016, .0165, .0145, .012, (.008, .010), .004), sleeve=(.0090, .0090, .0035), leg=(.0125, .0115, .0075),
                               seed=31, rows=(34, 12, 8), leg_rows=66, gap=.0040, collar=.0085, quilt=.0052, fold=.8)
        self.hood_rim(s)
        z = np.linspace(self.h['notch']-.014, self.h['hip'], 60)
        self.band(s, weights, z, .0042, .0022, 'trim')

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

    def band(self, s, weights, heights, wide, high, slot):
        """A flat band down the middle of the front. It lies on the cloth, with its edges sewn down."""
        p, quads = np.array(s.p), [list(dict.fromkeys(q)) for q in s.quads]
        tree = BVHTree.FromPolygons([Vector(v) for v in p], quads)
        places = np.array([-1, -.96, -.80, 0, .80, .96, 1])
        lifts = np.array([-.0014, .55*high, high, 1.1*high, high, .55*high, -.0014])
        strip, rings, shares = Surface(), [], []
        for i, z in enumerate(heights):
            ring, size = [], .92 if i in (0, len(heights)-1) else 1
            for x, lift in zip(places, lifts):
                point, normal, face, _ = tree.ray_cast(Vector((x*size*wide, -.5, z)), Vector((0, 1, 0)))
                point, normal, ids = np.array(point), np.array(normal), quads[face]
                near = 1/(np.linalg.norm(p[ids]-point, axis=1)+1e-5)
                shares.append((ids, near/near.sum()))
                ring.append(point+normal*np.sign(-normal[1])*(lift if size == 1 else -.0014))
            rings.append(strip.add(np.array(ring)))
        for i, (a, b) in enumerate(zip(rings, rings[1:])):
            for j in range(len(places)-1):
                strip.quad(a[j], a[j+1], b[j+1], b[j], slot, ('band', i, j))
        strip.panels['band'] = [[int(v) for v in ring] for ring in rings], len(places)//2
        self.add(strip, slot, {name: np.array([np.asarray(value)[ids] @ share for ids, share in shares]) for name, value in weights.items()})

    def stud(self, s, weights, z, radius, around=12):
        """A flat round press stud on the placket."""
        point, normal, nearest = self.front(s, 0, z)
        point = point+normal*.0014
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
        """Sections of the wrap: over folded arms at the chest, widest where the hips and
        knees lie open, and blunt at the feet."""
        d, h = self.d, self.h
        chest, hip = .5*d['chestBreadth'], .5*d['hipBreadth']
        deep = .5*d['chestDepth']
        top, (y, wide, back) = self.collar_height(), self.neck_section(self.collar_height())
        return Trunk([
            (0, .064, .044, -.014), (ROUND, .076, .052, -.017), (.080, .079, .056, -.018), (h['knee']-.004, .084, .061, -.018),
            (.180, hip+.0170, deep+.009, -.016), (.225, hip+.0185, deep+.011, -.014), (h['hip']+.012, hip+.0165, deep+.011, -.013),
            (h['waist'], hip+.0105, deep+.007, -.013), (h['armpit']-.022, chest+.015, deep+.008, -.014), (h['armpit']+.014, chest+.013, deep+.007, -.012), (h['shoulder']+.001, chest-.006, deep-.004, -.007),
            (h['tip']+.0010, lerp(chest, wide, .52), lerp(deep, back, .55), -.002+.4*y), (top-.0060, wide+.0095, back+.0095, y), (top+.02, wide+.0085, back+.0085, y)], square=2.15)

    def core(self, around=240):
        """The smooth shape under the cloth as a function of the angle and of the way
        up along the outline, both ways in metres. Returns it with the height of the
        wrap along the outline."""
        shape, top, h = self.cocoon(), self.collar_height(), self.h
        turn = 2*np.pi*np.arange(around)/around
        c, s = np.sin(turn), -np.cos(turn)
        front = .5+.5*np.cos(turn)
        q = np.linspace(.02, 1, 40)[:-1]
        level = np.concatenate((ROUND*(1-np.cos(.5*np.pi*q)), np.linspace(ROUND, top-.0060, 420)))
        size = np.concatenate((np.sin(.5*np.pi*q)**.8, np.ones(420)))
        bump = lambda z, at, tall: np.exp(-((z-at)/tall)**2)
        apart = lambda at: np.mod(turn-at+np.pi, 2*np.pi)-np.pi
        rows = []
        for z, share in zip(level, size):
            a, b, y = (v[0] for v in shape.at(np.array([z])))
            r = share*(np.abs(c/a)**shape.n+np.abs(s/b)**shape.n)**(-1/shape.n)
            # Forearms lie folded on a round belly, both knees are bent, and the feet point up.
            arms = sum(bump(z, h['armpit']-.040+x*.10*c, .016)*smooth(-.90, -.25, x*c) for x in (1, -1))
            r = r+.0058*front**1.5*arms+.0045*front**2*bump(z, h['waist']-.022, .034)
            r = r+(.0135*np.exp(-(apart(-.60)/.38)**2)+.0115*np.exp(-(apart(.56)/.40)**2))*bump(z, h['knee']+.010, .034)
            r = r+.0070*(np.exp(-(apart(-.42)/.36)**2)+.8*np.exp(-(apart(.46)/.34)**2))*bump(z, .040, .022)*share
            dip = .0110*front**1.4*smooth(top-.045, top-.008, z)
            rows.append(np.column_stack((c*r, y*share+(1-share)*shape.y[0]+s*r, z-dip)))
        # At the neck the cloth stands up in a loose roll, lower under the chin, and turns in.
        edge, out = rows[-1], np.column_stack((c, s, 0*c))
        rise = lerp(1.35, .32, front**.9)*(1+.13*np.sin(2*turn+.9)+.08*np.sin(3*turn))
        for t in np.linspace(0, 1, 34)[1:]:
            away, up = np.interp(t, *COWL[:2]), np.interp(t, COWL[0], COWL[2])
            rows.append(edge+out*away+(rise*up)[:, None]*[0, 0, 1])
        grid = np.array(rows)
        along = np.concatenate(([0], np.cumsum(np.linalg.norm(np.diff(grid, axis=0), axis=2).mean(axis=1))))
        # From the shoulder it runs up to the neck in one sweep.
        near, turned = abs(along-np.interp(len(level)-1, np.arange(len(along)), along)+.004), grid.copy()
        for i in np.flatnonzero(near < .030):
            share = np.exp(-((along-along[i])/(.0075*smooth(.030, .010, near[i])+1e-5))**2)
            share *= abs(along-along[i]) <= min(along[-1]-along[i], .02)+1e-9
            turned[i] = np.tensordot(share/share.sum(), grid, 1)
        grid = turned
        step = np.gradient(along)[:, None, None]
        n = np.cross(np.roll(grid, -1, axis=1)-np.roll(grid, 1, axis=1), np.gradient(grid, axis=0)/step)
        n /= np.linalg.norm(n, axis=2, keepdims=True)
        up = lambda z: float(np.interp(z, level, along[:len(level)]))

        def at(turn, way, lift):
            """Points `lift` metres off the core."""
            i = np.interp(way, along, np.arange(len(along)))
            j = np.mod(turn, 2*np.pi)/(2*np.pi)*around
            k, m = np.minimum(i.astype(int), len(along)-2), j.astype(int) % around
            u, v = (i-k)[:, None], (j-j.astype(int))[:, None]
            mix = lambda g: lerp(lerp(g[k, m], g[k, (m+1) % around], v), lerp(g[k+1, m], g[k+1, (m+1) % around], v), u)
            return mix(grid)+unit_rows(mix(n))*np.asarray(lift)[:, None]
        return at, up, along[-1]

    def swaddle(self):
        """One cloth in layers. Its left and right corners cross over the chest and
        leave a V at the neck, and the bottom is folded up over the feet to the belly.
        It is drawn with the left corner on top and mirrored at the end."""
        core, up, end = self.core()
        h, top = self.h, up(self.collar_height()-.0060)
        deg, hip, round_ = np.radians, up(h['hip']), .160*np.pi
        waist = up(h['waist'])

        # Upper edges of the layers, by the angle from the front.
        def corner(turn, sign):
            """From one shoulder down across the chest to the other hip."""
            t = np.clip((deg(50)-sign*turn)/deg(158), 0, 1)
            return lerp(top+.0115, hip-.012, (.35*t+.65*smooth(-.02, 1, t))**1.55)+.0016*np.sin(9*t+sign)*smooth(.05, .3, t)

        def tail(way, sign):
            """Where a corner ends on the back, by the angle from the front."""
            return deg(172 if sign < 0 else 196+26*smooth(top, hip, way))

        def bottom(turn):
            """The end that is folded up lies highest on one side of the belly."""
            return hip+.058+.015*np.cos(turn-.75)-.006*np.cos(2*turn+.4)+.0013*np.sin(5*turn+1)

        soft = lambda turn, way, seed, size: noise(np.column_stack((.08*np.cos(turn), .08*np.sin(turn), way)), seed, size)
        folds = {
            1: [*fan(12, 11, ((-.128, hip+.012), .007), ((-.045, top-.075), (.175, hip+.055))),
                *fan(14, 5, ((.080, top-.012), .008), ((-.055, waist-.01), (.075, waist-.03)), cut=.6, depth=(.0024, .0050)),
                *fan(16, 6, ((-.120, hip+.030), .010), ((-.05, waist+.05), (.03, hip+.05)), cut=.75, width=(.0040, .0056), depth=(.0018, .0036)),
                # Across the back.
                *fan(18, 8, ((.150, hip+.04), .020), ((.17, top-.03), (.34, top-.10)), depth=(.0024, .0050))],
            -1: [*fan(22, 9, ((-.078, top-.010), .010), ((-.150, waist+.01), (.03, waist+.03)), depth=(.0036, .0070)),
                 *fan(24, 3, ((-.150, waist-.01), .010), ((-.09, top-.05), (-.02, top-.05)), cut=.6),
                 *fan(26, 7, ((-.160, hip+.050), .012), ((-.100, top-.040), (-.235, top-.060)), depth=(.0050, .0088), cut=.45)],
            'end': [*fan(31, 9, ((-.150, hip+.014), .012), ((-.045, .030), (.070, hip-.02))),
                    *fan(33, 8, ((.150, hip+.020), .012), ((.055, .030), (-.050, hip-.035)), cut=.6),
                    *fan(41, 5, ((-.205, hip-.010), .012), ((-.140, .045), (-.085, .060)), depth=(.0050, .0088), cut=.4),
                    # Gathers at the feet, and more of them behind.
                    *fan(35, 6, ((-.052, .004), .010), ((-.100, .105), (.030, .115)), cut=.6, width=(.0035, .0075)),
                    *fan(37, 6, ((.056, .004), .010), ((.105, .110), (-.015, .095)), cut=.6, width=(.0035, .0075)),
                    *fan(39, 11, ((.250, .010), .030), ((.130, .150), (.380, .150)), cut=.6, width=(.0035, .0075))],
        }
        rolls = {1: [((.02, top-.008), (.27, top-.001), .003, .0030, .0032, 1), ((.05, top-.017), (.20, top-.010), -.004, .0034, .0026, -1)],
                 -1: [((-.03, top-.009), (-.25, top-.003), .003, .0032, .0030, 1), ((-.06, top-.018), (-.17, top-.012), -.004, .0034, .0024, -1)]}

        def cover(turn, way, sign, near=-.001, far=.009):
            """Share to which a corner lies over the cloth at a place, and the bottom end for 0."""
            if not sign:
                return smooth(near, far, bottom(turn)-way)
            turn = np.mod(sign*turn+deg(134), 2*np.pi)-deg(134)
            return smooth(near, far, corner(sign*turn, sign)-way)*smooth(0, deg(-5), turn-tail(way, sign))

        def base(turn, way):
            hidden = np.maximum.reduce([cover(turn, way, sign) for sign in (-1, 0, 1)])
            return .0008*soft(turn, way, 9, .030)*(1-hidden)-.0010*hidden

        def layer(turn, way, sign):
            """The corner that comes from the left (1) or the right shoulder (-1).
            Its other end is tucked in under the bottom end."""
            hidden = cover(turn, way, 0) if sign > 0 else np.maximum(cover(turn, way, 0), cover(turn, way, 1))
            lift = ridges(.080*turn, way, folds[sign], round_)*smooth(top+.004, top-.020, way)+ridges(.080*turn, way, rolls[sign], round_)+.0009*soft(turn, way, 40+sign, .034).clip(-1, 1)
            lift = (.0022+lift+hem(corner(turn, sign)-way, turn, sign))*(1-.8*hidden)
            if sign > 0:
                lift = lift+beneath(turn, way, -1)
            return lift-.0014*smooth(deg(-116), deg(-132), sign*turn)

        def beneath(turn, way, sign):
            """A corner lifts what lies over it."""
            return layer(np.mod(turn+sign*deg(134), 2*np.pi)-sign*deg(134), way, sign).clip(0)*cover(turn, way, sign, -.008, -.0015)

        def hem(inside, turn, seed):
            """The edge is sewn double and stands off a little where it is loose."""
            loose = np.clip(.5+.9*noise(np.column_stack((np.cos(turn), np.sin(turn), 0*turn)), 50+seed, .55), 0, 1)
            return .0004*smooth(.0078, .0062, inside)+.0034*loose*smooth(-.75, .15, np.cos(turn))*smooth(.034, 0, inside)

        def closing(turn, way):
            lift = .0026+beneath(turn, way, 1)
            return lift+ridges(.080*turn, way, folds['end'], round_)*smooth(.016, .050, way)+.0011*soft(turn, way, 60, .036)+hem(bottom(turn)-way, turn, 3)

        def rows(s, turn, low, edge, lift, count, more=1.5, lean=lambda turn, way: turn):
            """Rows from below up to the edge, denser towards it, where the cloth turns under."""
            out = [s.add(core(at := lean(turn, way := lerp(low, edge, 1-(1-v)**more)), way, lift(at, way))) for v in np.linspace(0, 1, count)]
            thick = lift(turn, edge)
            floor = np.minimum(thick, .0010)
            for beyond, share in ((.0009, .80), (.0012, .50), (.0008, .22), (-.0060, .0)):
                out.append(s.add(core(turn, edge+beyond, lerp(floor, thick, share))))
            return out

        # The inner layer with the roll at the neck.
        turn = 2*np.pi*np.arange(112)/112
        s, low = Surface(), bottom(turn)-.022
        steps = np.concatenate((np.linspace(0, 1, 16)[:-1], 1+np.linspace(0, 1, 16)))
        rings = [s.add(core(turn, way := np.where(v <= 1, lerp(low, top-.012, v), lerp(top-.012, end, max(0, v-1))), base(turn, way))) for v in steps]
        for a, b in zip(rings, rings[1:]):
            s.strip(a, b, 'main', panel='wrap', middle=0)
        shells = [s]
        # The bottom end is a closed sock with a free edge.
        s, turn = Surface(), 2*np.pi*np.arange(144)/144
        rings = rows(s, turn, np.full(144, .0015), bottom(turn), closing, 76, 1.15)
        for a, b in zip(rings, rings[1:]):
            s.strip(a, b, 'main', panel='end', middle=0)
        tip = s.add(np.array(s.p)[rings[0]].mean(axis=0))[0]
        for a, b in zip(rings[0], np.roll(rings[0], -1)):
            s.quad(b, a, tip, tip, 'main')
        s.relax(np.isin(np.arange(len(s.p)), np.concatenate(rings[:-6])), passes=2)
        shells.append(s)
        for sign, across, down in ((-1, 84, 30), (1, 116, 44)):
            s = Surface()
            # The last columns are the free edge on the back, which turns under like the upper one.
            last = tail(top, sign)
            turn = sign*np.concatenate((np.linspace(deg(-134), last, across-3), last+deg(np.array([.6, .7, -4]))))
            fall = np.concatenate((np.ones(across-3), [.7, .3, 0]))
            edge = corner(turn, sign)

            def lift(turn, way):
                return (layer(turn, way, sign)+.0010*(sign > 0)*smooth(deg(-12), 0, sign*turn-tail(way, sign)))*fall

            def lean(turn, way):
                return turn+sign*(tail(way, sign)-last)*smooth(deg(120), last, sign*turn)

            rings = rows(s, turn, np.minimum(bottom(turn), edge)-.022, edge, lift, down, lean=lean)
            if sign < 0:
                rings = [ring[::-1] for ring in rings]
            for i, (a, b) in enumerate(zip(rings, rings[1:])):
                for j in range(across-1):
                    s.quad(a[j], a[j+1], b[j+1], b[j], 'main', ('flap', i, j))
            s.panels['flap'] = [[int(v) for v in row] for row in rings], across//2
            s.relax(np.isin(np.arange(len(s.p)), np.concatenate([ring[6:-6] for ring in rings[1:-6]])), passes=2)
            shells.append(s)
        floor = min(v[2] for s in shells for v in s.p)
        for s in shells:
            p = np.array(s.p)
            p[:, 2] -= floor*smooth(.06, 0, p[:, 2])
            # The corner on top comes from the right shoulder and ends on the left hip.
            s.p, s.quads = list(p*[-1, 1, 1]), [quad[::-1] for quad in s.quads]
            self.add(s, 'main', self.cocoon_weights(np.array(s.p)))
        self.vest()

    def vest(self, around=88):
        """The ribbed collar of a vest shows inside the wrap."""
        t = 2*np.pi*np.arange(around)/around
        out = np.column_stack((np.sin(t), -np.cos(t), 0*t))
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
