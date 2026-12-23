// Prints a leaderboard from results/history.jsonl: one row per recorded run
// and arm, ranked by score inside each suite and subset. Scores from different
// subsets are never ranked together: a frozen subset is a different exam.
//
// Usage: node harness/bench/harbor/public/leaderboard.mjs [--suite tb21] [--subset main] [--latest] [--history file]
//   --latest keeps only the newest record per model, OpenCode version and arm.

// The rows, their order and their format come from board.mjs, like the site's.

import { HISTORY, leaderboard, readHistory } from './board.mjs'

const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const records = readHistory(flag('--history') ?? HISTORY)
if (records.length === 0) console.log('leaderboard: no record yet. Run report.mjs with --record after a run.')
else console.log(leaderboard(records, { suite: flag('--suite'), subset: flag('--subset'), latest: args.includes('--latest') }))
