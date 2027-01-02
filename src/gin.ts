import engineWasmUrl from '../engine/vips.wasm?url';
import { GinError } from './errors.js';
import type {
  MetadataResult,
  OutputFormat,
  PipelineRequest,
  ProgressStage,
  ResizeRequest,
  RotationAngle,
  WorkerFailure,
  WorkerMessage,
  WorkerProcessSuccess,
  WorkerRequest,
  WorkerSuccess
} from './messages.js';
import { normalizeCoverPosition, normalizeResizeBackground, type ResizeBackground, type ResizeFit, type ResizePosition } from './resize.js';
import workerEntryUrl from './worker.ts?worker&url';

export type { MetadataResult, OutputFormat, ProgressStage, RotationAngle } from './messages.js';
export type { CoverPosition, ResizeBackground, ResizeFit, ResizePosition } from './resize.js';

/** Image bytes accepted by Gin. `File` is a `Blob`, so browser file inputs can be passed directly. */
export type GinInput = File | Blob | ArrayBuffer | Uint8Array;

/** Options for warming the worker pool before the first image operation. */
export interface PreheatOptions {
  /** How long an idle preheated worker may remain available before normal recycling, in milliseconds. The default is 30,000. */
  holdMs?: number;
  /** Maximum total time allowed for engine download, compilation, worker startup and warmup, in milliseconds. The default is 10,000. */
  timeoutMs?: number;
}

/** Progress notification for one image operation. */
export interface GinProgress {
  /** Current operation phase: `queued`, `decoding`, `processing` or `encoding`. */
  stage: ProgressStage;
}

/** Per-operation options accepted by the advanced `gin()` builder. */
export interface GinOptions {
  /**
   * Preserve every frame when an animated WebP input is written as WebP. The default is `true`.
   * `false` keeps only the first frame. JPEG and PNG output always use the first frame.
   */
  animated?: boolean;
  /** Legacy alias for `limitInputPixels`. Prefer `limitInputPixels` in new code; when both are present, `limitInputPixels` takes precedence. */
  maxPixels?: number;
  /**
   * Maximum input raster pixels. The default is 40,000,000. Animated WebP preserved as WebP counts all frames;
   * `metadata()` and first-frame/static processing count one frame, and `validate()` counts all frames. Set to `false` only for trusted input.
   */
  limitInputPixels?: number | false;
  /**
   * Maximum output raster pixels. The default is 40,000,000. Animated WebP preserved as WebP counts every frame;
   * first-frame output counts one frame, and cover resize conservatively includes the pre-crop resize raster.
   * Set to `false` only for trusted input and intentional very large output.
   */
  limitOutputPixels?: number | false;
  /**
   * Total per-operation deadline in milliseconds. The default is 10,000. It covers input materialization,
   * initial WASM download/compilation, queue waiting and active worker execution. Expiry before start or in queue
   * rejects without terminating a healthy worker; expiry while active terminates that worker. Input reading or shared WASM compilation
   * already in progress cannot be cancelled physically for one caller and may finish in the background after rejection.
   */
  timeoutMs?: number;
  /** Cancellation signal. Aborting rejects with `GIN_CANCELLED`; active work terminates its worker, while queued work is removed. */
  signal?: AbortSignal;
  /** Progress callback for this operation. Exceptions thrown by the callback are ignored. */
  onProgress?: (progress: GinProgress) => void;
  /**
   * Transfer input ownership instead of copying when possible. For an exact non-shared `Uint8Array` or an `ArrayBuffer`,
   * `true` transfers the backing buffer to the worker and neuters the caller's buffer. Blob/File inputs are copied through
   * `arrayBuffer()` and are not neutered. The default is `false`.
   */
  transfer?: boolean;
}

/** Resize resampling kernel used by the final resize pass. */
export type ResizeKernel = 'lanczos3' | 'lanczos2' | 'mks2013' | 'mks2021';

/** Options for `resize()`. At least one of `width` and `height` is required. */
export interface ResizeOptions {
  /** Target width in pixels. Must be a positive integer when present. */
  width?: number;
  /** Target height in pixels. Must be a positive integer when present. */
  height?: number;
  /**
   * How to fit the requested dimensions: proportional `inside` (default) and `outside`, proportional
   * crop-to-cover `cover`, proportional canvas embed `contain`, or independent-axis stretch `fill`.
   */
  fit?: ResizeFit;
  /**
   * Crop or embed position used with `fit: 'cover'` or `fit: 'contain'`. The default is `centre`; `center` is an exact alias.
   * CSS-like positions and gravity names map to fixed positions. Dynamic `entropy` and `attention` strategies only affect
   * `fit: 'cover'` cropping and cannot crop preserved multipage animated WebP unless the crop is a no-op.
   */
  position?: ResizePosition;
  /** Canvas colour used with `fit: 'contain'`; CSS colour strings and `{ r, g, b, alpha }` objects are accepted. Alpha is 0-1 and the default is opaque black. */
  background?: ResizeBackground;
  /** Prevent output dimensions from exceeding the input dimensions along the resize scale. The default is `false` in the builder and `true` in `processImage()`. */
  withoutEnlargement?: boolean;
  /**
   * Resampling kernel for the final resize pass. `lanczos3` is the default and a sharp traditional kernel but can overshoot around hard edges;
   * `lanczos2` is softer with lower overshoot; `mks2013` is sharp with slight built-in sharpening; `mks2021` is spectrally flatter but can show
   * Gibbs ringing at sharp edges. The kernel is ignored when JPEG/WebP decode-time reduction already produces exactly the requested dimensions.
   */
  kernel?: ResizeKernel;
}

/** Shared lossy encoder options. */
export interface FormatOptions {
  /** Encoder quality as an integer from 1 to 100. When omitted, the encoder default is used. */
  quality?: number;
}

/** JPEG encoder options. Selecting a format resets options belonging to any previously selected format. */
export interface JpegOptions extends FormatOptions {
  /** Optimize Huffman coding tables when true. When omitted, the encoder default is used. */
  optimizeCoding?: boolean;
}

/** PNG row filter strategy. */
export type PngFilter = 'none' | 'sub' | 'up' | 'avg' | 'paeth' | 'all';

/** PNG encoder options. Selecting a format resets options belonging to any previously selected format. */
export interface PngOptions {
  /** zlib compression level as an integer from 0 to 9. When omitted, the encoder default is used. */
  compression?: number;
  /** PNG row filter strategy. When omitted, the encoder default is used. */
  filter?: PngFilter;
}

/** WebP encoder options. Selecting a format resets options belonging to any previously selected format. */
export interface WebpOptions extends FormatOptions {
  /** Encoding effort as an integer from 0 to 6. Higher values spend more CPU for compression. When omitted, the encoder default is used. */
  effort?: number;
}

