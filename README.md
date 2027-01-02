> **Work in progress:** Gin is under active development. The package is prepared as `@pepitoelchango/gin@0.1.0`, but the initial npm publication is still pending. Do not assume installation from the public npm registry works until that publication is complete.

# Gin

**Process JPEG, PNG and WebP images directly in the browser.**

Gin is an ESM-only, browser-only image-processing library with a chainable API inspired by Sharp. It uses a trimmed libvips engine compiled to WebAssembly through wasm-vips and executes image work in Web Workers. Images do not leave the user's browser: Gin does not upload input or output bytes to a server.

Gin is independent and unofficial; it is not Sharp and does not cover Sharp's full API.

## Installation

After the initial npm publication:

```bash
npm install @pepitoelchango/gin
```

The package contains JavaScript, TypeScript declarations, the worker bundle, the WebAssembly binary, licenses and engine build-correspondence inputs. It has no runtime npm dependencies.

## Required browser isolation

Gin requires `SharedArrayBuffer`, so the page must be cross-origin isolated before any image operation:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

If the page uses Content Security Policy, WebAssembly compilation must be allowed with `script-src 'wasm-unsafe-eval'`. JavaScript `unsafe-eval` is not required. COEP affects every cross-origin resource embedded by the page; third-party scripts, images, frames and fetch responses may need correct CORP or CORS headers. If the deployment cannot provide cross-origin isolation, Gin cannot run there.

See [`docs/INTEGRATION.md`](docs/INTEGRATION.md) for verified Vite, bundler and static-hosting setup, runtime assets, caching, compression and troubleshooting.

## Quick start

```ts
import { processImage } from '@pepitoelchango/gin';

const fileInput = document.querySelector<HTMLInputElement>('#image-input');
const file = fileInput?.files?.[0];

if (file) {
  const result = await processImage(file, {
    width: 900,
    height: 900,
    format: 'jpeg',
    quality: 82,
    timeoutMs: 15_000
  });

  const objectUrl = URL.createObjectURL(result.data);
  document.querySelector<HTMLImageElement>('#output')!.src = objectUrl;
  console.log(result.width, result.height, result.format);
}
```

`processImage()` applies automatic EXIF orientation, resizes proportionally inside the requested box without enlarging by default and returns a `Blob`. Width and height are optional; omitting both preserves the input dimensions apart from orientation.

## Advanced pipeline

```ts
import gin from '@pepitoelchango/gin';

const output = await gin(file)
  .rotate()
  .resize({
    width: 400,
    height: 300,
    fit: 'cover',
    position: 'entropy'
  })
  .webp({ quality: 82, effort: 4 })
  .toBuffer();

console.log(output.width, output.height, output.data.byteLength);
```

Configuration is cheap: input materialization and worker dispatch start when a terminal method is called. The terminal methods are `metadata()`, `validate()`, `toBuffer()` and `toBlob()`; each performs its own bounded operation.

```ts
const metadata = await gin(file).metadata();
const validation = await gin(file).validate();
```

`metadata()` reports detected format, logical per-frame width/height, page count and animation state. `validate()` forces the complete decode path, including every animation frame, and rejects damaged input; normal processing also reports decode errors, so explicit validation is optional.

## Batch processing and preheating

```ts
import { preheat, processBatch } from '@pepitoelchango/gin';

await preheat({ holdMs: 30_000 });

const results = await processBatch(files, {
  width: 600,
  format: 'jpeg',
  quality: 82,
  onBatchProgress: ({ completed, total, index }) => {
    console.log(`${completed}/${total}; last index ${index}`);
  }
});
```

`processBatch()` returns results in input order and uses bounded parallel lanes. After the first failure it starts no new inputs, cancels in-flight lanes, waits for them to settle and rejects with the first failure. `preheat()` is an explicit opt-in that initializes a worker before the first operation; it has a memory cost and is best called during idle time.

## Resize, rotation and formats

