const TOKEN = /\s*(\d+|[a-z]+|[+\-*/()])/gy;

export function tokenize(input) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  for (;;) {
    const match = TOKEN.exec(input);
    if (!match) break;
    tokens.push({ type: /\d/.test(match[1]) ? 'number' : 'symbol', value: match[1] });
  }
  return tokens;
}
