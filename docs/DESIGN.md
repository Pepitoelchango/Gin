# Gin design

Gin is a TypeScript library for processing JPEG, PNG and WebP images inside the browser, without a server and without native compilers. The public API is chainable and inspired by Sharp, but the implementation is independent and uses a custom trimmed wasm-vips/libvips WebAssembly engine kept in `engine/`.

## Confirmed decisions

| Component | Fixed version | Use | Consulted source |
|---|---:|---|---|
| wasm-vips upstream build | 0.0.20 | Build system and browser glue for the WASM engine | Exact tag/commit documented in `engine/README.md` |
| bundled libvips | 8.19.0 | Image operations inside the trimmed engine | `engine/versions.json` |
| Vite | 8.4.6 | Development, build and demo | https://vite.dev/config/server-options.html |
| TypeScript | 7.1.2 | Strict typing | https://www.typescriptlang.org/ |
| Vitest | 5.1.2 | Unit tests | https://vitest.dev/guide/ |
| Playwright | 1.66.1 | Real browser tests | https://playwright.dev/docs/intro |
| sharp | 0.35.6 | Comparison and local test-image generation; development only | https://sharp.pixelplumbing.com/ |
| publint | 0.3.25 | Package artifact lint; development only | https://github.com/publint/publint |
| @arethetypeswrong/cli | 0.18.6 | Package type-resolution lint; development only | https://github.com/arethetypeswrong/arethetypeswrong.github.io |

The original versions were checked against npm and official documentation on 2026-12-26; the two package lint tools were checked on 2026-12-30. `package.json` records exact versions for the components above.

## Architecture

```mermaid
flowchart LR
  A[Page / application] -->|File, Blob, ArrayBuffer or Uint8Array| B[Gin API]
  B -->|transferable bytes| C[Web Worker pool]
  C -->|instantiate shared module| D[wasm-vips 0.0.20]
  D -->|vips.wasm| E[libvips 8.19.0]
  D -->|WASM pthreads| F[em-pthread workers]
  E -->|output Uint8Array + dimensions| C
  C -->|response| B
  B -->|Buffer or Blob| A
```

- The page never runs libvips on the main thread.
- The worker statically imports the engine through the `gin-engine` Vite alias to `engine/vips-es6.js`. Vite packages the matching JavaScript glue into the production worker asset and emits `engine/vips.wasm` as a separate physical asset. In development Vite prebundles the glue because WebKit was observed to reject the unbundled glue inside a pthread module graph under COEP.
- The main thread compiles `vips.wasm` once with `WebAssembly.compileStreaming` when the server provides `application/wasm`, falling back to `WebAssembly.compile` otherwise. The resulting `WebAssembly.Module` is cloned to each pool worker, which instantiates it through Emscripten's `instantiateWasm` hook.
- The worker pool is bounded by hardware concurrency and available device memory, with a maximum of four workers. Workers are recycled when their logical WASM heap reaches the device ceiling or they complete a bounded number of jobs; dirty idle workers are terminated after a device-dependent TTL, while at most one clean worker remains warm on desktop. Recycling is serialized. Desktop-class browsers overlap a warmed replacement with the final job where possible; Safari, Apple mobile devices and devices with at most 4 GB of reported memory terminate first, yield one macrotask and then create the replacement. This bounds the monotonic WASM heap cost. The current engine starts with a 256 MiB logical heap, so the heap trigger is growth beyond that initial size rather than the absolute value alone; libvips tracked-memory high water provides the device-specific signal (256 MiB desktop-class, 128 MiB constrained). Job-count limits are 60/30 and idle TTLs are 15/10 seconds.
- wasm-vips uses WebAssembly pthreads. Gin passes `mainScriptUrlOrBlob: globalThis.location.href` so pthreads load the same worker bundle instead of depending on an absolute path or helper file. The bundle does not register Gin's handler when `globalThis.name === 'em-pthread'`; in that mode it acts only as an Emscripten pthread.
- The output bytes are an independently sized copy before they are transferred back to the main thread. The main thread therefore never retains a view of the worker's non-transferable shared heap, so terminating a recycled worker can actually release that heap. Timeouts and cancellation use the same termination path.
- If an operation exceeds its timeout, its worker is terminated and recreated lazily on a later operation; the active promise rejects with `GIN_TIMEOUT`.
- Each recreated worker uses a different `gin-instance` URL parameter. WebKit was observed to block reuse of the exact URL of a terminated worker under COEP; the unique URL avoids that failure without changing the served code.
- If engine initialization fails, the rejected promise is discarded inside the worker. A new attempt loads wasm-vips again; the WASM failure test confirmed that the first error is clear and the second attempt processes correctly.
- The unused `vips-es6-*.js` backup glue chunk emitted during bundling is removed after bundling in both the demo output (`dist/assets`) and package output (`dist/lib/assets`). Browser tests verify that it is not requested.