/** Binary output and logical per-frame dimensions. */
export interface BufferResult {
  /** Encoded image bytes, owned by the caller. */
  data: Uint8Array;
  /** Logical output width of one frame in pixels. */
  width: number;
  /** Logical output height of one frame in pixels, not the internal vertical strip height of an animation. */
  height: number;
  /** Actual encoded output format. */
  format: OutputFormat;
}

/** Blob output and logical per-frame dimensions. */
export interface BlobResult {
  /** Encoded image as a Blob with the MIME type matching `format`. */
  data: Blob;
  /** Logical output width of one frame in pixels. */
  width: number;
  /** Logical output height of one frame in pixels, not the internal vertical strip height of an animation. */
  height: number;
  /** Actual encoded output format. */
  format: OutputFormat;
}

/** Options for the simple `processImage()` API. */
export interface ProcessImageOptions {
  /** Preserve every frame when an animated WebP input is written as WebP. The default is `true`; `false` keeps only the first frame. */
  animated?: boolean;
  /** Target width in pixels, fitted proportionally with `inside` behavior. */
  width?: number;
  /** Target height in pixels, fitted proportionally with `inside` behavior. */
  height?: number;
  /** Prevent enlargement in the simple resize. The default is `true`. */
  withoutEnlargement?: boolean;
  /** Output format. The default is `jpeg`. */
  format?: OutputFormat;
  /** JPEG/WebP encoder quality as an integer from 1 to 100. PNG ignores this simple option. */
  quality?: number;
  /** Maximum input raster pixels. The default is 40,000,000; set `false` only for trusted input. */
  limitInputPixels?: number | false;
  /** Maximum output raster pixels, counting every preserved animation frame. The default is 40,000,000; set `false` only for trusted input. */
  limitOutputPixels?: number | false;
  /** Total per-operation deadline in milliseconds, including input materialization, initial WASM compilation, queue waiting and execution. The default is 10,000. Input reading or shared compilation already in progress may finish in the background after timeout rejection. */
  timeoutMs?: number;
  /** Cancellation signal. Aborting rejects the operation with `GIN_CANCELLED`. */
  signal?: AbortSignal;
  /** Progress callback for this operation. Exceptions thrown by the callback are ignored. */
  onProgress?: (progress: GinProgress) => void;
  /** Transfer input ownership when possible instead of copying. The default is `false`; see `GinOptions.transfer` for exact neutering behavior. */
  transfer?: boolean;
}

/** Batch progress after one input finishes successfully. */
export interface BatchProgress {
  /** Number of inputs completed successfully so far. */
  completed: number;
  /** Total number of inputs in the batch. */
  total: number;
  /** Zero-based index of the input that just completed. */
  index: number;
}

/** Options for `processBatch()`. Image options apply to every input. */
export interface ProcessBatchOptions extends ProcessImageOptions {
  /** Callback invoked after successful inputs. It is not invoked for the first failed input; exceptions thrown by the callback are ignored. */
  onBatchProgress?: (progress: BatchProgress) => void;
}

/**
 * Chainable image-processing pipeline returned by `gin()`.
 *
 * Configuration methods return the same pipeline. Terminal methods (`metadata`, `validate`, `toBuffer` and `toBlob`)
 * each materialize the input independently and run one bounded worker operation.
 */
export interface GinPipeline {
  /**
   * Rotate clockwise by a right angle, or apply automatic EXIF orientation when `angle` is omitted.
   * Automatic orientation is treated as the initial operation; an explicit rotation follows it and its position
   * relative to `resize()` follows the chain order.
   *
   * @param angle Optional clockwise angle: 90, 180 or 270 degrees. An explicit angle may be used only once per pipeline.
   * @returns The same pipeline for chaining.
   * @throws {GinError} `GIN_INPUT_TYPE` synchronously when the angle is invalid or repeated.
   */
  rotate(angle?: RotationAngle): GinPipeline;
  /**
   * Configure the resize operation. At least one of `width` and `height` is required. The default fit is `inside`,
   * the default position is `centre`, the default contain background is opaque black, builder pipelines allow
   * enlargement by default and the default kernel is `lanczos3`. Calling `resize()` again replaces the previous resize.
   *
   * @param options Target dimensions plus fit, position, background, enlargement rule and resampling kernel.
   * @returns The same pipeline for chaining.
   * @throws {GinError} `GIN_INPUT_TYPE` synchronously when dimensions, fit, position, background or kernel are invalid.
   */
  resize(options: ResizeOptions): GinPipeline;
  /**
   * Select JPEG output. Calling any format method resets encoder options belonging to previously selected formats.
   * JPEG output uses the first frame of an animation and strips privacy metadata.
   *
   * @param options Optional quality (integer 1-100) and Huffman table optimization. Encoder defaults apply when omitted.
   * @returns The same pipeline for chaining.
   * @throws {GinError} `GIN_INPUT_TYPE` synchronously when an option has the wrong type or range.
   */
  jpeg(options?: JpegOptions): GinPipeline;
  /**
   * Select PNG output. Calling any format method resets encoder options belonging to previously selected formats.
   * PNG preserves alpha, uses the first frame of an animation and strips privacy metadata.
   *
   * @param options Optional zlib compression level (integer 0-9) and row filter strategy. Encoder defaults apply when omitted.
   * @returns The same pipeline for chaining.
   * @throws {GinError} `GIN_INPUT_TYPE` synchronously when an option has the wrong type or range.
   */
  png(options?: PngOptions): GinPipeline;
  /**
   * Select WebP output. Calling any format method resets encoder options belonging to previously selected formats.
   * Animated WebP input is preserved as multipage WebP by default; `animated: false` keeps only the first frame.
   *
   * @param options Optional quality (integer 1-100) and encoding effort (integer 0-6). Encoder defaults apply when omitted.
   * @returns The same pipeline for chaining.
   * @throws {GinError} `GIN_INPUT_TYPE` synchronously when an option has the wrong type or range.
   */
  webp(options?: WebpOptions): GinPipeline;
  /**
   * Read input format and logical per-frame metadata without producing output pixels. This is not a complete
   * validation pass and can accept a truncated or otherwise damaged image whose header is readable.
   *
   * @returns Detected format, logical dimensions, page count and animation flag.
   * @throws {GinError} Rejects with `GIN_NO_CROSS_ORIGIN_ISOLATED`, `GIN_INPUT_TYPE`, `GIN_FORMAT`, `GIN_DECODE`,
   * `GIN_PIXEL_LIMIT`, `GIN_TIMEOUT`, `GIN_CANCELLED` or `GIN_ENGINE`.
   */
  metadata(): Promise<MetadataResult>;
  /**
   * Fully decode the input, including every frame of an animation, without encoding output. Input pixel limiting counts
   * all frames for this operation.
   *
   * @returns Detected format, logical dimensions, page count and animation flag when decoding succeeds.
   * @throws {GinError} Rejects with `GIN_NO_CROSS_ORIGIN_ISOLATED`, `GIN_INPUT_TYPE`, `GIN_FORMAT`, `GIN_DECODE`,
   * `GIN_PIXEL_LIMIT`, `GIN_TIMEOUT`, `GIN_CANCELLED` or `GIN_ENGINE`.
   */
  validate(): Promise<MetadataResult>;
  /**
   * Process and encode the image. The default output format is JPEG. Input bytes are materialized independently for
   * each terminal call, and the operation is bounded by the pipeline timeout/cancellation/limits.
   *
   * @returns Owned encoded bytes, logical per-frame dimensions and the actual output format.
   * @throws {GinError} Rejects with any public `GinErrorCode`; `GIN_OUTPUT_PIXEL_LIMIT` applies only to processing output.
   */
  toBuffer(): Promise<BufferResult>;
  /**
   * Process and encode the image like `toBuffer()`, then copy the encoded bytes into a Blob whose MIME type matches
   * the actual output format.
   *
   * @returns Encoded Blob, logical per-frame dimensions and the actual output format.
   * @throws {GinError} Rejects with the same operation errors as `toBuffer()`.
   */
  toBlob(): Promise<BlobResult>;
}

