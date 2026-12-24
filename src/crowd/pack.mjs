// People in one buffer: a JSON table of contents, then their arrays.
const kinds = { Float32Array, Uint16Array, Uint8Array, Int8Array, Int16Array, Uint32Array };
const magic = 0x31504850;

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
  const head = new TextEncoder().encode(table), begin = 12 + Math.ceil(head.length / 4) * 4, out = new Uint8Array(begin + offset), view = new DataView(out.buffer);
  view.setUint32(0, magic, true);
  view.setUint32(4, head.length, true);
  view.setUint32(8, begin, true);
  out.set(head, 12);
  for (const [start, bytes] of chunks) out.set(bytes, begin + start);
  return out;
}

export function unpackPeople(bytes) {
  const data = ArrayBuffer.isView(bytes) ? bytes : new Uint8Array(bytes), view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 12 || view.getUint32(0, true) !== magic) throw new TypeError('Expected people packed by packPeople');
  const begin = view.getUint32(8, true), source = data.byteOffset % 4 ? data.slice() : data;
  return JSON.parse(new TextDecoder().decode(data.subarray(12, 12 + view.getUint32(4, true))), (_, value) => {
    if (!value?.$) return value;
    const [kind, start, length] = value.$;
    if (!Object.hasOwn(kinds, kind)) throw new TypeError('Unknown array type ' + kind);
    return new kinds[kind](source.buffer, source.byteOffset + begin + start, length);
  });
}