## Relative paths and subpath hosting

The build uses `base: './'` in Vite. Generated HTML references `./assets/...`, not `/assets/...`. The worker URL is resolved with `new URL(workerEntryUrl, globalThis.location.href)`, and wasm-vips locates `vips.wasm` relative to the worker bundle itself.

The test `build served from a subpath processes a real image` serves `dist` from `/demo-subpath/`, processes the reference case and verifies that no requests were made to `/assets/...` at the server root. It passed in Chromium, Firefox and WebKit.

## Package build and declarations

Gin uses a normal Vite production build for the npm package artifact instead of Vite library mode. A Vite 8 library-mode prototype forced the multi-megabyte WASM binary into base64 inline data and produced several bundles of roughly 5 MB, so that mode is unsuitable for this engine. `vite.package.config.ts` therefore uses a single JavaScript input, `src/index.ts`, with `preserveEntrySignatures: 'strict'` and `output.entryFileNames = 'gin.js'`; it is otherwise the same browser-oriented build configuration: `base: './'`, the `gin-engine` alias, module workers and target `es2022`.

The package output layout is:

```text
dist/lib/gin.js
dist/lib/index.d.ts
dist/lib/gin.d.ts
dist/lib/errors.d.ts
dist/lib/messages.d.ts
dist/lib/resize.d.ts
dist/lib/assets/worker-<hash>.js
dist/lib/assets/vips-<hash>.wasm
dist/lib/vips/LICENSE.wasm-vips
dist/lib/vips/THIRD-PARTY-NOTICES.wasm-vips.md
```

`gin.js` remains small; the worker and WASM stay as physical sibling assets rather than inline data. Vite emits their references relative to `import.meta.url`, so direct static hosting works when the complete `dist/lib` directory is copied and the sibling `assets/` directory remains next to `gin.js`. The package E2E test imports `/lib/gin.js` from the production preview, processes a JPEG and compares the bytes exactly against sharp while checking that `/lib/assets/` worker/WASM requests occurred. A Vite 8 consumer prototype also copied/reworked those assets correctly during its own build. Other bundlers need equivalent support for the standard `import.meta.url` asset/worker pattern or must serve the static files unchanged.

`src/index.ts` is the only public source entrypoint. It reexports the default `gin` builder, `preheat`, `processImage`, `processBatch`, `GinError` and public API types. It deliberately does not export worker protocols or internal normalization helpers. Internal source imports use explicit `.js` extensions because emitted declarations must also resolve under `moduleResolution: nodenext`; TypeScript does not rewrite extensionless imports in declaration output.

`tsconfig.package.json` extends the strict project configuration with `declaration` and `emitDeclarationOnly`, uses `rootDir: 'src'` and writes declarations beside `gin.js` in `dist/lib`. The main `npm run build` order is deliberate: typecheck, demo build, package JavaScript build, then declarations. The package JavaScript build uses `emptyOutDir` for `dist/lib`, so declarations must be emitted after it rather than before it.

The package is ESM-only and browser-only. `package.json` points `main`, `module`, `types` and the root `exports` entry at the generated files, exposes `./package.json`, restricts packed files to `dist/lib`, `licenses` and `THIRD_PARTY_NOTICES.md` besides automatically included root files, marks `sideEffects: false` and keeps `private: true`. Keeping it private is intentional: publishing and the final public npm name/scope remain owner decisions. `npm run lint:package` runs `publint` plus `attw --pack . --profile esm-only` against the built artifact; both are development-only package lint dependencies.