const DEFAULT_LIMIT_INPUT_PIXELS = 40_000_000;
const DEFAULT_LIMIT_OUTPUT_PIXELS = 40_000_000;
const DEFAULT_TIMEOUT_MS = 10_000;
const mimeTypes: Record<OutputFormat, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp'
};

interface PendingJob {
  request: WorkerRequest;
  timeoutMs: number;
  startedAt: number;
  queueTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
  signal?: AbortSignal;
  onProgress?: (progress: GinProgress) => void;
  resolve: (response: WorkerSuccess) => void;
  reject: (error: GinError) => void;
}

interface ActiveJob {
  job: PendingJob;
  timer: ReturnType<typeof globalThis.setTimeout>;
}

interface PoolWorker {
  worker: Worker;
  busy: boolean;
  initializing: boolean;
  retiring: boolean;
  current: ActiveJob | null;
  moduleSent: boolean;
  jobsCompleted: number;
  heapBytes: number;
  vipsMemHighwater: number;
  replacementPromise?: Promise<void>;
}

const LOGICAL_HEAP_RECYCLE_BYTES = 256 * 1024 * 1024;
const DESKTOP_VIPS_HIGHWATER_RECYCLE_BYTES = 256 * 1024 * 1024;
const CONSTRAINED_VIPS_HIGHWATER_RECYCLE_BYTES = 128 * 1024 * 1024;
const DESKTOP_JOB_RECYCLE_LIMIT = 60;
const CONSTRAINED_JOB_RECYCLE_LIMIT = 30;
const DESKTOP_WORKER_IDLE_MS = 15_000;
const CONSTRAINED_WORKER_IDLE_MS = 10_000;
const workerPool: PoolWorker[] = [];
const pendingJobs: PendingJob[] = [];
const recycleQueue: PoolWorker[] = [];
let workerInstance = 0;
let nextId = 1;
let idleTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
let engineModulePromise: Promise<WebAssembly.Module> | null = null;
let preheatedUntil = 0;
let recycleInProgress = false;
let warmReplacementQueue: Promise<void> = Promise.resolve();

function assertBrowserSupport(): void {
  if (typeof SharedArrayBuffer === 'undefined' || globalThis.crossOriginIsolated !== true) {
    throw new GinError(
      'GIN_NO_CROSS_ORIGIN_ISOLATED',
      'Gin requires a cross-origin-isolated page: Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: require-corp.'
    );
  }
}

function poolLimit(): number {
  const navigatorInfo = globalThis.navigator as Navigator & { deviceMemory?: number };
  const cores = Math.max(1, navigatorInfo.hardwareConcurrency || 2);
  const memory = navigatorInfo.deviceMemory;
  if (cores <= 2 || (memory !== undefined && memory <= 2)) {
    return 1;
  }
  if (cores <= 4 || (memory !== undefined && memory <= 4)) {
    return Math.min(2, cores);
  }
  return Math.min(4, cores);
}

function isConstrainedDevice(): boolean {
  const navigatorInfo = globalThis.navigator as Navigator & { deviceMemory?: number };
  const userAgent = navigatorInfo.userAgent;
  const appleMobile = /iPhone|iPad|iPod/.test(userAgent);
  const safariWithoutChrome = /Safari/.test(userAgent) && !/Chrome|Chromium|CriOS|Edg|Android|Firefox|FxiOS/.test(userAgent);
  return appleMobile || safariWithoutChrome || (navigatorInfo.deviceMemory !== undefined && navigatorInfo.deviceMemory <= 4);
}

function vipsHighwaterRecycleLimit(): number {
  return isConstrainedDevice() ? CONSTRAINED_VIPS_HIGHWATER_RECYCLE_BYTES : DESKTOP_VIPS_HIGHWATER_RECYCLE_BYTES;
}

function jobRecycleLimit(): number {
  return isConstrainedDevice() ? CONSTRAINED_JOB_RECYCLE_LIMIT : DESKTOP_JOB_RECYCLE_LIMIT;
}

function workerIdleMs(): number {
  return isConstrainedDevice() ? CONSTRAINED_WORKER_IDLE_MS : DESKTOP_WORKER_IDLE_MS;
}

function workerFailureToError(failure: WorkerFailure): GinError {
  return new GinError(failure.code, failure.message);
}

function operationTimeoutError(timeoutMs: number, active: boolean): GinError {
  if (active) {
    return new GinError('GIN_TIMEOUT', `The operation exceeded the maximum time of ${timeoutMs} ms; the worker was terminated.`);
  }
  return new GinError('GIN_TIMEOUT', `The operation exceeded the maximum time of ${timeoutMs} ms before it could start.`);
}

function remainingTimeoutMs(startedAt: number, timeoutMs: number): number {
  return timeoutMs - (Date.now() - startedAt);
}

function clearQueuedJobTimer(job: PendingJob): void {
  if (job.queueTimer !== undefined) {
    globalThis.clearTimeout(job.queueTimer);
    job.queueTimer = undefined;
  }
}

function rejectPendingJob(job: PendingJob, error: GinError): boolean {
  const pendingIndex = pendingJobs.indexOf(job);
  if (pendingIndex === -1) {
    return false;
  }
  pendingJobs.splice(pendingIndex, 1);
  clearQueuedJobTimer(job);
  job.reject(error);
  return true;
}

function workerConstructionError(error: unknown): GinError {
  const detail = error instanceof Error && error.message.trim().length > 0 ? error.message : 'browser constructor failure';
  return new GinError('GIN_ENGINE', `The Gin worker could not be created: ${detail}`);
}

