// Writes the factorial suite: 16 configurations of the harness on the short
// tasks, made from the harness arm of bench.json.
//
// Seven switches, each on or off, in a 2^(7-3) fractional factorial design: 16
// configurations instead of 128. A, B, C and D take all 16 combinations;
// E = ABC, F = BCD and G = ACD. That is a resolution IV design: no switch's
// main effect is confounded with another switch or with a two-switch
// interaction. The harness installs its own instructions and skills, so the
// arms inject no skills folder.
//
// Usage: node harness/bench/harbor/public/factorial.mjs > factorial.json

import fs from 'node:fs'

const bench = JSON.parse(fs.readFileSync(new URL('./bench.json', import.meta.url), 'utf8'))
const [name, harness] = Object.entries(bench.arms).findLast(([arm]) => arm.startsWith('harness-'))
const version = name.slice('harness-'.length)

const arms = {}
for (let i = 0; i < 16; i += 1) {
  // Levels as +1 / -1, A the slowest-changing switch.
  const [a, b, c, d] = [8, 4, 2, 1].map((bit) => (i & bit ? 1 : -1))
  const [plain, hygiene, routing, measuring, hint, skills, agents] = [a, b, c, d, a * b * c, b * c * d, a * c * d].map((level) => level === 1)
  const instructions = [hygiene && 'workspace-hygiene', routing && 'tool-routing', measuring && 'measuring'].filter(Boolean)
  const options = {
    log: '/logs/agent/harness-metrics.jsonl',
    disabled: ['awf', ...(plain ? [] : ['plain-style']), ...(agents ? [] : ['agents'])],
    instructions: instructions.length ? instructions : false,
    skills,
    plugins: { 'shell-guard': { hint } },
  }
  arms[`factorial-${version}-c${String(i + 1).padStart(2, '0')}`] = {
    agents: [
      {
        kwargs: { opencode_config: { plugins: [{ package: '/opt/opencode-harness', options }] } },
        env: { BENCH_FACTORS: JSON.stringify({ plain, hygiene, routing, measuring, hint, skills, agents }) },
      },
    ],
    environment: harness.environment,
  }
}
console.log(JSON.stringify({ base: bench.base, arms, tasks: { short: bench.tasks.short }, samples: 2, slots: bench.slots }, null, 2))
