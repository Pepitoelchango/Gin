import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'node:zlib';
import { chromium, firefox, webkit } from '@playwright/test';
import sharp from 'sharp';
import {
  cacheControlForPath,
  categoryForPath,
  compressionConfig,
  extensionOfPathname,
  isCompressibleExtension,
  negotiateEncoding
} from './startup-http-utils.mjs';

const DIST = path.resolve('dist');
const FIXTURE_DIR = path.resolve('.local/benchmark-fixtures');
const DEFAULT_OUTPUT = '.local/benchmark-base.json';
const DEFAULT_MARKDOWN = '.local/benchmark-base.md';
const DEFAULT_AUDIT_OUTPUT = '.local/startup-audit.json';
const DEFAULT_AUDIT_MARKDOWN = '.local/startup-audit.md';

function numberOption(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1) {
    return fallback;
  }
  const value = Number(process.argv[index + 1]);
  if (!Number.isFinite(value)) {
    throw new Error(`${name} requires a number`);
  }
  return value;
}

function stringOption(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1];
}

const RUNS = numberOption('--runs', 3);
const HOT_ITERATIONS = numberOption('--hot-iterations', 30);
const WARMUPS = numberOption('--warmups', 3);
const COLD_STARTS = numberOption('--cold-starts', 10);
const BATCH_JOBS = numberOption('--batch-jobs', 8);
const STARTUP_AUDIT = process.argv.includes('--startup-audit');
const OUTPUT = stringOption('--output', STARTUP_AUDIT ? DEFAULT_AUDIT_OUTPUT : DEFAULT_OUTPUT);
const MARKDOWN = stringOption('--markdown', STARTUP_AUDIT ? DEFAULT_AUDIT_MARKDOWN : DEFAULT_MARKDOWN);
const LABEL = stringOption('--label', 'base');
const COMPARE = stringOption('--compare', null);
const QUICK = process.argv.includes('--quick');
const CACHE_REPEATS = numberOption('--cache-repeats', 5);
const IDENTITY_CACHE_REPEATS = numberOption('--identity-cache-repeats', 2);
const PREHEAT_COLD = process.argv.includes('--preheat-cold');
const EFFECTIVE_RUNS = QUICK ? 1 : RUNS;
const EFFECTIVE_HOT_ITERATIONS = QUICK ? 2 : HOT_ITERATIONS;
const EFFECTIVE_WARMUPS = QUICK ? 1 : WARMUPS;
const EFFECTIVE_COLD_STARTS = QUICK ? 1 : COLD_STARTS;
const EFFECTIVE_BATCH_JOBS = QUICK ? Math.min(2, BATCH_JOBS) : BATCH_JOBS;

function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function rgbPattern(width, height) {
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 3;
      const inCircle = (x - width * 0.63) ** 2 + (y - height * 0.45) ** 2 < (height * 0.19) ** 2;
      const inBand = x > width * 0.1 && x < width * 0.36 && y > height * 0.15 && y < height * 0.85;
      pixels[index] = inCircle ? 232 : Math.floor(30 + (x / width) * 180);
      pixels[index + 1] = inBand ? 190 : Math.floor(45 + (y / height) * 160);
      pixels[index + 2] = inCircle || inBand ? 70 : Math.floor(110 + ((x + y) / (width + height)) * 110);
    }
  }
  return pixels;
}

function rgbaPattern(width, height) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const transparent = x < width / 2;
      pixels[index] = Math.floor(40 + (x / width) * 200);
      pixels[index + 1] = Math.floor(70 + (y / height) * 160);
      pixels[index + 2] = transparent ? 210 : 60;
      pixels[index + 3] = transparent ? 0 : 255;
    }
  }
  return pixels;
}

function deterministicTexture(width, height) {
  const pixels = Buffer.alloc(width * height * 3);
  let seed = 0x6d2b79f5;
  for (let y = 0; y < height; y += 1) {
    const vertical = y / height;
    for (let x = 0; x < width; x += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = ((seed >>> 8) % 41) - 20;
      const horizontal = x / width;
      const wave = Math.sin((x + y) * 0.031) * 24 + Math.cos(x * 0.017) * 18;
      const index = (y * width + x) * 3;
      pixels[index] = clampByte(35 + horizontal * 175 + wave + noise);
      pixels[index + 1] = clampByte(42 + vertical * 170 - wave * 0.4 + noise);
      pixels[index + 2] = clampByte(90 + (horizontal + vertical) * 72 + wave * 0.7 - noise);
    }
  }
  return pixels;
}

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

async function writeFixtureIfMissing(file, makeBuffer) {
  if (existsSync(file)) {
    return;
  }
  const data = await makeBuffer();
  await writeFile(file, data);
}

async function generateFixtures() {
  await mkdir(FIXTURE_DIR, { recursive: true });
  const specs = [
    {
      id: 'jpeg-pequena',
      file: 'jpeg-pequena-640x420.jpg',
      width: 640,
      height: 420,
      make: () =>
        sharp(rgbPattern(640, 420), { raw: { width: 640, height: 420, channels: 3 } })
          .jpeg({ quality: 88, mozjpeg: true })
          .toBuffer()
    },
    {
      id: 'jpeg-media',
      file: 'jpeg-media-exif6-1200x800.jpg',
      width: 1200,
      height: 800,
      make: () =>
        sharp(rgbPattern(1200, 800), { raw: { width: 1200, height: 800, channels: 3 } })
          .jpeg({ quality: 88, mozjpeg: true })
          .withMetadata({ orientation: 6 })
          .toBuffer()
    },
    {
      id: 'png-alfa',
      file: 'png-alfa-640x420.png',
      width: 640,
      height: 420,
      make: () =>
        sharp(rgbaPattern(640, 420), { raw: { width: 640, height: 420, channels: 4 } })
          .png()
          .toBuffer()
    },
    {
      id: 'webp-media',
      file: 'webp-media-1200x800.webp',
      width: 1200,
      height: 800,
      make: () =>
        sharp(rgbPattern(1200, 800), { raw: { width: 1200, height: 800, channels: 3 } })
          .webp({ quality: 82 })
          .toBuffer()
    },
    {
      id: 'jpeg-grande',
      file: 'jpeg-grande-4000x3999.jpg',
      width: 4000,
      height: 3999,
      make: () =>
        sharp(deterministicTexture(4000, 3999), { raw: { width: 4000, height: 3999, channels: 3 } })
          .jpeg({ quality: 88, mozjpeg: true })
          .toBuffer()
    }
  ];

  const fixtures = [];
  for (const spec of specs) {
    const file = path.join(FIXTURE_DIR, spec.file);
    await writeFixtureIfMissing(file, spec.make);
    const data = await readFile(file);
    fixtures.push({
      id: spec.id,
      file: spec.file,
      width: spec.width,
      height: spec.height,
      pixels: spec.width * spec.height,
      bytes: data.length,
      sha256: sha256(data),
      url: `/benchmark-fixtures/${encodeURIComponent(spec.file)}`
    });
  }
  return fixtures;
}

function benchmarkCases(fixtures) {
  const byId = new Map(fixtures.map((fixture) => [fixture.id, fixture]));
  const use = (id) => {
    const fixture = byId.get(id);
    if (fixture === undefined) {
      throw new Error(`Missing fixture ${id}`);
    }
    return fixture;
  };
  return [
    {
      id: 'jpeg-pequena',
      fixtureUrl: use('jpeg-pequena').url,
      autorotate: false,
      resizeWidth: 320,
      resizeHeight: 320,
      withoutEnlargement: true,
      format: 'jpeg',
      quality: 82
    },
    {
      id: 'jpeg-media',
      fixtureUrl: use('jpeg-media').url,
      autorotate: true,
      resizeWidth: 900,
      resizeHeight: 900,
      withoutEnlargement: true,
      format: 'jpeg',
      quality: 82
    },
    {
      id: 'png-alfa',
      fixtureUrl: use('png-alfa').url,
      autorotate: false,
      resizeWidth: 320,
      resizeHeight: 320,
      withoutEnlargement: true,
      format: 'png',
      quality: 82
    },
    {
      id: 'webp-media',
      fixtureUrl: use('webp-media').url,
      autorotate: false,
      resizeWidth: 900,
      resizeHeight: 900,
      withoutEnlargement: true,
      format: 'webp',
      quality: 82
    },
    {
      id: 'jpeg-grande',
      fixtureUrl: use('jpeg-grande').url,
      autorotate: false,
      resizeWidth: 1600,
      resizeHeight: 1600,
      withoutEnlargement: true,
      format: 'jpeg',
      quality: 82
    }
  ];
}

