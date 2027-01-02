import Vips from 'gin-engine';
import { estimateResizeRasterPixels, resolveShrink, roundTiesToEven } from 'gin-output-limit';
import type {
  MetadataResult,
  OutputFormat,
  ProgressStage,
  RotationAngle,
  WorkerFailure,
  WorkerMessage,
  WorkerRequest,
  WorkerResponse
} from './messages.js';

interface VipsImage {
  readonly width: number;
  readonly height: number;
  readonly interpretation: string;
  readonly bands: number;
  readonly format: string;
  autorot(): VipsImage;
  hasAlpha(): boolean;
  embed(left: number, top: number, width: number, height: number, options: { extend: string; background: number[] }): VipsImage;
  premultiply(): VipsImage;
  unpremultiply(): VipsImage;
  bandjoin(values: number[]): VipsImage;
  cast(format: string): VipsImage;
  extractArea(left: number, top: number, width: number, height: number): VipsImage;
  smartcrop(width: number, height: number, options?: { interesting?: number; premultiplied?: boolean }): VipsImage;
  rot90(): VipsImage;
  rot180(): VipsImage;
  rot270(): VipsImage;
  iccTransform(outputProfile: string, options?: { embedded?: boolean; intent?: string }): VipsImage;
  resize(scale: number, options?: { vscale?: number; kernel?: string }): VipsImage;
  writeToBuffer(formatString: string, options?: Record<string, number | boolean>): Uint8Array;
  writeToMemory(): Uint8Array;
  stats(): VipsImage;
  getTypeof(name: string): number;
  getInt(name: string): number;
  getBlob(name: string): Uint8Array;
  getArrayInt(name: string): number[];
  copy(): VipsImage;
  setInt(name: string, value: number): void;
  setArrayInt(name: string, value: number[]): void;
  delete(): void;
}

interface VipsEngine {
  Cache: {
    max(max?: number): undefined | number;
  };
  Stats: {
    memHighwater(): number;
  };
  Image: {
    newFromBuffer(data: Uint8Array, strOptions?: string, options?: Record<string, number | boolean>): VipsImage;
    jpegloadBuffer(data: Uint8Array, options?: Record<string, number | boolean>): VipsImage;
    webploadBuffer(data: Uint8Array, options?: Record<string, number | boolean>): VipsImage;
    arrayjoin(images: VipsImage[], options?: { across?: number }): VipsImage;
  };
}

interface VipsConfig {
  dynamicLibraries: string[];
  mainScriptUrlOrBlob: string | Blob;
  instantiateWasm?: (imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) => void;
}

type VipsFactory = (config: VipsConfig) => Promise<VipsEngine>;

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerMessage, transfer?: Transferable[]): void;
}

interface InspectedImage {
  image: VipsImage;
  metadata: MetadataResult;
}

const scope = globalThis as unknown as WorkerScope;
let enginePromise: Promise<VipsEngine> | null = null;
let engineMemory: WebAssembly.Memory | null = null;
// Development pthreads need only the self-contained engine glue. Loading Gin's whole worker
// there would pull Vite's module graph into nested workers, which WebKit rejects under COEP.
// Production keeps using the self-contained application worker bundle for pthreads.
const developmentEngineGlueUrl = import.meta.env.DEV ? new URL(/* @vite-ignore */ '../engine/vips-es6.js', import.meta.url) : null;

function findImportedMemory(value: unknown, seen = new Set<object>()): WebAssembly.Memory | null {
  if (value instanceof WebAssembly.Memory) {
    return value;
  }
  if (value !== null && typeof value === 'object' && !seen.has(value)) {
    seen.add(value);
    for (const nested of Object.values(value)) {
      const found = findImportedMemory(nested, seen);
      if (found !== null) {
        return found;
      }
    }
  }
  return null;
}

async function loadEngine(wasmModule: WebAssembly.Module | null): Promise<VipsEngine> {
  if (enginePromise === null) {
    const createVips = Vips as unknown as VipsFactory;
    let promise!: Promise<VipsEngine>;
    promise = (async () => {
      try {
        const config: VipsConfig = {
          dynamicLibraries: [],
          mainScriptUrlOrBlob: globalThis.location.href
        };
        if (developmentEngineGlueUrl !== null) {
          const glueResponse = await fetch(developmentEngineGlueUrl);
          if (!glueResponse.ok) {
            throw new Error(`The engine glue could not be loaded (${glueResponse.status}).`);
          }
          config.mainScriptUrlOrBlob = await glueResponse.blob();
        }
        if (wasmModule !== null) {
          config.instantiateWasm = (imports, receive) => {
            engineMemory = findImportedMemory(imports);
            void WebAssembly.instantiate(wasmModule, imports).then((instance) => {
              receive(instance, wasmModule);
            });
          };
        }
        const engine = await createVips(config);
        engine.Cache.max(0);
        return engine;
      } catch (error) {
        if (enginePromise === promise) {
          enginePromise = null;
        }
        throw error;
      }
    })();
    enginePromise = promise;
  }
  return enginePromise;
}

