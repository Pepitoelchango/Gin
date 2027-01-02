# Third-party notices

Gin thanks the projects that make it possible. This file was prepared by reading the upstream license and notice files for wasm-vips 0.0.20, the `engine/versions.json` produced by Gin's exact custom engine build, and the published build scripts for that upstream tag.

This software is based in part on the work of the Independent JPEG Group.

- Gin original code: Apache-2.0, in `LICENSE`.
- wasm-vips 0.0.20: MIT, by Kleis Auke Wolthuizen. Source: https://github.com/kleisauke/wasm-vips
- sharp 0.35.6: Apache-2.0, by Lovell Fuller and contributors. Source: https://github.com/lovell/sharp
- libvips 8.19.0 inside the WASM binary: LGPL; the original text and compliance details are described below. Source: https://github.com/libvips/libvips

Gin does not copy or adapt Sharp code. Sharp is used only as a development dependency to generate Gin's own test images and compare results in Node. Gin's API is inspired by Sharp, but Gin is not Sharp, is not official and does not use its logo.

## Components bundled in the trimmed engine

`vips.wasm` is built from wasm-vips tag `v0.0.20` with the configuration patch in `engine/wasm-vips-trim.patch`. The exact component versions are those in `engine/versions.json`. Components omitted from the custom build are not distributed in Gin's engine.

| Component | Version | Authors / attribution | License | Source | Use in Gin |
|---|---:|---|---|---|---|
| wasm-vips | 0.0.20 | Kleis Auke Wolthuizen | MIT | https://github.com/kleisauke/wasm-vips | Build system and browser glue for the WASM engine |
| libvips | 8.19.0 | John Cupitt and libvips contributors | upstream evidence mixed: README LGPL-2.1-or-later; representative headers LGPL-2.0-or-later; the LGPLv3 option is exercised here | https://github.com/libvips/libvips | In `vips.wasm` |
| Emscripten | 7.0.1 | Emscripten authors | MIT / NCSA; wasm-vips declares MIT | https://github.com/emscripten-core/emscripten | WASM build/runtime |
| expat | 2.11.0 | Thai Open Source Software Center Ltd, Clark Cooper and Expat maintainers | MIT | https://github.com/libexpat/libexpat | In `vips.wasm` |
| glib | 2.91.0 | GNOME project and contributors | LGPL-2.1-or-later upstream grant; the LGPLv3 option is exercised here | https://gitlab.gnome.org/GNOME/glib | In `vips.wasm` |
| highway | 1.4.0 | Google and contributors | Apache-2.0 or BSD 3-Clause; wasm-vips declares BSD 3-Clause | https://github.com/google/highway | In `vips.wasm` |
| lcms | 2.20 | Marti Maria Saguer | MIT | https://github.com/mm2/Little-CMS | In `vips.wasm` |
| libexif | 0.6.26 | libexif project and contributors | LGPL-2.0-or-later upstream grant; the LGPLv3 option is exercised here | https://github.com/libexif/libexif | In `vips.wasm` |
| libffi | 3.8.2 | Anthony Green, Red Hat, Inc. and others | MIT | https://github.com/libffi/libffi | In `vips.wasm` |
| libpng | 1.6.59 | PNG Reference Library Authors, Cosmin Truta, Glenn Randers-Pehrson and contributors | libpng license | https://github.com/pnggroup/libpng | In `vips.wasm` |
| libwebp | 1.6.0 | Google Inc. | BSD 3-Clause / New BSD | https://chromium.googlesource.com/webm/libwebp | In `vips.wasm` |
| mozjpeg | 08265790774cd0714832c9e675522acbe5581437 | Mozilla and mozjpeg/libjpeg-turbo contributors | zlib, IJG and BSD 3-Clause | https://github.com/mozilla/mozjpeg | In `vips.wasm` |
| zlib-ng | 2.3.3 | Jean-loup Gailly, Mark Adler and zlib-ng authors | zlib | https://github.com/zlib-ng/zlib-ng | In `vips.wasm` |

## Development and bundled JavaScript dependencies