const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp'
};

const gzipMemo = new Map();
const brotliMemo = new Map();

function gzipData(data) {
  const key = sha256(data);
  if (!gzipMemo.has(key)) {
    gzipMemo.set(key, gzipSync(data, { level: compressionConfig.gzip.level }));
  }
  return gzipMemo.get(key);
}

function brotliData(data) {
  const key = sha256(data);
  if (!brotliMemo.has(key)) {
    brotliMemo.set(
      key,
      brotliCompressSync(data, {
        params: {
          [zlibConstants.BROTLI_PARAM_QUALITY]: compressionConfig.brotli.quality
        }
      })
    );
  }
  return brotliMemo.get(key);
}

function compressedCacheKey(filePath, fileStat, encoding) {
  return `${filePath}:${fileStat.size}:${fileStat.mtimeMs}:${encoding}`;
}

function walkFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(filePath));
    } else if (entry.isFile()) {
      files.push(filePath);
    }
  }
  return files;
}

async function precomputeCompressedAssets() {
  const cache = new Map();
  for (const filePath of walkFiles(DIST)) {
    const extension = path.extname(filePath);
    if (!isCompressibleExtension(extension)) {
      continue;
    }
    const [data, fileStat] = await Promise.all([readFile(filePath), stat(filePath)]);
    cache.set(compressedCacheKey(filePath, fileStat, 'gzip'), gzipData(data));
    cache.set(compressedCacheKey(filePath, fileStat, 'br'), brotliData(data));
  }
  return cache;
}

