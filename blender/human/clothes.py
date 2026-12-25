"""Add the clothes that were sewn for a base to its GLB. They lie in a scene of
their own, so a viewer still shows the bare figure, and a page gets them with the base."""
import hashlib
import json
import struct
from pathlib import Path

import numpy as np

FOLDER = Path(__file__).resolve().parent.parent/'clothes'
# How far the skin may lie from the one the clothes were made on, in metres.
SAME = .001
TYPES = {np.dtype('u1'): 5121, np.dtype('i2'): 5122, np.dtype('u2'): 5123, np.dtype('f4'): 5126}
SHAPES = {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4'}


def read(path):
    raw = path.read_bytes()
    size = int.from_bytes(raw[12:16], 'little')
    return json.loads(raw[20:20+size]), bytearray(raw[28+size:])


def write(path, document, binary, key):
    """Hash the data and write both chunks."""
    binary += b'\0'*(-len(binary) % 4)
    document['buffers'][0]['byteLength'] = len(binary)
    chunk = struct.pack('<I4s', len(binary), b'BIN\0')+binary
    document['scenes'][document.get('scene', 0)]['extras'][key]['dataHash'] = hashlib.sha256(chunk).hexdigest()
    text = json.dumps(document, separators=(',', ':'), allow_nan=False).encode()
    text += b' '*(-len(text) % 4)
    path.write_bytes(struct.pack('<4sIII4s', b'glTF', 2, 20+len(text)+len(chunk), len(text), b'JSON')+text+chunk)


def skin(document, binary):
    """The points of the detailed body in the bind pose."""
    node = next(n for n in document['nodes'] if n.get('name') == 'LOD0_body')
    accessor = document['accessors'][document['meshes'][node['mesh']]['primitives'][0]['attributes']['POSITION']]
    view = document['bufferViews'][accessor['bufferView']]
    return np.frombuffer(binary, '<f4', 3*accessor['count'], view.get('byteOffset', 0)+accessor.get('byteOffset', 0)).reshape(-1, 3)


def sample(points, garment, count=600):
    """Some of the skin well inside the garment, by which `fits` knows the body again.
    The margin leaves out the face and the hands, which other changes may move."""
    low, high = garment.min(axis=0)+.05, garment.max(axis=0)-.05
    inside = points[((points > low) & (points < high)).all(axis=1)]
    return inside[np.linspace(0, len(inside)-1, count).astype(int)]


def fits(known, points):
    """Whether the skin that the clothes were made on is still there."""
    return all((((points-p)**2).sum(axis=1).min() < SAME**2) for p in known)


def store(document, binary, values, target=None, normalized=False):
    """Append an array as an accessor and return its number."""
    binary += b'\0'*(-len(binary) % 4)
    values = np.ascontiguousarray(values)
    view = dict(buffer=0, byteOffset=len(binary), byteLength=values.nbytes, **({'target': target} if target else {}))
    width = values.shape[1] if values.ndim > 1 else 1
    accessor = dict(bufferView=len(document['bufferViews']), componentType=TYPES[values.dtype], count=len(values), type=SHAPES[width])
    if normalized:
        accessor['normalized'] = True
    if width == 3 and values.dtype == np.float32:
        accessor.update(min=values.min(axis=0).tolist(), max=values.max(axis=0).tolist())
    binary += values.tobytes()
    document['bufferViews'].append(view)
    document['accessors'].append(accessor)
    return len(document['accessors'])-1


def add(path, asset, folder=FOLDER):
    """Put every garment made for this family into the base. Returns their names."""
    document, binary = read(path)
    key, title = asset['userDataKey'], asset['clothes']['scene']
    if any(scene.get('name') == title for scene in document['scenes']):
        raise ValueError(f'{path.name} has clothes already')
    family = document['scenes'][document.get('scene', 0)]['extras'][key]['family']
    joints = [document['nodes'][i]['name'] for i in document['skins'][0]['joints']]
    points, nodes, names = skin(document, binary).copy(), [], []
    for file in sorted(folder.glob(f'*_{family}.npz')):
        name, data = file.stem.removesuffix('_'+family), np.load(file)
        if not set(data['names']) <= set(joints) or not fits(data['skin'], points):
            print(f'{path.name}: the {name} was sewn for another body and is left out. Run blender/clothes/build.py for this base.')
            continue
        # The garment counts joints in the order of its own base.
        order = np.array([joints.index(joint) for joint in data['names']], 'u1')
        save = lambda values, **more: store(document, binary, values, 34962, **more)
        attributes = dict(
            POSITION=save(data['position']), NORMAL=save(data['normal']), TEXCOORD_0=save(data['uv']),
            _JOINTS=save(order[data['joints']]), _WEIGHTS=save(data['weights'], normalized=True),
            _EDGE=save(data['edge']), _LIFT=save(data['lift']))
        index = store(document, binary, data['index'].reshape(-1), 34963)
        document['meshes'].append(dict(name=name, extras=dict(parts=json.loads(str(data['parts']))), primitives=[dict(attributes=attributes, indices=index)]))
        document['nodes'].append(dict(name=name, mesh=len(document['meshes'])-1))
        nodes.append(len(document['nodes'])-1)
        names.append(name)
    if nodes:
        document['scenes'].append(dict(name=title, nodes=nodes))
        write(path, document, binary, key)
    return names
