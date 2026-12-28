"""Toes that lie side by side without cutting into each other."""
import numpy as np

from .crossings import crossings
from .source import smooth


def part(source, rest, step=.0002, spare=2, most=20):
    """Draw the skin between two toes back into its own toe until none of it
    crosses, and `spare` steps further. Works on `rest` in place."""
    skin, scale = rest[source.body], source.height/1.745
    triangles = np.array([(face[0], a, b) for face in source.faces for a, b in zip(face[1:], face[2:])])
    triangles = triangles[(skin[triangles][:, :, 2] < .04*scale).all(axis=1)]
    places, more = [], spare
    for _ in range(most):
        pairs = crossings(skin, triangles)
        if len(pairs):
            places.append(np.unique(triangles[pairs]))
        elif not places or not more:
            break
        else:
            more -= 1
        a, b, c = skin[triangles].transpose(1, 0, 2)
        normals = np.zeros_like(skin)
        np.add.at(normals, triangles.ravel(), np.repeat(np.cross(b-a, c-a), 3, axis=0))
        out = normals[:, 0]/np.linalg.norm(normals, axis=1).clip(1e-12)
        near = np.full(len(skin), np.inf)
        for i in np.unique(np.concatenate(places)):
            near = np.minimum(near, np.linalg.norm(skin-skin[i], axis=1))
        skin[:, 0] -= step*scale*out*smooth(.012*scale, .003*scale, near)
    else:
        raise ValueError('The toes still cross')
    rest[source.body] = skin
