"""Write the GLB and add the contract's metadata to its scene."""
import hashlib
import json
import struct

import bpy
import numpy as np


class Turns:
    """Normals of targets that have to differ from those of their own shapes.
    `points` are the vertices of one mesh, `chart` their second texture
    coordinates, which tell the lips apart where they touch, and `moves` the
    change of each normal for every target. Vertices after the last row of
    `moves` keep the normals of their shapes."""

    def __init__(self, mesh, points, chart, moves):
        self.mesh, self.points, self.chart, self.moves = mesh, points, chart, moves

    def write(self, document, binary):
        node = next(n for n in document['nodes'] if n.get('name') == self.mesh and 'mesh' in n)
        entry = document['meshes'][node['mesh']]
        names = entry['extras']['targetNames']

        def values(index):
            accessor = document['accessors'][index]
            view = document['bufferViews'][accessor['bufferView']]
            size = {'VEC2': 2, 'VEC3': 3}[accessor['type']]
            if accessor['componentType'] != 5126 or view.get('byteStride', 4*size) != 4*size or 'sparse' in accessor:
                raise ValueError(f'{self.mesh}: unexpected layout of the vertices')
            start = view.get('byteOffset', 0)+accessor.get('byteOffset', 0)
            return np.frombuffer(binary, np.float32, size*accessor['count'], start).reshape(-1, size), accessor

        # glTF counts the second coordinate from the top.
        own = np.column_stack((self.points[:, 0], self.points[:, 2], -self.points[:, 1], .01*self.chart[:, 0], .01*(1-self.chart[:, 1])))
        for primitive in entry['primitives']:
            attrs = primitive['attributes']
            # Without a texture the chart is the only set.
            chart = values(attrs.get('TEXCOORD_1', attrs['TEXCOORD_0']))[0]
            there = np.column_stack((values(attrs['POSITION'])[0], .01*chart))
            which = np.concatenate([((there[i:i+256, None]-own[None])**2).sum(axis=2).argmin(axis=1) for i in range(0, len(there), 256)])
            far = np.linalg.norm(there-own[which], axis=1).max()
            if far > 1e-5:
                raise ValueError(f'{self.mesh}: a vertex lies {1000*far:.3f} mm from the source')
            for name, turn in self.moves.items():
                out, accessor = values(primitive['targets'][names.index(name)]['NORMAL'])
                known = which < len(turn)
                x, y, z = turn[which[known]].T
                out[known] = np.column_stack((x, z, -y))
                for key, pick in (('min', np.min), ('max', np.max)):
                    if key in accessor:
                        accessor[key] = pick(out, axis=0).tolist()


def socket(armature, bone):
    """A fingerprint of a joint's bind matrix, for attachments that depend on it."""
    values = [round(v*100000) for row in armature.data.bones[bone].matrix_local for v in row]
    return hashlib.sha256(json.dumps(values).encode()).hexdigest()


def write(path, objects, key, metadata, turns=None):
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=str(path), export_format='GLB', use_selection=True, export_yup=True, export_apply=False,
        export_skins=True, export_influence_nb=4, export_def_bones=False, export_animations=False,
        export_morph=True, export_morph_normal=True, export_try_sparse_sk=False,
        export_texcoords=True, export_extras=False, export_attributes=False)
    raw = path.read_bytes()
    size = int.from_bytes(raw[12:16], 'little')
    document, binary = json.loads(raw[20:20+size]), bytearray(raw[20+size:])
    if turns:
        turns.write(document, memoryview(binary)[8:])
    # A multiply node may insert a constant white channel ahead of the
    # painted colours of the eyes and mouth. Three.js reads COLOR_0 as the material tint.
    for entry in document['meshes']:
        for primitive in entry['primitives']:
            attrs = primitive['attributes']
            if 'COLOR_1' in attrs:
                attrs['COLOR_0'] = attrs.pop('COLOR_1')
    metadata = {**metadata, 'dataHash': hashlib.sha256(binary).hexdigest()}
    document['scenes'][document.get('scene', 0)]['extras'] = {key: metadata}
    text = json.dumps(document, separators=(',', ':'), allow_nan=False).encode()
    text += b' '*(-len(text) % 4)
    header = struct.pack('<4sIII4s', b'glTF', 2, 20+len(text)+len(binary), len(text), b'JSON')
    path.write_bytes(header+text+binary)
    return metadata
