import test from 'node:test';
import assert from 'node:assert/strict';
import { add, multiply } from '../src/math.mjs';

test('add sums two numbers', () => {
  assert.equal(add(2, 3), 5);
  assert.equal(add(-1, 4), 3);
});

test('multiply multiplies two numbers', () => {
  assert.equal(multiply(3, 4), 12);
});
