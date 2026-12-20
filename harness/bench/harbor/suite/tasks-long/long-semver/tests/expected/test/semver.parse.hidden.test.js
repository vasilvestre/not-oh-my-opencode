import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVersion } from '../src/semver.mjs';

test('parseVersion keeps build identifiers', () => {
  assert.deepEqual(parseVersion('1.2.3-beta.2+exp.sha.5114f85'), {
    major: 1,
    minor: 2,
    patch: 3,
    prerelease: ['beta', '2'],
    build: ['exp', 'sha', '5114f85'],
  });
  assert.deepEqual(parseVersion('1.2.3+20130313144700'), {
    major: 1,
    minor: 2,
    patch: 3,
    prerelease: [],
    build: ['20130313144700'],
  });
  assert.deepEqual(parseVersion('1.2.3+001.002'), {
    major: 1,
    minor: 2,
    patch: 3,
    prerelease: [],
    build: ['001', '002'],
  });
});

test('parseVersion accepts multi-digit numeric parts and zero values', () => {
  assert.deepEqual(parseVersion('12.34.56'), {
    major: 12,
    minor: 34,
    patch: 56,
    prerelease: [],
    build: [],
  });
  assert.deepEqual(parseVersion('0.0.0'), {
    major: 0,
    minor: 0,
    patch: 0,
    prerelease: [],
    build: [],
  });
  assert.deepEqual(parseVersion('1.2.3-0.0a.x-y-z'), {
    major: 1,
    minor: 2,
    patch: 3,
    prerelease: ['0', '0a', 'x-y-z'],
    build: [],
  });
});

test('parseVersion rejects leading zeros in numeric parts', () => {
  for (const text of ['01.2.3', '1.02.3', '1.2.03', '00.0.0', '1.2.3-01', '1.2.3-alpha.01']) {
    assert.throws(() => parseVersion(text), Error, text);
  }
});

test('parseVersion accepts numeric zero and non-numeric identifiers with leading zeros', () => {
  assert.deepEqual(parseVersion('1.2.3-0.0a').prerelease, ['0', '0a']);
});

test('parseVersion rejects malformed versions', () => {
  const invalid = [
    '',
    '1',
    '1.2',
    '1.2.3.4',
    'v1.2.3',
    '1.2.3-',
    '1.2.3+',
    '1.2.3-alpha..1',
    '1.2.3-.alpha',
    '1.2.3-alpha.',
    '1.2.3+build..1',
    '1.2.3+build.',
    '1.2.3+.build',
    '1.2.3-alpha_1',
    '1.2.3-alpha beta',
    ' 1.2.3',
    '1.2.3 ',
    '1.2.3-alpha+build+more',
    '1.2.3-alpha+build!',
  ];
  for (const text of invalid) {
    assert.throws(() => parseVersion(text), Error, JSON.stringify(text));
  }
  for (const value of [null, undefined, 123, {}, []]) {
    assert.throws(() => parseVersion(value), Error, String(value));
  }
});
