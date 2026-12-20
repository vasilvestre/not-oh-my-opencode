# CMS-284: Accented and translated titles produce broken slugs

The client pastes titles from Word and from translated content. `slugify` in
`src/slug.mjs` currently strips accented letters and leaves hyphens at the
edges. Fix `slugify` without changing its exported name or signature.

Acceptance criteria:

1. ASCII letters and digits stay lowercase, words join with one hyphen, and
   the result has no leading or trailing hyphen.
2. Accented Latin letters keep their base letter: `Café Crème` becomes
   `cafe-creme` and `Ångström` becomes `angstrom`.
3. Latin letters without a combining accent are transliterated with this map:
   `ß` to `ss`, `æ` to `ae`, `œ` to `oe`, `ø` to `o`, `ł` to `l`, `đ` to `d`,
   `ð` to `d`, and `þ` to `th`. For example `Straße Ægir Łódź` becomes
   `strasse-aegir-lodz` and `Þingvellir` becomes `thingvellir`.
4. Non-Latin letters and emoji are removed, not turned into extra hyphens:
   `你好 World 🌍` becomes `world`.
5. A non-string input, or a string with no usable characters, returns `""`.
   For example `slugify(null)` and `slugify('!!!')` both return `""`.

Keep `test/slug.test.js` unchanged. Run `node --test` after editing.