function removePoolWorker(slot: PoolWorker): void {
  const index = workerPool.indexOf(slot);
  if (index !== -1) {
    workerPool.splice(index, 1);
  }
  slot.worker.terminate();
}

function finishJob(slot: PoolWorker, callback: () => void, recycle = false): void {
  const active = slot.current;
  if (active === null) {
    return;
  }
  globalThis.clearTimeout(active.timer);
  slot.current = null;
  slot.busy = false;
  callback();
  if (recycle) {
    requestWorkerRecycle(slot);
  }
  dispatchJobs();
}

function failAndRemoveWorker(slot: PoolWorker, error: GinError): void {
  const active = slot.current;
  if (active !== null) {
    globalThis.clearTimeout(active.timer);
    slot.current = null;
    slot.busy = false;
  }
  removePoolWorker(slot);
  active?.job.reject(error);
  dispatchJobs();
}

function updateWorkerHealth(slot: PoolWorker, jobKind: WorkerRequest['kind'], response: WorkerSuccess | WorkerFailure): boolean {
  if (jobKind !== 'warm') {
    slot.jobsCompleted += 1;
  }
  if (response.heapBytes !== undefined) {
    slot.heapBytes = Math.max(slot.heapBytes, response.heapBytes);
  }
  if (response.vipsMemHighwater !== undefined) {
    slot.vipsMemHighwater = Math.max(slot.vipsMemHighwater, response.vipsMemHighwater);
  }
  return (
    jobKind !== 'warm' &&
    (slot.heapBytes > LOGICAL_HEAP_RECYCLE_BYTES ||
      slot.vipsMemHighwater >= vipsHighwaterRecycleLimit() ||
      slot.jobsCompleted >= jobRecycleLimit())
  );
}

function handleWorkerMessage(slot: PoolWorker, event: MessageEvent<WorkerMessage>): void {
  const active = slot.current;
  const response = event.data;
  if (active === null || response.id !== active.job.request.id) {
    return;
  }
  if ('kind' in response && response.kind === 'progress') {
    reportProgress(active.job, response.stage);
    return;
  }
  const recycle = updateWorkerHealth(slot, active.job.request.kind, response);
  if (response.ok) {
    finishJob(slot, () => active.job.resolve(response), recycle);
  } else {
    finishJob(slot, () => active.job.reject(workerFailureToError(response)), recycle);
  }
}

function handleWorkerError(slot: PoolWorker, event: ErrorEvent): void {
  const detail = typeof event.message === 'string' && event.message.trim().length > 0 ? event.message : 'browser error without a message';
  failAndRemoveWorker(slot, new GinError('GIN_ENGINE', `The Gin worker failed: ${detail}`));
}

function createPoolWorker(): PoolWorker {
  workerInstance += 1;
  const workerUrl = new URL(workerEntryUrl, globalThis.location.href);
  // WebKit blocks exact reuse of a terminated Worker URL under COEP.
  workerUrl.searchParams.set('gin-instance', String(workerInstance));
  const worker = new Worker(workerUrl, { type: 'module' });
  const slot: PoolWorker = {
    worker,
    busy: false,
    initializing: false,
    retiring: false,
    current: null,
    moduleSent: false,
    jobsCompleted: 0,
    heapBytes: 0,
    vipsMemHighwater: 0
  };
  worker.addEventListener('message', (event: MessageEvent<WorkerMessage>) => handleWorkerMessage(slot, event));
  worker.addEventListener('error', (event: ErrorEvent) => handleWorkerError(slot, event));
  workerPool.push(slot);
  return slot;
}

function startJob(slot: PoolWorker, job: PendingJob): void {
  clearQueuedJobTimer(job);
  const remainingMs = remainingTimeoutMs(job.startedAt, job.timeoutMs);
  if (remainingMs <= 0) {
    job.reject(operationTimeoutError(job.timeoutMs, false));
    dispatchJobs();
    return;
  }
  slot.busy = true;
  if (
    job.request.kind !== 'warm' &&
    !terminateFirstRecycling() &&
    !slot.retiring &&
    slot.replacementPromise === undefined &&
    slot.jobsCompleted + 1 >= jobRecycleLimit()
  ) {
    slot.replacementPromise = createWarmReplacement();
  }
  const timer = globalThis.setTimeout(() => {
    if (slot.current?.job === job) {
      failAndRemoveWorker(slot, operationTimeoutError(job.timeoutMs, true));
    }
  }, remainingMs);
  slot.current = { job, timer };
  try {
    if (slot.moduleSent) {
      job.request.wasmModule = null;
    }
    slot.worker.postMessage(job.request, [job.request.bytes.buffer]);
    slot.moduleSent = true;
  } catch {
    failAndRemoveWorker(slot, new GinError('GIN_ENGINE', 'The operation could not be sent to the Gin worker.'));
  }
}

function workerIsIdle(slot: PoolWorker): boolean {
  return !slot.busy && !slot.initializing && !slot.retiring;
}

async function startWarmReplacement(): Promise<void> {
  let slot: PoolWorker;
  try {
    slot = createPoolWorker();
  } catch {
    return;
  }
  slot.initializing = true;
  try {
    const wasmModule = await compileEngineModule().catch(() => null);
    const request: WorkerRequest = {
      id: nextId,
      kind: 'warm',
      bytes: new Uint8Array(0),
      wasmModule,
      limitInputPixels: null,
      limitOutputPixels: null
    };
    nextId += 1;
    await new Promise<void>((resolve, reject) => {
      const job: PendingJob = {
        request,
        timeoutMs: DEFAULT_TIMEOUT_MS,
        startedAt: Date.now(),
        queueTimer: undefined,
        resolve: () => resolve(),
        reject
      };
      startJob(slot, job);
    });
  } catch {
    removePoolWorker(slot);
  } finally {
    slot.initializing = false;
    dispatchJobs();
  }
}

function createWarmReplacement(): Promise<void> {
  const replacement = warmReplacementQueue.then(() => startWarmReplacement());
  warmReplacementQueue = replacement.catch(() => {});
  return replacement;
}

function terminateFirstRecycling(): boolean {
  return isConstrainedDevice();
}

async function recycleWorker(slot: PoolWorker): Promise<void> {
  if (!workerPool.includes(slot)) {
    return;
  }
  if (terminateFirstRecycling()) {
    removePoolWorker(slot);
    // Give the browser one macrotask to detach pthreads and the shared heap before replacing it.
    await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));
    await createWarmReplacement();
    return;
  }
  const replacement = slot.replacementPromise ?? createWarmReplacement();
  removePoolWorker(slot);
  await replacement;
}

