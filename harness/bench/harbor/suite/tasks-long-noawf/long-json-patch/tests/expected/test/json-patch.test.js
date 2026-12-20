import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPatch } from '../src/json-patch.mjs';

test('adds an object member', () => {
  assert.deepEqual(
    applyPatch({ name: 'Ada' }, [{ op: 'add', path: '/role', value: 'admin' }]),
    { name: 'Ada', role: 'admin' },
  );
});

test('replaces an object member', () => {
  assert.deepEqual(
    applyPatch({ name: 'Ada', role: 'user' }, [{ op: 'replace', path: '/role', value: 'admin' }]),
    { name: 'Ada', role: 'admin' },
  );
});

test('removes an object member', () => {
  assert.deepEqual(
    applyPatch({ name: 'Ada', role: 'user' }, [{ op: 'remove', path: '/role' }]),
    { name: 'Ada' },
  );
});

test('adds an element to an array at an index', () => {
  assert.deepEqual(
    applyPatch({ list: ['a', 'c'] }, [{ op: 'add', path: '/list/1', value: 'b' }]),
    { list: ['a', 'b', 'c'] },
  );
});

test('applies patch operations in order', () => {
  assert.deepEqual(
    applyPatch({ count: 1 }, [
      { op: 'add', path: '/label', value: 'one' },
      { op: 'replace', path: '/count', value: 2 },
    ]),
    { count: 2, label: 'one' },
  );
});