async function startServer(options = {}) {
  const cacheProfile = options.cacheProfile ?? 'no-store';
  const compression = options.compression ?? false;
  const compressedAssets = compression ? await precomputeCompressedAssets() : new Map();
  const requestLog = [];
  const server = createServer((request, response) => {
    void (async () => {
      try {
        const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
        let filePath;
        if (requestUrl.pathname.startsWith('/benchmark-fixtures/')) {
          const name = decodeURIComponent(requestUrl.pathname.slice('/benchmark-fixtures/'.length));
          filePath = path.resolve(FIXTURE_DIR, name);
          if (!filePath.startsWith(`${FIXTURE_DIR}${path.sep}`)) {
            response.writeHead(403).end('forbidden');
            return;
          }
        } else {
          let relativePath = decodeURIComponent(requestUrl.pathname.replace(/^\/+/, ''));
          if (relativePath === '' || relativePath.endsWith('/')) {
            relativePath += 'index.html';
          }
          filePath = path.resolve(DIST, relativePath);
          if (!filePath.startsWith(`${DIST}${path.sep}`)) {
            response.writeHead(403).end('forbidden');
            return;
          }
        }

        const [data, fileStat] = await Promise.all([readFile(filePath), stat(filePath)]);
        const extension = extensionOfPathname(requestUrl.pathname);
        const acceptEncoding = request.headers['accept-encoding'] ?? '';
        const encoding = compression ? negotiateEncoding(acceptEncoding, extension) : 'identity';
        let body = data;
        if (encoding !== 'identity') {
          const key = compressedCacheKey(filePath, fileStat, encoding);
          body = compressedAssets.get(key) ?? (encoding === 'br' ? brotliData(data) : gzipData(data));
          compressedAssets.set(key, body);
        }

        const etag = `"${sha256(data)}"`;
        const lastModified = fileStat.mtime.toUTCString();
        const cacheControl = cacheControlForPath(requestUrl.pathname, cacheProfile);
        const ifNoneMatch = request.headers['if-none-match'] ?? '';
        const etagMatches = ifNoneMatch.split(',').some((value) => value.trim() === etag || value.trim() === '*');
        const ifModifiedSince = Date.parse(request.headers['if-modified-since'] ?? '');
        const modifiedSinceMatches = Number.isFinite(ifModifiedSince) && ifModifiedSince >= Math.floor(fileStat.mtimeMs / 1000) * 1000;
        const notModified = etagMatches || modifiedSinceMatches;
        const status = notModified ? 304 : 200;
        const headers = {
          'Content-Type': contentTypes[path.extname(filePath)] ?? 'application/octet-stream',
          'Cache-Control': cacheControl,
          ETag: etag,
          'Last-Modified': lastModified,
          Vary: 'Accept-Encoding',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'Cross-Origin-Resource-Policy': 'same-origin'
        };
        if (encoding !== 'identity' && !notModified) {
          headers['Content-Encoding'] = encoding;
        }
        if (!notModified) {
          headers['Content-Length'] = body.length;
        }
        response.writeHead(status, headers);
        response.end(notModified ? undefined : body);
        requestLog.push({
          method: request.method,
          url: request.url,
          pathname: requestUrl.pathname,
          category: categoryForPath(requestUrl.pathname),
          status,
          contentType: headers['Content-Type'],
          cacheControl,
          acceptEncoding,
          encoding: notModified ? 'not-modified' : encoding,
          uncompressedBytes: data.length,
          sentBytes: notModified ? 0 : body.length,
          compressedBytes: notModified ? 0 : body.length
        });
      } catch {
        response.writeHead(404).end('not found');
      }
    })();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    server,
    cacheProfile,
    compression,
    precompressedVariants: compressedAssets.size,
    requestLog,
    markLog: () => requestLog.length,
    logSince: (mark) => requestLog.slice(mark),
    url: `http://127.0.0.1:${server.address().port}/bench.html`
  };
}

function findAsset(directory, prefix, extension) {
  const file = readdirSync(directory).find((name) => name.startsWith(prefix) && name.endsWith(extension));
  if (file === undefined) {
    throw new Error(`Missing built asset ${prefix}*${extension} in ${directory}`);
  }
  return path.join(directory, file);
}

async function measureArtifact(filePath, label) {
  const data = await readFile(filePath);
  return {
    label,
    path: path.relative(process.cwd(), filePath),
    bytes: data.length,
    gzipBytes: gzipData(data).length,
    brotliBytes: brotliData(data).length,
    sha256: sha256(data)
  };
}

async function measureArtifactGroup(files) {
  const measured = [];
  for (const [label, filePath] of files) {
    measured.push(await measureArtifact(filePath, label));
  }
  const total = measured.reduce(
    (accumulator, file) => ({
      bytes: accumulator.bytes + file.bytes,
      gzipBytes: accumulator.gzipBytes + file.gzipBytes,
      brotliBytes: accumulator.brotliBytes + file.brotliBytes
    }),
    { bytes: 0, gzipBytes: 0, brotliBytes: 0 }
  );
  return { files: measured, total };
}

function measurePackageArchive() {
  const result = spawnSync('npm', ['pack', '--dry-run', '--json'], { encoding: 'utf8' });
  if (result.status !== 0) {
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    throw new Error('npm pack --dry-run --json failed');
  }
  const parsed = JSON.parse(result.stdout)[0];
  return {
    fileCount: parsed.files.length,
    sizeBytes: parsed.size,
    unpackedSizeBytes: parsed.unpackedSize,
    files: parsed.files.map((file) => ({ path: file.path, sizeBytes: file.size }))
  };
}

async function measureArtifactInventory() {
  const distAssets = path.join(DIST, 'assets');
  const libAssets = path.join(DIST, 'lib', 'assets');
  const library = await measureArtifactGroup([
    ['library entry', path.join(DIST, 'lib', 'gin.js')],
    ['library worker', findAsset(libAssets, 'worker-', '.js')],
    ['library WASM', findAsset(libAssets, 'vips-', '.wasm')]
  ]);
  const demoBench = await measureArtifactGroup([
    ['benchmark entry', findAsset(distAssets, 'bench-', '.js')],
    ['Gin browser chunk', findAsset(distAssets, 'gin-', '.js')],
    ['demo worker', findAsset(distAssets, 'worker-', '.js')],
    ['demo WASM', findAsset(distAssets, 'vips-', '.wasm')]
  ]);
  const demoMain = await measureArtifactGroup([
    ['demo entry', findAsset(distAssets, 'main-', '.js')],
    ['Gin browser chunk', findAsset(distAssets, 'gin-', '.js')],
    ['demo worker', findAsset(distAssets, 'worker-', '.js')],
    ['demo WASM', findAsset(distAssets, 'vips-', '.wasm')]
  ]);
  return {
    compression: compressionConfig,
    library,
    demoBench,
    demoMain,
    packageArchive: measurePackageArchive()
  };
}

function summarizeNetworkEntries(entries) {
  const categories = {};
  const encodings = {};
  const acceptEncodings = [...new Set(entries.map((entry) => entry.acceptEncoding).filter((value) => value !== ''))];
  for (const entry of entries) {
    categories[entry.category] ??= {
      requests: 0,
      status200: 0,
      status304: 0,
      uncompressedBytes: 0,
      sentBytes: 0,
      encodings: {}
    };
    const category = categories[entry.category];
    category.requests += 1;
    category.uncompressedBytes += entry.uncompressedBytes;
    category.sentBytes += entry.sentBytes;
    if (entry.status === 200) {
      category.status200 += 1;
    } else if (entry.status === 304) {
      category.status304 += 1;
    }
    category.encodings[entry.encoding] = (category.encodings[entry.encoding] ?? 0) + 1;
    encodings[entry.encoding] = (encodings[entry.encoding] ?? 0) + 1;
  }
  return {
    requests: entries.length,
    status200: entries.filter((entry) => entry.status === 200).length,
    status304: entries.filter((entry) => entry.status === 304).length,
    uncompressedBytes: entries.reduce((sum, entry) => sum + entry.uncompressedBytes, 0),
    uncompressedResponseBytes: entries.filter((entry) => entry.status === 200).reduce((sum, entry) => sum + entry.uncompressedBytes, 0),
    revalidatedUncompressedBytes: entries.filter((entry) => entry.status === 304).reduce((sum, entry) => sum + entry.uncompressedBytes, 0),
    sentBytes: entries.reduce((sum, entry) => sum + entry.sentBytes, 0),
    encodings,
    acceptEncodings,
    categories
  };
}

function summarizeNullable(values) {
  return values.length === 0 ? null : summarize(values);
}

function aggregateNetworkPhase(samples, phase) {
  const summaries = samples.map((sample) => sample[phase].networkSummary);
  const scalar = (name) => summarize(summaries.map((summary) => summary[name]));
  const categoryNames = [...new Set(summaries.flatMap((summary) => Object.keys(summary.categories)))].sort();
  const categories = {};
  for (const category of categoryNames) {
    const rows = summaries.map((summary) => summary.categories[category]).filter((row) => row !== undefined);
    categories[category] = {
      requests: summarize(rows.map((row) => row.requests)),
      status200: summarize(rows.map((row) => row.status200)),
      status304: summarize(rows.map((row) => row.status304)),
      uncompressedBytes: summarize(rows.map((row) => row.uncompressedBytes)),
      sentBytes: summarize(rows.map((row) => row.sentBytes))
    };
  }
  return {
    requests: scalar('requests'),
    status200: scalar('status200'),
    status304: scalar('status304'),
    uncompressedBytes: scalar('uncompressedBytes'),
    uncompressedResponseBytes: scalar('uncompressedResponseBytes'),
    revalidatedUncompressedBytes: scalar('revalidatedUncompressedBytes'),
    sentBytes: scalar('sentBytes'),
    acceptEncodings: [...new Set(summaries.flatMap((summary) => summary.acceptEncodings))],
    categories
  };
}

async function launchPersistentBrowserOnce(browserType, profileDir) {
  const launchStarted = performance.now();
  try {
    const context = await browserType.launchPersistentContext(profileDir, { headless: true });
    const browserLaunchMs = performance.now() - launchStarted;
    return {
      context,
      profileDir,
      browserLaunchMs,
      browserVersion: context.browser()?.version() ?? 'unknown',
      cleanup: async () => {
        await context.close();
        await rm(profileDir, { recursive: true, force: true });
      }
    };
  } catch (error) {
    await rm(profileDir, { recursive: true, force: true });
    throw error;
  }
}

async function launchPersistentBrowser(browserType) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const profileDir = await mkdtemp(path.join(os.tmpdir(), 'gin-startup-profile-'));
    try {
      return {
        ...(await launchPersistentBrowserOnce(browserType, profileDir)),
        launchAttempts: attempt
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function evaluateColdUse(page, definition, usePreheat) {
  return page.evaluate(async ({ caseDefinition, preheat }) => globalThis.ginBenchmark.coldUse(caseDefinition, preheat), {
    caseDefinition: definition,
    preheat: usePreheat
  });
}

async function measureCacheSample(browserType, serverHandle, definition, experiment, iteration) {
  const baseline = scanPlaywrightProcesses();
  const launched = await launchPersistentBrowser(browserType);
  try {
    const page = launched.context.pages()[0] ?? (await launched.context.newPage());
    const firstMark = serverHandle.markLog();
    const firstNavigationStarted = performance.now();
    await page.goto(serverHandle.url, { waitUntil: 'load' });
    const firstNavigationMs = performance.now() - firstNavigationStarted;
    await waitBenchmarkApi(page);
    const firstUse = await evaluateColdUse(page, definition, false);
    const firstEntries = serverHandle.logSince(firstMark);

    const secondMark = serverHandle.markLog();
    const secondNavigationStarted = performance.now();
    if (experiment === 'navigation') {
      await page.goto(serverHandle.url, { waitUntil: 'load' });
    } else {
      await page.reload({ waitUntil: 'load' });
    }
    const secondNavigationMs = performance.now() - secondNavigationStarted;
    await waitBenchmarkApi(page);
    const secondUse = await evaluateColdUse(page, definition, false);
    const secondEntries = serverHandle.logSince(secondMark);

    return {
      iteration,
      experiment,
      browserLaunchMs: launched.browserLaunchMs,
      launchAttempts: launched.launchAttempts,
      first: {
        navigationMs: firstNavigationMs,
        use: firstUse,
        networkSummary: summarizeNetworkEntries(firstEntries),
        networkEntries: firstEntries
      },
      second: {
        navigationMs: secondNavigationMs,
        use: secondUse,
        networkSummary: summarizeNetworkEntries(secondEntries),
        networkEntries: secondEntries
      },
      osMemoryAfterSecondUse: browserMemorySince(baseline)
    };
  } finally {
    await launched.cleanup();
  }
}

function aggregateCacheSamples(samples) {
  return {
    sampleCount: samples.length,
    first: aggregateNetworkPhase(samples, 'first'),
    second: aggregateNetworkPhase(samples, 'second'),
    firstUseMs: summarize(samples.map((sample) => sample.first.use.totalFirstUseMs)),
    secondUseMs: summarize(samples.map((sample) => sample.second.use.totalFirstUseMs)),
    firstNavigationMs: summarize(samples.map((sample) => sample.first.navigationMs)),
    secondNavigationMs: summarize(samples.map((sample) => sample.second.navigationMs))
  };
}

async function measureCacheBrowser(browserType, serverProfiles, definition) {
  const result = {};
  const specs = [
    ['identity-no-store', serverProfiles.identityNoStore, QUICK ? 1 : IDENTITY_CACHE_REPEATS],
    ['compressed-no-store', serverProfiles.compressedNoStore, QUICK ? 1 : CACHE_REPEATS],
    ['compressed-immutable-hash', serverProfiles.compressedImmutableHash, QUICK ? 1 : CACHE_REPEATS]
  ];
  for (const [profileName, serverHandle, repeats] of specs) {
    result[profileName] = {};
    for (const experiment of ['navigation', 'reload']) {
      const samples = [];
      for (let iteration = 0; iteration < repeats; iteration += 1) {
        samples.push(await measureCacheSample(browserType, serverHandle, definition, experiment, iteration));
      }
      result[profileName][experiment] = {
        repeats,
        samples,
        aggregate: aggregateCacheSamples(samples)
      };
    }
  }
  return result;
}

async function measureColdStartsPersistent(browserType, url, definition, count, usePreheat) {
  const samples = [];
  let version = 'unknown';
  for (let iteration = 0; iteration < count; iteration += 1) {
    const baseline = scanPlaywrightProcesses();
    const launched = await launchPersistentBrowser(browserType);
    version = launched.browserVersion;
    try {
      const page = launched.context.pages()[0] ?? (await launched.context.newPage());
      const navigationStarted = performance.now();
      await page.goto(url, { waitUntil: 'load' });
      const navigationMs = performance.now() - navigationStarted;
      await waitBenchmarkApi(page);
      const firstUse = await evaluateColdUse(page, definition, usePreheat);
      samples.push({
        iteration,
        browserLaunchMs: launched.browserLaunchMs,
        launchAttempts: launched.launchAttempts,
        navigationMs,
        ...firstUse,
        approximateEndToEndMs:
          launched.browserLaunchMs + navigationMs + (usePreheat ? firstUse.totalIncludingPreheatMs : firstUse.totalFirstUseMs),
        osMemoryAfterFirstUse: browserMemorySince(baseline)
      });
    } finally {
      await launched.cleanup();
    }
  }
  return { browserVersion: version, samples };
}

function summarizeColdMemory(samples) {
  const rss = samples.map((sample) => sample.osMemoryAfterFirstUse.totalRssKb);
  const pssValues = samples.map((sample) => sample.osMemoryAfterFirstUse.totalPssKb).filter((value) => value !== null);
  return {
    afterFirstUseRssKb: summarize(rss),
    afterFirstUsePssKb: pssValues.length === samples.length ? summarize(pssValues) : null,
    jsHeapAfterUseBytes: summarizeNullable(
      samples.map((sample) => sample.memoryAfter.usedJSHeapSize).filter((value) => value !== undefined)
    )
  };
}

async function probePersistentBrowser(browserType) {
  const launched = await launchPersistentBrowser(browserType);
  const version = launched.browserVersion;
  await launched.cleanup();
  return version;
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

async function measureStartupBrowser(browserType, serverProfiles, coldCase) {
  try {
    const browserVersion = await probePersistentBrowser(browserType);
    const cache = await measureCacheBrowser(browserType, serverProfiles, coldCase);
    const coldWithoutPreheat = await measureColdStartsPersistent(
      browserType,
      serverProfiles.compressedImmutableHash.url,
      coldCase,
      QUICK ? 1 : COLD_STARTS,
      false
    );
    const coldWithPreheat = await measureColdStartsPersistent(
      browserType,
      serverProfiles.compressedImmutableHash.url,
      coldCase,
      QUICK ? 1 : COLD_STARTS,
      true
    );
    return {
      browserVersion,
      cache,
      cold: {
        withoutPreheat: {
          samples: coldWithoutPreheat.samples,
          summary: summarizeCold(coldWithoutPreheat),
          memory: summarizeColdMemory(coldWithoutPreheat.samples)
        },
        withPreheat: {
          samples: coldWithPreheat.samples,
          summary: summarizeCold(coldWithPreheat),
          memory: summarizeColdMemory(coldWithPreheat.samples)
        }
      }
    };
  } catch (error) {
    return {
      browserVersion: 'NOT TESTED',
      launchError: errorText(error),
      cache: null,
      cold: null
    };
  }
}

function markdownBytes(value) {
  return value === null || value === undefined ? 'NOT MEASURED' : Math.round(value).toLocaleString('en-US');
}

function makeStartupAuditMarkdown(data) {
  const lines = [];
  lines.push('# Gin startup and weight audit');
  lines.push('');
  lines.push(`- Date: ${data.createdAt}`);
  lines.push(`- Commit: \`${data.git.commit}\`${data.git.dirty ? ' (working tree dirty when run)' : ''}`);
  lines.push(`- Branch: \`${data.git.branch}\``);
  lines.push(
    `- System: ${data.environment.platform}; CPU: ${data.environment.cpuModel}; logical cores: ${data.environment.logicalCores}; memory: ${(data.environment.totalMemoryBytes / 1024 ** 3).toFixed(1)} GiB`
  );
  lines.push(
    `- Offline compression: gzip level ${data.artifactInventory.compression.gzip.level}; brotli quality ${data.artifactInventory.compression.brotli.quality}.`
  );
  lines.push('');
  lines.push('## Library artifact weight');
  lines.push('');
  lines.push('| Component | Raw bytes | gzip bytes | brotli bytes |');
  lines.push('|---|---:|---:|---:|');
  for (const file of data.artifactInventory.library.files) {
    lines.push(`| ${file.label} | ${markdownBytes(file.bytes)} | ${markdownBytes(file.gzipBytes)} | ${markdownBytes(file.brotliBytes)} |`);
  }
  lines.push(
    `| Minimum total | ${markdownBytes(data.artifactInventory.library.total.bytes)} | ${markdownBytes(data.artifactInventory.library.total.gzipBytes)} | ${markdownBytes(data.artifactInventory.library.total.brotliBytes)} |`
  );
  lines.push('');
  lines.push(
    `Package dry run: ${data.artifactInventory.packageArchive.fileCount} files, ${markdownBytes(data.artifactInventory.packageArchive.sizeBytes)} compressed bytes, ${markdownBytes(data.artifactInventory.packageArchive.unpackedSizeBytes)} unpacked bytes.`
  );
  lines.push('');
  lines.push('## First-load transfer by profile');
  lines.push('');
  lines.push('| Browser | Profile | Requests | Sent bytes median | Uncompressed response bytes median | Accepted encodings observed |');
  lines.push('|---|---|---:|---:|---:|---|');
  for (const [browserName, browser] of Object.entries(data.browsers)) {
    if (browser.cache === null) {
      lines.push(`| ${browserName} | all | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED |`);
      continue;
    }
    for (const [profileName, profile] of Object.entries(browser.cache)) {
      const first = profile.navigation.aggregate.first;
      lines.push(
        `| ${browserName} | ${profileName} | ${markdownNumber(first.requests.median, 0)} | ${markdownBytes(first.sentBytes.median)} | ${markdownBytes(first.uncompressedResponseBytes.median)} | ${first.acceptEncodings.join('; ') || 'none'} |`
      );
    }
  }
  lines.push('');
  lines.push('## Repeat-view transfer');
  lines.push('');
  lines.push('| Browser | Profile | Experiment | Requests median | Sent bytes median | 304 responses median |');
  lines.push('|---|---|---|---:|---:|---:|');
  for (const [browserName, browser] of Object.entries(data.browsers)) {
    if (browser.cache === null) {
      continue;
    }
    for (const [profileName, profile] of Object.entries(browser.cache)) {
      for (const [experimentName, experiment] of Object.entries(profile)) {
        const second = experiment.aggregate.second;
        lines.push(
          `| ${browserName} | ${profileName} | ${experimentName} | ${markdownNumber(second.requests.median, 0)} | ${markdownBytes(second.sentBytes.median)} | ${markdownNumber(second.status304.median, 0)} |`
        );
      }
    }
  }
  lines.push('');
  lines.push('## Cold start and preheat');
  lines.push('');
  lines.push(
    '| Browser | Mode | First process ms median/p95 | Post-preheat first use ms median | Total incl. preheat ms median | End-to-end ms median |'
  );
  lines.push('|---|---|---:|---:|---:|---:|');
  for (const [browserName, browser] of Object.entries(data.browsers)) {
    if (browser.cold === null) {
      lines.push(`| ${browserName} | both | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED |`);
      continue;
    }
    for (const [modeName, mode] of Object.entries(browser.cold)) {
      lines.push(
        `| ${browserName} | ${modeName} | ${markdownNumber(mode.summary.firstProcess.median)} / ${markdownNumber(mode.summary.firstProcess.p95)} | ${markdownNumber(mode.summary.totalFirstUse.median)} | ${markdownNumber(mode.summary.totalIncludingPreheat.median)} | ${markdownNumber(mode.summary.approximateEndToEnd.median)} |`
      );
    }
  }
  lines.push('');
  lines.push('## Memory after first use');
  lines.push('');
  lines.push('| Browser | Mode | RSS KiB median | PSS KiB median | JS heap bytes median |');
  lines.push('|---|---|---:|---:|---:|');
  for (const [browserName, browser] of Object.entries(data.browsers)) {
    if (browser.cold === null) {
      continue;
    }
    for (const [modeName, mode] of Object.entries(browser.cold)) {
      lines.push(
        `| ${browserName} | ${modeName} | ${markdownNumber(mode.memory.afterFirstUseRssKb.median, 0)} | ${mode.memory.afterFirstUsePssKb === null ? 'NOT MEASURED' : markdownNumber(mode.memory.afterFirstUsePssKb.median, 0)} | ${mode.memory.jsHeapAfterUseBytes === null ? 'NOT TESTED' : markdownNumber(mode.memory.jsHeapAfterUseBytes.median, 0)} |`
      );
    }
  }
  lines.push('');
  lines.push('## NOT TESTED / limits');
  lines.push('');
  for (const [browserName, browser] of Object.entries(data.browsers)) {
    if (browser.launchError !== undefined) {
      lines.push(`- ${browserName}: NOT TESTED locally. Launch error: \`${browser.launchError.split('\n')[0]}\``);
    }
  }
  lines.push('- Localhost HTTP in Playwright is not a production HTTPS hosting environment.');
  lines.push('- Operating-system caches were not cleared and memory is an approximate `/proc` RSS/PSS measurement.');
  lines.push('- `performance.memory` does not exist in Firefox/WebKit in this configuration; JS heap there is NOT TESTED.');
  lines.push('');
  return `${lines.join('\n')}\n`;
}

async function runStartupAudit(fixtures, cases) {
  const coldCase = cases.find((definition) => definition.id === 'jpeg-media');
  const artifactInventory = await measureArtifactInventory();
  const identityNoStore = await startServer({ cacheProfile: 'no-store', compression: false });
  const compressedNoStore = await startServer({ cacheProfile: 'no-store', compression: true });
  const compressedImmutableHash = await startServer({ cacheProfile: 'cacheable', compression: true });
  const serverProfiles = { identityNoStore, compressedNoStore, compressedImmutableHash };
  const startedAt = new Date().toISOString();
  try {
    const browsers = {};
    for (const [browserName, browserType] of [
      ['chromium', chromium],
      ['firefox', firefox],
      ['webkit', webkit]
    ]) {
      browsers[browserName] = await measureStartupBrowser(browserType, serverProfiles, coldCase);
    }
    const data = {
      schema: 'gin-startup-audit-v1',
      createdAt: startedAt,
      finishedAt: new Date().toISOString(),
      git: gitInfo(),
      environment: environmentInfo(),
      methodology: {
        cacheRepeats: QUICK ? 1 : CACHE_REPEATS,
        identityCacheRepeats: QUICK ? 1 : IDENTITY_CACHE_REPEATS,
        coldStartsPerMode: QUICK ? 1 : COLD_STARTS,
        cacheProfiles: {
          'identity-no-store': 'identity encoding plus Cache-Control: no-store',
          'compressed-no-store': 'negotiated brotli/gzip plus Cache-Control: no-store',
          'compressed-immutable-hash':
            'negotiated brotli/gzip; hashed assets immutable, non-hashed responses no-cache with ETag revalidation'
        },
        cacheExperiments: [
          'first load',
          'second normal navigation in the same persistent profile',
          'explicit reload in a separate persistent profile'
        ],
        compression: compressionConfig,
        quick: QUICK,
        browserLaunchRetry:
          'each persistent browser launch was retried at most twice after a process-level launch failure; only successful launches entered samples'
      },
      fixtures: fixtures.filter((fixture) => fixture.id === 'jpeg-media'),
      artifactInventory,
      servers: Object.fromEntries(
        Object.entries(serverProfiles).map(([name, handle]) => [
          name,
          {
            cacheProfile: handle.cacheProfile,
            compression: handle.compression,
            precompressedVariants: handle.precompressedVariants
          }
        ])
      ),
      browsers
    };
    await mkdir(path.dirname(OUTPUT), { recursive: true });
    await mkdir(path.dirname(MARKDOWN), { recursive: true });
    await writeFile(OUTPUT, `${JSON.stringify(data, null, 2)}\n`);
    await writeFile(MARKDOWN, makeStartupAuditMarkdown(data));
    console.log(JSON.stringify({ output: OUTPUT, markdown: MARKDOWN }, null, 2));
  } finally {
    for (const handle of Object.values(serverProfiles)) {
      handle.server.closeAllConnections();
      await new Promise((resolve) => handle.server.close(resolve));
    }
  }
}

function rotate(values, offset) {
  if (values.length === 0) {
    return values;
  }
  const normalized = offset % values.length;
  return values.slice(normalized).concat(values.slice(0, normalized));
}

function quantile(sortedValues, q) {
  if (sortedValues.length === 0) {
    return null;
  }
  if (sortedValues.length === 1) {
    return sortedValues[0];
  }
  const position = (sortedValues.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const fraction = position - lower;
  return sortedValues[lower] * (1 - fraction) + sortedValues[upper] * fraction;
}

function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return {
    count: values.length,
    min: sorted[0],
    median: quantile(sorted, 0.5),
    p95: quantile(sorted, 0.95),
    max: sorted[sorted.length - 1],
    mean,
    stdev: Math.sqrt(variance)
  };
}

function median(values) {
  return quantile(
    [...values].sort((a, b) => a - b),
    0.5
  );
}

function summarizeAcrossRuns(runResults) {
  const runMedians = runResults.map((result) => result.stats.median);
  const pooled = runResults.flatMap((result) => result.durationsMs);
  const medianOfMedians = quantile(
    [...runMedians].sort((a, b) => a - b),
    0.5
  );
  const minRunMedian = Math.min(...runMedians);
  const maxRunMedian = Math.max(...runMedians);
  return {
    runMediansMs: runMedians,
    medianOfRunMediansMs: medianOfMedians,
    minRunMedianMs: minRunMedian,
    maxRunMedianMs: maxRunMedian,
    runMedianSpreadMs: maxRunMedian - minRunMedian,
    runMedianSpreadPct: medianOfMedians === 0 ? 0 : ((maxRunMedian - minRunMedian) / medianOfMedians) * 100,
    pooled: summarize(pooled)
  };
}

function scanPlaywrightProcesses() {
  const rows = [];
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) {
      continue;
    }
    const pid = Number(entry);
    let cmdline = '';
    let exe = '';
    try {
      cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ');
    } catch {
      continue;
    }
    try {
      exe = readlinkSync(`/proc/${pid}/exe`);
    } catch {
      // Some processes exit between reads and are omitted.
    }
    const haystack = `${cmdline} ${exe}`;
    if (!haystack.includes('/ms-playwright/')) {
      continue;
    }

    let rssKb = 0;
    let pssKb = null;
    try {
      const status = readFileSync(`/proc/${pid}/status`, 'utf8');
      rssKb = Number(status.match(/^VmRSS:\s+(\d+) kB/m)?.[1] ?? 0);
    } catch {
      continue;
    }
    try {
      const rollup = readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
      const value = rollup.match(/^Pss:\s+(\d+) kB/m)?.[1];
      if (value !== undefined) {
        pssKb = Number(value);
      }
    } catch {
      pssKb = null;
    }
    rows.push({ pid, rssKb, pssKb, command: cmdline.trim().slice(0, 180) });
  }
  return rows;
}

function browserMemorySince(baselineRows) {
  const baseline = new Set(baselineRows.map((row) => row.pid));
  const rows = scanPlaywrightProcesses().filter((row) => !baseline.has(row.pid));
  return {
    method:
      'Sum of VmRSS and Pss from /proc for new processes whose executable/command is under ms-playwright; Pss may remain NOT MEASURED if the kernel does not expose it.',
    processCount: rows.length,
    totalRssKb: rows.reduce((sum, row) => sum + row.rssKb, 0),
    totalPssKb: rows.every((row) => row.pssKb !== null) ? rows.reduce((sum, row) => sum + (row.pssKb ?? 0), 0) : null,
    processes: rows
      .sort((a, b) => b.rssKb - a.rssKb)
      .slice(0, 8)
      .map((row) => ({ pid: row.pid, rssKb: row.rssKb, pssKb: row.pssKb, command: row.command }))
  };
}

function gitInfo() {
  const run = (args) => spawnSync('git', args, { encoding: 'utf8' }).stdout.trim();
  return {
    commit: run(['rev-parse', 'HEAD']),
    branch: run(['branch', '--show-current']),
    dirty: run(['status', '--porcelain']).length > 0
  };
}

function environmentInfo() {
  const cpu = os.cpus()[0];
  return {
    platform: `${os.type()} ${os.release()} ${os.arch()}`,
    cpuModel: cpu?.model ?? 'unknown',
    logicalCores: os.cpus().length,
    totalMemoryBytes: os.totalmem(),
    node: process.version,
    userAgentHarness: 'Playwright local',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
  };
}

async function waitBenchmarkApi(page) {
  await page.waitForFunction(() => globalThis.ginBenchmark !== undefined, null, { timeout: 30_000 });
}

function greaterMemorySnapshot(current, candidate) {
  if (candidate.totalRssKb > current.totalRssKb) {
    return candidate;
  }
  if (candidate.totalRssKb === current.totalRssKb && (candidate.totalPssKb ?? 0) > (current.totalPssKb ?? 0)) {
    return candidate;
  }
  return current;
}

async function measureParallelBatch(page, definition, jobs, baseline) {
  let peakMemory = browserMemorySince(baseline);
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      peakMemory = greaterMemorySnapshot(peakMemory, browserMemorySince(baseline));
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  })();
  try {
    const result = await page.evaluate(
      async ({ caseDefinition, jobCount }) => globalThis.ginBenchmark.runParallelBatch(caseDefinition, jobCount),
      { caseDefinition: definition, jobCount: jobs }
    );
    return {
      ...result,
      osMemoryPeakDuringBatch: peakMemory,
      osMemoryAfterBatch: browserMemorySince(baseline)
    };
  } finally {
    sampling = false;
    await sampler;
  }
}

