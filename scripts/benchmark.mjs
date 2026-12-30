import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium, firefox, webkit } from '@playwright/test';
import sharp from 'sharp';

const DIST = path.resolve('dist');
const FIXTURE_DIR = path.resolve('.local/benchmark-fixtures');
const DEFAULT_OUTPUT = '.local/benchmark-base.json';
const DEFAULT_MARKDOWN = '.local/benchmark-base.md';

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
const OUTPUT = stringOption('--output', DEFAULT_OUTPUT);
const MARKDOWN = stringOption('--markdown', DEFAULT_MARKDOWN);
const LABEL = stringOption('--label', 'base');
const COMPARE = stringOption('--compare', null);
const QUICK = process.argv.includes('--quick');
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

async function startServer() {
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

        const data = await readFile(filePath);
        response.writeHead(200, {
          'Content-Type': contentTypes[path.extname(filePath)] ?? 'application/octet-stream',
          'Cache-Control': 'no-store',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'Cross-Origin-Resource-Policy': 'same-origin'
        });
        response.end(data);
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
    url: `http://127.0.0.1:${server.address().port}/bench.html`
  };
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
