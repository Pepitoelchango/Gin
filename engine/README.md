# Gin engine

`vips.wasm` is the trimmed libvips WebAssembly engine distributed with Gin. `vips-es6.js` is its matching Emscripten/wasm-vips browser glue. Keep them together: mixing glue and WASM files from different builds is unsupported.

The build is based on wasm-vips tag `v0.0.20`, commit `43f66c1e5a2f1dba561bc1aec558cb79ebf0045e`, with the local configuration patch in `wasm-vips-trim.patch`. It keeps JPEG, PNG, WebP, EXIF and ICC support and omits codecs/helpers outside Gin's supported input/output scope, including TIFF, GIF, image quantization, UltraHDR, JPEG XL, AVIF/HEIF and SVG.

Current artifact hashes:

- `vips.wasm` SHA-256 `3a83a56959d6bcaefe52f4d255ca010298c8378e7961c14688a4a379ccd3dc4a`
- `vips-es6.js` SHA-256 `1b9b735ab83c78d1f043daae5f5d002d1aabcdeb5e79637b860b570e730f4408`

Rebuild from source with Docker:

```sh
scripts/build-engine.sh
```

The script clones the exact upstream commit, applies the patch, builds with the upstream reproducible Docker/Emscripten flow, copies the artifacts here and verifies their hashes. `versions.json` records the exact component versions produced by the build.