async function measureHotRun(browserType, browserName, url, cases, runIndex, options) {
  const baseline = scanPlaywrightProcesses();
  const browser = await browserType.launch({ headless: true });
  const version = browser.version();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    if (options.cpuRate !== undefined) {
      const session = await context.newCDPSession(page);
      await session.send('Emulation.setCPUThrottlingRate', { rate: options.cpuRate });
    }
    await page.goto(url, { waitUntil: 'load' });
    await waitBenchmarkApi(page);

    const orderedCases = rotate(cases, runIndex);
    const caseResults = [];
    for (const definition of orderedCases) {
      const result = await page.evaluate(
        async ({ caseDefinition, iterations, warmups }) => globalThis.ginBenchmark.runHot(caseDefinition, iterations, warmups),
        { caseDefinition: definition, iterations: EFFECTIVE_HOT_ITERATIONS, warmups: EFFECTIVE_WARMUPS }
      );
      caseResults.push({
        ...result,
        stats: summarize(result.durationsMs)
      });
    }
    const batchResults = [];
    if (options.includeBatch !== false) {
      for (const definition of orderedCases.filter((item) => item.id === 'jpeg-media' || item.id === 'jpeg-grande')) {
        batchResults.push(await measureParallelBatch(page, definition, EFFECTIVE_BATCH_JOBS, baseline));
      }
    }
    if (browserName === 'webkit') {
      // WebKit can take one to two seconds to reflect worker memory release after recycling.
      await new Promise((resolve) => setTimeout(resolve, 2_100));
    }
    const osMemoryAfterHot = browserMemorySince(baseline);
    return {
      runIndex,
      browserVersion: version,
      cpuThrottlingRate: options.cpuRate ?? null,
      caseOrder: orderedCases.map((definition) => definition.id),
      cases: caseResults,
      batchCases: batchResults,
      osMemoryAfterHot
    };
  } finally {
    await browser.close();
  }
}

