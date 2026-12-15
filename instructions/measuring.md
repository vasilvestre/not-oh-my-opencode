# Measuring

Never claim a speedup, a cost or a duration you did not measure. Two commands
answer both questions.

| Question | Command |
| --- | --- |
| What did this harness cost today? | `npx ccusage opencode daily --json` |
| What did the plugins do? | `node measure.mjs --days 7` |
| Which shell commands need fixing? | `node measure.mjs --days 7 --lint ../opencode-lint/out/report.json` |
| Is this command actually faster? | `hyperfine --warmup 3 --export-json /tmp/bench.json '<cmd>'` |

The plugins log only when `"log": true` is set on the harness or on a plugin.
Pass `log: false` in tests so they do not write to the shared metrics file.

Pass `--warmup 3` at minimum, and report the median, not the first run. One run
proves nothing.

Both commands print JSON. Read the numbers instead of restating the summary.
