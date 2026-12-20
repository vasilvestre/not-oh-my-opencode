import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeIntervals } from '../src/intervals.mjs';

test('overlapping intervals merge', () => {
  assert.deepEqual(mergeIntervals([[1, 3], [2, 6]]), [[1, 6]]);
  assert.deepEqual(mergeIntervals([[1, 5], [2, 8]]), [[1, 8]]);
  assert.deepEqual(mergeIntervals([[1, 10], [2, 5], [7, 12]]), [[1, 12]]);
});

test('touching intervals merge', () => {
  assert.deepEqual(mergeIntervals([[1, 4], [4, 5]]), [[1, 5]]);
  assert.deepEqual(mergeIntervals([[1, 2], [2, 3], [3, 4]]), [[1, 4]]);
});

test('contained intervals keep the larger end', () => {
  assert.deepEqual(mergeIntervals([[1, 10], [2, 3]]), [[1, 10]]);
  assert.deepEqual(mergeIntervals([[1, 10], [2, 8], [3, 4]]), [[1, 10]]);
});

test('unsorted input returns sorted merged intervals', () => {
  assert.deepEqual(mergeIntervals([[5, 7], [1, 3], [2, 4]]), [[1, 4], [5, 7]]);
  assert.deepEqual(mergeIntervals([[8, 9], [1, 2], [3, 5], [4, 6]]), [[1, 2], [3, 6], [8, 9]]);
});

test('adjacent non-touching intervals stay separate', () => {
  assert.deepEqual(mergeIntervals([[1, 2], [3, 4]]), [[1, 2], [3, 4]]);
  assert.deepEqual(mergeIntervals([[1, 2], [3, 4], [5, 6]]), [[1, 2], [3, 4], [5, 6]]);
});

test('empty input returns an empty array', () => {
  assert.deepEqual(mergeIntervals([]), []);
});

test('a single interval returns unchanged', () => {
  assert.deepEqual(mergeIntervals([[2, 5]]), [[2, 5]]);
});
