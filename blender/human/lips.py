"""A chart of the lips, and the mouth shapes that are built on it.

The chart flattens the mouth to polar coordinates. The angle runs round the
opening and the radius is the distance along the skin from the line where the
lips meet, positive on the face and negative inside. Every shape is an operation
on the cross-section of a lip (roll it, lift it, push it forward), so it follows
any face, and the same chart tells the runtime where the lips touch.
"""
import copy
import heapq

import numpy as np

from .source import smooth

SPAN = 60.  # Millimetres of skin per unit of radius in the exported chart.
AWAY = 0., 0., 9.  # Where the chart puts skin that is out of reach of the mouth.
DROOP = .7  # Millimetres from the middle of resting lips down to the corners.
WAVE = .75  # How far the line between resting lips swings up and down, in millimetres.
BOW, KNOB, PAD, TUCK = .5, .6, .6, .9  # Height of the cupid's bow, and how far the knob, the pads and the corners stand out or back.
BEHIND = 1.8  # Millimetres from the front of the lower lip back to where the lips meet.
# A smile, in millimetres: how far the middle and the corners of the mouth rise
# beside what the source shape does, how far the middle of each lip goes back
# against the teeth, how much of their height and thickness the lips lose, and by
# what share of its width the mouth grows beside the source shape.
LIFT = (3., 4.)
LEAN = (3.6, 3.2)
THIN = (.4, .3)
FLAT = (.35, .25)
WIDE = {'smile': .28, 'expr_smile_duchenne': .36, 'expr_smile_social_l': .2, 'expr_smile_social_r': .2}
# Order matters: contract.json appends these to the expression targets.
TARGETS = ('expr_lip_seal', 'expr_lip_tuck', 'expr_lip_roll', 'expr_lip_funnel', 'expr_lower_lip_depress',
           'expr_cheek_puff_l', 'expr_cheek_puff_r', 'expr_cheek_suck')


