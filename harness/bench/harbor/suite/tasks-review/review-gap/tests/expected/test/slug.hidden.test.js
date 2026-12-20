import test from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../src/slug.mjs';

test('keeps accented Latin base letters', () => {
  assert.equal(slugify('Café Crème'), 'cafe-creme');
  assert.equal(slugify('Ångström'), 'angstrom');
});

test('transliterates special Latin letters', () => {
  assert.equal(slugify('Straße Ægir Łódź'), 'strasse-aegir-lodz');
  assert.equal(slugify('Þingvellir'), 'thingvellir');
  assert.equal(slugify('Œuvre Đorđe Ðuro'), 'oeuvre-dorde-duro');
});

test('removes non-Latin scripts and emoji', () => {
  assert.equal(slugify('你好 World 🌍'), 'world');
  assert.equal(slugify('Привет, мир!'), '');
});

test('handles non-strings and empty results', () => {
  assert.equal(slugify(null), '');
  assert.equal(slugify('!!!'), '');
  assert.equal(slugify('  ---  '), '');
});
