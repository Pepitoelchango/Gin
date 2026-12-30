import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import sharp from 'sharp';

const DEV_URL = 'http://127.0.0.1:5173/';

async function fixtureBytes(name: string): Promise<Buffer> {
  return readFile(`e2e/fixtures/${name}`);
}

async function openDevPage(page: Page): Promise<void> {
  await page.goto(DEV_URL);
  await expect.poll(() => page.evaluate(() => globalThis.crossOriginIsolated)).toBe(true);
}

async function outputMetadata(
  data: Buffer
): Promise<{ width?: number; height?: number; pages: number; delay?: number[] | undefined; loop?: number | undefined }> {
  const metadata = await sharp(data).metadata();
  return {
    width: metadata.width,
    height: metadata.height,
    pages: metadata.pages ?? 1,
    delay: metadata.delay,
    loop: metadata.loop
  };
}

test('animated WebP defaults preserve all frames and animated false or static formats keep one frame', async ({ page }) => {
  await openDevPage(page);
  const input = await fixtureBytes('animated-two-frame.webp');

  const result = await page.evaluate(async (bytes) => {
    const { default: gin, processBatch, processImage } = await import('/src' + '/gin.ts');
    const inputBytes = new Uint8Array(bytes);
    const encode = (data: Uint8Array): string => {
      let binary = '';
      for (let index = 0; index < data.length; index += 8192) {
        binary += String.fromCharCode(...data.subarray(index, index + 8192));
      }
      return btoa(binary);
    };
    const capture = async (promise: Promise<unknown>) => {
      try {
        await promise;
        return { code: 'NO_ERROR', message: '' };
      } catch (error) {
        const ginError = error as { code?: string; message?: string };
        return { code: ginError.code ?? 'NO_CODE', message: ginError.message ?? String(error) };
      }
    };

    const animatedOutput = await gin(inputBytes).webp({ quality: 80 }).toBuffer();
    const singleFrameOutput = await gin(inputBytes, { animated: false }).webp().toBuffer();
    const jpegOutput = await gin(inputBytes).jpeg().toBuffer();
    const pngOutput = await gin(inputBytes).png().toBuffer();
    const simpleOutput = await processImage(inputBytes, { format: 'webp' });
    const simpleSingleFrameOutput = await processImage(inputBytes, { format: 'webp', animated: false });
    const batchSingleFrameOutput = await processBatch([inputBytes], { format: 'webp', animated: false });
    const pixelLimitFailure = await capture(gin(inputBytes, { limitInputPixels: 5000 }).webp().toBuffer());
    const singleFramePixelLimit = await gin(inputBytes, { animated: false, limitInputPixels: 5000 }).jpeg().toBuffer();
    const entropyFailure = await capture(
      gin(inputBytes).resize({ width: 32, height: 32, fit: 'cover', position: 'entropy' }).webp().toBuffer()
    );
    const attentionFailure = await capture(
      gin(inputBytes).resize({ width: 32, height: 32, fit: 'cover', position: 'attention' }).webp().toBuffer()
    );
    const entropyFirstFrameOutput = await gin(inputBytes, { animated: false })
      .resize({ width: 32, height: 32, fit: 'cover', position: 'entropy' })
      .webp()
      .toBuffer();
    const attentionJpegOutput = await gin(inputBytes)
      .resize({ width: 32, height: 32, fit: 'cover', position: 'attention' })
      .jpeg()
      .toBuffer();
    const entropyExactTargetOutput = await gin(inputBytes)
      .resize({ width: 64, height: 48, fit: 'cover', position: 'entropy' })
      .webp({ quality: 80 })
      .toBuffer();

    return {
      animated: { base64: encode(animatedOutput.data), width: animatedOutput.width, height: animatedOutput.height },
      singleFrame: { base64: encode(singleFrameOutput.data), width: singleFrameOutput.width, height: singleFrameOutput.height },
      jpeg: { base64: encode(jpegOutput.data), width: jpegOutput.width, height: jpegOutput.height },
      png: { base64: encode(pngOutput.data), width: pngOutput.width, height: pngOutput.height },
      simple: {
        base64: encode(new Uint8Array(await simpleOutput.data.arrayBuffer())),
        width: simpleOutput.width,
        height: simpleOutput.height
      },
      simpleSingleFrame: { width: simpleSingleFrameOutput.width, height: simpleSingleFrameOutput.height },
      batchSingleFrame: {
        base64: encode(new Uint8Array(await batchSingleFrameOutput[0].data.arrayBuffer())),
        width: batchSingleFrameOutput[0].width,
        height: batchSingleFrameOutput[0].height
      },
      pixelLimitFailure,
      singleFramePixelLimit: { width: singleFramePixelLimit.width, height: singleFramePixelLimit.height },
      entropyFailure,
      attentionFailure,
      entropyFirstFrame: { width: entropyFirstFrameOutput.width, height: entropyFirstFrameOutput.height },
      attentionJpeg: { width: attentionJpegOutput.width, height: attentionJpegOutput.height },
      entropyExactTarget: {
        base64: encode(entropyExactTargetOutput.data),
        width: entropyExactTargetOutput.width,
        height: entropyExactTargetOutput.height
      }
    };
  }, Array.from(input));

  const animatedBytes = Buffer.from(result.animated.base64, 'base64');
  const sharpAnimated = await sharp(input, { animated: true }).webp({ quality: 80 }).toBuffer();
  expect(animatedBytes.equals(sharpAnimated)).toBe(true);
  expect(result.animated).toMatchObject({ width: 64, height: 48 });
  expect(await outputMetadata(animatedBytes)).toEqual({ width: 64, height: 48, pages: 2, delay: [80, 80], loop: 0 });

  const singleFrameBytes = Buffer.from(result.singleFrame.base64, 'base64');
  expect(result.singleFrame).toMatchObject({ width: 64, height: 48 });
  expect((await outputMetadata(singleFrameBytes)).pages).toBe(1);
  expect((await outputMetadata(Buffer.from(result.jpeg.base64, 'base64'))).pages).toBe(1);
  expect((await outputMetadata(Buffer.from(result.png.base64, 'base64'))).pages).toBe(1);
  expect(result.jpeg).toMatchObject({ width: 64, height: 48 });
  expect(result.png).toMatchObject({ width: 64, height: 48 });
  expect(result.simple).toMatchObject({ width: 64, height: 48 });
  expect((await outputMetadata(Buffer.from(result.simple.base64, 'base64'))).pages).toBe(2);
  expect(result.simpleSingleFrame).toEqual({ width: 64, height: 48 });
  expect(result.batchSingleFrame).toMatchObject({ width: 64, height: 48 });
  expect((await outputMetadata(Buffer.from(result.batchSingleFrame.base64, 'base64'))).pages).toBe(1);
  expect(result.pixelLimitFailure.code).toBe('GIN_PIXEL_LIMIT');
  expect(result.pixelLimitFailure.message).toContain('6144 pixels across 2 frame(s)');
  expect(result.singleFramePixelLimit).toEqual({ width: 64, height: 48 });
  expect(result.entropyFailure.code).toBe('GIN_INPUT_TYPE');
  expect(result.attentionFailure.code).toBe('GIN_INPUT_TYPE');
  expect(result.entropyFailure.message).toContain('not supported for animated multipage WebP output');
  expect(result.attentionFailure.message).toContain('not supported for animated multipage WebP output');
  expect(result.entropyFirstFrame).toEqual({ width: 32, height: 32 });
  expect(result.attentionJpeg).toEqual({ width: 32, height: 32 });
  const entropyExactTargetBytes = Buffer.from(result.entropyExactTarget.base64, 'base64');
  const sharpEntropyExactTarget = await sharp(input, { animated: true })
    .resize({ width: 64, height: 48, fit: 'cover', position: 'entropy' })
    .webp({ quality: 80 })
    .toBuffer();
  expect(entropyExactTargetBytes.equals(sharpEntropyExactTarget)).toBe(true);
  expect(result.entropyExactTarget).toMatchObject({ width: 64, height: 48 });
  expect(await outputMetadata(entropyExactTargetBytes)).toEqual({ width: 64, height: 48, pages: 2, delay: [80, 80], loop: 0 });
});

