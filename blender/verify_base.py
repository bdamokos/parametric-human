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
CONTRACT = json.loads((HERE.parent/'contract.json').read_text())
ASSET, RIG = CONTRACT['asset'], CONTRACT['skeleton']
# Sharpest allowed bend of the neutral chest, in 1/m.
CHEST_CURVATURE = 45
LID_TARGETS = ('blink', 'blink_l', 'blink_r', 'expr_lid_tighten', 'expr_upper_lid_raise', 'expr_smile_duchenne')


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


def distance_to_triangles(point, corners):
    """Distance from one point to the nearest of many triangles."""
    a, b, c = corners.transpose(1, 0, 2)
    n = np.cross(b-a, c-a)
    n /= np.linalg.norm(n, axis=1, keepdims=True).clip(1e-15)
    height = ((point-a)*n).sum(1)
    foot = point-height[:, None]*n
    inside = np.ones(len(a), bool)
    edge = np.full(len(a), np.inf)
    for p, q in ((a, b), (b, c), (c, a)):
        inside &= (np.cross(q-p, foot-p)*n).sum(1) >= 0
        t = (((point-p)*(q-p)).sum(1)/((q-p)**2).sum(1).clip(1e-15)).clip(0, 1)
        edge = np.minimum(edge, np.linalg.norm(point-(p+t[:, None]*(q-p)), axis=1))
    return np.where(inside, abs(height), edge).min()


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


def check_appearance(meta, armature):
    appearance = meta['appearance']
    quality = appearance['quality']
    size = {'low': 0, 'standard': 2048, 'studio': 4096}[quality]
    check(appearance['resolution'] == size, 'Unexpected skin resolution')
    expected = set(ASSET['meshes'])
    if size:
        expected.update('LOD0_'+part for part in ASSET['features'])
        swatch = appearance.get('hairSample', [])
        check(len(swatch) == 96*64 and np.ptp(swatch) > 40 and min(swatch) >= 0 and max(swatch) <= 255,
              'Missing or flat hair swatch')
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
        helper, limb = (armature.data.bones[b] for b in (name, spec['follows']))
        check((helper.head_local-limb.head_local).length < 1e-5, name+' is off the joint centre')
    names = meta['targets']['identity']+meta['targets']['expression']
    family = CONTRACT['families'][meta['family']]
    check(meta['stage'] == family['stage'], 'Wrong stage')
    check(names == family['identity']+CONTRACT['targets']['expression'], 'Targets differ from the contract')
    size = meta['nativeHeight']/1.745
    report = []
    for level in ASSET['lods']:
        body, eyes = (bpy.data.objects[f'LOD{level}_{part}'] for part in ('body', 'eyes'))
        keys = body.data.shape_keys.key_blocks
        check([k.name for k in keys][1:] == names, 'Unexpected shape keys on '+body.name)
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
            eyes.data.calc_loop_triangles()
            total = len(t)+len(eyes.data.loop_triangles)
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

        # Sample the lid keys against the sphere swept by a rotating eye.
        clearance = np.inf
        for side in 'lr':
            x, y, z = meta['eyes'][side]
            centre = np.array([x, -z, y])
            near = t[np.linalg.norm(rest[t].mean(axis=1)-centre, axis=1) < .035]
            for name in [None, *LID_TARGETS]:
                for weight in (1,) if name is None else (.25, .5, .75, 1):
                    shape = rest if name is None else rest+weight*offsets[name]
                    clearance = min(clearance, distance_to_triangles(centre, shape[near])-meta['eyes']['radius'])
        check(clearance > 0, f'LOD{level} lid clearance {clearance*1000:.3f} mm')
        report.append(f'LOD{level}: {len(t)} body triangles, lid clearance {clearance*1000:.2f} mm' + (f', chest {worst:.0f}/m' if level == 0 else ''))
    print('Verified', path.name+'.', '. '.join(report), flush=True)


def main():
    args = sys.argv[sys.argv.index('--')+1:]
    paths = [p for arg in args for p in (sorted(Path(arg).glob('*_base.glb')) if Path(arg).is_dir() else [Path(arg)])]
    check(paths, 'No bases to verify')
    for path in paths:
        verify(path)


if __name__ == '__main__':
    main()
