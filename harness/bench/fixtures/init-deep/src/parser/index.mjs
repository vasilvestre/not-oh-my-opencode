import { tokenize } from './lexer.mjs';
import { parseTokens } from './parse.mjs';

export function parse(input) {
  return parseTokens(tokenize(input));
}