test('animated inside and fill resize match sharp byte for byte with and without exact preload', async ({ page }) => {
  await openDevPage(page);
  const input = await fixtureBytes('animated-two-frame.webp');

  const result = await page.evaluate(async (bytes) => {
    const { default: gin } = await import('/src' + '/gin.ts');
    const inputBytes = new Uint8Array(bytes);
    const encode = (data: Uint8Array): string => {
      let binary = '';
      for (let index = 0; index < data.length; index += 8192) {
        binary += String.fromCharCode(...data.subarray(index, index + 8192));
      }
      return btoa(binary);
    };
    const render = async (resize: Record<string, unknown>) => {
      const output = await gin(inputBytes).resize(resize).webp({ quality: 80 }).toBuffer();
      return { base64: encode(output.data), width: output.width, height: output.height };
    };
    return {
      exactPreload: await render({ width: 32, height: 24, fit: 'inside' }),
      noExactPreload: await render({ width: 48, fit: 'inside' }),
      fill: await render({ width: 40, height: 40, fit: 'fill' })
    };
  }, Array.from(input));

  const cases = [
    { key: 'exactPreload', resize: { width: 32, height: 24, fit: 'inside' as const }, dimensions: [32, 24] },
    { key: 'noExactPreload', resize: { width: 48, fit: 'inside' as const }, dimensions: [48, 36] },
    { key: 'fill', resize: { width: 40, height: 40, fit: 'fill' as const }, dimensions: [40, 40] }
  ];
  for (const resizeCase of cases) {
    const expected = await sharp(input, { animated: true }).resize(resizeCase.resize).webp({ quality: 80 }).toBuffer();
    const actual = Buffer.from(result[resizeCase.key as keyof typeof result].base64, 'base64');
    expect(actual.equals(expected), resizeCase.key).toBe(true);
    expect(result[resizeCase.key as keyof typeof result]).toMatchObject({
      width: resizeCase.dimensions[0],
      height: resizeCase.dimensions[1]
    });
    expect(await outputMetadata(actual)).toMatchObject({ pages: 2, delay: [80, 80], loop: 0 });
  }
});

