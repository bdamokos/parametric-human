// One JSON line per top-level test, and one per failure at any depth.
export default async function* (source) {
  for await (const { type, data } of source) {
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    const { name, nesting, details, skip } = data, failed = type === 'test:fail';
    if (nesting && !failed) continue;
    const cause = details.error?.cause ?? details.error;
    yield JSON.stringify({ name, nesting, failed, skipped: skip === undefined ? undefined : typeof skip === 'string' && skip || 'no reason given', seconds: details.duration_ms / 1000, message: failed ? String(cause?.message ?? cause).slice(0, 2000) : undefined }) + '\n';
  }
}
