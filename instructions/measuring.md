# Measuring

Never claim a speedup, a cost or a duration you did not measure. Two commands
answer both questions.

| Question | Command |
| --- | --- |
| What did this harness cost today? | `npx ccusage opencode daily --json` |
| Is this command actually faster? | `hyperfine --warmup 3 --export-json /tmp/bench.json '<cmd>'` |

Pass `--warmup 3` at minimum, and report the median, not the first run. One run
proves nothing.

Both commands print JSON. Read the numbers instead of restating the summary.
