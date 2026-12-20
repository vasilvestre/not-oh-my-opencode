# parseList() mishandles spaces and empty entries

`parseList(text)` must split on commas, trim each entry, and drop empty entries.

Today `parseList('')` returns `[""]` instead of `[]`, and entries keep their surrounding spaces and empty trailing entries. A normal comma separated list still has to parse.
