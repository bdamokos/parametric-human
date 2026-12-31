"""Check generated bases as Blender imports them. Run inside Blender:

blender --background --python-exit-code 1 --python blender/verify_base.py -- build
"""
import json
import sys
from pathlib import Path

import bpy
import numpy as np

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from human import lids
from human.crossings import crossings, join, length, parts
CONTRACT = json.loads((HERE.parent/'contract.json').read_text())
ASSET, RIG = CONTRACT['asset'], CONTRACT['skeleton']
# Sharpest allowed bend of the neutral chest, in 1/m.
CHEST_CURVATURE = 45
# How long the lines may be along which skin passes through skin, in millimetres, in the
# neutral body and at the end of any one shape. Only what nobody sees is allowed.
CROSSINGS = {
    'skin': (0, 1),  # the thin end of a man brings two triangles inside the tip of each little finger together
    'eyes': (0, 150),  # the edges of closed lids lie up to 2 mm in each other behind the upper one, from corner to corner
    'mouth': (30, 270),  # the lining lies folded behind the closed lips, and lips press on each other
}
# The light mouth is made of separate pieces: crowns stand in the gums, and the
# tongue rests on both. No piece may cross itself.
PIECES = 300


def check(ok, message):
    if not ok:
        raise AssertionError(message)


def read_metadata(path):
    raw = path.read_bytes()
    document = json.loads(raw[20:20+int.from_bytes(raw[12:16], 'little')])
    return document['scenes'][document.get('scene', 0)]['extras'][ASSET['userDataKey']]


def positions(items):
    out = np.empty((len(items), 3), np.float32)
    items.foreach_get('co', out.ravel())
    return out.astype(float)


def curvature(points, ids, reach):
    """Largest principal curvature of local quadratic fits."""
    worst = 0
    for i in ids:
        local = points[np.linalg.norm(points-points[i], axis=1) < reach]-points[i]
        if len(local) < 8:
            continue
        axes = np.linalg.svd(local-local.mean(axis=0), full_matrices=False)[2]
        u, v, w = (local @ axes.T).T
        a, b, c = np.linalg.lstsq(np.stack([u*u, u*v, v*v, u, v, np.ones_like(u)], axis=1), w, rcond=None)[0][:3]
        worst = max(worst, abs(np.linalg.eigvalsh([[2*a, b], [b, 2*c]])).max())
    return worst


def check_achilles(points, triangles, bones, scale):
    """A right-angle fold along the tendon shows up as a notch in side light."""
    back = np.zeros(len(points), bool)
    for side in 'lr':
        dx, depth, dz = ((points-bones['foot_'+side].head_local[:])/scale).T
        back |= (abs(dx) < .04) & (depth > .018) & (dz > -.015) & (dz < .09)
    faces = triangles[back[triangles].sum(axis=1) >= 2]
    a, b, c = points[faces].transpose(1, 0, 2)
    normals = np.cross(b-a, c-a)
    edges = {}
    checked = set()
    for face, normal in zip(faces, normals):
        for i, j in zip(face, np.roll(face, 1)):
            if not (back[i] and back[j]):
                continue
            if (j, i) in edges:
                check(normal @ edges[j, i] > 0, 'Sharp crease behind ankle')
                checked.add(np.sign(points[i, 0]))
            edges[i, j] = normal
    check(checked == {-1, 1}, 'Missing ankle samples')


def zones(points, meta):
    """The part of the body that each point of the neutral skin belongs to."""
    size, zone = meta['nativeHeight']/1.745, np.full(len(points), 'skin', '<U5')
    x, y, z = meta['mouth']['origin']['position']
    zone[(abs(points-[x, -z+.04*size, y]) < np.array([.045, .07, .045])*size).all(axis=1)] = 'mouth'
    for side in 'lr':
        x, y, z = meta['eyes'][side]
        zone[np.linalg.norm(points-[x, -z, y], axis=1) < .03*size] = 'eyes'
    return zone


