#!/usr/bin/env bash
# Stage a minimal build context from this repository and the host tools, then
# build the image. Nothing is pushed. Host paths derive from $HOME.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../../.." && pwd)"
CTX="$HERE/.build-context"
IMAGE="${IMAGE:-opencode-harness:local}"

AWF_BIN="${AWF_BIN:-$HOME/.local/bin/awf}"
RTK_BIN="${RTK_BIN:-$HOME/.local/bin/rtk}"
GH_BIN="${GH_BIN:-/usr/bin/gh}"
AWF_PACK_DIR="${AWF_PACK_DIR:-$HOME/.local/share/awf/workflow-packs/vasilvestre}"
DOTS_HOME_SRC="${DOTS_HOME_SRC:-$HOME/projects/opencode-dots}"

die() {
  printf 'build.sh: %s\n' "$*" >&2
  exit 1
}

need_file() {
  [ -f "$1" ] || die "missing file: $1"
}

need_dir() {
  [ -d "$1" ] || die "missing directory: $1"
}

command -v docker >/dev/null 2>&1 || die "docker is not on PATH"
command -v rsync >/dev/null 2>&1 || die "rsync is not on PATH"

need_dir "$REPO_ROOT/harness"
need_file "$REPO_ROOT/harness/package.json"
need_file "$REPO_ROOT/harness/index.js"
need_file "$REPO_ROOT/harness/README.md"
need_dir "$REPO_ROOT/plugins"
need_dir "$REPO_ROOT/skills"
need_file "$AWF_BIN"
need_file "$RTK_BIN"
need_file "$GH_BIN"
need_dir "$AWF_PACK_DIR"
need_dir "$DOTS_HOME_SRC/bin"
need_file "$DOTS_HOME_SRC/model-presets.yaml"
need_dir "$DOTS_HOME_SRC/workflows"

rm -rf "$CTX"
mkdir -p "$CTX/harness" "$CTX/plugins" "$CTX/skills" "$CTX/vendor/awf-pack" "$CTX/vendor/opencode-dots"

printf 'staging harness\n'
rsync -a \
  "$REPO_ROOT/harness/package.json" \
  "$REPO_ROOT/harness/index.js" \
  "$REPO_ROOT/harness/README.md" \
  "$CTX/harness/"

printf 'staging plugins\n'
plugin_count=0
for src in "$REPO_ROOT"/plugins/opencode-*; do
  [ -d "$src" ] || continue
  name="$(basename "$src")"
  rsync -a \
    --exclude '.git' \
    --exclude '.github' \
    --exclude 'node_modules' \
    --exclude 'bench' \
    --exclude '*.tgz' \
    "$src/" "$CTX/plugins/$name/"
  plugin_count=$((plugin_count + 1))
done
[ "$plugin_count" -gt 0 ] || die "no plugins/opencode-* directories found"

printf 'staging skills\n'
skill_count=0
for src in "$REPO_ROOT"/skills/*; do
  [ -d "$src" ] || continue
  name="$(basename "$src")"
  rsync -a \
    --exclude '.git' \
    --exclude 'node_modules' \
    "$src/" "$CTX/skills/$name/"
  skill_count=$((skill_count + 1))
done
[ "$skill_count" -gt 0 ] || die "no skills directories found"

printf 'staging vendor binaries and packs\n'
cp "$AWF_BIN" "$CTX/vendor/awf"
cp "$RTK_BIN" "$CTX/vendor/rtk"
cp "$GH_BIN" "$CTX/vendor/gh"
chmod +x "$CTX/vendor/awf" "$CTX/vendor/rtk" "$CTX/vendor/gh"

rsync -a --exclude '.git' "$AWF_PACK_DIR/" "$CTX/vendor/awf-pack/"

# Copy only what DOTS_HOME needs, dereference symlinks, and never copy a dotenv.
rsync -aL --exclude '.git' --exclude '.env*' "$DOTS_HOME_SRC/bin/" "$CTX/vendor/opencode-dots/bin/"
rsync -a --exclude '.env*' "$DOTS_HOME_SRC/model-presets.yaml" "$CTX/vendor/opencode-dots/"
rsync -aL --exclude '.git' --exclude '.env*' "$DOTS_HOME_SRC/workflows/" "$CTX/vendor/opencode-dots/workflows/"

if find "$CTX" -type f -name '.env*' | grep -q .; then
  die "build context contains a .env file"
fi

printf 'building %s from %s\n' "$IMAGE" "$CTX"
docker build --file "$HERE/Dockerfile" --tag "$IMAGE" "$CTX"

printf 'building derived bench image\n'
"$HERE/build-bench.sh"
