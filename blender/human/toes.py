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
    near, more = np.full(len(skin), np.inf), spare
    for _ in range(most):
        a, b, c = skin[triangles].transpose(1, 0, 2)
        across = np.cross(b-a, c-a)
        normals = np.zeros_like(skin)
        np.add.at(normals, triangles.ravel(), np.repeat(across, 3, axis=0))
        out, face = (v[:, 0]/np.linalg.norm(v, axis=1).clip(1e-12) for v in (normals, across))
        # The sides of two toes face each other. In the fold between them the skin may touch.
        pairs = np.array([pair for pair in crossings(skin, triangles) if face[pair].min() < -.4 and face[pair].max() > .4], int)
        for i in np.unique(triangles[pairs]) if len(pairs) else []:
            near = np.minimum(near, np.linalg.norm(skin-skin[i], axis=1))
        if not len(pairs):
            if not more or np.isinf(near).all():
                break
            more -= 1
        skin[:, 0] -= step*scale*out*smooth(.012*scale, .003*scale, near)
    else:
        raise ValueError('The toes still cross')
    rest[source.body] = skin