function reportWorkerProgress(id: number, stage: ProgressStage): void {
  scope.postMessage({ id, kind: 'progress', stage });
}

function detectFormat(bytes: Uint8Array): OutputFormat | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }
  return null;
}

function formatSuffix(format: OutputFormat): string {
  return format === 'jpeg' ? '.jpg' : `.${format}`;
}

const XYZ_TOLERANCE = 0.0002;
const TRC_TOLERANCE = 0.0002;
const SRGB_XYZ: Record<string, number[]> = {
  wtpt: [0.964202880859375, 1, 0.8249053955078125],
  rXYZ: [0.43603515625, 0.222442626953125, 0.0139007568359375],
  gXYZ: [0.385101318359375, 0.7169342041015625, 0.097076416015625],
  bXYZ: [0.14306640625, 0.0606231689453125, 0.71392822265625]
};
const SRGB_TRC = [2.4, 0.947867298578199, 0.05213270142180095, 0.07739938080495357, 0.04045];

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || offset + length > bytes.length) {
    return '';
  }
  let value = '';
  for (let index = offset; index < offset + length; index += 1) {
    value += String.fromCharCode(bytes[index] ?? 0);
  }
  return value;
}

function fixedPoint(view: DataView, offset: number): number {
  return view.getInt32(offset, false) / 65536;
}

function iccTag(bytes: Uint8Array, view: DataView, signature: string): { offset: number; length: number } | null {
  if (bytes.length < 132) {
    return null;
  }
  const count = view.getUint32(128, false);
  if (count > 256 || 132 + count * 12 > bytes.length) {
    return null;
  }
  for (let index = 0; index < count; index += 1) {
    const entry = 132 + index * 12;
    if (ascii(bytes, entry, 4) !== signature) {
      continue;
    }
    const offset = view.getUint32(entry + 4, false);
    const length = view.getUint32(entry + 8, false);
    if (offset > bytes.length || length > bytes.length - offset) {
      return null;
    }
    return { offset, length };
  }
  return null;
}

function closeValues(values: number[], expected: number[], tolerance: number): boolean {
  return values.length === expected.length && values.every((value, index) => Math.abs(value - (expected[index] ?? 0)) <= tolerance);
}

function xyzMatches(bytes: Uint8Array, view: DataView, signature: string, expected: number[]): boolean {
  const tag = iccTag(bytes, view, signature);
  if (tag === null || tag.length < 20 || ascii(bytes, tag.offset, 4) !== 'XYZ ') {
    return false;
  }
  return closeValues(
    [fixedPoint(view, tag.offset + 8), fixedPoint(view, tag.offset + 12), fixedPoint(view, tag.offset + 16)],
    expected,
    XYZ_TOLERANCE
  );
}

function trcMatches(bytes: Uint8Array, view: DataView, signature: string): boolean {
  const tag = iccTag(bytes, view, signature);
  if (tag === null || tag.length < 32 || ascii(bytes, tag.offset, 4) !== 'para') {
    return false;
  }
  if (view.getUint16(tag.offset + 8, false) !== 3) {
    return false;
  }
  const params = Array.from({ length: 5 }, (_, index) => fixedPoint(view, tag.offset + 12 + index * 4));
  return closeValues(params, SRGB_TRC, TRC_TOLERANCE);
}

function isSrgbProfile(bytes: Uint8Array): boolean {
  if (bytes.length < 132) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    ascii(bytes, 36, 4) !== 'acsp' ||
    ascii(bytes, 12, 4) !== 'mntr' ||
    ascii(bytes, 16, 4) !== 'RGB ' ||
    ascii(bytes, 20, 4) !== 'XYZ '
  ) {
    return false;
  }
  return (
    Object.entries(SRGB_XYZ).every(([signature, expected]) => xyzMatches(bytes, view, signature, expected)) &&
    ['rTRC', 'gTRC', 'bTRC'].every((signature) => trcMatches(bytes, view, signature))
  );
}

function needsIccTransform(image: VipsImage): boolean {
  if (image.interpretation !== 'srgb') {
    return true;
  }
  if (image.getTypeof('icc-profile-data') === 0) {
    return false;
  }
  return !isSrgbProfile(image.getBlob('icc-profile-data'));
}

function dispose(images: VipsImage[]): void {
  for (const image of images.reverse()) {
    try {
      image.delete();
    } catch {
      // Cleanup must not hide the original error or invalidate output already generated.
    }
  }
}

function errorDetail(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }

  const candidate = (error as { message?: unknown } | null)?.message;
  if (Array.isArray(candidate)) {
    const parts = candidate
      .filter((part): part is string => typeof part === 'string')
      .flatMap((part) => part.split('\n'))
      .map((part) => part.trim())
      .filter((part) => part.length > 0 && part !== 'vips::Error');
    if (parts.length > 0) {
      return [...new Set(parts)].join('; ');
    }
  }
  if (typeof candidate === 'string' && candidate.trim().length > 0) {
    return candidate;
  }
  return 'internal WebAssembly exception without a readable message';
}

