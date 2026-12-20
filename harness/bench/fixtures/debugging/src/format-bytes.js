'use strict';

const UNITS = ['B', 'KB', 'MB', 'GB'];

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) {
    throw new RangeError('bytes must be a non-negative number');
  }
  let value = bytes;
  let unit = 0;
  while (value > 1024 && unit < UNITS.length - 1) {
    value = value / 1024;
    unit += 1;
  }
  const fixed = unit === 0 ? String(Math.round(value)) : value.toFixed(1);
  return `${fixed} ${UNITS[unit]}`;
}

module.exports = { formatBytes };
