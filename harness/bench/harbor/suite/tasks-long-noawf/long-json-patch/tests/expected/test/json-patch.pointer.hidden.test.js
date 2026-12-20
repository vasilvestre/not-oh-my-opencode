import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPatch } from '../src/json-patch.mjs';

test('decodes ~1 and ~0 in pointer tokens', () => {
  const doc = { 'a/b': 1, 'a~b': 2, nested: { 'x/y~z': 3 } };
  const result = applyPatch(doc, [
    { op: 'replace', path: '/a~1b', value: 10 },
    { op: 'replace', path: '/a~0b', value: 20 },
    { op: 'replace', path: '/nested/x~1y~0z', value: 30 },
  ]);
  assert.deepEqual(result, { 'a/b': 10, 'a~b': 20, nested: { 'x/y~z': 30 } });
});

test('decodes ~01 as a literal ~1, not as a slash', () => {
  const doc = { 'a~1b': 1, 'a/b': 2 };
  const result = applyPatch(doc, [{ op: 'replace', path: '/a~01b', value: 9 }]);
  assert.deepEqual(result, { 'a~1b': 9, 'a/b': 2 });
});

test('a single slash pointer addresses the empty-string member', () => {
  const result = applyPatch({ '': 1, a: 2 }, [{ op: 'replace', path: '/', value: 3 }]);
  assert.deepEqual(result, { '': 3, a: 2 });
});

test('the root pointer replaces the whole document', () => {
  assert.deepEqual(applyPatch({ a: 1 }, [{ op: 'replace', path: '', value: { b: 2 } }]), { b: 2 });
  assert.deepEqual(applyPatch({ a: 1 }, [{ op: 'add', path: '', value: ['x'] }]), ['x']);
  assert.deepEqual(applyPatch({ a: 1 }, [{ op: 'test', path: '', value: { a: 1 } }]), { a: 1 });
  assert.throws(() => applyPatch({ a: 1 }, [{ op: 'remove', path: '' }]), Error);
});

test('rejects malformed pointers and pointer types', () => {
  assert.throws(() => applyPatch({ a: 1 }, [{ op: 'add', path: 'a', value: 2 }]), Error);
  assert.throws(() => applyPatch({ a: 1 }, [{ op: 'add', path: '/a~2b', value: 2 }]), Error);
  assert.throws(() => applyPatch({ a: 1 }, [{ op: 'add', path: '/a~', value: 2 }]), Error);
  assert.throws(() => applyPatch({ a: 1 }, [{ op: 'add', path: 7, value: 2 }]), Error);
  assert.throws(() => applyPatch({ a: 1 }, [{ op: 'add', value: 2 }]), Error);
});

test('rejects invalid array indices', () => {
  const doc = { list: ['a', 'b'] };
  assert.throws(() => applyPatch(doc, [{ op: 'replace', path: '/list/01', value: 'x' }]), Error);
  assert.throws(() => applyPatch(doc, [{ op: 'replace', path: '/list/-', value: 'x' }]), Error);
  assert.throws(() => applyPatch(doc, [{ op: 'replace', path: '/list/2', value: 'x' }]), Error);
  assert.throws(() => applyPatch(doc, [{ op: 'remove', path: '/list/2' }]), Error);
  assert.throws(() => applyPatch(doc, [{ op: 'remove', path: '/list/-' }]), Error);
  assert.throws(() => applyPatch(doc, [{ op: 'add', path: '/list/3', value: 'x' }]), Error);
  assert.throws(() => applyPatch(doc, [{ op: 'add', path: '/list/01', value: 'x' }]), Error);
  assert.throws(() => applyPatch(doc, [{ op: 'add', path: '/list/x', value: 'x' }]), Error);
});
