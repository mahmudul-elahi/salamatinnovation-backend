import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { BarcodeService } from '../../../../src/infrastructure/documents/barcode.service.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

describe('BarcodeService', () => {
  const barcodes = new BarcodeService();

  it('draws Code 128, EAN-13 and QR codes as PNG', async () => {
    for (const [type, text] of [
      ['code128', 'PS-000123'],
      ['ean13', '5901234123457'],
      ['qrcode', 'https://salamatinnovation.com/o/123'],
    ] as const) {
      const png = await barcodes.png(type, text);
      expect(png.subarray(0, 4)).toEqual(PNG);
      expect(png.length).toBeGreaterThan(100);
    }
  });

  it('draws SVG and pdfmake data URLs', async () => {
    expect(barcodes.svg('code128', 'SKU-1')).toMatch(/^<svg/);
    expect(await barcodes.pdfImage('code128', 'SKU-1')).toMatch(
      /^data:image\/png;base64,/,
    );
  });

  it('refuses a wrong EAN-13 check digit, and empty or huge text', async () => {
    await expect(barcodes.png('ean13', '5901234123450')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(barcodes.png('code128', '')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(() => barcodes.svg('code128', 'x'.repeat(81))).toThrow(
      BadRequestException,
    );
  });
});