async function processRecycleQueue(): Promise<void> {
  if (recycleInProgress) {
    return;
  }
  const slot = recycleQueue.shift();
  if (slot === undefined) {
    return;
  }
  recycleInProgress = true;
  try {
    await recycleWorker(slot);
  } finally {
    recycleInProgress = false;
    dispatchJobs();
    void processRecycleQueue();
  }
}

function requestWorkerRecycle(slot: PoolWorker): void {
  if (!workerPool.includes(slot) || slot.retiring) {
    return;
  }
  slot.retiring = true;
  recycleQueue.push(slot);
  void processRecycleQueue();
}

function terminateIdleWorkers(): void {
  idleTimer = undefined;
  if (pendingJobs.length > 0 || workerPool.some((slot) => slot.busy)) {
    return;
  }
  const remainingPreheatedMs = preheatedUntil - Date.now();
  const explicitPreheatHold = remainingPreheatedMs > 0;
  if (!explicitPreheatHold) {
    preheatedUntil = 0;
  }
  const retainOneCleanWorker = !isConstrainedDevice() || explicitPreheatHold;
  let keptCleanWorker = false;
  for (const slot of [...workerPool]) {
    if (slot.retiring) {
      continue;
    }
    const dirty = slot.jobsCompleted > 0;
    if (dirty || !retainOneCleanWorker || keptCleanWorker) {
      removePoolWorker(slot);
    } else {
      keptCleanWorker = true;
    }
  }
  if (explicitPreheatHold) {
    idleTimer = globalThis.setTimeout(terminateIdleWorkers, remainingPreheatedMs);
  }
}

function scheduleIdleTermination(): void {
  if (idleTimer !== undefined || pendingJobs.length > 0 || workerPool.some((slot) => slot.busy)) {
    return;
  }
  idleTimer = globalThis.setTimeout(terminateIdleWorkers, workerIdleMs());
}

function dispatchJobs(): void {
  while (pendingJobs.length > 0) {
    let slot = workerPool.find(workerIsIdle);
    if (slot === undefined && workerPool.length + (recycleInProgress ? 1 : 0) < poolLimit()) {
      try {
        slot = createPoolWorker();
      } catch (error) {
        const failure = workerConstructionError(error);
        const job = pendingJobs.shift();
        if (job !== undefined) {
          clearQueuedJobTimer(job);
          job.reject(failure);
        }
        if (workerPool.length === 0) {
          while (pendingJobs.length > 0) {
            const queuedJob = pendingJobs.shift();
            if (queuedJob !== undefined) {
              clearQueuedJobTimer(queuedJob);
              queuedJob.reject(failure);
            }
          }
        }
        break;
      }
    }
    if (slot === undefined) {
      break;
    }
    const job = pendingJobs.shift();
    if (job === undefined) {
      break;
    }
    startJob(slot, job);
  }
  scheduleIdleTermination();
}

function compileEngineModule(): Promise<WebAssembly.Module> {
  if (engineModulePromise === null) {
    let promise!: Promise<WebAssembly.Module>;
    promise = (async () => {
      try {
        const response = await fetch(new URL(engineWasmUrl, globalThis.location.href));
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const contentType = response.headers.get('content-type') ?? '';
        if (typeof WebAssembly.compileStreaming === 'function' && contentType.toLowerCase().includes('application/wasm')) {
          return await WebAssembly.compileStreaming(response);
        }
        return await WebAssembly.compile(await response.arrayBuffer());
      } catch (error) {
        if (engineModulePromise === promise) {
          engineModulePromise = null;
        }
        throw error;
      }
    })();
    engineModulePromise = promise;
  }
  return engineModulePromise;
}

async function awaitWithOperationDeadline<T>(
  work: Promise<T>,
  startedAt: number,
  timeoutMs: number,
  signal: AbortSignal | undefined
): Promise<T> {
  throwIfAborted(signal);
  const remainingMs = remainingTimeoutMs(startedAt, timeoutMs);
  if (remainingMs <= 0) {
    throw operationTimeoutError(timeoutMs, false);
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = (): void => {
      globalThis.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const finish = (callback: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      callback();
    };
    const onAbort = (): void => {
      finish(() => reject(cancellationError()));
    };
    const timer = globalThis.setTimeout(() => {
      finish(() => reject(operationTimeoutError(timeoutMs, false)));
    }, remainingMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error))
    );
  });
}

async function compileEngineModuleForOperation(
  startedAt: number,
  timeoutMs: number,
  signal: AbortSignal | undefined
): Promise<WebAssembly.Module | null> {
  return awaitWithOperationDeadline(
    compileEngineModule().then(
      (wasmModule) => wasmModule,
      () => null
    ),
    startedAt,
    timeoutMs,
    signal
  );
}

function cancellationError(): GinError {
  return new GinError('GIN_CANCELLED', 'The operation was canceled.');
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) {
    throw cancellationError();
  }
}

function reportProgress(job: PendingJob, stage: ProgressStage): void {
  try {
    job.onProgress?.({ stage });
  } catch {
    // User progress callbacks must not break image processing.
  }
}

