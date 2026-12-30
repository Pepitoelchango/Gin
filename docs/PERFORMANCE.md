# Startup and weight performance audit

Audit run: 2026-12-30, started at `2026-12-30T12:33:58.497Z` UTC.

Measured source commit: `85c27682d877bedd6307b1f21f2f7006c2a6f8ce` on branch `tarea/startup-audit`. The report itself was added after that measurement commit.

Machine and harness:

- Linux `6.8.0-1060-aws x64`; CPU reported as `Intel(R) Xeon(R) Processor`; 8 logical cores; 31.3 GiB memory.
- Node.js `v24.15.0`; Playwright local harness.
- Chromium `161.0.8219.4` and Firefox `162.0.1` completed the audit.
- WebKit did not launch on this machine; the exact error is in [NOT TESTED and limits](#not-tested-and-limits).

## Reproduction

From the repository root:

```sh
npm ci
npm run audit:startup
```

The command builds `dist`, generates deterministic synthetic fixtures when missing, starts the measurement servers and writes the complete raw data to `.local/startup-audit.json` plus a shorter generated summary to `.local/startup-audit.md`. `.local` is intentionally not committed.

## Methodology

The measured image pipeline used the deterministic synthetic `jpeg-media` fixture: a 1200 × 800 JPEG with EXIF orientation 6, 21,430 bytes, SHA-256 `fbc050636f925a9d98327c50d1f31e4815fc2ba6bbbcf963adb2655dc05b67f2`. The browser pipeline autorotated it, resized with `fit: 'inside'` to at most 900 × 900 without enlargement and encoded JPEG quality 82.

The local server preserved the demo's COOP/COEP/CORP headers, served WASM as `application/wasm`, emitted `Vary: Accept-Encoding` and negotiated Brotli before gzip from the request header. Brotli and gzip bodies were precomputed when each server started and then served as buffers; the multi-megabyte WASM was not recompressed during browser measurements. Offline and server compression used gzip level 9 and Brotli quality 11. JPEG, PNG and WebP fixture bytes were served with identity encoding because they are already-coded image formats and benchmark inputs rather than runtime library assets. For the measured JPEG fixture, offline Brotli quality 11 was 13,299 bytes instead of 21,430 raw bytes; those 8,131 bytes are 0.50% of the measured compressed no-store first load, so identity fixture transfer cannot explain the multi-megabyte compression/cache effects. Zstandard was not implemented by the audit server even when Chromium/Firefox advertised it.

The three server profiles were:

| Profile | Encoding | Cache policy |
|---|---|---|
| `identity-no-store` | identity | `Cache-Control: no-store` for everything |
| `compressed-no-store` | negotiated Brotli/gzip | `Cache-Control: no-store` for everything |
| `compressed-immutable-hash` | negotiated Brotli/gzip | hashed assets `public, max-age=31536000, immutable`; non-hashed HTML/fixtures `no-cache` with ETag/304 revalidation |

Cache measurements used clean temporary persistent browser profiles in Chromium, Firefox and WebKit. Persistent profiles are required for meaningful browser-cache automation: a separate Playwright probe found that WebKit did not reuse even an immutable cached `fetch` response in a non-persistent `browser.newContext()`, while it did reuse one with `launchPersistentContext`. WebKit still could not be measured on this machine because its system libraries are missing. Temporary profiles were deleted after use.

Each cache sample loaded `bench.html` in a fresh process/profile and executed one real operation that loaded the worker and WASM. A second normal navigation to the same URL and an explicit `reload()` were measured as separate experiments in independent fresh profiles. The deterministic identity profile used 2 samples per browser/experiment because its byte counts do not depend on timing; the two compressed profiles used 5 samples per browser/experiment. Browser launches were retried at most twice after process-level launch failure; only successful launches entered samples. One Firefox cold-start sample needed a second launch attempt.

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

`npm pack --dry-run --json` reported 47 files, 1,770,441 compressed bytes and 4,421,961 unpacked bytes. The npm compressed size is the archive size reported by npm and is not directly comparable with the per-file gzip/Brotli sums above.

## First-load HTTP transfer

Medians over the cache samples. “Uncompressed response bytes” sums only complete 200 responses before encoding; repeated worker requests are counted each time they were actually sent.

| Browser | Profile | Requests | Uncompressed response bytes | Bytes sent | Encodings observed | `Accept-Encoding` observed |
|---|---|---:|---:|---:|---|---|
| Chromium | identity + no-store | 14 | 4,831,723 | 4,831,723 | identity | `gzip, deflate, br, zstd` |
| Chromium | compressed + no-store | 14 | 4,831,723 | 1,610,403 | 13 × Brotli, 1 × identity | `gzip, deflate, br, zstd` |
| Chromium | compressed + immutable hash | 6 | 4,110,835 | 1,392,227 | 5 × Brotli, 1 × identity | `gzip, deflate, br, zstd` |
| Firefox | identity + no-store | 14 | 4,831,723 | 4,831,723 | identity | `gzip, deflate, br, zstd` |
| Firefox | compressed + no-store | 14 | 4,831,723 | 1,610,403 | 13 × Brotli, 1 × identity | `gzip, deflate, br, zstd` |
| Firefox | compressed + immutable hash | 6 | 4,110,835 | 1,392,227 | 5 × Brotli, 1 × identity | `gzip, deflate, br, zstd` |
| WebKit | all profiles | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED locally |

The identity fixture is the one identity response in the compressed profiles. Compression reduced first-load transfer from 4,831,723 to 1,610,403 bytes in both measured browsers: 3,221,320 fewer bytes, a 66.7% reduction, with the request count unchanged.

The compressed no-store category breakdown was identical in Chromium and Firefox:

| Category | Requests | Bytes sent |
|---|---:|---:|
| document | 1 | 236 |
| entry JavaScript | 2 | 12,782 |
| fixture | 1 | 21,430 |
| WASM | 1 | 1,330,507 |
| worker | 9 | 245,448 |
| **total** | **14** | **1,610,403** |

With immutable hashed assets, first-use worker traffic changed from 9 requests/245,448 Brotli bytes to 1 request/27,272 bytes. The complete first load therefore fell from 14 requests/1,610,403 bytes to 6 requests/1,392,227 bytes: 8 fewer requests and 218,176 fewer bytes (13.5% of the compressed no-store transfer). This is a measured cache effect, not a compression effect.

The repeated worker URL was exactly `/assets/worker-CHjHMZml.js?gin-instance=1` in these samples. The query parameter did not make the repeated first-page pthread requests distinct because they all used instance 1. Across separate page navigations the module state and counter also reset, so the first worker again used instance 1 and could be reused under the immutable policy. This audit did not measure later same-page worker recreations with larger instance numbers; their cache behavior remains a separate question.

## Repeat navigation and reload

Medians for the second view in the same persistent profile. Payload bytes exclude the tiny response metadata of 304 revalidations, so zero means no response body bytes were sent; it does not mean zero network round trips.

| Browser | Profile | Experiment | Requests | Bytes sent | 304 responses |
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
| WebKit | all profiles | both experiments | NOT TESTED | NOT TESTED | NOT TESTED |

In both measured browsers, the immutable hashed worker/WASM/entry chunks produced no second-view network requests. Only the non-hashed document and fixture were revalidated, one 304 each. Normal navigation and explicit reload had identical byte/request medians in this experiment; that is a local Playwright result, not a guarantee for every browser or reload mode.

## Cold start and preheat timing

Median times in milliseconds, 10 fresh profiles per browser/mode. `First use` is fixture load plus the first processing operation after page load. `Total incl. preheat` adds the measured preheat call. `End-to-end` additionally adds browser launch and navigation and is approximate because launch/navigation and in-page phases were measured with different clocks.

| Browser | Mode | Browser launch | Navigation | Preheat | Fixture load | First process | First use | Total incl. preheat | End-to-end |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Chromium | no preheat | 83.5 | 56.8 | 0.0 | 3.2 | 262.2 | 266.0 | 266.0 | 411.2 |
| Chromium | immediate preheat | 84.1 | 55.8 | 176.6 | 10.1 | 84.3 | 94.0 | 269.6 | 415.2 |
| Firefox | no preheat | 1,904.2 | 389.2 | 0.0 | 5.6 | 271.5 | 278.1 | 278.1 | 2,690.6 |
| Firefox | immediate preheat | 1,771.3 | 351.1 | 165.1 | 17.8 | 52.9 | 73.4 | 239.7 | 2,379.0 |
| WebKit | both modes | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED |

First-process spread:

| Browser | Mode | First process median ms | First process p95 ms | Minimum ms | Maximum ms |
|---|---|---:|---:|---:|---:|
| Chromium | no preheat | 262.2 | 293.7 | 217.7 | 300.8 |
| Chromium | immediate preheat | 84.3 | 101.2 | 71.8 | 101.5 |
| Firefox | no preheat | 271.5 | 426.8 | 220.0 | 503.3 |
| Firefox | immediate preheat | 52.9 | 61.9 | 49.4 | 63.6 |

After preheat, the first operation was 67.8% faster in Chromium and 80.5% faster in Firefox by median. However, immediate preheat did not remove the work: Chromium's total including preheat was 3.6 ms slower than no-preheat first use, while Firefox's was 38.4 ms faster. The correct interpretation is that `preheat()` moves engine startup work earlier; it is useful when the application has idle time before the user needs processing, not as a way to reduce total work when called immediately beforehand.

Firefox's very large browser-launch and navigation medians are fresh-profile first-start measurements under Playwright. They are not representative of launching an existing everyday Firefox profile.

## Memory after first use

Median memory of new browser processes after the first use:

| Browser | Mode | RSS KiB | PSS KiB | `performance.memory` used JS heap bytes |
|---|---|---:|---:|---:|
| Chromium | no preheat | 559,794 | 298,079 | 10,000,000 |
| Chromium | immediate preheat | 559,142 | 297,330 | 10,000,000 |
| Firefox | no preheat | 840,400 | 548,409 | NOT TESTED |
| Firefox | immediate preheat | 840,752 | 549,586 | NOT TESTED |
| WebKit | both modes | NOT TESTED | NOT TESTED | NOT TESTED |

These are whole-browser process-tree approximations, not isolated Gin heap measurements. The Chromium `performance.memory` value was constant across samples and should be treated as a coarse browser-reported estimate.

## WASM startup phase breakdown

NOT MEASURED exactly. The audit measured WASM artifact bytes and network transfer, and it measured aggregate preheat/first-use time. It did not instrument the split among response transfer, main-thread `compileStreaming`/`compile`, worker creation, WASM instantiation and wasm-vips initialization. Those phases are therefore not separated numerically here. The preheat and first-operation values above are aggregate measurements and must not be read as compilation-only or processing-only times.

## Measured conclusions and safe deployment guidance

1. **Enable static compression.** In both measured browsers, negotiated Brotli reduced first-load transfer from 4,831,723 to 1,610,403 bytes with unchanged request count when caching was disabled. The server simulation used precomputed gzip level 9 or Brotli quality 11 and did not recompress image fixtures.
2. **Use immutable caching for hash-named assets.** In both measured browsers, immutable hashed assets reduced first-use transfer from 1,610,403 to 1,392,227 bytes by eliminating eight repeated worker-script downloads. On a repeat view they reduced payload transfer from 1,610,403 bytes to zero response-body bytes, leaving two 304 revalidations for non-hashed document/fixture URLs.
3. **Do not mark unhashed files immutable.** `dist/lib/gin.js` deliberately has no content hash. It should use `no-cache` or another revalidated policy unless the deployment adds an external versioned URL. HTML and other unversioned files should also remain revalidated. Hash-named `worker-*.js`, `vips-*.wasm` and bundler chunks can be immutable.
4. **Use preheat only to occupy idle time.** Preheat reduced the later first operation substantially, but immediate total time including preheat was approximately the same work. It is appropriate while the application is otherwise idle; it is not a total-work optimization when invoked immediately before processing.
5. **No engine-size or worker-architecture change is justified by this audit.** Trimming the WASM further, changing pthread behavior or rewriting module loading are only unverified future hypotheses. This audit did not measure a before/after implementation of any such change.

## NOT TESTED and limits

- WebKit was not tested locally. `browserType.launchPersistentContext` failed because the host lacks `libgtk-4.so.1`, `libgraphene-1.0.so.0`, `libgstgl-1.0.so.0`, `libgstcodecparsers-1.0.so.0`, `libavif.so.13`, `libharfbuzz-icu.so.0`, `libmanette-0.2.so.0`, `libenchant-2.so.2` and `libhyphen.so.0`. System dependencies were not installed.
- A separate localhost HTTP probe found `Accept-Encoding: gzip, deflate, br, zstd` in Chromium and Firefox but only `gzip, deflate` in WebKit. That is a limitation of the local HTTP Playwright environment, not evidence that Safari cannot use Brotli on real HTTPS deployments. The audit server therefore negotiates from the header instead of forcing Brotli.
- Measurements used localhost HTTP, not production HTTPS hosting. TLS, HTTP/2/3, CDN edge behavior and real network latency were not measured.
- Operating-system caches were not cleared. The machine is a shared virtual environment, so timing noise is expected; byte counts are deterministic.
- Browser profiles were clean first-run profiles. Real returning users often have existing profiles and different startup costs.
- The fixture request is part of the benchmark harness. Applications often supply local `File`/`Blob` bytes instead, so that fixture transfer may not exist in real use.
- RSS can overcount shared pages. PSS depends on kernel exposure. Neither isolates Gin from browser infrastructure.
- `performance.memory` is unavailable in Firefox and WebKit in this configuration, so browser-specific JS heap is NOT TESTED there.
- The exact WASM fetch/compile/worker/engine initialization split is NOT MEASURED.
- No real photos or private data were used.
