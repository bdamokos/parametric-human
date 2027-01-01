/**
 * Divides the triangle `a`, `b`, `c` where its edges have a middle, or -1 for an edge that
 * stays whole, and adds the parts to `triangles`.
 */
export function split(triangles, a, b, c, ab, bc, ca) {
  if (ab < 0 && bc < 0 && ca < 0) triangles.push(a, b, c);
  else if (ab >= 0 && bc >= 0 && ca >= 0) triangles.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
  else if (ab < 0 || ca >= 0) split(triangles, b, c, a, bc, ca, ab);
  else if (bc < 0) triangles.push(a, ab, c, ab, b, c);
  else triangles.push(ab, b, bc, a, ab, bc, a, bc, c);
}
