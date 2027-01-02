import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import sharp from 'sharp';
import type { CoverPosition } from '../src/gin';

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

test('metadata accepts File, Blob, ArrayBuffer and Uint8Array in JPEG, PNG and WebP', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');
  const pngBytes = await fixtureBytes('alpha-640x420.png');
  const webpBytes = await fixtureBytes('sample-640x420.webp');
  const animatedBytes = await fixtureBytes('animated-two-frame.webp');

  const results = await page.evaluate(
    async ({ jpegBytes: jpeg, pngBytes: png, webpBytes: webp, animatedBytes: animated }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const jpegInput = new Uint8Array(jpeg);
      const byteCopy = jpegInput.slice();
      const inputs = {
        uint8Array: jpegInput,
        arrayBuffer: byteCopy.buffer.slice(byteCopy.byteOffset, byteCopy.byteOffset + byteCopy.byteLength),
        blob: new Blob([jpegInput], { type: 'image/jpeg' }),
        file: new File([jpegInput], 'input.jpg', { type: 'image/jpeg' }),
        mislabeledFile: new File([jpegInput], 'incorrect.png', { type: 'image/png' })
      };

      const inputResults: Record<string, unknown> = {};
      for (const [name, input] of Object.entries(inputs)) {
        inputResults[name] = await gin(input).metadata();
      }

      const copiedInput = new Uint8Array(jpeg);
      await gin(copiedInput).metadata();
      const transferredInput = new Uint8Array(jpeg);
      await gin(transferredInput, { transfer: true }).metadata();
      const backing = new Uint8Array(jpeg.length + 2);
      backing.set(jpeg, 1);
      const partialView = backing.subarray(1, 1 + jpeg.length);
      await gin(partialView, { transfer: true }).metadata();
      const transferredArrayBuffer = new Uint8Array(jpeg).buffer;
      await gin(transferredArrayBuffer, { transfer: true }).metadata();

      return {
        inputs: inputResults,
        png: await gin(new Uint8Array(png)).metadata(),
        webp: await gin(new Uint8Array(webp)).metadata(),
        animated: await gin(new Uint8Array(animated)).metadata(),
        animatedValidation: await gin(new Uint8Array(animated)).validate(),
        animatedOutput: Array.from((await gin(new Uint8Array(animated)).webp().toBuffer()).data),
        copiedInputBytes: copiedInput.buffer.byteLength,
        transferredInputBytes: transferredInput.buffer.byteLength,
        partialViewBackingBytes: backing.buffer.byteLength,
        transferredArrayBufferBytes: transferredArrayBuffer.byteLength,
        expectedInputBytes: jpeg.length
      };
    },
    { jpegBytes, pngBytes, webpBytes, animatedBytes }
  );

  const jpegMetadata = { format: 'jpeg', width: 1200, height: 800, pages: 1, isAnimated: false };
  expect(results.inputs).toEqual({
    uint8Array: jpegMetadata,
    arrayBuffer: jpegMetadata,
    blob: jpegMetadata,
    file: jpegMetadata,
    mislabeledFile: jpegMetadata
  });
  expect(results.png).toEqual({ format: 'png', width: 640, height: 420, pages: 1, isAnimated: false });
  expect(results.webp).toEqual({ format: 'webp', width: 640, height: 420, pages: 1, isAnimated: false });
  expect(results.animated).toEqual({ format: 'webp', width: 64, height: 48, pages: 2, isAnimated: true });
  expect(results.animatedValidation).toEqual(results.animated);
  expect(results.copiedInputBytes).toBe(results.expectedInputBytes);
  expect(results.transferredInputBytes).toBe(0);
  expect(results.partialViewBackingBytes).toBe(results.expectedInputBytes + 2);
  expect(results.transferredArrayBufferBytes).toBe(0);
  const animatedOutputMetadata = await sharp(Buffer.from(results.animatedOutput as number[])).metadata();
  expect([animatedOutputMetadata.width, animatedOutputMetadata.height]).toEqual([64, 48]);
  expect(animatedOutputMetadata.pages ?? 1).toBe(2);
  expect(animatedOutputMetadata.delay).toEqual([80, 80]);
  expect(animatedOutputMetadata.loop).toBe(0);
});

test('preheat initializes the engine before the first image operation', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');

  const result = await page.evaluate(async (jpeg) => {
    const module = await import('/src' + '/gin.ts');
    await module.preheat({ holdMs: 5_000, timeoutMs: 15_000 });
    return module.default(new Uint8Array(jpeg)).metadata();
  }, jpegBytes);

  expect(result).toEqual({ format: 'jpeg', width: 1200, height: 800, pages: 1, isAnimated: false });
});

test('processImage simple API uses the same pipeline as the advanced builder', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('exif6-1200x800.jpg');

  const result = await page.evaluate(async (jpeg) => {
    const module = await import('/src' + '/gin.ts');
    const gin = module.default;
    const input = new Uint8Array(jpeg);
    const file = new File([input], 'input.jpg', { type: 'image/jpeg' });
    const simple = await module.processImage(file, {
      width: 900,
      height: 900,
      format: 'jpeg',
      quality: 82
    });
    const advanced = await gin(input)
      .rotate()
      .resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBlob();
    const simpleBytes = new Uint8Array(await simple.data.arrayBuffer());
    const advancedBytes = new Uint8Array(await advanced.data.arrayBuffer());
    return {
      width: simple.width,
      height: simple.height,
      format: simple.format,
      type: simple.data.type,
      sameBytes: simpleBytes.byteLength === advancedBytes.byteLength && simpleBytes.every((value, index) => value === advancedBytes[index])
    };
  }, jpegBytes);

  expect(result).toEqual({ width: 600, height: 900, format: 'jpeg', type: 'image/jpeg', sameBytes: true });
});

test('progress reports discrete stages and cancellation terminates active work safely', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');

  const results = await page.evaluate(async (jpeg) => {
    const { default: gin, processImage, processBatch } = await import('/src' + '/gin.ts');
    const input = new Uint8Array(jpeg);
    const capture = async (promise: Promise<unknown>) => {
      try {
        await promise;
        return { code: 'NO_ERROR', message: '' };
      } catch (error) {
        const ginError = error as { code?: string; message?: string };
        return { code: ginError.code ?? 'NO_CODE', message: ginError.message ?? String(error) };
      }
    };

    const stages: string[] = [];
    const processed = await processImage(input, {
      width: 600,
      format: 'jpeg',
      quality: 82,
      onProgress: (progress: { stage: string }) => {
        stages.push(progress.stage);
      }
    });

    const preAborted = new AbortController();
    preAborted.abort();
    const preAbortedResult = await capture(gin(input, { signal: preAborted.signal }).metadata());

    const activeController = new AbortController();
    const activeStages: string[] = [];
    const activeResult = await capture(
      gin(input, {
        signal: activeController.signal,
        onProgress: (progress: { stage: string }) => {
          activeStages.push(progress.stage);
          if (progress.stage === 'processing') {
            activeController.abort();
          }
        }
      })
        .resize({ width: 900 })
        .jpeg({ quality: 82 })
        .toBuffer()
    );

    const recovered = await gin(input).metadata();
    const batchEvents: Array<{ completed: number; total: number; index: number }> = [];
    const batch = await processBatch([input, input], {
      width: 320,
      format: 'jpeg',
      quality: 82,
      onBatchProgress: (progress: { completed: number; total: number; index: number }) => {
        batchEvents.push(progress);
      }
    });
    return {
      stages,
      width: processed.width,
      preAbortedResult,
      activeResult,
      activeStages,
      recovered,
      batchEvents,
      batchWidths: batch.map((result: { width: number }) => result.width)
    };
  }, jpegBytes);

  expect(results.width).toBe(600);
  expect(results.stages).toEqual(['queued', 'decoding', 'processing', 'encoding']);
  expect(results.preAbortedResult.code).toBe('GIN_CANCELLED');
  expect(results.activeResult.code).toBe('GIN_CANCELLED');
  expect(results.activeStages).toContain('processing');
  expect(results.recovered).toEqual({ format: 'jpeg', width: 1200, height: 800, pages: 1, isAnimated: false });
  expect(results.batchWidths).toEqual([320, 320]);
  expect(results.batchEvents).toHaveLength(2);
  expect(results.batchEvents[0]).toMatchObject({ completed: 1, total: 2 });
  expect(results.batchEvents[1]).toMatchObject({ completed: 2, total: 2 });
});

