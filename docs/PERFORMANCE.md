# Startup and weight performance audit

Audit run: 2026-12-30, started at `2026-12-30T12:50:25.481Z` UTC.

Measured source commit: `cb7f50dda3982e3f24ef56c2f93ba1f4db9fa01f` on branch `tarea/startup-audit`, with a clean working tree. This report was edited after that measurement commit.

Machine and harness:

- Linux `6.8.0-1060-aws x64`; 8 logical cores; 31.3 GiB memory; CPU reported as `Intel(R) Xeon(R) Processor`.
- Node.js `v24.15.0`; Playwright local harness.
- Chromium `161.0.8219.4`, Firefox `162.0.1` and WebKit `27.2` completed the same full audit.

## Reproduction

From the repository root:

```sh
npm ci
npm run audit:startup
```

The command builds `dist`, generates deterministic synthetic fixtures when missing, starts the measurement servers and writes the complete raw data to `.local/startup-audit.json` plus a shorter generated summary to `.local/startup-audit.md`. `.local` is intentionally not committed.

## Methodology

The measured image pipeline used the deterministic synthetic `jpeg-media` fixture: a 1200 × 800 JPEG with EXIF orientation 6, 21,430 bytes, SHA-256 `fbc050636f925a9d98327c50d1f31e4815fc2ba6bbbcf963adb2655dc05b67f2`. The browser pipeline autorotated it, resized with `fit: 'inside'` to at most 900 × 900 without enlargement and encoded JPEG quality 82.

The local server preserved the demo's COOP/COEP/CORP headers, served WASM as `application/wasm`, emitted `Vary: Accept-Encoding` and negotiated Brotli before gzip from the request header. Brotli and gzip bodies were precomputed when each server started and then served as buffers; the multi-megabyte WASM was not recompressed during browser measurements. Offline and server compression used gzip level 9 and Brotli quality 11. JPEG, PNG and WebP fixture bytes were served with identity encoding because they are already-coded image formats and benchmark inputs rather than runtime library assets. For the measured JPEG fixture, offline Brotli quality 11 was 13,299 bytes instead of 21,430 raw bytes; those 8,131 bytes are 0.50% of the measured compressed no-store first load in Chromium/Firefox, so identity fixture transfer cannot explain the multi-megabyte compression/cache effects. Zstandard was not implemented by the audit server even when Chromium/Firefox advertised it.

Unless otherwise stated, “bytes sent”, “transfer” and “body bytes” in this report are response-body bytes measured at the local server. They exclude HTTP response headers, TCP/TLS overhead, network framing and any compression or encryption overhead outside the measured body.

The three server profiles were:

| Profile | Encoding | Cache policy |
|---|---|---|
| `identity-no-store` | identity | `Cache-Control: no-store` for everything |
| `compressed-no-store` | negotiated Brotli/gzip | `Cache-Control: no-store` for everything |
| `compressed-immutable-hash` | negotiated Brotli/gzip | hashed assets `public, max-age=31536000, immutable`; non-hashed HTML/fixtures `no-cache` with ETag/304 revalidation |

Cache measurements used clean temporary persistent browser profiles. Persistent profiles are required for meaningful browser-cache automation: a separate Playwright probe found that WebKit did not reuse even an immutable cached `fetch` response in a non-persistent `browser.newContext()`, while it did reuse one with `launchPersistentContext`. Temporary profiles were deleted after use.

Each cache sample loaded `bench.html` in a fresh process/profile and executed one real operation that loaded the worker and WASM. A second normal navigation to the same URL and an explicit `reload()` were measured as separate experiments in independent fresh profiles. The deterministic identity profile used 2 samples per browser/experiment because its byte counts do not depend on timing; the two compressed profiles used 5 samples per browser/experiment. Browser launches were retried at most twice after process-level launch failure; only successful launches entered samples.

