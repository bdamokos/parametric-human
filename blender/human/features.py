"""Fit the MakeHuman system brows, lashes, teeth and tongue at LOD0."""
import json

import bpy
import numpy as np

from . import brows, mesh
from .source import smooth


def parts(ctx):
    brow = 'eyebrow012' if ctx.family == 'male' else 'eyebrow008'
    return [
        ('brows', 'eyebrows', brow, brow+'.png', .76),
        ('lashes', 'eyelashes', 'eyelashes01', 'eyelashes01.png', .65),
        ('teeth', 'teeth', 'teeth_base', 'teeth.png', .33),
        ('tongue', 'tongue', 'tongue01', 'tongue01_diffuse.png', .45),
    ]


def asset_ids(ctx):
    return [name for _, _, name, _, _ in parts(ctx)]


def hair_sample(assets):
    """Keep the pigment variation along one lock, independent of hair colour."""
    catalog = json.loads((assets/'packs/makehuman_system_assets.json').read_text(encoding='utf-8'))
    info = catalog['long01']
    if (info['license'], info['author'], info['type']) != ('CC0', 'makehuman_system', 'hair'):
        raise ValueError('Expected the CC0 MakeHuman system hair long01')
    image = bpy.data.images.load(str(assets/'hair/long01/long01_diffuse.png'), check_existing=False)
    try:
        image.scale(512, 512)
        pixels = np.empty((512, 512, 4), np.float32)
        image.pixels.foreach_get(pixels.ravel())
        # A vertical section through the left lock, away from the specular
        # band and ends. Remove the baked light, but retain the fine streaks.
        swatch = pixels[112:368, 40:136, 0].reshape(64, 4, 96).mean(axis=1)
        gain = swatch/np.maximum(.001, swatch.mean(axis=1, keepdims=True))
        return np.rint(np.clip(128*gain, 48, 225)).astype(int).ravel().tolist()
    finally:
        bpy.data.images.remove(image)


def throat(ctx, tongue, project):
    """Close the view behind the tongue with a shaded, flexible recess."""
    u, v = np.meshgrid(np.linspace(-1, 1, 17), np.linspace(-1, 1, 13))
    u, v = u.ravel(), v.ravel()
    back = tongue[:, 1].max()
    z = tongue[:, 2].mean()
    xyz = np.column_stack((u*.022, back+.012-.022*u*u-.009*v*v, z+.020*v))
    quads = [(a, a+1, a+18, a+17) for a in range(17*12) if a % 17 != 16]
    obj = mesh.create('LOD0_throat', xyz, quads)
    uv = .5+.5*np.column_stack((u, v))
    obj.data.uv_layers.new(name='UVMap').uv.foreach_set('vector', uv[quads].astype(np.float32).ravel())
    mat = mesh.material('Human_throat', (.18, .026, .021), .56, vertex_color=True)
    # Ambient occlusion at the deepest part of the recess.
    shade = .055+.42*(u*u+v*v)
    attr = obj.data.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='POINT')
    attr.data.foreach_set('color', np.column_stack((.18*shade, .026*shade, .021*shade, np.ones_like(u))).astype(np.float32).ravel())
    obj.data.materials.append(mat)
    obj.vertex_groups.new(name='head').add(list(range(len(xyz))), 1, 'REPLACE')
    root = tongue[:, 1] > back-.01
    lower = ctx.source.groups['helper-lower-teeth']
    moves = {}
    for key, delta in ctx.identity.items():
        shift = project(delta)[root].mean(axis=0)
        if abs(shift).max() > 1e-6:
            moves[key] = np.broadcast_to(shift, xyz.shape)
    for key, delta in ctx.expression.items():
        if abs(delta[lower]).max() > 1e-6:
            # The soft rear wall is behind the jaw hinge. Extending a rigid
            # dental rotation back here would lift it as the mouth opens.
            # Take a fraction of the displacement at the front of the arch.
            arch = ctx.rest[lower]
            incisors = arch[:, 1] < arch[:, 1].min()+.01
            moves[key] = .24*delta[lower][incisors].mean(axis=0)*smooth(.6, -1, v[:, None])
    mesh.add_keys(obj, moves)
    mesh.bind(obj, ctx.armature)
    return obj


def topology(path):
    """Use the OBJ faces and per-corner UVs. The fitting map supplies positions."""
    faces, uv, loops = [], [], []
    for line in path.read_text().splitlines():
        if line.startswith('vt '):
            uv.append([float(x) for x in line.split()[1:3]])
        elif line.startswith('f '):
            corners = [pair.split('/') for pair in line.split()[1:]]
            faces.append([int(pair[0])-1 for pair in corners])
            loops.extend(int(pair[1])-1 for pair in corners)
    return faces, np.asarray(uv, np.float32)[loops]


