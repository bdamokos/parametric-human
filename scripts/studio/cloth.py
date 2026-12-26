"""Let the clothes of a figure hang as cloth, with the folds that come from it.

A garment is cut for a person standing with the arms a little out. Turning
the joints stretches it here and pushes it together there, and a live figure
hides the difference. Here every sheet keeps the lengths it was cut with, so
what is pushed together has to buckle, and what is stretched pulls a line.

`hang` takes the clothes from the inside out. The large sheets of each garment
are simulated. Pockets, buttons, facings and seams ride on them, and where
they are sewn on the sheet is as firm as interfacing makes it.
"""
import time

import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

# Weight in kg/m2 and stiffness against bending, in Blender's units. A fabric
# that `gives` takes up slack by itself, as loops of yarn do, before it folds.
fabrics = {
    'cotton': dict(mass=.15, bend=.8),
    'poplin': dict(mass=.12, bend=.6),
    'oxford': dict(mass=.14, bend=.7),
    'linen': dict(mass=.24, bend=3),
    'twill': dict(mass=.28, bend=3.5),
    'denim': dict(mass=.4, bend=8),
    'canvas': dict(mass=.35, bend=8),
    'pique': dict(mass=.2, bend=1.5, gives=.4),
    'knit': dict(mass=.3, bend=2.5, gives=.8),
    'rib': dict(mass=.25, bend=2, gives=.9),
    'cashmere': dict(mass=.3, bend=2, gives=.8),
    'fleece': dict(mass=.32, bend=4, gives=.6),
    'crepe': dict(mass=.16, bend=.5),
    'satin': dict(mass=.12, bend=.4),
    'nylon': dict(mass=.1, bend=1.5),
    'wool': dict(mass=.32, bend=4),
    'hopsack': dict(mass=.38, bend=6),
    'tweed': dict(mass=.45, bend=8),
    'melton': dict(mass=.6, bend=12),
    'leather': dict(mass=.8, bend=15),
    'calfskin': dict(mass=.7, bend=12),
    'suede': dict(mass=.7, bend=12),
}
least = .15  # m2, the smallest sheet that hangs by itself


def welded(xyz):
    keys = np.ascontiguousarray(xyz.astype(np.float32)+0.).view(np.dtype((np.void, 12))).ravel()
    _, first, place = np.unique(keys, return_index=True, return_inverse=True)
    return first, place.ravel()


def islands(count, faces):
    """The lowest vertex that each vertex is joined to."""
    root = np.arange(count)
    while True:
        low, new = root[faces].min(1), root.copy()
        for k in range(3):
            np.minimum.at(new, faces[:, k], low)
        new = new[new]
        if (new == root).all():
            return root
        root = new


def object_of(name, xyz, faces):
    data = bpy.data.meshes.new(name)
    data.from_pydata(xyz.tolist(), [], faces.tolist())
    data.update()
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def solid(obj, room=.0015, grip=12, deep=.008):
    """Something to rest on. Cloth up to `deep` below its faces is pushed out."""
    obj.modifiers.new('Collision', 'COLLISION')
    obj.collision.thickness_outer, obj.collision.thickness_inner = room, deep
    obj.collision.cloth_friction, obj.collision.damping = grip, .2
    return obj


def facing(xyz, faces, body, reach=.04):
    """Which faces look at the body from close by: the lining of a boot, the
    underside of a strap."""
    skin, corners = BVHTree.FromPolygons(body[0].tolist(), body[1].tolist()), xyz[faces].astype(np.float64)
    return np.array([skin.ray_cast(at.tolist(), out.tolist(), reach)[0] is not None for at, out in zip(corners.mean(1), frames(corners)[:, 2])], bool)


def frames(corners):
    """An upright frame for each triangle: along its first edge, across it, outwards."""
    u, v = corners[:, 1]-corners[:, 0], corners[:, 2]-corners[:, 0]
    out = np.cross(u, v)
    out /= np.linalg.norm(out, axis=1, keepdims=True).clip(1e-12)
    u = u/np.linalg.norm(u, axis=1, keepdims=True).clip(1e-12)
    return np.stack((u, np.cross(out, u), out), 1)