test('resize kernels are explicit and the default remains lanczos3', async ({ page }) => {
  await openDevPage(page);
  const pngBytes = await fixtureBytes('alpha-640x420.png');

  const results = await page.evaluate(async (png) => {
    const { default: gin } = await import('/src' + '/gin.ts');
    const input = new Uint8Array(png);
    const encode = (bytes: Uint8Array): string => {
      let binary = '';
      for (let index = 0; index < bytes.length; index += 8192) {
        binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
      }
      return btoa(binary);
    };
    const render = (kernel?: 'lanczos3' | 'lanczos2' | 'mks2013' | 'mks2021') =>
      gin(input).resize({ width: 200, height: 200, fit: 'inside', withoutEnlargement: true, kernel }).png({ compression: 6 }).toBuffer();
    const implicit = await render();
    const kernels = {
      lanczos3: await render('lanczos3'),
      lanczos2: await render('lanczos2'),
      mks2013: await render('mks2013'),
      mks2021: await render('mks2021')
    };
    return {
      defaultMatchesLanczos3: encode(implicit.data) === encode(kernels.lanczos3.data),
      dimensions: [kernels.mks2021.width, kernels.mks2021.height],
      bytes: Object.fromEntries(Object.entries(kernels).map(([kernel, result]) => [kernel, encode(result.data)]))
    };
  }, pngBytes);

  const expected: Record<string, Buffer> = {};
  for (const kernel of ['lanczos3', 'lanczos2', 'mks2013', 'mks2021'] as const) {
    expected[kernel] = await sharp(Buffer.from(pngBytes))
      .resize({ width: 200, height: 200, fit: 'inside', withoutEnlargement: true, kernel })
      .png({ compressionLevel: 6 })
      .toBuffer();
  }

  expect(results.defaultMatchesLanczos3).toBe(true);
  expect(results.dimensions).toEqual([200, 131]);
  for (const [kernel, expectedBytes] of Object.entries(expected)) {
    expect(results.bytes[kernel]).toBe(expectedBytes.toString('base64'));
  }
  expect(new Set(Object.values(results.bytes)).size).toBe(4);
});

test('cover resize positions match sharp byte for byte', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');
  const coverCases: Array<{
    label: string;
    width: number;
    height: number;
    position?: CoverPosition;
    withoutEnlargement?: boolean;
  }> = [
    { label: 'default-centre', width: 200, height: 200 },
    { label: 'centre', width: 200, height: 200, position: 'centre' },
    { label: 'center-alias', width: 200, height: 200, position: 'center' },
    { label: 'top', width: 200, height: 200, position: 'top' },
    { label: 'right', width: 200, height: 200, position: 'right' },
    { label: 'bottom', width: 200, height: 200, position: 'bottom' },
    { label: 'left', width: 200, height: 200, position: 'left' },
    { label: 'right-top', width: 200, height: 200, position: 'right top' },
    { label: 'vertical-top', width: 300, height: 100, position: 'top' },
    { label: 'vertical-bottom', width: 300, height: 100, position: 'bottom' },
    { label: 'vertical-left-top', width: 300, height: 100, position: 'left top' },
    { label: 'without-enlargement-crop', width: 1400, height: 600, withoutEnlargement: true }
  ];

  const expected = await Promise.all(
    coverCases.map(async (coverCase) => {
      const resize: {
        width: number;
        height: number;
        fit: 'cover';
        position?: CoverPosition;
        withoutEnlargement?: boolean;
      } = { width: coverCase.width, height: coverCase.height, fit: 'cover' };
      if (coverCase.position !== undefined) {
        resize.position = coverCase.position;
      }
      if (coverCase.withoutEnlargement !== undefined) {
        resize.withoutEnlargement = coverCase.withoutEnlargement;
      }
      const output = await sharp(Buffer.from(jpegBytes))
        .resize(resize)
        .jpeg({ quality: 82, progressive: false })
        .toBuffer({ resolveWithObject: true });
      return { label: coverCase.label, base64: output.data.toString('base64'), width: output.info.width, height: output.info.height };
    })
  );

  const results = await page.evaluate(
    async ({ jpeg, cases }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const encode = (bytes: Uint8Array): string => {
        let binary = '';
        for (let index = 0; index < bytes.length; index += 8192) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
        }
        return btoa(binary);
      };
      const input = new Uint8Array(jpeg);
      const outputs = [];
      for (const coverCase of cases) {
        const resize: {
          width: number;
          height: number;
          fit: 'cover';
          position?: CoverPosition;
          withoutEnlargement?: boolean;
        } = { width: coverCase.width, height: coverCase.height, fit: 'cover' };
        if (coverCase.position !== undefined) {
          resize.position = coverCase.position;
        }
        if (coverCase.withoutEnlargement !== undefined) {
          resize.withoutEnlargement = coverCase.withoutEnlargement;
        }
        const output = await gin(input).resize(resize).jpeg({ quality: 82 }).toBuffer();
        outputs.push({ label: coverCase.label, base64: encode(output.data), width: output.width, height: output.height });
      }
      return outputs;
    },
    { jpeg: jpegBytes, cases: coverCases }
  );

  expect(results).toEqual(expected);
});

