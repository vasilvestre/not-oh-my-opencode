#!/usr/bin/env bash
# Compiles the Blood sources to board.wasm and records which sources it came
# from. CI has no Blood compiler: it compares board.sum with the sources, so a
# change without a rebuild fails. Needs blood 0.0.22, clang 16+ with the wasm32
# target, and wasm-ld.
set -euo pipefail
cd "$(dirname "$0")"
blood check .
blood test
# Generic wasm: SIMD brings nothing here.
BLOOD_CPU=-mno-simd128 blood build board.call -o board.wasm --emit cdylib --target wasm32-unknown-unknown --opt z
chmod 644 board.wasm
node --input-type=module -e 'import { sourceSum } from "../board.mjs"; import fs from "node:fs"; fs.writeFileSync("board.sum", `${sourceSum()}\n`)'
