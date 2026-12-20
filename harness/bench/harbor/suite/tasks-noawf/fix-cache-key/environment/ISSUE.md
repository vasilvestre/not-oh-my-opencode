# Cache keys collide across locales

`cacheKey({ id, locale })` must return `${locale}:${id}`. Missing or `undefined` locale must default to `en`.

Today `cacheKey({ id: '42', locale: 'fr' })` returns `42`, so the same id in two locales shares one key.
