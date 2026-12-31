// Strand cards with only the vertices that show. Styles lay their cards out in
// even, short rows. A figure in a live scene needs far fewer: straight runs keep
// their ends, flat cards lose the middle of their rows, and cards that lie deep
// inside the hair go.
import { Vector3 } from 'three';

const { abs, floor, hypot, max, min } = Math;

// How far the drawn hair may stray from its shape and the longest piece of free
// hair that stays straight, in millimetres, and the share of the sky that a card
// has to see to be drawn.
const slack = 1.2, stride = 36, least = .2;

// The cards in a list of UVs, each a run of rows from the root to the tip with
// the same number of vertices, drawn from one lane of the atlas. A wide one is a
// sleeve closed round a loc.
export function cardsOf(uv) {
  const cards = [], count = uv.length / 2, down = i => uv[2 * i + 1];
  const width = i => {
    let n = 1;
    while (i + n < count && down(i + n) === down(i)) n++;
    return n;
  };
  for (let i = 0; i < count;) {
    const across = width(i);
    let end = i + across;
    while (end < count && (across > 3 ? width(end) === across : down(end) > down(end - across))) end += across;
    cards.push({ start: i, across, rows: (end - i) / across, lane: min(3, floor((uv[2 * i] + uv[2 * i + 2]) * 2)) });
    i = end;
  }
  return cards;
}

// Keeps the vertices in `kept`, in order. Ranges of vertices that a part carries
// follow.
export function keep(part, kept) {
  const count = part.positions.length / 3;
  for (const [key, size] of [['positions', 3], ['colors', 3], ['uv', 2], ['bind', 2], ['normals', 3], ['strand', 4], ['dyed', 3], ['covered', 1], ['foil', 2], ['source', 1]]) {
    const from = part[key];
    if (!from) continue;
    const to = Array.isArray(from) ? new Array(size * kept.length) : new from.constructor(size * kept.length);
    for (let i = 0, o = 0; i < kept.length; i++) for (let j = 0; j < size; j++) to[o++] = from[size * kept[i] + j];
    part[key] = to;
  }
  const { fine, temples } = part;
  const before = new Uint32Array(count + 1);
  for (const i of kept) before[i + 1] = 1;
  for (let i = 0; i < count; i++) before[i + 1] += before[i];
  if (fine) for (const key in fine) fine[key] = Array.isArray(fine[key]) ? fine[key].map(i => before[i]) : before[fine[key]];
  if (temples) part.temples = temples.map(range => range.map(i => before[i]));
  return before;
}

// Which of the points along a lock it takes to keep its course.
export function bends(points) {
  const kept = [0], last = points.length - 1, off = new Vector3(), way = new Vector3();
  const fits = (from, to) => {
    way.subVectors(points[to], points[from]);
    const long = way.length();
    if (long > stride) return false;
    way.divideScalar(long || 1);
    for (let i = from + 1; i < to; i++) {
      off.subVectors(points[i], points[from]);
      if (off.addScaledVector(way, -off.dot(way)).length() > slack) return false;
    }
    return true;
  };
  for (let from = 0; from < last;) {
    let to = from + 1;
    while (to < last && fits(from, to + 1)) to++;
    kept.push(from = to);
  }
  return kept;
}

// The hairs in the picture of a lock end one after another over its last quarter.
// Along a long card that would be a ragged hand's breadth. Keeps those ends
// within the last `tip` millimetres.
export function trim({ positions: p, uv }, tip) {
  const from = .7;
  for (const { start, across, rows } of cardsOf(uv)) {
    if (across > 3) continue;
    let length = 0;
    for (let row = 1; row < rows; row++) {
      const b = 3 * (start + row * across + (across >> 1)), a = b - 3 * across;
      length += hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]);
    }
    const turn = 1 - tip / length;
    if (turn <= from) continue;
    for (let i = start; i < start + across * rows; i++) {
      const t = uv[2 * i + 1];
      uv[2 * i + 1] = t < turn ? from * t / turn : from + (1 - from) * (t - turn) / (1 - turn);
    }
  }
}