Cold/preheat measurements used fresh persistent processes/profiles against `compressed-immutable-hash`, 10 samples per browser and mode. The no-preheat mode measured the complete first use. The preheat mode called `preheat({ holdMs: 30_000, timeoutMs: 30_000 })`, then loaded the fixture and processed it immediately. Browser launch, navigation, fixture load, preheat, first operation and end-to-end sums were recorded separately.

Process memory sums RSS and PSS for new Playwright browser processes through `/proc`. RSS can overcount pages shared by processes; PSS is the less inflated reference when exposed by the kernel. JavaScript heap uses `performance.memory` when present.

## Artifact weight

Minimum browser library runtime from `dist/lib`:

| Component | Raw bytes | gzip level 9 bytes | Brotli quality 11 bytes |
|---|---:|---:|---:|
| `dist/lib/gin.js` | 38,766 | 13,536 | 11,909 |
| `dist/lib/assets/worker-CHjHMZml.js` | 90,111 | 31,420 | 27,272 |
| `dist/lib/assets/vips-CZlrOMZa.wasm` | 3,958,419 | 1,624,771 | 1,330,507 |
| **Minimum total** | **4,087,296** | **1,669,727** | **1,369,688** |

The WASM is 96.8% of the minimum raw runtime bytes. Brotli reduces the minimum total by 2,717,608 bytes (66.5%) relative to raw; gzip reduces it by 59.1%.

Demo comparison totals, including the demo entry chunk plus the Gin browser chunk, worker and WASM:

| Demo startup set | Raw bytes | gzip bytes | Brotli bytes |
|---|---:|---:|---:|
| Benchmark page JS + worker + WASM | 4,088,920 | 1,670,738 | 1,370,561 |
| Main demo JS + worker + WASM | 4,087,884 | 1,670,324 | 1,370,137 |

`npm pack --dry-run --json` at the measured commit reported 47 files, 1,770,469 compressed bytes and 4,422,096 unpacked bytes. The npm compressed size is the archive size reported by npm and is not directly comparable with the per-file gzip/Brotli sums above.

## First-load HTTP transfer

Medians over the cache samples. “Uncompressed 200 bytes” sums complete 200 responses before encoding; repeated worker requests are counted each time they were actually sent. Sent bytes are response-body bytes measured at the server.

| Browser | Profile | Requests | Uncompressed 200 bytes | Body bytes sent | Encodings observed | `Accept-Encoding` observed |
|---|---|---:|---:|---:|---|---|
| Chromium | identity + no-store | 14 | 4,831,723 | 4,831,723 | identity | `gzip, deflate, br, zstd` |
| Chromium | compressed + no-store | 14 | 4,831,723 | 1,610,403 | 13 × Brotli, 1 × identity | `gzip, deflate, br, zstd` |
| Chromium | compressed + immutable hash | 6 | 4,110,835 | 1,392,227 | 5 × Brotli, 1 × identity | `gzip, deflate, br, zstd` |
| Firefox | identity + no-store | 14 | 4,831,723 | 4,831,723 | identity | `gzip, deflate, br, zstd` |
| Firefox | compressed + no-store | 14 | 4,831,723 | 1,610,403 | 13 × Brotli, 1 × identity | `gzip, deflate, br, zstd` |
| Firefox | compressed + immutable hash | 6 | 4,110,835 | 1,392,227 | 5 × Brotli, 1 × identity | `gzip, deflate, br, zstd` |
| WebKit | identity + no-store | 7 | 4,200,946 | 4,200,946 | identity | `gzip, deflate` |
| WebKit | compressed + no-store | 7 | 4,200,946 | 1,723,901 | 6 × gzip, 1 × identity | `gzip, deflate` |
| WebKit | compressed + immutable hash | 6 | 4,110,835 | 1,692,481 | 5 × gzip, 1 × identity | `gzip, deflate` |

Compression reduced first-load response-body transfer with caching disabled in all three browsers:

