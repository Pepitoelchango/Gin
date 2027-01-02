# Gin engine

`vips.wasm` is the trimmed libvips WebAssembly engine distributed with Gin. `vips-es6.js` is its matching Emscripten/wasm-vips browser glue. Keep them together: mixing glue and WASM files from different builds is unsupported.

The build is based on wasm-vips tag `v0.0.20`, commit `43f66c1e5a2f1dba561bc1aec558cb79ebf0045e`, with the local configuration and input-pinning patch in `wasm-vips-trim.patch`. It keeps JPEG, PNG, WebP, EXIF and ICC support and omits codecs/helpers outside Gin's supported input/output scope, including TIFF, GIF, image quantization, UltraHDR, JPEG XL, AVIF/HEIF and SVG.

Current artifact hashes:

- `vips.wasm` SHA-256 `3a83a56959d6bcaefe52f4d255ca010298c8378e7961c14688a4a379ccd3dc4a`
- `vips-es6.js` SHA-256 `1b9b735ab83c78d1f043daae5f5d002d1aabcdeb5e79637b860b570e730f4408`
- `versions.json` SHA-256 `b980ce3aa30591307f477ace217f28346f7639633e5f6c4536db6b92ae9f301a`

## Immutable build inputs

`wasm-vips-trim.patch` pins the Emscripten Docker base to `docker.io/emscripten/emsdk:7.0.1@sha256:73aece2e0ab748487945ad117b79fc4d277e9f656e54fc800a9b1a0a6562715b` and reports mozjpeg by full commit `08265790774cd0714832c9e675522acbe5581437`. Four upstream patch inputs are vendored byte-for-byte in `engine/patches/` so the custom engine build does not depend on moving compare URLs or external patch availability:

| File | Immutable upstream identity | SHA-256 |
|---|---|---|
| `emscripten-7.0.1-wasm-vips.patch` | Emscripten 7.0.1 compared to `358c8a65362149953488886fd400d296ef949f71` | `ab849a4ce5eb8bca070a831d3d91683a90158f26d51ad6ef0a51a54b1488f841` |
| `glib-2.91.0-wasm-vips.patch` | glib 2.91.0 compared to `698eaba460e280b36282fdbe2903f83166ca7550` | `224b73ddd42190f80bf6420753cce2653b2226f700d490a03478adc5843a79ee` |
| `libvips-8.19.0-wasm-vips.patch` | libvips 8.19.0 compared to `017bc182b725b39ea082c7a5a425ead708f21f47` | `642ab6ef62b7d908b04ac5432047e73fa3635c0b7abbb84f77bd659f96a14b2b` |
| `libjpeg-turbo-a60fb467fc7601b008741d42e98268c8a7bcb5b4.patch` | Kleis Auke Wolthuizen's libjpeg-turbo commit `a60fb467fc7601b008741d42e98268c8a7bcb5b4` | `f0475206df39214377821faae087a2ee9eef58660f272bf0b4874c1783930cab` |

These patch files contain upstream commits/fragments and their original authorship notices, including work by Kleis Auke Wolthuizen and a libvips commit by Ingvar Stepanyan. They remain governed by the upstream project licenses documented in `THIRD_PARTY_NOTICES.md`; `engine/patches/SHA256SUMS` is the verification manifest used before building.

## Reproducing the exact distributed trim build

```sh
scripts/build-engine.sh
```

The script clones the exact upstream wasm-vips commit, applies `wasm-vips-trim.patch`, verifies and copies the vendored patches, builds with the pinned Docker/Emscripten flow, copies the artifacts here and verifies the three strict output hashes above. It is intentionally strict for Gin's exact distributed trim build. A deliberately substituted custom compatible engine will have different hashes and cannot pass this exact-build verification; that is expected and is not proof that the custom engine is invalid.

`versions.json` records the exact component versions produced by the build. In the packaged library, `dist/lib/assets/vips-<hash>.wasm` is byte-identical to `engine/vips.wasm`, so the npm package does not duplicate the 4 MB WASM at the engine path. The exact 82 KB `engine/vips-es6.js` source glue is included in the npm package because production contains only a transformed/minified derivative inside the worker bundle.

Runtime asset treatment is different from source correspondence: production pthreads use the self-contained worker bundle, and there is no separate runtime `vips-es6` asset. In development the exact source glue may be loaded as a Blob for pthread bootstrap because of WebKit/COEP module-worker constraints. Do not copy `engine/vips-es6.js` into a production asset directory as a second engine implementation; replace or rebuild the matching pair as documented in `THIRD_PARTY_NOTICES.md`.

The npm package includes these source/build correspondence inputs, but not the complete TypeScript/browser source tree of Gin. The immutable public source reference for a release is the approved protected Git tag and its public commit/PR history.

## Substitution compatibility evidence

The supported custom-engine path was validated experimentally with the published upstream full `wasm-vips@0.0.20` pair rather than Gin's trimmed pair. In a disposable source checkout, `engine/vips.wasm` SHA-256 `a057b101e3f3796146fb7bcacb63903d3b42dc783d187deeaecdca2dfc9b4349` and `engine/vips-es6.js` SHA-256 `f3e8f9f9590550b44801436ca58b9683220229c077181d04e66a47f0a4f76b5c` were replaced together, `npm run build` passed and the Chromium package test passed. An independent consumer installing the substituted packed tarball also processed JPEG/PNG/WebP cases through bundled and static hosting paths. That experiment proves pair-plus-rebuild substitution can work; it does not make the full upstream engine part of Gin's distributed trim build, and custom engines still require their own validation and notices.