// Drops the rows and the middles of cards that the shape does without. Free hair
// keeps enough rows to bend between, most at its ends, which slip over a shoulder.
export function simplify(part) {
  const { positions: p, colors, uv, bind, temples = [] } = part, kept = [], triangles = [];
  let loose = slack;
  // How far vertex `i` strays from the line from `a` to `b`, `f` of the way.
  const off = (i, a, b, f) => {
    let long = 0, slide = 0, wide = 0;
    for (let k = 0; k < 3; k++) {
      const way = p[3 * b + k] - p[3 * a + k], miss = p[3 * i + k] - p[3 * a + k] - f * way;
      long += way * way;
      slide += miss * way;
      wide += miss * miss;
    }
    slide = long ? slide * slide / long : 0;
    // Sliding along the card only stretches its picture.
    return Math.sqrt(Math.max(0, wide - slide) + slide / 9);
  };
  for (const { start, across, rows } of cardsOf(uv)) {
    // A single wisp in front of the face shows every corner.
    loose = temples.some(([from, to]) => start >= from && start < to) ? .12 * slack : part.slack ?? slack;
    const last = across - 1, at = [0], free = bind[2 * start] >= 0;
    const fits = (from, to) => {
      const a = start + from * across, b = start + to * across, t = uv[2 * a + 1], whole = uv[2 * b + 1] - t;
      if (free && hypot(p[3 * b] - p[3 * a], p[3 * b + 1] - p[3 * a + 1], p[3 * b + 2] - p[3 * a + 2]) > (uv[2 * b + 1] > .95 ? .55 * stride : stride)) return false;
      for (let row = from + 1; row < to; row++) {
        const i = start + row * across, f = (uv[2 * i + 1] - t) / whole;
        if (abs(colors[3 * i + 1] - (1 - f) * colors[3 * a + 1] - f * colors[3 * b + 1]) > .07) return false;
        if (off(i, a, b, f) > loose || off(i + last, a + last, b + last, f) > loose) return false;
      }
      return true;
    };
    if (across > 3) for (let row = 1; row < rows; row++) at.push(row);
    else for (let from = 0; from < rows - 1;) {
      let to = from + 1;
      while (to < rows - 1 && fits(from, to + 1)) to++;
      at.push(from = to);
    }
    let flat = across === 3;
    for (let k = 0; flat && k < at.length; k++) {
      const i = start + 3 * at[k];
      flat = off(i + 1, i, i + 2, .5) <= 1.6 * slack;
    }
    const first = kept.length;
    for (const row of at) {
      const i = start + row * across;
      if (flat) {
        // Half way out to the middle that goes, so that the card stays over what
        // it covers.
        for (let k = 0; k < 3; k++) {
          const rise = .5 * (p[3 * i + 3 + k] - .5 * (p[3 * i + k] + p[3 * i + 6 + k]));
          p[3 * i + k] += rise;
          p[3 * i + 6 + k] += rise;
        }
        kept.push(i, i + 2);
      } else for (let j = 0; j < across; j++) kept.push(i + j);
    }
    const n = flat ? 2 : across;
    for (let row = 1; row < at.length; row++) for (let j = 1; j < n; j++) {
      const b = first + row * n + j, a = b - n;
      triangles.push(a - 1, a, b - 1, a, b, b - 1);
    }
  }
  keep(part, kept);
  part.triangles = triangles;
}

// Drops the cards that lie deep inside the hair along their whole length. In a `cropped`
// cut all of the hair can lie in the dark, as under the back of the head. The lightest
// of it there is still what shows, so it stays.
export function unbury(part, cropped) {
  const { positions, uv, light, fine } = part, kept = [], shown = new Uint8Array(uv.length / 2), best = new Map();
  const place = i => [0, 1, 2].map(k => floor(positions[3 * i + k] / 7)).join();
  if (cropped) for (let i = 0; i < light.length; i++) best.set(place(i), max(best.get(place(i)) ?? 0, light[i]));
  for (const { start, across, rows } of cardsOf(uv)) {
    const end = start + across * rows;
    let open = fine && start >= fine.start && start < fine.end;
    for (let i = start; !open && i < end; i++) open = light[i] > least || cropped && light[i] > .75 * best.get(place(i));
    if (!open) continue;
    shown.fill(1, start, end);
    for (let i = start; i < end; i++) kept.push(i);
  }
  const before = keep(part, kept);
  part.triangles = part.triangles.filter(i => shown[i]).map(i => before[i]);
}