| Browser | Identity no-store bytes | Compressed no-store bytes | Reduction |
|---|---:|---:|---:|
| Chromium | 4,831,723 | 1,610,403 | 3,221,320 bytes (66.7%) |
| Firefox | 4,831,723 | 1,610,403 | 3,221,320 bytes (66.7%) |
| WebKit | 4,200,946 | 1,723,901 | 2,477,045 bytes (59.0%) |

Compressed no-store first-load composition by category:

| Browser | Document bytes | Entry JavaScript bytes (requests) | Fixture bytes | WASM bytes | Worker bytes (requests) | Total bytes |
|---|---:|---:|---:|---:|---:|---:|
| Chromium/Firefox | 236 | 12,782 (2) | 21,430 | 1,330,507 | 245,448 (9) | 1,610,403 |
| WebKit | 313 | 14,547 (2) | 21,430 | 1,624,771 | 62,840 (2) | 1,723,901 |

WebKit's smaller reduction is expected in this local HTTP run because it negotiated gzip rather than Brotli. Chromium and Firefox negotiated Brotli. The fixture is the one identity response in the compressed profiles.

In Chromium and Firefox, compressed no-store first loads requested the same worker bundle 9 times. Immutable hashed assets reduced that to 1 request, so first-load body bytes fell from 1,610,403 to 1,392,227: 8 fewer requests and 218,176 fewer bytes (13.5%). In WebKit, compressed no-store requested the worker bundle 2 times and immutable reduced that to 1 request, so body bytes fell from 1,723,901 to 1,692,481: 1 fewer request and 31,420 fewer bytes (1.8%). These repetition counts are specific to the measured browser, engine and 8-core machine and should not be generalized; the exact internal attribution to pthread behavior was not instrumented separately.

The repeated worker URL was exactly `/assets/worker-CHjHMZml.js?gin-instance=1` in these samples. The query parameter did not make the repeated first-page worker-script requests distinct because they all used instance 1. Across separate page navigations the module state and counter also reset, so the first worker again used instance 1 and could be reused under the immutable policy. This audit did not measure later same-page worker recreations with larger instance numbers; their cache behavior remains a separate question.

## Repeat navigation and reload

Medians for the second view in the same persistent profile. Body bytes exclude response metadata, so zero means no response-body bytes were sent; it does not mean zero network round trips.

| Browser | Profile | Experiment | Requests | Body bytes | 304 responses |
|---|---|---|---:|---:|---:|
| Chromium | identity + no-store | normal navigation | 14 | 4,831,723 | 0 |
| Chromium | identity + no-store | explicit reload | 14 | 4,831,723 | 0 |
| Chromium | compressed + no-store | normal navigation | 14 | 1,610,403 | 0 |
| Chromium | compressed + no-store | explicit reload | 14 | 1,610,403 | 0 |
| Chromium | compressed + immutable hash | normal navigation | 2 | 0 | 2 |
| Chromium | compressed + immutable hash | explicit reload | 2 | 0 | 2 |
| Firefox | identity + no-store | normal navigation | 14 | 4,831,723 | 0 |
| Firefox | identity + no-store | explicit reload | 14 | 4,831,723 | 0 |
| Firefox | compressed + no-store | normal navigation | 14 | 1,610,403 | 0 |
| Firefox | compressed + no-store | explicit reload | 14 | 1,610,403 | 0 |
| Firefox | compressed + immutable hash | normal navigation | 2 | 0 | 2 |
| Firefox | compressed + immutable hash | explicit reload | 2 | 0 | 2 |
| WebKit | identity + no-store | normal navigation | 6 | 4,162,913 | 0 |
| WebKit | identity + no-store | explicit reload | 6 | 4,162,913 | 0 |
| WebKit | compressed + no-store | normal navigation | 6 | 1,710,477 | 0 |
| WebKit | compressed + no-store | explicit reload | 6 | 1,710,477 | 0 |
| WebKit | compressed + immutable hash | normal navigation | 2 | 313 | 1 |
| WebKit | compressed + immutable hash | explicit reload | 2 | 313 | 1 |

