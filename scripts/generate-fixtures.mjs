import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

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

async function writeJpegFromRgb(width, height, filename, orientation) {
  const pipeline = sharp(rgbPattern(width, height), {
    raw: { width, height, channels: 3 }
  }).jpeg({ quality: 92, mozjpeg: true });

  if (orientation !== undefined) {
    pipeline.withMetadata({ orientation });
  }

  await pipeline.toFile(fileURLToPath(new URL(`../e2e/fixtures/${filename}`, import.meta.url)));
}

const fixturesDirectory = new URL('../e2e/fixtures/', import.meta.url);
await mkdir(fixturesDirectory, { recursive: true });

await writeJpegFromRgb(1200, 800, 'sample-1200x800.jpg');
await writeJpegFromRgb(1200, 800, 'exif6-1200x800.jpg', 6);
await writeJpegFromRgb(2400, 1600, 'large-2400x1600.jpg');

await sharp(rgbaPattern(640, 420), {
  raw: { width: 640, height: 420, channels: 4 }
})
  .png()
  .toFile(fileURLToPath(new URL('../e2e/fixtures/alpha-640x420.png', import.meta.url)));

await sharp(rgbPattern(640, 420), {
  raw: { width: 640, height: 420, channels: 3 }
})
  .webp({ quality: 90 })
  .toFile(fileURLToPath(new URL('../e2e/fixtures/sample-640x420.webp', import.meta.url)));

console.log('Fixtures generated: base JPEG, EXIF 6 JPEG, large JPEG, alpha PNG and WebP');