class Chart:
    def __init__(self, source, rest):
        self.size = source.height/1745
        self.ring = self._ring(source, rest)
        near = np.linalg.norm(rest[source.body]-rest[self.ring].mean(axis=0), axis=1) < .11*source.height/1.745
        ids = source.body[near]
        lookup = np.full(len(rest), -1)
        lookup[ids] = np.arange(len(ids))
        links = [[] for _ in ids]
        faces = [source.body[np.array(f)] for f in source.faces]
        for f in faces:
            f = lookup[f]
            if (f < 0).any():
                continue
            pairs = [(f[i-1], f[i]) for i in range(len(f))]+([(f[0], f[2]), (f[1], f[3])] if len(f) == 4 else [])
            for a, b in pairs:
                length = np.linalg.norm(rest[ids[a]]-rest[ids[b]])
                links[a].append((b, length))
                links[b].append((a, length))
        # Shortest paths over the skin from the line where the lips meet.
        ring = lookup[self.ring]
        reach = np.full(len(ids), np.inf)
        origin = np.full(len(ids), -1)
        queue = [(0., int(i), int(i)) for i in ring]
        while queue:
            d, i, start = heapq.heappop(queue)
            if d >= reach[i]:
                continue
            reach[i], origin[i] = d, start
            for j, length in links[i]:
                if d+length < reach[j]:
                    heapq.heappush(queue, (d+length, j, start))
        found = np.isfinite(reach)
        angle = np.full(len(ids), np.nan)
        angle[ring] = self._angles(rest)
        # The ring splits the skin in two. The part with the nose is outside.
        inside = np.ones(len(ids), bool)
        blocked = np.zeros(len(ids), bool)
        blocked[ring] = True
        start = int(np.argmin(rest[ids, 1]+1e3*blocked))
        inside[start], stack = False, [start]
        while stack:
            for j, _ in links[stack.pop()]:
                if inside[j] and not blocked[j]:
                    inside[j] = False
                    stack.append(j)
        self.ids = ids
        phi = angle[origin]
        # Even out the angle, which the nearest-path rule leaves in steps.
        wave = np.column_stack((np.cos(phi), np.sin(phi)))
        fixed = blocked | ~found
        a = np.repeat(np.arange(len(ids)), [len(l) for l in links])
        b = np.array([j for l in links for j, _ in l])
        for _ in range(6):
            total = np.zeros_like(wave)
            np.add.at(total, a, np.nan_to_num(wave[b]))
            mean = total/np.bincount(a, minlength=len(ids)).clip(1)[:, None]
            wave[~fixed] = mean[~fixed]
        wave /= np.linalg.norm(wave, axis=1, keepdims=True).clip(1e-9)
        wave[~found] = 0        # skin that no path joins to the mouth
        self.wave = wave
        self.across, self.upper = wave[:, 0], wave[:, 1]
        self.d = np.where(blocked, 0, np.where(inside, -1, 1))*reach/self.size
        self.inside = inside & ~blocked
        self.known = found
        self.links = (a, b)

    def finer(self, skin):
        """The chart with the points that finer.py added to the skin."""
        out, count, sources = copy.copy(self), skin.source, len(self.ids)
        known = np.zeros(count)
        known[self.ids[self.known]] = 1
        d, wave = np.zeros(count), np.zeros((count, 2))
        d[self.ids[self.known]], wave[self.ids] = self.d[self.known], self.wave
        new = np.arange(count, skin.count)
        ids = np.concatenate((self.ids, new[skin.carry(known, True)[count:] > .999]))
        more = ids[sources:]
        out.ids, out.known = ids, np.concatenate((self.known, np.ones(len(more), bool)))
        out.d = np.concatenate((self.d, skin.carry(d)[more]))
        turn = skin.carry(wave)[more]
        out.wave = np.concatenate((self.wave, turn/np.linalg.norm(turn, axis=1, keepdims=True).clip(1e-9)))
        out.across, out.upper = out.wave.T
        inside = np.zeros(count)
        inside[self.ids] = self.inside
        out.inside = np.concatenate((self.inside, skin.carry(inside, True)[more] > .5))
        lookup = np.full(skin.count, -1)
        lookup[ids] = np.arange(len(ids))
        pairs = lookup[np.array([edge for edge in skin.around])]
        pairs = pairs[(pairs >= 0).all(axis=1)]
        out.links = np.concatenate((pairs[:, 0], pairs[:, 1])), np.concatenate((pairs[:, 1], pairs[:, 0]))
        out.ring = np.array(skin.loop(self.ring[0], skin.near((self.ring[0], self.ring[1]))))
        return out

    def even(self, values, weight, rounds=8):
        """Average values with their neighbours on the skin, where there is weight."""
        a, b = self.links
        count = np.bincount(a, minlength=len(values)).clip(1)[:, None]
        for _ in range(rounds):
            total = np.zeros_like(values)
            np.add.at(total, a, values[b])
            values = values+.5*np.reshape(weight, (-1, 1))*(total/count-values)
        return values

    @staticmethod
    def _ring(source, rest):
        """The closed edge loop through the lowest point of the upper lip."""
        body = source.body
        lips = np.intersect1d(source.groups['lips'], body)
        middle = lips[abs(rest[lips, 0]) < 5e-4]
        around = {}
        for f in source.faces:
            f = body[np.array(f)]
            for i in range(len(f)):
                around.setdefault(int(f[i]), []).append(f)
        # The seam: the closest pair of facing points on the midline.
        order = middle[np.argsort(rest[middle, 1])]
        z = rest[middle, 2]
        best = None
        for i in middle:
            for j in middle:
                rise = rest[i, 2]-rest[j, 2]
                if 0 < rise < .002 and abs(rest[i, 1]-rest[j, 1]) < .0025:
                    depth = rest[i, 1]+rest[j, 1]
                    linked = any(i in f and j in f for f in around[int(i)])
                    if not linked and (best is None or rise+.3*abs(rest[i, 1]-rest[j, 1]) < best[0]):
                        best = (rise+.3*abs(rest[i, 1]-rest[j, 1]), int(i), int(j))
        _, start, partner = best

        def step(previous, current):
            """Leave a four-way corner by the edge opposite to the one entered."""
            faces = around[current]
            touching = {int(v) for f in faces if previous in f for v in f}
            links = {int(f[(k+s) % len(f)]) for f in faces for k in [list(f).index(current)] for s in (1, -1)}
            ahead = [v for v in links if v not in touching]
            return ahead[0] if len(ahead) == 1 else None

        # Of the four edges at the start, one pair runs sideways.
        links = {int(f[(k+s) % len(f)]) for f in around[start] for k in [list(f).index(start)] for s in (1, -1)}
        first = max(links, key=lambda v: rest[v, 0])
        loop = [start, first]
        while loop[-1] != start and len(loop) < 200:
            following = step(loop[-2], loop[-1])
            if following is None:
                raise ValueError('The lips have no closed edge loop')
            loop.append(following)
        return np.array(loop[:-1])

    def _angles(self, rest):
        """The corners lie at 0 and pi, the upper lip in between."""
        x = rest[self.ring, 0]
        left, right = int(np.argmax(x)), int(np.argmin(x))
        n = len(x)
        length = np.linalg.norm(rest[np.roll(self.ring, -1)]-rest[self.ring], axis=1)
        angle = np.zeros(n)
        for start, stop, first in ((left, right, 0.), (right, left, np.pi)):
            path = [(start+k) % n for k in range((stop-start) % n+1)]
            s = np.concatenate(([0], np.cumsum(length[path[:-1]])))
            angle[path[:-1]] = first+np.arccos(np.clip(1-2*s[:-1]/s[-1], -1, 1))
        # The loop may run either way round.
        top = rest[self.ring, 2][np.sin(angle) > .8].mean() > rest[self.ring, 2][np.sin(angle) < -.8].mean()
        return angle if top else -angle

    def plane(self, count):
        """Chart coordinates about the middle of the mouth, for every source vertex."""
        out = np.tile(AWAY, (count, 1))
        ok = self.known
        radius = 1+np.maximum(self.d[ok], -.9*SPAN)/SPAN
        out[self.ids[ok]] = np.column_stack((.25*self.wave[ok]*radius[:, None], np.zeros(ok.sum())))
        return out