function isDecodeProblem(detail: string): boolean {
  const normalized = detail.toLowerCase();
  return (
    normalized.includes('load error') ||
    normalized.includes('premature end') ||
    normalized.includes('truncated') ||
    normalized.includes('unable to read') ||
    normalized.includes('bad jpeg') ||
    normalized.includes('corrupt') ||
    normalized.includes('libpng read error') ||
    normalized.includes('error in tile')
  );
}

function initializationFailureMessage(error: unknown): string {
  const detail = errorDetail(error);
  const normalized = detail.toLowerCase();
  if (
    normalized.includes('content security') ||
    normalized.includes('blocked by csp') ||
    normalized.includes('wasm-unsafe-eval') ||
    normalized.includes('unsafe-eval')
  ) {
    return `The browser blocked WebAssembly through the Content Security Policy. Gin requires script-src to allow 'wasm-unsafe-eval'; 'unsafe-eval' is not needed for JavaScript. Engine detail: ${detail}`;
  }
  return `The wasm-vips engine could not be initialized. Detail: ${detail}`;
}

function operationFailure(id: number, error: unknown): WorkerFailure {
  const detail = errorDetail(error);
  if (isDecodeProblem(detail)) {
    return {
      id,
      ok: false,
      code: 'GIN_DECODE',
      message: `The image is damaged or could not be decoded. Engine detail: ${detail}`
    };
  }
  return {
    id,
    ok: false,
    code: 'GIN_ENGINE',
    message: `The engine could not complete the image operation. Engine detail: ${detail}`
  };
}

function countsAllInputPages(request: WorkerRequest, format: OutputFormat, pages: number): boolean {
  return (
    pages > 1 &&
    (request.kind === 'validate' ||
      (request.kind === 'process' && format === 'webp' && request.pipeline?.format === 'webp' && request.animated !== false))
  );
}

function inspectImage(request: WorkerRequest, engine: VipsEngine): InspectedImage | WorkerFailure {
  reportWorkerProgress(request.id, 'decoding');
  const format = detectFormat(request.bytes);
  if (format === null) {
    return {
      id: request.id,
      ok: false,
      code: 'GIN_FORMAT',
      message: 'Unsupported or unrecognized format. Gin V1 supports JPEG, PNG and WebP.'
    };
  }

  let image: VipsImage | null = null;
  try {
    image = engine.Image.newFromBuffer(request.bytes, '', { fail_on: 2 });
    const width = image.width;
    const height = image.height;
    const pages = image.getTypeof('n-pages') === 0 ? 1 : image.getInt('n-pages');

    const countedPages = countsAllInputPages(request, format, pages) ? pages : 1;
    const inputPixels = width * height * countedPages;
    if (request.limitInputPixels !== null && inputPixels > request.limitInputPixels) {
      image.delete();
      const frameDetail = countedPages > 1 ? ` across ${countedPages} frame(s)` : '';
      return {
        id: request.id,
        ok: false,
        code: 'GIN_PIXEL_LIMIT',
        message: `The image has ${inputPixels} pixels${frameDetail} and exceeds the limit of ${request.limitInputPixels}.`
      };
    }

    return {
      image,
      metadata: {
        format,
        width,
        height,
        pages,
        isAnimated: pages > 1
      }
    };
  } catch (error) {
    if (image !== null) {
      try {
        image.delete();
      } catch {
        // Best-effort cleanup.
      }
    }
    return operationFailure(request.id, error);
  }
}

function metadataResponse(request: WorkerRequest, engine: VipsEngine): WorkerResponse {
  const inspected = inspectImage(request, engine);
  if ('ok' in inspected) {
    return inspected;
  }

  const { image, metadata } = inspected;
  try {
    image.delete();
  } catch {
    // Best-effort cleanup.
  }
  return {
    id: request.id,
    ok: true,
    kind: 'metadata',
    metadata
  };
}

function validateResponse(request: WorkerRequest, engine: VipsEngine): WorkerResponse {
  const inspected = inspectImage(request, engine);
  if ('ok' in inspected) {
    return inspected;
  }

  const images: VipsImage[] = [inspected.image];
  try {
    reportWorkerProgress(request.id, 'processing');
    let image = inspected.image;
    if (inspected.metadata.pages > 1) {
      const allFrames = engine.Image.newFromBuffer(request.bytes, '', { fail_on: 2, n: -1 });
      images[0] = allFrames;
      try {
        image.delete();
      } catch {
        // Best-effort cleanup.
      }
      image = allFrames;
    }
    // Rendering image statistics forces the complete decode path without encoding output pixels.
    const statistics = image.stats();
    images.push(statistics);
    statistics.writeToMemory();
    return {
      id: request.id,
      ok: true,
      kind: 'validate',
      metadata: inspected.metadata
    };
  } catch (error) {
    return operationFailure(request.id, error);
  } finally {
    dispose(images);
  }
}