def follow(points, before, after, faces):
    """Points that ride on the nearest triangle of a surface that moved. What
    is sewn flat turns with it. What stands off, such as the fall of a collar,
    only shifts, or every small turn below would swing it out."""
    tree = BVHTree.FromPolygons(before.tolist(), faces.tolist())
    hits = [tree.find_nearest(p) for p in points]
    at, k = np.array([tuple(h[0]) for h in hits]), np.array([h[2] for h in hits])
    a, b = before[faces[k]], after[faces[k]]
    # Where in its triangle each point lies.
    u, v, w = a[:, 1]-a[:, 0], a[:, 2]-a[:, 0], at-a[:, 0]
    uu, uv, vv, wu, wv = ((p*q).sum(1) for p, q in ((u, u), (u, v), (v, v), (w, u), (w, v)))
    area = (uu*vv-uv*uv).clip(1e-18)
    s, t = (vv*wu-uv*wv)/area, (uu*wv-uv*wu)/area
    share = np.stack((1-s-t, s, t), 1)
    off = points-at
    turned = np.einsum('nij,ni->nj', frames(b), np.einsum('nij,nj->ni', frames(a), off))
    flat = np.clip((.008-np.linalg.norm(off, axis=1))/.005, 0, 1)[:, None]
    return (share[:, :, None]*b).sum(1)+off+flat*(turned-off)


def distance(points, others):
    from mathutils.kdtree import KDTree
    tree = KDTree(len(others))
    for i, p in enumerate(others):
        tree.insert(p, i)
    tree.balance()
    return np.array([tree.find(p)[2] for p in points])


def inner(xyz, normal, body, reach=.007):
    """Vertices of a turned-in hem: they face the back of the same cloth."""
    from mathutils.kdtree import KDTree
    tree = KDTree(len(xyz))
    for i, p in enumerate(xyz):
        tree.insert(p, i)
    tree.balance()
    out = np.zeros(len(xyz), bool)
    skin = BVHTree.FromPolygons(body[0].tolist(), body[1].tolist())
    for i, p in enumerate(xyz):
        if any(normal[i]@normal[j] < -.5 for _, j, _ in tree.find_range(p, reach)):
            at = skin.find_nearest(p)[0]
            out[i] = (p-np.array(at))@normal[i] < 0
    return out


def doubled(xyz, normal, faces, whole, reach=.014):
    """Vertices with more of the same cloth right below them, or with anything
    of the `whole` garment sewn on top, such as a lapel or a pocket."""
    below, above = (BVHTree.FromPolygons(at.tolist(), of.tolist()) for at, of in ((xyz, faces), whole))
    return np.array([any(tree.ray_cast((p+way*.0008*n).tolist(), (way*n).tolist(), reach)[0] for way, tree in ((1, above), (-1, below)))
                     for p, n in zip(xyz, normal)])


def pinched(xyz, normal, body, reach=.012):
    """Vertices with the body right in front of them, as between an upper arm
    and the ribs. No cloth finds its way out of there."""
    tree = BVHTree.FromPolygons(body[0].tolist(), body[1].tolist())
    return np.array([tree.ray_cast((p+.002*n).tolist(), n.tolist(), reach)[0] is not None for p, n in zip(xyz, normal)])


def clear(xyz, normal, solids, gap):
    """Lift cloth that starts inside what it has to lie on."""
    xyz = xyz.copy()
    for at, faces in solids:
        tree = BVHTree.FromPolygons(at.tolist(), faces.tolist())
        for i, p in enumerate(xyz):
            near, out, _, far = tree.find_nearest(p.tolist(), .04)
            if near is None:
                continue
            out = np.array(out)
            if out @ normal[i] > .2:
                depth = gap-(p-np.array(near)) @ out
                if 0 < depth < .03:
                    xyz[i] += depth*out
    return xyz