async function measureColdStarts(browserType, url, definition, count) {
  const samples = [];
  let version = 'unknown';
  for (let iteration = 0; iteration < count; iteration += 1) {
    const baseline = scanPlaywrightProcesses();
    const launchStarted = performance.now();
    const browser = await browserType.launch({ headless: true });
    const browserLaunchMs = performance.now() - launchStarted;
    version = browser.version();
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      const navigationStarted = performance.now();
      await page.goto(url, { waitUntil: 'load' });
      const navigationMs = performance.now() - navigationStarted;
      await waitBenchmarkApi(page);
      const firstUse = await page.evaluate(
        async ({ caseDefinition, usePreheat }) => globalThis.ginBenchmark.coldUse(caseDefinition, usePreheat),
        { caseDefinition: definition, usePreheat: PREHEAT_COLD }
      );
      samples.push({
        iteration,
        browserLaunchMs,
        navigationMs,
        ...firstUse,
        approximateEndToEndMs:
          browserLaunchMs + navigationMs + (PREHEAT_COLD ? firstUse.totalIncludingPreheatMs : firstUse.totalFirstUseMs),
        osMemoryAfterFirstUse: browserMemorySince(baseline)
      });
    } finally {
      await browser.close();
    }
  }
  return { browserVersion: version, samples };
}

