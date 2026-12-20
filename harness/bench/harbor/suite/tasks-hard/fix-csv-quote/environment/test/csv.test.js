import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsvLine } from '../src/csv.mjs';

test('plain fields split on commas', () => {
  assert.deepEqual(parseCsvLine('a,b,c'), ['a', 'b', 'c']);
  assert.deepEqual(parseCsvLine('red,green,blue'), ['red', 'green', 'blue']);
});

test('commas inside quotes stay in the field', () => {
  assert.deepEqual(parseCsvLine('"a,b",c'), ['a,b', 'c']);
  assert.deepEqual(parseCsvLine('a,"b,c"'), ['a', 'b,c']);
});

test('doubled quotes inside quoted fields become one quote', () => {
  assert.deepEqual(parseCsvLine('"say ""hi""",x'), ['say "hi"', 'x']);
  assert.deepEqual(parseCsvLine('a,"b""c",d'), ['a', 'b"c', 'd']);
});

test('an empty line returns an empty list', () => {
  assert.deepEqual(parseCsvLine(''), []);
});

test('empty unquoted fields are kept', () => {
  assert.deepEqual(parseCsvLine(','), ['', '']);
  assert.deepEqual(parseCsvLine('a,,b'), ['a', '', 'b']);
  assert.deepEqual(parseCsvLine('a,'), ['a', '']);
});

test('a quoted empty field is one empty string', () => {
  assert.deepEqual(parseCsvLine('""'), ['']);
  assert.deepEqual(parseCsvLine('a,"",b'), ['a', '', 'b']);
});

test('quoted fields at the end of the line end cleanly', () => {
  assert.deepEqual(parseCsvLine('"a"'), ['a']);
  assert.deepEqual(parseCsvLine('a,"b,c"'), ['a', 'b,c']);
});
