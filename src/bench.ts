import gin, { preheat } from './gin.js';
import type { OutputFormat } from './messages.js';

interface BenchmarkCaseDefinition {
  id: string;
  fixtureUrl: string;
  autorotate: boolean;
  resizeWidth: number;
  resizeHeight: number;
  withoutEnlargement: boolean;
  format: OutputFormat;
  quality: number;
}

interface MemorySnapshot {
  available: boolean;
  usedJSHeapSize?: number;
  totalJSHeapSize?: number;
  jsHeapSizeLimit?: number;
}

interface ProcessMeasurement {
  durationMs: number;
  outputBytes: number;
  width: number;
  height: number;
  format: OutputFormat;
}

interface HotBatchResult {
  caseId: string;
  iterations: number;
  warmups: number;
  durationsMs: number[];
  output: ProcessMeasurement;
  memoryBefore: MemorySnapshot;
  memoryAfter: MemorySnapshot;
  peakUsedJSHeapSize?: number;
}

interface ParallelBatchResult {
  caseId: string;
  jobs: number;
  wallMs: number;
  durationsMs: number[];
  medianJobMs: number;
  throughputJobsPerSecond: number;
  output: ProcessMeasurement;
}

interface ColdUseResult {
  caseId: string;
  preheatMs: number;
  fixtureMs: number;
  firstProcessMs: number;
  totalFirstUseMs: number;
  totalIncludingPreheatMs: number;
  output: ProcessMeasurement;
  memoryAfter: MemorySnapshot;
}

const fixtureCache = new Map<string, Uint8Array>();

function memorySnapshot(): MemorySnapshot {
  const memory = (
    performance as Performance & {
      memory?: {
        usedJSHeapSize: number;
        totalJSHeapSize: number;
        jsHeapSizeLimit: number;
      };
    }
  ).memory;
  if (memory === undefined) {
    return { available: false };
  }
  return {
    available: true,
    usedJSHeapSize: memory.usedJSHeapSize,
    totalJSHeapSize: memory.totalJSHeapSize,
    jsHeapSizeLimit: memory.jsHeapSizeLimit
  };
}

async function loadFixture(definition: BenchmarkCaseDefinition): Promise<Uint8Array> {
  const cached = fixtureCache.get(definition.id);
  if (cached !== undefined) {
    return cached;
  }
  const response = await fetch(definition.fixtureUrl);
  if (!response.ok) {
    throw new Error(`The benchmark image could not be loaded ${definition.id}: HTTP ${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  fixtureCache.set(definition.id, bytes);
  return bytes;
}

async function processCase(definition: BenchmarkCaseDefinition, bytes: Uint8Array): Promise<ProcessMeasurement> {
  const pipeline = gin(bytes, { maxPixels: 20_000_000, timeoutMs: 30_000 });
  if (definition.autorotate) {
    pipeline.rotate();
  }
  pipeline.resize({
    width: definition.resizeWidth,
    height: definition.resizeHeight,
    fit: 'inside',
    withoutEnlargement: definition.withoutEnlargement
  });
  if (definition.format === 'png') {
    pipeline.png();
  } else if (definition.format === 'webp') {
    pipeline.webp({ quality: definition.quality });
  } else {
    pipeline.jpeg({ quality: definition.quality });
  }

  const started = performance.now();
  const result = await pipeline.toBuffer();
  const durationMs = performance.now() - started;
  return {
    durationMs,
    outputBytes: result.data.byteLength,
    width: result.width,
    height: result.height,
    format: result.format
  };
}

async function runHot(definition: BenchmarkCaseDefinition, iterations: number, warmups: number): Promise<HotBatchResult> {
  const bytes = await loadFixture(definition);
  for (let index = 0; index < warmups; index += 1) {
    await processCase(definition, bytes);
  }

  const memoryBefore = memorySnapshot();
  const durationsMs: number[] = [];
  let output: ProcessMeasurement | undefined;
  let peakUsedJSHeapSize = memoryBefore.usedJSHeapSize;
  for (let index = 0; index < iterations; index += 1) {
    output = await processCase(definition, bytes);
    durationsMs.push(output.durationMs);
    const memory = memorySnapshot();
    if (memory.usedJSHeapSize !== undefined) {
      peakUsedJSHeapSize = Math.max(peakUsedJSHeapSize ?? memory.usedJSHeapSize, memory.usedJSHeapSize);
    }
  }
  if (output === undefined) {
    throw new Error('The hot benchmark did not execute iterations.');
  }

  return {
    caseId: definition.id,
    iterations,
    warmups,
    durationsMs,
    output,
    memoryBefore,
    memoryAfter: memorySnapshot(),
    ...(peakUsedJSHeapSize === undefined ? {} : { peakUsedJSHeapSize })
  };
}

async function runParallelBatch(definition: BenchmarkCaseDefinition, jobs: number): Promise<ParallelBatchResult> {
  const bytes = await loadFixture(definition);
  const started = performance.now();
  const measurements = await Promise.all(Array.from({ length: jobs }, () => processCase(definition, bytes)));
  const wallMs = performance.now() - started;
  const durationsMs = measurements.map((measurement) => measurement.durationMs).sort((a, b) => a - b);
  const output = measurements[0];
  if (output === undefined) {
    throw new Error('The parallel benchmark did not execute jobs.');
  }
  return {
    caseId: definition.id,
    jobs,
    wallMs,
    durationsMs,
    medianJobMs: durationsMs[Math.floor(durationsMs.length / 2)] ?? 0,
    throughputJobsPerSecond: jobs / (wallMs / 1000),
    output
  };
}

async function coldUse(definition: BenchmarkCaseDefinition, usePreheat = false): Promise<ColdUseResult> {
  let preheatMs = 0;
  if (usePreheat) {
    const preheatStarted = performance.now();
    await preheat({ holdMs: 30_000, timeoutMs: 30_000 });
    preheatMs = performance.now() - preheatStarted;
  }
  const started = performance.now();
  const fixtureStarted = performance.now();
  const bytes = await loadFixture(definition);
  const fixtureMs = performance.now() - fixtureStarted;
  const output = await processCase(definition, bytes);
  const totalFirstUseMs = performance.now() - started;
  return {
    caseId: definition.id,
    preheatMs,
    fixtureMs,
    firstProcessMs: output.durationMs,
    totalFirstUseMs,
    totalIncludingPreheatMs: preheatMs + totalFirstUseMs,
    output,
    memoryAfter: memorySnapshot()
  };
}

const api = {
  memorySnapshot,
  runHot,
  runParallelBatch,
  coldUse
};

(globalThis as typeof globalThis & { ginBenchmark: typeof api }).ginBenchmark = api;

const status = document.querySelector('#bench-status');
if (status !== null) {
  status.textContent = 'Benchmark harness ready.';
}