In Chromium and Firefox, the immutable hashed worker/WASM/entry chunks produced no second-view network requests. Only the non-hashed document and fixture were revalidated, one 304 each, with zero response-body bytes. In WebKit, the immutable profile also left 2 requests, but the document returned 200 with a 313-byte gzip body and only the fixture returned 304. Normal navigation and explicit reload had identical byte/request medians in each browser in this experiment; that is a local Playwright result, not a guarantee for every browser or reload mode.

In WebKit no-store second views, the server did not record a new download of the `gin-*.js` chunk, unlike Chromium and Firefox. This was an observed browser/automation behavior; the audit did not determine its cause.

Compared with compressed no-store repeat views, immutable caching reduced response-body transfer from 1,610,403 to 0 bytes in Chromium and Firefox, and from 1,710,477 to 313 bytes in WebKit.

## Cold start and preheat timing

Median times in milliseconds, 10 fresh profiles per browser/mode. `First use` is fixture load plus the first processing operation after page load. `Total incl. preheat` adds the measured preheat call. `End-to-end` additionally adds browser launch and navigation and is approximate because launch/navigation and in-page phases were measured with different clocks.

| Browser | Mode | Browser launch | Navigation | Preheat | Fixture load | First process | First use | Total incl. preheat | End-to-end |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Chromium | no preheat | 45.6 | 33.9 | 0.0 | 2.4 | 149.2 | 151.9 | 151.9 | 232.4 |
| Chromium | immediate preheat | 44.6 | 33.3 | 92.3 | 5.9 | 53.1 | 59.3 | 151.1 | 228.7 |
| Firefox | no preheat | 1,136.4 | 239.6 | 0.0 | 3.6 | 160.6 | 164.3 | 164.3 | 1,541.3 |
| Firefox | immediate preheat | 1,156.6 | 239.6 | 120.2 | 10.5 | 37.1 | 46.0 | 167.1 | 1,563.5 |
| WebKit | no preheat | 622.1 | 94.0 | 0.0 | 2.4 | 165.8 | 168.4 | 168.4 | 888.4 |
| WebKit | immediate preheat | 622.4 | 93.2 | 102.1 | 8.9 | 56.7 | 66.5 | 169.4 | 883.9 |

First-process spread:

| Browser | Mode | First process median ms | First process p95 ms | Minimum ms | Maximum ms |
|---|---|---:|---:|---:|---:|
| Chromium | no preheat | 149.2 | 155.4 | 146.1 | 157.3 |
| Chromium | immediate preheat | 53.1 | 54.4 | 50.2 | 54.5 |
| Firefox | no preheat | 160.6 | 165.9 | 156.3 | 166.2 |
| Firefox | immediate preheat | 37.1 | 56.0 | 33.6 | 61.3 |
| WebKit | no preheat | 165.8 | 174.4 | 157.1 | 175.5 |
| WebKit | immediate preheat | 56.7 | 61.7 | 51.9 | 62.9 |

After preheat, the first operation was faster by median in all three browsers: 64.4% in Chromium, 76.9% in Firefox and 65.8% in WebKit. Immediate preheat barely moved the total immediate cost: total including preheat versus no-preheat first use was 151.1 vs. 151.9 ms in Chromium, 167.1 vs. 164.3 ms in Firefox and 169.4 vs. 168.4 ms in WebKit. The uniform interpretation is that `preheat()` moves engine startup work earlier; use it during idle time, not as a way to reduce total work when called immediately before processing.

Firefox's large browser-launch and navigation medians are fresh-profile first-start measurements under Playwright. They are not representative of launching an existing everyday Firefox profile.

## Memory after first use

Median memory of new browser processes after the first use:

| Browser | Mode | RSS KiB | PSS KiB | `performance.memory` used JS heap bytes |
|---|---|---:|---:|---:|
| Chromium | no preheat | 559,228 | 299,627 | 10,000,000 |
| Chromium | immediate preheat | 558,762 | 298,973 | 10,000,000 |
| Firefox | no preheat | 842,806 | 555,287 | NOT TESTED |
| Firefox | immediate preheat | 843,872 | 556,706 | NOT TESTED |
| WebKit | no preheat | 773,144 | 444,685 | NOT TESTED |
| WebKit | immediate preheat | 774,394 | 445,837 | NOT TESTED |

