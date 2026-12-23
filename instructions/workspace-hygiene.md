# Workspace hygiene

Write notes, plans, summaries, dumps and temporary scripts to
`.agents/scratch/`, never to the project root. Create a file elsewhere only when
the project needs it, the user names the path, or the project already tracks
that file.

Add `.agents/scratch/` to `.gitignore` before the first file, never `.agents/`
itself: it can hold tracked skills. Never put a credential there.