## Browser isolation requirement

wasm-vips requires `SharedArrayBuffer`. The page and engine scripts must be served with:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

The demo also sends `Cross-Origin-Resource-Policy: same-origin` so scripts and workers are explicitly allowed under COEP. All three headers are configured in Vite's `server.headers` and `preview.headers`. At runtime Gin checks `crossOriginIsolated` and `SharedArrayBuffer`; if either is missing, it rejects with `GIN_NO_CROSS_ORIGIN_ISOLATED` before creating a worker.

## Content Security Policy

Gin does not use `eval` or `new Function`. This was checked in sources, the engine glue and compiled assets. Browsers nevertheless apply CSP to WebAssembly compilation/instantiation.

The minimum CSP verified for the demo is:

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

`unsafe-eval` is not needed for JavaScript. `wasm-unsafe-eval` is required in this combination of wasm-vips 0.0.20 and current browsers because initializing the WASM module invokes `WebAssembly.instantiate`/`compile` inside the worker. The strict-CSP processing test passed in Chromium, Firefox and WebKit.

If a page uses `script-src 'self'` without `wasm-unsafe-eval`, Chromium, Firefox and WebKit block initialization. Gin translates that case into an understandable error: it states that the browser blocked WebAssembly through CSP, that `script-src` must allow `'wasm-unsafe-eval'`, and that `'unsafe-eval'` is not needed for JavaScript. The dedicated CSP test checks that message.

This requirement does not activate PLAN B: it does not prevent V1 from working under documented conditions and does not require changing engines.

## Implemented public API

```ts
import { processImage } from 'gin';

const result = await processImage(input, {
  width: 900,
  height: 900,
  format: 'jpeg',
  quality: 82,
  limitInputPixels: 40_000_000,
  timeoutMs: 10_000,
  signal: abortController.signal,
  onProgress: ({ stage }) => updateUi(stage)
});
```

The simple function is the primary API for the common orient + reduce + encode path. It always applies EXIF orientation, uses `fit: inside` and defaults `withoutEnlargement` to `true`. The chainable builder is the advanced layer and implements the actual pipeline; `processImage()` only assembles that builder and does not duplicate engine logic.

```ts
const advanced = await gin(input)
  .rotate()
  .resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
  .jpeg({ quality: 82 })
  .toBuffer();
```

- Input: `File`, `Blob`, `ArrayBuffer` or `Uint8Array`. `Blob`/`File` are preferred because they cannot be detached. Byte inputs are copied by default; `transfer: true` explicitly detaches an `ArrayBuffer` or an exact whole-buffer `Uint8Array` backing buffer, while partial/shared-memory views remain copied for safety.
- `processImage(input, options)`: primary simple API covering orientation, optional inside resize, format/quality and safe input limits; returns `BlobResult`.
- Named `preheat({ holdMs, timeoutMs })`: explicitly compiles/loads the engine in one worker before the first image operation. It is opt-in rather than import-time work; the idle preheated worker is held for `holdMs` (30,000 ms by default) and then recycled normally. Applications choose when the memory cost is appropriate, commonly during idle page time.
- `metadata()`: returns format, width, height, page count and whether the image is animated.
- `validate()`: optional full-decode validation. It forces decoding through image statistics, includes all frames of multi-frame input, applies the pixel limit to total frame pixels, discards the results and returns the same metadata on success. It is not the default because it sacrifices lazy-load and memory advantages.
- `rotate()` with no arguments: applies EXIF orientation (`autorot` from libvips). `rotate(90)`, `rotate(180)` or `rotate(270)` adds one explicit clockwise right-angle rotation; other angles are rejected and a second explicit rotation is rejected. Automatic EXIF orientation is treated as the initial operation. The explicit angle can follow it, and its order relative to `resize()` is the order in which those methods were chained.
- `resize()`: accepts `width`, `height`, `fit: 'inside' | 'cover'`, optional cover `position`, `withoutEnlargement` and optional `kernel` (`lanczos3` default, `lanczos2`, `mks2013`, `mks2021`). `fit` remains `inside` by default. Kernel choice applies only when a final resize operation runs after any loader shortcut; it does not change target dimensions.
- `jpeg({ quality, optimizeCoding })`, `png({ compression, filter })` and `webp({ quality, effort })`. Encoder defaults remain unchanged when the new optional fields are omitted.
- `toBuffer()` and `toBlob()`: execute the chain and return bytes plus resulting width and height.
- `signal` cancels queued or active work. Aborting active work terminates its worker and the pool recreates capacity lazily.
- `onProgress` receives discrete stages: `queued`, `decoding`, `processing` and `encoding`. `processBatch(inputs, options)` starts at most the worker-pool width at a time, so input bytes are materialized lazily instead of copying a whole large batch up front. It reports completed items as `{ completed, total, index }`; the library does not invent a percentage inside a stage.
- Implemented defaults: `limitInputPixels: 40_000_000`, `timeoutMs: 10_000`, JPEG format, `fit: 'inside'` and `withoutEnlargement: false`.
- `limitInputPixels: false` explicitly disables the input pixel limit. `maxPixels` remains as a compatibility alias.
- `quality` is an integer from 1 to 100 for JPEG and WebP; PNG does not receive quality in this version. If quality is omitted, the libvips exporter default is used. JPEG `optimizeCoding` defaults to `true`; PNG `compression` accepts 0-9 and `filter` maps to the libpng filter bitmask; WebP `effort` accepts 0-6.

