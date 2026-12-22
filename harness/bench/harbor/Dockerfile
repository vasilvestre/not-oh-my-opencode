FROM node:24-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    OPENCODE_FLAGS=todo \
    DOTS_HOME=/opt/opencode-dots \
    STATE_DIR=/tmp/awf-state \
    AWF_CONFIG_HOME=/opt/opencode-dots

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      bash \
      ca-certificates \
      coreutils \
      curl \
      git \
      jq \
      procps \
      python3 \
      ripgrep \
      sqlite3 \
      unzip \
 && rm -rf /var/lib/apt/lists/*

# OpenCode v2. Harbor discovers opencode2 first, then opencode.
# The npm package ships four Linux binaries; this image is glibc x86_64, so
# drop the unused musl and baseline variants and the npm cache in this layer.
RUN npm install -g @opencode/cli@2.6.3 \
 && if ! command -v opencode2 >/dev/null 2>&1 && command -v opencode >/dev/null 2>&1; then \
      ln -s "$(command -v opencode)" /usr/local/bin/opencode2; \
    fi \
 && rm -rf /usr/local/lib/node_modules/@opencode/cli/node_modules/@opencode/cli-linux-x64-baseline \
           /usr/local/lib/node_modules/@opencode/cli/node_modules/@opencode/cli-linux-x64-musl \
           /usr/local/lib/node_modules/@opencode/cli/node_modules/@opencode/cli-linux-x64-baseline-musl \
 && npm cache clean --force \
 && (command -v opencode2 >/dev/null 2>&1 && opencode2 --version || opencode --version)

# Full harness. The published packages supply shared dependencies; the local
# repository copies overwrite every plugin below.
COPY harness/package.json /opt/opencode-harness/package.json
RUN cd /opt/opencode-harness \
 && npm install --omit=dev --no-package-lock --no-audit --no-fund \
 && npm cache clean --force
COPY harness/index.js harness/README.md /opt/opencode-harness/
# COPY puts a source directory's contents into the destination, not the
# directory itself: each folder needs its own line, or the harness finds no
# instructions/ and no skills/ and its setup fails at run time.
COPY harness/instructions/ /opt/opencode-harness/instructions/
COPY harness/skills/ /opt/opencode-harness/skills/
COPY plugins/ /tmp/local-plugins/
RUN set -eu; \
    for dir in /tmp/local-plugins/opencode-*; do \
      [ -d "$dir" ] || continue; \
      name="$(basename "$dir")"; \
      dest="/opt/opencode-harness/node_modules/@vasilvestre/$name"; \
      rm -rf "$dest"; \
      cp -a "$dir" "$dest"; \
    done; \
    rm -rf /tmp/local-plugins

# Skills for Harbor's environment.skills_dir copy step.
COPY skills/ /opt/opencode/skills/

# Host binaries and the vasilvestre workflow pack.
COPY vendor/awf vendor/rtk vendor/gh /usr/local/bin/
RUN chmod +x /usr/local/bin/awf /usr/local/bin/rtk /usr/local/bin/gh

# The public suites mount /opt/harness-bin onto /usr/local/sbin of a task
# image they do not own (see public/README.md), so the harness tools ride along
# without changing the task's PATH. rg is here because opencode-shell-guard
# rewrites grep to rg.
RUN mkdir -p /opt/harness-bin \
 && cp /usr/local/bin/awf /usr/local/bin/rtk /usr/local/bin/gh "$(command -v rg)" /opt/harness-bin/
COPY vendor/awf-pack/ /opt/awf/workflow-packs/vasilvestre/
# awf looks in the current directory's .awf/workflow-packs first, then in its
# storage directory. Keep real copies in all three places because awf ignores
# symlinked pack directories, and Harbor overrides XDG_DATA_HOME at run time.
RUN mkdir -p /root/.local/share/awf/workflow-packs /app/.awf/workflow-packs \
 && cp -a /opt/awf/workflow-packs/vasilvestre /root/.local/share/awf/workflow-packs/vasilvestre \
 && cp -a /opt/awf/workflow-packs/vasilvestre /app/.awf/workflow-packs/vasilvestre \
 && mkdir -p /root/.config/awf \
 && ln -s /opt/opencode-dots/workflows /root/.config/awf/workflows

# DOTS_HOME: bin scripts, model presets and global workflows.
COPY vendor/opencode-dots/ /opt/opencode-dots/

WORKDIR /app
RUN mkdir -p /app /tmp/awf-state

# Deterministic build-time assertions. No model call.
RUN set -eu; \
    if command -v opencode2 >/dev/null 2>&1; then version="$(opencode2 --version)"; else version="$(opencode --version)"; fi; \
    echo "opencode: $version"; \
    printf '%s\n' "$version" | grep -Eq 'v?2\.[0-9]+\.[0-9]+'; \
    awf --version; \
    awf workflow list; \
    pack_workflows="$(find /opt/awf/workflow-packs/vasilvestre/workflows -type f \( -name '*.yaml' -o -name '*.yml' \) | wc -l)"; \
    test "$pack_workflows" -gt 0; \
    awf workflow list --format json | jq -e --argjson n "$pack_workflows" 'any(.[]; .name == "vasilvestre" and (.workflows | length) == $n)' >/dev/null; \
    awf workflow list --format json | jq -e 'any(.[]; .name == "(global)" and (.workflows | index("ask-pr")) != null and (.workflows | index("squash-pr")) != null)' >/dev/null; \
    test "$(find /opt/opencode/skills -mindepth 1 -maxdepth 1 -type d | wc -l)" -ge 1; \
    for skill in /opt/opencode/skills/*/; do test -f "$skill/SKILL.md"; done; \
    test -d /opt/opencode-harness/instructions; \
    test -n "$(find /opt/opencode-harness/skills -mindepth 2 -maxdepth 2 -name SKILL.md)"; \
    node --input-type=module -e "import fs from 'node:fs'; import('/opt/opencode-harness/index.js').then((m) => { if (m.loadSkills().length === 0) { console.error('harness loads no skill'); process.exit(1); } for (const id of m.DEFAULT_INSTRUCTIONS ?? []) { if (!fs.existsSync(m.INSTRUCTIONS_DIR + '/' + id + '.md')) { console.error('missing instruction ' + id); process.exit(1); } } })"; \
    node -e "const fs = require('fs'); const deps = Object.keys(JSON.parse(fs.readFileSync('/opt/opencode-harness/package.json', 'utf8')).dependencies).filter((n) => n.startsWith('@vasilvestre/opencode-') && n !== '@vasilvestre/opencode-plugin-kit'); import('/opt/opencode-harness/index.js').then((m) => { const n = Object.keys(m.registry).length; if (n === 0 || n !== deps.length) { console.error('registry has ' + n + ' plugins, package lists ' + deps.length); process.exit(1); } })"; \
    rtk --version; \
    gh --version | head -n 1; \
    for bin in awf rtk gh rg; do test -x "/opt/harness-bin/$bin"; done