type ResizeOperation = NonNullable<NonNullable<WorkerRequest['pipeline']>['resize']>;

function resizeShrink(
  image: VipsImage,
  resize: ResizeOperation,
  orientation: number,
  preResizeRotation?: RotationAngle,
  logicalHeight = image.height
): [number, number] {
  let targetWidth = resize.width ?? 0;
  let targetHeight = resize.height ?? 0;
  if (preResizeRotation === undefined && orientation >= 5 && orientation <= 8) {
    [targetWidth, targetHeight] = [targetHeight, targetWidth];
  }
  return resolveShrink(image.width, logicalHeight, resize, targetWidth, targetHeight);
}

function calculateCropOffsets(
  inputWidth: number,
  inputHeight: number,
  outputWidth: number,
  outputHeight: number,
  position: number
): [number, number] {
  const horizontalCenter = Math.floor((inputWidth - outputWidth + 1) / 2);
  const verticalCenter = Math.floor((inputHeight - outputHeight + 1) / 2);
  const horizontalRight = inputWidth - outputWidth;
  const verticalBottom = inputHeight - outputHeight;
  switch (position) {
    case 1:
      return [horizontalCenter, 0];
    case 2:
      return [horizontalRight, verticalCenter];
    case 3:
      return [horizontalCenter, verticalBottom];
    case 4:
      return [0, verticalCenter];
    case 5:
      return [horizontalRight, 0];
    case 6:
      return [horizontalRight, verticalBottom];
    case 7:
      return [0, verticalBottom];
    case 8:
      return [0, 0];
    default:
      return [horizontalCenter, verticalCenter];
  }
}

function calculateEmbedOffsets(
  inputWidth: number,
  inputHeight: number,
  outputWidth: number,
  outputHeight: number,
  position: number
): [number, number] {
  const horizontalCenter = Math.trunc((outputWidth - inputWidth) / 2);
  const verticalCenter = Math.trunc((outputHeight - inputHeight) / 2);
  const horizontalRight = outputWidth - inputWidth;
  const verticalBottom = outputHeight - inputHeight;
  switch (position) {
    case 1:
      return [horizontalCenter, 0];
    case 2:
      return [horizontalRight, verticalCenter];
    case 3:
      return [horizontalCenter, verticalBottom];
    case 4:
      return [0, verticalCenter];
    case 5:
      return [horizontalRight, 0];
    case 6:
      return [horizontalRight, verticalBottom];
    case 7:
      return [0, verticalBottom];
    case 8:
      return [0, 0];
    default:
      return [horizontalCenter, verticalCenter];
  }
}

function is16Bit(image: VipsImage): boolean {
  return image.interpretation === 'rgb16' || image.interpretation === 'grey16';
}

function resizeBackground(image: VipsImage, rgba: [number, number, number, number], premultiplied: boolean): number[] {
  const multiplier = is16Bit(image) ? 256 : 1;
  const background: number[] =
    image.bands > 2
      ? [rgba[0] * multiplier, rgba[1] * multiplier, rgba[2] * multiplier]
      : [(0.2126 * rgba[0] + 0.7152 * rgba[1] + 0.0722 * rgba[2]) * multiplier];
  const colourBands = background.length;
  if (rgba[3] < 255 || image.hasAlpha()) {
    const extraBands = image.bands > 4 ? image.bands - 3 : 1;
    for (let index = 0; index < extraBands; index += 1) {
      background.push(rgba[3] * multiplier);
    }
  }
  if (premultiplied && background.length >= 3) {
    const alphaScale = rgba[3] / 255;
    for (let index = 0; index < colourBands; index += 1) {
      background[index] = (background[index] ?? 0) * alphaScale;
    }
  }
  return background;
}

function metadataInt(image: VipsImage, name: string): number | undefined {
  return image.getTypeof(name) === 0 ? undefined : image.getInt(name);
}

function pageHeightOf(image: VipsImage): number {
  return metadataInt(image, 'page-height') ?? image.height;
}

function pageCountOf(image: VipsImage): number {
  return metadataInt(image, 'n-pages') ?? 1;
}

function splitMultipageFrames(image: VipsImage, pageHeight: number, nPages: number, images: VipsImage[]): VipsImage[] {
  const frames: VipsImage[] = [];
  for (let index = 0; index < nPages; index += 1) {
    const frame = image.extractArea(0, pageHeight * index, image.width, pageHeight);
    images.push(frame);
    frames.push(frame);
  }
  return frames;
}

function joinMultipageFrames(engine: VipsEngine, frames: VipsImage[], images: VipsImage[]): VipsImage {
  const assembled = engine.Image.arrayjoin(frames, { across: 1 });
  images.push(assembled);
  return assembled;
}

