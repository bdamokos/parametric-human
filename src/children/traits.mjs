// Where the average child is not at the middle of a trait of the face, in
// units of `recipe.face`. Their eyes are open wide.
export const youngFace = Object.freeze({ eye_opening: .5 });

// The brows of a boy fill out between 12 and 17: how much thicker and denser
// they are than the ones of the base.
export function youngBrows(age, sex) {
  const t = sex === 'male' ? Math.min(1, Math.max(0, (age - 12) / 5)) : 0, grown = t * t * (3 - 2 * t);
  return { thickness: .35 * grown, density: 1 + .3 * grown };
}
