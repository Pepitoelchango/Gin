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
3. Resizes with `fit: 'inside'` or crops with `fit: 'cover'`, optionally avoiding enlargement.
4. Exports as JPEG, PNG or WebP.
5. Returns bytes or `Blob`, with real dimensions.
6. Detects input types by magic bytes rather than declared MIME type.
7. Enforces a configurable input pixel limit, 40 MP by default.
8. Strips privacy metadata from output while preserving ICC when needed for correct color.
9. Processes in a bounded Web Worker pool with per-operation timeout and idle recycling.

`metadata()` reads format, dimensions, page count and animation state without necessarily validating the complete container or decoding every pixel. Processing uses the first frame of an animated image by default; `pages` and `isAnimated` let the application decide how to handle that input. Use `validate()` when an application needs an explicit full-decode check before continuing; it is optional because normal processing already reports decode errors and lazy loading is faster.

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
| Biome | Development only: lint and formatting |

## Installation and local use

Gin is not yet published on npm. The verified way to use it is to clone the repository and run the demo or tests:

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

## Input ownership

`Blob` and `File` are the preferred inputs: they are immutable and cannot be detached. For `ArrayBuffer` and `Uint8Array`, Gin copies input bytes by default so the caller's buffer remains intact and reusable. Passing `transfer: true` explicitly transfers ownership when possible: an `ArrayBuffer` or a `Uint8Array` covering its entire backing `ArrayBuffer` is detached after dispatch. Partial views and shared-memory-backed views are still copied because transferring them would detach unrelated memory.

Measured copy cost for a 3.9 MB input in a metadata-only operation was about 1.9-3.7 ms across Chromium, Firefox and WebKit; for a 21 kB input it was about 0.02-0.06 ms. Use `transfer: true` only when the caller will not reuse the buffer.

`preheat()` is an explicit opt-in for applications that can predict image work. It compiles/loads the engine in a worker before the first image operation and keeps that idle worker available for 30 seconds by default:

```ts
import gin, { preheat } from './gin';

await preheat({ holdMs: 30_000 });
```

Calling it during idle page time can move engine startup cost away from the first image. Retaining a warm worker has a memory cost, so Gin does not do this automatically at import time.

## Rotation

`rotate()` without an angle applies automatic EXIF orientation. `rotate(90)`, `rotate(180)` and `rotate(270)` rotate clockwise by that angle; other angles are outside this version. One explicit rotation is allowed per pipeline, and it can be combined with the initial automatic EXIF orientation:

```ts
await gin(file).rotate().rotate(90).jpeg({ quality: 82 }).toBlob();
```

Chain order matters between explicit rotation and resize. For a 1200 × 800 input, `.rotate(90).resize({ width: 320 })` produces 320 × 480, while `.resize({ width: 320 }).rotate(90)` produces 213 × 320. These cases are verified byte-for-byte against sharp in Chromium, Firefox and WebKit.

## Resize fit and cover crop

`resize()` keeps `fit: 'inside'` as its default, so existing pipelines are unchanged. `fit: 'cover'` preserves aspect ratio with the larger scale needed to cover the requested width and height, then crops the excess pixels:

```ts
await gin(file)
  .resize({ width: 400, height: 300, fit: 'cover', position: 'right top' })
  .jpeg({ quality: 82 })
  .toBlob();
```

`position` defaults to `centre`; `center` is an exact alias. The CSS-like positions are `top`, `right top`, `right`, `right bottom`, `bottom`, `left bottom`, `left` and `left top`. The equivalent gravity names are `north`, `northeast`, `east`, `southeast`, `south`, `southwest`, `west` and `northwest`. Dynamic `entropy` and `attention` crops are not available in this version.

With only one target dimension, cover scales from that dimension and the other dimension remains proportional. With `withoutEnlargement`, the scale never exceeds 1; if the resulting image is smaller than the requested cover rectangle, the crop is clamped to the available pixels, so output dimensions can be smaller than requested.

Cover cropping follows the same operation order observed in sharp. If explicit rotation was chained before `resize()`, rotation happens before scaling and cropping. If it was chained after `resize()`, scaling happens first, then rotation, and the cover crop still uses the original target afterward. For a 1200 × 800 input and a 400 × 300 cover target, `.rotate(90).resize(...)` produces 400 × 300, while `.resize(...).rotate(90)` produces 300 × 300. These cases are covered by byte-for-byte comparisons against sharp.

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

Cancellation rejects with `GIN_CANCELLED`. For batches, `processBatch(inputs, options)` runs independent `processImage` calls with bounded concurrency and reports each completed item as `{ completed, total, index }`; all items can share the same `AbortSignal`. Suggested UX thresholds: no indicator below 100 ms, immediate preview for 100 ms-1 s, batch progress after 3 s and a visible cancel control when work can exceed 10 s.