def flat(plane):
    """The chart as texture coordinates. Skin beyond its reach sits at (9, 9)."""
    near = (np.hypot(*plane[:, :2].T) < .25*(1+58/SPAN)) & (plane[:, 2] < 1e-6)
    return np.where(near[:, None], .5+plane[:, :2], 9)


def write(obj, plane):
    """Store the chart as a second UV set."""
    uv = flat(plane)
    corners = np.empty(len(obj.data.loops), int)
    obj.data.loops.foreach_get('vertex_index', corners)
    layer = obj.data.uv_layers.get('Lips') or obj.data.uv_layers.new(name='Lips', do_init=False)
    layer.uv.foreach_set('vector', uv[corners].astype(np.float32).ravel())


def normals(source, xyz):
    skin = xyz[source.body]
    tri = np.array([(f[0], a, b) for f in source.faces for a, b in zip(f[1:], f[2:])])
    a, b, c = skin[tri].transpose(1, 0, 2)
    out = np.zeros_like(xyz)
    np.add.at(out, source.body[tri].ravel(), np.repeat(np.cross(b-a, c-a), 3, axis=0))
    return out/np.linalg.norm(out, axis=1, keepdims=True).clip(1e-9)


class Lips:
    """Operations on the cross-sections of the two lips, in millimetres."""

    def __init__(self, ctx):
        self.chart = c = ctx.lips
        self.k = ctx.source.height/1745
        self.p = ctx.rest[c.ids]
        self.size = len(ctx.rest)
        ring = np.searchsorted(c.ids, c.ring)
        self.ring = {}
        for side in (1, -1):
            pick = ring[c.upper[ring]*side >= -1e-6]
            self.ring[side] = pick[np.argsort(c.across[pick])]
        # Halves of the mouth, meeting softly in the corners.
        self.top = smooth(-.35, .35, c.upper)
        self.low = 1-self.top
        turn = .75*c.across
        self.out = np.column_stack((np.sin(turn), -np.cos(turn), 0*turn))
        self.along = np.column_stack((np.cos(turn), np.sin(turn), 0*turn))
        self.core = {side: self.column(self.p, side)+[0, 0, side*.006*self.k] for side in (1, -1)}

    def column(self, values, side):
        """Values on the contact line of one lip, spread over its columns."""
        i = self.ring[side]
        return np.stack([np.interp(self.chart.across, self.chart.across[i], v) for v in values[i].T], axis=1)

    def near(self, inner, outer, soft=1.):
        """1 on the lip itself, fading over the skin and over the lining."""
        d = self.chart.d
        return smooth(outer, soft*outer*.42, d)*smooth(-inner, -inner*.45, d)

    def body(self, power=2.):
        """Strength along the lip: full in the middle, none in the corners."""
        return 1-np.abs(self.chart.across)**power

    def roll(self, moved, degrees, side, weight):
        """Turn a lip about its core. Positive turns the red part inwards."""
        angle = np.radians(degrees)*weight*side
        r = self.p+moved-self.core[side]
        axis = self.along
        c, s = np.cos(angle)[:, None], np.sin(angle)[:, None]
        spun = r*c+np.cross(axis, r)*s+axis*(r*axis).sum(axis=1, keepdims=True)*(1-c)
        return moved+(spun-r)*(self.top if side > 0 else self.low)[:, None]

    def push(self, weight, forward=0., up=0., wide=0.):
        """Move by millimetres, `wide` scales the distance from the middle."""
        shift = self.out*np.reshape(forward, (-1, 1))+np.array([0, 0, 1.])*np.reshape(up, (-1, 1))
        shift = shift+np.array([1., 0, 0])*(self.p[:, [0]]/self.k*wide)
        return shift*np.reshape(weight, (-1, 1))*self.k

    def full(self, moved, cheeks=False):
        """Displacement of every vertex. Around the lips the skin rests on bone
        and gives way by little more than a millimetre. Only soft `cheeks` give more."""
        d = self.chart.d
        back = -(moved*self.out).sum(axis=1)/self.k
        room = 1.4+7*smooth(24, 7, d)
        press = np.where(d > 0, np.maximum(0, back-room), 0)
        if cheeks:
            press *= smooth(28, 18, abs(self.p[:, 0])/self.k)
        out = np.zeros((self.size, 3))
        out[self.chart.ids] = moved+self.out*(press*self.k)[:, None]
        return out

    def meet(self, moved, press=.0):
        """Close what gap a shape leaves between the two contact lines."""
        gap = self.column(self.p+moved, 1)-self.column(self.p+moved, -1)
        rest = self.column(self.p, 1)-self.column(self.p, -1)
        gap = (gap-rest)*[0, 0, 1]+[0, 0, press*self.k]
        near = self.near(14, 26)[:, None]
        return moved+.5*near*gap*(self.low-self.top)[:, None]


