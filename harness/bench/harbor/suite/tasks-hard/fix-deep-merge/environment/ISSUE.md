# deepMerge() drops nested keys, concatenates arrays, and shares references

`deepMerge(base, patch)` returns a new plain object.

- Plain objects in `base` and `patch` merge recursively.
- Arrays are replaced by a fresh copy of the `patch` array. They never concatenate.
- `null` and primitive values in `patch` replace the `base` value.
- A key present in `patch` with value `undefined` keeps the `base` value.
- Neither input may be mutated.
- The result must be independent: changing a nested object or array in the result must not change `base` or `patch`, including untouched `base` subtrees.

Today `deepMerge({ db: { host: 'localhost', port: 5432 } }, { db: { port: 6432 } })` drops `host`, and arrays come back concatenated. The result also shares nested objects and arrays with the inputs.

Only plain objects merge. Values such as arrays, `null`, and primitives replace the base value.
