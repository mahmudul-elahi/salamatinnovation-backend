import { describe, expect, it } from 'vitest';
import {
  cleanFileName,
  detectFileType,
} from '../../../../src/modules/files/file-types.js';

const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
// The start of a CFB container, the format of old .doc and .xls files.
const CFB = Buffer.concat([
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  Buffer.alloc(504),
]);

describe('detectFileType', () => {
  it('judges the type from the bytes, not the name', async () => {
    expect(await detectFileType(PDF, 'scan.png')).toEqual({
      kind: 'PDF',
      mimeType: 'application/pdf',
      ext: 'pdf',
    });
    expect(await detectFileType(PNG, 'photo.pdf')).toMatchObject({
      kind: 'IMAGE',
      mimeType: 'image/png',
    });
  });

  it.each([
    ['SVG (runs scripts)', Buffer.from('<svg onload="x()"/>')],
    ['HTML', Buffer.from('<!doctype html><script>x()</script>')],
    ['a Windows program', Buffer.from('MZ\x90\x00\x03\x00\x00\x00')],
    ['a ZIP archive', Buffer.from('PK\x03\x04\x14\x00\x00\x00\x08\x00')],
  ])('refuses %s', async (_, bytes) => {
    expect(await detectFileType(bytes, 'a.pdf')).toBeNull();
  });

  it('tells old Word from Excel files by their name', async () => {
    expect(await detectFileType(CFB, 'Contract.DOC')).toEqual({
      kind: 'DOCUMENT',
      mimeType: 'application/msword',
      ext: 'doc',
    });
    expect((await detectFileType(CFB, 'pay.xls'))?.kind).toBe('SPREADSHEET');
    expect(await detectFileType(CFB, 'macro.msi')).toBeNull();
  });
});

describe('cleanFileName', () => {
  it.each([
    ['nid front.pdf', 'nid front.pdf'],
    ['C:\\Users\\me\\cv.pdf', 'cv.pdf'],
    ['../../etc/passwd', 'passwd'],
    ['bad"\u0007name.pdf', 'badname.pdf'],
    ['', 'file.pdf'],
    ['..', 'file.pdf'],
  ])('cleans %j', (name, cleaned) => {
    expect(cleanFileName(name, 'pdf')).toBe(cleaned);
  });

  it('decodes names from multipart forms (Multer reads them as latin1)', () => {
    const sent = Buffer.from('জাতীয় পরিচয়পত্র.pdf').toString('latin1');
    expect(cleanFileName(sent, 'pdf', { latin1: true })).toBe(
      'জাতীয় পরিচয়পত্র.pdf',
    );
    expect(cleanFileName('জাতীয়.pdf', 'pdf')).toBe('জাতীয়.pdf');
  });

  it('keeps the end of very long names, extension included', () => {
    const cleaned = cleanFileName(`${'a'.repeat(300)}.pdf`, 'pdf');
    expect(cleaned).toHaveLength(200);
    expect(cleaned.endsWith('.pdf')).toBe(true);
  });
});