def height(points, xyz, faces, reach):
    """How far points lie outside a sheet. Not a number for what is out of
    reach or only passes its edge."""
    tree, up = BVHTree.FromPolygons(xyz.tolist(), faces.tolist()), np.full(len(points), np.nan)
    for i, p in enumerate(points.astype(np.float64)):
        near, out, _, _ = tree.find_nearest(p.tolist(), reach)
        if near is None:
            continue
        off, out = p-np.array(near), np.array(out)
        if np.linalg.norm(off-off @ out*out) < .0005:
            up[i] = off @ out
    return up


def keep(part, worn, before, after, faces, loose, gap=.003, reach=.04):
    """Keep another garment on its side of a sheet that moved. What lay under
    it stays under it, and what is `loose` and lay on it, such as a tie or a
    pocket square, rides along. `worn` is where the garment was before."""
    first, place = welded(worn)
    root = islands(len(first), place[part['faces']])[place]
    was, now = height(worn, before, faces, .03), part['position'].astype(np.float64)
    tree = BVHTree.FromPolygons(after.tolist(), faces.tolist())
    corner, outside = before[faces[:, 0]], frames(before[faces].astype(np.float64))[:, 2]
    for piece in np.unique(root):
        piece = np.flatnonzero(root == piece)
        near = was[piece]
        if np.isfinite(near).mean() < .1:
            continue
        if np.nanmedian(near) < 0:
            for i, side in zip(piece, near):
                # Straight back through the sheet. The points on the edge of a
                # pocket look sideways and would never meet it that way.
                at, out, face, _ = tree.find_nearest(now[i].tolist(), reach)
                # What was well in front of this triangle before never lay under it.
                # The turned edge of an open coat looks across the opening.
                if at is None or (worn[i]-corner[face]) @ outside[face] > gap:
                    continue
                off, out = now[i]-np.array(at), np.array(out)
                above = off @ out
                # What only passes the hem or a vent is not under the sheet.
                if above > -gap and np.linalg.norm(off-above*out) < .0005+(.5 if side < 0 else .1)*abs(above):
                    now[i] -= (above+gap)*out
        elif loose:
            now[piece] = follow(now[piece], before, after, faces)
    part['position'] = now.astype(np.float32)


def evened(moves, faces, rounds):
    """Movement of vertices without what differs from one to the next: a solver
    leaves ripples as small as its triangles, and no cloth folds that sharp."""
    edges = np.unique(np.sort(np.concatenate((faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]])), 1), axis=0)
    count = np.bincount(edges.ravel(), minlength=len(moves))[:, None].clip(1)
    # A step towards the neighbours and a slightly longer one back keep the size of real folds.
    for step in (.5, -.53)*rounds:
        near = np.zeros_like(moves)
        np.add.at(near, edges[:, 0], moves[edges[:, 1]])
        np.add.at(near, edges[:, 1], moves[edges[:, 0]])
        moves = moves+step*(near/count-moves)
    return moves


def closed(before, after, ties):
    """Sheets that lie on each other at a seam as they did before. The threads
    of the solver give a little."""
    if not len(ties):
        return after
    a, b = ties.T
    off = (after[a]-after[b]-before[a]+before[b])/2
    move, count = np.zeros_like(after), np.bincount(ties.ravel(), minlength=len(after))[:, None].clip(1)
    np.add.at(move, a, -off)
    np.add.at(move, b, off)
    return after+move/count


def against(xyz, solids, near=.012, far=.035):
    """How closely cloth lies on something upright, such as the shaft of a boot,
    from 0 at `far` to 1 at `near`."""
    out = np.zeros(len(xyz))
    for at, faces in solids:
        faces = faces[np.abs(frames(at[faces].astype(np.float64))[:, 2, 2]) < .5]
        if len(faces):
            tree = BVHTree.FromPolygons(at.tolist(), faces.tolist())
            gaps = [tree.find_nearest(p, far)[3] for p in xyz.tolist()]
            out = np.maximum(out, [0 if gap is None else min(1, (far-gap)/(far-near)) for gap in gaps])
    return out


