import test from 'node:test';
import assert from 'node:assert/strict';
import { LRU } from '../src/lru.mjs';

test('evicts the least recently used key when full', () => {
  const cache = new LRU(2);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('c', 3);
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.get('b'), 2);
  assert.equal(cache.get('c'), 3);
});

test('get marks a key as most recent', () => {
  const cache = new LRU(2);
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), 1);
  cache.set('c', 3);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('c'), 3);
});

test('set on an existing key updates the value and recency', () => {
  const cache = new LRU(2);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('a', 10);
  assert.equal(cache.get('a'), 10);
  cache.set('c', 3);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 10);
  assert.equal(cache.get('c'), 3);
});

test('capacity 1 keeps only the latest key', () => {
  const cache = new LRU(1);
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.get('b'), 2);
  cache.set('b', 20);
  assert.equal(cache.get('b'), 20);
  cache.set('a', 3);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 3);
});

test('a missing key returns undefined and does not evict', () => {
  const cache = new LRU(2);
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('missing'), undefined);
  cache.set('c', 3);
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.get('b'), 2);
  assert.equal(cache.get('c'), 3);
});

test('recency order holds across several operations', () => {
  const cache = new LRU(3);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('c', 3);
  assert.equal(cache.get('a'), 1);
  cache.set('d', 4);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('c'), 3);
  assert.equal(cache.get('d'), 4);
});
