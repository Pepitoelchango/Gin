> **Work in progress:** Gin is under active development. APIs, performance characteristics and documented results may change before the first stable release.

<div align="center">

# Gin

**Process JPEG, PNG and WebP images directly in the browser.**

![Apache-2.0 license](https://img.shields.io/badge/license-Apache--2.0-2457c5)
![Chromium, Firefox and WebKit verified](https://img.shields.io/badge/browsers-Chromium%20%C2%B7%20Firefox%20%C2%B7%20WebKit-2f8f5b)
![strict TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)

</div>

Gin grew out of a practical limitation: Sharp needs a server compatible with its native binaries, and some free or heavily restricted hosting environments cannot run them. Gin covers the basics — reading metadata, EXIF orientation, reduction and conversion — inside the user's browser, without a processing server or C compiler.

The chainable API is inspired by Sharp, but Gin is an independent, unofficial project. The engine is libvips compiled to WebAssembly through wasm-vips, executed in Web Workers so the page does not freeze.

![Real screenshot of the demo processing a test image from the repository](docs/demo-screenshot.png)

The screenshot shows the included demo using `e2e/fixtures/exif6-1200x800.jpg`: a 1200 × 800 image with EXIF orientation 6 converted to a 600 × 900 JPEG.

## What it does

1. Reads JPEG, PNG and WebP metadata.
2. Automatically applies EXIF orientation and can rotate explicitly by 90, 180 or 270 degrees.
3. Resizes with proportional `inside`, `outside`, crop-to-cover `cover`, canvas `contain` or independent-axis `fill`, optionally avoiding enlargement.
4. Preserves animated WebP frames, timing and loop metadata when exporting WebP.
5. Exports as JPEG, PNG or WebP.
6. Returns bytes or `Blob`, with logical frame dimensions for animated output.
7. Detects input types by magic bytes rather than declared MIME type.
8. Enforces a configurable input pixel limit, 40 MP by default.
9. Strips privacy metadata from output while preserving ICC when needed for correct color.
10. Processes in a bounded Web Worker pool with per-operation timeout and idle recycling.

`metadata()` reads format, logical frame dimensions, page count and animation state without necessarily validating the complete container or decoding every pixel. Animated WebP input exported as WebP preserves all frames by default; `animated: false` explicitly keeps only the first frame. Use `validate()` when an application needs an explicit full-decode check before continuing; it is optional because normal processing already reports decode errors and lazy loading is faster.

## Technologies

| Technology | Used for |
|---|---|
| TypeScript | Strictly typed API |
| wasm-vips | Build system and browser glue for the libvips WebAssembly engine |
| libvips | Image operations inside the trimmed engine |
| Web Workers | Keep processing off the main thread |
| Vite | Development, build and demo |
| Vitest | Unit tests |
| Playwright | Real tests in Chromium, Firefox and WebKit |
| sharp | Development only: generate fixtures and compare outputs in Node |
| @img/colour | Parse and normalize resize canvas colours before sending them to the worker |
| Biome | Development only: lint and formatting |
| publint / @arethetypeswrong/cli | Development only: npm package metadata and type-resolution lint |

## Installation and local use

Gin is prepared for npm as `@pepitoelchango/gin`, but publication is still pending owner action. Do not assume that `npm install @pepitoelchango/gin` works yet. The release process and remaining manual steps are documented in [`docs/RELEASING.md`](docs/RELEASING.md).

The verified way to use the repository today is to clone it and run the demo or tests:

```bash
git clone https://github.com/Pepitoelchango/Gin.git
cd Gin
npm install
npm run dev
```

To check the complete project:

```bash
npm run generate:fixtures
npm run lint
npm test
npm run test:e2e
```

`npm run test:e2e` installs Chromium, Firefox and WebKit binaries before compiling and running Playwright. On Linux, WebKit also needs system libraries. In a clean Debian/Ubuntu clone, run once:

```bash
npx playwright install-deps webkit
```

or install browsers and dependencies in one step documented by Playwright:

```bash
npx playwright install --with-deps chromium firefox webkit
```

## Package entrypoint and types

`npm run build` creates two outputs:

1. the demo/static application in `dist`, with runtime assets in `dist/assets`;
2. the ESM-only browser library in `dist/lib`, with `dist/lib/gin.js`, declarations such as `dist/lib/index.d.ts`, and runtime assets in `dist/lib/assets`.

`src/index.ts` is the public package entrypoint. It reexports the default `gin` builder, `preheat`, `processImage`, `processBatch`, `GinError` and the public API types; internal worker messages and normalization helpers are not exported. `package.json` is prepared as `@pepitoelchango/gin` and points `main`, `module`, `types` and the root `exports` entry at the generated files.

When `dist/lib` is served at `/lib` with its complete directory structure, the browser package can be imported directly:

```ts
const { processImage } = await import('/lib/gin.js');
```

That static-library path is exercised in Playwright and produces bytes identical to sharp in the verified JPEG case. A bundler consumer will be able to use the package root after the owner publishes `@pepitoelchango/gin`; publication is pending and not claimed here. A Vite 8 consumer prototype copied and rewrote the worker and WASM assets referenced from `gin.js`; other bundlers need equivalent asset/worker handling. Direct static hosting must keep the sibling `assets/` directory next to it.

The package is browser-only. It requires the same cross-origin isolation headers documented below because wasm-vips uses `SharedArrayBuffer`:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

After a build, `npm run lint:package` runs `publint` and `@arethetypeswrong/cli` against the package metadata and declarations. `npm pack --dry-run` shows the files that would be packed; this is a local inspection command, not publication. The manual staged-release workflow and owner bootstrap steps are documented in [`docs/RELEASING.md`](docs/RELEASING.md).

## Short example

This is the same pipeline used by the demo and executed by tests in real browsers:

```ts
import { processImage } from './gin';

const input = document.querySelector<HTMLInputElement>('#file');
const file = input?.files?.[0];
if (file) {
  const result = await processImage(file, {
    width: 900,
    height: 900,
    format: 'jpeg',
    quality: 82,
    timeoutMs: 15_000
  });

  console.log(result.width, result.height, result.data.type);
}
```

`processImage()` is the primary happy-path API: it applies EXIF orientation, scales inside the requested box without enlarging by default, encodes and returns a `Blob`. The chainable `gin(input)` builder remains available as the advanced API for metadata, explicit pipeline control and encoder tuning.

With the 1200 × 800 EXIF-6 image generated in this repository, the verified result is a **600 × 900** JPEG because output dimensions correspond to the visually oriented image.

Use `limitInputPixels` to change the input pixel limit, or `limitInputPixels: false` to disable it explicitly:

```ts
await gin(file, { limitInputPixels: 10_000_000 }).metadata();
```

Output raster pixels are limited separately by `limitOutputPixels` (40,000,000 by default). The output limit is checked before resize/embed work is realized and again before encoding. For animated WebP preserved as WebP it counts every output frame; first-frame output counts one frame. Because a cover crop happens after proportional resize, the pre-crop resize raster is also bounded. Use `limitOutputPixels: false` only for trusted inputs and intentional very large outputs:

```ts
await gin(file, { limitOutputPixels: 20_000_000 }).resize({ width: 3000, height: 3000 }).jpeg().toBuffer();
```

## Input ownership

`Blob` and `File` are the preferred inputs: they are immutable and cannot be detached. For `ArrayBuffer` and `Uint8Array`, Gin copies input bytes by default so the caller's buffer remains intact and reusable. Passing `transfer: true` explicitly transfers ownership when possible: an `ArrayBuffer` or a `Uint8Array` covering its entire backing `ArrayBuffer` is detached after dispatch. Partial views and shared-memory-backed views are still copied because transferring them would detach unrelated memory.

Measured copy cost for a 3.9 MB input in a metadata-only operation was about 1.9-3.7 ms across Chromium, Firefox and WebKit; for a 21 kB input it was about 0.02-0.06 ms. Use `transfer: true` only when the caller will not reuse the buffer.

`preheat()` is an explicit opt-in for applications that can predict image work. It compiles/loads the engine in a worker before the first image operation and keeps that idle worker available for 30 seconds by default:

```ts
import gin, { preheat } from './gin';

await preheat({ holdMs: 30_000 });
```

Calling it during idle page time can move engine startup cost away from the first image. Retaining a warm worker has a memory cost, so Gin does not do this automatically at import time.

## Animated WebP

Animation preservation is controlled by the `animated` constructor or `processImage()` option and defaults to `true`:

```ts
const animatedOutput = await gin(file).resize({ width: 320 }).webp().toBuffer();
const firstFrameOnly = await gin(file, { animated: false }).webp().toBuffer();
```

When the input is an animated WebP and the output format is WebP, Gin decodes the complete image as libvips' vertical frame strip, applies resize/crop/canvas/rotation frame-aware logic and writes all frames in their original temporal order. Frame delays and the loop count are preserved. JPEG and PNG outputs remain static first-frame images because those formats do not represent this animation; Gin does not write the vertical strip into those formats.

`metadata()`, `toBuffer()` and `toBlob()` report logical per-frame dimensions, not the total height of libvips' internal vertical strip. This intentionally differs from sharp's animated metadata/output dimension convention. In animated WebP-to-WebP mode, `limitInputPixels` counts `width * frameHeight * pages`; in first-frame mode it counts only the first frame. Memory use also scales with the total strip pixels. `validate()` already decodes all frames.

Right-angle rotations and verified EXIF auto-orientation are applied frame by frame so temporal order is preserved. Sharp rejects multi-page rotation, so animated rotation correctness is verified by dimensions, timing and frame order rather than byte equality with Sharp.

## Rotation

`rotate()` without an angle applies automatic EXIF orientation. `rotate(90)`, `rotate(180)` and `rotate(270)` rotate clockwise by that angle; other angles are outside this version. One explicit rotation is allowed per pipeline, and it can be combined with the initial automatic EXIF orientation:

```ts
await gin(file).rotate().rotate(90).jpeg({ quality: 82 }).toBlob();
```

Chain order matters between explicit rotation and resize. For a 1200 × 800 input, `.rotate(90).resize({ width: 320 })` produces 320 × 480, while `.resize({ width: 320 }).rotate(90)` produces 213 × 320. These cases are verified byte-for-byte against sharp in Chromium, Firefox and WebKit.

## Resize fit, crop and canvas

`resize()` keeps `fit: 'inside'` as its default, so existing pipelines are unchanged. When both width and height are present, the five geometric fits are:

| Fit | Behaviour | Final dimensions |
|---|---|---|
| `inside` | Preserve aspect ratio with the strongest reduction needed to fit inside both dimensions. | At most the requested rectangle; no crop or canvas. |
| `cover` | Preserve aspect ratio with the weakest reduction needed to cover both dimensions, then crop the excess. | Normally exactly the requested rectangle; smaller only when `withoutEnlargement` limits available pixels. |
| `contain` | Preserve aspect ratio like `inside`, then embed the result on the requested canvas. | Exactly the requested rectangle, including when `withoutEnlargement` leaves the image unscaled. |
| `fill` | Stretch width and height independently, ignoring input aspect ratio. | Exactly the requested width/height when both are present. |
| `outside` | Preserve aspect ratio with the weakest reduction, but do not crop. | At least the requested rectangle in both axes. |

For example, a 1200 × 800 input resized to 400 × 300 produces approximately 400 × 267 with `inside`, exactly 400 × 300 with `cover`, `contain` and `fill`, and 450 × 300 with `outside` (subject to integer pixel rounding).

With only one target dimension, every fit except `fill` preserves aspect ratio from that dimension. `fill` deliberately does not scale the unspecified axis: the same 1200 × 800 input with `{ width: 400, fit: 'fill' }` becomes 400 × 800, and with only `{ height: 300 }` it becomes 1200 × 300.

`position` applies to `cover` cropping and `contain` canvas placement. It defaults to `centre`; `center` is an exact alias. The CSS-like positions are `top`, `right top`, `right`, `right bottom`, `bottom`, `left bottom`, `left` and `left top`. The equivalent gravity names are `north`, `northeast`, `east`, `southeast`, `south`, `southwest`, `west` and `northwest`. The dynamic `entropy` and `attention` strategies use image content to choose the `cover` crop. They only affect `cover`: sharp accepts them with other fits without changing the result, and Gin follows that behaviour; with `contain` they use centred canvas placement because they are not geometric positions. When effective animated multipage WebP output is active and cropping is actually required, `entropy`/`attention` cover is rejected explicitly because smart cropping is not multipage-aware and sharp rejects that combination. An exact-size no-op cover target completes without smartcrop, matching sharp. First-frame output (`animated: false` or JPEG/PNG) can use smart cropping.

`background` applies to `contain` and defaults to opaque black. It accepts `{ r, g, b, alpha }` objects with alpha in the 0-1 range, CSS colour strings such as `'red'`, `'#10203080'` and `'rgba(20, 80, 160, 0.5)'`, parsed with `@img/colour` in the main thread before worker dispatch:

```ts
await gin(file)
  .resize({
    width: 400,
    height: 300,
    fit: 'contain',
    position: 'right top',
    background: { r: 20, g: 80, b: 160, alpha: 0.5 }
  })
  .png()
  .toBlob();
```

With `withoutEnlargement`, Gin never scales up. For `cover`, a smaller resulting image makes the crop clamp to the available pixels, so output dimensions can be smaller than requested. For `contain`, the unscaled image is still placed on the full requested canvas. Alpha-bearing images are premultiplied before resizing and unpremultiplied after rotation/crop/embed, matching sharp's interpolation semantics; translucent contain backgrounds therefore remain correct instead of darkening or fringing twice.

Crop/embed ordering follows sharp's native pipeline rather than intuitive chain order. If explicit rotation was chained before `resize()`, automatic orientation and that rotation happen physically before scaling. If explicit rotation was chained after `resize()`, scaling happens first, then rotation, and crop/embed still uses the original target afterward. Pending EXIF orientation swaps the target axes only for the resize calculation when the rotation is a 90/270-degree orientation; a post-resize explicit rotation never changes the resize calculation. These cases, including EXIF orientation with `fill`, are covered by byte-for-byte comparisons against sharp.

## Cancellation and progress

Pass an `AbortSignal` and an optional progress callback in the constructor options. Cancellation is checked before input reading, before queue dispatch and while a job is pending or active. Aborting active work terminates its worker; the bounded pool recreates a worker lazily for later operations. Discrete single-image stages are `queued`, `decoding`, `processing` and `encoding`:

```ts
const controller = new AbortController();
const resultPromise = gin(file, {
  signal: controller.signal,
  onProgress: ({ stage }) => console.log(stage)
}).resize({ width: 900 }).jpeg({ quality: 82 }).toBlob();

cancelButton.onclick = () => controller.abort();
```

Cancellation rejects with `GIN_CANCELLED`. `timeoutMs` is a total deadline for each public operation: it includes input materialization, initial engine download/compilation, queue waiting and active worker execution. Expiry before startup or while queued rejects without terminating a healthy worker; expiry while active terminates that worker so capacity can recover.

For batches, `processBatch(inputs, options)` runs independent `processImage` calls with bounded concurrency and reports each completed item as `{ completed, total, index }`; all items can share the same `AbortSignal`. After the first failure no new inputs are started, in-flight work receives cancellation, and the batch promise waits for those lanes to stop before rejecting with the first failure. Suggested UX thresholds: no indicator below 100 ms, immediate preview for 100 ms-1 s, batch progress after 3 s and a visible cancel control when work can exceed 10 s.

## Encoder options

Encoder speed/size options are explicit and defaults are unchanged. Selecting `jpeg()`, `png()` or `webp()` defines the complete encoder configuration for that final format, so options from a previously selected format do not remain active:

```ts
await gin(file).jpeg({ quality: 82, optimizeCoding: false }).toBlob();
await gin(file).png({ compression: 1, filter: 'all' }).toBlob();
await gin(file).webp({ quality: 82, effort: 2 }).toBlob();
```

- JPEG `optimizeCoding` defaults to `true`; `false` is faster but usually produces larger files.
- PNG `compression` is an integer from 0 to 9. Higher values are slower and usually smaller.
- PNG `filter` is `'none'`, `'sub'`, `'up'`, `'avg'`, `'paeth'` or `'all'`. `'all'` lets the encoder choose row filters and can substantially reduce size on suitable images.
- WebP `effort` is an integer from 0 to 6. Lower values are faster and usually larger; the default remains the encoder default.

## Resize kernels

`resize()` accepts an optional `kernel`: `'lanczos3'` (the unchanged default), `'lanczos2'`, `'mks2013'` or `'mks2021'`. The kernel changes resampling, not the target dimensions. It can indirectly change compressed byte size because sharpening, ringing and retained high-frequency detail affect how well JPEG, PNG or WebP encoders compress the result; format, quality and image content remain the dominant factors.

| Kernel | Reduction character | Halos and ringing | Compressed-output tendency |
|---|---|---|---|
| `lanczos3` | Sharp traditional default with three lobes. | Its negative lobes can overshoot around hard edges, so halos are possible; measured corpus output showed more overshoot than `mks2021`. | Preserved detail and overshoot can cost bytes; in the verified PNG case it was the largest kernel output. |
| `lanczos2` | Two-lobe Lanczos; softer than `lanczos3`. | Lower overshoot/halo risk than `lanczos3`, at the cost of some sharpness. | Softer output often compresses slightly smaller, but this is content-dependent. |
| `mks2013` | Magic Kernel Sharp 2013; sharp and computationally efficient, with slight built-in sharpening. | Gibbs ringing is restrained compared with `mks2021`, although the extra sharpening can emphasize edge contrast. | Sharpened high-frequency edges can increase compressed size; in the verified PNG case it was close to `lanczos2`. |
| `mks2021` | Magic Kernel Sharp 2021; spectrally flatter and avoids appreciable extra sharpening. | It can show more Gibbs ringing at sharp edges than `mks2013`, while the measured corpus showed less overshoot than `lanczos3`. | Neutral rendering can compress well; in the verified PNG case it was the smallest kernel output by four bytes. |

For the documented verification case (`alpha-640x420.png` reduced to 200 × 131 and encoded as PNG compression 6), the encoded sizes were 33,005 bytes for `lanczos3`, 32,838 for `lanczos2`, 32,734 for `mks2013` and 32,838 for `mks2021`. The equal `lanczos2`/`mks2021` lengths do not imply equal bytes. These numbers describe one synthetic image, not a universal ordering. Browser tests compare all four outputs byte-for-byte against sharp.

The kernel only affects the final resize operation. Decode-time reduction can legitimately bypass it. JPEG input may be reloaded with integer shrink factors 2, 4 or 8, and WebP input may be reloaded with a fractional decoder scale. When that decoder-produced image already has exactly the requested output dimensions, no final resize runs and the kernel has no effect. If a residual scale remains, the final resize runs and the selected kernel applies. PNG has no equivalent decode-time shortcut in this implementation, and enlargements never use these reduction shortcuts.

## Architecture

```mermaid
flowchart LR
  A[Page] -->|File, Blob, ArrayBuffer or Uint8Array| B[Gin API]
  B -->|transferable bytes| C[Web Worker pool]
  C --> D[wasm-vips]
  D --> E[libvips in WebAssembly]
  E -->|exported image| C
  C -->|bytes and dimensions| B
  B -->|Uint8Array or Blob| A
```

The main thread compiles the WASM module once and shares the compiled module with pool workers. Workers are bounded, recycled after bounded use or heap growth, terminated after idle time and recreated lazily. If an operation exceeds its timeout or its `AbortSignal` is aborted, its worker is terminated and the next operation uses a fresh worker.

## Features

| Function or capability | Status | Verification |
|---|---|---|
| `File` input | Available | Playwright in three browsers |
| `Blob` input | Available | Playwright in three browsers |
| `ArrayBuffer` input | Available | Playwright in three browsers |
| `Uint8Array` input | Available | Playwright in three browsers |
| JPEG | Available | Read and export tested |
| PNG | Available | Read, export and transparency tested |
| WebP | Available | Read and export tested |
| Animated WebP | Available | frame count/order, delays, loop, logical dimensions and WebP export verified; JPEG/PNG static first frame verified |
| `metadata()` | Available | format, width, height, pages and isAnimated |
| cancellation/progress | Available | AbortSignal, image stages and batch completed/total progress |
| input ownership | Available | copy by default, explicit transfer:true ownership transfer |
| resize kernels | Available | lanczos3 default plus lanczos2/mks2013/mks2021 options |
| `validate()` | Available | full decode success and damaged-input rejection verified |
| automatic EXIF `rotate()` | Available | EXIF 6 case verified |
| `rotate(90/180/270)` | Available | angles, chain order and EXIF combination verified byte-for-byte against sharp |
| `resize({ width, height })` | Available | dimensions verified |
| `fit: 'inside'` | Available | unchanged default fit |
| `fit: 'cover'` | Available | positions, aliases, rotation order and formats compared byte-for-byte against sharp |
| `fit: 'contain'` | Available | positions, backgrounds, alpha and rotation order compared byte-for-byte against sharp |
| `fit: 'fill'` | Available | independent axes, one-dimensional cases, EXIF/rotation and strong reduction compared byte-for-byte against sharp |
| `fit: 'outside'` | Available | proportional output and strong reduction compared byte-for-byte against sharp |
| `contain` background | Available | opaque/translucent object and CSS-string colours normalized and compared byte-for-byte |
| `withoutEnlargement` | Available | no-enlarge and enlarge-allowed verified |
| `jpeg({ quality, optimizeCoding })` | Available | quality 82 and coding option verified |
| `png({ compression, filter })` | Available | export, alpha, compression and filters verified |
| `webp({ quality, effort })` | Available | quality 82 and effort verified |
| `animated` option | Available | default all-frame WebP export and explicit first-frame mode verified |
| `toBuffer()` | Available | bytes and dimensions verified |
| `toBlob()` | Available | demo download verified |
| `processImage()` | Available | same output as advanced pipeline verified |
| Input pixel limit | Available | `GIN_PIXEL_LIMIT` and unlimited override verified |
| Magic-byte detection | Available | mislabeled MIME file verified |
| Metadata stripping | Available | EXIF/XMP/IPTC/orientation absence verified |
| Timeout | Available | `GIN_TIMEOUT` and worker recreation verified |
| `preheat()` | Available | engine initialization before first operation verified |
| Licenses in `dist` | Available | demo link verified under a subpath and package notices included |
| npm package artifact | Available | entrypoint, declarations, pack lint and static `/lib/gin.js` processing verified |
| `entropy`/`attention` crop | Available | JPEG, PNG-alpha, rotation/EXIF, non-cover behaviour and exact-size animated no-op compared byte-for-byte against sharp; rejected when animated multipage output really needs smartcrop |
| Rotation by arbitrary angle | Not available | outside current scope |
| HEIC / AVIF | Not available | outside current scope |
| JPEG XL | Not available | outside current scope |
| SVG | Not available | outside current scope |
| Animated GIF | Not available | outside current scope |
| Text, filters and composition | Not available | outside current scope |
| npm publication | Pending | package prepared as `@pepitoelchango/gin`; owner bootstrap/staged approval still required |

## Browsers, headers and CSP

Verified with Playwright in Chromium, Firefox and WebKit. wasm-vips uses `SharedArrayBuffer`, so the page must be served with cross-origin isolation:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

The demo also sends:

```http
Cross-Origin-Resource-Policy: same-origin
```

If the page uses Content Security Policy, the minimum policy verified for the demo is:

```http
default-src 'self';
script-src 'self' 'wasm-unsafe-eval';
worker-src 'self';
connect-src 'self';
img-src 'self' blob:;
style-src 'self';
object-src 'none';
base-uri 'none'
```

`wasm-unsafe-eval` is needed to compile/instantiate WebAssembly in the tested browsers. `unsafe-eval` is not needed for JavaScript: Gin does not use `eval` or `new Function`. If `wasm-unsafe-eval` is missing, Gin shows an error explaining the requirement.

For static hosting, serve `*.wasm` as `application/wasm`, enable Brotli or gzip compression where available, and use immutable caching for hashed assets. Correct `application/wasm` responses also enable streaming compilation in browsers that support it.

## Relative paths, licenses and hosting

The build uses relative paths (`base: './'`). The demo uses runtime assets in `dist/assets`; the packaged library uses a second copy in `dist/lib/assets`. Generated `dist/lib/gin.js` resolves its worker and WASM relative to its own module URL, so copying the complete `dist/lib` directory preserves that relationship under a subpath. The subpath test serves the demo `dist` under `/demo-subpath/`, and the package test imports `/lib/gin.js` and verifies that `/lib/assets/` worker/WASM files are requested.

`npm run build` copies into the demo `dist` root:

- `LICENSE`;
- `THIRD_PARTY_NOTICES.md`;
- the complete `licenses/` directory, with a generated HTML index.

The demo includes a visible **Licenses** link to `./licenses/`, also verified under a subpath. In the npm package artifact, `LICENSE`, `README.md`, `THIRD_PARTY_NOTICES.md`, the complete `licenses/` directory and the engine source/build correspondence inputs (`engine/README.md`, `engine/versions.json`, `engine/wasm-vips-trim.patch`, `scripts/build-engine.sh`) are selected at their repository paths; the generated wasm-vips notices also remain beside the library under `dist/lib/vips/`.

Applications that distribute Gin to end users are responsible for exposing these notices. The recommended approach is to copy the package `licenses/` directory or link prominently to `THIRD_PARTY_NOTICES.md` and the license index.

## Measured weight

The reproducible startup, compression, cache, preheat and memory audit is documented in [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md).

Measurement of the current `dist` build after including licenses. “Raw” is physical size; “gzip” is the sum of compressing each file individually at level 9 with neutral timestamps, used only as a deterministic reference. `dist` now contains both the demo and the packaged library, so the WASM engine and notices exist once in `dist/assets`/`dist/vips` and once in `dist/lib/assets`/`dist/lib/vips`; a user downloads only the output their application uses.

| Group | Raw | Reference gzip |
|---|---:|---:|
| Runtime engine (`vips.wasm` + Worker), per output | 4,047,222 bytes | 1,645,031 bytes |
| `licenses/` directory in the demo output | 267,975 bytes | 97,640 bytes |
| wasm-vips notices in `dist/vips/` or `dist/lib/vips/`, per output | 4,409 bytes | 1,321 bytes |
| Demo root license and notices | 20,929 bytes | 7,346 bytes |
| **All file contents in `dist`, demo plus library** | **8,434,319 bytes** | — |

The trimmed WASM engine dominates either runtime download at about 4.0 MB raw. Legal documentation adds size but is not part of the path required to process an image unless the user opens the link.

## Differences from Sharp

| Gin | Sharp |
|---|---|
| Runs in the browser | Runs primarily in Node |
| Uses libvips compiled to WebAssembly | Uses native libvips binaries |
| Needs neither a server nor a C compiler | Needs a compatible Node environment |
| Covers a small subset | Broad and mature API |
| Uses browser Web Workers | Does not use browser Web Workers |
| Independent and unofficial project | Original reference project |

In the verified reference case, Gin and sharp produced the same dimensions (**600 × 900**). Because JPEG is lossy, the test allows mean absolute error ≤ 2 and maximum per-channel difference ≤ 16; the observed values were mean error 0.033 and maximum 12. Strong-reduction defaults in the current branch intentionally use shrink-on-load, so byte equality is not claimed for every reduction case.

## Known limits

- Only JPEG, PNG and WebP are supported.
- `fit: 'inside'`, `cover`, `contain`, `fill` and `outside` are implemented. Dynamic `entropy` and `attention` apply only to `cover` and are rejected when animated multipage WebP output really needs smartcrop.
- Explicit rotation is limited to 90, 180 and 270 degrees clockwise; arbitrary angles are not implemented.
- The trimmed engine omits HEIF, AVIF, JPEG XL, SVG, TIFF, GIF and other out-of-scope codecs/helpers.
- The WASM binary dominates initial weight.
- EXIF orientations 5–8, progressive JPEG and interlaced PNG can require full-image memory because they break sequential streaming.
- Claimed compatibility is limited to what Playwright verified; unverified minimum versions are not declared.
- Client-side processing is not a security control. Any server receiving the file must independently validate type, dimensions, pixels and content.

## Replacing `vips.wasm`

`vips.wasm` remains separate from Gin's JavaScript. Gin distributes a trimmed custom engine in `engine/`; see [`engine/README.md`](engine/README.md) for exact hashes, build inputs and reproducibility. To replace it with another compatible build:

1. Build or obtain a matching `vips.wasm` and browser glue pair. The recommended method is `scripts/build-engine.sh`.
2. Replace both `engine/vips.wasm` and `engine/vips-es6.js` together; mixing glue and WASM files from different builds is unsupported.
3. Run `npm run build`; Vite will emit new demo and library assets at `dist/assets/vips-<hash>.wasm` and `dist/lib/assets/vips-<hash>.wasm`.
4. Run `npm test` and `npm run test:e2e` before using it.

A generated asset in either output can also be physically replaced in an existing build only when compatible with the already bundled glue. Rebuilding from `engine/` is the recommended reproducible method. More detail is in `THIRD_PARTY_NOTICES.md`.

## Credits and licenses

- **Gin**: original code under [Apache-2.0](LICENSE).
- **wasm-vips**: Kleis Auke Wolthuizen, MIT. [Project](https://github.com/kleisauke/wasm-vips).
- **libvips**: John Cupitt and contributors, LGPL. [Project](https://github.com/libvips/libvips).
- **sharp**: Lovell Fuller and contributors, Apache-2.0. Used only in development for comparisons and fixtures. [Project](https://github.com/lovell/sharp).
- The other libraries included in the WASM binary are identified with version, authors, license and source in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- The required complete texts are in [`licenses/`](licenses/), including LGPLv3 and GPLv3, and are copied to the build.
