import test from 'node:test';
import assert from 'node:assert/strict';
import { parseList } from '../src/list.mjs';

test('empty input returns an empty list', () => {
  assert.deepEqual(parseList(''), []);
  assert.deepEqual(parseList('   '), []);
});

test('entries are trimmed', () => {
  assert.deepEqual(parseList(' one , two '), ['one', 'two']);
});

test('trailing and repeated commas drop empty entries', () => {
  assert.deepEqual(parseList('a,,b,'), ['a', 'b']);
});

test('normal comma separated list parses', () => {
  assert.deepEqual(parseList('red,green,blue'), ['red', 'green', 'blue']);
});
