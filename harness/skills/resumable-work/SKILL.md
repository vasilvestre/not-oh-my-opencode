---
name: resumable-work
description: Designs agent loops, workflows and long-running automations so a crash, restart or context loss does not lose progress. Use when a task or pipeline must survive interruption, when a relaunched run repeats work from scratch, or when asked how to checkpoint, resume or keep progress across restarts and machines.
---

# resumable-work

Make progress survive a restart.

A model forgets between runs. A process dies without warning. A machine can
change. Work survives only when the environment holds it, not when the model
is asked to remember it. Design every expensive step so a fresh process can
continue from what the last one left on disk.

## When to use this skill

- A workflow has expensive steps (minutes, tokens, external calls) and may be
  interrupted, restarted, released or picked up by another worker.
- A run that died is relaunched and repeats work that was already done.
- A task must continue after a context loss, a crash or a service restart.
- You are asked to add checkpoint, resume, durable state or retry to an agent
  or a multi-step pipeline.

Skip it for one-shot tasks. A two-step command with no cost and no side
effect does not need a checkpoint.

## The four layers of progress

Sort every piece of state into one layer. If an item lives in none of them, a
restart erases it.

| Layer | Examples | Durable home | Owner |
| --- | --- | --- | --- |
| Work artifacts | edited files, patches, reports, rows in a database | disk, git, object store; outside process memory and temp dirs | the tool or the shell |
| Position | step, loop round, attempt, base revision | workflow database, manifest, state table | orchestration code, never the model |
| Context | decisions, findings, rejected options, what was tested | a short handoff file re-read on resume; a provider session id is an optional cache | the model for the file; orchestration for the id |
| Intent | goal, constraints, inputs, rules | re-injected from the caller, the prompt or the issue at each run | the caller |

Two facts follow from the table:

- A session id restores conversation, not files. A resumed agent that finds
  its worktree gone is more lost than a cold agent that reads a handoff.
- A model-generated JSON state file is a fragile owner for Position. When the
  model writes the manifest, a parse error becomes a lost run. Parse shell
  output or plain business files instead.

## The restart test

Ask one question after every step:

> If the process dies now, what does the next process see?

A passing step has four properties:

1. Its outputs are on disk and complete.
2. A fresh process can name the next action without reading chat history.
3. Replaying it does not repeat a destructive or outward side effect.
4. No cleanup step deleted the only copy of its outputs.

## Design rules

1. **Write ahead.** An agent writes its handoff and its progress file before
   it starts the expensive edit, then updates them when it stops. A run that
   dies halfway still leaves a record.
2. **Checkpoint at real boundaries only.** Save after an expensive agent step,
   an external call or a loop round. Not inside a step and not after every
   trivial command. Two or three boundaries per workflow usually beat one per
   line.
3. **Code writes the manifest.** Use shell tools or your normal business files
   to record the step, round, base revision, artifact list and optional
   session id. Write to a temp file and rename, or a partial write loses the
   run.
4. **Destructive steps restore or refuse.** A step that removes a work
   directory, wipes a state dir or resets a checkout must first check for an
   unconsumed checkpoint. If it cannot restore it, it exits with a clear error
   instead of starting fresh silently.
5. **Resume is the default path.** A guard reads the manifest and skips
   completed steps. The same workflow handles both a first run and a resumed
   run, so the resumed path is tested every time.
6. **Side effects need a stable key.** Posts, pushes, comments, messages and
   payments can fire twice on retry. Record the operation id and check the
   system of record before repeating. Put the outward effect in a final step
   after the checks, never inside a retryable agent step.
7. **Keep a short handoff file.** Bound it (25 lines is a good target) and
   rewrite it each round instead of appending. Contents: goal, what is done,
   decisions and why, current step, next action. It is the context a cold
   agent needs and the cheapest thing to carry across a restart.