function transformMultipage(
  engine: VipsEngine,
  image: VipsImage,
  pageHeight: number,
  nPages: number,
  images: VipsImage[],
  transform: (frame: VipsImage) => VipsImage
): VipsImage {
  const transformedFrames = splitMultipageFrames(image, pageHeight, nPages, images).map((frame) => {
    const transformed = transform(frame);
    images.push(transformed);
    return transformed;
  });
  return joinMultipageFrames(engine, transformedFrames, images);
}

function cropMultipage(
  engine: VipsEngine,
  image: VipsImage,
  left: number,
  top: number,
  width: number,
  height: number,
  nPages: number,
  pageHeight: number,
  images: VipsImage[]
): VipsImage {
  if (top === 0 && height === pageHeight) {
    const cropped = image.extractArea(left, 0, width, image.height);
    images.push(cropped);
    return cropped;
  }
  const frames: VipsImage[] = [];
  for (let index = 0; index < nPages; index += 1) {
    const frame = image.extractArea(left, pageHeight * index + top, width, height);
    images.push(frame);
    frames.push(frame);
  }
  return joinMultipageFrames(engine, frames, images);
}

function embedMultipage(
  engine: VipsEngine,
  image: VipsImage,
  left: number,
  top: number,
  width: number,
  height: number,
  background: number[],
  nPages: number,
  pageHeight: number,
  images: VipsImage[]
): VipsImage {
  return transformMultipage(engine, image, pageHeight, nPages, images, (frame) =>
    frame.embed(left, top, width, height, { extend: 'background', background })
  );
}

function rotateMultipage(
  engine: VipsEngine,
  image: VipsImage,
  angle: RotationAngle,
  pageHeight: number,
  nPages: number,
  images: VipsImage[]
): { image: VipsImage; pageHeight: number } {
  const rotated = transformMultipage(engine, image, pageHeight, nPages, images, (frame) =>
    angle === 90 ? frame.rot90() : angle === 180 ? frame.rot180() : frame.rot270()
  );
  return { image: rotated, pageHeight: angle === 180 ? pageHeight : image.width };
}

function autorotateMultipage(
  engine: VipsEngine,
  image: VipsImage,
  orientation: number,
  pageHeight: number,
  nPages: number,
  images: VipsImage[]
): { image: VipsImage; pageHeight: number } {
  const rotated = transformMultipage(engine, image, pageHeight, nPages, images, (frame) => frame.autorot());
  return { image: rotated, pageHeight: orientation >= 5 && orientation <= 8 ? image.width : pageHeight };
}

function preloadForResize(
  request: WorkerRequest,
  engine: VipsEngine,
  image: VipsImage,
  orientation: number,
  animatedMultipage: boolean
): VipsImage | null {
  const pipeline = request.pipeline;
  if (pipeline?.resize === undefined || pipeline.rotateBeforeResize === true) {
    return null;
  }
  const [hshrink, vshrink] = resizeShrink(
    image,
    pipeline.resize,
    orientation,
    undefined,
    animatedMultipage ? pageHeightOf(image) : image.height
  );
  const commonShrink = Math.min(hshrink, vshrink);
  if (commonShrink <= 1) {
    return null;
  }
  const format = detectFormat(request.bytes);
  if (format === 'jpeg') {
    let shrink = commonShrink >= 8 ? 8 : commonShrink >= 4 ? 4 : commonShrink >= 2 ? 2 : 1;
    if (shrink > 1 && Math.floor(commonShrink) === shrink) {
      shrink /= 2;
    }
    if (shrink > 1) {
      return engine.Image.jpegloadBuffer(request.bytes, { shrink, fail_on: 2 });
    }
  } else if (format === 'webp') {
    return engine.Image.webploadBuffer(request.bytes, {
      scale: 1 / commonShrink,
      fail_on: 2,
      ...(animatedMultipage ? { n: -1 } : {})
    });
  }
  return null;
}

type ImagePipeline = NonNullable<WorkerRequest['pipeline']>;

interface ProcessingState {
  image: VipsImage;
  pageHeight: number;
  nPages: number;
  animationDelay: number[];
  animationLoop: number | undefined;
  shouldPremultiplyAlpha: boolean;
  premultiplyFormat: string;
}

function initialProcessingState(
  request: WorkerRequest,
  engine: VipsEngine,
  inspected: InspectedImage,
  images: VipsImage[],
  animatedMultipage: boolean
): ProcessingState {
  let image = inspected.image;
  const state: ProcessingState = {
    image,
    pageHeight: image.height,
    nPages: animatedMultipage ? inspected.metadata.pages : 1,
    animationDelay: [],
    animationLoop: undefined,
    shouldPremultiplyAlpha: false,
    premultiplyFormat: image.format
  };

  if (animatedMultipage) {
    const allFrames = engine.Image.newFromBuffer(request.bytes, '', { fail_on: 2, n: -1 });
    if (allFrames.getTypeof('delay') !== 0) {
      state.animationDelay = allFrames.getArrayInt('delay');
    }
    state.animationLoop = metadataInt(allFrames, 'loop');
    images[0] = allFrames;
    try {
      image.delete();
    } catch {
      // Best-effort cleanup.
    }
    image = allFrames;
    state.image = image;
    state.pageHeight = pageHeightOf(image);
    state.nPages = pageCountOf(image);
  }
  return state;
}

