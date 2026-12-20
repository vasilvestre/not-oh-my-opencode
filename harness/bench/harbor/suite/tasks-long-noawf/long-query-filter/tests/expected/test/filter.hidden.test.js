import test from 'node:test';
import assert from 'node:assert/strict';
import { compileFilter } from '../src/filter.mjs';

test('comparison operators use strict equality and ordering', () => {
  const rows = [
    { id: 1, name: 'Ada', score: 10, active: true, deleted: null },
    { id: 2, name: 'Bob', score: 20, active: false, deleted: '2026-01-01' },
  ];
  assert.deepEqual(rows.filter(compileFilter('id = 1')), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter('id != 1')), [rows[1]]);
  assert.deepEqual(rows.filter(compileFilter("name = 'Ada'")), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter('score < 15')), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter('score <= 20')), rows);
  assert.deepEqual(rows.filter(compileFilter('score > 10')), [rows[1]]);
  assert.deepEqual(rows.filter(compileFilter('score >= 10')), rows);
  assert.deepEqual(rows.filter(compileFilter('active = true')), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter('deleted = null')), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter('deleted != null')), [rows[1]]);
  assert.deepEqual(rows.filter(compileFilter("id = '1'")), []);
});

test('ordering compares numbers numerically and strings lexically only', () => {
  const rows = [
    { code: '10', count: 10 },
    { code: '5', count: 5 },
    { code: 'apple', count: '5' },
    { code: null, count: null },
  ];
  assert.deepEqual(rows.filter(compileFilter("code < '6'")), [rows[0], rows[1]]);
  assert.deepEqual(rows.filter(compileFilter("code <= 'apple'")), [rows[0], rows[1], rows[2]]);
  assert.deepEqual(rows.filter(compileFilter("count > '5'")), []);
  assert.deepEqual(rows.filter(compileFilter('count >= 5')), [rows[0], rows[1]]);
  assert.deepEqual(rows.filter(compileFilter('count < 6')), [rows[1]]);
});

test('missing paths and mixed types return false instead of throwing', () => {
  const filter = compileFilter('profile.score > 10');
  assert.equal(filter({ profile: { score: 11 } }), true);
  assert.equal(filter({ profile: { score: 9 } }), false);
  assert.equal(filter({}), false);
  assert.equal(filter({ profile: null }), false);
  assert.equal(filter({ profile: 5 }), false);
  assert.equal(filter(null), false);
  assert.equal(compileFilter('missing = null')({}), false);
  assert.equal(compileFilter('missing = null')({ missing: null }), true);
  assert.equal(compileFilter("missing != 'x'")({}), true);
  assert.equal(compileFilter('count > 5')({ count: '10' }), false);
  assert.equal(compileFilter("count = '10'")({ count: 10 }), false);
  assert.equal(compileFilter('toString = null')({}), false);
  assert.equal(compileFilter('a.missing = null')({ a: {} }), false);
});

test('IN uses strict equality with mixed literals and allows an empty list', () => {
  const rows = [
    { tag: 'alpha', code: 200, flag: true, extra: null },
    { tag: 'beta', code: 404, flag: false, extra: 'x' },
    { tag: '1', code: '200', flag: null },
  ];
  assert.deepEqual(rows.filter(compileFilter("tag in ['alpha', 'gamma']")), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter('code IN [200, 404]')), [rows[0], rows[1]]);
  assert.deepEqual(rows.filter(compileFilter("code in ['200', 500]")), [rows[2]]);
  assert.deepEqual(rows.filter(compileFilter('flag in [true, null]')), [rows[0], rows[2]]);
  assert.deepEqual(rows.filter(compileFilter('flag in [false]')), [rows[1]]);
  assert.deepEqual(rows.filter(compileFilter('extra in [null]')), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter('tag in []')), []);
});
