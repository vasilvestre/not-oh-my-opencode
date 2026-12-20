# applyPatch() is incomplete

Implement `applyPatch(document, patch)` in `src/json-patch.mjs` with no dependencies. It applies an RFC 6902-style JSON Patch and returns the new document.

## Contract

- `patch` must be an array of operation objects. Any other value throws `Error`.
- Every operation object must have a string `op` and a string `path`. Operations run in order against the result of the previous operation.
- `add`, `replace`, and `test` require an own `value` member. A missing `value` member throws `Error`. A `value` of `null` is valid.
- `move` and `copy` require a string `from` member.
- Unknown operations, missing fields, and wrong field types throw `Error`.
- The function never mutates `document` or `patch`. Return a new result that shares no objects or arrays with the inputs, so editing the result later cannot change `document` or `patch`.
- An empty patch returns an independent deep copy of `document`.

## JSON Pointer

A pointer is a string. `""` points at the whole document. Every other pointer starts with `/` and contains tokens separated by `/`.

- Decode each token by replacing `~1` with `/` and then `~0` with `~`, in that order. So `~01` decodes to `~1`, not `/`.
- A `~` followed by anything other than `0` or `1` is invalid and throws `Error`.
- Tokens address object members by their exact name. An empty token addresses the member named `""`; pointer `/` is that one-token pointer.
- Tokens address arrays by index. An index token is `0` or a positive decimal integer with no leading zeros. `01`, `-1`, and non-numeric tokens are invalid.
- For `add` only, the final token `-` means append to the array.

Reading through a primitive, `null`, or a missing parent throws `Error`. A missing object member and an out-of-range array index throw `Error`.

## Operations

- `add`: add `value` at `path`. On an object, create the member or replace the existing member. On an array, insert `value` before the element at the index, append when the index equals the array length, or append with `-`. An index greater than the array length throws `Error`. The parent container must already exist. Path `""` replaces the whole document.
- `remove`: remove the value at `path`. The target must exist. Removing an array element shifts later elements left. Path `""` throws `Error`.
- `replace`: replace the value at `path`. The target must exist. On an array, the index must be less than the length and `-` is invalid. Path `""` replaces the whole document.
- `move`: remove the value at `from` and add it at `path`. `from` must exist. `from` must not be a proper prefix of `path`, so a value cannot move into one of its children. Moving a path to itself checks that the path exists and changes nothing. `path` is evaluated after removing `from`.
- `copy`: add a deep copy of the value at `from` to `path`. `from` must exist.
- `test`: throw `Error` unless the value at `path` is deeply equal to `value`. The target must exist. Deep equality compares primitives with `===`, arrays element by element in order, and plain objects by their own enumerable keys in any order.

The current implementation handles only simple unescaped object paths, mutates the input, and replaces array indexes instead of inserting. Run `node --test` to see the visible checks.
