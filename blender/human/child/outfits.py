"""Everyday clothes, sized from the survey of one age.

Each outfit is one closed set of clothes from collar to shoe. The cloth begins
at the surveyed girths plus the ease of the garment and is drawn as an outer
surface only.
"""
import numpy as np

from .. import forearm
from ..source import smooth
from .cloth import (Surface, Trunk, Tube, graph_distance, join, lerp, noise, normals,
                    onto, section_depth, shirt, trousers, unit)

SLOTS = ('top', 'trim', 'bottom', 'feet', 'sole')
OUTFITS = {
    'sweatshirt': dict(top='sweatshirt', bottom='joggers', shoes='trainers'),
    'hoodie': dict(top='hoodie', bottom='jeans', shoes='trainers'),
    'dress': dict(top='dress', bottom='leggings', shoes='trainers'),
    'jacket': dict(top='jacket', bottom='trousers', shoes='boots'),
}


def unit_rows(v):
    return v/np.linalg.norm(v, axis=1, keepdims=True)


def chest_depth(d):
    """Half depth of the chest. The tape of the girth runs over the shoulder
    blades and bridges the spine, so an outline of that girth would be too deep."""
    return min(.42*d['chestBreadth'], section_depth(.5*d['chestBreadth'], d['chestCircumference']))


