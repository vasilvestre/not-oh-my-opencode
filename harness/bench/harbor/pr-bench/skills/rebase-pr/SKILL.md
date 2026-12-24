---
name: rebase-pr
description: "Rebases a pull request onto its base branch and resolves conflicts. En français : rebaser une PR, résoudre les conflits de merge."
---

# Rebase a pull request

Replace `<repo>`, `<pr>` and the values you read. Run the steps in order.

1. Read the pull request:

   ```bash
   gh pr view <pr> --repo <repo> --json title,body,state,baseRefName,headRefName,headRefOid
   ```

   Stop when it is not open. `<old>` below is `headRefOid`.

2. Work in a separate checkout, so the user's files do not move:

   ```bash
   git fetch origin <base> <head>
   git worktree add --detach /tmp/rebase-<pr> origin/<head>
   cd /tmp/rebase-<pr>
   ```

   Stop when `git rev-parse HEAD` is not `<old>`: the branch moved.

3. When `git merge-base --is-ancestor origin/<base> HEAD` succeeds, the branch is up to date. Push nothing and go to step 7.

4. Start the rebase:

   ```bash
   GIT_EDITOR=true git rebase origin/<base>
   ```

5. While it stops on a conflict, at most 10 times:
   - List the files: `git diff --name-only --diff-filter=U`.
   - Read both sides and keep the intent of both: the base branch's change and the commit's change. Edit only these files, with no refactor and no comment about the conflict. Leave no marker.
   - When the two sides need a product decision, run `git rebase --abort` and report why.
   - Continue: `git add -A && GIT_EDITOR=true git rebase --continue`.

6. Check, then push with a lease on the commit you started from:
   - When no conflict stopped the rebase, `git diff --stat "$(git merge-tree --write-tree origin/<base> <old>)" HEAD` must print nothing, or stop without a push.
   - When `HEAD` equals `origin/<base>`, every commit was dropped: stop without a push.

   ```bash
   git push --force-with-lease=<head>:<old> origin HEAD:<head>
   ```

7. Remove the checkout with `git worktree remove --force /tmp/rebase-<pr>`, from the user's clone. Report the new commit, or why nothing was pushed.
