import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import sharp from 'sharp';
import { ssim } from 'ssim.js';

const JPEG_MAE_TOLERANCE = 2;
const JPEG_MAX_CHANNEL_TOLERANCE = 16;
const JPEG_SSIM_MINIMUM = 0.98;

async function blobUrlToBase64(page: Page, selector: string): Promise<string> {
  return page.evaluate(async (downloadSelector) => {
    const link = document.querySelector<HTMLAnchorElement>(downloadSelector);
    if (link === null) {
      throw new Error('The download link does not exist.');
    }
    const response = await fetch(link.href);
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = '';
    for (let index = 0; index < bytes.length; index += 8192) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
    }
    return btoa(binary);
  }, selector);
}

async function rawPixels(input: Buffer): Promise<{ data: Buffer; width: number; height: number; channels: number }> {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

async function visualDifference(
  left: Buffer,
  right: Buffer
): Promise<{ meanAbsoluteError: number; maxChannelDifference: number; ssim: number }> {
  const leftRaw = await rawPixels(left);
  const rightRaw = await rawPixels(right);
  expect({ width: leftRaw.width, height: leftRaw.height, channels: leftRaw.channels }).toEqual({
    width: rightRaw.width,
    height: rightRaw.height,
    channels: rightRaw.channels
  });

  let sum = 0;
  let maxChannelDifference = 0;
  for (let index = 0; index < leftRaw.data.length; index += 1) {
    const difference = Math.abs((leftRaw.data[index] ?? 0) - (rightRaw.data[index] ?? 0));
    sum += difference;
    maxChannelDifference = Math.max(maxChannelDifference, difference);
  }
  const imageData = (raw: Awaited<ReturnType<typeof rawPixels>>) => ({
    data: new Uint8ClampedArray(raw.data.buffer, raw.data.byteOffset, raw.data.byteLength),
    width: raw.width,
    height: raw.height
  });
  return {
    meanAbsoluteError: sum / leftRaw.data.length,
    maxChannelDifference,
    ssim: ssim(imageData(leftRaw), imageData(rightRaw), { ssim: 'original' }).mssim
  };
}

test('demo: orients, reduces, exports JPEG 82 and allows download', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  const response = await page.goto('/');
  expect(response).not.toBeNull();
  expect(response?.headers()['cross-origin-opener-policy']).toBe('same-origin');
  expect(response?.headers()['cross-origin-embedder-policy']).toBe('require-corp');
  await expect
    .poll(() => page.evaluate(() => globalThis.crossOriginIsolated), {
      message: 'The page must be isolated for SharedArrayBuffer'
    })
    .toBe(true);

  const fixturePath = path.resolve('e2e/fixtures/exif6-1200x800.jpg');
  await page.locator('#file').setInputFiles(fixturePath);
  await page.locator('#width').fill('900');
  await page.locator('#height').fill('900');
  await page.locator('#format').selectOption('jpeg');
  await page.locator('#process').click();

  await expect(page.locator('#status')).toContainText('Result: jpeg, 600 × 900', { timeout: 30_000 });
  await expect(page.locator('#download')).toBeVisible();

  const base64 = await blobUrlToBase64(page, '#download');
  const ginOutput = Buffer.from(base64, 'base64');
  expect(ginOutput.length).toBeGreaterThan(1_000);
  expect(ginOutput[0]).toBe(0xff);
  expect(ginOutput[1]).toBe(0xd8);
  expect(ginOutput[2]).toBe(0xff);

  const ginMetadata = await sharp(ginOutput).metadata();
  expect(ginMetadata.format).toBe('jpeg');
  expect(ginMetadata.width).toBe(600);
  expect(ginMetadata.height).toBe(900);

  const sharpReference = await sharp(fixturePath)
    .rotate()
    .resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
  const sharpMetadata = await sharp(sharpReference).metadata();
  expect({ width: ginMetadata.width, height: ginMetadata.height }).toEqual({
    width: sharpMetadata.width,
    height: sharpMetadata.height
  });

  const difference = await visualDifference(ginOutput, sharpReference);
  expect(difference.meanAbsoluteError).toBeLessThanOrEqual(JPEG_MAE_TOLERANCE);
  expect(difference.maxChannelDifference).toBeLessThanOrEqual(JPEG_MAX_CHANNEL_TOLERANCE);
  expect(difference.ssim).toBeGreaterThanOrEqual(JPEG_SSIM_MINIMUM);

  await mkdir('test-results', { recursive: true });
  await writeFile(
    `test-results/reference-metrics-${testInfo.project.name}.json`,
    JSON.stringify(
      {
        tolerance: {
          meanAbsoluteError: JPEG_MAE_TOLERANCE,
          maxChannelDifference: JPEG_MAX_CHANNEL_TOLERANCE,
          ssim: JPEG_SSIM_MINIMUM,
          justification:
            'JPEG is lossy; small quantization variation between implementations is tolerated, with exact dimensions and structural similarity.'
        },
        observed: difference,
        ginBytes: ginOutput.length,
        sharpBytes: sharpReference.length
      },
      null,
      2
    )
  );

  expect(pageErrors).toEqual([]);
});

test('demo in dev mode processes and converts to WebP', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  const response = await page.goto('http://127.0.0.1:5173/');
  expect(response).not.toBeNull();
  expect(response?.headers()['cross-origin-opener-policy']).toBe('same-origin');
  expect(response?.headers()['cross-origin-embedder-policy']).toBe('require-corp');

  await page.locator('#file').setInputFiles(path.resolve('e2e/fixtures/exif6-1200x800.jpg'));
  await page.locator('#width').fill('900');
  await page.locator('#height').fill('900');
  await page.locator('#format').selectOption('webp');
  await page.locator('#process').click();

  await expect(page.locator('#status')).toContainText('Result: webp, 600 × 900', { timeout: 30_000 });
  await expect(page.locator('#download')).toBeVisible();

  const bytes = Buffer.from(await blobUrlToBase64(page, '#download'), 'base64');
  expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
  expect(bytes.subarray(8, 12).toString('ascii')).toBe('WEBP');
  const metadata = await sharp(bytes).metadata();
  expect({ format: metadata.format, width: metadata.width, height: metadata.height }).toEqual({
    format: 'webp',
    width: 600,
    height: 900
  });
  expect(pageErrors).toEqual([]);
});
