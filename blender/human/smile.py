"""The cheeks and lower lids of a smile.

lips.py and the source units move the lips. What they do to the cheek is replaced
here. The zygomatic muscle pulls the corner of the mouth up and back towards the
cheekbone. The skin beside the corner follows it less and less, and gathers into
the smile fold. The cheek above the fold goes up in one mass and rounds under the
eye, and with the ring of muscle round the eye (FACS AU6) it pushes the middle of
the lower lid up. The upper lid and the brow stay relaxed.

Fields are in millimetres from the midline and from the height of the eye.
"""
import numpy as np

from .lips import normals
from .source import smooth

MM = .001
RISE = 9.3     # travel of the cheek above the smile fold
ROUND = 6      # how far it comes forward under the eye
APPLE = 5.5    # how far the cheek stands out beside the smile fold
DENT = 1.4     # and how deep the skin of the lip lies along it
FOLD = 55      # length of that fold
DIMPLE = 1.3   # depth of the pit beside the corner of the mouth
NOOK = 1.4     # depth of the hollow that the corner itself lies in
PRESS = 1.2    # and height of the roll of cheek that presses on it
TAUT = 3.5     # how far the skin over the upper lip flattens
WING = .8      # the wings of the nose spread, as a share of the flare
LID = 4        # lift of the middle of the lower lid
HOOD = .3      # and how far the upper one comes down
ROLL = 2.1     # fullness of the strip of muscle under the lashes
FOLLOW = 32    # how far from the corner of the mouth the skin still goes along with it
TETHER = 1e-4  # how firmly the bone holds the skin: more lets the pull of the corner fade sooner
FLESH = 2      # what stays between the skin around the lips and what lies behind it
LAUGH = .3     # how far the upper lip is raised in a laugh
OPEN = .5      # and how far the jaw drops
CALM = .3      # share of a polite smile in the face at rest
MUSCLE = .02   # and how firmly the muscle moves the cheek
SHARE = {'expr_smile_duchenne': (1, 1), 'smile': (.6, 0), 'expr_smile_social_l': (.55, 0), 'expr_smile_social_r': (.55, 0)}


def bump(x):
    return np.clip(1-x**2, 0, 1)**2


def settle(source, free, held, guide, firm):
    """The smoothest movement of the `free` skin between its fixed surroundings,
    drawn towards `guide` as by the tissue under it."""
    a, b = source.edges.T
    near = np.unique(np.concatenate((np.flatnonzero(free), *[np.concatenate((b[free[a]], a[free[b]]))])))
    ring = np.zeros(len(free), bool)
    ring[near] = True
    near = np.unique(np.concatenate((near, b[ring[a]], a[ring[b]])))
    place = np.full(len(free), -1)
    place[near] = np.arange(len(near))
    n = len(near)
    a, b = place[a], place[b]
    ok = (a >= 0) & (b >= 0)
    flat = np.zeros((n, n))
    flat[a[ok], b[ok]] = flat[b[ok], a[ok]] = -1
    flat /= -flat.sum(axis=1, keepdims=True).clip(None, -1)
    flat = np.eye(n)+flat
    flat = flat[ring[near]]
    open_ = free[near]
    left = flat[:, open_]
    right = -flat[:, ~open_] @ held[near[~open_]]
    out = held.copy()
    out[free] = np.linalg.solve(left.T @ left+np.diag(firm[free]), left.T @ right+firm[free, None]*guide[free])
    return out


