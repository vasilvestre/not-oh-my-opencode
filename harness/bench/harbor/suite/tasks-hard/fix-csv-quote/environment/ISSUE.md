# parseCsvLine() ignores quotes

`parseCsvLine(text)` parses one CSV line into an array of string fields. A comma separates fields. A field wrapped in double quotes keeps commas inside it, and `""` inside a quoted field is one literal `"`. An empty input line returns `[]`. The line `""` is one empty quoted field and returns `[""]`. Input has no newlines.

Today `parseCsvLine('"a,b",c')` returns `['"a', 'b"', 'c']` instead of `['a,b', 'c']`. `parseCsvLine('""')` returns `['""']` instead of `['']`. Escaped quotes stay doubled, so `parseCsvLine('a,"b""c",d')` returns `['a', 'b""c', 'd']` instead of `['a', 'b"c', 'd']`.

Plain lines, empty fields such as `,`, and a quoted field at the end of the line must keep working.