test('smartcrop entropy and attention match sharp byte for byte', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');
  const alphaBytes = await fixtureBytes('alpha-640x420.png');
  const exifBytes = await fixtureBytes('metadata-rich.jpg');

  const expectedInfo = async (data: Buffer): Promise<{ base64: string; width: number; height: number }> => {
    const metadata = await sharp(data).metadata();
    return { base64: data.toString('base64'), width: metadata.width ?? 0, height: metadata.height ?? 0 };
  };
  const jpegOutput = (input: Buffer, position: 'entropy' | 'attention') =>
    sharp(input).resize({ width: 200, height: 200, fit: 'cover', position }).jpeg({ quality: 82, progressive: false }).toBuffer();
  const pngOutput = (input: Buffer, position: 'entropy' | 'attention') =>
    sharp(input)
      .resize({ width: 200, height: 200, fit: 'cover', position })
      .png({ compressionLevel: 6, adaptiveFiltering: false })
      .toBuffer();

  const expected = {
    jpegEntropy: await expectedInfo(await jpegOutput(Buffer.from(jpegBytes), 'entropy')),
    jpegAttention: await expectedInfo(await jpegOutput(Buffer.from(jpegBytes), 'attention')),
    pngEntropy: await expectedInfo(await pngOutput(Buffer.from(alphaBytes), 'entropy')),
    pngAttention: await expectedInfo(await pngOutput(Buffer.from(alphaBytes), 'attention')),
    exifEntropy: await expectedInfo(
      await sharp(Buffer.from(exifBytes))
        .rotate()
        .resize({ width: 100, height: 100, fit: 'cover', position: 'entropy' })
        .jpeg({ quality: 82, progressive: false })
        .toBuffer()
    ),
    insideEntropy: await expectedInfo(
      await sharp(Buffer.from(jpegBytes))
        .resize({ width: 400, height: 300, fit: 'inside', position: 'entropy' })
        .png({ compressionLevel: 6, adaptiveFiltering: false })
        .toBuffer()
    ),
    fillAttention: await expectedInfo(
      await sharp(Buffer.from(jpegBytes))
        .resize({ width: 400, height: 300, fit: 'fill', position: 'attention' })
        .png({ compressionLevel: 6, adaptiveFiltering: false })
        .toBuffer()
    ),
    outsideEntropy: await expectedInfo(
      await sharp(Buffer.from(jpegBytes))
        .resize({ width: 400, height: 300, fit: 'outside', position: 'entropy' })
        .png({ compressionLevel: 6, adaptiveFiltering: false })
        .toBuffer()
    ),
    containEntropy: await expectedInfo(
      await sharp(Buffer.from(jpegBytes))
        .resize({ width: 400, height: 300, fit: 'contain', position: 'entropy' })
        .png({ compressionLevel: 6, adaptiveFiltering: false })
        .toBuffer()
    ),
    containAttention: await expectedInfo(
      await sharp(Buffer.from(jpegBytes))
        .resize({ width: 400, height: 300, fit: 'contain', position: 'attention' })
        .png({ compressionLevel: 6, adaptiveFiltering: false })
        .toBuffer()
    )
  };

  const results = await page.evaluate(
    async ({ jpeg, alpha, exif }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const encode = (bytes: Uint8Array): string => {
        let binary = '';
        for (let index = 0; index < bytes.length; index += 8192) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
        }
        return btoa(binary);
      };
      const pack = async (promise: Promise<{ data: Uint8Array; width: number; height: number }>) => {
        const output = await promise;
        return { base64: encode(output.data), width: output.width, height: output.height };
      };
      const jpegInput = new Uint8Array(jpeg);
      const alphaInput = new Uint8Array(alpha);
      const exifInput = new Uint8Array(exif);
      return {
        jpegEntropy: await pack(
          gin(jpegInput).resize({ width: 200, height: 200, fit: 'cover', position: 'entropy' }).jpeg({ quality: 82 }).toBuffer()
        ),
        jpegAttention: await pack(
          gin(jpegInput).resize({ width: 200, height: 200, fit: 'cover', position: 'attention' }).jpeg({ quality: 82 }).toBuffer()
        ),
        pngEntropy: await pack(
          gin(alphaInput)
            .resize({ width: 200, height: 200, fit: 'cover', position: 'entropy' })
            .png({ compression: 6, filter: 'none' })
            .toBuffer()
        ),
        pngAttention: await pack(
          gin(alphaInput)
            .resize({ width: 200, height: 200, fit: 'cover', position: 'attention' })
            .png({ compression: 6, filter: 'none' })
            .toBuffer()
        ),
        exifEntropy: await pack(
          gin(exifInput).rotate().resize({ width: 100, height: 100, fit: 'cover', position: 'entropy' }).jpeg({ quality: 82 }).toBuffer()
        ),
        insideEntropy: await pack(
          gin(jpegInput)
            .resize({ width: 400, height: 300, fit: 'inside', position: 'entropy' })
            .png({ compression: 6, filter: 'none' })
            .toBuffer()
        ),
        fillAttention: await pack(
          gin(jpegInput)
            .resize({ width: 400, height: 300, fit: 'fill', position: 'attention' })
            .png({ compression: 6, filter: 'none' })
            .toBuffer()
        ),
        outsideEntropy: await pack(
          gin(jpegInput)
            .resize({ width: 400, height: 300, fit: 'outside', position: 'entropy' })
            .png({ compression: 6, filter: 'none' })
            .toBuffer()
        ),
        containEntropy: await pack(
          gin(jpegInput)
            .resize({ width: 400, height: 300, fit: 'contain', position: 'entropy' })
            .png({ compression: 6, filter: 'none' })
            .toBuffer()
        ),
        containAttention: await pack(
          gin(jpegInput)
            .resize({ width: 400, height: 300, fit: 'contain', position: 'attention' })
            .png({ compression: 6, filter: 'none' })
            .toBuffer()
        )
      };
    },
    { jpeg: jpegBytes, alpha: alphaBytes, exif: exifBytes }
  );

  expect(results).toEqual(expected);
});

test('cover crop matches sharp after rotation order and in png and webp encodings', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');
  const webpBytes = await fixtureBytes('sample-640x420.webp');

  const expected = {
    rotateThenResize: await sharp(Buffer.from(jpegBytes))
      .rotate(90)
      .resize({ width: 400, height: 300, fit: 'cover' })
      .jpeg({ quality: 82, progressive: false })
      .toBuffer(),
    resizeThenRotate: await sharp(Buffer.from(jpegBytes))
      .resize({ width: 400, height: 300, fit: 'cover' })
      .rotate(90)
      .jpeg({ quality: 82, progressive: false })
      .toBuffer(),
    pngOutput: await sharp(Buffer.from(jpegBytes))
      .resize({ width: 200, height: 200, fit: 'cover', position: 'right bottom' })
      .png({ compressionLevel: 6, adaptiveFiltering: false })
      .toBuffer(),
    webpOutput: await sharp(Buffer.from(webpBytes))
      .resize({ width: 200, height: 200, fit: 'cover', position: 'left bottom' })
      .webp({ quality: 80 })
      .toBuffer()
  };

  const results = await page.evaluate(
    async ({ jpeg, webp }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const encode = (bytes: Uint8Array): string => {
        let binary = '';
        for (let index = 0; index < bytes.length; index += 8192) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
        }
        return btoa(binary);
      };
      const pack = async (promise: Promise<{ data: Uint8Array; width: number; height: number }>) => {
        const output = await promise;
        return { base64: encode(output.data), width: output.width, height: output.height };
      };
      const jpegInput = new Uint8Array(jpeg);
      const webpInput = new Uint8Array(webp);
      return {
        rotateThenResize: await pack(
          gin(jpegInput).rotate(90).resize({ width: 400, height: 300, fit: 'cover' }).jpeg({ quality: 82 }).toBuffer()
        ),
        resizeThenRotate: await pack(
          gin(jpegInput).resize({ width: 400, height: 300, fit: 'cover' }).rotate(90).jpeg({ quality: 82 }).toBuffer()
        ),
        pngOutput: await pack(
          gin(jpegInput)
            .resize({ width: 200, height: 200, fit: 'cover', position: 'right bottom' })
            .png({ compression: 6, filter: 'none' })
            .toBuffer()
        ),
        webpOutput: await pack(
          gin(webpInput).resize({ width: 200, height: 200, fit: 'cover', position: 'left bottom' }).webp({ quality: 80 }).toBuffer()
        )
      };
    },
    { jpeg: jpegBytes, webp: webpBytes }
  );

  expect([results.rotateThenResize.width, results.rotateThenResize.height]).toEqual([400, 300]);
  expect(results.rotateThenResize.base64).toBe(expected.rotateThenResize.toString('base64'));
  expect([results.resizeThenRotate.width, results.resizeThenRotate.height]).toEqual([300, 300]);
  expect(results.resizeThenRotate.base64).toBe(expected.resizeThenRotate.toString('base64'));
  expect([results.pngOutput.width, results.pngOutput.height]).toEqual([200, 200]);
  expect(results.pngOutput.base64).toBe(expected.pngOutput.toString('base64'));
  expect([results.webpOutput.width, results.webpOutput.height]).toEqual([200, 200]);
  expect(results.webpOutput.base64).toBe(expected.webpOutput.toString('base64'));
});

