import test from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../src/slug.mjs';

test('lowercases and joins words', () => {
  assert.equal(slugify('User Guide'), 'user-guide');
  assert.equal(slugify('Release   Notes!!'), 'release-notes');
});

test('trims separators at both ends', () => {
  assert.equal(slugify('  Hello, World!  '), 'hello-world');
});