These are whole-browser process-tree approximations, not isolated Gin heap measurements. The Chromium `performance.memory` value was constant across samples and should be treated as a coarse browser-reported estimate.

## WASM startup phase breakdown

NOT MEASURED exactly. The audit measured WASM artifact bytes and network transfer, and it measured aggregate preheat/first-use time. It did not instrument the split among response transfer, main-thread `compileStreaming`/`compile`, worker creation, WASM instantiation and wasm-vips initialization. Those phases are therefore not separated numerically here. The preheat and first-operation values above are aggregate measurements and must not be read as compilation-only or processing-only times.

## Measured conclusions and safe deployment guidance

1. **Enable static compression.** With caching disabled, first-load response-body bytes fell from 4,831,723 to 1,610,403 in Chromium and Firefox using Brotli, and from 4,200,946 to 1,723,901 in WebKit using gzip. The server simulation used precomputed gzip level 9 or Brotli quality 11 and did not recompress image fixtures.
2. **Use immutable caching for hash-named assets.** In Chromium and Firefox, immutable hashed assets reduced first-use transfer from 1,610,403 to 1,392,227 bytes by eliminating eight repeated worker-script downloads; in WebKit they reduced it from 1,723,901 to 1,692,481 bytes by eliminating one repeated worker-script download. On repeat views, response-body transfer fell from 1,610,403 to 0 bytes in Chromium and Firefox and from 1,710,477 to 313 bytes in WebKit.
3. **Do not mark unhashed files immutable.** `dist/lib/gin.js` deliberately has no content hash. It should use `no-cache` or another revalidated policy unless the deployment adds an external versioned URL. HTML and other unversioned files should also remain revalidated. Hash-named `worker-*.js`, `vips-*.wasm` and bundler chunks can be immutable. This is cache-correctness guidance, not a separately measured byte reduction; the measured immutable repeat-view results above apply only to hash-named assets.
4. **Use preheat only to occupy idle time.** Preheat reduced the later first operation in all three browsers, but immediate total time including preheat stayed within a few milliseconds of no-preheat first use. It is appropriate while the application is otherwise idle; it is not a total-work optimization when invoked immediately before processing.
5. **No engine-size or worker-architecture change is justified by this audit.** Trimming the WASM further, changing pthread behavior or rewriting module loading are only unverified future hypotheses. This audit did not measure a before/after implementation of any such change.

## NOT TESTED and limits

- WebKit on localhost HTTP negotiated gzip with `Accept-Encoding: gzip, deflate`, not Brotli. That is a limitation of the local HTTP Playwright environment, not evidence that Safari cannot use Brotli on real HTTPS deployments. The audit server correctly negotiates from the header instead of forcing Brotli.
- Measurements used localhost HTTP, not production HTTPS hosting. TLS, HTTP/2/3, CDN edge behavior and real network latency were not measured.
- Reported transfer bytes are server-observed response-body bytes only; headers and network/TLS overhead are excluded.
- Operating-system caches were not cleared. The machine is a shared virtual environment, so timing noise is expected; byte counts are deterministic.
- Browser profiles were clean first-run profiles. Real returning users often have existing profiles and different startup costs.
- The fixture request is part of the benchmark harness. Applications often supply local `File`/`Blob` bytes instead, so that fixture transfer may not exist in real use.
- RSS can overcount shared pages. PSS depends on kernel exposure. Neither isolates Gin from browser infrastructure.
- `performance.memory` is unavailable in Firefox and WebKit in this configuration, so browser-specific JS heap is NOT TESTED there.
- The exact WASM fetch/compile/worker/engine initialization split is NOT MEASURED.
- No real photos or private data were used.