## Cover fit and crop position

`fit: 'cover'` preserves aspect ratio with the larger scale needed to cover both requested dimensions (`max` of the horizontal and vertical scales); with one dimension it uses that single scale. `withoutEnlargement` still caps the scale at 1. After resizing and any rotation that sharp's native pipeline would perform first, Gin clamps the requested crop rectangle to the available pixels and extracts it with the wasm-vips/libvips `extractArea` operation. A missing width or height resolves to the available dimension, so a one-dimensional cover resize normally has no crop.

The public `position` string is normalized in the main-thread API before posting to the worker. The numeric values deliberately match sharp/libvips: centre/center 0, top/north 1, right/east 2, bottom/south 3, left/west 4, right top/northeast 5, right bottom/southeast 6, left bottom/southwest 7 and left top/northwest 8. Invalid strings, including the dynamic `entropy` and `attention` strategies, are rejected; those strategy-based crops remain unavailable in this version.

Crop offsets reproduce sharp's `CalculateCrop`: center uses `floor((input - output + 1) / 2)` on the relevant axis, edge positions use `0` or `input - output`, and corners combine the two edge offsets. The crop is intentionally after the post-resize autorotation/explicit-rotation block because that is sharp's native order. Consequently `.rotate(90).resize({ width: 400, height: 300, fit: 'cover' })` and `.resize({ width: 400, height: 300, fit: 'cover' }).rotate(90)` are different pipelines; browser tests compare both byte-for-byte against sharp.

## Resize kernels and decode-time reduction

The four exposed kernels are the libvips kernels `lanczos3`, `lanczos2`, `mks2013` and `mks2021`. `lanczos3` remains the default because it is the established libvips default and changing it would alter existing output bytes. The public choice is intentionally explicit.

| Kernel | Design notes | Halo/ringing trade-off | Compressed-output effect |
|---|---|---|---|
| `lanczos3` | Three-lobe Lanczos, sharp traditional interpolation and unchanged default. | Negative lobes can overshoot at hard edges; visible halos are possible. The measured comparison corpus showed more overshoot than `mks2021`. | More retained detail and overshoot can increase encoded size. |
| `lanczos2` | Two-lobe Lanczos, softer than `lanczos3`. | Lower overshoot/halo risk than `lanczos3`, with lower sharpness. | Softer output often compresses smaller, though content and encoder settings dominate. |
| `mks2013` | Magic Kernel Sharp 2013, sharp and efficient, with slight built-in sharpening. | The Magic Kernel documentation describes less Gibbs ringing than `mks2021`, while the sharpening step can emphasize edge contrast. | Extra edge contrast/high-frequency content can increase encoded size. |
| `mks2021` | Magic Kernel Sharp 2021, spectrally flatter and without appreciable extra sharpening. | The Magic Kernel documentation describes more Gibbs ringing at sharp edges than `mks2013`; the Gin comparison corpus still showed less overshoot than `lanczos3`. | Neutral rendering can compress well, but there is no universal byte-size ordering. |