def fold(skin, front, cx, cz):
    """Where each vertex lies beside the smile fold, in millimetres and positive
    on the cheek, and how far along it, from the wing of the nose to below the
    mouth. `front` marks the skin of the face."""
    curve = np.array([[cx-6, cz+33], [cx-1, cz+27], [cx+4.5, cz+19], [cx+10, cz+9], [cx+13, cz], [cx+12.5, cz-9], [cx+10, cz-16]])
    t = np.linspace(0, len(curve)-1, 90)
    curve = np.column_stack([np.interp(t, range(len(curve)), c) for c in curve.T])
    flat = np.column_stack((abs(skin[:, 0]), skin[:, 2]))
    near = np.argpartition(((flat[None, front]-curve[:, None])**2).sum(axis=2), 3, axis=1)[:, :3]
    line = np.column_stack((curve, skin[front, 1][near].mean(axis=1)))
    gap = np.linalg.norm(np.column_stack((flat, skin[:, 1]))[:, None]-line[None], axis=2)
    i = np.argmin(gap, axis=1)
    run = np.gradient(curve, axis=0)[i]
    side = np.sign((flat[:, 1]-curve[i, 1])*run[:, 0]-(flat[:, 0]-curve[i, 0])*run[:, 1])
    return side*gap.min(axis=1), i/(len(t)-1)


def comb(moved, beside, run, near):
    """A movement of the skin evened out along the fold, and kept as it is across it.
    A row of triangles pressed together more than the next would bend the line."""
    out = np.zeros_like(moved)
    for i in near:
        db, dr = beside[i, None]-beside[i], run[i, None]-run[i]
        weight = np.exp(-.5*((dr/5)**2+(db/2)**2))
        basis = np.stack((np.ones_like(db), db, db**2, dr), axis=2)
        left = np.einsum('ij,ijk,ijl->ikl', weight, basis, basis)+1e-6*np.eye(4)
        right = np.einsum('ij,ijk,jc->ikc', weight, basis, moved[i])
        out[i] = np.linalg.solve(left, right)[:, 0]
    return out


def plump(source, rest):
    """The direction the skin swells in, evened out over a few edges."""
    out = normals(source, rest)[source.body]
    a, b = source.edges.T
    for _ in range(12):
        total = out.copy()
        np.add.at(total, a, out[b])
        np.add.at(total, b, out[a])
        out = total/np.linalg.norm(total, axis=1, keepdims=True).clip(1e-9)
    return out


def sheet(points, over):
    """How far back a sheet of points lies behind others, and how far beside them it ends."""
    gap = ((over[:, None, [0, 2]]-points[None][:, :, [0, 2]])**2).sum(axis=2)
    near = np.argpartition(gap, 4, axis=1)[:, :4]
    share = 1/(np.take_along_axis(gap, near, axis=1)+.1)
    return (points[near, 1]*share).sum(axis=1)/share.sum(axis=1), np.sqrt(gap.min(axis=1))


def cover(chart, rest, moved, gums):
    """Skin drawn back over the jaws stops in front of the gums and of the lining of
    the lips. A small face has less room there than an adult's."""
    p, new = rest[chart.ids]/MM, (rest+moved)[chart.ids]/MM
    lining = chart.inside & (chart.d < -8) & (chart.d > -40)
    skin = np.flatnonzero(chart.known & ~chart.inside & (chart.d > 5) & (chart.d < 36) & (abs(p[:, 0]) < 30))
    short = np.zeros(len(p))
    for before, after in ((gums/MM, gums/MM), (p[lining], new[lining])):
        room = sheet(before, p[skin])[0]-p[skin, 1]
        back, beside = sheet(after, new[skin])
        lack = (new[skin, 1]-back+np.clip(room, 0, FLESH)).clip(0)*smooth(5, 2.5, beside)*smooth(30, 22, abs(p[skin, 0]))
        short[skin] = np.maximum(short[skin], lack)
    soft = chart.even(1.3*short[:, None], np.ones(len(p)), 5)[:, 0]*(chart.d > 0)*smooth(2, 6, chart.d)
    out = np.zeros_like(moved)
    out[chart.ids, 1] = -np.maximum(short, soft)*MM
    return moved+out


