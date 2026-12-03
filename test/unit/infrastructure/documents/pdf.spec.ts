import { describe, expect, it } from 'vitest';
import { splitByScript } from '../../../../src/infrastructure/documents/fonts.js';
import {
  PdfService,
  withScriptFonts,
} from '../../../../src/infrastructure/documents/pdf.service.js';

describe('splitByScript', () => {
  it('splits Bangla from other text, keeping spaces with the run before', () => {
    expect(splitByScript('Rahim রহিম উদ্দিন paid ৳500')).toEqual([
      { text: 'Rahim ', bengali: false },
      { text: 'রহিম উদ্দিন ', bengali: true },
      { text: 'paid ', bengali: false },
      { text: '৳', bengali: true },
      { text: '500', bengali: false },
    ]);
  });

  it('keeps the joiners Bangla spelling uses inside the run', () => {
    expect(splitByScript('র‍্যাব')).toEqual([{ text: 'র‍্যাব', bengali: true }]);
  });
});

describe('withScriptFonts', () => {
  it('sets Bangla runs in the Bengali font, wherever text is', () => {
    const fixed = withScriptFonts({
      content: [
        'Plain',
        'নাম: Rahim',
        { text: ['Total ', { text: '৳ 10', bold: true }] },
        { table: { widths: ['*'], body: [['বাংলাদেশ']] } },
        { columns: [{ stack: ['কৃষ্ণ'] }] },
      ],
      footer: () => 'পৃষ্ঠা 1',
    });
    expect(fixed.content).toEqual([
      'Plain',
      // Punctuation is drawn with the Latin font.
      { text: [{ text: 'নাম', font: 'Bengali' }, ': Rahim'] },
      {
        text: [
          'Total ',
          { text: [{ text: '৳ ', font: 'Bengali' }, '10'], bold: true },
        ],
      },
      {
        table: {
          widths: ['*'],
          body: [[{ text: [{ text: 'বাংলাদেশ', font: 'Bengali' }] }]],
        },
      },
      {
        columns: [{ stack: [{ text: [{ text: 'কৃষ্ণ', font: 'Bengali' }] }] }],
      },
    ]);
    expect((fixed.footer as () => unknown)()).toEqual({
      text: [{ text: 'পৃষ্ঠা ', font: 'Bengali' }, '1'],
    });
  });
});

describe('PdfService', () => {
  it('renders a PDF with both fonts embedded', async () => {
    const pdf = await new PdfService().render({
      content: ['Invoice PS-000123', 'জাতীয় পরিচয়পত্র ৳ 1,250.00'],
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const text = pdf.toString('latin1');
    expect(text).toContain('NotoSans-Regular');
    expect(text).toContain('NotoSansBengali-Regular');
  });
});