test('geometric fits and one-dimensional fill match sharp byte for byte', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');

  const cases = [
    { label: 'inside', fit: 'inside', width: 400, height: 300 },
    { label: 'cover', fit: 'cover', width: 400, height: 300 },
    { label: 'fill', fit: 'fill', width: 400, height: 300 },
    { label: 'outside', fit: 'outside', width: 400, height: 300 },
    { label: 'contain', fit: 'contain', width: 400, height: 300 },
    { label: 'fill-width', fit: 'fill', width: 400 },
    { label: 'fill-height', fit: 'fill', height: 300 },
    { label: 'outside-width', fit: 'outside', width: 400 },
    {
      label: 'contain-without-enlargement',
      fit: 'contain',
      width: 900,
      height: 900,
      withoutEnlargement: true
    },
    {
      label: 'contain-object-background',
      fit: 'contain',
      width: 400,
      height: 300,
      background: { r: 20, g: 80, b: 160, alpha: 1 }
    },
    {
      label: 'contain-string-background',
      fit: 'contain',
      width: 400,
      height: 300,
      background: 'rgb(20, 80, 160)'
    },
    {
      label: 'contain-translucent-on-opaque',
      fit: 'contain',
      width: 400,
      height: 300,
      background: { r: 255, g: 0, b: 0, alpha: 0.5 }
    }
  ] as const;

  const expected: Record<string, { base64: string; width: number; height: number }> = {};
  for (const resizeCase of cases) {
    const resize: {
      width?: number;
      height?: number;
      fit: 'inside' | 'cover' | 'contain' | 'fill' | 'outside';
      withoutEnlargement?: boolean;
      background?: string | { r: number; g: number; b: number; alpha: number };
    } = { fit: resizeCase.fit };
    if ('width' in resizeCase) {
      resize.width = resizeCase.width;
    }
    if ('height' in resizeCase) {
      resize.height = resizeCase.height;
    }
    if ('withoutEnlargement' in resizeCase) {
      resize.withoutEnlargement = resizeCase.withoutEnlargement;
    }
    if ('background' in resizeCase) {
      resize.background = resizeCase.background;
    }
    const output = await sharp(Buffer.from(jpegBytes)).resize(resize).png({ compressionLevel: 6, adaptiveFiltering: false }).toBuffer();
    const metadata = await sharp(output).metadata();
    expected[resizeCase.label] = { base64: output.toString('base64'), width: metadata.width ?? 0, height: metadata.height ?? 0 };
  }

  const results = await page.evaluate(
    async ({ jpeg, cases: resizeCases }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const encode = (bytes: Uint8Array): string => {
        let binary = '';
        for (let index = 0; index < bytes.length; index += 8192) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
        }
        return btoa(binary);
      };
      const outputs: Record<string, { base64: string; width: number; height: number }> = {};
      for (const resizeCase of resizeCases) {
        const resize: {
          width?: number;
          height?: number;
          fit: 'inside' | 'cover' | 'contain' | 'fill' | 'outside';
          withoutEnlargement?: boolean;
          background?: string | { r: number; g: number; b: number; alpha: number };
        } = { fit: resizeCase.fit };
        if ('width' in resizeCase) {
          resize.width = resizeCase.width;
        }
        if ('height' in resizeCase) {
          resize.height = resizeCase.height;
        }
        if ('withoutEnlargement' in resizeCase) {
          resize.withoutEnlargement = resizeCase.withoutEnlargement;
        }
        if ('background' in resizeCase) {
          resize.background = resizeCase.background;
        }
        const output = await gin(new Uint8Array(jpeg)).resize(resize).png({ compression: 6, filter: 'none' }).toBuffer();
        outputs[resizeCase.label] = { base64: encode(output.data), width: output.width, height: output.height };
      }
      return outputs;
    },
    { jpeg: jpegBytes, cases }
  );

  expect(results).toEqual(expected);
});

test('contain positions match sharp byte for byte', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');
  const positions = ['centre', 'top', 'right', 'bottom', 'left', 'right top', 'right bottom', 'left bottom', 'left top'] as const;

  const expected: Record<string, string> = {};
  for (const position of positions) {
    const output = await sharp(Buffer.from(jpegBytes))
      .resize({ width: 400, height: 300, fit: 'contain', position })
      .png({ compressionLevel: 6, adaptiveFiltering: false })
      .toBuffer();
    expected[position] = output.toString('base64');
  }

  const results = await page.evaluate(
    async ({ jpeg, positions: resizePositions }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const encode = (bytes: Uint8Array): string => {
        let binary = '';
        for (let index = 0; index < bytes.length; index += 8192) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
        }
        return btoa(binary);
      };
      const outputs: Record<string, string> = {};
      for (const position of resizePositions) {
        const output = await gin(new Uint8Array(jpeg))
          .resize({ width: 400, height: 300, fit: 'contain', position })
          .png({ compression: 6, filter: 'none' })
          .toBuffer();
        outputs[position] = encode(output.data);
      }
      return outputs;
    },
    { jpeg: jpegBytes, positions }
  );

  expect(results).toEqual(expected);
});

