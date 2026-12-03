import sharp from 'sharp';

/** The upload is not an image we accept: wrong format, corrupt or too big. */
export class InvalidImageError extends Error {}

/** `svg` is drawn into pixels (WebP), so no script in it survives. */
export type ImageFormat = 'jpeg' | 'png' | 'webp' | 'svg';

export interface SquareImage {
  /** Requested edge length in pixels (smaller images are not enlarged). */
  size: number;
  buffer: Buffer;
  width: number;
  height: number;
  contentType: 'image/webp';
}

export interface SquareWebpOptions {
  /** Input formats to accept, checked from the decoded file, not its name. */
  formats: readonly ImageFormat[];
  /**
   * Refuse images with more pixels than this, before decoding them: a small
   * file can expand into a huge image ("decompression bomb"). 50 MP covers
   * phone cameras.
   */
  maxInputPixels?: number;
  /** WebP quality, 1-100. */
  quality?: number;
}

const DEFAULT_MAX_INPUT_PIXELS = 50_000_000;

/**
 * Turns an uploaded image into square WebP images of the given sizes:
 * rotated upright from the camera's orientation tag, centre-cropped to a
 * square, shrunk (never enlarged), and stripped of all metadata, GPS
 * location included. The whole file is decoded, so corrupt or disguised
 * files are refused.
 *
 * Throws InvalidImageError for anything that is not a usable image.
 */
export async function squareWebp(
  input: Buffer,
  sizes: readonly number[],
  {
    formats,
    maxInputPixels = DEFAULT_MAX_INPUT_PIXELS,
    quality = 80,
  }: SquareWebpOptions,
): Promise<SquareImage[]> {
  if (input.length === 0) {
    throw new InvalidImageError('The file is empty.');
  }

  // The header alone gives format and size, without decoding any pixels;
  // the pixel limit is checked below, with a clear message.
  const header = sharp(input, { limitInputPixels: false });
  let metadata: Awaited<ReturnType<typeof header.metadata>>;
  try {
    metadata = await header.metadata();
  } catch {
    throw new InvalidImageError('The file could not be read as an image.');
  }
  if (!metadata.format || !formats.includes(metadata.format as ImageFormat)) {
    throw new InvalidImageError(
      `The image must be ${formats.map((f) => f.toUpperCase()).join(', ')}.`,
    );
  }
  if ((metadata.width ?? 0) * (metadata.height ?? 0) > maxInputPixels) {
    throw new InvalidImageError(
      `The image is too large: at most ${maxInputPixels / 1_000_000} megapixels.`,
    );
  }

  const upright = sharp(input, {
    limitInputPixels: maxInputPixels,
    failOn: 'error',
  }).rotate();
  try {
    return await Promise.all(
      sizes.map(async (size) => {
        const { data, info } = await upright
          .clone()
          .resize(size, size, {
            fit: 'cover',
            position: 'centre',
            withoutEnlargement: true,
          })
          .webp({ quality })
          .toBuffer({ resolveWithObject: true });
        return {
          size,
          buffer: data,
          width: info.width,
          height: info.height,
          contentType: 'image/webp' as const,
        };
      }),
    );
  } catch {
    throw new InvalidImageError('The file could not be read as an image.');
  }
}

export interface FittedImage {
  buffer: Buffer;
  width: number;
  height: number;
  contentType: 'image/webp';
}

/**
 * Turns an uploaded logo, icon or banner into one WebP image that fits in
 * `maxEdge` x `maxEdge` without cropping or enlarging, keeping transparency,
 * rotated upright and stripped of metadata. Same checks as `squareWebp`: the
 * format is read from the file, and decompression bombs are refused.
 */
export async function fitWebp(
  input: Buffer,
  maxEdge: number,
  {
    formats,
    maxInputPixels = DEFAULT_MAX_INPUT_PIXELS,
    quality = 85,
  }: SquareWebpOptions,
): Promise<FittedImage> {
  if (input.length === 0) {
    throw new InvalidImageError('The file is empty.');
  }
  let metadata: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>;
  try {
    metadata = await sharp(input, { limitInputPixels: false }).metadata();
  } catch {
    throw new InvalidImageError('The file could not be read as an image.');
  }
  if (!metadata.format || !formats.includes(metadata.format as ImageFormat)) {
    throw new InvalidImageError(
      `The image must be ${formats.map((f) => f.toUpperCase()).join(', ')}.`,
    );
  }
  if ((metadata.width ?? 0) * (metadata.height ?? 0) > maxInputPixels) {
    throw new InvalidImageError(
      `The image is too large: at most ${maxInputPixels / 1_000_000} megapixels.`,
    );
  }
  try {
    const { data, info } = await sharp(input, {
      limitInputPixels: maxInputPixels,
      failOn: 'error',
    })
      .rotate()
      .resize(maxEdge, maxEdge, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality, alphaQuality: 100 })
      .toBuffer({ resolveWithObject: true });
    return {
      buffer: data,
      width: info.width,
      height: info.height,
      contentType: 'image/webp',
    };
  } catch {
    throw new InvalidImageError('The file could not be read as an image.');
  }
}