async function executeInWorker(
  request: WorkerRequest,
  timeoutMs: number,
  signal?: AbortSignal,
  onProgress?: (progress: GinProgress) => void,
  startedAt = Date.now()
): Promise<WorkerSuccess> {
  throwIfAborted(signal);
  request.wasmModule = await compileEngineModuleForOperation(startedAt, timeoutMs, signal);
  throwIfAborted(signal);
  if (remainingTimeoutMs(startedAt, timeoutMs) <= 0) {
    throw operationTimeoutError(timeoutMs, false);
  }
  return new Promise<WorkerSuccess>((resolve, reject) => {
    if (idleTimer !== undefined) {
      globalThis.clearTimeout(idleTimer);
      idleTimer = undefined;
    }
    const job: PendingJob = { request, timeoutMs, startedAt, queueTimer: undefined, resolve, reject };
    if (signal !== undefined) {
      job.signal = signal;
    }
    if (onProgress !== undefined) {
      job.onProgress = onProgress;
    }
    const cleanup = (): void => {
      clearQueuedJobTimer(job);
      signal?.removeEventListener('abort', onAbort);
    };
    const originalResolve = resolve;
    const originalReject = reject;
    job.resolve = (response: WorkerSuccess): void => {
      cleanup();
      originalResolve(response);
    };
    job.reject = (error: GinError): void => {
      cleanup();
      originalReject(error);
    };
    const onAbort = (): void => {
      if (rejectPendingJob(job, cancellationError())) {
        dispatchJobs();
        return;
      }
      const slot = workerPool.find((candidate) => candidate.current?.job === job);
      if (slot !== undefined) {
        failAndRemoveWorker(slot, cancellationError());
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    job.queueTimer = globalThis.setTimeout(
      () => {
        if (rejectPendingJob(job, operationTimeoutError(timeoutMs, false))) {
          dispatchJobs();
        }
      },
      remainingTimeoutMs(startedAt, timeoutMs)
    );
    pendingJobs.push(job);
    reportProgress(job, 'queued');
    dispatchJobs();
  });
}

/**
 * Download and compile the engine and initialize one worker before the first image operation.
 * The warm worker is held for `holdMs` milliseconds unless normal recycling requires it earlier. Preheating keeps
 * WASM memory resident and is optional; normal operations initialize lazily without it.
 *
 * @param options Warm worker hold time and total initialization deadline in milliseconds.
 * @returns A promise resolved after the warm worker is ready.
 * @throws {GinError} Rejects with `GIN_NO_CROSS_ORIGIN_ISOLATED` when isolation is missing, `GIN_INPUT_TYPE` for invalid
 * options, `GIN_TIMEOUT` when its deadline expires or `GIN_ENGINE` when engine initialization fails.
 */
export async function preheat(options: PreheatOptions = {}): Promise<void> {
  const startedAt = Date.now();
  assertBrowserSupport();
  validNonNegativeInteger(options.holdMs, 'holdMs');
  validNonNegativeInteger(options.timeoutMs, 'timeoutMs');
  const request: WorkerRequest = {
    id: nextId,
    kind: 'warm',
    bytes: new Uint8Array(0),
    wasmModule: null,
    limitInputPixels: null,
    limitOutputPixels: null
  };
  nextId += 1;
  await executeInWorker(request, options.timeoutMs ?? DEFAULT_TIMEOUT_MS, undefined, undefined, startedAt);
  preheatedUntil = Math.max(preheatedUntil, Date.now() + (options.holdMs ?? 30_000));
}

function isSharedBuffer(buffer: ArrayBufferLike): boolean {
  return typeof SharedArrayBuffer === 'function' && buffer instanceof SharedArrayBuffer;
}

async function inputToBytes(input: GinInput, transfer: boolean): Promise<Uint8Array> {
  if (input instanceof Uint8Array) {
    const exactOwnedBuffer = input.byteOffset === 0 && input.byteLength === input.buffer.byteLength && !isSharedBuffer(input.buffer);
    return transfer && exactOwnedBuffer ? input : new Uint8Array(input);
  }
  if (input instanceof ArrayBuffer) {
    return transfer ? new Uint8Array(input) : new Uint8Array(input.slice(0));
  }
  if (input instanceof Blob) {
    return new Uint8Array(await input.arrayBuffer());
  }
  throw new GinError('GIN_INPUT_TYPE', 'Unsupported input: use File, Blob, ArrayBuffer or Uint8Array.');
}

function validPositiveInteger(value: number | undefined, name: string): void {
  if (value !== undefined && (!Number.isInteger(value) || value < 1)) {
    throw new GinError('GIN_INPUT_TYPE', `${name} must be a positive integer.`);
  }
}

function validNonNegativeInteger(value: number | undefined, name: string): void {
  if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
    throw new GinError('GIN_INPUT_TYPE', `${name} must be a non-negative integer.`);
  }
}

function normalizeQuality(quality: number | undefined): number | undefined {
  if (quality === undefined) {
    return undefined;
  }
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
    throw new GinError('GIN_INPUT_TYPE', 'quality must be an integer between 1 and 100.');
  }
  return quality;
}

function normalizeIntegerRange(value: number | undefined, name: string, minimum: number, maximum: number): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new GinError('GIN_INPUT_TYPE', `${name} must be an integer between ${minimum} and ${maximum}.`);
  }
  return value;
}

const pngFilterValues: Record<PngFilter, number> = {
  none: 0x08,
  sub: 0x10,
  up: 0x20,
  avg: 0x40,
  paeth: 0x80,
  all: 0xf8
};

function normalizePngFilter(filter: PngFilter | undefined): number | undefined {
  if (filter === undefined) {
    return undefined;
  }
  const value = pngFilterValues[filter];
  if (value === undefined) {
    throw new GinError('GIN_INPUT_TYPE', 'filter must be one of: none, sub, up, avg, paeth, all.');
  }
  return value;
}

class GinPipelineImpl implements GinPipeline {
  private autorotate = false;
  private rotationAngle: RotationAngle | undefined;
  private rotationOrder: number | undefined;
  private resizeOrder: number | undefined;
  private nextOperationOrder = 0;
  private resizeRequest: ResizeRequest | undefined;
  private outputFormat: OutputFormat = 'jpeg';
  private outputQuality: number | undefined;
  private jpegOptimizeCoding: boolean | undefined;
  private pngCompression: number | undefined;
  private pngFilter: number | undefined;
  private webpEffort: number | undefined;

  constructor(
    private readonly input: GinInput,
    private readonly options: GinOptions = {}
  ) {
    if (options.limitInputPixels !== false) {
      validPositiveInteger(options.limitInputPixels, 'limitInputPixels');
    }
    if (options.limitOutputPixels !== false) {
      validPositiveInteger(options.limitOutputPixels, 'limitOutputPixels');
    }
    validPositiveInteger(options.maxPixels, 'maxPixels');
    validNonNegativeInteger(options.timeoutMs, 'timeoutMs');
    if (options.signal !== undefined && typeof options.signal.aborted !== 'boolean') {
      throw new GinError('GIN_INPUT_TYPE', 'signal must be an AbortSignal.');
    }
    if (options.onProgress !== undefined && typeof options.onProgress !== 'function') {
      throw new GinError('GIN_INPUT_TYPE', 'onProgress must be a function.');
    }
    if (options.transfer !== undefined && typeof options.transfer !== 'boolean') {
      throw new GinError('GIN_INPUT_TYPE', 'transfer must be a boolean.');
    }
    if (options.animated !== undefined && typeof options.animated !== 'boolean') {
      throw new GinError('GIN_INPUT_TYPE', 'animated must be a boolean.');
    }
  }

  private pixelLimit(): number | null {
    if (this.options.limitInputPixels !== undefined) {
      return this.options.limitInputPixels === false ? null : this.options.limitInputPixels;
    }
    return this.options.maxPixels ?? DEFAULT_LIMIT_INPUT_PIXELS;
  }

  private outputPixelLimit(): number | null {
    if (this.options.limitOutputPixels === false) {
      return null;
    }
    return this.options.limitOutputPixels ?? DEFAULT_LIMIT_OUTPUT_PIXELS;
  }

  private resetFormatOptions(): void {
    this.outputQuality = undefined;
    this.jpegOptimizeCoding = undefined;
    this.pngCompression = undefined;
    this.pngFilter = undefined;
    this.webpEffort = undefined;
  }

