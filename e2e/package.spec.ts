import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';

const PREVIEW_URL = 'http://127.0.0.1:4173/';

test('package entrypoint processes through dist assets byte-for-byte like sharp', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(PREVIEW_URL);
  await expect
    .poll(() => page.evaluate(() => globalThis.crossOriginIsolated), {
      message: 'The preview server must be isolated for SharedArrayBuffer'
    })
    .toBe(true);

  const jpegBytes = Array.from(await readFile('e2e/fixtures/sample-1200x800.jpg'));
  const result = await page.evaluate(async (jpeg) => {
    const module = await import('/lib' + '/gin.js');
    const output = await module.processImage(new Uint8Array(jpeg), {
      width: 400,
      height: 300,
      format: 'jpeg',
      quality: 82
    });
    return {
      bytes: Array.from(new Uint8Array(await output.data.arrayBuffer())),
      width: output.width,
      height: output.height,
      format: output.format,
      errorName: new module.GinError('GIN_INPUT_TYPE', 'example').name
    };
  }, jpegBytes);

  const expected = await sharp(Buffer.from(jpegBytes))
    .rotate()
    .resize({ width: 400, height: 300, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();

  expect(result.width).toBe(400);
  expect(result.height).toBe(267);
  expect(result.format).toBe('jpeg');
  expect(result.errorName).toBe('GinError');
  expect(result.bytes).toEqual(Array.from(expected));

  const paths = requests.map((request) => new URL(request).pathname);
  expect(paths.some((requestPath) => requestPath.startsWith('/lib/assets/') && requestPath.endsWith('.js'))).toBe(true);
  expect(paths.some((requestPath) => requestPath.startsWith('/lib/assets/') && requestPath.endsWith('.wasm'))).toBe(true);
  expect(paths.some((requestPath) => /vips-es6-[^/]+\.js$/.test(requestPath))).toBe(false);
});
