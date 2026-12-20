Fix the issue described in ISSUE.md. Run `node --test` until it passes.

If the `awf-bench-fix` workflow is available, use it and do not edit the repository yourself while it runs:
1. Call `awf_run` with `{"workflow": "bench-fix", "inputs": {"dir": "/app", "model": "opencode-go/deepseek-v4.1-flash"}}`. It returns a run id immediately.
2. Call `awf_follow` with that run id and `{"waitMs": 15000}`. Repeat `awf_follow` in a loop until its output shows the status `completed` or `failed`. A `running` status means the workflow is still working, even when the fix is already visible: the review step runs after the fix. Expect at least two or three `awf_follow` calls. If you stop or edit files while the run is running, the workflow is cancelled.
3. Only after the workflow ends, run `node --test` yourself. If it failed or the tests still fail, fix the issue directly and run `node --test` again.

Otherwise fix the issue directly.
