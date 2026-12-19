"""Write the GLB and add the contract's metadata to its scene."""
import hashlib
import json
import struct

import bpy


def socket(armature, bone):
    """A fingerprint of a joint's bind matrix, for attachments that depend on it."""
    values = [round(v*100000) for row in armature.data.bones[bone].matrix_local for v in row]
    return hashlib.sha256(json.dumps(values).encode()).hexdigest()


def write(path, objects, key, metadata):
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
    document, binary = json.loads(raw[20:20+size]), raw[20+size:]
    # A multiply node may insert a constant white channel ahead of the
    # painted eye colours. Three.js reads COLOR_0 as the material tint.
    for entry in document['meshes']:
        if entry['name'].endswith('_eyes'):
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
