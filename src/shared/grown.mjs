/** Refuse a part that is made for adults on a figure of another stage. `stages` names more that may have it. */
export function adultsOnly({ meta }, what, stages = []) {
  if (meta.stage !== 'adult' && !stages.includes(meta.stage)) throw new RangeError(what + ' is for adult figures');
}
