"""The inside of the mouth: teeth, gums, palate, floor, tongue and throat.

Everything is laid out in one frame in millimetres: x to the figure's left, a
backwards from the edge of the upper incisors, h up. The cavity follows each
identity target by one affine map, so its parts never drift apart, and the lower
half hangs from a `jaw` joint. Dimensions are in docs/mouth.md.
"""
from types import SimpleNamespace

import bpy
import numpy as np

from . import lips, mesh, oral_maps, teeth, tongue
from .source import smooth, to_gltf

TILT = np.radians(6)      # The bite plane rises towards the back.
SHOW = {'female': 2.4, 'male': 1.7}  # Upper incisors below the lip seam.
SIZE = {'female': 1., 'male': 1.05}
WIDTH = {1: 59.6, -1: 53.5}  # Across the buccal cusps of the second molars.
OVERJET, OVERBITE = 3.1, .8
JOINTS = ('jaw', 'tongue_01', 'tongue_02', 'tongue_03', 'tongue_04')
PARENTS = dict(zip(JOINTS, ('head', *JOINTS[:-1])))


class Frame:
    def __init__(self, scale, y, z):
        self.scale, self.origin = scale, np.array([0, y, z])
        c, s = np.cos(TILT), np.sin(TILT)
        self.axes = np.array([[1, 0, 0], [0, c, s], [0, -s, c]])

    def __call__(self, points):
        return np.asarray(points, float) @ self.axes*self.scale+self.origin

    def inverse(self, points):
        return (np.asarray(points, float)-self.origin) @ self.axes.T/self.scale


def rigid(points, moved):
    """Least-squares rotation and translation."""
    a, b = points.mean(axis=0), moved.mean(axis=0)
    u, _, vt = np.linalg.svd((points-a).T @ (moved-b))
    fix = np.diag([1, 1, np.sign(np.linalg.det(u @ vt))])
    r = (u @ fix @ vt).T
    return r, b-r @ a


def prepare(ctx):
    """Fit the frame behind the lips, then measure how the jaw and the identity
    targets move it. Runs before the skeleton."""
    source = ctx.source
    level = lips.level(source, ctx.rest)
    ctx.lowered = ctx.rest-level
    rest = ctx.rest = lips.close(source, level)
    chart = ctx.lips = lips.Chart(source, rest)
    seam = rest[chart.ring][abs(rest[chart.ring, 0]) < .004]
    inner = chart.ids[(chart.upper > 0) & (chart.d < -3) & (chart.d > -14) & (abs(rest[chart.ids, 0]) < .004)]
    scale = source.height/1745*SIZE[ctx.family]
    # The crowns bulge 1.4 mm in front of the edges. Leave them touching the lip.
    frame = Frame(scale, rest[inner, 1].max()+.0017, seam[:, 2].mean()-SHOW[ctx.family]*scale)
    oral = ctx.oral = SimpleNamespace(frame=frame, scale=scale)

    helpers = np.concatenate([source.groups['helper-'+n] for n in ('upper-teeth', 'lower-teeth', 'tongue')])
    base = np.column_stack((rest[helpers], np.ones(len(helpers))))
    oral.identity = {}
    for name, delta in ctx.identity.items():
        fit = np.linalg.lstsq(base, delta[helpers], rcond=None)[0]
        # The bite stays symmetrical.
        fit[[0, 0, 1, 2, 3], [1, 2, 0, 0, 0]] = 0
        if abs(base @ fit).max() > 5e-5:
            oral.identity[name] = fit

    lips.targets(ctx)
    lower = source.groups['helper-lower-teeth']
    edge = frame([0, OVERJET, OVERBITE])
    oral.jaw = {}
    for name, delta in ctx.expression.items():
        if abs(delta[lower]).max() < 1e-6:
            continue
        r, t = rigid(rest[lower], rest[lower]+delta[lower])
        oral.jaw[name] = (np.arctan2(r[2, 1], r[1, 1]), (r @ edge+t-edge)[1:])
    angle, shift = oral.jaw['jaw_open']
    c, s = np.cos(angle), np.sin(angle)
    # The fixed point of the wide opening.
    turn = np.array([[c, -s], [s, c]])
    hinge = np.linalg.solve(np.eye(2)-turn, edge[1:]+shift-turn @ edge[1:])
    oral.edge, oral.hinge = edge, np.array([0, *hinge])
    lips.line(ctx)
    return oral


