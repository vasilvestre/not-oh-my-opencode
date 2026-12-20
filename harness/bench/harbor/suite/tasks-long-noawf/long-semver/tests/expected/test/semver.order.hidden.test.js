import test from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions } from '../src/semver.mjs';

test('build metadata is ignored in precedence', () => {
  assert.equal(compareVersions('1.0.0+001', '1.0.0+002'), 0);
  assert.equal(compareVersions('1.0.0', '1.0.0+20130313144700'), 0);
  assert.equal(compareVersions('1.0.0-alpha+1', '1.0.0-alpha+2'), 0);
  assert.equal(compareVersions('1.0.0-alpha+one', '1.0.0-beta+two'), -1);
});

test('numeric prerelease identifiers compare as numbers', () => {
  assert.equal(compareVersions('1.0.0-2', '1.0.0-11'), -1);
  assert.equal(compareVersions('1.0.0-11', '1.0.0-2'), 1);
  assert.equal(compareVersions('1.0.0-2', '1.0.0-2'), 0);
  assert.equal(compareVersions('1.0.0-2.10', '1.0.0-2.9'), 1);
  assert.equal(compareVersions('1.0.0-10.1', '1.0.0-2.99'), 1);
});

test('numeric identifiers rank below non-numeric identifiers', () => {
  assert.equal(compareVersions('1.0.0-1', '1.0.0-alpha'), -1);
  assert.equal(compareVersions('1.0.0-alpha', '1.0.0-1'), 1);
  assert.equal(compareVersions('1.0.0-1', '1.0.0-0a'), -1);
  assert.equal(compareVersions('1.0.0-2.1', '1.0.0-2.alpha'), -1);
});

test('non-numeric prerelease identifiers compare lexically', () => {
  assert.equal(compareVersions('1.0.0-alpha', '1.0.0-beta'), -1);
  assert.equal(compareVersions('1.0.0-beta', '1.0.0-alpha'), 1);
  assert.equal(compareVersions('1.0.0-alpha', '1.0.0-alpha1'), -1);
  assert.equal(compareVersions('1.0.0-Beta', '1.0.0-alpha'), -1);
});

test('fewer prerelease identifiers rank lower when the prefix is equal', () => {
  assert.equal(compareVersions('1.0.0-alpha', '1.0.0-alpha.1'), -1);
  assert.equal(compareVersions('1.0.0-alpha.1', '1.0.0-alpha'), 1);
  assert.equal(compareVersions('1.0.0-alpha.1', '1.0.0-alpha.1.1'), -1);
  assert.equal(compareVersions('1.0.0-alpha.1.x', '1.0.0-alpha.1'), 1);
});

test('the SemVer prerelease ordering chain holds', () => {
  const ordered = [
    '1.0.0-alpha',
    '1.0.0-alpha.1',
    '1.0.0-alpha.beta',
    '1.0.0-beta',
    '1.0.0-beta.2',
    '1.0.0-beta.11',
    '1.0.0-rc.1',
    '1.0.0',
  ];
  for (let index = 0; index < ordered.length - 1; index += 1) {
    assert.equal(compareVersions(ordered[index], ordered[index + 1]), -1, `${ordered[index]} < ${ordered[index + 1]}`);
    assert.equal(compareVersions(ordered[index + 1], ordered[index]), 1, `${ordered[index + 1]} > ${ordered[index]}`);
  }
});

test('multi-digit numeric parts compare as numbers', () => {
  assert.equal(compareVersions('10.0.0', '9.0.0'), 1);
  assert.equal(compareVersions('1.10.0', '1.9.0'), 1);
  assert.equal(compareVersions('1.2.10', '1.2.9'), 1);
  assert.equal(compareVersions('2.12.34', '2.12.33'), 1);
});

test('compareVersions rejects invalid input on either side', () => {
  assert.throws(() => compareVersions('bad', '1.0.0'), Error);
  assert.throws(() => compareVersions('1.0.0', 'bad'), Error);
  assert.throws(() => compareVersions('1.0.0-01', '1.0.0'), Error);
  assert.throws(() => compareVersions(null, '1.0.0'), Error);
});
