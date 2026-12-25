#!/usr/bin/env bash
# What Blender needs of the system, even without a window.
set -euo pipefail
for try in 1 2 3; do
  sudo apt-get -qq update && sudo apt-get -qq install -y libegl1 libgl1 libice6 libsm6 libxfixes3 libxi6 libxkbcommon0 libxrender1 > /dev/null && exit
  sleep 20
done
exit 1
