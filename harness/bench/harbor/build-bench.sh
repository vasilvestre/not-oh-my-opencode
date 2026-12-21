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
command -v sha256sum >/dev/null 2>&1 || die "sha256sum is not on PATH"
need_dir "$PACK_DIR"
need_file "$PACK_DIR/manifest.yaml"
need_dir "$PACK_DIR/workflows"
need_dir "$PACK_DIR/prompts"
docker image inspect "$BASE_IMAGE" >/dev/null 2>&1 || die "missing base image: $BASE_IMAGE"

label() {
  docker image inspect --format "{{ index .Config.Labels \"org.vasilvestre.harness.$2\" }}" "$1" 2>/dev/null | sed 's/<no value>//'
}

# The base image carries the harness version, commit and content from
# build.sh. The bench image adds the pack, so its content hash covers both.
VERSION="$(label "$BASE_IMAGE" version)"
COMMIT="$(label "$BASE_IMAGE" commit)"
BASE_CONTENT="$(label "$BASE_IMAGE" content)"
[ -n "$VERSION" ] && [ -n "$BASE_CONTENT" ] || die "$BASE_IMAGE has no harness labels; rebuild it with build.sh"
PACK_CONTENT="$(cd "$PACK_DIR" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -c1-16)"
CONTENT="$(printf '%s %s' "$BASE_CONTENT" "$PACK_CONTENT" | sha256sum | cut -c1-16)"
VERSION_IMAGE="${BENCH_IMAGE%:*}:$VERSION"

# A version tag names one harness. Reusing it for a different content would
# make two benchmark records with the same version measure different things.
if docker image inspect "$VERSION_IMAGE" >/dev/null 2>&1; then
  existing="$(label "$VERSION_IMAGE" content)"
  if [ "$existing" != "$CONTENT" ] && [ "${ALLOW_RETAG:-0}" != 1 ]; then
    die "$VERSION_IMAGE already holds content ${existing:-unlabelled}, this build is $CONTENT. Bump the version in harness/package.json, or set ALLOW_RETAG=1 to replace it."
  fi
fi

printf 'building %s and %s on %s from %s (content %s)\n' "$BENCH_IMAGE" "$VERSION_IMAGE" "$BASE_IMAGE" "$PACK_DIR" "$CONTENT"
docker build --file "$HERE/Dockerfile.bench" --build-arg BASE_IMAGE="$BASE_IMAGE" \
  --label "org.vasilvestre.harness.version=$VERSION" \
  --label "org.vasilvestre.harness.commit=$COMMIT" \
  --label "org.vasilvestre.harness.content=$CONTENT" \
  --tag "$BENCH_IMAGE" --tag "$VERSION_IMAGE" "$PACK_DIR"

"$HERE/snapshot-skills.sh" "$VERSION_IMAGE" "$VERSION"
