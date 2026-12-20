#!/usr/bin/env bash
# Runs the Harbor CLI. On hosts where the Docker Desktop `docker start` call
# hangs even though the container starts, this prepends docker-shim/ so
# `docker compose up` can return once the containers are running. It probes the
# start call with the built image and passes straight through when it works.
# Usage: ./harness/bench/harbor/run-harbor.sh run -c harness/bench/harbor/job-smoke.yaml
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
IMAGE="${IMAGE:-opencode-harness:local}"
REAL_DOCKER="${HARBOR_REAL_DOCKER:-$(command -v docker)}"
export HARBOR_REAL_DOCKER="$REAL_DOCKER"

probe=""
if probe="$("$REAL_DOCKER" create "$IMAGE" /usr/bin/true 2>/dev/null)"; then
  if timeout 5 "$REAL_DOCKER" start "$probe" >/dev/null 2>&1; then
    "$REAL_DOCKER" rm -f "$probe" >/dev/null 2>&1 || true
    exec harbor "$@"
  fi
  "$REAL_DOCKER" rm -f "$probe" >/dev/null 2>&1 || true
fi

export PATH="$HERE/docker-shim:$PATH"
exec harbor "$@"
