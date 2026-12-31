"""A smile, a laugh and a polite smile modelled as finished faces.

A table says where each part of the face goes. The lips are laid as bands round
the arch of the teeth. The skin between bends as little as it can, with less
resistance along the fold from the nose past the corner, so the cheek and the
skin round the mouth are two pieces of one surface. The forms come on top: the
ball of the cheek, the fold, the roll under the lid and the pad of the chin.

Millimetres as in whole.py: x to the left, y back, z up. The table is in percent
of the height from the eyes to the chin.
"""
import numpy as np


def smooth(a, b, value):
    t = np.clip((np.asarray(value, float)-a)/(b-a), 0, 1)
    return t*t*(3-2*t)


# Part: box on the resting face (out from, to, up from, to), then its movement
# out, up and forward in the open smile and in the laugh. None stays with the jaw.
PARTS = {
    'forehead': ((0, 45, 30, 60), (0, 0, 0), (0, -.1, 0)),
    'brow, inner': ((6, 16, 12, 24), (0, 0, 0), (0, -.5, 0)),
    'brow, middle': ((20, 32, 16, 28), (0, -.2, 0), (0, -.8, .1)),
    'brow, outer': ((36, 48, 10, 22), (0, -.4, .1), (-.1, -1, .2)),
    'beside the eye': ((42, 54, -8, 8), (-.1, .4, .7), (-.2, .7, 1.3)),
    'under the eye': ((16, 38, -24, -12), (-.2, 3.8, 1.1), (-.4, 5, 1.6)),
    'cheek': ((24, 44, -44, -26), (2.6, 6.4, 2.7), (2.8, 9.3, 3.9)),
    'side of the cheek': ((48, 62, -50, -20), (2, 2.8, 1.2), (2.2, 3.7, 1.6)),
    'bridge': ((0, 6, -20, 0), (0, .1, 0), (0, .4, .1)),
    'wing of the nose': ((10, 16, -44, -34), (.3, 2, -.7), (.7, 4, -.9)),
    'fold, top': ((16, 22, -48, -38), (3.1, 5.2, -2.2), (3.8, 7.5, -3)),
    'fold, middle': ((22, 30, -58, -48), (5, 8, -3.6), (5.2, 9.2, -4.8)),
    'chin': ((0, 12, -92, -80), (0, 3, .2), None),
    'side of the chin': ((16, 28, -90, -76), (1.5, 4.5, -1), (3, 4, 0)),
    'jaw line': ((40, 55, -85, -60), (1.1, 2.1, .7), (1.4, 2.8, .9)),
    'under the nose': ((0, 5, -46, -41), (0, .9, -.8), (0, 1.5, -1.2)),
}
# The lips in percent: how far the edge of the upper lip rises in the middle, the
# opening, the corner (out, up, back), how far the lips go back in the middle,
# and what is left of the red and of the thickness of the upper and lower lip.
LIPS = {
    'polite': dict(rise=2.6, gap=0, corner=(4.4, 6.2, 4.3), back=2.7, wide=.08, red=(.85, .9), thick=(.7, .85)),
    'smile': dict(rise=4.8, gap=5.6, corner=(5, 7, 4.9), back=2.8, wide=.10, red=(.65, .8), thick=(.42, .78)),
    'laugh': dict(rise=5.4, gap=15.2, corner=(5.6, 6.8, 5.8), back=3.3, wide=.10, red=(.55, .8), thick=(.35, .75)),
}
FORMS = {'polite': .6, 'smile': 1., 'laugh': 1.5}
LIDS = {'polite': .7, 'smile': 1.75, 'laugh': 3.7}
POLITE = .7  # how far the face goes along with a smile of the mouth alone, against the felt one


def bowl(t, soft=.05):
    """How high the edge of the lower lip stands between its middle (0) and the
    corner (1). It falls steeply from the corner, but without a step there."""
    return ((1+soft)**.52-(1+soft-t**3)**.52)/((1+soft)**.52-soft**.52)