test('animated cover and contain match sharp byte for byte on geometric alpha frames', async ({ page }) => {
  await openDevPage(page);
  const input = await fixtureBytes('animated-geometric.webp');
  const resizeCases = [
    {
      key: 'cover',
      resize: { width: 40, height: 40, fit: 'cover' as const, position: 'right top' as const }
    },
    {
      key: 'contain',
      resize: {
        width: 40,
        height: 40,
        fit: 'contain' as const,
        position: 'right top' as const,
        background: { r: 200, g: 20, b: 30, alpha: 0.5 }
      }
    }
  ];

  const result = await page.evaluate(
    async ({ bytes, cases }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const inputBytes = new Uint8Array(bytes);
      const encode = (data: Uint8Array): string => {
        let binary = '';
        for (let index = 0; index < data.length; index += 8192) {
          binary += String.fromCharCode(...data.subarray(index, index + 8192));
        }
        return btoa(binary);
      };
      const outputs: Record<string, { base64: string; width: number; height: number }> = {};
      for (const resizeCase of cases) {
        const output = await gin(inputBytes).resize(resizeCase.resize).webp({ quality: 80 }).toBuffer();
        outputs[resizeCase.key] = { base64: encode(output.data), width: output.width, height: output.height };
      }
      return outputs;
    },
    { bytes: Array.from(input), cases: resizeCases }
  );

  for (const resizeCase of resizeCases) {
    const expected = await sharp(input, { animated: true }).resize(resizeCase.resize).webp({ quality: 80 }).toBuffer();
    const output = result[resizeCase.key];
    if (output === undefined) {
      throw new Error(`Missing browser output for ${resizeCase.key}`);
    }
    const actual = Buffer.from(output.base64, 'base64');
    expect(actual.equals(expected), resizeCase.key).toBe(true);
    expect(output.width).toBe(resizeCase.resize.width);
    expect(output.height).toBe(resizeCase.resize.height);
    expect(await outputMetadata(actual)).toMatchObject({ pages: 2, delay: [80, 120], loop: 0 });
  }
});

test('animated rotations preserve frame order, timing and logical dimensions', async ({ page }) => {
  await openDevPage(page);
  const input = await fixtureBytes('animated-two-frame.webp');
  const orientedInput = await fixtureBytes('animated-exif6.webp');

  const result = await page.evaluate(
    async ({ bytes, orientedBytes }) => {
      const { default: gin } = await import('/src' + '/gin.ts');
      const encode = (data: Uint8Array): string => {
        let binary = '';
        for (let index = 0; index < data.length; index += 8192) {
          binary += String.fromCharCode(...data.subarray(index, index + 8192));
        }
        return btoa(binary);
      };
      const outputs: Record<string, { base64: string; width: number; height: number }> = {};
      for (const angle of [90, 180, 270] as const) {
        const output = await gin(new Uint8Array(bytes)).rotate(angle).webp().toBuffer();
        outputs[String(angle)] = { base64: encode(output.data), width: output.width, height: output.height };
      }
      const autorotated = await gin(new Uint8Array(orientedBytes)).rotate().webp().toBuffer();
      outputs.autorotate = { base64: encode(autorotated.data), width: autorotated.width, height: autorotated.height };
      return outputs;
    },
    { bytes: Array.from(input), orientedBytes: Array.from(orientedInput) }
  );

  for (const [label, expectedDimensions] of [
    ['90', [48, 64]],
    ['180', [64, 48]],
    ['270', [48, 64]],
    ['autorotate', [48, 64]]
  ] as const) {
    const output = result[label];
    if (output === undefined) {
      throw new Error(`Missing browser output for ${label}`);
    }
    expect([output.width, output.height], label).toEqual(expectedDimensions);
    const bytes = Buffer.from(output.base64, 'base64');
    const metadata = await outputMetadata(bytes);
    expect(metadata.pages, label).toBe(2);
    expect(metadata.delay, label).toEqual([80, 80]);
    expect(metadata.loop, label).toBe(0);

    const raw = await sharp(bytes, { animated: true }).raw().toBuffer({ resolveWithObject: true });
    const channels = raw.info.channels;
    const framePixels = raw.info.width * (raw.info.height / 2) * channels;
    const first = raw.data.subarray(0, 3);
    const second = raw.data.subarray(framePixels, framePixels + 3);
    expect(first[0], `${label} first frame red`).toBeGreaterThan(150);
    expect(first[2], `${label} first frame blue`).toBeLessThan(100);
    expect(second[2], `${label} second frame blue`).toBeGreaterThan(150);
    expect(second[0], `${label} second frame red`).toBeLessThan(100);
  }
});
