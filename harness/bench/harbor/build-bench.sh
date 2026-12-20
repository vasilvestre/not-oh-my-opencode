#!/usr/bin/env bash
# Builds the derived image that adds the bench workflow pack to the full harness.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# build.sh tags the base with IMAGE, so read the same variable.
BASE_IMAGE="${IMAGE:-opencode-harness:local}"
BENCH_IMAGE="${BENCH_IMAGE:-opencode-harness-bench:local}"
PACK_DIR="$HERE/bench-pack"

die() {
  printf 'build-bench.sh: %s\n' "$*" >&2
  exit 1
}

need_file() {
  [ -f "$1" ] || die "missing file: $1"
}

need_dir() {
  [ -d "$1" ] || die "missing directory: $1"
}

command -v docker >/dev/null 2>&1 || die "docker is not on PATH"
need_dir "$PACK_DIR"
need_file "$PACK_DIR/manifest.yaml"
need_dir "$PACK_DIR/workflows"
need_dir "$PACK_DIR/prompts"
docker image inspect "$BASE_IMAGE" >/dev/null 2>&1 || die "missing base image: $BASE_IMAGE"

printf 'building %s on %s from %s\n' "$BENCH_IMAGE" "$BASE_IMAGE" "$PACK_DIR"
docker build --file "$HERE/Dockerfile.bench" --build-arg BASE_IMAGE="$BASE_IMAGE" --tag "$BENCH_IMAGE" "$PACK_DIR"
