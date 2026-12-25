#!/usr/bin/env bash
# figures.sh <tools> <folder>: every base and the record of the aids, three at a time. <tools> comes from blender.sh.
set -euo pipefail
export BLENDER_USER_RESOURCES="$1/profile" MPFB_ASSETS_DIR="$1/assets" tools="$1" out="$2"
mkdir -p "$out"
build() {
  local log; log="$(mktemp)"
  if "$tools/blender/blender" --background --python-exit-code 1 --python "$@" > "$log" 2>&1; then echo "$(date +%T) $*"; else cat "$log"; echo "failed: $*"; return 1; fi
}
export -f build
printf '%s\n' "blender/build_base.py -- --out $out --family "{female,male} "blender/build_child.py -- --out $out --age "{2,4,7,10,13} "blender/build_aids.py -- --out $out/aids" |
  xargs -P 3 -I{} bash -c 'build {}'
ls -l "$out"
