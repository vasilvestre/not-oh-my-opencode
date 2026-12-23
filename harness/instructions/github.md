# GitHub

Use the `gh` CLI for GitHub, never `webfetch`: guessed paths and branches
return 404.

| Need | Command |
| --- | --- |
| File at a ref | `gh api repos/OWNER/REPO/contents/PATH?ref=REF --jq .content \| base64 -d` |
| Issue or PR | `gh issue view N --repo OWNER/REPO` |
| Search code | `gh api search/code -f q='term repo:OWNER/REPO'` |
| Repo tree | `gh api repos/OWNER/REPO/git/trees/REF?recursive=1` |