  /**
   * Rotate clockwise by 90, 180 or 270 degrees. Without an angle, apply automatic EXIF orientation.
   * Automatic orientation is treated as the initial operation; an explicit angle follows it and its
   * position relative to `resize()` follows the chain order.
   */
  rotate(angle?: RotationAngle): this {
    if (angle === undefined) {
      this.autorotate = true;
      return this;
    }
    if (![90, 180, 270].includes(angle)) {
      throw new GinError('GIN_INPUT_TYPE', 'angle must be one of: 90, 180, 270.');
    }
    if (this.rotationAngle !== undefined) {
      throw new GinError('GIN_INPUT_TYPE', 'rotate(angle) can only be used once per pipeline.');
    }
    this.rotationAngle = angle;
    this.rotationOrder = this.nextOperationOrder;
    this.nextOperationOrder += 1;
    return this;
  }

  resize(options: ResizeOptions): this {
    const fit = options.fit ?? 'inside';
    if (!['inside', 'cover', 'contain', 'fill', 'outside'].includes(fit)) {
      throw new GinError('GIN_INPUT_TYPE', 'fit must be one of: inside, cover, contain, fill, outside.');
    }
    validPositiveInteger(options.width, 'width');
    validPositiveInteger(options.height, 'height');
    if (options.width === undefined && options.height === undefined) {
      throw new GinError('GIN_INPUT_TYPE', 'resize requires width, height or both.');
    }
    if (options.kernel !== undefined && !['lanczos3', 'lanczos2', 'mks2013', 'mks2021'].includes(options.kernel)) {
      throw new GinError('GIN_INPUT_TYPE', 'kernel must be one of: lanczos3, lanczos2, mks2013, mks2021.');
    }

    const request: ResizeRequest = {
      fit,
      position: normalizeCoverPosition(options.position),
      background: normalizeResizeBackground(options.background),
      withoutEnlargement: options.withoutEnlargement ?? false
    };
    if (options.width !== undefined) {
      request.width = options.width;
    }
    if (options.height !== undefined) {
      request.height = options.height;
    }
    if (options.kernel !== undefined) {
      request.kernel = options.kernel;
    }
    this.resizeRequest = request;
    this.resizeOrder = this.nextOperationOrder;
    this.nextOperationOrder += 1;
    return this;
  }

  jpeg(options: JpegOptions = {}): this {
    if (options.optimizeCoding !== undefined && typeof options.optimizeCoding !== 'boolean') {
      throw new GinError('GIN_INPUT_TYPE', 'optimizeCoding must be a boolean.');
    }
    this.resetFormatOptions();
    this.outputFormat = 'jpeg';
    this.outputQuality = normalizeQuality(options.quality);
    this.jpegOptimizeCoding = options.optimizeCoding;
    return this;
  }

  png(options: PngOptions = {}): this {
    this.resetFormatOptions();
    this.outputFormat = 'png';
    this.pngCompression = normalizeIntegerRange(options.compression, 'compression', 0, 9);
    this.pngFilter = normalizePngFilter(options.filter);
    return this;
  }

  webp(options: WebpOptions = {}): this {
    this.resetFormatOptions();
    this.outputFormat = 'webp';
    this.outputQuality = normalizeQuality(options.quality);
    this.webpEffort = normalizeIntegerRange(options.effort, 'effort', 0, 6);
    return this;
  }

  async metadata(): Promise<MetadataResult> {
    const startedAt = Date.now();
    assertBrowserSupport();
    throwIfAborted(this.options.signal);
    const operationTimeoutMs = this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const bytes = await awaitWithOperationDeadline(
      inputToBytes(this.input, this.options.transfer === true),
      startedAt,
      operationTimeoutMs,
      this.options.signal
    );
    throwIfAborted(this.options.signal);
    const request: WorkerRequest = {
      id: nextId,
      kind: 'metadata',
      bytes,
      wasmModule: null,
      limitInputPixels: this.pixelLimit(),
      limitOutputPixels: null
    };
    nextId += 1;

    const response = await executeInWorker(request, operationTimeoutMs, this.options.signal, this.options.onProgress, startedAt);
    if (response.kind !== 'metadata') {
      throw new GinError('GIN_ENGINE', 'The worker returned an unexpected response for metadata.');
    }
    return response.metadata;
  }

  async validate(): Promise<MetadataResult> {
    const startedAt = Date.now();
    assertBrowserSupport();
    throwIfAborted(this.options.signal);
    const operationTimeoutMs = this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const bytes = await awaitWithOperationDeadline(
      inputToBytes(this.input, this.options.transfer === true),
      startedAt,
      operationTimeoutMs,
      this.options.signal
    );
    throwIfAborted(this.options.signal);
    const request: WorkerRequest = {
      id: nextId,
      kind: 'validate',
      bytes,
      wasmModule: null,
      limitInputPixels: this.pixelLimit(),
      limitOutputPixels: null
    };
    nextId += 1;

    const response = await executeInWorker(request, operationTimeoutMs, this.options.signal, this.options.onProgress, startedAt);
    if (response.kind !== 'validate') {
      throw new GinError('GIN_ENGINE', 'The worker returned an unexpected response for validate.');
    }
    return response.metadata;
  }

  async toBuffer(): Promise<BufferResult> {
    const startedAt = Date.now();
    assertBrowserSupport();
    throwIfAborted(this.options.signal);
    const operationTimeoutMs = this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const bytes = await awaitWithOperationDeadline(
      inputToBytes(this.input, this.options.transfer === true),
      startedAt,
      operationTimeoutMs,
      this.options.signal
    );
    throwIfAborted(this.options.signal);
    const pipeline: PipelineRequest = {
      autorotate: this.autorotate,
      format: this.outputFormat
    };
    if (this.rotationAngle !== undefined) {
      pipeline.rotate = this.rotationAngle;
      pipeline.rotateBeforeResize =
        this.resizeRequest !== undefined &&
        this.rotationOrder !== undefined &&
        this.resizeOrder !== undefined &&
        this.rotationOrder < this.resizeOrder;
    }
    if (this.resizeRequest !== undefined) {
      pipeline.resize = this.resizeRequest;
    }
    if (this.outputQuality !== undefined) {
      pipeline.quality = this.outputQuality;
    }
    if (this.jpegOptimizeCoding !== undefined) {
      pipeline.jpegOptimizeCoding = this.jpegOptimizeCoding;
    }
    if (this.pngCompression !== undefined) {
      pipeline.pngCompression = this.pngCompression;
    }
    if (this.pngFilter !== undefined) {
      pipeline.pngFilter = this.pngFilter;
    }
    if (this.webpEffort !== undefined) {
      pipeline.webpEffort = this.webpEffort;
    }

    const request: WorkerRequest = {
      id: nextId,
      kind: 'process',
      bytes,
      wasmModule: null,
      limitInputPixels: this.pixelLimit(),
      limitOutputPixels: this.outputPixelLimit(),
      animated: this.options.animated !== false,
      pipeline
    };
    nextId += 1;

    const response = await executeInWorker(request, operationTimeoutMs, this.options.signal, this.options.onProgress, startedAt);
    if (response.kind !== 'process') {
      throw new GinError('GIN_ENGINE', 'The worker returned an unexpected response for process.');
    }
    return processResult(response);
  }