class Tailor:
    """Shared measurements of one child: girths, heights and joints in metres."""

    def __init__(self, d, h, joints, neck, sex=None):
        self.d, self.h, self.j = d, h, {k: v['head'] for k, v in joints.items()}
        self.sex = sex
        self.neck = neck        # skin of the neck, which the collar goes round
        self.size = self.fine = self.foot = d['stature']/1.2
        if sex:
            # Cords, laces, padding and soles hardly grow any more after 13 years, and the
            # height of a shoe goes with the length of the foot.
            self.fine = 1.288+.4*(self.size-1.288)
            self.foot = .955*d['footLength']/.189
        # A teenager's collar fits closer around the neck.
        self.close = .5 if sex else 1
        self.parts = []

    # --- Shapes ---------------------------------------------------------------

    def sections(self, ease, flare=None):
        """Rounded sections of the trunk from the crotch to the neck."""
        d, h = self.d, self.h
        half = lambda name: .5*d[name+'Breadth']
        chest_z = h['armpit']-.012*d['stature']
        hips = half('hip'), section_depth(half('hip'), d['hipCircumference'])
        waist = half('waist'), section_depth(half('waist'), d['waistCircumference'])
        chest = half('chest'), chest_depth(d)
        shoulder, neck = self.j['upperarm_l'], d['neckCircumference']/(2*np.pi)
        line = h['tip']+.017*self.size
        rows = [(h['crotch'], hips[0]*.99, hips[1]*.96, -.004),
                (h['hip'], *hips, .000),
                (h['waist'], *waist, -.014),
                (chest_z, *chest, -.016),
                (lerp(chest_z, line, .55), .97*chest[0], .95*chest[1], -.011),
                (line-.010*self.size, .90*shoulder[0], .74*chest[1], -.004)]
        rows = [(z, a+(e if np.isscalar(e) else e[0]), b+(e if np.isscalar(e) else e[1]), y*self.size)
                for (z, a, b, y), e in zip(rows, ease)]
        top, (y, wide, deep) = self.collar_height(), self.neck_section(self.collar_height())
        rows.append((lerp(line, top, .42), lerp(shoulder[0], wide, .62)+.004*self.size, lerp(.74*chest[1], deep, .55)+.004*self.size, .5*y+.003*self.size))
        rows.append((top-.004*self.size, wide+.012*self.close*self.size, deep+.012*self.close*self.size, y))
        rows.append((top+.010*self.size, wide+.006*self.close*self.size, deep+.006*self.close*self.size, y))
        if flare:
            # A skirt widens in a straight line from the hip to its hem.
            hem, wide, deep = flare
            _, (z, a, b, y) = rows[0], rows[1]
            rows[0] = hem, a+wide, b+deep, y
        return Trunk(rows)

    def collar_height(self):
        return self.h['tip']+.050*self.size

    def neck_section(self, z):
        """Middle, half width and half depth of the neck at one height."""
        apart = abs(self.neck[:, 2]-z)
        near = self.neck[apart < max(.008*self.size, np.sort(apart)[60])]
        lo, hi = near[:, 1].min(), near[:, 1].max()
        return .5*(lo+hi), .5*np.ptp(near[:, 0]), .5*(hi-lo)

    def neckline(self, gap, drop, rise):
        """The neck seam, a little wider than the neck and lower in front."""
        top = self.collar_height()

        def ring(angle):
            front = (.5+.5*np.cos(angle))**1.4
            z = top+rise*(1-front)-drop*front
            # A few sections with even steps between them, so the seam has no kinks.
            levels = np.linspace(top-drop, top+rise, 4)
            y, wide, deep = (np.interp(z, levels, v) for v in np.transpose([self.neck_section(level) for level in levels]))
            oval = np.column_stack((np.sin(angle)*(wide+gap), y-np.cos(angle)*(deep+gap), z))
            oval[:, :2] += self.round_neck(oval, .6*gap, .010*self.size)
            return oval
        return ring

    def round_neck(self, ring, gap, most):
        """How far to widen a closed ring where the skin of the neck would come through, in x and y. A neck is no oval."""
        k, middle = self.size, np.array([0, ring[:, 1].mean()])
        out = ring[:, :2]-middle
        far = np.linalg.norm(out, axis=1)
        out /= far[:, None]
        flat, need = self.neck[:, :2]-middle, np.zeros(len(ring))
        for i, (way, r, z) in enumerate(zip(out, far, ring[:, 2])):
            along = flat @ way
            near = (abs(self.neck[:, 2]-z) < .006*k) & (abs(flat @ [-way[1], way[0]]) < .10*r+.003*k) & (along > 0)
            # What stands out much further is the chin or the jaw. The collar ends below it.
            near &= along < r+most
            need[i] = max(0, along[near].max()+gap-r) if near.any() else 0
        wide = np.max([np.roll(need, j) for j in range(-2, 3)], axis=0)
        for _ in range(10):
            wide = .5*wide+.25*(np.roll(wide, 1)+np.roll(wide, -1))
        return out*wide[:, None]

    def slack(self, ring, gap):
        """How far a closed ring stands off the neck beyond this gap, as a move towards it in x and y."""
        k, middle = self.size, np.array([0, ring[:, 1].mean()])
        out = ring[:, :2]-middle
        far = np.linalg.norm(out, axis=1)
        out /= far[:, None]
        flat, room = self.neck[:, :2]-middle, np.full(len(ring), np.nan)
        for i, (way, r, z) in enumerate(zip(out, far, ring[:, 2])):
            along = flat @ way
            near = (abs(self.neck[:, 2]-z) < .010*k) & (abs(flat @ [-way[1], way[0]]) < .10*r+.003*k) & (along > 0)
            if near.any():
                room[i] = max(0, r-along[near].max()-gap)
        known = np.flatnonzero(~np.isnan(room))
        room = np.interp(np.arange(len(ring)), known, room[known], period=len(ring))
        room = np.min([np.roll(room, j) for j in range(-2, 3)], axis=0)
        for _ in range(10):
            room = .5*room+.25*(np.roll(room, 1)+np.roll(room, -1))
        return -out*room[:, None]

    def clear_neck(self, s, gap):
        """Lift the cloth round the seam of the collar off the root of the neck."""
        k, p, top = self.size, np.array(s.p), self.collar_height()
        middle = np.array([0, self.neck_section(top)[0]])
        flat, need = self.neck[:, :2]-middle, np.zeros(len(p))
        for i in np.flatnonzero((p[:, 2] > top-.075*k) & (p[:, 2] < top+.010*k) & (np.hypot(*(p[:, :2]-middle).T) < .09*k)):
            r = np.linalg.norm(p[i, :2]-middle)
            way = (p[i, :2]-middle)/r
            near = (abs(self.neck[:, 2]-p[i, 2]) < .009*k) & (abs(flat @ [-way[1], way[0]]) < .10*r+.003*k)
            need[i] = max(0, (flat[near] @ way).max()+gap-r) if near.any() else 0
        a, b = np.array(s.edges()).T
        most = need.copy()
        for _ in range(2):
            np.maximum.at(most, a, most[b])
            np.maximum.at(most, b, most[a])
        count = np.bincount(np.concatenate((a, b)), minlength=len(p)).clip(1)
        for _ in range(6):
            total = np.bincount(a, most[b], len(p))+np.bincount(b, most[a], len(p))
            most = .5*most+.5*total/count
        most = np.maximum(most, need)
        most[s.rings['neck']] = 0
        away = p[:, :2]-middle
        p[:, :2] += away/np.linalg.norm(away, axis=1, keepdims=True).clip(1e-9)*most[:, None]
        s.p = list(p)

    def under_chin(self, ring, way, length):
        """Share of its height that a collar on this ring can have before it meets the chin."""
        k, middle = self.size, np.array([0, ring[:, 1].mean()])
        flat, share = self.neck[:, :2]-middle, np.ones(len(ring))
        for i, p in enumerate(ring):
            r = np.linalg.norm(p[:2]-middle)
            out = (p[:2]-middle)/r
            over = (flat @ out > r-.002*k) & (abs(flat @ [-out[1], out[0]]) < .008*k) & (self.neck[:, 2] > p[2]-.004*k)
            if over.any():
                share[i] = np.clip((self.neck[over, 2].min()-.002*k-p[2])/(length*way[2]), .35, 1)
        share = np.min([np.roll(share, j) for j in range(-2, 3)], axis=0)
        for _ in range(14):
            share = .5*share+.25*(np.roll(share, 1)+np.roll(share, -1))
        return share[:, None]

    def yoke(self, side, ease):
        """The slope from the neck to the point of the shoulder, over the end of the collarbone."""
        k, sign = self.size, 1 if side == 'l' else -1
        y, wide, _ = self.neck_section(self.collar_height())
        point = .5*self.d['biacromialBreadth']-.036*k
        near = np.array([sign*(wide+.012*self.close*k), .7*y+.004*k, self.h['tip']+.021*k])
        far = np.array([sign*point, self.j['upperarm_l'][1]+.002*k, self.h['tip']-.010*k])
        return Tube([near, far], [(0, .020*k+ease, .024*k+ease), (1, .026*k+ease, .034*k+ease)])

    def sleeve(self, side, ease, end=.0, root=1.):
        """Bent tube from inside the shoulder to the wrist."""
        d = self.d
        a, b, c = (self.j[n+side] for n in ('upperarm_', 'lowerarm_', 'hand_'))
        arm, fore, wrist = (d[n+'Circumference']/(2*np.pi) for n in ('upperArm', 'forearm', 'wrist'))
        inside = a+np.array([-.022, 0, -.009])*[np.sign(a[0]), 1, 1]*self.size
        c = c+end*unit(c-b)
        s = lambda p: np.linalg.norm(p-b)/(np.linalg.norm(b-inside)+np.linalg.norm(c-b))
        bend = s(inside)
        radii = [(0, .98*arm*root+ease[0], 1.20*arm*root+1.6*ease[0]), (.35*bend, 1.0*arm+ease[0], 1.08*arm+1.6*ease[0]),
                 (bend, .93*arm+ease[1], .97*arm+ease[1]), (bend+.3*(1-bend), fore+ease[1], fore+ease[1]),
                 (.90, 1.12*wrist+ease[2], 1.05*wrist+ease[2]), (1, 1.10*wrist+ease[2], .98*wrist+ease[2])]
        return Tube([inside, b, c], radii)

    def leg(self, side, ease, end):
        """Bent tube from inside the hip to `end` metres above the ankle joint."""
        d = self.d
        a, b, c = (self.j[n+side] for n in ('thigh_', 'calf_', 'foot_'))
        thigh, calf, ankle = (d[n+'Circumference']/(2*np.pi) for n in ('thigh', 'calf', 'ankle'))
        c = c-(end-.08*(self.size-self.foot))*unit(c-b)        # down to a lower shoe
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

    def add(self, surface, slot, weights, **more):
        """Keep a finished surface: positions, quads, slot and weights by joint name."""
        p, quads = np.array(surface.p), np.array(surface.quads)
        self.parts.append(dict(p=p, quads=quads, slot=np.array([s or slot for s in surface.slots], object),
                               uv=surface.chart(), weights=weights, **more))

    def sweatshirt(self):
        self.upper()

    def hoodie(self):
        s, weights = self.upper(ease=(.030, .028, (.014, .030), (.005, .023), (.003, .019), .005), sleeve=(.005, .010, .011), seed=61, collar=.006)
        self.hood(s)
        k = self.size
        for x in (1, -1):
            # Drawstrings hang from the seam of the hood.
            path = np.column_stack((x*(.030+.004*np.linspace(0, 1, 9))*k, np.zeros(9), self.collar_height()-(.020+.085*np.linspace(0, 1, 9))*k))
            self.cord(s, weights, path, .0022*self.fine, .0022*self.fine, 'trim')
        # A pouch pocket: its opening edges run down from the waist to the hem.
        low, high = self.h['hip']+.012*k, self.h['hip']+.125*k
        for x in (1, -1):
            t = np.linspace(0, 1, 10)
            self.cord(s, weights, np.column_stack((x*lerp(.088, .055, t)*k, 0*t, lerp(low+.036*k, high, t))), .0040*self.fine, .0016*self.fine, 'top')
        t = np.linspace(-1, 1, 14)
        self.cord(s, weights, np.column_stack((t*.055*k, 0*t, high+0*t)), .0030*self.fine, .0014*self.fine, 'top')

    def dress(self):
        k = self.size
        hem = self.j['calf_l'][2]+.030*k
        self.upper(ease=(.012, .012, (.009, .022), (.004, .018), (.003, .016), .004), sleeve=(.005, .007, .006), hem=hem,
                   flare=(.050, .062), collar=.010, cuffs='plain', seed=81, rows=(38, 11, 9),
                   gap=.013 if self.sex == 'male' else .010)     # room for a broader neck

    def jacket(self):
        k = self.size
        s, weights = self.upper(ease=(.033, .032, (.018, .036), (.008, .030), (.006, .026), .007), sleeve=(.008, .013, .012), hem=self.h['hip']-.030*k,
                                quilt=.0060, collar=.034, cuffs='band', seed=101, gap=.013)
        p = np.array(s.p)
        front = p[(abs(p[:, 0]) < .012*k) & (p[:, 1] < self.neck_section(self.collar_height())[0]), 2].max()
        z = np.linspace(self.h['hip']-.045*k, min(front-.003*k, self.collar_height()+.014*k), 64)
        self.cord(s, weights, np.column_stack((0*z, 0*z, z)), .0055*self.fine, .0020*self.fine, 'trim')

    def upper(self, *, ease=(.027, .025, (.012, .027), (.003, .020), (.002, .017), .004), sleeve=(.003, .008, .009), hem=None, flare=None,
              quilt=0., collar=.015, cuffs='rib', gap=.010, seed=3, rows=(22, 11, 9)):
        """A closed top with set-in sleeves. Lengths of the cut are metres at 1.2 m stature."""
        k = self.size
        hem = self.h['hip']-.005*k if hem is None else hem
        scaled = tuple(tuple(k*v for v in e) if isinstance(e, tuple) else k*e for e in ease)
        trunk = self.sections(scaled, flare and (hem-.004*k, *(k*v for v in flare)))
        tubes = {x: self.sleeve(x, tuple(k*v for v in sleeve), end=-.012*k) for x in 'lr'}
        shape = dict(trunk=trunk, sleeves=tubes, hem=hem, armpit=self.h['armpit']-.010*k,
                     tip=self.h['tip']+.010*k, neck=self.neckline(gap*self.close*k, .016*k, .006*k))
        s = shirt(shape, rows=rows)
        s.fixed = set(s.rings['neck'])
        s.settle(join([join([trunk, self.yoke('l', k*sleeve[0]), self.yoke('r', k*sleeve[0])], .030*k), tubes['l'], tubes['r']], .026*k), 46)
        # On top of the shoulder it runs on over the seam of the sleeve without a ridge.
        p = np.array(s.p)
        for x in 'lr':
            away, height = graph_distance(p, s.edges(), s.rings['armhole_'+x]), p[:, 2]-self.j['upperarm_'+x][2]
            s.relax(smooth(.07*k, .025*k, away)*smooth(-.03*k, .015*k, height), passes=24)
        # Next to the seam of the collar the cloth runs smoothly from the shoulder up to it.
        s.relax(smooth(1-14/sum(rows), 1-5/sum(rows), s.field('v')))
        if self.sex:
            self.clear_neck(s, .008*k)
        p = np.array(s.p)
        n = normals(p, s.quads)
        arm, v, side = s.field('s'), s.field('v'), s.field('side')
        body = side == 0
        full = .0007*k*noise(p, seed+2, .04*k)
        if flare:
            # The skirt falls in soft vertical folds that deepen towards the hem.
            down = smooth(self.h['waist'], hem, p[:, 2])
            turn = np.arctan2(p[:, 0], -p[:, 1])
            full += body*down*.0085*k*np.sin(9*turn+1.4*np.sin(2*turn+seed)+.8*noise(p*[1, 1, .3], seed, .2*k))
            full += body*(1-down)*.0020*k*noise(p*[1, .6, .35], seed, .10*k)
        else:
            full += .006*k*np.exp(-((v-.05)/.045)**2)*body      # cloth hangs over the band
            full += body*.0030*k*noise(p*[1, .6, .35], seed, .10*k)
        if quilt:
            # The padding ends at the seam of the sleeve.
            pitch, seam = .052*k, smooth(0, .035*k, graph_distance(p, s.edges(), s.rings['armhole_l']+s.rings['armhole_r']))
            full += body*seam*quilt*self.fine*(abs(np.sin(np.pi*(p[:, 2]-hem)/pitch))**.7-.6)
        for x, sign in (('l', 1), ('r', -1)):
            on = side*sign > 0
            if quilt:
                along = arm*tubes[x].start[-1]
                full += on*smooth(.0, .1, arm)*quilt*.8*self.fine*(abs(np.sin(np.pi*along/pitch))**.7-.6)
                continue
            full += on*.0045*k*np.exp(-((arm-.92)/.07)**2)*(cuffs != 'plain')
            full += on*self.creases(p, tubes[x], .52, .16, .0038*k, seed+18+sign)
            full += on*self.creases(p, tubes[x], .84, .14, .0030*k, seed+28+sign, around=True)
        s.p = list(p+n*full[:, None])
        if flare:
            self.rib(s, 'hem', .010*k, inwards=.0010*k, slot='top')
        else:
            self.rib(s, 'hem', (.036 if cuffs == 'rib' else .022)*k, inwards=.006*k, slot='trim')
        # Leave room for the wrist inside the short band of a teenager's jacket.
        inset = .0015 if cuffs == 'plain' else .0055 if self.sex and cuffs == 'band' else .0070
        for x in 'lr':
            self.rib(s, 'cuff_'+x, (.012 if cuffs == 'plain' else .032 if cuffs == 'rib' else .020)*k,
                     inwards=inset*k, slot='top' if cuffs == 'plain' else 'trim')
        self.rib(s, 'neck', collar*k, inwards=.003*k, slot='top' if quilt else 'trim')
        weights = self.top_weights(s, skirt=.84 if flare else 0)
        if flare:
            self.add(s, 'top', weights, hem=hem, lap=smooth(self.h['hip'], self.h['hip']-.09*k, np.array(s.p)[:, 2]))
        else:
            self.add(s, 'top', weights, hem=hem)
        return s, weights

    def hood(self, s, around=56, section=12):
        """A hood that lies folded on the shoulders behind the neck."""
        k, fine = self.size, self.fine
        t = 2*np.pi*np.arange(around)/around
        back = .5-.5*np.cos(t)
        seam = self.neckline(.012*self.close*k, .014*k, .004*k)(t)
        out = np.column_stack((np.sin(t), -np.cos(t), 0*t))
        thick = lerp(.0085, .030, smooth(.15, .95, back))*fine
        tall = lerp(.0115, .034, smooth(.2, .95, back))*fine
        middle = seam+out*(thick*.92)[:, None]
        middle[:, 2] += lerp(.006, -.010, back)*k
        ripple = noise(np.column_stack((np.cos(t), np.sin(t), 0*t)), 7, .9)
        hood = Surface()
        rows = []
        for j in range(section):
            w = 2*np.pi*j/section
            fold = 1+.16*np.cos(2*w+1.2+.8*ripple)*back+.05*np.sin(3*w+4*ripple)
            lean = .55*back                     # the bag leans out and down behind
            dx, dz = np.cos(w)*thick*fold, np.sin(w)*tall*fold
            ring = middle+out*(dx-lean*dz*.5)[:, None]
            ring[:, 2] += dz-np.maximum(0, np.cos(w))*.018*k*back**2
            rows.append(hood.add(ring))
        for a, b in zip(rows, [*rows[1:], rows[0]]):
            hood.strip(a, b, 'top', flip=False, panel='hood', middle=around//2)
        self.add(hood, 'top', self.torso(np.array(hood.p)))

    def cord(self, s, weights, path, wide, high, slot):
        """A flat or round cord that lies on the front of a garment along a path in x and z."""
        p = np.array(s.p)
        n = normals(p, s.quads)
        quads = np.array([q for q in s.quads if len(q) == 4])
        faces = np.concatenate((quads[:, :3], quads[:, [0, 2, 3]]))
        a, b, c = (p[faces[:, i]][:, [0, 2]] for i in range(3))
        cross = lambda u, v: u[:, 0]*v[:, 1]-u[:, 1]*v[:, 0]
        area = cross(b-a, c-a)
        solid = abs(area) > 1e-12
        faces, a, b, c, area = faces[solid], a[solid], b[solid], c[solid], area[solid]
        line, up, nearest = [], [], []
        for x, _, z in path:
            # The foremost face at this place.
            at = np.array([[x, z]])
            shares = np.column_stack((cross(b-at, c-at), cross(c-at, a-at), cross(a-at, b-at)))/area[:, None]
            hit = np.flatnonzero(shares.min(axis=1) > -1e-6)
            if not len(hit):
                continue        # past the edge of the cloth
            depth = (shares[hit]*p[faces[hit], 1]).sum(axis=1)
            face, share = faces[hit[depth.argmin()]], shares[hit[depth.argmin()]]
            line.append([x, depth.min(), z])
            up.append(unit(share @ n[face]))
            nearest.append(face[share.argmax()])
        line, up = np.array(line)+np.array(up)*(high*.6+.0014*self.size), np.array(up)
        rope, rings, w = Surface(), [], 2*np.pi*np.arange(8)/8
        for i, point in enumerate(line):
            along = unit(line[min(i+1, len(line)-1)]-line[max(i-1, 0)])
            aside = unit(np.cross(along, up[i]))
            size = .3 if i in (0, len(line)-1) else 1
            rings.append(rope.add(point+size*(np.outer(np.cos(w)*wide, aside)+np.outer(np.sin(w)*high, up[i]))))
        for a, b in zip(rings, rings[1:]):
            rope.strip(a, b, slot, flip=False)
        nearest = np.repeat(nearest, 8)
        self.add(rope, slot, {name: np.asarray(value)[nearest] for name, value in weights.items()})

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
        tall, room, lean = 1, np.zeros((len(ids), 2)), np.zeros((len(ids), 2))
        if ring == 'neck':
            # One width for the whole band, so that its rim stands straight.
            tall = self.under_chin(edge, way, length)
            rows = [centre+even+np.outer(level, way)+t*length*tall*way-inwards*away for t in (.45, .9)]
            room = max((self.round_neck(row, .002*self.size, .007*self.size) for row in rows), key=lambda push: np.linalg.norm(push, axis=1).sum())
            if self.sex:
                # The knitted band leans in with the neck. A padded collar stands.
                rows.append(centre+even+np.outer(level, way)+length*tall*way-1.25*inwards*away)
                room = np.max([np.linalg.norm(self.round_neck(row, .004*self.size, .010*self.size), axis=1) for row in rows], axis=0)
                room = room[:, None]*unit_rows(rows[1][:, :2]-rows[1][:, :2].mean(axis=0))
                rim = rows[1].copy()
                rim[:, :2] += room
                lean = (.35 if slot == 'top' else 1)*self.slack(rim, .004*self.size)
        previous, flip = ids, self.outward(s, ring)
        for t, inn in ((.04, .5), (.12, .9), (.45, 1.), (.88, 1.), (1., 1.25), (1., 1.7), (.8, 2.), (0., 2.), (-.2 if ring == 'hem' else -.9, 2.)):
            mix = min(1, 3*t) if inn < 1 else 1
            base = centre+lerp(radial, even, mix)+np.outer(level, way)
            band = base+t*length*tall*way-inn*inwards*away
            band[:, :2] += np.clip(2*t, 0, 1)*room+np.clip(t, 0, 1)*lean
            new = s.add(band, **fields)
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
        self.lower()

    def jeans(self):
        self.lower(leg=(.010, .012, .024), end=-.002, cuff='turned', seed=71, stack=.0050)

    def leggings(self):
        self.lower(trunk=.002, leg=(.004, .0035, .004), end=.004, cuff='plain', seed=91, stack=.0010, fold=.0010)

    def trousers(self):
        self.lower(leg=(.013, .016, .022), end=.004, cuff='plain', seed=111, stack=.0045)

    def lower(self, *, trunk=.006, leg=(.012, .015, .016), end=.016, cuff='rib', seed=11, stack=.0042, fold=.0034):
        k = self.size
        sections = self.sections((trunk*k+.002*k, trunk*k, trunk*k+.002*k, .01*k, .01*k, .01*k))
        tubes = {x: self.leg(x, tuple(k*v for v in leg), end=end*k) for x in 'lr'}
        shape = dict(trunk=sections, legs=tubes, waist=self.h['hip']+.055*k, crotch=self.h['crotch']-.012*k, rise=.045*k, start=.10)
        s = trousers(shape)
        s.fixed = set(s.rings['waist'])
        s.settle(join([sections, join([tubes['l'], tubes['r']], .012*k)], .024*k), 46)
        p = np.array(s.p)
        n = normals(p, s.quads)
        along, side = s.field('s'), s.field('side')
        full = .0008*k*noise(p, seed+2, .05*k)*min(1, fold/.002)+.7*fold*k*noise(p*[1, .8, .3], seed, .10*k)
        for x, sign in (('l', 1), ('r', -1)):
            on = side*sign > 0
            full += on*(cuff == 'rib')*.0045*k*np.exp(-((along-.93)/.06)**2)
            full += on*self.creases(p, tubes[x], .52, .13, fold*k, seed+30+sign, pitch=.036)
            full += on*self.creases(p, tubes[x], .88, .12, stack*k, seed+40+sign, around=True, pitch=.032)
        s.p = list(p+n*full[:, None])
        for x in 'lr':
            length, inwards = {'rib': (.030, .0085), 'plain': (.010, .0010), 'turned': (.012, .0010)}[cuff]
            self.rib(s, 'cuff_'+x, length*k, inwards=inwards*k, slot='bottom')
        self.add(s, 'bottom', self.leg_weights(np.array(s.p)))

    def boots(self):
        """Lined winter boots that come up over the ankle."""
        for side, sign in (('l', 1), ('r', -1)):
            self.add(self.shoe(side, sign, shaft=.042*self.foot, full=.004*self.fine), 'feet', self.foot_weights(side))

    def trainers(self):
        """Low shoes with a rubber sole, laced over the instep."""
        for side, sign in (('l', 1), ('r', -1)):
            self.add(self.shoe(side, sign), 'feet', self.foot_weights(side))

    def shoe(self, side, sign, shaft=0., full=0., columns=44):
        """A last from the survey length and breadth: a sole, an upper that closes
        over the instep, a padded collar, a tongue and laces."""
        d, k, fine = self.d, self.foot, self.fine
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
        sole = .021*min(k, fine)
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
        cx, cy = .235*long-np.cos(t)*(1.36*r+full)+.004*k, outer*(1.06*r+full)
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
            path = path+up*.0016*min(k, fine)
            for m, point in enumerate(path):
                along = unit(path[min(m+1, len(path)-1)]-path[max(m-1, 0)])
                side_axis = np.cross(up, along)
                line.append([point+side_axis*np.cos(w)*.0034*min(k, fine)+up*np.sin(w)*.0016*min(k, fine) for w in 2*np.pi*np.arange(6)/6])
            rings = [s.add(np.array(points)) for points in line]
            for a, b in zip(rings, rings[1:]):
                s.strip(a, b, 'sole', flip=True)
        return s

    # --- Sitting --------------------------------------------------------------

    def seated(self, points, names, weights, lap, legs):
        """Offsets that flatten the clothes on a seat with the hips and knees at 90 degrees.

        Standing thighs are round. On a seat they spread until the head is at the
        surveyed sitting height, so whatever would hang below that level is
        lifted onto it. `lap` is 1 for cloth that lies on the thighs, such as a
        skirt, and `legs` marks the trousers under it. The offsets are those of
        the rest pose.
        """
        def bend(angle, pivot, to=None):
            c, s = np.cos(angle), np.sin(angle)
            turn = np.array([[1, 0, 0], [0, c, s], [0, -s, c]])
            return np.column_stack((turn, (pivot if to is None else to)-turn @ pivot))

        def lean(a, b):
            return np.arctan2(a[1]-b[1], a[2]-b[2])

        moves = {}
        for side in 'lr':
            hip, knee, ankle = (self.j[name+side] for name in ('thigh_', 'calf_', 'foot_'))
            # The thighs of the rest pose lean forward and its shins back. Seated, a teenager's
            # thighs lie level and the shins stand upright, so the whole seat comes down flat.
            thigh, shin = (np.pi/2-lean(hip, knee), -lean(knee, ankle)) if self.sex else (np.pi/2, 0)
            moves['thigh_'+side], moves['thigh_half_'+side] = bend(thigh, hip), bend(thigh/2, hip)
            there = moves['thigh_'+side] @ [*knee, 1]
            moves['calf_half_'+side], moves['calf_'+side] = bend((thigh+shin)/2, knee, there), bend(shin, knee, there)
        still = np.eye(3, 4)
        still = np.array([moves.get(name, still) for name in names])
        matrix = np.einsum('ij,jkl->ikl', weights, still)
        posed = np.einsum('ikl,il->ik', matrix, np.column_stack((points, np.ones(len(points)))))
        there = posed.copy()
        level = self.d['stature']-self.d['sittingHeight']
        soft = (.005 if self.sex else .012)*self.size
        on = np.ones(len(points))
        for i, name in enumerate(names):
            if name.startswith(('calf', 'foot', 'ball')):
                on -= np.minimum(on, (2 if 'half' not in name else 1)*weights[:, i])

        def lift(z):
            under = (level-z)/soft
            return z+soft*np.where(under > 30, under, np.log1p(np.exp(np.minimum(under, 30))))*on

        # Cloth that lies on the lap turns about the hips with the whole length of
        # the skirt, then comes down onto the thighs and past them.
        hip = .5*(self.j['thigh_l']+self.j['thigh_r'])
        angle = np.pi/2*smooth(hip[2]+.03*self.size, hip[2]-.08*self.size, points[:, 2])
        y, z = (points[:, 1:]-hip[1:]).T
        turned = np.column_stack((points[:, 0], hip[1]+np.cos(angle)*y+np.sin(angle)*z, hip[2]-np.sin(angle)*y+np.cos(angle)*z))
        there = lerp(there, turned, lap[:, None])
        half = .5*self.d['hipBreadthSitting']+.034*self.size
        there[:, 0] = lerp(there[:, 0], there[:, 0]/(1+(abs(there[:, 0])/half)**6)**(1/6), lap)
        there[:, 2] = lift(there[:, 2])
        for i in np.flatnonzero(lap > 0):
            apart = np.hypot(*(there[legs, :2]-there[i, :2]).T)
            roof = (there[legs, 2]-.6*np.maximum(0, apart-.012*self.size)).max()+.009*self.size
            there[i, 2] = lerp(there[i, 2], min(there[i, 2], max(roof, level)), lap[i])
        move = there-posed
        offsets = np.zeros_like(points)
        some = np.flatnonzero(np.linalg.norm(move, axis=1) > .0004*self.size)
        offsets[some] = np.linalg.solve(matrix[some, :, :3], move[some][:, :, None])[:, :, 0]
        return offsets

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

    def top_weights(self, s, skirt=0.):
        p = np.array(s.p)
        k = self.size
        out = self.torso(p)
        if skirt:
            # Each half of a skirt goes with its thigh, almost all the way at the hem.
            down = skirt*smooth(self.h['hip']+.02*k, self.h['hip']-.17*k, p[:, 2])
            left = smooth(-.075*k, .075*k, p[:, 0])
            legs = {'thigh_l': down*left, 'thigh_r': down*(1-left)}
        else:
            # The hem follows the hips of the trousers under it.
            down = smooth(self.h['hip']+.075*k, self.h['hip']+.010*k, p[:, 2])
            legs = {name: down*value for name, value in self.leg_weights(p).items() if name != 'spine_01'}
        for name in list(out):
            out[name] = out[name]*(1-down)
        for name, value in legs.items():
            out[name] = out.get(name, 0)+value
        cloth = [name for name in out if name.startswith(('spine', 'neck', 'pelvis'))]
        for side, sign in (('l', 1), ('r', -1)):
            a, b, c = (self.j[n+side] for n in ('upperarm_', 'lowerarm_', 'hand_'))
            on = s.field('side')*sign > 0
            # The collarbone carries the cloth over the shoulder.
            lift = smooth(.25, .95, p[:, 0]/a[0])*smooth(self.h['armpit']-.03*k, a[2]-.01*k, p[:, 2])
            collar = np.zeros(len(p))
            for name in cloth:
                move = out[name]*lift*.85
                out[name] = out[name]-move
                collar += move
            # Distance along the cloth from the armhole, negative on the trunk. The
            # bend spreads over more cloth under the arm than on top of the shoulder.
            t = graph_distance(p, s.edges(), s.rings['armhole_'+side])*np.where(on, 1, -1)
            top = unit(np.cross(unit(b-a), [0, sign, 0]))
            under = smooth(.018*k, -.022*k, (p-a) @ (top*np.sign(top[2])))
            low, high = lerp(-.034, -.060, under)*k, lerp(.060, .115, under)*k
            share = smooth(0, 1, (t-low)/(high-low))
            total = collar.copy()
            for name in cloth:
                total += out[name]
                out[name] = out[name]*np.maximum(0, 1-2*share)
            # Its outer half and the back ride on the shoulder blade.
            outer = np.maximum(smooth(.45, .90, p[:, 0]/a[0]), smooth(-.01*k, .03*k, p[:, 1]-a[1])*smooth(.25, .6, p[:, 0]/a[0]))
            held = collar*np.maximum(0, 1-2*share)
            out['clavicle_'+side], out['scapula_'+side] = held*(1-outer), held*outer
            out['upperarm_half_'+side] = total*(1-abs(2*share-1))
            arm = total*np.maximum(0, 2*share-1)
            elbow = smooth(-.030*k, .030*k, (p-b) @ unit(unit(b-a)+unit(c-b)))*on
            for name, part in zip(forearm.STATIONS, forearm.cloth(forearm.along(p, b, c)).T):
                out[f'{name}_{side}'] = arm*elbow*part
            # A roll of the arm winds up between the shoulder and the elbow.
            down = (p-a) @ (b-a)/((b-a) @ (b-a))
            first, last = smooth(.30, .55, down), smooth(.58, .88, down)
            upper = arm*(1-elbow)
            out['upperarm_twist_01_'+side], out['upperarm_twist_02_'+side] = upper*(1-first), upper*first*(1-last)
            out['upperarm_'+side] = upper*first*last
        return out

    def leg_weights(self, p):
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
        def share(p):
            ankle, ball = self.j['foot_'+side], self.j['ball_'+side]
            toe = smooth(-.012*self.size, .022*self.size, (p-ball) @ unit((ball-ankle)*[1, 1, 0]))
            return {'foot_'+side: 1-toe, 'ball_'+side: toe}
        return share

    def make(self, outfit):
        self.parts = []
        for garment in OUTFITS[outfit].values():
            getattr(self, garment)()
        if self.sex:
            self.over_shoes()
        self.tuck()
        return self.merged()

    def over_shoes(self):
        """The leg of the trousers rests on the instep: its hem rises in front as far as the shoe needs."""
        cloth = next(part for part in self.parts if (part['slot'] == 'bottom').any())
        shoes = [part for part in self.parts if (part['slot'] == 'feet').any()]
        k, p = self.size, cloth['p']
        turns = 2*np.pi*np.arange(72)/72
        for side, shoe in zip('lr', shoes):
            knee, ankle = self.j['calf_'+side], self.j['foot_'+side]
            line = (knee-ankle)/(knee-ankle)[2]
            polar = lambda v: (np.hypot(*(v-ankle-np.outer(v[:, 2]-ankle[2], line))[:, :2].T),
                               np.arctan2(*(v-ankle-np.outer(v[:, 2]-ankle[2], line))[:, :2].T) % (2*np.pi))
            apart = lambda a, b: abs((a-b+np.pi) % (2*np.pi)-np.pi)
            far, facing = polar(shoe['p'])
            low = shoe['p'][:, 2]
            ids = np.flatnonzero((p[:, 0]*ankle[0] > 0) & (p[:, 2] < lerp(ankle[2], knee[2], .5)))
            out, turn = polar(p[ids])
            # How high the shoe comes at the distance of the hem, in every direction.
            bottom = p[ids, 2].min()
            hem = p[ids, 2] < bottom+.030*k
            need, room = np.zeros(len(turns)), np.zeros(len(turns))
            for i, at in enumerate(turns):
                rim = hem & (apart(turn, at) < .10)
                near = apart(facing, at) < .14
                if not rim.any() or not near.any():
                    continue
                edge = p[ids[rim], 2].min()
                # The opening of the shoe pushes the cloth out. What slopes away below it lifts the hem.
                shaft = near & (low > low[near].max()-.005*k)
                room[i] = max(0, far[shaft].max()+.011*k-out[rim].min())
                over = near & (far > out[rim].min()+room[i]-.003*k)
                need[i] = max(0, low[over].max()+.002*k-edge) if over.any() else 0
            for table in (need, room):
                table[:] = np.max([np.roll(table, j) for j in range(-2, 3)], axis=0)
                for _ in range(8):
                    table[:] = .5*table+.25*(np.roll(table, 1)+np.roll(table, -1))
            around = lambda table: np.interp(turn, [*turns, 2*np.pi], [*table, table[0]])
            # The cloth above it gathers over half the shin.
            share = smooth(bottom+.13*k, bottom+.025*k, p[ids, 2])
            away = p[ids]-ankle-np.outer(p[ids, 2]-ankle[2], line)
            away /= np.linalg.norm(away, axis=1, keepdims=True).clip(1e-9)
            p[ids] += np.outer(around(need)*share, line)+away*(around(room)*share)[:, None]

    def tuck(self):
        """What a top covers of the trousers stays under it and moves with it."""
        k = self.size
        top = next(part for part in self.parts if 'hem' in part)
        bottom = next(part for part in self.parts if (part['slot'] == 'bottom').any())
        hem, short = top['hem'], 'lap' not in top
        near = np.flatnonzero((top['p'][:, 2] < self.h['hip']+.16*k) & (abs(top['p'][:, 0]) < .8*self.j['upperarm_l'][0]+.02*k))
        q, p, w = top['p'][near], bottom['p'], bottom['weights']
        middle = np.array([0, .5*(q[:, 1].min()+q[:, 1].max())])
        some = np.flatnonzero(p[:, 2] > hem-.035*k)
        polar = lambda v: (np.hypot(*(v[:, :2]-middle).T), np.arctan2(*(v[:, :2]-middle).T))
        (far, turn), (out, facing) = polar(q), polar(p[some])
        nearest, room = np.zeros(len(some), int), np.zeros(len(some))
        for i, point in enumerate(p[some]):
            angle = abs((turn-facing[i]+np.pi) % (2*np.pi)-np.pi)
            level = max(point[2], hem+.004*k)
            nearest[i] = np.argmin((angle*out[i])**2+(q[:, 2]-level)**2)
            beside = (angle < .16) & (abs(q[:, 2]-level) < .014*k)
            # The waistband stays well inside, also when the back bends over it.
            room[i] = (far[beside].min() if beside.any() else far[nearest[i]])-lerp(.008, .018, smooth(hem+.01*k, hem+.04*k, point[2]))*k
        ramp = smooth(hem-.035*k, hem-.002*k, p[some, 2])
        held = np.where(out > room, lerp(1, room/out.clip(1e-6), ramp), 1)
        p[some, :2] = middle+(p[some, :2]-middle)*held[:, None]
        ramp = smooth(hem-.010*k, hem+(.020 if short else .060)*k, p[some, 2])
        for name in {*w, *top['weights']}:
            value = np.array(np.broadcast_to(w.get(name, 0.), len(p)), float)
            above = np.broadcast_to(top['weights'].get(name, 0.), len(top['p']))[near[nearest]]
            value[some] = lerp(value[some], above, ramp)
            w[name] = value

    def merged(self):
        """All parts as one mesh: points, quads, slots, charts and weights."""
        points, quads, slots, uv, lap, legs, start = [], [], [], [], [], [], 0
        names, rows = {}, []
        for part in self.parts:
            w = part['weights'](part['p']) if callable(part['weights']) else part['weights']
            for name in w:
                names.setdefault(name, len(names))
            rows.append((start, len(part['p']), w))
            lap.append(part.get('lap', np.zeros(len(part['p']))))
            legs.append(np.full(len(part['p']), (part['slot'] == 'bottom').any()))
            points.append(part['p'])
            quads.append(part['quads']+start)
            slots.append(part['slot'])
            uv.append(part['uv'])
            start += len(part['p'])
        matrix = np.zeros((start, len(names)))
        for first, count, table in rows:
            for name, value in table.items():
                matrix[first:first+count, names[name]] = value
        matrix = np.maximum(matrix-np.partition(matrix, -5, axis=1)[:, [-5]], 0) if matrix.shape[1] > 4 else matrix
        matrix /= matrix.sum(axis=1, keepdims=True).clip(1e-9)
        points = np.concatenate(points)
        return dict(points=points, seated=self.seated(points, list(names), matrix, np.concatenate(lap), np.concatenate(legs)), quads=np.concatenate(quads),
                    slots=np.concatenate(slots), uv=np.concatenate(uv), names=list(names), weights=matrix)