function summarizeCold(cold) {
  const pick = (name) => cold.samples.map((sample) => sample[name]);
  return {
    browserLaunch: summarize(pick('browserLaunchMs')),
    navigation: summarize(pick('navigationMs')),
    preheat: summarize(pick('preheatMs')),
    fixtureLoad: summarize(pick('fixtureMs')),
    firstProcess: summarize(pick('firstProcessMs')),
    totalFirstUse: summarize(pick('totalFirstUseMs')),
    totalIncludingPreheat: summarize(pick('totalIncludingPreheatMs')),
    approximateEndToEnd: summarize(pick('approximateEndToEndMs'))
  };
}

function aggregateBatchRuns(hotRuns) {
  const aggregate = {};
  const ids = [...new Set(hotRuns.flatMap((run) => (run.batchCases ?? []).map((result) => result.caseId)))];
  for (const id of ids) {
    const results = hotRuns.map((run) => run.batchCases?.find((result) => result.caseId === id)).filter((result) => result !== undefined);
    const walls = results.map((result) => result.wallMs);
    const throughputs = results.map((result) => result.throughputJobsPerSecond);
    const peakRss = results.map((result) => result.osMemoryPeakDuringBatch.totalRssKb);
    const peakPssValues = results.map((result) => result.osMemoryPeakDuringBatch.totalPssKb).filter((value) => value !== null);
    aggregate[id] = {
      jobs: results[0]?.jobs ?? 0,
      wallMedianMs: median(walls),
      wallSpreadMs: walls.length === 0 ? 0 : Math.max(...walls) - Math.min(...walls),
      throughputMedianJobsPerSecond: median(throughputs),
      peakRssKb: summarize(peakRss),
      peakPssKb: peakPssValues.length === results.length ? summarize(peakPssValues) : null,
      wallsMs: walls
    };
  }
  return aggregate;
}

function aggregateHotRuns(hotRuns, cases) {
  const aggregate = {};
  for (const definition of cases) {
    const results = hotRuns.map((run) => run.cases.find((result) => result.caseId === definition.id));
    if (results.some((result) => result === undefined)) {
      throw new Error(`Missing results for ${definition.id}`);
    }
    aggregate[definition.id] = summarizeAcrossRuns(results);
  }
  return aggregate;
}

function browserMemorySummary(hotRuns) {
  const rss = hotRuns.map((run) => run.osMemoryAfterHot.totalRssKb);
  const pssValues = hotRuns.map((run) => run.osMemoryAfterHot.totalPssKb).filter((value) => value !== null);
  return {
    afterHotRssKb: summarize(rss),
    afterHotPssKb: pssValues.length === hotRuns.length ? summarize(pssValues) : null
  };
}