## Encoder options

Encoder speed/size options are explicit and defaults are unchanged:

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

For the documented verification case (`alpha-640x420.png` reduced to 200 × 131 and encoded as PNG compression 6), the encoded sizes were 71,798 bytes for `lanczos3`, 71,302 for `lanczos2`, 71,352 for `mks2013` and 71,298 for `mks2021`. These numbers describe one synthetic image, not a universal ordering. Each of those four outputs was byte-for-byte identical in Chromium, Firefox and WebKit in the verification run.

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
| `withoutEnlargement` | Available | no-enlarge and enlarge-allowed verified |
| `jpeg({ quality, optimizeCoding })` | Available | quality 82 and coding option verified |
| `png({ compression, filter })` | Available | export, alpha, compression and filters verified |
| `webp({ quality, effort })` | Available | quality 82 and effort verified |
| `toBuffer()` | Available | bytes and dimensions verified |
| `toBlob()` | Available | demo download verified |
| `processImage()` | Available | same output as advanced pipeline verified |
| Input pixel limit | Available | `GIN_PIXEL_LIMIT` and unlimited override verified |
| Magic-byte detection | Available | mislabeled MIME file verified |
| Metadata stripping | Available | EXIF/XMP/IPTC/orientation absence verified |
| Timeout | Available | `GIN_TIMEOUT` and worker recreation verified |
| `preheat()` | Available | engine initialization before first operation verified |
| Licenses in `dist` | Available | link verified under a subpath |
| `fit` other than `inside`/`cover` | Not available | outside current scope |
| `entropy`/`attention` crop | Not available | outside current scope |
| Rotation by arbitrary angle | Not available | outside current scope |
| HEIC / AVIF | Not available | outside current scope |
| JPEG XL | Not available | outside current scope |
| SVG | Not available | outside current scope |
| Animated GIF | Not available | outside current scope |
| Text, filters and composition | Not available | outside current scope |
| npm publication | Not available | not part of this version |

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

The build uses relative paths (`base: './'`). The subpath test serves `dist` under `/demo-subpath/`, processes a real image and verifies that assets are not requested from `/assets/` at the server root.

`npm run build` copies into `dist`:

- `LICENSE`;
- `THIRD_PARTY_NOTICES.md`;
- the complete `licenses/` directory, with a generated HTML index.

The demo includes a visible **Licenses** link to `./licenses/`, also verified under a subpath.

Applications that distribute Gin to end users are responsible for exposing these notices. The recommended approach is to copy the generated `licenses/` directory or link prominently to `THIRD_PARTY_NOTICES.md` and the license index.

## Measured weight

Measurement of the current `dist` build after including licenses. “Raw” is physical size; “gzip” is the sum of compressing each file individually at level 9 with neutral timestamps, used only as a deterministic reference.

| Group | Raw | Reference gzip |
|---|---:|---:|
| Runtime engine (`vips.wasm` + Worker) | 4,046,296 bytes | 1,644,702 bytes |
| `licenses/` directory | 265,673 bytes | 96,317 bytes |
| wasm-vips notices already included in `public/vips/` | 4,409 bytes | 1,321 bytes |
| Root license and notices | 20,260 bytes | 7,165 bytes |
| **All file contents in `dist`** | **4,355,703 bytes** | — |

The trimmed WASM engine dominates the initial download at about 4.0 MB raw. Legal documentation adds size but is not part of the path required to process an image unless the user opens the link.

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
- Only `fit: 'inside'` and `fit: 'cover'` are implemented; `contain`, `fill`, `outside`, `entropy` and `attention` are not available.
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
3. Run `npm run build`; Vite will emit a new `dist/assets/vips-<hash>.wasm`.
4. Run `npm test` and `npm run test:e2e` before using it.

The generated asset can also be physically replaced in an existing build only when compatible with the already bundled glue. Rebuilding from `engine/` is the recommended reproducible method. More detail is in `THIRD_PARTY_NOTICES.md`.

## Credits and licenses

- **Gin**: original code under [Apache-2.0](LICENSE).
- **wasm-vips**: Kleis Auke Wolthuizen, MIT. [Project](https://github.com/kleisauke/wasm-vips).
- **libvips**: John Cupitt and contributors, LGPL. [Project](https://github.com/libvips/libvips).
- **sharp**: Lovell Fuller and contributors, Apache-2.0. Used only in development for comparisons and fixtures. [Project](https://github.com/lovell/sharp).
- The other libraries included in the WASM binary are identified with version, authors, license and source in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- The required complete texts are in [`licenses/`](licenses/), including LGPLv3 and GPLv3, and are copied to the build.