The kernel is not an encoder setting. It only changes the pixels supplied to the encoder. Compressed bytes therefore change only indirectly: ringing, sharpening and retained high-frequency detail are harder to compress than smooth or softened output. In the current documented verification case (`alpha-640x420.png` reduced to 200 × 131 and encoded as PNG compression 6), sizes were 71,798 bytes (`lanczos3`), 71,302 (`lanczos2`), 71,352 (`mks2013`) and 71,298 (`mks2021`). Those figures are evidence for that synthetic case only. The four outputs were byte-for-byte identical across Chromium, Firefox and WebKit in the verification run, matching the engine determinism already recorded in `COMPARISON.md`.

`kernel` applies only to the final `resize(scale, { vscale: scale, kernel })` operation. For strong reductions Gin first attempts a loader shortcut:

- JPEG: `jpegloadBuffer` with integer `shrink` 2, 4 or 8 when the requested uniform reduction reaches that factor. Following sharp, an exact integer reduction is lowered to the next smaller shrink factor to avoid known libjpeg rounding errors.
- WebP: `webploadBuffer` with the fractional decoder `scale`.
- PNG: no equivalent shortcut in this implementation.

After the shortcut, Gin recomputes the scale from the actual decoded dimensions. If those dimensions already match the requested output dimensions exactly, the residual scale is 1 and no final resize runs, so the kernel is bypassed. If any fractional or rounding residual remains, the final resize runs and the selected kernel applies. Enlargements do not use these reduction shortcuts. Inside and cover use the same uniform reduction for loader selection; cover crop coordinates are calculated only after the actual resized image dimensions are known, so no cover-specific shortcut is needed. The shortcut is disabled when an explicit rotation was chained before `resize()`, because performing decode-time reduction first would violate that operation order.

## Errors

Public errors use `GinError` with a stable `code`:

- `GIN_NO_CROSS_ORIGIN_ISOLATED`: isolation headers or support are missing.
- `GIN_INPUT_TYPE`: unsupported input or invalid parameters.
- `GIN_FORMAT`: unsupported or unrecognized format.
- `GIN_DECODE`: damaged or undecodable image.
- `GIN_PIXEL_LIMIT`: input exceeds the pixel limit.
- `GIN_TIMEOUT`: maximum time exhausted; the worker was terminated.
- `GIN_CANCELLED`: the operation was canceled through its `AbortSignal`; an active worker was terminated when necessary.
- `GIN_ENGINE`: internal engine or worker failure.

Validation and normal processing propagate pipeline errors with the same stable codes. Messages are understandable and do not expose paths or private data. WebAssembly exceptions whose `message` field arrives as an array are normalized to text before classification; thus a damaged JPEG produces `GIN_DECODE` instead of `[object WebAssembly.Exception]`. CSP blocks are translated to the exact requirement documented above.

## Processing pipeline

