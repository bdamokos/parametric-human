// Shortens lists of triangles in a worker, so that no picture waits for it.
import { prepare } from './thin.mjs';

self.onmessage = ({ data: { id, mesh, errors } }) => {
  const lists = prepare(mesh, errors);
  self.postMessage({ id, lists }, [...new Set(lists.map(({ list }) => list.buffer))]);
};
