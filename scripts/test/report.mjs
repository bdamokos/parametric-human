// One JSON line per top-level test, and one per failure at any depth. A test
// marked `todo` may fail: its fault is known, and `known` of the line lists it.
export default async function* (source) {
  let known = [];
  for await (const { type, data } of source) {
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    const { name, nesting, details, todo } = data, fault = type === 'test:fail', failed = fault && todo === undefined, skip = fault && !failed ? 'known fault' : data.skip;
    if (fault && !failed) known.push(typeof todo === 'string' && todo || name);
    if (nesting && !failed) continue;
    const cause = details.error?.cause ?? details.error;
    yield JSON.stringify({ name, nesting, failed, skipped: skip === undefined ? undefined : typeof skip === 'string' && skip || 'no reason given', known: !nesting && known.length ? known : undefined, seconds: details.duration_ms / 1000, message: failed ? String(cause?.message ?? cause).slice(0, 2000) : undefined }) + '\n';
    if (!nesting) known = [];
  }
}
