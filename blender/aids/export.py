"""The nodes and meshes of a model, and its GLB. In glTF, Z up becomes Y up and −Y becomes +Z."""
from math import atan, radians

import bpy
import numpy as np
from mathutils import Matrix, Vector

from .finishes import TILE, material, sort


def _object(name, data=None, parent=None):
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent
    return obj


def _mesh(name, batches, place):
    mesh = bpy.data.meshes.new(name)
    verts, faces, slots, smooth, flat = [], [], [], [], []
    for slot, (finish, batch) in enumerate(batches.items()):
        mesh.materials.append(material(finish))
        start = len(verts)
        verts.extend(place @ Vector(v) for v in batch.verts)
        faces.extend(tuple(start+i for i in f) for f in batch.faces)
        slots.extend([slot]*len(batch.faces))
        smooth.extend(batch.smooth)
        flat.extend(batch.flat)
    mesh.from_pydata(verts, [], faces)
    if mesh.validate():
        raise ValueError(f'Invalid mesh {name}')
    mesh.polygons.foreach_set('material_index', slots)
    mesh.polygons.foreach_set('use_smooth', smooth)
    mesh.set_sharp_from_angle(angle=radians(43))
    return mesh, flat


def _flatten(obj, flat):
    """Let the normals of the `flat` faces follow the larger ones among them."""
    def normals(mesh):
        found = np.empty(3*len(mesh.loops), np.float32)
        mesh.corner_normals.foreach_get('vector', found)
        return found.reshape(-1, 3)

    curved = normals(obj.data)
    weigh = obj.modifiers.new('normals', 'WEIGHTED_NORMAL')
    weigh.keep_sharp = True
    seen = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    rough, obj.data = obj.data, bpy.data.meshes.new_from_object(seen)
    obj.modifiers.clear()
    name = rough.name
    bpy.data.meshes.remove(rough)
    obj.data.name = name
    corners = np.empty(len(flat), np.int32)
    obj.data.polygons.foreach_get('loop_total', corners)
    obj.data.normals_split_custom_set(np.where(np.repeat(flat, corners)[:, None], normals(obj.data), curved))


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
            batches = content.setdefault((carrier.name, sort(finish)), {})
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
    for (carrier, kind), batches in content.items():
        label = f'{carrier}_{kind}'
        mesh, flat = _mesh(label, batches, places[carrier].inverted() @ Matrix.Scale(.001, 4))
        if kind in ('grained', 'cloth'):
            _project(mesh)
        made_of = _object(label, mesh, made[carrier])
        if any(flat):
            _flatten(made_of, flat)
    return root


def write(path):
    bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB', export_yup=True, export_apply=False, export_animations=False,
                              export_skins=False, export_morph=False, export_extras=False)
