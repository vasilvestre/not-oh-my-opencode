# LRU cache does not refresh recency

`LRU` is a small least-recently-used cache.

- `new LRU(capacity)` creates a cache that holds `capacity` entries.
- `get(key)` returns the stored value, or `undefined` when the key is absent. A hit marks the key as most recently used.
- `set(key, value)` stores a value. On an existing key it updates the value and marks the key as most recently used. Adding a new key beyond the capacity evicts the least recently used key.

Tests use positive capacities and values that are not `undefined`.

Today a `get` hit does not change the order. With capacity 2, after `set('a', 1)`, `set('b', 2)`, `get('a')`, `set('c', 3)`, `get('a')` returns `undefined` because `a` was evicted. Updating an existing key with `set` also does not refresh its position, so the updated key can be evicted before keys that were used less recently.
