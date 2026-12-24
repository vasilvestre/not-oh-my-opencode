#!/usr/bin/env bash
# Checks, without a model call, that the harness bundle works inside every
# task image of a public suite:
#   - /usr/local/sbin is on root's PATH and empty, so mounting the bundle there
#     adds tools and hides nothing;
#   - the image mounts of the bench image work on this Docker;
#   - awf, rtk, rg, gh, uv and uvx run against the task image's libc;
#   - the harness plugin directory is readable.
# Usage: harness/bench/harbor/public/check-images.sh [list of bench.json] [task...]
# The tasks must be in Harbor's cache: harbor download terminal-bench/<task> --cache
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LIST="${1:-short}"
shift || true

command -v docker >/dev/null 2>&1 || { echo "check-images: docker is not on PATH" >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "check-images: node is not on PATH" >&2; exit 1; }

# The harness image of bench.json by default; BUNDLE picks another one.
BUNDLE="${BUNDLE:-$(node -p "JSON.stringify(require('$HERE/bench.json').arms).match(/opencode-harness-bench:[\w.-]+/)[0]")}"
docker image inspect "$BUNDLE" >/dev/null 2>&1 || { echo "check-images: missing $BUNDLE, run build.sh first, or tag an existing bench image with that version" >&2; exit 1; }

if [ "$#" -gt 0 ]; then
  tasks=("$@")
else
  mapfile -t tasks < <(node -e "for (const t of require('$HERE/bench.json').tasks['$LIST']) console.log(t.split('/').pop())")
fi

UV_IMAGE=ghcr.io/astral-sh/uv:0.9.5
docker image inspect "$UV_IMAGE" >/dev/null 2>&1 || docker pull -q "$UV_IMAGE" >/dev/null

mount() { printf -- '--mount type=image,source=%s,image-subpath=%s,target=%s,readonly' "${3:-$BUNDLE}" "$1" "$2"; }

# Some Docker Desktop and WSL setups hang the `docker start` HTTP call even
# though the container runs. Start in the background and poll the state; then
# run the check through docker exec, like verify-image.sh does.
start_container() {
  local cid="$1" status=""
  timeout 5 docker start "$cid" >/dev/null 2>&1 || true
  for _ in $(seq 1 100); do
    status="$(docker inspect -f '{{.State.Status}}' "$cid" 2>/dev/null || true)"
    [ "$status" = "running" ] && return 0
    [ "$status" = "exited" ] || [ "$status" = "dead" ] && break
    sleep 0.1
  done
  echo "container did not start (status ${status:-missing})"
  return 1
}

CHECK='set -eu
case ":$PATH:" in *:/usr/local/sbin:*) ;; *) echo "PATH lacks /usr/local/sbin: $PATH"; exit 2;; esac
for bin in /usr/local/sbin/awf /usr/local/sbin/rtk /usr/local/sbin/rg /usr/local/sbin/gh uv uvx; do "$bin" --version >/dev/null 2>&1 || { echo "$bin does not run"; exit 3; }; done
test -f /opt/opencode-harness/index.js || { echo "harness plugin missing"; exit 4; }
echo ok'

failed=0
for task in "${tasks[@]}"; do
  image="$(sed -n 's/^docker_image *= *"\(.*\)"/\1/p' "$HOME/.cache/harbor/tasks/packages/terminal-bench/$task"/*/task.toml 2>/dev/null | head -1)"
  if [ -z "$image" ]; then
    printf '%-32s not in the Harbor cache\n' "$task"; failed=1; continue
  fi
  docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image" >/dev/null
  # The bundle hides whatever the image keeps in /usr/local/sbin.
  if ! cid="$(docker create --entrypoint sleep "$image" 600 2>/dev/null)"; then
    printf '%-32s FAIL: could not create container from %s\n' "$task" "$image"; failed=1; continue
  fi
  if ! started="$(start_container "$cid")"; then
    docker rm -f "$cid" >/dev/null 2>&1 || true
    printf '%-32s FAIL: %s\n' "$task" "$started"; failed=1; continue
  fi
  hidden="$(docker exec "$cid" sh -c 'ls -A /usr/local/sbin 2>/dev/null | head -5; ls -d /usr/local/bin/uv /usr/local/bin/uvx 2>/dev/null' 2>/dev/null || true)"
  docker rm -f "$cid" >/dev/null 2>&1 || true
  if [ -n "$hidden" ]; then
    printf '%-32s the mounts would hide: %s\n' "$task" "$(echo "$hidden" | tr '\n' ' ')"; failed=1; continue
  fi
  # shellcheck disable=SC2046
  if ! cid="$(docker create --user root --entrypoint sleep \
      $(mount opt/opencode-harness /opt/opencode-harness) \
      $(mount opt/awf /opt/awf) \
      $(mount opt/harness-bin /usr/local/sbin) \
      $(mount uv /usr/local/bin/uv "$UV_IMAGE") \
      $(mount uvx /usr/local/bin/uvx "$UV_IMAGE") \
      "$image" 600 2>/dev/null)"; then
    printf '%-32s FAIL: could not create container with image mounts\n' "$task"; failed=1; continue
  fi
  if ! started="$(start_container "$cid")"; then
    docker rm -f "$cid" >/dev/null 2>&1 || true
    printf '%-32s FAIL: %s\n' "$task" "$started"; failed=1; continue
  fi
  if out="$(docker exec "$cid" sh -c "$CHECK" 2>&1)"; then
    rc=0
  else
    rc=$?
  fi
  docker rm -f "$cid" >/dev/null 2>&1 || true
  if [ "$rc" -eq 0 ]; then
    printf '%-32s ok\n' "$task"
  else
    printf '%-32s FAIL: %s\n' "$task" "$(echo "$out" | tail -1)"; failed=1
  fi
done

[ "$failed" -eq 0 ] && echo "check-images: all task images accept the bundle" || { echo "check-images: fix or drop the failing tasks before a run" >&2; exit 1; }
