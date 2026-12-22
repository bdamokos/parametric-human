"""The nodes and meshes of a model, and its GLB. In glTF, Z up becomes Y up and −Y becomes +Z."""
from math import atan, radians

import bpy
import numpy as np
from mathutils import Matrix, Vector

from .finishes import FINISHES, TILE, linear, material


def _object(name, data=None, parent=None):
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent
    return obj


def _mesh(name, batches, place):
    mesh = bpy.data.meshes.new(name)
    verts, faces, slots, smooth = [], [], [], []
    for slot, (finish, batch) in enumerate(batches.items()):
        mesh.materials.append(material(finish))
        start = len(verts)
        verts.extend(place @ Vector(v) for v in batch.verts)
        faces.extend(tuple(start+i for i in f) for f in batch.faces)
        slots.extend([slot]*len(batch.faces))
        smooth.extend(batch.smooth)
    mesh.from_pydata(verts, [], faces)
    if mesh.validate():
        raise ValueError(f'Invalid mesh {name}')
    mesh.polygons.foreach_set('material_index', slots)
    mesh.polygons.foreach_set('use_smooth', smooth)
    mesh.set_sharp_from_angle(angle=radians(43))
    return mesh


def _project(mesh):
    """UVs along the plane that each face is nearest to, at the size of the images."""
    def read(items, key, width, kind=np.float32):
        values = np.empty(len(items)*width, kind)
        items.foreach_get(key, values)
        return values.reshape(-1, width) if width > 1 else values

    points = read(mesh.vertices, 'co', 3)[read(mesh.loops, 'vertex_index', 1, np.int32)]
    facing = np.abs(read(mesh.polygons, 'normal', 3)).argmax(axis=1)
    facing = np.repeat(facing, read(mesh.polygons, 'loop_total', 1, np.int32))
    axes = np.array([(1, 2), (0, 2), (0, 1)])[facing]
    mesh.uv_layers.new(name='UVMap').uv.foreach_set('vector', (np.take_along_axis(points, axes, 1)/TILE).ravel())


def nodes(name, model):
    """One node for each part that moves, with everything that moves along with it."""
    root = _object(name)
    made, places, content = {None: root}, {None: Matrix()}, {}
    for part in model.parts.values():
        carrier = model.carrier(part)
        for finish, batch in part.batches.items():
            # Cloth has UVs, so it gets a mesh of its own.
            batches = content.setdefault((carrier.name, FINISHES[finish].grain is not None), {})
            if finish in batches:
                batches[finish].extend(batch)
            else:
                batches[finish] = batch
    for part in model.parts.values():
        if part.pivot is None and part.parent:
            continue
        up = model.carrier(model.parts[part.parent]).name if part.parent else None
        places[part.name] = Matrix.Translation(Vector(part.pivot or (0, 0, 0))*.001) @ Matrix.Rotation(-atan(part.rake), 4, 'X')
        made[part.name] = _object(part.name, parent=made[up])
        made[part.name].matrix_local = places[up].inverted() @ places[part.name]
    for (carrier, cloth), batches in content.items():
        label = carrier+('_cloth' if cloth else '_mesh')
        mesh = _mesh(label, batches, places[carrier].inverted() @ Matrix.Scale(.001, 4))
        if cloth:
            _project(mesh)
        _object(label, mesh, made[carrier])
    return root


def single(name, pieces):
    """One mesh and one material, with the finishes as colours."""
    mesh = bpy.data.meshes.new(name)
    verts, faces, colors = [], [], []
    for piece in pieces:
        start = len(verts)
        verts.extend(Vector(v)*.001 for v in piece.verts)
        faces.extend(tuple(start+i for i in f) for f in piece.faces)
        colors.extend(linear(FINISHES[piece.finish].color) for f in piece.faces for _ in f)
    mesh.from_pydata(verts, [], faces)
    layer = mesh.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
    layer.data.foreach_set('color', np.array(colors, np.float32).ravel())
    paint = bpy.data.materials.new('aid')
    shader = paint.node_tree.nodes['Principled BSDF']
    source = paint.node_tree.nodes.new('ShaderNodeVertexColor')
    source.layer_name = 'Color'
    paint.node_tree.links.new(source.outputs['Color'], shader.inputs['Base Color'])
    shader.inputs['Metallic'].default_value = .15
    shader.inputs['Roughness'].default_value = .45
    mesh.materials.append(paint)
    mesh.polygons.foreach_set('use_smooth', [True]*len(faces))
    mesh.set_sharp_from_angle(angle=radians(43))
    return _object(name, mesh)


def write(path):
    bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB', export_yup=True, export_apply=False, export_animations=False,
                              export_skins=False, export_morph=False, export_extras=False)