def swing(ctx, name, points):
    """Displacement of points fixed to the jaw."""
    angle, shift = ctx.oral.jaw[name]
    c, s = np.cos(angle), np.sin(angle)
    y, z = (points[:, 1:]-ctx.oral.edge[1:]).T
    return np.column_stack((np.zeros(len(points)), c*y-s*z-y+shift[0], s*y+c*z-z+shift[1]))


def follow(ctx, points):
    """How a point of the cavity moves under every identity target."""
    base = np.column_stack((points, np.ones(len(points))))
    return {name: base @ fit for name, fit in ctx.oral.identity.items()}


def joints(ctx):
    """Rest pose of the five joints, and their shift under each target."""
    chain = ctx.oral.frame(np.column_stack((np.zeros(5), tongue.SPINE)))
    heads = np.vstack((ctx.oral.hinge, chain[:4]))
    tails = np.vstack((ctx.oral.edge, chain[1:]))
    result = {name: dict(head=h, tail=t, roll=0, parent=PARENTS[name]) for name, h, t in zip(JOINTS, heads, tails)}
    moved = follow(ctx, heads)
    return result, {key: dict(zip(JOINTS, delta)) for key, delta in moved.items()}


# --- Gums, palate and floor ---------------------------------------------------

def vault(a):
    """Height of the palate along its midline, above the bite plane."""
    return np.interp(a, (6, 9, 13, 18, 24, 32, 40, 48, 54), (8.6, 9.3, 11.6, 15, 17.8, 19.6, 20, 19, 17.2))


