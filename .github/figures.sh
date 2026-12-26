#!/usr/bin/env bash
# figures.sh <tools> <folder> [adults|children|all] [low|standard|studio]: the bases, three at a time, and with `all` the aids as well. <tools> comes from blender.sh.
set -euo pipefail
export BLENDER_USER_RESOURCES="$1/profile" MPFB_ASSETS_DIR="$1/assets" tools="$1"
out="$2" which="${3:-adults}" quality="${4:-standard}"
mkdir -p "$out"
build() {
  local log; log="$(mktemp)"
  if "$tools/blender/blender" --background --python-exit-code 1 --python "$@" > "$log" 2>&1; then echo "$(date +%T) $*"; grep -E '^Built|left out' "$log" || true; else cat "$log"; echo "failed: $*"; return 1; fi
}
export -f build
{
  [ "$which" = children ] || printf '%s\n' "blender/build_base.py -- --out $out --quality $quality --family "{female,male}
  [ "$which" = adults ] || printf '%s\n' "blender/build_child.py -- --out $out --quality $quality --age "{2,4,7,10,13,{15,17}_{female,male}}
  [ "$which" = adults ] || echo "blender/build_baby.py -- --out $out --quality $quality"
  [ "$which" != all ] || echo "blender/build_aids.py -- --out $out/aids"
} | xargs -P 3 -I{} bash -c 'build {}'
ls -l "$out"
