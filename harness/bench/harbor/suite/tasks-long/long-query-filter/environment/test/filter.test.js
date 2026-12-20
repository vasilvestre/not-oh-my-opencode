import test from 'node:test';
import assert from 'node:assert/strict';
import { compileFilter } from '../src/filter.mjs';

test('matches a field against a string', () => {
  const filter = compileFilter("status = 'open'");
  assert.equal(filter({ status: 'open' }), true);
  assert.equal(filter({ status: 'closed' }), false);
});

test('matches a field against a number', () => {
  const filter = compileFilter('priority = 3');
  assert.equal(filter({ priority: 3 }), true);
  assert.equal(filter({ priority: 4 }), false);
});

test('matches a field against a boolean', () => {
  const filter = compileFilter('active = true');
  assert.equal(filter({ active: true }), true);
  assert.equal(filter({ active: false }), false);
});

test('AND combines comparisons', () => {
  const filter = compileFilter("status = 'open' AND priority = 3");
  assert.equal(filter({ status: 'open', priority: 3 }), true);
  assert.equal(filter({ status: 'open', priority: 2 }), false);
  assert.equal(filter({ status: 'closed', priority: 3 }), false);
});
