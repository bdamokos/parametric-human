#!/usr/bin/env bash
# blender.sh <folder>: Blender with MPFB and the MakeHuman assets, from their public places, each checked by its SHA-256.
set -euo pipefail
mkdir -p "$1"; cd "$1"

# fetch <SHA-256> <file> <URL>...: the first of the places that has the file as it should be.
fetch() {
  local sum=$1 file=$2 url; shift 2
  for url in "$@" "$@"; do
    curl -fsSL --retry 3 --retry-all-errors --connect-timeout 20 -o "$file" "$url" && sha256sum --check --quiet <<< "$sum  $file" && return
    echo "$url did not give $file" >&2
  done
  return 1
}
release=release/Blender5.2/blender-5.2.6-linux-x64.tar.xz
fetch cb46b4a3f2cb033e4a1813d024ca5b184bd8738194e5aca8e6d313cd8a4cde4e blender.tar.xz \
  "https://download.blender.org/$release" "https://ftp.nluug.nl/pub/graphics/blender/$release" "https://mirrors.dotsrc.org/blender/$release"
mpfb=c075b3e9b94b8e5556a5f03f4653602d02ea306de08126e8f55ed6dee28a2dad
fetch $mpfb mpfb.zip "https://extensions.blender.org/download/sha256:$mpfb/add-on-mpfb-v2.0.18.zip"
pack=asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip
fetch b542127a8e25547c7c29c19f2d1d2adb9a664c80396ecd694095dbc8028a0107 assets.zip \
  "https://files.makehumancommunity.org/$pack" "https://files2.makehumancommunity.org/$pack"

mkdir blender assets
tar -xf blender.tar.xz -C blender --strip-components=1
unzip -q assets.zip -d assets
BLENDER_USER_RESOURCES="$PWD/profile" blender/blender --command extension install-file --repo user_default --enable mpfb.zip
rm blender.tar.xz mpfb.zip assets.zip
