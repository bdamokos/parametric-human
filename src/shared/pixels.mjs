// What all figures share of a picture is worked out once. For a figure made
// between frames that happens between frames. For one that is made at once it
// waits until a renderer or a file first reads it, which in a script may be never.
import { finish, hurried } from './pose-grid.mjs';

/** Let `read()` tell what `picture[name]` is, at once or when somebody asks. */
export function later(picture, read, name = 'data') {
  const put = value => Object.defineProperty(picture, name, { value, writable: true, enumerable: true, configurable: true })[name];
  if (hurried()) Object.defineProperty(picture, name, { get: () => put(read()), enumerable: true, configurable: true });
  else put(read());
  return picture;
}

/** The same for `draw()`, which works in steps. */
export function* pixels(picture, draw, name) {
  const made = hurried() ? null : yield* draw();
  return later(picture, () => made ?? finish(draw()), name);
}

/** Change the numbers of a picture in place, once they are there. */
export function retouch(picture, change) {
  const { get, value } = Object.getOwnPropertyDescriptor(picture, 'data');
  later(picture, () => {
    const data = get ? get() : value;
    change(data);
    return data;
  });
}