def simulate(sheet, hold, firm, tight, ties, fabric, steps, options):
    """One garment's sheets as a Blender cloth. Returns where it comes to rest."""
    xyz, cut, faces = sheet
    scene, data = bpy.context.scene, bpy.data.meshes.new('Sheet')
    data.from_pydata(xyz.tolist(), ties.tolist(), faces.tolist())
    data.update()
    obj = bpy.data.objects.new('Sheet', data)
    scene.collection.objects.link(obj)
    obj.shape_key_add(name='Basis')
    rest = obj.shape_key_add(name='cut')
    rest.data.foreach_set('co', cut.astype(np.float32).ravel())
    rest.value = 0
    for name, share in (('hold', hold), ('firm', firm)):
        group = obj.vertex_groups.new(name=name)
        for i in np.flatnonzero(share > 0):
            group.add([int(i)], float(share[i]), 'REPLACE')
    obj.vertex_groups.new(name='tight').add(np.flatnonzero(tight).tolist(), 1, 'REPLACE')
    # Blender 5.2 passes the rest shape on only if a modifier that is not a
    # plain deformation comes before the cloth. This one changes nothing.
    obj.modifiers.new('Rest', 'UV_PROJECT')
    modifier = obj.modifiers.new('Cloth', 'CLOTH')
    cloth, touch = modifier.settings, modifier.collision_settings
    cloth.quality, cloth.mass, cloth.air_damping = options.get('quality', 10), fabric['mass'], 2
    cloth.tension_stiffness = options.get('stretch', 40)
    cloth.compression_stiffness = cloth.tension_stiffness*(1-fabric.get('gives', 0))
    cloth.shear_stiffness, cloth.bending_stiffness = options.get('shear', 8), fabric['bend']
    cloth.tension_damping = cloth.compression_damping = 15
    cloth.shear_damping, cloth.bending_damping = 10, options.get('settle', 2)
    cloth.vertex_group_mass, cloth.pin_stiffness = 'hold', options.get('pin', 5)
    cloth.vertex_group_bending, cloth.bending_stiffness_max = 'firm', options.get('firm', 60)*fabric['bend']
    cloth.rest_shape_key, cloth.shrink_min = rest, -options.get('ease', 0)
    touch.use_collision, touch.distance_min, touch.collision_quality = True, options.get('gap', .003), 3
    touch.vertex_group_object_collisions = 'tight'
    touch.use_self_collision, touch.self_distance_min, touch.self_friction = options.get('self', True), .002, 5
    modifier.point_cache.frame_start, modifier.point_cache.frame_end = 1, steps+1
    for frame in range(1, steps+2):
        scene.frame_set(frame)
    out = np.empty(3*len(xyz), np.float32)
    obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data.vertices.foreach_get('co', out)
    bpy.data.objects.remove(obj)
    return out.reshape(-1, 3).astype(np.float64)


