import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import sharp from 'sharp';

const DEV_URL = 'http://127.0.0.1:5173/';

async function fixtureBytes(name: string): Promise<number[]> {
  return Array.from(await readFile(`e2e/fixtures/${name}`));
}

async function openDevPage(page: Page): Promise<void> {
  await page.goto(DEV_URL);
  await expect
    .poll(() => page.evaluate(() => globalThis.crossOriginIsolated), {
      message: 'The dev server must be isolated for SharedArrayBuffer'
    })
    .toBe(true);
}

test('timeout and abort cover the initial WASM download and compilation', async ({ page }) => {
  const wasmBody = await readFile('engine/vips.wasm');
  let releaseWasm: () => void = () => {};
  const wasmGate = new Promise<void>((resolve) => {
    releaseWasm = resolve;
  });
  await page.route('**/*.wasm', async (route) => {
    await wasmGate;
    await route.fulfill({ body: wasmBody, contentType: 'application/wasm' });
  });
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');

  const evaluation = page.evaluate(async (jpeg) => {
    const { default: gin } = await import('/src' + '/gin.ts');
    const input = new Uint8Array(jpeg);
    const capture = async (promise: Promise<unknown>) => {
      const startedAt = performance.now();
      try {
        await promise;
        return { code: 'NO_ERROR', elapsedMs: performance.now() - startedAt };
      } catch (error) {
        const ginError = error as { code?: string };
        return { code: ginError.code ?? 'NO_CODE', elapsedMs: performance.now() - startedAt };
      }
    };

    const timeoutResultPromise = capture(gin(input, { timeoutMs: 100 }).metadata());
    const abortController = new AbortController();
    const abortResultPromise = capture(gin(input, { signal: abortController.signal }).metadata());
    globalThis.setTimeout(() => abortController.abort(), 200);
    const [timeoutResult, abortResult] = await Promise.all([timeoutResultPromise, abortResultPromise]);
    return { timeoutResult, abortResult };
  }, jpegBytes);

  await new Promise((resolve) => setTimeout(resolve, 600));
  releaseWasm();
  const results = await evaluation;

  expect(results.timeoutResult.code).toBe('GIN_TIMEOUT');
  expect(results.abortResult.code).toBe('GIN_CANCELLED');
  expect(results.timeoutResult.elapsedMs).toBeLessThan(500);
  expect(results.abortResult.elapsedMs).toBeLessThan(500);
});

test('timeout covers queue waiting without terminating healthy busy workers', async ({ page }) => {
  await openDevPage(page);
  const largeBytes = await fixtureBytes('large-2400x1600.jpg');
  const smallBytes = await fixtureBytes('sample-1200x800.jpg');

  const result = await page.evaluate(
    async ({ largeBytes: large, smallBytes: small }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const largeInput = new Uint8Array(large);
      const smallInput = new Uint8Array(small);
      const capture = async (promise: Promise<unknown>) => {
        try {
          await promise;
          return { code: 'NO_ERROR', message: '' };
        } catch (error) {
          const ginError = error as { code?: string; message?: string };
          return { code: ginError.code ?? 'NO_CODE', message: ginError.message ?? String(error) };
        }
      };

      await gin(smallInput).metadata();
      const blockers = Array.from({ length: 8 }, () =>
        gin(largeInput).resize({ width: 1600, height: 1600, fit: 'inside' }).jpeg({ quality: 82 }).toBuffer()
      );
      await new Promise((resolve) => globalThis.setTimeout(resolve, 0));
      const queued = await capture(gin(smallInput, { timeoutMs: 30 }).resize({ width: 100 }).jpeg().toBuffer());
      const completed = await Promise.all(blockers);
      return { queued, blockerWidths: completed.map((output) => output.width) };
    },
    { largeBytes, smallBytes }
  );

  expect(result.queued.code).toBe('GIN_TIMEOUT');
  expect(result.queued.message).not.toContain('worker was terminated');
  expect(result.blockerWidths).toHaveLength(8);
  expect(result.blockerWidths.every((width) => width === 1600)).toBe(true);
});

test('synchronous worker construction failure rejects cleanly and leaves no zombie work', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');

  const result = await page.evaluate(async (jpeg) => {
    const { default: gin } = await import('/src' + '/gin.ts');
    const input = new Uint8Array(jpeg);
    const originalWorker = window.Worker;
    const progressStages: string[] = [];
    class FailingWorker {
      constructor() {
        throw new Error('construction blocked');
      }
    }
    const capture = async (promise: Promise<unknown>) => {
      try {
        await promise;
        return { code: 'NO_ERROR', message: '' };
      } catch (error) {
        const ginError = error as { code?: string; message?: string };
        return { code: ginError.code ?? 'NO_CODE', message: ginError.message ?? String(error) };
      }
    };

    (window as unknown as { Worker: typeof FailingWorker }).Worker = FailingWorker;
    const failure = await capture(
      gin(input, {
        onProgress: (progress: { stage: string }) => {
          if (progress.stage !== 'queued') {
            progressStages.push(progress.stage);
          }
        }
      }).metadata()
    );
    (window as unknown as { Worker: typeof originalWorker }).Worker = originalWorker;
    const recovered = await gin(input).metadata();
    await new Promise((resolve) => globalThis.setTimeout(resolve, 150));
    return { failure, recovered, progressStages };
  }, jpegBytes);

  expect(result.failure.code).toBe('GIN_ENGINE');
  expect(result.failure.message).toContain('worker could not be created');
  expect(result.recovered).toEqual({ format: 'jpeg', width: 1200, height: 800, pages: 1, isAnimated: false });
  expect(result.progressStages).toEqual([]);
});

