// Descriptions are JSON. Check names before building geometry or choosing a
// grasp, so a misspelt offset cannot silently leave the part at the origin.
const partFields = ['id', 'type', 'center', 'yaw', 'fixed', 'half', 'cornerRadius', 'radius', 'height', 'horizontal', 'sides',
  'color', 'metalness', 'opacity', 'thickness', 'liquid', 'bands', 'flutes', 'marker', 'sections', 'roundness', 'morsel', 'bite'];
const handleFields = ['part', 'style', 'offset', 'yawDeg', 'point', 'normal', 'thumbRest'];
const styles = ['wrap', 'cap', 'press', 'lateral', 'loop', 'tripod', 'quadrupod', 'pinch', 'grip', 'cutting', 'scoop'];
const motionFields = {
  turn: ['axis', 'angleDeg', 'torqueNm', 'strokeDeg', 'pitch', 'rise', 'returnSeconds', 'seed'],
  path: ['poses', 'start', 'mirror', 'ink', 'paperDeg'],
  sip: ['rim', 'after', 'tiltDeg', 'seconds'],
  cut: ['course', 'seconds'],
  bite: ['course', 'handheld', 'seconds'],
};

function check(value, where, names) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw TypeError('Expected ' + where + ' with ' + names.join(', '));
  for (const key of Object.keys(value)) {
    if (!names.includes(key)) throw RangeError('Unknown ' + where + ' field ' + key + '. Expected ' + names.join(', '));
  }
}

export function checkObjectFields(object, { meshOnly = false } = {}) {
  check(object, 'object', ['massKg', 'parts', 'handles', 'motion']);
  const { motion, parts, handles } = object;
  if (!Array.isArray(parts) || !parts.length) throw TypeError('Expected object parts');
  parts.forEach((part, i) => {
    check(part, 'parts[' + i + ']', partFields);
    if (part.fixed !== undefined && typeof part.fixed !== 'boolean')
      throw TypeError('Expected parts[' + i + '].fixed to be boolean');
    if (part.cornerRadius !== undefined && (!Array.isArray(part.half) || part.sections || part.morsel ||
        !Number.isFinite(part.cornerRadius) || part.cornerRadius < 0 || part.cornerRadius > Math.min(...part.half)))
      throw RangeError('Expected cornerRadius between zero and the shortest box half extent');
    if (part.bite !== undefined && !(part.type === 'cylinder' && part.bite > 0 && part.bite < part.height))
      throw RangeError('Expected a bite shorter than the cylinder it is taken from');
    if (part.liquid != null) check(part.liquid, 'liquid', ['color', 'fill']);
  });
  // A receiver for a pour may be just a stationary mesh, and what one person hands to another needs only handles.
  if (meshOnly && motion === undefined) {
    if (handles !== undefined) checkHandles(parts, handles);
    return;
  }
  if (!motion || !Object.hasOwn(motionFields, motion.type))
    throw TypeError('Expected motion.type to be one of ' + Object.keys(motionFields).join(', '));
  check(motion, 'motion', ['type', 'held', 'carry', ...motionFields[motion.type]]);
  if (motion.course != null) check(motion.course, 'course', ['bowl', 'sliced', 'servings', 'width', 'piece']);
  if (motion.paperDeg != null) check(motion.paperDeg, 'paperDeg', ['left', 'right']);
  if (Array.isArray(motion.poses)) motion.poses.forEach((key, i) =>
    check(key, 'poses[' + i + ']', ['offset', 'rotation', 'seconds', 'fill', 'pour']));
  checkHandles(parts, handles, motion);
}

function checkHandles(parts, handles, motion) {
  if (!Array.isArray(handles) || ![1, 2].includes(handles.length)) throw RangeError('Expected one or two handles');
  handles.forEach((handle, i) => {
    check(handle, 'handles[' + i + ']', handleFields);
    if (!parts.some(p => p.id === handle.part)) throw RangeError('Unknown handle part ' + handle.part);
    if (!styles.includes(handle.style)) throw RangeError('Unknown handle style ' + handle.style + '. Expected ' + styles.join(', '));
    if (handle.style === 'quadrupod' && !(motion?.ink && motion.held && handles.length === 1))
      throw RangeError('A quadrupod needs one handle and a held path with ink');
  });
}
