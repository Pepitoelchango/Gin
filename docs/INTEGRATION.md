# Gin integration guide

This guide is written for applications consuming `@pepitoelchango/gin` as an installed package. It does not require access to Gin's repository internals. The package is prepared for npm but the initial npm publication is still pending; use these instructions after publication, or use a locally packed tarball only for pre-release validation.

## What must be deployed

A complete runtime deployment needs these files from the package:

```text
dist/lib/gin.js
dist/lib/assets/worker-<hash>.js
dist/lib/assets/vips-<hash>.wasm
```

The hashed worker and WASM files are runtime requirements. There is intentionally no separate runtime `vips-es6` glue asset: production pthreads use the self-contained worker bundle. The package can include `engine/vips-es6.js` as exact build-correspondence source, but it is not a runtime asset to deploy beside `dist/lib`. Do not delete files from `dist/lib/assets` even if a first page load does not request all of them immediately.

License texts and notices in `licenses/` and `THIRD_PARTY_NOTICES.md` are also part of the distributed package. Applications that redistribute Gin should expose or copy those notices.

## Required headers

Every HTML page that uses Gin must be cross-origin isolated:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Gin's own scripts and assets are same-origin in the verified configurations. If any of them are served from another origin, that origin must explicitly allow embedding with an appropriate `Cross-Origin-Resource-Policy` or CORS configuration. COEP applies to the whole page, so unrelated third-party embeds can also break until they send compatible headers.

Serve WASM as:

```http
Content-Type: application/wasm
```

This enables streaming compilation where the browser supports it. Gin still works through the ArrayBuffer fallback if the type is wrong, but startup is slower and the misconfiguration should be fixed.

## Content Security Policy

The minimum CSP shape verified by the project is:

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

`wasm-unsafe-eval` is required for WebAssembly compilation in the tested browsers. JavaScript `unsafe-eval` is not required because Gin does not use `eval` or `new Function`. If a CSP blocks WebAssembly, Gin rejects with `GIN_ENGINE` and a message explaining that `script-src` must allow `'wasm-unsafe-eval'`.

Adjust `img-src`, `connect-src`, styles and other directives for the host application, but do not remove the worker and WASM requirements unless replacement rules are equivalent.

## Vite or bundler installation

After publication:

```bash
npm install @pepitoelchango/gin
```

Use a bundler that understands the standard `new URL(..., import.meta.url)` asset pattern and module web workers. The package artifact is ESM-only. Vite 8 was verified to copy/re-emit the worker and WASM assets when importing the package normally.

A minimal Vite development configuration must add the isolation headers:

```ts
// vite.config.ts
import { defineConfig } from 'vite';

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp'
};

export default defineConfig({
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders }
});
```

These Vite headers cover local development and `vite preview` only. Production hosting must send equivalent headers itself.

Consumer source:

```ts
import { processImage } from '@pepitoelchango/gin';

export async function makePreview(file: File): Promise<string> {
  const output = await processImage(file, {
    width: 900,
    height: 900,
    format: 'jpeg',
    quality: 82,
    timeoutMs: 15_000
  });
  return URL.createObjectURL(output.data);
}
```

TypeScript consumers using a bundler normally use `moduleResolution: 'bundler'` or a framework-provided equivalent. The package declarations export the public pipeline and option types; no `typesVersions`, shim or internal source import is needed.

If a bundler does not copy the worker/WASM assets, use the static hosting layout below or configure the bundler's asset handling. Do not import files inside `dist/lib/assets` directly; they are managed runtime dependencies of `gin.js`.

## Static hosting without a bundler

Copy the complete `dist/lib` directory from the installed package to a public path, preserving its structure. For example, copy it as `/lib`:

```text
public-or-static-root/
  lib/
    gin.js
    assets/
      worker-<hash>.js
      vips-<hash>.wasm
    vips/
      LICENSE.wasm-vips
      THIRD-PARTY-NOTICES.wasm-vips.md
```

Then import the generated ESM entrypoint directly:

```html
<input id="image-input" type="file" accept="image/jpeg,image/png,image/webp">
<img id="output" alt="Processed output">
<script type="module">
  import { processImage } from '/lib/gin.js';

  const input = document.querySelector('#image-input');
  const image = document.querySelector('#output');
  let previousUrl;

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const result = await processImage(file, {
        width: 900,
        height: 900,
        format: 'jpeg',
        quality: 82
      });
      if (previousUrl) URL.revokeObjectURL(previousUrl);
      previousUrl = URL.createObjectURL(result.data);
      image.src = previousUrl;
    } catch (error) {
      console.error(error);
    }
  });
</script>
```

