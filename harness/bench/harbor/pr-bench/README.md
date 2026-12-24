# Pull request bench

Does AWF help with the work it was built for? Each trial gives the agent one
plain request, such as "Rebase pull request #12 on acme/widgets onto its base
branch and push it". The request never names AWF, a workflow or a skill.

| Arm | What the agent has |
| --- | --- |
| `bare` | OpenCode alone: no harness plugin, no agents, no instructions, no skills |
| `bare-skill` | OpenCode and the two skills of `skills/`: the steps of the workflows, run by the model |
| `harness` | Every harness plugin and skill, the AWF plugin off |
| `harness-skill` | The same, plus the two skills of `skills/` |
| `harness-awf` | The `harness` arm, plus the AWF plugin, its generated skills and `awf_run` |

The image, the model and the request are the same in every arm. In
`harness-awf` the agent must choose the workflow by itself, so the bench
measures the skill descriptions and the workflow together. `bare` against
`harness` measures what the harness adds without AWF.

The main question is `harness-awf` against `harness-skill`: does AWF add
anything beyond a skill, in score, tokens and time? Only what runs the steps
differs. The skills carry the AWF skill descriptions without the name AWF, and
the same main steps and checks as the workflows. `bare-skill` against `bare`
shows what the written steps add on their own.
When a workflow changes, change its skill in `skills/` too.

This is the only bench that measures AWF on real requests. The public suites
keep it off: none of their tasks has a matching workflow.

## Scenarios

| Scenario | What it tests | AWF workflow |
| --- | --- | --- |
| `squash-simple` | Four commits into one | `squash-pr`, shell only |
| `squash-base-moved` | The base moved: a reset to `origin/main` reverts it | `squash-pr`, shell only |
| `squash-already-done` | One commit already: nothing should be pushed | `squash-pr`, shell only |
| `rebase-clean` | Behind its base, no conflict | `rebase-pr`, which skips it |
| `rebase-conflict` | One conflict, both sides must survive | `rebase-pr`, one model step |
| `rebase-two-conflicts` | Two stops, both sides must survive | `rebase-pr`, two model steps |

The workflows come from the image. `build.sh` copies the pack installed on the
machine (`rebase-pr`) and the global workflows of opencode-dots (`squash-pr`),
and the plugin turns them into skills when a trial starts. A new pack release
needs `build.sh`, then `build`. `check` fails when a trial would miss a skill.

Up to 0.7.0, the pack's `rebase-pr` skips a pull request without conflict and
still ends as completed: `rebase-clean` shows it.

## The local GitHub

`scenario.py` builds a bare repository, two pull requests and a clone in
`/app`. A Git `insteadOf` rule serves `https://github.com/acme/widgets` from
disk. `gh` is a small script that reads the same repository. It logs each call
it refuses, and the report lists them. Nothing leaves the container.

The score reads only what was pushed: the pull request branch, `main`, the
other pull request, the authors, the commits, the diff, and the code itself.

## Run it

From the repository root, after `harness/bench/harbor/build.sh`:

```bash
B=harness/bench/harbor/pr-bench/bench.mjs
node $B build
node $B check                      # no model call
node $B run --samples 1 --run-id pr-smoke
node $B run --samples 5 --run-id pr-1
node $B report harness/bench/harbor/jobs/pr/pr-1 --price in=<usd>,cache=<usd>,out=<usd>
```

Five samples make 150 trials: six scenarios, five arms. For the main question
alone, `--arms harness-skill,harness-awf --samples 10` makes 120. A stopped run goes on
with the same `--run-id`, once the half-finished job is moved away. Run `build`
again after each `build.sh`: the images copy the harness they were built on.

`node harness/bench/harbor/public/live.mjs` follows the run on
<http://127.0.0.1:8790/>, and shows its analysis when it ends.

## Publish a run

Add `--record` to `report`. It appends the summary to `results/history.jsonl`,
and `node site/build.mjs` shows it on the AWF page, `site/dist/bench/awf.html`.
Commit the history file to publish it. The record keeps a fixed list of
fields: no path, no URL, no log.

## Read the report

- **Skill loaded**: how often the agent loaded one of the two skills.
- **AWF chosen**: how often the agent picked a workflow without being told.
- **Workflow done**: the workflow ended well, with no failed model step.
- **Warning**: the workflow ended well and the pushed state is still wrong.
- **Spread**: how much the trials of one scenario differ. A workflow made of
  shell steps should be more regular, even when the score is the same.

Both requests end with a line that says the run is unattended. `opencode run`
closes when the agent ends its turn, so a workflow started without `wait`
would be cut off. An interactive session does not have that problem.

## Change a scenario

Edit `scenario.py`, run `python3 scenario.py selftest`, then
`node bench.mjs sync`. The files under `tasks/` are generated, and CI fails
when they drift.
