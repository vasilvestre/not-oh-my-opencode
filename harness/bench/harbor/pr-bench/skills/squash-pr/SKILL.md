---
name: squash-pr
description: "Squashes a pull request's commits into one and force-pushes the branch. En français : squasher ou écraser les commits d'une PR."
---

# Squash a pull request

Replace `<repo>`, `<pr>` and the values you read. Run the steps in order.

1. Read the pull request:

   ```bash
   gh pr view <pr> --repo <repo> --json title,body,state,baseRefName,headRefName,headRefOid
   ```

   Stop when it is not open. `<old>` below is `headRefOid`.

2. Work in a separate checkout, so the user's files do not move:

   ```bash
   git fetch origin <base> <head>
   git worktree add --detach /tmp/squash-<pr> origin/<head>
   cd /tmp/squash-<pr>
   ```

   Stop when `git rev-parse HEAD` is not `<old>`: the branch moved.

3. Count the commits since the merge base:

   ```bash
   git rev-list --count "$(git merge-base HEAD origin/<base>)..HEAD"
   ```

   With one commit there is nothing to squash. Push nothing and go to step 7.

4. Reset to the merge base, never to the tip of the base branch: that would put a revert of the newer base commits in the squash.

   ```bash
   git reset --soft "$(git merge-base HEAD origin/<base>)"
   git commit -m "<title>" -m "<body>"
   ```

5. A squash never changes the files. This must print nothing, or stop without a push:

   ```bash
   git diff --stat <old> HEAD
   ```

6. Push with a lease on the commit you started from:

   ```bash
   git push --force-with-lease=<head>:<old> origin HEAD:<head>
   ```

7. Remove the checkout with `git worktree remove --force /tmp/squash-<pr>`, from the user's clone. Report the new commit, or why nothing was pushed.
