# parseVersion() and compareVersions() are incomplete

Implement `parseVersion(text)` and `compareVersions(a, b)` in `src/semver.mjs`. This module handles SemVer-style version strings and has no dependencies.

## parseVersion

`parseVersion(text)` parses one version string and returns an object with this shape:

```js
{
  major: 1,
  minor: 2,
  patch: 3,
  prerelease: ['alpha', '1'],
  build: ['exp', 'sha'],
}
```

Rules:

- `text` must be a string. Any other type throws `Error`.
- The string must be `major.minor.patch`, followed by an optional `-prerelease` and an optional `+build`, in that order. It accepts no prefix such as `v`, no trailing text, and no spaces.
- `major`, `minor`, and `patch` are decimal integers with no leading zeros. `0` is valid and `01` is not. Return them as numbers.
- `prerelease` is the text after `-`, split on `.` into identifier strings. It is `[]` when the `-` part is absent.
- `build` is the text after `+`, split on `.` into identifier strings. It is `[]` when the `+` part is absent.
- Every prerelease and build identifier must be non-empty and contain only ASCII letters, digits, and `-` (`[0-9A-Za-z-]`). Empty identifiers such as in `1.2.3-alpha..1`, `1.2.3-`, or `1.2.3+` are invalid.
- A prerelease identifier that contains only digits is numeric. It must not have leading zeros unless it is exactly `0`. `1.2.3-0` and `1.2.3-0a` are valid. `1.2.3-01` and `1.2.3-alpha.01` are invalid.
- Leading zeros are allowed in build identifiers. `1.2.3+001` is valid.
- Any malformed input throws `Error`. Examples: `1`, `1.2`, `1.2.3.4`, `v1.2.3`, `1.2.3-alpha_1`, `1.2.3-`, `1.2.3+`, and ` 1.2.3`.

The returned `prerelease` and `build` arrays hold identifier strings in their original order.

## compareVersions

`compareVersions(a, b)` parses both strings with `parseVersion` and returns `-1`, `0`, or `1`. It throws `Error` when either argument is invalid.

Precedence rules:

1. Compare `major`, then `minor`, then `patch` numerically. A larger number has higher precedence.
2. A version without a prerelease has higher precedence than a version with a prerelease. `1.0.0` > `1.0.0-alpha`.
3. Compare prerelease identifiers from left to right:
   - When both identifiers are numeric, compare them numerically. `2` is lower than `11`.
   - When one identifier is numeric and the other is not, the numeric identifier has lower precedence. `1.0.0-1` < `1.0.0-alpha`.
   - When both identifiers are not numeric, compare them lexically by JavaScript string order. `alpha` < `beta`.
4. When all compared identifiers are equal, the version with fewer prerelease identifiers has lower precedence. `1.0.0-alpha` < `1.0.0-alpha.1`.
5. Build metadata is ignored in precedence. `1.0.0+001` and `1.0.0+002` have equal precedence. `1.0.0-alpha+1` and `1.0.0-alpha+2` have equal precedence.

Return `0` only when neither version has higher precedence. Never return another number.

The current code drops build metadata, ignores prerelease precedence, and does not validate its input. Run `node --test` to see the visible checks.