test('alpha, rotation order and EXIF-aware fill match sharp byte for byte', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');
  const alphaBytes = await fixtureBytes('alpha-640x420.png');
  const exifBytes = await fixtureBytes('metadata-rich.jpg');

  const alphaCases = [
    { label: 'png-fill', fit: 'fill', width: 400, height: 300 },
    { label: 'png-outside', fit: 'outside', width: 400, height: 300 },
    { label: 'png-contain', fit: 'contain', width: 400, height: 400 },
    {
      label: 'png-contain-translucent',
      fit: 'contain',
      width: 400,
      height: 400,
      background: { r: 255, g: 0, b: 0, alpha: 128 / 255 }
    }
  ] as const;

  const expected: Record<string, { base64: string; width: number; height: number }> = {};
  for (const resizeCase of alphaCases) {
    const resize: {
      width: number;
      height: number;
      fit: 'fill' | 'outside' | 'contain';
      background?: { r: number; g: number; b: number; alpha: number };
    } = { width: resizeCase.width, height: resizeCase.height, fit: resizeCase.fit };
    if ('background' in resizeCase) {
      resize.background = resizeCase.background;
    }
    const output = await sharp(Buffer.from(alphaBytes)).resize(resize).png({ compressionLevel: 6, adaptiveFiltering: false }).toBuffer();
    const metadata = await sharp(output).metadata();
    expected[resizeCase.label] = { base64: output.toString('base64'), width: metadata.width ?? 0, height: metadata.height ?? 0 };
  }

  const rotationCases = [
    { label: 'fill-rotate-before', fit: 'fill', before: true, exif: false },
    { label: 'fill-rotate-after', fit: 'fill', before: false, exif: false },
    { label: 'contain-rotate-before', fit: 'contain', before: true, exif: false },
    { label: 'contain-rotate-after', fit: 'contain', before: false, exif: false },
    { label: 'exif-fill-auto', fit: 'fill', before: null, exif: true },
    { label: 'exif-fill-rotate-before', fit: 'fill', before: true, exif: true },
    { label: 'exif-fill-rotate-after', fit: 'fill', before: false, exif: true }
  ] as const;
  for (const rotationCase of rotationCases) {
    const input = rotationCase.exif ? exifBytes : jpegBytes;
    const resize = rotationCase.exif
      ? { width: 200, height: 150, fit: rotationCase.fit }
      : { width: 400, height: 300, fit: rotationCase.fit };
    let pipeline = sharp(Buffer.from(input));
    if (rotationCase.exif) {
      pipeline = pipeline.rotate();
    }
    pipeline =
      rotationCase.before === true
        ? pipeline.rotate(90).resize(resize)
        : rotationCase.before === false
          ? pipeline.resize(resize).rotate(90)
          : pipeline.resize(resize);
    const output = await pipeline.png({ compressionLevel: 6, adaptiveFiltering: false }).toBuffer();
    const metadata = await sharp(output).metadata();
    expected[rotationCase.label] = { base64: output.toString('base64'), width: metadata.width ?? 0, height: metadata.height ?? 0 };
  }

  const results = await page.evaluate(
    async ({ jpeg, alpha, exif, alphaCases: resizeCases, rotationCases: rotations }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const encode = (bytes: Uint8Array): string => {
        let binary = '';
        for (let index = 0; index < bytes.length; index += 8192) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
        }
        return btoa(binary);
      };
      const outputs: Record<string, { base64: string; width: number; height: number }> = {};
      for (const resizeCase of resizeCases) {
        const resize: {
          width: number;
          height: number;
          fit: 'fill' | 'outside' | 'contain';
          background?: { r: number; g: number; b: number; alpha: number };
        } = { width: resizeCase.width, height: resizeCase.height, fit: resizeCase.fit };
        if ('background' in resizeCase) {
          resize.background = resizeCase.background;
        }
        const output = await gin(new Uint8Array(alpha)).resize(resize).png({ compression: 6, filter: 'none' }).toBuffer();
        outputs[resizeCase.label] = { base64: encode(output.data), width: output.width, height: output.height };
      }
      for (const rotationCase of rotations) {
        const input = new Uint8Array(rotationCase.exif ? exif : jpeg);
        const resize = rotationCase.exif
          ? { width: 200, height: 150, fit: rotationCase.fit }
          : { width: 400, height: 300, fit: rotationCase.fit };
        let pipeline = gin(input);
        if (rotationCase.exif) {
          pipeline = pipeline.rotate();
        }
        pipeline =
          rotationCase.before === true
            ? pipeline.rotate(90).resize(resize)
            : rotationCase.before === false
              ? pipeline.resize(resize).rotate(90)
              : pipeline.resize(resize);
        const output = await pipeline.png({ compression: 6, filter: 'none' }).toBuffer();
        outputs[rotationCase.label] = { base64: encode(output.data), width: output.width, height: output.height };
      }
      return outputs;
    },
    { jpeg: jpegBytes, alpha: alphaBytes, exif: exifBytes, alphaCases, rotationCases }
  );

  expect(results).toEqual(expected);
});

test('independent resize scales preserve decode-time reduction parity', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('large-2400x1600.jpg');
  const webpBytes = await fixtureBytes('sample-640x420.webp');
  const exifBytes = await fixtureBytes('exif6-1200x800.jpg');

  const expected = {
    jpegFill: await sharp(Buffer.from(jpegBytes))
      .resize({ width: 300, height: 150, fit: 'fill' })
      .jpeg({ quality: 82, progressive: false })
      .toBuffer(),
    jpegContain: await sharp(Buffer.from(jpegBytes))
      .resize({ width: 300, height: 300, fit: 'contain' })
      .jpeg({ quality: 82, progressive: false })
      .toBuffer(),
    webpContain: await sharp(Buffer.from(webpBytes))
      .resize({ width: 100, height: 100, fit: 'contain' })
      .png({ compressionLevel: 6, adaptiveFiltering: false })
      .toBuffer(),
    exifAuto: await sharp(Buffer.from(exifBytes))
      .rotate()
      .resize({ width: 200, height: 150, fit: 'fill' })
      .jpeg({ quality: 82, progressive: false })
      .toBuffer(),
    exifRotateBefore: await sharp(Buffer.from(exifBytes))
      .rotate()
      .rotate(90)
      .resize({ width: 200, height: 150, fit: 'fill' })
      .jpeg({ quality: 82, progressive: false })
      .toBuffer(),
    exifRotateAfter: await sharp(Buffer.from(exifBytes))
      .rotate()
      .resize({ width: 200, height: 150, fit: 'fill' })
      .rotate(90)
      .jpeg({ quality: 82, progressive: false })
      .toBuffer()
  };

  const results = await page.evaluate(
    async ({ jpeg, webp, exif }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const encode = (bytes: Uint8Array): string => {
        let binary = '';
        for (let index = 0; index < bytes.length; index += 8192) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
        }
        return btoa(binary);
      };
      const pack = async (promise: Promise<{ data: Uint8Array; width: number; height: number }>) => {
        const output = await promise;
        return { base64: encode(output.data), width: output.width, height: output.height };
      };
      return {
        jpegFill: await pack(gin(new Uint8Array(jpeg)).resize({ width: 300, height: 150, fit: 'fill' }).jpeg({ quality: 82 }).toBuffer()),
        jpegContain: await pack(
          gin(new Uint8Array(jpeg)).resize({ width: 300, height: 300, fit: 'contain' }).jpeg({ quality: 82 }).toBuffer()
        ),
        webpContain: await pack(
          gin(new Uint8Array(webp)).resize({ width: 100, height: 100, fit: 'contain' }).png({ compression: 6, filter: 'none' }).toBuffer()
        ),
        exifAuto: await pack(
          gin(new Uint8Array(exif)).rotate().resize({ width: 200, height: 150, fit: 'fill' }).jpeg({ quality: 82 }).toBuffer()
        ),
        exifRotateBefore: await pack(
          gin(new Uint8Array(exif)).rotate().rotate(90).resize({ width: 200, height: 150, fit: 'fill' }).jpeg({ quality: 82 }).toBuffer()
        ),
        exifRotateAfter: await pack(
          gin(new Uint8Array(exif)).rotate().resize({ width: 200, height: 150, fit: 'fill' }).rotate(90).jpeg({ quality: 82 }).toBuffer()
        )
      };
    },
    { jpeg: jpegBytes, webp: webpBytes, exif: exifBytes }
  );

  expect(results.jpegFill.base64).toBe(expected.jpegFill.toString('base64'));
  expect(results.jpegContain.base64).toBe(expected.jpegContain.toString('base64'));
  expect(results.webpContain.base64).toBe(expected.webpContain.toString('base64'));
  expect(results.exifAuto.base64).toBe(expected.exifAuto.toString('base64'));
  expect(results.exifRotateBefore.base64).toBe(expected.exifRotateBefore.toString('base64'));
  expect(results.exifRotateAfter.base64).toBe(expected.exifRotateAfter.toString('base64'));
});