8. **A session id is a cache.** If the provider can resume by id, store the
   id beside the handoff and pass it when the run lands on the same machine.
   When the session is gone, start cold from the handoff and artifacts.
9. **Pick a durability tier and say which one you support.**
   - Same process: runtime checkpoint and resume the interrupted step.
   - Same machine: worktree, local hidden ref or local state file, provider
     session.
   - Other machine: state in a shared store or a pushed private ref, plus a
     way to rebuild session context or accept a cold start.
   Do not call a workflow resumable across machines if its state lives only
   on one disk.
10. **Keep unpublished work off the published branch.** Snapshot the worktree
    on a local hidden ref (`refs/wip/<job>`) or an object store. Committing
    every step onto the branch that merges forces a fixup history later and
    can bypass the review gate. The final publishing step still produces one
    clean diff or commit.
11. **Compare the base before restoring.** Record the base revision in the
    manifest. If the branch moved since the checkpoint, surface the conflict
    instead of applying a stale diff.

## Minimal shape

A manifest written by shell after each expensive step:

```
step=review
round=2
base=4f0c2a1
branch=fix/42
artifacts=fix.md review-2.md
session=ses_abc123
updated=2026-12-16T10:00:00Z
```

Snapshot the worktree without publishing it:

```bash
git -C "$work" add -A
git -C "$work" commit -q --allow-empty -m "wip: $step round $round"
git -C "$work" update-ref "refs/wip/$job" HEAD
tmp="$state/manifest.tmp"
printf 'step=%s\nround=%s\nbase=%s\n' "$step" "$round" "$base" > "$tmp"
mv "$tmp" "$state/manifest"
```

A handoff the agent rewrites:

```
Goal: fix issue 42 and open a pull request
Done: reproduced the bug, patched parser.go, tests pass
Decisions: keep the old option name for compatibility
Next: review the diff and push
```

A guard that resumes instead of starting over:

```bash
step=$(sed -n 's/^step=//p' "$state/manifest" 2>/dev/null || true)
case "$step" in
  review|address) echo "resuming after $step" ;;
  *) echo "starting fresh" ;;
esac
```

## Auditing an existing workflow

Walk the steps in order and answer for each:

- Which durable artifact or record does it write?
- If it is replayed, what side effect could fire twice?
- If the process dies right after it, what does the next run read?
- Which step would delete its output before consuming it?

Fix the gap with the smallest change: add a manifest write, make cleanup
restore-or-refuse, add a resume guard, move the outward effect to the last
step. Do not build a generic state machine for two workers that only need one
manifest and one guard.

## Testing restart safety

- Kill the run at each checkpoint boundary and just after it. Rerun. Assert
  no duplicated side effect and no lost artifact.
- Delete the local worktree while keeping the manifest. The run must restore
  from the snapshot or fail clearly, never quietly start over.
- Truncate the manifest. A partial state file must be ignored or reported, not
  crash into a cold start without a message.
- Replay a completed step. Check idempotency.
- Simulate the other machine: fresh clone, restore from the shared store only.
  If that tier is unsupported, say so in the documentation.
- Move the base branch since the checkpoint and confirm the resume reports a
  conflict.

## Anti-patterns

- Asking the model to remember that it may be restarted. It cannot see the
  future restart, and its internal plan is not recoverable.
- Treating chat history, a todo list, a subagent session or a provider session
  id as the only record of progress.
- A manifest produced by the model as free-form JSON.
- Committing after every step on the branch that will merge, then rewriting
  history at the end.
- A cleanup or fetch step that deletes the checkpoint on every new run.
- Trusting the agent's "done" for an external side effect.
- Appending to an unbounded handoff file until it replaces the task.
- Falling back to a silent fresh start when the manifest is missing or
  unreadable. Log that progress was dropped.
- Resuming a large conversation context while the files it edited are gone.

## References

Read `references/reading.md` for the public sources behind these rules:
durable execution engines, agent checkpointers, session versus artifact state,
idempotency and event sourcing.
