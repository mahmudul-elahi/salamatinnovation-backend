import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import {
  InvalidImageError,
  squareWebp,
} from '../../../../src/infrastructure/images/image-processor.js';

const FORMATS = ['jpeg', 'png', 'webp'] as const;

/** A JPEG whose left half is red and right half blue. */
async function photo(
  width: number,
  height: number,
  withMetadata?: Parameters<ReturnType<typeof sharp>['withMetadata']>[0],
) {
  const half = Math.floor(width / 2);
  let image = sharp({
    create: { width, height, channels: 3, background: '#ff0000' },
  }).composite([
    {
      input: await sharp({
        create: {
          width: width - half,
          height,
          channels: 3,
          background: '#0000ff',
        },
      })
        .png()
        .toBuffer(),
      left: half,
      top: 0,
    },
  ]);
  if (withMetadata) image = image.withMetadata(withMetadata);
  return image.jpeg().toBuffer();
}

/** RGB of one pixel. */
async function pixel(buffer: Buffer, x: number, y: number) {
  const { data, info } = await sharp(buffer)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
}

describe('squareWebp', () => {
  it('makes square WebP images of each size from a large photo', async () => {
    const [big, thumb] = await squareWebp(await photo(3000, 2000), [512, 128], {
      formats: FORMATS,
    });
    expect(big).toMatchObject({ width: 512, height: 512 });
    expect(thumb).toMatchObject({ width: 128, height: 128 });
    expect((await sharp(big.buffer).metadata()).format).toBe('webp');
    // A 3000x2000 photo becomes a few KB.
    expect(big.buffer.length).toBeLessThan(20_000);
  });

  it('never enlarges a small image', async () => {
    const [out] = await squareWebp(await photo(100, 80), [512], {
      formats: FORMATS,
    });
    expect(out.width).toBeLessThanOrEqual(100);
    expect(out.height).toBeLessThanOrEqual(80);
  });

  it('turns the photo upright and drops all metadata, GPS included', async () => {
    // Orientation 6: the camera was turned; viewers rotate 90 degrees clockwise.
    const input = await photo(400, 200, {
      orientation: 6,
      exif: {
        IFD0: { Make: 'Phone', Model: 'Camera' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '23/1 48/1 0/1' },
      },
    });
    expect((await sharp(input).metadata()).exif).toBeDefined();

    const [out] = await squareWebp(input, [200], { formats: FORMATS });
    const meta = await sharp(out.buffer).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    // Upright, the red half is on top and the blue half at the bottom.
    const [r, , b] = await pixel(out.buffer, 100, 5);
    expect(r).toBeGreaterThan(200);
    expect(b).toBeLessThan(60);
    const [r2, , b2] = await pixel(out.buffer, 100, 194);
    expect(b2).toBeGreaterThan(200);
    expect(r2).toBeLessThan(60);
  });

  it('refuses a decompression bomb before decoding it', async () => {
    // 60 megapixels of one colour compress to a small PNG.
    const bomb = await sharp({
      create: { width: 10_000, height: 6_000, channels: 3, background: '#000' },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(bomb.length).toBeLessThan(1_000_000);
    await expect(squareWebp(bomb, [512], { formats: FORMATS })).rejects.toThrow(
      /too large/,
    );
  });

  it('refuses formats it was not asked to accept', async () => {
    const gif = await sharp({
      create: { width: 10, height: 10, channels: 3, background: '#0f0' },
    })
      .gif()
      .toBuffer();
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>',
    );
    for (const input of [gif, svg]) {
      await expect(
        squareWebp(input, [64], { formats: FORMATS }),
      ).rejects.toThrow('The image must be JPEG, PNG, WEBP.');
    }
  });

  it('refuses files that are not images or are corrupt', async () => {
    const jpeg = await photo(200, 200);
    for (const input of [
      Buffer.from('not an image at all'),
      Buffer.alloc(0),
      jpeg.subarray(0, Math.floor(jpeg.length / 2)), // truncated
    ]) {
      await expect(
        squareWebp(input, [64], { formats: FORMATS }),
      ).rejects.toBeInstanceOf(InvalidImageError);
    }
  });
});