test('selecting a format resets other format options and the worker ignores foreign encoder fields', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');

  const result = await page.evaluate(async (jpeg) => {
    const { default: gin } = await import('/src' + '/gin.ts');
    const input = new Uint8Array(jpeg);
    const sameBytes = (left: Uint8Array, right: Uint8Array) =>
      left.byteLength === right.byteLength && left.every((value, index) => value === right[index]);

    const direct = await gin(input).resize({ width: 600 }).jpeg({ quality: 82 }).toBuffer();
    const chained = await gin(input).resize({ width: 600 }).png({ compression: 9, filter: 'none' }).jpeg({ quality: 82 }).toBuffer();
    const hostilePipeline = gin(input).resize({ width: 600 }).jpeg({ quality: 82 });
    (hostilePipeline as unknown as { pngCompression: number }).pngCompression = 9;
    (hostilePipeline as unknown as { pngFilter: number }).pngFilter = 0x08;
    (hostilePipeline as unknown as { webpEffort: number }).webpEffort = 0;
    const defended = await hostilePipeline.toBuffer();
    return {
      chainedMatches: sameBytes(chained.data, direct.data),
      defendedMatches: sameBytes(defended.data, direct.data),
      format: defended.format
    };
  }, jpegBytes);

  expect(result).toEqual({ chainedMatches: true, defendedMatches: true, format: 'jpeg' });
});

test('processBatch stops launching inputs after the first failure', async ({ page }) => {
  await openDevPage(page);
  const largeBytes = await fixtureBytes('large-2400x1600.jpg');

  const result = await page.evaluate(async (large) => {
    const { processBatch } = await import('/src' + '/gin.ts');
    let arrayBufferStarts = 0;
    class TrackingBlob extends Blob {
      constructor(bytes: number[]) {
        super([new Uint8Array(bytes)]);
      }

      override async arrayBuffer(): Promise<ArrayBuffer> {
        arrayBufferStarts += 1;
        return super.arrayBuffer();
      }
    }
    const valid = new TrackingBlob(large);
    const invalid = new TrackingBlob([1, 2, 3, 4]);
    const inputs = [invalid, ...Array.from({ length: 9 }, () => valid)];

    let failure: { code?: string; message?: string } | null = null;
    try {
      await processBatch(inputs, {
        width: 1600,
        height: 1600,
        format: 'jpeg',
        quality: 82,
        timeoutMs: 10_000
      });
    } catch (error) {
      failure = error as { code?: string; message?: string };
    }
    const startsAtRejection = arrayBufferStarts;
    await new Promise((resolve) => globalThis.setTimeout(resolve, 700));
    return {
      code: failure?.code ?? 'NO_ERROR',
      startsAtRejection,
      startsAfterWait: arrayBufferStarts
    };
  }, largeBytes);

  expect(result.code).toBe('GIN_FORMAT');
  expect(result.startsAfterWait).toBe(result.startsAtRejection);
});

test('timeout and abort also cover browser input materialization', async ({ page }) => {
  await openDevPage(page);

  const result = await page.evaluate(async () => {
    const { default: gin } = await import('/src' + '/gin.ts');
    class HangingBlob extends Blob {
      override arrayBuffer(): Promise<ArrayBuffer> {
        return new Promise<ArrayBuffer>(() => {});
      }
    }

    const capture = async (run: () => Promise<unknown>): Promise<{ code: string; elapsed: number }> => {
      const started = performance.now();
      try {
        await run();
        return { code: 'NO_ERROR', elapsed: performance.now() - started };
      } catch (error) {
        return { code: (error as { code?: string }).code ?? 'NO_CODE', elapsed: performance.now() - started };
      }
    };

    const timeout = await capture(() => gin(new HangingBlob(), { timeoutMs: 50 }).metadata());
    const controller = new AbortController();
    globalThis.setTimeout(() => controller.abort(), 50);
    const aborted = await capture(() => gin(new HangingBlob(), { signal: controller.signal }).metadata());
    return { timeout, aborted };
  });

  expect(result.timeout.code).toBe('GIN_TIMEOUT');
  expect(result.timeout.elapsed).toBeLessThan(500);
  expect(result.aborted.code).toBe('GIN_CANCELLED');
  expect(result.aborted.elapsed).toBeLessThan(500);
});

