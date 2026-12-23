#!/usr/bin/env bash
set -uo pipefail
mkdir -p /logs/verifier
python3 /tests/scenario.py verify rebase-two-conflicts | tee /logs/verifier/checks.json
if jq -e .pass /logs/verifier/checks.json >/dev/null; then echo 1; else echo 0; fi > /logs/verifier/reward.txt