test('encoder options reach the underlying encoders without changing defaults', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');
  const pngBytes = await fixtureBytes('alpha-640x420.png');
  const webpBytes = await fixtureBytes('sample-640x420.webp');

  const results = await page.evaluate(
    async ({ jpegBytes: jpeg, pngBytes: png, webpBytes: webp }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const sameBytes = (left: Uint8Array, right: Uint8Array): boolean =>
        left.byteLength === right.byteLength && left.every((value, index) => value === right[index]);
      const pack = (result: { data: Uint8Array; width: number; height: number }) => ({
        bytes: result.data.byteLength,
        width: result.width,
        height: result.height,
        data: result.data
      });
      const jpegInput = new Uint8Array(jpeg);
      const pngInput = new Uint8Array(png);
      const webpInput = new Uint8Array(webp);
      const jpegDefault = pack(await gin(jpegInput).resize({ width: 600 }).jpeg({ quality: 82 }).toBuffer());
      const jpegOptimized = pack(await gin(jpegInput).resize({ width: 600 }).jpeg({ quality: 82, optimizeCoding: true }).toBuffer());
      const jpegFast = pack(await gin(jpegInput).resize({ width: 600 }).jpeg({ quality: 82, optimizeCoding: false }).toBuffer());
      const pngOne = pack(await gin(pngInput).resize({ width: 320 }).png({ compression: 1 }).toBuffer());
      const pngNine = pack(await gin(pngInput).resize({ width: 320 }).png({ compression: 9 }).toBuffer());
      const webpDefault = pack(await gin(webpInput).resize({ width: 320 }).webp({ quality: 82 }).toBuffer());
      const webpEffortFour = pack(await gin(webpInput).resize({ width: 320 }).webp({ quality: 82, effort: 4 }).toBuffer());
      const webpFast = pack(await gin(webpInput).resize({ width: 320 }).webp({ quality: 82, effort: 0 }).toBuffer());
      return {
        jpegDefaultMatchesExplicit: sameBytes(jpegDefault.data, jpegOptimized.data),
        jpegDefaultBytes: jpegDefault.bytes,
        jpegFastBytes: jpegFast.bytes,
        pngOneBytes: pngOne.bytes,
        pngNineBytes: pngNine.bytes,
        webpDefaultMatchesEffortFour: sameBytes(webpDefault.data, webpEffortFour.data),
        webpDefaultBytes: webpDefault.bytes,
        webpFastBytes: webpFast.bytes,
        width: jpegDefault.width,
        height: jpegDefault.height
      };
    },
    { jpegBytes, pngBytes, webpBytes }
  );

  expect(results.jpegDefaultMatchesExplicit).toBe(true);
  expect(results.jpegFastBytes).toBeGreaterThan(results.jpegDefaultBytes);
  expect(results.pngOneBytes).toBeGreaterThan(results.pngNineBytes);
  expect(results.webpDefaultMatchesEffortFour).toBe(true);
  expect(results.webpFastBytes).toBeGreaterThan(results.webpDefaultBytes);
  expect([results.width, results.height]).toEqual([600, 400]);
});

test('png preserves transparency, resize controls enlargement and webp exports', async ({ page }) => {
  await openDevPage(page);
  const alphaBytes = await fixtureBytes('alpha-640x420.png');
  const webpBytes = await fixtureBytes('sample-640x420.webp');
  const metadataBytes = await fixtureBytes('metadata-rich.jpg');

  const results = await page.evaluate(
    async ({ alphaBytes: alpha, webpBytes: webp, metadataBytes: metadataSource }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const encode = (bytes: Uint8Array): string => {
        let binary = '';
        for (let index = 0; index < bytes.length; index += 8192) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
        }
        return btoa(binary);
      };
      const pack = async (promise: Promise<{ data: Uint8Array; width: number; height: number; format: string }>) => {
        const result = await promise;
        return {
          width: result.width,
          height: result.height,
          format: result.format,
          base64: encode(result.data)
        };
      };

      const alphaInput = new Uint8Array(alpha);
      const webpInput = new Uint8Array(webp);
      const metadataInput = new Uint8Array(metadataSource);
      return {
        reducedPng: await pack(
          gin(alphaInput).resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true }).png().toBuffer()
        ),
        noEnlargement: await pack(
          gin(alphaInput).resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true }).png().toBuffer()
        ),
        enlargementAllowed: await pack(
          gin(alphaInput).resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: false }).png().toBuffer()
        ),
        webpOutput: await pack(
          gin(webpInput).resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer()
        ),
        metadataPng: await pack(gin(metadataInput).rotate().png().toBuffer()),
        metadataWebp: await pack(gin(metadataInput).rotate().webp({ quality: 82 }).toBuffer())
      };
    },
    { alphaBytes, webpBytes, metadataBytes }
  );

  expect(results.reducedPng.width).toBe(320);
  expect(results.reducedPng.height).toBe(210);
  expect(results.reducedPng.format).toBe('png');
  expect(results.noEnlargement.width).toBe(640);
  expect(results.noEnlargement.height).toBe(420);
  expect(results.enlargementAllowed.width).toBe(900);
  expect(results.enlargementAllowed.height).toBe(591);
  expect(results.webpOutput.width).toBe(320);
  expect(results.webpOutput.height).toBe(210);
  expect(results.webpOutput.format).toBe('webp');

  const pngOutput = Buffer.from(results.reducedPng.base64, 'base64');
  const pngMetadata = await sharp(pngOutput).metadata();
  expect(pngMetadata.format).toBe('png');
  expect(pngMetadata.width).toBe(320);
  expect(pngMetadata.height).toBe(210);
  expect(pngMetadata.hasAlpha).toBe(true);

  const { data, info } = await sharp(pngOutput).raw().toBuffer({ resolveWithObject: true });
  expect(info.channels).toBe(4);
  let transparentPixels = 0;
  let opaquePixels = 0;
  for (let pixel = 0; pixel < info.width * info.height; pixel += 1) {
    const alpha = data[pixel * info.channels + 3] ?? 255;
    if (alpha === 0) {
      transparentPixels += 1;
    }
    if (alpha === 255) {
      opaquePixels += 1;
    }
  }
  expect(transparentPixels).toBeGreaterThan(10_000);
  expect(opaquePixels).toBeGreaterThan(10_000);

  const webpOutput = Buffer.from(results.webpOutput.base64, 'base64');
  const webpMetadata = await sharp(webpOutput).metadata();
  expect(webpMetadata.format).toBe('webp');
  expect(webpMetadata.width).toBe(320);
  expect(webpMetadata.height).toBe(210);

  for (const output of [results.metadataPng, results.metadataWebp]) {
    const bytes = Buffer.from(output.base64, 'base64');
    const metadata = await sharp(bytes).metadata();
    expect(metadata.format).toBe(output.format);
    expect(metadata.width).toBe(200);
    expect(metadata.height).toBe(320);
    expect(metadata.orientation).toBeUndefined();
    expect(metadata.exif).toBeUndefined();
    expect(metadata.xmp).toBeUndefined();
    expect(metadata.iptc).toBeUndefined();
  }
});