def hang(parts, body, solids=(), shoes=(), straps=(), floor=None, steps=60, **options):
    """Move the clothes in `parts` to where they hang.

    Each part has a `garment` it belongs to, a `textile`, `position`, `normal`,
    `faces`, `cut`, the same vertices on the figure before any joint turned,
    and `limb`, how far each follows an arm or a leg. A garment with canvas or
    padding inside is `structured` and folds along those only. What is `beneath`,
    the strip of a top seen between the fronts of an open coat, stays as it was
    laid. `body` is the skin under the clothes as (positions, faces), `solids` are more of the same, such as
    a chair, and so are `shoes` and `straps`. Cloth falls over shoes and stays
    put where a bag or a belt lies on it. Positions change in place."""
    scene, before = bpy.context.scene, set(bpy.data.objects)
    scene.frame_start, scene.frame_end = 1, steps+1
    beneath, worn = [body], [part['position'] for part in parts]
    # Of a thin shell only the side that cloth can touch counts, or the other
    # one would pull it through.
    shoes = [(xyz, faces[~facing(xyz, faces, body)]) for xyz, faces in shoes]
    straps = [(xyz, faces[facing(xyz, faces, body)]) for xyz, faces in straps]
    for xyz, faces in (body, *solids, *shoes, *straps):
        solid(object_of('Solid', xyz, faces), deep=options.get('deep', .008))
    if floor is not None:
        solid(object_of('Floor', np.array([(-4., -4, floor), (4, -4, floor), (4, 4, floor), (-4, 4, floor)]), np.array([(0, 1, 2), (0, 2, 3)])), .001)
    garments = {name: garment([part for part in parts if part['garment'] == name], body, straps, options) for name in dict.fromkeys(part['garment'] for part in parts)}
    garments = {name: made for name, made in garments.items() if made}
    order = outwards({name: made['sheet'] for name, made in garments.items()})
    waiting = list(order)
    for name in order:
        begun, made = time.time(), garments[name]
        xyz, normal, faces = made['sheet']
        fabric = {**fabrics.get(made['textile'], fabrics['cotton']), **options.get('fabric', {}).get(name, {})}
        start = clear(xyz, normal, [*beneath, *shoes], options.get('gap', .003)+.0015)
        start += made['still'][:, None]*(xyz-start)
        # A narrow leg would pull itself over the rim of a boot and into it.
        hold = np.maximum(made['hold'], against(start, shoes))
        hung = simulate((start, made['cut'], faces), hold, made['firm'], made['still'] == 1, made['ties'], fabric, steps, options)
        hung = closed(xyz, xyz+evened(hung-xyz, faces, options.get('even', 6)), made['ties'])
        made['lay'](hung)
        waiting.remove(name)
        for part, at in zip(parts, worn):
            if part['garment'] != name and part['garment'] not in waiting:
                keep(part, at, xyz, hung, faces, part['garment'] not in garments)
        solid(object_of(name, hung, faces))
        beneath.append((hung, faces))
        step = np.linalg.norm(hung-xyz, axis=1)*1000
        print('Hung', name, len(xyz), 'vertices, moved', *np.percentile(step, [50, 90, 100]).round(1), 'mm in', round(time.time()-begun, 1), 's', flush=True)
    for obj in set(bpy.data.objects)-before:
        bpy.data.objects.remove(obj)