def fitting(path, rest):
    """Read the two kinds of hm08 anchors used by these four accessories."""
    header, rows = path.read_text().split('verts 0')
    table = np.array([line.split() for line in rows.strip().splitlines()], float)
    ids = table[:, :3].astype(int)
    if table.shape[1] == 1:  # Eyelashes and tongue coincide with helper vertices.
        return rest[ids[:, 0]], lambda delta: delta[ids[:, 0]]

    # Brow and dental maps interpolate three vertices then add an offset.
    # Measure each scale once at rest. Opening the mouth must not stretch
    # the teeth by the increasing distance between the jaws.
    weights = table[:, 3:6]
    weights /= weights.sum(axis=1, keepdims=True)
    scale = {}
    for line in header.splitlines():
        key, *args = line.split() or ['']
        if key in ('x_scale', 'y_scale', 'z_scale'):
            a, b, distance = args
            axis = 'xzy'.index(key[0])  # MakeHuman Y up to Blender Z up.
            scale[key[0]] = abs(rest[int(a), axis]-rest[int(b), axis])/float(distance)
    offsets = table[:, [6, 8, 7]] * [scale['x'], -scale['z'], scale['y']]

    def project(xyz):
        return np.einsum('ij,ijk->ik', weights, xyz[ids])

    return project(rest)+offsets, project


def rigid_offset(points, helpers, delta):
    """Best rigid motion of a row of teeth from its moving proxy."""
    pivot = helpers.mean(axis=0)
    target = helpers+delta
    u, _, vt = np.linalg.svd((helpers-pivot).T @ (target-target.mean(axis=0)))
    rotation = u @ vt
    if np.linalg.det(rotation) < 0:
        u[:, -1] *= -1
        rotation = u @ vt
    return (points-pivot) @ rotation+target.mean(axis=0)-points


def follow_jaw(ctx, part, xyz, project, moves):
    """Keep the upper teeth fixed and the lower teeth and gums together."""
    lower = ctx.source.groups['helper-lower-teeth']
    if part == 'teeth':
        shares = np.zeros_like(ctx.rest)
        shares[lower] = 1
        share = project(shares)[:, :1] > .5
    else:
        # The tongue helper flexes at the back. Its tip still needs to
        # follow the floor of the mouth behind the lower incisors.
        y = xyz[:, 1:2]
        share = smooth(y.max(), y.min()+.012, y)
    for key, delta in ctx.expression.items():
        if abs(delta[lower]).max() > 1e-6:
            follow = rigid_offset(xyz, ctx.rest[lower], delta[lower])
            moves[key] += share*(follow-moves[key])


def material(part, path, quality, roughness):
    mat = mesh.material('Human_'+part, (1, 1, 1), roughness)
    tree = mat.node_tree
    shader = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    image = bpy.data.images.load(str(path))
    # Preserve the individual hairs. A smaller map suffices inside the mouth.
    limit = 1024 if quality == 'studio' else 512
    if image.size[0] > limit:
        image.scale(limit, limit)
        image.pack()
    sample = tree.nodes.new('ShaderNodeTexImage')
    sample.image = image
    tree.links.new(sample.outputs['Color'], shader.inputs['Base Color'])
    if part in ('brows', 'lashes'):
        mat.surface_render_method = 'BLENDED'
        mat.use_backface_culling = False
        tree.links.new(sample.outputs['Alpha'], shader.inputs['Alpha'])
    return mat


def build(ctx, assets, quality):
    """Build the head-skinned meshes using the existing facial targets."""
    catalog = json.loads((assets/'packs/makehuman_system_assets.json').read_text(encoding='utf-8'))
    objects = []
    for part, folder, name, texture, roughness in parts(ctx):
        info = catalog[name]
        if (info['license'], info['author'], info['type']) != ('CC0', 'makehuman_system', folder):
            raise ValueError('Expected the CC0 MakeHuman system asset '+name)
        root = assets/folder/name
        xyz, project = fitting(root/(name+'.mhclo'), ctx.rest)
        if part == 'teeth':
            # Centre the bite below the lip seam to show the cutting edges
            # of the upper incisors as the mouth opens.
            xyz[:, 2] -= .003
        faces, uv = topology(root/(name+'.obj'))
        if part == 'brows':
            xyz, faces, uv, project = brows.relax(ctx, xyz, faces, uv)
        obj = mesh.create('LOD0_'+part, xyz, faces)
        obj.data.uv_layers.new(name='UVMap').uv.foreach_set('vector', uv.ravel())
        obj.data.materials.append(material(part, root/texture, quality, roughness))
        obj.vertex_groups.new(name='head').add(list(range(len(xyz))), 1, 'REPLACE')
        moves = {key: project(delta) for key, delta in {**ctx.identity, **ctx.expression}.items()}
        if part in ('teeth', 'tongue'):
            follow_jaw(ctx, part, xyz, project, moves)
        mesh.add_keys(obj, {key: move for key, move in moves.items() if abs(move).max() > 1e-6})
        mesh.bind(obj, ctx.armature)
        objects.append(obj)
        if part == 'tongue':
            objects.append(throat(ctx, xyz, project))
    return objects