The exact import path may be relative (`./lib/gin.js`) or absolute (`/lib/gin.js`) depending on hosting. What matters is that `assets/` remains a sibling of `gin.js`; worker and WASM URLs are resolved relative to the module.

For a deployment under a subpath, keep the same relative structure. Do not move `worker-<hash>.js` or `vips-<hash>.wasm` to the server root and do not rename them unless all generated references are updated consistently; copying the complete directory unchanged is the supported static method.

## Caching and compression

The WASM file is approximately 4 MB uncompressed and dominates startup cost. Static hosting should precompress assets rather than compressing them repeatedly per request:

- negotiate gzip or Brotli normally through `Accept-Encoding`;
- serve precompressed `.gz` or `.br` content when the hosting layer supports it;
- mark hashed assets (`worker-<hash>.js`, `vips-<hash>.wasm` and application chunks) with a long-lived immutable cache policy, for example `Cache-Control: public, max-age=31536000, immutable`;
- keep HTML documents revalidatable instead of immutable so new asset hashes are discovered;
- preserve `Content-Type: application/wasm` when compression is enabled.

Do not hard-code Brotli for clients: browser and transport support differ. Let the server negotiate from `Accept-Encoding`.

## Runtime behavior relevant to integration

- Images are processed locally in Web Workers; input and output bytes are not uploaded by Gin.
- The worker pool is bounded by hardware concurrency and reported device memory, with a maximum of four workers.
- The WASM module is compiled once and cloned to workers. Workers are recycled after bounded use or memory growth.
- `preheat()` can move engine initialization into idle time, but it keeps memory resident and is not automatic.
- Operations have a total timeout covering input materialization, initial WASM download/compilation, queueing and execution.
- Cross-origin isolation may be unavailable in some embedded contexts, third-party iframes or restrictive hosting. Gin checks it before creating workers and rejects with `GIN_NO_CROSS_ORIGIN_ISOLATED`.

## Troubleshooting

| Symptom or error | Likely cause | Fix |
|---|---|---|
| `GIN_NO_CROSS_ORIGIN_ISOLATED` | Missing COOP/COEP or an embedding context that prevents isolation. | Send the required headers on the HTML document and verify `crossOriginIsolated === true` in the browser console. |
| `GIN_ENGINE` mentioning CSP or `wasm-unsafe-eval` | CSP blocks WebAssembly compilation. | Add `'wasm-unsafe-eval'` to `script-src`; do not add JavaScript `unsafe-eval` for Gin alone. |
| `GIN_ENGINE` with an asset fetch or worker creation detail | Static files were copied incompletely, paths changed or the bundler did not emit assets. | Preserve `dist/lib/assets/` beside `gin.js` or use a bundler with standard asset/worker support. |
| WASM compiles through a slower fallback | `Content-Type` is not `application/wasm`. | Configure the static server MIME type; this enables streaming compilation where supported. |
| Worker or image requests fail only under production hosting | COEP/CORP mismatch or immutable cache serving stale HTML/assets inconsistently. | Check response headers and deploy HTML plus hashed assets atomically. |
| `GIN_INPUT_TYPE` | An input object or option violates the documented type/range contract. | Fix the caller input or options; TypeScript declarations expose most of this contract. |
| `GIN_FORMAT` | Bytes are not JPEG, PNG or WebP. | Validate file type by content before calling Gin. |
| `GIN_DECODE` | The image is damaged or uses unsupported internals. | Ask for another file or transcode it outside Gin. |
| `GIN_PIXEL_LIMIT` / `GIN_OUTPUT_PIXEL_LIMIT` | Default 40 MP input/output guards were exceeded. | Reduce dimensions/frame count, or deliberately adjust limits only for trusted input. |
| `GIN_TIMEOUT` | Total operation deadline expired during materialization, compile, queue or execution. | Increase `timeoutMs`, reduce work or call `preheat()` during idle time. |
| `GIN_CANCELLED` | The operation was intentionally aborted or batch cancellation propagated. | Treat it as cancellation rather than an unexpected processing failure. |

## Verification checklist for a deployment

1. Open the browser console and confirm `crossOriginIsolated === true`.
2. Process a small JPEG/PNG/WebP file through the application.
3. In network tools, confirm that the hashed worker and WASM URLs resolve under the intended application path and return 200 (or a correct cache hit/revalidation).
4. Confirm the WASM response uses `application/wasm` and the expected content encoding/cache policy.
5. If CSP is enabled, temporarily open the console during the first operation and check that no WebAssembly CSP violation appears.
6. Confirm that license notices are reachable in the distributed application.
