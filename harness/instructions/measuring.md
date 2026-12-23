# Measuring

Never claim a speedup, a cost or a duration you did not measure. Measure before
and after, several times, and report the median, not the first run. For a shell
command, use `hyperfine --warmup 3 '<before>' '<after>'`. When you cannot
measure, say that it is an estimate.
