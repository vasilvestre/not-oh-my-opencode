import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPatch } from '../src/json-patch.mjs';

test('array add inserts, appends, and accepts an index equal to the length', () => {
  const doc = { list: ['a', 'c'] };
  assert.deepEqual(applyPatch(doc, [{ op: 'add', path: '/list/1', value: 'b' }]), { list: ['a', 'b', 'c'] });
  assert.deepEqual(applyPatch(doc, [{ op: 'add', path: '/list/0', value: 'z' }]), { list: ['z', 'a', 'c'] });
  assert.deepEqual(applyPatch(doc, [{ op: 'add', path: '/list/-', value: 'd' }]), { list: ['a', 'c', 'd'] });
  assert.deepEqual(applyPatch(doc, [{ op: 'add', path: '/list/2', value: 'd' }]), { list: ['a', 'c', 'd'] });
});

test('array remove deletes an element and shifts later elements left', () => {
  const doc = { list: ['a', 'b', 'c'] };
  assert.deepEqual(applyPatch(doc, [{ op: 'remove', path: '/list/1' }]), { list: ['a', 'c'] });
  assert.deepEqual(applyPatch(doc, [{ op: 'remove', path: '/list/0' }]), { list: ['b', 'c'] });
});

test('object add replaces an existing member', () => {
  assert.deepEqual(applyPatch({ a: 1, b: 2 }, [{ op: 'add', path: '/a', value: 9 }]), { a: 9, b: 2 });
});

test('replace requires the target to exist', () => {
  assert.deepEqual(
    applyPatch({ a: { b: 1 } }, [{ op: 'replace', path: '/a/b', value: 2 }]),
    { a: { b: 2 } },
  );
  assert.throws(() => applyPatch({ a: 1 }, [{ op: 'replace', path: '/b', value: 2 }]), Error);
  assert.throws(() => applyPatch({ a: 1 }, [{ op: 'replace', path: '/a/b', value: 2 }]), Error);
});

test('remove requires the target to exist', () => {
  assert.throws(() => applyPatch({ a: 1 }, [{ op: 'remove', path: '/b' }]), Error);
  assert.throws(() => applyPatch({ a: { b: 1 } }, [{ op: 'remove', path: '/a/b/c' }]), Error);
});

test('add requires its parent to exist', () => {
  assert.throws(() => applyPatch({ a: 1 }, [{ op: 'add', path: '/missing/child', value: 1 }]), Error);
  assert.throws(() => applyPatch({ a: 1 }, [{ op: 'add', path: '/a/child', value: 1 }]), Error);
});

test('move removes the source and adds it at the target', () => {
  assert.deepEqual(
    applyPatch({ a: { x: 1 }, b: {} }, [{ op: 'move', from: '/a/x', path: '/b/y' }]),
    { a: {}, b: { y: 1 } },
  );
  assert.deepEqual(
    applyPatch({ list: ['a', 'b', 'c'] }, [{ op: 'move', from: '/list/0', path: '/list/2' }]),
    { list: ['b', 'c', 'a'] },
  );
  assert.deepEqual(
    applyPatch({ list: ['a', 'b', 'c'] }, [{ op: 'move', from: '/list/2', path: '/list/0' }]),
    { list: ['c', 'a', 'b'] },
  );
});

test('move rejects a missing source, a missing parent, and a child target', () => {
  const doc = { a: { b: 1 } };
  assert.throws(() => applyPatch(doc, [{ op: 'move', from: '/missing', path: '/x' }]), Error);
  assert.throws(() => applyPatch(doc, [{ op: 'move', from: '/a/b', path: '/missing/child' }]), Error);
  assert.throws(() => applyPatch(doc, [{ op: 'move', from: '/a', path: '/a/b' }]), Error);
  assert.throws(() => applyPatch(doc, [{ op: 'move', from: '/a', path: '/a/b/c' }]), Error);
  assert.throws(() => applyPatch(doc, [{ op: 'move', path: '/x' }]), Error);
});

test('move to the same path checks existence and changes nothing', () => {
  assert.deepEqual(applyPatch({ a: 1 }, [{ op: 'move', from: '/a', path: '/a' }]), { a: 1 });
  assert.throws(() => applyPatch({ a: 1 }, [{ op: 'move', from: '/b', path: '/b' }]), Error);
});

