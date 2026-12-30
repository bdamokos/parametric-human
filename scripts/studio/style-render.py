"""Render frames from style-capture.mjs with the gallery's studio and lights.

blender -b --factory-startup --python scripts/studio/style-render.py -- <frames> [pattern]

Extends render.py with finishes for jewellery, eyewear and other accessories.
Hair arrives as the individual strands of the figure's groom. Beard cards are
combed into curves according to the strand density in their atlas, and posed
brow and lash meshes guide the fibres around the eyes. The Principled Hair
BSDF shades all of them.

PLATE_FIBRES caps the fibres of one beard (default 140000). 0 keeps the cards
of the hair and the beard.
"""
import json
import os
import re
import runpy
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

args = sys.argv[sys.argv.index('--')+1:]
folder = Path(args[0]).resolve()
select = re.compile(args[1] if len(args) > 1 else '.')
# Load the gallery renderer without rendering anything yet.
sys.argv = sys.argv[:sys.argv.index('--')+1]+[str(folder), '^$']
studio = runpy.run_path(str(Path(__file__).with_name('render.py')))['render'].__globals__
plain = studio['material']
parts = {}
budget = int(os.getenv('PLATE_FIBRES', '140000'))
footprint = .0007
view = None


def comb(part):
    """Fibres of a strand-card mesh: (points per fibre, xyz, radius, tint).

    A mesh can mix cards two and three vertices wide, such as coiled cards
    with the fine hairs of their hairline. Comb each width on its own."""
    uv = np.asarray(part['maps']['uv'], dtype=np.float32).reshape(-1, 2)
    first = np.r_[0, np.flatnonzero(np.abs(np.diff(uv[:, 1])) > 1e-6)+1]
    across = np.diff(np.r_[first, len(uv)])
    if len(np.unique(across)) < 2:
        return comb_cards(part)
    width = np.repeat(across, across)
    faces = np.asarray(part['indices'], dtype=np.int64).reshape(-1, 3)
    colours = np.asarray(part['colors'], dtype=np.float32).reshape(-1, 4) if part['colors'] else None
    xyz = np.asarray(part['positions'], dtype=np.float32).reshape(-1, 3)
    grooms = []
    for size in (2, 3):
        keep = width == size
        if not keep.any():
            continue
        index = np.full(len(uv), -1)
        index[keep] = np.arange(keep.sum())
        mine = faces[keep[faces].all(axis=1)]
        sub = dict(part, positions=xyz[keep].ravel().tolist(), indices=index[mine].ravel().tolist(),
                   colors=colours[keep].ravel().tolist() if colours is not None else None,
                   maps=dict(part['maps'], uv=uv[keep].ravel().tolist()))
        if 'rest' in part:
            sub['rest'] = np.asarray(part['rest'], dtype=np.float32).reshape(-1, 3)[keep]
        groom = comb_cards(sub)
        if groom:
            grooms.append(groom)
    if not grooms:
        return None
    sizes = [g[0] for g in grooms for _ in range(len(g[1]))]
    return (sizes, [q for g in grooms for q in g[1]], np.concatenate([g[2].reshape(len(g[1]), -1).ravel() for g in grooms]),
            np.concatenate([g[3] for g in grooms]))