def garment(parts, body, straps, options):
    """The sheets of one garment that hang by themselves, and a way to lay
    everything that is sewn to them along."""
    sizes = np.cumsum([0]+[len(part['position']) for part in parts])
    xyz, normal, cut, limb = (np.concatenate([part[key] for part in parts]).astype(np.float64) for key in ('position', 'normal', 'cut', 'limb'))
    textile = parts[0].get('textile')
    faces = np.concatenate([part['faces']+start for part, start in zip(parts, sizes)])
    # A seam between two pieces of one mesh is closed, one between meshes is tied.
    first, place = welded(xyz)
    x, c, n, f = xyz[first], cut[first], normal[first], place[faces]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 2] != f[:, 0])]
    root = islands(len(x), f)
    area = np.bincount(root[f[:, 0]], np.linalg.norm(np.cross(x[f[:, 1]]-x[f[:, 0]], x[f[:, 2]]-x[f[:, 0]]), axis=1)/2, len(x))
    main = area[root] > least
    if not main.any():
        return None
    under = np.zeros(len(x), bool)
    under[main] = inner(x[main], n[main], body)
    ids = np.flatnonzero(main & ~under)
    inside = np.full(len(x), -1)
    inside[ids] = np.arange(len(ids))
    sheet = inside[f]
    sheet = sheet[(sheet >= 0).all(1)]
    if not len(sheet):
        return None
    ids, used = ids[np.unique(sheet)], np.unique(sheet, return_inverse=True)[1].reshape(-1, 3)
    # Waistband and collar sit where they are worn.
    top = c[ids, 2].max()
    hold = np.clip((c[ids, 2]-top+options.get('band', .055))/.03, 0, 1)
    # What is folded double keeps the shape it was pressed into: a lapel, a
    # collar, a placket.
    ties, twice = tied(x[ids], root[ids]), doubled(x[ids], n[ids], used, (x, f))
    if twice.any():
        hold = np.maximum(hold, options.get('double', 1)*np.clip(1.4-distance(x[ids], x[ids][twice])/options.get('fade', .04), 0, 1))
    # So does a cuff or a hem, which hangs with the rest but hardly bends.
    firm = np.clip(1.5-distance(x[ids], x[under])/.012, 0, 1) if under.any() else np.zeros(len(ids))
    # Canvas or padding inside keeps its shape where it follows no arm or leg.
    if any(part.get('structured') for part in parts):
        hold = np.maximum(hold, np.clip(1.3-1.6*limb[first][ids], 0, 1))
    # A strip of a top has no more cloth above, below or beside it to hang from.
    strip = np.concatenate([np.full(len(part['position']), bool(part.get('beneath'))) for part in parts])[first][ids]
    hold = np.maximum(hold, strip)
    # Where two parts of the body or a strap press on it, cloth stays as it is
    # and nothing moves it out.
    tight, still = pinched(x[ids], n[ids], body, options.get('pinch', .012)), np.zeros(len(ids))
    if tight.any():
        still = np.clip(1.3-distance(x[ids], x[ids][tight])/options.get('ease_in', .02), 0, 1)
    if straps:
        still = np.maximum(still, np.clip(1.5-distance(x[ids], np.concatenate([at for at, _ in straps]))/.016, 0, 1))
    hold = np.maximum(hold, still)

    def lay(hung):
        moved = x+evened(follow(x, x[ids], hung, used)-x, f, options.get('even', 6))
        moved[ids] = hung
        moved = moved[place]
        for part, start, end in zip(parts, sizes, sizes[1:]):
            part['position'] = moved[start:end].astype(np.float32)

    return dict(sheet=(x[ids], n[ids], used), cut=c[ids], hold=hold, firm=np.maximum(firm, hold), still=still, ties=ties, lay=lay, textile=textile)


def outwards(sheets, reach=.05):
    """The names of garments from the skin out, by which one covers which."""
    trees = {name: BVHTree.FromPolygons(xyz.tolist(), faces.tolist()) for name, (xyz, _, faces) in sheets.items()}

    def covered(name, other):
        xyz, normal, _ = sheets[name]
        some = slice(None, None, max(1, len(xyz)//1500))
        return sum(trees[other].ray_cast((p-.002*n).tolist(), n.tolist(), reach)[0] is not None for p, n in zip(xyz[some], normal[some]))/len(xyz[some])

    left, out = list(sheets), []
    over = {(name, other): covered(other, name)-covered(name, other) for name in left for other in left if other != name}
    while left:
        # Next is the one that covers the rest the least. Nothing goes before
        # what it lies on, however much of it an outer garment hides in turn.
        out.append(min(left, key=lambda name: (any(over[name, other] > .02 for other in left if other != name), sum(over[name, other] for other in left if other != name))))
        left.remove(out[-1])
    return out


def tied(xyz, root, reach=.004):
    """Threads between sheets that lie on each other at a seam."""
    names = np.unique(root)
    if len(names) < 2:
        return np.zeros((0, 2), int)
    from mathutils.kdtree import KDTree
    pairs = []
    for name in names[1:]:
        mine, others = np.flatnonzero(root == name), np.flatnonzero(root < name)
        tree = KDTree(len(others))
        for i in others:
            tree.insert(xyz[i], int(i))
        tree.balance()
        for i in mine:
            for _, j, gap in tree.find_n(xyz[i], 2):
                if gap < reach:
                    pairs.append((int(i), j))
    return np.array(pairs, int).reshape(-1, 2)
