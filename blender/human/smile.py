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

from .source import smooth

MM = .001
RISE = 9.3       # travel of the cheek above the smile fold
ROUND = 6      # how far it comes forward under the eye
LID = 4.4      # lift of the middle of the lower lid
HOOD = 1.1     # and how far the upper one comes down
ROLL = 1.9     # fullness of the strip of muscle under the lashes
CREASE = 2.2   # depth of the smile fold
FOLLOW = 22    # how far from the corner of the mouth the skin still goes along with it
TETHER = 1e-4  # how firmly the bone holds the skin: more lets the pull of the corner fade sooner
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


def lift(source, rest, eyes, chart, expression):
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
    lid = bump((d-eye)/17)*smooth(-14, -6, z)*under
    hood = bump((d-eye-2)/18)*smooth(1, 4, z)*smooth(17, 7, z)
    roll = bump((d-eye)/18)*bump((z+8.5)/5.5)
    foot = bump(np.hypot((d-eye-19)/13, (z+4)/15))
    # A tendon holds the outer corner of the eye. The skin beyond gathers towards it.
    tendon = smooth(eye+21, eye+14, d)*smooth(eye+4, eye+9, d)*smooth(13, 5, abs(z))
    # The skin next to a corner goes all the way with it and lets go over two
    # centimetres. Any sooner and it would fold over the lip.
    close = np.flatnonzero((away >= 0) & (away < FOLLOW))
    beyond = rest[source.body][close, None]-rest[chart.ring][None]
    nearest = np.argmin((beyond**2).sum(axis=2), axis=1)
    hold = smooth(FOLLOW, 3, away[close])*smooth(28, 10, np.hypot(np.hypot(d[close]-cx, z[close]-cz), (skin[close, 1]-corner[1])/MM))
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
    # The fold runs from the wing of the nose past the corner of the mouth.
    fx = np.interp(z, (cz-10, cz+4, cz+18, cz+34), (cx+13, cx+12, cx+5, cx-6))
    crease = np.exp(-.5*((d-fx)/2.6)**2)*smooth(cz-12, cz+4, z)*smooth(cz+38, cz+26, z)
    for name, (cheek, ring) in SHARE.items():
        half = {'l': smooth(-8, 8, x), 'r': smooth(8, -8, x)}.get(name[-2:].strip('_') if name[-2] == '_' else '', 1.)
        old = expression[name][source.body]/MM
        guide = np.zeros_like(old)
        guide[:, 2] = cheek*half*RISE*slide
        guide[:, 1] = -cheek*half*ROUND*full+3*half*flat
        # Under the lids the cheek slides as the muscle moves it.
        rim = old+(smooth(-15, -7, z)*face)[:, None]*guide
        new = settle(source, free, rim, guide, firm)
        new[:, 1] += cheek*half*CREASE*crease
        new = rim+share[:, None]*(new-rim)
        new[close] += hold[:, None]*(expression[name][chart.ring[nearest]]/MM-new[close])
        # The ring round the eye draws both lids together, the lower one most.
        new[:, 2] += ring*(LID*lid-HOOD*hood)*face
        new[:, 1] -= ring*(.4*lid+ROLL*roll)*face
        new[:, 0] -= ring*np.sign(x)*1.6*foot*face
        new[:, 0] *= 1-tendon*face
        expression[name][source.body] = new*MM


def calm(rest, expression):
    """Give the resting mouth a trace of a smile: without it people read a calm
    face as sad. Every smile ends where it did before."""
    trace = CALM*(expression['expr_smile_social_l']+expression['expr_smile_social_r'])
    for name in ('smile', 'expr_smile_duchenne'):
        expression[name] = expression[name]-trace
    for name in ('expr_smile_social_l', 'expr_smile_social_r'):
        expression[name] = (1-CALM)*expression[name]
    return rest+trace