function rotateRightAngle(
  state: ProcessingState,
  engine: VipsEngine,
  angle: RotationAngle,
  animatedMultipage: boolean,
  images: VipsImage[]
): void {
  const inputWidth = state.image.width;
  if (animatedMultipage) {
    const rotated = rotateMultipage(engine, state.image, angle, state.pageHeight, state.nPages, images);
    state.image = rotated.image;
    state.pageHeight = rotated.pageHeight;
  } else {
    state.image = angle === 90 ? state.image.rot90() : angle === 180 ? state.image.rot180() : state.image.rot270();
    images.push(state.image);
    state.pageHeight = angle === 180 ? state.pageHeight : inputWidth;
  }
}

function applyAutorotation(
  state: ProcessingState,
  engine: VipsEngine,
  orientation: number,
  animatedMultipage: boolean,
  images: VipsImage[]
): void {
  if (orientation === 1) {
    return;
  }
  if (animatedMultipage) {
    const rotated = autorotateMultipage(engine, state.image, orientation, state.pageHeight, state.nPages, images);
    state.image = rotated.image;
    state.pageHeight = rotated.pageHeight;
  } else {
    const inputWidth = state.image.width;
    state.image = state.image.autorot();
    images.push(state.image);
    if (orientation >= 5 && orientation <= 8) {
      state.pageHeight = inputWidth;
    }
  }
}

function applyResizePreload(state: ProcessingState, preloaded: VipsImage | null, animatedMultipage: boolean, images: VipsImage[]): void {
  if (preloaded === null) {
    return;
  }
  images[0] = preloaded;
  try {
    state.image.delete();
  } catch {
    // Best-effort cleanup.
  }
  state.image = preloaded;
  state.pageHeight = pageHeightOf(preloaded);
  if (animatedMultipage) {
    state.nPages = pageCountOf(preloaded);
  }
}

function applyResizeTransform(
  state: ProcessingState,
  resize: ResizeOperation,
  orientation: number,
  rotateBeforeResize: RotationAngle | undefined,
  animatedMultipage: boolean,
  images: VipsImage[]
): void {
  const [hshrink, logicalVshrink] = resizeShrink(state.image, resize, orientation, rotateBeforeResize, state.pageHeight);
  const targetPageHeight = Math.max(1, roundTiesToEven(state.pageHeight / logicalVshrink));
  let vshrink = logicalVshrink;
  if (animatedMultipage && state.nPages > 1 && state.image.height > state.pageHeight) {
    vshrink = state.image.height / (targetPageHeight * state.nPages);
  }
  const shouldResize = hshrink !== 1 || vshrink !== 1;
  state.premultiplyFormat = state.image.format;
  state.shouldPremultiplyAlpha = state.image.hasAlpha() && shouldResize;
  if (state.shouldPremultiplyAlpha) {
    state.image = state.image.premultiply();
    images.push(state.image);
    state.image = state.image.cast(state.premultiplyFormat);
    images.push(state.image);
  }
  if (shouldResize) {
    state.image = state.image.resize(1 / hshrink, {
      vscale: 1 / vshrink,
      ...(resize.kernel === undefined ? {} : { kernel: resize.kernel })
    });
    images.push(state.image);
  }
  state.pageHeight = targetPageHeight;
}

function applyCoverCrop(
  request: WorkerRequest,
  state: ProcessingState,
  resize: ResizeOperation,
  engine: VipsEngine,
  animatedMultipage: boolean,
  images: VipsImage[]
): WorkerFailure | null {
  const inputWidth = state.image.width;
  const inputHeight = animatedMultipage ? state.pageHeight : state.image.height;
  const outputWidth = Math.min(inputWidth, resize.width ?? inputWidth);
  const outputHeight = Math.min(inputHeight, resize.height ?? inputHeight);
  const dynamicPosition = resize.position === 16 || resize.position === 17;
  if (inputWidth === outputWidth && inputHeight === outputHeight) {
    return null;
  }
  if (animatedMultipage && dynamicPosition) {
    return {
      id: request.id,
      ok: false,
      code: 'GIN_INPUT_TYPE',
      message:
        'entropy and attention positions are not supported for animated multipage WebP output. Use animated: false or export JPEG/PNG for first-frame smart cropping.'
    };
  }
  if (dynamicPosition) {
    state.image = state.image.smartcrop(outputWidth, outputHeight, {
      interesting: resize.position === 16 ? 2 : 3,
      premultiplied: state.shouldPremultiplyAlpha
    });
    images.push(state.image);
  } else {
    const [left, top] = calculateCropOffsets(inputWidth, inputHeight, outputWidth, outputHeight, resize.position);
    if (animatedMultipage) {
      state.image = cropMultipage(engine, state.image, left, top, outputWidth, outputHeight, state.nPages, state.pageHeight, images);
    } else {
      state.image = state.image.extractArea(left, top, outputWidth, outputHeight);
      images.push(state.image);
    }
  }
  state.pageHeight = outputHeight;
  return null;
}

