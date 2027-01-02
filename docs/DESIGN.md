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
| @img/colour | 1.1.0 | Resize background colour parsing; bundled into browser builds | https://github.com/lovell/colour |
| publint | 0.3.25 | Package artifact lint; development only | https://github.com/publint/publint |
| @arethetypeswrong/cli | 0.18.6 | Package type-resolution lint; development only | https://github.com/arethetypeswrong/arethetypeswrong.github.io |

The original versions were checked against npm and official documentation on 2026-12-26; the two package lint tools and `@img/colour` were checked on 2026-12-30. `package.json` records exact versions for the components above.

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
- The worker statically imports the engine through the `gin-engine` Vite alias to `engine/vips-es6.js`. Vite packages the matching JavaScript glue into the production worker asset and emits `engine/vips.wasm` as a separate physical asset. In development Vite keeps both the engine and the worker's `gin-output-limit` helper in its dependency cache; prebundling the helper keeps replacement application workers from depending on an extra non-prebundled static module import that WebKit can reject under COEP.
- The main thread compiles `vips.wasm` once with `WebAssembly.compileStreaming` when the server provides `application/wasm`, falling back to `WebAssembly.compile` otherwise. The resulting `WebAssembly.Module` is cloned to each pool worker, which instantiates it through Emscripten's `instantiateWasm` hook.
- The worker pool is bounded by hardware concurrency and available device memory, with a maximum of four workers. Workers are recycled when their logical WASM heap reaches the device ceiling or they complete a bounded number of jobs; dirty idle workers are terminated after a device-dependent TTL, while at most one clean worker remains warm on desktop. Recycling is serialized. Desktop-class browsers overlap a warmed replacement with the final job where possible; Safari, Apple mobile devices and devices with at most 4 GB of reported memory terminate first, yield one macrotask and then create the replacement. This bounds the monotonic WASM heap cost. The current engine starts with a 256 MiB logical heap, so the heap trigger is growth beyond that initial size rather than the absolute value alone; libvips tracked-memory high water provides the device-specific signal (256 MiB desktop-class, 128 MiB constrained). Job-count limits are 60/30 and idle TTLs are 15/10 seconds.
- wasm-vips uses WebAssembly pthreads. In development Gin passes the physical self-contained engine glue URL as `mainScriptUrlOrBlob` instead of reloading Gin's application worker inside each pthread. This avoids Vite's development module-worker graph, whose static imports WebKit can reject in nested workers under COEP. In production Gin intentionally leaves `mainScriptUrlOrBlob` unset: Emscripten's own fallback then spawns the hashed `vips-es6` glue asset emitted by Vite. That asset is therefore required, not unused. The glue does not register Gin's handler when `globalThis.name === 'em-pthread'`; in that mode it acts only as an Emscripten pthread.
- The output bytes are an independently sized copy before they are transferred back to the main thread. The main thread therefore never retains a view of the worker's non-transferable shared heap, so terminating a recycled worker can actually release that heap. Timeouts and cancellation use the same termination path.
- If an operation exceeds its timeout, its worker is terminated and recreated lazily on a later operation; the active promise rejects with `GIN_TIMEOUT`.
- Each recreated worker uses a different `gin-instance` URL parameter. WebKit was observed to block reuse of the exact URL of a terminated worker under COEP; the unique URL avoids that failure without changing the served code.
- If engine initialization fails, the rejected promise is discarded inside the worker. A new attempt loads wasm-vips again; the WASM failure test confirmed that the first error is clear and the second attempt processes correctly.
- The production `vips-es6-<hash>.js` asset is the transformed glue artifact referenced by Emscripten's fallback pthread path in both demo output (`dist/assets`) and package output (`dist/lib/assets`). Keeping this single derived asset avoids duplicating the glue while `engine/vips-es6.js` remains the byte-exact source artifact. Browser tests verify that the asset is present in both build outputs; whether it appears in network requests depends on whether the tested operation actually spawns pthreads.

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
dist/lib/assets/vips-es6-<hash>.js
dist/lib/vips/LICENSE.wasm-vips
dist/lib/vips/THIRD-PARTY-NOTICES.wasm-vips.md
```

`gin.js` remains small; the worker and WASM stay as physical sibling assets rather than inline data. Vite emits their references relative to `import.meta.url`, so direct static hosting works when the complete `dist/lib` directory is copied and the sibling `assets/` directory remains next to `gin.js`. The package E2E test imports `/lib/gin.js` from the production preview, processes a JPEG and compares the bytes exactly against sharp while checking that `/lib/assets/` worker/WASM requests occurred and that the pthread glue asset is present. A Vite 8 consumer prototype also copied/reworked those assets correctly during its own build. Other bundlers need equivalent support for the standard `import.meta.url` asset/worker pattern or must serve the static files unchanged.

`src/index.ts` is the only public source entrypoint. It reexports the default `gin` builder, `preheat`, `processImage`, `processBatch`, `GinError` and public API types. It deliberately does not export worker protocols or internal normalization helpers. Internal source imports use explicit `.js` extensions because emitted declarations must also resolve under `moduleResolution: nodenext`; TypeScript does not rewrite extensionless imports in declaration output.

`tsconfig.package.json` extends the strict project configuration with `declaration` and `emitDeclarationOnly`, uses `rootDir: 'src'` and writes declarations beside `gin.js` in `dist/lib`. The main `npm run build` order is deliberate: typecheck, demo build, package JavaScript build, then declarations. The package JavaScript build uses `emptyOutDir` for `dist/lib`, so declarations must be emitted after it rather than before it.

`@img/colour` is a build-time dependency of the source package but not an external runtime dependency of the artifact: Vite bundles its colour parser into `gin.js`, so consumers do not need a matching `node_modules` installation or ESM/CJS interop for it. The package E2E test checks that the generated entrypoint has no external JavaScript imports besides its emitted assets.

The package is ESM-only and browser-only. `package.json` is prepared as `@pepitoelchango/gin` version `0.1.0`, points `main`, `module`, `types` and the root `exports` entry at the generated files, exposes `./package.json`, restricts packed files to `dist/lib`, `licenses`, `THIRD_PARTY_NOTICES.md` and the four engine source/build correspondence inputs besides automatically included root files, marks `sideEffects: false` and declares public scoped access in `publishConfig`. Publication is still pending owner action; the manual bootstrap, staged-publishing trust relationship and release workflow are documented in `docs/RELEASING.md`. `prepack` runs the build so npm packing or a later owner-approved staged release uses fresh artifacts. `npm run lint:package` runs `publint` plus `attw --pack . --profile esm-only` against the built artifact; both are development-only package lint dependencies.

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
  limitOutputPixels: 40_000_000,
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
- `metadata()`: returns format, logical frame width and height, page count and whether the image is animated.
- `validate()`: optional full-decode validation. It forces decoding through image statistics, includes all frames of multi-frame input, applies the pixel limit to total frame pixels, discards the results and returns the same metadata on success. It is not the default because it sacrifices lazy-load and memory advantages.
- `rotate()` with no arguments: applies EXIF orientation (`autorot` from libvips). `rotate(90)`, `rotate(180)` or `rotate(270)` adds one explicit clockwise right-angle rotation; other angles are rejected and a second explicit rotation is rejected. Automatic EXIF orientation is treated as the initial operation. The explicit angle can follow it, and its order relative to `resize()` is the order in which those methods were chained.
- `resize()`: accepts `width`, `height`, `fit: 'inside' | 'cover' | 'contain' | 'fill' | 'outside'`, optional `position`, optional contain `background`, `withoutEnlargement` and optional `kernel` (`lanczos3` default, `lanczos2`, `mks2013`, `mks2021`). `fit` remains `inside` by default. Kernel choice applies only when a final resize operation runs after any loader shortcut; it does not change target dimensions.
- `jpeg({ quality, optimizeCoding })`, `png({ compression, filter })` and `webp({ quality, effort })`. Encoder defaults remain unchanged when the new optional fields are omitted.
- `toBuffer()` and `toBlob()`: execute the chain and return bytes plus resulting logical frame width and height.
- `signal` cancels queued or active work. Aborting active work terminates its worker and the pool recreates capacity lazily.
- `onProgress` receives discrete stages: `queued`, `decoding`, `processing` and `encoding`. `processBatch(inputs, options)` starts at most the worker-pool width at a time, so input bytes are materialized lazily instead of copying a whole large batch up front. It reports completed items as `{ completed, total, index }`; the library does not invent a percentage inside a stage.
- Implemented defaults: `animated: true`, `limitInputPixels: 40_000_000`, `limitOutputPixels: 40_000_000`, `timeoutMs: 10_000`, JPEG format, `fit: 'inside'` and `withoutEnlargement: false`.
- `animated` applies when animated WebP input is exported as WebP. The default preserves every frame; `animated: false` explicitly processes only the first frame.
- `limitInputPixels: false` explicitly disables the input pixel limit. `maxPixels` remains as a compatibility alias.
- `limitOutputPixels` bounds output raster pixels before resize/embed work is realized and again before encoding. Animated WebP preserved as WebP counts all output frames; first-frame output counts one frame. The pre-crop resize raster of `cover` is included because libvips must realize it before cropping. `limitOutputPixels: false` explicitly disables this separate output limit.
- `timeoutMs` is a total operation deadline covering input materialization, initial engine download/compilation, queue waiting and active execution. Startup/queued expiry rejects without terminating a healthy worker; active expiry terminates the worker.
- Selecting `jpeg()`, `png()` or `webp()` resets options belonging to any previously selected format. The worker also applies only encoder fields belonging to the final format as a defensive boundary.
- `processBatch()` stops launching new inputs after the first failure, signals cancellation to in-flight work and waits for every lane to stop before rejecting with the first failure; progress already reported for completed inputs is preserved.
- `quality` is an integer from 1 to 100 for JPEG and WebP; PNG does not receive quality in this version. If quality is omitted, the libvips exporter default is used. JPEG `optimizeCoding` defaults to `true`; PNG `compression` accepts 0-9 and `filter` maps to the libpng filter bitmask; WebP `effort` accepts 0-6.

## Geometric resize fits, position and background

Gin reproduces sharp's `ResolveShrink` shrink-factor model rather than deriving a single visual scale. The worker starts from the input width/height at the exact point where resize will run and the requested target width/height:

- With both dimensions, `hshrink = inputWidth / targetWidth` and `vshrink = inputHeight / targetHeight`.
- `cover` and `outside` equalize both axes to the smaller shrink factor: less reduction, therefore the larger proportional image.
- `contain` and `inside` equalize both axes to the larger shrink factor: more reduction, therefore the smaller proportional image.
- `fill` keeps independent horizontal and vertical shrink factors.
- With one dimension, every fit except `fill` copies that axis's shrink factor to the other axis. In `fill` the unspecified axis keeps shrink factor 1, so it is not scaled.
- `withoutEnlargement` applies `max(1, shrink)` per axis, and a shrink is capped so resize cannot reduce an axis to zero pixels.
- The libvips call is `resize(1 / hshrink, { vscale: 1 / vshrink, kernel })`; uniform fits therefore still use the same value on both axes, while `fill` can use independent values.

The coordinate system matters. If explicit rotation was chained before `resize()`, pending automatic EXIF orientation is applied first and then the explicit rotation physically happens before resize; the image dimensions used by `ResolveShrink` already reflect both rotations and no target-axis swap remains. If there is no explicit pre-resize rotation, resize is calculated on the raw image and only a pending 90/270-degree automatic EXIF orientation swaps target width/height for the shrink calculation. An explicit rotation chained after `resize()` never participates in the shrink calculation. This reproduces sharp's native ordering and is tested byte-for-byte with `fill`, including EXIF orientation and both explicit rotation orders.

After resize, automatic orientation and post-resize explicit rotation, missing width/height values resolve to the current dimensions. `cover` clamps its target crop rectangle to the available pixels. Geometric positions extract it with `extractArea`; dynamic `entropy` and `attention` positions instead call `smartcrop(outputWidth, outputHeight, { interesting, premultiplied })` at this same point in the pipeline, with `interesting` mapped to the corresponding libvips entropy/attention algorithm and `premultiplied` taken from the alpha-resize state. `inside`, `outside` and `fill` have no crop/embed pass, so those two dynamic values do not alter their result. `contain` embeds with the wasm-vips/libvips `embed` operation using `max(inputWidth, targetWidth)` and `max(inputHeight, targetHeight)`. Embed offsets reproduce sharp's `CalculateEmbedPosition`: centre uses C++-style truncating division of `(output - input) / 2`, edges use `0` or `output - input`, corners combine the two edge offsets, and non-geometric dynamic values fall through to centre.

The public `position` string is normalized in the main-thread API before posting to the worker. The numeric values deliberately match sharp/libvips: centre/center 0, top/north 1, right/east 2, bottom/south 3, left/west 4, right top/northeast 5, right bottom/southeast 6, left bottom/southwest 7, left top/northwest 8, `entropy` 16 and `attention` 17. Invalid strings are rejected. The same numeric position is used for cover cropping and contain embedding; the dynamic values are meaningful only to the cover smartcrop branch. When effective animated multipage WebP output is active and the current dimensions really require cropping, Gin rejects entropy/attention cover explicitly instead of inventing per-frame smartcrop behaviour. Sharp also rejects smartcrop multipage input only inside that needed-crop branch; an exact-size no-op target completes. First-frame modes (`animated: false` or JPEG/PNG output) remain supported.

`background` is also normalized in the main thread with `@img/colour` 1.1.0, matching sharp's channel extraction and `Math.round(alpha * 255)` conversion. The worker receives `[red, green, blue, alpha255]`, so no colour parser runs inside the WASM worker and the public object/string formats are deterministic. When an alpha-bearing image is really resized, Gin calls `premultiply()`, casts back to the original band format before interpolation, and reverses that with `unpremultiply()` plus another cast after rotation/crop/embed. For contain, the background vector follows sharp's `ApplyAlpha` shape: RGB for multi-band images, the `0.2126R + 0.7152G + 0.0722B` luma for grayscale images, and an alpha channel when the input has alpha or the background is translucent. A translucent background causes an opaque input image to gain an opaque alpha band before embedding. If the image is currently premultiplied, the colour channels of the background are multiplied by normalized alpha while the background alpha itself remains unchanged. The verified byte-exact alpha path covers the normal 8-bit sRGB input scope; the 16-bit multiplier follows sharp structurally but is not separately documented as verified parity.

## Resize kernels and decode-time reduction

The four exposed kernels are the libvips kernels `lanczos3`, `lanczos2`, `mks2013` and `mks2021`. `lanczos3` remains the default because it is the established libvips default and changing it would alter existing output bytes. The public choice is intentionally explicit.

| Kernel | Design notes | Halo/ringing trade-off | Compressed-output effect |
|---|---|---|---|
| `lanczos3` | Three-lobe Lanczos, sharp traditional interpolation and unchanged default. | Negative lobes can overshoot at hard edges; visible halos are possible. The measured comparison corpus showed more overshoot than `mks2021`. | More retained detail and overshoot can increase encoded size. |
| `lanczos2` | Two-lobe Lanczos, softer than `lanczos3`. | Lower overshoot/halo risk than `lanczos3`, with lower sharpness. | Softer output often compresses smaller, though content and encoder settings dominate. |
| `mks2013` | Magic Kernel Sharp 2013, sharp and efficient, with slight built-in sharpening. | The Magic Kernel documentation describes less Gibbs ringing than `mks2021`, while the sharpening step can emphasize edge contrast. | Extra edge contrast/high-frequency content can increase encoded size. |
| `mks2021` | Magic Kernel Sharp 2021, spectrally flatter and without appreciable extra sharpening. | The Magic Kernel documentation describes more Gibbs ringing at sharp edges than `mks2013`; the Gin comparison corpus still showed less overshoot than `lanczos3`. | Neutral rendering can compress well, but there is no universal byte-size ordering. |

The kernel is not an encoder setting. It only changes the pixels supplied to the encoder. Compressed bytes therefore change only indirectly: ringing, sharpening and retained high-frequency detail are harder to compress than smooth or softened output. In the current documented verification case (`alpha-640x420.png` reduced to 200 × 131 and encoded as PNG compression 6), sizes were 33,005 bytes (`lanczos3`), 32,838 (`lanczos2`), 32,734 (`mks2013`) and 32,838 (`mks2021`). Equal compressed lengths do not imply equal output bytes: the `lanczos2` and `mks2021` files differ. Browser tests compare all four outputs byte-for-byte against sharp; those figures are evidence for that synthetic case only.

`kernel` applies only to the final `resize(1 / hshrink, { vscale: 1 / vshrink, kernel })` operation. For strong reductions Gin first attempts a loader shortcut using the common part `min(hshrink, vshrink)` of the two shrink factors:

- JPEG: `jpegloadBuffer` with integer `shrink` 2, 4 or 8 when the common reduction reaches that factor. Following sharp, an exact integer reduction is lowered to the next smaller shrink factor to avoid known libjpeg rounding errors.
- WebP: `webploadBuffer` with the fractional decoder `scale`.
- PNG: no equivalent shortcut in this implementation.

After the shortcut, Gin recomputes independent horizontal/vertical shrink factors from the actual decoded dimensions. If those factors are both 1, no final resize runs and the kernel is bypassed. If any fractional or rounding residual remains on either axis, the final resize runs and the selected kernel applies. Enlargements do not use these reduction shortcuts. `fill` with only one specified dimension normally has no common reduction and therefore no loader shortcut; with both dimensions it uses only the reduction common to both axes and leaves the axis-specific residual to the final resize. Crop/embed coordinates are calculated only after the actual resized and rotated dimensions are known. The shortcut is disabled when an explicit rotation was chained before `resize()`, because performing decode-time reduction first would violate that operation order.

## Animated WebP

libvips represents a multi-frame WebP as one vertical strip: frame width by `pageHeight * nPages`, with `page-height`, `n-pages`, `delay` and `loop` metadata. Gin treats that strip as an engine detail rather than exposing it as the result geometry. The public metadata and processing result use logical per-frame dimensions, even though sharp reports strip dimensions in some animated operations. This is semantic equivalence, not API byte/dimension parity in that metadata field.

Animated processing mode is active only when all of these are true: input format WebP, `pages > 1`, output format WebP and `animated !== false`. In that mode the worker reloads the input with `n: -1` so every frame is present. `animated: false`, static WebP input and JPEG/PNG output use the existing first-frame path. JPEG and PNG are therefore static single-frame outputs by design; Gin does not write an unsupported vertical strip into those formats.

All resize calculations use logical `pageHeight`, never total strip height. WebP decode-time reduction also passes `n: -1`; after any reload the worker reads the reloaded `page-height`. After resolving sharp-compatible horizontal/vertical shrink factors, the target frame height is `rint(pageHeight / vshrink)` with nearest-even rounding for exact ties. For multiple pages Gin recomputes `vshrink = totalStripHeight / (targetPageHeight * nPages)`, reproducing sharp's adjustment so frame boundaries land on integer pixels. Alpha premultiplication and unpremultiplication are unchanged.

Frame-aware operations follow sharp's multipage helpers:

- cover cropping extracts the same rectangle from every frame and reassembles frames with `arrayjoin(..., { across: 1 })`; the width-only fast path crops the whole strip directly.
- contain embedding embeds each logical frame in the calculated canvas and reassembles in temporal order.
- explicit 90/180/270-degree rotations and EXIF auto-orientation rotate each frame independently and reassemble in the original order. Rotating the complete strip would corrupt geometry or reverse temporal order. Sharp rejects multi-page rotation, so this behavior is verified semantically rather than by byte equality with Sharp.

Immediately before WebP export Gin copies the final image and explicitly sets final `page-height` and `n-pages`, because operations can make inherited strip metadata stale. Input `delay` and `loop` metadata are copied back onto the export image; a single delay is repeated for all frames, following sharp. Browser tests cover direct re-encode, resize with and without exact WebP preload reduction, fill, cover, contain with translucent alpha background, rotations, EXIF orientation, static JPEG/PNG output, first-frame mode and total-frame pixel limiting.

`limitInputPixels` counts `width * frameHeight * pages` in animated processing mode. It still counts only the first frame when `animated: false` or the output format cannot represent the animation. `validate()` intentionally decodes all frames and applies the total-frame limit once during inspection; its full-decode pass does not count the same pixels a second time. Memory use in animated mode scales with the full strip, not just one logical frame.

## Errors

Public errors use `GinError` with a stable `code`:

- `GIN_NO_CROSS_ORIGIN_ISOLATED`: isolation headers or support are missing.
- `GIN_INPUT_TYPE`: unsupported input or invalid parameters.
- `GIN_FORMAT`: unsupported or unrecognized format.
- `GIN_DECODE`: damaged or undecodable image.
- `GIN_PIXEL_LIMIT`: input exceeds the input pixel limit.
- `GIN_OUTPUT_PIXEL_LIMIT`: the output raster exceeds the output pixel limit.
- `GIN_TIMEOUT`: maximum total operation time exhausted; an active worker was terminated when necessary.
- `GIN_CANCELLED`: the operation was canceled through its `AbortSignal`; an active worker was terminated when necessary.
- `GIN_ENGINE`: internal engine or worker failure.

Validation and normal processing propagate pipeline errors with the same stable codes. Messages are understandable and do not expose paths or private data. WebAssembly exceptions whose `message` field arrives as an array are normalized to text before classification; thus a damaged JPEG produces `GIN_DECODE` instead of `[object WebAssembly.Exception]`. CSP blocks are translated to the exact requirement documented above.

## Processing pipeline

1. Convert input to `Uint8Array`; copy by default, or use the caller-owned exact backing buffer when `transfer: true` is explicit.
2. Transfer that byte buffer to a worker as a transferable. The transferred copy or explicitly donated buffer is detached, never the caller's original buffer in default mode.
3. Recognize JPEG, PNG and WebP by magic bytes before invoking libvips; declared MIME types are not trusted.
4. Load with `vips.Image.newFromBuffer` using `fail_on: 2` for inspection. In animated WebP-to-WebP mode, reload with `n: -1` so all frames form the engine's vertical strip; otherwise continue with the first-frame image.
5. Read logical frame width, logical frame height and page count before materializing the image.
6. Reject if the effective pixel count exceeds `limitInputPixels`, unless explicitly unlimited. The effective count is `width * frameHeight * pages` only for animated processing or validation; first-frame modes count one frame.
7. Before resize is realized, estimate the largest output raster from the exact post-preload dimensions and shrink factors, including every preserved animation frame and the pre-crop cover raster; reject with `GIN_OUTPUT_PIXEL_LIMIT` if it exceeds `limitOutputPixels`. A final authoritative dimension check runs before encoding. For strong reductions, calculate initial horizontal/vertical shrink factors from logical frame dimensions in the pre-resize coordinate system and reload JPEG with integer `shrink` or WebP with fractional `scale` using only their common reduction. Animated WebP preload also passes `n: -1`. JPEG exact integer reductions use the next smaller shrink factor, matching sharp's libjpeg rounding workaround. PNG has no equivalent fast path in this implementation. This shortcut is not used when an explicit rotation was chained before `resize()`.
8. Apply ICC conversion to sRGB for JPEG only when needed. sRGB inputs without a profile, or with a functionally equivalent sRGB profile, skip the transform.
9. If an explicit rotation was chained before `resize()`, apply pending automatic EXIF orientation first and then the explicit `rot90`/`rot180`/`rot270` operation. This preserves chain order before resizing.
10. Recalculate horizontal/vertical shrink factors from the dimensions at this exact point. Target axes are swapped only when a 90/270-degree automatic EXIF orientation is still pending for the post-resize rotation path; a post-resize explicit rotation never affects this calculation.
11. If the image has alpha and either shrink factor differs from 1, premultiply alpha and cast back to the original band format before interpolation.
12. In animated mode derive the target frame height with nearest-even rounding and adjust vertical shrink against total strip height so frame boundaries remain exact. Run the residual resize as `resize(1 / hshrink, { vscale: 1 / vshrink, kernel })` when either axis changes.
13. If automatic EXIF orientation was requested and has not already been applied by the pre-resize path, apply `autorot()` after resizing. Animated input applies it frame by frame and reassembles frames in temporal order.
14. If an explicit rotation was chained after `resize()`, apply its `rot90`/`rot180`/`rot270` operation after automatic orientation. Animated input rotates frames independently rather than rotating the strip as one image.
15. For `fit: 'cover'`, clamp the requested rectangle to the current logical frame pixels. Positions 0-8 extract it using the normalized gravity; animated input crops/reassembles frames. Positions 16/17 call `smartcrop` with the corresponding entropy/attention algorithm and current premultiplied-alpha state; animated multipage output rejects this combination explicitly only when this crop branch is really entered. For `fit: 'contain'`, build the alpha-aware background vector, add opaque alpha to an opaque input when the background is translucent, and embed at the normalized position; animated input embeds/reassembles frames and dynamic positions fall through to centre. Both operations are deliberately after step 14 to reproduce sharp's native pipeline order.
16. Reverse alpha premultiplication and cast back to the original band format when step 11 ran.
17. In animated WebP mode copy the final image and explicitly set final `page-height`, `n-pages`, input `delay` and input `loop` before encoding. Export with `writeToBuffer('.jpg' | '.png' | '.webp', options)`; JPEG/WebP use `Q` because that is how the wasm-vips API exposes quality. Optional encoder controls map to `optimize_coding`, `compression`, `filter` and `effort` only when explicitly supplied, except that JPEG keeps the existing `optimize_coding: true` default.
18. Strip privacy metadata from all output formats. JPEG uses `keep: 0`; PNG/WebP use `keep: 8` so EXIF/XMP/IPTC/other metadata are removed while the ICC profile required for correct color is preserved.
19. Explicitly release intermediate images with `delete()` in reverse order.

The implementation now uses independent horizontal/vertical scales where sharp requires them; uniform fits pass equal values on both axes. Historical comparison evidence is in `COMPARISON.md`; strong-reduction outputs intentionally changed when shrink-on-load was introduced.

## Compatibility and initial limits

- Engines documented by wasm-vips: Chrome/Edge 95+, Firefox 100+, Safari 16.4+, Node 17+.
- This version does not promise compatibility outside Chromium, Firefox and WebKit as tested with Playwright.
- HEIC, AVIF, JPEG XL, SVG, TIFF, GIF, text and filters remain out of scope; the custom trimmed engine omits out-of-scope codecs/helpers rather than shipping them unused.
- Download weight is measured from real generated files; current figures, including licenses copied to `dist`, are in the README.

## Distribution and license decisions

- Gin is not published on npm yet. The build prepares the scoped `@pepitoelchango/gin` package artifact, while the initial owner bootstrap and staged-release approval remain manual owner actions documented in `docs/RELEASING.md`.
- Gin's own code uses Apache-2.0 with the generic holder `Gin contributors`, without personal data.
- `THIRD_PARTY_NOTICES.md` identifies name, version, authors/attribution, license, source and use of wasm-vips, libvips, sharp, `@img/colour`, package lint tools and the libraries bundled in the trimmed engine.
- `licenses/` preserves legal texts without modification. `npm run build` copies `LICENSE`, `THIRD_PARTY_NOTICES.md` and that directory to the demo `dist`; the Vite plugin generates an HTML index so the demo's "Licenses" link also works under a subpath. The npm package artifact includes those notices at the package root through `files`, plus `engine/README.md`, `engine/versions.json`, `engine/wasm-vips-trim.patch` and `scripts/build-engine.sh` as source/build correspondence inputs, while the library output keeps the wasm-vips-generated notices under `dist/lib/vips/`.
- The engine is a custom trimmed wasm-vips/libvips build kept in `engine/`; `scripts/build-engine.sh` documents and reproduces its exact upstream commit plus local build-configuration patch. The WASM remains a separate replaceable asset in both the demo output (`dist/assets`) and package output (`dist/lib/assets`).
- No Sharp code was copied; sharp remains limited to development, fixtures and comparisons.
- Temporary work state does not belong in the repository: it stays outside Git, for example in `.local/` or a local log.

## PLAN B recorded in advance

PLAN B will only be activated if a V1 function fails reproducibly in a required browser under documented conditions, if wasm-vips cannot fulfill a V1 function, or if a license prevents it. The minimal case, evidence, attempted alternatives and decision will be documented before changing engines. The documented `wasm-unsafe-eval` CSP requirement is not that class of blocker.
