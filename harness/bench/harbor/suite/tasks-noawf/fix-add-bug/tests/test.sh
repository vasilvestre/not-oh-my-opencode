#!/usr/bin/env bash
# Restores the canonical tests and scores the task on node --test.
set -uo pipefail

mkdir -p /logs/verifier
cd /app

rm -rf /app/test
cp -a /tests/expected/test /app/test

node --test > /logs/verifier/test-stdout.txt 2>&1
rc=$?
cat /logs/verifier/test-stdout.txt

if [ "$rc" -eq 0 ]; then
  printf 'node --test: pass\n'
  printf '1\n' > /logs/verifier/reward.txt
else
  printf 'node --test: fail (exit %s)\n' "$rc"
  printf '0\n' > /logs/verifier/reward.txt
fi
exit 0
