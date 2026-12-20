import test from 'node:test';
import assert from 'node:assert/strict';
import { compileFilter } from '../src/filter.mjs';

test('AND binds tighter than OR', () => {
  const rows = [
    { a: 1, b: 0, c: 0 },
    { a: 0, b: 2, c: 0 },
    { a: 0, b: 2, c: 3 },
    { a: 0, b: 0, c: 3 },
    { a: 1, b: 0, c: 3 },
  ];
  assert.deepEqual(
    rows.filter(compileFilter('a = 1 OR b = 2 AND c = 3')),
    [rows[0], rows[2], rows[4]],
  );
});

test('parentheses override precedence', () => {
  const rows = [
    { a: 1, b: 0, c: 0 },
    { a: 0, b: 2, c: 0 },
    { a: 0, b: 2, c: 3 },
    { a: 1, b: 0, c: 3 },
  ];
  assert.deepEqual(
    rows.filter(compileFilter('(a = 1 OR b = 2) AND c = 0')),
    [rows[0], rows[1]],
  );
  assert.deepEqual(
    rows.filter(compileFilter('a = 1 AND (b = 2 OR c = 3)')),
    [rows[3]],
  );
});

test('NOT negates its comparison and binds tighter than AND', () => {
  const rows = [
    { active: true, ready: true, count: 1 },
    { active: false, ready: true, count: 1 },
    { active: false, ready: false, count: 2 },
    { active: true, ready: false, count: 2 },
  ];
  assert.deepEqual(
    rows.filter(compileFilter('NOT active = true AND ready = true')),
    [rows[1]],
  );
  assert.deepEqual(
    rows.filter(compileFilter('NOT (active = true OR ready = true)')),
    [rows[2]],
  );
  assert.deepEqual(
    rows.filter(compileFilter('NOT NOT active = true')),
    [rows[0], rows[3]],
  );
  assert.deepEqual(
    rows.filter(compileFilter('NOT count = 1')),
    [rows[2], rows[3]],
  );
});

test('string literals support escapes in single and double quotes', () => {
  const rows = [
    { name: "O'Brien", note: 'say "hi"', path: 'a\\b', tab: 'x\ty', line: 'a\nb' },
    { name: 'Ada', note: 'bye', path: 'a/b', tab: 'x y', line: 'ab' },
  ];
  assert.deepEqual(rows.filter(compileFilter("name = 'O\\'Brien'")), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter('note = "say \\"hi\\""')), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter("path = 'a\\\\b'")), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter("tab = 'x\\ty'")), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter("line = 'a\\nb'")), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter('name = "Ada"')), [rows[1]]);
});

test('negative and decimal numbers compare numerically', () => {
  const rows = [
    { temp: -3, delta: 0.5 },
    { temp: -2.5, delta: 0.25 },
    { temp: 10, delta: -0.5 },
    { temp: 2, delta: 1 },
  ];
  assert.deepEqual(rows.filter(compileFilter('temp < -2.5')), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter('temp >= -2.5')), [rows[1], rows[2], rows[3]]);
  assert.deepEqual(rows.filter(compileFilter('temp = -3')), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter('delta = 0.5')), [rows[0]]);
  assert.deepEqual(rows.filter(compileFilter('delta > -0.25')), [rows[0], rows[1], rows[3]]);
  assert.deepEqual(rows.filter(compileFilter('temp > 2.5 AND temp < 11')), [rows[2]]);
  assert.deepEqual(rows.filter(compileFilter('delta <= 0.25 AND temp < 0')), [rows[1]]);
});

test('keywords and literals are case-insensitive', () => {
  const rows = [
    { kind: 'a', flag: true },
    { kind: 'b', flag: false },
  ];
  assert.deepEqual(
    rows.filter(compileFilter("kind = 'b' or flag = true AND flag = true")),
    rows,
  );
  assert.deepEqual(
    rows.filter(compileFilter("not flag = false and kind = 'a'")),
    [rows[0]],
  );
  assert.deepEqual(
    rows.filter(compileFilter("kind in ['a'] Or flag = TRUE")),
    [rows[0]],
  );
});

test('compileFilter rejects invalid expressions and the result is reusable', () => {
  const invalid = [
    '',
    '   ',
    'a',
    'a =',
    '= 1',
    'a == 1',
    'a !=',
    'a <',
    'a <=',
    'a = 1 AND',
    'AND a = 1',
    'a = 1 OR',
    'a = 1 b = 2',
    'a = 1 OR (b = 2',
    'a = 1)',
    'a = 1 AND (b = 2',
    '()',
    'a in [1,',
    'a in [1 2]',
    'a in 1',
    'a in ]',
    'a in [1,]',
    'a in [,]',
    'a = 1 AND NOT',
    'NOT',
    'NOT a',
    'a = = 1',
    'a <> 1',
    'a = 01',
    'a = .5',
    'a = 1.',
    'a = 1e3',
    'a = +1',
    'a = 1;',
    'a.b. = 1',
    'a..b = 1',
    'a = true extra',
    "a = 'unterminated",
    'a = "unterminated',
    'a = "bad \\q"',
    'a = "bad\nline"',
    'in = 1',
  ];
  for (const expression of invalid) {
    assert.throws(() => compileFilter(expression), Error, JSON.stringify(expression));
  }
  assert.throws(() => compileFilter(42), Error);
  assert.throws(() => compileFilter(null), Error);
  assert.throws(() => compileFilter(undefined), Error);
  assert.throws(() => compileFilter({}), Error);

  const filter = compileFilter("status = 'open' AND priority >= 2");
  assert.equal(filter({ status: 'open', priority: 2 }), true);
  assert.equal(filter({ status: 'open', priority: 1 }), false);
  assert.equal(filter({ status: 'open' }), false);
});
