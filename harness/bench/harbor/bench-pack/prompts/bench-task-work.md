You do one task on this machine. The working directory is `{{.inputs.dir}}`.

Read `{{.env.STATE_DIR}}/bench-task/TASK.md`: it is the full task text. Do everything it asks, wherever it asks. Check your work by running it: build what must build, start what must run, and compare outputs against every requirement in the task text.

When `{{.env.STATE_DIR}}/bench-task/review-feedback.md` exists, a reviewer already checked an earlier attempt. Read it and fix every finding.

Hidden tests grade the result. Follow exact names, paths, formats and ports from the task text. Do not stop at the first working case: check the edge cases the task text names.

Do not commit, push or open a pull request unless the task text asks for it.

End with a short summary of what you did and how you checked it.