function compareWithPrevious(data, previousPath) {
  if (previousPath === null || !existsSync(previousPath)) {
    return null;
  }
  const previous = JSON.parse(readFileSync(previousPath, 'utf8'));
  const hot = {};
  for (const [browserName, browser] of Object.entries(data.browsers)) {
    hot[browserName] = {};
    for (const [caseId, current] of Object.entries(browser.hotByCase)) {
      const before = previous.browsers?.[browserName]?.hotByCase?.[caseId]?.medianOfRunMediansMs;
      hot[browserName][caseId] =
        before === undefined
          ? null
          : {
              beforeMs: before,
              afterMs: current.medianOfRunMediansMs,
              deltaMs: current.medianOfRunMediansMs - before,
              ratio: before === 0 ? null : current.medianOfRunMediansMs / before
            };
    }
  }
  const cold = {};
  for (const [browserName, browser] of Object.entries(data.browsers)) {
    const before = previous.browsers?.[browserName]?.coldSummary?.firstProcess?.median;
    const after = browser.coldSummary.firstProcess.median;
    cold[browserName] =
      before === undefined
        ? null
        : {
            beforeMs: before,
            afterMs: after,
            deltaMs: after - before,
            ratio: before === 0 ? null : after / before
          };
  }
  const batch = {};
  for (const [browserName, browser] of Object.entries(data.browsers)) {
    batch[browserName] = {};
    for (const [caseId, current] of Object.entries(browser.batchByCase ?? {})) {
      const before = previous.browsers?.[browserName]?.batchByCase?.[caseId]?.wallMedianMs;
      batch[browserName][caseId] =
        before === undefined
          ? null
          : {
              beforeMs: before,
              afterMs: current.wallMedianMs,
              deltaMs: current.wallMedianMs - before,
              ratio: before === 0 ? null : current.wallMedianMs / before
            };
    }
  }
  return {
    path: previousPath,
    previousLabel: previous.label ?? 'unlabeled',
    previousCommit: previous.git?.commit ?? null,
    hot,
    cold,
    batch
  };
}

function markdownNumber(value, digits = 1) {
  return value === null || value === undefined ? 'NOT MEASURED' : value.toFixed(digits);
}

function makeMarkdown(data) {
  const lines = [];
  lines.push(`# Gin benchmark ${data.label}`);
  lines.push('');
  lines.push(`- Date: ${data.createdAt}`);
  lines.push(`- Commit: \`${data.git.commit}\`${data.git.dirty ? ' (working tree dirty when run)' : ''}`);
  lines.push(`- Branch: \`${data.git.branch}\``);
  lines.push(
    `- System: ${data.environment.platform}; CPU: ${data.environment.cpuModel}; logical cores: ${data.environment.logicalCores}; memory: ${(data.environment.totalMemoryBytes / 1024 ** 3).toFixed(1)} GiB`
  );
  lines.push('');
  lines.push('## Methodology');
  lines.push('');
  lines.push(`- ${data.methodology.runs} independent runs per browser; each run used a fresh browser process and profile.`);
  lines.push(
    `- ${data.methodology.hotIterations} hot repetitions per case after ${data.methodology.warmups} warmups; case order rotated between runs.`
  );
  lines.push(
    `- ${data.methodology.coldStarts} cold starts per browser with fresh process/profile; operating-system caches were not cleared.`
  );
  lines.push(
    '- Cold start measured with the `jpeg-media` case; browser startup, navigation, first operation and approximate end-to-end total are reported separately.'
  );
  if (data.methodology.preheatCold) {
    lines.push(
      '- Cold starts called `preheat()` before fixture loading; preheat time, post-preheat first use and total including preheat are reported separately.'
    );
  }
  lines.push(
    '- Browser memory: sum of RSS/Pss for new processes under ms-playwright. RSS can overcount shared pages; Pss is reported when exposed by the kernel. WebKit memory is read after a 2.1 second cooldown so worker recycling can be reflected.'
  );
  lines.push(
    '- JS memory: `performance.memory` when available. It does not exist in Firefox and WebKit in this configuration, so browser-specific JS heap is NOT TESTED there.'
  );
  lines.push('');
  lines.push('## Cases and fixtures');
  lines.push('');
  lines.push('| Case | Input | Pixels | Bytes | SHA-256 |');
  lines.push('|---|---:|---:|---:|---|');
  for (const fixture of data.fixtures) {
    lines.push(
      `| ${fixture.id} | ${fixture.width} × ${fixture.height} | ${fixture.pixels} | ${fixture.bytes} | \`${fixture.sha256.slice(0, 16)}…\` |`
    );
  }
  lines.push('');
  lines.push('## Hot: median of medians');
  lines.push('');
  lines.push('| Browser | Case | Median of medians ms | Spread ms | Global p95 ms | Output bytes |');
  lines.push('|---|---|---:|---:|---:|---:|');
  for (const [browserName, browser] of Object.entries(data.browsers)) {
    for (const [caseId, summary] of Object.entries(browser.hotByCase)) {
      const outputBytes = browser.hotRuns[0].cases.find((result) => result.caseId === caseId)?.output.outputBytes ?? 0;
      lines.push(
        `| ${browserName} | ${caseId} | ${markdownNumber(summary.medianOfRunMediansMs)} | ${markdownNumber(summary.runMedianSpreadMs)} | ${markdownNumber(summary.pooled.p95)} | ${outputBytes} |`
      );
    }
  }
  lines.push('');
  lines.push('## Parallel batches');
  lines.push('');
  lines.push(`- ${data.methodology.batchJobs} concurrent jobs per batch for \`jpeg-media\` and \`jpeg-grande\` within each hot run.`);
  lines.push('');
  lines.push('| Browser | Case | Wall median ms | Spread ms | Jobs/s | Median peak RSS KiB | Median peak PSS KiB |');
  lines.push('|---|---|---:|---:|---:|---:|---:|');
  for (const [browserName, browser] of Object.entries(data.browsers)) {
    for (const [caseId, summary] of Object.entries(browser.batchByCase ?? {})) {
      lines.push(
        `| ${browserName} | ${caseId} | ${markdownNumber(summary.wallMedianMs)} | ${markdownNumber(summary.wallSpreadMs)} | ${markdownNumber(summary.throughputMedianJobsPerSecond, 2)} | ${markdownNumber(summary.peakRssKb.median, 0)} | ${summary.peakPssKb === null ? 'NOT MEASURED' : markdownNumber(summary.peakPssKb.median, 0)} |`
      );
    }
  }
  if (data.chromiumCpu4x !== null) {
    lines.push('');
    lines.push('## Chromium with CPU 4×');
    lines.push('');
    lines.push('| Case | Median ms | p95 ms | Minimum ms | Maximum ms |');
    lines.push('|---|---:|---:|---:|---:|');
    const run = data.chromiumCpu4x.hotRuns[0];
    for (const result of run.cases) {
      lines.push(
        `| ${result.caseId} | ${markdownNumber(result.stats.median)} | ${markdownNumber(result.stats.p95)} | ${markdownNumber(result.stats.min)} | ${markdownNumber(result.stats.max)} |`
      );
    }
  }
  lines.push('');
  lines.push('## Cold starts');
  lines.push('');
  if (data.methodology.preheatCold) {
    lines.push(
      '| Browser | Preheat median ms | First operation after preheat median ms | First-use total after preheat median ms | Total including preheat median ms | End-to-end median ms |'
    );
    lines.push('|---|---:|---:|---:|---:|---:|');
  } else {
    lines.push('| Browser | First operation median ms | First-use total median ms | End-to-end median ms | End-to-end p95 ms |');
    lines.push('|---|---:|---:|---:|---:|');
  }
  for (const [browserName, browser] of Object.entries(data.browsers)) {
    if (data.methodology.preheatCold) {
      lines.push(
        `| ${browserName} | ${markdownNumber(browser.coldSummary.preheat.median)} | ${markdownNumber(browser.coldSummary.firstProcess.median)} | ${markdownNumber(browser.coldSummary.totalFirstUse.median)} | ${markdownNumber(browser.coldSummary.totalIncludingPreheat.median)} | ${markdownNumber(browser.coldSummary.approximateEndToEnd.median)} |`
      );
    } else {
      lines.push(
        `| ${browserName} | ${markdownNumber(browser.coldSummary.firstProcess.median)} | ${markdownNumber(browser.coldSummary.totalFirstUse.median)} | ${markdownNumber(browser.coldSummary.approximateEndToEnd.median)} | ${markdownNumber(browser.coldSummary.approximateEndToEnd.p95)} |`
      );
    }
  }
  lines.push('');
  lines.push('## Memory after hot runs');
  lines.push('');
  lines.push('| Browser | Median RSS KiB | Median PSS KiB | Chromium JS heap |');
  lines.push('|---|---:|---:|---|');
  for (const [browserName, browser] of Object.entries(data.browsers)) {
    const heap = browserName === 'chromium' ? 'measured per case in JSON' : 'NOT TESTED: performance.memory unavailable';
    lines.push(
      `| ${browserName} | ${markdownNumber(browser.memorySummary.afterHotRssKb.median, 0)} | ${browser.memorySummary.afterHotPssKb === null ? 'NOT MEASURED' : markdownNumber(browser.memorySummary.afterHotPssKb.median, 0)} | ${heap} |`
    );
  }
  if (data.comparison !== null) {
    lines.push('');
    lines.push(`## Comparison against ${data.comparison.previousLabel}`);
    lines.push('');
    lines.push(`Reference: \`${data.comparison.path}\`, commit \`${data.comparison.previousCommit}\`.`);
    lines.push('');
    lines.push('| Browser | Case | Before ms | Now ms | Δ ms | Ratio |');
    lines.push('|---|---|---:|---:|---:|---:|');
    for (const [browserName, cases] of Object.entries(data.comparison.hot)) {
      for (const [caseId, comparison] of Object.entries(cases)) {
        if (comparison === null) {
          lines.push(`| ${browserName} | ${caseId} | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED |`);
        } else {
          lines.push(
            `| ${browserName} | ${caseId} | ${markdownNumber(comparison.beforeMs)} | ${markdownNumber(comparison.afterMs)} | ${markdownNumber(comparison.deltaMs)} | ${markdownNumber(comparison.ratio, 3)}× |`
          );
        }
      }
    }
    if (Object.values(data.comparison.batch ?? {}).some((cases) => Object.keys(cases).length > 0)) {
      lines.push('');
      lines.push('| Browser | Batch | Before wall ms | Now wall ms | Δ ms | Ratio |');
      lines.push('|---|---|---:|---:|---:|---:|');
      for (const [browserName, cases] of Object.entries(data.comparison.batch)) {
        for (const [caseId, comparison] of Object.entries(cases)) {
          if (comparison === null) {
            lines.push(`| ${browserName} | ${caseId} | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED |`);
          } else {
            lines.push(
              `| ${browserName} | ${caseId} | ${markdownNumber(comparison.beforeMs)} | ${markdownNumber(comparison.afterMs)} | ${markdownNumber(comparison.deltaMs)} | ${markdownNumber(comparison.ratio, 3)}× |`
            );
          }
        }
      }
    }
    lines.push('');
    lines.push('| Browser | Cold first operation before ms | Now ms | Δ ms | Ratio |');
    lines.push('|---|---:|---:|---:|---:|');
    for (const [browserName, comparison] of Object.entries(data.comparison.cold)) {
      if (comparison === null) {
        lines.push(`| ${browserName} | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED |`);
      } else {
        lines.push(
          `| ${browserName} | ${markdownNumber(comparison.beforeMs)} | ${markdownNumber(comparison.afterMs)} | ${markdownNumber(comparison.deltaMs)} | ${markdownNumber(comparison.ratio, 3)}× |`
        );
      }
    }
  }
  lines.push('');
  lines.push('## NOT TESTED / limits');
  lines.push('');
  lines.push('- Operating-system caches were not cleared and energy was not measured.');
  lines.push(
    '- Browser-specific JS heap in Firefox/WebKit is NOT TESTED because `performance.memory` is unavailable; process memory was measured through `/proc`.'
  );
  lines.push('- The RSS sum can overcount memory shared between processes; PSS is the less inflated reference when available.');
  lines.push('- CPU 4× was applied only to Chromium through CDP; this mechanism does not apply to Firefox/WebKit.');
  lines.push('');
  return `${lines.join('\n')}\n`;
}