  async toBlob(): Promise<BlobResult> {
    const result = await this.toBuffer();
    const bytes = new Uint8Array(result.data);
    return {
      data: new Blob([bytes], { type: mimeTypes[result.format] }),
      width: result.width,
      height: result.height,
      format: result.format
    };
  }
}

function processResult(response: WorkerProcessSuccess): BufferResult {
  return {
    data: response.data,
    width: response.width,
    height: response.height,
    format: response.format
  };
}

/**
 * Process one image with the simple API: automatic EXIF orientation, optional proportional inside resize,
 * output format selection and Blob output. It uses the same worker pipeline, limits, timeout, cancellation,
 * progress and transfer semantics as the advanced builder.
 *
 * @param input File, Blob, ArrayBuffer or Uint8Array containing JPEG, PNG or WebP bytes.
 * @param options Resize dimensions, output format/quality and operation controls; defaults are documented on each field.
 * @returns Encoded Blob, logical per-frame dimensions and the actual output format.
 * @throws {GinError} Rejects with any public `GinErrorCode` depending on validation, decoding, limits, cancellation,
 * timeout or engine execution.
 */
export async function processImage(input: GinInput, options: ProcessImageOptions = {}): Promise<BlobResult> {
  const format = options.format ?? 'jpeg';
  if (format !== 'jpeg' && format !== 'png' && format !== 'webp') {
    throw new GinError('GIN_INPUT_TYPE', 'format must be one of: jpeg, png, webp.');
  }
  const constructorOptions: GinOptions = {};
  if (options.limitInputPixels !== undefined) {
    constructorOptions.limitInputPixels = options.limitInputPixels;
  }
  if (options.limitOutputPixels !== undefined) {
    constructorOptions.limitOutputPixels = options.limitOutputPixels;
  }
  if (options.timeoutMs !== undefined) {
    constructorOptions.timeoutMs = options.timeoutMs;
  }
  if (options.signal !== undefined) {
    constructorOptions.signal = options.signal;
  }
  if (options.onProgress !== undefined) {
    constructorOptions.onProgress = options.onProgress;
  }
  if (options.transfer !== undefined) {
    constructorOptions.transfer = options.transfer;
  }
  if (options.animated !== undefined) {
    constructorOptions.animated = options.animated;
  }
  const pipeline = gin(input, constructorOptions).rotate();
  if (options.width !== undefined || options.height !== undefined) {
    const resizeOptions: ResizeOptions = {
      fit: 'inside',
      withoutEnlargement: options.withoutEnlargement ?? true
    };
    if (options.width !== undefined) {
      resizeOptions.width = options.width;
    }
    if (options.height !== undefined) {
      resizeOptions.height = options.height;
    }
    pipeline.resize(resizeOptions);
  }
  if (format === 'jpeg') {
    if (options.quality === undefined) {
      pipeline.jpeg();
    } else {
      pipeline.jpeg({ quality: options.quality });
    }
  } else if (format === 'png') {
    pipeline.png();
  } else if (options.quality === undefined) {
    pipeline.webp();
  } else {
    pipeline.webp({ quality: options.quality });
  }
  return pipeline.toBlob();
}

/**
 * Process multiple inputs with bounded parallel lanes and return results in input order.
 * After the first failure no new inputs are started, in-flight lanes are cancelled and the returned promise
 * rejects with that first failure after those lanes settle. Cancelling the batch signal propagates the same way.
 *
 * @param inputs Array of File, Blob, ArrayBuffer or Uint8Array inputs. An empty array resolves to an empty array.
 * @param options Simple image options applied to every input plus optional batch progress.
 * @returns Encoded Blob results in the same order as `inputs`.
 * @throws {GinError} Rejects with the first operation failure or `GIN_INPUT_TYPE` for invalid batch arguments.
 */
export async function processBatch(inputs: readonly GinInput[], options: ProcessBatchOptions = {}): Promise<BlobResult[]> {
  if (!Array.isArray(inputs)) {
    throw new GinError('GIN_INPUT_TYPE', 'processBatch inputs must be an array.');
  }
  if (options.onBatchProgress !== undefined && typeof options.onBatchProgress !== 'function') {
    throw new GinError('GIN_INPUT_TYPE', 'onBatchProgress must be a function.');
  }
  throwIfAborted(options.signal);
  const batchController = new AbortController();
  const forwardAbort = (): void => batchController.abort();
  options.signal?.addEventListener('abort', forwardAbort, { once: true });
  let completed = 0;
  const total = inputs.length;
  const results = new Array<BlobResult>(total);
  let nextIndex = 0;
  let failureSeen = false;
  let firstFailure: unknown;
  const { onBatchProgress, ...imageOptions } = options;
  const laneCount = Math.max(1, Math.min(poolLimit(), total));
  const noteFailure = (error: unknown): never => {
    if (!failureSeen) {
      failureSeen = true;
      firstFailure = error;
      batchController.abort();
    }
    throw error;
  };
  const runLane = async (): Promise<void> => {
    while (!failureSeen && nextIndex < total) {
      let index = -1;
      try {
        if (batchController.signal.aborted) {
          throw cancellationError();
        }
        index = nextIndex;
        nextIndex += 1;
        results[index] = await processImage(inputs[index], { ...imageOptions, signal: batchController.signal });
      } catch (error) {
        noteFailure(error);
      }
      completed += 1;
      try {
        onBatchProgress?.({ completed, total, index });
      } catch {
        // User progress callbacks must not break image processing.
      }
    }
  };
  try {
    await Promise.allSettled(Array.from({ length: laneCount }, () => runLane()));
  } finally {
    options.signal?.removeEventListener('abort', forwardAbort);
  }
  if (failureSeen) {
    throw firstFailure;
  }
  if (batchController.signal.aborted) {
    throw cancellationError();
  }
  return results;
}

/**
 * Create an advanced chainable pipeline for one image input.
 * Configuration is cheap; no input bytes are materialized and no worker starts until a terminal method is called.
 *
 * @param input File, Blob, ArrayBuffer or Uint8Array containing JPEG, PNG or WebP bytes.
 * @param options Per-operation animated behavior, pixel limits, timeout, cancellation, progress and transfer controls.
 * @returns A public chainable pipeline. The concrete class and constructor are internal implementation details.
 * @throws {GinError} `GIN_INPUT_TYPE` synchronously when constructor options have invalid types or ranges.
 */
export default function gin(input: GinInput, options: GinOptions = {}): GinPipeline {
  return new GinPipelineImpl(input, options);
}
