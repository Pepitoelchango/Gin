#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK_DIR=${GIN_ENGINE_WORKDIR:-"$ROOT/.local/engine-build"}
TAG=v0.0.20
COMMIT=43f66c1e5a2f1dba561bc1aec558cb79ebf0045e
IMAGE=gin-wasm-vips-builder

mkdir -p "$WORK_DIR"
if [ ! -d "$WORK_DIR/.git" ]; then
  rm -rf "$WORK_DIR"
  git clone --depth 1 --branch "$TAG" https://github.com/kleisauke/wasm-vips.git "$WORK_DIR"
fi

cd "$WORK_DIR"
git fetch --depth 1 origin "$COMMIT"
git reset --hard "$COMMIT"
git clean -fdx
git apply "$ROOT/engine/wasm-vips-trim.patch"

(
  cd "$ROOT/engine/patches"
  sha256sum --check SHA256SUMS
)
rm -rf "$WORK_DIR/gin-patches"
mkdir -p "$WORK_DIR/gin-patches"
cp "$ROOT/engine/patches/"*.patch "$WORK_DIR/gin-patches/"

docker build -t "$IMAGE" .
docker run --rm -v "$WORK_DIR:/src" "$IMAGE" ./build.sh \
  --disable-uhdr --disable-jxl --disable-avif --disable-svg --disable-modules

install -m 0644 lib/vips.wasm "$ROOT/engine/vips.wasm"
install -m 0644 lib/vips-es6.js "$ROOT/engine/vips-es6.js"
install -m 0644 versions.json "$ROOT/engine/versions.json"

cd "$ROOT"
sha256sum --check <<'HASHES'
3a83a56959d6bcaefe52f4d255ca010298c8378e7961c14688a4a379ccd3dc4a  engine/vips.wasm
1b9b735ab83c78d1f043daae5f5d002d1aabcdeb5e79637b860b570e730f4408  engine/vips-es6.js
b980ce3aa30591307f477ace217f28346f7639633e5f6c4536db6b92ae9f301a  engine/versions.json
HASHES

echo "Engine rebuilt and verified in engine/."
