import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVersion, compareVersions } from '../src/semver.mjs';

test('parseVersion reads the numeric core', () => {
  assert.deepEqual(parseVersion('1.2.3'), {
    major: 1,
    minor: 2,
    patch: 3,
    prerelease: [],
    build: [],
  });
});

test('parseVersion reads a prerelease identifier list', () => {
  assert.deepEqual(parseVersion('2.0.0-alpha.1'), {
    major: 2,
    minor: 0,
    patch: 0,
    prerelease: ['alpha', '1'],
    build: [],
  });
});

test('compareVersions orders numeric core versions', () => {
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
  assert.equal(compareVersions('1.2.3', '1.2.4'), -1);
  assert.equal(compareVersions('2.0.0', '1.9.9'), 1);
  assert.equal(compareVersions('1.2.3', '1.10.0'), -1);
});

test('a release outranks a prerelease', () => {
  assert.equal(compareVersions('1.0.0', '1.0.0-alpha'), 1);
  assert.equal(compareVersions('1.0.0-alpha', '1.0.0'), -1);
  assert.equal(compareVersions('1.0.0-alpha', '1.0.0-beta'), -1);
});

test('invalid versions throw', () => {
  assert.throws(() => parseVersion('1.2'), Error);
  assert.throws(() => compareVersions('1.2.3', 'nope'), Error);
});