function applyContainEmbed(
  state: ProcessingState,
  resize: ResizeOperation,
  engine: VipsEngine,
  animatedMultipage: boolean,
  images: VipsImage[]
): void {
  const inputWidth = state.image.width;
  const inputHeight = animatedMultipage ? state.pageHeight : state.image.height;
  const outputWidth = resize.width ?? inputWidth;
  const outputHeight = resize.height ?? inputHeight;
  if (inputWidth === outputWidth && inputHeight === outputHeight) {
    return;
  }
  const background = resizeBackground(state.image, resize.background, state.shouldPremultiplyAlpha);
  if (resize.background[3] < 255 && !state.image.hasAlpha()) {
    const multiplier = is16Bit(state.image) ? 256 : 1;
    state.image = state.image.bandjoin([255 * multiplier]);
    images.push(state.image);
  }
  const [left, top] = calculateEmbedOffsets(inputWidth, inputHeight, outputWidth, outputHeight, resize.position);
  const embeddedWidth = Math.max(inputWidth, outputWidth);
  const embeddedHeight = Math.max(inputHeight, outputHeight);
  if (animatedMultipage) {
    state.image = embedMultipage(
      engine,
      state.image,
      left,
      top,
      embeddedWidth,
      embeddedHeight,
      background,
      state.nPages,
      state.pageHeight,
      images
    );
  } else {
    state.image = state.image.embed(left, top, embeddedWidth, embeddedHeight, {
      extend: 'background',
      background
    });
    images.push(state.image);
  }
  state.pageHeight = embeddedHeight;
}

function unpremultiplyAfterTransform(state: ProcessingState, images: VipsImage[]): void {
  if (!state.shouldPremultiplyAlpha) {
    return;
  }
  state.image = state.image.unpremultiply();
  images.push(state.image);
  state.image = state.image.cast(state.premultiplyFormat);
  images.push(state.image);
}

function prepareAnimatedExport(state: ProcessingState, images: VipsImage[]): void {
  const exportImage = state.image.copy();
  images.push(exportImage);
  exportImage.setInt('page-height', state.pageHeight);
  exportImage.setInt('n-pages', state.nPages);
  if (state.animationDelay.length > 0) {
    exportImage.setArrayInt(
      'delay',
      state.animationDelay.length === 1 ? Array.from({ length: state.nPages }, () => state.animationDelay[0] ?? 0) : state.animationDelay
    );
  }
  if (state.animationLoop !== undefined) {
    exportImage.setInt('loop', state.animationLoop);
  }
  state.image = exportImage;
}

function encoderOptions(pipeline: ImagePipeline): Record<string, number | boolean> {
  const options: Record<string, number | boolean> = {};
  if (pipeline.format === 'jpeg') {
    if (pipeline.quality !== undefined) {
      options.Q = pipeline.quality;
    }
    options.optimize_coding = pipeline.jpegOptimizeCoding ?? true;
    options.keep = 0;
  } else if (pipeline.format === 'png') {
    // Strip privacy metadata while preserving the ICC profile needed for correct color.
    options.keep = 8;
    if (pipeline.pngCompression !== undefined) {
      options.compression = pipeline.pngCompression;
    }
    if (pipeline.pngFilter !== undefined) {
      options.filter = pipeline.pngFilter;
    }
  } else {
    // Strip privacy metadata while preserving the ICC profile needed for correct color.
    options.keep = 8;
    if (pipeline.quality !== undefined) {
      options.Q = pipeline.quality;
    }
    if (pipeline.webpEffort !== undefined) {
      options.effort = pipeline.webpEffort;
    }
  }
  return options;
}

function outputPixelLimitFailure(id: number, pixels: number, limit: number, frames: number): WorkerFailure {
  const frameDetail = frames > 1 ? ` across ${frames} frame(s)` : '';
  return {
    id,
    ok: false,
    code: 'GIN_OUTPUT_PIXEL_LIMIT',
    message: `The output pipeline requires ${pixels} pixels${frameDetail} and exceeds the output limit of ${limit}.`
  };
}

