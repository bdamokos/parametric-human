import { checkAge, oldest } from '../minors/stature.mjs';

// Above 13.5 the bases are those of one sex, of 15 and of 17 years.
export const teenBases = Object.freeze(['15_female', '15_male', '17_female', '17_male']);

// The base that a teenager of this age is made from.
export function teenBase(age, sex) {
  checkAge(age, oldest);
  if (sex !== 'female' && sex !== 'male') throw new RangeError("Expected sex 'female' or 'male' for ages above " + oldest);
  return (age < 16 ? '15_' : '17_') + sex;
}