async function main() {
  if (!existsSync(path.resolve('package.json'))) {
    throw new Error('Run scripts/benchmark.mjs from the repository root.');
  }

  const build = spawnSync('npm', ['run', 'build'], { encoding: 'utf8' });
  if (build.status !== 0) {
    process.stdout.write(build.stdout);
    process.stderr.write(build.stderr);
    throw new Error('npm run build failed before the benchmark');
  }

  const fixtures = await generateFixtures();
  if (process.argv.includes('--generate-only')) {
    console.log(
      JSON.stringify(
        fixtures.map(({ id, file, width, height, bytes, sha256 }) => ({ id, file, width, height, bytes, sha256 })),
        null,
        2
      )
    );
    return;
  }
  const cases = benchmarkCases(fixtures);
  if (STARTUP_AUDIT) {
    await runStartupAudit(fixtures, cases);
    return;
  }
  const coldCase = cases.find((definition) => definition.id === 'jpeg-media');
  const { server, url } = await startServer();
  const startedAt = new Date().toISOString();
  try {
    const browserTypes = [
      ['chromium', chromium],
      ['firefox', firefox],
      ['webkit', webkit]
    ];
    const browsers = {};
    for (const [browserName, browserType] of browserTypes) {
      const hotRuns = [];
      for (let runIndex = 0; runIndex < EFFECTIVE_RUNS; runIndex += 1) {
        hotRuns.push(await measureHotRun(browserType, browserName, url, cases, runIndex, {}));
      }
      const cold = await measureColdStarts(browserType, url, coldCase, EFFECTIVE_COLD_STARTS);
      browsers[browserName] = {
        browserVersion: hotRuns[0]?.browserVersion ?? cold.browserVersion,
        hotRuns,
        hotByCase: aggregateHotRuns(hotRuns, cases),
        batchByCase: aggregateBatchRuns(hotRuns),
        coldStarts: cold.samples,
        coldSummary: summarizeCold(cold),
        memorySummary: browserMemorySummary(hotRuns)
      };
    }

    const chromiumCpuRun = await measureHotRun(chromium, 'chromium', url, cases, 1, { cpuRate: 4, includeBatch: false });
    const data = {
      schema: 'gin-benchmark-m1-v1',
      label: LABEL,
      createdAt: startedAt,
      finishedAt: new Date().toISOString(),
      git: gitInfo(),
      environment: environmentInfo(),
      methodology: {
        runs: EFFECTIVE_RUNS,
        hotIterations: EFFECTIVE_HOT_ITERATIONS,
        warmups: EFFECTIVE_WARMUPS,
        coldStarts: EFFECTIVE_COLD_STARTS,
        caseOrderRotation: 'cyclic rotation by run index',
        coldCase: 'jpeg-media',
        preheatCold: PREHEAT_COLD,
        batchJobs: EFFECTIVE_BATCH_JOBS,
        batchCases: ['jpeg-media', 'jpeg-grande'],
        quick: QUICK
      },
      fixtures,
      cases,
      browsers,
      chromiumCpu4x: {
        cpuThrottlingRate: 4,
        hotRuns: [chromiumCpuRun]
      }
    };
    data.comparison = compareWithPrevious(data, COMPARE);

    await mkdir(path.dirname(OUTPUT), { recursive: true });
    await mkdir(path.dirname(MARKDOWN), { recursive: true });
    await writeFile(OUTPUT, `${JSON.stringify(data, null, 2)}\n`);
    await writeFile(MARKDOWN, makeMarkdown(data));
    console.log(
      JSON.stringify(
        {
          output: OUTPUT,
          markdown: MARKDOWN,
          browsers: Object.fromEntries(
            Object.entries(browsers).map(([name, browser]) => [
              name,
              Object.fromEntries(
                Object.entries(browser.hotByCase).map(([caseId, summary]) => [caseId, Number(summary.medianOfRunMediansMs.toFixed(2))])
              )
            ])
          ),
          coldMedianFirstProcessMs: Object.fromEntries(
            Object.entries(browsers).map(([name, browser]) => [name, Number(browser.coldSummary.firstProcess.median.toFixed(2))])
          )
        },
        null,
        2
      )
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

await main();
