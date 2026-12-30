# Changelog

## 0.1.0

Initial npm-ready package preparation. This version is prepared for publication but is not yet published.

### Included capabilities

- Browser-only ESM library artifact with TypeScript declarations, worker/WASM assets, license files and third-party notices.
- JPEG, PNG and WebP decoding and encoding in Web Workers through the trimmed wasm-vips/libvips engine.
- Metadata inspection and full-decode validation with configurable input pixel limits.
- Automatic EXIF orientation and explicit 90/180/270-degree rotation with sharp-compatible chain ordering.
- Resize fits (`inside`, `cover`, `contain`, `fill`, `outside`), kernels, geometric positions, canvas backgrounds and dynamic `entropy`/`attention` cover crops.
- Animated WebP processing that preserves frames, order, delays and loop metadata for WebP output, with documented static first-frame JPEG/PNG output.
- Bounded worker pool, operation timeouts, cancellation, progress stages and explicit engine preheating.
- `processImage` and `processBatch` convenience APIs beside the chainable builder.
