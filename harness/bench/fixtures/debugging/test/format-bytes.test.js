'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { formatBytes } = require('../src/format-bytes');

test('formats small byte values', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
});

test('formats kilobyte values', () => {
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(1536), '1.5 KB');
});

test('formats megabyte values', () => {
  assert.equal(formatBytes(2097152), '2.0 MB');
});

test('rejects negative and non-finite input', () => {
  assert.throws(() => formatBytes(-1), RangeError);
  assert.throws(() => formatBytes(Number.NaN), RangeError);
});
