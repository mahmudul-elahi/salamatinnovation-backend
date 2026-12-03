import { resolve } from 'node:path';

/**
 * The bundled fonts (`assets/fonts`, OFL). The same depth below the project
 * root from `src/` and from `dist/`, so this resolves in both.
 */
export const FONTS_DIR = resolve(import.meta.dirname, '../../../assets/fonts');

/** Latin, digits and punctuation. */
export const SANS = 'Sans';
/** Bangla (and the taka sign ৳). */
export const BENGALI = 'Bengali';

const file = (name: string) => resolve(FONTS_DIR, name);

/**
 * pdfmake font families. Italics use the upright faces: documents do not
 * use italics much, and two fewer files keep the image small.
 */
export const PDF_FONTS = {
  [SANS]: {
    normal: file('NotoSans-Regular.ttf'),
    bold: file('NotoSans-Bold.ttf'),
    italics: file('NotoSans-Regular.ttf'),
    bolditalics: file('NotoSans-Bold.ttf'),
  },
  [BENGALI]: {
    normal: file('NotoSansBengali-Regular.ttf'),
    bold: file('NotoSansBengali-Bold.ttf'),
    italics: file('NotoSansBengali-Regular.ttf'),
    bolditalics: file('NotoSansBengali-Bold.ttf'),
  },
};

/**
 * The Bengali block, the dandas (।॥), and the joiners Bangla spelling uses
 * (ZWNJ, ZWJ). Everything else is drawn with the Latin font.
 */
const BENGALI_CHAR = /[ঀ-৿।॥‌‍]/;

export interface ScriptRun {
  text: string;
  bengali: boolean;
}

/**
 * Splits text where it changes between Bangla and other scripts, so each
 * run can use a font that has its letters. Spaces stay with the run before
 * them, so a run of Bangla words is shaped as one piece.
 */
export function splitByScript(text: string): ScriptRun[] {
  const runs: ScriptRun[] = [];
  for (const char of text) {
    const last = runs[runs.length - 1];
    const bengali =
      char === ' ' && last ? last.bengali : BENGALI_CHAR.test(char);
    if (last && last.bengali === bengali) last.text += char;
    else runs.push({ text: char, bengali });
  }
  return runs;
}

export function hasBengali(text: string): boolean {
  return BENGALI_CHAR.test(text);
}
