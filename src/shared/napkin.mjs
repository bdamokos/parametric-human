// Fixed material coordinates. The two far corners and the centre of the first
// crease are vertices, so a change of hold never needs a new buffer.
export const ACROSS = 64, DOWN = 40, GRIP = DOWN / 4;
export const sheets = ['cloth_napkin', 'paper_napkin', 'tissue'];
export const count = (ACROSS + 1) * (DOWN + 1);
export const offset = (i, j) => 3 * (j * (ACROSS + 1) + i);