| Component | Version | Authors / attribution | License | Source | Use in Gin |
|---|---:|---|---|---|---|
| sharp | 0.35.6 | Lovell Fuller and contributors | Apache-2.0 | https://github.com/lovell/sharp | Development only: Gin-owned fixtures and Node comparison |
| @img/colour | 1.1.0 | Heather Arthur, Josh Junon, Maxime Thirouin, Dyma Ywanov and LitoMore | MIT | https://github.com/lovell/colour | Resize background parsing; its code is bundled into the distributed browser builds |
| @biomejs/biome | 2.6.12 | Biome Developers and Contributors | MIT OR Apache-2.0; the MIT option is included here | https://github.com/biomejs/biome | Development only: lint and formatting |
| ssim.js | 3.5.0 | Oscar Bartra and contributors | MIT | https://github.com/obartra/ssim | Development only: perceptual regression validation |
| publint | 0.3.25 | Bjorn Lu and publint contributors | MIT | https://github.com/publint/publint | Development only: npm package artifact lint |
| @arethetypeswrong/cli | 0.18.6 | Andrew Branch, ej-shafran and contributors | MIT | https://github.com/arethetypeswrong/arethetypeswrong.github.io | Development only: package type-resolution lint |

## Complete license texts

The complete texts read or copied from the indicated versions/sources are in `licenses/`. Inclusion of a text below is conservative notice preservation, not a claim that every corresponding component is distributed in Gin.

### License texts for components distributed in the engine or package

| License / project | File |
|---|---|
| Apache License 2.0 | `licenses/Apache-2.0.txt` |
| GNU GPL v3 | `licenses/GPL-3.0.txt` |
| GNU LGPL v3 | `licenses/LGPL-3.0.txt` |
| wasm-vips MIT | `licenses/wasm-vips-MIT.txt` |
| @img/colour MIT | `licenses/img-colour-MIT.md` |
| Emscripten MIT/NCSA | `licenses/emscripten-MIT-NCSA.txt` |
| expat MIT | `licenses/expat-MIT.txt` |
| glib LGPL-2.1-or-later upstream license text | `licenses/glib-LGPL-2.1-or-later.txt` |
| libexif LGPLv2.1 license text from upstream `COPYING`; the source grant is LGPL-2.0-or-later | `licenses/libexif-LGPL-2.1.txt` |
| libffi MIT | `licenses/libffi-MIT.txt` |
| highway Apache-2.0/BSD 3-Clause | `licenses/highway-Apache-BSD.txt` |
| lcms MIT | `licenses/lcms-MIT.txt` |
| mozjpeg zlib/IJG/BSD | `licenses/mozjpeg-licenses.md` |
| libpng | `licenses/libpng-license.txt` |
| libvips LGPLv2.1 license text from upstream `LICENSE`; project-level/file-header grant evidence differs as described below | `licenses/libvips-LGPL-2.1.txt` |
| libwebp BSD 3-Clause | `licenses/libwebp-BSD-3-Clause.txt` |
| zlib-ng zlib | `licenses/zlib-ng-zlib.txt` |

### License texts for development dependencies

These dependencies are used for tests, fixtures, comparisons, linting or package validation. They are not runtime dependencies of the browser package.

| License / project | File |
|---|---|
| sharp Apache-2.0 | `licenses/sharp-Apache-2.0.txt` |
| Biome MIT | `licenses/biome-MIT.txt` |
| ssim.js MIT | `licenses/ssimjs-MIT.txt` |
| publint MIT | `licenses/publint-MIT.txt` |
| @arethetypeswrong/cli MIT | `licenses/arethetypeswrong-cli-MIT.txt` |

### License texts retained only for upstream reference

The trimmed engine omits these components. Their license texts are retained conservatively as upstream reference material because they appeared in the wasm-vips dependency lineage; their presence here does not mean the corresponding component is distributed in Gin's engine.

