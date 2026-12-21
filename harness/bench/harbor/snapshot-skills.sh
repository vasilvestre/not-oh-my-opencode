#!/usr/bin/env bash
# Copies the skills of a bench image to .skills/<version>/, the host path the
# public jobs inject for that version. Harbor injects skills from a host path,
# not from the image, so without this copy two versions in one run would both
# get the checkout's skills.
#
# Usage: harness/bench/harbor/snapshot-skills.sh <image> <version>
# build-bench.sh runs it after every build. Run it by hand to adopt an image
# built before version tags existed:
#   docker tag opencode-harness-bench:local opencode-harness-bench:0.2.5
#   harness/bench/harbor/snapshot-skills.sh opencode-harness-bench:0.2.5 0.2.5
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IMAGE="${1:?usage: snapshot-skills.sh <image> <version>}"
VERSION="${2:?usage: snapshot-skills.sh <image> <version>}"
case "$VERSION" in
  *[!A-Za-z0-9._-]*) echo "snapshot-skills.sh: bad version: $VERSION" >&2; exit 1 ;;
esac

docker image inspect "$IMAGE" >/dev/null 2>&1 || { echo "snapshot-skills.sh: missing image $IMAGE" >&2; exit 1; }

DIR="$HERE/.skills/$VERSION"
cid="$(docker create "$IMAGE")"
trap 'docker rm "$cid" >/dev/null 2>&1 || true' EXIT
rm -rf "$DIR.tmp"
mkdir -p "$DIR.tmp"
docker cp "$cid:/opt/opencode/skills/." "$DIR.tmp/" >/dev/null
count="$(find "$DIR.tmp" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')"
[ "$count" -gt 0 ] || { echo "snapshot-skills.sh: $IMAGE has no skills in /opt/opencode/skills" >&2; exit 1; }
rm -rf "$DIR"
mv "$DIR.tmp" "$DIR"
printf 'snapshot-skills.sh: %s skills of %s in %s\n' "$count" "$IMAGE" "$DIR"