def wave(chart, across):
    """How far the line between resting lips swings up, in millimetres."""
    return WAVE*smooth(14, 3, abs(chart.d))*(np.exp(-((across-.4)/.22)**2)-.75*np.exp(-(across/.2)**2))


def level(source, rest):
    """Let the corners of a resting mouth lie a little below its middle, as they do on
    average faces. The source curves them up, and every sound and expression would keep
    that as a smile. Lips and cheeks follow, softer with distance."""
    c, k = Chart(source, rest), source.height/1745
    seam, p = rest[c.ring], rest[c.ids]
    half = abs(seam[:, 0]).max()
    along, middle = abs(seam[:, 0])/half, seam[abs(seam[:, 0]) < .1*half, 2].mean()
    curve = np.linalg.lstsq(np.column_stack((along**2, along**4)), seam[:, 2]-middle, rcond=None)[0]
    t = abs(p[:, 0])/half
    line = curve[0]*np.minimum(t, 1)**2+curve[1]*np.minimum(t, 1)**4
    down = (line+DROOP*k*np.minimum(t, 1)**2)*smooth(2, 1, t)
    away, depth = (p[:, 2]-middle-line)/k, (p[:, 1]-seam[along > .9, 1].mean())/k
    out = rest.copy()
    down *= np.where(away > 0, smooth(27, 6, away), smooth(-32, -7, away))*smooth(45, 18, depth)
    # The line climbs steeply to the corners. The folds of skin inside them go down together.
    out[c.ids, 2] -= c.even(down[:, None], smooth(.5, .8, t), 40)[:, 0]
    # The line dips under the small knob in the middle of the upper lip and rises over
    # the two pads of the lower one. The corners tuck into the cheeks.
    at = lambda middle, width: np.exp(-((t-middle)/width)**2)
    border = at(0, 1)*smooth(1.5, 5, c.d)*smooth(17, 9, c.d)
    upper, lower = smooth(-.3, .3, c.upper), smooth(.3, -.3, c.upper)
    out[c.ids, 2] += k*(wave(c, t)+border*upper*BOW*(at(.2, .12)-at(0, .09)))
    out[c.ids, 1] -= k*border*(KNOB*upper*at(0, .17)+PAD*lower*(at(.34, .2)-.6*at(0, .1)))
    out[c.ids, 1] += k*TUCK*at(1, .17)*smooth(11, 2, abs(c.d))
    return out


