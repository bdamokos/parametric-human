"""Everyday clothes, sized from the survey of one age.

Each outfit is one closed set of clothes from collar to shoe. The cloth begins
at the surveyed girths plus the ease of the garment and is drawn as an outer
surface only.
"""
import numpy as np

from ..source import smooth
from .cloth import (Surface, Trunk, Tube, ellipse_depth, graph_distance, join, lerp, noise, normals,
                    onto, shirt, trousers, unit)

SLOTS = ('top', 'trim', 'bottom', 'feet', 'sole')
OUTFITS = {
    'sweatshirt': dict(top='sweatshirt', bottom='joggers', shoes='trainer'),
}


class Tailor:
    """Shared measurements of one child: girths, heights and joints in metres."""

    def __init__(self, d, h, joints, neck):
        self.d, self.h, self.j = d, h, {k: v['head'] for k, v in joints.items()}
        self.neck = neck        # skin of the neck, which the collar goes round
        self.size = d['stature']/1.2
        self.parts = []

    # --- Shapes ---------------------------------------------------------------

    def sections(self, ease):
        """Rounded sections of the trunk from the crotch to the neck."""
        d, h = self.d, self.h
        half = lambda name: .5*d[name+'Breadth']
        chest_z = h['armpit']-.012*d['stature']
        hips = half('hip'), ellipse_depth(half('hip'), d['hipCircumference'])
        waist = half('waist'), ellipse_depth(half('waist'), d['waistCircumference'])
        chest = half('chest'), ellipse_depth(half('chest'), d['chestCircumference'])
        shoulder, neck = self.j['upperarm_l'], d['neckCircumference']/(2*np.pi)
        line = shoulder[2]+.017*self.size
        rows = [(h['crotch'], hips[0]*.99, hips[1]*.96, -.004),
                (h['hip'], *hips, .000),
                (h['waist'], *waist, -.010),
                (chest_z, *chest, -.004),
                (lerp(chest_z, line, .55), .97*chest[0], .95*chest[1], .000),
                (line-.010*self.size, .90*shoulder[0], .74*chest[1], .004)]
        rows = [(z, a+(e if np.isscalar(e) else e[0]), b+(e if np.isscalar(e) else e[1]), y*self.size)
                for (z, a, b, y), e in zip(rows, ease)]
        top, (y, wide, deep) = self.collar_height(), self.neck_section(self.collar_height())
        rows.append((lerp(line, top, .42), lerp(shoulder[0], wide, .62)+.004*self.size, lerp(.74*chest[1], deep, .55)+.004*self.size, .5*y+.003*self.size))
        rows.append((top-.004*self.size, wide+.012*self.size, deep+.012*self.size, y))
        rows.append((top+.010*self.size, wide+.006*self.size, deep+.006*self.size, y))
        return Trunk(rows)

    def collar_height(self):
        return self.j['upperarm_l'][2]+.050*self.size

    def neck_section(self, z):
        """Middle, half width and half depth of the neck at one height."""
        near = self.neck[abs(self.neck[:, 2]-z) < .008*self.size]
        lo, hi = near[:, 1].min(), near[:, 1].max()
        return .5*(lo+hi), .5*np.ptp(near[:, 0]), .5*(hi-lo)

    def neckline(self, gap, drop, rise):
        """The neck seam, a little wider than the neck and lower in front."""
        top = self.collar_height()

        def ring(angle):
            front = (.5+.5*np.cos(angle))**1.4
            z = top+rise*(1-front)-drop*front
            out = np.empty((len(angle), 3))
            for i, (t, height) in enumerate(zip(angle, z)):
                y, wide, deep = self.neck_section(height)
                out[i] = np.sin(t)*(wide+gap), y-np.cos(t)*(deep+gap), height
            return out
        return ring

    def sleeve(self, side, ease, end=.0, root=1.):
        """Bent tube from inside the shoulder to the wrist."""
        d = self.d
        a, b, c = (self.j[n+side] for n in ('upperarm_', 'lowerarm_', 'hand_'))
        arm, fore, wrist = (d[n+'Circumference']/(2*np.pi) for n in ('upperArm', 'forearm', 'wrist'))
        inside = a+np.array([-.022, 0, -.014])*[np.sign(a[0]), 1, 1]*self.size
        c = c+end*unit(c-b)
        s = lambda p: np.linalg.norm(p-b)/(np.linalg.norm(b-inside)+np.linalg.norm(c-b))
        bend = s(inside)
        radii = [(0, 1.10*arm*root+ease[0], 1.26*arm*root+ease[0]), (.35*bend, 1.05*arm+ease[0], 1.14*arm+ease[0]),
                 (bend, .93*arm+ease[1], .97*arm+ease[1]), (bend+.3*(1-bend), fore+ease[1], fore+ease[1]),
                 (.90, 1.12*wrist+ease[2], 1.05*wrist+ease[2]), (1, 1.10*wrist+ease[2], .98*wrist+ease[2])]
        return Tube([inside, b, c], radii)

    def leg(self, side, ease, end):
        """Bent tube from inside the hip to `end` metres above the ankle joint."""
        d = self.d
        a, b, c = (self.j[n+side] for n in ('thigh_', 'calf_', 'foot_'))
        thigh, calf, ankle = (d[n+'Circumference']/(2*np.pi) for n in ('thigh', 'calf', 'ankle'))
        c = c-end*unit(c-b)
        total = np.linalg.norm(b-a)+np.linalg.norm(c-b)
        bend = np.linalg.norm(b-a)/total
        knee = .5*(.72*thigh+1.08*calf)
        side_room = .5*d['hipBreadth']-abs(a[0])       # from the joint to the outside of the hip
        radii = [(0, side_room+.2*ease[0], 1.10*thigh+ease[0]), (.25*bend, lerp(side_room, .95*thigh, .6)+ease[0], 1.06*thigh+ease[0]),
                 (.62*bend, .86*thigh+ease[0], .90*thigh+ease[0]), (bend, knee+ease[1], knee+ease[1]),
                 (bend+.35*(1-bend), calf+ease[1], calf+ease[1]), (.93, 1.05*ankle+ease[2], 1.10*ankle+ease[2]),
                 (1, 1.02*ankle+ease[2], 1.08*ankle+ease[2])]
        return Tube([a, b, c], radii)

    # --- Garments -------------------------------------------------------------

    def add(self, surface, slot, weights, outward=1):
        """Keep a finished surface: positions, quads, slot, weights by joint name."""
        p, quads = np.array(surface.p), np.array(surface.quads)
        self.parts.append(dict(p=p, quads=quads, slot=np.array([s or slot for s in surface.slots], object),
                               uv=surface.chart(), weights=weights))

    def sweatshirt(self):
        k = self.size
        hem = self.h['hip']-.005*k
        trunk = self.sections((.024*k, .024*k, (.020*k, .034*k), (.010*k, .026*k), (.008*k, .022*k), .008*k))
        tubes = {s: self.sleeve(s, (.010*k, .012*k, .011*k), end=-.012*k) for s in 'lr'}
        shape = dict(trunk=trunk, sleeves=tubes, hem=hem, armpit=self.h['armpit']-.022*k,
                     tip=self.j['upperarm_l'][2]+.010*k, neck=self.neckline(.010*k, .016*k, .006*k))
        s = shirt(shape)
        field = join([trunk, tubes['l'], tubes['r']], .030*k)
        s.fixed = set(s.rings['neck'])
        s.settle(field, 46)
        p = np.array(s.p)
        n = normals(p, s.quads)
        arm, v, side = s.field('s'), s.field('v'), s.field('side')
        body = side == 0
        # Loose cloth hangs over the ribbed hem and cuffs.
        full = .006*k*np.exp(-((v-.05)/.045)**2)*body
        for x, sign in (('l', 1), ('r', -1)):
            on = side*sign > 0
            full += on*.0045*k*np.exp(-((arm-.92)/.07)**2)
            full += on*self.creases(p, tubes[x], .52, .16, .0038*k, 21+sign)
            full += on*self.creases(p, tubes[x], .84, .14, .0030*k, 31+sign, around=True)
        full += body*(.0030*k*noise(p*[1, .6, .35], 3, .10*k))+.0007*k*noise(p, 5, .04*k)
        p += n*full[:, None]
        s.p = list(p)
        self.rib(s, 'hem', .036*k, inwards=.007*k, slot='trim')
        for x in 'lr':
            self.rib(s, 'cuff_'+x, .032*k, inwards=.0075*k, slot='trim')
        self.rib(s, 'neck', .015*k, inwards=.003*k, slot='trim')
        self.add(s, 'top', self.top_weights(s))

    @staticmethod
    def creases(p, tube, at, spread, depth, seed, around=False, pitch=.034):
        """Folds of a sleeve or a leg, deepest on the inside of the bend."""
        dist, share, x, y = tube.station(p)
        bend = unit(tube.dirs[1])-unit(tube.dirs[0])
        inner = np.arctan2(bend @ tube.side[0], bend @ tube.front[0])
        turn = np.arctan2(x, y)-inner
        close = (.5+.5*np.cos(turn))**1.3 if not around else .55+.45*np.sin(turn*2+seed)
        along = share*tube.start[-1]
        size = pitch*tube.start[-1]/.40
        wobble = noise(np.column_stack((np.sin(turn), np.cos(turn), along/size*.35)), seed, 2.6)
        phase = 2*np.pi*along/size+1.5*np.sin(turn+seed)+2.2*wobble
        ridge = 1-1.6*abs(np.sin(.5*phase))**.9
        return depth*ridge*close*np.exp(-((share-at)/spread)**2)

    def rib(self, s, ring, length, inwards, slot):
        """A knitted band that continues an edge, tighter than the cloth, and turns in."""
        ids = s.rings[ring]
        edge = np.array(s.p)[ids]
        centre = edge.mean(axis=0)
        if ring in ('hem', 'waist'):
            way = np.array([0, 0, -1.])
        elif ring == 'neck':
            way = unit([0, -.30, 1.])
        else:
            bone = ('lowerarm_', 'hand_') if 'armhole_l' in s.rings else ('calf_', 'foot_')
            way = unit(self.j[bone[1]+ring[-1]]-self.j[bone[0]+ring[-1]])
        level = (edge-centre) @ way
        radial = edge-centre-np.outer(level, way)
        # The band is even, whatever the folds above it do.
        even = radial.copy()
        for _ in range(12):
            even = .5*even+.25*(np.roll(even, 1, axis=0)+np.roll(even, -1, axis=0))
        away = even/np.linalg.norm(even, axis=1, keepdims=True)
        fields = {name: s.field(name)[ids] for name in ('s', 'side', 'v')}
        previous, flip = ids, self.outward(s, ring)
        for t, inn in ((.04, .5), (.12, .9), (.45, 1.), (.88, 1.), (1., 1.25), (1., 1.7), (.8, 2.), (0., 2.), (-.9, 2.)):
            mix = min(1, 3*t) if inn < 1 else 1
            base = centre+lerp(radial, even, mix)+np.outer(level, way)
            new = s.add(base+t*length*way-inn*inwards*away, **fields)
            s.strip(previous, new, slot, flip=not flip, panel='rib_'+ring)
            previous = new

    @staticmethod
    def outward(s, ring):
        """Which way round the strip runs, so that all quads face out."""
        ids = s.rings[ring]
        a, b = ids[0], ids[1]
        for q in s.quads:
            if a in q and b in q:
                i, j = q.index(a), q.index(b)
                return (j-i) % 4 != 1
        return True

    def joggers(self):
        k = self.size
        trunk = self.sections((.008*k, .005*k, .008*k, .01*k, .01*k, .01*k))
        tubes = {s: self.leg(s, (.013*k, .015*k, .016*k), end=.016*k) for s in 'lr'}
        shape = dict(trunk=trunk, legs=tubes, waist=self.h['hip']+.055*k, crotch=self.h['crotch']-.012*k, rise=.045*k, start=.10)
        s = trousers(shape)
        field = join([trunk, join([tubes['l'], tubes['r']], .012*k)], .03*k)
        s.fixed = set(s.rings['waist'])
        s.settle(field, 46)
        p = np.array(s.p)
        n = normals(p, s.quads)
        leg, side = s.field('s'), s.field('side')
        full = .0008*k*noise(p, 13, .05*k)+.0024*k*noise(p*[1, .8, .3], 11, .10*k)
        for x, sign in (('l', 1), ('r', -1)):
            on = side*sign > 0
            full += on*.0045*k*np.exp(-((leg-.93)/.06)**2)
            full += on*self.creases(p, tubes[x], .52, .13, .0034*k, 41+sign, pitch=.036)
            full += on*self.creases(p, tubes[x], .88, .12, .0042*k, 51+sign, around=True, pitch=.032)
        p += n*full[:, None]
        s.p = list(p)
        for x in 'lr':
            self.rib(s, 'cuff_'+x, .030*k, inwards=.0085*k, slot='bottom')
        self.add(s, 'bottom', self.leg_weights(s))

    def trainer(self):
        """A low shoe with a rubber sole, laced over the instep."""
        d = self.d
        for side, sign in (('l', 1), ('r', -1)):
            self.add(self.shoe(side, sign), 'feet', self.foot_weights(side))

    def shoe(self, side, sign, shaft=0., columns=44):
        """A last from the survey length and breadth: a sole, an upper that closes
        over the instep, a padded collar, a tongue and laces."""
        d, k = self.d, self.size
        ankle, ball = self.j['foot_'+side], self.j['ball_'+side]
        long, wide = d['footLength']*1.09, d['footBreadth']*1.12
        forward = unit((ball-ankle)*[1, 1, 0])
        across = np.array([-forward[1], forward[0], 0])
        across *= np.sign(across[0]*sign)       # to the outside
        heel = ankle*[1, 1, 0]-forward*.235*long
        world = lambda x, y, z: heel+np.outer(x, forward)+np.outer(y, across)+np.outer(z, [0, 0, 1.])
        t = 2*np.pi*np.arange(columns)/columns
        u, outer = .5-.5*np.cos(t), np.sin(t)
        # Half breadths of the sole along its length: outside and inside edge.
        at = np.array([0, .04, .12, .25, .42, .60, .72, .84, .93, .98, 1])
        out = np.interp(u, at, np.array([0, .42, .66, .72, .74, .94, 1.0, .88, .58, .28, 0]))
        inn = np.interp(u, at, np.array([0, .42, .66, .68, .62, .84, .96, .90, .68, .36, 0]))
        bx, by = u*long, np.where(outer >= 0, out, -inn)*.5*wide-.04*wide*smooth(.55, 1, u)
        normal = np.column_stack((np.roll(by, -1)-np.roll(by, 1), np.roll(bx, 1)-np.roll(bx, -1)))
        normal *= np.sign((normal*np.column_stack((bx-.5*long, by))).sum(axis=1))[:, None]
        normal /= np.linalg.norm(normal, axis=1, keepdims=True)
        spring = .010*k*smooth(.74, 1, u)**1.4
        sole = .021*k
        rows = []

        def outline(grow, z, slot):
            rows.append((world(bx+normal[:, 0]*grow, by+normal[:, 1]*grow, z), slot))

        outline(-.007*k, .0015*k+spring, 'sole')
        outline(-.001*k, .000*k+spring, 'sole')
        outline(.0022*k, .004*k+spring, 'sole')
        outline(.0030*k, .012*k+.95*spring, 'sole')
        outline(.0026*k, sole-.001*k+.9*spring, 'sole')
        outline(.0014*k, sole+.0008*k+.9*spring, 'sole')
        outline(-.0008*k, sole+.0006*k+.9*spring, 'feet')
        # The collar is an oval round the ankle.
        r = d['ankleCircumference']/(2*np.pi)
        cx, cy = (.235*long+np.where(u > .5, 1.0, 1.0)*-np.cos(t)*1.36*r+.004*k), outer*1.06*r
        high = np.interp(u, (0, .25, .55, 1), (.082, .070, .066, .080))*k+shaft
        box = np.interp(u, (0, .3, .6, .85, 1), (.050, .038, .030, .026, .024))*k
        zb = sole+.9*spring
        start = np.column_stack((bx-normal[:, 0]*.0008*k, by-normal[:, 1]*.0008*k))
        for q in (.25, .5, .75, 1.):
            share, z = .17*(1-np.cos(q*np.pi/2)), zb+(box-.4*sole)*np.sin(q*np.pi/2)
            xy = lerp(start, np.column_stack((cx, cy)), share)
            rows.append((world(*xy.T, z), 'feet'))
        for q in (.14, .30, .46, .62, .78, .90, 1.):
            share, z = .17+.83*q, lerp(zb+box-.4*sole, high, q**1.05)
            xy = lerp(start, np.column_stack((cx, cy)), share)
            rows.append((world(*xy.T, z), 'feet'))
        for grow, down in ((.985, -.002), (.93, -.0005), (.88, .003), (.86, .012), (.86, .030)):
            rows.append((world(.235*long+(cx-.235*long)*grow, cy*grow, high-down*k), 'feet'))
        s = Surface()
        ids = [s.add(points) for points, _ in rows]
        for (a, b), (_, slot) in zip(zip(ids, ids[1:]), rows[1:]):
            s.strip(a, b, slot, flip=sign > 0, panel='last', middle=columns//4)
        half = columns//2
        for ring, up, slot in ((ids[0], False, 'sole'), (ids[-1], True, 'feet')):
            for i in range(half):
                quad = (ring[i], ring[i+1], ring[(-i-1) % columns], ring[-i % columns])
                quad = quad if up == (sign < 0) else quad[::-1]
                if i in (0, half-1):
                    # The two ends of the outline close with a triangle.
                    three = list(dict.fromkeys(quad))
                    s.quad(*three, three[-1], slot)
                else:
                    s.quad(*quad, slot)
        # Laces lie over the instep between the collar and the toe box.
        front = half
        for j, q in enumerate((.30, .46, .62, .78)):
            line = []
            row = rows[7+4+(1, 2, 3, 4)[j]][0]
            reach = (4, 4, 5, 5)[j]
            path = np.array([row[(front+m) % columns] for m in range(-reach, reach+1)])
            up = unit(np.array([0, 0, 1.])+.35*forward)
            path = path+up*.0016*k
            for m, point in enumerate(path):
                along = unit(path[min(m+1, len(path)-1)]-path[max(m-1, 0)])
                side_axis = np.cross(up, along)
                line.append([point+side_axis*np.cos(w)*.0034*k+up*np.sin(w)*.0016*k for w in 2*np.pi*np.arange(6)/6])
            rings = [s.add(np.array(points)) for points in line]
            for a, b in zip(rings, rings[1:]):
                s.strip(a, b, 'sole', flip=True)
        return s

    # --- Weights --------------------------------------------------------------

    def torso(self, p):
        """Share of each spine joint by height, for cloth on the trunk."""
        names = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01']
        z = np.array([self.j[n][2] for n in names])
        w = np.zeros((len(p), len(names)))
        soft = .30*np.diff(z).mean()*2
        above = np.ones(len(p))
        for i in range(len(names)):
            up = smooth(z[i+1]-.5*soft, z[i+1]+.5*soft, p[:, 2]) if i+1 < len(names) else np.zeros(len(p))
            if names[i] == 'spine_03':
                up = up*.55
            w[:, i] = above*(1-up)
            above = above*up
        return dict(zip(names, w.T))

    def top_weights(self, s):
        p = np.array(s.p)
        k = self.size
        out = self.torso(p)
        for side, sign in (('l', 1), ('r', -1)):
            a, b, c = (self.j[n+side] for n in ('upperarm_', 'lowerarm_', 'hand_'))
            on = s.field('side')*sign > 0
            # The collarbone carries the cloth over the shoulder.
            lateral = p[:, 0]/a[0]
            lift = smooth(.25, .95, lateral)*smooth(self.h['armpit']-.03*k, a[2]-.01*k, p[:, 2])
            for name in ('spine_01', 'spine_02', 'spine_03', 'neck_01'):
                move = out[name]*lift*.85
                out[name] = out[name]-move
                out['clavicle_'+side] = out.get('clavicle_'+side, 0)+move
            # Distance along the cloth from the armhole, negative on the trunk.
            t = graph_distance(p, s.edges(), s.rings['armhole_'+side])*np.where(on, 1, -1)
            share = smooth(-.034*k, .060*k, t)
            total = np.zeros(len(p))
            for name in list(out):
                if name.startswith(('spine', 'neck', 'pelvis')) or name == 'clavicle_'+side:
                    total = total+out[name]
                    out[name] = out[name]*np.maximum(0, 1-2*share)
            out['upperarm_half_'+side] = total*(1-abs(2*share-1))
            arm = total*np.maximum(0, 2*share-1)
            bend = unit(unit(b-a)+unit(c-b))
            elbow = smooth(-.030*k, .030*k, (p-b) @ bend)*on
            wrist = .0*on
            out['upperarm_'+side] = arm*(1-elbow)
            out['lowerarm_'+side] = arm*elbow*(1-wrist)
        return out

    def leg_weights(self, s):
        p = np.array(s.p)
        k = self.size
        out = {'pelvis': np.ones(len(p))}
        waist = smooth(self.j['spine_01'][2]-.01*k, self.j['spine_01'][2]+.05*k, p[:, 2])
        out['spine_01'] = .5*waist
        out['pelvis'] = 1-.5*waist
        for side, sign in (('l', 1), ('r', -1)):
            a, b, c = (self.j[n+side] for n in ('thigh_', 'calf_', 'foot_'))
            half = smooth(-.010*k, .012*k, sign*p[:, 0])
            axis = unit(b-a)
            t = (p-a) @ axis
            # In front the crease runs from the hip down to the crotch.
            inner = np.clip(1-sign*p[:, 0]/abs(a[0]), 0, 1)
            start = -.045*k+inner*(a[2]-self.h['crotch'])*.75
            share = smooth(start, start+.115*k, t)*half
            for name in ('pelvis', 'spine_01'):
                keep = out[name]*np.maximum(0, 1-2*share)
                out['_half'] = out.get('_half', 0)+out[name]*(1-abs(2*share-1))
                out['_full'] = out.get('_full', 0)+out[name]*np.maximum(0, 2*share-1)
                out[name] = keep
            knee = smooth(-.055*k, .055*k, (p-b) @ unit(unit(b-a)+unit(c-b)))
            full = out.pop('_full')
            out['thigh_half_'+side] = out.pop('_half')
            out['thigh_'+side] = full*np.maximum(0, 1-2*knee)
            out['calf_half_'+side] = full*(1-abs(2*knee-1))
            out['calf_'+side] = full*np.maximum(0, 2*knee-1)
        return out

    def foot_weights(self, side):
        surface_p = None

        def make(p):
            ankle, ball = self.j['foot_'+side], self.j['ball_'+side]
            forward = unit((ball-ankle)*[1, 1, 0])
            toe = smooth(-.012*self.size, .022*self.size, (p-ball) @ forward)
            leg = 0*toe
            return {'foot_'+side: (1-toe)*(1-leg), 'ball_'+side: toe*(1-leg), 'calf_'+side: leg}
        return make

    def make(self, outfit):
        self.parts = []
        for garment in OUTFITS[outfit].values():
            getattr(self, garment)()
        return self.merged()

    def merged(self):
        """All parts as one mesh: points, quads, slots, charts and weights."""
        points, quads, slots, uv, start = [], [], [], [], 0
        names = {}
        for part in self.parts:
            w = part['weights'](part['p']) if callable(part['weights']) else part['weights']
            for name, value in w.items():
                names.setdefault(name, []).append((start, np.broadcast_to(value, (len(part['p']),))))
            points.append(part['p'])
            quads.append(part['quads']+start)
            slots.append(part['slot'])
            uv.append(part['uv'])
            start += len(part['p'])
        matrix = np.zeros((start, len(names)))
        for k, rows in enumerate(names.values()):
            for first, value in rows:
                matrix[first:first+len(value), k] = value
        matrix = np.maximum(matrix-np.partition(matrix, -5, axis=1)[:, [-5]], 0) if matrix.shape[1] > 4 else matrix
        matrix /= matrix.sum(axis=1, keepdims=True).clip(1e-9)
        return dict(points=np.concatenate(points), quads=np.concatenate(quads), slots=np.concatenate(slots),
                    uv=np.concatenate(uv), names=list(names), weights=matrix)
