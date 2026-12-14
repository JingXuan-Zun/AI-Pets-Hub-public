const path = require('path');

// "Is this path inside that folder?" by path.relative, not by comparing the start of the text:
// a prefix check lets plugins/weather match plugins/weather-evil. Case is ignored on Windows.

/** True when `child` is inside `parent` (the folder itself counts only with { orSame: true }). */
function isInsideDirectory(child, parent, { orSame = false } = {}) {
  if (!child || !parent) return false;
  const fold = (value) => (process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value));
  const relative = path.relative(fold(parent), fold(child));
  if (relative === '') return orSame;
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

module.exports = { isInsideDirectory };
