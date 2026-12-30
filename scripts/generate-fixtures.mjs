import { mkdir, writeFile } from 'node:fs/promises';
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

function geometricRgbaFrame(width, height, frame) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      if (frame === 0) {
        const inTriangle = x > width * 0.15 && x < width * 0.72 && y > height * 0.2 && y < x * 0.55;
        pixels[index] = Math.floor(35 + (x / width) * 190);
        pixels[index + 1] = inTriangle ? 220 : Math.floor(50 + (y / height) * 130);
        pixels[index + 2] = inTriangle ? 45 : 150;
        pixels[index + 3] = x < width * 0.38 ? 96 : 255;
      } else {
        const checker = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0;
        pixels[index] = checker ? 235 : 55;
        pixels[index + 1] = Math.floor(45 + (x / width) * 140);
        pixels[index + 2] = checker ? 70 : Math.floor(110 + (y / height) * 120);
        pixels[index + 3] = y < height * 0.45 ? 255 : 160;
      }
    }
  }
  return pixels;
}

async function animatedWebp(width, height, frames, delay) {
  const strip = Buffer.concat(frames);
  return sharp(strip, {
    raw: { width, height: height * frames.length, channels: 4, pageHeight: height }
  })
    .webp({ delay, loop: 0 })
    .toBuffer();
}

function webpChunks(buffer) {
  const chunks = [];
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const fourcc = buffer.subarray(offset, offset + 4).toString('ascii');
    const size = buffer.readUInt32LE(offset + 4);
    chunks.push({ fourcc, size, header: offset, payload: offset + 8, end: offset + 8 + size, paddedEnd: offset + 8 + size + (size % 2) });
    offset += 8 + size + (size % 2);
  }
  return chunks;
}

async function withExifOrientation(webp, orientation) {
  const staticExif = await sharp(Buffer.alloc(8 * 8 * 3, 120), {
    raw: { width: 8, height: 8, channels: 3 }
  })
    .webp()
    .withMetadata({ orientation })
    .toBuffer();
  const exifChunk = webpChunks(staticExif).find((chunk) => chunk.fourcc === 'EXIF');
  if (exifChunk === undefined) {
    throw new Error('Sharp did not write a WebP EXIF chunk');
  }
  const payload = staticExif.subarray(exifChunk.payload, exifChunk.end);
  const header = Buffer.alloc(8);
  header.write('EXIF', 0, 'ascii');
  header.writeUInt32LE(payload.length, 4);
  const output = Buffer.concat([webp, header, payload, payload.length % 2 === 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  const vp8x = webpChunks(output).find((chunk) => chunk.fourcc === 'VP8X');
  if (vp8x === undefined) {
    throw new Error('Animated WebP does not have a VP8X chunk');
  }
  output[vp8x.payload] |= 0x08;
  output.writeUInt32LE(output.length - 8, 4);
  return output;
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

// Preserve the lossless two-frame fixture byte-for-byte: current Sharp drops the all-opaque alpha channel
// when regenerating it, while older coverage depends on the four-channel lossless input.
const twoFrame = Buffer.from(
  'UklGRsgAAABXRUJQVlA4WAoAAAASAAAAPwAALwAAQU5JTQYAAAAAAAAAAABBTk1GTAAAAAAAAAAAAD8AAC8AAFAAAAJWUDhMNAAAAC8/wAsQD/CU/3f/P+X/S7TxAMWMJEFjsP52a1ICe3wj+j8RAAAAAAAAAAAAACpJ+j9zmgBBTk1GSAAAAAAAAAAAAD8AAC8AAFAAAABWUDhMMAAAAC8/wAsQDzBQgzLc8x/wUMxIEjQG62+3JiWwxzei/xMBAAAAAAAAAAAAoJKk/zOnCQ==',
  'base64'
);
const geometricAnimated = await animatedWebp(64, 48, [geometricRgbaFrame(64, 48, 0), geometricRgbaFrame(64, 48, 1)], [80, 120]);
await writeFile(fileURLToPath(new URL('../e2e/fixtures/animated-two-frame.webp', import.meta.url)), twoFrame);
await writeFile(fileURLToPath(new URL('../e2e/fixtures/animated-geometric.webp', import.meta.url)), geometricAnimated);
await writeFile(fileURLToPath(new URL('../e2e/fixtures/animated-exif6.webp', import.meta.url)), await withExifOrientation(twoFrame, 6));

console.log('Fixtures generated: base JPEG, EXIF 6 JPEG, large JPEG, alpha PNG, WebP and animated WebP');