def close(source, rest):
    """Let resting lips meet close behind the front of the lower one, as relaxed
    lips do. Further back, the shade under the upper lip looks like an open mouth."""
    c, k = Chart(source, rest), source.height/1745
    p = rest[c.ids]
    outer = np.where(~c.inside & (c.upper < -.05) & (c.d < 16))[0]
    out = rest.copy()
    for side in (1, -1):
        ring = np.searchsorted(c.ids, c.ring[c.upper[np.searchsorted(c.ids, c.ring)]*side >= -1e-6])
        ring = ring[np.argsort(c.across[ring])]
        front = np.array([p[outer[abs(c.across[outer]-a) < .12], 1].min() for a in c.across[ring]])
        a = c.across[ring]
        # An even curve along the lip, down to nothing before the corners.
        even = np.vander(a**2, 3)
        ahead = np.maximum(0, even @ np.linalg.lstsq(even, p[ring, 1]-front-BEHIND*k, rcond=None)[0])*smooth(.75, .3, abs(a))
        near = smooth(9, .5, c.d)*smooth(-10, -2, c.d)*smooth(-.1, .1, c.upper*side+.1*(c.d == 0))
        out[c.ids, 1] -= near*np.interp(c.across, a, ahead)
    return out


def targets(ctx):
    """The new mouth shapes, added to ctx.expression in contract order."""
    lip = Lips(ctx)
    c, k, p = lip.chart, lip.k, lip.p
    jaw = ctx.expression['jaw_open']
    zero = np.zeros_like(p)
    middle, soft = lip.body(4), lip.body(2)
    # A wide jaw stretches the lower lip down over the teeth it has to clear.
    lower = ctx.source.groups['helper-lower-teeth']
    wide = np.linalg.norm(jaw[lower], axis=1).max()
    stretch = lip.full(lip.push(lip.near(15, 24)*lip.low, up=-2.4*lip.body(5)))
    for name in ('jaw_open', 'expr_jaw_drop'):
        ctx.expression[name] += stretch*(np.linalg.norm(ctx.expression[name][lower], axis=1).max()/wide)
    drop = jaw[c.ids]
    out = {}
    # A smile starts from the level mouth and ends as high as before.
    left = smooth(-8*k, 8*k, ctx.rest[:, :1])
    for name, side in (('smile', 1), ('expr_smile_duchenne', 1), ('expr_smile_social_l', left), ('expr_smile_social_r', 1-left)):
        ctx.expression[name] += side*ctx.lowered
    corner = smooth(.62, .97, abs(c.across))

    # A smile stretches the lips flat over the teeth. The upper one turns thin
    # and the corners travel up and back.
    near = lip.near(14, 30)
    # Beside the front teeth the arch curves back, and tight lips follow it.
    side = smooth(.2, .75, abs(c.across))
    lean = lip.near(30, 30)*(-(LEAN[0]+(6.4-LEAN[0])*side)*lip.top-(LEAN[1]+(5.6-LEAN[1])*side)*lip.low)
    for s, part, flat in ((1, lip.top, FLAT[0]), (-1, lip.low, FLAT[1])):
        ahead = ((p-lip.column(p, s))*lip.out).sum(axis=1)/k
        lean = lean-flat*part*lip.near(14, 24)*soft*np.clip(ahead, -5, 8)
    # At full strength they also slide a good four millimetres out along the arch.
    # The cheek beside them gives way far out, the nose and the chin hold still.
    seam = p[lip.ring[-1]].mean(axis=0)
    beyond = (abs(p[:, 0])-abs(p[lip.ring[1], 0]).max()).clip(0)
    slide = lip.near(16, 90)*smooth(1, .2, np.hypot(beyond/(42*k), (p[:, 2]-seam[2])/(26*k)))
    # The whole line of the mouth bends up, not its ends alone.
    along = LIFT[0]+(LIFT[1]-LIFT[0])*smooth(.5, 1, abs(c.across))
    # Pulled wide, the lips lose height. The skin around them stretches flat.
    border = smooth(28, 10, c.d)*smooth(0, 2, c.d)*soft
    tall = [(p[:, 2]-lip.column(p, s)[:, 2])/k for s in (1, -1)]
    thin = -border*(THIN[0]*lip.top*np.clip(tall[0], 0, 11)+THIN[1]*lip.low*np.clip(tall[1], -11, 0))
    # The corner stays ahead of the arch, together with the skin and the lining beside it.
    ease = lip.near(30, 30)*smooth(.75, .97, abs(c.across))
    # Skin gathers softly in the corner instead of folding over itself.
    pinch = smooth(.8, .97, abs(c.across))*smooth(-14, -6, c.d)*smooth(26, 10, c.d)
    for name, wide in WIDE.items():
        share = {'l': smooth(-.3, .5, c.across), 'r': smooth(.3, -.5, c.across)}.get(name[-1] if name[-2] == '_' else '', 1)
        move = lip.roll(zero, 14, 1, lip.near(14, 15)*soft*share)
        move = lip.roll(move, 8, -1, lip.near(14, 18)*soft*share)
        move = lip.meet(move)
        move += lip.push(slide*share, wide=wide)+lip.push(near*share, up=along)+lip.push(share, up=thin)
        move += lip.push(share, forward=lean)
        ctx.expression[name] += lip.full(move)
        ctx.expression[name][c.ids, 1] -= 1.3*k*ease*share
        ctx.expression[name][c.ids] = c.even(ctx.expression[name][c.ids], pinch)
    move = lip.push(slide, wide=.16)+lip.push(slide*side, forward=-1.)+lip.push(1, forward=.45*lean)
    ctx.expression['expr_lip_stretch'] += lip.full(move)

    # Drawn together and forward, like the neck of a pouch. The jaw opens it.
    # The pull inwards dies out below the nose, which stands on bone and gristle.
    below = smooth(25, 3, (p[:, 2]-seam[2])/k)
    near, wide = lip.near(12, 34), lip.near(13, 42)*below
    move = lip.push(near, forward=6.4*(.45+.55*soft))
    # The upper lip comes down over its teeth, so the line between them sinks in the middle.
    move += lip.push(wide, wide=-.30)+lip.push(near, up=-1.5-1.8*lip.body(2))
    # What the mouth loses in width the red gains in height, but only in the
    # middle: seen from the front it is a lens that tapers to the corners.
    red = smooth(0, 8, c.d)*smooth(26, 9, c.d)
    side = smooth(.25, .75, abs(c.across))*smooth(1, .85, abs(c.across))
    move += lip.push(red*(lip.body(2)-.75*side), up=2.4*lip.top-lip.low, forward=1.8*lip.top)
    move = lip.roll(move, -18, 1, near*soft)
    move = lip.roll(move, -10, -1, near*soft)
    # Tight lips lose the wave of the line between them.
    plain = lip.push(1., up=-wave(c, abs(p[:, 0])/abs(ctx.rest[c.ring, 0]).max()))
    ctx.expression['expr_lip_pucker'] = lip.full(lip.meet(move)+1.2*plain)

    # Undo what the jaw does to the lips. The runtime scales it to the opening.
    gap = lip.column(drop, 1)-lip.column(drop, -1)
    near = lip.near(17, 40, 1.15)[:, None]
    out['expr_lip_seal'] = lip.full(near*(.74*lip.low-.26*lip.top)[:, None]*gap)

    # The lower lip slides back under the upper teeth. The jaw makes room.
    part = .105
    lower, upper = lip.near(16, 30), lip.near(12, 24)
    move = lip.roll(zero, 27, -1, lower*middle)
    move += lip.push(lower*lip.low*middle, forward=-3.3, up=.8)
    move += lip.push(lower*corner, up=.9)
    move += lip.push(upper*lip.top*soft, forward=.3, up=.2)
    # Beside the bite the lips stay together.
    move += (lip.meet(move)-move)*smooth(.45, .8, abs(c.across))[:, None]
    move += part*(gap*(.74*lip.low-.26*lip.top)[:, None]*near)
    out['expr_lip_tuck'] = lip.full(move)+part*jaw

    # Both lips turn inwards and tighten against the teeth.
    near = lip.near(16, 27)
    move = lip.roll(zero, 44, 1, near*lip.body(3))
    move = lip.roll(move, 48, -1, near*lip.body(3))
    move += lip.push(near, forward=-1.6*middle, wide=.03)
    # The skin beside the red parts bulges over the squeezed ring.
    bulge = smooth(9, 17, c.d)*smooth(34, 20, c.d)
    move += lip.push(bulge*soft, forward=1.3)
    out['expr_lip_roll'] = lip.full(lip.meet(move)+plain)

    # Forward, open and flared, with the corners drawn in.
    near, wide, broad = lip.near(12, 38), lip.near(13, 44)*below, lip.body(4)
    move = lip.push(near, forward=7.4*(.5+.5*soft))
    move += lip.push(wide, wide=-.27)
    move = lip.roll(move, -24, 1, near*soft)
    move = lip.roll(move, -26, -1, near*soft)
    # Round the opening: the lips give way most halfway to the corners.
    round_ = 4*c.across**2*(1-c.across**2)
    move += lip.push(near, up=(.5*round_-.6*broad)*lip.top-(2.0*broad+1.9*round_)*lip.low)
    out['expr_lip_funnel'] = lip.full(move+plain)+.08*jaw

    # The lower lip alone, held down in a broad curve and against the lower teeth.
    near = lip.near(20, 42)
    move = lip.push(near*lip.low, up=-6.6*lip.body(5), forward=-2.6*smooth(.8, .3, abs(c.across)))
    move = lip.roll(move, -9, -1, near*middle)
    out['expr_lower_lip_depress'] = lip.full(move)

    # Air behind one cheek, or both drawn in between the rows of teeth.
    skin = normals(ctx.source, ctx.rest)[c.ids]
    seam = p[lip.ring[-1]].mean(axis=0)
    reach = abs(p[lip.ring[1], 0]).max()
    outside = ~c.inside
    for s, side in (('l', 1), ('r', -1)):
        away = (p/k-[side*(reach/k+13), seam[1]/k+20, seam[2]/k+4])/[25, 31, 28]
        mask = smooth(1.12, .10, np.linalg.norm(away, axis=1))*smooth(-.2, .25, p[:, 0]*side/reach)
        side_of = smooth(-.25, .55, c.across*side)
        direction = .5*skin*np.where(outside, 1, -1)[:, None]+.5*np.array([side*.93, -.36, 0])
        move = direction*(12*mask*k)[:, None]
        # The lips hold the air in.
        rim = lip.near(12, 26)*side_of
        move += lip.push(rim, forward=-.5*soft, wide=-.03)
        move = lip.roll(move, 20, 1, rim*lip.body(3))
        move = lip.roll(move, 22, -1, rim*lip.body(3))
        out['expr_cheek_puff_'+s] = lip.full(lip.meet(move))
    away = np.column_stack((abs(p[:, 0]), p[:, 1:]))/k-[reach/k+18, seam[1]/k+28, seam[2]/k+1]
    hollow = np.linalg.norm(away/[24, 29, 27], axis=1)
    mask = smooth(1.1, .05, hollow)*smooth(0, .3, abs(p[:, 0])/reach)
    direction = np.column_stack((-.94*np.sign(p[:, 0]), .30+0*p[:, 0], 0*p[:, 0]))
    move = direction*(9*mask*k)[:, None]
    near, wide = lip.near(16, 30), lip.near(20, 40)
    move += lip.push(wide, wide=-.17)+lip.push(near, forward=1.8*soft)
    move = lip.roll(move, 10, 1, near*soft)
    move = lip.roll(move, 10, -1, near*soft)
    out['expr_cheek_suck'] = lip.full(lip.meet(move), cheeks=True)
    for name in TARGETS:
        ctx.expression[name] = out[name]