- Input and output formats: JPEG, PNG and WebP. Detection uses image bytes rather than file name or declared MIME type.
- The builder's default output format is JPEG. `jpeg()`, `png()` and `webp()` select the final format; selecting one resets encoder options belonging to a previously selected format.
- `resize()` defaults to `fit: 'inside'` and `withoutEnlargement: false`. In the simple `processImage()` API, `withoutEnlargement` defaults to `true`.
- Fits are `inside`, `cover`, `contain`, `fill` and `outside`. With one target dimension, every fit except `fill` preserves aspect ratio; `fill` leaves the unspecified axis unscaled.
- `cover` and `contain` accept fixed positions, gravity aliases and the dynamic `entropy`/`attention` crop strategies. Dynamic strategies only change `cover` cropping; `contain` remains centered for those values.
- Resize kernels are `lanczos3` (default), `lanczos2`, `mks2013` and `mks2021`. JPEG/WebP decode-time reduction can bypass the final kernel when it already produces the exact requested dimensions.
- `rotate()` without an angle applies EXIF orientation. `rotate(90)`, `rotate(180)` and `rotate(270)` rotate clockwise; arbitrary angles are not implemented. Chain order between explicit rotation and resize is significant.
- Outputs strip privacy metadata while preserving color behavior required for correct rendering. PNG preserves alpha. Animated GIF, SVG, HEIC/AVIF, JPEG XL and TIFF are outside the current engine scope.

## Animated WebP

Animated WebP input exported as WebP preserves all frames by default, including temporal order, frame delays, loop count and logical per-frame dimensions:

```ts
const allFrames = await gin(file).resize({ width: 320 }).webp().toBuffer();
const firstFrame = await gin(file, { animated: false }).webp().toBuffer();
```

JPEG and PNG output always use the first frame because those outputs are static. Result dimensions are logical per-frame dimensions, not the height of libvips' internal vertical frame strip. Multipage animation increases memory use approximately with `width * frameHeight * frameCount`. `validate()` decodes every frame.

Smart `entropy`/`attention` cropping works for first-frame/static output and for an exact-size no-op animated cover target. It is rejected when preserved multipage animated output really requires a crop, because the underlying smartcrop operation is not multipage-aware.

## Pixel limits

Input and output limits are separate and both default to 40,000,000 pixels:

```ts
await gin(file, {
  limitInputPixels: 10_000_000,
  limitOutputPixels: 20_000_000
}).resize({ width: 3000, height: 3000 }).jpeg().toBuffer();
```

- `limitInputPixels` guards decoded input raster size. Animated WebP preserved as WebP counts all frames; `metadata()` and first-frame/static processing count one frame, and `validate()` counts all frames.
- `limitOutputPixels` is checked before resize/embed work is realized and again before encoding. Animated output counts every preserved frame. Cover resize conservatively includes the pre-crop resize raster because libvips must realize it before cropping.
- `maxPixels` remains as a legacy alias for `limitInputPixels`; when both are present, `limitInputPixels` takes precedence.
- Set either limit to `false` only for trusted input and intentional resource use. Exceeding them rejects with `GIN_PIXEL_LIMIT` or `GIN_OUTPUT_PIXEL_LIMIT` before unbounded allocation where possible.

## Timeout, cancellation and progress

```ts
const controller = new AbortController();
const promise = gin(file, {
  timeoutMs: 10_000,
  signal: controller.signal,
  onProgress: ({ stage }) => console.log(stage)
}).resize({ width: 900 }).jpeg().toBlob();

cancelButton.onclick = () => controller.abort();
```

`timeoutMs` is a total per-operation deadline in milliseconds. It includes input materialization, initial engine download/compilation, queue waiting and active worker execution. The default is 10,000. Expiry before startup or while queued rejects without terminating a healthy worker; expiry while active terminates that worker so its memory and capacity can be recovered.

If expiry happens while the browser is reading input bytes or compiling the shared WASM module, the operation rejects at the deadline but that underlying read/compile may finish in the background because it cannot be cancelled physically for one caller. This does not keep the rejected operation alive or produce a late success.

Cancellation rejects with `GIN_CANCELLED`. Aborting active work terminates its worker; queued work is removed without terminating healthy workers. Single-image progress stages are `queued`, `decoding`, `processing` and `encoding`. User progress-callback exceptions are ignored so they cannot break image processing.

## Input ownership and transfer

`Blob` and `File` inputs are immutable and are read through `arrayBuffer()`. For `ArrayBuffer` and `Uint8Array`, Gin copies input bytes by default so the caller's memory remains usable.

Pass `transfer: true` only when the caller will not reuse the input. In that mode Gin transfers ownership when possible: an `ArrayBuffer`, or a non-shared `Uint8Array` exactly covering its backing buffer, is neutered after dispatch. Partial views and shared-memory-backed views are copied to avoid detaching unrelated memory.

## Worker pool and performance

