// What a run says about itself: sizes, what a target can no longer do, and the manifest.
import { contract } from '../contract.mjs';

const { targets } = contract, speech = targets.expression.filter(name => name.startsWith('expr_'));
export const mega = bytes => bytes >= 1e6 ? (bytes / 1e6).toFixed(1) + ' MB' : Math.round(bytes / 1e3) + ' KB';

/** What figures of a packed base can do, given the metadata of its source. */
export function featuresOf(source, { kind, packed, targets: left }, { makeup }) {
  const adult = kind === 'body', all = of => source.targets[of].every(name => left[of].includes(name));
  return {
    builds: adult && all('identity'), blink: ['blink', 'blink_l', 'blink_r'].every(name => left.expression.includes(name)), faces: all('expression'),
    images: Boolean(packed.images), makeup: adult && makeup && Boolean(packed.images), sewnClothes: packed.clothes,
  };
}

/** What a target gives up against the full base, in words. */
export function losses({ morphs, clothes, textures }, { identity, expression, pose }, adults) {
  const has = name => expression.includes(name), lost = [];
  if (!speech.every(has)) lost.push('speech, facialExpression scores, whole-face smiles, conversation faces, the smile fold that tears follow, the raised brow over a drooping lid');
  if (!has('blink') || !has('blink_l') || !has('blink_r')) lost.push('blinking and drooping lids');
  if (!has('jaw_open')) lost.push('lip-sync');
  if (adults && !targets.identity.every(name => identity.includes(name))) lost.push('build presets, fitPerson, the bodies of samplePeople');
  if (adults && !pose.length) lost.push('the smooth shoulder of a raised arm');
  if (!clothes && adults) lost.push('clothes that were sewn with the base');
  if (textures === false) lost.push('images, brows, lashes and the detailed mouth, as in a base of low quality');
  return lost;
}

const row = (cells, widths) => cells.map((cell, i) => i ? String(cell).padStart(widths[i]) : String(cell).padEnd(widths[i])).join('  ');
/** The report for a terminal. */
export function print({ dry, targets: entries, total, output }) {
  const lines = [], about = dry ? 'about ' : '';
  for (const { name, files, lost, bytes, budget, hint } of entries) {
    lines.push(name + (lost.length ? '\n  without: ' + lost.join('; ') : ''));
    const parts = Object.keys(files[0].parts), table = [['', 'before', 'after', ...parts], ...files.map(file => [file.base, mega(file.before), about + mega(file.bytes), ...parts.map(part => mega(file.parts[part]))])];
    const widths = table[0].map((_, i) => Math.max(...table.map(cells => String(cells[i]).length)));
    lines.push(...table.map(cells => '  ' + row(cells, widths)));
    lines.push('  together ' + about + mega(bytes) + (budget ? ' of ' + mega(budget) : ''), ...hint ? ['  ' + hint] : [], '');
  }
  lines.push((dry ? 'Would write ' : 'Wrote ') + about + mega(total) + ' to ' + output);
  return lines.join('\n');
}

export const MANIFEST = 'people.manifest.json';
export const manifestOf = (by, files) => ({ format: 'parametric-human.people', version: 1, by, files });