1. Convert input to `Uint8Array`; copy by default, or use the caller-owned exact backing buffer when `transfer: true` is explicit.
2. Transfer that byte buffer to a worker as a transferable. The transferred copy or explicitly donated buffer is detached, never the caller's original buffer in default mode.
3. Recognize JPEG, PNG and WebP by magic bytes before invoking libvips; declared MIME types are not trusted.
4. Load with `vips.Image.newFromBuffer` using `fail_on: 2`.
5. Read width, height and page count before materializing the image. Multi-frame input is processed through its first frame by default in this version.
6. Reject if `width * height` exceeds `limitInputPixels`, unless explicitly unlimited.
7. For strong reductions, reload JPEG with integer `shrink` or WebP with fractional `scale` when those loaders can usefully reduce decode work. JPEG exact integer reductions use the next smaller shrink factor, matching sharp's libjpeg rounding workaround. PNG has no equivalent fast path in this implementation. This shortcut is not used when an explicit rotation was chained before `resize()`.
8. Apply ICC conversion to sRGB for JPEG only when needed. sRGB inputs without a profile, or with a functionally equivalent sRGB profile, skip the transform.
9. Calculate one uniform scale: `min` of the axis scales for `fit: 'inside'` or `max` for `fit: 'cover'`; with `withoutEnlargement` the scale never exceeds `1`. When automatic orientation or a pre-resize right-angle rotation swaps axes, the scale uses the visually oriented dimensions. If decode-time reduction already produced exactly the requested dimensions, the scale is 1 and the kernel-specific final pass is skipped.
10. If an explicit rotation was chained before `resize()`, apply pending automatic EXIF orientation first and then the explicit `rot90`/`rot180`/`rot270` operation. This preserves chain order before resizing.
11. Run the residual resize when the scale is not 1.
12. If automatic EXIF orientation was requested and has not already been applied by the pre-resize path, apply `autorot()` after resizing. This preserves the historically verified Sharp-equivalent output for the common automatic-orientation pipeline.
13. If an explicit rotation was chained after `resize()`, apply its `rot90`/`rot180`/`rot270` operation after automatic orientation.
14. For `fit: 'cover'`, clamp the requested rectangle to the current pixels and extract it with `extractArea` using the normalized position. This crop is deliberately after step 13 to reproduce sharp's native pipeline order.
15. Export with `writeToBuffer('.jpg' | '.png' | '.webp', options)`; JPEG/WebP use `Q` because that is how the wasm-vips API exposes quality. Optional encoder controls map to `optimize_coding`, `compression`, `filter` and `effort` only when explicitly supplied, except that JPEG keeps the existing `optimize_coding: true` default.
16. Strip privacy metadata from all output formats. JPEG uses `keep: 0`; PNG/WebP use `keep: 8` so EXIF/XMP/IPTC/other metadata are removed while the ICC profile required for correct color is preserved.
17. Explicitly release intermediate images with `delete()` in reverse order.

The implementation uses uniform scale on both axes (`resize(scale, { vscale: scale })`). Historical comparison evidence is in `COMPARISON.md`; strong-reduction outputs intentionally changed when shrink-on-load was introduced.

## Compatibility and initial limits

- Engines documented by wasm-vips: Chrome/Edge 95+, Firefox 100+, Safari 16.4+, Node 17+.
- This version does not promise compatibility outside Chromium, Firefox and WebKit as tested with Playwright.
- HEIC, AVIF, JPEG XL, SVG, TIFF, GIF, text and filters remain out of scope; the custom trimmed engine omits out-of-scope codecs/helpers rather than shipping them unused.
- Download weight is measured from real generated files; current figures, including licenses copied to `dist`, are in the README.

## Distribution and license decisions

- Gin is not published on npm. The build prepares a private package artifact, but publication and the final npm name/scope require separate owner permission.
- Gin's own code uses Apache-2.0 with the generic holder `Gin contributors`, without personal data.
- `THIRD_PARTY_NOTICES.md` identifies name, version, authors/attribution, license, source and use of wasm-vips, libvips, sharp, package lint tools and the libraries bundled in the trimmed engine.
- `licenses/` preserves legal texts without modification. `npm run build` copies `LICENSE`, `THIRD_PARTY_NOTICES.md` and that directory to the demo `dist`; the Vite plugin generates an HTML index so the demo's "Licenses" link also works under a subpath. The npm package artifact includes those notices at the package root through `files`, while the library output keeps the wasm-vips-generated notices under `dist/lib/vips/`.
- The engine is a custom trimmed wasm-vips/libvips build kept in `engine/`; `scripts/build-engine.sh` documents and reproduces its exact upstream commit plus local build-configuration patch. The WASM remains a separate replaceable asset in both the demo output (`dist/assets`) and package output (`dist/lib/assets`).
- No Sharp code was copied; sharp remains limited to development, fixtures and comparisons.
- Temporary work state does not belong in the repository: it stays outside Git, for example in `.local/` or a local log.

## PLAN B recorded in advance

PLAN B will only be activated if a V1 function fails reproducibly in a required browser under documented conditions, if wasm-vips cannot fulfill a V1 function, or if a license prevents it. The minimal case, evidence, attempted alternatives and decision will be documented before changing engines. The documented `wasm-unsafe-eval` CSP requirement is not that class of blocker.
