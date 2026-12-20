#!/usr/bin/env bash
# Deterministic checks for the bench image and the three suite tasks.
# No model call and no network call.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IMAGE="${IMAGE:-opencode-harness-bench:local}"

die() {
  printf 'verify-suite: %s\n' "$*" >&2
  exit 1
}

command -v node >/dev/null 2>&1 || die "node is not on PATH"
node "$HERE/sync-control.mjs" --check || die "control suites drifted from the AWF suites"

# ---------------------------------------------------------------- image check
CHECKS=$(cat <<'SCRIPT'
set -euo pipefail

test -f /opt/awf/workflow-packs/bench/manifest.yaml
test -f /opt/awf/workflow-packs/bench/workflows/bench-fix.yaml
test -f /opt/awf/workflow-packs/bench/prompts/bench-fix.md
test -f /opt/awf/workflow-packs/bench/prompts/bench-review.md
test -f /root/.local/share/awf/workflow-packs/bench/manifest.yaml
test -f /app/.awf/workflow-packs/bench/manifest.yaml

packs="$(awf workflow list --format json)"
printf '%s\n' "$packs" | jq -e 'any(.[]; .name == "bench" and (.workflows | index("bench-fix")) != null)' >/dev/null
printf 'awf packs: %s\n' "$(printf '%s\n' "$packs" | jq -c 'map({name, workflows})')"
awf workflow info bench

awf validate --dir /opt/awf/workflow-packs/bench/workflows
mkdir -p /tmp/bench-dryrun
out="$(awf run /opt/awf/workflow-packs/bench/workflows/bench-fix.yaml --dry-run --input dir=/tmp/bench-dryrun 2>&1)"
printf '%s\n' "$out" | grep -q 'Dry Run: bench-fix' || { printf '%s\n' "$out" >&2; exit 1; }
printf 'dry-run bench-fix: OK\n'
SCRIPT
)

start_works=1
probe="$(docker create "$IMAGE" /usr/bin/true)"
if ! timeout 5 docker start "$probe" >/dev/null 2>&1; then
  start_works=0
fi
docker rm -f "$probe" >/dev/null 2>&1 || true

if [ "$start_works" -eq 1 ]; then
  docker run --rm -i "$IMAGE" bash -s <<<"$CHECKS"
else
  printf 'verify-suite: docker start endpoint hung; using create + exec fallback\n' >&2
  cid="$(docker create "$IMAGE" sleep 600)"
  timeout 5 docker start "$cid" >/dev/null 2>&1 || true
  status=""
  for _ in $(seq 1 100); do
    status="$(docker inspect -f '{{.State.Status}}' "$cid" 2>/dev/null || true)"
    [ "$status" = "running" ] && break
    sleep 0.1
  done
  if [ "$status" != "running" ]; then
    docker rm -f "$cid" >/dev/null 2>&1 || true
    die "container did not start (status $status)"
  fi
  set +e
  docker exec -i "$cid" bash -s <<<"$CHECKS"
  code=$?
  set -e
  docker rm -f "$cid" >/dev/null 2>&1 || true
  [ "$code" -eq 0 ] || die "container checks failed"
fi

# --------------------------------------------------------------- fixture check
TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/verify-suite.XXXXXX")"
cleanup() { rm -rf "$TMP_ROOT"; }
trap cleanup EXIT

check_fixture() {
  task="$1"
  fixpath="$2"
  fixfile="$3"
  taskdir="$HERE/suite/tasks/$task"
  [ -d "$taskdir/environment" ] || die "missing $task environment"
  [ -f "$fixfile" ] || die "missing reference fix for $task"

  work="$TMP_ROOT/$task"
  mkdir -p "$work/app" "$work/tests" "$work/logs/verifier"
  cp -a "$taskdir/environment/." "$work/app/"
  cp -a "$taskdir/tests/expected" "$work/tests/expected"
  diff -r "$taskdir/environment/test" "$taskdir/tests/expected/test" >/dev/null \
    || die "$task: canonical tests differ from environment tests"

  if (cd "$work/app" && node --test >"$work/before.log" 2>&1); then
    cat "$work/before.log"
    die "$task: node --test passed before the fix"
  fi
  printf '%s: tests fail before the fix\n' "$task"

  # Run a path-rewritten copy of tests/test.sh against the temp root so both
  # reward values are exercised without touching /app, /tests or /logs.
  sed -e "s|/app|$work/app|g" -e "s|/tests|$work/tests|g" -e "s|/logs|$work/logs|g" \
    "$taskdir/tests/test.sh" > "$work/test.sh"
  bash "$work/test.sh" >"$work/verifier-before.log" 2>&1
  [ "$(tr -d '[:space:]' < "$work/logs/verifier/reward.txt")" = "0" ] \
    || die "$task: test.sh did not write reward 0 before the fix"
  printf '%s: test.sh writes reward 0 before the fix\n' "$task"

  cp "$fixfile" "$work/app/$fixpath"
  bash "$work/test.sh" >"$work/verifier-after.log" 2>&1
  [ "$(tr -d '[:space:]' < "$work/logs/verifier/reward.txt")" = "1" ] \
    || { cat "$work/verifier-after.log"; die "$task: test.sh did not write reward 1 with the reference fix"; }
  (cd "$work/app" && node --test >"$work/after.log" 2>&1) \
    || { cat "$work/after.log"; die "$task: node --test failed with the reference fix"; }
  printf '%s: tests pass and test.sh writes reward 1 with the reference fix\n' "$task"
}

cat > "$TMP_ROOT/fix-add-bug.mjs" <<'FIX'
export function add(a, b) {
  return a + b;
}

export function multiply(a, b) {
  return a * b;
}
FIX
cat > "$TMP_ROOT/fix-list-parse.mjs" <<'FIX'
export function parseList(text) {
  return String(text)
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}
FIX
cat > "$TMP_ROOT/fix-cache-key.mjs" <<'FIX'
export function cacheKey({ id, locale }) {
  return `${locale ?? 'en'}:${id}`;
}
FIX

check_fixture fix-add-bug src/math.mjs "$TMP_ROOT/fix-add-bug.mjs"
check_fixture fix-list-parse src/list.mjs "$TMP_ROOT/fix-list-parse.mjs"
check_fixture fix-cache-key src/cache.mjs "$TMP_ROOT/fix-cache-key.mjs"

printf 'verify-suite: all checks passed\n'
