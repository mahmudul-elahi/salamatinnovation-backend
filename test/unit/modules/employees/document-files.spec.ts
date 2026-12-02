import { describe, expect, it } from 'vitest';
import {
  cleanFileName,
  detectDocumentType,
} from '../../../../src/modules/employees/document-files.js';

const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');
// The start of a CFB container, the format of old .doc and .xls files.
const CFB = Buffer.concat([
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  Buffer.alloc(504),
]);

describe('document files', () => {
  it('detects the type from the bytes, not the name', async () => {
    expect(await detectDocumentType(PDF, 'scan.png')).toEqual({
      ext: 'pdf',
      mimeType: 'application/pdf',
    });
    expect(
      await detectDocumentType(Buffer.from('<svg onload="x()"/>'), 'a.pdf'),
    ).toBeNull();
    expect(
      await detectDocumentType(Buffer.from('MZ\x90\x00\x03'), 'a.pdf'),
    ).toBeNull();
  });

  it('tells old Word from Excel files by their name', async () => {
    expect(await detectDocumentType(CFB, 'Contract.DOC')).toEqual({
      ext: 'doc',
      mimeType: 'application/msword',
    });
    expect((await detectDocumentType(CFB, 'pay.xls'))?.mimeType).toBe(
      'application/vnd.ms-excel',
    );
    expect(await detectDocumentType(CFB, 'macro.msi')).toBeNull();
  });

  it.each([
    ['nid front.pdf', 'nid front.pdf'],
    ['C:\\Users\\me\\cv.pdf', 'cv.pdf'],
    ['../../etc/passwd', 'passwd'],
    ['bad"\u0007name.pdf', 'badname.pdf'],
    ['', 'document.pdf'],
    ['..', 'document.pdf'],
    // Multer hands UTF-8 names over as latin1.
    [
      Buffer.from('জাতীয় পরিচয়পত্র.pdf').toString('latin1'),
      'জাতীয় পরিচয়পত্র.pdf',
    ],
  ])('cleans the file name %j', (name, cleaned) => {
    expect(cleanFileName(name, 'pdf')).toBe(cleaned);
  });

  it('keeps the end of very long names, extension included', () => {
    const cleaned = cleanFileName(`${'a'.repeat(300)}.pdf`, 'pdf');
    expect(cleaned).toHaveLength(200);
    expect(cleaned.endsWith('.pdf')).toBe(true);
  });
});
