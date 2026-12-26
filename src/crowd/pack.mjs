// People in one buffer: a JSON table of contents, then their arrays.
const kinds = { Float32Array, Uint16Array, Uint8Array, Int8Array, Int16Array, Uint32Array };
const magic = 0x31504850;

// Also used by the command-line baker when it appends the arrays from its
// checkpoints directly to a new file.
export function peopleHeader(table) {
  const head = new TextEncoder().encode(table), begin = 12 + Math.ceil(head.length / 4) * 4;
  const out = new Uint8Array(begin), view = new DataView(out.buffer);
  view.setUint32(0, magic, true);
  view.setUint32(4, head.length, true);
  view.setUint32(8, begin, true);
  out.set(head, 12);
  return out;
}

export function readPeopleHeader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || view.getUint32(0, true) !== magic) throw new TypeError('Expected people packed by packPeople');
  const length = view.getUint32(4, true), begin = view.getUint32(8, true);
  if (begin !== 12 + Math.ceil(length / 4) * 4 || begin > bytes.length) throw new RangeError('Invalid people header length');
  return { begin, table: new TextDecoder().decode(bytes.subarray(12, 12 + length)) };
}

export function packPeople(people) {
  const chunks = [];
  let offset = 0;
  const table = JSON.stringify(people, (_, value) => {
    if (!ArrayBuffer.isView(value)) return value;
    const start = offset, bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    chunks.push([start, bytes]);
    offset += Math.ceil(bytes.length / 4) * 4;
    return { $: [value.constructor.name, start, value.length] };
  });
  const head = peopleHeader(table), out = new Uint8Array(head.length + offset);
  out.set(head);
  for (const [start, bytes] of chunks) out.set(bytes, head.length + start);
  return out;
}

export function unpackPeople(bytes) {
  const data = ArrayBuffer.isView(bytes) ? bytes : new Uint8Array(bytes);
  const { begin, table } = readPeopleHeader(data), source = data.byteOffset % 4 ? Uint8Array.from(data) : data;
  return JSON.parse(table, (_, value) => {
    if (!value?.$) return value;
    const [kind, start, length] = value.$;
    if (!Object.hasOwn(kinds, kind)) throw new TypeError('Unknown array type ' + kind);
    return new kinds[kind](source.buffer, source.byteOffset + begin + start, length);
  });
}
