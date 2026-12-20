Fix the issue described in ISSUE.md. Run `node --test` until it passes.

If the `awf-bench-fix` workflow is available, use it and do not edit the repository yourself while it runs:
1. Call `awf_run` with `{"workflow": "bench-fix", "inputs": {"dir": "/app", "model": "opencode-go/deepseek-v4.1-flash"}, "wait": true}`. The call blocks until the workflow ends and returns its final status in the tool result. Do not call `awf_follow` in a loop and do not end your turn while the workflow runs.
2. After the call returns, run `node --test` yourself. If the workflow failed or the tests still fail, fix the issue directly and run `node --test` again.

Otherwise fix the issue directly.