def gum(jaw, arch, columns):
    """A sheet from the fold behind the lip, over the necks of the teeth, to the
    midline of the palate or of the floor. One column per share of a tooth.
    `columns` gives how many the place of one kind of tooth gets."""
    curve, cells = arch['curve'], arch['cells']
    sizes = np.array([cell.size for cell in cells])
    ends = np.array([0, *(cell.end for cell in cells)])
    columns = [columns(cell.kind) for cell in cells]
    stations, phase, which = [], [], []
    for k, count in enumerate(columns):
        q = np.linspace(-.5, .5, count, endpoint=False)
        stations.append(ends[k]+(q+.5)*(ends[k+1]-ends[k]))
        phase.append(q)
        which.append(np.full(count, k))
    stations = np.append(np.concatenate(stations), ends[-1]+.4)
    phase, which = np.append(np.concatenate(phase), .5), np.append(np.concatenate(which), len(cells)-1)
    here, ahead, behind = curve(stations), curve(stations+.4), curve(np.maximum(0, stations-.4))
    tangent = ahead-behind
    tangent[0] = (1, 0)
    tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)
    outward = np.stack([tangent[:, 1], -tangent[:, 0]], axis=1)
    outward[0] = (0, -1)
    # The bone follows the middle of the back teeth, not their buccal cusps.
    here = here-np.interp(stations, .5*(ends[1:]+ends[:-1]), [cell.seat for cell in cells])[:, None]*outward
    size = sizes[which]
    # The bone behind the gums ignores the steps from tooth to tooth.
    tall = np.interp(stations, .5*(ends[1:]+ends[:-1]), sizes[:, 1])
    front = smooth(ends[3]+2, ends[3]-2, stations)
    lean = np.radians(np.interp(stations, .5*(ends[1:]+ends[:-1]), [cell.tilt for cell in cells]))
    gap = np.abs(2*phase)
    # The margin arches over each neck and climbs into a papilla that
    # fills the space up to where two teeth touch.
    fill, bare = np.array([(cell.fill, cell.kind is None) for cell in cells])[which].T
    crest = .95-(.24+.16*front)*fill*gap**2.8
    crest *= size[:, 1]
    depth = np.interp(stations, .5*(ends[1:]+ends[:-1]), sizes[:, 2])
    outer = depth*(.44-.145*front)*(1-.50*(1-bare)*gap**2.6)
    inner = depth*(.43-.02*front)*(1-.50*(1-bare)*gap**2.6)
    root = (1-bare)*np.cos(np.pi*phase)**2  # Roots show through the bone.
    socket = .6-.9*bare

    rows, zones = [], []

    def add(b, h, zone, share=1.):
        b = b*np.cos(lean*share)-h*np.sin(lean*share)
        flat = here+b[:, None]*outward
        rows.append(np.column_stack((flat, jaw*h)))
        zones.append(np.full(len(b), float(zone)))

    # From the fold to the neck, on the outside.
    bone = depth*(.44-.12*front)
    add(bone+3.4, tall+4.6, 0, .3)
    add(bone+2.6, tall+6.6, .05, .3)
    add(bone+1.7, tall+6.2, .1, .35)
    add(bone+1.0+.3*root, tall+4.4, .2, .5)
    add(bone+.8+.45*root, crest*.6+.4*tall+2.5, .3, .75)
    add(outer+.95, crest+1.5, .38)
    add(outer+.72, crest+.45, .43)
    add(outer+.18, crest-.05, .46)
    add(outer-1.0, crest+socket, .48)
    add(-inner+1.0, crest+socket, .52)
    add(-inner-.18, crest-.05, .54)
    add(-inner-.75, crest+.5, .57)
    rim = rows[-1].copy()
    # On to the midline.
    along = stations/ends[-1]
    spine = np.column_stack((np.zeros(len(along)), 11.5+36*along**1.35))
    for r in (.08, .17, .27, .38, .50, .63, .77, .90, 1):
        flat = rim[:, :2]+(spine-rim[:, :2])*r
        if jaw > 0:
            side = np.sin(.5*np.pi*r)**.85
            ridge = .55*r**.8+.45*r*r
            h = rim[:, 2]+(vault(spine[:, 1])-rim[:, 2])*(ridge+(side-ridge)*smooth(.12, .5, along))
            h -= .55*np.exp(-((flat[:, 0])/1.1)**2)*smooth(8, 14, flat[:, 1])  # Raphe.
        else:
            down = 15.5-2.5*np.exp(-(flat[:, 0]/2.2)**2)*smooth(38, 14, flat[:, 1])
            h = -(-rim[:, 2]+(down+rim[:, 2])*smooth(0, .55, r))
        rows.append(np.column_stack((flat, h)))
        zones.append(np.full(len(along), .6+.4*r))
    half, zones = np.stack(rows), np.stack(zones)

    # Mirror the half arch and close it along the middle column and the spine.
    other = half[:, :0:-1]*[-1, 1, 1]
    sheet = np.concatenate((other, half), axis=1)
    zone = np.concatenate((zones[:, :0:-1], zones), axis=1)
    across = np.concatenate((-stations[:0:-1], stations))/ends[-1]
    n, m = sheet.shape[:2]
    index = np.arange(n*m).reshape(n, m)
    index[-1] = np.concatenate((index[-1, :m//2:-1], index[-1, m//2:]))  # Both halves share the spine.
    quads = np.stack([index[:-1, :-1], index[:-1, 1:], index[1:, 1:], index[1:, :-1]], axis=-1).reshape(-1, 4)
    if jaw > 0:
        quads = quads[:, ::-1]
    quads = [list(dict.fromkeys(q)) for q in quads.tolist()]
    quads = [q for q in quads if len(q) > 2]
    points = sheet.reshape(-1, 3)
    uv = np.column_stack((.5+.498*np.tile(across, n), (.0 if jaw < 0 else .5)+.002+.496*zone.ravel()))
    # Shade the folds and the necks, which hardly see the light.
    shade = np.ones(n)
    shade[[0, 1, 8, 9]] = (.55, .6, .45, .45)
    shade[[2, 7, 10]] = (.8, .85, .85)
    return points, quads, uv, np.repeat(shade, m), zone.ravel()


def gums(ctx, arch):
    """The sheets of both jaws and their points, with the fold ending under the lining of the lips."""
    parts = [gum(j, arch[j], lambda kind: 4 if kind in ('premolar1', 'premolar2', 'milk1', 'molar2', None) else 5) for j in (1, -1)]
    parts[1][0][:, 1] += OVERJET
    parts[1][0][:, 2] += OVERBITE-.6*smooth(6, 24, parts[1][0][:, 1])
    points = np.concatenate([p[0] for p in parts])
    folds = np.concatenate([p[4] for p in parts]) < .15
    limit = lips.cover(ctx, points[:, 0], points[:, 2])+4.4
    points[:, 1] = np.where(folds & (abs(points[:, 0]) < 28), np.maximum(points[:, 1], limit), points[:, 1])
    return parts, points


def behind(ctx):
    """Points of the gums that face the lips."""
    parts, points = gums(ctx, arches(ctx, False))
    return ctx.oral.frame(points[np.concatenate([p[4] for p in parts]) < .45])


def bite(ctx):
    """Points of the teeth and gums of the upper and of the lower jaw."""
    arch = arches(ctx, False)
    parts, points = gums(ctx, arch)
    shift = len(parts[0][0])
    sheets = points[:shift], points[shift:]
    return [ctx.oral.frame(np.concatenate((arch[jaw]['points'], sheet))) for jaw, sheet in zip((1, -1), sheets)]


def carry(ctx, weights, points):
    """Where points fixed to the lower jaw go under these weights."""
    turns = [(w, *ctx.oral.jaw[name]) for name, w in weights.items() if w and name in ctx.oral.jaw]
    angle, shift = sum(w*a for w, a, _ in turns), sum(w*np.asarray(s) for w, _, s in turns)
    c, s = np.cos(angle), np.sin(angle)
    y, z = (points[:, 1:]-ctx.oral.edge[1:]).T
    return np.column_stack((points[:, 0], c*y-s*z+ctx.oral.edge[1]+shift[0], s*y+c*z+ctx.oral.edge[2]+shift[1]))


def throat(scale):
    """Soft palate with its uvula, the arches beside it and the wall behind."""
    points, quads, colour, down = [], [], [], []
    # Closer columns in the middle, where the uvula hangs.
    u = np.linspace(-1, 1, 25)
    u = .55*u**3+.45*u

    def sheet(rows, tint, drop):
        start = sum(len(p) for p in points)
        n, m = len(rows), len(u)
        points.append(np.concatenate(rows))
        colour.append(np.concatenate(tint))
        down.append(np.concatenate(drop))
        i = start+np.arange(n*m).reshape(n, m)
        quads.extend(np.stack([i[:-1, :-1], i[1:, :-1], i[1:, 1:], i[:-1, 1:]], axis=-1).reshape(-1, 4).tolist())

    # The veil hangs from the hard palate. Its free edge forms two arches that
    # run down into the pillars on either side of the uvula.
    rows, tint, drop = [], [], []
    for v in np.linspace(0, 1, 9):
        half = 22+1.5*v
        top = 18.4-3.2*np.abs(u)**2.6*1.6
        edge = 9.5-4.2*np.abs(u)**2.4-22*smooth(.60, 1., np.abs(u))
        z = top+(edge-top)*v**1.5
        a = 45+17*v+3*np.abs(u)**2*v
        uvula = np.exp(-(u/.12)**4)*smooth(.70, 1, v)
        z, a = z-8.5*uvula, a+1.5*uvula
        # Reach the cheeks, so that no gap is left behind the last molars.
        side = 9*np.sign(u)*smooth(.72, 1, np.abs(u))*smooth(.15, .6, v)
        rows.append(np.column_stack((u*half+side, a, z)))
        tint.append(np.outer(1-.42*v+.10*uvula, (.50, .155, .130)))
        drop.append(smooth(.62, 1, np.abs(u))*v)
    # Turn the free edge back, so that the veil has a thickness.
    last = rows[-1]
    rows.append(last+np.column_stack((0*u, 0*u+1.6, 0*u+.3)))
    tint.append(tint[-1]*.62)
    drop.append(drop[-1])
    sheet(rows, tint, drop)
    rows, tint, drop = [], [], []
    for v in np.linspace(0, 1, 8):
        z = 13-46*v
        rows.append(np.column_stack((u*25, 80-7*u*u-2*v, 0*u+z)))
        tint.append(np.outer(.34*(1-.55*np.abs(u)**2)*smooth(1.1, .25, v), (.42, .115, .095)))
        drop.append(np.full(len(u), .35*v))
    sheet(rows, tint, drop)
    return np.concatenate(points), quads, np.concatenate(colour), np.concatenate(down)


# --- Meshes -------------------------------------------------------------------

def normals_out(points, faces):
    """Signed volume of a closed surface."""
    tri = np.array([(f[0], f[i], f[i+1]) for f in faces for i in range(1, len(f)-1)])
    a, b, c = points[tri].transpose(1, 0, 2)
    return np.einsum('ij,ij->', a, np.cross(b, c))/6


def surface(ctx, name, points, faces, mat, uv=None, colour=None, weights=None):
    """Create a mesh in the cavity. `uv` is per vertex, or per corner."""
    used = np.unique(np.concatenate([np.asarray(f) for f in faces]))
    if len(used) < len(points):
        lookup = np.full(len(points), -1)
        lookup[used] = np.arange(len(used))
        faces = [[int(lookup[i]) for i in f] for f in faces]
        points = points[used]
        uv = uv[used] if uv is not None and len(uv) > len(used) else uv
        colour = colour[used] if colour is not None else None
        weights = {k: v[used] for k, v in weights.items()}
    xyz = ctx.oral.frame(points)
    obj = mesh.create(name, xyz, [list(map(int, f)) for f in faces])
    if uv is not None:
        corners = np.concatenate([np.asarray(f) for f in faces])
        values = uv if len(uv) == len(corners) else uv[corners]
        layer = obj.data.uv_layers.new(name='UVMap', do_init=False)
        layer.uv.foreach_set('vector', values.astype(np.float32).ravel())
    if colour is not None:
        attr = obj.data.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='POINT')
        attr.data.foreach_set('color', np.column_stack((colour, np.ones(len(colour)))).astype(np.float32).ravel())
    obj.data.materials.append(mat)
    for joint, share in weights.items():
        group = obj.vertex_groups.new(name=joint)
        for i in np.flatnonzero(share > 1e-4):
            group.add([int(i)], float(share[i]), 'REPLACE')
    mesh.add_keys(obj, follow(ctx, xyz))
    mesh.bind(obj, ctx.armature)
    return obj


def around_uv(faces, chart, wrap):
    """Per-corner coordinates on a closed ring, without a stretched last quad."""
    uv = chart[np.concatenate([np.asarray(f) for f in faces])].copy()
    start = 0
    for f in faces:
        part = uv[start:start+len(f), 0]
        if np.ptp(part) > .5*wrap:
            part[part < .5*wrap] += wrap
        start += len(f)
    return uv


def age(ctx):
    """What decides about the teeth of a child. An adult has none of it."""
    return dict(age=getattr(ctx.source, 'age', None), shrink=getattr(ctx.source, 'shrink', 1))


def arches(ctx, fine):
    detail = dict(around=20, rows=12, caps=4) if fine else dict(around=14, rows=9, caps=2)
    result = {}
    for jaw in (1, -1):
        arch = teeth.row(jaw, 1., width=WIDTH[jaw], **age(ctx), **detail)
        if jaw < 0:
            arch['points'][:, 1] += OVERJET
            back = arch['points'][:, 1]
            arch['points'][:, 2] += OVERBITE-.6*smooth(6, 24, back)
        result[jaw] = arch
    return result


def build(ctx, quality):
    """All oral meshes of the detailed level, then the light one."""
    fine = quality == 'studio'
    arch = arches(ctx, fine)
    objects = []
    if quality != 'low':
        maps = oral_maps.build(512 if not fine else 1024)
        points = np.concatenate([arch[j]['points'] for j in (1, -1)])
        shift = len(arch[1]['points'])
        faces = arch[1]['faces'].tolist()+(arch[-1]['faces']+shift).tolist()
        chart = np.concatenate([arch[j]['chart'] for j in (1, -1)])
        share = np.concatenate([arch[j]['share'] for j in (1, -1)])
        tint = np.concatenate([tooth_tint(arch[j]) for j in (1, -1)])
        upper = (np.arange(len(points)) < shift).astype(float)
        uv = around_uv(faces, np.column_stack((chart[:, 0], .04+.96*np.clip(share, 0, 1.28)/1.28)), 1.)
        mat = oral_maps.material('teeth', maps, .24)
        objects.append(surface(ctx, 'LOD0_teeth', points, faces, mat, uv, tint, {'head': upper, 'jaw': 1-upper}))

        parts, points = gums(ctx, arch)
        shift = len(parts[0][0])
        faces = parts[0][1]+[[i+shift for i in f] for f in parts[1][1]]
        upper = (np.arange(len(points)) < shift).astype(float)
        shade = np.concatenate([p[3] for p in parts])
        objects.append(surface(ctx, 'LOD0_gums', points, faces, oral_maps.material('gums', maps, .3),
                               np.concatenate([p[2] for p in parts]), np.repeat(shade[:, None], 3, axis=1),
                               {'head': upper, 'jaw': 1-upper}))

        points, faces, uv, shade, weights = tongue.build(30 if not fine else 44, 24 if not fine else 36)
        objects.append(surface(ctx, 'LOD0_tongue', points, faces, oral_maps.material('tongue', maps, .36),
                               around_uv(faces, uv, 1.), np.repeat(shade[:, None], 3, axis=1), weights))

        points, faces, colour, drop = throat(1)
        mat = mesh.material('Human_throat', (.42, .115, .095), .38, vertex_color=True)
        flat = np.column_stack((.5+points[:, 0]/60, .5+points[:, 2]/80))
        objects.append(surface(ctx, 'LOD0_throat', points, faces, mat, flat, colour, {'head': 1-drop, 'jaw': drop}))
    objects.append(light(ctx))
    return objects


def tooth_tint(arch):
    """Shade of each tooth. Canines are the most saturated, and little light
    reaches the gaps between neighbours and between the cusps."""
    tint = np.ones((len(arch['points']), 3))
    for k, tooth in enumerate(arch['teeth']):
        part = slice(tooth['start'], tooth['start']+tooth['count'])
        # Milk teeth are whiter than those that follow them.
        warm = .12 if tooth['milk'] else {'canine': 1., 'lateral': .35, 'central': .2}.get(tooth['kind'], .6)
        colour = np.array([1-.03*warm, 1-.075*warm, 1-.17*warm])*(1+.035*np.sin(5.1*k+tooth['jaw']))
        turn = 2*np.pi*arch['chart'][part, 0]
        t = arch['share'][part]
        side = np.abs(np.cos(turn))**5*smooth(.06, .4, t)
        tint[part] = colour*(1-side[:, None]*(.20, .26, .32))*(1-.25*smooth(.75, 1.05, t))[:, None]
        tint[part] *= 1-np.outer(arch['pits'][part], (.34, .42, .52))
        # Canines and the teeth behind them have dentine up to the tip.
        if tooth['kind'] not in ('central', 'lateral'):
            tint[part] *= 1-np.outer(smooth(.27, .02, t), (.0, .055, .135) if tooth['kind'] != 'canine' else (.0, .03, .07))
    return tint


def light(ctx):
    """A few hundred triangles with the same teeth in the same places. The
    crowns, gums and tongue keep their outline and average colour."""
    points, faces, colour, bones = [], [], [], []
    count = 0

    def add(xyz, quads, rgb, lower):
        nonlocal count
        points.append(xyz)
        faces.extend([[count+i for i in q] for q in quads])
        colour.append(np.broadcast_to(rgb, (len(xyz), 3)))
        lower = lower if isinstance(lower, dict) else {'jaw': np.broadcast_to(np.asarray(lower, float), len(xyz))}
        bones.append(np.column_stack([lower.get(name, np.zeros(len(xyz))) for name in JOINTS]))
        count += len(xyz)

    for jaw in (1, -1):
        arch = teeth.row(jaw, 1., width=WIDTH[jaw], **age(ctx), around=8, rows=5, caps=1)
        lift = 0 if jaw > 0 else OVERJET
        for tooth in arch['teeth']:
            if tooth['index'] > 5:
                continue
            grid = arch['points'][tooth['start']:tooth['start']+tooth['count']].reshape(-1, 8, 3)
            # The labial half of a front tooth, a box for one further back.
            pick = (grid[[2, 3, 5]][:, [0, 1, 3, 4]] if tooth['index'] < 3 else grid[[2, 5]][:, [1, 3, 5, 7]]).copy()
            if tooth['index'] < 3:
                # With so few points, rounded corners would read as fangs.
                share = .6 if tooth['index'] < 2 else .3
                pick[-1, [0, 3], 2] += share*(pick[-1, [1, 2], 2]-pick[-1, [0, 3], 2])
            pick[..., 1] += lift
            pick[..., 2] += 0 if jaw > 0 else OVERBITE-.6*smooth(6, 24, pick[..., 1])
            n, m = pick.shape[:2]
            i = np.arange(n*m).reshape(n, m)
            if tooth['index'] < 3:
                quads = [[i[r, c], i[r, c+1], i[r+1, c+1], i[r+1, c]] for r in range(n-1) for c in range(m-1)]
            else:
                quads = [[i[0, c], i[0, (c+1) % m], i[1, (c+1) % m], i[1, c]] for c in range(m)]+[[i[1, 0], i[1, 1], i[1, 2], i[1, 3]]]
            if tooth['side']*jaw > 0:
                quads = [q[::-1] for q in quads]
            tone = np.tile(np.array([.60, .53, .43]), (n*m, 1))
            tone[:m] *= .72
            add(pick.reshape(-1, 3), quads, tone, float(jaw < 0))
        points_, quads, _, shade, zone = gum(jaw, arch, lambda kind: 1 if kind in ('molar1', 'molar2', 'milk2', None) else 2)
        rows, m = 21, len(points_)//21
        keep = [1, 3, 6, 9, 11, 14, 17, 20]
        sheet = points_.reshape(rows, m, 3)[keep]
        sheet[..., 1] += lift
        sheet[..., 2] += 0 if jaw > 0 else OVERBITE-.6*smooth(6, 24, sheet[..., 1])
        i = np.arange(len(keep)*m).reshape(len(keep), m)
        quads = [[i[r, c], i[r, c+1], i[r+1, c+1], i[r+1, c]] for r in range(len(keep)-1) for c in range(m-1) if r != 3]
        if jaw > 0:
            quads = [q[::-1] for q in quads]
        # The simplified skin cuts corners, so the bone keeps well behind it.
        limit = lips.cover(ctx, sheet[:3, :, 0].ravel(), sheet[:3, :, 2].ravel()).reshape(3, m)+6
        sheet[:3, :, 1] = np.where(abs(sheet[:3, :, 0]) < 28, np.maximum(sheet[:3, :, 1], limit), sheet[:3, :, 1])
        tone = np.outer(np.repeat(shade.reshape(rows, m)[keep, 0], m), (.42, .135, .115))
        add(sheet.reshape(-1, 3), quads, tone, float(jaw < 0))
    xyz, quads, _, shade, chain = tongue.build(9, 8)
    add(xyz, quads, shade[:, None]*np.array([.40, .13, .12]), chain)
    wall = np.array([[-24, 60, 19], [24, 60, 19], [26, 62, -32], [-26, 62, -32]], float)
    add(wall, [[0, 3, 2, 1]], (.05, .010, .008), [0, 0, .4, .4])
    lower = np.concatenate(bones)
    mat = mesh.material('Human_mouth', (1, 1, 1), .38, vertex_color=True)
    points = np.concatenate(points)
    flat = np.column_stack((.5+points[:, 0]/90, .5+points[:, 2]/90))
    return surface(ctx, 'LOD1_mouth', points, faces, mat, flat, np.concatenate(colour),
                   {'head': 1-lower.sum(axis=1), **dict(zip(JOINTS, lower.T))})


def metadata(ctx):
    """What the runtime needs beyond the meshes: how far each target turns and
    moves the jaw, and the frame of the cavity."""
    oral = ctx.oral

    def point(p):
        moved = {name: to_gltf(delta[0]) for name, delta in follow(ctx, p[None]).items()}
        return dict(position=to_gltf(p), offsets=moved)

    return dict(scale=round(oral.scale, 9), tilt=round(float(TILT), 6),
                origin=point(oral.frame.origin), edge=point(oral.edge),
                tongue=dict(tip=point(oral.frame([0, *tongue.SPINE[-1]])), above=np.interp(tongue.STATIONS, tongue.SHARE, tongue.ABOVE).tolist()),
                jaw={name: [round(float(angle), 6), round(float(dz), 7), round(float(-dy), 7)]
                     for name, (angle, (dy, dz)) in oral.jaw.items()})
