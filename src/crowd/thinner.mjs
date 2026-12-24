// Shortens lists of triangles in a worker, so that no picture waits for it.
import { thin } from './thin.mjs';

self.onmessage = ({ data: { id, mesh, errors } }) => {
  const lists = thin(mesh, errors);
  self.postMessage({ id, lists }, [...new Set(lists.map(list => list.buffer))]);
};
