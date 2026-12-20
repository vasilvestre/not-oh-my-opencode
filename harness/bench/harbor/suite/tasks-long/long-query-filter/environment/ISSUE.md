# compileFilter() is incomplete

Implement `compileFilter(expression)` in `src/filter.mjs` with no dependencies. It compiles a row filter expression and returns a function `(row) => boolean`. The returned function never mutates `row` and never throws for a missing field or a mixed-type comparison.

## Lexical rules

- Spaces, tabs, and newlines separate tokens and are ignored.
- Keywords and literal words are case-insensitive: `AND`, `OR`, `NOT`, `IN`, `true`, `false`, and `null`. A standalone keyword cannot be a path.
- A path is an identifier with optional dotted segments: `[A-Za-z_][A-Za-z0-9_]*` segments joined by `.`. Paths are case-sensitive. `user.role` and `a.b.c` are valid paths. `a.` and `a..b` are invalid.
- A string literal is single-quoted or double-quoted. A backslash escapes the next character. The valid escapes are `\\`, `\'`, `\"`, `\n`, `\t`, and `\r`. Any other escape, an unescaped newline, or an unterminated string throws `Error`.
- A number literal has an optional `-`, then `0` or a non-zero digit followed by digits, and an optional `.` with one or more digits. `-12`, `0.5`, `-3.25`, and `10` are valid. `01`, `.5`, `1.`, and `1e3` are invalid.
- The comparison tokens are `=`, `!=`, `<`, `<=`, `>`, and `>=`. The punctuation tokens are `(`, `)`, `[`, `]`, and `,`. `==` is invalid.
- A boolean literal is `true` or `false`. The null literal is `null`.

## Grammar

```text
expression = or
or         = and { "OR" and }
and        = not { "AND" not }
not        = "NOT" not | primary
primary    = "(" expression ")" | comparison
comparison = operand ( comparator operand | "IN" "[" [ literal { "," literal } ] "]" )
operand    = path | literal
literal    = string | number | boolean | null
```

`{ ... }` means zero or more repetitions. A comparison does not chain: `a < b < c` is invalid. The list of `IN` contains literals only and may be empty. A trailing comma is invalid.

## Precedence

- Parentheses override every rule.
- `NOT` applies to the comparison or parenthesized expression that follows it. It binds tighter than `AND` and `OR`. `NOT a = 1 AND b = 2` means `(NOT (a = 1)) AND (b = 2)`. `NOT NOT a = 1` applies the negation twice.
- Comparisons and `IN` form the operands of `NOT` and bind tighter than `AND` and `OR`.
- `AND` binds tighter than `OR`. `a = 1 OR b = 2 AND c = 3` means `(a = 1) OR ((b = 2) AND (c = 3))`.

`compileFilter(expression)` parses the full expression when it is called. It throws `Error` for a non-string expression, an empty expression, an incomplete expression, or invalid tokens. Errors happen at compile time, not when the returned function runs.

## Evaluation

- A path starts at `row` and reads one own property per segment. If any step is missing, or the current value is `null`, `undefined`, or not an object, the path yields `undefined`. Inherited properties such as `toString` do not count.
- A literal evaluates to its string, number, boolean, or `null` value.
- `=` is true only when both sides have the same type and the same value (`===`). `1` does not equal `'1'`, and a missing path (`undefined`) does not equal `null`. Two missing paths are equal.
- `!=` is the logical negation of `=`.
- `<`, `<=`, `>`, and `>=` compare numerically when both sides are numbers, and lexically by JavaScript string order when both sides are strings. For every other pair of types, including booleans, `null`, `undefined`, and objects, the result is `false`. Never coerce.
- `IN` is true when the left operand is strictly equal (`===`) to at least one literal in the list. An empty list is always false.
- `AND`, `OR`, and `NOT` are logical boolean operators. The compiled function always returns a boolean.

## Examples

```js
const open = compileFilter("status = 'open' AND priority >= 2");
open({ status: 'open', priority: 3 }); // true
open({ status: 'open', priority: 1 }); // false

const tagged = compileFilter("owner.team = 'core' OR tag IN ['urgent', 'blocked']");
tagged({ owner: { team: 'core' } }); // true
tagged({ tag: 'blocked' }); // true
tagged({}); // false

compileFilter("name = 'O\\'Brien'"); // matches { name: "O'Brien" }
compileFilter('delta < -2.5')({ delta: -3 }); // true
compileFilter('score > 5')({ score: '10' }); // false, mixed types
```

The current implementation splits on `AND` and compares values as raw strings, so it fails on quotes, types, parentheses, `OR`, `NOT`, and invalid input. Run `node --test` to see the visible checks.