function processImage(request: WorkerRequest, engine: VipsEngine): WorkerResponse {
  if (request.pipeline === undefined) {
    return {
      id: request.id,
      ok: false,
      code: 'GIN_ENGINE',
      message: 'The processing request did not include an operation pipeline.'
    };
  }

  const inspected = inspectImage(request, engine);
  if ('ok' in inspected) {
    return inspected;
  }

  const images: VipsImage[] = [inspected.image];
  try {
    reportWorkerProgress(request.id, 'processing');
    const pipeline = request.pipeline;
    const animatedMultipage =
      inspected.metadata.format === 'webp' && inspected.metadata.pages > 1 && pipeline.format === 'webp' && request.animated !== false;
    const orientation = pipeline.autorotate && inspected.image.getTypeof('orientation') !== 0 ? inspected.image.getInt('orientation') : 1;
    const state = initialProcessingState(request, engine, inspected, images, animatedMultipage);

    const preloaded = preloadForResize(request, engine, state.image, orientation, animatedMultipage);
    applyResizePreload(state, preloaded, animatedMultipage, images);

    if (pipeline.format === 'jpeg' && needsIccTransform(state.image)) {
      state.image = state.image.iccTransform('srgb', { embedded: true, intent: 'perceptual' });
      images.push(state.image);
    }

    const rotateBeforeResize = pipeline.rotateBeforeResize === true ? pipeline.rotate : undefined;
    let autorotationApplied = false;
    if (rotateBeforeResize !== undefined) {
      if (pipeline.autorotate) {
        applyAutorotation(state, engine, orientation, animatedMultipage, images);
        autorotationApplied = true;
      }
      rotateRightAngle(state, engine, rotateBeforeResize, animatedMultipage, images);
    }

    if (pipeline.resize !== undefined) {
      if (request.limitOutputPixels !== null) {
        const frames = animatedMultipage ? state.nPages : 1;
        const [hshrink, vshrink] = resizeShrink(state.image, pipeline.resize, orientation, rotateBeforeResize, state.pageHeight);
        const estimatedPixels = estimateResizeRasterPixels(state.image.width, state.pageHeight, pipeline.resize, hshrink, vshrink, frames);
        if (estimatedPixels > request.limitOutputPixels) {
          return outputPixelLimitFailure(request.id, estimatedPixels, request.limitOutputPixels, frames);
        }
      }
      applyResizeTransform(state, pipeline.resize, orientation, rotateBeforeResize, animatedMultipage, images);
    }

    if (pipeline.autorotate && !autorotationApplied) {
      applyAutorotation(state, engine, orientation, animatedMultipage, images);
    }

    if (pipeline.rotate !== undefined && rotateBeforeResize === undefined) {
      rotateRightAngle(state, engine, pipeline.rotate, animatedMultipage, images);
    }

    if (pipeline.resize?.fit === 'cover') {
      const failure = applyCoverCrop(request, state, pipeline.resize, engine, animatedMultipage, images);
      if (failure !== null) {
        return failure;
      }
    }

    if (pipeline.resize?.fit === 'contain') {
      applyContainEmbed(state, pipeline.resize, engine, animatedMultipage, images);
    }

    unpremultiplyAfterTransform(state, images);

    if (animatedMultipage) {
      prepareAnimatedExport(state, images);
    }

    if (request.limitOutputPixels !== null) {
      const frames = animatedMultipage ? state.nPages : 1;
      const actualPixels = animatedMultipage ? state.image.width * state.pageHeight * state.nPages : state.image.width * state.image.height;
      if (actualPixels > request.limitOutputPixels) {
        return outputPixelLimitFailure(request.id, actualPixels, request.limitOutputPixels, frames);
      }
    }

    reportWorkerProgress(request.id, 'encoding');
    const data = state.image.writeToBuffer(formatSuffix(pipeline.format), encoderOptions(pipeline));

    return {
      id: request.id,
      ok: true,
      kind: 'process',
      data,
      width: state.image.width,
      height: animatedMultipage ? state.pageHeight : state.image.height,
      format: pipeline.format
    };
  } catch (error) {
    return operationFailure(request.id, error);
  } finally {
    dispose(images);
  }
}

function attachMemoryReport<T extends WorkerResponse>(response: T, engine: VipsEngine): T {
  if (engineMemory !== null) {
    response.heapBytes = engineMemory.buffer.byteLength;
  }
  try {
    response.vipsMemHighwater = engine.Stats.memHighwater();
  } catch {
    // Memory statistics are diagnostic only and must never fail an image operation.
  }
  return response;
}

if ((globalThis as unknown as { name?: string }).name !== 'em-pthread') {
  scope.onmessage = (event: MessageEvent<WorkerRequest>): void => {
    const request = event.data;
    void loadEngine(request.wasmModule)
      .then((engine) => {
        if (request.kind === 'warm') {
          return attachMemoryReport({ id: request.id, ok: true, kind: 'warm' } as const, engine);
        }
        if (request.kind === 'metadata') {
          return attachMemoryReport(metadataResponse(request, engine), engine);
        }
        return attachMemoryReport(request.kind === 'validate' ? validateResponse(request, engine) : processImage(request, engine), engine);
      })
      .then((response) => {
        if (response.ok && response.kind === 'process') {
          scope.postMessage(response, [response.data.buffer]);
        } else {
          scope.postMessage(response);
        }
      })
      .catch((error: unknown) => {
        scope.postMessage({
          id: request.id,
          ok: false,
          code: 'GIN_ENGINE',
          message: initializationFailureMessage(error)
        });
      });
  };
}