| License / project | File |
|---|---|
| aom BSD 2-Clause | `licenses/aom-BSD-2-Clause.txt` |
| Alliance for Open Media Patent License 1.0 | `licenses/aom-patent-license-1.0.txt` |
| brotli MIT | `licenses/brotli-MIT.txt` |
| cgif MIT | `licenses/cgif-MIT.txt` |
| libheif LGPL/MIT | `licenses/libheif-LGPL-MIT.txt` |
| libimagequant BSD 2-Clause | `licenses/libimagequant-BSD-2-Clause.txt` |
| libjxl BSD 3-Clause | `licenses/libjxl-BSD-3-Clause.txt` |
| resvg MIT | `licenses/resvg-MIT.txt` |
| libtiff | `licenses/libtiff-license.md` |
| libultrahdr MIT/Apache-2.0 | `licenses/libultrahdr-MIT-Apache.txt` |
| libnsgif MIT | `licenses/libnsgif-MIT.txt` |

## LGPL, corresponding source and replaceable WASM file

The upstream grants are not identical: glib 2.91.0 uses LGPL-2.1-or-later, and license headers in representative libexif 0.6.26 source files use LGPL-2.0-or-later (for example `libexif/exif-data.c`). libvips 8.19.0 has explicit mixed evidence: its upstream `README.md` identifies LGPL-2.1-or-later, while license headers in representative source files such as `libvips/arithmetic/avg.c`, `libvips/iofuncs/image.c` and `libvips/include/vips/image.h` use LGPL version 2 or any later version. For the combination distributed in `vips.wasm`, the LGPLv3 option is exercised through the "any later version" clause of LGPLv2 or LGPLv2.1, exactly as described by the upstream wasm-vips notice; either formulation of the libvips evidence supports that clause. This is why this repository includes both `licenses/LGPL-3.0.txt` and `licenses/GPL-3.0.txt`. The LGPLv2.1 texts are also retained because glib uses that license version directly and because upstream libvips `LICENSE` and libexif `COPYING` contain the LGPLv2.1 text; their filenames identify the license-text version and do not resolve the project-level/file-header divergence by assertion.

Gin uses a custom trimmed build configuration that omits codecs/helpers outside Gin's supported JPEG/PNG/WebP scope. Gin does not author additional library source modifications. The upstream wasm-vips build does apply upstream patches to Emscripten, glib, libvips and libjpeg-turbo/mozjpeg; Gin vendors those exact patch inputs rather than hiding or reauthoring them. The executable `vips.wasm` remains separate from Gin's JavaScript, and Vite emits it as an individual hashed asset in each output: `dist/assets/vips-<hash>.wasm` for the demo and `dist/lib/assets/vips-<hash>.wasm` for the packaged browser library. This keeps the boundary between Gin's own code and the LGPL library visible. The matching generated browser glue is `engine/vips-es6.js`; do not mix it with a WASM file from another build.

The exact upstream reference for the distributed build inputs is wasm-vips tag `v0.0.20`, commit `43f66c1e5a2f1dba561bc1aec558cb79ebf0045e`:

- Source repository and reproducible build scripts: https://github.com/kleisauke/wasm-vips/tree/v0.0.20
- Docker build definition: https://github.com/kleisauke/wasm-vips/blob/v0.0.20/Dockerfile
- Build script and compilation flags: https://github.com/kleisauke/wasm-vips/blob/v0.0.20/build.sh
- Gin's exact build-configuration/input-pinning patch: `engine/wasm-vips-trim.patch`
- Gin's reproducible exact-build entry point: `scripts/build-engine.sh`
- Component versions produced by the exact build: `engine/versions.json`
- Exact matching browser glue: `engine/vips-es6.js`
- Vendored upstream patch inputs and hashes: `engine/patches/` and `engine/patches/SHA256SUMS`
- libvips source: https://github.com/libvips/libvips/tree/v8.19.0
- glib source: https://gitlab.gnome.org/GNOME/glib/-/tree/2.91.0
- libexif source: https://github.com/libexif/libexif/tree/libexif-0_6_26-release

The Docker base is pinned to `docker.io/emscripten/emsdk:7.0.1@sha256:73aece2e0ab748487945ad117b79fc4d277e9f656e54fc800a9b1a0a6562715b`; mozjpeg is identified by full commit `08265790774cd0714832c9e675522acbe5581437`. The four vendored patch inputs total 336,241 bytes uncompressed and are verified before copying into the build:

| Patch input | Immutable upstream identity | SHA-256 |
|---|---|---|
| `engine/patches/emscripten-7.0.1-wasm-vips.patch` | Emscripten 7.0.1 compared to `358c8a65362149953488886fd400d296ef949f71` | `ab849a4ce5eb8bca070a831d3d91683a90158f26d51ad6ef0a51a54b1488f841` |
| `engine/patches/glib-2.91.0-wasm-vips.patch` | glib 2.91.0 compared to `698eaba460e280b36282fdbe2903f83166ca7550` | `224b73ddd42190f80bf6420753cce2653b2226f700d490a03478adc5843a79ee` |
| `engine/patches/libvips-8.19.0-wasm-vips.patch` | libvips 8.19.0 compared to `017bc182b725b39ea082c7a5a425ead708f21f47` | `642ab6ef62b7d908b04ac5432047e73fa3635c0b7abbb84f77bd659f96a14b2b` |
| `engine/patches/libjpeg-turbo-a60fb467fc7601b008741d42e98268c8a7bcb5b4.patch` | Kleis Auke Wolthuizen's libjpeg-turbo commit `a60fb467fc7601b008741d42e98268c8a7bcb5b4` | `f0475206df39214377821faae087a2ee9eef58660f272bf0b4874c1783930cab` |

Those patch files contain commits or fragments of their respective upstream projects. Their embedded authorship is preserved, including patches by Kleis Auke Wolthuizen and at least one libvips patch by Ingvar Stepanyan. They remain subject to the corresponding upstream licenses already listed above: Emscripten MIT/NCSA, glib LGPL, libvips LGPL and mozjpeg/libjpeg-turbo zlib/IJG/BSD. Retaining the files is intentional traceability and notice preservation, not a claim that Gin owns or rewrote that work.

These references identify the corresponding source and the scripts/flags used for the exact distributed binary lineage. The npm package carries `engine/README.md`, `engine/versions.json`, `engine/vips-es6.js`, `engine/wasm-vips-trim.patch`, `engine/patches/` and `scripts/build-engine.sh` as source/build correspondence inputs. It does not duplicate `engine/vips.wasm` because the distributed `dist/lib/assets/vips-<hash>.wasm` is byte-identical to it. The package does **not** contain the complete TypeScript/browser source tree of Gin; the immutable public source reference is the approved protected Git tag for the exact release commit plus the public commit/PR history. After the owner approves each npm release, the owner must create that immutable protected tag; the tag must not exist before approval and is not a publishing trigger.

External availability is not fully under Gin's control. Vendoring removes the moving compare-patch dependency, and the Docker base is digest-pinned rather than a `latest` reference, but upstream source archives/repositories, mutable Docker Hub tags/objects, the dated Rust toolchain and network services can still disappear, change operational policy or become unreachable. This documentation is technical correspondence evidence, not legal advice or a professional license audit.

## Replacing the WASM engine

There are two distinct operations:

1. **Reproduce Gin's exact distributed trim build.** Run `scripts/build-engine.sh` from the exact Gin source commit. The script intentionally verifies strict hashes for the distributed `vips.wasm`, `vips-es6.js` and `versions.json`. A custom engine cannot pass this exact-trim verification.
2. **Substitute a custom compatible engine.** Obtain the immutable public Gin source at the approved release tag/commit, replace `engine/vips.wasm` and `engine/vips-es6.js` together with a matching compatible WASM+glue pair, run `npm run build`, then validate with unit and browser tests. The matching glue is required because production compiles a transformed/minified derivative of the glue into the worker bundle. Do not mix files from different builds.

The supported substitution path is source-level pair replacement followed by rebuild. An npm tarball consumer does not receive Gin's complete source tree, so substitution starts from the protected release tag/commit rather than from the npm package alone.

Physically replacing only a generated `dist/assets/vips-<hash>.wasm` or `dist/lib/assets/vips-<hash>.wasm` while keeping the same filename is only an emergency, non-reproducible mechanism. It can work only when the replacement WASM is compatible with the glue already bundled into the worker, and it does not update correspondence metadata, glue or source inputs. It is not the supported or recommended replacement method.

If code from a third-party project is copied or adapted in the future, its notices must be preserved and the changes must be marked. At the current stage, no Sharp code was copied into `src/`; the upstream patch artifacts vendored in `engine/patches/` are the deliberate exception documented above and are not represented as Gin-authored source.