test('unsupported format, damaged JPEG and pixel limits produce clear errors', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');
  const pngBytes = await fixtureBytes('alpha-640x420.png');
  const largePng = await sharp({
    create: { width: 6_401, height: 6_401, channels: 3, background: { r: 0, g: 0, b: 0 } }
  })
    .png({ compressionLevel: 9 })
    .toBuffer();
  const largePngBytes = Array.from(largePng);

  const outcomes = await page.evaluate(
    async ({ jpegBytes: jpeg, pngBytes: png, largePngBytes: largeBytes }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const valid = new Uint8Array(jpeg);
      const truncated = valid.slice(0, Math.floor(valid.length / 2));
      const unsupported = new Uint8Array([0x47, 0x49, 0x4e, 0x2d, 0x74, 0x65, 0x78, 0x74]);
      const damagedPng = new Uint8Array(png);
      for (let index = 0; index < damagedPng.length - 8; index += 1) {
        if (
          damagedPng[index] === 0x49 &&
          damagedPng[index + 1] === 0x44 &&
          damagedPng[index + 2] === 0x41 &&
          damagedPng[index + 3] === 0x54
        ) {
          damagedPng[index + 4] = (damagedPng[index + 4] ?? 0) ^ 0xff;
          break;
        }
      }

      const capture = async (promise: Promise<unknown>) => {
        try {
          await promise;
          return { code: 'NO_ERROR', message: '' };
        } catch (error) {
          const ginError = error as { code?: string; message?: string };
          return {
            code: ginError.code ?? 'NO_CODE',
            message: ginError.message ?? String(error)
          };
        }
      };

      const largeInput = new Uint8Array(largeBytes);
      const unlimited = await gin(largeInput, { limitInputPixels: false }).metadata();
      return {
        unsupported: await capture(gin(unsupported).metadata()),
        damaged: await capture(gin(truncated).jpeg({ quality: 82 }).toBuffer()),
        validation: await gin(valid).validate(),
        validateDamaged: await capture(gin(truncated).validate()),
        processDamagedPng: await capture(gin(damagedPng).png().toBuffer()),
        validateDamagedPng: await capture(gin(damagedPng).validate()),
        largePngBytes: largeBytes.length,
        pixelLimit: await capture(gin(valid, { maxPixels: 1_000 }).metadata()),
        defaultPixelLimit: await capture(gin(largeInput).metadata()),
        unlimited
      };
    },
    { jpegBytes, pngBytes, largePngBytes }
  );

  expect(outcomes.unsupported.code).toBe('GIN_FORMAT');
  expect(outcomes.unsupported.message).toContain('JPEG, PNG and WebP');
  expect(outcomes.damaged.code).toBe('GIN_DECODE');
  expect(outcomes.damaged.message).toContain('damaged or could not be decoded');
  expect(outcomes.damaged.message).not.toContain('[object WebAssembly.Exception]');
  expect(outcomes.validation).toEqual({ format: 'jpeg', width: 1200, height: 800, pages: 1, isAnimated: false });
  expect(outcomes.validateDamaged.code).toBe('GIN_DECODE');
  expect(outcomes.processDamagedPng.code).toBe('GIN_DECODE');
  expect(outcomes.validateDamagedPng.code).toBe('GIN_DECODE');
  expect(outcomes.largePngBytes).toBeLessThan(200_000);
  expect(outcomes.pixelLimit.code).toBe('GIN_PIXEL_LIMIT');
  expect(outcomes.pixelLimit.message).toContain('exceeds the limit');
  expect(outcomes.defaultPixelLimit.code).toBe('GIN_PIXEL_LIMIT');
  expect(outcomes.defaultPixelLimit.message).toContain('40972801');
  expect(outcomes.unlimited).toEqual({ format: 'png', width: 6_401, height: 6_401, pages: 1, isAnimated: false });
});

test('jpeg exports without metadata and with bytes equivalent to sharp', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');

  const result = await page.evaluate(
    async ({ jpegBytes: jpeg }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const encode = (bytes: Uint8Array): string => {
        let binary = '';
        for (let index = 0; index < bytes.length; index += 8192) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
        }
        return btoa(binary);
      };
      const output = await gin(new Uint8Array(jpeg))
        .rotate()
        .resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();
      return { base64: encode(output.data), width: output.width, height: output.height };
    },
    { jpegBytes }
  );

  const input = Buffer.from(jpegBytes);
  const expected = await sharp(input)
    .rotate()
    .resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82, progressive: false })
    .toBuffer();
  const actual = Buffer.from(result.base64, 'base64');
  const metadata = await sharp(actual).metadata();

  expect(result.width).toBe(900);
  expect(result.height).toBe(600);
  expect(metadata.exif).toBeUndefined();
  expect(metadata.icc).toBeUndefined();
  expect(actual.equals(expected)).toBe(true);
});

test('oriented EXIF jpeg matches sharp byte for byte after resize', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('exif6-1200x800.jpg');

  const result = await page.evaluate(
    async ({ jpegBytes: jpeg }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const encode = (bytes: Uint8Array): string => {
        let binary = '';
        for (let index = 0; index < bytes.length; index += 8192) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
        }
        return btoa(binary);
      };
      const output = await gin(new Uint8Array(jpeg))
        .rotate()
        .resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();
      return { base64: encode(output.data), width: output.width, height: output.height };
    },
    { jpegBytes }
  );

  const expected = await sharp(Buffer.from(jpegBytes))
    .rotate()
    .resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82, progressive: false })
    .toBuffer();
  const actual = Buffer.from(result.base64, 'base64');

  expect(result.width).toBe(600);
  expect(result.height).toBe(900);
  expect(actual.equals(expected)).toBe(true);
});

test('explicit right-angle rotations match sharp and preserve chain order', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-1200x800.jpg');
  const exifBytes = await fixtureBytes('exif6-1200x800.jpg');
  const encodeSharp = async (pipeline: {
    jpeg: (options: { quality: number; progressive: boolean }) => { toBuffer: () => Promise<Buffer> };
  }) => (await pipeline.jpeg({ quality: 82, progressive: false }).toBuffer()).toString('base64');

  const expected = {
    angles: await Promise.all(
      [90, 180, 270].map(async (angle) => ({
        angle,
        base64: await encodeSharp(sharp(Buffer.from(jpegBytes)).rotate(angle as 90 | 180 | 270))
      }))
    ),
    rotateThenResize: await encodeSharp(
      sharp(Buffer.from(jpegBytes)).rotate(90).resize({ width: 320, fit: 'inside', withoutEnlargement: true })
    ),
    resizeThenRotate: await encodeSharp(
      sharp(Buffer.from(jpegBytes)).resize({ width: 320, fit: 'inside', withoutEnlargement: true }).rotate(90)
    ),
    exifThenAngle: await encodeSharp(
      sharp(Buffer.from(exifBytes)).rotate().rotate(90).resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
    )
  };

  const results = await page.evaluate(
    async ({ jpeg, exif }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const encode = (bytes: Uint8Array): string => {
        let binary = '';
        for (let index = 0; index < bytes.length; index += 8192) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
        }
        return btoa(binary);
      };
      const pack = async (pipeline: {
        jpeg: (options: { quality: number }) => { toBuffer: () => Promise<{ data: Uint8Array; width: number; height: number }> };
      }) => {
        const output = await pipeline.jpeg({ quality: 82 }).toBuffer();
        return { base64: encode(output.data), width: output.width, height: output.height };
      };
      const jpegInput = new Uint8Array(jpeg);
      const exifInput = new Uint8Array(exif);
      return {
        angles: await Promise.all(
          [90, 180, 270].map(async (angle) => ({
            angle,
            ...(await pack(gin(jpegInput).rotate(angle as 90 | 180 | 270)))
          }))
        ),
        rotateThenResize: await pack(gin(jpegInput).rotate(90).resize({ width: 320, fit: 'inside', withoutEnlargement: true })),
        resizeThenRotate: await pack(gin(jpegInput).resize({ width: 320, fit: 'inside', withoutEnlargement: true }).rotate(90)),
        exifThenAngle: await pack(
          gin(exifInput).rotate().rotate(90).resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
        )
      };
    },
    { jpeg: jpegBytes, exif: exifBytes }
  );

  for (const item of results.angles) {
    const expectedItem = expected.angles.find((candidate) => candidate.angle === item.angle);
    expect(expectedItem).toBeDefined();
    expect(item.width).toBe(item.angle === 180 ? 1200 : 800);
    expect(item.height).toBe(item.angle === 180 ? 800 : 1200);
    expect(item.base64).toBe(expectedItem?.base64);
  }
  expect([results.rotateThenResize.width, results.rotateThenResize.height]).toEqual([320, 480]);
  expect(results.rotateThenResize.base64).toBe(expected.rotateThenResize);
  expect([results.resizeThenRotate.width, results.resizeThenRotate.height]).toEqual([213, 320]);
  expect(results.resizeThenRotate.base64).toBe(expected.resizeThenRotate);
  expect([results.exifThenAngle.width, results.exifThenAngle.height]).toEqual([900, 600]);
  expect(results.exifThenAngle.base64).toBe(expected.exifThenAngle);
});

