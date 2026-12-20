import test from 'node:test';
import assert from 'node:assert/strict';
import { cacheKey } from '../src/cache.mjs';

test('same id in two locales has different keys', () => {
  assert.notEqual(cacheKey({ id: '42', locale: 'en' }), cacheKey({ id: '42', locale: 'fr' }));
  assert.equal(cacheKey({ id: '42', locale: 'fr' }), 'fr:42');
});

test('missing locale defaults to en', () => {
  assert.equal(cacheKey({ id: '42' }), 'en:42');
  assert.equal(cacheKey({ id: '42', locale: undefined }), 'en:42');
});
