import test from 'node:test';
import assert from 'node:assert/strict';
import { deepMerge } from '../src/merge.mjs';

test('nested plain objects merge recursively', () => {
  const base = { db: { host: 'localhost', port: 5432, pool: { min: 1, max: 4 } }, name: 'app' };
  const patch = { db: { port: 6432, pool: { max: 8 } } };
  assert.deepEqual(deepMerge(base, patch), {
    db: { host: 'localhost', port: 6432, pool: { min: 1, max: 8 } },
    name: 'app',
  });
});

test('untouched nested keys stay intact', () => {
  const base = { auth: { user: 'u', secret: 's', retries: 3 }, ui: { theme: 'dark' } };
  const patch = { auth: { retries: 5 } };
  assert.deepEqual(deepMerge(base, patch), {
    auth: { user: 'u', secret: 's', retries: 5 },
    ui: { theme: 'dark' },
  });
});

test('arrays are replaced, not concatenated', () => {
  const base = { plugins: ['a', 'b'], nested: { list: [1, 2] } };
  const patch = { plugins: ['c'], nested: { list: [3] } };
  assert.deepEqual(deepMerge(base, patch), {
    plugins: ['c'],
    nested: { list: [3] },
  });
});

test('an empty patch returns an equal copy', () => {
  const base = { a: 1, nested: { b: [1, 2] } };
  const result = deepMerge(base, {});
  assert.deepEqual(result, base);
  assert.notEqual(result.nested, base.nested);
  assert.notEqual(result.nested.b, base.nested.b);
});

test('null and primitives replace the base value', () => {
  const base = { profile: { name: 'a' }, count: 1, label: 'x', keep: true };
  const patch = { profile: null, count: 0, label: 'y' };
  assert.deepEqual(deepMerge(base, patch), {
    profile: null,
    count: 0,
    label: 'y',
    keep: true,
  });
});

test('undefined patch values keep the base value', () => {
  const base = { title: 'keep', nested: { a: 1 }, list: [1, 2] };
  const patch = { title: undefined, nested: undefined, list: undefined };
  assert.deepEqual(deepMerge(base, patch), {
    title: 'keep',
    nested: { a: 1 },
    list: [1, 2],
  });
});

test('inputs are not mutated by the merge', () => {
  const base = { nested: { a: 1, list: [1] }, keep: true };
  const patch = { nested: { b: 2, list: [2] } };
  const baseSnapshot = structuredClone(base);
  const patchSnapshot = structuredClone(patch);
  deepMerge(base, patch);
  assert.deepEqual(base, baseSnapshot);
  assert.deepEqual(patch, patchSnapshot);
});

test('the result does not share nested references with the inputs', () => {
  const base = { nested: { a: 1 }, untouched: { theme: 'dark' }, list: [1] };
  const patch = { nested: { list: [2] }, added: { x: 1 } };
  const baseSnapshot = structuredClone(base);
  const patchSnapshot = structuredClone(patch);
  const result = deepMerge(base, patch);
  result.nested.a = 99;
  result.nested.list.push(3);
  result.untouched.theme = 'light';
  result.list.push(4);
  result.added.x = 99;
  assert.deepEqual(base, baseSnapshot);
  assert.deepEqual(patch, patchSnapshot);
});