def check_crossings(obj, meta):
    """No skin passes through other skin, apart from what CROSSINGS allows.
    A shape for a pose belongs on bent joints and is left out here."""
    obj.data.calc_loop_triangles()
    triangles = np.array([tri.vertices[:] for tri in obj.data.loop_triangles])
    rest = positions(obj.data.vertices)
    same, most = join(rest), {}
    pieces = obj.name == 'LOD1_mouth'
    zone, piece = zones(rest[triangles].mean(axis=1), meta), parts(same[triangles])
    ends = [(None, 0)]+[(key.name, end) for key in obj.data.shape_keys.key_blocks[1:] if key.name not in meta['targets']['pose'] for end in ((1, -1) if key.name in meta['targets']['signed'] else (1,))]
    for name, end in ends:
        moved = rest if name is None else rest+end*(positions(obj.data.shape_keys.key_blocks[name].data)-rest)
        pairs = crossings(moved, triangles, same)
        if pieces:
            check((piece[pairs[:, 0]] != piece[pairs[:, 1]]).all(), f'A piece of {obj.name} crosses itself at {name} {end}')
            found = {'pieces': (len(pairs), PIECES, 'pairs')}
        else:
            found = {part: (length(moved, triangles, pairs[zone[pairs[:, 0]] == part])*1000, limits[name is not None], 'mm') for part, limits in CROSSINGS.items()}
        for part, (size, limit, unit) in found.items():
            check(size <= limit, f'{obj.name} crosses itself, {part} {size:.1f} {unit}, at {name or "rest"} {end}')
            most[part] = max(most.get(part, (0,)), (size, unit))
    return ', '.join(f'{part} {size:.1f} {unit}' for part, (size, unit) in most.items())


def check_appearance(meta, armature):
    appearance = meta['appearance']
    quality = appearance['quality']
    size = {'low': 0, 'standard': 2048, 'studio': 4096}[quality]
    check(appearance['resolution'] == size, 'Unexpected skin resolution')
    expected = set(ASSET['meshes'])
    if size:
        expected.update('LOD0_'+part for part in ASSET['features'])
    actual = {obj.name for obj in bpy.context.scene.objects if obj.type == 'MESH'}
    check(expected <= actual, 'Missing surfaces '+str(expected-actual))
    for name in expected:
        obj = bpy.data.objects[name]
        check(obj.find_armature() == armature, 'Unbound '+name)
        mat = obj.data.materials[0]
        maps = {node.image for node in mat.node_tree.nodes if node.type == 'TEX_IMAGE' and node.image}
        if not size:
            check(not maps, 'Unexpected image on '+name)
            continue
        uv = obj.data.uv_layers.active
        check(uv and len(uv.data) == len(obj.data.loops), 'Missing texture coordinates on '+name)
        coords = np.empty(2*len(uv.data), np.float32)
        uv.data.foreach_get('uv', coords)
        check(np.isfinite(coords).all() and (np.ptp(coords.reshape(-1, 2), axis=0) > .01).all(), 'Bad UVs on '+name)
        if name in ('LOD0_throat', 'LOD1_mouth'):
            check(obj.data.color_attributes.active_color and obj.data.shape_keys, 'Missing colour or motion on '+name)
            continue
        check(maps and all(min(img.size) > 0 for img in maps), 'Missing image on '+name)
        if name.endswith('_body'):
            check(len(maps) == 3 and all(tuple(img.size) == (size, size) for img in maps),
                  'Expected matching albedo, normal and roughness maps on '+name)
        if name.endswith('_eyes'):
            check(obj.data.color_attributes.active_color, 'Missing iris tint on '+name)


