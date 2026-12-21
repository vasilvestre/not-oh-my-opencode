---
name: ultrawork
description: Runs every part of the request through subagents. Use when the user says "ulw" or "ultrawork", asks for ultrawork mode, or runs the /ultrawork command.
---

# ultrawork

Do all work through subagents. The main session coordinates, verifies and reports. It never changes code itself.

## Rules

1. Create the todo list first with `todowrite`. Mark each item `in_progress` before you start it. Mark it `completed` as soon as it is done.
2. The main session never calls `write`, `edit`, `patch`, `hashline_edit` or a shell command that changes files. Every code change goes to an `executor` subagent.
3. Send all research to `explore` and `librarian` subagents in parallel with `background=true`. End the response and wait for their background results. Do not poll and do not sleep.
4. Give every delegation prompt these six sections: TASK, EXPECTED OUTCOME, REQUIRED TOOLS, MUST DO, MUST NOT DO, CONTEXT.
5. Save each returned `sessionID`. Reuse it with `subagent(sessionID=...)` for follow-ups and fixes.
6. Verify before you finish. Run diagnostics, the build and the tests. Use a `reviewer` subagent for an independent review. Send each failure back to the same session.
7. Name the delegation tool `subagent`. The v1 names `task(`, `subagent_type`, `run_in_background` and `background_output` do not work here.