def cover(ctx, x, h):
    """How far forward the outer skin lies over points of the front of the jaws."""
    c = ctx.lips
    skin = ctx.oral.frame.inverse(ctx.rest[c.ids[(c.d > .5) & c.known]])
    skin = skin[abs(skin[:, 0]) < 36]
    out = np.empty(len(x))
    for start in range(0, len(x), 500):
        part = slice(start, start+500)
        gap = (x[part, None]-skin[:, 0])**2+(h[part, None]-skin[:, 2])**2
        near = np.argpartition(gap, 4, axis=1)[:, :4]
        out[part] = np.take_along_axis(np.broadcast_to(skin[:, 1], gap.shape), near, axis=1).max(axis=1)
    return out


def clear(ctx, room=2.4):
    """Keep the lining of the mouth behind the skin of the chin and the cheeks, in mm."""
    c, frame = ctx.lips, ctx.oral.frame
    ids, d = c.ids[c.inside], c.d[c.inside]
    x, a, h = frame.inverse(ctx.rest[ids]).T
    share = smooth(-6, -12, d)*smooth(40, 34, abs(x))
    move = np.maximum(0, cover(ctx, x, h)+room-a)*share
    ctx.rest[ids] = frame(np.column_stack((x, a+move, h)))
    return move.max()


