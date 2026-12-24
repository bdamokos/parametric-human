// Bones that a solver sets only for a while and that the walk itself leaves to
// others, such as the collarbone and the fingers of a hand on a rail. What
// nobody has posed since goes back to what it was before the next pose.
const loans = new WeakMap();

export const lend = (skeleton, bones, free) =>
  loans.set(skeleton, [...loans.get(skeleton) ?? [], ...bones.map((b, j) => ({ b, free: free[j], set: b.quaternion.clone() }))]);

export function giveBack(skeleton) {
  // The last to borrow gives back first.
  for (const { b, free, set } of (loans.get(skeleton) ?? []).reverse()) if (b.quaternion.equals(set)) b.quaternion.copy(free);
  loans.delete(skeleton);
}