test('processBatch cancellation reaches lanes blocked in input materialization', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');

  const result = await page.evaluate(async (jpeg) => {
    const { default: gin, processBatch } = await import('/src' + '/gin.ts');
    await gin(new Uint8Array(jpeg)).metadata();
    let releaseInputs: () => void = () => {};
    const inputGate = new Promise<void>((resolve) => {
      releaseInputs = resolve;
    });
    class ControlledBlob extends Blob {
      constructor(bytes: number[]) {
        super([new Uint8Array(bytes)]);
      }

      override async arrayBuffer(): Promise<ArrayBuffer> {
        await inputGate;
        return super.arrayBuffer();
      }
    }

    const invalid = new Blob([new Uint8Array([1, 2, 3, 4])]);
    const controlled = new ControlledBlob(jpeg);
    const inputs = [invalid, controlled, controlled, controlled];
    let batchHasSettled = false;
    let progressAfterSettle = 0;
    const batchOutcome = processBatch(inputs, {
      width: 100,
      format: 'jpeg',
      timeoutMs: 10_000,
      onProgress: () => {
        if (batchHasSettled) {
          progressAfterSettle += 1;
        }
      }
    }).then(
      () => {
        batchHasSettled = true;
        return { code: 'NO_ERROR' };
      },
      (error: { code?: string }) => {
        batchHasSettled = true;
        return { code: error.code ?? 'NO_CODE' };
      }
    );

    await new Promise((resolve) => globalThis.setTimeout(resolve, 700));
    const wasSettledBeforeRelease = batchHasSettled;
    releaseInputs();
    const outcome = await batchOutcome;
    await new Promise((resolve) => globalThis.setTimeout(resolve, 500));
    return { code: outcome.code, wasSettledBeforeRelease, progressAfterSettle };
  }, jpegBytes);

  expect(result.code).toBe('GIN_FORMAT');
  expect(result.wasSettledBeforeRelease).toBe(true);
  expect(result.progressAfterSettle).toBe(0);
});

test('output pixel limits reject resizing explosions and count preserved animation frames', async ({ page }) => {
  await openDevPage(page);
  const pngBytes = await fixtureBytes('alpha-640x420.png');
  const animatedBytes = await fixtureBytes('animated-two-frame.webp');

  const result = await page.evaluate(
    async ({ pngBytes: png, animatedBytes: animated }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const input = new Uint8Array(png);
      const animatedInput = new Uint8Array(animated);
      const capture = async (promise: Promise<unknown>) => {
        try {
          await promise;
          return { code: 'NO_ERROR', message: '' };
        } catch (error) {
          const ginError = error as { code?: string; message?: string };
          return { code: ginError.code ?? 'NO_CODE', message: ginError.message ?? String(error) };
        }
      };

      const limited = await capture(
        gin(input, { limitOutputPixels: 1_000 }).resize({ width: 200, height: 200, fit: 'fill' }).png().toBuffer()
      );
      const unlimited = await gin(input, { limitOutputPixels: false }).resize({ width: 200, height: 200, fit: 'fill' }).png().toBuffer();
      const animatedLimited = await capture(
        gin(animatedInput, { limitOutputPixels: 15_000 }).resize({ width: 100, height: 100, fit: 'fill' }).webp().toBuffer()
      );
      const firstFrame = await gin(animatedInput, { animated: false, limitOutputPixels: 15_000 })
        .resize({ width: 100, height: 100, fit: 'fill' })
        .webp()
        .toBuffer();
      return {
        limited,
        unlimitedWidth: unlimited.width,
        animatedLimited,
        firstFrameWidth: firstFrame.width,
        firstFrameHeight: firstFrame.height
      };
    },
    { pngBytes, animatedBytes }
  );

  expect(result.limited.code).toBe('GIN_OUTPUT_PIXEL_LIMIT');
  expect(result.unlimitedWidth).toBe(200);
  expect(result.animatedLimited.code).toBe('GIN_OUTPUT_PIXEL_LIMIT');
  expect(result.firstFrameWidth).toBe(100);
  expect(result.firstFrameHeight).toBe(100);
});

test('the default output pixel limit rejects a just-over-limit output before allocation', async ({ page }) => {
  await openDevPage(page);
  const grayscalePng = await sharp(Buffer.from([128]), { raw: { width: 1, height: 1, channels: 1 } })
    .toColorspace('b-w')
    .png()
    .toBuffer();

  const result = await page.evaluate(async (png) => {
    const { default: gin } = await import('/src' + '/gin.ts');
    try {
      await gin(new Uint8Array(png)).resize({ width: 1, height: 40_000_001, fit: 'fill' }).png().toBuffer();
      return { code: 'NO_ERROR', message: '' };
    } catch (error) {
      const ginError = error as { code?: string; message?: string };
      return { code: ginError.code ?? 'NO_CODE', message: ginError.message ?? String(error) };
    }
  }, Array.from(grayscalePng));

  expect(result.code).toBe('GIN_OUTPUT_PIXEL_LIMIT');
  expect(result.message).toContain('output limit of 40000000');
});