def wall(q, hard):
    """Depth of the front of teeth and gums at each point, infinite beside them."""
    out = np.full(len(q), np.inf)
    for i, point in enumerate(q):
        at = (abs(hard[:, 0]-point[0]) < 2) & (abs(hard[:, 2]-point[2]) < 2)
        if at.any():
            out[i] = hard[at, 1].min()
    return out


def behind(q, front, space):
    """How far back the points q go to lie this far behind the skin `front`."""
    gap = ((q[:, None, [0, 2]]-front[None][:, :, [0, 2]])**2).sum(axis=2)
    w = 1/(gap+.3)**2
    cover = (w@front[:, 1])/w.sum(axis=1)
    return np.where(gap.min(axis=1) < 16, (cover+space-q[:, 1]).clip(0, 6), 0)


class Sculptor:
    def __init__(self, face):
        self.face, p = face, face.p
        self.x, self.y, self.z = abs(p[:, 0]), p[:, 1], p[:, 2]
        middle = np.flatnonzero((self.x < 3) & (self.z > -140) & (self.y < 20) & ((face.d > 0) | (face.d > 90)))
        self.H = -self.z[middle[np.argmax(-self.z[middle]-.25*self.y[middle])]]/100
        self.xc, self.yc, self.zc = face.corner
        # Between the big eyes and the mouth of the smallest a cheek has less way to go.
        self.grown = .7+.3*float(smooth(.7, .8, self.H))
        self.front = -face.normal[:, 1]
        self.mirror()
        self.fold_line()
        self.laplace()

    def mirror(self):
        p = self.face.p
        self.twin = np.empty(len(p), int)
        for start in range(0, len(p), 512):
            q = p[start:start+512]*[-1, 1, 1]
            self.twin[start:start+512] = ((q[:, None]-p[None])**2).sum(axis=2).argmin(axis=1)
        self.paired = np.linalg.norm(p[self.twin]*[-1, 1, 1]-p, axis=1) < .3

    def even_sides(self, u):
        other = u[self.twin]*[-1, 1, 1]
        return np.where(self.paired[:, None], .5*(u+other), u)

    def fold_line(self):
        """Signed distance to the fold at rest, positive on the cheek, and the
        place along it from 0 above the wing to 1 below the corner."""
        H, xc, zc = self.H, self.xc, self.zc
        e = self.face.eye
        # The same course as SMILE in src/skin/creases.mjs, and a soft end below it.
        line = np.array([(.467*e, -25.8*H), (.59*e, -30.2*H), (.845*e, -42.4*H), (xc+7.3*H, zc+8.2*H), (xc+10*H, zc-.1*H), (xc+10.4*H, zc-8.6*H), (xc+9*H, zc-18*H)])
        t = np.linspace(0, len(line)-1, 121)
        k = np.clip(t.astype(int), 0, len(line)-2)
        w = (t-k)[:, None]
        a, b, c, d = line[(k-1).clip(0)], line[k], line[k+1], line[(k+2).clip(max=len(line)-1)]
        curve = .5*(2*b+(c-a)*w+(2*a-5*b+4*c-d)*w**2+(3*b-a-3*c+d)*w**3)
        q = np.column_stack((self.x, self.z))
        gap = q[:, None]-curve[None]
        i = np.linalg.norm(gap, axis=2).argmin(axis=1)
        step = np.gradient(curve, axis=0)[i]
        off = gap[np.arange(len(q)), i]
        side = np.sign(-(step[:, 0]*off[:, 1]-step[:, 1]*off[:, 0]))
        self.along = i/120
        self.off = -side*np.linalg.norm(off, axis=1)
        self.off *= np.sign(self.off[np.argmin((self.x-40*H)**2+(self.z+35*H)**2+1e6*(self.front < .1))])
        self.skin = (self.front > -.2) & (self.y < 25) & (self.face.d > 0)

    def laplace(self):
        """The matrix whose product with a surface is how much it bends."""
        p, tri, n = self.face.p, self.face.tri, len(self.face.p)
        H, d = self.H, self.face.d
        eye = np.hypot(np.hypot(self.x-self.face.eye, self.y), self.z)
        centre = np.column_stack((self.face.side*self.face.eye, np.zeros((n, 2))))
        # The pocket behind the lids faces the eye.
        pocket = (eye < 26) & (((centre-p)*self.face.normal).sum(axis=1) > 0) & (self.y > -11)
        self.skin &= ~pocket
        self.pocket = pocket
        still = (self.z > 62*H) | (self.z < -132*H) | (self.y > 62) | pocket | (d < -40)
        used = ~still
        ring = np.zeros(n, bool)
        for a, b in (self.face.edges.T, self.face.edges.T[::-1]):
            ring[a] |= used[b]
        self.free = np.flatnonzero(used)
        self.used, self.wide = used, used | ring
        a, b, weight = [], [], []
        self.area = np.zeros(n)
        for i in range(3):
            u, v, w = tri[:, i], tri[:, (i+1) % 3], tri[:, (i+2) % 3]
            e, f = p[v]-p[u], p[w]-p[u]
            size = np.linalg.norm(np.cross(e, f), axis=1).clip(1e-6)
            np.add.at(self.area, u, size/6)
            a += [v, w]
            b += [w, v]
            weight += [np.clip((e*f).sum(axis=1)/size, .05, 4)/2]*2
        self.area = self.area.clip(.3)
        a, b, weight = np.concatenate(a), np.concatenate(b), np.concatenate(weight)
        key, where = np.unique(a*n+b, return_inverse=True)
        weight = np.bincount(where, weight)
        a, b = key//n, key % n
        count = np.bincount(a, minlength=n)
        slot = np.arange(len(a))-(np.cumsum(count)-count)[a]
        self.near = np.repeat(np.arange(n)[:, None], count.max(), axis=1)
        self.pull = np.zeros((n, count.max(), 1))
        self.near[a, slot], self.pull[a, slot, 0] = b, weight
        self.sum = self.pull.sum(axis=1)

    def bend(self, q):
        return np.einsum('ijk,ijl->il', self.pull, q[self.near])-self.sum*q

    def solve(self, given, hold, parts, shape, soft):
        """The movement that has the values `given` where `hold`, meets the means
        in `parts` and otherwise bends least. `shape` is the bending it should
        have, `soft` how easily each point bends."""
        free = (self.used & ~hold)[:, None]
        w = (self.wide*soft/self.area)[:, None]
        means = np.zeros((len(parts), len(given)))
        for row, (ids, _, weight) in zip(means, parts):
            row[ids] = self.area[ids]/self.area[ids].sum()*weight
        want = np.array([weight*move for _, move, weight in parts])
        product = lambda q: free*(self.bend(w*self.bend(q))+means.T@(means@q))
        x = np.where(free, 0, given)
        r = free*(self.bend(w*shape)+means.T@want)-product(x)
        scale = free/(self.sum**2*w+(self.pull[:, :, 0]**2*w[self.near, 0]).sum(axis=1)[:, None]+(means**2).sum(axis=0)[:, None]+1e-9)
        # Conjugate gradients, the three axes side by side.
        y = scale*r
        step, size = y.copy(), (r*y).sum(axis=0)
        first = size.copy()
        for self.rounds in range(6000):
            m = product(step)
            a = size/(step*m).sum(axis=0).clip(1e-30)
            x += a*step
            r -= a*m
            y = scale*r
            last, size = size, (r*y).sum(axis=0)
            if (size < 1e-9*first.clip(1e-9)).all():
                break
            step = y+size/last.clip(1e-30)*step
        return x

    def lips(self, pose):
        """Where the points of the lips go, and which points those are."""
        face, H, v = self.face, self.H, LIPS[pose]
        ring = np.flatnonzero((abs(face.d) < .6) & (face.p[:, 0] > -.5))
        angle = np.arctan2(face.up, abs(face.across))
        top = face.up > 0
        edge = np.zeros_like(face.p)
        for half in (True, False):
            r = ring[(top[ring] == half) | (abs(face.across[ring]) > .995)]
            r = r[np.argsort(angle[r])]
            for c in range(3):
                edge[top == half, c] = np.interp(angle[top == half], angle[r], face.p[r, c])
        t = np.clip(edge[:, 0]/self.xc, 0, 1)
        out, up, back = (H*c for c in v['corner'])
        jaw = 0
        if pose == 'laugh':
            teeth = face.lower[(abs(face.lower[:, 0]) < 4)]
            teeth = teeth[np.argsort(teeth[:, 1])[:20]].mean(axis=0)[None]
            jaw = .8*(face.jaw({'expr_smile_duchenne': 1., 'expr_laugh': 1., 'expr_jaw_drop': .5}, teeth)-teeth)[0, 1]
        lift = np.where(top, v['rise'], v['rise']-v['gap'])*H
        rear = v['back']*H+np.where(top, 0, jaw)
        e = edge.copy()
        e[:, 0] = edge[:, 0]*(1+v['wide']+(out/self.xc-v['wide'])*t**2)
        # Closed lips share one line. Open ones part most in the middle.
        line = t**2.5 if pose == 'polite' else np.where(top, t**4, bowl(t))
        e[:, 2] += lift+(up-lift)*line-np.where(top & (pose != 'polite'), 4*H*t**4*(1-t**4), 0)
        e[:, 1] += rear+(back-rear)*t**2
        off = np.column_stack((self.x, self.y, self.z))-edge
        k = smooth(1, .8, t)
        off[:, 1] *= np.where(top, v['thick'][0], v['thick'][1])*k+.8*(1-k)
        off[:, 2] *= np.where(top, v['red'][0], v['red'][1]*(1-.3*t**2))*k+.75*(1-k)
        move = e+off-np.column_stack((self.x, self.y, self.z))
        move[:, 0] *= face.side
        move[self.x < .05, 0] = 0
        reach = np.where(top, 8.5, 9)-5.5*t**3
        return move, (face.d > -9) & (face.d < reach)

    def lids(self, pose):
        """The lids slide on the eye."""
        face, k = self.face, LIDS[pose]
        t = face.moves['expr_lid_tighten']
        low = self.z < 0
        outer = smooth(0, 9, self.x-face.eye)
        size = np.where(low, k, {'polite': 0*outer, 'smile': .45*outer, 'laugh': .7+.4*outer}[pose])*self.opening()
        wide = abs(self.x-face.eye)
        # Higher over the middle of the eye, so the lid makes an arch.
        move = t*(size*(1.32-.66*smooth(3, 12, wide)))[:, None]
        r = np.hypot(self.y, self.z)
        z = self.z+move[:, 2]
        slide = -np.sqrt((r*r-z*z).clip(1))-self.y
        move[:, 1] = move[:, 1]+np.where((r < 17) & (abs(move[:, 2]) > .01) & (self.y < -8), slide-move[:, 1], 0)*smooth(11, 5, wide)
        return move, (np.linalg.norm(t, axis=1) > .3) & (self.z > -self.rim(face)) & (self.z < 8)

    def opening(self):
        """Opening of the lids for each millimetre that the tightened lower lid
        rises, against 6 in the average adult."""
        t = self.face.moves['expr_lid_tighten'][:, 2]
        near = (abs(self.x-self.face.eye) < 3) & (self.front > -.5) & (abs(self.z) < 9) & (self.y < 0)
        low, high = near & (t > .6*t[near].max()), near & (t < .6*t[near].min())
        return (self.z[high].min()-self.z[low].max())/t[low].max()/6

    def rim(self, face):
        """How far below the eye the edge of the lower lid reaches, with a margin."""
        lid = (face.moves['expr_lid_tighten'][:, 2] > .9) & (self.z < 0)
        return -self.z[lid & (np.hypot(self.y, self.z) < face.ball+1.8)].min()+.5

    def forms(self, pose):
        """What lies on the moved skin, along its normal."""
        face, H, s = self.face, self.H, FORMS[pose]
        ball = np.exp(-(((self.x-face.eye-3*H)/(14*H))**2+((self.z+37*H)/(12*H))**2))
        return s*self.grown*H**2*1.8*ball*self.skin

    def round(self):
        """How round the skin should be in the finished face, one over the radius,
        and how much that counts at each point."""
        H, off, along = self.H, self.off/self.H, self.along
        young = .5+.5*smooth(.72, .98, H)
        skin = self.skin*(self.front > 0)
        # The cheek is full down to the fold and turns over in its last millimetres.
        cheek = smooth(0, 2, off)*smooth(30, 18, off)*smooth(0, .2, along)*smooth(-8*H, -20*H, self.z)*smooth(-92*H, -76*H, self.z)
        curve = np.where(off < 5, .075, .03)*young
        if self.face.fine:
            # Fine skin bends right at the fold, so the cheek has to flatten towards the lower end.
            cheek = cheek*np.where(off > 0, smooth(1, .6, along), 1)
        # The skin between nose and lip is flat, and so is the way from lid to cheek.
        lip = smooth(1, -2, off)*smooth(38, 30, self.face.d)*(self.face.up > .1)*(self.z < -40*H)*(self.front > .3)
        lid = smooth(-5*H, -7*H, self.z)*smooth(-22*H, -15*H, self.z)*smooth(14*H, 21*H, self.x)*smooth(58*H, 48*H, self.x)
        curve = np.where(lid > cheek, .012, np.where(lip > cheek, .008, curve))
        return curve, np.maximum(np.maximum(.9*cheek*young, .92*lip), .9*lid*smooth(.68, .85, H))*skin

    def comb(self, u, loose):
        """Even the movement out along the fold and keep it as it is across it.
        Triangles that turn more than their neighbours would break the line."""
        H, off, run = self.H, self.off, 58*self.H*self.along
        share = smooth(9*H, 6*H, abs(off))*smooth(0, .06, self.along)*smooth(1, .9, self.along)*(self.skin & (self.front > 0) & loose & self.used)
        out = u.copy()
        for side in (1, -1):
            near = np.flatnonzero((share > 0) & (self.face.p[:, 0]*side > 0))
            db, dr = off[near]-off[near, None], run[near]-run[near, None]
            weight = np.exp(-.5*((dr/(5*H))**2+(db/(1.8*H))**2))
            basis = np.stack((np.ones_like(db), db, db**2, dr), axis=2)
            left = np.einsum('ij,ijk,ijl->ikl', weight, basis, basis)+1e-6*np.eye(4)
            fit = np.linalg.solve(left, np.einsum('ij,ijk,jc->ikc', weight, basis, u[near]))[:, 0]
            out[near] += share[near, None]*(fit-u[near])
        return out

    def clear(self, u, pose):
        """Keep the skin in front of the gums and the lining between the two."""
        face, p = self.face, self.face.p
        jaw = face.lower
        if pose == 'laugh':
            jaw = face.jaw({'expr_smile_duchenne': 1., 'expr_laugh': 1., 'expr_jaw_drop': .5}, jaw)
        near = (face.d < 40) & (self.x < 40)
        for half, rest, hard in ((face.up > 0, face.upper, face.upper), (face.up <= 0, face.lower, jaw)):
            skin = np.flatnonzero(near & half & (face.d > 7) & (self.front > .1))
            room = wall(p[skin], rest)-p[skin, 1]
            short = p[skin, 1]+u[skin, 1]-wall(p[skin]+u[skin], hard)+np.minimum(2.8, .8*room)
            push = np.zeros(len(p))
            push[skin] = np.where(np.isfinite(short), short.clip(0), 0)
            a, b = face.edges.T
            for _ in range(9):
                wide = push.copy()
                np.maximum.at(wide, a, 0.9*push[b])
                np.maximum.at(wide, b, 0.9*push[a])
                push = np.where(near & half & (face.d > -9), wide, 0)
            u[:, 1] -= face.even(push, near & half & (face.d > -9), 6)
            inner = np.flatnonzero(near & half & (face.d < -9) & (face.d > -50) & (self.y < 0))
            u[inner, 1] += behind(p[inner]+u[inner], p[skin]+u[skin], 1.2)
        # The skin of the lids lies on the eye, and the pocket behind them.
        lid = np.flatnonzero(self.skin & (self.y < -3) & (abs(self.x-face.eye) < 16) & (abs(self.z) < 20))
        q = p[lid]+u[lid]
        ball = (face.ball+.5)**2-(abs(q[:, 0])-face.eye)**2-q[:, 2]**2
        u[lid, 1] -= np.where(ball > 0, (q[:, 1]+np.sqrt(ball.clip(0))).clip(0), 0)
        inner = np.flatnonzero(self.pocket & (self.z < -5) & (self.y < 2))
        u[inner, 1] += behind(p[inner]+u[inner], p[lid]+u[lid], 1)
        return u

    def pose(self, pose):
        face, H = self.face, self.H
        jaw = .5*face.moves['expr_jaw_drop'] if pose == 'laugh' else np.zeros_like(face.p)
        lips, laid = self.lips(pose)
        lids, lid = self.lids(pose)
        form = self.forms(pose)[:, None]*face.normal
        base = jaw+form
        given, hold = np.zeros_like(face.p), laid | lid
        given[laid], given[lid] = (lips-base)[laid], (lids-base)[lid]
        parts = []
        a = self.x/H, self.z/H
        for box, *aims in PARTS.values():
            aim = aims[pose == 'laugh']
            if aim:
                aim = [(POLITE if pose == 'polite' else 1)*(1 if box[2] < -74 else self.grown)*v for v in aim]
            inside = (a[0] >= box[0]) & (a[0] <= box[1]) & (a[1] >= box[2]) & (a[1] <= box[3]) & (self.front > .1) & (face.d > 0) & ~hold & (self.y < 40)
            for s in (1, -1):
                ids = np.flatnonzero(inside & (face.p[:, 0]*s > -.01))
                ids = ids[self.used[ids]]
                if len(ids):
                    total = np.zeros(3) if aim is None else np.array([s*aim[0], -aim[2], aim[1]])*H
                    share = self.area[ids]/self.area[ids].sum()
                    # In a laugh the parts of the chin are measured from the open jaw.
                    own = share@(form if box[2] < -74 else base)[ids]
                    parts.append((ids, total-own, 3.))
        curve, count = self.round()
        shape = -count[:, None]*(2*(curve*self.area)[:, None]*face.normal+self.bend(face.p+base))
        crease = np.exp(-(self.off/(2.2*H))**2)*smooth(0, .15, self.along)*smooth(1, .72, self.along)*self.skin
        soft = 1-.88*crease*smooth(.6, 1.05, H)
        u = self.solve(given, hold, parts, shape, soft)+base
        # The points along the fold lie unevenly. Take out the dents between them.
        share = .5*np.exp(-(self.off/(7*H))**2)*smooth(.1, .25, self.along)*(self.skin & (self.front > 0) & ~hold & self.used)
        u += face.even(face.p+u, share, 2)-face.p-u
        u = self.comb(u, ~hold)
        return self.even_sides(self.clear(self.even_sides(u), pose))


def poses(face):
    """The finished open smile, laugh and smile with closed lips, as movements from rest."""
    sculptor = Sculptor(face)
    return [sculptor.pose(name) for name in ('smile', 'laugh', 'polite')]
