---
name: git-semver
description: "Releases a version with semver: picks the bump from the commits since the last tag, writes the changelog, bumps, tags. Use for 'release', 'bump the version', 'which version next', 'changelog', 'tag'. For plain commits, rebase or history, use git-master."
---

# Git Semver

Use this skill to choose the next version of a project and to release it.
`git-master` owns commits, rebases and history search.

## Mode gate

- `NEXT`: say which version comes next, and why. Change nothing.
- `CHANGELOG`: write the notes for a range of commits. Commit nothing.
- `RELEASE`: bump, commit, tag. Only when the user asked for a release.

Pushing a tag or a version bump often publishes a package, and a published
version cannot be taken back. Push only when the user or the project's own
instructions ask for it.

## 1. Learn how this project releases

The project's way wins over everything below. Look before you choose:

```bash
git tag --sort=-v:refname | head -5
git log -5 --format='%h %s' --grep='release' -i
ls CHANGELOG.md .changeset .releaserc* release-please-config.json 2>/dev/null
grep -rln 'publish\|release' .github/workflows 2>/dev/null
```

- A release tool (changesets, semantic-release, release-please): use it. Do not
  bump or tag by hand.
- A workflow that publishes when the version changes: the bump is the release.
  Do not create a tag unless earlier releases have one.
- Tags: copy their form exactly, `v1.2.0` or `1.2.0` or `pkg@1.2.0`.

## 2. Pick the bump

Read every commit since the last release, with its body:

```bash
last=$(git describe --tags --abbrev=0 2>/dev/null)
git log --no-merges --format='%h %s%n%b' ${last:+"$last"..}HEAD
```

With no tag, start from the commit that last changed the version in the
manifest.

| The range contains | Bump |
| --- | --- |
| `type!:` or a `BREAKING CHANGE:` footer | major |
| at least one `feat` | minor |
| `fix`, `perf`, or a `revert` of a released change | patch |
| only `docs`, `test`, `ci`, `style`, `chore`, `build`, `refactor` | none, say so |

The highest line wins. A commit type is a claim, not proof:

- Check the diff of the public surface: exports, CLI flags, config keys, file
  formats, minimum runtime version. A `fix` or `refactor` that removes or
  renames one of these is breaking. Report the mismatch.
- A `build` commit that changes a runtime dependency reaches users: patch.
- Commits without types: classify them from the diff and say you did.

Before 1.0.0, a breaking change bumps the minor and everything else the patch,
unless the project's history shows another rule. Never move to 1.0.0 on your
own: that is the user's decision.

Pre-releases sort `1.2.0-alpha.1` < `1.2.0-beta.1` < `1.2.0-rc.1` < `1.2.0`.
Raise the last number for each new one, and drop the suffix for the final.

## 3. Write the changelog

Write for the person who upgrades, not for the person who committed. Match the
file that exists. Without one, use this:

```markdown
## [1.2.0] - YYYY-MM-DD

### Breaking changes
- What stops working, and what to write instead.

### Features
- **scope**: what the user can now do.

### Bug fixes
- What was wrong, seen from outside.
```

Leave out commits a user cannot notice. A breaking change without a migration
line is not finished.

## 4. Release

1. Start from a clean worktree on the release branch, up to date with its
   remote. Run the project's tests.
2. Check that the version is free: `git tag -l 'v1.2.0'`, and the registry, for
   example `npm view <package> versions`.
3. Change the version in every file that holds it: manifest, lockfile, docs.
   For npm, `npm version <x.y.z> --no-git-tag-version` does the first two.
4. Commit in the project's style, for example `chore: release 1.2.0`. The
   commit holds the bump and the changelog, nothing else.
5. Tag that commit when the project uses tags:
   `git tag -a v1.2.0 -m 'v1.2.0'`.
6. Push only when asked, the branch and that one tag, never `--tags`.

A release that failed after the registry accepted the version needs a new
version. Never move or reuse a pushed tag.

## Report

Give the old and new version, the commits that decided the bump, every
mismatch between a commit type and its diff, and what is still not pushed.
