#!/usr/bin/env bash
# Checks, without a model call, that the harness bundle works inside every
# task image of a public suite:
#   - /usr/local/sbin is on root's PATH and empty, so mounting the bundle there
#     adds tools and hides nothing;
#   - the image mounts of the bench image work on this Docker;
#   - awf, rtk, rg and gh run against the task image's libc;
#   - the harness plugin directory and the bench pack are readable.
# Usage: harness/bench/harbor/public/check-images.sh [suite] [task...]
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUITE="${1:-tb21}"
shift || true

command -v docker >/dev/null 2>&1 || { echo "check-images: docker is not on PATH" >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "check-images: node is not on PATH" >&2; exit 1; }

BUNDLE="$(node -p "require('$HERE/suites.json').bundleImage")"
docker image inspect "$BUNDLE" >/dev/null 2>&1 || { echo "check-images: missing $BUNDLE, run build.sh first" >&2; exit 1; }

if [ "$#" -gt 0 ]; then
  tasks=("$@")
else
  mapfile -t tasks < <(node -e "const s=require('$HERE/suites.json').suites['$SUITE']; for (const t of s.pool) console.log(t)")
fi

mount() { printf -- '--mount type=image,source=%s,image-subpath=%s,target=%s,readonly' "$BUNDLE" "$1" "$2"; }

CHECK='set -eu
case ":$PATH:" in *:/usr/local/sbin:*) ;; *) echo "PATH lacks /usr/local/sbin: $PATH"; exit 2;; esac
for bin in awf rtk rg gh; do "/usr/local/sbin/$bin" --version >/dev/null 2>&1 || { echo "$bin does not run"; exit 3; }; done
test -f /opt/opencode-harness/index.js || { echo "harness plugin missing"; exit 4; }
test -f /opt/awf/workflow-packs/bench/workflows/bench-task.yaml || { echo "bench-task workflow missing"; exit 5; }
echo ok'

failed=0
for task in "${tasks[@]}"; do
  image="$(node -p "require('$HERE/suites.json').suites['$SUITE'].images['$task'] ?? ''")"
  if [ -z "$image" ]; then
    printf '%-32s no image in suites.json\n' "$task"; failed=1; continue
  fi
  docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image" >/dev/null
  # The bundle hides whatever the image keeps in /usr/local/sbin.
  hidden="$(docker run --rm --entrypoint sh "$image" -c 'ls -A /usr/local/sbin 2>/dev/null | head -5' || true)"
  if [ -n "$hidden" ]; then
    printf '%-32s /usr/local/sbin is not empty: %s\n' "$task" "$(echo "$hidden" | tr '\n' ' ')"; failed=1; continue
  fi
  # shellcheck disable=SC2046
  if out="$(docker run --rm --user root --entrypoint sh \
      $(mount opt/opencode-harness /opt/opencode-harness) \
      $(mount opt/awf /opt/awf) \
      $(mount opt/harness-bin /usr/local/sbin) \
      "$image" -c "$CHECK" 2>&1)"; then
    printf '%-32s ok\n' "$task"
  else
    printf '%-32s FAIL: %s\n' "$task" "$(echo "$out" | tail -1)"; failed=1
  fi
done

[ "$failed" -eq 0 ] && echo "check-images: all task images accept the bundle" || { echo "check-images: fix or drop the failing tasks before a run" >&2; exit 1; }