def lift(source, rest, eyes, chart, expression, gums):
    centre = eyes['l'][0]
    eye = centre[0]/MM
    skin = rest[source.body]
    x, z = skin[:, 0]/MM, (skin[:, 2]-centre[2])/MM
    d = abs(x)
    away = np.full(len(rest), 99.)
    away[chart.ids] = np.where(chart.inside, -99, chart.d)
    away = away[source.body]
    corner = rest[chart.ring][np.argmax(rest[chart.ring, 0])]
    cx, cz = corner[0]/MM, (corner[2]-centre[2])/MM
    face = smooth(centre[1]+.075, centre[1]+.045, skin[:, 1])
    # Beside the eye nothing stops the cheek, so it rides up to the temple and
    # gathers the skin at the outer corner.
    under = smooth(2, -3, z)
    beside = smooth(eye+9-3*under, eye+20-under, d)
    slide = np.interp(z-11*beside, (cz-14, cz, cz+14, -38, -28, -18, -9, -4), (0, .35, .8, 1, .95, .62, .2, 0))
    slide *= smooth(eye-20, eye-3, d)*smooth(eye+40, eye+14, d)
    full = bump(np.hypot((d-eye-7)/30, (z+29+.25*(d-eye))/24))
    full *= smooth(15, 26, d)
    lid = bump((d-eye-1.5)/17)*smooth(-14, -6, z)*under
    hood = bump((d-eye-2)/18)*smooth(1, 4, z)*smooth(17, 7, z)
    roll = bump((d-eye-3)/17)*bump((z+8.5)/5.5)
    foot = bump(np.hypot((d-eye-19)/13, (z+4)/15))
    # A tendon holds the outer corner of the eye. The skin beyond gathers towards it.
    tendon = smooth(eye+21, eye+14, d)*smooth(eye+4, eye+9, d)*smooth(13, 5, abs(z))
    # The skin next to a corner goes all the way with it and lets go over two
    # centimetres. Any sooner and it would fold over the lip.
    close = np.flatnonzero((away >= 0) & (away < FOLLOW))
    beyond = rest[source.body][close, None]-rest[chart.ring][None]
    nearest = np.argmin((beyond**2).sum(axis=2), axis=1)
    hold = smooth(FOLLOW, 3, away[close])*smooth(38, 10, np.hypot(np.hypot(d[close]-cx, z[close]-cz), (skin[close, 1]-corner[1])/MM))
    # The skin that is free to follow: the cheek, from the lip and the wing of the nose to the ear.
    middle = (d < 3) & (away > 7) & (away < 26) & (z > cz)
    base = z[middle][np.argmax(skin[middle, 1])]
    nose = smooth(24, 17, d)*smooth(base-5, base+1, z)
    share = smooth(2, 8, away)*(1-nose)*np.maximum(smooth(cz-4, cz+4, z), smooth(cx-9, cx-2, d))
    share *= smooth(-7, -15, z)*smooth(cz-42, cz-22, z)*face
    free = share > 0
    mass = np.hypot((d-eye-6)/26, (z+32+.2*(d-eye))/20)
    firm = TETHER+MUSCLE*bump(mass)
    # The upper lip is drawn flat over the teeth.
    flat = smooth(5, 9, away)*smooth(20, 12, away)*smooth(cx+4, cx-8, d)*(z > cz)
    firm = firm+.01*flat
    beside, along = fold(np.column_stack((x, skin[:, 1]/MM, z)), (face > .5) & (away > 2), cx, cz)
    out = plump(source, rest)
    taut = smooth(6, 10, away)*smooth(24, 15, away)*smooth(cx+2, cx-8, d)*(z > cz)
    # The cheek swells over the fold, most halfway down. The lip side stays flat.
    swell = smooth(-2.5, 6, beside)*smooth(42, 12, beside)*np.interp(along, (0, .15, .5, .8, 1), (.35, .7, 1, .8, 0))
    swell *= smooth(cz-34, cz-4, z)
    dent = np.exp(-.5*((beside+2.5)/3)**2)*np.interp(along, (0, .1, .5, .9, 1), (.2, .7, 1, .3, 0))
    pit = np.exp(-.5*(np.hypot(d-cx-10, z-cz-1)/4.2)**2)
    shape = (APPLE*swell-DENT*dent-DIMPLE*pit)*face*smooth(-9, -17, z)
    run = along*FOLD
    near = [np.flatnonzero((abs(beside) < 14) & (away > 2) & (face > .5) & (side*x > 0) & (along > 0) & (along < 1)) for side in (1, -1)]
    line = smooth(7, 4, abs(beside))*smooth(0, .08, along)*smooth(1, .9, along)*smooth(5, 9, away)*face
    # The mouth ends in a hollow with a roll of cheek beside it, skin and lining alike.
    reach = np.hypot(d-cx, z-cz)
    nook = NOOK*np.exp(-.5*(reach/2.8)**2)-PRESS*np.exp(-.5*((reach-6)/2.2)**2)*smooth(-1, 4, d-cx)
    nook *= smooth(14, 8, abs(skin[:, 1]-corner[1])/MM)
    for name, (cheek, ring) in SHARE.items():
        half = {'l': smooth(-8, 8, x), 'r': smooth(8, -8, x)}.get(name[-2:].strip('_') if name[-2] == '_' else '', 1.)
        old = expression[name][source.body]/MM
        guide = np.zeros_like(old)
        guide[:, 2] = cheek*half*RISE*slide
        guide[:, 1] = -cheek*half*ROUND*full+3*half*flat
        # Under the lids the cheek slides as the muscle moves it.
        rim = old+(smooth(-15, -7, z)*face)[:, None]*guide
        new = settle(source, free, rim, guide, firm)
        new = rim+share[:, None]*(new-rim)
        new += (cheek*half*shape*smooth(3, 9, away))[:, None]*out
        new[:, 1] += cheek*half*TAUT*taut
        new[close] += hold[:, None]*(expression[name][chart.ring[nearest]]/MM-new[close])
        new[:, 1] += cheek*half*nook
        new += WING*cheek*np.reshape(half, (-1, 1))*expression['expr_nostril_flare'][source.body]/MM
        new += line[:, None]*(comb(new, beside, run, near)-new)
        # The ring round the eye draws both lids together, the lower one most.
        new[:, 2] += ring*(LID*lid-HOOD*hood)*face
        new[:, 1] -= ring*(.4*lid+ROLL*roll)*face
        new[:, 0] -= ring*np.sign(x)*1.6*foot*face
        new[:, 0] *= 1-tendon*face
        expression[name][source.body] = new*MM
        expression[name] = cover(chart, rest, expression[name], gums)
    # A laugh raises the upper lip on top of the smile.
    left, right = 'expr_upper_lip_raise_l', 'expr_upper_lip_raise_r'
    laugh = expression['expr_smile_duchenne']+LAUGH*(expression[left]+expression[right])
    more = (cover(chart, rest, laugh, gums)-laugh)/LAUGH
    half = smooth(-8, 8, rest[:, :1]/MM)
    expression[left] += half*more
    expression[right] += (1-half)*more
    # The open jaw draws the skin under the nose tight, close to what lies behind it.
    laugh += LAUGH*more+OPEN*expression['expr_jaw_drop']
    more = (cover(chart, rest, laugh, gums)-laugh)/OPEN
    expression['expr_jaw_drop'][chart.ids] += smooth(0, .2, chart.upper)[:, None]*more[chart.ids]


def calm(rest, expression):
    """Give the resting mouth a trace of a smile: without it people read a calm
    face as sad. Every smile ends where it did before."""
    trace = CALM*(expression['expr_smile_social_l']+expression['expr_smile_social_r'])
    for name in ('smile', 'expr_smile_duchenne'):
        expression[name] = expression[name]-trace
    for name in ('expr_smile_social_l', 'expr_smile_social_r'):
        expression[name] = (1-CALM)*expression[name]
    return rest+trace
