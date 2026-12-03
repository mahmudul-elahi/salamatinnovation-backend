import { BadRequestException, Injectable } from '@nestjs/common';
import bwipjs from 'bwip-js';

/** Code 128 (invoice numbers, SKUs), EAN-13 (retail packs), QR (links). */
export type BarcodeType = 'code128' | 'ean13' | 'qrcode';

export interface BarcodeOptions {
  /** Print the text under the bars (ignored for QR). Default true. */
  showText?: boolean;
  /** Bar height in millimetres (1D codes). Default 10. */
  heightMm?: number;
  /** Pixels per module for PNG. Default 2. */
  scale?: number;
}

/** Longest text accepted, so a request cannot ask for a huge image. */
const MAX_TEXT = { code128: 80, ean13: 13, qrcode: 1000 } as const;

/**
 * Barcodes as PNG (for PDFs: `pdfImage()` gives the data URL pdfmake
 * takes) or SVG (for the browser and labels). Laravel used Code 128 for
 * invoice numbers (milon/barcode `C128`).
 */
@Injectable()
export class BarcodeService {
  async png(
    type: BarcodeType,
    text: string,
    options: BarcodeOptions = {},
  ): Promise<Buffer> {
    try {
      return await bwipjs.toBuffer(this.options(type, text, options));
    } catch (err) {
      throw invalid(type, err);
    }
  }

  svg(type: BarcodeType, text: string, options: BarcodeOptions = {}): string {
    try {
      return bwipjs.toSVG(this.options(type, text, options));
    } catch (err) {
      throw invalid(type, err);
    }
  }

  /** A PNG as a data URL, for pdfmake's `image`. */
  async pdfImage(
    type: BarcodeType,
    text: string,
    options: BarcodeOptions = {},
  ): Promise<string> {
    return `data:image/png;base64,${(await this.png(type, text, options)).toString('base64')}`;
  }

  private options(type: BarcodeType, text: string, options: BarcodeOptions) {
    if (!text || text.length > MAX_TEXT[type]) {
      throw new BadRequestException(
        `A ${type} barcode needs 1 to ${MAX_TEXT[type]} characters.`,
      );
    }
    return {
      bcid: type,
      text,
      scale: options.scale ?? 2,
      ...(type === 'qrcode'
        ? {}
        : {
            height: options.heightMm ?? 10,
            includetext: options.showText ?? true,
            textxalign: 'center' as const,
          }),
    };
  }
}

function invalid(type: BarcodeType, err: unknown): Error {
  if (err instanceof BadRequestException) return err;
  const reason = String((err as Error)?.message ?? err).replace(
    /^bwipp\.\w+#\d+:\s*/,
    '',
  );
  return new BadRequestException(`Cannot make a ${type} barcode: ${reason}`);
}
