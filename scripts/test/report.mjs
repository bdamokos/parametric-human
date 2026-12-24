// One JSON line per top-level test, and one per failure at any depth.
export default async function* (source) {
  for await (const { type, data } of source) {
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    // A test marked `todo` may fail: its fault is known and named in the summary.
    const { name, nesting, details, todo } = data, fault = type === 'test:fail', failed = fault && todo === undefined, skip = fault && !failed ? 'known fault, ' + (typeof todo === 'string' && todo || 'no reason given') : data.skip;
    if (nesting && !failed) continue;
    const cause = details.error?.cause ?? details.error;
    yield JSON.stringify({ name, nesting, failed, skipped: skip === undefined ? undefined : typeof skip === 'string' && skip || 'no reason given', seconds: details.duration_ms / 1000, message: failed ? String(cause?.message ?? cause).slice(0, 2000) : undefined }) + '\n';
  }
}
