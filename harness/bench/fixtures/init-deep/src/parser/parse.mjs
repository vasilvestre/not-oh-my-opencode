// DO NOT mutate token objects: lexer.mjs caches them across parser runs.
export function parseTokens(tokens) {
  if (!tokens.length) throw new Error('empty input');
  return { type: 'program', children: tokens.map((token) => ({ ...token })) };
}
