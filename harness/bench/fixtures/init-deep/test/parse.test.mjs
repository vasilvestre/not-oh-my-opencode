import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../src/parser/index.mjs';

test('parse builds a program from tokens', () => {
  const program = parse('1 + 2');
  assert.equal(program.type, 'program');
  assert.equal(program.children.length, 3);
});