def comb_cards(part):
    """Fibres of strand cards of one width."""
    xyz = np.asarray(part['positions'], dtype=np.float32).reshape(-1, 3)
    uv = np.asarray(part['maps']['uv'], dtype=np.float32).reshape(-1, 2)
    # A ribbon is a run of rows from root (v = 0) to tip. Rows share one v.
    first = np.r_[0, np.flatnonzero(np.abs(np.diff(uv[:, 1])) > 1e-6)+1]
    across = np.diff(np.r_[first, len(uv)])
    if len(first) < 4 or across.min() != across.max() or across[0] not in (2, 3):
        return None
    across = across[0]
    rows = xyz.reshape(-1, across, 3)
    v = uv[first, 1]
    # A fitted accessory can part a ribbon into separate runs. Only comb
    # across a pair of rows if the faces spanning their width still exist.
    faces = np.asarray(part['indices'], dtype=np.int64).reshape(-1, 3)
    spans = np.bincount(faces.min(axis=1)//across, minlength=len(v))[:-1]
    joined = (np.diff(v) > 0) & (spans == 2*(across-1))
    begin = np.flatnonzero(joined & ~np.r_[False, joined[:-1]])
    if not len(begin):
        return None
    end = np.flatnonzero(joined & ~np.r_[joined[1:], False])+1
    length = end+1-begin
    # Resample every ribbon to the same number of rows.
    k = int(np.clip(length.max(), 28, 96))
    at = begin[:, None]+np.linspace(0, 1, k)[None]*(length[:, None]-1)
    low = np.minimum(at.astype(int), (begin+length-2)[:, None])
    mix = (at-low)[..., None, None]
    grid = rows[low]*(1-mix)+rows[low+1]*mix
    left, right = grid[:, :, 0], grid[:, :, -1]
    middle = grid[:, :, 1] if across == 3 else (left+right)/2
    # Allocate once in bind space for animation. Even a change of one
    # fibre would otherwise shift the random draws of every later lock.
    reference = grid
    if 'rest' in part:
        rest = np.asarray(part['rest'], dtype=np.float32).reshape(rows.shape)
        reference = rest[low]*(1-mix)+rest[low+1]*mix
    axis = reference[:, :, 1] if across == 3 else reference.mean(axis=2)
    width = (np.linalg.norm(axis-reference[:, :, 0], axis=2)+np.linalg.norm(reference[:, :, -1]-axis, axis=2)).mean(axis=1)
    lane = np.clip((uv[:, 0].reshape(-1, across).mean(axis=1)[begin+1]*4).astype(int), 0, 3)
    colour = np.asarray(part['colors'], dtype=np.float32).reshape(-1, 4)[:, :3] if part['colors'] \
        else np.ones((len(xyz), 3), dtype=np.float32)
    tone = colour.reshape(-1, across, 3)[begin+length//2].mean(axis=1)
    tone /= tone.mean(axis=0).clip(1e-6)

    # As many fibres as the lane of the atlas covers at this magnification.
    # Ribbons well outside the picture keep their cards.
    cover = np.array([1.5, 1, .4, .1])[lane]
    # Baby hairs at the hairline and flyaways: narrow cards of the sparsest
    # lane. They carry a few fibres each, finer and lighter than the lengths.
    span = np.linalg.norm(np.diff(axis, axis=1), axis=2).sum(axis=1)
    fine = (lane == 3) & (width < .0025)
    cover = np.where(fine, np.where(span < .02, .45, .15), cover)
    if view and 'rest' not in part:
        cover = cover*(np.linalg.norm(middle-view[0], axis=2).min(axis=1) < view[1])
    thick = float(np.clip(.3*footprint, 6e-5, 2.2e-4))
    count = cover*width/thick
    if count.sum() > budget:
        thick *= count.sum()/budget
        count = cover*width/thick
    random = np.random.default_rng(151)
    count = np.floor(count+random.random(len(count))).astype(int)
    ribbon = np.repeat(np.arange(len(count)), count)
    n = len(ribbon)
    if not n:
        return None
    order = np.arange(n)-np.repeat(np.cumsum(count)-count, count)
    centre = (order+random.random(n))/count[ribbon]
    phase, curl = 2*np.pi*random.random(n), .012+.04*random.random(n)
    edge = np.abs(centre-.5)
    # Stagger a share of the roots so that no ribbon starts as a row of stubs.
    start = random.random(n)*(.02+.08*edge)+np.where(random.random(n) < .4, .3*random.random(n), 0)
    end = 1-(random.random(n)*.13+.16*edge)*np.where(lane[ribbon] == 0, .3, 1)
    # Many fibres run on past the ribbon's tip, across a crown or into ragged ends.
    reach = np.linalg.norm(np.diff(middle, axis=1), axis=2).sum(axis=1)[ribbon]
    # Others root a few millimetres ahead of the ribbon, each ribbon by its own
    # measure, so that a hairline is a ragged fringe and not a row of teeth.
    ahead = (.0015+.003*random.random(len(count)))[ribbon]*random.random(n)**2*~fine[ribbon]
    start = np.where(start < .05, start-np.minimum(.12, ahead/reach.clip(1e-4)), start)
    end = end+np.where(random.random(n) < .6, random.random(n)*np.minimum(.3, .016/reach.clip(1e-4)), 0)
    # Stray fibres leave the lock for part of their length.
    stray = np.where(random.random(n) < .06, 1+3*random.random(n), .35*random.random(n))
    depth = (2*random.random(n)-1)[:, None]
    p = int(np.clip(.7*k, 18, 48))
    t = start[:, None]+(end-start)[:, None]*np.linspace(0, 1, p)[None]
    bend = curl[:, None]*(np.sin(6*t+phase[:, None])+.35*np.sin(18*t+phase[:, None])+.12*np.sin(32*t-phase[:, None]))
    # Neighbouring fibres gather into a few strands towards their tips.
    strands = np.maximum(1, np.round(count/np.clip(9+8*random.random(len(count)), 1, None))).astype(int)[ribbon]
    gather = (np.floor(centre*strands)+.3+.4*random.random(n))/strands
    pull = (.25+.45*random.random(n))[:, None]*np.linspace(0, 1, p)[None]**1.6
    # Spill over the ribbon's edges into its neighbours, most of all at the
    # root, where ribbons narrow and would leave skin between them.
    spill = 1.25+.75*(1-np.clip(t/.2, 0, 1))**2
    u = (spill*(2*(centre[:, None]*(1-pull)+gather[:, None]*pull+bend)-1))[..., None]
    at = t*(k-1)
    low = np.clip(at.astype(int), 0, k-2)
    mix = (at-low)[..., None]
    index = ribbon[:, None]

    def along(a):
        return a[index, low]*(1-mix)+a[index, low+1]*mix

    a, b, c = along(left), along(middle), along(right)
    point = b+u*(c-a)/2+u*u*((a+c)/2-b)
    forward = np.gradient(middle, axis=1)
    out = np.cross(forward, right-left)
    out /= np.linalg.norm(out, axis=2, keepdims=True).clip(1e-9)
    # A ribbon that winds (a curl, a coil) carries a round bundle, a straight one a flat layer.
    winding = np.clip((span/np.linalg.norm(axis[:, -1]-axis[:, 0], axis=1).clip(1e-5)-1.2)/.6, 0, 1)
    shell = (np.clip(.11*width, 2e-4, 1.4e-3)*(1-winding)+.42*width*winding)[ribbon][:, None, None]
    lift = (np.sin(np.pi*np.linspace(0, 1, p))[None]*stray[:, None]*np.sin(3*t+phase[:, None]))[..., None]
    point = point+along(out)*shell*(depth[..., None]*(1-.5*pull[..., None])+lift)
    # Frizz: a smooth random walk that grows from the root.
    walk = np.cumsum(random.normal(size=(n, p, 3)).astype(np.float32), axis=1)
    walk -= np.linspace(0, 1, p)[None, :, None]*walk[:, -1:]*.5
    frizz = (6e-5+2.2e-4*random.random(n)**3)[:, None, None]
    # A millimetre of clipper stubble cannot accumulate the random
    # displacement of a full lock. Scale the walk on short stubble.
    frizz *= np.where(length[ribbon] <= 6, np.minimum(1, reach/.006), 1)[:, None, None]
    point = point+walk*frizz*np.linspace(.15, 1, p)[None, :, None]
    taper = np.linspace(0, 1, p)[None]
    radius = thick/2*(.75+.5*random.random(n))[:, None]*np.sqrt(1-.92*taper**2.5)*np.clip(.35+8*taper, 0, 1)
    radius *= np.where(fine[ribbon], .55, 1)[:, None]
    tint = tone[ribbon]*(.5+.62*random.random(n)**.8)[:, None]*np.where(fine[ribbon], 1.15, 1)[:, None]
    return p, point.astype(np.float32), radius.astype(np.float32), tint.astype(np.float32)


def clear_curves(tree, points, radii):
    """Bound each Catmull-Rom span, including its radius, against the posed triangles."""
    # The equivalent cubic Bezier lies inside its four control points'
    # convex hull. Test a ball around the hull, bisecting only close calls.
    a, d = points[:, :-1], points[:, 1:]
    b = a + (d-np.concatenate([a[:, :1], a[:, :-1]], axis=1))/6
    c = d - (np.concatenate([d[:, 1:], d[:, -1:]], axis=1)-a)/6
    hull = np.stack([a, b, c, d], axis=2).reshape(-1, 4, 3)
    radius = np.maximum(radii[:, :-1], radii[:, 1:]).ravel() + 2e-6
    strand = np.repeat(np.arange(len(points)), a.shape[1])
    keep = np.ones(len(points), dtype=bool)
    for depth in range(7):
        centre = hull.mean(axis=1)
        extent = np.linalg.norm(hull-centre[:, None], axis=2).max(axis=1)
        gap = np.array([tree.find_nearest(p)[3] for p in centre]) - radius
        keep[strand[gap <= 0]] = False
        uncertain = keep[strand] & (gap <= extent)
        if not uncertain.any():
            break
        if depth == 6:
            keep[strand[uncertain]] = False
            break
        a, b, c, d = hull[uncertain].transpose(1, 0, 2)
        e, f, g = (a+b)/2, (b+c)/2, (c+d)/2
        h, i = (e+f)/2, (f+g)/2
        j = (h+i)/2
        hull = np.concatenate([np.stack(group, axis=1) for group in ((a, e, h, j), (j, i, g, d))])
        strand = np.tile(strand[uncertain], 2)
        radius = np.tile(radius[uncertain], 2)
    return keep


def face_groom(frame, names=('Human_brow_fibres', 'Human_lash_fibres')):
    """Comb the posed four-sided tubes from optics/fibres.mjs into Cycles curves."""
    parts = {m['material']: m for m in frame['meshes']}
    required = {'Human_skin', 'Human_sclera', 'Human_cornea', *names}
    if not required.issubset(parts):
        return {}
    skin = parts['Human_skin']
    vertices, faces = [], []
    for m in frame['meshes']:
        if m['material'] in ('Human_skin', 'Human_waterline', 'Human_sclera', 'Human_cornea') or m['material'].startswith('Accessory_'):
            faces.extend((np.asarray(m['indices']).reshape(-1, 3)+len(vertices)).tolist())
            vertices.extend(np.asarray(m['positions']).reshape(-1, 3).tolist())
    obstacles = BVHTree.FromPolygons(vertices, faces, all_triangles=True)
    surface = BVHTree.FromPolygons(np.asarray(skin['positions']).reshape(-1, 3).tolist(),
                                   np.asarray(skin['indices']).reshape(-1, 3).tolist(), all_triangles=True)
    # A head turn moves the face, so take the forward direction from the
    # fitted eyes. At a blink the lid fold can have inward facing normals.
    def centre(name):
        return np.concatenate([np.asarray(m['positions']).reshape(-1, 3) for m in frame['meshes']
                               if m['material'] == name]).mean(axis=0)

    forward = Vector(centre('Human_cornea') - centre('Human_sclera')).normalized()
    random = np.random.default_rng(8149)

    def fan(part, rows, brow):
        rings = np.asarray(part['positions']).reshape(-1, rows, 4, 3)
        guides = rings.mean(axis=2)
        radii = np.linalg.norm(rings[:, :, 0] - guides, axis=2)
        colours = np.asarray(part['colors']).reshape(-1, rows, 4, 4)[:, :, :, :3].mean(axis=(1, 2))
        colours /= colours.mean(axis=0).clip(1e-6)
        # Interleave finer, shorter hairs at the roots. Brow hairs cross
        # on their way towards the arch. Lashes fan either side of the
        # direction of each lid-bound guide, retaining the curl and blink.
        if brow:
            # Outer guides are longer and converge along the narrower
            # tail. Thin their follicles as the projected area shrinks.
            # One brow follows the other in the list. A scar or a bald
            # patch can leave them with different numbers of hairs.
            leap = np.linalg.norm(np.diff(guides[:, 0], axis=0), axis=1)
            first = int(leap.argmax()) + 1 if leap.max(initial=0) > .03 else len(guides)
            each = np.arange(len(guides))
            start = np.where(each < first, 0, first)
            size = np.where(each < first, first, len(guides)-first)
            u = (each-start) / np.maximum(size-1, 1)
            arch = np.clip((u-.35)/.56, 0, 1)
            density = 4 - 2.85*arch*arch*(3-2*arch)
            count = np.floor(density + random.random(len(guides))).astype(int)
        else:
            count = 1 + (np.arange(len(guides)) % 5 == 0)
        index = np.repeat(np.arange(len(count)), count)
        fine = np.repeat(np.cumsum(count) - count, count) != np.arange(len(index))
        n = len(index)
        steps = 3 * (rows - 1) + 1
        t = np.linspace(0, 1, steps)[None]
        length = 1 - fine[:, None] * random.uniform(.03, .32, (n, 1))
        if brow:
            # Follow a local average of neighbouring guides. Roots come in
            # order from nose to temple on each side. Their spread across
            # the ridge sets the width, narrowing towards the tail.
            around = np.clip((index-start[index])[:, None] + np.arange(-22, 23), 0, size[index][:, None]-1) + start[index][:, None]
            arch = np.average(guides[around], axis=1, weights=np.hanning(around.shape[1]))
            tangent = arch[:, -1]-arch[:, 0]
            cross = np.cross(forward, tangent)
            cross /= np.linalg.norm(cross, axis=1, keepdims=True).clip(1e-9)
            span = np.sum((guides[around, 0]-arch[:, :1])*cross[:, None], axis=2)
            width = np.clip(np.std(span, axis=1, keepdims=True)*1.95, .0011, .00285)
            offset = width * random.uniform(-1, 1, (n, 1))
            root = arch[:, 0] + tangent * random.uniform(-.24, .12, (n, 1))
            swing = random.uniform(-.0009, .0009, (n, 1)) - .34*offset
            bend = random.uniform(-.00028, .00028, (n, 1))
            path = root[:, None] + tangent[:, None] * (length*t)[..., None]
        else:
            tangent = guides[:, -1] - guides[:, 0]
            normal = np.array([surface.find_nearest(root)[1] for root in guides[:, 0]])
            cross = np.cross(normal, tangent)[index]
            cross /= np.linalg.norm(cross, axis=1, keepdims=True).clip(1e-9)
            at = t * length * (rows - 1)
            lo = np.minimum(at.astype(int), rows - 2)
            path = guides[index[:, None], lo] * (1-(at-lo)[..., None]) + guides[index[:, None], lo+1] * (at-lo)[..., None]
            offset = random.uniform(-.00012, .00012, (n, 1))
            swing = random.uniform(-.00074, .00074, (n, 1))
            bend = random.uniform(-.0002, .0002, (n, 1))
        path += cross[:, None] * (offset + swing*t + bend*np.sin(np.pi*t))[..., None]
        radius = radii[index, :1] * (1-.95*t**1.65) * np.where(fine[:, None], .91, 1.18)
        # Seat every follicle on the skin. Trace from outside the face to
        # find the visible side of the lid even when the eyelids overlap.
        for points, widths in zip(path, radius):
            if brow:
                # The crest rises gently from the skin and settles back
                # onto the tail. Fit its depth along the actual ridge.
                lift = random.uniform(.00032, .00086)
                for j, p in enumerate(points):
                    hit, _, _, _ = surface.ray_cast(Vector(p) + forward * .008, -forward, .016)
                    if hit is not None:
                        points[j] = hit + forward * (lift * (1-(1-t[0, j])**3) + .00035*np.sin(np.pi*t[0, j]))
            else:
                # The closed upper lid can cover the lower row by several
                # millimetres. Move its whole fan to the exposed margin.
                root = Vector(points[0])
                hit, _, _, _ = surface.ray_cast(root + forward * .006, -forward, .008)
                if hit is None:
                    hit = surface.find_nearest(root)[0]
                points += np.array(hit-root)
            for j, p in enumerate(points):
                q, normal, _, _ = surface.find_nearest(p, .001)
                if q is None:
                    continue
                gap = widths[j] + (.000052 if brow else .00009)
                if normal.dot(forward) < 0:
                    normal = forward
                d = (Vector(p)-q).dot(normal)
                if d < gap:
                    points[j] += np.array(normal) * (gap-d)
                    # At a crease the opposite wall may be closer now.
                    for _ in range(3):
                        dist = surface.find_nearest(points[j])[3]
                        if dist >= gap - 1e-6:
                            break
                        points[j] += np.array(forward)*(gap-dist+.00002)
            # The lip of the lid is sharper than the spacing of the knots.
            # Lift the next knot until the span before it passes in front.
            for j in range(0 if brow else 6):
                for _ in range(4):
                    span = points[j] + (points[j+1]-points[j])*np.array([[.25], [.5], [.75]])
                    dist = min(obstacles.find_nearest(p)[3] for p in span)
                    if dist >= widths[j] + .00003:
                        break
                    points[j+1:] += np.array(forward)*(widths[j] + .00005 - dist)
        tone = colours[index] * np.where(fine[:, None], 1.24, 1)
        # A lid fold or a very close frame can still obstruct a proposed
        # hair between knots. Only plant complete, unobstructed strands.
        path, radius = path.astype(np.float32), radius.astype(np.float32)
        keep = clear_curves(obstacles, path, radius)
        path, radius = path[keep], radius[keep]
        # The knots keep some distance from the skin. The root goes down until
        # its hair touches, or as far as the first span cuts no edge.
        skin_at = np.array([surface.find_nearest(root)[0] for root in path[:, 0]]).reshape(-1, 3)
        rise = path[:, 0] - skin_at
        height = np.linalg.norm(rise, axis=1).clip(1e-9)
        lowest = np.minimum(radius[:, 0] + .000006, height)
        left = np.arange(len(path))
        for share in (0, .2, .4, .6, .8):
            low = path[left]
            low[:, 0] = skin_at[left] + rise[left] * ((lowest + share*(height-lowest)) / height)[left, None]
            clear = clear_curves(obstacles, low, radius[left])
            path[left[clear]] = low[clear]
            left = left[~clear]
            if not len(left):
                break
        return steps, path, radius, tone[keep].astype(np.float32)

    return {name: fan(parts[name], 6 if 'brow' in name else 8, brow='brow' in name) for name in names if len(parts[name]['positions'])}


def strand_material(name, roughness):
    """Hair in the colour of each strand. Path tracing adds the shadows."""
    m = bpy.data.materials.new(name+'_strands')
    m.use_nodes = True
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    nodes.clear()
    info, tint = nodes.new('ShaderNodeHairInfo'), nodes.new('ShaderNodeAttribute')
    tint.attribute_name = 'tint'
    hair = nodes.new('ShaderNodeBsdfHairPrincipled')
    hair.model, hair.parametrization = 'CHIANG', 'COLOR'
    hair.inputs['Roughness'].default_value = .62*roughness
    hair.inputs['Radial Roughness'].default_value = roughness
    hair.inputs['Coat'].default_value = 0
    hair.inputs['IOR'].default_value = 1.55
    hair.inputs['Random Roughness'].default_value = .2
    link(info.outputs['Random'], hair.inputs['Random'])
    # The colour of a strand is that of the lock seen from outside. Light
    # crosses many strands on its way out, which the node allows for.
    link(tint.outputs['Color'], hair.inputs['Color'])
    link(hair.outputs['BSDF'], nodes.new('ShaderNodeOutputMaterial').inputs['Surface'])
    return m


def plant(name, strands):
    """The strands that style-capture.mjs stored, in metres and Y-up."""
    n, m = strands['points'], strands['strands']
    k = strands.get('colours', m)
    data = np.fromfile(folder/strands['file'], dtype=np.float32, count=4*n+3*k)
    counts = np.fromfile(folder/strands['file'], dtype=np.uint32, offset=data.nbytes)
    xyz = data[:3*n].reshape(-1, 3)[:, (0, 2, 1)]*(1, -1, 1)
    curves = bpy.data.hair_curves.new(name+'_strands')
    curves.add_curves(counts.tolist())
    curves.attributes['position'].data.foreach_set('vector', xyz.astype(np.float32).ravel())
    (curves.attributes.get('radius') or curves.attributes.new('radius', 'FLOAT', 'POINT')).data.foreach_set('value', data[3*n:4*n])
    curves.attributes.new('tint', 'FLOAT_COLOR', 'CURVE' if k == m else 'POINT').data.foreach_set(
        'color', np.c_[data[4*n:].reshape(-1, 3).clip(0, .95), np.ones(k, dtype=np.float32)].ravel())
    curves.materials.append(strand_material(name, strands['roughness']))
    soften(studio['add'](curves))
    print('Strands', name, m, flush=True)


def fibre_material(name, rgb):
    m = bpy.data.materials.new(name+'_fibres')
    m.use_nodes = True
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    nodes.clear()
    info = nodes.new('ShaderNodeHairInfo')
    tint = nodes.new('ShaderNodeAttribute')
    tint.attribute_name = 'tint'
    # Roots are a little deeper in colour than the weathered tips.
    age = nodes.new('ShaderNodeMapRange')
    link(info.outputs['Intercept'], age.inputs['Value'])
    age.inputs['To Min'].default_value, age.inputs['To Max'].default_value = .78, 1.22
    shade = nodes.new('ShaderNodeVectorMath')
    shade.operation = 'SCALE'
    link(tint.outputs['Color'], shade.inputs[0])
    link(age.outputs['Result'], shade.inputs['Scale'])
    # Shade at the very root, where the fibre leaves the scalp.
    root = nodes.new('ShaderNodeMapRange')
    link(info.outputs['Intercept'], root.inputs['Value'])
    root.inputs['From Max'].default_value = .1
    root.inputs['To Min'].default_value = .55
    deep = nodes.new('ShaderNodeVectorMath')
    deep.operation = 'SCALE'
    link(shade.outputs['Vector'], deep.inputs[0])
    link(root.outputs['Result'], deep.inputs['Scale'])
    base = nodes.new('ShaderNodeVectorMath')
    base.operation = 'MULTIPLY'
    link(deep.outputs['Vector'], base.inputs[0])
    if name == 'Human_brow_fibres':
        # Closely spaced short fibres turn sharply over the brow ridge.
        # A longitudinal glint there reads as a grey stripe across the
        # whole arch. Use a rough cuticle over the same tinted keratin.
        hair = nodes.new('ShaderNodeBsdfPrincipled')
        hair.inputs['Roughness'].default_value = .72
        hair.inputs['Specular IOR Level'].default_value = .12
        base.inputs[1].default_value = [min(.9, .88*c) for c in rgb]
        link(base.outputs['Vector'], hair.inputs['Base Color'])
    else:
        hair = nodes.new('ShaderNodeBsdfHairPrincipled')
        hair.model, hair.parametrization = 'CHIANG', 'COLOR'
        hair.inputs['Roughness'].default_value = .26
        hair.inputs['Radial Roughness'].default_value = .42
        hair.inputs['Coat'].default_value = .12
        hair.inputs['IOR'].default_value = 1.55
        hair.inputs['Random Roughness'].default_value = .22
        link(info.outputs['Random'], hair.inputs['Random'])
        base.inputs[1].default_value = [min(.9, .36*c) for c in rgb]
        link(base.outputs['Vector'], hair.inputs['Color'])
    link(hair.outputs['BSDF'], nodes.new('ShaderNodeOutputMaterial').inputs['Surface'])
    return m


def soften(fibres):
    """Fibres catch the rim light edge-on. Give them a third of it."""
    rim = bpy.data.objects.get('Rim')
    if not rim:
        return
    gentle = bpy.data.objects.get('Hair rim')
    if not gentle:
        gentle = rim.copy()
        gentle.data = rim.data.copy()
        gentle.name = 'Hair rim'
        gentle.data.energy *= .3
        bpy.context.collection.objects.link(gentle)
        rim.light_linking.receiver_collection = bpy.data.collections.new('Without rim')
        gentle.light_linking.receiver_collection = bpy.data.collections.new('With hair rim')
    for light, state in ((rim, 'EXCLUDE'), (gentle, 'INCLUDE')):
        group = light.light_linking.receiver_collection
        group.objects.link(fibres)
        group.collection_objects[-1].light_linking.link_state = state


def feather(obj, xyz, faces):
    """Dissolve the solid underlayer towards its open edges, where hair thins to skin."""
    if not len(faces):
        return
    xyz, faces = np.asarray(xyz, dtype=np.float64), np.asarray(faces)
    _, weld = np.unique(np.round(xyz, 5), axis=0, return_inverse=True)
    weld = weld.ravel()
    edges = np.sort(weld[faces[:, [0, 1, 1, 2, 2, 0]]].reshape(-1, 2), axis=1)
    edges, uses = np.unique(edges, axis=0, return_counts=True)
    rim = np.zeros(weld.max()+1, dtype=bool)
    rim[edges[uses == 1].ravel()] = True
    if not rim[weld].any():
        return
    edge = xyz[rim[weld]]
    distance = np.full(len(xyz), np.inf)
    for i in range(0, len(edge), 256):
        distance = np.minimum(distance, np.linalg.norm(xyz[:, None]-edge[None, i:i+256], axis=2).min(axis=1))
    obj.data.attributes.new('inset', 'FLOAT', 'POINT').data.foreach_set('value', distance.astype(np.float32))
    nodes, link = obj.active_material.node_tree.nodes, obj.active_material.node_tree.links.new
    inset = nodes.new('ShaderNodeAttribute')
    inset.attribute_name = 'inset'
    grain = nodes.new('ShaderNodeTexNoise')
    grain.inputs['Scale'].default_value = 900
    cover = nodes.new('ShaderNodeMapRange')
    link(inset.outputs['Fac'], cover.inputs['Value'])
    cover.inputs['From Min'].default_value, cover.inputs['From Max'].default_value = .001, .016
    cover.inputs['To Min'].default_value, cover.inputs['To Max'].default_value = -.15, 1.25
    test = nodes.new('ShaderNodeMath')
    test.operation = 'GREATER_THAN'
    link(cover.outputs['Result'], test.inputs[0])
    link(grain.outputs['Fac'], test.inputs[1])
    link(test.outputs[0], nodes['Principled BSDF'].inputs['Alpha'])


def mesh(name, xyz, faces, mat):
    obj = shell(name, xyz, faces, mat)
    if name.startswith('Hair_') and name+'_cards' in parts and budget:
        feather(obj, xyz, faces)
    part = parts.get(name, {})
    # Clear glass casts no shadow on the eyes behind it.
    if part.get('finish') == 'lens' and part.get('opacity', 1) < .3:
        obj.visible_shadow = False
    cards = part['cards'].pop(0) if part.get('cards') and budget else None
    if name == 'Human_scalp' or cards and 'strands' in cards:
        # The layer of follicles is a picture of stubble, not a surface.
        obj.hide_render = True
        if cards and 'strands' in cards:
            plant(name, cards['strands'])
        return obj
    if face and name in ('Human_brows', 'Human_lashes'):
        obj.hide_render = True
    groom = face.get(name) or (cards and comb(cards))
    if groom:
        p, point, radius, tint = groom
        sizes = p if isinstance(p, list) else [p]*len(point)
        curves = bpy.data.hair_curves.new(name+'_fibres')
        curves.add_curves(sizes)
        curves.attributes['position'].data.foreach_set('vector', np.concatenate([np.asarray(q).ravel() for q in point]))
        (curves.attributes.get('radius') or curves.attributes.new('radius', 'FLOAT', 'POINT')) \
            .data.foreach_set('value', radius.ravel())
        curves.attributes.new('tint', 'FLOAT_COLOR', 'CURVE').data.foreach_set(
            'color', np.c_[tint, np.ones(len(tint), dtype=np.float32)].ravel())
        curves.materials.append(fibre_material(name, part['rgb']))
        soften(studio['add'](curves))
        obj.hide_render = True
        print('Fibres', name, len(point), flush=True)
    return obj


def tent(world):
    """A light tent that only reflections see: strip lights around, a soft top."""
    world.use_nodes = True
    nodes, link = world.node_tree.nodes, world.node_tree.links.new
    nodes.clear()

    def math(operation, a, b=None, c=None):
        node = nodes.new('ShaderNodeMath')
        node.operation = operation
        for socket, value in zip(node.inputs, (a, b, c)):
            if value is None:
                continue
            if isinstance(value, (int, float)):
                socket.default_value = value
            else:
                link(value, socket)
        return node.outputs[0]

    def ramp(value, low, high, a=0, b=1):
        node = nodes.new('ShaderNodeMapRange')
        node.interpolation_type = 'SMOOTHSTEP'
        link(value, node.inputs['Value'])
        for key, number in (('From Min', low), ('From Max', high), ('To Min', a), ('To Max', b)):
            node.inputs[key].default_value = number
        return node.outputs['Result']

    axes = nodes.new('ShaderNodeSeparateXYZ')
    link(nodes.new('ShaderNodeTexCoord').outputs['Generated'], axes.inputs[0])
    x, y, z = axes.outputs
    around = math('ARCTAN2', y, x)
    strips = math('POWER', math('MAXIMUM', math('SINE', math('MULTIPLY_ADD', around, 3, .9)), 0), 5)
    strips = math('MULTIPLY', strips, ramp(math('ABSOLUTE', z), .55, .8, 1, 0))
    light = math('ADD', math('MULTIPLY', strips, 1.7), math('MULTIPLY', ramp(z, .62, .9), 2.2))
    light = math('ADD', light, ramp(z, -.2, .1, .03, .2))
    seen, glow = nodes.new('ShaderNodeBackground'), nodes.new('ShaderNodeBackground')
    seen.inputs['Color'].default_value = (*world.color, 1)
    glow.inputs['Color'].default_value = (1, .97, .93, 1)
    link(light, glow.inputs['Strength'])
    mix = nodes.new('ShaderNodeMixShader')
    link(nodes.new('ShaderNodeLightPath').outputs['Is Glossy Ray'], mix.inputs[0])
    link(seen.outputs[0], mix.inputs[1])
    link(glow.outputs[0], mix.inputs[2])
    link(mix.outputs[0], nodes.new('ShaderNodeOutputWorld').inputs['Surface'])


def material(name, rgb, rough=.55, metal=0, *rest, **more):
    # render() has set up the scene by the time it asks for materials.
    scene = bpy.context.scene
    scene.cycles.denoising_use_gpu = studio['device'] != 'CPU'
    scene.cycles.max_bounces, scene.cycles.glossy_bounces = 8, 6
    if not scene.world.get('tent'):
        scene.world['tent'] = True
        tent(scene.world)
    if name == 'Limestone':
        # The catalog is shot against a neutral warm grey sweep.
        rgb = (.13, .125, .118)
    m = plain(name, rgb, rough, metal, *rest, **more)
    part = parts.get(name, {})
    finish, opacity = part.get('finish'), part.get('opacity', 1)
    bs = m.node_tree.nodes.get('Principled BSDF')
    if finish == 'lens':
        bs.inputs['Transmission Weight'].default_value = 1
        bs.inputs['IOR'].default_value = 1.5
        bs.inputs['Roughness'].default_value = .02
        # A darker tint for a more opaque lens.
        bs.inputs['Base Color'].default_value = (*[c**(1+4*opacity) for c in rgb], 1)
        bs.inputs['Coat Weight'].default_value = .3
    elif finish == 'vinyl':
        bs.inputs['Transmission Weight'].default_value = 1 - opacity * .45
        bs.inputs['IOR'].default_value = 1.47
        bs.inputs['Roughness'].default_value = .12
        bs.inputs['Coat Weight'].default_value = .12
    elif finish == 'gem':
        bs.inputs['Transmission Weight'].default_value = .85
        bs.inputs['IOR'].default_value = 1.76
        bs.inputs['Roughness'].default_value = .03
        bs.inputs['Coat Weight'].default_value = .5
    elif finish == 'pearl':
        bs.inputs['Coat Weight'].default_value = 1
        bs.inputs['Coat Roughness'].default_value = .16
        bs.inputs['Sheen Weight'].default_value = .25
        bs.inputs['Subsurface Weight'].default_value = .15
        bs.inputs['Subsurface Radius'].default_value = (.6, .5, .4)
        bs.inputs['Subsurface Scale'].default_value = .001
    elif finish == 'enamel':
        bs.inputs['Coat Weight'].default_value = 1
        bs.inputs['Coat Roughness'].default_value = .05
    elif finish == 'leather':
        bs.inputs['Specular IOR Level'].default_value = .35
    elif finish == 'screen':
        # A lit display: its picture glows from under a glass coat.
        picture = bs.inputs['Base Color'].links
        if picture:
            m.node_tree.links.new(picture[0].from_socket, bs.inputs['Emission Color'])
            m.node_tree.links.remove(bs.inputs['Base Color'].links[0])
        else:
            bs.inputs['Emission Color'].default_value = (*rgb[:3], 1)
        bs.inputs['Base Color'].default_value = (.004, .004, .004, 1)
        bs.inputs['Emission Strength'].default_value = 1.5
        bs.inputs['Roughness'].default_value = .04
        bs.inputs['Coat Weight'].default_value = 1
        bs.inputs['Coat Roughness'].default_value = .02
    elif opacity < 1:
        bs.inputs['Alpha'].default_value = opacity
    if name.startswith('Hair_') and name+'_cards' in parts and budget:
        # Under the fibres the solid underlayer is the shadow between them.
        nodes, link = m.node_tree.nodes, m.node_tree.links.new
        shade = nodes.new('ShaderNodeMixRGB')
        shade.blend_type = 'MULTIPLY'
        shade.inputs[0].default_value = 1
        shade.inputs[1].default_value = (*rgb, 1)
        for painted in bs.inputs['Base Color'].links:
            link(painted.from_socket, shade.inputs[1])
        shade.inputs[2].default_value = (.5, .5, .5, 1)
        link(shade.outputs[0], bs.inputs['Base Color'])
        bs.inputs['Specular IOR Level'].default_value = .05
    return m


def softbox(name, *rest, **more):
    # The light on the sweep is neutral as well.
    if name == 'Sweep light':
        rest = (*rest[:-1], (1, .97, .94))
    return lamp(name, *rest, **more)


shell, lamp = studio['mesh'], studio['softbox']
studio['material'], studio['mesh'], studio['softbox'] = material, mesh, softbox
for path in sorted(folder.glob('*.json')):
    if not select.search(path.stem):
        continue
    frame = json.loads(path.read_text())
    face = face_groom(frame) if budget else {}
    parts = {part['material']: {key: part[key] for key in ('finish', 'opacity', 'rgb') if key in part}
             for part in frame['meshes']}
    for part in frame['meshes']:
        name = part['material']
        if 'strands' in part or (name.startswith('Hair_') and name.endswith('_cards') or name == 'Facial_hair') and part.get('maps'):
            parts[name].setdefault('cards', []).append(part)
    footprint = frame['height']/(frame['pixels']*studio['scale'])
    # The frame is Y-up, the cards are already in Blender's Z-up.
    cx, cy, cz = frame['centre']
    view = np.array((cx, -cz, cy), dtype=np.float32), .75*frame['height']*float(np.hypot(1, frame['width']/frame['pixels']))
    studio['render'](path)