def line(ctx):
    """Fit the lining of the lips and cheeks around the teeth and gums, and let
    its lower half follow the jaw instead of staying behind."""
    from . import oral, teeth
    c, frame = ctx.lips, ctx.oral.frame
    ids = c.ids[c.inside]
    d = c.d[c.inside]
    x, a, h = frame.inverse(ctx.rest[ids]).T

    def beside(jaw, flat):
        """How far points lie in front of the crowns of a row, the way
        out from there and how far along the row they are."""
        sizes = np.array(teeth.UPPER if jaw > 0 else teeth.LOWER, float)
        curve = teeth.arch(sizes[:, 0].sum(), oral.WIDTH[jaw])(np.linspace(0, sizes[:, 0].sum(), 400))
        curve = np.concatenate((curve[:0:-1]*[-1, 1], curve))+[0, 0 if jaw > 0 else oral.OVERJET]
        normal = np.gradient(curve, axis=0)
        normal = np.column_stack((normal[:, 1], -normal[:, 0]))/np.linalg.norm(normal, axis=1, keepdims=True)
        nearest = np.argmin(((flat[:, None]-curve[None])**2).sum(axis=-1), axis=1)
        depth = np.abs(np.linspace(-1, 1, len(curve)))[nearest]
        crown = np.interp(depth, (0, .2, .35, .48, 1), (1.9, 2.2, 3.2, 3.5, 4))
        return ((flat-curve[nearest])*normal[nearest]).sum(axis=1)-crown, normal[nearest], depth

    flat = np.column_stack((x, a))
    beyond, normal, depth = beside(1, flat)
    fold = smooth(9, 14, abs(h-1))*smooth(-9, -15, d)
    sides = (depth < .96) & (a < 46)
    flat = flat+np.where(sides, np.maximum(0, .35+fold*2.6-beyond), 0)[:, None]*normal
    # Behind the corners the cheeks rest on the teeth, below the bite on the lower row.
    # Level with the corners they keep room for a smile, which pulls them back.
    room = .8+2.6*smooth(.5, .15, abs(c.upper[c.inside]))
    for jaw, part in ((1, smooth(-4, 0, h)), (-1, smooth(0, -4, h))):
        beyond, normal, depth = beside(jaw, flat)
        rest = part*sides*(1-fold)*smooth(-4, -12, d)*smooth(.2, .4, depth)
        flat = flat-(rest*np.maximum(0, beyond-room))[:, None]*normal
    # The folds end where the lips leave the jaws, a little beyond the gums.
    h = np.where(h > 17.5, 17.5+.25*(h-17.5), np.where(h < -19, -19+.4*(h+19), h))
    # Leave the lips their thickness.
    front = smooth(-3, -9, d)*smooth(34, 28, abs(x))
    flat[:, 1] = np.maximum(flat[:, 1], (cover(ctx, x, h)+3.6+2.4*smooth(-15, -28, d))*front+flat[:, 1]*(1-front))
    ctx.rest[ids] = frame(np.column_stack((flat, h)))
    within = smooth(-9, -16, d)[:, None]
    lower = smooth(7, -5, h)[:, None]
    points = ctx.rest[ids]
    for name in ctx.oral.jaw:
        delta = ctx.expression[name]
        delta[ids] += within*(lower*oral.swing(ctx, name, points)-delta[ids])
