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
| libvips | 8.19.0 | John Cupitt and libvips contributors | LGPLv2.1-or-later upstream; the LGPLv3 option is exercised here | https://github.com/libvips/libvips | In `vips.wasm` |
| Emscripten | 7.0.1 | Emscripten authors | MIT / NCSA; wasm-vips declares MIT | https://github.com/emscripten-core/emscripten | WASM build/runtime |
| expat | 2.11.0 | Thai Open Source Software Center Ltd, Clark Cooper and Expat maintainers | MIT | https://github.com/libexpat/libexpat | In `vips.wasm` |
| glib | 2.91.0 | GNOME project and contributors | LGPLv2.1-or-later upstream; the LGPLv3 option is exercised here | https://gitlab.gnome.org/GNOME/glib | In `vips.wasm` |
| highway | 1.4.0 | Google and contributors | Apache-2.0 or BSD 3-Clause; wasm-vips declares BSD 3-Clause | https://github.com/google/highway | In `vips.wasm` |
| lcms | 2.20 | Marti Maria Saguer | MIT | https://github.com/mm2/Little-CMS | In `vips.wasm` |
| libexif | 0.6.26 | libexif project and contributors | LGPLv2.1-or-later upstream; the LGPLv3 option is exercised here | https://github.com/libexif/libexif | In `vips.wasm` |
| libffi | 3.8.2 | Anthony Green, Red Hat, Inc. and others | MIT | https://github.com/libffi/libffi | In `vips.wasm` |
| libpng | 1.6.59 | PNG Reference Library Authors, Cosmin Truta, Glenn Randers-Pehrson and contributors | libpng license | https://github.com/pnggroup/libpng | In `vips.wasm` |
| libwebp | 1.6.0 | Google Inc. | BSD 3-Clause / New BSD | https://chromium.googlesource.com/webm/libwebp | In `vips.wasm` |
| mozjpeg | 0826579 | Mozilla and mozjpeg/libjpeg-turbo contributors | zlib, IJG and BSD 3-Clause | https://github.com/mozilla/mozjpeg | In `vips.wasm` |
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
| glib LGPLv2.1+ upstream | `licenses/glib-LGPL-2.1-or-later.txt` |
| libexif LGPLv2.1+ upstream | `licenses/libexif-LGPL-2.1-or-later.txt` |
| libffi MIT | `licenses/libffi-MIT.txt` |
| highway Apache-2.0/BSD 3-Clause | `licenses/highway-Apache-BSD.txt` |
| lcms MIT | `licenses/lcms-MIT.txt` |
| mozjpeg zlib/IJG/BSD | `licenses/mozjpeg-licenses.md` |
| libpng | `licenses/libpng-license.txt` |
| libvips LGPLv2.1+ upstream | `licenses/libvips-LGPL-2.1-or-later.txt` |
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

The original licenses of glib, libexif and libvips are LGPLv2.1 or later. For the combination distributed in `vips.wasm`, the "or any later version" option is exercised as LGPLv3 for those components. This is the same licensing choice declared by wasm-vips and is why this repository includes both `licenses/LGPL-3.0.txt` and `licenses/GPL-3.0.txt`, in addition to the upstream LGPLv2.1 texts where applicable.

Gin does not modify libvips or wasm-vips source code. It uses a custom build configuration that omits codecs/helpers outside Gin's supported JPEG/PNG/WebP scope. The executable `vips.wasm` file remains separate from Gin's JavaScript, and Vite emits it as an individual hashed asset in each output: `dist/assets/vips-<hash>.wasm` for the demo and `dist/lib/assets/vips-<hash>.wasm` for the packaged browser library. This keeps the boundary between Gin's own code and the LGPL library visible. The matching generated browser glue is `engine/vips-es6.js`; do not mix it with a WASM file from another build.

The exact upstream reference for the distributed build inputs is wasm-vips tag `v0.0.20`, commit `43f66c1e5a2f1dba561bc1aec558cb79ebf0045e`:

- Source repository and reproducible build scripts: https://github.com/kleisauke/wasm-vips/tree/v0.0.20
- Docker build definition: https://github.com/kleisauke/wasm-vips/blob/v0.0.20/Dockerfile
- Build script and compilation flags: https://github.com/kleisauke/wasm-vips/blob/v0.0.20/build.sh
- Gin's exact build-configuration patch: `engine/wasm-vips-trim.patch`
- Gin's reproducible build entry point: `scripts/build-engine.sh`
- Component versions produced by the exact build: `engine/versions.json`
- libvips source: https://github.com/libvips/libvips/tree/v8.19.0
- glib source: https://gitlab.gnome.org/GNOME/glib/-/tree/2.91.0
- libexif source: https://github.com/libexif/libexif/tree/libexif-0_6_26-release

These references identify the corresponding source and the scripts/flags used for the exact distributed binary lineage. The npm package also carries `engine/README.md`, `engine/versions.json`, `engine/wasm-vips-trim.patch` and `scripts/build-engine.sh` as source/build correspondence inputs. Gin does not need to host source tarballs because upstream hosts them publicly. After the owner approves each npm release, the owner must create an immutable protected git tag for the exact approved commit as the public source-reference marker; the tag must not exist before approval and is not a publishing trigger.

To replace the binary with another compatible wasm-vips/libvips build:

1. Build or obtain a matching `vips.wasm` and browser glue pair. The recommended method for Gin's exact configuration is `scripts/build-engine.sh`.
2. Replace both `engine/vips.wasm` and `engine/vips-es6.js` together.
3. Run `npm run build`. Vite will emit a new `dist/assets/vips-<hash>.wasm` for the demo, a new `dist/lib/assets/vips-<hash>.wasm` for the library package and worker bundles using the matching glue.
4. Run `npm test` and `npm run test:e2e` before using it. Keep the license notices and document any version change.

As an emergency alternative in an already generated build, the `dist/assets/vips-<hash>.wasm` or `dist/lib/assets/vips-<hash>.wasm` asset can be physically replaced while keeping the same name only when the replacement is compatible with the already bundled glue. Rebuilding from `engine/` is the recommended reproducible method.

If code from a third-party project is copied or adapted in the future, its notices must be preserved and the changes must be marked. At the current stage, no Sharp or other third-party project code was copied into `src/`.