Gin compiles the WASM module once on the main thread and clones the compiled module to bounded pool workers. The pool size is derived from hardware concurrency and reported device memory, with a maximum of four. Workers are recycled after bounded job counts or memory growth; idle workers are terminated after a device-dependent TTL. This bounds the monotonic WASM heap cost. The initial engine download is dominated by an approximately 4 MB WASM binary; see [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) for the measured startup, compression, cache, preheat and memory audit.

The runtime files required by the package are `gin.js`, the hashed worker bundle and the hashed WASM asset. There is no separate runtime `vips-es6` glue asset in production: the glue is bundled into the worker. The exact integration and hosting contract is documented in [`docs/INTEGRATION.md`](docs/INTEGRATION.md).

## Errors

Gin throws `GinError`, an `Error` subclass with a stable `code`:

| Code | Meaning | Typical caller action |
|---|---|---|
| `GIN_NO_CROSS_ORIGIN_ISOLATED` | `SharedArrayBuffer` or cross-origin isolation is unavailable. | Serve the page with required COOP/COEP headers. |
| `GIN_INPUT_TYPE` | An input object or option has the wrong type, value or combination. | Fix the documented option/input contract. |
| `GIN_FORMAT` | Bytes are not recognized as JPEG, PNG or WebP. | Reject or convert the file before calling Gin. |
| `GIN_DECODE` | The image is damaged or cannot be decoded completely. | Show a corrupt-image error or ask for another file. |
| `GIN_PIXEL_LIMIT` | Input raster pixels exceed `limitInputPixels`. | Reduce input size or deliberately raise/disable the limit for trusted input. |
| `GIN_OUTPUT_PIXEL_LIMIT` | Estimated or actual output raster pixels exceed `limitOutputPixels`. | Reduce target dimensions/frame count or deliberately adjust the limit. |
| `GIN_TIMEOUT` | The total operation deadline expired. | Increase `timeoutMs`, reduce work or treat the input as too expensive. |
| `GIN_CANCELLED` | The operation was cancelled through its `AbortSignal` or batch cancellation. | Treat it as intentional cancellation, not necessarily a failure. |
| `GIN_ENGINE` | Browser, worker or wasm-vips initialization/execution failed, including CSP WebAssembly blocking. | Check CSP, asset availability, browser support and the detailed message. |

```ts
import { GinError } from '@pepitoelchango/gin';

try {
  await processImage(file);
} catch (error) {
  if (error instanceof GinError && error.code === 'GIN_DECODE') {
    showError('This image appears to be damaged.');
  } else {
    throw error;
  }
}
```

## TypeScript and JavaScript IntelliSense

The package exports declarations for the default `gin` builder, the public `GinPipeline` interface, `processImage`, `processBatch`, `preheat`, `GinError`, error codes, progress types, resize types and option/result types. The same types are visible in JavaScript files using `// @ts-check` or `checkJs`. Internal worker protocol types are not part of the public API.

## Browser support and limitations

Verified in Chromium, Firefox and WebKit through the repository's real-browser test suite. Gin is browser-only; it does not run in Node because it requires browser workers, Blob APIs and cross-origin isolation. Exact minimum browser versions are not declared beyond that verification.

Known scope limits:

- only JPEG, PNG and WebP;
- rotation limited to EXIF orientation and 90/180/270 degrees clockwise;
- no arbitrary-angle rotation, text, filters or composition;
- no HEIC/AVIF, JPEG XL, SVG, TIFF or animated GIF;
- the WASM binary dominates initial download and memory cost;
- client-side processing is not a security control: any server that later receives output must validate type, dimensions, pixels and content independently.

## Licenses and notices

Gin is Apache-2.0. It uses wasm-vips (MIT), libvips (LGPL) and other libraries documented in `THIRD_PARTY_NOTICES.md`; complete license texts are in `licenses/`. Applications distributing Gin to end users are responsible for exposing those notices. The recommended approach is to copy the package `licenses/` directory or link prominently to `THIRD_PARTY_NOTICES.md` and the license index.

## Project documentation

- Consumer integration: [`docs/INTEGRATION.md`](docs/INTEGRATION.md)
- Implementation architecture: [`docs/DESIGN.md`](docs/DESIGN.md)
- Measured performance: [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md)
- Release status/process: [`docs/RELEASING.md`](docs/RELEASING.md)
- Repository demo and tests: clone `https://github.com/Pepitoelchango/Gin.git`, run `npm install`, then `npm run dev`.
