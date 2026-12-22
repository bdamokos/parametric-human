"""Everyday clothes, sized from the survey of one age.

Each outfit is one closed set of clothes from collar to shoe. The cloth begins
at the surveyed girths plus the ease of the garment and is drawn as an outer
surface only.
"""
import numpy as np

from ..source import smooth
from .cloth import (Surface, Trunk, Tube, ellipse_depth, graph_distance, join, lathe, lerp, noise, normals,
                    onto, shirt, trousers, unit)

SLOTS = ('top', 'bottom', 'shoe', 'sole', 'trim')
OUTFITS = {
    'sweatshirt': dict(top='sweatshirt', bottom='joggers', shoe='trainer'),
}


class Tailor:
    """Shared measurements of one child: girths, heights and joints in metres."""

    def __init__(self, d, h, joints):
        self.d, self.h, self.j = d, h, {k: v['head'] for k, v in joints.items()}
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
        rows = [(h['crotch'], hips[0]*.99, hips[1]*.96, -.004),
                (h['hip'], *hips, .000),
                (h['waist'], *waist, -.010),
                (chest_z, *chest, -.004),
                (lerp(chest_z, shoulder[2], .55), .95*chest[0], .93*chest[1], .000),
                (shoulder[2]+.012*self.size, .86*shoulder[0], .74*chest[1], .004)]
        rows = [(z, a+e, b+e, y*self.size) for (z, a, b, y), e in zip(rows, ease)]
        top = self.collar_height()
        rows.append((top-.013*self.size, neck*1.42, neck*1.5, .004*self.size))
        rows.append((top+.004*self.size, neck*1.12, neck*1.22, .001*self.size))
        return Trunk(rows)

    def collar_height(self):
        return self.j['upperarm_l'][2]+.036*self.size

    def neckline(self, wide, drop, rise):
        """The neck seam: lower in front than behind."""
        r = self.d['neckCircumference']/(2*np.pi)+wide
        top = self.collar_height()

        def ring(angle):
            front = .5+.5*np.cos(angle)
            z = top+rise*(1-front)-drop*front**1.3
            y = -np.cos(angle)*r*1.06+self.h_neck_y()-.010*self.size*front
            return np.column_stack((np.sin(angle)*r, y, z))
        return ring

    def h_neck_y(self):
        return self.j['neck_01'][1]+.002

    def sleeve(self, side, ease, end=.0, root=1.):
        """Bent tube from inside the shoulder to the wrist."""
        d = self.d
        a, b, c = (self.j[n+side] for n in ('upperarm_', 'lowerarm_', 'hand_'))
        arm, fore, wrist = (d[n+'Circumference']/(2*np.pi) for n in ('upperArm', 'forearm', 'wrist'))
        inside = a-.10*unit(b-a)*np.linalg.norm(b-a)+np.array([0, 0, -.006*self.size])
        c = c+end*unit(c-b)
        s = lambda p: np.linalg.norm(p-b)/(np.linalg.norm(b-inside)+np.linalg.norm(c-b))
        bend = s(inside)
        radii = [(0, 1.20*arm*root+ease[0], 1.28*arm*root+ease[0]), (.35*bend, 1.04*arm+ease[0], 1.14*arm+ease[0]),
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
        radii = [(0, 1.0*thigh+ease[0], 1.06*thigh+ease[0]), (.25*bend, .99*thigh+ease[0], 1.03*thigh+ease[0]),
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
        trunk = self.sections((.030*k, .028*k, .040*k, .026*k, .024*k, .014*k))
        tubes = {s: self.sleeve(s, (.013*k, .014*k, .012*k), end=-.012*k) for s in 'lr'}
        shape = dict(trunk=trunk, sleeves=tubes, hem=hem, armpit=self.h['armpit']-.024*k,
                     tip=self.j['upperarm_l'][2]+.012*k, neck=self.neckline(.012*k, .022*k, .012*k))
        s = shirt(shape)
        field = join([trunk, tubes['l'], tubes['r']], .035*k)
        s.fixed = set(s.rings['neck'])
        s.settle(field, 46)
        p = np.array(s.p)
        n = normals(p, s.quads)
        arm, v, side = s.field('s'), s.field('v'), s.field('side')
        # Loose cloth gathers over the ribbed hem and cuffs and folds at the elbow.
        gather = np.exp(-((v-.045)/.05)**2)*(side == 0)+1.*np.exp(-((arm-.93)/.06)**2)
        elbow = np.exp(-((arm-.52)/.13)**2)
        rough = noise(p*[1, 1, 1.6], 3, .11*k)
        fine = noise(p, 5, .045*k)
        p += n*(gather*(.007*k+.0025*k*fine)+elbow*.0032*k*np.sin(arm*70+1.5*rough)+.0020*k*rough+.0008*k*fine)[:, None]
        s.p = list(p)
        self.rib(s, 'hem', .040*k, .004*k, inwards=.013*k, slot='trim')
        for x in 'lr':
            self.rib(s, 'cuff_'+x, .034*k, .0032*k, inwards=.0085*k, slot='trim')
        self.rib(s, 'neck', .017*k, .0025*k, inwards=.006*k, slot='trim', collar=True)
        self.add(s, 'top', self.top_weights(s))

    def rib(self, s, ring, length, depth, inwards, slot, collar=False, count=5):
        """A knitted band that continues an edge, tighter than the cloth, and turns in."""
        ids = s.rings[ring]
        p = np.array(s.p)
        edge = p[ids]
        centre = edge.mean(axis=0)
        # Direction in which the garment runs out of this edge.
        if ring in ('hem', 'waist'):
            way = np.array([0, 0, -1.])
        elif collar:
            way = np.array([0, -.25, 1.])/np.hypot(1, .25)
        else:
            side = ring[-1]
            bone = ('lowerarm_', 'hand_') if 'arm' in s.rings else ('calf_', 'foot_') if 'leg_l' in s.rings else ('lowerarm_', 'hand_')
            way = unit(self.j[bone[1]+side]-self.j[bone[0]+side])
        radial = edge-centre-np.outer((edge-centre) @ way, way)
        radial /= np.linalg.norm(radial, axis=1, keepdims=True)
        fields = {name: s.field(name)[ids] for name in ('s', 'side', 'v')}
        first = len(s.quads)
        rows = [edge]
        steps = [(.02, -.45), (.16, -.8), (.5, -.95), (.86, -.95), (1., -1.1), (1., -1.5), (.8, -1.8), (0., -1.7), (-1.2, -1.6)]
        previous = ids
        for t, inn in steps:
            row = edge+t*length*way+(inn*inwards+(depth*.0 if t < .1 else 0))*radial
            new = s.add(row, **fields)
            s.strip(previous, new, slot) if self.outward(s, ring) else s.strip(new, previous, slot)
            previous = new
        s.rings[ring+'_end'] = list(previous)
        for k in range(first, len(s.quads)):
            s.slots[k] = slot
        del rows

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
        trunk = self.sections((.012*k, .014*k, .014*k, .01*k, .01*k, .01*k))
        tubes = {s: self.leg(s, (.014*k, .016*k, .017*k), end=.012*k) for s in 'lr'}
        shape = dict(trunk=trunk, legs=tubes, waist=self.h['hip']+.055*k, crotch=self.h['crotch']-.012*k, rise=.045*k, start=.10)
        s = trousers(shape)
        field = join([trunk, join([tubes['l'], tubes['r']], .012*k)], .03*k)
        s.fixed = set(s.rings['waist'])
        s.settle(field, 46)
        p = np.array(s.p)
        n = normals(p, s.quads)
        leg, side = s.field('s'), s.field('side')
        knee = np.exp(-((leg-.50)/.12)**2)
        stack = np.exp(-((leg-.93)/.08)**2)
        rough, fine = noise(p*[1, 1, 1.5], 11, .13*k), noise(p, 13, .05*k)
        p += n*(stack*(.006*k+.004*k*np.sin(leg*95+1.8*rough+side))+knee*.0028*k*np.sin(leg*60+2*rough)+.0024*k*rough+.0008*k*fine)[:, None]
        s.p = list(p)
        for x in 'lr':
            self.rib(s, 'cuff_'+x, .030*k, .003*k, inwards=.010*k, slot='bottom')
        self.add(s, 'bottom', self.leg_weights(s))

    def trainer(self):
        """A low shoe with a rubber sole, laced over the instep."""
        d = self.d
        for side, sign in (('l', 1), ('r', -1)):
            self.add(self.shoe(side, sign), 'shoe', self.foot_weights(side))

    def shoe(self, side, sign, shaft=.0):
        d = self.d
        ankle, ball = self.j['foot_'+side], self.j['ball_'+side]
        long, wide = d['footLength']*1.10, d['footBreadth']*1.13
        forward = unit((ball-ankle)*[1, 1, 0])
        across = np.array([-forward[1], forward[0], 0])*(1 if side == 'l' else -1)      # to the outside
        across *= np.sign(across[0]*sign)
        heel = ankle*[1, 1, 0]-forward*.235*long
        n, sole = 40, .020*self.size+.004
        t = 2*np.pi*np.arange(n)/n
        # Outline of the last: along, across. Pointed a little to the inside.
        u = .5-.5*np.cos(t)
        half = np.interp(u, (0, .05, .15, .35, .55, .70, .85, .95, 1), (0, .52, .72, .72, .86, .98, .86, .55, 0))
        half = np.where(np.sin(t) > 0, half, half*np.interp(u, (0, .3, .5, .7, 1), (1, .92, .72, .98, .92)))
        half = np.sqrt(np.abs(half)*np.abs(np.sin(t))**.35+1e-9)*np.sqrt(np.abs(half)) if False else half
        bend = -.05*wide*smooth(.45, 1, u)
        s = Surface()

        def row(z, grow, start, end, narrow):
            """One closed line round the shoe between two shares of its length."""
            x = lerp(start, end, u)*long
            y = np.sign(np.sin(t))*half*.5*wide*narrow+bend
            y += np.where(np.sin(t) >= 0, grow, -grow)*np.minimum(1, half*3)
            x += np.where(u > .5, grow, -grow)*(1-np.minimum(1, half*1.3))
            height = z(u) if callable(z) else np.full(n, z)
            return heel+np.outer(x, forward)+np.outer(y, across)+np.outer(height, [0, 0, 1.])

        k = self.size
        toe = lambda base, lift: (lambda u: base+lift*smooth(.72, 1, u)**1.5)
        spring = .010*k
        collar = ankle[2]+.004*k+shaft
        vamp = lambda share: (lambda u: lerp(sole, 1, 0)+share*np.interp(u, (0, .30, .42, .60, .78, .92, 1), (collar-sole, collar-sole-.002*k, .058*k, .044*k, .034*k, .026*k, .012*k)))
        rows = [
            (row(toe(.002, spring), -.010*k, .04, .96, .8), 'sole'),
            (row(toe(.000, spring), -.003*k, .01, .99, .97), 'sole'),
            (row(toe(.003, spring), .003*k, 0, 1, 1), 'sole'),
            (row(toe(.6*sole, spring*.9), .0045*k, 0, 1, 1), 'sole'),
            (row(toe(.97*sole, spring*.8), .003*k, 0, 1, 1), 'sole'),
            (row(toe(1.02*sole, spring*.8), -.001*k, 0, 1, 1), 'sole'),
            (row(vamp(.18), .0005*k, .0, 1, 1), 'shoe'),
            (row(vamp(.40), .0005*k, .005, .985, .98), 'shoe'),
            (row(vamp(.62), -.001*k, .02, .94, .90), 'shoe'),
            (row(vamp(.80), -.002*k, .03, .84, .76), 'shoe'),
            (row(vamp(.93), -.002*k, .035, .70, .66), 'shoe'),
            (row(vamp(1.), -.002*k, .035, .52, .66), 'shoe'),
            (row(vamp(1.03), -.007*k, .055, .49, .60), 'shoe'),
            (row(vamp(.80), -.010*k, .07, .47, .56), 'shoe')]
        ids = [s.add(points) for points, _ in rows]
        for (a, b), (_, slot) in zip(zip(ids, ids[1:]), rows):
            s.strip(a, b, slot) if sign > 0 else s.strip(b, a, slot)
        # The underside and, deep in the shoe, an insole under the cuff.
        for ring, flip, slot in ((ids[0], False, 'sole'), (ids[-1], True, 'shoe')):
            for i in range(n//2-1):
                a, b, c, e = ring[(i+1) % n], ring[i], ring[(-i) % n], ring[(-i-1) % n]
                quad = (a, b, c, e) if i else (ring[1], ring[0], ring[-1], ring[-1])
                if i == 0:
                    continue
                s.quad(*(quad if flip != (sign > 0) else quad[::-1]), slot)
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
            lateral = sign*p[:, 0]/a[0]*sign
            lift = smooth(.25, .95, lateral)*smooth(self.h['armpit']-.03*k, a[2]-.01*k, p[:, 2])*(~on if False else 1)
            for name in ('spine_01', 'spine_02', 'spine_03', 'neck_01'):
                move = out[name]*lift*.85
                out[name] = out[name]-move
                out['clavicle_'+side] = out.get('clavicle_'+side, 0)+move
            # Distance along the upper arm, with the armhole near zero.
            axis = unit(b-a)
            t = (p-a) @ axis
            far = sign*p[:, 0] > .62*abs(a[0])
            near = smooth(-.030*k, .055*k, t)*far
            hang = smooth(-.012*k, .030*k, (sign*p[:, 0]-(abs(a[0])-.035*k)))
            share = near*np.where(on, 1, hang)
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