def verify(path):
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)
    meta = read_metadata(path)
    check(meta['schema'] == CONTRACT['schema'] and meta['kind'] == 'body', 'Unsupported base schema')
    bpy.ops.import_scene.gltf(filepath=str(path), merge_vertices=True)
    armature = next(o for o in bpy.context.scene.objects if o.type == 'ARMATURE')
    check_appearance(meta, armature)
    expected = {**RIG['bones'], **{k: v['parent'] for k, v in {**RIG['helpers'], **RIG['gazePivots'], **RIG['articulators']}.items()}}
    actual = {b.name: b.parent.name if b.parent else None for b in armature.data.bones}
    check(actual == expected and len(actual) == RIG['count'], 'Unexpected skeleton')
    for name, spec in RIG['helpers'].items():
        if 'fold' in spec:
            continue  # rests in the skin behind the joint
        helper, limb = (armature.data.bones[b] for b in (name, spec['follows']))
        check((helper.head_local-limb.head_local).length < 1e-5, name+' is off the joint centre')
    names = meta['targets']['identity']+meta['targets']['expression']
    family = CONTRACT['families'][meta['family']]
    check(meta['stage'] == family['stage'], 'Wrong stage')
    check(names == family['identity']+CONTRACT['targets']['expression'], 'Targets differ from the contract')
    pose = meta['targets']['pose']
    check(pose == CONTRACT['targets']['pose'], 'The shapes for poses are missing. They are added to a finished base, see docs/building.md')
    size = meta['nativeHeight']/1.745
    report = []
    for level in ASSET['lods']:
        body = bpy.data.objects[f'LOD{level}_body']
        keys = body.data.shape_keys.key_blocks
        check([k.name for k in keys][1:] == names+pose, 'Unexpected shape keys on '+body.name)
        rest = positions(body.data.vertices)
        check(np.isfinite(rest).all(), 'Non-finite vertex')
        check(abs(np.ptp(rest[:, 2])-meta['nativeHeight']) < .006*size, 'Wrong stature')
        offsets = {k.name: positions(k.data)-rest for k in keys[1:]}
        for name, offset in offsets.items():
            travel = np.linalg.norm(offset, axis=1).max()
            check(np.isfinite(offset).all() and .0005 < travel < .12, f'{name} moves by {travel}')
        # Expressions belong to the head and neck.
        low = rest[:, 2] < .74*meta['nativeHeight']
        for name in meta['targets']['expression']:
            check(abs(offsets[name][low]).max() < 1e-5, name+' moves the trunk')
        weighted = set()
        for v in body.data.vertices:
            weighted.update(g.group for g in v.groups if g.weight > .01)
            w = [g.weight for g in v.groups if g.weight > 0]
            check(0 < len(w) <= RIG['maxInfluences'] and abs(sum(w)-1) < 1e-3, 'Bad skin weights')
        for name in RIG['helpers']:
            check(body.vertex_groups[name].index in weighted, f'No skin bound to {name} on {body.name}')
        body.data.calc_loop_triangles()
        t = np.array([tri.vertices[:] for tri in body.data.loop_triangles])
        if level == 1:
            others = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH' and obj.name.startswith('LOD1_') and obj != body]
            total = len(t)+sum(sum(len(p.vertices)-2 for p in obj.data.polygons) for obj in others)
            check(total <= ASSET['lod1MaxTriangles'], f'LOD1 has {total} triangles')

        # A smooth chest, at rest and at both ends of every identity target.
        h = rest[:, 2]/meta['nativeHeight']
        chest = np.flatnonzero((h > .68) & (h < .78) & (rest[:, 1] < -.03*size) & (abs(rest[:, 0]) < .085*meta['nativeHeight'])
                               & (abs(rest[:, 0]) > .03*meta['nativeHeight']))
        region = np.flatnonzero((h > .64) & (h < .82) & (rest[:, 1] < 0))
        local = np.searchsorted(region, chest)
        worst = 0
        if level == 0:
            check_achilles(rest, t, armature.data.bones, size)
            for name in [None, *meta['targets']['identity']]:
                for weight in ([0] if name is None else [1, -1] if name in meta['targets']['signed'] else [1]):
                    shape = rest if name is None else rest+weight*offsets[name]
                    worst = max(worst, curvature(shape[region], local[::2], .012*size))
            check(worst < CHEST_CURVATURE/size, f'Chest curvature {worst:.0f}/m')

        # The open and the closed lids rest outside the globe and its corneal
        # dome. The runtime solves everything in between.
        clearance = np.inf
        for side in 'lr':
            x, y, z = meta['eyes'][side]
            for name in (None, 'blink'):
                q = rest+(offsets[name] if name else 0)-np.array([x, -z, y])
                r = np.linalg.norm(q, axis=1)
                near = (r < .035) & (q[:, 1] < 0)
                clearance = min(clearance, (r-lids.reach(-q[:, 1]/r))[near].min())
        limit = 0 if level == 0 else -.0006      # decimation shifts the hidden back of the margin
        check(clearance > limit, f'LOD{level} lid clearance {clearance*1000:.3f} mm')
        crossed = '; '.join(f'{obj.name} {check_crossings(obj, meta)}' for obj in (body, bpy.data.objects.get('LOD1_mouth' if level else 'LOD0_throat')) if obj)
        report.append(f'LOD{level}: {len(t)} body triangles, lid clearance {clearance*1000:.2f} mm' + (f', chest {worst:.0f}/m' if level == 0 else '')+f', crossings at most {crossed}')
    print('Verified', path.name+'.', '. '.join(report), flush=True)


def main():
    args = sys.argv[sys.argv.index('--')+1:]
    paths = [p for arg in args for p in (sorted(Path(arg).glob('*_base.glb')) if Path(arg).is_dir() else [Path(arg)])]
    check(paths, 'No bases to verify')
    for path in paths:
        verify(path)


if __name__ == '__main__':
    main()