test('copy adds an independent deep copy', () => {
  const doc = { a: { x: [1, 2] } };
  const result = applyPatch(doc, [{ op: 'copy', from: '/a', path: '/b' }]);
  assert.deepEqual(result, { a: { x: [1, 2] }, b: { x: [1, 2] } });
  result.b.x.push(3);
  assert.deepEqual(doc, { a: { x: [1, 2] } });
  assert.deepEqual(result.a, { x: [1, 2] });
  assert.deepEqual(applyPatch({ a: 1 }, [{ op: 'copy', from: '/a', path: '/a' }]), { a: 1 });
  assert.throws(() => applyPatch({ a: 1 }, [{ op: 'copy', from: '/missing', path: '/b' }]), Error);
  assert.throws(() => applyPatch({ a: 1 }, [{ op: 'copy', path: '/b' }]), Error);
});

test('test compares deep values and throws on a mismatch', () => {
  const doc = { a: { x: 1, y: [2, 3] }, flag: true };
  assert.deepEqual(
    applyPatch(doc, [{ op: 'test', path: '/a', value: { y: [2, 3], x: 1 } }]),
    doc,
  );
  assert.deepEqual(applyPatch(doc, [{ op: 'test', path: '/flag', value: true }]), doc);
  assert.throws(() => applyPatch(doc, [{ op: 'test', path: '/a', value: { x: 1, y: [3, 2] } }]), Error);
  assert.throws(() => applyPatch(doc, [{ op: 'test', path: '/a', value: { x: 1 } }]), Error);
  assert.throws(() => applyPatch(doc, [{ op: 'test', path: '/missing', value: 1 }]), Error);
  assert.throws(() => applyPatch(doc, [{ op: 'test', path: '/flag' }]), Error);
});

test('operations apply in order and see earlier results', () => {
  const result = applyPatch({ items: ['a'] }, [
    { op: 'add', path: '/items/-', value: 'b' },
    { op: 'test', path: '/items/1', value: 'b' },
    { op: 'replace', path: '/items/0', value: 'z' },
    { op: 'copy', from: '/items/0', path: '/first' },
    { op: 'remove', path: '/items/1' },
    { op: 'move', from: '/first', path: '/replacement' },
  ]);
  assert.deepEqual(result, { items: ['z'], replacement: 'z' });
});

test('inputs are not mutated and the result is independent', () => {
  const doc = { a: { x: 1 }, list: [{ y: 2 }] };
  const patch = [
    { op: 'add', path: '/b', value: { z: 3 } },
    { op: 'replace', path: '/a/x', value: 10 },
    { op: 'copy', from: '/list/0', path: '/copied' },
  ];
  const docSnapshot = structuredClone(doc);
  const patchSnapshot = structuredClone(patch);
  const result = applyPatch(doc, patch);
  assert.deepEqual(doc, docSnapshot);
  assert.deepEqual(patch, patchSnapshot);
  result.a.x = 99;
  result.b.z = 99;
  result.list[0].y = 99;
  result.copied.y = 99;
  assert.deepEqual(doc, docSnapshot);
  assert.deepEqual(patch, patchSnapshot);
  assert.deepEqual(result, { a: { x: 99 }, list: [{ y: 99 }], b: { z: 99 }, copied: { y: 99 } });
});

test('an empty patch returns an independent copy', () => {
  const doc = { nested: { a: 1 } };
  const result = applyPatch(doc, []);
  assert.deepEqual(result, doc);
  assert.notEqual(result, doc);
  assert.notEqual(result.nested, doc.nested);
});

test('malformed patches and operations throw', () => {
  assert.throws(() => applyPatch({}, null), Error);
  assert.throws(() => applyPatch({}, {}), Error);
  assert.throws(() => applyPatch({}, [null]), Error);
  assert.throws(() => applyPatch({}, [{ op: 'merge', path: '/a', value: 1 }]), Error);
  assert.throws(() => applyPatch({}, [{ path: '/a', value: 1 }]), Error);
  assert.throws(() => applyPatch({}, [{ op: 'add', path: '/a' }]), Error);
  assert.throws(() => applyPatch({}, [{ op: 'replace', path: '/a' }]), Error);
  assert.throws(() => applyPatch({}, [{ op: 'add', value: 1 }]), Error);
});