test('jpeg converts grayscale, P3 and CMYK to sRGB like sharp', async ({ page }) => {
  await openDevPage(page);

  const makeInput = async (kind: string) => {
    const width = 320;
    const height = 200;
    const pixels = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 3;
        pixels[index] = Math.floor((x / width) * 255);
        pixels[index + 1] = Math.floor((y / height) * 255);
        pixels[index + 2] = (x * 5 + y * 3) % 256;
      }
    }
    let pipeline = sharp(pixels, { raw: { width, height, channels: 3 } });
    if (kind === 'grises') {
      pipeline = pipeline.toColorspace('b-w');
    }
    if (kind === 'cmyk') {
      pipeline = pipeline.toColorspace('cmyk');
    }
    pipeline = pipeline.jpeg({ quality: 91, mozjpeg: true });
    if (kind === 'p3' || kind === 'cmyk') {
      pipeline = pipeline.withIccProfile(kind);
    }
    return pipeline.toBuffer();
  };

  const cases = [];
  for (const kind of ['grises', 'p3', 'cmyk']) {
    const input = await makeInput(kind);
    const expected = await sharp(input)
      .rotate()
      .resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82, progressive: false })
      .toBuffer();
    cases.push({ kind, input: Array.from(input), expectedBase64: expected.toString('base64') });
  }

  const results = await page.evaluate(
    async ({ cases: browserCases }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const encode = (bytes: Uint8Array): string => {
        let binary = '';
        for (let index = 0; index < bytes.length; index += 8192) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
        }
        return btoa(binary);
      };
      const outputs = [];
      for (const item of browserCases) {
        const output = await gin(new Uint8Array(item.input))
          .rotate()
          .resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 82 })
          .toBuffer();
        outputs.push({ kind: item.kind, base64: encode(output.data), width: output.width, height: output.height });
      }
      return outputs;
    },
    { cases }
  );

  for (const result of results) {
    const expected = cases.find((item) => item.kind === result.kind);
    if (!expected) {
      throw new Error(`Unexpected case: ${result.kind}`);
    }
    const actual = Buffer.from(result.base64, 'base64');
    const metadata = await sharp(actual).metadata();
    expect(metadata.space, result.kind).toBe('srgb');
    expect(metadata.icc, result.kind).toBeUndefined();
    expect(actual.equals(Buffer.from(expected.expectedBase64, 'base64')), result.kind).toBe(true);
  }
});

test('timeout terminates the worker, the next operation recovers and the page responds', async ({ page }) => {
  await openDevPage(page);
  const largeBytes = await fixtureBytes('large-2400x1600.jpg');
  const smallBytes = await fixtureBytes('sample-1200x800.jpg');

  const timeoutOutcome = await page.evaluate(
    async ({ largeBytes: large, smallBytes: small }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      (window as unknown as { __gin: typeof gin }).__gin = gin;
      (window as unknown as { __largeInput: Uint8Array }).__largeInput = new Uint8Array(large);
      const smallInput = new Uint8Array(small);

      const capture = async (promise: Promise<unknown>) => {
        try {
          await promise;
          return { code: 'NO_ERROR', message: '' };
        } catch (error) {
          const ginError = error as { code?: string; message?: string };
          return {
            code: ginError.code ?? 'NO_CODE',
            message: ginError.message ?? String(error)
          };
        }
      };

      await gin(smallInput).resize({ width: 100 }).jpeg().toBuffer();
      const progressStages: string[] = [];
      const timeout = await capture(
        gin(new Uint8Array(large), {
          timeoutMs: 100,
          onProgress: ({ stage }: { stage: string }) => progressStages.push(stage)
        })
          .rotate()
          .resize({ width: 5000, height: 5000, fit: 'inside', withoutEnlargement: false })
          .jpeg({ quality: 82 })
          .toBuffer()
      );
      const recovery = await gin(smallInput).resize({ width: 100 }).jpeg().toBuffer();
      return { timeout, progressStages, recoveryWidth: recovery.width, recoveryHeight: recovery.height };
    },
    { largeBytes, smallBytes }
  );

  expect(timeoutOutcome.timeout.code).toBe('GIN_TIMEOUT');
  expect(timeoutOutcome.timeout.message).toContain('worker was terminated');
  expect(timeoutOutcome.progressStages).toContain('decoding');
  expect(timeoutOutcome.recoveryWidth).toBe(100);
  expect(timeoutOutcome.recoveryHeight).toBe(67);

  await page.evaluate(() => {
    const gin = (
      window as unknown as {
        __gin: (input: Uint8Array) => { resize(options: object): { jpeg(options: object): { toBuffer(): Promise<unknown> } } };
      }
    ).__gin;
    const input = (window as unknown as { __largeInput: Uint8Array }).__largeInput;
    (window as unknown as { __pending: Promise<void> }).__pending = (async () => {
      for (let index = 0; index < 3; index += 1) {
        await gin(input).resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
      }
    })();
  });

  const responsive = await page.evaluate(() => {
    document.body.dataset.ginResponsive = 'si';
    return document.body.dataset.ginResponsive;
  });
  expect(responsive).toBe('si');
  await page.evaluate(() => (window as unknown as { __pending: Promise<void> }).__pending);
});

test('worker pool recycles a constrained-device worker after its job limit', async ({ page }) => {
  await openDevPage(page);
  const jpegBytes = await fixtureBytes('sample-640x420.webp');

  const result = await page.evaluate(async (bytes) => {
    Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 2, configurable: true });
    Object.defineProperty(navigator, 'deviceMemory', { get: () => 4, configurable: true });
    const NativeWorker = window.Worker;
    let constructedWorkers = 0;
    const workerUrls: string[] = [];
    const heapReports: Array<{ heapBytes: number | undefined; vipsMemHighwater: number | undefined }> = [];
    window.Worker = new Proxy(NativeWorker, {
      construct(target, args) {
        constructedWorkers += 1;
        workerUrls.push(String(args[0]));
        const worker = Reflect.construct(target, args) as Worker;
        const originalAddEventListener = worker.addEventListener;
        worker.addEventListener = (
          type: string,
          listener: EventListenerOrEventListenerObject | null,
          options?: boolean | AddEventListenerOptions
        ): void => {
          if (listener === null) {
            return;
          }
          if (type === 'message' && typeof listener === 'function') {
            const wrapped = (event: Event): void => {
              const data = (event as MessageEvent).data as { heapBytes?: number; vipsMemHighwater?: number };
              if (data.heapBytes !== undefined || data.vipsMemHighwater !== undefined) {
                heapReports.push({ heapBytes: data.heapBytes, vipsMemHighwater: data.vipsMemHighwater });
              }
              listener.call(worker, event);
            };
            originalAddEventListener.call(worker, type, wrapped, options);
            return;
          }
          originalAddEventListener.call(worker, type, listener, options);
        };
        return worker;
      }
    });
    try {
      const { default: gin } = await import('/src' + '/gin.ts');
      const input = new Uint8Array(bytes);
      for (let index = 0; index < 31; index += 1) {
        await gin(input).metadata();
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
      const finalMetadata = await gin(input).metadata();
      return { constructedWorkers, workerUrls, heapReports, finalMetadata };
    } finally {
      window.Worker = NativeWorker;
    }
  }, jpegBytes);

  expect(result.workerUrls).toHaveLength(2);
  expect(result.heapReports.length).toBeGreaterThan(30);
  expect(result.heapReports.every((report) => (report.heapBytes ?? 0) > 0)).toBe(true);
  expect(result.finalMetadata.width).toBe(640);
});
